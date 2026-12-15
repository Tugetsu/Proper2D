// Phase 7 tools through the editor: ellipses EP EA EI ED, splines SP SL, fit point
// editing NI NA NR, simplify NP, Bezier pen BP, smooth joint KG, stretch modifier.

import { beforeAll, describe, expect, it } from 'vitest';
import { Editor, type Mods } from '../../src/app/editor';
import type { Drawing } from '../../src/core/drawing';
import { ellShape, entityShape, splineNurbs } from '../../src/core/entities';
import { closestOnShape, dist } from '../../src/core/geom';
import { nurbsAt } from '../../src/core/nurbs';
import { validFit } from '../../src/core/spline';
import type { Entity, Pt } from '../../src/core/types';
import { loadPlaneGcs } from '../../src/solver/planegcs';
import { Solver } from '../../src/solver/system';

const NO: Mods = { shift: false, ctrl: false, alt: false };
let solver: Solver;
beforeAll(async () => { solver = new Solver(await loadPlaneGcs()); });

function editor(): Editor {
    const ed = new Editor();
    ed.setSolver(solver);
    ed.view.setSize(1000, 800);
    ed.view.scale = 4;
    ed.view.cx = 0;
    ed.view.cy = 0;
    ed.setSnapMode('free');
    return ed;
}
const cmd = (ed: Editor, ...lines: string[]): void => { for (const l of lines) ed.submit(l); };
const ents = (d: Drawing, type: Entity['type']): Readonly<Entity>[] => [...d.entities()].filter((e) => e.type === type);
const errors = (ed: Editor): string[] => ed.messages.filter((m) => m.level === 'error').map((m) => m.text);
function click(ed: Editor, p: Pt, mods = NO): void {
    const s = ed.view.toScreen(p);
    ed.pointerMove(s.x, s.y);
    ed.pointerDown(s.x, s.y, 0, mods);
    ed.pointerUp(s.x, s.y, 0, mods);
}
function dragFrom(ed: Editor, a: Pt, b: Pt): void {
    const sa = ed.view.toScreen(a), sb = ed.view.toScreen(b);
    ed.pointerMove(sa.x, sa.y);
    ed.pointerDown(sa.x, sa.y, 0, NO);
    ed.pointerMove((sa.x + sb.x) / 2, (sa.y + sb.y) / 2, NO);
    ed.pointerMove(sb.x, sb.y, NO);
    ed.pointerUp(sb.x, sb.y, 0, NO);
}

describe('ellipse tools', () => {
    it('EP: center, axis end, typed ratio; EA adds start and end angles', () => {
        const ed = editor();
        cmd(ed, 'ep', '0,0', '20<30', '0.5');
        const [e] = ents(ed.drawing, 'ellipse');
        if (e?.type !== 'ellipse') throw new Error('no ellipse ' + errors(ed).join());
        const g = ellShape(ed.drawing, e);
        expect(g.a).toBeCloseTo(20, 9);
        expect(g.b).toBeCloseTo(10, 9);
        expect(g.rot).toBeCloseTo(Math.PI / 6, 9);
        cmd(ed, 'ea', '50,0', '60,0', '0.4', '0', '90');
        const [a] = ents(ed.drawing, 'ellipseArc');
        if (a?.type !== 'ellipseArc') throw new Error('no arc ' + errors(ed).join());
        const ga = ellShape(ed.drawing, a);
        expect(ga.sweep).toBeCloseTo(Math.PI / 2, 9);
        expect(ga.b).toBeCloseTo(4, 9);
        expect(ed.drawing.point(a.e)).toMatchObject({ x: expect.closeTo(50, 9) as number, y: expect.closeTo(4, 9) as number });
    });

    it('EP: a point on the other axis gives that radius (larger than the first: the axes swap)', () => {
        const ed = editor();
        cmd(ed, 'ep', '0,0', '10,0', '3,15');
        const [e] = ents(ed.drawing, 'ellipse');
        if (e?.type !== 'ellipse') throw new Error('no ellipse');
        const g = ellShape(ed.drawing, e);
        expect(g.a).toBeCloseTo(15, 9);
        expect(g.b).toBeCloseTo(10, 9);
        expect(e.ratio).toBeCloseTo(10 / 15, 9);
    });

    it('EI / ED: sizes and rotation from options, one click per ellipse', () => {
        const ed = editor();
        cmd(ed, 'ei', 'rx=12', 'ry=5', 'angle=90', '0,0', '40,0');
        cmd(ed, 'ed', 'dx=10', 'dy=30', '0,40');
        const list = ents(ed.drawing, 'ellipse').map((e) => (e.type === 'ellipse' ? ellShape(ed.drawing, e) : null));
        expect(list).toHaveLength(3);
        expect(list[0]?.a).toBeCloseTo(12, 9);
        expect(Math.abs(Math.sin(list[0]?.rot ?? 0))).toBeCloseTo(1, 9);
        expect(list[1]?.c).toMatchObject({ x: 40, y: 0 });
        expect(list[2]?.a).toBeCloseTo(15, 9);
        expect(list[2]?.b).toBeCloseTo(5, 9);
    });
});

