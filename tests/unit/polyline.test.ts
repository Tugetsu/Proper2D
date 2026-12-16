// Phase 5: polylines and shapes (ROADMAP Phase 5 acceptance).

import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Ajv2020 } from 'ajv/dist/2020.js';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { Editor, type Mods } from '../../src/app/editor';
import { applyProperty, getProperties } from '../../src/app/properties';
import { entityReadout } from '../../src/app/readout';
import { Drawing, type Tx } from '../../src/core/drawing';
import { arcGeom, P } from '../../src/core/entities';
import { evalExpr } from '../../src/core/expr';
import { dist } from '../../src/core/geom';
import { polyArea, polyLength, polyVertices, segPart } from '../../src/core/poly';
import {
    appendNode, arcsToLines, deleteBetween, deleteNode, explodePolylines, insertNode, joinEntities, reversePoly,
    setClosed, setStart, simplifyPoly, toggleSegType, trimSegments,
} from '../../src/core/polyedit';
import type { Entity, Id, PolylineEnt, Pt } from '../../src/core/types';
import { importDxf, parseDxf } from '../../src/io/dxf/reader';
import { writeDxfR12 } from '../../src/io/dxf/writer';
import { parseP2d } from '../../src/io/p2d/reader';
import { writeP2d } from '../../src/io/p2d/writer';
import { loadPlaneGcs } from '../../src/solver/planegcs';
import { Solver } from '../../src/solver/system';
import { addLine, addPolyline } from '../../src/tools/create';

const NO: Mods = { shift: false, ctrl: false, alt: false };
const ev = (s: string): number => evalExpr(s);
let solver: Solver;
beforeAll(async () => { solver = new Solver(await loadPlaneGcs()); });
const tmp = mkdtempSync(join(tmpdir(), 'p2d-poly-'));
afterAll(() => { rmSync(tmp, { recursive: true, force: true }); });

function editor(withSolver = true): Editor {
    const ed = new Editor();
    if (withSolver) ed.setSolver(solver);
    ed.view.setSize(1000, 800);
    ed.view.scale = 1;
    ed.view.cx = 0;
    ed.view.cy = 0;
    return ed;
}
const cmd = (ed: Editor, ...lines: string[]): void => { for (const l of lines) ed.submit(l); };
function poly(d: Drawing, id?: Id): Readonly<PolylineEnt> {
    const e = id === undefined ? [...d.entities()].find((x) => x.type === 'polyline') : d.entity(id);
    if (e?.type !== 'polyline') throw new Error('no polyline');
    return e;
}
const verts = (d: Drawing, id?: Id): Pt[] => polyVertices(d, poly(d, id));
const near = (a: Pt | undefined, b: Pt, digits = 9): void => {
    expect(a?.x).toBeCloseTo(b.x, digits);
    expect(a?.y).toBeCloseTo(b.y, digits);
};
const kinds = (e: Readonly<PolylineEnt>): string => e.segs.map((g) => (g.k === 'arc' ? 'a' : 'l')).join('');
const errors = (ed: Editor): string[] => ed.messages.filter((m) => m.level === 'error').map((m) => m.text);
function click(ed: Editor, x: number, y: number): void {
    const s = ed.view.toScreen({ x, y });
    ed.pointerMove(s.x, s.y);
    ed.pointerDown(s.x, s.y, 0, NO);
    ed.pointerUp(s.x, s.y, 0, NO);
}

// Open polyline (0,0) -> (100,0) -> arc to (100,100) bulging right... built by helper.
function sample(d: Drawing): Id {
    return d.transact('poly', (tx) => addPolyline(tx, [{ x: 0, y: 0 }, { x: 100, y: 0 }, { x: 100, y: 100 }, { x: 0,
        y: 100 }],
        [0, 1, 0, 0], false));
}

