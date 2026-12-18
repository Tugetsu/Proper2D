// Polyline editing (SPEC 10, ROADMAP Phase 5): close / open, reverse, explode, join,
// node editing, trim, start point, segment type, arcs to lines, simplify. All work on a
// transaction. Constraint rules (DECISIONS 2026-12-12, Phase 5):
// - Segments and vertices that stay keep their ids, so constraints on them stay.
// - Constraints on removed segments or points are removed (as when deleting).
// - A segment that keeps its id but changes its length (split, merge of collinear
//   segments) gets its equal-length and midpoint constraints disabled.
// No DOM.

import { constraintEntityRefs, constraintPointRefs, isDim } from './constraints';
import { closestParam, splitCubic, type Cubic } from './curve';
import { arcGeom, P } from './entities';
import type { NewSeg, Tx } from './drawing';
import { add, angleTo, circleCircle, cross, dist, lineCircle, lineLine, mul, polar, sub } from './geom';
import { fitPath, type FitOptions, type FitPath } from './fit';
import { bulgeArc, polyParts, segPart } from './poly';
import { CONNECT_EQ, MIN_LENGTH, POINT_EQ } from './tolerance';
import { segEnds, type Entity, type Id, type PolylineEnt, type PolySeg, type Pt } from './types';

export function polyOf(tx: Tx, id: Id): Readonly<PolylineEnt> {
    const e = tx.drawing.entity(id);
    if (e?.type !== 'polyline') throw new Error('Entity ' + id + ' is not a polyline');
    if (e.locked) throw new Error('Polyline ' + id + ' is locked');
    return e;
}

const keepSeg = (g: PolySeg): NewSeg => ({ ...g });
const flipSeg = (g: PolySeg): NewSeg => (g.k === 'arc' ? { ...g, ccw: !g.ccw } : g.k === 'cubic' ? { ...g, h1: g.h2, h2: g.h1 } : { ...g });

function rebuild(tx: Tx, e: Readonly<PolylineEnt>, v: Id[], segs: NewSeg[], closed: boolean): void {
    if (v.length < 2) throw new Error('A polyline needs at least 2 vertices');
    if (closed && v.length === 2 && segs.every((g) => g.k === 'line')) {
        throw new Error('A closed polyline needs at least 3 vertices');
    }
    tx.updateEntity(e.id, { v, segs, closed });
}

// Length-dependent constraints on segments whose length changed are disabled.
function disableLengthCons(tx: Tx, segIds: readonly Id[]): Id[] {
    const off: Id[] = [];
    const ids = new Set(segIds);
    for (const c of tx.drawing.constraints()) {
        if (c.disabled) continue;
        const hit = (c.type === 'eq' && (ids.has(c.e1) || ids.has(c.e2))) || (c.type === 'mid' && ids.has(c.l));
        if (hit) {
            tx.updateConstraint(c.id, { disabled: true });
            off.push(c.id);
        }
    }
    return off;
}

// ---- close / open / reverse / start point ----

// Close (OE): a closing line segment from the last vertex to the first; when both
// coincide, they become one vertex. Open (OJ): the closing segment is removed.
export function setClosed(tx: Tx, id: Id, closed: boolean): void {
    const e = polyOf(tx, id);
    if (e.closed === closed) return;
    const d = tx.drawing;
    if (!closed) {
        rebuild(tx, e, [...e.v], e.segs.slice(0, -1).map(keepSeg), false);
        return;
    }
    const first = e.v[0] ?? 0, last = e.v[e.v.length - 1] ?? 0;
    if (e.v.length > 2 && dist(P(d, first), P(d, last)) <= CONNECT_EQ) {
        tx.mergePoints(first, last);
        const now = polyOf(tx, id);
        rebuild(tx, now, now.v.slice(0, -1), now.segs.map(keepSeg), true);
        return;
    }
    rebuild(tx, e, [...e.v], [...e.segs.map(keepSeg), { k: 'line' }], true);
}

