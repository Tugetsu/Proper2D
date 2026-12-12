// NURBS splines (SPEC 4.1, Phase 7): evaluation, Bezier decomposition into cubic pieces
// (drawing, snapping, cutting), interpolation through fit points and simplification.
// Algorithms after Piegl & Tiller, "The NURBS Book" (A2.1, A2.2, A5.1, A9.1). No DOM.

import { curveAt, curveDeriv, curveLength, type Cubic } from './curve';
import type { Pt } from './types';

export interface Nurbs {
    degree: number;
    poles: Pt[];
    knots: number[];
    weights: number[];
}

// Knot span index i with knots[i] <= u < knots[i + 1] (last span for u = end).
function findSpan(n: number, p: number, u: number, U: readonly number[]): number {
    const at = (i: number): number => U[i] ?? 0;
    if (u >= at(n + 1)) return n;
    if (u <= at(p)) return p;
    let lo = p, hi = n + 1;
    let mid = (lo + hi) >> 1;
    while (u < at(mid) || u >= at(mid + 1)) {
        if (u < at(mid)) hi = mid;
        else lo = mid;
        mid = (lo + hi) >> 1;
    }
    return mid;
}

// Non-zero basis functions N[i-p..i] at u.
function basis(i: number, u: number, p: number, U: readonly number[]): number[] {
    const N = [1];
    const left: number[] = [], right: number[] = [];
    for (let j = 1; j <= p; j++) {
        left[j] = u - (U[i + 1 - j] ?? 0);
        right[j] = (U[i + j] ?? 0) - u;
        let saved = 0;
        for (let r = 0; r < j; r++) {
            const den = (right[r + 1] ?? 0) + (left[j - r] ?? 0);
            const tmp = den === 0 ? 0 : (N[r] ?? 0) / den;
            N[r] = saved + (right[r + 1] ?? 0) * tmp;
            saved = (left[j - r] ?? 0) * tmp;
        }
        N[j] = saved;
    }
    return N;
}

export function domain(s: Nurbs): [number, number] {
    return [s.knots[s.degree] ?? 0, s.knots[s.poles.length] ?? 1];
}

export function nurbsAt(s: Nurbs, u: number): Pt {
    const p = s.degree, n = s.poles.length - 1;
    const span = findSpan(n, p, u, s.knots);
    const N = basis(span, u, p, s.knots);
    let x = 0, y = 0, w = 0;
    for (let j = 0; j <= p; j++) {
        const k = span - p + j;
        const P = s.poles[k] ?? { x: 0, y: 0 };
        const wk = (s.weights[k] ?? 1) * (N[j] ?? 0);
        x += P.x * wk;
        y += P.y * wk;
        w += wk;
    }
    return w === 0 ? { x: 0, y: 0 } : { x: x / w, y: y / w };
}

export function isRational(s: Nurbs): boolean {
    return s.weights.some((w) => Math.abs(w - 1) > 1e-12);
}

// Valid clamped spline? Returns an error text or null.
export function checkNurbs(s: Nurbs): string | null {
    if (!Number.isInteger(s.degree) || s.degree < 1) return 'degree must be 1 or more';
    if (s.poles.length < s.degree + 1) return 'needs at least degree + 1 poles';
    if (s.knots.length !== s.poles.length + s.degree + 1) return 'knots must be poles + degree + 1';
    if (s.weights.length !== s.poles.length) return 'one weight per pole';
    if (s.weights.some((w) => !(w > 0))) return 'weights must be positive';
    for (let i = 1; i < s.knots.length; i++) if ((s.knots[i] ?? 0) < (s.knots[i - 1] ?? 0)) return 'knots must not decrease';
    const [a, b] = domain(s);
    if (!(b > a)) return 'empty knot domain';
    return null;
}

