// Simplify with an allowance (owner 2026-12-18): a path of many short pieces (a traced or imported
// outline) is fitted again with few lines, arcs or cubic curves that stay within the allowance of
// it. Corners sharper than the corner angle stay corners; with smooth joints the new arcs meet
// without a kink where the old path was smooth: pairs of arcs (biarcs) that leave and arrive the
// way the old path goes there. No DOM.

import { flatten } from './curve';
import { angleTo, cross, dist, dot, len, mul, partEnd, partStart, sub, add, type PathPart } from './geom';
import { FIT_DUP_EQ, FIT_FLAT_PART } from './tolerance';
import type { Pt } from './types';

export type FitKind = 'lines' | 'arcs' | 'curves';

export interface FitOptions {
    tol: number; // Allowance: largest distance between the old and the new path, mm > 0
    kind: FitKind;
    corner: number; // Corner angle, radians: a sharper bend stays a corner
    smooth: boolean; // Arcs: tangent joints where the old path is smooth
}

export type FitPiece =
    | { k: 'line'; b: Pt }
    | { k: 'arc'; b: Pt; c: Pt; ccw: boolean }
    | { k: 'cubic'; b: Pt; h1: Pt; h2: Pt };

export interface FitPath {
    start: Pt;
    pieces: FitPiece[];
    closed: boolean; // The last piece ends at the start
}

const at = <T>(a: readonly T[], i: number): T => {
    const v = a[i];
    if (v === undefined) throw new Error('Fit: index ' + i + ' out of range');
    return v;
};
const unit = (v: Pt): Pt => {
    const l = len(v);
    return l > 0 ? { x: v.x / l, y: v.y / l } : { x: 1, y: 0 };
};
const left = (v: Pt): Pt => ({ x: -v.y, y: v.x });

// ---- the old path as points ----

interface Data {
    pts: Pt[]; // A ring when closed (the first point is not repeated)
    vertex: boolean[]; // A vertex of the old path (a corner can only be there)
    closed: boolean;
}

// Points of the old path: its vertices, and its arcs and curves cut finer than `flat`.
export function pathPoints(parts: readonly PathPart[], closed: boolean, flat: number): Data {
    const pts: Pt[] = [], vertex: boolean[] = [];
    const push = (p: Pt, v: boolean): void => {
        const last = pts[pts.length - 1];
        if (last && dist(last, p) <= FIT_DUP_EQ) {
            if (v) vertex[vertex.length - 1] = true;
            return;
        }
        pts.push(p);
        vertex.push(v);
    };
    const first = parts[0];
    if (first) push(partStart(first), true);
    for (const p of parts) {
        if (p.k === 'arc') {
            const n = Math.max(2, Math.ceil(p.sweep / (2 * Math.acos(Math.max(-1, 1 - flat / Math.max(p.r, flat))))));
            for (let i = 1; i < n; i++) {
                const t = (p.rev ? n - i : i) / n, a = p.a0 + p.sweep * t;
                push({ x: p.c.x + p.r * Math.cos(a), y: p.c.y + p.r * Math.sin(a) }, false);
            }
        } else if (p.k === 'cubic') {
            const f = flatten(p, flat);
            for (let i = 1; i < f.length - 1; i++) push(at(f, i).p, false);
        }
        push(partEnd(p), true);
    }
    if (closed && pts.length > 1 && dist(at(pts, 0), at(pts, pts.length - 1)) <= FIT_DUP_EQ) {
        pts.pop();
        vertex.pop();
        vertex[0] = true;
    }
    return { pts, vertex, closed };
}

// ---- chains between corners ----

// Point k steps along the data (wrapping when closed); null outside an open path.
function stepPt(d: Data, k: number): Pt | null {
    const n = d.pts.length;
    if (d.closed) return at(d.pts, ((k % n) + n) % n);
    return k >= 0 && k < n ? at(d.pts, k) : null;
}

// Direction of the path at point k from its neighbours at least `w` away (forward).
function tangentAt(d: Data, k: number, w: number, side: 'both' | 'back' | 'fwd' = 'both'): Pt {
    const p = at(d.pts, ((k % d.pts.length) + d.pts.length) % d.pts.length);
    let a = p, b = p;
    if (side !== 'fwd') for (let i = 1; i < d.pts.length; i++) {
        const q = stepPt(d, k - i);
        if (!q) break;
        a = q;
        if (dist(q, p) >= w) break;
    }
    if (side !== 'back') for (let i = 1; i < d.pts.length; i++) {
        const q = stepPt(d, k + i);
        if (!q) break;
        b = q;
        if (dist(q, p) >= w) break;
    }
    return unit(sub(b, a));
}