describe('polyline entity', () => {
    it('line and arc segments; geometry, length and area; ids of segments are unique', () => {
        const d = new Drawing();
        const id = d.transact('poly', (tx) => addPolyline(tx, [{ x: 0, y: 0 }, { x: 100, y: 0 }, { x: 100, y: 100 },
            { x: 0, y: 100 }], [0, 1, 0, 0], true));
        const e = poly(d, id);
        expect(kinds(e)).toBe('lall');
        const arc = segPart(d, e, 1);
        expect(arc.k).toBe('arc');
        if (arc.k === 'arc') {
            near(arc.c, { x: 100, y: 50 });
            expect(arc.r).toBeCloseTo(50, 9);
            expect(arc.sweep).toBeCloseTo(Math.PI, 9);
        }
        expect(polyLength(d, e)).toBeCloseTo(300 + 50 * Math.PI, 9);
        // Half circle (bulge 1 = CCW, to the right of the closed square: outward).
        expect(polyArea(d, e)).toBeCloseTo(100 * 100 + Math.PI * 50 * 50 / 2, 6);
        const ids = [id, ...e.segs.map((g) => g.id), ...e.v];
        expect(new Set(ids).size).toBe(ids.length);
        for (const g of e.segs) expect(d.ownerOf(g.id)).toBe(id);
        expect(d.geo(e.segs[1]?.id ?? 0)?.type).toBe('arc');
    });

    it('a cubic segment without handle points is refused by the file reader', () => {
        const d = new Drawing();
        sample(d);
        const f = JSON.parse(writeP2d(d)) as { entities: { segs?: { k: string }[] }[] };
        const pe = f.entities.find((x) => x.segs);
        if (!pe?.segs?.[0]) throw new Error('no segs');
        pe.segs[0].k = 'cubic';
        expect(() => parseP2d(JSON.stringify(f))).toThrow();
    });

    it('file round trip keeps vertices, segments, closed flag and constraints on segments; schema valid', () => {
        const d = new Drawing();
        const id = sample(d);
        const e = poly(d, id);
        d.transact('c', (tx) => { tx.addConstraint({ type: 'hor', l: e.segs[0]?.id ?? 0 }); });
        const text = writeP2d(d);
        const schema = JSON.parse(readFileSync('src/io/p2d/p2d-v7.schema.json', 'utf8')) as object;
        const validate = new Ajv2020({ allErrors: true }).compile(schema);
        expect(validate(JSON.parse(text))).toBe(true);
        const d2 = parseP2d(text);
        const e2 = poly(d2, id);
        expect(e2).toEqual(e);
        expect(d2.constraints().map((c) => c.type)).toEqual(['hor']);
        expect(writeP2d(d2)).toBe(text);
    });

    it('undo / redo restore the polyline and its segment index', () => {
        const d = new Drawing();
        const id = sample(d);
        const seg = poly(d, id).segs[2]?.id ?? 0;
        d.undo();
        expect(d.geo(seg)).toBeUndefined();
        d.redo();
        expect(d.ownerOf(seg)).toBe(id);
    });
});

describe('draw polyline PY', () => {
    it('line segments, Enter commits an open polyline; C closes', () => {
        const ed = editor(false);
        cmd(ed, 'py', '0,0', '100,0', '100,50', '');
        let e = poly(ed.drawing);
        expect(e.closed).toBe(false);
        expect(kinds(e)).toBe('ll');
        cmd(ed, '200,0', '300,0', '300,50', 'c');
        e = [...ed.drawing.entities()].at(-1) as PolylineEnt;
        expect(e.closed).toBe(true);
        expect(e.segs).toHaveLength(3);
    });

    it('undo last segment (U) and Escape commits what is drawn', () => {
        const ed = editor(false);
        cmd(ed, 'py', '0,0', '10,0', '10,10', '20,10', 'u');
        expect(ed.drawing.entityCount).toBe(0);
        ed.escape();
        const e = poly(ed.drawing);
        expect(e.v).toHaveLength(3);
        near(verts(ed.drawing)[2], { x: 10, y: 10 });
    });

    it('tangent arc continues the last direction; the tangent constraint is added', () => {
        const ed = editor();
        cmd(ed, 'py', '0,0', '100,0', 't', '100,100', '');
        const d = ed.drawing;
        const e = poly(d);
        expect(kinds(e)).toBe('la');
        const arc = segPart(d, e, 1);
        if (arc.k !== 'arc') throw new Error('arc expected');
        near(arc.c, { x: 100, y: 50 });
        expect(arc.sweep).toBeCloseTo(Math.PI, 9);
        expect(d.constraints().filter((c) => c.type === 'tan')).toHaveLength(1);
    });

    it('arc by radius (side option) and arc 3 points', () => {
        const ed = editor(false);
        cmd(ed, 'py', 'mode=radius', 'radius=50', 'dir=right', '0,0', '100,0', 'a', '150,50', '100,100', '');
        const d = ed.drawing;
        const e = poly(d);
        expect(kinds(e)).toBe('aa');
        const a1 = segPart(d, e, 0), a2 = segPart(d, e, 1);
        if (a1.k !== 'arc' || a2.k !== 'arc') throw new Error('arcs expected');
        expect(a1.r).toBeCloseTo(50, 9);
        near(a1.c, { x: 50, y: 0 });
        expect(a1.rev).toBe(true); // Right side = clockwise
        near(a2.c, { x: 100, y: 50 });
        expect(a2.r).toBeCloseTo(50, 9);
    });

    it('a point farther than the arc diameter is refused in radius mode', () => {
        const ed = editor(false);
        cmd(ed, 'py', 'mode=radius', 'radius=10', '0,0', '100,0');
        expect(errors(ed).some((m) => m.includes('farther'))).toBe(true);
    });
});

