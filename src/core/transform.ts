// Affine transforms of selections (SPEC 6) and the constraint policy under them.
// An Affine maps (x, y) to (a x + c y + e, b x + d y + f). No DOM.

import {
    CONSTRAINT_LABEL, constraintEntityRefs, constraintPointRefs, isDim, type Constraint, type NewConstraint,
} from './constraints';
import { closedInfo, innerGroupOf } from './closedGroups';
import type { Drawing, Tx } from './drawing';
import { affineEll, curveAt, type Cubic, type Ell } from './curve';
import { arcGeom, ellShape, P } from './entities';
import { normAngle, type Shape } from './geom';
import { FROZEN_EQ, TRANSFORM_EPS } from './tolerance';
import { entityPointIds, type Entity, type Id, type Pt, type TextEnt } from './types';

export interface Affine {
    a: number;
    b: number;
    c: number;
    d: number;
    e: number;
    f: number;
}

export const IDENTITY: Readonly<Affine> = { a: 1, b: 0, c: 0, d: 1, e: 0, f: 0 };

export function translate(dx: number, dy: number): Affine {
    return { a: 1, b: 0, c: 0, d: 1, e: dx, f: dy };
}

// Linear part m applied about a fixed point.
function about(m: Omit<Affine, 'e' | 'f'>, o: Pt): Affine {
    return { ...m, e: o.x - m.a * o.x - m.c * o.y, f: o.y - m.b * o.x - m.d * o.y };
}

// CCW rotation by `ang` radians about `o`.
export function rotate(ang: number, o: Pt = { x: 0, y: 0 }): Affine {
    const cs = Math.cos(ang), sn = Math.sin(ang);
    // Exact values for multiples of 90 degrees keep H/V geometry exact.
    const snap = (v: number): number => (Math.abs(v) < 1e-15 ? 0 : Math.abs(Math.abs(v) - 1) < 1e-15 ? Math.sign(v) : v);
    const c = snap(cs), s = snap(sn);
    return about({ a: c, b: s, c: -s, d: c }, o);
}

export function scale(sx: number, sy: number = sx, o: Pt = { x: 0, y: 0 }): Affine {
    return about({ a: sx, b: 0, c: 0, d: sy }, o);
}

// Skew: x' = x + kx (y - o.y), y' = y + ky (x - o.x).
export function skew(kx: number, ky: number, o: Pt = { x: 0, y: 0 }): Affine {
    return about({ a: 1, b: ky, c: kx, d: 1 }, o);
}

// Mirror across the line through p and q.
export function mirror(p: Pt, q: Pt): Affine {
    const dx = q.x - p.x, dy = q.y - p.y;
    const l2 = dx * dx + dy * dy;
    if (l2 === 0) throw new Error('Mirror line needs two different points');
    const ux = dx * dx / l2, uy = dy * dy / l2, uxy = dx * dy / l2;
    const snap = (v: number): number => (Math.abs(v) < 1e-15 ? 0 : v);
    return about({ a: snap(ux - uy), b: snap(2 * uxy), c: snap(2 * uxy), d: snap(uy - ux) }, p);
}

// m2 after m1.
export function compose(m2: Readonly<Affine>, m1: Readonly<Affine>): Affine {
    return {
        a: m2.a * m1.a + m2.c * m1.b,
        b: m2.b * m1.a + m2.d * m1.b,
        c: m2.a * m1.c + m2.c * m1.d,
        d: m2.b * m1.c + m2.d * m1.d,
        e: m2.a * m1.e + m2.c * m1.f + m2.e,
        f: m2.b * m1.e + m2.d * m1.f + m2.f,
    };
}

// Inverse map (the map must not flatten: det != 0).
export function invert(m: Readonly<Affine>): Affine {
    const dt = m.a * m.d - m.b * m.c;
    if (dt === 0) throw new Error('The transform cannot be inverted');
    const a = m.d / dt, b = -m.b / dt, c = -m.c / dt, d = m.a / dt;
    return { a, b, c, d, e: -(a * m.e + c * m.f), f: -(b * m.e + d * m.f) };
}

export function apply(m: Readonly<Affine>, p: Readonly<Pt>): Pt {
    return { x: m.a * p.x + m.c * p.y + m.e, y: m.b * p.x + m.d * p.y + m.f };
}

// Linear part only (vectors, label offsets).
export function applyVec(m: Readonly<Affine>, v: Readonly<Pt>): Pt {
    return { x: m.a * v.x + m.c * v.y, y: m.b * v.x + m.d * v.y };
}

export const det = (m: Readonly<Affine>): number => m.a * m.d - m.b * m.c;