// Indices of corners: vertices where the path turns more than the corner angle, measured over
// `w` on both sides (noise of a traced outline is not a corner); of a group the sharpest one.
function corners(d: Data, angle: number, w: number): number[] {
    const n = d.pts.length, turn = new Array<number>(n).fill(0);
    for (let k = 0; k < n; k++) {
        if (!d.vertex[k] || (!d.closed && (k === 0 || k === n - 1))) continue;
        const ti = tangentAt(d, k, w, 'back'), to = tangentAt(d, k, w, 'fwd');
        turn[k] = Math.abs(Math.atan2(cross(ti, to), dot(ti, to)));
    }
    const out: number[] = [];
    for (let k = 0; k < n; k++) {
        const t = turn[k] ?? 0;
        if (t <= angle) continue;
        // The sharpest within w on both sides
        let best = true;
        for (const dir of [-1, 1]) {
            for (let i = 1; i < n && best; i++) {
                const j = k + dir * i, q = stepPt(d, j);
                if (!q || dist(q, at(d.pts, k)) > w) break;
                const tj = turn[((j % n) + n) % n] ?? 0;
                if (tj > t || (tj === t && dir < 0)) best = false;
            }
        }
        if (best) out.push(k);
    }
    return out;
}

// ---- checks of a candidate piece against the data between i and j ----

function lineFits(p: readonly Pt[], i: number, j: number, tol: number): boolean {
    const a = at(p, i), b = at(p, j), ab = sub(b, a), l2 = dot(ab, ab);
    let last = -Infinity;
    for (let k = i + 1; k < j; k++) {
        const q = at(p, k), t = l2 > 0 ? dot(sub(q, a), ab) / l2 : 0;
        const foot = l2 > 0 ? add(a, mul(ab, Math.max(0, Math.min(1, t)))) : a;
        if (dist(q, foot) > tol) return false;
        const along = t * Math.sqrt(l2);
        if (along < last - tol) return false; // Goes back: not along the line
        last = Math.max(last, along);
    }
    return true;
}

interface Arc {
    c: Pt;
    r: number;
    ccw: boolean;
}

// The data from i to j lies within tol of the arc from p[i] to p[j], in order along it.
function arcFits(p: readonly Pt[], i: number, j: number, a: Arc, tol: number): boolean {
    const s = a.ccw ? 1 : -1, eps = tol / a.r;
    let prev = angleTo(a.c, at(p, i)), prog = 0;
    const progs: number[] = [0];
    for (let k = i + 1; k <= j; k++) {
        const q = at(p, k);
        if (Math.abs(dist(q, a.c) - a.r) > tol) return false;
        const ang = angleTo(a.c, q);
        let dlt = (ang - prev) * s;
        while (dlt > Math.PI) dlt -= 2 * Math.PI;
        while (dlt < -Math.PI) dlt += 2 * Math.PI;
        prog += dlt;
        prev = ang;
        progs.push(prog);
        // Inside the circle between two data points: the nearest point of their segment
        const u = at(p, k - 1), uv = sub(q, u), l2 = dot(uv, uv);
        if (l2 > 0) {
            const t = Math.max(0, Math.min(1, dot(sub(a.c, u), uv) / l2));
            if (a.r - dist(add(u, mul(uv, t)), a.c) > tol) return false;
        }
    }
    const sweep = progs[progs.length - 1] ?? 0;
    if (!(sweep > 0) || sweep >= 2 * Math.PI - eps) return false;
    return progs.every((g) => g >= -eps && g <= sweep + eps);
}

function circle3(a: Pt, b: Pt, c: Pt): Arc | null {
    const d = 2 * (a.x * (b.y - c.y) + b.x * (c.y - a.y) + c.x * (a.y - b.y));
    if (Math.abs(d) < 1e-12) return null;
    const a2 = a.x * a.x + a.y * a.y, b2 = b.x * b.x + b.y * b.y, c2 = c.x * c.x + c.y * c.y;
    const ctr = { x: (a2 * (b.y - c.y) + b2 * (c.y - a.y) + c2 * (a.y - b.y)) / d, y: (a2 * (c.x - b.x) + b2 * (a.x - c.x) + c2 * (b.x - a.x)) / d };
    return { c: ctr, r: dist(a, ctr), ccw: cross(sub(b, a), sub(c, b)) > 0 };
}

