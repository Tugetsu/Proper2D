// Free-form curves (SPEC 4.1, Phase 7): ellipses / elliptic arcs and cubic Bezier pieces.
// Evaluation, derivatives, bounding boxes, closest points and intersections by flattening
// and refining. Splines are drawn and measured as their cubic Bezier pieces (nurbs.ts).
// No DOM.

import type { Pt } from './types';

const TAU = 2 * Math.PI;

// Ellipse or elliptic arc: center c, semi axes a (major, along rot) >= b > 0, CCW in the
// parametric angle t from t0 by sweep (0, 2pi]; point(t) = c + R(rot) (a cos t, b sin t).
export interface Ell {
    k: 'ell';
    c: Pt;
    a: number;
    b: number;
    rot: number;
    t0: number;
    sweep: number;
}

export interface Cubic {
    k: 'cubic';
    p0: Pt;
    p1: Pt;
    p2: Pt;
    p3: Pt;
}

export type Curve = Ell | Cubic;

// Parameter range: ellipse t0..t0+sweep, cubic 0..1.
export function curveRange(s: Curve): [number, number] {
    return s.k === 'ell' ? [s.t0, s.t0 + s.sweep] : [0, 1];
}

export function curveAt(s: Curve, t: number): Pt {
    if (s.k === 'ell') {
        const x = s.a * Math.cos(t), y = s.b * Math.sin(t);
        const cr = Math.cos(s.rot), sr = Math.sin(s.rot);
        return { x: s.c.x + x * cr - y * sr, y: s.c.y + x * sr + y * cr };
    }
    const u = 1 - t;
    const a = u * u * u, b = 3 * u * u * t, c = 3 * u * t * t, d = t * t * t;
    return {
        x: a * s.p0.x + b * s.p1.x + c * s.p2.x + d * s.p3.x,
        y: a * s.p0.y + b * s.p1.y + c * s.p2.y + d * s.p3.y,
    };
}

// First derivative d point / dt.
export function curveDeriv(s: Curve, t: number): Pt {
    if (s.k === 'ell') {
        const x = -s.a * Math.sin(t), y = s.b * Math.cos(t);
        const cr = Math.cos(s.rot), sr = Math.sin(s.rot);
        return { x: x * cr - y * sr, y: x * sr + y * cr };
    }
    const u = 1 - t;
    const k0 = 3 * u * u, k1 = 6 * u * t, k2 = 3 * t * t;
    return {
        x: k0 * (s.p1.x - s.p0.x) + k1 * (s.p2.x - s.p1.x) + k2 * (s.p3.x - s.p2.x),
        y: k0 * (s.p1.y - s.p0.y) + k1 * (s.p2.y - s.p1.y) + k2 * (s.p3.y - s.p2.y),
    };
}

export const curveStart = (s: Curve): Pt => curveAt(s, curveRange(s)[0]);
export const curveEnd = (s: Curve): Pt => curveAt(s, curveRange(s)[1]);
export const isFullEll = (s: Curve): boolean => s.k === 'ell' && s.sweep >= TAU - 1e-12;

// Point of the ellipse at polar angle phi from its center (the ray from c at phi).
export function ellParamOfPoint(s: Ell, p: Pt): number {
    const dx = p.x - s.c.x, dy = p.y - s.c.y;
    const cr = Math.cos(s.rot), sr = Math.sin(s.rot);
    const x = dx * cr + dy * sr, y = -dx * sr + dy * cr;
    return Math.atan2(y / s.b, x / s.a);
}

// True when parameter t lies on the curve's range (ellipse angles taken modulo 2pi).
export function onRange(s: Curve, t: number, eps = 1e-9): boolean {
    if (s.k === 'cubic') return t >= -eps && t <= 1 + eps;
    if (isFullEll(s)) return true;
    let d = (t - s.t0) % TAU;
    if (d < 0) d += TAU;
    return d <= s.sweep + eps || d >= TAU - eps;
}

// Parameter in the curve's range for an ellipse angle (unwrapped from t0).
function inRange(s: Curve, t: number): number {
    if (s.k === 'cubic') return t;
    let d = (t - s.t0) % TAU;
    if (d < 0) d += TAU;
    return s.t0 + d;
}