export function isIdentity(m: Readonly<Affine>): boolean {
    return Math.abs(m.a - 1) < TRANSFORM_EPS && Math.abs(m.d - 1) < TRANSFORM_EPS && Math.abs(m.b) < TRANSFORM_EPS
        && Math.abs(m.c) < TRANSFORM_EPS && Math.abs(m.e) < TRANSFORM_EPS && Math.abs(m.f) < TRANSFORM_EPS;
}

// How an axis maps under an axis-aligned linear part: to which axis, sign and factor.
export interface AxisMap {
    to: 'x' | 'y';
    sign: 1 | -1;
    k: number;
}

export interface TransformKind {
    similarity: boolean; // Angles kept (rotation, uniform scale, mirror)
    k: number; // Uniform scale factor (similarity) or sqrt(|det|)
    mirrored: boolean; // Orientation reversed (det < 0)
    // Axis-aligned linear part (signed permutation times positive diagonal): where the
    // x and y axes go. Null for any other rotation or skew.
    axes: { x: AxisMap; y: AxisMap } | null;
}

export function classify(m: Readonly<Affine>): TransformKind {
    const dt = det(m);
    if (Math.abs(dt) < TRANSFORM_EPS) throw new Error('The transform flattens the geometry (zero size)');
    const k = Math.sqrt(Math.abs(dt));
    const tol = TRANSFORM_EPS * Math.max(1, k);
    // Columns (images of the unit axes) orthogonal and of equal length.
    const similarity = Math.abs(m.a * m.c + m.b * m.d) < tol && Math.abs(Math.hypot(m.a, m.b) - Math.hypot(m.c, m.d)) < tol;
    const sg = (v: number): 1 | -1 => (v < 0 ? -1 : 1);
    let axes: TransformKind['axes'] = null;
    if (Math.abs(m.b) < tol && Math.abs(m.c) < tol) {
        axes = { x: { to: 'x', sign: sg(m.a), k: Math.abs(m.a) }, y: { to: 'y', sign: sg(m.d), k: Math.abs(m.d) } };
    } else if (Math.abs(m.a) < tol && Math.abs(m.d) < tol) {
        axes = { x: { to: 'y', sign: sg(m.b), k: Math.abs(m.b) }, y: { to: 'x', sign: sg(m.c), k: Math.abs(m.c) } };
    }
    return { similarity, k, mirrored: dt < 0, axes };
}

// ---- constraint policy ----

// Constraints kept by any similarity transform (values of distance dimensions scale).
const SIMILAR_OK: ReadonlySet<string> = new Set(['par', 'perp', 'tan', 'eq', 'on', 'mid', 'sym', 'symp', 'bis', 'fix',
    'fixent', 'ang', 'angx', 'dist', 'pldist', 'lldist', 'rad', 'dia', 'area', 'arclen', 'minr', 'pcdist', 'lcdist', 'ccdist']);
// Constraints kept by any affine transform (an area scales by the determinant).
const AFFINE_OK: ReadonlySet<string> = new Set(['angx', 'par', 'mid', 'symp', 'fix', 'fixent', 'area']);
const ORIENT: ReadonlySet<string> = new Set(['hor', 'ver', 'horp', 'verp', 'hdist', 'vdist']);
const LENGTH_DIMS: ReadonlySet<string> = new Set(['dist', 'pldist', 'lldist', 'rad', 'dia', 'arclen', 'minr', 'pcdist', 'lcdist',
    'ccdist']);
// Constraints along an axis: they cannot follow every turn.
const oriented = (c: Readonly<Constraint>): boolean => ORIENT.has(c.type)
    || ((c.type === 'pcdist' || c.type === 'ccdist') && c.dir !== 'near');

export interface TransformPlan {
    entities: Id[];
    points: Id[]; // Points that move
    replace: { id: Id; c: NewConstraint }[]; // Orientation constraints converted (H <-> V ...)
    scaled: { id: Id; expr: string }[]; // Driving dimensions whose value changes (plain numbers)
    exprDims: Id[]; // Driving dimensions that would change but hold an expression: refused
    dropOrient: Id[]; // Orientation constraints that cannot follow the rotation / skew
    dropOther: Id[]; // Other inside constraints a non-uniform scale or skew breaks
    linking: Id[]; // Constraints between moved and unmoved geometry (solved with the moved points pinned)
    refused: string | null; // The transform cannot be done at all (reason)
    flipArcs: boolean; // Mirror: arcs swap start and end
    k: number; // Uniform scale factor (radii)
    similarity: boolean;
    toEll: Id[]; // Stretch: circles and arcs that become ellipses and ellipse arcs
    round: Id[]; // Stretch with "keep circles": circles and arcs that stay round
    removed: Id[]; // Constraints that no longer fit a circle turned ellipse (radius, equal, ...)
    closed?: Id[]; // Closed groups moved as a whole (their frame turns: SolveState.followFrames)
}