// Reverse (RV): same shape, opposite direction. Segment ids stay; an angle dimension
// on a reversed line and a line outside the polyline turns by 180 degrees.
export function reversePoly(tx: Tx, id: Id): void {
    const e = polyOf(tx, id);
    const n = e.segs.length;
    const v = e.closed ? [e.v[0] ?? 0, ...e.v.slice(1).reverse()] : [...e.v].reverse();
    const segs: NewSeg[] = [];
    for (let j = 0; j < n; j++) segs.push(flipSeg(e.segs[n - 1 - j] ?? never()));
    rebuild(tx, e, v, segs, e.closed);
    const own = new Set(e.segs.map((g) => g.id));
    for (const c of tx.drawing.constraints()) {
        if (c.type === 'angx' ? !own.has(c.l) : c.type !== 'ang' || own.has(c.l1) === own.has(c.l2)) continue;
        if (!isDim(c)) continue;
        const plain = /^\s*[-+]?(\d+\.?\d*|\.\d+)\s*$/.test(c.expr);
        let expr: string;
        if (plain) {
            let a = Number(c.expr) + 180;
            if (a > 180) a -= 360;
            expr = String(Number(a.toPrecision(12)));
        } else {
            expr = '(' + c.expr + ') + 180';
        }
        tx.updateConstraint(c.id, { expr });
    }
}

// Relocate start point (OR) of a closed polyline to one of its vertices.
export function setStart(tx: Tx, id: Id, vertex: Id): void {
    const e = polyOf(tx, id);
    if (!e.closed) throw new Error('The start point can only be moved on a closed polyline');
    const k = e.v.indexOf(vertex);
    if (k < 0) throw new Error('Point ' + vertex + ' is not a vertex of polyline ' + id);
    if (k === 0) return;
    rebuild(tx, e, [...e.v.slice(k), ...e.v.slice(0, k)], [...e.segs.slice(k), ...e.segs.slice(0, k)].map(keepSeg),
        true);
}

// ---- explode / join ----

// Explode (XP): each segment becomes a line or arc with the segment's id, so the
// constraints on segments now refer to the new entities. Returns the new entity ids.
export function explodePolylines(tx: Tx, ids: Iterable<Id>): Id[] {
    const d = tx.drawing;
    const out: Id[] = [];
    for (const id of ids) {
        const e = polyOf(tx, id);
        const group = d.parentGroup(id);
        const fixes = d.constraints().filter((c) => c.type === 'fixent' && c.e === id);
        const parts = e.segs.map((g, i) => {
            const v = segPart(d, e, i);
            const [a, b] = segEnds(e, i);
            return { g, a, b, v };
        });
        tx.removeEntityRecords([id]);
        const attrs = {
            layer: e.layer, color: e.color, linetype: e.linetype, lineweight: e.lineweight, ltscale: e.ltscale,
            construction: e.construction,
            locked: e.locked,
        };
        const made: Id[] = [];
        for (const { g, a, b } of parts) {
            if (g.k === 'line') made.push(tx.addEntity({ ...attrs, type: 'line', p1: a, p2: b }, g.id));
            else if (g.k === 'cubic') {
                made.push(tx.addEntity({
                    ...attrs, type: 'spline', degree: 3, poles: [a, g.h1, g.h2, b], knots: [0, 0, 0, 0, 1, 1, 1, 1],
                    weights: [1, 1, 1, 1], fit: null,
                }, g.id));
            } else made.push(tx.addEntity({ ...attrs, type: 'arc', c: g.c, s: g.ccw ? a : b, e: g.ccw ? b : a }, g.id));
        }
        // Fix entity on the polyline: each new entity is fixed.
        for (const f of fixes) {
            tx.replaceConstraint(f.id, { type: 'fixent', e: made[0] ?? 0 });
            for (const m of made.slice(1)) tx.addConstraint({ type: 'fixent', e: m });
        }
        if (group !== null) {
            const grp = d.group(group);
            if (grp) tx.updateGroup(group, { members: [...grp.members, ...made] });
        }
        out.push(...made);
    }
    return out;
}

export interface JoinReport {
    polylines: Id[]; // New polylines
    unjoined: Id[]; // Selected entities not connected to any other
    branches: number; // Points where more than two ends meet (chains stop there)
    skipped: Id[]; // Entities that cannot be joined (circles, points, closed polylines)
}

