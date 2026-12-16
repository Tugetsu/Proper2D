// Cutting entities (ROADMAP Phase 6): a parameter along lines, arcs, circles and
// polylines, intersections with other entities, split into pieces, remove parts, and
// move an end (lengthen / extend). Used by trim, divide, break out, clip and round.
// No DOM.
//
// Constraint rules (DECISIONS 2026-12-13, same as the Phase 5 polyline edits):
// - A piece that keeps a part of the entity keeps its id (the first piece unless the
//   caller says another), so the constraints on the entity stay with it. Other pieces get
//   new ids; fix-entity is copied to every piece.
// - Pieces of a line that had constraints on it are kept in line: each new piece is
//   parallel to the kept piece (they share their cut points, so they are collinear).
//   Pieces of an arc or circle share its center point.
// - Equal-length and midpoint constraints of a line whose length changes are disabled.
// - Removed parts take their points with them (when no other entity uses them), and the
//   constraints on those points or on removed pieces are removed, as on delete.

import type { Constraint } from './constraints';
import type { Drawing, NewSeg, Tx } from './drawing';
import { entityTemplate } from './drawing';
import { arcGeom, entityShape, P } from './entities';
import {
    add, angleTo, circleCircle, dist, intersect, lineCircle, lineLine, mul, normAngle, polar, projectOnLine,
    partLength, sub, TAU, type PathPart, type Shape,
} from './geom';
import { segPart } from './poly';
import { MIN_LENGTH, POINT_EQ } from './tolerance';
import { entityPointIds, segEnds, type Entity, type Id, type PolylineEnt, type Pt } from './types';

export type CutEnt = Extract<Entity, { type: 'line' | 'arc' | 'circle' | 'polyline' }>;

// Ellipses, splines and polylines with Bezier segments are not cut yet (Phase 7 note in
// DECISIONS.md): the cut, offset and corner tools refuse them.
export function isCuttable(e: Readonly<Entity> | undefined): e is CutEnt {
    if (e === undefined) return false;
    if (e.type === 'polyline') return e.segs.every((g) => g.k !== 'cubic');
    return e.type === 'line' || e.type === 'arc' || e.type === 'circle';
}

// Ellipse / spline / cubic segments are never reached in the cut code (isCuttable).
function noCurve(): never {
    throw new Error('Ellipses, splines and Bezier segments cannot be cut yet');
}

// Parameter range of an entity: line 0..1, arc 0..sweep (angle from its start),
// circle 0..2pi (absolute angle, closed), polyline 0..n (segment i is i..i+1).
export function paramRange(d: Drawing, e: Readonly<CutEnt>): { hi: number; closed: boolean } {
    switch (e.type) {
        case 'line': return { hi: 1, closed: false };
        case 'arc': return { hi: arcGeom(P(d, e.c), P(d, e.s), P(d, e.e)).sweep, closed: false };
        case 'circle': return { hi: TAU, closed: true };
        case 'polyline': return { hi: e.segs.length, closed: e.closed };
    }
}

function partAt(p: PathPart, t: number): Pt {
    if (p.k === 'seg') return add(p.a, mul(sub(p.b, p.a), t));
    if (p.k === 'cubic') return noCurve();
    return polar(p.c, p.r, p.rev ? p.a0 + p.sweep * (1 - t) : p.a0 + p.sweep * t);
}

// Fraction along a path part of the point nearest to q (clamped to 0..1).
function partParam(p: PathPart, q: Pt): number {
    if (p.k === 'seg') return Math.min(1, Math.max(0, projectOnLine(q, p.a, p.b).t));
    if (p.k === 'cubic') return noCurve();
    let u = normAngle(angleTo(p.c, q) - p.a0);
    if (u > p.sweep) u = u - p.sweep < TAU - u ? p.sweep : 0;
    const t = u / p.sweep;
    return p.rev ? 1 - t : t;
}

export function pointAt(d: Drawing, e: Readonly<CutEnt>, u: number): Pt {
    switch (e.type) {
        case 'line': {
            const a = P(d, e.p1), b = P(d, e.p2);
            return add(a, mul(sub(b, a), u));
        }
        case 'arc': {
            const g = arcGeom(P(d, e.c), P(d, e.s), P(d, e.e));
            return polar(g.c, g.r, g.a0 + u);
        }
        case 'circle': return polar(P(d, e.c), e.r, u);
        case 'polyline': {
            const n = e.segs.length;
            const i = Math.min(n - 1, Math.max(0, Math.floor(u)));
            return partAt(segPart(d, e, i), u - i);
        }
    }
}