export interface PlanOptions {
    keepCircles?: boolean; // Stretch / skew keeps circles and arcs round
    scaleExprs?: boolean; // Dimensions holding an expression scale to "(expr)*k" instead of being refused
}

const PLAIN = /^\s*[-+]?(\d+\.?\d*|\.\d+)(e[-+]?\d+)?\s*$/i;
const fmt = (v: number): string => String(Number(v.toPrecision(12)));

// Plan the transform of these entities: which constraints stay, change or must go.
export function planTransform(d: Drawing, entityIds: Iterable<Id>, m: Readonly<Affine>, opts: PlanOptions = {}): TransformPlan {
    const kind = classify(m);
    const ents = new Set<Id>();
    for (const id of entityIds) if (d.entity(id)) ents.add(id);
    const pts = new Set<Id>();
    for (const id of ents) for (const p of entityPointIds(d.entity(id) ?? never())) pts.add(p);
    // Constraints may refer to polyline segments: they move with their polyline.
    const refs = new Set(ents);
    for (const id of ents) {
        const e = d.entity(id);
        if (e?.type === 'polyline') for (const g of e.segs) refs.add(g.id);
    }
    const plan: TransformPlan = {
        entities: [...ents], points: [...pts], replace: [], scaled: [], exprDims: [], dropOrient: [], dropOther: [],
        linking: [], refused: null, flipArcs: kind.mirrored, k: kind.k, similarity: kind.similarity, toEll: [], round: [],
        removed: [],
    };
    // Closed groups wholly in the selection: their inner constraints are in the group's own
    // frame, which turns with it. A closed group stays rigid (no stretch or skew).
    const info = closedInfo(d);
    const moved = new Set([...info.members].filter(([, m]) => m.every((id) => ents.has(id))).map(([g]) => g));
    if (!kind.similarity && moved.size) {
        plan.refused = 'A closed group can only be moved, rotated, mirrored or scaled uniformly';
        return plan;
    }
    plan.closed = [...moved];
    if (!kind.similarity) {
        for (const id of ents) {
            const e = d.entity(id);
            if (e?.type === 'polyline' && e.segs.some((g) => g.k === 'arc')) {
                plan.refused = 'Lines with arc segments can only be scaled uniformly (no stretch or skew)';
                return plan;
            }
            if (e?.type === 'circle' || e?.type === 'arc') (opts.keepCircles ? plan.round : plan.toEll).push(id);
        }
    }
    const toEll = new Set(plan.toEll);
    // Kinds after the transform: an ellipse (arc) for converted circles and arcs.
    const kindOf = (id: Id): string | undefined => (toEll.has(id) ? 'ellipse' : d.geo(id)?.type);
    const ellLike = (id: Id): boolean => ['ellipse', 'ellipseArc'].includes(kindOf(id) ?? '');
    // Constraints on a converted circle that do not fit an ellipse are removed.
    for (const c of d.constraints()) {
        const ce = constraintEntityRefs(c);
        if (!ce.some((e) => toEll.has(e))) continue;
        const fits = c.type === 'on' || c.type === 'fixent' || c.type === 'area'
            || (c.type === 'tan' && ce.every((e) => kindOf(e) === 'line' || ellLike(e)));
        if (!fits) plan.removed.push(c.id);
    }
    // Affine maps keep these when no circle has to stay round: a point on a curve, line
    // tangent to an ellipse, smooth joint of lines and splines.
    const affineKeeps = (c: Readonly<Constraint>): boolean => {
        const ce = constraintEntityRefs(c);
        const kinds = ce.map(kindOf);
        if (c.type === 'on') return ['line', 'ellipse', 'ellipseArc', 'spline'].includes(kinds[0] ?? '');
        if (c.type === 'tan') return ce.every((e) => kindOf(e) === 'line' || ellLike(e));
        if (c.type === 'smooth') return kinds.every((k) => k === 'line' || k === 'spline');
        return false;
    };
    const scaleDim = (c: Readonly<Constraint>, f: number, replaceWith?: NewConstraint): void => {
        if (!isDim(c) || !c.driving || Math.abs(f - 1) < TRANSFORM_EPS) {
            if (replaceWith) plan.replace.push({ id: c.id, c: replaceWith });
            return;
        }
        if (!PLAIN.test(c.expr) && !opts.scaleExprs) {
            plan.exprDims.push(c.id);
            return;
        }
        const expr = PLAIN.test(c.expr) ? fmt(Number(c.expr) * f) : '(' + c.expr + ')*' + fmt(f);
        if (replaceWith && isDimNew(replaceWith)) plan.replace.push({ id: c.id, c: { ...replaceWith, expr } as NewConstraint });
        else plan.scaled.push({ id: c.id, expr });
    };
    for (const c of d.constraints()) {
        if (c.disabled || plan.removed.includes(c.id)) continue;
        const cp = constraintPointRefs(c);
        const ce = constraintEntityRefs(c);
        const involved = new Set(cp);
        for (const e of ce) for (const p of entityPointIds(d.geo(e) ?? never())) involved.add(p);
        const inside = cp.every((p) => pts.has(p)) && ce.every((e) => refs.has(e));
        if (!inside) {
            if ([...involved].some((p) => pts.has(p))) plan.linking.push(c.id);
            continue;
        }
        const ref = isDim(c) && !c.driving;
        const ig = innerGroupOf(info, c);
        if (ig !== null && moved.has(ig) && c.type === 'angx') { // In the group's frame: only a mirror turns it
            if (kind.mirrored && !ref) {
                const expr = PLAIN.test(c.expr) ? fmt((360 - Number(c.expr) % 360) % 360) : '-(' + c.expr + ')';
                plan.replace.push({ id: c.id, c: { ...withoutId(c), expr } });
            }
            continue;
        }
        if (ig !== null && moved.has(ig) && oriented(c)) {
            // In the group's frame: only sizes change, and a mirror turns the local y axis.
            if (c.type === 'vdist' && kind.mirrored) scaleDim(c, kind.k, { ...withoutId(c), a: c.b, b: c.a });
            else if (isDim(c)) scaleDim(c, kind.k);
            continue;
        }
        if (oriented(c) && (kind.similarity || ORIENT.has(c.type))) {
            const ax = kind.axes;
            if (!ax) {
                if (!ref) plan.dropOrient.push(c.id);
                continue;
            }
            const conv = convertOrient(c, ax);
            if (conv === null) continue; // Unchanged
            const f = c.type === 'hdist' ? ax.x.k : c.type === 'vdist' ? ax.y.k : isDim(c) ? kind.k : 1;
            scaleDim(c, f, conv);
            continue;
        }
        if (kind.similarity ? !SIMILAR_OK.has(c.type) : !AFFINE_OK.has(c.type)) {
            if (!kind.similarity && affineKeeps(c)) continue;
            if (!ref) plan.dropOther.push(c.id);
            continue;
        }
        if (c.type === 'angx') { // Turns with the line; a formula or a distortion cannot
            const e = d.geo(c.l);
            if (ref || e?.type !== 'line') continue;
            const a = P(d, e.p1), b = P(d, e.p2), u = applyVec(m, { x: b.x - a.x, y: b.y - a.y });
            const turn = normAngle(Math.atan2(u.y, u.x) - Math.atan2(b.y - a.y, b.x - a.x)) * 180 / Math.PI;
            if (Math.min(turn, 360 - turn) < TRANSFORM_EPS) continue;
            if (kind.similarity && PLAIN.test(c.expr)) {
                plan.replace.push({ id: c.id, c: { ...withoutId(c), expr: fmt((((Number(c.expr) + turn) % 360) + 360) % 360) } });
            } else plan.dropOrient.push(c.id);
            continue;
        }
        if (c.type === 'ang' && kind.mirrored) {
            plan.replace.push({ id: c.id, c: { ...withoutId(c), sgn: c.sgn === 1 ? -1 : 1 } });
            continue;
        }
        if (LENGTH_DIMS.has(c.type)) scaleDim(c, kind.k);
        if (c.type === 'area') scaleDim(c, Math.abs(m.a * m.d - m.b * m.c));
    }
    return plan;
}

