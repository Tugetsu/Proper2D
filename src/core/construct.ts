// Construction geometry for the Phase 6 line, arc and circle variants: tangent lines,
// arcs through two points, and circles from tangency / through-point conditions solved
// numerically (every sign variant, Newton from several starts). No DOM.

import {
    add, angleTo, ccwSweep, cross, dist, len, mid, mul, polar, projectOnLine, sub, tangentPoints, type Shape,
} from './geom';
import type { Carrier } from './round';
import type { Pt } from './types';

const unit = (v: Pt): Pt => {
    const l = len(v);
    return l > 0 ? mul(v, 1 / l) : { x: 0, y: 0 };
};
const perp = (v: Pt): Pt => ({ x: -v.y, y: v.x });

// ---- tangent lines ----

// Lines from p to the tangent points on circle (c, r).
export function tangentsFromPoint(p: Pt, c: Pt, r: number): Shape[] {
    return tangentPoints(p, c, r).filter((t) => dist(t, p) > 1e-9).map((t) => ({ k: 'seg', a: p, b: t }));
}

// Common tangent segments of two circles (between the tangent points): up to 4.
export function tangentsOfCircles(c1: Pt, r1: number, c2: Pt, r2: number): Shape[] {
    const d = dist(c1, c2);
    if (d <= 1e-12) return [];
    const out: Shape[] = [];
    const u = unit(sub(c2, c1));
    // External (s = 1) and internal (s = -1) tangents.
    for (const s of [1, -1]) {
        const cosA = (r1 - s * r2) / d;
        if (Math.abs(cosA) > 1) continue;
        const sinA = Math.sqrt(Math.max(0, 1 - cosA * cosA));
        for (const k of [1, -1]) {
            const n = { x: u.x * cosA - k * u.y * sinA, y: u.y * cosA + k * u.x * sinA };
            const a = add(c1, mul(n, r1)), b = add(c2, mul(n, s * r2));
            if (dist(a, b) > 1e-9 && !out.some((o) => o.k === 'seg' && dist(o.a, a) < 1e-9 && dist(o.b, b) < 1e-9)) {
                out.push({ k: 'seg', a, b });
            }
        }
    }
    return out;
}

// ---- arcs through two points ----

// Arc as a CCW shape from a to b around c.
export function arcAB(c: Pt, a: Pt, b: Pt): Shape {
    const a0 = angleTo(c, a);
    return { k: 'arc', c, r: dist(c, a), a0, sweep: ccwSweep(a0, angleTo(c, b)) };
}

// Centers of circles of radius r through p1 and p2 (0, 1 or 2).
export function centers2(p1: Pt, p2: Pt, r: number): Pt[] {
    const c = dist(p1, p2);
    if (c <= 1e-12 || r < c / 2 - 1e-12) return [];
    const h = Math.sqrt(Math.max(0, r * r - (c / 2) * (c / 2)));
    const m = mid(p1, p2), n = unit(perp(sub(p2, p1)));
    return h <= 1e-12 ? [m] : [add(m, mul(n, h)), add(m, mul(n, -h))];
}

// Arcs from p1 to p2 of radius r: both centers, the short and the long way.
export function arcs2PR(p1: Pt, p2: Pt, r: number): Shape[] {
    return centers2(p1, p2, r).flatMap((c) => [arcAB(c, p1, p2), arcAB(c, p2, p1)]);
}

// Arcs from p1 to p2 sweeping `sweep` (0, 2pi): to the left and to the right.
export function arcs2PSweep(p1: Pt, p2: Pt, sweep: number): Shape[] {
    const c = dist(p1, p2);
    if (c <= 1e-12 || !(sweep > 0) || sweep >= 2 * Math.PI) return [];
    const r = c / (2 * Math.sin(sweep / 2));
    const h = r * Math.cos(sweep / 2); // Signed: negative when sweep > pi
    const m = mid(p1, p2), n = unit(perp(sub(p2, p1)));
    // CCW from p1 to p2 has its center to the left of p1->p2 (for sweep < pi).
    return [arcAB(add(m, mul(n, h)), p1, p2), arcAB(add(m, mul(n, -h)), p2, p1)];
}

// Sweep of an arc with chord c and length l (l > c): solves c = 2 (l / s) sin(s / 2).
export function sweepForLength(c: number, l: number): number | null {
    if (!(l > c) || c <= 0 || l >= Math.PI * c * 1e6) return null;
    // c / l = sin(s/2) / (s/2) decreases on (0, 2pi): bisection.
    const f = (s: number): number => (2 * l / s) * Math.sin(s / 2) - c;
    let lo = 1e-12, hi = 2 * Math.PI - 1e-12;
    if (f(hi) > 0) return null;
    for (let i = 0; i < 200; i++) {
        const m = (lo + hi) / 2;
        if (f(m) > 0) lo = m;
        else hi = m;
    }
    return (lo + hi) / 2;
}

// Sweep of an arc with chord c and height (sagitta) h > 0.
export function sweepForHeight(c: number, h: number): number | null {
    if (!(h > 0) || c <= 0) return null;
    const r = (c * c / 4 + h * h) / (2 * h);
    const half = Math.asin(Math.min(1, c / (2 * r)));
    return h > r ? 2 * Math.PI - 2 * half : 2 * half;
}

// ---- circles from conditions ----

export type Cond = { k: 'through'; p: Pt } | { k: 'tan'; c: Carrier };

interface Circ {
    c: Pt;
    r: number;
}

