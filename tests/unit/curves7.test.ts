// Phase 7: ellipse, ellipse arc, spline and Bezier segment entities in the drawing and file.

import { readFileSync } from 'node:fs';
import { Ajv2020 } from 'ajv/dist/2020.js';
import { describe, expect, it } from 'vitest';
import { Drawing, type Tx } from '../../src/core/drawing';
import { addEllipse } from '../../src/core/ellipse';
import { arcGeom, entityShape } from '../../src/core/entities';
import { curveAt, curveLength } from '../../src/core/curve';
import { closestOnShape, dist } from '../../src/core/geom';
import {
    apply, applyTransform, compose, mirror, planQuestions, planTransform, scale, skew, type Affine,
} from '../../src/core/transform';
import type { Id, Pt } from '../../src/core/types';
import { parseP2d } from '../../src/io/p2d/reader';
import { writeP2d } from '../../src/io/p2d/writer';

function sample(tx: Tx): Id[] {
    const e1 = addEllipse(tx, { c: { x: 0, y: 0 }, a: 20, b: 10, rot: 0.3 });
    const e2 = addEllipse(tx, { c: { x: 50, y: 0 }, a: 8, b: 12, rot: 0, t0: 0, t1: 2 });
    const poles = [[0, 0], [10, 20], [30, 20], [40, 0], [60, -10]].map(([x, y]) => tx.addPoint(x ?? 0, y ?? 0));
    const sp = tx.addEntity({ type: 'spline', degree: 3, poles, knots: [0, 0, 0, 0, 0.5, 1, 1, 1, 1],
        weights: [1, 1, 1, 1, 1], fit: null });
    const v = [tx.addPoint(0, 50), tx.addPoint(30, 50)];
    const h1 = tx.addPoint(10, 60), h2 = tx.addPoint(20, 40);
    const pl = tx.addEntity({ type: 'polyline', v, segs: [{ k: 'cubic', h1, h2 }], closed: false });
    return [e1, e2, sp, pl];
}

describe('phase 7 curve entities', () => {
    it('an ellipse with a minor radius larger than the major swaps axes (ratio stays <= 1)', () => {
        const d = new Drawing();
        let id = 0;
        d.transact('e', (tx) => { id = addEllipse(tx, { c: { x: 0, y: 0 }, a: 8, b: 12, rot: 0 }); });
        const e = d.entity(id);
        if (e?.type !== 'ellipse') throw new Error('no ellipse');
        expect(e.ratio).toBeCloseTo(8 / 12, 12);
        const s = entityShape(d, e);
        if (s.k !== 'ell') throw new Error('not ell');
        expect(s.a).toBeCloseTo(12, 9);
        expect(Math.abs(Math.sin(s.rot))).toBeCloseTo(1, 9);
    });

    it('file round trip keeps ellipses, ellipse arcs, splines and Bezier segments; schema valid', () => {
        const d = new Drawing();
        let ids: Id[] = [];
        d.transact('s', (tx) => { ids = sample(tx); });
        const text = writeP2d(d);
        const schema = JSON.parse(readFileSync('src/io/p2d/p2d-v4.schema.json', 'utf8')) as object;
        const validate = new Ajv2020({ allErrors: true }).compile(schema);
        expect(validate(JSON.parse(text)), JSON.stringify(validate.errors)).toBe(true);
        const d2 = parseP2d(text);
        // Numbers are rounded to 1e-9 in the file (SPEC 15): compare the ratio with a tolerance.
        const strip = (e: unknown): unknown => ({ ...(e as object), ratio: 0 });
        for (const id of ids) expect(strip(d2.entity(id))).toEqual(strip(d.entity(id)));
        const r = (dd: Drawing, id: Id): number => { const e = dd.entity(id); return e && 'ratio' in e ? e.ratio : 0; };
        expect(r(d2, ids[1] ?? 0)).toBeCloseTo(r(d, ids[1] ?? 0), 9);
        expect(writeP2d(d2)).toBe(text);
        const arc = d2.entity(ids[1] ?? 0);
        if (!arc) throw new Error('no arc');
        const s = entityShape(d2, arc);
        if (s.k !== 'ell') throw new Error('not ell');
        expect(s.sweep).toBeCloseTo(2, 9);
        expect(curveLength(s)).toBeGreaterThan(0);
    });

    it('the reader refuses a ratio above 1 and unclamped spline knots', () => {
        const d = new Drawing();
        d.transact('s', (tx) => { sample(tx); });
        const f = JSON.parse(writeP2d(d)) as { entities: Record<string, unknown>[] };
        const ell = f.entities.find((x) => x['type'] === 'ellipse');
        if (!ell) throw new Error('no ellipse');
        ell['ratio'] = 1.5;
        expect(() => parseP2d(JSON.stringify(f))).toThrow(/ratio/);
        ell['ratio'] = 0.5;
        const sp = f.entities.find((x) => x['type'] === 'spline');
        if (!sp) throw new Error('no spline');
        sp['knots'] = [0, 0, 0, 0.1, 0.5, 1, 1, 1, 1];
        expect(() => parseP2d(JSON.stringify(f))).toThrow(/clamped/);
    });
});