// Parameter of the point of the entity's carrier nearest to q: a line's infinite line
// (may be < 0 or > 1), an arc's circle (0..2pi from its start), a polyline's own path.
export function paramOf(d: Drawing, e: Readonly<CutEnt>, q: Pt): number {
    switch (e.type) {
        case 'line': return projectOnLine(q, P(d, e.p1), P(d, e.p2)).t;
        case 'arc': return normAngle(angleTo(P(d, e.c), q) - angleTo(P(d, e.c), P(d, e.s)));
        case 'circle': return normAngle(angleTo(P(d, e.c), q));
        case 'polyline': {
            let best = 0, bd = Infinity;
            e.segs.forEach((_, i) => {
                const part = segPart(d, e, i);
                const t = partParam(part, q);
                const dd = dist(partAt(part, t), q);
                if (dd < bd - POINT_EQ) {
                    bd = dd;
                    best = i + t;
                }
            });
            return best;
        }
    }
}

// Where a carrier parameter lies for an open entity: inside, or past the start / end
// (with how far, in parameter units; an arc's gap is split between both ends).
export function sideOf(d: Drawing, e: Readonly<CutEnt>, u: number): { where: 'in' | 'before' | 'after'; by: number } {
    const { hi, closed } = paramRange(d, e);
    if (closed) return { where: 'in', by: 0 };
    const eps = paramEps(d, e);
    if (e.type === 'arc') {
        if (u <= hi + eps || u >= TAU - eps) return { where: 'in', by: 0 };
        return u - hi < TAU - u ? { where: 'after', by: u - hi } : { where: 'before', by: TAU - u };
    }
    if (u < -eps) return { where: 'before', by: -u };
    if (u > hi + eps) return { where: 'after', by: u - hi };
    return { where: 'in', by: 0 };
}

// Parameter step that is POINT_EQ long on the entity (for end tests).
function paramEps(d: Drawing, e: Readonly<CutEnt>): number {
    switch (e.type) {
        case 'line': return POINT_EQ / Math.max(dist(P(d, e.p1), P(d, e.p2)), POINT_EQ);
        case 'arc': return POINT_EQ / Math.max(dist(P(d, e.c), P(d, e.s)), POINT_EQ);
        case 'circle': return POINT_EQ / Math.max(e.r, POINT_EQ);
        case 'polyline': return 1e-9;
    }
}

export interface Hit {
    u: number; // Parameter on the cut entity (carrier parameter for lines and arcs)
    p: Pt;
    by: Id; // Element that cuts: entity id, or the polyline segment id
}

// Elements of an entity for intersections: itself, or a polyline's segments (by id).
function elementShapes(d: Drawing, e: Readonly<Entity>): { id: Id; s: Shape }[] {
    if (e.type === 'polyline') return e.segs.map((g, i) => ({ id: g.id, s: segPart(d, e, i) }));
    return [{ id: e.id, s: entityShape(d, e) }];
}

// Points where `s` (a cutter element, within its extent) meets the carrier of entity e
// (infinite line for a line, full circle for an arc or circle).
function carrierHits(d: Drawing, e: Readonly<CutEnt>, s: Shape): Pt[] {
    if (e.type === 'polyline') return intersect(entityShape(d, e), s);
    if (e.type === 'line') {
        const a = P(d, e.p1), b = P(d, e.p2);
        const v = sub(b, a);
        const big = Math.max(1e6, dist(a, b) * 1e3);
        const u = mul(v, big / Math.max(dist(a, b), MIN_LENGTH));
        return intersect({ k: 'seg', a: sub(a, u), b: add(a, u) }, s);
    }
    const c = P(d, e.c);
    const r = e.type === 'circle' ? e.r : dist(c, P(d, e.s));
    return intersect({ k: 'circle', c, r }, s);
}

// Intersections of entity e with the other entities (their extents; e's carrier when
// `carrier`, so trim can extend a line or arc to a boundary).
export function hitsOf(d: Drawing, e: Readonly<CutEnt>, others: Iterable<Readonly<Entity>>, carrier = false): Hit[] {
    const out: Hit[] = [];
    const own = entityShape(d, e);
    for (const o of others) {
        if (o.id === e.id || o.type === 'point') continue;
        for (const el of elementShapes(d, o)) {
            const pts = carrier ? carrierHits(d, e, el.s) : intersect(own, el.s);
            for (const p of pts) {
                if (out.some((h) => dist(h.p, p) <= POINT_EQ * 10)) continue;
                out.push({ u: paramOf(d, e, p), p, by: el.id });
            }
        }
    }
    return out.sort((a, b) => a.u - b.u);
}

