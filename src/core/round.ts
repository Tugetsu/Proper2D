// Offset, round (fillet) and chamfer geometry and edits (ROADMAP Phase 6). No DOM.
//
// Round adds its constraints (DECISIONS 2026-12-13): the new arc is tangent to both
// entities and gets a radius dimension; with trim on, its ends are the trimmed ends
// (shared points). Chamfer and the variable fillet keep their two distances as dimensions
// from the corner, which stays as a construction point (Phase 15).

import { disableLengthOf, trimToPoint } from './cut';
import { affineEll, curveEnd, curveStart, ellToCubics, type Ell } from './curve';
import type { Drawing, NewSeg, Tx } from './drawing';
import { addEllipse } from './ellipse';
import { unitScale } from './units';
import { arcGeom, P } from './entities';
import {
    add, angleTo, ccwSweep, circleCircle, cross, dist, dot, len, lineCircle, lineLine, mul, polar,
    closestOnShape, partEnd, projectOnLine, sub, type PathPart,
} from './geom';
import { polyParts } from './poly';
import { MIN_LENGTH, POINT_EQ } from './tolerance';
import { type Entity, type Id, type PolylineEnt, type Pt } from './types';

// Carrier of a line, arc or circle (or a polyline segment view): infinite line or circle.
export type Carrier = { k: 'line'; a: Pt; b: Pt } | { k: 'circ'; c: Pt; r: number };

export function carrierOf(d: Drawing, e: Readonly<Entity>): Carrier | null {
    switch (e.type) {
        case 'line': return { k: 'line', a: P(d, e.p1), b: P(d, e.p2) };
        case 'arc': return { k: 'circ', c: P(d, e.c), r: dist(P(d, e.c), P(d, e.s)) };
        case 'circle': return { k: 'circ', c: P(d, e.c), r: e.r };
        default: return null;
    }
}

function unit(v: Pt): Pt {
    const l = len(v);
    return l > 0 ? mul(v, 1 / l) : { x: 0, y: 0 };
}

function meet(a: Carrier, b: Carrier): Pt[] {
    if (a.k === 'line' && b.k === 'line') {
        const r = lineLine(a.a, a.b, b.a, b.b);
        return r ? [r.p] : [];
    }
    if (a.k === 'line' && b.k === 'circ') return lineCircle(a.a, a.b, b.c, b.r).map((h) => h.p);
    if (a.k === 'circ' && b.k === 'line') return lineCircle(b.a, b.b, a.c, a.r).map((h) => h.p);
    if (a.k === 'circ' && b.k === 'circ') return circleCircle(a.c, a.r, b.c, b.r);
    return [];
}

// Carriers at distance r on both sides (circles: r + R and |R - r|).
function offsets(c: Carrier, r: number): Carrier[] {
    if (c.k === 'line') {
        const n = unit({ x: -(c.b.y - c.a.y), y: c.b.x - c.a.x });
        return [1, -1].map((s) => ({ k: 'line' as const, a: add(c.a, mul(n, s * r)), b: add(c.b, mul(n, s * r)) }));
    }
    const out: Carrier[] = [{ k: 'circ', c: c.c, r: c.r + r }];
    if (Math.abs(c.r - r) > POINT_EQ) out.push({ k: 'circ', c: c.c, r: Math.abs(c.r - r) });
    return out;
}

function foot(c: Carrier, p: Pt): Pt {
    if (c.k === 'line') return projectOnLine(p, c.a, c.b).p;
    const v = sub(p, c.c);
    return add(c.c, mul(unit(v), c.r));
}

export interface Fillet {
    c: Pt; // Arc center
    t1: Pt; // Tangent point on the first entity
    t2: Pt;
    x: Pt | null; // Where the two carriers meet nearest to the arc (the corner), if they do
}