// The arc that leaves a with direction t and ends at b; null for a straight one.
function arcFromTangent(a: Pt, t: Pt, b: Pt): Arc | null {
    const v = sub(b, a), cr = cross(t, v), v2 = dot(v, v);
    if (v2 === 0 || Math.abs(cr) * Math.sqrt(v2) <= 1e-12 * v2) return null;
    const rs = v2 / (2 * cr);
    return { c: add(a, mul(left(t), rs)), r: Math.abs(rs), ccw: cr > 0 };
}

const arcEndTangent = (a: Arc, b: Pt): Pt => unit(mul(left(sub(b, a.c)), a.ccw ? 1 : -1));

// Two arcs (or lines) from a, leaving with ta, to b, arriving with tb, that meet without a kink.
function biarc(a: Pt, ta: Pt, b: Pt, tb: Pt): FitPiece[] | null {
    const v = sub(b, a), t = add(ta, tb), vt = dot(v, t), vv = dot(v, v), qa = dot(t, t) - 4;
    let d: number;
    if (Math.abs(qa) < 1e-12) {
        if (!(vt > 0)) return null;
        d = vv / (2 * vt);
    } else d = (2 * vt - Math.sqrt(Math.max(0, 4 * vt * vt - 4 * qa * vv))) / (2 * qa);
    if (!(d > 0)) return null;
    const pa = add(a, mul(ta, d)), pb = sub(b, mul(tb, d)), j = mul(add(pa, pb), 0.5), tj = unit(sub(pb, pa));
    const piece = (s: Pt, ts: Pt, e: Pt): FitPiece | null => {
        if (dist(s, e) <= FIT_DUP_EQ) return null;
        const c = arcFromTangent(s, ts, e);
        return c ? { k: 'arc', b: e, c: c.c, ccw: c.ccw } : { k: 'line', b: e };
    };
    const out = [piece(a, ta, j), piece(j, tj, b)].filter((q): q is FitPiece => q !== null);
    // Two lines one after the other in one direction are one line
    const [p1, p2] = out;
    if (p1?.k === 'line' && p2?.k === 'line' && Math.abs(cross(unit(sub(p1.b, a)), unit(sub(b, p1.b)))) < 1e-12) return [p2];
    return out;
}

// ---- fitting one chain (open: its ends stay where they are) ----

function fitLines(p: readonly Pt[], tol: number): FitPiece[] {
    const keep = new Set<number>([0, p.length - 1]);
    const stack: [number, number][] = [[0, p.length - 1]];
    while (stack.length) {
        const [i, j] = stack.pop() ?? [0, 0];
        const a = at(p, i), ab = sub(at(p, j), a), l2 = dot(ab, ab);
        let worst = -1, k = -1;
        for (let m = i + 1; m < j; m++) {
            const q = at(p, m), t = l2 > 0 ? Math.max(0, Math.min(1, dot(sub(q, a), ab) / l2)) : 0;
            const e = dist(q, add(a, mul(ab, t)));
            if (e > worst) {
                worst = e;
                k = m;
            }
        }
        if (worst > tol && k > 0) {
            keep.add(k);
            stack.push([i, k], [k, j]);
        }
    }
    return [...keep].sort((x, y) => x - y).slice(1).map((m) => ({ k: 'line', b: at(p, m) }));
}

// Longest piece from i that fits (exponential, then binary search on the end index).
function longest(i: number, last: number, piece: (j: number) => FitPiece | null): { j: number; piece: FitPiece } | null {
    let good = -1, gp: FitPiece | null = null, step = 1, bad = last + 1;
    while (i + step <= last) {
        const q = piece(i + step);
        if (!q) {
            bad = i + step;
            break;
        }
        good = i + step;
        gp = q;
        step *= 2;
    }
    if (good < 0) return null;
    if (bad > last && good < last) {
        const q = piece(last);
        if (q) return { j: last, piece: q };
        bad = last;
    }
    while (bad - good > 1) {
        const m = (good + bad) >> 1, q = piece(m);
        if (q) {
            good = m;
            gp = q;
        } else bad = m;
    }
    return gp ? { j: good, piece: gp } : null;
}

