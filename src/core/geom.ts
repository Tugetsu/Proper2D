// Pure 2D geometry. No DOM. Angles in radians, CCW positive, 0 = +X.

import {
    closestOnCurve, closestParam, curveAt, curveBox, curveCurveParams, curveDeriv, curveEnd, curveHitsParams,
    curveLength, curveStart, isFullEll, paramAtLength, type Cubic, type Curve, type Ell,
} from './curve';
import { ANGLE_EQ, PARALLEL_EQ, POINT_EQ } from './tolerance';
import type { Pt } from './types';

export const TAU = 2 * Math.PI;

export const pt = (x: number, y: number): Pt => ({ x, y });
export const add = (a: Pt, b: Pt): Pt => ({ x: a.x + b.x, y: a.y + b.y });
export const sub = (a: Pt, b: Pt): Pt => ({ x: a.x - b.x, y: a.y - b.y });
export const mul = (a: Pt, k: number): Pt => ({ x: a.x * k, y: a.y * k });
export const dot = (a: Pt, b: Pt): number => a.x * b.x + a.y * b.y;
export const cross = (a: Pt, b: Pt): number => a.x * b.y - a.y * b.x;
export const len = (a: Pt): number => Math.hypot(a.x, a.y);
export const dist = (a: Pt, b: Pt): number => Math.hypot(a.x - b.x, a.y - b.y);
export const mid = (a: Pt, b: Pt): Pt => ({ x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 });
export const angleOf = (v: Pt): number => Math.atan2(v.y, v.x);
export const angleTo = (from: Pt, to: Pt): number => Math.atan2(to.y - from.y, to.x - from.x);
export const polar = (c: Pt, r: number, a: number): Pt => ({ x: c.x + r * Math.cos(a), y: c.y + r * Math.sin(a) });
export const samePt = (a: Pt, b: Pt, eps = POINT_EQ): boolean => dist(a, b) <= eps;

// Angle normalized to [0, 2pi).
export function normAngle(a: number): number {
    let r = a % TAU;
    if (r < 0) r += TAU;
    if (r >= TAU) r -= TAU;
    return r;
}

// CCW sweep from a0 to a1 in (0, 2pi]. Equal angles give a full turn.
export function ccwSweep(a0: number, a1: number): number {
    const s = normAngle(a1 - a0);
    return s <= ANGLE_EQ ? TAU : s;
}

// Resolved shapes (point ids replaced by coordinates).
export type Shape =
    | { k: 'point'; p: Pt }
    | { k: 'seg'; a: Pt; b: Pt }
    | { k: 'arc'; c: Pt; r: number; a0: number; sweep: number } // CCW from a0 by sweep (0, 2pi]
    | { k: 'circle'; c: Pt; r: number }
    | Ell // Ellipse or elliptic arc (curve.ts)
    | Cubic // Cubic Bezier piece
    | { k: 'path'; parts: PathPart[]; closed: boolean }; // Polyline, spline (cubic pieces)

// Part of a path in path order. An arc part is stored CCW; rev = it is run from its end
// back to its start (a clockwise polyline segment).
export type PathPart =
    | { k: 'seg'; a: Pt; b: Pt }
    | { k: 'arc'; c: Pt; r: number; a0: number; sweep: number; rev: boolean }
    | Cubic; // In path order

// Plain shapes of a shape (the parts of a path, else the shape itself).
export function shapeParts(s: Shape): Shape[] {
    return s.k === 'path' ? s.parts : [s];
}

// Start and end of a path part in path order.
export function partStart(p: PathPart): Pt {
    return p.k === 'seg' ? p.a : p.k === 'cubic' ? p.p0 : p.rev ? arcEnd(p) : arcStart(p);
}
export function partEnd(p: PathPart): Pt {
    return p.k === 'seg' ? p.b : p.k === 'cubic' ? p.p3 : p.rev ? arcStart(p) : arcEnd(p);
}

export function partLength(p: PathPart): number {
    return p.k === 'seg' ? dist(p.a, p.b) : p.k === 'cubic' ? curveLength(p) : p.r * p.sweep;
}