// Arc of radius r tangent to both carriers, on the side of the clicks (the tangent
// points nearest to the clicked points).
export function filletGeom(c1: Carrier, k1: Pt, c2: Carrier, k2: Pt, r: number): Fillet | null {
    let best: Fillet | null = null, bs = Infinity;
    for (const o1 of offsets(c1, r)) {
        for (const o2 of offsets(c2, r)) {
            for (const c of meet(o1, o2)) {
                const t1 = foot(c1, c), t2 = foot(c2, c);
                if (Math.abs(dist(c, t1) - r) > 1e-6 * Math.max(1, r) || Math.abs(dist(c, t2) - r) > 1e-6 * Math.max(1, r)) continue;
                const s = dist(t1, k1) + dist(t2, k2);
                if (s < bs) {
                    bs = s;
                    best = { c, t1, t2, x: null };
                }
            }
        }
    }
    if (!best) return null;
    const xs = meet(c1, c2);
    const b = best;
    best.x = xs.length ? xs.reduce((m, q) => (dist(q, b.c) < dist(m, b.c) ? q : m)) : null;
    return best;
}

// Point to keep on an entity trimmed at t (away from the corner x; else the click).
function keepPoint(t: Pt, x: Pt | null, click: Pt): Pt {
    if (!x || dist(t, x) <= MIN_LENGTH) return click;
    if (dist(click, x) >= dist(t, x)) return click;
    return add(t, sub(t, x));
}

// Short arc from a to b around c: returns start / end in CCW order.
function ccwEnds(c: Pt, a: Pt, b: Pt): [Pt, Pt] {
    return ccwSweep(angleTo(c, a), angleTo(c, b)) <= Math.PI ? [a, b] : [b, a];
}

export interface Pick {
    id: Id; // Element: entity, or polyline segment id
    owner: Id; // Top-level entity
    at: Pt; // Click
}

// Round two entities (lines, arcs, circles, polyline segments of different polylines or
// open polyline ends): a tangent arc with a radius dimension; trim the entities to it.
export function roundEntities(tx: Tx, a: Pick, b: Pick, r: number, trim: boolean, pin: Id[], expr = fmt(r)): Id {
    const d = tx.drawing;
    const ga = d.geo(a.id), gb = d.geo(b.id);
    const ca = ga ? carrierOf(d, ga) : null, cb = gb ? carrierOf(d, gb) : null;
    if (!ca || !cb) throw new Error('Round needs lines, arcs or circles');
    const f = filletGeom(ca, a.at, cb, b.at, r);
    if (!f) throw new Error('No arc of radius ' + r + ' touches both');
    const [s, e] = ccwEnds(f.c, f.t1, f.t2);
    const arc = tx.addEntity({ type: 'arc', c: tx.addPoint(f.c.x, f.c.y), s: tx.addPoint(s.x, s.y), e: tx.addPoint(e.x, e.y) });
    const arcE = tx.drawing.entity(arc);
    if (arcE?.type !== 'arc') throw new Error('Arc lost');
    const endAt = (t: Pt): Id => (dist(P(d, arcE.s), t) < dist(P(d, arcE.e), t) ? arcE.s : arcE.e);
    const sameOwner = a.owner === b.owner;
    for (const [pk, t] of [[a, f.t1], [b, f.t2]] as const) {
        const own = d.entity(pk.owner);
        const closed = own?.type === 'circle' || (own?.type === 'polyline' && own.closed);
        if (!trim || closed || sameOwner) continue;
        const q = trimToPoint(tx, pk.owner, t, keepPoint(t, f.x, pk.at));
        tx.mergePoints(endAt(t), q);
    }
    pin.push(arcE.s, arcE.e);
    tx.addConstraint({ type: 'tan', e1: a.id, e2: arc });
    tx.addConstraint({ type: 'tan', e1: arc, e2: b.id });
    tx.addConstraint({ type: 'rad', e: arc, expr, driving: true, label: [0, 0] });
    return arc;
}

// A corner cut at two distances (chamfer, variable fillet): the values, and their texts
// for the dimensions (display unit; a parameter stays one).
export interface CornerCut {
    d1: number;
    d2: number;
    e1: string;
    e2: string;
}

