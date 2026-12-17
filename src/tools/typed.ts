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
export function typedCircle(tx: Tx, t: Typed, id: Id, r: number, dir = Math.PI / 4): void {
    const key = [...t.text.keys()].filter((k) => k === 'radius' || k === 'diameter').at(-1);
    if (key === undefined) return;
    const o = r + t.off;
    dim(tx, { type: key === 'radius' ? 'rad' : 'dia', e: id }, t.text.get(key) ?? '', [o * Math.cos(dir), o * Math.sin(dir)]);
}

// Sizes given as options of a tool (a circle with its radius): always constraints, also
// when the value was not changed.
export const sized = (host: ToolHost, text: Readonly<Record<string, string>>): Typed => ({ text: new Map(Object.entries(text)), rel: false,
    off: host.labelOff?.() ?? DEFAULT_OFF });
const DEFAULT_OFF = 5; // mm, without a view

// Construction line between two points (its line segment).
export function constructionLine(tx: Tx, a: Id, b: Id): Id {
    const e = tx.drawing.entity(tx.addEntity({ type: 'polyline', v: [a, b], segs: [{ k: 'line' }], closed: false, construction: true }));
    return e?.type === 'polyline' ? e.segs[0]?.id ?? 0 : 0;
}

// Direction of b from a, both belonging to something round: level or plumb points, or the
// angle of a construction line between them.
export function typedDirection(tx: Tx, t: Typed, a: Id, b: Id, expr: string): void {
    const p = tx.drawing.point(a), q = tx.drawing.point(b);
    if (!p || !q) return;
    const L = Math.hypot(q.x - p.x, q.y - p.y) || 1, ux = (q.x - p.x) / L, uy = (q.y - p.y) / L;
    if (isPlainNumber(expr) && Math.abs(ux * uy) < TRANSFORM_EPS) {
        tx.addConstraint({ type: Math.abs(uy) < Math.abs(ux) ? 'horp' : 'verp', a, b });
    } else dim(tx, { type: 'angx', l: constructionLine(tx, a, b) }, expr, angxLabel(Math.atan2(uy, ux), t.off * 3));
}

// Sweep of an arc (CCW from s to e) as the angle between construction lines to its ends.
export function typedSweep(tx: Tx, t: Typed, id: Id, expr: string): void {
    const e = tx.drawing.geo(id);
    const c = e?.type === 'arc' ? tx.drawing.point(e.c) : undefined, s = e?.type === 'arc' ? tx.drawing.point(e.s) : undefined;
    const q = e?.type === 'arc' ? tx.drawing.point(e.e) : undefined;
    if (e?.type !== 'arc' || !c || !s || !q) return;
    const a0 = Math.atan2(s.y - c.y, s.x - c.x), a1 = Math.atan2(q.y - c.y, q.x - c.x);
    const m = a0 + (((a1 - a0) % (2 * Math.PI)) + 2 * Math.PI) % (2 * Math.PI) / 2;
    dim(tx, { type: 'ang', l1: constructionLine(tx, e.c, e.s), l2: constructionLine(tx, e.c, e.e), sgn: 1 }, expr,
        [Math.cos(m) * t.off * 2, Math.sin(m) * t.off * 2]);
}

// Width and height of a rectangle drawn by addShape: the sides in order, CCW. With rounded
// corners (`arcs`) the size is the distance of the opposite sides, and the radius is on one
// corner (the others are equal to it).
export function typedRect(tx: Tx, t: Typed, sides: readonly Id[], arcs: readonly Id[] = []): void {
    const ends = sides.map((id) => {
        const e = tx.drawing.geo(id);
        const a = e?.type === 'line' ? tx.drawing.point(e.p1) : undefined, b = e?.type === 'line' ? tx.drawing.point(e.p2) : undefined;
        return e?.type === 'line' && a && b ? { id, p1: e.p1, p2: e.p2, u: unit(a, b) } : null;
    });
    const [s0, s1, s2, s3] = ends;
    if (!s0 || !s1 || !s2 || !s3) return;
    // Outside of a side, off from it.
    const out = (s: { u: { x: number; y: number } }): [number, number] => [s.u.y * t.off, -s.u.x * t.off];
    const level = Math.abs(s0.u.y) < TRANSFORM_EPS, plumb = Math.abs(s0.u.x) < TRANSFORM_EPS;
    const size = (expr: string | undefined, along: NonNullable<typeof s0>, from: NonNullable<typeof s0>, to: NonNullable<typeof s0>): void => {
        if (expr === undefined) return;
        if (!arcs.length) dim(tx, { type: 'dist', a: along.p1, b: along.p2 }, expr, out(along));
        else if (level || plumb) {
            const hor = Math.abs(along.u.x) > Math.abs(along.u.y), back = (hor ? along.u.x : along.u.y) < 0;
            // From side to side, positive to the right or upwards.
            const a = from.p2, b = to.p1;
            dim(tx, { type: hor ? 'hdist' : 'vdist', a: back ? b : a, b: back ? a : b }, expr, out(along).map((v) => v * 2) as [number, number]);
        } else dim(tx, { type: 'lldist', l1: from.id, l2: to.id }, expr, [0, 0]);
    };
    const wide = t.text.get('w') ?? t.text.get('length');
    size(wide, s0, s3, s1);
    size(t.text.get('h'), s1, s0, s2);
    const ang = t.text.get('angle'), round = t.text.get('round');
    if (ang !== undefined && !level && !plumb) dim(tx, { type: 'angx', l: s0.id }, ang, angxLabel(Math.atan2(s0.u.y, s0.u.x), t.off * 3));
    const arc = tx.drawing.geo(arcs[2] ?? 0), c = arc?.type === 'arc' ? tx.drawing.point(arc.c) : undefined;
    const p = arc?.type === 'arc' ? tx.drawing.point(arc.s) : undefined;
    if (round === undefined || arc?.type !== 'arc' || !c || !p) return;
    const r = Math.hypot(p.x - c.x, p.y - c.y), k = (r + t.off) * Math.SQRT1_2; // Over the corner, outwards
    dim(tx, { type: 'rad', e: arcs[2] ?? 0 }, round, [(s0.u.x + s1.u.x) * k, (s0.u.y + s1.u.y) * k]);
}

const unit = (a: { x: number; y: number }, b: { x: number; y: number }): { x: number; y: number } => {
    const L = Math.hypot(b.x - a.x, b.y - a.y) || 1;
    return { x: (b.x - a.x) / L, y: (b.y - a.y) / L };
};
