// What is connected to objects and what crosses them (Phase 16: Tab expands the selection,
// a double-click selects everything connected). No DOM.

import type { Drawing } from './drawing';
import { entityShape, P } from './entities';
import { dist, distToShape, intersect, shapeBox } from './geom';
import { drawingIndex, itemsNear } from './spatial';
import { CONNECT_EQ } from './tolerance';
import { entityPointIds, type Entity, type Id, type Pt } from './types';

const CURVES = new Set(['point', 'line', 'arc', 'circle', 'ellipse', 'ellipseArc', 'spline', 'polyline']);

const isCurve = (e: Readonly<Entity> | undefined): e is Readonly<Entity> => e !== undefined && CURVES.has(e.type);

// The free ends of a curve (a closed one has none).
export function openEnds(e: Readonly<Entity>): Id[] {
    switch (e.type) {
        case 'point': return [e.p];
        case 'line': return [e.p1, e.p2];
        case 'arc':
        case 'ellipseArc': return [e.s, e.e];
        case 'spline': return [e.poles[0] ?? 0, e.poles.at(-1) ?? 0];
        case 'polyline': return e.closed ? [] : [e.v[0] ?? 0, e.v.at(-1) ?? 0];
        default: return [];
    }
}

// Curves whose boxes come near the box of `e`.
function near(d: Drawing, e: Readonly<Entity>, ok: (id: Id) => boolean): Readonly<Entity>[] {
    const b = shapeBox(entityShape(d, e)), m = CONNECT_EQ;
    return drawingIndex(d, 'entities').query({ minX: b.minX - m, minY: b.minY - m, maxX: b.maxX + m, maxY: b.maxY + m })
        .filter((id) => id !== e.id && ok(id)).map((id) => d.entity(id)).filter(isCurve);
}

// The open polyline that ends at p (the one drawn last), or null.
export function openPolylineAt(d: Drawing, p: Pt, ok: (id: Id) => boolean): { id: Id; atStart: boolean } | null {
    let out: { id: Id; atStart: boolean } | null = null;
    for (const id of itemsNear(d, 'entities', p.x, p.y, CONNECT_EQ)) {
        const e = d.entity(id);
        if (e?.type !== 'polyline' || e.closed || e.locked || !ok(id)) continue;
        const at = (v: Id | undefined): boolean => v !== undefined && dist(P(d, v), p) <= CONNECT_EQ;
        if (at(e.v.at(-1))) out = { id, atStart: false };
        else if (at(e.v[0])) out = { id, atStart: true };
    }
    return out;
}

// Free ends within r of p: ends of open curves where nothing else is connected.
export function openEndsNear(d: Drawing, p: Pt, r: number, ok: (id: Id) => boolean): { p: Pt; id: Id }[] {
    const out: { p: Pt; id: Id }[] = [];
    for (const id of itemsNear(d, 'entities', p.x, p.y, r)) {
        const e = d.entity(id);
        if (!e || e.type === 'point' || !ok(id)) continue;
        const ends = openEnds(e).map((v) => P(d, v));
        ends.forEach((q, i) => {
            if (dist(q, p) > r || ends.some((o, j) => j !== i && dist(o, q) <= CONNECT_EQ)) return;
            const joined = itemsNear(d, 'entities', q.x, q.y, CONNECT_EQ).some((o) => {
                const x = o === id ? undefined : d.entity(o);
                return isCurve(x) && distToShape(q, entityShape(d, x)) <= CONNECT_EQ;
            });
            if (!joined) out.push({ p: { x: q.x, y: q.y }, id });
        });
    }
    return out;
}

// Two curves are connected when they share a point, or an end of one lies on the other.
export function touching(d: Drawing, a: Readonly<Entity>, b: Readonly<Entity>): boolean {
    const pa = new Set(entityPointIds(a));
    if (entityPointIds(b).some((p) => pa.has(p))) return true;
    const on = (e: Readonly<Entity>, other: Readonly<Entity>): boolean => {
        const s = entityShape(d, other);
        return openEnds(e).some((p) => distToShape(P(d, p), s) <= CONNECT_EQ);
    };
    return on(a, b) || on(b, a);
}

// Everything connected to the start objects, through any number of others (the start
// objects included). `ok`: which objects may be taken.
export function connectedIds(d: Drawing, start: Iterable<Id>, ok: (id: Id) => boolean): Set<Id> {
    const seen = new Set<Id>(start);
    const queue = [...seen];
    for (let id = queue.pop(); id !== undefined; id = queue.pop()) {
        const e = d.entity(id);
        if (!isCurve(e)) continue;
        for (const o of near(d, e, (x) => !seen.has(x) && ok(x))) {
            if (!touching(d, e, o)) continue;
            seen.add(o.id);
            queue.push(o.id);
        }
    }
    return seen;
}

// Objects that cross or touch one of the given ones (those not included).
export function crossingIds(d: Drawing, sel: Iterable<Id>, ok: (id: Id) => boolean): Set<Id> {
    const from = new Set<Id>(sel), out = new Set<Id>();
    for (const id of from) {
        const e = d.entity(id);
        if (!isCurve(e)) continue;
        const s = entityShape(d, e);
        for (const o of near(d, e, (x) => !from.has(x) && !out.has(x) && ok(x))) {
            if (intersect(s, entityShape(d, o)).length > 0) out.add(o.id);
        }
    }
    return out;
}