// Keep the distances of a corner cut as dimensions (owner 2026-12-15, Phase 15): the
// corner stays as a construction point on both lines, with a distance to each end.
function cornerDims(tx: Tx, x: Pt, l1: Id, p1: Id, l2: Id, p2: Id, c: CornerCut): void {
    const d = tx.drawing;
    const xp = tx.addPoint(x.x, x.y);
    tx.addEntity({ type: 'point', p: xp, construction: true });
    tx.addConstraint({ type: 'on', p: xp, e: l1 });
    tx.addConstraint({ type: 'on', p: xp, e: l2 });
    const a = P(d, p1), b = P(d, p2), off = 0.5 * Math.max(c.d1, c.d2);
    // Labels outside the corner: away from the other line.
    const out = (p: Pt, q: Pt): [number, number] => {
        const u = unit(sub(p, x)), v = sub(q, x);
        const n = unit(sub(v, mul(u, dot(u, v))));
        return [-n.x * off, -n.y * off];
    };
    tx.addConstraint({ type: 'dist', a: xp, b: p1, expr: c.e1, driving: true, label: out(a, b) });
    tx.addConstraint({ type: 'dist', a: xp, b: p2, expr: c.e2, driving: true, label: out(b, a) });
}

// Corner of two lines with the cut's end points on the clicked sides.
function cutCorner(d: Drawing, a: Pick, b: Pick, c: CornerCut, what: string): { x: Pt; t1: Pt; t2: Pt } {
    const ga = d.geo(a.id), gb = d.geo(b.id);
    const ca = ga ? carrierOf(d, ga) : null, cb = gb ? carrierOf(d, gb) : null;
    if (ca?.k !== 'line' || cb?.k !== 'line') throw new Error(what + ' needs two lines');
    const x = meet(ca, cb)[0];
    if (!x) throw new Error('The lines are parallel');
    return { x, t1: alongFrom(x, ca, a.at, c.d1), t2: alongFrom(x, cb, b.at, c.d2) };
}

// Trim the lines to the cut's ends `e1`, `e2` (shared points), else put the ends on the lines.
function joinCut(tx: Tx, a: Pick, b: Pick, x: Pt, e1: Id, e2: Id, trim: boolean): void {
    const d = tx.drawing;
    for (const [pk, mine] of [[a, e1], [b, e2]] as const) {
        const own = d.entity(pk.owner), p = P(d, mine);
        if (trim && a.owner !== b.owner && !(own?.type === 'polyline' && own.closed)) {
            tx.mergePoints(mine, trimToPoint(tx, pk.owner, p, add(p, sub(p, x))));
        } else tx.addConstraint({ type: 'on', p: mine, e: pk.id });
    }
}

// Chamfer two lines: a line from d1 along the first to d2 along the second (from their
// corner, on the clicked sides); trim the lines to it (shared ends). The distances stay
// as dimensions.
export function chamferEntities(tx: Tx, a: Pick, b: Pick, c: CornerCut, trim: boolean, pin: Id[]): Id {
    const { x, t1, t2 } = cutCorner(tx.drawing, a, b, c, 'Chamfer');
    const l = tx.addEntity({ type: 'line', p1: tx.addPoint(t1.x, t1.y), p2: tx.addPoint(t2.x, t2.y) });
    const le = tx.drawing.entity(l);
    if (le?.type !== 'line') throw new Error('Line lost');
    joinCut(tx, a, b, x, le.p1, le.p2, trim);
    pin.push(le.p1, le.p2);
    cornerDims(tx, x, a.id, le.p1, b.id, le.p2, c);
    return l;
}