interface Piece {
    id: Id;
    ent: Readonly<Entity>;
    v: Id[]; // Vertex ids in the piece's own direction
    segs: PolySeg[];
}

function pieceOf(e: Readonly<Entity>): Piece | null {
    switch (e.type) {
        case 'line': return { id: e.id, ent: e, v: [e.p1, e.p2], segs: [{ id: e.id, k: 'line' }] };
        case 'arc': return { id: e.id, ent: e, v: [e.s, e.e], segs: [{ id: e.id, k: 'arc', c: e.c, ccw: true }] };
        case 'polyline': return e.closed ? null : { id: e.id, ent: e, v: [...e.v],
            segs: e.segs.map((g) => ({ ...g })) };
        default: return null;
    }
}

const startOf = (p: Piece): Id => p.v[0] ?? 0;
const endOf = (p: Piece): Id => p.v[p.v.length - 1] ?? 0;

// Join / weld (OC): connected lines, arcs and open polylines become one polyline per
// chain (ends within `tol`, default CONNECT_EQ, are merged first). Chains stop at branch points.
export function joinEntities(tx: Tx, ids: Iterable<Id>, tol: number = CONNECT_EQ): JoinReport {
    const d = tx.drawing;
    const rep: JoinReport = { polylines: [], unjoined: [], branches: 0, skipped: [] };
    const sel: Id[] = [];
    for (const id of ids) {
        const e = d.entity(id);
        if (!e) continue;
        if (e.locked || !pieceOf(e)) rep.skipped.push(id);
        else sel.push(id);
    }
    // Merge coincident ends of different pieces.
    const ends = (): Id[] => sel.flatMap((id) => {
        const p = pieceOf(d.entity(id) ?? never());
        return p ? [startOf(p), endOf(p)] : [];
    });
    for (let pass = 0; pass < 2; pass++) {
        const list = [...new Set(ends())];
        for (let i = 0; i < list.length; i++) {
            for (let j = i + 1; j < list.length; j++) {
                const a = list[i] ?? 0, b = list[j] ?? 0;
                if (!d.point(a) || !d.point(b) || dist(P(d, a), P(d, b)) > tol) continue;
                try {
                    tx.mergePoints(a, b);
                } catch {
                    // Would make an entity use one point twice (a zero length piece): keep apart.
                }
            }
        }
    }
    const pieces = sel.map((id) => pieceOf(d.entity(id) ?? never()) ?? never());
    const at = new Map<Id, Piece[]>();
    for (const p of pieces) {
        for (const q of new Set([startOf(p), endOf(p)])) {
            const l = at.get(q);
            if (l) l.push(p); else at.set(q, [p]);
        }
    }
    const branch = new Set([...at].filter(([, l]) => l.length > 2).map(([pid]) => pid));
    rep.branches = branch.size;
    const used = new Set<Id>();
    const next = (pt: Id, from: Piece): Piece | null => {
        if (branch.has(pt)) return null;
        return (at.get(pt) ?? []).find((q) => q !== from && !used.has(q.id)) ?? null;
    };
    const chains: { p: Piece; rev: boolean }[][] = [];
    const walk = (start: Piece, rev: boolean): void => {
        const chain = [{ p: start, rev }];
        used.add(start.id);
        let cur = start, curRev = rev;
        for (;;) {
            const tip = curRev ? startOf(cur) : endOf(cur);
            const n = next(tip, cur);
            if (!n) break;
            const nRev = endOf(n) === tip;
            chain.push({ p: n, rev: nRev });
            used.add(n.id);
            cur = n;
            curRev = nRev;
        }
        chains.push(chain);
    };
    // Open chains start at a free end (or a branch point); what remains are loops.
    for (const p of pieces) {
        if (used.has(p.id)) continue;
        const sFree = branch.has(startOf(p)) || (at.get(startOf(p)) ?? []).length === 1;
        const eFree = branch.has(endOf(p)) || (at.get(endOf(p)) ?? []).length === 1;
        if (sFree) walk(p, false);
        else if (eFree) walk(p, true);
    }
    for (const p of pieces) if (!used.has(p.id)) walk(p, false);
    for (const chain of chains) {
        if (chain.length < 2) {
            rep.unjoined.push(chain[0]?.p.id ?? 0);
            continue;
        }
        const v: Id[] = [];
        const segs: NewSeg[] = [];
        for (const { p, rev } of chain) {
            const pv = rev ? [...p.v].reverse() : p.v;
            const ps = rev ? [...p.segs].reverse().map(flipSeg) : p.segs.map(keepSeg);
            if (v.length === 0) v.push(...pv); else v.push(...pv.slice(1));
            segs.push(...ps);
        }
        let closed = false;
        if (v.length > 2 && v[0] === v[v.length - 1]) {
            v.pop();
            closed = true;
        }
        if (closed && v.length === 2 && segs.every((g) => g.k === 'line')) {
            rep.unjoined.push(...chain.map((c) => c.p.id));
            continue;
        }
        const first = chain[0]?.p.ent ?? never();
        const oldIds = chain.map((c) => c.p.id);
        const fixes = d.constraints().filter((c) => c.type === 'fixent' && chain.some((x) => x.p.ent.type === 'polyline'
            && x.p.id === c.e));
        tx.removeEntityRecords(oldIds);
        const pid = tx.addEntity({
            type: 'polyline', v, segs, closed, layer: first.layer, color: first.color, linetype: first.linetype,
            lineweight: first.lineweight, ltscale: first.ltscale, construction: first.construction,
        });
        for (const f of fixes) tx.replaceConstraint(f.id, { type: 'fixent', e: pid });
        rep.polylines.push(pid);
    }
    return rep;
}