// Residual variants of a condition: value(center, r) = 0.
function variants(cond: Cond): ((c: Pt, r: number) => number)[] {
    if (cond.k === 'through') return [(c, r) => dist(c, cond.p) - r];
    const k = cond.c;
    if (k.k === 'line') {
        const n = unit(perp(sub(k.b, k.a)));
        return [1, -1].map((s) => (c: Pt, r: number) => s * (c.x - k.a.x) * n.x + s * (c.y - k.a.y) * n.y - r);
    }
    return [
        (c, r) => dist(c, k.c) - k.r - r, // Outside, touching
        (c, r) => k.r - dist(c, k.c) - r, // Inside it
        (c, r) => dist(c, k.c) + k.r - r, // Around it
    ];
}

function solveLinear(A: number[][], b: number[]): number[] | null {
    const n = b.length;
    const M = A.map((row, i) => [...row, b[i] ?? 0]);
    for (let i = 0; i < n; i++) {
        let piv = i;
        for (let j = i + 1; j < n; j++) if (Math.abs(M[j]?.[i] ?? 0) > Math.abs(M[piv]?.[i] ?? 0)) piv = j;
        const pr = M[piv], ri = M[i];
        if (!pr || !ri || Math.abs(pr[i] ?? 0) < 1e-14) return null;
        M[piv] = ri;
        M[i] = pr;
        for (let j = 0; j < n; j++) {
            if (j === i) continue;
            const rj = M[j];
            if (!rj) continue;
            const f = (rj[i] ?? 0) / (pr[i] ?? 1);
            for (let k = i; k <= n; k++) rj[k] = (rj[k] ?? 0) - f * (pr[k] ?? 0);
        }
    }
    return M.map((row, i) => (row[n] ?? 0) / (row[i] ?? 1));
}

function newton(fs: ((c: Pt, r: number) => number)[], x0: number[], fixedR: number | null, scale: number): Circ | null {
    let x = [...x0];
    const n = x.length;
    const F = (v: number[]): number[] => {
        const c = { x: v[0] ?? 0, y: v[1] ?? 0 }, r = fixedR ?? v[2] ?? 0;
        return fs.map((f) => f(c, r));
    };
    for (let it = 0; it < 60; it++) {
        const f = F(x);
        const norm = Math.max(...f.map(Math.abs));
        if (norm < 1e-10 * scale) {
            const r = fixedR ?? x[2] ?? 0;
            return r > 1e-9 * scale ? { c: { x: x[0] ?? 0, y: x[1] ?? 0 }, r } : null;
        }
        const h = 1e-7 * scale;
        const J: number[][] = f.map(() => new Array<number>(n).fill(0));
        for (let j = 0; j < n; j++) {
            const xp = [...x], xm = [...x];
            xp[j] = (xp[j] ?? 0) + h;
            xm[j] = (xm[j] ?? 0) - h;
            const fp = F(xp), fm = F(xm);
            for (let i = 0; i < f.length; i++) {
                const row = J[i];
                if (row) row[j] = ((fp[i] ?? 0) - (fm[i] ?? 0)) / (2 * h);
            }
        }
        const dx = solveLinear(J, f.map((v) => -v));
        if (!dx) return null;
        x = x.map((v, i) => v + (dx[i] ?? 0));
        if (!x.every(Number.isFinite)) return null;
    }
    return null;
}

// Circles meeting every condition (radius fixed when r is given; then two conditions,
// else three). `seeds` are points near the wanted solutions (the clicks).
export function solveCircles(conds: readonly Cond[], r: number | null, seeds: readonly Pt[]): Circ[] {
    const need = r === null ? 3 : 2;
    if (conds.length !== need) throw new Error('Need ' + need + ' conditions');
    const pts = [...seeds];
    let scale = 1;
    for (const p of pts) for (const q of pts) scale = Math.max(scale, dist(p, q));
    const center = pts.length ? mul(pts.reduce((a, b) => add(a, b), { x: 0, y: 0 }), 1 / pts.length) : { x: 0, y: 0 };
    const starts: Pt[] = [center, ...pts];
    for (let k = 0; k < 8; k++) starts.push(polar(center, scale, (k * Math.PI) / 4));
    for (let k = 0; k < 8; k++) starts.push(polar(center, scale / 3, (k * Math.PI) / 4 + 0.3));
    const out: Circ[] = [];
    const lists = conds.map(variants);
    const combos = (i: number): ((c: Pt, r: number) => number)[][] => {
        if (i >= lists.length) return [[]];
        const rest = combos(i + 1);
        return (lists[i] ?? []).flatMap((f) => rest.map((t) => [f, ...t]));
    };
    for (const fs of combos(0)) {
        for (const s of starts) {
            const r0 = r ?? Math.max(scale / 4, ...pts.map((p) => dist(p, s) / 2));
            const sol = newton(fs, r === null ? [s.x, s.y, r0] : [s.x, s.y], r, scale);
            if (!sol) continue;
            // Double roots (touching solutions) converge slowly: 1e-4 of the size is one solution.
            if (out.some((o) => dist(o.c, sol.c) < 1e-4 * scale && Math.abs(o.r - sol.r) < 1e-4 * scale)) continue;
            out.push(sol);
        }
    }
    return out;
}

// Tangent point of a circle (c, r) on a carrier.
export function touchPoint(k: Carrier, c: Pt, r: number): Pt {
    if (k.k === 'line') return projectOnLine(c, k.a, k.b).p;
    const u = unit(sub(c, k.c));
    // The touching point lies on both circles, on the line of centers.
    const a = add(k.c, mul(u, k.r)), b = add(k.c, mul(u, -k.r));
    return Math.abs(dist(a, c) - r) < Math.abs(dist(b, c) - r) ? a : b;
}

// Signed side of p relative to the direction a->b: +1 left.
export function sideOfLine(a: Pt, b: Pt, p: Pt): number {
    return cross(sub(b, a), sub(p, a)) >= 0 ? 1 : -1;
}