// Elliptic arc from t1 to t2, tangent there to the lines from the corner x: the image of
// the round fillet between two equal distances under a stretch along both lines. Equal
// distances give the round fillet itself.
export function ellipticFillet(x: Pt, t1: Pt, t2: Pt): Ell {
    const u = unit(sub(t1, x)), v = unit(sub(t2, x));
    const half = Math.acos(Math.max(-1, Math.min(1, dot(u, v)))) / 2;
    if (half < 1e-6 || Math.PI / 2 - half < 1e-6) throw new Error('The lines are in line');
    // Unit distances: center on the bisector, radius tan(half).
    const c = mul(unit(add(u, v)), 1 / Math.cos(half)), r = Math.tan(half);
    const [s, e] = ccwEnds(c, u, v);
    const a0 = angleTo(c, s);
    const k1 = dist(t1, x), k2 = dist(t2, x), w = cross(u, v);
    const f = (p: Pt): Pt => add(x, add(mul(u, k1 * cross(p, v) / w), mul(v, k2 * cross(u, p) / w)));
    return affineEll({ k: 'ell', c, a: r, b: r, rot: 0, t0: a0, sweep: ccwSweep(a0, angleTo(c, e)) }, f);
}

// Radius of the round fillet that touches both lines at distance s from their corner.
export function radiusAt(x: Pt, t1: Pt, t2: Pt): number {
    const u = unit(sub(t1, x)), v = unit(sub(t2, x));
    return dist(t1, x) * Math.tan(Math.acos(Math.max(-1, Math.min(1, dot(u, v)))) / 2);
}

const sameCut = (c: CornerCut): boolean => Math.abs(c.d1 - c.d2) <= POINT_EQ;

// Variable fillet (owner 2026-12-15): starts at d1 on the first line and ends at d2 on the
// second, an elliptic arc tangent to both; equal distances make the normal round.
export function variableRound(tx: Tx, a: Pick, b: Pick, c: CornerCut, trim: boolean, pin: Id[]): Id {
    const d = tx.drawing;
    const { x, t1, t2 } = cutCorner(d, a, b, c, 'A fillet with two distances');
    if (sameCut(c)) {
        const r = radiusAt(x, t1, t2);
        return roundEntities(tx, { ...a, at: t1 }, { ...b, at: t2 }, r, trim, pin, fmt(r / unitScale(d.settings.unit)));
    }
    const g = ellipticFillet(x, t1, t2);
    const id = addEllipse(tx, { c: g.c, a: g.a, b: g.b, rot: g.rot, t0: g.t0, t1: g.t0 + g.sweep });
    const arc = d.entity(id);
    if (arc?.type !== 'ellipseArc') throw new Error('Arc lost');
    const [e1, e2] = dist(P(d, arc.s), t1) < dist(P(d, arc.e), t1) ? [arc.s, arc.e] : [arc.e, arc.s];
    joinCut(tx, a, b, x, e1, e2, trim);
    pin.push(e1, e2);
    tx.addConstraint({ type: 'tan', e1: a.id, e2: id });
    tx.addConstraint({ type: 'tan', e1: id, e2: b.id });
    cornerDims(tx, x, a.id, e1, b.id, e2, c);
    return id;
}

// Point at distance s from x along the line, towards the clicked side.
function alongFrom(x: Pt, c: Extract<Carrier, { k: 'line' }>, click: Pt, s: number): Pt {
    let u = unit(sub(c.b, c.a));
    if (dot(sub(click, x), u) < 0) u = mul(u, -1);
    return add(x, mul(u, s));
}

const fmt = (v: number): string => String(Math.round(v * 1e9) / 1e9);

// ---- polyline corners ----

// Vertex index between segments i and j of a polyline (adjacent), or -1.
export function cornerBetween(e: Readonly<PolylineEnt>, i: number, j: number): number {
    const n = e.segs.length;
    if (j === (i + 1) % n && (e.closed || j > i)) return (i + 1) % e.v.length;
    if (i === (j + 1) % n && (e.closed || i > j)) return (j + 1) % e.v.length;
    return -1;
}