// ---- nodes ----

// Insert node (OA) on segment i at the point nearest to p. Returns the new vertex.
export function insertNode(tx: Tx, id: Id, i: number, p: Pt): Id {
    const e = polyOf(tx, id);
    const d = tx.drawing;
    const g = e.segs[i];
    if (!g) throw new Error('Polyline ' + id + ' has no segment ' + (i + 1));
    const part = segPart(d, e, i);
    let q: Pt;
    let halves: [Cubic, Cubic] | null = null;
    if (part.k === 'seg') {
        const ab = sub(part.b, part.a);
        const l2 = ab.x * ab.x + ab.y * ab.y;
        const t = l2 > 0 ? ((p.x - part.a.x) * ab.x + (p.y - part.a.y) * ab.y) / l2 : 0;
        q = add(part.a, mul(ab, Math.min(1, Math.max(0, t))));
    } else if (part.k === 'cubic') {
        halves = splitCubic(part, closestParam(part, p)); // Same curve, two Bezier pieces
        q = halves[0].p3;
    } else {
        const ang = angleTo(part.c, p);
        q = polar(part.c, part.r, ang);
    }
    const [a, b] = segEnds(e, i);
    if (dist(q, P(d, a)) <= MIN_LENGTH || dist(q, P(d,
        b)) <= MIN_LENGTH) throw new Error('The new node is on a vertex');
    const nv = tx.addPoint(q.x, q.y);
    let second: NewSeg = { k: 'line' };
    let first: NewSeg = keepSeg(g);
    if (g.k === 'arc') {
        const c = P(d, g.c);
        second = { k: 'arc', c: tx.addPoint(c.x, c.y), ccw: g.ccw };
    } else if (g.k === 'cubic' && halves) {
        const [h, k] = halves;
        tx.movePoint(g.h1, h.p1.x, h.p1.y);
        tx.movePoint(g.h2, h.p2.x, h.p2.y);
        first = { ...g };
        second = { k: 'cubic', h1: tx.addPoint(k.p1.x, k.p1.y), h2: tx.addPoint(k.p2.x, k.p2.y) };
    }
    const v = [...e.v.slice(0, i + 1), nv, ...e.v.slice(i + 1)];
    const segs = [...e.segs.slice(0, i).map(keepSeg), first, second, ...e.segs.slice(i + 1).map(keepSeg)];
    rebuild(tx, e, v, segs, e.closed);
    if (g.k === 'line') disableLengthCons(tx, [g.id]);
    return nv;
}