describe('stretching circles, arcs and ellipses (owner 2026-12-13)', () => {
    const run = (d: Drawing, ids: Id[], m: Affine, keepCircles = false): void => {
        const plan = planTransform(d, ids, m, { keepCircles });
        d.transact('T', (tx) => applyTransform(tx, m, plan, { scaleDims: true, drop: true, dropLinking: false }));
    };
    const near = (a: Pt, b: Pt): void => {
        expect(a.x).toBeCloseTo(b.x, 9);
        expect(a.y).toBeCloseTo(b.y, 9);
    };

    it('a stretched circle becomes an ellipse with the same id, layer and group; radius constraints are deleted', () => {
        const d = new Drawing();
        let id = 0, rad = 0, fx = 0;
        d.transact('C', (tx) => {
            id = tx.addEntity({ type: 'circle', c: tx.addPoint(10, 0), r: 5, color: '#ff0000' });
            rad = tx.addConstraint({ type: 'rad', e: id, expr: '5', driving: true, label: [0, 0] });
            fx = tx.addConstraint({ type: 'fixent', e: id });
        });
        const plan = planTransform(d, [id], scale(2, 1));
        expect(plan.removed).toEqual([rad]);
        expect(planQuestions(plan).drop).toBe(1);
        run(d, [id], scale(2, 1));
        const e = d.entity(id);
        if (e?.type !== 'ellipse') throw new Error('not an ellipse');
        expect(e.color).toBe('#ff0000');
        const g = entityShape(d, e);
        if (g.k !== 'ell') throw new Error('ell');
        near(g.c, { x: 20, y: 0 });
        expect(g.a).toBeCloseTo(10, 9);
        expect(g.b).toBeCloseTo(5, 9);
        expect(d.constraint(rad)).toBeUndefined();
        expect(d.constraint(fx)).toBeDefined();
    });

    it('a stretched arc becomes an ellipse arc through the images of its ends; mirrored ends swap', () => {
        const d = new Drawing();
        let id = 0;
        d.transact('A', (tx) => { id = tx.addEntity({ type: 'arc', c: tx.addPoint(0, 0), s: tx.addPoint(10, 0), e: tx.addPoint(0, 10) }); });
        const m = compose(mirror({ x: 0, y: 0 }, { x: 0, y: 1 }), scale(1, 3));
        run(d, [id], m);
        const e = d.entity(id);
        if (e?.type !== 'ellipseArc') throw new Error('not an ellipse arc');
        const g = entityShape(d, e);
        if (g.k !== 'ell') throw new Error('ell');
        // (0,10) -> (0,30) is now the start, (10,0) -> (-10,0) the end; CCW from start to end.
        near(curveAt(g, g.t0), { x: 0, y: 30 });
        near(curveAt(g, g.t0 + g.sweep), { x: -10, y: 0 });
        expect(g.sweep).toBeCloseTo(Math.PI / 2, 9);
        expect(g.a).toBeCloseTo(30, 9);
    });

    it('Shift+Alt (keepCircles) keeps circles and arcs round; an ellipse follows any stretch', () => {
        const d = new Drawing();
        let c = 0, a = 0, el = 0;
        d.transact('S', (tx) => {
            c = tx.addEntity({ type: 'circle', c: tx.addPoint(10, 0), r: 5 });
            a = tx.addEntity({ type: 'arc', c: tx.addPoint(0, 0), s: tx.addPoint(10, 0), e: tx.addPoint(0, 10) });
            el = addEllipse(tx, { c: { x: 0, y: 0 }, a: 10, b: 5, rot: Math.PI / 4 });
        });
        run(d, [c, a], scale(4, 1), true);
        const ce = d.entity(c), ae = d.entity(a);
        expect(ce?.type).toBe('circle');
        expect(ae?.type).toBe('arc');
        if (ce?.type === 'circle') expect(ce.r).toBeCloseTo(10, 9); // sqrt(4 * 1) * 5
        if (ae?.type === 'arc') {
            const g = arcGeom(d.point(ae.c) ?? { x: 0, y: 0 }, d.point(ae.s) ?? { x: 0, y: 0 }, d.point(ae.e) ?? { x: 0, y: 0 });
            expect(g.r).toBeCloseTo(20, 9);
        }
        const before = entityShape(d, d.entity(el) ?? never());
        run(d, [el], skew(0.5, 0));
        const after = entityShape(d, d.entity(el) ?? never());
        if (before.k !== 'ell' || after.k !== 'ell') throw new Error('ell');
        // Same curve as the affine image of the old one (sample points map onto it).
        for (let i = 0; i < 8; i++) {
            const q = apply(skew(0.5, 0), curveAt(before, i * Math.PI / 4));
            expect(dist(q, closestOnShape(q, after))).toBeLessThan(1e-9);
        }
        expect(entityShape(d, d.entity(el) ?? never()).k).toBe('ell');
        const e2 = d.entity(el);
        expect(e2?.type === 'ellipse' && e2.ratio <= 1).toBe(true);
    });
});

function never(): never { throw new Error('missing'); }
