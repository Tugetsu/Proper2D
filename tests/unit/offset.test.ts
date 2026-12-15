// Phase 6: offset OF / OH, round RN and chamfer CH (with their constraints).

import { beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { Editor, type Mods } from '../../src/app/editor';
import { arcGeom, P } from '../../src/core/entities';
import { dist } from '../../src/core/geom';
import { polyParts, polyVertices } from '../../src/core/poly';
import type { Entity, Id, Pt } from '../../src/core/types';
import { loadPlaneGcs } from '../../src/solver/planegcs';
import { Solver } from '../../src/solver/system';
import { addArc, addCircle, addLine, addPolyline } from '../../src/tools/create';

const NO: Mods = { shift: false, ctrl: false, alt: false };
let solver: Solver;
beforeAll(async () => { solver = new Solver(await loadPlaneGcs()); });

let ed: Editor;
beforeEach(() => {
    ed = new Editor();
    ed.setSolver(solver);
    ed.view.setSize(1000, 800);
    ed.view.scale = 4;
    ed.view.cx = 50;
    ed.view.cy = 50;
    ed.setSnapMode('free');
});

const cmd = (...lines: string[]): void => { for (const l of lines) ed.submit(l); };
function click(x: number, y: number): void {
    const s = ed.view.toScreen({ x, y });
    ed.pointerMove(s.x, s.y);
    ed.pointerDown(s.x, s.y, 0, NO);
    ed.pointerUp(s.x, s.y, 0, NO);
}
const ents = (): Readonly<Entity>[] => [...ed.drawing.entities()];
const errors = (): string[] => ed.messages.filter((m) => m.level === 'error').map((m) => m.text);
const near = (a: Pt | undefined, b: Pt, digits = 6): void => {
    expect(a?.x).toBeCloseTo(b.x, digits);
    expect(a?.y).toBeCloseTo(b.y, digits);
};
const line = (ax: number, ay: number, bx: number, by: number): Id =>
    ed.drawing.transact('l', (tx) => addLine(tx, { x: ax, y: ay }, { x: bx, y: by }));
function lineEnds(id: Id): Pt[] {
    const e = ed.drawing.entity(id);
    return e?.type === 'line' ? [P(ed.drawing, e.p1), P(ed.drawing, e.p2)] : [];
}

describe('offset', () => {
    it('OF offsets lines, arcs and circles to the clicked side, with copies', () => {
        line(0, 0, 40, 0);
        cmd('of', 'd=5');
        click(20, 1);
        ed.enter(); // OK
        const l2 = ents().at(-1);
        expect(l2?.type).toBe('line');
        near(lineEnds(l2?.id ?? 0)[0], { x: 0, y: 5 });
        ed.drawing.transact('c', (tx) => addCircle(tx, { x: 80, y: 0 }, 10));
        ed.setSelection([]);
        cmd('of', 'd=5');
        click(80, 9); // Inside: smaller
        ed.enter();
        const c2 = ents().at(-1);
        expect(c2?.type === 'circle' ? c2.r : 0).toBeCloseTo(5, 9);
        ed.setSelection([]);
        ed.drawing.transact('a', (tx) => addArc(tx, { x: 0, y: 60 }, 10, 0, Math.PI));
        cmd('of', 'n=3', 'd=2');
        click(0, 71); // Outside
        ed.enter();
        const arcs = ents().flatMap((e) => (e.type === 'arc' ? [e] : [])).slice(1);
        expect(arcs.map((a) => dist(P(ed.drawing, a.c), P(ed.drawing, a.s))))
            .toEqual([12, 14, 16].map((r) => expect.closeTo(r, 9) as unknown as number));
        ed.setSelection([]);
        cmd('of', 'd=20');
        click(80, 9);
        expect(ed.tool?.dialog()).toMatchObject({ canApply: false, hint: 'The offset is larger than the radius' });
        ed.enter();
        expect(errors().at(-1)).toMatch(/larger than the radius/);
    });

    it('OF on a closed polyline: a rectangle offset outward has mitered corners', () => {
        ed.drawing.transact('p', (tx) => addPolyline(tx, [{ x: 0, y: 0 }, { x: 40, y: 0 }, { x: 40, y: 20 },
            { x: 0, y: 20 }], [0, 0, 0, 0], true));
        cmd('of', 'd=5');
        click(20, -1); // Outside (right of the CCW path)
        ed.enter();
        const p = ents().at(-1);
        if (p?.type !== 'polyline') throw new Error('polyline');
        const v = polyVertices(ed.drawing, p);
        expect(v).toHaveLength(4);
        near(v[0], { x: -5, y: -5 });
        near(v[2], { x: 45, y: 25 });
        expect(p.closed).toBe(true);
    });

    it('OF on a polyline with an arc keeps the arc concentric; OH goes through a point', () => {
        const id = ed.drawing.transact('p', (tx) => addPolyline(tx, [{ x: 0, y: 0 }, { x: 40, y: 0 }, { x: 40, y: 20 }],
            [0, Math.tan(Math.PI / 8) * -1, 0], false));
        const src = ed.drawing.entity(id);
        if (src?.type !== 'polyline') throw new Error('polyline');
        const arc0 = polyParts(ed.drawing, src)[1];
        cmd('of', 'd=2');
        click(20, 1); // Left of the path
        ed.enter();
        const p = ents().at(-1);
        if (p?.type !== 'polyline' || arc0?.k !== 'arc') throw new Error('polyline');
        const parts = polyParts(ed.drawing, p);
        expect(parts.map((q) => q.k)).toEqual(['seg', 'arc']);
        const a = parts[1];
        if (a?.k !== 'arc') throw new Error('arc');
        near(a.c, arc0.c);
        expect(Math.abs(a.r - arc0.r)).toBeCloseTo(2, 9);
        ed.escape();
        const l = line(0, 100, 40, 100);
        cmd('oh');
        click(20, 100);
        click(10, 107);
        const o = ents().at(-1);
        expect(o?.id).not.toBe(l);
        near(lineEnds(o?.id ?? 0)[0], { x: 0, y: 107 });
    });
});

describe('round and chamfer', () => {
    it('RN on drawn lines keeps their H / V constraints and its radius (found in the Phase 6 E2E)', () => {
        cmd('li', '0,0', '60,0', '', 'li', '50,-10', '50,40', '', 'rm');
        click(50, -5); // Trim: the vertical line's piece below the horizontal one goes
        ed.escape();
        ed.escape();
        cmd('rn', 'r=8');
        click(30, 0);
        click(50, 20);
        const cs = ed.drawing.constraints();
        expect(cs.filter((c) => c.disabled)).toEqual([]);
        expect(cs.map((c) => c.type).sort()).toEqual(['hor', 'rad', 'tan', 'tan', 'ver']);
        const arc = ents().find((e) => e.type === 'arc');
        if (arc?.type !== 'arc') throw new Error('no arc');
        expect(dist(P(ed.drawing, arc.c), P(ed.drawing, arc.s))).toBeCloseTo(8, 6);
        expect(ed.messages.filter((m) => m.level === 'warn' || m.level === 'error')).toEqual([]);
    });

    it('RN on two lines: tangent arc of the radius, lines trimmed and connected, constraints added', () => {
        const a = line(0, 0, 40, 0), b = line(40, 0, 40, 40);
        // Separate end points: the corner is not shared.
        cmd('rn', 'r=10');
        click(20, 0);
        click(40, 20);
        expect(errors()).toEqual([]);
        const arc = ents().find((e) => e.type === 'arc');
        if (arc?.type !== 'arc') throw new Error('arc');
        const g = arcGeom(P(ed.drawing, arc.c), P(ed.drawing, arc.s), P(ed.drawing, arc.e));
        expect(g.r).toBeCloseTo(10, 6);
        near(g.c, { x: 30, y: 10 });
        near(lineEnds(a)[1], { x: 30, y: 0 });
        near(lineEnds(b)[0], { x: 40, y: 10 });
        const ea = ed.drawing.entity(a), eb = ed.drawing.entity(b);
        expect(ea?.type === 'line' && [arc.s, arc.e].includes(ea.p2)).toBe(true);
        expect(eb?.type === 'line' && [arc.s, arc.e].includes(eb.p1)).toBe(true);
        expect(ed.drawing.constraints().map((c) => c.type).sort()).toEqual(['rad', 'tan', 'tan']);
        expect(ed.solve.analysis?.ok).toBe(true);
        expect(ed.solve.analysis?.redundant.size).toBe(0);
        // Changing the radius dimension keeps the arc tangent.
        const rad = ed.drawing.constraints().find((c) => c.type === 'rad');
        ed.setDimExpr(rad?.id ?? 0, '5');
        const g2 = arcGeom(P(ed.drawing, arc.c), P(ed.drawing, arc.s), P(ed.drawing, arc.e));
        expect(g2.r).toBeCloseTo(5, 6);
        const [la1, la2] = lineEnds(a);
        if (!la1 || !la2) throw new Error('line');
        const dLine = Math.abs((la2.x - la1.x) * (la1.y - g2.c.y) - (la1.x - g2.c.x) * (la2.y - la1.y)) / dist(la1, la2);
        expect(dLine).toBeCloseTo(5, 6); // Still tangent
    });

    it('RN on a rectangle corner (polyline): an arc segment with tangents and radius', () => {
        cmd('re', '0,0', '40,20');
        ed.escape();
        const p = ents().find((e) => e.type === 'polyline');
        if (p?.type !== 'polyline') throw new Error('polyline');
        cmd('rn', 'r=5');
        click(20, 0);
        click(40, 10);
        expect(errors()).toEqual([]);
        const after = ed.drawing.entity(p.id);
        if (after?.type !== 'polyline') throw new Error('polyline');
        expect(after.segs.map((g) => g.k).join('')).toContain('arc');
        expect(after.v).toHaveLength(5);
        const arc = polyParts(ed.drawing, after).find((q) => q.k === 'arc');
        if (arc?.k !== 'arc') throw new Error('arc');
        near(arc.c, { x: 35, y: 5 });
        expect(ed.solve.analysis?.ok).toBe(true);
        expect(ed.solve.analysis?.redundant.size).toBe(0);
        cmd('r=50');
        click(20, 20);
        click(0, 10);
        expect(errors().at(-1)).toMatch(/Too large/);
    });

    it('RN without trim leaves the lines; CH cuts a corner with two distances', () => {
        line(0, 0, 40, 0);
        line(40, 0, 40, 40);
        cmd('rn', 'r=10', 'trim=no');
        click(20, 0);
        click(40, 20);
        expect(ents().filter((e) => e.type === 'line').map((e) => lineEnds(e.id)[1]?.x)).toEqual([40, 40]);
        ed.escape();
        ed.escape();
        const a = line(100, 0, 140, 0), b = line(140, 0, 140, 40);
        cmd('ch', 'd1=5', 'd2=10');
        click(120, 0);
        click(140, 20);
        near(lineEnds(a)[1], { x: 135, y: 0 });
        near(lineEnds(b)[0], { x: 140, y: 10 });
        const c = ents().filter((e) => e.type === 'line').at(-1); // The corner point comes last
        expect(c?.type).toBe('line');
        const ce = ed.drawing.entity(c?.id ?? 0), ea = ed.drawing.entity(a);
        expect(ce?.type === 'line' && ea?.type === 'line' && ce.p1 === ea.p2).toBe(true);
    });
});

describe('draw order, duplicates, zero length, property painter', () => {
    it('MF / MB change the draw order of the selection (saved in the file order)', () => {
        const a = line(0, 0, 10, 0), b = line(0, 5, 10, 5), c = line(0, 10, 10, 10);
        ed.setSelection([a]);
        cmd('mf');
        expect(ed.drawing.entityIds()).toEqual([b, c, a]);
        ed.setSelection([c]);
        cmd('mb');
        expect(ed.drawing.entityIds()).toEqual([c, b, a]);
        ed.drawing.undo();
        expect(ed.drawing.entityIds()).toEqual([b, c, a]);
    });

    it('MD selects repeated entities (also reversed lines); MZ selects zero-length ones', () => {
        const a = line(0, 0, 10, 0);
        const b = line(10, 0, 0, 0);
        const c = line(0, 5, 10, 5);
        ed.drawing.transact('c', (tx) => { addCircle(tx, { x: 50, y: 0 }, 3); addCircle(tx, { x: 50, y: 0 }, 3); });
        cmd('md');
        const circles = ents().filter((e) => e.type === 'circle').map((e) => e.id);
        expect([...ed.selection].sort((x, y) => x - y)).toEqual([b, circles[1]].sort((x, y) => (x ?? 0) - (y ?? 0)));
        expect(ed.selection.has(a) || ed.selection.has(c)).toBe(false);
        ed.setSelection([]);
        const z = ed.drawing.transact('z', (tx) => tx.addEntity({ type: 'line', p1: tx.addPoint(70, 0), p2: tx.addPoint(70, 0) }));
        cmd('mz');
        expect([...ed.selection]).toEqual([z]);
    });

    it('PI copies layer, color, linetype, lineweight and linetype scale', () => {
        const a = line(0, 0, 10, 0), b = line(0, 5, 10, 5);
        ed.drawing.transact('attrs', (tx) => {
            tx.updateEntity(a, { color: '#ff0000', linetype: 'DASHED', lineweight: 0.5, ltscale: 2 });
        });
        cmd('pi'); // No tool takes a value: the command, not the number
        expect(ed.tool?.id).toBe('pi');
        click(5, 0);
        click(5, 5);
        expect(ed.drawing.entity(b)).toMatchObject({ color: '#ff0000', linetype: 'DASHED', lineweight: 0.5, ltscale: 2 });
    });
});