// Append node (OP) to the start or the end of an open polyline (line segment).
export function appendNode(tx: Tx, id: Id, p: Pt, atStart: boolean): Id {
    const e = polyOf(tx, id);
    if (e.closed) throw new Error('Nodes can only be appended to an open polyline');
    const d = tx.drawing;
    const endPt = P(d, (atStart ? e.v[0] : e.v[e.v.length - 1]) ?? 0);
    if (dist(endPt, p) <= MIN_LENGTH) throw new Error('The new node is on the end vertex');
    const nv = tx.addPoint(p.x, p.y);
    if (atStart) rebuild(tx, e, [nv, ...e.v], [{ k: 'line' }, ...e.segs.map(keepSeg)], false);
    else rebuild(tx, e, [...e.v, nv], [...e.segs.map(keepSeg), { k: 'line' }], false);
    return nv;
}

// Continue an open polyline with a drawn path (Phase 16): pts[0] is its end (or its start:
// then it is turned around first), bulges[i] the segment from pts[i] to the next point. A
// path that comes back to the other end closes it, as `close` does with a line. Returns the
// new vertices and segments in drawn order, and the segment before them.
export function appendPath(tx: Tx, id: Id, pts: readonly Pt[], bulges: readonly number[], atStart: boolean, close: boolean):
    { points: Id[]; segs: Id[]; before: Id } {
    if (polyOf(tx, id).closed) throw new Error('A closed polyline has no ends');
    if (atStart) reversePoly(tx, id);
    const e = polyOf(tx, id), d = tx.drawing, first = P(d, e.v[0] ?? 0);
    const points: Id[] = [], segs: NewSeg[] = [];
    let from: Pt = P(d, e.v.at(-1) ?? 0), closed = false;
    const seg = (to: Pt, bulge: number): void => {
        const arc = bulge === 0 ? null : bulgeArc(from, to, bulge);
        segs.push(arc ? { k: 'arc', c: tx.addPoint(arc.c.x, arc.c.y), ccw: arc.ccw } : { k: 'line' });
        from = to;
    };
    for (let i = 1; i < pts.length; i++) {
        const p = pts[i];
        if (!p || dist(from, p) < MIN_LENGTH) continue;
        if (i === pts.length - 1 && dist(p, first) < MIN_LENGTH) {
            seg(first, bulges[i - 1] ?? 0);
            closed = true;
            break;
        }
        seg(p, bulges[i - 1] ?? 0);
        points.push(tx.addPoint(p.x, p.y));
    }
    if (close && !closed) {
        seg(first, 0);
        closed = true;
    }
    if (segs.length === 0) throw new Error('The polyline gets no new segment');
    const n = e.segs.length;
    rebuild(tx, e, [...e.v, ...points], [...e.segs.map(keepSeg), ...segs], closed);
    const now = polyOf(tx, id);
    return { points, segs: now.segs.slice(n).map((g) => g.id), before: now.segs[n - 1]?.id ?? 0 };
}

// Delete node (OD). Its two segments become one line segment (a new segment).
export function deleteNode(tx: Tx, id: Id, vertex: Id): void {
    const e = polyOf(tx, id);
    const k = e.v.indexOf(vertex);
    if (k < 0) throw new Error('Point ' + vertex + ' is not a vertex of polyline ' + id);
    const n = e.v.length;
    if (!e.closed && (k === 0 || k === n - 1)) {
        if (n <= 2) throw new Error('A polyline needs at least 2 vertices');
        if (k === 0) rebuild(tx, e, e.v.slice(1), e.segs.slice(1).map(keepSeg), false);
        else rebuild(tx, e, e.v.slice(0, -1), e.segs.slice(0, -1).map(keepSeg), false);
        return;
    }
    if (e.closed && n <= 3) throw new Error('A closed polyline needs at least 3 vertices');
    if (!e.closed) {
        const v = [...e.v.slice(0, k), ...e.v.slice(k + 1)];
        const segs = [...e.segs.slice(0, k - 1).map(keepSeg), { k: 'line' } as NewSeg,
            ...e.segs.slice(k + 1).map(keepSeg)];
        rebuild(tx, e, v, segs, false);
        return;
    }
    // Closed: rotate so the vertex is not the first, then as open.
    const r = k === 0 ? 1 : 0;
    const v0 = [...e.v.slice(r), ...e.v.slice(0, r)];
    const s0 = [...e.segs.slice(r), ...e.segs.slice(0, r)];
    const kk = v0.indexOf(vertex);
    const v = [...v0.slice(0, kk), ...v0.slice(kk + 1)];
    const segs = [...s0.slice(0, kk - 1).map(keepSeg), { k: 'line' } as NewSeg, ...s0.slice(kk + 1).map(keepSeg)];
    rebuild(tx, e, v, segs, true);
}