// Points where two carriers meet (lines infinite, arcs as circles): trim both, round.
export function carrierMeet(d: Drawing, a: Readonly<CutEnt>, b: Readonly<CutEnt>): Pt[] {
    const car = (e: Readonly<CutEnt>): { k: 'line'; a: Pt; b: Pt } | { k: 'circ'; c: Pt; r: number } | null => {
        if (e.type === 'line') return { k: 'line', a: P(d, e.p1), b: P(d, e.p2) };
        if (e.type === 'arc') return { k: 'circ', c: P(d, e.c), r: dist(P(d, e.c), P(d, e.s)) };
        if (e.type === 'circle') return { k: 'circ', c: P(d, e.c), r: e.r };
        return null;
    };
    const ca = car(a), cb = car(b);
    if (!ca || !cb) return [...intersect(entityShape(d, a), entityShape(d, b))];
    if (ca.k === 'line' && cb.k === 'line') {
        const r = lineLine(ca.a, ca.b, cb.a, cb.b);
        return r ? [r.p] : [];
    }
    if (ca.k === 'line' && cb.k === 'circ') return lineCircle(ca.a, ca.b, cb.c, cb.r).map((h) => h.p);
    if (ca.k === 'circ' && cb.k === 'line') return lineCircle(cb.a, cb.b, ca.c, ca.r).map((h) => h.p);
    if (ca.k === 'circ' && cb.k === 'circ') return circleCircle(ca.c, ca.r, cb.c, cb.r);
    return [];
}

// ---- constraints ----

const LENGTH_TYPES = new Set(['eq', 'mid']);

// Equal-length and midpoint constraints on lines (or line segments) whose length changed.
export function disableLengthOf(tx: Tx, ids: Iterable<Id>): Id[] {
    const set = new Set(ids);
    const off: Id[] = [];
    for (const c of tx.drawing.constraints()) {
        if (c.disabled || !LENGTH_TYPES.has(c.type)) continue;
        const refs = c.type === 'eq' ? [c.e1, c.e2] : c.type === 'mid' ? [c.l] : [];
        const hit = refs.some((r) => set.has(r) && tx.drawing.geo(r)?.type === 'line');
        if (hit) {
            tx.updateConstraint(c.id, { disabled: true });
            off.push(c.id);
        }
    }
    return off;
}

// The length of an entity whose end moves was changed on purpose: driving length
// dimensions between its ends (and an arc's length) become measured ones, else the solver
// would pull the other end along.
function measureLengths(tx: Tx, e: Readonly<CutEnt>, pid: Id): void {
    const ends = e.type === 'line' ? [e.p1, e.p2] : e.type === 'arc' ? [e.s, e.e] : e.type === 'polyline' ? e.v : [];
    for (const c of tx.drawing.constraints()) {
        const hit = c.type === 'dist' || c.type === 'hdist' || c.type === 'vdist'
            ? (c.a === pid && ends.includes(c.b)) || (c.b === pid && ends.includes(c.a)) : c.type === 'arclen' && c.e === e.id;
        if (hit && 'driving' in c && c.driving) tx.updateConstraint(c.id, { driving: false });
    }
}

function consOn(d: Drawing, id: Id): Constraint[] {
    return d.constraints().filter((c) => Object.values(c).includes(id) && c.id !== id);
}

// After a split: fix-entity copied to every piece; line pieces kept in line.
function remapPieces(tx: Tx, keep: Id, pieces: readonly Id[], wasLine: boolean): void {
    const d = tx.drawing;
    const on = consOn(d, keep);
    const others = pieces.filter((p) => p !== keep);
    if (on.some((c) => c.type === 'fixent' && c.e === keep)) {
        for (const p of others) tx.addConstraint({ type: 'fixent', e: p });
    }
    if (wasLine && on.some((c) => !c.disabled)) {
        for (const p of others) tx.addConstraint({ type: 'par', l1: keep, l2: p });
    }
}

// Unused points among ids are removed with the constraints on them.
export function dropUnused(tx: Tx, ids: Iterable<Id>): void {
    const d = tx.drawing;
    const used = new Set<Id>();
    for (const e of d.entities()) {
        switch (e.type) {
            case 'point': used.add(e.p); break;
            case 'line': used.add(e.p1).add(e.p2); break;
            case 'arc': used.add(e.c).add(e.s).add(e.e); break;
            case 'circle': used.add(e.c); break;
            case 'polyline':
                for (const v of e.v) used.add(v);
                for (const g of e.segs) if (g.k === 'arc') used.add(g.c);
        }
    }
    const gone = [...new Set(ids)].filter((p) => !used.has(p) && d.point(p));
    if (gone.length) tx.removePoints(gone);
}

// Keep the draw order: pieces take the place of the original entity.
function orderPieces(tx: Tx, id: Id, pieces: readonly Id[]): void {
    const order = [...tx.drawing.entities()].map((e) => e.id).filter((x) => !pieces.includes(x) || x === id);
    const at = order.indexOf(id);
    if (at < 0) return;
    order.splice(at, 1, ...pieces);
    tx.setOrder(order);
}

// ---- split ----

// Split entity id at the given parameters (inside its range; values at its ends are
// ignored). Returns the pieces in order along the entity; piece `keep` keeps the id.
// A circle needs at least 2 cuts; a closed polyline with one cut opens there.
export function splitAt(tx: Tx, id: Id, params: readonly number[], keep = 0): Id[] {
    const d = tx.drawing;
    const e = d.entity(id);
    if (!isCuttable(e)) throw new Error('Entity ' + id + ' cannot be cut');
    if (e.locked) throw new Error('Entity ' + id + ' is locked');
    const us = cutParams(d, e, params);
    if (us.length === 0) return [id];
    switch (e.type) {
        case 'line': return splitLine(tx, e, us, keep);
        case 'arc': return splitArc(tx, e, us, keep);
        case 'circle': return splitCircle(tx, e, us, keep);
        case 'polyline': return splitPoly(tx, e, us, keep);
    }
}