// Round (arc segment of radius r), chamfer (line segment) or variable fillet (Bezier pieces
// of the elliptic arc) the corner at vertex k of a polyline; the distances d1 back along
// the incoming and d2 along the outgoing segment stay as dimensions.
export type PolyCut = { kind: 'round'; r: number; expr?: string } | ({ kind: 'chamfer' | 'variable' } & CornerCut);

export function polyCorner(tx: Tx, id: Id, k: number, cut: PolyCut): Id {
    const d = tx.drawing;
    const e = d.entity(id);
    if (e?.type !== 'polyline') throw new Error('Entity ' + id + ' is not a polyline');
    const n = e.v.length;
    if (!e.closed && (k <= 0 || k >= n - 1)) throw new Error('Pick two segments that meet at a corner');
    const iIn = (k - 1 + e.segs.length) % e.segs.length, iOut = k % e.segs.length;
    const gIn = e.segs[iIn], gOut = e.segs[iOut];
    if (gIn?.k !== 'line' || gOut?.k !== 'line') throw new Error('Corners between line segments only');
    const V = P(d, e.v[k] ?? 0), A = P(d, e.v[(k - 1 + n) % n] ?? 0), B = P(d, e.v[(k + 1) % n] ?? 0);
    const ua = unit(sub(A, V)), ub = unit(sub(B, V));
    const theta = Math.acos(Math.max(-1, Math.min(1, dot(ua, ub))));
    if (theta < 1e-9 || Math.PI - theta < 1e-9) throw new Error('The segments are in line');
    if (cut.kind === 'variable' && sameCut(cut)) {
        const r = cut.d1 * Math.tan(theta / 2);
        return polyCorner(tx, id, k, { kind: 'round', r, expr: fmt(r / unitScale(d.settings.unit)) });
    }
    const kind = cut.kind, r = cut.kind === 'round' ? cut.r : 0;
    const ta = cut.kind === 'round' ? r / Math.tan(theta / 2) : cut.d1;
    const tb = cut.kind === 'round' ? ta : cut.d2;
    if (ta >= dist(A, V) - MIN_LENGTH || tb >= dist(B, V) - MIN_LENGTH) throw new Error('Too large for the segments');
    const T1 = add(V, mul(ua, ta)), T2 = add(V, mul(ub, tb));
    const v1 = tx.addPoint(T1.x, T1.y), v2 = tx.addPoint(T2.x, T2.y);
    let mids: NewSeg[] = [{ k: 'line' }];
    const between: Id[] = []; // Vertices inside the new piece
    if (kind === 'round') {
        const bis = unit(add(ua, ub));
        const C = add(V, mul(bis, r / Math.sin(theta / 2)));
        const left = cross(sub(V, A), sub(B, V)) > 0;
        mids = [{ k: 'arc', c: tx.addPoint(C.x, C.y), ccw: left }];
    } else if (kind === 'variable') {
        const g = ellipticFillet(V, T1, T2);
        const back = dist(curveStart(g), T1) > dist(curveEnd(g), T1);
        const cs = back ? ellToCubics(g, g.t0 + g.sweep, -g.sweep, Math.PI / 4) : ellToCubics(g, g.t0, g.sweep, Math.PI / 4);
        mids = cs.map((q) => ({ k: 'cubic', h1: tx.addPoint(q.p1.x, q.p1.y), h2: tx.addPoint(q.p2.x, q.p2.y) }));
        for (const q of cs.slice(0, -1)) between.push(tx.addPoint(q.p3.x, q.p3.y));
    }
    const v = [...e.v.slice(0, k), v1, ...between, v2, ...e.v.slice(k + 1)];
    const segs: NewSeg[] = [...e.segs.slice(0, k).map((g) => ({ ...g })), ...mids, ...e.segs.slice(k).map((g) => ({ ...g }))];
    tx.updateEntity(id, { v, segs });
    disableLengthOf(tx, [gIn.id, gOut.id]);
    const after = d.entity(id);
    if (after?.type !== 'polyline') throw new Error('Polyline lost');
    const newSeg = after.segs[k]?.id ?? 0;
    if (cut.kind === 'round') {
        tx.addConstraint({ type: 'tan', e1: gIn.id, e2: newSeg });
        tx.addConstraint({ type: 'tan', e1: newSeg, e2: gOut.id });
        tx.addConstraint({ type: 'rad', e: newSeg, expr: cut.expr ?? fmt(r), driving: true, label: [0, 0] });
    }
    if (kind === 'variable') {
        const run = [gIn.id, ...after.segs.slice(k, k + mids.length).map((g) => g.id), gOut.id];
        for (let i = 1; i < run.length; i++) tx.addConstraint({ type: 'smooth', e1: run[i - 1] ?? 0, e2: run[i] ?? 0 });
    }
    if (cut.kind !== 'round') cornerDims(tx, V, gIn.id, v1, gOut.id, v2, cut);
    return newSeg;
}

