// Boolean operations on closed contours (SPEC 10, Phase 12): union, subtract, intersect
// and exclude (XOR) of regions bounded by lines and arcs. No DOM.
//
// A region is a set of closed loops filled by the even-odd rule. Every loop is split
// where it meets the other region; a piece is kept when the result is filled on exactly
// one side of it, turned so the result lies on its left, and the kept pieces are chained
// into loops again. Lines and arcs stay exact; ellipses, splines and Bezier segments are
// approximated by lines within a tolerance first.

import { flatten } from './curve';
import { ellShape } from './entities';
import {
    angleOnArc, angleTo, arcEnd, arcStart, cross, dist, distToShape, intersect, normAngle, polar, TAU,
    type PathPart, type Shape,
} from './geom';
import type { Drawing } from './drawing';
import { polyParts } from './poly';
import { BOOL_ON_REL, BOOL_SIDE_REL, BOOL_SNAP_REL } from './tolerance';
import type { Entity, Pt } from './types';

export type BPart =
    | { k: 'seg'; a: Pt; b: Pt }
    | { k: 'arc'; c: Pt; r: number; a0: number; sweep: number; rev: boolean }; // CCW a0..a0+sweep, rev = run backwards
export type Loop = BPart[];
export type Region = Loop[];
export type BoolOp = 'union' | 'subtract' | 'intersect' | 'xor';

export const BOOL_OPS: readonly { id: BoolOp; label: string }[] = [
    { id: 'union', label: 'Union' }, { id: 'subtract', label: 'Subtract' }, { id: 'intersect', label: 'Intersect' },
    { id: 'xor', label: 'Exclude (XOR)' },
];

// ---- parts ----

export function bStart(p: BPart): Pt {
    return p.k === 'seg' ? p.a : p.rev ? arcEnd(p) : arcStart(p);
}
export function bEnd(p: BPart): Pt {
    return p.k === 'seg' ? p.b : p.rev ? arcStart(p) : arcEnd(p);
}
function bLength(p: BPart): number {
    return p.k === 'seg' ? dist(p.a, p.b) : p.r * p.sweep;
}
function bReverse(p: BPart): BPart {
    return p.k === 'seg' ? { k: 'seg', a: p.b, b: p.a } : { ...p, rev: !p.rev };
}
// Point at fraction f (0..1) in path order.
function bAt(p: BPart, f: number): Pt {
    if (p.k === 'seg') return { x: p.a.x + (p.b.x - p.a.x) * f, y: p.a.y + (p.b.y - p.a.y) * f };
    return polar(p.c, p.r, p.a0 + p.sweep * (p.rev ? 1 - f : f));
}
// Unit tangent at fraction f in path order.
function bDir(p: BPart, f: number): Pt {
    if (p.k === 'seg') {
        const l = dist(p.a, p.b) || 1;
        return { x: (p.b.x - p.a.x) / l, y: (p.b.y - p.a.y) / l };
    }
    const a = p.a0 + p.sweep * (p.rev ? 1 - f : f);
    const s = p.rev ? -1 : 1;
    return { x: -Math.sin(a) * s, y: Math.cos(a) * s };
}
function bShape(p: BPart): Shape {
    return p.k === 'seg' ? { k: 'seg', a: p.a, b: p.b } : { k: 'arc', c: p.c, r: p.r, a0: p.a0, sweep: p.sweep };
}
// Fraction of q (on the part) in path order.
function bFrac(p: BPart, q: Pt): number {
    if (p.k === 'seg') {
        const dx = p.b.x - p.a.x, dy = p.b.y - p.a.y;
        const l2 = dx * dx + dy * dy;
        return l2 > 0 ? ((q.x - p.a.x) * dx + (q.y - p.a.y) * dy) / l2 : 0;
    }
    let u = normAngle(angleTo(p.c, q) - p.a0);
    if (u > p.sweep + (TAU - p.sweep) / 2) u -= TAU; // Just before the start
    const f = u / p.sweep;
    return p.rev ? 1 - f : f;
}
// Piece between fractions f0 < f1 with exact end points a, b.
function bSub(p: BPart, f0: number, f1: number, a: Pt, b: Pt): BPart {
    if (p.k === 'seg') return { k: 'seg', a, b };
    const c0 = p.rev ? 1 - f1 : f0, c1 = p.rev ? 1 - f0 : f1;
    return { ...p, a0: p.a0 + p.sweep * c0, sweep: p.sweep * (c1 - c0) };
}