describe('shapes', () => {
    it('RE makes a closed polyline with H/V constraints; rounded corners option', () => {
        const ed = editor();
        cmd(ed, 're', '0,0', '40,20');
        const d = ed.drawing;
        expect(d.constraints().map((c) => c.type).sort()).toEqual(['hor', 'hor', 'ver', 'ver']);
        ed.escape();
        cmd(ed, 're', 'round=5', '100,0', '140,20');
        const e = [...d.entities()].at(-1) as PolylineEnt;
        expect(kinds(e)).toBe('alalalal');
        expect(polyLength(d, e)).toBeCloseTo(2 * (30 + 10) + 2 * Math.PI * 5, 6);
        const types = d.constraints().filter((c) => c.type === 'tan' || c.type === 'eq').map((c) => c.type);
        expect(types.filter((t) => t === 'tan')).toHaveLength(8);
        expect(types.filter((t) => t === 'eq')).toHaveLength(3);
        expect(ed.solve.analysis?.conflicting.size ?? 0).toBe(0);
        cmd(ed, 'round=0'); // Shape options last for the session
    });

    it('RS places a sized, rotated rectangle by its anchor; R3 from 3 points', () => {
        const ed = editor(false);
        cmd(ed, 'rs', 'w=40', 'h=20', 'angle=90', 'ref=1,1', '0,0');
        const v = verts(ed.drawing);
        const xs = v.map((p) => p.x), ys = v.map((p) => p.y);
        expect(Math.min(...xs)).toBeCloseTo(-10, 9);
        expect(Math.max(...ys)).toBeCloseTo(20, 9);
        ed.escape();
        cmd(ed, 'r3', '0,0', '30,30', '0,60');
        const e = [...ed.drawing.entities()].at(-1) as PolylineEnt;
        const w = polyVertices(ed.drawing, e);
        expect(dist(w[0] ?? { x: 0, y: 0 }, w[1] ?? { x: 0, y: 0 })).toBeCloseTo(Math.hypot(30, 30), 9);
        expect(polyArea(ed.drawing, e)).toBeCloseTo(Math.hypot(30, 30) * Math.hypot(30, 30), 6);
    });

    it('PG1-PG4 make regular polygons; PT a star', () => {
        const ed = editor(false);
        const d = ed.drawing;
        const lastPoly = (): Readonly<PolylineEnt> =>
            [...d.entities()].filter((x) => x.type === 'polyline').at(-1) as PolylineEnt;
        const sides = (e: Readonly<PolylineEnt>): number[] => e.segs.map((_, i) => {
            const p = segPart(d, e, i);
            return p.k === 'seg' ? dist(p.a, p.b) : 0;
        });
        cmd(ed, 'pg1', 'n=6', '0,0', '10,0');
        let e = lastPoly();
        expect(e.v).toHaveLength(6);
        for (const s of sides(e)) expect(s).toBeCloseTo(10, 9);
        ed.escape();
        cmd(ed, 'pg2', 'n=5', '0,0', '10,0');
        for (const s of sides(lastPoly())) expect(s).toBeCloseTo(10, 9);
        ed.escape();
        cmd(ed, 'pg3', 'n=4', '0,0', '5,0');
        e = lastPoly();
        for (const s of sides(e)) expect(s).toBeCloseTo(10, 9);
        ed.escape();
        cmd(ed, 'pg4', 'n=6', '0,0', '0,20');
        e = lastPoly();
        const ys = polyVertices(d, e).map((p) => p.y);
        expect(Math.max(...ys) - Math.min(...ys)).toBeCloseTo(20, 9);
        ed.escape();
        cmd(ed, 'pt', 'n=5', 'ratio=0.4', '0,0', '0,10');
        e = lastPoly();
        expect(e.v).toHaveLength(10);
        const r = polyVertices(d, e).map((p) => Math.hypot(p.x, p.y));
        expect(r[0]).toBeCloseTo(10, 9);
        expect(r[1]).toBeCloseTo(4, 9);
    });

    it('a constrained regular polygon stays regular when a vertex is dragged by the solver', () => {
        const ed = editor();
        cmd(ed, 'pg1', 'n=6', 'cons=on', '0,0', '10,0');
        const d = ed.drawing;
        const e = poly(d);
        expect(d.constraints().some((c) => c.type === 'hor')).toBe(false); // No auto H/V on a constrained shape
        const v0 = e.v[0] ?? 0;
        d.transact('move', (tx: Tx) => { tx.movePoint(v0, 12, 0); }, { pin: [v0] });
        const v = polyVertices(d, poly(d));
        const s = v.map((p, i) => dist(p, v[(i + 1) % v.length] ?? p));
        for (const x of s) expect(x).toBeCloseTo(s[0] ?? 0, 6); // Still equal sides
        near(v[0], { x: 12, y: 0 }, 6);
        expect(s[0]).toBeGreaterThan(10.5); // It grew with the dragged corner
        const c = v.reduce((m, p) => ({ x: m.x + p.x / v.length, y: m.y + p.y / v.length }), { x: 0, y: 0 });
        const r = v.map((p) => dist(p, c));
        for (const x of r) expect(x).toBeCloseTo(r[0] ?? 0, 6); // Still on one circle
        expect(ed.solve.analysis?.conflicting.size ?? 0).toBe(0);
    });

    it('rotating a constrained odd polygon keeps all its constraints (owner report 2026-12-13)', async () => {
        const ed = editor();
        cmd(ed, 'pg1', 'n=5', 'cons=on', '0,0', '10,0');
        ed.escape();
        const d = ed.drawing;
        const e = poly(d);
        ed.setSelection([e.id]);
        cmd(ed, 'rot+'); // Rotate 90 degrees about the selection box center (not the circle center)
        await ed.pendingTransform;
        expect(d.constraints().filter((c) => c.disabled)).toHaveLength(0);
        const v = verts(d, e.id);
        const circle = [...d.entities()].find((x) => x.type === 'circle');
        if (circle?.type !== 'circle') throw new Error('circle');
        const c = P(d, circle.c);
        for (const p of v) expect(dist(p, c)).toBeCloseTo(circle.r, 6); // Corners still on the circle
        expect(ed.solve.analysis?.redundant.size ?? 0).toBe(0);
    });

    it('constraints off: no shape constraints or helpers (global auto H/V still applies)', () => {
        const ed = editor(false);
        cmd(ed, 'pg1', 'cons=off', '0,0', '10,0');
        expect(ed.drawing.constraints().filter((c) => c.type === 'on' || c.type === 'eq')).toHaveLength(0);
        expect(ed.drawing.entityCount).toBe(1);
        cmd(ed, 'cons=on');
    });
});