// Insert knot u once (Boehm, A5.1 for one insertion), homogeneous coordinates.
function insertKnot(s: Nurbs, u: number): Nurbs {
    const p = s.degree, n = s.poles.length - 1, U = s.knots;
    const k = findSpan(n, p, u, U);
    const Pw = s.poles.map((q, i) => ({ x: q.x * (s.weights[i] ?? 1), y: q.y * (s.weights[i] ?? 1), w: s.weights[i] ?? 1 }));
    const Q: { x: number; y: number; w: number }[] = [];
    for (let i = 0; i <= n + 1; i++) {
        if (i <= k - p) Q.push(Pw[i] ?? { x: 0, y: 0, w: 1 });
        else if (i > k) Q.push(Pw[i - 1] ?? { x: 0, y: 0, w: 1 });
        else {
            const den = (U[i + p] ?? 0) - (U[i] ?? 0);
            const a = den === 0 ? 0 : (u - (U[i] ?? 0)) / den;
            const A = Pw[i] ?? { x: 0, y: 0, w: 1 }, B = Pw[i - 1] ?? { x: 0, y: 0, w: 1 };
            Q.push({ x: a * A.x + (1 - a) * B.x, y: a * A.y + (1 - a) * B.y, w: a * A.w + (1 - a) * B.w });
        }
    }
    const knots = [...U.slice(0, k + 1), u, ...U.slice(k + 1)];
    return { degree: p, knots, poles: Q.map((q) => ({ x: q.x / q.w, y: q.y / q.w })), weights: Q.map((q) => q.w) };
}

const mult = (U: readonly number[], u: number): number => U.filter((k) => Math.abs(k - u) <= 1e-12).length;

// Same curve with clamped ends (end knots of multiplicity degree + 1); unclamped
// (periodic, DXF) knot vectors are clamped by knot insertion at the domain ends. With a
// knot of multiplicity p ending at index k the curve passes through pole k - p.
export function clamp(s: Nurbs): Nurbs {
    let r = s;
    const [a, b] = domain(s);
    while (mult(r.knots, a) < r.degree) r = insertKnot(r, a);
    while (mult(r.knots, b) < r.degree) r = insertKnot(r, b);
    const p = r.degree, U = r.knots;
    let lastA = -1, firstB = -1;
    U.forEach((k, i) => {
        if (Math.abs(k - a) <= 1e-12) lastA = i;
        if (firstB < 0 && Math.abs(k - b) <= 1e-12) firstB = i;
    });
    const sa = lastA - p, eb = firstB - 1;
    const inner = U.slice(lastA + 1, firstB);
    const knots = [...new Array<number>(p + 1).fill(a), ...inner, ...new Array<number>(p + 1).fill(b)];
    return { degree: p, poles: r.poles.slice(sa, eb + 1), weights: r.weights.slice(sa, eb + 1), knots };
}

// Bezier pieces of the spline (in homogeneous form) by inserting every inner knot up to
// multiplicity degree.
function bezierPieces(s: Nurbs): { poles: Pt[]; weights: number[] }[] {
    let r = clamp(s);
    const p = r.degree;
    const [a, b] = domain(r);
    const inner = [...new Set(r.knots.filter((k) => k > a + 1e-12 && k < b - 1e-12))];
    for (const u of inner) while (mult(r.knots, u) < p) r = insertKnot(r, u);
    const out: { poles: Pt[]; weights: number[] }[] = [];
    for (let i = 0; i + p < r.poles.length; i += p) {
        out.push({ poles: r.poles.slice(i, i + p + 1), weights: r.weights.slice(i, i + p + 1) });
    }
    return out;
}

// Rational Bezier point at t (de Casteljau in homogeneous coordinates).
function rbez(poles: readonly Pt[], weights: readonly number[], t: number): Pt {
    let q = poles.map((P, i) => ({ x: P.x * (weights[i] ?? 1), y: P.y * (weights[i] ?? 1), w: weights[i] ?? 1 }));
    while (q.length > 1) {
        const n: typeof q = [];
        for (let i = 0; i + 1 < q.length; i++) {
            const A = q[i] ?? { x: 0, y: 0, w: 1 }, B = q[i + 1] ?? { x: 0, y: 0, w: 1 };
            n.push({ x: A.x + (B.x - A.x) * t, y: A.y + (B.y - A.y) * t, w: A.w + (B.w - A.w) * t });
        }
        q = n;
    }
    const r = q[0] ?? { x: 0, y: 0, w: 1 };
    return { x: r.x / r.w, y: r.y / r.w };
}