// Samples (parameter, point) dense enough that chords stay within tol of the curve.
export function flatten(s: Curve, tol: number): { t: number; p: Pt }[] {
    const [t0, t1] = curveRange(s);
    let n: number;
    if (s.k === 'ell') {
        // Chord error of a circle of radius a: a (1 - cos(dt / 2)) <= tol.
        const dt = 2 * Math.acos(Math.max(-1, 1 - tol / Math.max(s.a, tol)));
        n = Math.ceil(s.sweep / Math.max(dt, 1e-3));
    } else {
        // Second difference bound of a cubic: 6 max |P(i) - 2 P(i+1) + P(i+2)|, error <= M / (8 n^2).
        const dd = (a: Pt, b: Pt, c: Pt): number => Math.hypot(a.x - 2 * b.x + c.x, a.y - 2 * b.y + c.y);
        const m = 6 * Math.max(dd(s.p0, s.p1, s.p2), dd(s.p1, s.p2, s.p3));
        n = Math.ceil(Math.sqrt(m / (8 * Math.max(tol, 1e-12))));
    }
    n = Math.min(4096, Math.max(n, 2));
    const out: { t: number; p: Pt }[] = [];
    for (let i = 0; i <= n; i++) {
        const t = t0 + (t1 - t0) * i / n;
        out.push({ t, p: curveAt(s, t) });
    }
    return out;
}

// Size used for tolerances.
export function curveSize(s: Curve): number {
    if (s.k === 'ell') return s.a;
    const b = curveBox(s);
    return Math.max(b.maxX - b.minX, b.maxY - b.minY, 1e-9);
}

// Closest parameter to p: samples, then Newton on (B(t) - p) . B'(t) = 0, kept in range.
export function closestParam(s: Curve, p: Pt): number {
    const pts = flatten(s, curveSize(s) * 1e-3);
    let best = pts[0]?.t ?? 0, bd = Infinity;
    for (const q of pts) {
        const d = (q.p.x - p.x) ** 2 + (q.p.y - p.y) ** 2;
        if (d < bd) {
            bd = d;
            best = q.t;
        }
    }
    const [lo, hi] = curveRange(s);
    const h = (hi - lo) * 1e-6;
    let t = best;
    for (let i = 0; i < 30; i++) {
        const f = (u: number): number => {
            const q = curveAt(s, u), d = curveDeriv(s, u);
            return (q.x - p.x) * d.x + (q.y - p.y) * d.y;
        };
        const f0 = f(t), df = (f(t + h) - f(t - h)) / (2 * h);
        if (df === 0) break;
        let nt = t - f0 / df;
        if (!isFullEll(s)) nt = Math.min(hi, Math.max(lo, nt));
        if (Math.abs(nt - t) < 1e-14 * Math.max(1, Math.abs(t))) {
            t = nt;
            break;
        }
        t = nt;
    }
    return t;
}

export function closestOnCurve(p: Pt, s: Curve): Pt {
    return curveAt(s, closestParam(s, p));
}

export interface CBox {
    minX: number;
    minY: number;
    maxX: number;
    maxY: number;
}

export function curveBox(s: Curve): CBox {
    const b = { minX: Infinity, minY: Infinity, maxX: -Infinity, maxY: -Infinity };
    const add = (p: Pt): void => {
        b.minX = Math.min(b.minX, p.x);
        b.minY = Math.min(b.minY, p.y);
        b.maxX = Math.max(b.maxX, p.x);
        b.maxY = Math.max(b.maxY, p.y);
    };
    const [t0, t1] = curveRange(s);
    add(curveAt(s, t0));
    add(curveAt(s, t1));
    if (s.k === 'ell') {
        // Extremes where dx/dt = 0 or dy/dt = 0.
        const cr = Math.cos(s.rot), sr = Math.sin(s.rot);
        const tx = Math.atan2(-s.b * sr, s.a * cr), ty = Math.atan2(s.b * cr, s.a * sr);
        for (const t of [tx, tx + Math.PI, ty, ty + Math.PI]) if (onRange(s, t)) add(curveAt(s, t));
        return b;
    }
    // Roots of the derivative, per axis: a t^2 + b t + c = 0.
    for (const k of ['x', 'y'] as const) {
        const p0 = s.p0[k], p1 = s.p1[k], p2 = s.p2[k], p3 = s.p3[k];
        const a = -p0 + 3 * p1 - 3 * p2 + p3, bb = 2 * (p0 - 2 * p1 + p2), c = p1 - p0;
        const roots: number[] = [];
        if (Math.abs(a) < 1e-12) {
            if (Math.abs(bb) > 1e-12) roots.push(-c / bb);
        } else {
            const disc = bb * bb - 4 * a * c;
            if (disc >= 0) {
                const q = Math.sqrt(disc);
                roots.push((-bb + q) / (2 * a), (-bb - q) / (2 * a));
            }
        }
        for (const t of roots) if (t > 0 && t < 1) add(curveAt(s, t));
    }
    return b;
}