// Lines and arcs; with smooth joints biarcs that follow dir(k), the direction of the data at k.
function fitArcs(p: readonly Pt[], tol: number, dir: ((k: number) => Pt) | null): FitPiece[] {
    const out: FitPiece[] = [];
    let i = 0, t = dir ? dir(0) : null;
    const last = p.length - 1;
    while (i < last) {
        const a = at(p, i);
        const free = (j: number): FitPiece | null => {
            const b = at(p, j);
            if (lineFits(p, i, j, tol)) return { k: 'line', b };
            // Through the middle of the data, or through its point farthest from the chord
            const cands = [i + Math.round((j - i) / 2)];
            let far = -1, fk = -1;
            for (let k = i + 1; k < j; k++) {
                const e = Math.abs(cross(sub(b, a), sub(at(p, k), a)));
                if (e > far) {
                    far = e;
                    fk = k;
                }
            }
            if (fk > 0) cands.push(fk);
            for (const m of cands) {
                if (m <= i || m >= j) continue;
                const c = circle3(a, at(p, m), b);
                if (c && arcFits(p, i, j, c, tol)) return { k: 'arc', b, c: c.c, ccw: c.ccw };
            }
            return null;
        };
        // Smooth: a biarc from the direction here to the direction of the data at j
        let pair: FitPiece[] = [];
        const tied = (ta: Pt, f: (k: number) => Pt) => (j: number): FitPiece | null => {
            const b = at(p, j), two = biarc(a, ta, b, f(j));
            if (!two || !piecesFit(p, i, j, a, two, tol)) return null;
            pair = two;
            return two[two.length - 1] ?? null;
        };
        if (dir && t) {
            const got = longest(i, last, tied(t, dir));
            // A pair of arcs for one old segment would add pieces: a kink there instead
            if (got && got.j - i >= 2) {
                tied(t, dir)(got.j); // The pair of the end that was taken
                out.push(...pair);
                t = dir(got.j);
                i = got.j;
                continue;
            }
        }
        const got = longest(i, last, free) ?? { j: i + 1, piece: { k: 'line', b: at(p, i + 1) } as FitPiece };
        out.push(got.piece);
        const q = got.piece;
        t = q.k === 'arc' ? arcEndTangent({ c: q.c, r: dist(q.c, q.b), ccw: q.ccw }, q.b) : unit(sub(q.b, a));
        if (dir) t = dir(got.j); // A kink here was not avoidable; go on with the data
        i = got.j;
    }
    return out;
}

// Pieces from a, cut finely, and the data from i to j lie within tol of each other.
function piecesFit(p: readonly Pt[], i: number, j: number, a: Pt, pieces: readonly FitPiece[], tol: number): boolean {
    const c = pathPoints(fitParts({ start: a, pieces: [...pieces], closed: false }), false, tol * 0.02).pts;
    const data = p.slice(i, j + 1);
    return polyDist(data, c) <= tol * 0.98 && polyDist(c, data) <= tol * 0.98;
}

// ---- cubic curves (Schneider, Graphics Gems 1990) ----

function bez(p0: Pt, p1: Pt, p2: Pt, p3: Pt, u: number): Pt {
    const v = 1 - u, a = v * v * v, b = 3 * v * v * u, c = 3 * v * u * u, d = u * u * u;
    return { x: a * p0.x + b * p1.x + c * p2.x + d * p3.x, y: a * p0.y + b * p1.y + c * p2.y + d * p3.y };
}

function bezD(p0: Pt, p1: Pt, p2: Pt, p3: Pt, u: number): Pt {
    const v = 1 - u;
    return { x: 3 * (v * v * (p1.x - p0.x) + 2 * v * u * (p2.x - p1.x) + u * u * (p3.x - p2.x)),
        y: 3 * (v * v * (p1.y - p0.y) + 2 * v * u * (p2.y - p1.y) + u * u * (p3.y - p2.y)) };
}

function bezDD(p0: Pt, p1: Pt, p2: Pt, p3: Pt, u: number): Pt {
    const v = 1 - u;
    return { x: 6 * (v * (p2.x - 2 * p1.x + p0.x) + u * (p3.x - 2 * p2.x + p1.x)),
        y: 6 * (v * (p2.y - 2 * p1.y + p0.y) + u * (p3.y - 2 * p2.y + p1.y)) };
}

type Bez = [Pt, Pt, Pt, Pt];