// Cut parameters sorted, inside the range, without doubles (closed entities wrap).
export function cutParams(d: Drawing, e: Readonly<CutEnt>, params: readonly number[]): number[] {
    const { hi, closed } = paramRange(d, e);
    const eps = Math.max(paramEps(d, e) * 10, 1e-9);
    let us = [...new Set(params.map((u) => (closed ? normAngleRange(u, hi) : u)))].sort((a, b) => a - b);
    us = us.filter((u, i) => (closed || (u > eps && u < hi - eps)) && (i === 0 || u - (us[i - 1] ?? 0) > eps));
    if (closed && us.length > 1 && hi - (us[us.length - 1] ?? 0) + (us[0] ?? 0) <= eps) us.pop();
    return us;
}

// Middle parameter of each piece splitAt makes from these cuts (same order).
export function pieceMids(d: Drawing, e: Readonly<CutEnt>, us: readonly number[]): number[] {
    const { hi, closed } = paramRange(d, e);
    if (!closed) {
        const b = [0, ...us, hi];
        return b.slice(0, -1).map((x, i) => (x + (b[i + 1] ?? hi)) / 2);
    }
    if (us.length === 0) return [];
    return us.map((a, i) => {
        const b = i + 1 < us.length ? (us[i + 1] ?? 0) : (us[0] ?? 0) + hi;
        return normAngleRange((a + b) / 2, hi);
    });
}

function normAngleRange(u: number, hi: number): number {
    let r = u % hi;
    if (r < 0) r += hi;
    return r;
}

function newPoint(tx: Tx, p: Pt): Id {
    return tx.addPoint(p.x, p.y);
}

function splitLine(tx: Tx, e: Readonly<Extract<Entity, { type: 'line' }>>, us: number[], keep: number): Id[] {
    const d = tx.drawing;
    const pts = [e.p1, ...us.map((u) => newPoint(tx, pointAt(d, e, u))), e.p2];
    const k = Math.min(Math.max(keep, 0), pts.length - 2);
    const tpl = entityTemplate(e);
    const pieces: Id[] = [];
    for (let i = 0; i + 1 < pts.length; i++) {
        const p1 = pts[i] ?? 0, p2 = pts[i + 1] ?? 0;
        if (i === k) {
            tx.updateEntity(e.id, { p1, p2 });
            pieces.push(e.id);
        } else pieces.push(tx.addEntity({ ...tpl, type: 'line', p1, p2 } as never));
    }
    disableLengthOf(tx, [e.id]);
    remapPieces(tx, e.id, pieces, true);
    orderPieces(tx, e.id, pieces);
    return pieces;
}

function splitArc(tx: Tx, e: Readonly<Extract<Entity, { type: 'arc' }>>, us: number[], keep: number): Id[] {
    const d = tx.drawing;
    const pts = [e.s, ...us.map((u) => newPoint(tx, pointAt(d, e, u))), e.e];
    const k = Math.min(Math.max(keep, 0), pts.length - 2);
    const tpl = entityTemplate(e);
    const pieces: Id[] = [];
    for (let i = 0; i + 1 < pts.length; i++) {
        const s = pts[i] ?? 0, en = pts[i + 1] ?? 0;
        if (i === k) {
            tx.updateEntity(e.id, { s, e: en });
            pieces.push(e.id);
        } else pieces.push(tx.addEntity({ ...tpl, type: 'arc', c: e.c, s, e: en } as never));
    }
    remapPieces(tx, e.id, pieces, false);
    orderPieces(tx, e.id, pieces);
    return pieces;
}

function splitCircle(tx: Tx, e: Readonly<Extract<Entity, { type: 'circle' }>>, us: number[], keep: number): Id[] {
    if (us.length < 2) throw new Error('A circle is cut at two points at least');
    const d = tx.drawing;
    const pts = us.map((u) => newPoint(tx, pointAt(d, e, u)));
    const k = Math.min(Math.max(keep, 0), pts.length - 1);
    const tpl = entityTemplate(e) as unknown as Record<string, unknown>;
    delete tpl['r'];
    tx.removeEntityRecords([e.id]);
    const pieces: Id[] = [];
    for (let i = 0; i < pts.length; i++) {
        const s = pts[i] ?? 0, en = pts[(i + 1) % pts.length] ?? 0;
        const rec = { ...tpl, type: 'arc', c: e.c, s, e: en } as never;
        pieces.push(i === k ? tx.addEntity(rec, e.id) : tx.addEntity(rec));
    }
    remapPieces(tx, e.id, pieces, false);
    orderPieces(tx, e.id, pieces);
    return pieces;
}