function box(p: BPart): Bx {
    if (p.k === 'seg') {
        return { x0: Math.min(p.a.x, p.b.x), y0: Math.min(p.a.y, p.b.y), x1: Math.max(p.a.x, p.b.x), y1: Math.max(p.a.y, p.b.y) };
    }
    const s = arcStart(p), e = arcEnd(p);
    const b: Bx = { x0: Math.min(s.x, e.x), y0: Math.min(s.y, e.y), x1: Math.max(s.x, e.x), y1: Math.max(s.y, e.y) };
    for (let k = 0; k < 4; k++) {
        const a = k * Math.PI / 2;
        if (angleOnArc(a, p.a0, p.sweep, 0)) {
            const q = polar(p.c, p.r, a);
            b.x0 = Math.min(b.x0, q.x);
            b.y0 = Math.min(b.y0, q.y);
            b.x1 = Math.max(b.x1, q.x);
            b.y1 = Math.max(b.y1, q.y);
        }
    }
    return b;
}

interface Bx { x0: number; y0: number; x1: number; y1: number }

// Uniform grid of items by bounding box, for the pair and distance queries.
class Grid<T> {
    private cells = new Map<number, T[]>();
    private readonly n: number;
    constructor(private readonly b: Bx, count: number) {
        this.n = Math.max(1, Math.min(256, Math.ceil(Math.sqrt(count))));
    }
    private range(b: Bx): [number, number, number, number] {
        const w = (this.b.x1 - this.b.x0) || 1, h = (this.b.y1 - this.b.y0) || 1;
        const cx = (v: number): number => Math.max(0, Math.min(this.n - 1, Math.floor((v - this.b.x0) / w * this.n)));
        const cy = (v: number): number => Math.max(0, Math.min(this.n - 1, Math.floor((v - this.b.y0) / h * this.n)));
        return [cx(b.x0), cy(b.y0), cx(b.x1), cy(b.y1)];
    }
    add(b: Bx, item: T): void {
        const [i0, j0, i1, j1] = this.range(b);
        for (let i = i0; i <= i1; i++) {
            for (let j = j0; j <= j1; j++) {
                const k = i * 1024 + j;
                const list = this.cells.get(k);
                if (list) list.push(item);
                else this.cells.set(k, [item]);
            }
        }
    }
    query(b: Bx): Set<T> {
        const out = new Set<T>();
        const [i0, j0, i1, j1] = this.range(b);
        for (let i = i0; i <= i1; i++) for (let j = j0; j <= j1; j++) for (const x of this.cells.get(i * 1024 + j) ?? []) out.add(x);
        return out;
    }
}

const grow = (b: Bx, e: number): Bx => ({ x0: b.x0 - e, y0: b.y0 - e, x1: b.x1 + e, y1: b.y1 + e });
function boxOf(parts: readonly BPart[]): Bx {
    const b: Bx = { x0: Infinity, y0: Infinity, x1: -Infinity, y1: -Infinity };
    for (const p of parts) {
        const q = box(p);
        b.x0 = Math.min(b.x0, q.x0);
        b.y0 = Math.min(b.y0, q.y0);
        b.x1 = Math.max(b.x1, q.x1);
        b.y1 = Math.max(b.y1, q.y1);
    }
    return b;
}

// ---- contours of entities ----

// Closed contour of a circle, ellipse or closed polyline; null for anything else.
// Ellipses and cubic segments become lines within tol.
export function contourOf(d: Drawing, e: Readonly<Entity>, tol: number): Loop | null {
    if (e.type === 'circle') {
        const c = d.point(e.c);
        if (!c) return null;
        return [{ k: 'arc', c, r: e.r, a0: 0, sweep: Math.PI, rev: false }, { k: 'arc', c, r: e.r, a0: Math.PI, sweep: Math.PI, rev: false }];
    }
    if (e.type === 'ellipse') {
        const pts = flatten(ellShape(d, e), tol).map((s) => s.p);
        return chords(pts, true);
    }
    if (e.type === 'polyline' && e.closed) {
        const out: Loop = [];
        for (const p of polyParts(d, e)) out.push(...fromPathPart(p, tol));
        return out;
    }
    return null;
}