function makeBez(p: readonly Pt[], i: number, j: number, u: readonly number[], t1: Pt, t2: Pt): Bez {
    const p0 = at(p, i), p3 = at(p, j);
    let c00 = 0, c01 = 0, c11 = 0, x0 = 0, x1 = 0;
    for (let k = i; k <= j; k++) {
        const s = at(u, k - i), v = 1 - s, b0 = v * v * v, b1 = 3 * v * v * s, b2 = 3 * v * s * s, b3 = s * s * s;
        const a1 = mul(t1, b1), a2 = mul(t2, b2);
        c00 += dot(a1, a1);
        c01 += dot(a1, a2);
        c11 += dot(a2, a2);
        const q = at(p, k);
        const tmp = { x: q.x - (p0.x * (b0 + b1) + p3.x * (b2 + b3)), y: q.y - (p0.y * (b0 + b1) + p3.y * (b2 + b3)) };
        x0 += dot(a1, tmp);
        x1 += dot(a2, tmp);
    }
    const det = c00 * c11 - c01 * c01, seg = dist(p0, p3);
    let al = det !== 0 ? (x0 * c11 - x1 * c01) / det : 0, ar = det !== 0 ? (c00 * x1 - c01 * x0) / det : 0;
    if (!(al > seg * 1e-6) || !(ar > seg * 1e-6) || al > seg * 3 || ar > seg * 3) al = ar = seg / 3;
    return [p0, add(p0, mul(t1, al)), add(p3, mul(t2, ar)), p3];
}

// Largest distance of the data from the curve both ways, and where the data is farthest.
function bezError(p: readonly Pt[], i: number, j: number, b: Bez, u: readonly number[]): { err: number; split: number } {
    let err = 0, split = Math.round((i + j) / 2);
    for (let k = i + 1; k < j; k++) {
        const e = dist(bez(...b, at(u, k - i)), at(p, k));
        if (e > err) {
            err = e;
            split = k;
        }
    }
    return { err, split };
}

// Exact enough check: data points to the curve (sampled finely) and curve samples to the data.
function bezFits(p: readonly Pt[], i: number, j: number, b: Bez, tol: number): boolean {
    const n = Math.min(400, Math.max(16, 4 * (j - i))), c: Pt[] = [];
    for (let s = 0; s <= n; s++) c.push(bez(...b, s / n));
    return polyDist(p.slice(i, j + 1), c) <= tol && polyDist(c, p.slice(i, j + 1)) <= tol;
}

function fitCubic(p: readonly Pt[], i: number, j: number, t1: Pt, t2: Pt, tol: number, w: number, out: FitPiece[]): void {
    const push = (b: Bez): void => { out.push({ k: 'cubic', b: b[3], h1: b[1], h2: b[2] }); };
    if (j - i < 2) {
        const a = at(p, i), b = at(p, j), l = dist(a, b) / 3, bent: Bez = [a, add(a, mul(t1, l)), add(b, mul(t2, l)), b];
        // Along the tangents if that stays within the allowance, else straight (a small kink)
        const ok = bezFits(p, i, j, bent, tol);
        push(ok ? bent : [a, add(a, mul(sub(b, a), 1 / 3)), add(a, mul(sub(b, a), 2 / 3)), b]);
        return;
    }
    // Chord length parameters
    let u: number[] = [0];
    for (let k = i + 1; k <= j; k++) u.push((u[u.length - 1] ?? 0) + dist(at(p, k), at(p, k - 1)));
    const total = u[u.length - 1] ?? 1;
    u = u.map((x) => x / (total || 1));
    let b = makeBez(p, i, j, u, t1, t2), e = bezError(p, i, j, b, u);
    for (let it = 0; it < 12 && e.err < tol * 4; it++) {
        if (e.err <= tol && bezFits(p, i, j, b, tol)) {
            push(b);
            return;
        }
        // Newton step of every parameter towards the nearest curve point
        u = u.map((s, x) => {
            const q = at(p, i + x), d = sub(bez(...b, s), q), d1 = bezD(...b, s), d2 = bezDD(...b, s);
            const den = dot(d1, d1) + dot(d, d2);
            return den !== 0 ? Math.max(0, Math.min(1, s - dot(d, d1) / den)) : s;
        });
        b = makeBez(p, i, j, u, t1, t2);
        e = bezError(p, i, j, b, u);
    }
    if (e.err <= tol && bezFits(p, i, j, b, tol)) {
        push(b);
        return;
    }
    const m = Math.min(j - 1, Math.max(i + 1, e.split));
    const tc = tangentAt({ pts: [...p], vertex: [], closed: false }, m, w);
    fitCubic(p, i, m, t1, mul(tc, -1), tol, w, out);
    fitCubic(p, m, j, tc, t2, tol, w, out);
}

