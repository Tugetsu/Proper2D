// Auto-constraints for entities a draw tool just created (SPEC 7.3): coincident on
// point snap (merged points), point on object, midpoint, horizontal / vertical within
// AUTO_HV_ANGLE. Runs inside the drawing transaction. No DOM.

import { constraintEntityRefs, curveEnds, type NewConstraint } from './constraints';
import type { Drawing, Tx } from './drawing';
import { arcGeom, entityShape } from './entities';
import { dist, distToShape, mid } from './geom';
import { AUTO_COINCIDENT_EQ, AUTO_HV_ANGLE } from './tolerance';
import { entityPointIds, segView, type ArcEnt, type Entity, type Id, type LineEnt, type Pt } from './types';

export interface AutoOptions {
    coincident: boolean;
    on: boolean;
    mid: boolean;
    hv: boolean;
}

// What the polyline tool drew (Phase 16): the new vertices and segments of a polyline, which
// may have been there before (a continued one). They are handled like new entities.
export interface Grown {
    id: Id;
    points: Id[];
    segs: Id[];
}

export const AUTO_DEFAULTS: Readonly<AutoOptions> = { coincident: true, on: true, mid: true, hv: true };

// Points of an entity that can attach to other geometry (ends, centers, the point).
function attachPoints(e: Readonly<Entity>): Id[] {
    return e.type === 'polyline' ? [...e.v] : entityPointIds(e);
}

// End points that may lie on other entities (not centers).
function endPointsOf(e: Readonly<Entity>): Id[] {
    switch (e.type) {
        case 'line': return [e.p1, e.p2];
        case 'arc': return [e.s, e.e];
        case 'point': return [e.p];
        case 'circle': return [];
        case 'polyline': return e.closed ? [] : [e.v[0] ?? 0, e.v[e.v.length - 1] ?? 0];
        case 'ellipse': return [];
        case 'ellipseArc': return [e.s, e.e];
        case 'spline': return e.poles.length ? [e.poles[0] ?? 0, e.poles[e.poles.length - 1] ?? 0] : [];
        case 'text': return [];
        case 'partRef':
        case 'image': return [];
    }
}