function fromPathPart(p: PathPart, tol: number): BPart[] {
    if (p.k === 'seg') return [{ k: 'seg', a: p.a, b: p.b }];
    if (p.k === 'arc') return [{ k: 'arc', c: p.c, r: p.r, a0: p.a0, sweep: p.sweep, rev: p.rev }];
    return chords(flatten(p, tol).map((s) => s.p), false);
}

function chords(pts: readonly Pt[], close: boolean): BPart[] {
    const out: BPart[] = [];
    for (let i = 0; i + 1 < pts.length; i++) {
        const a = pts[i], b = pts[i + 1];
        if (a && b && dist(a, b) > 0) out.push({ k: 'seg', a, b });
    }
    if (close) {
        const a = pts[pts.length - 1], b = pts[0];
        if (a && b && dist(a, b) > 0) out.push({ k: 'seg', a, b });
    }
    return out;
}

// Signed area of a loop (CCW positive).
export function loopArea(l: Loop): number {
    let a = 0;
    for (const p of l) {
        const s = bStart(p), e = bEnd(p);
        a += (s.x * e.y - e.x * s.y) / 2;
        if (p.k === 'arc') {
            const seg = p.r * p.r * (p.sweep - Math.sin(p.sweep)) / 2;
            a += p.rev ? -seg : seg;
        }
    }
    return a;
}

// ---- point in region (even-odd) ----

// y-monotone pieces of a region for a ray to +x: segments, and arcs split at the top and
// bottom of their circle. A piece counts when y is in [ymin, ymax) (half open, so a
// vertex on the ray is counted once).
interface Mono { y0: number; y1: number; x: (y: number) => number }

class Inside {
    private readonly bands: Mono[][];
    private readonly y0: number;
    private readonly h: number;
    constructor(region: Region) {
        const mono: Mono[] = [];
        for (const loop of region) {
            for (const p of loop) {
                if (p.k === 'seg') {
                    if (p.a.y === p.b.y) continue;
                    const lo = p.a.y < p.b.y ? p.a : p.b, hi = p.a.y < p.b.y ? p.b : p.a;
                    mono.push({ y0: lo.y, y1: hi.y, x: (y) => lo.x + (hi.x - lo.x) * (y - lo.y) / (hi.y - lo.y) });
                    continue;
                }
                // Split the CCW arc at pi/2 and 3pi/2 (top and bottom).
                const cuts = [p.a0, p.a0 + p.sweep];
                for (const k of [Math.PI / 2, 3 * Math.PI / 2]) {
                    let a = k;
                    while (a <= p.a0) a += TAU;
                    while (a < p.a0 + p.sweep) {
                        cuts.push(a);
                        a += TAU;
                    }
                }
                cuts.sort((u, v) => u - v);
                for (let i = 0; i + 1 < cuts.length; i++) {
                    const u0 = cuts[i] ?? 0, u1 = cuts[i + 1] ?? 0;
                    if (u1 - u0 <= 0) continue;
                    const ya = p.c.y + p.r * Math.sin(u0), yb = p.c.y + p.r * Math.sin(u1);
                    if (ya === yb) continue;
                    // Right half (cos >= 0 at the middle) or left half of the circle.
                    const right = Math.cos((u0 + u1) / 2) >= 0;
                    const c = p.c, r = p.r;
                    mono.push({
                        y0: Math.min(ya, yb), y1: Math.max(ya, yb),
                        x: (y) => {
                            const dy = Math.max(-r, Math.min(r, y - c.y));
                            const w = Math.sqrt(Math.max(0, r * r - dy * dy));
                            return right ? c.x + w : c.x - w;
                        },
                    });
                }
            }
        }
        let y0 = Infinity, y1 = -Infinity;
        for (const m of mono) {
            y0 = Math.min(y0, m.y0);
            y1 = Math.max(y1, m.y1);
        }
        const n = Math.max(1, Math.min(4096, mono.length));
        this.y0 = y0;
        this.h = mono.length ? (y1 - y0) / n || 1 : 1;
        this.bands = Array.from({ length: n }, () => []);
        for (const m of mono) {
            const i0 = Math.max(0, Math.floor((m.y0 - y0) / this.h)), i1 = Math.min(n - 1, Math.floor((m.y1 - y0) / this.h));
            for (let i = i0; i <= i1; i++) this.bands[i]?.push(m);
        }
    }
    test(p: Pt): boolean {
        const i = Math.floor((p.y - this.y0) / this.h);
        const band = this.bands[i];
        if (!band) return false;
        let odd = false;
        for (const m of band) if (p.y >= m.y0 && p.y < m.y1 && m.x(p.y) > p.x) odd = !odd;
        return odd;
    }
}

