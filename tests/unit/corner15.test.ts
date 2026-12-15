// Phase 15 fillet and chamfer: the chamfer's distances stay as adjustable dimensions; a
// fillet by two distances is an elliptic arc tangent to both lines, equal distances give
// the normal round.

import { beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { Editor, type Mods } from '../../src/app/editor';
import type { DimConstraint } from '../../src/core/constraints';
import { curveAt, curveDeriv } from '../../src/core/curve';
import { ellShape, P } from '../../src/core/entities';
import { dist } from '../../src/core/geom';
import { polyParts } from '../../src/core/poly';
import { ellipticFillet } from '../../src/core/round';
import type { Entity, Id, Pt } from '../../src/core/types';
import { addLine } from '../../src/tools/create';
import { loadPlaneGcs } from '../../src/solver/planegcs';
import { Solver } from '../../src/solver/system';

const NO: Mods = { shift: false, ctrl: false, alt: false };
let solver: Solver;
beforeAll(async () => { solver = new Solver(await loadPlaneGcs()); });
let ed: Editor;
beforeEach(() => {
    ed = new Editor();
    ed.setSolver(solver);
    ed.view.setSize(1000, 800);
    ed.view.scale = 5;
    ed.view.cx = 30;
    ed.view.cy = 20;
    ed.setSnapMode('free');
});
function click(x: number, y: number): void {
    const s = ed.view.toScreen({ x, y });
    ed.pointerMove(s.x, s.y, NO);
    ed.pointerDown(s.x, s.y, 0, NO);
    ed.pointerUp(s.x, s.y, 0, NO);
}
const cmd = (...lines: string[]): void => { for (const l of lines) ed.submit(l); };
const line = (x1: number, y1: number, x2: number, y2: number): Id => ed.drawing.transact('l', (tx) => addLine(tx, { x: x1, y: y1 }, { x: x2, y: y2 }));
const ents = (t?: string): Readonly<Entity>[] => [...ed.drawing.entities()].filter((e) => !t || e.type === t);
const errors = (): string[] => ed.messages.filter((m) => m.level === 'error').map((m) => m.text);
const dists = (): DimConstraint[] => ed.drawing.constraints().filter((c) => c.type === 'dist') as DimConstraint[];
const ends = (id: Id): [Pt, Pt] => { const e = ed.drawing.entity(id); if (e?.type !== 'line') throw new Error('line'); return [P(ed.drawing, e.p1), P(ed.drawing, e.p2)]; };
const near = (p: Pt, x: number, y: number, tol = 1e-6): void => { expect(dist(p, { x, y })).toBeLessThan(tol); };
const good = (): void => {
    expect(errors()).toEqual([]);
    expect(ed.solve.analysis?.ok).toBe(true);
    expect(ed.solve.analysis?.redundant.size).toBe(0);
};

describe('chamfer', () => {
    it('keeps its two distances as dimensions that can be changed later', () => {
        const a = line(0, 0, 40, 0), b = line(40, 0, 40, 40);
        cmd('ch', 'd1=5', 'd2=10');
        click(20, 0);
        click(40, 20);
        good();
        expect(dists().map((c) => c.expr)).toEqual(['5', '10']);
        ed.setDimExpr(dists()[0]?.id ?? 0, '12');
        good();
        const x = ends(a)[1], y = ends(b)[0];
        const corner = ents('point')[0];
        const c = corner?.type === 'point' ? P(ed.drawing, corner.p) : { x: 0, y: 0 };
        expect(corner?.construction).toBe(true);
        expect(dist(c, x)).toBeCloseTo(12, 6);
        expect(dist(c, y)).toBeCloseTo(10, 6);
    });

    it('a parameter stays a parameter; a polyline corner in the order of the picks', () => {
        ed.drawing.transact('p', (tx) => { tx.setParams([{ name: 'w', expr: '4' }]); });
        cmd('re', '0,0', '40,20');
        ed.escape();
        cmd('ch', 'd1=w', 'd2=2*w');
        click(40, 10); // First pick: the right side, so d1 is on it
        click(20, 0);
        good();
        expect(dists().map((c) => c.expr).sort()).toEqual(['2*w', 'w']);
        const p = ents('polyline')[0];
        const v = p?.type === 'polyline' ? p.v.map((i) => P(ed.drawing, i)) : [];
        expect(v.some((q) => dist(q, { x: 40, y: 4 }) < 1e-6)).toBe(true);
        expect(v.some((q) => dist(q, { x: 32, y: 0 }) < 1e-6)).toBe(true);
        ed.drawing.transact('p', (tx) => { tx.setParams([{ name: 'w', expr: '3' }]); });
        good();
        const q = ents('polyline')[0];
        const parts = q?.type === 'polyline' ? polyParts(ed.drawing, q) : [];
        expect(parts.some((s) => s.k === 'seg' && Math.abs(dist(s.a, s.b) - Math.hypot(3, 6)) < 1e-6)).toBe(true);
    });

    it('without trim the lines stay whole and the ends stay on them', () => {
        const a = line(0, 0, 40, 0);
        line(40, 0, 40, 40);
        cmd('ch', 'd1=5', 'd2=10', 'trim=no');
        click(20, 0);
        click(40, 20);
        good();
        near(ends(a)[1], 40, 0);
        expect(ents('line')).toHaveLength(3);
        expect(ed.drawing.constraints().filter((c) => c.type === 'on')).toHaveLength(4);
    });
});

describe('fillet by two distances', () => {
    it('the elliptic arc touches both lines at the distances, at any corner angle', () => {
        for (const deg of [30, 60, 90, 120, 160]) {
            const t = deg * Math.PI / 180, x = { x: 3, y: 4 };
            const t1 = { x: 3 + 10, y: 4 }, t2 = { x: 3 + 4 * Math.cos(t), y: 4 + 4 * Math.sin(t) };
            const g = ellipticFillet(x, t1, t2);
            const pe = [g.t0, g.t0 + g.sweep].map((u) => ({ p: curveAt(g, u), v: curveDeriv(g, u) }));
            for (const [q, dir] of [[t1, 0], [t2, t]] as const) {
                const m = pe.reduce((a, b) => (dist(a.p, q) < dist(b.p, q) ? a : b));
                near(m.p, q.x, q.y, 1e-9);
                expect(Math.abs(m.v.x * Math.sin(dir) - m.v.y * Math.cos(dir)) / Math.hypot(m.v.x, m.v.y)).toBeLessThan(1e-9);
            }
            expect(g.sweep).toBeCloseTo(Math.PI - t, 9);
            const round = ellipticFillet(x, { x: 3 + 5, y: 4 }, { x: 3 + 5 * Math.cos(t), y: 4 + 5 * Math.sin(t) });
            expect(round.a / round.b).toBeCloseTo(1, 9);
        }
    });

    it('two lines: trimmed, tangent, the distances stay adjustable', () => {
        const a = line(0, 0, 40, 0), b = line(40, 0, 40, 40);
        cmd('rn', 'by=two', 'd1=15', 'd2=6');
        click(20, 0);
        click(40, 20);
        good();
        near(ends(a)[1], 25, 0);
        near(ends(b)[0], 40, 6);
        const tangent = (): void => {
            const e = ents('ellipseArc')[0];
            if (e?.type !== 'ellipseArc') throw new Error('arc');
            const g = ellShape(ed.drawing, e);
            for (const [id, at] of [[a, ends(a)[1]], [b, ends(b)[0]]] as const) {
                const u = [g.t0, g.t0 + g.sweep].find((t) => dist(curveAt(g, t), at) < 1e-5) ?? NaN;
                const v = curveDeriv(g, u), [p, q] = ends(id);
                expect(Math.abs((q.x - p.x) * v.y - (q.y - p.y) * v.x) / dist(p, q) / Math.hypot(v.x, v.y)).toBeLessThan(1e-5);
            }
        };
        tangent();
        expect(dists().map((c) => c.expr)).toEqual(['15', '6']);
        ed.setDimExpr(dists()[1]?.id ?? 0, '9');
        good();
        tangent();
        const cp = ents('point')[0];
        const c = cp?.type === 'point' ? P(ed.drawing, cp.p) : { x: 0, y: 0 };
        expect(dist(c, ends(b)[0])).toBeCloseTo(9, 6);
    });

    it('equal distances give the normal round with a radius', () => {
        line(0, 0, 40, 0);
        line(40, 0, 40, 40);
        cmd('rn', 'by=two', 'd1=8', 'd2=8');
        click(20, 0);
        click(40, 20);
        good();
        expect(ents('arc')).toHaveLength(1);
        expect(ed.drawing.constraints().filter((c) => c.type === 'rad').map((c) => (c.type === 'rad' ? c.expr : ''))).toEqual(['8']);
    });

    it('a polyline corner becomes smooth Bezier segments', () => {
        cmd('re', '0,0', '40,20');
        ed.escape();
        cmd('rn', 'by=two', 'd1=12', 'd2=6');
        click(20, 0);
        click(40, 10);
        good();
        const p = ents('polyline')[0];
        if (p?.type !== 'polyline') throw new Error('polyline');
        expect(p.segs.map((g) => g.k).filter((k) => k === 'cubic')).toHaveLength(2);
        const v = p.v.map((i) => P(ed.drawing, i));
        expect(v.some((q) => dist(q, { x: 28, y: 0 }) < 1e-6)).toBe(true);
        expect(v.some((q) => dist(q, { x: 40, y: 6 }) < 1e-6)).toBe(true);
        expect(ed.drawing.constraints().filter((c) => c.type === 'smooth')).toHaveLength(3);
    });

    it('in an inch drawing the round radius is the typed value', () => {
        ed.drawing.transact('u', (tx) => { tx.setSettings({ unit: 'in' }); });
        line(0, 0, 100, 0);
        line(100, 0, 100, 100);
        ed.view.scale = 3;
        cmd('rn', 'r=1');
        click(50, 0);
        click(100, 50);
        good();
        const a = ents('arc')[0];
        expect(a?.type === 'arc' ? dist(P(ed.drawing, a.c), P(ed.drawing, a.s)) : 0).toBeCloseTo(25.4, 6);
    });
});