// Adds the auto-constraints; returns the ids of constraints it created (merges are not
// constraints). `news` are the new entities.
export function autoConstrain(tx: Tx, news: readonly Id[], o: Readonly<AutoOptions>, grown: readonly Grown[] = []): Id[] {
    const d = tx.drawing;
    const grew = new Map(grown.map((g) => [g.id, { points: new Set(g.points), segs: new Set(g.segs) }]));
    // A construction line between points of other new objects (a slot's center line) belongs to
    // them: it gets nothing of its own.
    const helper = (id: Id): boolean => {
        const e = d.entity(id);
        return e?.construction === true && entityPointIds(e).every((p) => news.some((o) => o !== id && entityPointIds(d.entity(o) ?? e).includes(p) && d.entity(o)?.construction !== true));
    };
    const added = [...new Set([...news, ...grew.keys()])].filter((id) => !helper(id));
    const isNew = (eid: Id, p: Id): boolean => grew.get(eid)?.points.has(p) ?? true;
    const created: Id[] = [];
    const P = (id: Id): Pt => {
        const p = d.point(id);
        if (!p) throw new Error('No point ' + id);
        return p;
    };

    if (o.coincident) {
        for (const eid of added) {
            for (;;) {
                const e = d.entity(eid);
                if (!e) break;
                let merged = false;
                for (const q of attachPoints(e)) {
                    if (!isNew(eid, q)) continue;
                    const own = new Set(entityPointIds(e));
                    const target = findPointNear(tx, P(q), (pid) => !own.has(pid) && pid !== q);
                    if (target === null) continue;
                    try {
                        tx.mergePoints(target, q);
                        merged = true;
                        grew.get(eid)?.points.delete(q);
                    } catch {
                        // Would degenerate an entity: leave the points apart.
                    }
                    break; // Point ids of e changed: start over with the updated entity
                }
                if (!merged) break;
            }
        }
    }

    const usage = (pid: Id): number => {
        let n = 0;
        for (const e of d.entities()) if (entityPointIds(e).includes(pid)) n++;
        return n;
    };

    if (o.on || o.mid) {
        for (const eid of added) {
            const e = d.entity(eid);
            if (!e) continue;
            for (const q of endPointsOf(e)) {
                if (!isNew(eid, q) || usage(q) > 1) continue; // Shared with other geometry already
                const qp = P(q);
                for (const other of d.elements()) {
                    if (d.ownerOf(other.id) === eid || entityPointIds(other).includes(q)) continue;
                    if (other.type === 'point') continue;
                    if (distToShape(qp, entityShape(d, other)) > AUTO_COINCIDENT_EQ) continue;
                    if (other.type === 'line' && dist(qp, mid(P(other.p1), P(other.p2))) <= AUTO_COINCIDENT_EQ) {
                        if (o.mid) created.push(tx.addConstraint({ type: 'mid', p: q, l: other.id }));
                    } else if (o.on) {
                        created.push(tx.addConstraint({ type: 'on', p: q, e: other.id }));
                    }
                }
            }
        }
    }

    if (o.hv) {
        // A polyline whose segments already carry constraints (a shape with its own
        // constraints) gets no auto H/V: they would duplicate or contradict them.
        const constrained = new Set<Id>();
        for (const c of d.constraints()) for (const r of constraintEntityRefs(c)) constrained.add(r);
        for (const eid of added) {
            const e = d.entity(eid);
            const mine = grew.get(eid)?.segs; // Drawn segment by segment: each one by itself
            if (!mine && e?.type === 'polyline' && e.segs.some((g) => constrained.has(g.id))) continue;
            const lines = e?.type === 'line' ? [e] : e?.type === 'polyline'
                ? e.segs.map((_, i) => segView(e, i)).filter((s) => s.type === 'line' && (!mine || (mine.has(s.id) && !constrained.has(s.id)))) : [];
            for (const l of lines) {
                if (l.type !== 'line') continue;
                const a = P(l.p1), b = P(l.p2);
                const ang = Math.abs(Math.atan2(b.y - a.y, b.x - a.x)); // 0..pi
                const offH = Math.min(ang, Math.PI - ang);
                const offV = Math.abs(ang - Math.PI / 2);
                if (offH <= AUTO_HV_ANGLE) created.push(tx.addConstraint({ type: 'hor', l: l.id }));
                else if (offV <= AUTO_HV_ANGLE) created.push(tx.addConstraint({ type: 'ver', l: l.id }));
            }
        }
    }
    return created;
}

// Existing solver point (of any entity) within AUTO_COINCIDENT_EQ of p.
function findPointNear(tx: Tx, p: Pt, ok: (pid: Id) => boolean): Id | null {
    const d = tx.drawing;
    let best: Id | null = null;
    let bd = Infinity;
    for (const e of d.entities()) {
        for (const pid of entityPointIds(e)) {
            if (!ok(pid)) continue;
            const q = d.point(pid);
            if (!q) continue;
            const dd = dist(p, q);
            if (dd <= AUTO_COINCIDENT_EQ && dd < bd) {
                bd = dd;
                best = pid;
            }
        }
    }
    return best;
}

// ---- Auto-constrain command for imported geometry (SPEC 7.3, Phase 12) ----

export interface FindOptions {
    coincident: boolean;
    pointTol: number; // mm: end points this close are merged
    hv: boolean;
    tangent: boolean;
    angleTol: number; // radians: horizontal / vertical, and smooth joints
    equal: boolean;
    radiusTol: number; // mm: radii this close are equal
}

export const FIND_DEFAULTS: Readonly<FindOptions> = {
    coincident: true, pointTol: 0.01, hv: true, tangent: true, angleTol: Math.PI / 180, equal: true, radiusTol: 0.001,
};

export type FoundKind = 'coincident' | 'hor' | 'ver' | 'tan' | 'eq';

export interface Found {
    merges: [Id, Id][]; // [keep, drop] point pairs
    constraints: NewConstraint[];
    marks: { kind: FoundKind; at: Pt }[]; // Preview markers
}

