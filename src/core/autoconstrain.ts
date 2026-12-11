// Auto-constraints for entities a draw tool just created (SPEC 7.3): coincident on
// point snap (merged points), point on object, midpoint, horizontal / vertical within
// AUTO_HV_ANGLE. Runs inside the drawing transaction. No DOM.

import type { Tx } from './drawing';
import { entityShape } from './entities';
import { dist, distToShape, mid } from './geom';
import { AUTO_COINCIDENT_EQ, AUTO_HV_ANGLE } from './tolerance';
import { entityPointIds, type Entity, type Id, type Pt } from './types';

export interface AutoOptions {
    coincident: boolean;
    on: boolean;
    mid: boolean;
    hv: boolean;
}

export const AUTO_DEFAULTS: Readonly<AutoOptions> = { coincident: true, on: true, mid: true, hv: true };

// Points of an entity that can attach to other geometry (ends, centers, the point).
function attachPoints(e: Readonly<Entity>): Id[] {
    return entityPointIds(e);
}

// End points that may lie on other entities (not centers).
function endPointsOf(e: Readonly<Entity>): Id[] {
    switch (e.type) {
        case 'line': return [e.p1, e.p2];
        case 'arc': return [e.s, e.e];
        case 'point': return [e.p];
        case 'circle': return [];
    }
}

// Adds the auto-constraints; returns the ids of constraints it created (merges are not
// constraints). `added` are the new entities.
export function autoConstrain(tx: Tx, added: readonly Id[], o: Readonly<AutoOptions>): Id[] {
    const d = tx.drawing;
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
                    const own = new Set(entityPointIds(e));
                    const target = findPointNear(tx, P(q), (pid) => !own.has(pid) && pid !== q);
                    if (target === null) continue;
                    try {
                        tx.mergePoints(target, q);
                        merged = true;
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
                if (usage(q) > 1) continue; // Shared with other geometry already
                const qp = P(q);
                for (const other of d.entities()) {
                    if (other.id === eid || entityPointIds(other).includes(q)) continue;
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
        for (const eid of added) {
            const e = d.entity(eid);
            if (e?.type !== 'line') continue;
            const a = P(e.p1), b = P(e.p2);
            const ang = Math.abs(Math.atan2(b.y - a.y, b.x - a.x)); // 0..pi
            const offH = Math.min(ang, Math.PI - ang);
            const offV = Math.abs(ang - Math.PI / 2);
            if (offH <= AUTO_HV_ANGLE) created.push(tx.addConstraint({ type: 'hor', l: eid }));
            else if (offV <= AUTO_HV_ANGLE) created.push(tx.addConstraint({ type: 'ver', l: eid }));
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