function never(): never { throw new Error('Drawing reference missing'); }

function withoutId<C extends Constraint>(c: C): Omit<C, 'id'> {
    const o: Partial<C> = { ...c };
    delete o.id;
    return o as Omit<C, 'id'>;
}

const isDimNew = (c: NewConstraint): c is NewConstraint & { expr: string } => 'expr' in c;

// H/V-type constraint under an axis-aligned map; null when it stays as it is.
function convertOrient(c: Readonly<Constraint>, ax: { x: AxisMap; y: AxisMap }): NewConstraint | null {
    if (c.type === 'pcdist' || c.type === 'ccdist') { // Never negative: only the axis can change
        const to = (c.dir === 'hor' ? ax.x : ax.y).to;
        return { ...withoutId(c), dir: to === 'x' ? 'hor' : 'ver' } as NewConstraint;
    }
    const base = withoutId(c) as unknown as Record<string, unknown>;
    const along = (t: string): AxisMap => (t === 'hor' || t === 'horp' || t === 'hdist' ? ax.x : ax.y);
    const mp = along(c.type);
    const horizontalNow = mp.to === 'x';
    let type = c.type;
    if (c.type === 'hor' || c.type === 'ver') type = horizontalNow ? 'hor' : 'ver';
    else if (c.type === 'horp' || c.type === 'verp') type = horizontalNow ? 'horp' : 'verp';
    else if (c.type === 'hdist' || c.type === 'vdist') type = horizontalNow ? 'hdist' : 'vdist';
    const out: Record<string, unknown> = { ...base, type };
    // A signed distance changes sign when its axis flips: swap the points.
    if ((c.type === 'hdist' || c.type === 'vdist') && mp.sign < 0) {
        out['a'] = c.b;
        out['b'] = c.a;
    }
    if (type === c.type && out['a'] === base['a']) return isDim(c) ? (out as unknown as NewConstraint) : null;
    return out as unknown as NewConstraint;
}