// Polyline: cut vertices are inserted (a cut segment keeps its id for its first part),
// then the vertex chain is split there; segments keep their ids in their pieces.
function splitPoly(tx: Tx, e: Readonly<PolylineEnt>, us: number[], keep: number): Id[] {
    const d = tx.drawing;
    let poly: Readonly<PolylineEnt> = e;
    const cutV: Id[] = [];
    // Insert from the back so the earlier segment indexes stay valid.
    const sorted = [...us].sort((a, b) => b - a);
    for (const [k, u] of sorted.entries()) {
        // The half that belongs to the kept piece keeps the segment's id (and constraints).
        const c = sorted.length - 1 - k, second = e.closed ? keep === c : keep > c;
        const i = Math.min(poly.segs.length - 1, Math.max(0, Math.floor(u)));
        const t = u - i;
        const [va, vb] = segEnds(poly, i);
        const q = pointAt(d, e, u); // On the uncut polyline: a later cut in this segment made it shorter
        if (t <= 1e-9 || dist(q, P(d, va)) <= MIN_LENGTH) {
            cutV.push(va);
            continue;
        }
        if (t >= 1 - 1e-9 || dist(q, P(d, vb)) <= MIN_LENGTH) {
            cutV.push(vb);
            continue;
        }
        cutV.push(insertCut(tx, poly, i, q, second));
        const next = d.entity(e.id);
        if (next?.type !== 'polyline') throw new Error('Polyline ' + e.id + ' lost');
        poly = next;
    }
    const n = poly.v.length;
    const idx = [...new Set(cutV.map((v) => poly.v.indexOf(v)))].filter((i) => i >= 0).sort((a, b) => a - b);
    const chains: { v: Id[]; segs: NewSeg[] }[] = [];
    if (!poly.closed) {
        const bounds = [0, ...idx.filter((i) => i > 0 && i < n - 1), n - 1];
        for (let k = 0; k + 1 < bounds.length; k++) {
            const a = bounds[k] ?? 0, b = bounds[k + 1] ?? 0;
            chains.push({ v: poly.v.slice(a, b + 1), segs: poly.segs.slice(a, b).map((g) => ({ ...g })) });
        }
    } else {
        for (let k = 0; k < idx.length; k++) {
            const a = idx[k] ?? 0;
            const b = idx[(k + 1) % idx.length] ?? 0;
            const len = idx.length === 1 ? n : (b - a + n) % n;
            const v: Id[] = [];
            const segs: NewSeg[] = [];
            for (let j = 0; j <= len; j++) v.push(poly.v[(a + j) % n] ?? 0);
            for (let j = 0; j < len; j++) segs.push({ ...(poly.segs[(a + j) % n] ?? { k: 'line' }) });
            if (idx.length === 1) {
                // Opened at one vertex: the end gets its own point at the same place.
                const p = P(d, v[0] ?? 0);
                v[v.length - 1] = tx.addPoint(p.x, p.y);
            }
            chains.push({ v, segs });
        }
    }
    if (chains.length <= 1 && !poly.closed) return [e.id];
    const tpl = entityTemplate(poly) as unknown as Record<string, unknown>;
    tx.removeEntityRecords([e.id]);
    const k = Math.min(Math.max(keep, 0), chains.length - 1);
    const pieces: Id[] = [];
    chains.forEach((ch, i) => {
        const rec = { ...tpl, type: 'polyline', v: ch.v, segs: ch.segs, closed: false } as never;
        pieces.push(i === k ? tx.addEntity(rec, e.id) : tx.addEntity(rec));
    });
    remapPieces(tx, e.id, pieces, false);
    orderPieces(tx, e.id, pieces);
    return pieces;
}

// New vertex on segment i at q (on the segment): the segment keeps its id for its first
// (or `second`) part; both parts of an arc share its center point.
function insertCut(tx: Tx, e: Readonly<PolylineEnt>, i: number, q: Pt, second: boolean): Id {
    const g = e.segs[i];
    if (!g) throw new Error('Polyline ' + e.id + ' has no segment ' + i);
    const nv = tx.addPoint(q.x, q.y);
    const other: NewSeg = g.k === 'arc' ? { k: 'arc', c: g.c, ccw: g.ccw } : { k: 'line' };
    const v = [...e.v.slice(0, i + 1), nv, ...e.v.slice(i + 1)];
    const segs: NewSeg[] = [...e.segs.slice(0, i).map((s) => ({ ...s })), ...(second ? [other, { ...g }] : [{ ...g }, other]),
        ...e.segs.slice(i + 1).map((s) => ({ ...s }))];
    tx.updateEntity(e.id, { v, segs });
    if (g.k === 'line') disableLengthOf(tx, [g.id]);
    return nv;
}

// ---- remove parts ----