// Arc length by Gauss-Legendre quadrature on 16 sub-intervals.
const GX = [-0.9061798459386640, -0.5384693101056831, 0, 0.5384693101056831, 0.9061798459386640];
const GW = [0.2369268850561891, 0.4786286704993665, 0.5688888888888889, 0.4786286704993665, 0.2369268850561891];
export function curveLength(s: Curve, from?: number, to?: number): number {
    const [r0, r1] = curveRange(s);
    const a = from ?? r0, b = to ?? r1;
    const n = 16;
    let sum = 0;
    for (let i = 0; i < n; i++) {
        const u0 = a + (b - a) * i / n, u1 = a + (b - a) * (i + 1) / n;
        const h = (u1 - u0) / 2, m = (u0 + u1) / 2;
        for (let k = 0; k < GX.length; k++) {
            const d = curveDeriv(s, m + h * (GX[k] ?? 0));
            sum += (GW[k] ?? 0) * h * Math.hypot(d.x, d.y);
        }
    }
    return Math.abs(sum);
}

// Parameter at arc length l from the start (bisection on curveLength).
export function paramAtLength(s: Curve, l: number): number {
    const [r0, r1] = curveRange(s);
    let lo = r0, hi = r1;
    for (let i = 0; i < 60; i++) {
        const m = (lo + hi) / 2;
        if (curveLength(s, r0, m) < l) lo = m;
        else hi = m;
    }
    return (lo + hi) / 2;
}

// A plain carrier the curve can be cut against: segment, circle or arc (as in geom.ts).
export type Other =
    | { k: 'seg'; a: Pt; b: Pt }
    | { k: 'circle'; c: Pt; r: number }
    | { k: 'arc'; c: Pt; r: number; a0: number; sweep: number };

// Signed function whose zero is "the curve point lies on the other shape's carrier".
function carrierFn(o: Other): (p: Pt) => number {
    if (o.k === 'seg') {
        const dx = o.b.x - o.a.x, dy = o.b.y - o.a.y;
        const l = Math.hypot(dx, dy) || 1;
        return (p) => ((p.x - o.a.x) * dy - (p.y - o.a.y) * dx) / l;
    }
    return (p) => Math.hypot(p.x - o.c.x, p.y - o.c.y) - o.r;
}

function onOther(o: Other, p: Pt, eps: number): boolean {
    if (o.k === 'seg') {
        const dx = o.b.x - o.a.x, dy = o.b.y - o.a.y;
        const l2 = dx * dx + dy * dy;
        const t = l2 > 0 ? ((p.x - o.a.x) * dx + (p.y - o.a.y) * dy) / l2 : 0;
        const e = l2 > 0 ? eps / Math.sqrt(l2) : 0;
        return t >= -e && t <= 1 + e;
    }
    if (o.k === 'circle') return true;
    let d = (Math.atan2(p.y - o.c.y, p.x - o.c.x) - o.a0) % TAU;
    if (d < 0) d += TAU;
    const e = eps / Math.max(o.r, eps);
    return d <= o.sweep + e || d >= TAU - e;
}