// Inner constraints of a closed group opened after it was turned by `rot` (Phase 13):
// horizontal / vertical meant the group's own axes; in world terms they are converted
// (a quarter turn swaps them) or, at other angles, cannot be kept (null: disable).
export function orientToWorld(c: Readonly<Constraint>, rot: number): NewConstraint | 'keep' | null {
    if (!oriented(c)) return 'keep';
    let kind: TransformKind;
    try {
        kind = classify(rotate(rot));
    } catch {
        return null;
    }
    if (!kind.axes) return null;
    return convertOrient(c, kind.axes) ?? 'keep';
}

// Points of these entities that a fix constraint holds, each with the constraint's id; `whole`:
// entities held with their size.
function fixedIn(d: Drawing, ids: Iterable<Id>): { points: Map<Id, Id>; whole: Map<Id, Id> } {
    const ents = new Set(ids), pts = new Set<Id>();
    for (const id of ents) for (const p of entityPointIds(d.entity(id) ?? never())) pts.add(p);
    const points = new Map<Id, Id>(), whole = new Map<Id, Id>();
    for (const c of d.constraints()) {
        if (c.disabled) continue;
        if (c.type === 'fix' && pts.has(c.p)) points.set(c.p, c.id);
        else if (c.type === 'fixent') {
            const e = d.entity(c.e);
            if (!e) continue;
            for (const p of entityPointIds(e)) if (pts.has(p)) points.set(p, c.id);
            if (ents.has(c.e)) whole.set(c.e, c.id);
        }
    }
    return { points, whole };
}

// The one fixed point of these entities (null: none, or more than one).
export function fixedPoint(d: Drawing, ids: Iterable<Id>): Pt | null {
    const [a, b] = fixedIn(d, ids).points.keys();
    if (a === undefined || b !== undefined) return null;
    const p = P(d, a);
    return { x: p.x, y: p.y };
}

export function hasFixed(d: Drawing, ids: Iterable<Id>): boolean { return fixedIn(d, ids).points.size > 0; }

// A fixed point stays where it is, also when its object is scaled, turned, mirrored or
// distorted (owner 2026-12-23): the transform, moved so that the fixed points keep their
// places. `held`: the constraint that made a move necessary. `why`: it cannot be done.
export function aroundFixed(d: Drawing, ids: Iterable<Id>, m: Readonly<Affine>): { m: Affine; held: Id | null } | { why: string } {
    const { points, whole } = fixedIn(d, ids);
    const [first] = points;
    if (!first) return { m: { ...m }, held: null };
    const p0 = P(d, first[0]), q0 = apply(m, p0);
    const dx = p0.x - q0.x, dy = p0.y - q0.y;
    const off = Math.hypot(dx, dy) > FROZEN_EQ;
    const to = off ? compose(translate(dx, dy), m) : { ...m };
    const names = (list: Iterable<Id>): string => [...new Set(list)].map((id) => {
        const c = d.constraint(id);
        return c ? CONSTRAINT_LABEL[c.type] + ' ' + id : String(id);
    }).join(', ');
    for (const [id] of points) {
        const p = P(d, id), q = apply(to, p);
        if (Math.hypot(p.x - q.x, p.y - q.y) > FROZEN_EQ) {
            return { why: 'The fixed points of the selection cannot all stay in place (' + names(points.values())
                + '). Disable or delete a fix constraint first' };
        }
    }
    const kind = classify(to);
    for (const [id, c] of whole) {
        const t = d.entity(id)?.type;
        if ((t === 'circle' || t === 'ellipse' || t === 'ellipseArc') && !(kind.similarity && Math.abs(kind.k - 1) < TRANSFORM_EPS)) {
            return { why: names([c]) + ' keeps the size of the object. Disable or delete it first' };
        }
    }
    return { m: to, held: off ? first[1] : null };
}

export interface TransformChoices {
    scaleDims: boolean; // User accepted changed dimension values
    drop: boolean; // User accepted disabling the constraints that cannot follow
    dropLinking: boolean; // Disable linking constraints instead of solving them
}