// Integral of (x dy - y dx) / 2 along a cubic (5-point Gauss is exact for its degree 5).
function cubicAreaTerm(c: Cubic): number {
    const X = [0.0469100770306680, 0.2307653449471585, 0.5, 0.7692346550528415, 0.9530899229693320];
    const W = [0.1184634425280945, 0.2393143352496832, 0.2844444444444444, 0.2393143352496832, 0.1184634425280945];
    let a = 0;
    for (let i = 0; i < 5; i++) {
        const t = X[i] ?? 0;
        const p = curveAt(c, t), d = curveDeriv(c, t);
        a += (W[i] ?? 0) * (p.x * d.y - p.y * d.x) / 2;
    }
    return a;
}

// Signed area enclosed by a closed path (CCW positive): shoelace over the chords plus
// the circular segment of each arc (added when the arc bulges to the left of its chord).
export function pathArea(parts: readonly PathPart[]): number {
    let a = 0;
    for (const p of parts) {
        if (p.k === 'cubic') {
            a += cubicAreaTerm(p);
            continue;
        }
        const s = partStart(p), e = partEnd(p);
        a += (s.x * e.y - e.x * s.y) / 2;
        if (p.k === 'arc') {
            const seg = p.r * p.r * (p.sweep - Math.sin(p.sweep)) / 2;
            a += p.rev ? -seg : seg;
        }
    }
    return a;
}

export function arcStart(s: { c: Pt; r: number; a0: number }): Pt {
    return polar(s.c, s.r, s.a0);
}
export function arcEnd(s: { c: Pt; r: number; a0: number; sweep: number }): Pt {
    return polar(s.c, s.r, s.a0 + s.sweep);
}
export function arcMid(s: { c: Pt; r: number; a0: number; sweep: number }): Pt {
    return polar(s.c, s.r, s.a0 + s.sweep / 2);
}

// True when angle a lies on the arc a0..a0+sweep (CCW), ends included within eps (radians).
export function angleOnArc(a: number, a0: number, sweep: number, eps = ANGLE_EQ): boolean {
    const d = normAngle(a - a0);
    return d <= sweep + eps || d >= TAU - eps;
}

// Circle through three points; null when collinear.
export function circleFrom3(p1: Pt, p2: Pt, p3: Pt): { c: Pt; r: number } | null {
    const ax = p2.x - p1.x, ay = p2.y - p1.y;
    const bx = p3.x - p1.x, by = p3.y - p1.y;
    const d = 2 * (ax * by - ay * bx);
    const scale = Math.max(ax * ax + ay * ay, bx * bx + by * by);
    if (Math.abs(d) <= PARALLEL_EQ * scale || scale === 0) return null;
    const a2 = ax * ax + ay * ay, b2 = bx * bx + by * by;
    const c = { x: p1.x + (by * a2 - ay * b2) / d, y: p1.y + (ax * b2 - bx * a2) / d };
    return { c, r: dist(c, p1) };
}

// Arc from p1 through p2 to p3; direction follows the points. Returned CCW (a0, sweep):
// when the points run clockwise, the arc goes CCW from p3 to p1.
export function arcFrom3(p1: Pt, p2: Pt, p3: Pt): { c: Pt; r: number; a0: number; sweep: number; ccw: boolean } | null {
    const circ = circleFrom3(p1, p2, p3);
    if (!circ) return null;
    const ccw = cross(sub(p2, p1), sub(p3, p2)) > 0;
    const a1 = angleTo(circ.c, p1);
    const a3 = angleTo(circ.c, p3);
    if (ccw) return { ...circ, a0: a1, sweep: ccwSweep(a1, a3), ccw };
    return { ...circ, a0: a3, sweep: ccwSweep(a3, a1), ccw };
}

// Closest point on the infinite line through a, b (parameter t: 0 at a, 1 at b).
export function projectOnLine(p: Pt, a: Pt, b: Pt): { p: Pt; t: number } {
    const d = sub(b, a);
    const l2 = dot(d, d);
    if (l2 === 0) return { p: a, t: 0 };
    const t = dot(sub(p, a), d) / l2;
    return { p: add(a, mul(d, t)), t };
}

export function closestOnSegment(p: Pt, a: Pt, b: Pt): Pt {
    const { t } = projectOnLine(p, a, b);
    const tc = Math.min(1, Math.max(0, t));
    return add(a, mul(sub(b, a), tc));
}

export function closestOnCircle(p: Pt, c: Pt, r: number): Pt {
    const d = dist(p, c);
    if (d === 0) return { x: c.x + r, y: c.y };
    return add(c, mul(sub(p, c), r / d));
}