// Parameters of the curve where it meets the other shape's carrier (sign changes of the
// carrier function along fine samples, refined by bisection; touching points by a local
// minimum test). `extent`: keep only hits within the other shape's extent.
export function curveHitsParams(s: Curve, o: Other, eps: number, extent = true): number[] {
    const f = carrierFn(o);
    const pts = flatten(s, curveSize(s) * 2e-4);
    const out: number[] = [];
    const push = (t: number): void => {
        const p = curveAt(s, t);
        if (Math.abs(f(p)) > eps * 10) return;
        if (extent && !onOther(o, p, eps)) return;
        if (out.some((u) => Math.hypot(curveAt(s, u).x - p.x, curveAt(s, u).y - p.y) <= eps)) return;
        out.push(t);
    };
    for (let i = 0; i + 1 < pts.length; i++) {
        const A = pts[i], B = pts[i + 1];
        if (!A || !B) continue;
        let fa = f(A.p);
        const fb = f(B.p);
        if (fa === 0) {
            push(A.t);
            continue;
        }
        if (fa * fb < 0) {
            let lo = A.t, hi = B.t;
            for (let k = 0; k < 80; k++) {
                const m = (lo + hi) / 2;
                const fm = f(curveAt(s, m));
                if (fa * fm <= 0) hi = m;
                else {
                    lo = m;
                    fa = fm;
                }
            }
            push((lo + hi) / 2);
        } else {
            // Possible touching point: minimum of |f| between samples.
            const C = pts[i + 2];
            if (C && Math.abs(fb) < Math.abs(fa) && Math.abs(fb) < Math.abs(f(C.p)) && Math.abs(fb) < eps * 50) {
                let lo = A.t, hi = C.t;
                for (let k = 0; k < 80; k++) {
                    const m1 = lo + (hi - lo) / 3, m2 = hi - (hi - lo) / 3;
                    if (Math.abs(f(curveAt(s, m1))) < Math.abs(f(curveAt(s, m2)))) hi = m2;
                    else lo = m1;
                }
                push((lo + hi) / 2);
            }
        }
    }
    const last = pts[pts.length - 1];
    if (last && f(last.p) === 0) push(last.t);
    return out.map((t) => inRange(s, t));
}

// Intersections of two curves: chord intersections of their flattenings refined by 2D
// Newton on (t, u).
export function curveCurveParams(s1: Curve, s2: Curve, eps: number): { t: number; u: number }[] {
    const tol = Math.min(curveSize(s1), curveSize(s2)) * 1e-3;
    const A = flatten(s1, tol), B = flatten(s2, tol);
    const out: { t: number; u: number }[] = [];
    for (let i = 0; i + 1 < A.length; i++) {
        const a0 = A[i], a1 = A[i + 1];
        if (!a0 || !a1) continue;
        for (let j = 0; j + 1 < B.length; j++) {
            const b0 = B[j], b1 = B[j + 1];
            if (!b0 || !b1) continue;
            const dax = a1.p.x - a0.p.x, day = a1.p.y - a0.p.y, dbx = b1.p.x - b0.p.x, dby = b1.p.y - b0.p.y;
            const den = dax * dby - day * dbx;
            if (den === 0) continue;
            const wx = b0.p.x - a0.p.x, wy = b0.p.y - a0.p.y;
            const ta = (wx * dby - wy * dbx) / den, tb = (wx * day - wy * dax) / den;
            const m = 0.05;
            if (ta < -m || ta > 1 + m || tb < -m || tb > 1 + m) continue;
            let t = a0.t + (a1.t - a0.t) * ta, u = b0.t + (b1.t - b0.t) * tb;
            for (let k = 0; k < 40; k++) {
                const p = curveAt(s1, t), q = curveAt(s2, u);
                const d1 = curveDeriv(s1, t), d2 = curveDeriv(s2, u);
                const rx = p.x - q.x, ry = p.y - q.y;
                const det = -d1.x * d2.y + d1.y * d2.x;
                if (det === 0) break;
                const dt = (-rx * -d2.y - -ry * -d2.x) / det;
                const du = (d1.x * -ry - d1.y * -rx) / det;
                t += dt;
                u += du;
                if (Math.abs(dt) + Math.abs(du) < 1e-15) break;
            }
            const p = curveAt(s1, t), q = curveAt(s2, u);
            if (Math.hypot(p.x - q.x, p.y - q.y) > eps || !onRange(s1, t) || !onRange(s2, u)) continue;
            if (out.some((o) => {
                const r = curveAt(s1, o.t);
                return Math.hypot(r.x - p.x, r.y - p.y) <= eps;
            })) continue;
            out.push({ t: inRange(s1, t), u: inRange(s2, u) });
        }
    }
    return out;
}