describe('join, explode, polyline from segments', () => {
    it('OC joins connected lines and arcs (constraints mapped, gaps reported)', () => {
        const ed = editor(false);
        const d = ed.drawing;
        let l1 = 0, l2 = 0, l3 = 0, far = 0;
        d.transact('t', (tx) => {
            l1 = addLine(tx, { x: 0, y: 0 }, { x: 10, y: 0 });
            l2 = addLine(tx, { x: 10, y: 0 }, { x: 10, y: 10 });
            l3 = addLine(tx, { x: 0, y: 10 }, { x: 10, y: 10 }); // Reversed direction
            far = addLine(tx, { x: 50, y: 50 }, { x: 60, y: 50 }); // Gap
            tx.addConstraint({ type: 'hor', l: l1 });
            tx.addConstraint({ type: 'ver', l: l2 });
        });
        ed.setSelection([l1, l2, l3, far]);
        const r = ed.joinSelection();
        expect(r?.polylines).toHaveLength(1);
        expect(r?.unjoined).toEqual([far]);
        const e = poly(d, r?.polylines[0]);
        expect(e.segs.map((g) => g.id).sort()).toEqual([l1, l2, l3].sort());
        expect(e.v).toHaveLength(4);
        expect(d.constraints().map((c) => d.ownerOf(c.type === 'hor' || c.type === 'ver' ? c.l : 0))).toEqual([e.id,
            e.id]);
        expect(ed.messages.at(-1)?.text).toContain('1 not connected');
    });

    it('XP explodes into lines and arcs; constraints on segments are mapped back', () => {
        const d = new Drawing();
        const id = sample(d);
        const e = poly(d, id);
        const s0 = e.segs[0]?.id ?? 0;
        d.transact('c', (tx) => { tx.addConstraint({ type: 'hor', l: s0 }); });
        let made: Id[] = [];
        d.transact('x', (tx) => { made = explodePolylines(tx, [id]); });
        expect(made).toEqual(e.segs.map((g) => g.id));
        expect(made.map((m) => d.entity(m)?.type)).toEqual(['line', 'arc', 'line']);
        const c = d.constraints()[0];
        expect(c?.type === 'hor' && c.l === s0).toBe(true);
        // Shared vertices: the exploded pieces stay connected.
        const l0 = d.entity(made[0] ?? 0), a1 = d.entity(made[1] ?? 0);
        if (l0?.type !== 'line' || a1?.type !== 'arc') throw new Error('types');
        expect(l0.p2 === a1.e || l0.p2 === a1.s).toBe(true);
        // Join again gives the same shape.
        let back: Id[] = [];
        d.transact('j', (tx) => { back = joinEntities(tx, made).polylines; });
        expect(polyLength(d, poly(d, back[0]))).toBeCloseTo(polyLength(d, e), 9);
    });

    it('OG walks the chain from a clicked entity', () => {
        const ed = editor(false);
        const d = ed.drawing;
        d.transact('t', (tx) => {
            addLine(tx, { x: 0, y: 0 }, { x: 10, y: 0 });
            addLine(tx, { x: 10, y: 0 }, { x: 10, y: 10 });
            addLine(tx, { x: 10, y: 10 }, { x: 20, y: 10 });
            addLine(tx, { x: 100, y: 0 }, { x: 110, y: 0 });
        });
        cmd(ed, 'og');
        click(ed, 5, 0);
        expect([...d.entities()].map((e) => e.type).sort()).toEqual(['line', 'polyline']);
        expect(poly(d).segs).toHaveLength(3);
    });
});