export function closestOnShape(p: Pt, s: Shape): Pt {
    switch (s.k) {
        case 'path': {
            let best = s.parts[0] ? closestOnShape(p, s.parts[0]) : p;
            for (const q of s.parts) {
                const c = closestOnShape(p, q);
                if (dist(p, c) < dist(p, best)) best = c;
            }
            return best;
        }
        case 'point': return s.p;
        case 'ell':
        case 'cubic': return closestOnCurve(p, s);
        case 'seg': return closestOnSegment(p, s.a, s.b);
        case 'circle': return closestOnCircle(p, s.c, s.r);
        case 'arc': {
            const a = angleTo(s.c, p);
            if (dist(p, s.c) > 0 && angleOnArc(a, s.a0, s.sweep)) return polar(s.c, s.r, a);
            const e0 = arcStart(s), e1 = arcEnd(s);
            return dist(p, e0) <= dist(p, e1) ? e0 : e1;
        }
    }
}

export function distToShape(p: Pt, s: Shape): number {
    return dist(p, closestOnShape(p, s));
}

// Intersections of infinite lines a1-a2 and b1-b2 (with parameters ta, tb).
export function lineLine(a1: Pt, a2: Pt, b1: Pt, b2: Pt): { p: Pt; ta: number; tb: number } | null {
    const da = sub(a2, a1), db = sub(b2, b1);
    const den = cross(da, db);
    if (Math.abs(den) <= PARALLEL_EQ * len(da) * len(db) || den === 0) return null;
    const w = sub(b1, a1);
    const ta = cross(w, db) / den;
    const tb = cross(w, da) / den;
    return { p: add(a1, mul(da, ta)), ta, tb };
}

// Intersections of the infinite line a-b with circle (c, r), with line parameters t.
export function lineCircle(a: Pt, b: Pt, c: Pt, r: number): { p: Pt; t: number }[] {
    const d = sub(b, a);
    const f = sub(a, c);
    const A = dot(d, d);
    if (A === 0) return [];
    const B = 2 * dot(f, d);
    const C = dot(f, f) - r * r;
    let disc = B * B - 4 * A * C;
    const tol = POINT_EQ * 4 * A * Math.max(r, 1); // Tangent within POINT_EQ counts as touching
    if (disc < -tol) return [];
    if (disc < tol) disc = 0;
    if (disc === 0) {
        const t = -B / (2 * A);
        return [{ p: add(a, mul(d, t)), t }];
    }
    const sq = Math.sqrt(disc);
    return [(-B - sq) / (2 * A), (-B + sq) / (2 * A)].map((t) => ({ p: add(a, mul(d, t)), t }));
}

export function circleCircle(c1: Pt, r1: number, c2: Pt, r2: number): Pt[] {
    const d = dist(c1, c2);
    if (d <= POINT_EQ) return []; // Concentric
    if (d > r1 + r2 + POINT_EQ || d < Math.abs(r1 - r2) - POINT_EQ) return [];
    const a = (r1 * r1 - r2 * r2 + d * d) / (2 * d);
    const h2 = r1 * r1 - a * a;
    const u = mul(sub(c2, c1), 1 / d);
    const m = add(c1, mul(u, a));
    if (h2 <= POINT_EQ * POINT_EQ * 4) return [m];
    const h = Math.sqrt(h2);
    const n = { x: -u.y, y: u.x };
    return [add(m, mul(n, h)), add(m, mul(n, -h))];
}

// Underlying circle of an arc or circle shape.
function circOf(s: Shape): { c: Pt; r: number } | null {
    return s.k === 'arc' || s.k === 'circle' ? { c: s.c, r: s.r } : null;
}

// True when point q (known to be on the shape's carrier) lies within the shape's extent.
function onExtent(q: Pt, s: Shape, t?: number): boolean {
    switch (s.k) {
        case 'seg': {
            const l = dist(s.a, s.b);
            const eps = l > 0 ? POINT_EQ / l : 0;
            const tt = t ?? projectOnLine(q, s.a, s.b).t;
            return tt >= -eps && tt <= 1 + eps;
        }
        case 'arc': return angleOnArc(angleTo(s.c, q), s.a0, s.sweep, POINT_EQ / Math.max(s.r, POINT_EQ));
        case 'circle': return true;
        case 'point': return false;
        case 'ell':
        case 'cubic': return dist(closestOnCurve(q, s), q) <= POINT_EQ;
        case 'path': return s.parts.some((p) => onExtent(q, p));
    }
}

