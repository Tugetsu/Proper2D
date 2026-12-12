// Spline entities (SPEC 4.1, Phase 7): creation from control points or fit points, fit
// point editing and simplification. Poles are solver points; fit points are plain
// coordinates kept while they still describe the curve. No DOM.

import type { Drawing, Tx } from './drawing';
import { P, splineNurbs } from './entities';
import { domain, interpolate, nurbsAt, samples, simplify, type Nurbs } from './nurbs';
import type { Id, Pt, SplineEnt } from './types';

// Pole positions within this distance count as unchanged (fit points still valid).
const FIT_EQ = 1e-6;

// Clamped uniform knot vector for n poles of the given degree (degree <= n - 1).
export function uniformKnots(n: number, degree: number): number[] {
    const k: number[] = [];
    const inner = n - degree - 1;
    for (let i = 0; i <= degree; i++) k.push(0);
    for (let j = 1; j <= inner; j++) k.push(j / (inner + 1));
    for (let i = 0; i <= degree; i++) k.push(1);
    return k;
}

// Spline through control points (degree up to 3, lower when there are few points).
export function controlNurbs(poles: readonly Pt[], degree = 3): Nurbs {
    if (poles.length < 2) throw new Error('A spline needs at least 2 control points');
    const p = Math.max(1, Math.min(degree, poles.length - 1));
    return { degree: p, poles: [...poles], knots: uniformKnots(poles.length, p), weights: poles.map(() => 1) };
}

export function addSpline(tx: Tx, n: Nurbs, fit: readonly Pt[] | null): Id {
    const poles = n.poles.map((q) => tx.addPoint(q.x, q.y));
    return tx.addEntity({ type: 'spline', degree: n.degree, poles, knots: [...n.knots], weights: [...n.weights],
        fit: fit ? fit.map((q) => ({ x: q.x, y: q.y })) : null });
}

// Fit points that still describe the spline (null for a control-point spline or once a
// pole was moved on its own: owner-visible rule in DECISIONS 2026-12-13).
export function validFit(d: Drawing, e: Readonly<SplineEnt>): Pt[] | null {
    if (!e.fit || e.fit.length < 2) return null;
    let n: Nurbs;
    try {
        n = interpolate(e.fit);
    } catch {
        return null;
    }
    if (n.poles.length !== e.poles.length) return null;
    for (let i = 0; i < n.poles.length; i++) {
        const a = n.poles[i], b = P(d, e.poles[i] ?? 0);
        if (!a || Math.hypot(a.x - b.x, a.y - b.y) > FIT_EQ * Math.max(1, Math.abs(a.x) + Math.abs(a.y))) return null;
    }
    return e.fit.map((q) => ({ x: q.x, y: q.y }));
}

// Replace the curve of a spline entity: pole points are reused in order (moved), extra
// ones added, the rest removed with the constraints on them.
export function setSplineCurve(tx: Tx, e: Readonly<SplineEnt>, n: Nurbs, fit: readonly Pt[] | null): void {
    const poles: Id[] = [];
    n.poles.forEach((q, i) => {
        const old = e.poles[i];
        if (old !== undefined) {
            tx.movePoint(old, q.x, q.y);
            poles.push(old);
        } else {
            poles.push(tx.addPoint(q.x, q.y));
        }
    });
    tx.updateEntity(e.id, { degree: n.degree, poles, knots: [...n.knots], weights: [...n.weights],
        fit: fit ? fit.map((q) => ({ x: q.x, y: q.y })) : null });
    const gone = e.poles.slice(n.poles.length);
    if (gone.length) tx.removePoints(gone);
}

// Parameter on the spline nearest to q (sampled, then refined by bisection on the
// sample interval).
export function nearestParam(n: Nurbs, q: Pt): number {
    const [u0, u1] = domain(n);
    const N = 400;
    let bi = 0, bd = Infinity;
    for (let i = 0; i <= N; i++) {
        const p = nurbsAt(n, u0 + (u1 - u0) * i / N);
        const dd = Math.hypot(p.x - q.x, p.y - q.y);
        if (dd < bd) {
            bd = dd;
            bi = i;
        }
    }
    let lo = u0 + (u1 - u0) * Math.max(0, bi - 1) / N, hi = u0 + (u1 - u0) * Math.min(N, bi + 1) / N;
    const f = (u: number): number => {
        const p = nurbsAt(n, u);
        return Math.hypot(p.x - q.x, p.y - q.y);
    };
    for (let k = 0; k < 60; k++) {
        const m1 = lo + (hi - lo) / 3, m2 = hi - (hi - lo) / 3;
        if (f(m1) < f(m2)) hi = m2;
        else lo = m1;
    }
    return (lo + hi) / 2;
}

// Fit points with a new one inserted at the spline point nearest to q, between the fit
// points around it (by curve parameter).
export function insertFitPoint(d: Drawing, e: Readonly<SplineEnt>, q: Pt): Pt[] {
    const fit = validFit(d, e);
    if (!fit) throw new Error('This spline has no fit points (it is defined by its control points)');
    const n = splineNurbs(d, e);
    const u = nearestParam(n, q);
    const at = nurbsAt(n, u);
    const us = fit.map((f) => nearestParam(n, f));
    let i = us.findIndex((v) => v > u);
    if (i <= 0) i = i === 0 ? 1 : fit.length - 1;
    return [...fit.slice(0, i), at, ...fit.slice(i)];
}

// Fit points with q appended at the end nearer to `near`.
export function appendFitPoint(d: Drawing, e: Readonly<SplineEnt>, near: Pt, q: Pt): Pt[] {
    const fit = validFit(d, e);
    if (!fit) throw new Error('This spline has no fit points (it is defined by its control points)');
    const first = fit[0] ?? q, last = fit[fit.length - 1] ?? q;
    const atStart = Math.hypot(near.x - first.x, near.y - first.y) < Math.hypot(near.x - last.x, near.y - last.y);
    return atStart ? [q, ...fit] : [...fit, q];
}

// Fit points without the one nearest to q (within tol), or null when none is that close.
export function removeFitPoint(d: Drawing, e: Readonly<SplineEnt>, q: Pt, tol: number): Pt[] | null {
    const fit = validFit(d, e);
    if (!fit) throw new Error('This spline has no fit points (it is defined by its control points)');
    let bi = -1, bd = tol;
    fit.forEach((f, i) => {
        const dd = Math.hypot(f.x - q.x, f.y - q.y);
        if (dd <= bd) {
            bd = dd;
            bi = i;
        }
    });
    if (bi < 0) return null;
    if (fit.length <= 2) throw new Error('A spline needs at least 2 fit points');
    return fit.filter((_, i) => i !== bi);
}

// Simplified spline: fewest fit points that stay within tol of the curve.
export function simplifySpline(d: Drawing, e: Readonly<SplineEnt>, tol: number): Pt[] {
    const n = splineNurbs(d, e);
    const pts = simplify(n, tol);
    return pts.length >= 2 ? pts : samples(n, 2);
}