// Split a cubic at t (de Casteljau).
export function splitCubic(s: Cubic, t: number): [Cubic, Cubic] {
    const l = (a: Pt, b: Pt): Pt => ({ x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t });
    const a = l(s.p0, s.p1), b = l(s.p1, s.p2), c = l(s.p2, s.p3);
    const d = l(a, b), e = l(b, c), f = l(d, e);
    return [{ k: 'cubic', p0: s.p0, p1: a, p2: d, p3: f }, { k: 'cubic', p0: f, p1: e, p2: c, p3: s.p3 }];
}

// Part of a cubic between parameters t0 < t1.
export function subCubic(s: Cubic, t0: number, t1: number): Cubic {
    const right = splitCubic(s, t0)[1];
    return splitCubic(right, t0 >= 1 ? 0 : (t1 - t0) / (1 - t0))[0];
}

// Reverse a cubic.
export const reverseCubic = (s: Cubic): Cubic => ({ k: 'cubic', p0: s.p3, p1: s.p2, p2: s.p1, p3: s.p0 });

// Image of an ellipse (arc) under an affine map f. The images u, v of the semi axes are
// conjugate semi-diameters: point(t) = c + u cos t + v sin t. The principal axes are at
// t = theta with tan(2 theta) = 2 u.v / (|u|^2 - |v|^2); a mirroring map reverses the
// parameter direction, so the arc starts at the image of its old end.
export function affineEll(s: Ell, f: (p: Pt) => Pt): Ell {
    const c = f(s.c);
    const cr = Math.cos(s.rot), sr = Math.sin(s.rot);
    const pu = f({ x: s.c.x + s.a * cr, y: s.c.y + s.a * sr });
    const pv = f({ x: s.c.x - s.b * sr, y: s.c.y + s.b * cr });
    const u = { x: pu.x - c.x, y: pu.y - c.y }, v = { x: pv.x - c.x, y: pv.y - c.y };
    const th = 0.5 * Math.atan2(2 * (u.x * v.x + u.y * v.y), u.x * u.x + u.y * u.y - v.x * v.x - v.y * v.y);
    const A = { x: u.x * Math.cos(th) + v.x * Math.sin(th), y: u.y * Math.cos(th) + v.y * Math.sin(th) };
    const B = { x: -u.x * Math.sin(th) + v.x * Math.cos(th), y: -u.y * Math.sin(th) + v.y * Math.cos(th) };
    let a = Math.hypot(A.x, A.y), b = Math.hypot(B.x, B.y);
    let rot = Math.atan2(A.y, A.x);
    // New parameter tau = t - th (B to the left of A) or th - t (B to the right).
    const left = A.x * B.y - A.y * B.x >= 0;
    let t0 = left ? s.t0 - th : th - (s.t0 + s.sweep);
    if (b > a) {
        // The image's major axis is B: turn the frame by +/- 90 degrees.
        [a, b] = [b, a];
        rot += Math.PI / 2;
        t0 -= Math.PI / 2;
    }
    return { k: 'ell', c, a, b, rot, t0, sweep: s.sweep };
}

// Cubic Bezier pieces (at most `step` of parameter each, default 90 degrees) of an
// ellipse run from parameter t0 by sweep (signed: negative runs backwards). Error about
// 3e-4 of the radius at 90 degrees, 4e-6 at 45.
export function ellToCubics(e: Readonly<Ell>, t0: number, sweep: number, step = Math.PI / 2): Cubic[] {
    const n = Math.max(1, Math.ceil(Math.abs(sweep) / step - 1e-9));
    const dt = sweep / n, k = 4 / 3 * Math.tan(dt / 4);
    const cr = Math.cos(e.rot), sr = Math.sin(e.rot);
    const at = (t: number): Pt => {
        const x = e.a * Math.cos(t), y = e.b * Math.sin(t);
        return { x: e.c.x + x * cr - y * sr, y: e.c.y + x * sr + y * cr };
    };
    const tan = (t: number): Pt => {
        const x = -e.a * Math.sin(t), y = e.b * Math.cos(t);
        return { x: x * cr - y * sr, y: x * sr + y * cr };
    };
    const out: Cubic[] = [];
    for (let i = 0; i < n; i++) {
        const a = t0 + dt * i, b = a + dt;
        const p0 = at(a), p3 = at(b), d0 = tan(a), d3 = tan(b);
        out.push({ k: 'cubic', p0, p1: { x: p0.x + k * d0.x, y: p0.y + k * d0.y }, p2: { x: p3.x - k * d3.x, y: p3.y - k * d3.y }, p3 });
    }
    return out;
}
