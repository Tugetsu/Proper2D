// LightBurn-style selection box (SPEC 6): 8 scale handles; a second click on the
// selection switches to rotate/skew mode (corner handles rotate, side handles skew, a
// center marker shows the rotation center and can be dragged). Handle hit testing and
// the transform a handle drag produces. No DOM.

import type { Box } from '../core/geom';
import { rotate, scale, skew, translate, type Affine } from '../core/transform';
import type { Pt } from '../core/types';

export type BoxMode = 'scale' | 'rotate';
export type HandleId = 'nw' | 'n' | 'ne' | 'e' | 'se' | 's' | 'sw' | 'w' | 'center';

export const HANDLE_PX = 5; // Half size of a handle on screen (hit radius a bit larger)
export const HANDLE_HIT_PX = 8;
export const HANDLE_OFFSET_PX = 12; // Corner handles sit outside the box so they never cover nodes
export const SIDE_HANDLE_OFFSET_PX = 24; // Side handles further out, clear of the constraint glyphs

// Screen offset of a handle from its box point (screen y grows downwards).
export function handleOffset(id: HandleId): [number, number] {
    if (id === 'center') return [0, 0];
    const dx = id === 'ne' || id === 'e' || id === 'se' ? 1 : id === 'nw' || id === 'w' || id === 'sw' ? -1 : 0;
    const dy = id === 'nw' || id === 'n' || id === 'ne' ? -1 : id === 'sw' || id === 's' || id === 'se' ? 1 : 0;
    const o = isCorner(id) ? HANDLE_OFFSET_PX : SIDE_HANDLE_OFFSET_PX;
    return [dx * o, dy * o];
}
export const ROTATE_SNAP = 15 * Math.PI / 180; // Shift while rotating

export interface Handle {
    id: HandleId;
    p: Pt; // World
}

const cx = (b: Box): number => (b.minX + b.maxX) / 2;
const cy = (b: Box): number => (b.minY + b.maxY) / 2;

// World position of a handle on the box (the center handle is the rotation center).
export function handlePos(b: Box, id: HandleId, center: Pt): Pt {
    switch (id) {
        case 'nw': return { x: b.minX, y: b.maxY };
        case 'n': return { x: cx(b), y: b.maxY };
        case 'ne': return { x: b.maxX, y: b.maxY };
        case 'e': return { x: b.maxX, y: cy(b) };
        case 'se': return { x: b.maxX, y: b.minY };
        case 's': return { x: cx(b), y: b.minY };
        case 'sw': return { x: b.minX, y: b.minY };
        case 'w': return { x: b.minX, y: cy(b) };
        case 'center': return center;
    }
}

const OPPOSITE: Readonly<Record<Exclude<HandleId, 'center'>, Exclude<HandleId, 'center'>>> = {
    nw: 'se', n: 's', ne: 'sw', e: 'w', se: 'nw', s: 'n', sw: 'ne', w: 'e',
};

const RING: readonly Exclude<HandleId, 'center'>[] = ['nw', 'n', 'ne', 'e', 'se', 's', 'sw', 'w'];

export function handles(b: Box, mode: BoxMode, center: Pt): Handle[] {
    const out: Handle[] = RING.map((id) => ({ id, p: handlePos(b, id, center) }));
    if (mode === 'rotate') out.push({ id: 'center', p: center });
    return out;
}

export const isCorner = (h: HandleId): boolean => h === 'nw' || h === 'ne' || h === 'se' || h === 'sw';

export interface Mods {
    shift: boolean; // Scale: keep aspect ratio; rotate: snap to 15 degrees
    alt: boolean; // Scale / rotate around the box center (Ctrl turns snapping off, owner 2026-12-13)
}

// A fixed point nearer to the dragged side than this part of the box is no anchor for it: the
// size would jump with every small move.
const MIN_LEVER = 0.25;