// ---- offset ----

// Offset shape of a part list (one entity or a polyline path): parts offset by `dist`
// to the left of their direction (negative: right); joints trimmed or extended to meet,
// or joined by an arc around the corner when they do not.
export interface OffsetPath {
    pts: Pt[];
    bulges: number[];
    closed: boolean;
    src: number[]; // Part each piece comes from (a corner piece: the part before it)
}

// How pieces that part at an outer corner are joined: extended until they meet, an arc
// around the corner, or a straight line.
export type Gap = 'sharp' | 'round' | 'flat';

export const bulgeAngle = (b: number): number => 4 * Math.atan(Math.abs(b));

type OPart = { k: 'seg'; a: Pt; b: Pt } | { k: 'arc'; c: Pt; r: number; a: Pt; b: Pt; ccw: boolean };

function offsetPart(p: PathPart, s: number): OPart | null {
    if (p.k === 'seg') {
        const n = unit({ x: -(p.b.y - p.a.y), y: p.b.x - p.a.x });
        return { k: 'seg', a: add(p.a, mul(n, s)), b: add(p.b, mul(n, s)) };
    }
    if (p.k === 'cubic') return null; // Bezier segments are not offset yet (isCuttable)
    // Left of a CCW run is toward the center.
    const ccw = !p.rev;
    const r = ccw ? p.r - s : p.r + s;
    if (r <= MIN_LENGTH) return null;
    const a0 = ccw ? p.a0 : p.a0 + p.sweep, a1 = ccw ? p.a0 + p.sweep : p.a0;
    return { k: 'arc', c: p.c, r, a: polar(p.c, r, a0), b: polar(p.c, r, a1), ccw };
}

function carrierOfPart(p: OPart): Carrier {
    return p.k === 'seg' ? { k: 'line', a: p.a, b: p.b } : { k: 'circ', c: p.c, r: p.r };
}

function bulgeOf(p: OPart): number {
    if (p.k === 'seg') return 0;
    const sw = p.ccw ? ccwSweep(angleTo(p.c, p.a), angleTo(p.c, p.b)) : ccwSweep(angleTo(p.c, p.b), angleTo(p.c, p.a));
    const b = Math.tan(sw / 4);
    return p.ccw ? b : -b;
}

// Direction at the start or end of an offset part.
function dirAt(p: OPart, end: boolean): Pt {
    if (p.k === 'seg') return unit(sub(p.b, p.a));
    const q = unit(sub(end ? p.b : p.a, p.c));
    return p.ccw ? { x: -q.y, y: q.x } : { x: q.y, y: -q.x };
}

