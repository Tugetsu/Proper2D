// Shapes as closed polylines (ROADMAP Phase 5; owner decision 2026-12-12): rectangles
// (optionally with rounded corners), regular polygons and stars, with optional
// auto-constraints that keep them what they are. No DOM.

import type { NewSeg, Tx } from './drawing';
import { add, angleTo, dist, mul, polar, sub } from './geom';
import { MIN_LENGTH, TRANSFORM_EPS } from './tolerance';
import { segView, type Id, type Pt } from './types';

export type ShapeKind = 'rect' | 'polygon' | 'star';

export interface ShapeOptions {
    round: number; // Corner radius of rectangles (0 = sharp)
    constrain: boolean; // Add the shape's constraints
}

// Signed area of a vertex loop (CCW positive).
function loopArea(v: readonly Pt[]): number {
    let a = 0;
    v.forEach((p, i) => {
        const q = v[(i + 1) % v.length] ?? p;
        a += p.x * q.y - q.x * p.y;
    });
    return a / 2;
}

const unit = (v: Pt): Pt => {
    const l = Math.hypot(v.x, v.y);
    return l > 0 ? { x: v.x / l, y: v.y / l } : { x: 0, y: 0 };
};

// Corners of the axis-aligned rectangle with opposite corners a and b (CCW).
export function rectCorners(a: Pt, b: Pt): Pt[] {
    const x0 = Math.min(a.x, b.x), x1 = Math.max(a.x, b.x), y0 = Math.min(a.y, b.y), y1 = Math.max(a.y, b.y);
    return [{ x: x0, y: y0 }, { x: x1, y: y0 }, { x: x1, y: y1 }, { x: x0, y: y1 }];
}

// Rectangle from one side (a to b) and a point that sets the other side's distance.
export function rect3Corners(a: Pt, b: Pt, c: Pt): Pt[] {
    const u = unit(sub(b, a));
    const n = { x: -u.y, y: u.x };
    const h = (c.x - a.x) * n.x + (c.y - a.y) * n.y;
    const off = mul(n, h);
    return [a, b, add(b, off), add(a, off)];
}

// Rectangle of size w x h at angle, placed so that its anchor (0..2 in x and y: left /
// center / right, bottom / middle / top) is at p.
export function rectSized(p: Pt, w: number, h: number, angle: number, ax: number, ay: number): Pt[] {
    const ux = { x: Math.cos(angle), y: Math.sin(angle) }, uy = { x: -Math.sin(angle), y: Math.cos(angle) };
    const o = sub(sub(p, mul(ux, w * ax / 2)), mul(uy, h * ay / 2));
    return [o, add(o, mul(ux, w)), add(add(o, mul(ux, w)), mul(uy, h)), add(o, mul(uy, h))];
}

// Regular polygon of n corners around c, one corner at `corner` (CCW).
export function polygonFromCorner(c: Pt, corner: Pt, n: number): Pt[] {
    const r = dist(c, corner), a0 = angleTo(c, corner);
    return Array.from({ length: n }, (_, i) => polar(c, r, a0 + i * 2 * Math.PI / n));
}

// Regular polygon with side a -> b (the polygon lies to the left of the side).
export function polygonFromSide(a: Pt, b: Pt, n: number): Pt[] {
    const s = dist(a, b);
    const r = s / (2 * Math.sin(Math.PI / n));
    const apo = s / (2 * Math.tan(Math.PI / n));
    const m = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
    const c = polar(m, apo, angleTo(a, b) + Math.PI / 2);
    return polygonFromCorner(c, polar(c, r, angleTo(c, a)), n);
}

// Regular polygon around c with the middle of one side at m.
export function polygonFromSideMiddle(c: Pt, m: Pt, n: number): Pt[] {
    const apo = dist(c, m);
    const r = apo / Math.cos(Math.PI / n);
    return polygonFromCorner(c, polar(c, r, angleTo(c, m) - Math.PI / n), n);
}

// Regular polygon from the middle of one side (a) to the opposite side's middle (even n)
// or the opposite corner (odd n).
export function polygonSideSide(a: Pt, b: Pt, n: number): Pt[] {
    const d = dist(a, b);
    const ang = angleTo(a, b);
    if (n % 2 === 0) return polygonFromSideMiddle(polar(a, d / 2, ang), a, n);
    const apo = d / (1 + 1 / Math.cos(Math.PI / n)); // apothem + circumradius = d
    return polygonFromSideMiddle(polar(a, apo, ang), a, n);
}

// Star of n points around c, outer corner at `corner`, inner radius = ratio * outer.
export function starVerts(c: Pt, corner: Pt, n: number, ratio: number): Pt[] {
    const r = dist(c, corner), a0 = angleTo(c, corner);
    const out: Pt[] = [];
    for (let i = 0; i < 2 * n; i++) out.push(polar(c, i % 2 === 0 ? r : r * ratio, a0 + i * Math.PI / n));
    return out;
}

export interface ShapeResult {
    id: Id;
    helpers: Id[]; // Construction circles of polygons and stars
}