describe('polyline editing', () => {
    const square = (d: Drawing, closed = true): Id => d.transact('sq', (tx) => addPolyline(tx,
        [{ x: 0, y: 0 }, { x: 10, y: 0 }, { x: 10, y: 10 }, { x: 0, y: 10 }], [0, 0, 0, 0], closed));

    it('OE closes, OJ opens; coincident ends become one vertex', () => {
        const d = new Drawing();
        const id = square(d, false);
        d.transact('c', (tx) => { setClosed(tx, id, true); });
        expect(poly(d, id).segs).toHaveLength(4);
        d.transact('o', (tx) => { setClosed(tx, id, false); });
        expect(poly(d, id).segs).toHaveLength(3);
        const id2 = d.transact('p', (tx) => addPolyline(tx, [{ x: 0, y: 0 }, { x: 5, y: 0 }, { x: 5, y: 5 }, { x: 0,
            y: 0.0000001 }],
            [0, 0, 0], false));
        d.transact('c', (tx) => { setClosed(tx, id2, true); });
        expect(poly(d, id2).v).toHaveLength(3);
    });

    it('RV reverses direction keeping segment ids; OR relocates the start point', () => {
        const d = new Drawing();
        const id = sample(d);
        const before = poly(d, id);
        const len = polyLength(d, before);
        d.transact('r', (tx) => { reversePoly(tx, id); });
        const e = poly(d, id);
        expect(e.segs.map((g) => g.id)).toEqual([...before.segs].reverse().map((g) => g.id));
        expect(polyLength(d, e)).toBeCloseTo(len, 9);
        near(verts(d, id)[0], { x: 0, y: 100 });
        const sq = square(d);
        const v2 = poly(d, sq).v[2] ?? 0;
        d.transact('s', (tx) => { setStart(tx, sq, v2); });
        expect(poly(d, sq).v[0]).toBe(v2);
        expect(polyArea(d, poly(d, sq))).toBeCloseTo(100, 9);
    });

    it('OA inserts, OP appends, OD deletes nodes; OB removes the nodes between two', () => {
        const d = new Drawing();
        const id = square(d, false); // 4 vertices, 3 segments
        d.transact('a', (tx) => { insertNode(tx, id, 0, { x: 4, y: 3 }); });
        near(verts(d, id)[1], { x: 4, y: 0 });
        d.transact('p', (tx) => { appendNode(tx, id, { x: -10, y: 10 }, false); });
        expect(poly(d, id).v).toHaveLength(6);
        const nv = poly(d, id).v[1] ?? 0;
        d.transact('d', (tx) => { deleteNode(tx, id, nv); });
        expect(poly(d, id).v).toHaveLength(5);
        const e = poly(d, id);
        let n = 0;
        d.transact('b', (tx) => { n = deleteBetween(tx, id, e.v[0] ?? 0, e.v[3] ?? 0); });
        expect(n).toBe(2);
        near(verts(d, id)[1], { x: 0, y: 10 });
    });

    it('OT trims two segments to their intersection', () => {
        const d = new Drawing();
        const id = d.transact('p', (tx) => addPolyline(tx, [{ x: 0, y: 0 }, { x: 10, y: 0 }, { x: 10, y: 5 },
            { x: 15, y: 5 },
            { x: 15, y: 10 }], [0, 0, 0, 0], false));
        d.transact('t', (tx) => { trimSegments(tx, id, 0, 3); }); // Line y=0 and line x=15
        const v = verts(d, id);
        expect(v).toHaveLength(3);
        near(v[1], { x: 15, y: 0 });
    });

    it('OX toggles a segment between line and arc; arc segments to lines; OS simplifies', () => {
        const d = new Drawing();
        const id = square(d, false);
        d.transact('x', (tx) => { toggleSegType(tx, id, 1, Math.PI); });
        let e = poly(d, id);
        expect(kinds(e)).toBe('lal');
        const a = segPart(d, e, 1);
        expect(a.k === 'arc' && a.r).toBeCloseTo(5, 9);
        let n = 0;
        d.transact('l', (tx) => { n = arcsToLines(tx, id, 4); });
        e = poly(d, id);
        expect(n).toBe(1);
        expect(kinds(e)).toBe('llllll');
        // Collinear segments merge.
        const id2 = d.transact('p', (tx) => addPolyline(tx, [{ x: 0, y: 0 }, { x: 5, y: 0 }, { x: 10, y: 0 },
            { x: 10, y: 10 }],
            [0, 0, 0], false));
        d.transact('s', (tx) => { n = simplifyPoly(tx, id2, 1e-6); });
        expect(n).toBe(1);
        expect(poly(d, id2).v).toHaveLength(3);
    });

    it('editing click tools: OA on a segment, OD on a vertex', () => {
        const ed = editor(false);
        ed.view.scale = 10; // End points far enough from the click for snapping
        const d = ed.drawing;
        const id = square(d);
        cmd(ed, 'oa');
        click(ed, 5, 0);
        expect(poly(d, id).v).toHaveLength(5);
        ed.escape();
        cmd(ed, 'od');
        click(ed, 10, 10);
        expect(poly(d, id).v).toHaveLength(4);
        expect(errors(ed)).toEqual([]);
    });

    it('selection commands work on selected polylines (RV, OJ)', () => {
        const ed = editor(false);
        const d = ed.drawing;
        const id = square(d);
        ed.setSelection([id]);
        cmd(ed, 'oj');
        expect(poly(d, id).closed).toBe(false);
        cmd(ed, 'rv');
        near(verts(d, id)[0], { x: 0, y: 10 });
    });
});