export function offsetParts(parts: readonly PathPart[], closed: boolean, s: number, gap: Gap = 'sharp'): OffsetPath | null {
    const op = parts.map((p) => offsetPart(p, s));
    if (op.some((p) => p === null)) return null;
    const ps = op as OPart[];
    const pts: Pt[] = [];
    const bulges: number[] = [];
    const src: number[] = [];
    const n = ps.length;
    const joints = closed ? n : n - 1;
    // Corner of joint i (between part i and i+1): original vertex.
    const corner = (i: number): Pt => {
        const p = parts[i];
        if (!p) return { x: 0, y: 0 };
        return partEnd(p);
    };
    const starts: Pt[] = ps.map((p) => p.a);
    const ends: Pt[] = ps.map((p) => p.b);
    const joins: (OPart | null)[] = new Array<OPart | null>(n).fill(null);
    for (let i = 0; i < joints; i++) {
        const j = (i + 1) % n;
        const pa = ps[i], pb = ps[j];
        if (!pa || !pb) continue;
        if (dist(pa.b, pb.a) <= POINT_EQ * 10) continue;
        const v = corner(i);
        // Outer corner: the path turns away from the offset side.
        const outer = cross(dirAt(pa, true), dirAt(pb, false)) * s < 0;
        if (outer && gap === 'flat') {
            joins[i] = { k: 'seg', a: pa.b, b: pb.a };
            continue;
        }
        const xs = outer && gap === 'round' ? [] : meet(carrierOfPart(pa), carrierOfPart(pb)).filter((q) => dist(q, v) <= Math.abs(s) * 4 + POINT_EQ);
        if (xs.length) {
            const x = xs.reduce((m, q) => (dist(q, v) < dist(m, v) ? q : m));
            ends[i] = x;
            starts[j] = x;
        } else {
            // Round join around the corner (radius |s|).
            const left = s > 0;
            joins[i] = { k: 'arc', c: v, r: Math.abs(s), a: pa.b, b: pb.a, ccw: !left };
        }
    }
    for (let i = 0; i < n; i++) {
        const p = ps[i];
        if (!p) continue;
        const a = starts[i] ?? p.a, b = ends[i] ?? p.b;
        const part: OPart = p.k === 'seg' ? { k: 'seg', a, b } : { ...p, a, b };
        pts.push(a);
        bulges.push(bulgeOf(part));
        src.push(i);
        const jn = joins[i];
        if (jn) {
            pts.push(jn.a);
            src.push(i);
            bulges.push(bulgeOf(jn));
        }
    }
    if (!closed) {
        const last = ps[n - 1];
        pts.push(ends[n - 1] ?? last?.b ?? { x: 0, y: 0 });
        bulges.push(0);
    }
    return { pts, bulges, closed, src };
}

// Side of the click for an entity's offset: +1 left of its direction, -1 right. For
// circles: +1 inside (toward the center), as a CCW run.
export function offsetSide(d: Drawing, e: Readonly<Entity>, click: Pt): number {
    switch (e.type) {
        case 'line': return cross(sub(P(d, e.p2), P(d, e.p1)), sub(click, P(d, e.p1))) >= 0 ? 1 : -1;
        case 'arc': return dist(click, P(d, e.c)) < dist(P(d, e.s), P(d, e.c)) ? 1 : -1;
        case 'circle': return dist(click, P(d, e.c)) < e.r ? 1 : -1;
        case 'polyline': {
            const parts = polyParts(d, e);
            let bi = 0, bd = Infinity;
            parts.forEach((p, i) => {
                const q = closestOnShape(click, p);
                const dd = dist(q, click);
                if (dd < bd) {
                    bd = dd;
                    bi = i;
                }
            });
            const p = parts[bi];
            if (!p) return 1;
            if (p.k === 'seg') return cross(sub(p.b, p.a), sub(click, p.a)) >= 0 ? 1 : -1;
            if (p.k === 'cubic') return 1;
            const inside = dist(click, p.c) < p.r;
            return inside === !p.rev ? 1 : -1;
        }
        default: return 1;
    }
}

