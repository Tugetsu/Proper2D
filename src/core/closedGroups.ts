// Closed groups (Phase 13, DECISIONS 2026-12-14). A closed group is one rigid body: its
// inner constraints (all their geometry inside the group) are hidden and solved first in
// the group's own frame; then the group is placed by the outer constraints, which may
// attach to any member geometry. The frame turns with the group (`rot`, radians since the
// group was closed), so inner horizontal / vertical constraints stay true inside the
// group. No DOM.

import { constraintEntityRefs, constraintPointRefs, type Constraint } from './constraints';
import type { Drawing } from './drawing';
import { entityPointIds, type Id, type Pt } from './types';

export interface ClosedInfo {
    group: Map<Id, Id>; // Entity or polyline segment id -> outermost closed group
    points: Map<Id, Id>; // Point id -> closed group (points of its members)
    members: Map<Id, Id[]>; // Closed group -> member entity ids (nested included)
}

// Outermost closed groups and what belongs to them (a closed group inside a closed group
// is part of the outer body).
export function closedInfo(d: Drawing): ClosedInfo {
    const info: ClosedInfo = { group: new Map(), points: new Map(), members: new Map() };
    for (const g of d.groups()) {
        if (!g.closed) continue;
        let outer = false;
        for (let p = d.parentGroup(g.id); p !== null; p = d.parentGroup(p)) if (d.group(p)?.closed) outer = true;
        if (outer) continue;
        const ents = d.groupEntities(g.id);
        info.members.set(g.id, ents);
        for (const id of ents) {
            info.group.set(id, g.id);
            const e = d.entity(id);
            if (!e) continue;
            if (e.type === 'polyline') for (const s of e.segs) info.group.set(s.id, g.id);
            for (const p of entityPointIds(e)) info.points.set(p, g.id);
        }
    }
    return info;
}

// The closed group whose inner constraint this is (all its geometry in that group), or
// null. Fix constraints hold world positions: never inner.
export function innerGroupOf(info: ClosedInfo, c: Readonly<Constraint>): Id | null {
    if (info.members.size === 0 || c.type === 'fix' || c.type === 'fixent') return null;
    let g: Id | null = null;
    const take = (x: Id | undefined): boolean => {
        if (x === undefined) return false;
        if (g === null) g = x;
        return g === x;
    };
    for (const e of constraintEntityRefs(c)) if (!take(info.group.get(e))) return null;
    for (const p of constraintPointRefs(c)) if (!take(info.points.get(p))) return null;
    return g;
}

// Hidden on the canvas and in the constraint list: inner constraints of closed groups,
// except those of the group being edited (and its parents' when editing inside).
export function hiddenConstraints(d: Drawing, editing: Id | null = null): Set<Id> {
    const info = closedInfo(d);
    const out = new Set<Id>();
    if (info.members.size === 0) return out;
    const open = new Set<Id>();
    for (let g = editing; g !== null; g = d.parentGroup(g)) open.add(g);
    for (const c of d.constraints()) {
        const g = innerGroupOf(info, c);
        if (g !== null && !open.has(g)) out.add(c.id);
    }
    return out;
}

// ---- frames ----

// Local coordinates of a world point in a frame turned by `rot` (about the origin).
export function toLocal(rot: number, p: Pt): Pt {
    const c = Math.cos(rot), s = Math.sin(rot);
    return { x: c * p.x + s * p.y, y: -s * p.x + c * p.y };
}

export function toWorld(rot: number, p: Pt): Pt {
    const c = Math.cos(rot), s = Math.sin(rot);
    return { x: c * p.x - s * p.y, y: s * p.x + c * p.y };
}

// The frame rotation after a similarity map with linear part [a c; b d]: where the local
// x axis goes. A mirror reverses the frame; its inner constraints are converted like any
// others (directed angles flip, vertical distances change sign).
export function rotAfter(rot: number, a: number, b: number, c: number, d: number): number {
    const cr = Math.cos(rot), sr = Math.sin(rot);
    const x = a * cr + c * sr, y = b * cr + d * sr;
    return Math.atan2(y, x);
}

// Best similarity map (rotation or reflection, uniform scale, shift) from `from` to `to`
// in the least-squares sense: its linear part [a c; b d] and the largest point error left.
export function fitSimilarity(from: readonly Pt[], to: readonly Pt[]): { a: number; b: number; c: number; d: number; err: number } {
    const n = from.length;
    let fx = 0, fy = 0, tx = 0, ty = 0;
    for (let i = 0; i < n; i++) {
        fx += (from[i]?.x ?? 0) / n;
        fy += (from[i]?.y ?? 0) / n;
        tx += (to[i]?.x ?? 0) / n;
        ty += (to[i]?.y ?? 0) / n;
    }
    const fit = (refl: boolean): { a: number; b: number; c: number; d: number; err: number } => {
        const r = refl ? -1 : 1;
        let dot = 0, cross = 0, nn = 0;
        for (let i = 0; i < n; i++) {
            const px = (from[i]?.x ?? fx) - fx, py = ((from[i]?.y ?? fy) - fy) * r;
            const qx = (to[i]?.x ?? tx) - tx, qy = (to[i]?.y ?? ty) - ty;
            dot += px * qx + py * qy;
            cross += px * qy - py * qx;
            nn += px * px + py * py;
        }
        const k = nn > 0 ? Math.hypot(dot, cross) / nn : 1, t = Math.atan2(cross, dot);
        const cs = k * Math.cos(t), sn = k * Math.sin(t);
        const L = { a: cs, b: sn, c: -sn * r, d: cs * r }; // R(t) k diag(1, r)
        let err = 0;
        for (let i = 0; i < n; i++) {
            const p = from[i], q = to[i];
            if (!p || !q) continue;
            const x = tx + L.a * (p.x - fx) + L.c * (p.y - fy), y = ty + L.b * (p.x - fx) + L.d * (p.y - fy);
            err = Math.max(err, Math.hypot(x - q.x, y - q.y));
        }
        return { ...L, err };
    };
    const p = fit(false), q = fit(true);
    return q.err < p.err ? q : p;
}

// Two member points far apart (rigid anchors): the first point and the one farthest from it.
export function anchorPoints(ids: readonly Id[], at: (id: Id) => Pt | undefined): [Id, Id | null] | null {
    const a = ids[0];
    if (a === undefined) return null;
    const pa = at(a);
    if (!pa) return null;
    let b: Id | null = null, bd = 0;
    for (const id of ids) {
        const p = at(id);
        if (!p) continue;
        const dd = Math.hypot(p.x - pa.x, p.y - pa.y);
        if (dd > bd) {
            bd = dd;
            b = id;
        }
    }
    return [a, b];
}