// Cut at the parameters and remove the pieces whose middle point `drop` picks. The first
// piece that stays keeps the id (and so the constraints). Returns the remaining pieces.
export function cutAway(tx: Tx, id: Id, params: readonly number[], drop: (mid: Pt) => boolean): Id[] {
    const d = tx.drawing;
    const e = d.entity(id);
    if (!isCuttable(e)) throw new Error('Entity ' + id + ' cannot be cut');
    const us = cutParams(d, e, params);
    const mids = pieceMids(d, e, us);
    const dropIt = mids.map((u) => drop(pointAt(d, e, u)));
    if (mids.length === 0 || dropIt.every((x) => x)) {
        if (mids.length === 0 && !drop(pointAt(d, e, paramRange(d, e).hi / 2))) return [id];
        tx.removeEntities([id]);
        return [];
    }
    if (dropIt.every((x) => !x)) return splitAt(tx, id, us);
    const keep = dropIt.indexOf(false);
    const pieces = splitAt(tx, id, us, keep);
    const gone = pieces.filter((_, i) => dropIt[i]);
    if (gone.length) tx.removeEntities(gone);
    return pieces.filter((p) => !gone.includes(p));
}

// ---- move an end ----

// Move the start or end of an open entity to p (p on its carrier: line direction, arc
// circle). The end point is moved when only this entity uses it, else the entity gets a
// new point there (it leaves the shared corner). Returns the end point id.
export function moveEnd(tx: Tx, id: Id, atStart: boolean, p: Pt): Id {
    const d = tx.drawing;
    const e = d.entity(id);
    if (!isCuttable(e) || e.type === 'circle') throw new Error('Only lines, arcs and open polylines have ends');
    if (e.locked) throw new Error('Entity ' + id + ' is locked');
    let pid: Id;
    switch (e.type) {
        case 'line': pid = atStart ? e.p1 : e.p2; break;
        case 'arc': pid = atStart ? e.s : e.e; break;
        case 'polyline':
            if (e.closed) throw new Error('A closed polyline has no ends');
            pid = (atStart ? e.v[0] : e.v[e.v.length - 1]) ?? 0;
    }
    const shared = [...d.entities()].some((o) => o.id !== id && entityUses(o, pid));
    if (!shared) {
        measureLengths(tx, e, pid);
        tx.movePoint(pid, p.x, p.y);
    } else {
        const np = tx.addPoint(p.x, p.y);
        switch (e.type) {
            case 'line': tx.updateEntity(id, atStart ? { p1: np } : { p2: np }); break;
            case 'arc': tx.updateEntity(id, atStart ? { s: np } : { e: np }); break;
            case 'polyline': {
                const v = [...e.v];
                v[atStart ? 0 : v.length - 1] = np;
                tx.updateEntity(id, { v, segs: e.segs.map((g) => ({ ...g })) });
            }
        }
        pid = np;
    }
    if (e.type === 'line') disableLengthOf(tx, [id]);
    if (e.type === 'polyline') {
        const seg = e.segs[atStart ? 0 : e.segs.length - 1];
        if (seg) disableLengthOf(tx, [seg.id]);
    }
    return pid;
}

function entityUses(e: Readonly<Entity>, p: Id): boolean {
    switch (e.type) {
        case 'point': return e.p === p;
        case 'line': return e.p1 === p || e.p2 === p;
        case 'arc': return e.c === p || e.s === p || e.e === p;
        case 'circle': return e.c === p;
        case 'polyline': return e.v.includes(p) || e.segs.some((g) => (g.k === 'arc' && g.c === p)
            || (g.k === 'cubic' && (g.h1 === p || g.h2 === p)));
        case 'ellipse':
        case 'ellipseArc':
        case 'spline':
        case 'text':
        case 'partRef':
        case 'image': return entityPointIds(e).includes(p);
    }
}

// Length of an open entity (lines, arcs, polylines) for lengthen.
export function lengthOf(d: Drawing, e: Readonly<CutEnt>): number {
    switch (e.type) {
        case 'line': return dist(P(d, e.p1), P(d, e.p2));
        case 'arc': {
            const g = arcGeom(P(d, e.c), P(d, e.s), P(d, e.e));
            return g.r * g.sweep;
        }
        case 'circle': return TAU * e.r;
        case 'polyline': return e.segs.reduce((s, _, i) => {
            const p = segPart(d, e, i);
            return s + partLength(p);
        }, 0);
    }
}

// Point at distance `by` (mm) beyond the start or end along the end's own direction
// (line: straight on, arc: around its circle). Negative values go back inside.
export function pointBeyond(d: Drawing, e: Readonly<CutEnt>, atStart: boolean, by: number): Pt {
    const part: PathPart | null = e.type === 'line' ? { k: 'seg', a: P(d, e.p1), b: P(d, e.p2) }
        : e.type === 'arc' ? (() => {
            const g = arcGeom(P(d, e.c), P(d, e.s), P(d, e.e));
            return { k: 'arc' as const, c: g.c, r: g.r, a0: g.a0, sweep: g.sweep, rev: false };
        })()
            : e.type === 'polyline' ? segPart(d, e, atStart ? 0 : e.segs.length - 1) : null;
    if (!part) throw new Error('A circle has no ends');
    if (part.k === 'cubic') return noCurve();
    if (part.k === 'seg') {
        const l = dist(part.a, part.b);
        const u = mul(sub(part.b, part.a), 1 / l);
        return atStart ? sub(part.a, mul(u, by)) : add(part.b, mul(u, by));
    }
    // Arc part in path order: the path start is at a0 (or a0+sweep when reversed).
    const da = by / part.r;
    const startAng = part.rev ? part.a0 + part.sweep : part.a0;
    const endAng = part.rev ? part.a0 : part.a0 + part.sweep;
    const dir = part.rev ? -1 : 1; // Path direction in angle
    return atStart ? polar(part.c, part.r, startAng - dir * da) : polar(part.c, part.r, endAng + dir * da);
}