// Is p inside the region (even-odd)?
export function insideRegion(r: Region, p: Pt): boolean {
    return new Inside(r).test(p);
}

const apply = (op: BoolOp, a: boolean, b: boolean): boolean =>
    op === 'union' ? a || b : op === 'intersect' ? a && b : op === 'subtract' ? a && !b : a !== b;

// ---- combine two regions ----

export function combine(A: Region, B: Region, op: BoolOp): Region {
    const all = [...A.flat(), ...B.flat()];
    if (all.length === 0) return [];
    const bb = boxOf(all);
    const scale = Math.max(bb.x1 - bb.x0, bb.y1 - bb.y0, 1e-9);
    const onEq = BOOL_ON_REL * scale, side = BOOL_SIDE_REL * scale, snap = BOOL_SNAP_REL * scale;
    const inA = new Inside(A), inB = new Inside(B);
    const pieces = (own: Region, other: readonly BPart[]): BPart[] => {
        const g = new Grid<BPart>(grow(bb, snap), other.length);
        for (const o of other) g.add(grow(box(o), snap), o);
        const out: BPart[] = [];
        for (const loop of own) for (const p of loop) out.push(...splitPart(p, [...g.query(grow(box(p), snap))], snap));
        return out;
    };
    const bA = A.flat(), bBp = B.flat();
    // Split by the other region and by the own one (a shape that overlaps itself).
    const pa = pieces(A, [...bBp, ...bA]), pb = pieces(B, [...bA, ...bBp]);
    const gA = new Grid<BPart>(grow(bb, onEq), bA.length);
    for (const p of bA) gA.add(grow(box(p), onEq), p);
    const kept: BPart[] = [];
    const consider = (pc: BPart, fromB: boolean): void => {
        const m = bAt(pc, 0.5);
        if (fromB) {
            // On A's boundary: A has the same piece (A was split at B's ends).
            const near = gA.query({ x0: m.x - onEq, y0: m.y - onEq, x1: m.x + onEq, y1: m.y + onEq });
            for (const q of near) if (distToShape(m, bShape(q)) <= onEq) return;
        }
        const t = bDir(pc, 0.5);
        const L = { x: m.x - t.y * side, y: m.y + t.x * side }, R = { x: m.x + t.y * side, y: m.y - t.x * side };
        const rl = apply(op, inA.test(L), inB.test(L)), rr = apply(op, inA.test(R), inB.test(R));
        if (rl === rr) return;
        kept.push(rl ? pc : bReverse(pc));
    };
    for (const p of pa) consider(p, false);
    for (const p of pb) consider(p, true);
    return chain(kept, snap);
}

// Split a part where it meets the other parts (crossings, and their ends lying on it).
function splitPart(p: BPart, others: readonly BPart[], snap: number): BPart[] {
    const L = bLength(p);
    if (!(L > 0)) return [];
    const cuts: { f: number; q: Pt }[] = [];
    const sh = bShape(p);
    for (const o of others) {
        if (o === p) continue;
        for (const q of intersect(sh, bShape(o))) cuts.push({ f: bFrac(p, q), q });
        for (const q of [bStart(o), bEnd(o)]) {
            if (distToShape(q, sh) <= snap) cuts.push({ f: bFrac(p, q), q });
        }
    }
    const minF = snap / L;
    const fs = cuts.filter((c) => c.f > minF && c.f < 1 - minF).sort((u, v) => u.f - v.f);
    const keep: { f: number; q: Pt }[] = [];
    for (const c of fs) {
        const last = keep[keep.length - 1];
        if (!last || (c.f - last.f) * L > snap) keep.push(c);
    }
    if (keep.length === 0) return [p];
    const out: BPart[] = [];
    let f0 = 0, a = bStart(p);
    for (const c of keep) {
        const q = p.k === 'seg' ? c.q : bAt(p, c.f);
        out.push(bSub(p, f0, c.f, a, q));
        f0 = c.f;
        a = q;
    }
    out.push(bSub(p, f0, 1, a, bEnd(p)));
    return out;
}