// Remove the nodes between two vertices (OB), going forward from `from` to `to`; the
// part between becomes one line segment.
export function deleteBetween(tx: Tx, id: Id, from: Id, to: Id): number {
    const e = polyOf(tx, id);
    let a = e.v.indexOf(from), b = e.v.indexOf(to);
    if (a < 0 || b < 0) throw new Error('Both points must be vertices of polyline ' + id);
    if (a === b) throw new Error('Pick two different vertices');
    const n = e.v.length;
    if (!e.closed && a > b) [a, b] = [b, a];
    const between = e.closed ? (b - a + n) % n - 1 : b - a - 1;
    if (between <= 0) return 0;
    // Rotate a closed polyline so that `a` is first; then remove a+1..b-1.
    const v0 = e.closed ? [...e.v.slice(a), ...e.v.slice(0, a)] : [...e.v];
    const s0 = e.closed ? [...e.segs.slice(a), ...e.segs.slice(0, a)] : [...e.segs];
    const aa = e.closed ? 0 : a, bb = e.closed ? between + 1 : b;
    const v = [...v0.slice(0, aa + 1), ...v0.slice(bb)];
    const segs = [...s0.slice(0, aa).map(keepSeg), { k: 'line' } as NewSeg, ...s0.slice(bb).map(keepSeg)];
    rebuild(tx, e, v, segs, e.closed);
    return between;
}

// Trim segments (OT): segments i and j (j after i) are trimmed or extended to their
// intersection; the segments between them are removed.
export function trimSegments(tx: Tx, id: Id, i: number, j: number): void {
    const e = polyOf(tx, id);
    const d = tx.drawing;
    const n = e.segs.length;
    if (i === j || i < 0 || j < 0 || i >= n || j >= n) throw new Error('Pick two different segments');
    if (!e.closed && i > j) [i, j] = [j, i];
    const pa = segPart(d, e, i), pb = segPart(d, e, j);
    const near = P(d, e.v[(i + 1) % e.v.length] ?? 0);
    let cands: Pt[] = [];
    if (pa.k === 'seg' && pb.k === 'seg') {
        const r = lineLine(pa.a, pa.b, pb.a, pb.b);
        if (r) cands = [r.p];
    } else if (pa.k === 'seg' && pb.k === 'arc') {
        cands = lineCircle(pa.a, pa.b, pb.c, pb.r).map((h) => h.p);
    } else if (pa.k === 'arc' && pb.k === 'seg') {
        cands = lineCircle(pb.a, pb.b, pa.c, pa.r).map((h) => h.p);
    } else if (pa.k === 'arc' && pb.k === 'arc') {
        cands = circleCircle(pa.c, pa.r, pb.c, pb.r);
    }
    if (cands.length === 0) throw new Error('The segments do not intersect');
    const x = cands.reduce((m, q) => (dist(q, near) < dist(m, near) ? q : m));
    const between = e.closed ? (j - i + n) % n - 1 : j - i - 1;
    // Keep vertex i+1 (moved to the intersection), remove vertices i+2 .. j.
    const keep = e.v[(i + 1) % e.v.length] ?? 0;
    tx.movePoint(keep, x.x, x.y);
    if (between === 0) return;
    const v0 = e.closed ? [...e.v.slice(i), ...e.v.slice(0, i)] : [...e.v];
    const s0 = e.closed ? [...e.segs.slice(i), ...e.segs.slice(0, i)] : [...e.segs];
    const ii = e.closed ? 0 : i, jj = e.closed ? between + 1 : j;
    const v = [...v0.slice(0, ii + 2), ...v0.slice(jj + 1)];
    const segs = [...s0.slice(0, ii + 1).map(keepSeg), ...s0.slice(jj).map(keepSeg)];
    rebuild(tx, e, v, segs, e.closed);
    // Polyline geometry for the trimmed segments changed length.
    disableLengthCons(tx, [e.segs[i]?.id ?? 0, e.segs[j]?.id ?? 0]);
}