// ---- extend to the next entity (Phase 15) ----

export interface Extension {
    p: Pt; // New end
    by: Id; // Element it meets
    shape: Shape; // The added piece
}

// Where an open entity's start or end meets the next entity when it is drawn on in its
// own direction (a line straight on, an arc around its circle, a polyline by its end
// segment); null when nothing is in the way. `others` are the possible targets.
export function extendTo(d: Drawing, e: Readonly<CutEnt>, atStart: boolean, others: Iterable<Readonly<Entity>>): Extension | null {
    if (paramRange(d, e).closed) return null;
    const p0 = pointBeyond(d, e, atStart, 0), ahead = pointBeyond(d, e, atStart, 1e-3);
    const part: Shape = e.type === 'polyline' ? segPart(d, e, atStart ? 0 : e.segs.length - 1) : entityShape(d, e);
    let ray: Shape;
    let past: (q: Pt) => number; // How far past the end (mm), <= 0 when not ahead
    let ccw = true, room = Infinity;
    if (part.k === 'arc') {
        const c = part.c, r = part.r, a0 = angleTo(c, p0);
        ccw = ccwTurn(c, p0, ahead) > 0;
        room = (TAU - part.sweep) * r;
        ray = { k: 'circle', c, r };
        past = (q) => r * (ccw ? normAngle(angleTo(c, q) - a0) : normAngle(a0 - angleTo(c, q)));
    } else {
        const u = mul(sub(ahead, p0), 1 / dist(ahead, p0));
        ray = { k: 'seg', a: p0, b: add(p0, mul(u, EXTEND_REACH)) };
        past = (q) => dist(p0, q);
    }
    let best: { p: Pt; by: Id } | null = null, bd = room;
    for (const o of others) {
        if (o.id === e.id || o.type === 'point') continue;
        for (const el of elementShapes(d, o)) {
            for (const q of intersect(ray, el.s)) {
                const s = past(q);
                if (s <= POINT_EQ * 10 || s >= bd - POINT_EQ) continue;
                best = { p: q, by: el.id };
                bd = s;
            }
        }
    }
    if (!best) return null;
    if (part.k !== 'arc') return { ...best, shape: { k: 'seg', a: p0, b: best.p } };
    const from = ccw ? p0 : best.p;
    return { ...best, shape: { k: 'arc', c: part.c, r: part.r, a0: normAngle(angleTo(part.c, from)), sweep: bd / part.r } };
}

const EXTEND_REACH = 1e6; // mm

// The piece from an open line's or arc's start / end to x on its carrier.
export function extensionShape(d: Drawing, e: Readonly<CutEnt>, atStart: boolean, x: Pt): Shape {
    const p0 = pointBeyond(d, e, atStart, 0);
    if (e.type !== 'arc') return { k: 'seg', a: p0, b: x };
    const c = P(d, e.c), [s, t] = atStart ? [x, p0] : [p0, x];
    return { k: 'arc', c, r: dist(c, p0), a0: normAngle(angleTo(c, s)), sweep: normAngle(angleTo(c, t) - angleTo(c, s)) };
}

const ccwTurn = (c: Pt, a: Pt, b: Pt): number => (a.x - c.x) * (b.y - c.y) - (a.y - c.y) * (b.x - c.x);

// Shapes of the part of an entity between parameters a and b (null: its start / end).
export function pieceShapes(d: Drawing, e: Readonly<CutEnt>, a: number | null, b: number | null): Shape[] {
    const { hi, closed } = paramRange(d, e);
    const lo = a ?? 0, up = b ?? hi;
    if (a === null && b === null) return [entityShape(d, e)];
    switch (e.type) {
        case 'line': return [{ k: 'seg', a: pointAt(d, e, lo), b: pointAt(d, e, up) }];
        case 'arc': {
            const g = arcGeom(P(d, e.c), P(d, e.s), P(d, e.e));
            return [{ k: 'arc', c: g.c, r: g.r, a0: normAngle(g.a0 + lo), sweep: up - lo }];
        }
        case 'circle': return [{ k: 'arc', c: P(d, e.c), r: e.r, a0: lo, sweep: normAngle(up - lo) }];
        case 'polyline': {
            const runs = closed && lo >= up ? [[lo, hi], [0, up]] as const : [[lo, up]] as const;
            return runs.flatMap(([s, t]) => e.segs.flatMap((_, i): Shape[] => {
                const u = Math.max(s, i) - i, v = Math.min(t, i + 1) - i;
                if (v <= u) return [];
                const p = segPart(d, e, i);
                if (p.k === 'seg') return [{ k: 'seg', a: partAt(p, u), b: partAt(p, v) }];
                if (p.k === 'cubic') return [];
                return [{ ...p, a0: p.a0 + p.sweep * (p.rev ? 1 - v : u), sweep: p.sweep * (v - u) }];
            }));
        }
    }
}