// What the plan needs the user to accept (empty: nothing to ask).
export function planQuestions(p: TransformPlan): { scaleDims: number; drop: number } {
    return { scaleDims: p.scaled.length + p.replace.filter((r) => isDimNew(r.c)).length, drop: p.dropOrient.length
        + p.dropOther.length + p.removed.length };
}

// Apply a plan in a transaction. Constraints that cannot follow are disabled (kept in
// the drawing, owner decision 2026-12-12). Returns the ids of disabled constraints.
export function applyTransform(tx: Tx, m: Readonly<Affine>, plan: TransformPlan, ch: TransformChoices): Id[] {
    if (plan.refused) throw new Error(plan.refused);
    if (plan.exprDims.length) {
        throw new Error('Scaling would change dimension' + (plan.exprDims.length > 1 ? 's ' : ' ') + plan.exprDims.join(', ')
            + ', which hold an expression');
    }
    const q = planQuestions(plan);
    if (q.scaleDims && !ch.scaleDims) throw new Error('Scaling changes ' + q.scaleDims + ' driving dimension value(s)');
    if (q.drop && !ch.drop) throw new Error(q.drop + ' constraint(s) cannot follow this transform');
    const d = tx.drawing;
    // Curve geometry before the points move (ellipses, converted and round circles / arcs).
    const before = new Map<Id, Ell>();
    const angles = new Map<Id, number>(); // Part instances: direction before the move
    for (const id of plan.entities) {
        const e = d.entity(id);
        if (e?.type === 'partRef') angles.set(id, Math.atan2(P(d, e.d).y - P(d, e.b).y, P(d, e.d).x - P(d, e.b).x));
    }
    for (const id of [...plan.entities]) {
        const e = d.entity(id);
        if (e) {
            const g = ellOf(d, e);
            if (g) before.set(id, g);
        }
    }
    for (const id of plan.removed) tx.removeConstraint(id);
    const off = [...plan.dropOrient, ...plan.dropOther, ...(ch.dropLinking ? plan.linking : [])];
    for (const id of off) tx.updateConstraint(id, { disabled: true });
    for (const r of plan.replace) tx.replaceConstraint(r.id, r.c);
    for (const s of plan.scaled) tx.updateConstraint(s.id, { expr: s.expr });
    for (const id of plan.points) {
        const p = d.point(id);
        if (!p) continue;
        const q2 = apply(m, p);
        tx.movePoint(id, q2.x, q2.y);
    }
    const f = (p: Pt): Pt => apply(m, p);
    const toEll = new Set(plan.toEll), round = new Set(plan.round);
    for (const id of plan.entities) {
        const e = d.entity(id);
        const g0 = before.get(id);
        if (e && g0 && (toEll.has(id) || ((e.type === 'ellipse' || e.type === 'ellipseArc') && !plan.similarity))) {
            // The image of an ellipse (or circle) is an ellipse: new major axis end and ratio.
            const g = affineEll(g0, f);
            const me = { x: g.c.x + g.a * Math.cos(g.rot), y: g.c.y + g.a * Math.sin(g.rot) };
            const ratio = g.b / g.a;
            const swap = plan.flipArcs;
            if (e.type === 'circle') {
                tx.replaceEntity(id, { type: 'ellipse', c: e.c, m: tx.addPoint(me.x, me.y), ratio });
            } else if (e.type === 'arc') {
                tx.replaceEntity(id, { type: 'ellipseArc', c: e.c, m: tx.addPoint(me.x, me.y), ratio, s: swap ? e.e : e.s,
                    e: swap ? e.s : e.e });
            } else if (e.type === 'ellipse' || e.type === 'ellipseArc') {
                tx.movePoint(e.m, me.x, me.y);
                tx.updateEntity(id, swap && e.type === 'ellipseArc' ? { ratio, s: e.e, e: e.s } : { ratio });
            }
            if (e.type === 'arc' || e.type === 'ellipseArc') {
                // The ends are the images of the old ends (on the new ellipse).
                const ps = curveAt(g, g.t0), pe = curveAt(g, g.t0 + g.sweep);
                tx.movePoint(swap ? e.e : e.s, ps.x, ps.y);
                tx.movePoint(swap ? e.s : e.e, pe.x, pe.y);
            }
            continue;
        }
        if (e && g0 && round.has(id)) {
            // Kept round: the center follows, the radius takes the mean scale sqrt(|det|).
            const c = f(g0.c), r = g0.a * plan.k;
            if (e.type === 'circle') tx.updateEntity(id, { r });
            if (e.type === 'arc') {
                const at = (q: Pt): Pt => {
                    const v = f(q), l = Math.hypot(v.x - c.x, v.y - c.y) || 1;
                    return { x: c.x + (v.x - c.x) * r / l, y: c.y + (v.y - c.y) * r / l };
                };
                const ps = at(curveAt(g0, g0.t0)), pe = at(curveAt(g0, g0.t0 + g0.sweep));
                tx.movePoint(plan.flipArcs ? e.e : e.s, ps.x, ps.y);
                tx.movePoint(plan.flipArcs ? e.s : e.e, pe.x, pe.y);
                if (plan.flipArcs) tx.updateEntity(id, { s: e.e, e: e.s });
            }
            continue;
        }
        if (e?.type === 'spline' && e.fit) tx.updateEntity(id, { fit: e.fit.map(f) });
        if (e?.type === 'text') tx.updateEntity(id, textPatch(e, m));
        // An image takes the whole map (its frame vectors), so it may stretch, mirror or skew.
        if (e?.type === 'image') tx.updateEntity(id, { ax: applyVec(m, e.ax), ay: applyVec(m, e.ay) });
        if (e?.type === 'partRef') {
            // The direction point goes back to 1 mm from the base, the scale takes the factor,
            // a mirror flips it (SPEC 11.2); a stretch or skew changes its proportions.
            const b = d.point(e.b), q = d.point(e.d);
            if (b && q) {
                const l = Math.hypot(q.x - b.x, q.y - b.y) || 1;
                tx.movePoint(e.d, b.x + (q.x - b.x) / l, b.y + (q.y - b.y) / l);
            }
            if (plan.similarity) tx.updateEntity(id, { scale: e.scale * plan.k, mirror: plan.flipArcs ? !e.mirror : e.mirror });
            else {
                const a0 = angles.get(id) ?? 0, [sh, hf] = e.distort ?? [0, 1];
                const cs = Math.cos(a0), sn = Math.sin(a0), my = e.mirror ? -1 : 1, s = e.scale;
                // Columns of the old placement (rotation x scale x mirror x distortion), mapped.
                const cx = applyVec(m, { x: s * cs, y: s * sn });
                const lx = sh, ly = my * hf;
                const cy = applyVec(m, { x: s * (cs * lx - sn * ly), y: s * (sn * lx + cs * ly) });
                const k = Math.hypot(cx.x, cx.y);
                const ux = cx.x / k, uy = cx.y / k;
                const shear = (cy.x * ux + cy.y * uy) / k, height = (cy.y * ux - cy.x * uy) / k;
                tx.updateEntity(id, { scale: k, mirror: height < 0, distort: [shear, Math.abs(height)] });
            }
        }
        if (e?.type === 'ellipseArc' && plan.flipArcs) tx.updateEntity(id, { s: e.e, e: e.s });
        if (e?.type === 'circle' && Math.abs(plan.k - 1) > TRANSFORM_EPS) tx.updateEntity(id, { r: e.r * plan.k });
        if (e?.type === 'arc' && plan.flipArcs) tx.updateEntity(id, { s: e.e, e: e.s });
        if (e?.type === 'polyline' && plan.flipArcs && e.segs.some((g) => g.k === 'arc')) {
            tx.updateEntity(id, { segs: e.segs.map((g) => (g.k === 'arc' ? { ...g, ccw: !g.ccw } : { ...g })) });
        }
    }
    // Dimension labels turn with the geometry (offsets are relative to the anchor).
    for (const c of d.constraints()) {
        if (!isDim(c) || plan.linking.includes(c.id)) continue;
        const inside = constraintPointRefs(c).every((p) => plan.points.includes(p))
            && constraintEntityRefs(c).every((e) => plan.entities.includes(d.ownerOf(e)));
        if (!inside) continue;
        const v = applyVec(m, { x: c.label[0], y: c.label[1] });
        tx.updateConstraint(c.id, { label: [v.x, v.y] });
    }
    return off;
}