// Intersection points of two shapes (within their extents).
export function intersect(s1: Shape, s2: Shape): Pt[] {
    if (s1.k === 'path' || s2.k === 'path') {
        const out: Pt[] = [];
        for (const a of shapeParts(s1)) {
            for (const b of shapeParts(s2)) for (const q of intersect(a, b)) if (!out.some((o) => samePt(o, q))) out.push(q);
        }
        return out;
    }
    if (s1.k === 'point' || s2.k === 'point') return [];
    if (isCurve(s1) || isCurve(s2)) {
        if (isCurve(s1) && isCurve(s2)) return curveCurveParams(s1, s2, POINT_EQ).map((h) => curveAt(s1, h.t));
        const cv = (isCurve(s1) ? s1 : s2) as Curve;
        const o = (isCurve(s1) ? s2 : s1) as Extract<Shape, { k: 'seg' | 'circle' | 'arc' }>;
        return curveHitsParams(cv, o, POINT_EQ).map((t) => curveAt(cv, t));
    }
    if (s1.k === 'seg' && s2.k === 'seg') {
        const r = lineLine(s1.a, s1.b, s2.a, s2.b);
        if (!r) return [];
        return onExtent(r.p, s1, r.ta) && onExtent(r.p, s2, r.tb) ? [r.p] : [];
    }
    if (s1.k === 'seg' || s2.k === 'seg') {
        const sg = (s1.k === 'seg' ? s1 : s2) as Extract<Shape, { k: 'seg' }>;
        const other = s1.k === 'seg' ? s2 : s1;
        const c = circOf(other);
        if (!c) return [];
        return lineCircle(sg.a, sg.b, c.c, c.r)
            .filter((h) => onExtent(h.p, sg, h.t) && onExtent(h.p, other))
            .map((h) => h.p);
    }
    const c1 = circOf(s1), c2 = circOf(s2);
    if (!c1 || !c2) return [];
    return circleCircle(c1.c, c1.r, c2.c, c2.r).filter((q) => onExtent(q, s1) && onExtent(q, s2));
}

export function isCurve(s: Shape): s is Curve {
    return s.k === 'ell' || s.k === 'cubic';
}

// Tangent points on circle (c, r) as seen from p (0 when p is inside, 1 when on it).
export function tangentPoints(p: Pt, c: Pt, r: number): Pt[] {
    const d = dist(p, c);
    if (d < r - POINT_EQ) return [];
    if (d <= r + POINT_EQ) return [closestOnCircle(p, c, r)];
    const a = angleTo(c, p);
    const b = Math.acos(r / d);
    return [polar(c, r, a + b), polar(c, r, a - b)];
}

// Foot of the perpendicular from p onto the shape's carrier (infinite line / full circle).
// For circles there are two (near and far); nearest first.
export function perpendicularFeet(p: Pt, s: Shape): Pt[] {
    switch (s.k) {
        case 'path': return s.parts.flatMap((q) => perpendicularFeet(p, q));
        case 'seg': return [projectOnLine(p, s.a, s.b).p];
        case 'arc':
        case 'circle': {
            if (dist(p, s.c) === 0) return [];
            const near = closestOnCircle(p, s.c, s.r);
            const far = add(s.c, mul(sub(s.c, near), 1));
            return [near, far];
        }
        case 'point': return [];
        case 'ell':
        case 'cubic': {
            // Local minima and maxima of the distance: the nearest one, then the farthest
            // on a full ellipse.
            const near = curveAt(s, closestParam(s, p));
            if (s.k === 'ell' && isFullEll(s)) {
                let far = near, fd = 0;
                for (let i = 0; i < 64; i++) {
                    const q = curveAt(s, s.t0 + i * TAU / 64);
                    if (dist(q, p) > fd) {
                        fd = dist(q, p);
                        far = q;
                    }
                }
                return [near, far];
            }
            return [near];
        }
    }
}

export interface Box {
    minX: number;
    minY: number;
    maxX: number;
    maxY: number;
}

export const emptyBox = (): Box => ({ minX: Infinity, minY: Infinity, maxX: -Infinity, maxY: -Infinity });
export const boxIsEmpty = (b: Box): boolean => b.minX > b.maxX || b.minY > b.maxY;

export function boxAdd(b: Box, p: Pt): void {
    if (p.x < b.minX) b.minX = p.x;
    if (p.y < b.minY) b.minY = p.y;
    if (p.x > b.maxX) b.maxX = p.x;
    if (p.y > b.maxY) b.maxY = p.y;
}