// ---- trim to a point ----

// Point id at p among the end points of entity id (its first / last point), or null.
export function endAt(d: Drawing, id: Id, p: Pt): Id | null {
    const e = d.entity(id);
    if (!e) return null;
    const ends: Id[] = e.type === 'line' ? [e.p1, e.p2] : e.type === 'arc' ? [e.s, e.e]
        : e.type === 'polyline' ? [e.v[0] ?? 0, e.v[e.v.length - 1] ?? 0] : [];
    let best: Id | null = null, bd = Infinity;
    for (const q of ends) {
        const dd = dist(P(d, q), p);
        if (dd < bd) {
            bd = dd;
            best = q;
        }
    }
    return bd <= Math.max(POINT_EQ * 1e3, 1e-6) ? best : null;
}

// Trim or extend an open entity so that it ends at x (on its carrier), keeping the part
// on the side of `keep` (a point on the entity). Returns the id of the end point at x.
export function trimToPoint(tx: Tx, id: Id, x: Pt, keep: Pt): Id {
    const d = tx.drawing;
    const e = d.entity(id);
    if (!isCuttable(e)) throw new Error('Entity ' + id + ' cannot be trimmed');
    if (paramRange(d, e).closed) throw new Error('Pick a line, an arc or an open polyline');
    const ux = paramOf(d, e, x);
    const side = sideOf(d, e, ux);
    if (side.where !== 'in') return moveEnd(tx, id, side.where === 'before', x);
    const uk = paramOf(d, e, keep);
    const keepBefore = uk < ux;
    const left = cutAway(tx, id, [ux], (m) => (paramOf(d, e, m) < ux) !== keepBefore);
    for (const p of left) {
        const q = endAt(d, p, x);
        if (q !== null) return q;
    }
    throw new Error('Nothing to trim here');
}

// Parameter interval around u between the nearest hits (null ends: the entity's ends;
// closed entities wrap). Returns null when a closed entity has fewer than two hits.
export function hitInterval(d: Drawing, e: Readonly<CutEnt>, hits: readonly Hit[], u: number):
{ a: number | null; b: number | null } | null {
    const { hi, closed } = paramRange(d, e);
    const us = hits.map((h) => h.u).filter((x) => closed || (x > 0 && x < hi)).sort((p, q) => p - q);
    if (closed) {
        if (us.length < 2) return null;
        const b = us.find((x) => x > u) ?? us[0] ?? 0;
        const before = us.filter((x) => x < u);
        const a = before.length ? before[before.length - 1] ?? 0 : us[us.length - 1] ?? 0;
        return { a, b };
    }
    const before = us.filter((x) => x < u);
    return { a: before.length ? before[before.length - 1] ?? null : null, b: us.find((x) => x > u) ?? null };
}

// True when parameter u lies inside (a, b) going forward (wrapping on closed entities).
export function inInterval(d: Drawing, e: Readonly<CutEnt>, u: number, a: number | null, b: number | null): boolean {
    const { hi, closed } = paramRange(d, e);
    const lo = a ?? 0, up = b ?? hi;
    if (closed && lo >= up) return u > lo || u < up;
    return u > lo && u < up;
}

// Parameter moved by arc length s (mm) along the entity from u.
export function paramByLength(d: Drawing, e: Readonly<CutEnt>, u: number, s: number): number {
    switch (e.type) {
        case 'line': return u + s / dist(P(d, e.p1), P(d, e.p2));
        case 'arc': return u + s / dist(P(d, e.c), P(d, e.s));
        case 'circle': return u + s / e.r;
        case 'polyline': {
            let i = Math.min(e.segs.length - 1, Math.max(0, Math.floor(u)));
            let t = u - i;
            let left = s;
            for (;;) {
                const part = segPart(d, e, i);
                const L = partLength(part);
                const dt = left / L;
                if (t + dt >= 0 && t + dt <= 1) return i + t + dt;
                if (dt > 0) {
                    left -= (1 - t) * L;
                    i++;
                    t = 0;
                } else {
                    left += t * L;
                    i--;
                    t = 1;
                }
                if (i < 0 || i >= e.segs.length) {
                    if (!e.closed) return Math.min(e.segs.length, Math.max(0, i + t));
                    i = (i + e.segs.length) % e.segs.length;
                }
            }
        }
    }
}
