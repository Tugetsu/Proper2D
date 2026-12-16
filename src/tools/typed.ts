// Values typed in the value boxes become constraints of what is drawn (owner 2026-12-15,
// Phase 15): a typed length is a distance, a typed angle an angle constraint, whether the
// value was confirmed with Enter, Tab or a click. What was typed is the expression, so a
// parameter stays a parameter. No DOM.

import type { NewConstraint } from '../core/constraints';
import type { Tx } from '../core/drawing';
import { isPlainNumber } from '../core/expr';
import { TRANSFORM_EPS } from '../core/tolerance';
import type { Id } from '../core/types';
import { commit } from './draw';
import type { ToolHost } from './tool';

export interface Typed {
    text: ReadonlyMap<string, string>; // Valid texts by box key
    rel: boolean; // The angle is from the previous segment, not from the X axis
    off: number; // Label distance from the geometry, mm
}

// Run a drawing step with the typed values as constraints; when they are refused (they
// contradict what is there) the geometry is drawn without them, with a message.
export function commitTyped(host: ToolHost, label: string, fn: (tx: Tx, t: Typed | null) => void,
    t: Typed | null = host.typed?.() ?? null): boolean {
    if (t) {
        try {
            host.drawing.transact(label, (tx) => { fn(tx, t); }, { auto: true });
            return true;
        } catch { /* Tried without below */ }
    }
    const ok = commit(host, label, (tx) => { fn(tx, null); });
    if (ok && t) host.message('The typed values could not be kept as constraints');
    return ok;
}

export const dim = (tx: Tx, c: object, expr: string, label: [number, number]): void => {
    tx.addConstraint({ ...c, expr, driving: true, label } as unknown as NewConstraint);
};

// Length and angle of a line or a line segment of a polyline; `prev` is the segment
// before it (for an angle to the previous one).
export function typedLine(tx: Tx, t: Typed, id: Id, prev: Id | null): void {
    const e = tx.drawing.geo(id);
    if (e?.type !== 'line') return;
    const a = tx.drawing.point(e.p1), b = tx.drawing.point(e.p2);
    if (!a || !b) return;
    const L = Math.hypot(b.x - a.x, b.y - a.y) || 1, ux = (b.x - a.x) / L, uy = (b.y - a.y) / L;
    const len = t.text.get('length'), ang = t.text.get('angle');
    if (len !== undefined) dim(tx, { type: 'dist', a: e.p1, b: e.p2 }, len, [-uy * t.off, ux * t.off]);
    if (ang === undefined) return;
    if (t.rel) {
        if (prev !== null) dim(tx, { type: 'ang', l1: prev, l2: id, sgn: 1 }, ang, [t.off * 0.7, t.off * 0.7]);
        return;
    }
    // Along an axis the horizontal / vertical constraint says the same.
    if (isPlainNumber(ang) && Math.abs(ux * uy) < TRANSFORM_EPS) tx.addConstraint({ type: Math.abs(uy) < Math.abs(ux) ? 'hor' : 'ver', l: id });
    else dim(tx, { type: 'angx', l: id }, ang, angxLabel(Math.atan2(uy, ux), t.off * 3));
}

// Label offset of an angle from the X axis: in the middle of the angle, r from the start.
export function angxLabel(dir: number, r: number): [number, number] {
    const half = (dir < 0 ? dir + 2 * Math.PI : dir) / 2;
    return [r * Math.cos(half), r * Math.sin(half)];
}

// Radius or diameter of a circle (the box typed last is the one in `t`).
export function typedCircle(tx: Tx, t: Typed, id: Id, r: number): void {
    const key = [...t.text.keys()].filter((k) => k === 'radius' || k === 'diameter').at(-1);
    if (key === undefined) return;
    const o = (r + t.off) * Math.SQRT1_2;
    dim(tx, { type: key === 'radius' ? 'rad' : 'dia', e: id }, t.text.get(key) ?? '', [o, o]);
}

// Width and height of an axis-parallel rectangle (sides as entity ids).
export function typedRect(tx: Tx, t: Typed, sides: readonly Id[]): void {
    let w = t.text.get('w'), h = t.text.get('h');
    for (const id of sides) {
        const e = tx.drawing.geo(id);
        const a = e?.type === 'line' ? tx.drawing.point(e.p1) : undefined, b = e?.type === 'line' ? tx.drawing.point(e.p2) : undefined;
        if (e?.type !== 'line' || !a || !b) continue;
        const level = Math.abs(b.x - a.x) > Math.abs(b.y - a.y);
        const expr = level ? w : h;
        if (expr === undefined) continue;
        dim(tx, { type: 'dist', a: e.p1, b: e.p2 }, expr, level ? [0, -t.off] : [t.off, 0]);
        if (level) w = undefined; else h = undefined;
    }
}
