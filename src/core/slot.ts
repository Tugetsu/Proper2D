// Slots (owner 2026-12-16, Phase 16; as in Alibre): a closed polyline of two sides and two
// half circles around a center line or a center arc. Tangent joints and equal ends keep it
// a slot, so only its place and size are free. No DOM.

import type { NewSeg, Tx } from './drawing';
import { add, angleTo, dist, mul, polar, projectOnLine, sub, type PathPart } from './geom';
import { MIN_LENGTH } from './tolerance';
import { segView, type Id, type Pt } from './types';

// The center line from a to b, or the center arc (CCW from a0 by sweep).
export type SlotPath =
    | { k: 'line'; a: Pt; b: Pt }
    | { k: 'arc'; c: Pt; r: number; a0: number; sweep: number };

export interface Slot {
    id: Id; // Polyline: side (right or outer), end at b, other side, end at a
    mid: Id; // Construction line or arc between the centers of the ends
    sides: [Id, Id];
    a: Id; // Center points of the ends
    b: Id;
    c: Id | null; // Center of a circular slot
    across: [Id, Id]; // Corners at the end b: their distance is the width
}

export const slotEnds = (p: SlotPath): [Pt, Pt] =>
    (p.k === 'line' ? [p.a, p.b] : [polar(p.c, p.r, p.a0), polar(p.c, p.r, p.a0 + p.sweep)]);

// Half the width of the slot whose side goes through p.
export function slotRadius(path: SlotPath, p: Pt): number {
    return path.k === 'line' ? dist(p, projectOnLine(p, path.a, path.b).p) : Math.abs(dist(p, path.c) - path.r);
}

// A point on the side of a slot with end radius r (beside the middle, left or outside).
export function slotSide(path: SlotPath, r: number): Pt {
    if (path.k === 'arc') return polar(path.c, path.r + r, path.a0 + path.sweep / 2);
    return polar(mul(add(path.a, path.b), 0.5), r, angleTo(path.a, path.b) + Math.PI / 2);
}

// Why there is no such slot, or null.
export function slotError(path: SlotPath, r: number): string | null {
    if (!(r >= MIN_LENGTH)) return 'The slot has no width';
    const [a, b] = slotEnds(path);
    if (dist(a, b) < MIN_LENGTH) return 'The slot has no length';
    if (path.k === 'line') return null;
    if (r > path.r - MIN_LENGTH) return 'The slot is wider than its center arc allows';
    // Past half a turn the ends come towards each other.
    if (path.sweep > Math.PI && dist(a, b) < 2 * r + MIN_LENGTH) return 'The ends of the slot overlap';
    return null;
}

// Corners in order: right or outer side a -> b, end b, other side b -> a, end a (CCW).
function corners(path: SlotPath, r: number): [Pt, Pt, Pt, Pt] {
    if (path.k === 'arc') {
        const { c, a0 } = path, a1 = a0 + path.sweep;
        return [polar(c, path.r + r, a0), polar(c, path.r + r, a1), polar(c, path.r - r, a1), polar(c, path.r - r, a0)];
    }
    const u = sub(path.b, path.a), n = mul({ x: -u.y, y: u.x }, r / dist(path.a, path.b));
    return [sub(path.a, n), sub(path.b, n), add(path.b, n), add(path.a, n)];
}

// Outline for the preview.
export function slotParts(path: SlotPath, r: number): PathPart[] {
    const [p0, p1, p2, p3] = corners(path, r), [a, b] = slotEnds(path);
    const end = (c: Pt, from: Pt): PathPart => ({ k: 'arc', c, r, a0: angleTo(c, from), sweep: Math.PI, rev: false });
    if (path.k === 'line') return [{ k: 'seg', a: p0, b: p1 }, end(b, p1), { k: 'seg', a: p2, b: p3 }, end(a, p3)];
    const side = (by: number, rev: boolean): PathPart => ({ k: 'arc', c: path.c, r: path.r + by, a0: path.a0, sweep: path.sweep, rev });
    return [side(r, false), end(b, p1), side(-r, true), end(a, p3)];
}

export function addSlot(tx: Tx, path: SlotPath, r: number): Slot {
    const bad = slotError(path, r);
    if (bad) throw new Error(bad);
    const pt = (p: Pt): Id => tx.addPoint(p.x, p.y);
    const [v0, v1, v2, v3] = corners(path, r).map(pt) as [Id, Id, Id, Id];
    const [a, b] = slotEnds(path).map(pt) as [Id, Id];
    const c = path.k === 'arc' ? pt(path.c) : null; // Both sides share it
    const side = (ccw: boolean): NewSeg => (c === null ? { k: 'line' } : { k: 'arc', c, ccw });
    const id = tx.addEntity({ type: 'polyline', v: [v0, v1, v2, v3], closed: true,
        segs: [side(true), { k: 'arc', c: b, ccw: true }, side(false), { k: 'arc', c: a, ccw: true }] });
    const e = tx.drawing.entity(id);
    if (e?.type !== 'polyline') throw new Error('Slot missing');
    const s = [0, 1, 2, 3].map((i) => segView(e, i).id) as [Id, Id, Id, Id];
    s.forEach((g, i) => tx.addConstraint({ type: 'tan', e1: g, e2: s[(i + 1) % 4] ?? 0 }));
    // Between two circles around one center the ends are equal already.
    if (c === null) tx.addConstraint({ type: 'eq', e1: s[1], e2: s[3] });
    // The center line or arc, between the centers of the ends (owner 2026-12-17).
    const mid = tx.addEntity({ type: 'polyline', v: [a, b], segs: [side(true)], closed: false, construction: true });
    return { id, mid, sides: [s[0], s[2]], a, b, c, across: [v1, v2] };
}
