// Measurements for the info tools (Phase 12): lengths, shortest distances between
// shapes, areas of polygons. No DOM.

import { curveAt, curveLength, curveRange } from './curve';
import { closestOnShape, dist, intersect, partLength, shapeParts, TAU, type Shape } from './geom';
import type { Pt } from './types';

// Length of a shape (0 for a point).
export function shapeLength(s: Shape): number {
    switch (s.k) {
        case 'point': return 0;
        case 'seg': return dist(s.a, s.b);
        case 'arc': return s.r * s.sweep;
        case 'circle': return TAU * s.r;
        case 'ell': case 'cubic': return curveLength(s);
        case 'path': return s.parts.reduce((a, p) => a + partLength(p), 0);
    }
}

// Points spread along a shape (n per plain part, ends included).
export function shapeSamples(s: Shape, n: number): Pt[] {
    const out: Pt[] = [];
    for (const q of shapeParts(s)) {
        for (let i = 0; i <= n; i++) {
            const t = i / n;
            switch (q.k) {
                case 'point': out.push(q.p); i = n; break;
                case 'seg': out.push({ x: q.a.x + (q.b.x - q.a.x) * t, y: q.a.y + (q.b.y - q.a.y) * t }); break;
                case 'arc': {
                    const a = q.a0 + q.sweep * t;
                    out.push({ x: q.c.x + q.r * Math.cos(a), y: q.c.y + q.r * Math.sin(a) });
                    break;
                }
                case 'circle': {
                    const a = TAU * t;
                    out.push({ x: q.c.x + q.r * Math.cos(a), y: q.c.y + q.r * Math.sin(a) });
                    break;
                }
                case 'ell': case 'cubic': {
                    const [t0, t1] = curveRange(q);
                    out.push(curveAt(q, t0 + (t1 - t0) * t));
                    break;
                }
                case 'path': break; // Not a plain part
            }
        }
    }
    return out;
}

const SAMPLES = 64; // Per plain part, for the start of the search
const REFINE = 60; // Alternating projection steps

// Shortest distance between two shapes with the nearest points (a on s1, b on s2). The
// coarse nearest sample pairs are refined by projecting back and forth.
export function shapeDistance(s1: Shape, s2: Shape): { d: number; a: Pt; b: Pt } {
    const hit = intersect(s1, s2)[0];
    if (hit) return { d: 0, a: hit, b: hit };
    const p1 = shapeSamples(s1, SAMPLES), p2 = shapeSamples(s2, SAMPLES);
    // Start points: the nearest sample of s2 for every sample of s1 (and the reverse),
    // best few of each.
    const starts: { a: Pt; d: number }[] = [];
    for (const a of p1) {
        const b = closestOnShape(a, s2);
        starts.push({ a, d: dist(a, b) });
    }
    for (const b of p2) {
        const a = closestOnShape(b, s1);
        starts.push({ a, d: dist(a, b) });
    }
    starts.sort((u, v) => u.d - v.d);
    let best = { d: Infinity, a: p1[0] ?? { x: 0, y: 0 }, b: p2[0] ?? { x: 0, y: 0 } };
    for (const st of starts.slice(0, 8)) {
        let a = st.a, b = closestOnShape(a, s2);
        for (let i = 0; i < REFINE; i++) {
            const a2 = closestOnShape(b, s1);
            const b2 = closestOnShape(a2, s2);
            const done = dist(a2, a) < 1e-13 && dist(b2, b) < 1e-13;
            a = a2;
            b = b2;
            if (done) break;
        }
        const d = dist(a, b);
        if (d < best.d) best = { d, a, b };
    }
    return best;
}

// Area (unsigned) and perimeter of a polygon through the points (closed).
export function polygonArea(pts: readonly Pt[]): { area: number; perimeter: number } {
    let a = 0, per = 0;
    for (let i = 0; i < pts.length; i++) {
        const p = pts[i], q = pts[(i + 1) % pts.length];
        if (!p || !q) continue;
        a += p.x * q.y - q.x * p.y;
        per += dist(p, q);
    }
    return { area: Math.abs(a) / 2, perimeter: pts.length > 1 ? per : 0 };
}

// Is p inside the polygon (even-odd)?
export function insidePolygon(poly: readonly Pt[], p: Pt): boolean {
    let inside = false;
    for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
        const a = poly[i], b = poly[j];
        if (!a || !b) continue;
        if ((a.y > p.y) !== (b.y > p.y) && p.x < (b.x - a.x) * (p.y - a.y) / (b.y - a.y) + a.x) inside = !inside;
    }
    return inside;
}