// Chain directed pieces (result on their left) into closed loops. At a point where
// several pieces start, the one turning most to the left keeps the loops apart.
function chain(parts: readonly BPart[], snap: number): Region {
    if (parts.length === 0) return [];
    const bb = boxOf(parts);
    const g = new Grid<number>(grow(bb, snap), parts.length);
    parts.forEach((p, i) => {
        const s = bStart(p);
        g.add({ x0: s.x - snap, y0: s.y - snap, x1: s.x + snap, y1: s.y + snap }, i);
    });
    const used = new Array<boolean>(parts.length).fill(false);
    const loops: Region = [];
    for (let start = 0; start < parts.length; start++) {
        if (used[start]) continue;
        const loop: BPart[] = [];
        let cur = start;
        const first = bStart(parts[start] as BPart);
        for (let guard = 0; guard <= parts.length; guard++) {
            used[cur] = true;
            const p = parts[cur] as BPart;
            loop.push(p);
            const e = bEnd(p);
            if (dist(e, first) <= snap && loop.length > 1) break;
            const din = bDir(p, 1);
            let best = -1, bestTurn = -Infinity;
            for (const j of g.query({ x0: e.x - snap, y0: e.y - snap, x1: e.x + snap, y1: e.y + snap })) {
                if (used[j]) continue;
                const q = parts[j] as BPart;
                if (dist(bStart(q), e) > snap) continue;
                const dout = bDir(q, 0);
                const turn = Math.atan2(cross(din, dout), din.x * dout.x + din.y * dout.y);
                if (turn > bestTurn) {
                    bestTurn = turn;
                    best = j;
                }
            }
            if (best < 0) {
                if (dist(e, first) <= snap) break;
                loop.length = 0; // Open chain (should not happen): dropped
                break;
            }
            cur = best;
        }
        if (loop.length) loops.push(simplify(loop, snap));
    }
    return loops.filter((l) => l.length > 0 && Math.abs(loopArea(l)) > snap * snap);
}

// Merge neighbouring collinear segments and arcs of the same circle.
function simplify(loop: Loop, snap: number): Loop {
    const merge = (a: BPart, b: BPart): BPart | null => {
        if (a.k === 'seg' && b.k === 'seg') {
            const u = { x: a.b.x - a.a.x, y: a.b.y - a.a.y }, v = { x: b.b.x - b.a.x, y: b.b.y - b.a.y };
            const lu = Math.hypot(u.x, u.y), lv = Math.hypot(v.x, v.y);
            if (Math.abs(cross(u, v)) <= snap * Math.max(lu, lv) && u.x * v.x + u.y * v.y > 0) return { k: 'seg', a: a.a, b: b.b };
            return null;
        }
        if (a.k === 'arc' && b.k === 'arc' && a.rev === b.rev && dist(a.c, b.c) <= snap && Math.abs(a.r - b.r) <= snap) {
            if (a.sweep + b.sweep > TAU + 1e-12) return null;
            return a.rev ? { ...a, a0: b.a0, sweep: a.sweep + b.sweep } : { ...a, sweep: a.sweep + b.sweep };
        }
        return null;
    };
    const out: BPart[] = [];
    for (const p of loop) {
        const last = out[out.length - 1];
        const m = last ? merge(last, p) : null;
        if (m) out[out.length - 1] = m;
        else out.push(p);
    }
    while (out.length > 1) {
        const last = out[out.length - 1] as BPart, firstP = out[0] as BPart;
        const m = merge(last, firstP);
        if (!m) break;
        out.pop();
        out[0] = m;
    }
    return out;
}

// ---- several shapes ----

// Region of each shape, then folded: union / intersect / XOR of all; subtract = the first
// minus all others.
export function booleanRegions(shapes: readonly Region[], op: BoolOp): Region {
    const [first, ...rest] = shapes;
    if (!first) return [];
    let acc = normalize(first);
    for (const r of rest) acc = combine(acc, normalize(r), op);
    return acc;
}

// A shape's own region: its loops combined with itself removes self-overlaps (a figure
// eight becomes two loops) and orients them (outer CCW, holes CW).
function normalize(r: Region): Region {
    return combine(r, [], 'union');
}

// Is this loop one full circle (a single arc of 2 pi after merging)?
export function fullCircle(l: Loop): { c: Pt; r: number } | null {
    const p = l[0];
    if (l.length === 1 && p?.k === 'arc' && p.sweep >= TAU - 1e-9) return { c: p.c, r: p.r };
    return null;
}
