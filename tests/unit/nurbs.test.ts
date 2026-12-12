// Phase 7: NURBS evaluation, clamping, Bezier decomposition, interpolation, simplify.

import { describe, expect, it } from 'vitest';
import { curveAt, curveLength } from '../../src/core/curve';
import { clamp, checkNurbs, domain, interpolate, nurbsAt, nurbsLength, simplify, toCubics, type Nurbs } from '../../src/core/nurbs';

const near = (a: { x: number; y: number } | undefined, b: { x: number; y: number }, d = 9): void => {
    expect(a?.x).toBeCloseTo(b.x, d);
    expect(a?.y).toBeCloseTo(b.y, d);
};

const quarterCircle: Nurbs = { // Rational quadratic: exact quarter circle of radius 10
    degree: 2, poles: [{ x: 10, y: 0 }, { x: 10, y: 10 }, { x: 0, y: 10 }],
    knots: [0, 0, 0, 1, 1, 1], weights: [1, Math.SQRT1_2, 1],
};

describe('nurbs', () => {
    it('evaluates a rational quarter circle exactly and fits it with cubics', () => {
        for (let i = 0; i <= 10; i++) {
            const p = nurbsAt(quarterCircle, i / 10);
            expect(Math.hypot(p.x, p.y)).toBeCloseTo(10, 12);
        }
        const cs = toCubics(quarterCircle, 1e-5);
        for (const c of cs) for (let i = 0; i <= 8; i++) expect(Math.hypot(curveAt(c, i / 8).x, curveAt(c, i / 8).y)).toBeCloseTo(10, 4);
        expect(nurbsLength(quarterCircle)).toBeCloseTo(5 * Math.PI, 4);
    });

    it('decomposes a cubic B-spline into Bezier pieces exactly', () => {
        const s: Nurbs = {
            degree: 3, poles: [{ x: 0, y: 0 }, { x: 10, y: 20 }, { x: 20, y: -10 }, { x: 30, y: 15 }, { x: 40, y: 0 }],
            knots: [0, 0, 0, 0, 0.4, 1, 1, 1, 1], weights: [1, 1, 1, 1, 1],
        };
        expect(checkNurbs(s)).toBeNull();
        const cs = toCubics(s);
        expect(cs).toHaveLength(2);
        near(curveAt(cs[0] ?? (cs[1] as never), 0.5), nurbsAt(s, 0.2));
        near(curveAt(cs[1] ?? (cs[0] as never), 0.5), nurbsAt(s, 0.7));
        expect(curveLength(cs[0] ?? (cs[1] as never)) + curveLength(cs[1] ?? (cs[0] as never))).toBeCloseTo(nurbsLength(s), 9);
    });

    it('clamps an unclamped (uniform) knot vector without changing the curve', () => {
        const s: Nurbs = {
            degree: 3, poles: [{ x: 0, y: 0 }, { x: 10, y: 20 }, { x: 20, y: -10 }, { x: 30, y: 15 }, { x: 40, y: 0 }, { x: 50, y: 10 }],
            knots: [0, 1, 2, 3, 4, 5, 6, 7, 8, 9], weights: [1, 1, 1, 1, 1, 1],
        };
        const c = clamp(s);
        expect(checkNurbs(c)).toBeNull();
        expect(c.knots.slice(0, 4)).toEqual([3, 3, 3, 3]);
        const [a, b] = domain(s);
        for (let i = 0; i <= 10; i++) near(nurbsAt(c, a + (b - a) * i / 10), nurbsAt(s, a + (b - a) * i / 10));
        near(c.poles[0], nurbsAt(s, a));
    });

    it('interpolates through the given points; simplify keeps the shape within the tolerance', () => {
        const pts = [{ x: 0, y: 0 }, { x: 10, y: 8 }, { x: 25, y: 3 }, { x: 40, y: 12 }, { x: 55, y: 0 }];
        const s = interpolate(pts);
        expect(s.degree).toBe(3);
        expect(checkNurbs(s)).toBeNull();
        // Every fit point lies on the curve.
        for (const p of pts) {
            let best = Infinity;
            for (let i = 0; i <= 4000; i++) {
                const q = nurbsAt(s, i / 4000);
                best = Math.min(best, Math.hypot(q.x - p.x, q.y - p.y));
            }
            expect(best).toBeLessThan(0.01);
        }
        near(nurbsAt(s, 0), pts[0] ?? { x: 0, y: 0 });
        near(nurbsAt(s, 1), pts[4] ?? { x: 0, y: 0 });
        expect(interpolate([{ x: 0, y: 0 }, { x: 10, y: 0 }]).degree).toBe(1);
        // A dense spline (60 points on a sine wave) simplifies to far fewer points.
        const dense = Array.from({ length: 60 }, (_, i) => ({ x: i, y: 10 * Math.sin(i / 10) }));
        const ds = interpolate(dense);
        const fewer = simplify(ds, 0.05);
        expect(fewer.length).toBeLessThan(20);
        const re = interpolate(fewer);
        for (let i = 0; i <= 200; i++) {
            const q = nurbsAt(ds, i / 200);
            let best = Infinity;
            for (let k = 0; k <= 2000; k++) {
                const r = nurbsAt(re, k / 2000);
                best = Math.min(best, Math.hypot(q.x - r.x, q.y - r.y));
            }
            expect(best).toBeLessThan(0.06);
        }
    });
});