describe('constraints on polyline vertices and segments', () => {
    it('H, perpendicular and a length dimension on segments solve; a vertex can be fixed', () => {
        const ed = editor();
        const d = ed.drawing;
        const id = d.transact('p', (tx) => addPolyline(tx, [{ x: 0, y: 0 }, { x: 10, y: 1 }, { x: 12, y: 9 }], [0,
            0], false));
        const e = poly(d, id);
        const [s0, s1] = e.segs.map((g) => g.id);
        d.transact('c', (tx) => {
            tx.addConstraint({ type: 'fix', p: e.v[0] ?? 0 });
            tx.addConstraint({ type: 'hor', l: s0 ?? 0 });
            tx.addConstraint({ type: 'perp', l1: s0 ?? 0, l2: s1 ?? 0 });
            tx.addConstraint({ type: 'dist', a: e.v[0] ?? 0, b: e.v[1] ?? 0, expr: '20', driving: true, label: [0,
                5] });
        });
        const v = verts(d, id);
        near(v[0], { x: 0, y: 0 }, 6);
        near(v[1], { x: 20, y: 0 }, 6);
        expect(v[2]?.x).toBeCloseTo(20, 6);
        // State colors: the polyline is fully constrained only when all segments are.
        expect(ed.solve.entityState(id)).toBe('free');
        d.transact('c', (tx) => {
            tx.addConstraint({ type: 'dist', a: e.v[1] ?? 0, b: e.v[2] ?? 0, expr: '10', driving: true, label: [0, 5] });
        });
        ed.solve.finishWork(d);
        expect(ed.solve.entityState(e.segs[0]?.id ?? 0)).toBe('full');
        expect(ed.solve.entityState(id)).toBe('full');
    });

    it('an arc segment follows its moved vertex (the arc stays an arc)', () => {
        const ed = editor();
        const d = ed.drawing;
        const id = d.transact('p', (tx) => addPolyline(tx, [{ x: 0, y: 0 }, { x: 10, y: 0 }], [1], false));
        const e = poly(d, id);
        d.transact('m', (tx) => { tx.movePoint(e.v[1] ?? 0, 20, 0); }, { pin: [e.v[1] ?? 0] });
        const g = e.segs[0];
        if (g?.k !== 'arc') throw new Error('arc');
        const c = P(d, g.c);
        const ge = arcGeom(c, P(d, e.v[0] ?? 0), P(d, e.v[1] ?? 0));
        expect(dist(c, P(d, e.v[0] ?? 0))).toBeCloseTo(ge.r, 6);
        expect(dist(c, P(d, e.v[1] ?? 0))).toBeCloseTo(ge.r, 6);
    });

    it('deleting a polyline removes the constraints on its segments', () => {
        const d = new Drawing();
        const id = sample(d);
        d.transact('c', (tx) => { tx.addConstraint({ type: 'hor', l: poly(d, id).segs[0]?.id ?? 0 }); });
        d.transact('del', (tx) => { tx.removeEntities([id]); });
        expect(d.constraints()).toHaveLength(0);
        expect(d.points.size).toBe(0);
    });
});

