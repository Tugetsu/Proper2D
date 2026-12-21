// Names of objects for the user (Phase 16): the same everywhere - status bar, properties,
// messages, constraints panel. The number is the one saved in the file. No DOM.

import { CONSTRAINT_LABEL, constraintEntityRefs, constraintPointRefs, type Constraint } from './constraints';
import type { Drawing } from './drawing';
import { ENTITY_LABEL } from './entities';
import { AXIS_X, AXIS_Y, entityPointIds, isReserved, type EntityType, type Id } from './types';

// "Line 59", "X axis", "Origin"; a segment of a longer one: "Line 72 (part of line 70)".
export function entityName(d: Drawing, id: Id): string {
    if (id === AXIS_X) return 'X axis';
    if (id === AXIS_Y) return 'Y axis';
    if (isReserved(id)) return 'Origin';
    const whole = d.entity(id);
    if (whole) return ENTITY_LABEL[shownType(d, id)] + ' ' + id;
    const seg = d.geo(id);
    if (!seg) return 'Object ' + id;
    const owner = d.ownerOf(id), pl = d.entity(owner);
    return pl?.type === 'polyline' && pl.segs.length === 1 ? ENTITY_LABEL[seg.type] + ' ' + owner
        : ENTITY_LABEL[seg.type] + ' ' + id + ' (part of line ' + owner + ')';
}

// Type the user sees: a polyline with one segment is that segment.
export function shownType(d: Drawing, id: Id): EntityType {
    const e = d.entity(id);
    const one = e?.type === 'polyline' && e.segs.length === 1 ? e.segs[0] : undefined;
    return (one ? d.geo(one.id)?.type : e?.type) ?? 'line';
}

const PART: Readonly<Record<string, string>> = { c: 'center of', s: 'start of', e: 'end of', p1: 'start of', p2: 'end of', m: 'axis end of' };

// A point by the object it belongs to: "end of line 59".
export function pointName(d: Drawing, p: Id): string {
    if (isReserved(p)) return 'origin';
    for (const e of d.entities()) {
        if (!entityPointIds(e).includes(p)) continue;
        const name = lower(entityName(d, e.id));
        if (e.type === 'point') return name;
        if (e.type === 'polyline') {
            const i = e.v.indexOf(p);
            return i < 0 ? 'point of ' + name : !e.closed && i === 0 ? 'start of ' + name
                : !e.closed && i === e.v.length - 1 ? 'end of ' + name : 'vertex ' + (i + 1) + ' of ' + name;
        }
        const k = Object.entries(e).find(([key, v]) => v === p && key in PART)?.[0];
        return (k ? PART[k] ?? 'point of' : 'point of') + ' ' + name;
    }
    return 'point ' + p;
}

// For the middle of a sentence ("X axis" stays).
export const lower = (s: string): string => (/^[XY] axis/.test(s) ? s : s.charAt(0).toLowerCase() + s.slice(1));

// "line 59, line 60": what a constraint is about.
export function constraintObjects(d: Drawing, c: Readonly<Constraint>): string {
    return [...constraintPointRefs(c).map((p) => pointName(d, p)),
        ...constraintEntityRefs(c).map((e) => lower(entityName(d, e)))].join(', ');
}

// "Parallel: line 59, line 60".
export const constraintName = (d: Drawing, c: Readonly<Constraint>): string =>
    CONSTRAINT_LABEL[c.type] + ': ' + constraintObjects(d, c);

// "Line 59" for one object, "3 lines, 1 circle" for several.
export function selectionName(d: Drawing, ids: Iterable<Id>): string {
    const list = [...ids].filter((id) => d.entity(id));
    if (list.length === 0) return '';
    if (list.length === 1) return entityName(d, list[0] ?? 0);
    const n = new Map<string, number>();
    for (const id of list) {
        const t = ENTITY_LABEL[shownType(d, id)].toLowerCase();
        n.set(t, (n.get(t) ?? 0) + 1);
    }
    return [...n].map(([t, k]) => k + ' ' + t + (k === 1 ? '' : 's')).join(', ');
}