// ---- segment type ----

// Change segment type (OX): a line becomes an arc of the given sweep (radians, > 0
// bulges to the left of the direction), an arc becomes a line. The segment is new.
export function toggleSegType(tx: Tx, id: Id, i: number, sweep: number): void {
    const e = polyOf(tx, id);
    const d = tx.drawing;
    const g = e.segs[i];
    if (!g) throw new Error('Polyline ' + id + ' has no segment ' + (i + 1));
    let seg: NewSeg;
    if (g.k === 'arc') {
        seg = { k: 'line' };
    } else {
        if (!(Math.abs(sweep) > 0 && Math.abs(sweep) < 2 * Math.PI)) {
            throw new Error('Sweep must be between 0 and 360 degrees');
        }
        const [a, b] = segEnds(e, i);
        const arc = bulgeArc(P(d, a), P(d, b), Math.tan(sweep / 4));
        seg = { k: 'arc', c: tx.addPoint(arc.c.x, arc.c.y), ccw: arc.ccw };
    }
    rebuild(tx, e, [...e.v], e.segs.map((s, k) => (k === i ? seg : keepSeg(s))), e.closed);
}

// Arc segments to line segments: each arc becomes `n` line segments.
export function arcsToLines(tx: Tx, id: Id, n: number): number {
    const e = polyOf(tx, id);
    const d = tx.drawing;
    if (!Number.isInteger(n) || n < 1) throw new Error('The number of line segments must be a whole number >= 1');
    const v: Id[] = [];
    const segs: NewSeg[] = [];
    let count = 0;
    e.segs.forEach((g, i) => {
        const [a] = segEnds(e, i);
        v.push(a);
        if (g.k === 'line') {
            segs.push(keepSeg(g));
            return;
        }
        count++;
        const part = segPart(d, e, i);
        if (part.k !== 'arc') return;
        for (let k = 1; k < n; k++) {
            const t = k / n;
            const ang = part.rev ? part.a0 + part.sweep * (1 - t) : part.a0 + part.sweep * t;
            const q = polar(part.c, part.r, ang);
            v.push(tx.addPoint(q.x, q.y));
        }
        for (let k = 0; k < n; k++) segs.push({ k: 'line' });
    });
    if (!e.closed) v.push(e.v[e.v.length - 1] ?? 0);
    rebuild(tx, e, v, segs, e.closed);
    return count;
}