describe('readout and property editor', () => {
    it('readout shows the segment under the cursor, total length and area', () => {
        const d = new Drawing();
        const id = d.transact('p', (tx) => addPolyline(tx, [{ x: 0, y: 0 }, { x: 30, y: 0 }, { x: 30, y: 40 }], [0,
            0, 0], true));
        const r = entityReadout(d, poly(d, id), 3, { x: 30, y: 20 });
        expect(r.slice(0, 2)).toEqual(['Polyline ' + id, 'Segment 2 / 3']);
        expect(r).toContain('Length: 40');
        expect(r).toContain('Total length: 120');
        expect(r).toContain('Area: 600');
    });

    it('properties: vertices, closed, total length, area; editing a vertex and the closed flag', () => {
        const d = new Drawing();
        const id = d.transact('p', (tx) => addPolyline(tx, [{ x: 0, y: 0 }, { x: 30, y: 0 }, { x: 30, y: 40 }], [0,
            0], false));
        const fs = getProperties(d, new Set([id]));
        const val = (k: string): unknown => fs.find((f) => f.key === k)?.value;
        expect(val('type')).toBe('Polyline ' + id);
        expect(val('vertices')).toBe('3');
        expect(val('v2x')).toBe('30');
        applyProperty(d, new Set([id]), 'v3y', '50', ev);
        near(verts(d, id)[2], { x: 30, y: 50 });
        applyProperty(d, new Set([id]), 'closed', true, ev);
        expect(poly(d, id).closed).toBe(true);
        const area = getProperties(d, new Set([id])).find((f) => f.key === 'area')?.value;
        expect(area).toBe('750');
    });
});