// Circle, arc or ellipse geometry as an ellipse (null for other entities).
// A text keeps its glyph shapes (no stretch or mirror image): its up direction follows
// the map, the baseline is square to it, and the height scales by sqrt(|det|). A mirror
// keeps the text readable (DECISIONS 2026-12-13).
export function textPatch(e: Readonly<TextEnt>, m: Readonly<Affine>): { angle: number; height: number } {
    const up = applyVec(m, { x: -Math.sin(e.angle), y: Math.cos(e.angle) });
    const k = Math.sqrt(Math.abs(det(m)));
    return { angle: normAngle(Math.atan2(up.y, up.x) - Math.PI / 2), height: e.height * k };
}

function ellOf(d: Drawing, e: Readonly<Entity>): Ell | null {
    if (e.type === 'circle') return { k: 'ell', c: P(d, e.c), a: e.r, b: e.r, rot: 0, t0: 0, sweep: 2 * Math.PI };
    if (e.type === 'arc') {
        const g = arcGeom(P(d, e.c), P(d, e.s), P(d, e.e));
        return { k: 'ell', c: g.c, a: g.r, b: g.r, rot: 0, t0: g.a0, sweep: g.sweep };
    }
    if (e.type === 'ellipse' || e.type === 'ellipseArc') return ellShape(d, e);
    return null;
}