describe('spline tools', () => {
    it('SP: control points, Enter finishes; SL: the curve passes through the fit points', () => {
        const ed = editor();
        cmd(ed, 'sp', '0,0', '10,20', '30,20', '40,0', '');
        const [s] = ents(ed.drawing, 'spline');
        if (s?.type !== 'spline') throw new Error('no spline ' + errors(ed).join());
        expect(s.poles).toHaveLength(4);
        expect(s.fit).toBeNull();
        expect(s.degree).toBe(3);
        cmd(ed, 'sl', '0,50', '10,60', '25,55', '40,70', '');
        const fitS = ents(ed.drawing, 'spline')[1];
        if (fitS?.type !== 'spline') throw new Error('no fit spline');
        const sh = entityShape(ed.drawing, fitS);
        for (const q of [{ x: 10, y: 60 }, { x: 25, y: 55 }]) expect(dist(q, closestOnShape(q, sh))).toBeLessThan(1e-6);
        expect(validFit(ed.drawing, fitS)).toHaveLength(4);
    });

    it('NI / NA / NR edit fit points; NP simplifies; a control-point spline refuses fit editing', () => {
        const ed = editor();
        cmd(ed, 'sl', '0,0', '20,10', '40,0', '60,10', '');
        const s0 = ents(ed.drawing, 'spline')[0];
        if (s0?.type !== 'spline') throw new Error('no spline');
        const id = s0.id;
        const fitOf = (): number => {
            const e = ed.drawing.entity(id);
            return e?.type === 'spline' ? validFit(ed.drawing, e)?.length ?? 0 : -1;
        };
        const mid = nurbsAt(splineNurbs(ed.drawing, s0), 0.6);
        cmd(ed, 'ni');
        click(ed, mid);
        expect(fitOf()).toBe(5);
        cmd(ed, 'na');
        click(ed, { x: 60, y: 10 });
        cmd(ed, '80,0');
        expect(fitOf()).toBe(6);
        const e1 = ed.drawing.entity(id);
        expect(e1?.type === 'spline' && e1.fit?.[5]).toMatchObject({ x: 80, y: 0 });
        cmd(ed, 'nr');
        click(ed, { x: 20, y: 10 });
        expect(fitOf()).toBe(5);
        ed.escape();
        // NP: 13 fit points on a sine wave simplify to fewer, within the tolerance.
        const wave = Array.from({ length: 13 }, (_, i) => ({ x: i * 10, y: -60 + 10 * Math.sin(i * Math.PI / 6) }));
        cmd(ed, 'sl', ...wave.map((q) => q.x + ',' + q.y), '');
        const w = ents(ed.drawing, 'spline')[1];
        if (w?.type !== 'spline') throw new Error('no wave');
        const before = entityShape(ed.drawing, w);
        cmd(ed, 'np', 'tol=0.2');
        click(ed, wave[0] ?? { x: 0, y: 0 });
        const w2 = ed.drawing.entity(w.id);
        if (w2?.type !== 'spline') throw new Error('no wave after');
        expect(validFit(ed.drawing, w2)?.length ?? 99).toBeLessThan(13);
        const after = entityShape(ed.drawing, w2);
        for (let x = 0; x <= 120; x += 7) {
            const q = closestOnShape({ x, y: -60 + 10 * Math.sin(x * Math.PI / 60) }, before);
            expect(dist(q, closestOnShape(q, after))).toBeLessThan(0.25);
        }
        ed.escape();
        cmd(ed, 'sp', '0,40', '10,60', '30,60', '40,40', '');
        cmd(ed, 'ni');
        click(ed, { x: 0, y: 40 });
        expect(errors(ed).pop()).toMatch(/control points/);
    });
});