// Run a Python snippet with ezdxf; returns parsed JSON printed by the snippet.
function py(code: string, ...args: string[]): unknown {
    const r = spawnSync('python', ['-P', '-c', code, ...args], { encoding: 'utf8' });
    if (r.status !== 0) throw new Error('python failed: ' + r.stderr);
    return JSON.parse(r.stdout);
}

describe('DXF polylines', () => {
    it('export: 2D POLYLINE with bulges that ezdxf reads back; import of the same file', () => {
        const d = new Drawing();
        const id = d.transact('p', (tx) => addPolyline(tx, [{ x: 0, y: 0 }, { x: 100, y: 0 }, { x: 100, y: 100 },
            { x: 0, y: 100 }], [0, 1, 0, -0.5], true));
        const file = join(tmp, 'poly.dxf');
        const text = writeDxfR12(d).text;
        writeFileSync(file, text);
        const res = py(`
import ezdxf, json, sys
doc = ezdxf.readfile(sys.argv[1])
aud = doc.audit()
out = []
for e in doc.modelspace():
    if e.dxftype() == 'POLYLINE':
        out.append({'closed': e.is_closed, 'v': [[v.dxf.location.x, v.dxf.location.y, v.dxf.get('bulge',
            0)] for v in e.vertices]})
print(json.dumps({'errors': len(aud.errors), 'p': out}))
`, file) as { errors: number; p: { closed: boolean; v: number[][] }[] };
        expect(res.errors).toBe(0);
        expect(res.p).toHaveLength(1);
        expect(res.p[0]?.closed).toBe(true);
        expect(res.p[0]?.v.map((x) => x[2])).toEqual([0, 1, 0, -0.5]);
        const d2 = new Drawing();
        importDxf(d2, parseDxf(text), 1);
        const e2 = poly(d2);
        expect(polyLength(d2, e2)).toBeCloseTo(polyLength(d, poly(d, id)), 9);
        expect(polyArea(d2, e2)).toBeCloseTo(polyArea(d, poly(d, id)) ?? 0, 6);
    });

    it('import: LWPOLYLINE and 2D POLYLINE with bulges written by ezdxf', () => {
        const file = join(tmp, 'lw.dxf');
        py(`
import ezdxf, sys, json
doc = ezdxf.new('R2018')
msp = doc.modelspace()
msp.add_lwpolyline([(0, 0, 0), (10, 0, 1), (10, 10, 0)], format='xyb', close=False)
msp.add_polyline2d([(20, 0), (30, 0), (30, 10)], close=True)
doc.saveas(sys.argv[1])
print(json.dumps(1))
`, file);
        const d = new Drawing();
        const { report } = importDxf(d, parseDxf(readFileSync(file, 'utf8')), 1);
        expect(report.entities).toBe(2);
        const ps = [...d.entities()].filter((e): e is PolylineEnt & Entity => e.type === 'polyline');
        expect(ps).toHaveLength(2);
        const [lw, p2] = ps;
        if (!lw || !p2) throw new Error('missing');
        expect(kinds(lw)).toBe('la');
        expect(polyLength(d, lw)).toBeCloseTo(10 + 5 * Math.PI, 9);
        expect(p2.closed).toBe(true);
        expect(polyArea(d, p2)).toBeCloseTo(50, 9);
    });
});