// Cubic matching the piece's ends and end tangents (Hermite); split until within tol.
function fitCubics(f: (t: number) => Pt, t0: number, t1: number, tol: number, depth: number, out: Cubic[]): void {
    const h = (t1 - t0) * 1e-5;
    const d0 = mulp(sub2(f(t0 + h), f(t0)), (t1 - t0) / h / 3);
    const d1 = mulp(sub2(f(t1), f(t1 - h)), (t1 - t0) / h / 3);
    const A = f(t0), B = f(t1);
    const c: Cubic = { k: 'cubic', p0: A, p1: add2(A, d0), p2: sub2(B, d1), p3: B };
    let err = 0;
    for (let i = 1; i < 8; i++) {
        const u = i / 8;
        const q = f(t0 + (t1 - t0) * u), r = curveAt(c, u);
        err = Math.max(err, Math.hypot(q.x - r.x, q.y - r.y));
    }
    if (err <= tol || depth > 12) {
        out.push(c);
        return;
    }
    const m = (t0 + t1) / 2;
    fitCubics(f, t0, m, tol, depth + 1, out);
    fitCubics(f, m, t1, tol, depth + 1, out);
}
const add2 = (a: Pt, b: Pt): Pt => ({ x: a.x + b.x, y: a.y + b.y });
const sub2 = (a: Pt, b: Pt): Pt => ({ x: a.x - b.x, y: a.y - b.y });
const mulp = (a: Pt, k: number): Pt => ({ x: a.x * k, y: a.y * k });
const lerp = (a: Pt, b: Pt, t: number): Pt => ({ x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t });

// Cubic Bezier pieces of the spline: exact for non-rational splines of degree 1..3, else
// fitted within tol (mm).
export function toCubics(s: Nurbs, tol = 1e-4): Cubic[] {
    const out: Cubic[] = [];
    const rational = isRational(s);
    for (const piece of bezierPieces(s)) {
        const P = piece.poles;
        if (!rational && s.degree <= 3) {
            const [a = { x: 0, y: 0 }, b = a, c = b, d = c] = P;
            if (s.degree === 1) out.push({ k: 'cubic', p0: a, p1: lerp(a, b, 1 / 3), p2: lerp(a, b, 2 / 3), p3: b });
            else if (s.degree === 2) out.push({ k: 'cubic', p0: a, p1: lerp(a, b, 2 / 3), p2: lerp(c, b, 2 / 3), p3: c });
            else out.push({ k: 'cubic', p0: a, p1: b, p2: c, p3: d });
            continue;
        }
        fitCubics((t) => rbez(P, piece.weights, t), 0, 1, tol, 0, out);
    }
    return out;
}

// ---- interpolation (A9.1): cubic spline through points, chord length parameters ----

function solve(A: number[][], B: Pt[]): Pt[] {
    const n = A.length;
    const M = A.map((r, i) => [...r, (B[i] ?? { x: 0, y: 0 }).x, (B[i] ?? { x: 0, y: 0 }).y]);
    for (let c = 0; c < n; c++) {
        let piv = c;
        for (let r = c + 1; r < n; r++) if (Math.abs(M[r]?.[c] ?? 0) > Math.abs(M[piv]?.[c] ?? 0)) piv = r;
        const tmp = M[c];
        M[c] = M[piv] ?? [];
        M[piv] = tmp ?? [];
        const row = M[c] ?? [];
        const d = row[c] ?? 0;
        if (d === 0) throw new Error('Singular interpolation system');
        for (let r = 0; r < n; r++) {
            if (r === c) continue;
            const rr = M[r] ?? [];
            const f = (rr[c] ?? 0) / d;
            if (f === 0) continue;
            for (let k = c; k < n + 2; k++) rr[k] = (rr[k] ?? 0) - f * (row[k] ?? 0);
        }
    }
    return M.map((r, i) => ({ x: (r[n] ?? 0) / (r[i] ?? 1), y: (r[n + 1] ?? 0) / (r[i] ?? 1) }));
}