// Transform for dragging `h` from world point `from` to `to`. Null when it does not
// apply (degenerate box side, zero lever). `fixed`: the point that stays (a fix constraint):
// the box is scaled about it, so the handle still follows the cursor.
export function dragTransform(b: Box, mode: BoxMode, h: HandleId, center: Pt, from: Pt, to: Pt, m: Mods, fixed: Pt | null = null): Affine | null {
    if (h === 'center') return null;
    const boxC = { x: cx(b), y: cy(b) };
    if (mode === 'scale') {
        const hp = handlePos(b, h, center);
        const base = m.alt ? boxC : handlePos(b, OPPOSITE[h], center);
        const about = (f: number, o: number, p: number): number => (Math.abs(p - o) > 1e-12 && (p - f) / (p - o) >= MIN_LEVER ? f : o);
        const anchor = fixed ? { x: about(fixed.x, base.x, hp.x), y: about(fixed.y, base.y, hp.y) } : base;
        const moveX = h !== 'n' && h !== 's', moveY = h !== 'e' && h !== 'w';
        const span = (a: number, p: number): number | null => (Math.abs(p - a) < 1e-12 ? null : p - a);
        const lx = span(anchor.x, hp.x), ly = span(anchor.y, hp.y);
        let sx = moveX && lx !== null ? (hp.x + to.x - from.x - anchor.x) / lx : 1;
        let sy = moveY && ly !== null ? (hp.y + to.y - from.y - anchor.y) / ly : 1;
        if (m.shift || (moveX && lx === null) || (moveY && ly === null)) {
            // Keep the aspect: the larger factor wins (a flat side follows the other axis).
            const s = !moveX || lx === null ? sy : !moveY || ly === null ? sx : Math.abs(sx) > Math.abs(sy) ? sx : sy;
            sx = s;
            sy = s;
        }
        if (Math.abs(sx) < 1e-9 || Math.abs(sy) < 1e-9) return null;
        return scale(sx, sy, anchor);
    }
    const c = m.alt ? boxC : center;
    if (isCorner(h)) {
        let a = Math.atan2(to.y - c.y, to.x - c.x) - Math.atan2(from.y - c.y, from.x - c.x);
        if (m.shift) a = Math.round(a / ROTATE_SNAP) * ROTATE_SNAP;
        return rotate(a, c);
    }
    // Skew: side handles shear along their side, about the rotation center.
    const hp = handlePos(b, h, center);
    if (h === 'n' || h === 's') {
        const lever = hp.y - c.y;
        return Math.abs(lever) < 1e-12 ? null : skew((to.x - from.x) / lever, 0, c);
    }
    const lever = hp.x - c.x;
    return Math.abs(lever) < 1e-12 ? null : skew(0, (to.y - from.y) / lever, c);
}

// ---- transform bar (SPEC 6): X, Y of the anchor, W, H, angle ----

// Anchor index 0..8, row by row from the top left (4 = center).
export function anchorPoint(b: Box, anchor: number): Pt {
    const col = anchor % 3, row = Math.floor(anchor / 3);
    return { x: b.minX + (b.maxX - b.minX) * col / 2, y: b.maxY - (b.maxY - b.minY) * row / 2 };
}

export type BarField = 'x' | 'y' | 'w' | 'h' | 'angle';

// Transform that sets one bar field to `v` (angle in degrees: turn by that much).
export function barTransform(b: Box, anchor: number, field: BarField, v: number, lockAspect: boolean): Affine | null {
    const a = anchorPoint(b, anchor);
    const w = b.maxX - b.minX, h = b.maxY - b.minY;
    switch (field) {
        case 'x': return translate(v - a.x, 0);
        case 'y': return translate(0, v - a.y);
        case 'w': {
            if (!(v > 0)) return null;
            if (w < 1e-12) return null;
            const s = v / w;
            return scale(s, lockAspect ? s : 1, a);
        }
        case 'h': {
            if (!(v > 0)) return null;
            if (h < 1e-12) return null;
            const s = v / h;
            return scale(lockAspect ? s : 1, s, a);
        }
        case 'angle': return rotate(v * Math.PI / 180, a);
    }
}