// ---- distances ----

function segDist(q: Pt, a: Pt, b: Pt): number {
    const ab = sub(b, a), l2 = dot(ab, ab), t = l2 > 0 ? Math.max(0, Math.min(1, dot(sub(q, a), ab) / l2)) : 0;
    return dist(q, add(a, mul(ab, t)));
}

// Largest distance of the points of a from the polyline b.
function polyDist(a: readonly Pt[], b: readonly Pt[]): number {
    let worst = 0;
    for (const q of a) {
        let best = Infinity;
        for (let k = 1; k < b.length && best > worst; k++) best = Math.min(best, segDist(q, at(b, k - 1), at(b, k)));
        if (b.length === 1) best = dist(q, at(b, 0));
        if (best > worst) worst = best;
    }
    return worst;
}

// The new path as parts (preview, drawing, measuring).
export function fitParts(f: Readonly<FitPath>): PathPart[] {
    const out: PathPart[] = [];
    let a = f.start;
    for (const q of f.pieces) {
        if (q.k === 'line') out.push({ k: 'seg', a, b: q.b });
        else if (q.k === 'cubic') out.push({ k: 'cubic', p0: a, p1: q.h1, p2: q.h2, p3: q.b });
        else {
            const r = dist(q.c, a), s = q.ccw ? a : q.b, e = q.ccw ? q.b : a;
            const a0 = angleTo(q.c, s);
            let sweep = angleTo(q.c, e) - a0;
            while (sweep <= 0) sweep += 2 * Math.PI;
            out.push({ k: 'arc', c: q.c, r, a0, sweep, rev: !q.ccw });
        }
        a = q.b;
    }
    return out;
}

// Largest distance between two paths, both ways (each cut finer than flat).
export function pathDeviation(a: readonly PathPart[], b: readonly PathPart[], flat: number): number {
    const pa = pathPoints(a, false, flat).pts, pb = pathPoints(b, false, flat).pts;
    return Math.max(polyDist(pa, pb), polyDist(pb, pa)) + flat;
}

// ---- the whole path ----

export function fitPath(parts: readonly PathPart[], closed: boolean, o: Readonly<FitOptions>): FitPath {
    const flat = o.tol * FIT_FLAT_PART, tol = o.tol - flat; // Room for cutting the old arcs and curves
    const d = pathPoints(parts, closed, flat), n = d.pts.length;
    if (n < 2) return { start: d.pts[0] ?? { x: 0, y: 0 }, pieces: [], closed };
    const w = 2 * o.tol; // Directions are taken over this length: noise within the allowance is no corner
    let cs = corners(d, o.corner, w);
    // Chains from corner to corner (a closed path without corners is one ring)
    const ring = closed && cs.length === 0;
    if (!closed) cs = [...new Set([0, ...cs, n - 1])];
    const start = ring ? 0 : at(cs, 0);
    const chains: Pt[][] = [];
    if (ring) chains.push([...d.pts, at(d.pts, 0)]);
    else {
        const stops = closed ? [...cs, at(cs, 0) + n] : cs;
        for (let k = 1; k < stops.length; k++) {
            const c: Pt[] = [];
            for (let m = at(stops, k - 1); m <= at(stops, k); m++) c.push(at(d.pts, m % n));
            chains.push(c);
        }
    }
    const pieces: FitPiece[] = [];
    if (o.kind === 'lines') {
        for (const c of chains) pieces.push(...fitLines(c, tol));
    } else if (o.kind === 'curves') {
        for (const c of chains) {
            const cd: Data = { pts: c, vertex: [], closed: false };
            const t1 = ring ? tangentAt(d, 0, w) : tangentAt(cd, 0, w, 'fwd');
            const t2 = ring ? mul(t1, -1) : mul(tangentAt(cd, c.length - 1, w, 'back'), -1);
            fitCubic(c, 0, c.length - 1, t1, t2, tol, w, pieces);
        }
    } else {
        for (const c of chains) {
            // The direction of the data: at a corner the side of this chain, on a ring across the start
            const cd: Data = { pts: c, vertex: [], closed: false }, last = c.length - 1;
            const dir = (k: number): Pt => (ring ? tangentAt(d, k % n, w)
                : tangentAt(cd, k, w, k === 0 ? 'fwd' : k === last ? 'back' : 'both'));
            pieces.push(...fitArcs(c, tol, o.smooth ? dir : null));
        }
    }
    return { start: at(d.pts, start % n), pieces, closed };
}