// Spline of degree min(3, n - 1) through the points (at least 2, consecutive duplicates
// dropped). Throws when the points cannot be interpolated.
export function interpolate(points: readonly Pt[]): Nurbs {
    const Q = points.filter((q, i) => i === 0 || Math.hypot(q.x - (points[i - 1]?.x ?? 0), q.y - (points[i - 1]?.y ?? 0)) > 1e-9);
    const n = Q.length - 1;
    if (n < 1) throw new Error('A spline needs at least 2 different points');
    const p = Math.min(3, n);
    const d: number[] = [0];
    for (let i = 1; i <= n; i++) {
        const a = Q[i - 1] ?? { x: 0, y: 0 }, b = Q[i] ?? { x: 0, y: 0 };
        d.push((d[i - 1] ?? 0) + Math.sqrt(Math.hypot(b.x - a.x, b.y - a.y))); // Centripetal
    }
    const total = d[n] ?? 1;
    const ub = d.map((v) => v / total);
    const U: number[] = [];
    for (let i = 0; i <= p; i++) U.push(0);
    for (let j = 1; j <= n - p; j++) {
        let s = 0;
        for (let i = j; i < j + p; i++) s += ub[i] ?? 0;
        U.push(s / p);
    }
    for (let i = 0; i <= p; i++) U.push(1);
    const A: number[][] = [];
    for (let k = 0; k <= n; k++) {
        const row = new Array<number>(n + 1).fill(0);
        const u = ub[k] ?? 0;
        const span = findSpan(n, p, u, U);
        const N = basis(span, u, p, U);
        for (let j = 0; j <= p; j++) row[span - p + j] = N[j] ?? 0;
        A.push(row);
    }
    const poles = solve(A, Q);
    return { degree: p, poles, knots: U, weights: poles.map(() => 1) };
}

// Points of the spline every `step` of its parameter range, n + 1 points.
export function samples(s: Nurbs, n: number): Pt[] {
    const [a, b] = domain(s);
    const out: Pt[] = [];
    for (let i = 0; i <= n; i++) out.push(nurbsAt(s, a + (b - a) * i / n));
    return out;
}

// Distance from p to the polyline through pts.
function distToPolyline(p: Pt, pts: readonly Pt[]): number {
    let best = Infinity;
    for (let i = 0; i + 1 < pts.length; i++) {
        const a = pts[i] ?? p, b = pts[i + 1] ?? p;
        const dx = b.x - a.x, dy = b.y - a.y, l2 = dx * dx + dy * dy;
        const t = l2 > 0 ? Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / l2)) : 0;
        best = Math.min(best, Math.hypot(a.x + dx * t - p.x, a.y + dy * t - p.y));
    }
    return best;
}

// Fewer fit points that keep the spline within tol of the original: greedy, add the
// worst sample until the interpolating spline fits (NP, simplify).
export function simplify(s: Nurbs, tol: number): Pt[] {
    const dense = samples(s, 400);
    const first = dense[0] ?? { x: 0, y: 0 };
    const keep = [0, dense.length - 1];
    for (let iter = 0; iter < 200; iter++) {
        const pts = keep.map((i) => dense[i] ?? first);
        let fit: Pt[];
        try {
            fit = samples(interpolate(pts), 400);
        } catch {
            fit = pts;
        }
        let worst = -1, wd = tol;
        dense.forEach((q, i) => {
            const e = distToPolyline(q, fit);
            if (e > wd) {
                wd = e;
                worst = i;
            }
        });
        if (worst < 0) return pts;
        keep.push(worst);
        keep.sort((x, y) => x - y);
    }
    return keep.map((i) => dense[i] ?? first);
}

// Length of the spline (sum of its cubic pieces, Gauss quadrature).
export function nurbsLength(s: Nurbs): number {
    return toCubics(s).reduce((l, c) => l + curveLength(c), 0);
}

// Tangent direction at the start (or end) of the spline.
export function endTangent(s: Nurbs, atEnd: boolean): Pt {
    const cs = toCubics(s);
    const c = atEnd ? cs[cs.length - 1] : cs[0];
    if (!c) return { x: 1, y: 0 };
    return curveDeriv(c, atEnd ? 1 : 0);
}