// Add a shape as one closed polyline. `center`: polygons and stars (construction circles).
export function addShape(tx: Tx, kind: ShapeKind, verts: readonly Pt[], o: ShapeOptions, center?: Pt): ShapeResult {
    if (verts.length < 3) throw new Error('A shape needs at least 3 corners');
    for (let i = 0; i < verts.length; i++) {
        if (dist(verts[i] ?? { x: 0, y: 0 }, verts[(i + 1) % verts.length] ?? { x: 0, y: 0 }) < MIN_LENGTH) {
            throw new Error('The shape has zero size');
        }
    }
    const ccw = loopArea(verts) >= 0 ? [...verts] : [...verts].reverse();
    if (kind === 'rect' && o.round > 0) return roundedRect(tx, ccw, o);
    const v = ccw.map((p) => tx.addPoint(p.x, p.y));
    const segs: NewSeg[] = ccw.map(() => ({ k: 'line' }));
    const id = tx.addEntity({ type: 'polyline', v, segs, closed: true });
    const helpers: Id[] = [];
    if (!o.constrain) return { id, helpers };
    const poly = tx.drawing.entity(id);
    if (poly?.type !== 'polyline') throw new Error('Shape missing');
    const seg = (i: number): Id => segView(poly, i).id;
    if (kind === 'rect') {
        rectConstraints(tx, ccw, [seg(0), seg(1), seg(2), seg(3)]);
    } else {
        const c = center ?? ccw.reduce((s, p) => ({ x: s.x + p.x / ccw.length, y: s.y + p.y / ccw.length }), { x: 0,
            y: 0 });
        const cp = tx.addPoint(c.x, c.y);
        const circle = (r: number): Id => tx.addEntity({ type: 'circle', c: cp, r, construction: true });
        const outer = circle(dist(c, ccw[0] ?? c));
        helpers.push(outer);
        let inner = outer;
        if (kind === 'star') {
            inner = circle(dist(c, ccw[1] ?? c));
            helpers.push(inner);
        }
        v.forEach((p, i) => tx.addConstraint({ type: 'on', p, e: kind === 'star' && i % 2 === 1 ? inner : outer }));
        for (let i = 1; i < v.length; i++) tx.addConstraint({ type: 'eq', e1: seg(0), e2: seg(i) });
    }
    return { id, helpers };
}

// Sides 0..3 of a rectangle: horizontal / vertical when axis aligned, else perpendicular
// and parallel.
function rectConstraints(tx: Tx, corners: readonly Pt[], sides: readonly Id[]): void {
    const [s0, s1, s2, s3] = sides;
    const a = corners[0], b = corners[1];
    if (s0 === undefined || s1 === undefined || s2 === undefined || s3 === undefined || !a || !b) return;
    const ang = angleTo(a, b);
    const k = Math.round(ang / (Math.PI / 2));
    if (Math.abs(ang - k * Math.PI / 2) < TRANSFORM_EPS) {
        const firstHor = k % 2 === 0;
        tx.addConstraint({ type: firstHor ? 'hor' : 'ver', l: s0 });
        tx.addConstraint({ type: firstHor ? 'ver' : 'hor', l: s1 });
        tx.addConstraint({ type: firstHor ? 'hor' : 'ver', l: s2 });
        tx.addConstraint({ type: firstHor ? 'ver' : 'hor', l: s3 });
        return;
    }
    tx.addConstraint({ type: 'perp', l1: s0, l2: s1 });
    tx.addConstraint({ type: 'par', l1: s0, l2: s2 });
    tx.addConstraint({ type: 'par', l1: s1, l2: s3 });
}

// Rectangle (CCW corners) with rounded corners: per corner two tangent points and a
// quarter arc; lines between the arcs.
function roundedRect(tx: Tx, c: readonly Pt[], o: ShapeOptions): ShapeResult {
    const w = dist(c[0] ?? { x: 0, y: 0 }, c[1] ?? { x: 0, y: 0 });
    const h = dist(c[1] ?? { x: 0, y: 0 }, c[2] ?? { x: 0, y: 0 });
    if (o.round * 2 > Math.min(w, h) + MIN_LENGTH) throw new Error('The corner radius is too big for this rectangle');
    const v: Id[] = [];
    const segs: NewSeg[] = [];
    const full = o.round * 2 >= Math.min(w, h) - MIN_LENGTH; // Sides of zero length: no line between arcs
    if (full) throw new Error('The corner radius must be smaller than half the shorter side');
    for (let i = 0; i < 4; i++) {
        const p = c[i] ?? { x: 0, y: 0 }, prev = c[(i + 3) % 4] ?? p, next = c[(i + 1) % 4] ?? p;
        const up = unit(sub(prev, p)), un = unit(sub(next, p));
        const t1 = add(p, mul(up, o.round)), t2 = add(p, mul(un, o.round));
        const cc = add(p, mul(add(up, un), o.round));
        v.push(tx.addPoint(t1.x, t1.y), tx.addPoint(t2.x, t2.y));
        segs.push({ k: 'arc', c: tx.addPoint(cc.x, cc.y), ccw: true }, { k: 'line' });
    }
    const id = tx.addEntity({ type: 'polyline', v, segs, closed: true });
    if (!o.constrain) return { id, helpers: [] };
    const poly = tx.drawing.entity(id);
    if (poly?.type !== 'polyline') throw new Error('Shape missing');
    const seg = (i: number): Id => segView(poly, i).id;
    // Lines are segments 1, 3, 5, 7 (side i runs from corner i to corner i + 1).
    rectConstraints(tx, c, [seg(1), seg(3), seg(5), seg(7)]);
    for (let i = 0; i < 4; i++) {
        tx.addConstraint({ type: 'tan', e1: seg(2 * i + 1), e2: seg(2 * i) });
        tx.addConstraint({ type: 'tan', e1: seg(2 * i + 1), e2: seg((2 * i + 2) % 8) });
        if (i > 0) tx.addConstraint({ type: 'eq', e1: seg(0), e2: seg(2 * i) });
    }
    return { id, helpers: [] };
}