// Distance from a point to an entity's carrier (offset through point OH).
export function carrierDistance(d: Drawing, e: Readonly<Entity>, p: Pt): number {
    switch (e.type) {
        case 'line': return dist(p, projectOnLine(p, P(d, e.p1), P(d, e.p2)).p);
        case 'arc': return Math.abs(dist(p, P(d, e.c)) - dist(P(d, e.s), P(d, e.c)));
        case 'circle': return Math.abs(dist(p, P(d, e.c)) - e.r);
        case 'polyline': {
            let best = Infinity;
            for (const q of polyParts(d, e)) {
                const f = q.k === 'arc' ? polar(q.c, q.r, angleTo(q.c, p)) : closestOnShape(p, q);
                best = Math.min(best, dist(f, p));
            }
            return best;
        }
        default: return 0;
    }
}

// Offset an entity by s (sign: side, see offsetSide) in a transaction; returns the new id.
export function offsetEntity(tx: Tx, id: Id, s: number): Id {
    const d = tx.drawing;
    const e = d.entity(id);
    if (!e) throw new Error('No entity ' + id);
    const attrs = { layer: e.layer, color: e.color, linetype: e.linetype, lineweight: e.lineweight, ltscale: e.ltscale };
    switch (e.type) {
        case 'line': {
            const a = P(d, e.p1), b = P(d, e.p2);
            const n = unit({ x: -(b.y - a.y), y: b.x - a.x });
            const pa = add(a, mul(n, s)), pb = add(b, mul(n, s));
            return tx.addEntity({ type: 'line', p1: tx.addPoint(pa.x, pa.y), p2: tx.addPoint(pb.x, pb.y), ...attrs });
        }
        case 'circle': {
            const r = e.r - s;
            if (r <= MIN_LENGTH) throw new Error('The offset is larger than the radius');
            const c = P(d, e.c);
            return tx.addEntity({ type: 'circle', c: tx.addPoint(c.x, c.y), r, ...attrs });
        }
        case 'arc': {
            const g = arcGeom(P(d, e.c), P(d, e.s), P(d, e.e));
            const r = g.r - s;
            if (r <= MIN_LENGTH) throw new Error('The offset is larger than the radius');
            const ps = polar(g.c, r, g.a0), pe = polar(g.c, r, g.a1);
            return tx.addEntity({ type: 'arc', c: tx.addPoint(g.c.x, g.c.y), s: tx.addPoint(ps.x, ps.y),
                e: tx.addPoint(pe.x, pe.y), ...attrs });
        }
        case 'polyline': {
            const path = offsetParts(polyParts(d, e), e.closed, s);
            if (!path) throw new Error('The offset is larger than an arc radius');
            const v = path.pts.map((p) => tx.addPoint(p.x, p.y));
            const segs: NewSeg[] = [];
            const cnt = e.closed ? v.length : v.length - 1;
            for (let i = 0; i < cnt; i++) {
                const b = path.bulges[i] ?? 0;
                if (b === 0) {
                    segs.push({ k: 'line' });
                    continue;
                }
                const a = path.pts[i] ?? { x: 0, y: 0 }, c = path.pts[(i + 1) % path.pts.length] ?? { x: 0, y: 0 };
                const sw = 4 * Math.atan(b);
                const chord = dist(a, c);
                const rad = chord / (2 * Math.sin(Math.abs(sw) / 2));
                const m = { x: (a.x + c.x) / 2, y: (a.y + c.y) / 2 };
                const h = Math.sqrt(Math.max(0, rad * rad - (chord / 2) * (chord / 2)));
                const u = unit(sub(c, a));
                const nl = { x: -u.y, y: u.x };
                // Center to the left of a->c for a CCW arc of sweep < pi (bulge > 0, < 1).
                const side = (b > 0 ? 1 : -1) * (Math.abs(sw) <= Math.PI ? 1 : -1);
                const cc = add(m, mul(nl, side * h));
                segs.push({ k: 'arc', c: tx.addPoint(cc.x, cc.y), ccw: b > 0 });
            }
            return tx.addEntity({ type: 'polyline', v, segs, closed: e.closed, ...attrs });
        }
        default: throw new Error('Points cannot be offset');
    }
}