// Simplify (OS): consecutive collinear line segments and arc segments on the same circle
// (same direction) are merged; zero-length segments are removed. Returns the number of
// removed vertices.
export function simplifyPoly(tx: Tx, id: Id, tol: number): number {
    const d = tx.drawing;
    let removed = 0;
    const changed: Id[] = [];
    for (let guard = 0; guard < 10000; guard++) {
        const e = polyOf(tx, id);
        const n = e.v.length;
        if (n <= (e.closed ? 3 : 2)) break;
        let done = false;
        for (let k = 0; k < n && !done; k++) {
            if (!e.closed && (k === 0 || k === n - 1)) continue;
            const before = (k - 1 + e.segs.length) % e.segs.length, after = k % e.segs.length;
            const g1 = e.segs[before], g2 = e.segs[after];
            if (!g1 || !g2) continue;
            const pk = P(d, e.v[k] ?? 0);
            const prev = P(d, e.v[(k - 1 + n) % n] ?? 0), nxt = P(d, e.v[(k + 1) % n] ?? 0);
            let merge: NewSeg | null = null;
            if (dist(pk, prev) <= tol && g1.k === 'line') {
                merge = keepSeg(g2); // Zero-length segment before the vertex
            } else if (g1.k === 'line' && g2.k === 'line') {
                const l = dist(prev, nxt);
                const off = l > 0 ? Math.abs(cross(sub(nxt, prev), sub(pk, prev))) / l : dist(pk, prev);
                const forward = (pk.x - prev.x) * (nxt.x - pk.x) + (pk.y - prev.y) * (nxt.y - pk.y) > 0;
                if (off <= tol && forward) merge = keepSeg(g1);
            } else if (g1.k === 'arc' && g2.k === 'arc' && g1.ccw === g2.ccw) {
                const c1 = P(d, g1.c), c2 = P(d, g2.c);
                const r1 = arcGeom(c1, prev, pk).r, r2 = arcGeom(c2, pk, nxt).r;
                if (dist(c1, c2) <= tol && Math.abs(r1 - r2) <= tol) merge = keepSeg(g1);
            }
            if (!merge) continue;
            const v = e.v.filter((_, x) => x !== k);
            const out: NewSeg[] = [];
            for (let x = 0; x < e.segs.length; x++) {
                if (x === after) continue;
                out.push(x === before ? merge : keepSeg(e.segs[x] ?? never()));
            }
            rebuild(tx, e, v, out, e.closed); // Closed, k = 0: the merged segment is the last one
            if (merge.id !== undefined) changed.push(merge.id);
            removed++;
            done = true;
        }
        if (!done) break;
    }
    disableLengthCons(tx, changed);
    return removed;
}

// ---- simplify with an allowance (owner 2026-12-18) ----

// The new path of a polyline (nothing changes).
export function fitPolylinePath(d: Tx['drawing'], e: Readonly<PolylineEnt>, o: Readonly<FitOptions>): FitPath {
    return fitPath(polyParts(d, e), e.closed, o);
}

// Constraints that use the polyline, its segments or its vertices (they go when it is fitted again).
export function polylineConstraints(d: Tx['drawing'], e: Readonly<PolylineEnt>): Id[] {
    const own = new Set<Id>([e.id, ...e.segs.map((g) => g.id), ...e.v]);
    return d.constraints().filter((c) => constraintEntityRefs(c).some((x) => own.has(x)) || constraintPointRefs(c).some((x) => own.has(x)))
        .map((c) => c.id);
}

// The polyline (or, keep = true, a new one beside it) becomes the fitted path. Returns its id.
export function applyFit(tx: Tx, id: Id, f: Readonly<FitPath>, keep: boolean): Id {
    const e = keep ? tx.drawing.entity(id) : polyOf(tx, id);
    if (e?.type !== 'polyline') throw new Error('Entity ' + id + ' is not a polyline');
    if (f.pieces.length === 0) throw new Error('Polyline ' + id + ': nothing to fit');
    const v: Id[] = [tx.addPoint(f.start.x, f.start.y)], segs: NewSeg[] = [];
    f.pieces.forEach((q, i) => {
        if (!(f.closed && i === f.pieces.length - 1)) v.push(tx.addPoint(q.b.x, q.b.y)); // Closed: the last ends at the start
        if (q.k === 'line') segs.push({ k: 'line' });
        else if (q.k === 'arc') segs.push({ k: 'arc', c: tx.addPoint(q.c.x, q.c.y), ccw: q.ccw });
        else segs.push({ k: 'cubic', h1: tx.addPoint(q.h1.x, q.h1.y), h2: tx.addPoint(q.h2.x, q.h2.y) });
    });
    if (f.closed && v.length < 3 && segs.every((g) => g.k === 'line')) throw new Error('Polyline ' + id + ': too few segments left');
    if (!keep) {
        rebuild(tx, e, v, segs, f.closed);
        return id;
    }
    return tx.addEntity({ type: 'polyline', v, segs, closed: f.closed, layer: e.layer, color: e.color, linetype: e.linetype,
        lineweight: e.lineweight, ltscale: e.ltscale, construction: e.construction });
}

// Polyline vertex positions closer than POINT_EQ (for tools that refuse degenerate input).
export function tooClose(a: Pt, b: Pt): boolean {
    return dist(a, b) <= POINT_EQ;
}

function never(): never { throw new Error('Polyline data missing'); }
