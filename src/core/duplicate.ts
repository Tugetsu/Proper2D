// Copies of entities inside the drawing (Move/Copy with copies, arrays, SPEC 6): points,
// the constraints entirely among the copied entities, and the groups whose members are
// all copied. The copy is exact; the caller transforms it afterwards. No DOM.

import {
    CONSTRAINT_ENTITY_KEYS, constraintEntityRefs, constraintPointRefs, remapConstraintPoints, type NewConstraint,
} from './constraints';
import { entityTemplate, type Tx } from './drawing';
import { entityPointIds, remapEntityPoints, type Id } from './types';

export interface DuplicateResult {
    entities: Map<Id, Id>; // Old entity id -> new entity id
    groups: Id[]; // New top-level groups
}

export function duplicateEntities(tx: Tx, ids: Iterable<Id>): DuplicateResult {
    const d = tx.drawing;
    const src = new Set<Id>();
    for (const id of ids) if (d.entity(id)) src.add(id);
    const pmap = new Map<Id, Id>();
    const emap = new Map<Id, Id>();
    const smap = new Map<Id, Id>(); // Polyline segment ids
    const ref = (id: Id): Id | undefined => emap.get(id) ?? smap.get(id);
    // Keep draw order.
    for (const id of d.entityIds().filter((x) => src.has(x))) {
        const e = d.entity(id);
        if (!e) continue;
        for (const p of entityPointIds(e)) {
            if (pmap.has(p)) continue;
            const q = d.point(p);
            if (q) pmap.set(p, tx.addPoint(q.x, q.y));
        }
        const nid = tx.addEntity(entityTemplate(remapEntityPoints(e, pmap)));
        emap.set(id, nid);
        // Segments map to the copy's segments (constraints on segments are copied too).
        const copy = d.entity(nid);
        if (e.type === 'polyline' && copy?.type === 'polyline') e.segs.forEach((g, i) => smap.set(g.id, copy.segs[i]?.id ?? 0));
    }
    // Constraints entirely among the copied entities and their points.
    for (const c of d.constraints()) {
        if (!constraintPointRefs(c).every((p) => pmap.has(p)) || !constraintEntityRefs(c).every((e) => ref(e) !== undefined)) {
            continue;
        }
        if (constraintPointRefs(c).length === 0 && constraintEntityRefs(c).length === 0) continue;
        const moved = remapConstraintPoints(c, pmap) as unknown as Record<string, unknown>;
        const out: Record<string, unknown> = { ...moved };
        delete out['id'];
        for (const k of CONSTRAINT_ENTITY_KEYS[c.type]) out[k] = ref(moved[k] as Id);
        tx.addConstraint(out as unknown as NewConstraint);
    }
    // Groups whose entities are all copied, outermost first; inner ones nest inside.
    const gmap = new Map<Id, Id>();
    const whole = (g: Id): boolean => d.groupEntities(g).every((e) => src.has(e));
    const copyGroup = (g: Id): Id => {
        const grp = d.group(g);
        if (!grp) throw new Error('No group ' + g);
        const members = grp.members.map((m) => (d.group(m) ? copyGroup(m) : emap.get(m) ?? 0)).filter((m) => m !== 0);
        const id = tx.addGroup(grp.name, members);
        if (grp.closed) tx.updateGroup(id, { closed: true, rot: grp.rot ?? 0 });
        gmap.set(g, id);
        return id;
    };
    const tops: Id[] = [];
    for (const g of d.groups()) {
        if (gmap.has(g.id) || !whole(g.id)) continue;
        const parent = d.parentGroup(g.id);
        if (parent !== null && whole(parent)) continue; // Copied with its parent
        tops.push(copyGroup(g.id));
    }
    return { entities: emap, groups: tops };
}
