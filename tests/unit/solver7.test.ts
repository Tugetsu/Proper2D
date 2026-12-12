// Phase 7 solver mapping: ellipses, ellipse arcs, splines, Bezier segments, smooth joint.

import { beforeAll, describe, expect, it } from 'vitest';
import { Editor } from '../../src/app/editor';
import { Drawing, type Tx } from '../../src/core/drawing';
import { addEllipse } from '../../src/core/ellipse';
import { ellShape, entityShape, splineNurbs } from '../../src/core/entities';
import { closestOnShape, dist } from '../../src/core/geom';
import type { EllipseArcEnt, EllipseEnt, Id, Pt } from '../../src/core/types';
import { loadPlaneGcs } from '../../src/solver/planegcs';
import { Solver } from '../../src/solver/system';

let solver: Solver;
beforeAll(async () => { solver = new Solver(await loadPlaneGcs()); });

function editor(): Editor {
    const ed = new Editor();
    ed.setSolver(solver);
    return ed;
}
const pt = (d: Drawing, id: Id): Pt => {
    const p = d.point(id);
    if (!p) throw new Error('no point ' + id);
    return p;
};
function ell(d: Drawing, id: Id): Readonly<EllipseEnt | EllipseArcEnt> {
    const e = d.entity(id);
    if (e?.type !== 'ellipse' && e?.type !== 'ellipseArc') throw new Error('no ellipse');
    return e;
}
const onEll = (d: Drawing, id: Id, p: Pt): number => dist(p, closestOnShape(p, ellShape(d, ell(d, id))));
function line(tx: Tx, a: Pt, b: Pt): { id: Id; p1: Id; p2: Id } {
    const p1 = tx.addPoint(a.x, a.y), p2 = tx.addPoint(b.x, b.y);
    return { id: tx.addEntity({ type: 'line', p1, p2 }), p1, p2 };
}

describe('ellipse in the solver', () => {
    it('a free ellipse has 5 DOF, a fixed one 0; the geometry is kept when solved', () => {
        const ed = editor();
        const d = ed.drawing;
        let e = 0;
        d.transact('E', (tx) => { e = addEllipse(tx, { c: { x: 5, y: 3 }, a: 20, b: 8, rot: 0.5 }); });
        expect(ed.solve.analysis?.dof).toBe(5);
        const before = ellShape(d, ell(d, e));
        d.transact('Fix', (tx) => { tx.addConstraint({ type: 'fixent', e }); });
        expect(ed.solve.analysis?.dof).toBe(0);
        expect(ed.solve.analysis?.ok).toBe(true);
        const after = ellShape(d, ell(d, e));
        expect(after.a).toBeCloseTo(before.a, 9);
        expect(after.b).toBeCloseTo(before.b, 9);
        expect(after.rot).toBeCloseTo(before.rot, 9);
    });

    it('point on ellipse and line tangent to ellipse are solved; ratio stays <= 1', () => {
        const ed = editor();
        const d = ed.drawing;
        let e = 0, q = 0;
        let l = { id: 0, p1: 0, p2: 0 };
        d.transact('E', (tx) => {
            e = addEllipse(tx, { c: { x: 0, y: 0 }, a: 20, b: 10, rot: 0 });
            q = tx.addPoint(15, 15);
            l = line(tx, { x: -30, y: 14 }, { x: 30, y: 13 });
        });
        const em = ell(d, e);
        d.transact('C', (tx) => {
            tx.addConstraint({ type: 'fix', p: em.c });
            tx.addConstraint({ type: 'fix', p: em.m });
            tx.addConstraint({ type: 'on', p: q, e });
            tx.addConstraint({ type: 'tan', e1: l.id, e2: e });
            tx.addConstraint({ type: 'hor', l: l.id });
        });
        expect(ed.solve.analysis?.ok).toBe(true);
        expect(onEll(d, e, pt(d, q))).toBeLessThan(1e-7);
        const g = ellShape(d, ell(d, e));
        expect(g.a).toBeCloseTo(20, 9); // c and m fixed
        // A horizontal tangent touches the ellipse at y = +-b.
        expect(Math.abs(pt(d, l.p1).y)).toBeCloseTo(g.b, 6);
        expect(ell(d, e).ratio).toBeLessThanOrEqual(1);
    });

    it('ellipse arc: ends stay on the ellipse while the center moves; point on arc', () => {
        const ed = editor();
        const d = ed.drawing;
        let e = 0, q = 0;
        d.transact('E', (tx) => {
            e = addEllipse(tx, { c: { x: 0, y: 0 }, a: 12, b: 6, rot: 0.2, t0: 0.3, t1: 2.5 });
            q = tx.addPoint(3, 9);
        });
        expect(ed.solve.analysis?.dof).toBe(7);
        const a = ell(d, e);
        d.transact('C', (tx) => {
            tx.addConstraint({ type: 'on', p: q, e });
            tx.addConstraint({ type: 'hdist', a: a.c, b: q, expr: '2', driving: true, label: [0, 5] });
        });
        expect(ed.solve.analysis?.ok).toBe(true);
        const b = ell(d, e);
        if (b.type !== 'ellipseArc') throw new Error('arc');
        expect(onEll(d, e, pt(d, q))).toBeLessThan(1e-7);
        expect(onEll(d, e, pt(d, b.s))).toBeLessThan(1e-7);
        expect(onEll(d, e, pt(d, b.e))).toBeLessThan(1e-7);
        expect(pt(d, q).x - pt(d, b.c).x).toBeCloseTo(2, 9);
    });
});