// Lines and arcs of the entities (polylines as their segments).
function curvesOf(d: Drawing, ids: readonly Id[]): (LineEnt | ArcEnt)[] {
    const out: (LineEnt | ArcEnt)[] = [];
    for (const id of ids) {
        const e = d.entity(id);
        if (e?.type === 'line' || e?.type === 'arc') out.push(e);
        else if (e?.type === 'polyline') {
            for (let i = 0; i < e.segs.length; i++) {
                const v = segView(e, i);
                if (v.type === 'line' || v.type === 'arc') out.push(v);
            }
        }
    }
    return out;
}

// Constraints to add to imported geometry, with what they would merge (nothing is changed).
export function findAutoConstraints(d: Drawing, ids: readonly Id[], o: Readonly<FindOptions>): Found {
    const P = (id: Id): Pt => {
        const p = d.point(id);
        if (!p) throw new Error('No point ' + id);
        return p;
    };
    const found: Found = { merges: [], constraints: [], marks: [] };
    // Representative of each point after the merges.
    const parent = new Map<Id, Id>();
    const rep = (p: Id): Id => {
        let r = p;
        for (let q = parent.get(r); q !== undefined; q = parent.get(r)) r = q;
        return r;
    };

    if (o.coincident) {
        // End points and their entities.
        const owners = new Map<Id, Set<Id>>();
        for (const id of ids) {
            const e = d.entity(id);
            if (!e) continue;
            for (const p of entityPointIds(e)) {
                const s = owners.get(p) ?? new Set<Id>();
                s.add(id);
                owners.set(p, s);
            }
        }
        const ends: Id[] = [];
        for (const id of ids) {
            const e = d.entity(id);
            if (!e) continue;
            const pts = e.type === 'polyline' ? (e.closed ? [] : [e.v[0] ?? 0, e.v[e.v.length - 1] ?? 0])
                : e.type === 'point' ? [e.p] : curveEnds(e);
            for (const p of pts) if (!ends.includes(p)) ends.push(p);
        }
        // Pairs within the tolerance (sorted by x), nearest first.
        const sorted = ends.map((id) => ({ id, p: P(id) })).sort((a, b) => a.p.x - b.p.x);
        const pairs: { a: Id; b: Id; dd: number }[] = [];
        for (let i = 0; i < sorted.length; i++) {
            const a = sorted[i];
            if (!a) continue;
            for (let j = i + 1; j < sorted.length; j++) {
                const b = sorted[j];
                if (!b || b.p.x - a.p.x > o.pointTol) break;
                const dd = dist(a.p, b.p);
                if (dd <= o.pointTol) pairs.push({ a: a.id, b: b.id, dd });
            }
        }
        pairs.sort((u, v) => u.dd - v.dd);
        const ents = new Map<Id, Set<Id>>(); // Representative -> entities using its points
        const entsOf = (r: Id): Set<Id> => ents.get(r) ?? new Set(owners.get(r) ?? []);
        for (const { a, b } of pairs) {
            const ra = rep(a), rb = rep(b);
            if (ra === rb) continue;
            const ea = entsOf(ra), eb = entsOf(rb);
            if ([...ea].some((x) => eb.has(x))) continue; // An entity would use one point twice
            const keep = Math.min(ra, rb), drop = Math.max(ra, rb);
            parent.set(drop, keep);
            ents.set(keep, new Set([...ea, ...eb]));
            found.merges.push([keep, drop]);
            found.marks.push({ kind: 'coincident', at: P(keep) });
        }
    }

    const curves = curvesOf(d, ids);
    const has = (pred: (c: Readonly<NewConstraint>) => boolean): boolean => d.constraints().some((c) => !c.disabled && pred(c));

    if (o.hv) {
        const sinTol = Math.sin(o.angleTol);
        for (const l of curves) {
            if (l.type !== 'line') continue;
            if (has((c) => (c.type === 'hor' || c.type === 'ver') && c.l === l.id)) continue;
            const a = P(l.p1), b = P(l.p2);
            const L = dist(a, b);
            if (!(L > 0)) continue;
            const kind = Math.abs(b.y - a.y) / L <= sinTol ? 'hor' : Math.abs(b.x - a.x) / L <= sinTol ? 'ver' : null;
            if (!kind) continue;
            found.constraints.push({ type: kind, l: l.id });
            found.marks.push({ kind, at: mid(a, b) });
        }
    }

    // Unit tangent direction of a line or arc at its end point v (pointing along the curve).
    const dirAt = (e: LineEnt | ArcEnt, v: Id): Pt => {
        if (e.type === 'line') {
            const a = P(rep(e.p1) === v ? e.p1 : e.p2), b = P(rep(e.p1) === v ? e.p2 : e.p1);
            const L = dist(a, b) || 1;
            return { x: (b.x - a.x) / L, y: (b.y - a.y) / L };
        }
        const g = arcGeom(P(e.c), P(e.s), P(e.e));
        const atStart = rep(e.s) === v;
        const ang = atStart ? g.a0 : g.a1;
        const s = atStart ? 1 : -1; // Into the arc: CCW at the start, CW at the end
        return { x: -Math.sin(ang) * s, y: Math.cos(ang) * s };
    };

    if (o.tangent) {
        const byEnd = new Map<Id, (LineEnt | ArcEnt)[]>();
        for (const c of curves) {
            for (const p of curveEnds(c)) {
                const r = rep(p);
                byEnd.set(r, [...(byEnd.get(r) ?? []), c]);
            }
        }
        const sinTol = Math.sin(o.angleTol);
        for (const [v, list] of byEnd) {
            if (list.length !== 2) continue; // Only plain joints of two curves
            const [a, b] = list;
            if (!a || !b || (a.type === 'line' && b.type === 'line')) continue;
            if (has((c) => (c.type === 'tan' || c.type === 'smooth') && ((c.e1 === a.id && c.e2 === b.id) || (c.e1 === b.id && c.e2 === a.id)))) {
                continue;
            }
            const da = dirAt(a, v), db = dirAt(b, v);
            // Smooth when the curves leave the joint in opposite directions.
            const crossAB = da.x * db.y - da.y * db.x, dotAB = da.x * db.x + da.y * db.y;
            if (Math.abs(crossAB) > sinTol || dotAB > 0) continue;
            found.constraints.push({ type: 'tan', e1: a.id, e2: b.id });
            found.marks.push({ kind: 'tan', at: P(v) });
        }
    }

    if (o.equal) {
        const circ: { id: Id; r: number; at: Pt }[] = [];
        for (const id of ids) {
            const e = d.entity(id);
            if (e?.type === 'circle') circ.push({ id, r: e.r, at: P(e.c) });
        }
        for (const c of curves) {
            if (c.type !== 'arc') continue;
            const g = arcGeom(P(c.c), P(c.s), P(c.e));
            circ.push({ id: c.id, r: g.r, at: P(c.c) });
        }
        circ.sort((a, b) => a.r - b.r);
        let i = 0;
        while (i < circ.length) {
            const first = circ[i];
            if (!first) break;
            let j = i + 1;
            while (j < circ.length && (circ[j]?.r ?? Infinity) - first.r <= o.radiusTol) j++;
            for (let k = i + 1; k < j; k++) {
                const other = circ[k];
                if (!other) continue;
                if (has((c) => c.type === 'eq' && ((c.e1 === first.id && c.e2 === other.id) || (c.e1 === other.id && c.e2 === first.id)))) {
                    continue;
                }
                found.constraints.push({ type: 'eq', e1: first.id, e2: other.id });
                found.marks.push({ kind: 'eq', at: other.at });
            }
            i = j;
        }
    }
    return found;
}

// Apply what findAutoConstraints found (inside a transaction). Constraint ids in order.
export function applyFound(tx: Tx, f: Readonly<Found>): Id[] {
    for (const [keep, drop] of f.merges) {
        if (tx.drawing.point(keep) && tx.drawing.point(drop)) tx.mergePoints(keep, drop);
    }
    return f.constraints.map((c) => tx.addConstraint(c));
}
