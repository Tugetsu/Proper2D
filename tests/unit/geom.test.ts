import { describe, expect, it } from 'vitest';
import {
    angleOnArc, arcFrom3, ccwSweep, circleCircle, circleFrom3, closestOnShape, intersect, lineCircle, lineLine,
    normAngle, perpendicularFeet, pt, shapeBox, shapeTouchesBox, tangentPoints, TAU, type Shape,
} from '../../src/core/geom';
import { POINT_EQ } from '../../src/core/tolerance';

const near = (a: { x: number; y: number }, b: { x: number; y: number }): void => {
    expect(Math.abs(a.x - b.x)).toBeLessThanOrEqual(POINT_EQ);
    expect(Math.abs(a.y - b.y)).toBeLessThanOrEqual(POINT_EQ);
};

describe('angles', () => {
    it('normAngle maps to [0, 2pi)', () => {
        expect(normAngle(-Math.PI / 2)).toBeCloseTo(1.5 * Math.PI, 12);
        expect(normAngle(TAU)).toBe(0);
        expect(normAngle(5 * Math.PI)).toBeCloseTo(Math.PI, 12);
    });
    it('ccwSweep gives (0, 2pi]', () => {
        expect(ccwSweep(0, Math.PI / 2)).toBeCloseTo(Math.PI / 2, 12);
        expect(ccwSweep(Math.PI / 2, 0)).toBeCloseTo(1.5 * Math.PI, 12);
        expect(ccwSweep(1, 1)).toBe(TAU);
    });
    it('angleOnArc handles wrap-around', () => {
        expect(angleOnArc(0, 1.5 * Math.PI, Math.PI)).toBe(true);
        expect(angleOnArc(Math.PI, 1.5 * Math.PI, Math.PI)).toBe(false);
    });
});

describe('circles and arcs from points', () => {
    it('circleFrom3', () => {
        const c = circleFrom3(pt(10, 0), pt(0, 10), pt(-10, 0));
        expect(c).not.toBeNull();
        near(c?.c ?? pt(9, 9), pt(0, 0));
        expect(c?.r).toBeCloseTo(10, 12);
        expect(circleFrom3(pt(0, 0), pt(1, 1), pt(2, 2))).toBeNull();
    });
    it('arcFrom3 CCW and CW', () => {
        const a = arcFrom3(pt(10, 0), pt(0, 10), pt(-10, 0));
        expect(a?.ccw).toBe(true);
        expect(a?.a0).toBeCloseTo(0, 12);
        expect(a?.sweep).toBeCloseTo(Math.PI, 12);
        const b = arcFrom3(pt(-10, 0), pt(0, 10), pt(10, 0)); // Clockwise -> stored CCW from end to start
        expect(b?.ccw).toBe(false);
        expect(b?.a0).toBeCloseTo(0, 12);
        expect(b?.sweep).toBeCloseTo(Math.PI, 12);
    });
});

describe('intersections', () => {
    it('lineLine', () => {
        const r = lineLine(pt(0, 0), pt(10, 10), pt(0, 10), pt(10, 0));
        near(r?.p ?? pt(0, 0), pt(5, 5));
        expect(lineLine(pt(0, 0), pt(1, 0), pt(0, 1), pt(1, 1))).toBeNull();
    });
    it('lineCircle: two, tangent, none', () => {
        expect(lineCircle(pt(-20, 0), pt(20, 0), pt(0, 0), 10).map((h) => h.p.x)).toEqual([-10, 10]);
        const t = lineCircle(pt(-20, 10), pt(20, 10), pt(0, 0), 10);
        expect(t).toHaveLength(1);
        near(t[0]?.p ?? pt(9, 9), pt(0, 10));
        expect(lineCircle(pt(-20, 11), pt(20, 11), pt(0, 0), 10)).toHaveLength(0);
    });
    it('circleCircle', () => {
        const r = circleCircle(pt(0, 0), 10, pt(10, 0), 10);
        expect(r).toHaveLength(2);
        near(r[0] ?? pt(0, 0), pt(5, Math.sqrt(75)));
        expect(circleCircle(pt(0, 0), 5, pt(10, 0), 5)).toHaveLength(1);
        expect(circleCircle(pt(0, 0), 1, pt(10, 0), 1)).toHaveLength(0);
    });
    it('intersect respects segment and arc extents', () => {
        const s1: Shape = { k: 'seg', a: pt(0, 0), b: pt(4, 0) };
        const s2: Shape = { k: 'seg', a: pt(5, -1), b: pt(5, 1) };
        expect(intersect(s1, s2)).toEqual([]);
        const arc: Shape = { k: 'arc', c: pt(0, 0), r: 10, a0: 0, sweep: Math.PI / 2 }; // First quadrant
        const hor: Shape = { k: 'seg', a: pt(-20, 5), b: pt(20, 5) };
        const hits = intersect(arc, hor);
        expect(hits).toHaveLength(1);
        near(hits[0] ?? pt(0, 0), pt(Math.sqrt(75), 5));
    });
});

describe('projections, tangents, boxes', () => {
    it('closest point on arc falls back to nearest end', () => {
        const arc: Shape = { k: 'arc', c: pt(0, 0), r: 10, a0: 0, sweep: Math.PI / 2 };
        near(closestOnShape(pt(0, -20), arc), pt(10, 0));
        near(closestOnShape(pt(20, 20), arc), pt(10 / Math.SQRT2, 10 / Math.SQRT2));
    });
    it('tangent points from outside point', () => {
        const t = tangentPoints(pt(20, 0), pt(0, 0), 10);
        expect(t).toHaveLength(2);
        near(t[0] ?? pt(0, 0), pt(5, Math.sqrt(75)));
        expect(tangentPoints(pt(1, 0), pt(0, 0), 10)).toEqual([]);
    });
    it('perpendicular feet on line and circle', () => {
        near(perpendicularFeet(pt(3, 7), { k: 'seg', a: pt(0, 0), b: pt(10, 0) })[0] ?? pt(9, 9), pt(3, 0));
        const f = perpendicularFeet(pt(20, 0), { k: 'circle', c: pt(0, 0), r: 5 });
        near(f[0] ?? pt(0, 0), pt(5, 0));
        near(f[1] ?? pt(0, 0), pt(-5, 0));
    });
    it('arc bounding box includes quadrant points', () => {
        const b = shapeBox({ k: 'arc', c: pt(0, 0), r: 10, a0: -Math.PI / 4, sweep: Math.PI / 2 });
        expect(b.maxX).toBeCloseTo(10, 12);
        expect(b.minX).toBeCloseTo(10 / Math.SQRT2, 12);
    });
    it('shapeTouchesBox for crossing selection', () => {
        const box = { minX: 0, minY: 0, maxX: 10, maxY: 10 };
        expect(shapeTouchesBox({ k: 'seg', a: pt(-5, 5), b: pt(15, 5) }, box)).toBe(true);
        expect(shapeTouchesBox({ k: 'circle', c: pt(5, 5), r: 100 }, box)).toBe(false); // Box inside circle
        expect(shapeTouchesBox({ k: 'circle', c: pt(5, 5), r: 6 }, box)).toBe(true);
        expect(shapeTouchesBox({ k: 'seg', a: pt(20, 20), b: pt(30, 30) }, box)).toBe(false);
    });
});