describe('Bezier pen', () => {
    it('click = corner, drag = smooth node; smooth joints added; nodes and handles are solver points', () => {
        const ed = editor();
        cmd(ed, 'bp');
        click(ed, { x: 0, y: 0 });
        dragFrom(ed, { x: 20, y: 10 }, { x: 30, y: 10 });
        click(ed, { x: 40, y: 0 });
        ed.enter();
        const [pl] = ents(ed.drawing, 'polyline');
        if (pl?.type !== 'polyline') throw new Error('no polyline ' + errors(ed).join());
        expect(pl.segs.map((g) => g.k)).toEqual(['cubic', 'cubic']);
        const g0 = pl.segs[0], g1 = pl.segs[1];
        if (g0?.k !== 'cubic' || g1?.k !== 'cubic') throw new Error('cubic');
        // Mirrored handles at the smooth node (20, 10): (10, 10) in, (30, 10) out.
        expect(ed.drawing.point(g0.h2)).toMatchObject({ x: expect.closeTo(10, 6) as number, y: expect.closeTo(10, 6) as number });
        expect(ed.drawing.point(g1.h1)).toMatchObject({ x: expect.closeTo(30, 6) as number, y: expect.closeTo(10, 6) as number });
        const sm = ed.drawing.constraints().filter((c) => c.type === 'smooth');
        expect(sm).toHaveLength(1);
        expect(ed.solve.analysis?.ok).toBe(true);
        // Moving a handle with the select tool keeps the joint smooth (the solver turns the other one).
        ed.drawing.transact('Move handle', (tx) => { tx.movePoint(g1.h1, 30, 20); }, { pin: [g1.h1] });
        const v = ed.drawing.point(pl.v[1] ?? 0), hin = ed.drawing.point(g0.h2), hout = ed.drawing.point(g1.h1);
        if (!v || !hin || !hout) throw new Error('points');
        const cross = (hin.x - v.x) * (hout.y - v.y) - (hin.y - v.y) * (hout.x - v.x);
        expect(Math.abs(cross)).toBeLessThan(1e-6);
    });

    it('editing: drag a handle and a node of the selected path with the select tool', () => {
        const ed = editor();
        cmd(ed, 'bp');
        click(ed, { x: 0, y: 0 });
        dragFrom(ed, { x: 20, y: 10 }, { x: 30, y: 10 });
        click(ed, { x: 40, y: 0 });
        ed.enter();
        ed.exitTool();
        const [pl] = ents(ed.drawing, 'polyline');
        if (pl?.type !== 'polyline') throw new Error('no polyline ' + errors(ed).join());
        const g0 = pl.segs[0], g1 = pl.segs[1];
        if (g0?.k !== 'cubic' || g1?.k !== 'cubic') throw new Error('cubic');
        ed.setSelection([pl.id]);
        ed.editNodes();
        dragFrom(ed, { x: 30, y: 10 }, { x: 30, y: 20 }); // Out-handle of the smooth node
        const v = ed.drawing.point(pl.v[1] ?? 0), hin = ed.drawing.point(g0.h2), hout = ed.drawing.point(g1.h1);
        if (!v || !hin || !hout) throw new Error('points');
        expect(hout).toMatchObject({ x: expect.closeTo(30, 6) as number, y: expect.closeTo(20, 6) as number });
        const cross = (hin.x - v.x) * (hout.y - v.y) - (hin.y - v.y) * (hout.x - v.x);
        expect(Math.abs(cross)).toBeLessThan(1e-6);
        ed.setSelection([pl.id]);
        ed.editNodes();
        dragFrom(ed, { x: 40, y: 0 }, { x: 45, y: -5 }); // End node
        expect(ed.drawing.point(pl.v[2] ?? 0)).toMatchObject({ x: expect.closeTo(45, 6) as number, y: expect.closeTo(-5, 6) as number });
    });

    it('clicking the first node closes the path; corner-only paths are line segments', () => {
        const ed = editor();
        cmd(ed, 'bp');
        for (const p of [{ x: 0, y: 0 }, { x: 30, y: 0 }, { x: 30, y: 30 }, { x: 0, y: 0 }]) click(ed, p);
        const [pl] = ents(ed.drawing, 'polyline');
        if (pl?.type !== 'polyline') throw new Error('no polyline ' + errors(ed).join());
        expect(pl.closed).toBe(true);
        expect(pl.segs.map((g) => g.k)).toEqual(['line', 'line', 'line']);
    });
});

describe('smooth joint command and stretch modifier', () => {
    it('KG adds a smooth joint between a line and a Bezier segment sharing a node', () => {
        const ed = editor();
        const d = ed.drawing;
        d.transact('P', (tx) => {
            const v = [tx.addPoint(0, 0), tx.addPoint(20, 0), tx.addPoint(40, 0)];
            tx.addEntity({ type: 'polyline', v, segs: [{ k: 'line' }, { k: 'cubic', h1: tx.addPoint(25, 8), h2: tx.addPoint(35, 8) }],
                closed: false });
        });
        cmd(ed, 'kg');
        click(ed, { x: 10, y: 0 });
        click(ed, { x: 30, y: 6 });
        const sm = d.constraints().filter((c) => c.type === 'smooth');
        expect(sm, errors(ed).join()).toHaveLength(1);
        expect(ed.solve.analysis?.ok).toBe(true);
    });

    it('box stretch: circles become ellipses; with Shift+Alt they stay circles', async () => {
        for (const keep of [false, true]) {
            const ed = editor();
            const d = ed.drawing;
            let id = 0;
            d.transact('C', (tx) => { id = tx.addEntity({ type: 'circle', c: tx.addPoint(0, 0), r: 10 }); });
            ed.selection = new Set([id]);
            ed.runTransform({ a: 2, b: 0, c: 0, d: 1, e: 0, f: 0 }, 'Scale', 0, undefined, { keepCircles: keep });
            await ed.pendingTransform;
            expect(d.entity(id)?.type).toBe(keep ? 'circle' : 'ellipse');
        }
    });
});
