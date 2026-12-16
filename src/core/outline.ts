// Area and length of selected objects (Phase 16): one closed object, or connected pieces
// that close when all of them are taken. No DOM.

import { enclosedArea } from './constraints';
import { curveAt, curveRange } from './curve';
import type { Drawing } from './drawing';
import { entityShape } from './entities';
import { dist, partEnd, partStart, pathArea, type Shape } from './geom';
import { shapeLength } from './measure';
import { CONNECT_EQ } from './tolerance';
import type { EntityType, Id, Pt } from './types';

const CURVES: ReadonlySet<EntityType> = new Set(['line', 'arc', 'circle', 'ellipse', 'ellipseArc', 'spline', 'polyline']);

export const hasLength = (t: EntityType): boolean => CURVES.has(t);

// Total length of the curves among the objects, or null without any.
export function totalLength(d: Drawing, ids: Iterable<Id>): number | null {
    let sum: number | null = null;
    for (const id of ids) {
        const e = d.entity(id);
        if (e && hasLength(e.type)) sum = (sum ?? 0) + shapeLength(entityShape(d, e));
    }
    return sum;
}

// One piece of an outline: its ends and its integral of (x dy - y dx) / 2.
interface Piece {
    a: Pt;
    b: Pt;
    area: number;
}

function piece(s: Shape): Piece | null {
    switch (s.k) {
        case 'seg': return { a: s.a, b: s.b, area: pathArea([s]) };
        case 'cubic': return { a: s.p0, b: s.p3, area: pathArea([s]) };
        case 'arc': {
            const part = { ...s, rev: false };
            return { a: partStart(part), b: partEnd(part), area: pathArea([part]) };
        }
        case 'ell': {
            const [t0, t1] = curveRange(s), a = curveAt(s, t0), b = curveAt(s, t1);
            return { a, b, area: (s.a * s.b * (t1 - t0) + s.c.x * (b.y - a.y) - s.c.y * (b.x - a.x)) / 2 };
        }
        case 'path': {
            const first = s.parts[0], last = s.parts.at(-1);
            return first && last && !s.closed ? { a: partStart(first), b: partEnd(last), area: pathArea(s.parts) } : null;
        }
        default: return null;
    }
}

// Area enclosed by the objects (mm^2): a circle, an ellipse or a closed polyline, or pieces
// that make one closed outline together. Null when they do not.
export function outlineArea(d: Drawing, ids: Iterable<Id>): number | null {
    const ents = [...ids].map((id) => d.entity(id));
    const one = ents[0];
    if (ents.length === 1 && one && (one.type === 'circle' || one.type === 'ellipse' || (one.type === 'polyline' && one.closed))) {
        return enclosedArea(d, one.id);
    }
    const left: Piece[] = [];
    for (const e of ents) {
        const p = e && hasLength(e.type) && e.type !== 'circle' && e.type !== 'ellipse' ? piece(entityShape(d, e)) : null;
        if (!p) return null;
        left.push(p);
    }
    const start = left.shift();
    if (!start) return null;
    const meet = (p: Pt, q: Pt): boolean => dist(p, q) <= CONNECT_EQ;
    let at = start.b, sum = start.area;
    while (left.length) {
        const next = left.filter((p) => meet(p.a, at) || meet(p.b, at));
        const p = next[0];
        if (!p || next.length > 1) return null; // An open end, or a branch
        left.splice(left.indexOf(p), 1);
        const forward = meet(p.a, at);
        sum += forward ? p.area : -p.area;
        at = forward ? p.b : p.a;
    }
    return meet(at, start.a) ? Math.abs(sum) : null;
}