// Shape under a transform (previews). Circles and arcs use the uniform factor sqrt(|det|).
const isSimilar = (m: Readonly<Affine>): boolean => {
    const k = Math.sqrt(Math.abs(det(m))), tol = TRANSFORM_EPS * Math.max(k, 1);
    const sg = det(m) < 0 ? -1 : 1;
    return Math.abs(m.a - sg * m.d) <= tol && Math.abs(m.b + sg * m.c) <= tol;
};

// An arc of a path as cubic pieces of at most 45 degrees, in path order (the error is
// below 1e-6 of the radius).
export function arcCubics(g: { c: Pt; r: number; a0: number; sweep: number; rev: boolean }): Cubic[] {
    const n = Math.max(1, Math.ceil(g.sweep / (Math.PI / 4) - 1e-9));
    const st = (g.rev ? -1 : 1) * g.sweep / n, from = g.rev ? g.a0 + g.sweep : g.a0;
    const h = 4 / 3 * Math.tan(st / 4) * g.r;
    const at = (a: number): Pt => ({ x: g.c.x + g.r * Math.cos(a), y: g.c.y + g.r * Math.sin(a) });
    return Array.from({ length: n }, (_, i) => {
        const a = from + i * st, b = a + st, p0 = at(a), p3 = at(b);
        return { k: 'cubic', p0, p1: { x: p0.x - h * Math.sin(a), y: p0.y + h * Math.cos(a) },
            p2: { x: p3.x + h * Math.sin(b), y: p3.y - h * Math.cos(b) }, p3 };
    });
}

// Image of a shape. A stretch or skew turns circles and arcs into ellipses (keepRound: they
// stay round with the mean scale, as the "keep circles round" switch does).
export function transformShape(s: Readonly<Shape>, m: Readonly<Affine>, keepRound = false): Shape {
    const round = keepRound || isSimilar(m);
    if (!round && s.k === 'circle') {
        return affineEll({ k: 'ell', c: s.c, a: s.r, b: s.r, rot: 0, t0: 0, sweep: 2 * Math.PI }, (p) => apply(m, p));
    }
    if (!round && s.k === 'arc') {
        return affineEll({ k: 'ell', c: s.c, a: s.r, b: s.r, rot: 0, t0: s.a0, sweep: s.sweep }, (p) => apply(m, p));
    }
    if (!round && s.k === 'path' && s.parts.some((q) => q.k === 'arc')) {
        return transformShape({ ...s, parts: s.parts.flatMap((q) => (q.k === 'arc' ? arcCubics(q) : [q])) }, m);
    }
    switch (s.k) {
        case 'point': return { k: 'point', p: apply(m, s.p) };
        case 'seg': return { k: 'seg', a: apply(m, s.a), b: apply(m, s.b) };
        case 'circle': return { k: 'circle', c: apply(m, s.c), r: s.r * Math.sqrt(Math.abs(det(m))) };
        case 'arc': {
            const c = apply(m, s.c);
            const p0 = apply(m, { x: s.c.x + s.r * Math.cos(s.a0), y: s.c.y + s.r * Math.sin(s.a0) });
            const p1 = apply(m, { x: s.c.x + s.r * Math.cos(s.a0 + s.sweep), y: s.c.y + s.r * Math.sin(s.a0 + s.sweep) });
            const start = det(m) < 0 ? p1 : p0;
            return { k: 'arc', c, r: s.r * Math.sqrt(Math.abs(det(m))), a0: Math.atan2(start.y - c.y, start.x - c.x), sweep: s.sweep };
        }
        case 'ell': return affineEll(s, (p) => apply(m, p));
        case 'cubic': return { k: 'cubic', p0: apply(m, s.p0), p1: apply(m, s.p1), p2: apply(m, s.p2), p3: apply(m, s.p3) };
        case 'path': return {
            k: 'path', closed: s.closed, parts: s.parts.map((q) => {
                if (q.k === 'seg') return { k: 'seg', a: apply(m, q.a), b: apply(m, q.b) };
                if (q.k === 'cubic') return { k: 'cubic', p0: apply(m, q.p0), p1: apply(m, q.p1), p2: apply(m, q.p2), p3: apply(m, q.p3) };
                const t = transformShape({ k: 'arc', c: q.c, r: q.r, a0: q.a0, sweep: q.sweep }, m);
                return t.k === 'arc' ? { ...t, rev: det(m) < 0 ? !q.rev : q.rev } : t as never;
            }),
        };
    }
}