export function boxUnion(a: Box, b: Box): Box {
    return {
        minX: Math.min(a.minX, b.minX), minY: Math.min(a.minY, b.minY),
        maxX: Math.max(a.maxX, b.maxX), maxY: Math.max(a.maxY, b.maxY),
    };
}

export function shapeBox(s: Shape): Box {
    const b = emptyBox();
    switch (s.k) {
        case 'point': boxAdd(b, s.p); break;
        case 'seg': boxAdd(b, s.a); boxAdd(b, s.b); break;
        case 'circle':
            boxAdd(b, { x: s.c.x - s.r, y: s.c.y - s.r });
            boxAdd(b, { x: s.c.x + s.r, y: s.c.y + s.r });
            break;
        case 'arc':
            boxAdd(b, arcStart(s));
            boxAdd(b, arcEnd(s));
            for (let q = 0; q < 4; q++) {
                const a = q * Math.PI / 2;
                if (angleOnArc(a, s.a0, s.sweep)) boxAdd(b, polar(s.c, s.r, a));
            }
            break;
        case 'ell':
        case 'cubic': {
            const cb = curveBox(s);
            boxAdd(b, { x: cb.minX, y: cb.minY });
            boxAdd(b, { x: cb.maxX, y: cb.maxY });
            break;
        }
        case 'path':
            for (const q of s.parts) {
                const qb = shapeBox(q);
                boxAdd(b, { x: qb.minX, y: qb.minY });
                boxAdd(b, { x: qb.maxX, y: qb.maxY });
            }
            break;
    }
    return b;
}

// Box fully inside another.
export const boxInside = (inner: Box, outer: Box): boolean =>
    inner.minX >= outer.minX && inner.maxX <= outer.maxX && inner.minY >= outer.minY && inner.maxY <= outer.maxY;

export const boxesOverlap = (a: Box, b: Box): boolean =>
    a.minX <= b.maxX && a.maxX >= b.minX && a.minY <= b.maxY && a.maxY >= b.minY;

export const pointInBox = (p: Pt, b: Box): boolean => p.x >= b.minX && p.x <= b.maxX && p.y >= b.minY && p.y <= b.maxY;

// Does the shape touch (intersect or lie inside) the box? Used by crossing selection.
export function shapeTouchesBox(s: Shape, b: Box): boolean {
    const sb = shapeBox(s);
    if (!boxesOverlap(sb, b)) return false;
    if (boxInside(sb, b)) return true;
    if (s.k === 'path') return s.parts.some((q) => shapeTouchesBox(q, b));
    if (s.k === 'point') return pointInBox(s.p, b);
    const corners = [pt(b.minX, b.minY), pt(b.maxX, b.minY), pt(b.maxX, b.maxY), pt(b.minX, b.maxY)];
    if (s.k === 'seg' && (pointInBox(s.a, b) || pointInBox(s.b, b))) return true;
    if (s.k === 'arc' && (pointInBox(arcStart(s), b) || pointInBox(arcEnd(s), b))) return true;
    if (isCurve(s) && (pointInBox(curveStart(s), b) || pointInBox(curveEnd(s), b))) return true;
    for (let i = 0; i < 4; i++) {
        const e: Shape = { k: 'seg', a: corners[i] ?? pt(0, 0), b: corners[(i + 1) % 4] ?? pt(0, 0) };
        if (intersect(s, e).length > 0) return true;
    }
    return false;
}

export function segLength(a: Pt, b: Pt): number {
    return dist(a, b);
}

// The same part run the other way.
export function reversePart(p: PathPart): PathPart {
    if (p.k === 'seg') return { k: 'seg', a: p.b, b: p.a };
    if (p.k === 'cubic') return { k: 'cubic', p0: p.p3, p1: p.p2, p2: p.p1, p3: p.p0 };
    return { ...p, rev: !p.rev };
}

// Point at length l (0 .. partLength) from the start of a part, in path order.
export function pointAlongPart(p: PathPart, l: number): Pt {
    const L = partLength(p);
    const f = L > 0 ? Math.min(1, Math.max(0, l / L)) : 0;
    if (p.k === 'seg') return add(p.a, mul(sub(p.b, p.a), f));
    if (p.k === 'cubic') return curveAt(p, paramAtLength(p, l));
    const a = p.rev ? p.a0 + p.sweep * (1 - f) : p.a0 + p.sweep * f;
    return polar(p.c, p.r, a);
}
