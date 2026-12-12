// Phase 7: ellipse and cubic geometry (curve.ts) and its use through geom.ts.

import { describe, expect, it } from 'vitest';
import {
    affineEll, closestParam, curveAt, curveBox, curveHitsParams, curveLength, splitCubic, type Cubic, type Ell,
} from '../../src/core/curve';
import { intersect, pathArea, shapeBox } from '../../src/core/geom';

const E: Ell = { k: 'ell', c: { x: 10, y: 5 }, a: 20, b: 10, rot: Math.PI / 6, t0: 0, sweep: 2 * Math.PI };
const C: Cubic = { k: 'cubic', p0: { x: 0, y: 0 }, p1: { x: 10, y: 20 }, p2: { x: 30, y: -20 }, p3: { x: 40, y: 0 } };
const onEll = (s: Ell, p: { x: number; y: number }): number => {
    const dx = p.x - s.c.x, dy = p.y - s.c.y;
    const x = dx * Math.cos(s.rot) + dy * Math.sin(s.rot), y = -dx * Math.sin(s.rot) + dy * Math.cos(s.rot);
    return (x / s.a) ** 2 + (y / s.b) ** 2;
};

describe('curves', () => {
    it('ellipse box, length (Ramanujan check) and closest point', () => {
        const b = curveBox({ ...E, rot: 0 });
        expect(b.minX).toBeCloseTo(-10, 12);
        expect(b.maxY).toBeCloseTo(15, 12);
        const h = ((20 - 10) / (20 + 10)) ** 2;
        expect(curveLength(E)).toBeCloseTo(Math.PI * 30 * (1 + 3 * h / (10 + Math.sqrt(4 - 3 * h))), 6);
        const p = curveAt(E, closestParam(E, { x: 40, y: 30 }));
        expect(onEll(E, p)).toBeCloseTo(1, 9);
        // Closest: the normal at p passes through the query point.
        const t = closestParam(E, { x: 40, y: 30 });
        const d = { x: -20 * Math.sin(t), y: 10 * Math.cos(t) };
        const tan = { x: d.x * Math.cos(E.rot) - d.y * Math.sin(E.rot), y: d.x * Math.sin(E.rot) + d.y * Math.cos(E.rot) };
        expect((40 - p.x) * tan.x + (30 - p.y) * tan.y).toBeCloseTo(0, 6);
    });

    it('intersections: line x ellipse exact, cubic x line, ellipse x circle', () => {
        const s: Ell = { ...E, rot: 0, c: { x: 0, y: 0 } };
        const hits = intersect(s, { k: 'seg', a: { x: 10, y: -50 }, b: { x: 10, y: 50 } });
        expect(hits).toHaveLength(2);
        for (const h of hits) expect(Math.abs(h.y)).toBeCloseTo(10 * Math.sqrt(1 - 0.25), 9);
        const ch = curveHitsParams(C, { k: 'seg', a: { x: -5, y: 0 }, b: { x: 45, y: 0 } }, 1e-9);
        expect(ch).toHaveLength(3); // Both ends and the middle crossing
        expect(intersect(s, { k: 'circle', c: { x: 0, y: 0 }, r: 15 })).toHaveLength(4);
    });

    it('box of a cubic includes its extremes; split keeps the curve; area of a cubic path', () => {
        const b = shapeBox(C);
        expect(b.maxY).toBeCloseTo(Math.max(...Array.from({ length: 1001 }, (_, i) => curveAt(C, i / 1000).y)), 4); // Sampled reference
        const [l, r] = splitCubic(C, 0.3);
        expect(curveAt(l, 0.5).x).toBeCloseTo(curveAt(C, 0.15).x, 12);
        expect(curveAt(r, 0.5).y).toBeCloseTo(curveAt(C, 0.65).y, 12);
        // Circle of radius 10 from 4 cubics (k = 0.5523): area close to 100 pi.
        const k = 0.5522847498 * 10;
        const parts: Cubic[] = [
            { k: 'cubic', p0: { x: 10, y: 0 }, p1: { x: 10, y: k }, p2: { x: k, y: 10 }, p3: { x: 0, y: 10 } },
            { k: 'cubic', p0: { x: 0, y: 10 }, p1: { x: -k, y: 10 }, p2: { x: -10, y: k }, p3: { x: -10, y: 0 } },
            { k: 'cubic', p0: { x: -10, y: 0 }, p1: { x: -10, y: -k }, p2: { x: -k, y: -10 }, p3: { x: 0, y: -10 } },
            { k: 'cubic', p0: { x: 0, y: -10 }, p1: { x: k, y: -10 }, p2: { x: 10, y: -k }, p3: { x: 10, y: 0 } },
        ];
        expect(pathArea(parts)).toBeCloseTo(100 * Math.PI, 0);
    });

    it('affine image of an ellipse: points map onto the new ellipse, mirror keeps the arc', () => {
        const f = (p: { x: number; y: number }): { x: number; y: number } => ({ x: 2 * p.x + 0.5 * p.y + 3, y: -0.3 * p.x + p.y - 1 });
        const arc: Ell = { ...E, t0: 0.4, sweep: 2 };
        const img = affineEll(arc, f);
        expect(img.a).toBeGreaterThanOrEqual(img.b);
        for (let i = 0; i <= 10; i++) {
            const t = arc.t0 + arc.sweep * i / 10;
            const q = f(curveAt(arc, t));
            expect(onEll(img, q)).toBeCloseTo(1, 9);
        }
        const near = (p: { x: number; y: number }, q: { x: number; y: number }): void => {
            expect(p.x).toBeCloseTo(q.x, 9);
            expect(p.y).toBeCloseTo(q.y, 9);
        };
        near(curveAt(img, img.t0), f(curveAt(arc, arc.t0)));
        near(curveAt(img, img.t0 + img.sweep), f(curveAt(arc, arc.t0 + arc.sweep)));
        const mir = (p: { x: number; y: number }): { x: number; y: number } => ({ x: -p.x, y: p.y });
        const m = affineEll(arc, mir);
        near(curveAt(m, m.t0), mir(curveAt(arc, arc.t0 + arc.sweep)));
        near(curveAt(m, m.t0 + m.sweep), mir(curveAt(arc, arc.t0)));
        near(curveAt(m, m.t0 + m.sweep / 2), mir(curveAt(arc, arc.t0 + arc.sweep / 2)));
    });
});