describe('splines and Bezier segments in the solver', () => {
    it('point on spline: the point lies on the curve, 1 DOF left with fixed poles', () => {
        const ed = editor();
        const d = ed.drawing;
        let s = 0, q = 0;
        const poles: Id[] = [];
        d.transact('S', (tx) => {
            for (const [x, y] of [[0, 0], [10, 20], [30, 20], [40, 0], [55, 10]]) poles.push(tx.addPoint(x ?? 0, y ?? 0));
            s = tx.addEntity({ type: 'spline', degree: 3, poles, knots: [0, 0, 0, 0, 0.5, 1, 1, 1, 1],
                weights: [1, 1, 1, 1, 1], fit: null });
            q = tx.addPoint(20, 20);
        });
        expect(ed.solve.analysis?.dof).toBe(10); // 5 poles (the loose point is not an entity)
        d.transact('C', (tx) => {
            for (const p of poles) tx.addConstraint({ type: 'fix', p });
            tx.addConstraint({ type: 'on', p: q, e: s });
        });
        expect(ed.solve.analysis?.ok).toBe(true);
        expect(ed.solve.analysis?.dof).toBe(1);
        const sp = d.entity(s);
        if (sp?.type !== 'spline') throw new Error('spline');
        expect(dist(pt(d, q), closestOnShape(pt(d, q), entityShape(d, sp)))).toBeLessThan(1e-7);
        expect(splineNurbs(d, sp).poles[0]).toMatchObject({ x: 0, y: 0 });
    });

    it('smooth joint: line + Bezier segment, the handle goes onto the line direction', () => {
        const ed = editor();
        const d = ed.drawing;
        let pl = 0;
        const v: Id[] = [];
        let h1 = 0;
        d.transact('P', (tx) => {
            v.push(tx.addPoint(0, 0), tx.addPoint(10, 0), tx.addPoint(30, 0));
            h1 = tx.addPoint(15, 5);
            const h2 = tx.addPoint(25, 8);
            pl = tx.addEntity({ type: 'polyline', v, segs: [{ k: 'line' }, { k: 'cubic', h1, h2 }], closed: false });
        });
        const e = d.entity(pl);
        if (e?.type !== 'polyline') throw new Error('poly');
        d.transact('G1', (tx) => {
            for (const p of v) tx.addConstraint({ type: 'fix', p });
            tx.addConstraint({ type: 'smooth', e1: e.segs[0]?.id ?? 0, e2: e.segs[1]?.id ?? 0 });
        });
        expect(ed.solve.analysis?.ok).toBe(true);
        expect(pt(d, h1).y).toBeCloseTo(0, 9);
    });

    it('smooth joint: arc + Bezier segment, the handle is perpendicular to the radius', () => {
        const ed = editor();
        const dd = ed.drawing;
        let a = 0, pl = 0, h1 = 0, c = 0, v = 0;
        dd.transact('A', (tx) => {
            c = tx.addPoint(0, 0);
            const s = tx.addPoint(10, 0);
            v = tx.addPoint(0, 10);
            a = tx.addEntity({ type: 'arc', c, s, e: v });
            h1 = tx.addPoint(-4, 13);
            const h2 = tx.addPoint(-10, 15), w = tx.addPoint(-15, 10);
            pl = tx.addEntity({ type: 'polyline', v: [v, w], segs: [{ k: 'cubic', h1, h2 }], closed: false });
        });
        const e = dd.entity(pl);
        if (e?.type !== 'polyline') throw new Error('poly');
        dd.transact('G1', (tx) => {
            tx.addConstraint({ type: 'fixent', e: a });
            tx.addConstraint({ type: 'smooth', e1: a, e2: e.segs[0]?.id ?? 0 });
        });
        expect(ed.solve.analysis?.ok).toBe(true);
        expect(pt(dd, h1).y).toBeCloseTo(10, 9); // Tangent at (0, 10) is horizontal
        expect(pt(dd, c)).toMatchObject({ x: 0, y: 0 });
    });

    it('smooth joint needs a shared end point', () => {
        const d = new Drawing();
        expect(() => {
            d.transact('G1', (tx) => {
                const l1 = line(tx, { x: 0, y: 0 }, { x: 10, y: 0 });
                const l2 = line(tx, { x: 20, y: 0 }, { x: 30, y: 5 });
                tx.addConstraint({ type: 'smooth', e1: l1.id, e2: l2.id });
            });
        }).toThrow(/share an end point/);
    });
});
