// Bridge between the drawing and PlaneGCS (ported from prototype/src/solver.js).
// No DOM. Elements (entities; a polyline counts as its segments) connected through shared
// points and constraints form subsystems (components); each is solved on its own and unconstrained ones are never sent to the
// solver (SPEC 7.3). Fixed points are constants, so they do not connect components.

import type { GcsWrapper, SketchPrimitive } from '@salusoft89/planegcs';
import {
    constraintEntityRefs, constraintPointRefs, CONSTRAINT_LABEL, curveEnds, curveRadius, dimFactor, edgeSpan, enclosedArea, isDim, isEdgeDim, type Constraint, type EdgeDim,
} from '../core/constraints';
import type { Drawing } from '../core/drawing';
import { anchorPoints, closedInfo, innerGroupOf, toLocal, toWorld, type ClosedInfo } from '../core/closedGroups';
import { arcGeom, ellShape, splineNurbs } from '../core/entities';
import { curveDeriv } from '../core/curve';
import { domain, nurbsAt, type Nurbs } from '../core/nurbs';
import { evalExpr, type ParamValues } from '../core/expr';
import { ARC_FOLLOW_EQ, FRAME_ROT_EQ, MIN_LENGTH, FROZEN_EQ } from '../core/tolerance';
import { entityPointIds, isAxis, isReserved, RESERVED_POINTS, type EllipseArcEnt, type EllipseEnt, type Entity, type Id, type Pt } from '../core/types';

const DEG = Math.PI / 180;

// Per-entity DOF analysis (fully constrained coloring) is done for components up to
// this many entities; bigger under-constrained components are colored as a whole.
export const ENTITY_DOF_LIMIT = 400;

export interface Component {
    entities: Id[];
    points: Id[]; // Free (not fixed) points
    fixedPoints: Id[]; // Fixed points used by the component
    constraints: Id[]; // Constraints solved in this component (fix/fixent included)
    active: boolean; // Has constraints or fixed points: sent to the solver
    axes?: Id[]; // Axes its constraints use (Phase 16): constant lines
    rigid?: RigidBody[]; // Closed groups in this component (Phase 13)
}

// A closed group in the outer solve: its points keep their distances and angles, its
// circles and ellipses their sizes.
export interface RigidBody {
    group: Id;
    points: Id[];
    elements: Id[];
}

export interface CompResult {
    ok: boolean;
    status: number; // PlaneGCS SolveStatus of the last pass (-1: not solved)
    dof: number;
    conflicting: Id[]; // Constraint ids
    redundant: Id[];
    points: Map<Id, Pt>; // Solved free points
    radii: Map<Id, number>; // Solved circle radii
    entityFree: Map<Id, number> | null; // Free DOF per entity (0 = fully constrained); null until complete
    freePartial: Map<Id, number>; // Per-entity results computed so far (see Solver.freedomStep)
    error: string | null;
}

export interface Analysis {
    components: { comp: Component; result: CompResult | null; dof: number }[];
    compOf: Map<Id, number>; // Entity id -> index in components
    dof: number; // Whole drawing
    ok: boolean;
    errors: string[];
    conflicting: Set<Id>;
    redundant: Set<Id>;
    frames: Map<Id, number>; // Closed group -> how far the solve turned it (radians)
}

// Extra pull used while dragging (temporary constraints, solved with low priority).
export type DragTarget =
    | { kind: 'point'; id: Id; x: number; y: number }
    | { kind: 'radius'; e: Id; r: number };

export class SolveError extends Error {
    constructor(msg: string, readonly ids: Id[]) {
        super(msg);
        this.name = 'SolveError';
    }
}

// ---- partition ----

class UnionFind {
    private parent = new Map<string, string>();
    find(a: string): string {
        let r = a;
        for (let p = this.parent.get(r); p !== undefined && p !== r; p = this.parent.get(r)) r = p;
        if (!this.parent.has(a)) this.parent.set(a, a);
        let x = a;
        while (x !== r) {
            const n = this.parent.get(x) ?? r;
            this.parent.set(x, r);
            x = n;
        }
        return r;
    }
    union(a: string, b: string): void {
        const ra = this.find(a), rb = this.find(b);
        if (ra !== rb) this.parent.set(ra, rb);
    }
}

const NO_PINS: ReadonlySet<Id> = new Set();

// Solver elements of an entity reference: a whole polyline (area) is its segments.
function elementIds(d: Drawing, id: Id): Id[] {
    const e = d.entity(id);
    return e?.type === 'polyline' ? e.segs.map((g) => g.id) : [id];
}

// Area constraints the solver has no equation for (not on a circle): met by an outer loop
// around the solve (fitAreas).
function loopAreas(d: Drawing, comp: Component): Constraint[] {
    const out: Constraint[] = [];
    for (const id of comp.constraints) {
        const c = d.constraint(id);
        if (c?.type === 'area' && d.geo(c.e)?.type !== 'circle') out.push(c);
    }
    return out;
}

// Points kept constant: fix constraints and all points of fixed entities.
export function fixedPoints(d: Drawing): Set<Id> {
    const out = new Set<Id>(RESERVED_POINTS.keys()); // The origin and the axes
    for (const c of d.constraints()) {
        if (c.disabled) continue;
        if (c.type === 'fix') out.add(c.p);
        else if (c.type === 'fixent') {
            const e = d.geo(c.e);
            if (e) for (const p of entityPointIds(e)) out.add(p);
        }
    }
    for (const p of lockedPoints(d)) out.add(p);
    return out;
}

// Points of locked objects (Phase 16): a locked object stays where it is.
export function lockedPoints(d: Drawing): Set<Id> {
    const out = new Set<Id>();
    for (const e of d.entities()) if (e.locked) for (const p of entityPointIds(e)) out.add(p);
    return out;
}

// `pins`: points held where they are for this solve (a transformed selection, SPEC 6).
// Constraints among pinned points only are checked, not solved (Solver.frozenBroken).
// Inner constraints of closed groups are not part of it (see innerComponents); each closed
// group is one component piece, held rigid.
export function partition(d: Drawing, pins: ReadonlySet<Id> = NO_PINS, info: ClosedInfo = closedInfo(d)): Component[] {
    const fixed = fixedPoints(d), locked = lockedPoints(d);
    for (const p of pins) fixed.add(p);
    const uf = new UnionFind();
    const E = (id: Id): string => 'e' + id;
    for (const e of d.elements()) {
        uf.find(E(e.id));
        for (const p of entityPointIds(e)) if (!fixed.has(p)) uf.union(E(e.id), 'p' + p);
    }
    const bodies = new Map<Id, RigidBody>();
    for (const [g, ents] of info.members) {
        const elements = ents.flatMap((id) => elementIds(d, id)).filter((id) => d.geo(id) !== undefined);
        const first = elements[0];
        if (first === undefined) continue;
        for (const x of elements) uf.union(E(first), E(x));
        const points = new Set<Id>();
        for (const x of elements) for (const p of entityPointIds(d.geo(x) ?? never())) points.add(p);
        bodies.set(g, { group: g, points: [...points], elements });
    }
    const solvable = (c: Readonly<Constraint>): boolean => c.type !== 'fix' && !c.disabled && !(isDim(c) && !c.driving)
        && innerGroupOf(info, c) === null;
    for (const c of d.constraints()) {
        if (!solvable(c)) continue;
        const node = 'c' + c.id;
        uf.find(node);
        for (const e of constraintEntityRefs(c)) if (!isAxis(e)) for (const x of elementIds(d, e)) uf.union(node, E(x));
        for (const p of constraintPointRefs(c)) if (!fixed.has(p)) uf.union(node, 'p' + p);
    }
    const byRoot = new Map<string, Component>();
    const get = (node: string): Component => {
        const r = uf.find(node);
        let comp = byRoot.get(r);
        if (!comp) {
            comp = { entities: [], points: [], fixedPoints: [], constraints: [], active: false };
            byRoot.set(r, comp);
        }
        return comp;
    };
    for (const e of d.elements()) {
        const comp = get(E(e.id));
        comp.entities.push(e.id);
        // A polyline arc segment shares its vertices with the next segment: it is always
        // solved, so a moved vertex takes the arc (its center) along (Phase 5).
        if (e.type === 'arc' && d.ownerOf(e.id) !== e.id) comp.active = true;
        for (const p of entityPointIds(e)) {
            if (fixed.has(p)) {
                if (!comp.fixedPoints.includes(p)) comp.fixedPoints.push(p);
                if (!locked.has(p)) comp.active = true;
            } else if (!comp.points.includes(p)) {
                comp.points.push(p);
            }
        }
    }
    for (const c of d.constraints()) {
        if (c.type === 'fix') continue; // Its point is fixed in every component using it
        if (!solvable(c)) continue;
        const comp = get('c' + c.id);
        comp.constraints.push(c.id);
        comp.active = true;
        for (const p of constraintPointRefs(c)) {
            if (fixed.has(p)) {
                if (!comp.fixedPoints.includes(p)) comp.fixedPoints.push(p);
            } else if (!comp.points.includes(p)) {
                comp.points.push(p);
            }
        }
        for (const x of constraintEntityRefs(c)) if (isAxis(x)) useAxis(d, comp, x);
    }
    // A locked object alone needs no solving; one that holds a free object does.
    for (const comp of byRoot.values()) if (comp.points.length && comp.fixedPoints.some((p) => locked.has(p))) comp.active = true;
    for (const b of bodies.values()) {
        const comp = get(E(b.elements[0] ?? never()));
        (comp.rigid ??= []).push(b);
        comp.active = true;
    }
    return [...byRoot.values()];
}

// An axis in a component: a line through two fixed points.
function useAxis(d: Drawing, comp: Component, id: Id): void {
    const axes = comp.axes ??= [];
    if (axes.includes(id)) return;
    axes.push(id);
    for (const p of entityPointIds(d.geo(id) ?? never())) if (!comp.fixedPoints.includes(p)) comp.fixedPoints.push(p);
}

// The inner part of each closed group: its member geometry and inner constraints, solved
// in the group's frame (points turned by -rot). Fixed points stay where they are.
export function innerComponents(d: Drawing, info: ClosedInfo, pins: ReadonlySet<Id> = NO_PINS): { group: Id; comp: Component }[] {
    const out: { group: Id; comp: Component }[] = [];
    if (info.members.size === 0) return out;
    const fixed = fixedPoints(d);
    for (const p of pins) fixed.add(p);
    const cons = new Map<Id, Id[]>();
    for (const c of d.constraints()) {
        if (c.disabled || (isDim(c) && !c.driving)) continue;
        const g = innerGroupOf(info, c);
        if (g !== null) cons.set(g, [...(cons.get(g) ?? []), c.id]);
    }
    for (const [g, ents] of info.members) {
        const ids = cons.get(g);
        if (!ids) continue;
        const entities = ents.flatMap((id) => elementIds(d, id)).filter((id) => d.geo(id) !== undefined);
        const pts = new Set<Id>();
        for (const x of entities) for (const p of entityPointIds(d.geo(x) ?? never())) pts.add(p);
        out.push({ group: g, comp: { entities, points: [...pts].filter((p) => !fixed.has(p)),
            fixedPoints: [...pts].filter((p) => fixed.has(p)), constraints: ids, active: true } });
    }
    return out;
}

function never(): never { throw new SolveError('Drawing reference missing', []); }

// DOF of a component that is not sent to the solver: 2 per point, 1 per circle radius,
// minus 1 per arc (its end lies on the circle through its start).
export function freeDof(d: Drawing, comp: Component): number {
    let n = 2 * comp.points.length;
    for (const id of comp.entities) {
        const e = d.geo(id);
        if (e?.locked) continue;
        if (e?.type === 'circle' || e?.type === 'ellipse') n += 1; // Radius / ratio
        else if (e?.type === 'arc') n -= 1;
        else if (e?.type === 'ellipseArc') n -= 1; // Ratio, minus both ends on the ellipse
        else if (e?.type === 'partRef') n -= 1; // Direction point 1 mm from the base
    }
    return n;
}

// Entity with a solved size: circle radius or ellipse ratio (CompResult.radii).
export function withSize<E extends Readonly<Entity>>(e: E, v: number): E {
    if (e.type === 'circle') return { ...e, r: v };
    if (e.type === 'ellipse' || e.type === 'ellipseArc') return { ...e, ratio: v };
    return e;
}

// Patch that writes a solved size (CompResult.radii value) to its entity.
export function sizePatch(e: Readonly<Entity>, v: number): { r: number } | { ratio: number } | null {
    if (e.type === 'circle') return { r: v };
    if (e.type === 'ellipse' || e.type === 'ellipseArc') return { ratio: v };
    return null;
}

// ---- primitives ----

const PID = (id: Id): string => 'p' + id;
const EID = (id: Id): string => 'e' + id;

function sharedEnd(a: Readonly<Entity>, b: Readonly<Entity>): Id | null {
    const eb = curveEnds(b);
    for (const p of curveEnds(a)) if (eb.includes(p)) return p;
    return null;
}

// Point that gives the tangent direction of a line or spline at its end v (the other
// line end, the neighbouring pole).
function handleAt(e: Readonly<Entity>, v: Id): Id | null {
    if (e.type === 'line') return e.p1 === v ? e.p2 : e.p1;
    if (e.type === 'spline') return e.poles[0] === v ? e.poles[1] ?? null : e.poles[e.poles.length - 2] ?? null;
    return null;
}

// G1 joint at the shared end v: the tangent directions are parallel.
//   line/spline + line/spline: v lies on the line through both handles
//   line/spline + arc:         the handle direction is perpendicular to the radius at v
//   arc + arc:                 both centers and v are collinear
function smoothPrims(id: string, a: Readonly<Entity>, b: Readonly<Entity>, v: Id): SketchPrimitive[] {
    const ha = handleAt(a, v), hb = handleAt(b, v);
    if (ha !== null && hb !== null) return [{ id, type: 'point_on_line_ppp', p_id: PID(v), lp1_id: PID(ha), lp2_id: PID(hb) }];
    const arcOf = (e: Readonly<Entity>): Id | null => (e.type === 'arc' ? e.c : null);
    const ca = arcOf(a), cb = arcOf(b);
    const h = ha ?? hb, c = ca ?? cb;
    if (h !== null && c !== null) {
        return [{ id, type: 'perpendicular_pppp', l1p1_id: PID(c), l1p2_id: PID(v), l2p1_id: PID(v), l2p2_id: PID(h) }];
    }
    if (ca !== null && cb !== null) return [{ id, type: 'point_on_line_ppp', p_id: PID(v), lp1_id: PID(ca), lp2_id: PID(cb) }];
    return [];
}

const isEll = (e: Readonly<Entity>): e is Readonly<EllipseEnt | EllipseArcEnt> => e.type === 'ellipse' || e.type === 'ellipseArc';

// Two points mirrored about a line. A point that its own curve already half places (the
// center of an arc whose ends are mirrored, the end of an elliptic arc whose ellipse is)
// gets only the half that is left, so mirrored objects are not over-constrained.
function symmetricPrims(d: Drawing, c: Readonly<Constraint & { type: 'sym' }>, id: string,
    all: readonly Readonly<Constraint>[]): SketchPrimitive[] {
    const l = ent(d, c.l);
    const t = l.type === 'line' ? halfPlaced(d, c.a, c.b, c.l, all) : null;
    if (!t || l.type !== 'line') return [{ id, type: 'p2p_symmetric_ppl', p1_id: PID(c.a), p2_id: PID(c.b), l_id: EID(c.l) }];
    const p = P(d, l.p1), q = P(d, l.p2), L = Math.hypot(q.x - p.x, q.y - p.y) || 1;
    const along = Math.abs((t.x * (q.x - p.x) + t.y * (q.y - p.y)) / L / (Math.hypot(t.x, t.y) || 1));
    const ids = { l1p1_id: PID(c.a), l1p2_id: PID(c.b), l2p1_id: PID(l.p1), l2p2_id: PID(l.p2) };
    return [along > Math.SQRT1_2 ? { id, type: 'perpendicular_pppp', ...ids } : { id, type: 'midpoint_on_line_pppp', ...ids }];
}

// The direction point b can still go in (world), when its curve and the other mirrored
// points place it but for that; else null.
function halfPlaced(d: Drawing, a: Id, b: Id, axis: Id, all: readonly Readonly<Constraint>[]): Pt | null {
    const pair = (p: Id, q: Id): boolean => p === q || all.some((o) => o.type === 'sym' && !o.disabled && o.l === axis
        && ((o.a === p && o.b === q) || (o.a === q && o.b === p)));
    const owner = (p: Id): readonly Readonly<Entity>[] => d.curvesAt(p);
    for (const x of owner(a)) {
        for (const y of owner(b)) {
            if (x.type === 'arc' && y.type === 'arc' && x.c === a && y.c === b) {
                if ((pair(x.s, y.e) && pair(x.e, y.s)) || (pair(x.s, y.s) && pair(x.e, y.e))) {
                    const s = P(d, y.s), e = P(d, y.e);
                    return { x: -(e.y - s.y), y: e.x - s.x }; // Along the middle normal of the ends
                }
            }
            if (x.type === 'ellipseArc' && y.type === 'ellipseArc' && (b === y.s || b === y.e) && (a === x.s || a === x.e)
                && pair(x.c, y.c) && pair(x.m, y.m)) {
                const o = P(d, y.c), m = P(d, y.m), w = P(d, b), r = Math.hypot(m.x - o.x, m.y - o.y) || 1;
                const u = { x: (m.x - o.x) / r, y: (m.y - o.y) / r }, v = { x: -u.y, y: u.x };
                const cu = ((w.x - o.x) * u.x + (w.y - o.y) * u.y) / r, sv = ((w.x - o.x) * v.x + (w.y - o.y) * v.y) / (r * y.ratio);
                return { x: -sv * r * u.x + cu * r * y.ratio * v.x, y: -sv * r * u.y + cu * r * y.ratio * v.y };
            }
        }
    }
    return null;
}

// Line l halves the angle between l1 and l2: the same (free) angle from l1 to l and from l
// to l2, and l starts on both lines, at their corner. Lines have no direction here: l2 is
// taken the way round that fits the present position.
function bisectorPrims(d: Drawing, c: Readonly<Constraint & { type: 'bis' }>, id: string): SketchPrimitive[] {
    const l = ent(d, c.l), a = ent(d, c.l1), b = ent(d, c.l2);
    if (l.type !== 'line' || a.type !== 'line' || b.type !== 'line') return [];
    const dir = (e: typeof l): number => {
        const p = P(d, e.p1), q = P(d, e.p2);
        return Math.atan2(q.y - p.y, q.x - p.x);
    };
    const wrap = (x: number): number => Math.atan2(Math.sin(x), Math.cos(x));
    const t = wrap(dir(l) - dir(a));
    const flip = Math.abs(wrap(dir(b) - dir(l) - t)) > Math.PI / 2;
    const [b1, b2] = flip ? [b.p2, b.p1] : [b.p1, b.p2];
    const ang = FREE + 't' + c.id;
    const out: SketchPrimitive[] = [
        { id: ang, type: 'param', value: t } as unknown as SketchPrimitive,
        { id, type: 'l2l_angle_pppp', l1p1_id: PID(a.p1), l1p2_id: PID(a.p2), l2p1_id: PID(l.p1), l2p2_id: PID(l.p2), angle: ang },
        { id: id + 'b', type: 'l2l_angle_pppp', l1p1_id: PID(l.p1), l1p2_id: PID(l.p2), l2p1_id: PID(b1), l2p2_id: PID(b2), angle: ang },
    ];
    [a, b].forEach((e, i) => {
        if (entityPointIds(e).includes(l.p1)) return;
        out.push({ id: id + 'p' + i, type: 'point_on_line_pl', p_id: PID(l.p1), l_id: EID(e.id) });
    });
    return out;
}

// Free solver parameter (name prefix): pushed unfixed before the primitives (runOnce).
const FREE = 'free:';

// Parameter of the point on a NURBS nearest to q (sampled), as the start value of a point
// on spline constraint.
function nurbsParamNear(n: Nurbs, q: Pt): number {
    const [u0, u1] = domain(n);
    let best = u0, bd = Infinity;
    for (let i = 0; i <= 400; i++) {
        const u = u0 + (u1 - u0) * i / 400;
        const p = nurbsAt(n, u);
        const dd = Math.hypot(p.x - q.x, p.y - q.y);
        if (dd < bd) {
            bd = dd;
            best = u;
        }
    }
    return best;
}

// Knot vector as PlaneGCS wants it: distinct values with multiplicities.
function knotMult(knots: readonly number[]): { knots: number[]; mult: number[] } {
    const k: number[] = [], m: number[] = [];
    for (const x of knots) {
        if (k.length && Math.abs((k[k.length - 1] ?? 0) - x) < 1e-12) m[m.length - 1] = (m[m.length - 1] ?? 0) + 1;
        else {
            k.push(x);
            m.push(1);
        }
    }
    return { knots: k, mult: m };
}

// Value of a dimension in mm (mm^2, degrees): its expression is in the drawing's display unit.
function value(d: Drawing, c: Readonly<Constraint>, values: ParamValues): number {
    if (!isDim(c)) return NaN;
    try {
        return evalExpr(c.expr, values) * dimFactor(c, d.settings.unit);
    } catch (e) {
        throw new SolveError(CONSTRAINT_LABEL[c.type] + ' ' + c.id + ': ' + (e instanceof Error ? e.message : String(e)), [c.id]);
    }
}

function ent(d: Drawing, id: Id): Readonly<Entity> {
    const e = d.geo(id);
    if (!e) throw new SolveError('Entity ' + id + ' missing', []);
    return e;
}

// Distance to the edge of a circle (Phase 19): k * D + s1 * r1 + s2 * r2 = value, with the
// distance D of the centers (or of the center from the line) as a free parameter and a chain
// of differences for the sum. Which way round the two are is taken from the drawing.
function edgePrims(d: Drawing, c: Readonly<EdgeDim>, id: string, v: number): SketchPrimitive[] {
    const g = edgeSpan(d, c), out: SketchPrimitive[] = [];
    let n = 0;
    const free = (val: number): string => {
        const name = FREE + 'e' + String(n++) + '_' + c.id;
        out.push({ id: name, type: 'param', value: val } as unknown as SketchPrimitive);
        return name;
    };
    const center = (e: Id): Id => {
        const x = ent(d, e);
        if (x.type !== 'circle' && x.type !== 'arc') throw new SolveError(CONSTRAINT_LABEL[c.type] + ' ' + c.id + ' does not fit its geometry', [c.id]);
        return x.c;
    };
    const e2 = c.type === 'ccdist' ? c.e2 : c.e, q = center(e2);
    const p = c.type === 'ccdist' ? center(c.e1) : c.type === 'pcdist' ? c.p : null;
    const Q = P(d, q), radius = (e: Id): { o_id: string; prop: 'radius' } => ({ o_id: EID(e), prop: 'radius' });
    let sum: string | null = null, at = 0; // The sum so far, and its value now
    const A0 = p === null ? null : P(d, p);
    const one = c.type !== 'lcdist' && c.dir === 'near' && A0 !== null && Math.hypot(Q.x - A0.x, Q.y - A0.y) < MIN_LENGTH;
    if (!one) { // Around one center there is no distance between them
        const dir = c.type === 'lcdist' ? 'near' : c.dir;
        const D = (g.signed - (c.type === 'ccdist' ? g.s1 * curveRadius(d, c.e1) : 0) - g.s2 * curveRadius(d, e2)) / g.k;
        const full = free(D);
        if (c.type === 'lcdist') out.push({ id: id + 'd', type: 'p2l_distance', p_id: PID(q), l_id: EID(c.l), distance: full });
        else if (p !== null && dir === 'near') out.push({ id: id + 'd', type: 'p2p_distance', p1_id: PID(p), p2_id: PID(q), distance: full });
        else if (p !== null) {
            const prop = dir === 'hor' ? 'x' : 'y', A = P(d, p), back = dir === 'hor' ? Q.x < A.x : Q.y < A.y;
            out.push({ id: id + 'd', type: 'difference', param1: { o_id: PID(back ? q : p), prop }, param2: { o_id: PID(back ? p : q), prop }, difference: full });
        }
        sum = full;
        at = D;
        if (g.k !== 1) { // Half of it: what is left after taking it away is the same
            at = D / 2;
            sum = free(at);
            out.push({ id: id + 'h', type: 'difference', param1: sum, param2: full, difference: sum });
        }
    }
    const add = (s: number, e: Id, tag: string): void => {
        if (s === 0) return;
        const r = curveRadius(d, e);
        const from: string | number = sum ?? 0, to = free(at + s * r);
        // to = from + s * r
        out.push({ id: id + tag, type: 'difference', param1: s > 0 ? from : to, param2: s > 0 ? to : from, difference: radius(e) });
        sum = to;
        at += s * r;
    };
    if (c.type === 'ccdist') add(g.s1, c.e1, 'p');
    add(g.s2, e2, 'q');
    if (sum !== null) out.push({ id, type: 'equal', param1: sum, param2: g.signed < 0 ? -v : v });
    return out;
}

// PlaneGCS primitives of one constraint.
function constraintPrims(d: Drawing, c: Readonly<Constraint>, values: ParamValues, all: readonly Readonly<Constraint>[]): SketchPrimitive[] {
    const id = 'c' + c.id;
    switch (c.type) {
        case 'hor': return [{ id, type: 'horizontal_l', l_id: EID(c.l) }];
        case 'ver': return [{ id, type: 'vertical_l', l_id: EID(c.l) }];
        case 'horp': return [{ id, type: 'horizontal_pp', p1_id: PID(c.a), p2_id: PID(c.b) }];
        case 'verp': return [{ id, type: 'vertical_pp', p1_id: PID(c.a), p2_id: PID(c.b) }];
        case 'par': return [{ id, type: 'parallel', l1_id: EID(c.l1), l2_id: EID(c.l2) }];
        case 'perp': return [{ id, type: 'perpendicular_ll', l1_id: EID(c.l1), l2_id: EID(c.l2) }];
        case 'eq': {
            const a = ent(d, c.e1), b = ent(d, c.e2);
            if (a.type === 'line' && b.type === 'line') return [{ id, type: 'equal_length', l1_id: EID(a.id), l2_id: EID(b.id) }];
            if (a.type === 'circle' && b.type === 'circle') return [{ id, type: 'equal_radius_cc', c1_id: EID(a.id), c2_id: EID(b.id) }];
            if (a.type === 'arc' && b.type === 'arc') return [{ id, type: 'equal_radius_aa', a1_id: EID(a.id), a2_id: EID(b.id) }];
            if (a.type === 'circle' && b.type === 'arc') return [{ id, type: 'equal_radius_ca', c1_id: EID(a.id), a2_id: EID(b.id) }];
            if (a.type === 'arc' && b.type === 'circle') return [{ id, type: 'equal_radius_ca', c1_id: EID(b.id), a2_id: EID(a.id) }];
            if (isEll(a) && isEll(b)) {
                // Both radii. The major one follows from mirrored centers and axis ends (Symmetric).
                const out: SketchPrimitive[] = [{ id, type: 'equal', param1: { o_id: EID(a.id), prop: 'radmin' },
                    param2: { o_id: EID(b.id), prop: 'radmin' } }];
                const mirrored = (p: Id, q: Id): boolean => all.some((o) => o.type === 'sym' && !o.disabled
                    && ((o.a === p && o.b === q) || (o.a === q && o.b === p)));
                if (!(mirrored(a.c, b.c) && mirrored(a.m, b.m))) {
                    out.push({ id: FREE + 'a' + c.id, type: 'param', value: ellShape(d, a).a } as unknown as SketchPrimitive,
                        { id: id + 'a', type: 'p2p_distance', p1_id: PID(a.c), p2_id: PID(a.m), distance: FREE + 'a' + c.id },
                        { id: id + 'b', type: 'p2p_distance', p1_id: PID(b.c), p2_id: PID(b.m), distance: FREE + 'a' + c.id });
                }
                return out;
            }
            break;
        }
        case 'tan': {
            let a = ent(d, c.e1), b = ent(d, c.e2);
            if (b.type === 'line') [a, b] = [b, a];
            // Tangency at a shared end point: a curve-curve tangent equation plus the shared
            // point is rank deficient at the solution, so use one equivalent equation:
            //   line-arc: the line is perpendicular to the radius through the shared point
            //   arc-arc:  both centers and the shared point are collinear
            const shared = sharedEnd(a, b);
            if (shared !== null && a.type === 'line' && b.type === 'arc') {
                return [{ id, type: 'perpendicular_pppp', l1p1_id: PID(a.p1), l1p2_id: PID(a.p2), l2p1_id: PID(b.c), l2p2_id: PID(shared) }];
            }
            if (shared !== null && a.type === 'arc' && b.type === 'arc') {
                return [{ id, type: 'point_on_line_ppp', p_id: PID(b.c), lp1_id: PID(a.c), lp2_id: PID(shared) }];
            }
            //   line-ellipse arc: the directions at the shared point are the same or opposite
            if (shared !== null && a.type === 'line' && b.type === 'ellipseArc') {
                const g = ellShape(d, b), n = curveDeriv(g, shared === b.s ? g.t0 : g.t0 + g.sweep);
                const p1 = P(d, a.p1), p2 = P(d, a.p2);
                const same = n.x * (p2.x - p1.x) + n.y * (p2.y - p1.y) >= 0;
                return [{ id, type: 'angle_via_point', crv1_id: EID(a.id), crv2_id: EID(b.id), p_id: PID(shared), angle: same ? 0 : Math.PI }];
            }
            if (a.type === 'line' && (b.type === 'ellipse' || b.type === 'ellipseArc')) {
                return [{ id, type: 'tangent_le', l_id: EID(a.id), e_id: EID(b.id) }];
            }
            if (a.type === 'line' && b.type === 'circle') return [{ id, type: 'tangent_lc', l_id: EID(a.id), c_id: EID(b.id) }];
            if (a.type === 'line' && b.type === 'arc') return [{ id, type: 'tangent_la', l_id: EID(a.id), a_id: EID(b.id) }];
            if (a.type === 'circle' && b.type === 'circle') return [{ id, type: 'tangent_cc', c1_id: EID(a.id), c2_id: EID(b.id) }];
            if (a.type === 'arc' && b.type === 'arc') return [{ id, type: 'tangent_aa', a1_id: EID(a.id), a2_id: EID(b.id) }];
            if (a.type === 'circle' && b.type === 'arc') return [{ id, type: 'tangent_ca', c_id: EID(a.id), a_id: EID(b.id) }];
            if (a.type === 'arc' && b.type === 'circle') return [{ id, type: 'tangent_ca', c_id: EID(b.id), a_id: EID(a.id) }];
            break;
        }
        case 'on': {
            const e = ent(d, c.e);
            if (e.type === 'line') return [{ id, type: 'point_on_line_pl', p_id: PID(c.p), l_id: EID(e.id) }];
            if (e.type === 'circle') return [{ id, type: 'point_on_circle', p_id: PID(c.p), c_id: EID(e.id) }];
            if (e.type === 'arc') return [{ id, type: 'point_on_arc', p_id: PID(c.p), a_id: EID(e.id) }];
            if (e.type === 'ellipse' || e.type === 'ellipseArc') return [{ id, type: 'point_on_ellipse', p_id: PID(c.p), e_id: EID(e.id) }];
            if (e.type === 'spline') {
                const u = nurbsParamNear(splineNurbs(d, e), P(d, c.p));
                return [
                    { id: FREE + 'u' + c.id, type: 'param', value: u } as unknown as SketchPrimitive,
                    { id, type: 'point_on_bspline', p_id: PID(c.p), b_id: EID(e.id), pointparam: FREE + 'u' + c.id },
                ];
            }
            break;
        }
        case 'smooth': {
            const a = ent(d, c.e1), b = ent(d, c.e2);
            const v = sharedEnd(a, b);
            if (v !== null) {
                const out = smoothPrims(id, a, b, v);
                if (out.length) return out;
            }
            break;
        }
        case 'mid': {
            const l = ent(d, c.l);
            if (l.type === 'line') return [{ id, type: 'p2p_symmetric_ppp', p1_id: PID(l.p1), p2_id: PID(l.p2), p_id: PID(c.p) }];
            break;
        }
        case 'sym': return symmetricPrims(d, c, id, all);
        case 'symp': return [{ id, type: 'p2p_symmetric_ppp', p1_id: PID(c.a), p2_id: PID(c.b), p_id: PID(c.p) }];
        case 'bis': return bisectorPrims(d, c, id);
        case 'fix': return [];
        case 'fixent': {
            const e = ent(d, c.e);
            // Points are fixed parameters; a circle also keeps its radius, an ellipse its minor radius.
            if (e.type === 'circle') return [{ id, type: 'circle_radius', c_id: EID(e.id), radius: e.r }];
            if (e.type === 'ellipse' || e.type === 'ellipseArc') return [radminFix(id, d, e)];
            return [];
        }
        case 'dist': return [{ id, type: 'p2p_distance', p1_id: PID(c.a), p2_id: PID(c.b), distance: value(d, c, values) }];
        case 'hdist':
        case 'vdist': {
            const prop = c.type === 'hdist' ? 'x' : 'y';
            return [{
                id, type: 'difference', param1: { o_id: PID(c.a), prop }, param2: { o_id: PID(c.b), prop },
                difference: value(d, c, values),
            }];
        }
        case 'pldist': return [{ id, type: 'p2l_distance', p_id: PID(c.p), l_id: EID(c.l), distance: value(d, c, values) }];
        case 'lldist': {
            const l2 = ent(d, c.l2);
            if (l2.type !== 'line') break;
            const out: SketchPrimitive[] = [{ id, type: 'p2l_distance', p_id: PID(l2.p1), l_id: EID(c.l1), distance: value(d, c, values) }];
            // The distance implies parallel lines unless a parallel constraint says so already.
            const par = all.some((o) => o.type === 'par' && !o.disabled && ((o.l1 === c.l1 && o.l2 === c.l2) || (o.l1 === c.l2 && o.l2 === c.l1)));
            if (!par) out.push({ id: id + 'p', type: 'parallel', l1_id: EID(c.l1), l2_id: EID(c.l2) });
            return out;
        }
        case 'pcdist':
        case 'lcdist':
        case 'ccdist': return edgePrims(d, c, id, value(d, c, values));
        case 'minr': {
            const v = value(d, c, values);
            if (!(v > 0)) throw new SolveError('Minor radius ' + c.id + ' must be greater than zero', [c.id]);
            return [{ id, type: 'equal', param1: { o_id: EID(c.e), prop: 'radmin' }, param2: v }];
        }
        case 'rad':
        case 'dia': {
            const e = ent(d, c.e);
            const v = value(d, c, values);
            if (e.type === 'circle') {
                return [c.type === 'rad' ? { id, type: 'circle_radius', c_id: EID(e.id), radius: v }
                    : { id, type: 'circle_diameter', c_id: EID(e.id), diameter: v }];
            }
            if (e.type === 'arc') {
                return [c.type === 'rad' ? { id, type: 'arc_radius', a_id: EID(e.id), radius: v }
                    : { id, type: 'arc_diameter', a_id: EID(e.id), diameter: v }];
            }
            break;
        }
        case 'ang':
            return [{ id, type: 'l2l_angle_ll', l1_id: EID(c.l1), l2_id: EID(c.l2), angle: c.sgn * value(d, c, values) * DEG }];
        case 'angx': {
            const e = ent(d, c.l);
            if (e.type !== 'line') break;
            return [{ id, type: 'p2p_angle', p1_id: PID(e.p1), p2_id: PID(e.p2), angle: value(d, c, values) * DEG }];
        }
        case 'area': {
            const e = ent(d, c.e);
            const v = value(d, c, values);
            if (!(v > 0)) throw new SolveError('Area ' + c.id + ' must be greater than zero', [c.id]);
            // A circle has an exact equation; other shapes are fitted around the solve (fitAreas).
            if (e.type === 'circle') return [{ id, type: 'circle_radius', c_id: EID(e.id), radius: Math.sqrt(v / Math.PI) }];
            return [];
        }
        case 'arclen': {
            const v = value(d, c, values);
            if (!(v > 0)) throw new SolveError('Arc length ' + c.id + ' must be greater than zero', [c.id]);
            return [{ id, type: 'arc_length', a_id: EID(c.e), dist: v }];
        }
    }
    throw new SolveError(CONSTRAINT_LABEL[c.type] + ' ' + c.id + ' does not fit its geometry', [c.id]);
}

export interface BuildOptions {
    drag?: readonly DragTarget[];
    fixEntity?: Id; // Per-entity DOF test: fix this entity's points (and radius)
    hold?: Hold;
    still?: readonly Still[]; // Coordinates kept while a node is dragged
    check?: boolean; // One constraint solved alone, to see if it holds (frozenBroken)
}

// A move keeps shapes (owner 2026-12-15, Phase 16): circles, arcs and ellipses keep their
// size, `move` points keep their places relative to each other, and `stay` points stay.
export interface Still {
    p: Id;
    axis: 'x' | 'y';
    v: number;
}

export interface Hold {
    move: ReadonlySet<Id>;
    stay?: ReadonlySet<Id>;
}

// A constraint on locked circles or ellipses only: nothing to solve, it is checked instead.
function lockedWhole(d: Drawing, c: Readonly<Constraint>, fixed: ReadonlySet<Id>): boolean {
    const ents = constraintEntityRefs(c);
    return ents.some((e) => hasSize(d.geo(e))) && ents.every((e) => isAxis(e) || d.geo(e)?.locked === true)
        && constraintPointRefs(c).every((p) => fixed.has(p));
}

const hasSize = (e: Readonly<Entity> | undefined): boolean => e?.type === 'circle' || (e !== undefined && isEll(e));

// A constraint among points that move together holds by itself (left out of the solve: the
// solver does not follow a pull well with many redundant equations).
function movesWhole(d: Drawing, c: Readonly<Constraint>, move: ReadonlySet<Id>): boolean {
    return c.type !== 'fix' && c.type !== 'fixent' && constraintPointRefs(c).every((p) => move.has(p))
        && constraintEntityRefs(c).every((e) => !isAxis(e) && elementPoints(d, e).every((p) => move.has(p)));
}

function elementPoints(d: Drawing, id: Id): Id[] {
    const e = d.geo(id);
    return e ? entityPointIds(e) : [];
}

function holdPrims(d: Drawing, comp: Component, h: Hold): SketchPrimitive[] {
    const out: SketchPrimitive[] = [];
    const [a, ...rest] = [...comp.points, ...comp.fixedPoints].filter((p) => h.move.has(p));
    if (a !== undefined) {
        const pa = P(d, a);
        for (const p of rest) {
            const q = P(d, p);
            out.push({ id: 'hx' + p, type: 'difference', param1: { o_id: PID(a), prop: 'x' }, param2: { o_id: PID(p), prop: 'x' }, difference: q.x - pa.x },
                { id: 'hy' + p, type: 'difference', param1: { o_id: PID(a), prop: 'y' }, param2: { o_id: PID(p), prop: 'y' }, difference: q.y - pa.y });
        }
    }
    const rigid = new Set((comp.rigid ?? []).filter((b) => !b.points.every((p) => h.move.has(p))).flatMap((b) => b.elements));
    for (const id of comp.entities) {
        const e = d.geo(id);
        if (!e || rigid.has(id)) continue;
        if (e.type === 'circle') out.push({ id: 'hr' + id, type: 'circle_radius', c_id: EID(id), radius: e.r });
        else if (e.type === 'arc' && !(h.move.has(e.c) && h.move.has(e.s) && h.move.has(e.e))) {
            const c = P(d, e.c), s = P(d, e.s);
            out.push({ id: 'hr' + id, type: 'arc_radius', a_id: EID(id), radius: Math.hypot(s.x - c.x, s.y - c.y) });
        } else if (isEll(e)) {
            out.push(radminFix('hr' + id, d, e));
            if (h.move.has(e.c) && h.move.has(e.m)) continue;
            const c = P(d, e.c), m = P(d, e.m);
            out.push({ id: 'hm' + id, type: 'p2p_distance', p1_id: PID(e.c), p2_id: PID(e.m), distance: Math.hypot(m.x - c.x, m.y - c.y) },
                { id: 'ha' + id, type: 'p2p_angle', p1_id: PID(e.c), p2_id: PID(e.m), angle: Math.atan2(m.y - c.y, m.x - c.x) });
        }
    }
    for (const p of comp.points) {
        if (!h.stay?.has(p)) continue;
        const q = P(d, p);
        out.push({ id: 'sx' + p, type: 'coordinate_x', p_id: PID(p), x: q.x }, { id: 'sy' + p, type: 'coordinate_y', p_id: PID(p), y: q.y });
    }
    return out;
}

// Minor radius of an ellipse held at its current value.
function radminFix(id: string, d: Drawing, e: Readonly<EllipseEnt | EllipseArcEnt>): SketchPrimitive {
    const g = ellShape(d, e);
    return { id, type: 'equal', param1: { o_id: EID(e.id), prop: 'radmin' }, param2: g.b };
}

export function buildPrims(d: Drawing, comp: Component, values: ParamValues, opts: BuildOptions = {}): SketchPrimitive[] {
    const prims: SketchPrimitive[] = [];
    // Splines are solver curves only when a point lies on them; otherwise their poles are
    // plain points.
    const onSplines = new Set<Id>();
    for (const cid of comp.constraints) {
        const c = d.constraint(cid);
        if (c?.type === 'on' && d.geo(c.e)?.type === 'spline') onSplines.add(c.e);
    }
    const fixed = new Set(comp.fixedPoints);
    const testEnt = opts.fixEntity !== undefined ? d.geo(opts.fixEntity) : undefined;
    if (testEnt) for (const p of entityPointIds(testEnt)) fixed.add(p);
    for (const pid of [...comp.points, ...comp.fixedPoints]) {
        const p = d.point(pid);
        if (!p) throw new SolveError('Point ' + pid + ' missing', []);
        prims.push({ id: PID(pid), type: 'point', x: p.x, y: p.y, fixed: fixed.has(pid) });
    }
    for (const id of [...comp.axes ?? [], ...comp.entities]) {
        const e = ent(d, id);
        if (e.type === 'line') {
            prims.push({ id: EID(id), type: 'line', p1_id: PID(e.p1), p2_id: PID(e.p2) });
        } else if (e.type === 'circle') {
            prims.push({ id: EID(id), type: 'circle', c_id: PID(e.c), radius: e.r });
        } else if (e.type === 'arc') {
            const g = arcGeom(P(d, e.c), P(d, e.s), P(d, e.e));
            prims.push({
                id: EID(id), type: 'arc', c_id: PID(e.c), start_id: PID(e.s), end_id: PID(e.e), radius: g.r,
                start_angle: g.a0, end_angle: g.a0 + g.sweep,
            });
            prims.push({ id: 'r' + id, type: 'arc_rules', a_id: EID(id) });
        } else if (e.type === 'ellipse' || e.type === 'ellipseArc') {
            // PlaneGCS ellipse: center, focus and minor radius. The stored major axis end m
            // and an opposite end (auxiliary) are aligned to the major diameter.
            const g = ellShape(d, e);
            const u = { x: Math.cos(g.rot), y: Math.sin(g.rot) };
            const fd = Math.sqrt(Math.max(0, g.a * g.a - g.b * g.b));
            prims.push({ id: 'f' + id, type: 'point', x: g.c.x + u.x * fd, y: g.c.y + u.y * fd, fixed: false });
            prims.push({ id: 'n' + id, type: 'point', x: g.c.x - u.x * g.a, y: g.c.y - u.y * g.a, fixed: false });
            if (e.type === 'ellipse') {
                prims.push({ id: EID(id), type: 'ellipse', c_id: PID(e.c), focus1_id: 'f' + id, radmin: g.b });
            } else {
                prims.push({
                    id: EID(id), type: 'arc_of_ellipse', c_id: PID(e.c), focus1_id: 'f' + id, start_id: PID(e.s), end_id: PID(e.e),
                    start_angle: g.t0, end_angle: g.t0 + g.sweep, radmin: g.b,
                });
                prims.push({ id: 'r' + id, type: 'arc_of_ellipse_rules', a_id: EID(id) });
            }
            prims.push({ id: 'm' + id, type: 'internal_alignment_ellipse_major_diameter', e_id: EID(id), p1_id: PID(e.m), p2_id: 'n' + id });
        } else if (e.type === 'partRef') {
            // A part instance is rigid: its direction point stays 1 mm from its base (SPEC 11.2).
            prims.push({ id: 'k' + id, type: 'p2p_distance', p1_id: PID(e.b), p2_id: PID(e.d), distance: 1 });
        } else if (e.type === 'spline' && onSplines.has(id)) {
            const km = knotMult(e.knots);
            prims.push({
                id: EID(id), type: 'bspline', pole_ids: e.poles.map(PID), weights: [...e.weights], knots: km.knots, mult: km.mult,
                degree: e.degree, periodic: false,
            });
        }
    }
    const all = d.constraints();
    for (const cid of comp.constraints) {
        const c = d.constraint(cid);
        if (c && !(opts.hold && movesWhole(d, c, opts.hold.move)) && (opts.check || !lockedWhole(d, c, fixed))) prims.push(...constraintPrims(d, c, values, all));
    }
    for (const b of comp.rigid ?? []) if (!opts.hold || !b.points.every((p) => opts.hold?.move.has(p))) prims.push(...rigidPrims(d, b));
    if (!opts.check && !opts.hold) {
        const held = new Set(all.flatMap((c) => (c.type === 'fixent' && !c.disabled ? [c.e] : [])));
        for (const id of comp.entities) { // A locked circle or ellipse keeps its size
            const e = d.geo(id);
            if (!e?.locked || held.has(id)) continue;
            if (e.type === 'circle') prims.push({ id: 'lk' + id, type: 'circle_radius', c_id: EID(id), radius: e.r });
            else if (isEll(e)) prims.push(radminFix('lk' + id, d, e));
        }
    }
    if (testEnt?.type === 'circle') prims.push({ id: 'tr', type: 'circle_radius', c_id: EID(testEnt.id), radius: testEnt.r });
    if (testEnt && (testEnt.type === 'ellipse' || testEnt.type === 'ellipseArc')) prims.push(radminFix('tr', d, testEnt));
    if (opts.hold) prims.push(...holdPrims(d, comp, opts.hold));
    for (const s of opts.still ?? []) {
        if (!comp.points.includes(s.p)) continue;
        prims.push(s.axis === 'x' ? { id: 'bx' + s.p, type: 'coordinate_x', p_id: PID(s.p), x: s.v }
            : { id: 'by' + s.p, type: 'coordinate_y', p_id: PID(s.p), y: s.v });
    }
    (opts.drag ?? []).forEach((t, i) => {
        if (t.kind === 'point') {
            prims.push({ id: 't' + i + 'x', type: 'coordinate_x', p_id: PID(t.id), x: t.x, temporary: true });
            prims.push({ id: 't' + i + 'y', type: 'coordinate_y', p_id: PID(t.id), y: t.y, temporary: true });
        } else {
            const e = d.geo(t.e);
            if (e?.type === 'circle') prims.push({ id: 't' + i, type: 'circle_radius', c_id: EID(t.e), radius: t.r, temporary: true });
            else if (e?.type === 'arc') prims.push({ id: 't' + i, type: 'arc_radius', a_id: EID(t.e), radius: t.r, temporary: true });
        }
    });
    return prims;
}

// A closed group held rigid: from anchors A and B (far apart), every other point keeps
// its distance from A and its angle from the direction A -> B; sizes are held.
function rigidPrims(d: Drawing, b: RigidBody): SketchPrimitive[] {
    const out: SketchPrimitive[] = [];
    const id = 'g' + b.group + '_';
    const at = (p: Id): Pt | undefined => d.point(p);
    const an = anchorPoints(b.points, at);
    if (an) {
        const [a, bb] = an;
        const pa = P(d, a);
        const pb = bb !== null ? P(d, bb) : pa;
        const ab = Math.hypot(pb.x - pa.x, pb.y - pa.y);
        if (bb !== null && ab >= MIN_LENGTH) {
            out.push({ id: id + 'ab', type: 'p2p_distance', p1_id: PID(a), p2_id: PID(bb), distance: ab });
            const base = Math.atan2(pb.y - pa.y, pb.x - pa.x);
            for (const p of b.points) {
                if (p === a || p === bb) continue;
                const q = P(d, p);
                const r = Math.hypot(q.x - pa.x, q.y - pa.y);
                if (r < MIN_LENGTH) {
                    out.push({ id: id + 'c' + p, type: 'p2p_coincident', p1_id: PID(a), p2_id: PID(p) });
                    continue;
                }
                const ang = Math.atan2(Math.sin(Math.atan2(q.y - pa.y, q.x - pa.x) - base),
                    Math.cos(Math.atan2(q.y - pa.y, q.x - pa.x) - base));
                out.push({ id: id + 'd' + p, type: 'p2p_distance', p1_id: PID(a), p2_id: PID(p), distance: r });
                out.push({ id: id + 'a' + p, type: 'l2l_angle_pppp', l1p1_id: PID(a), l1p2_id: PID(bb), l2p1_id: PID(a),
                    l2p2_id: PID(p), angle: ang });
            }
        }
    }
    for (const x of b.elements) {
        const e = d.geo(x);
        if (e?.type === 'circle') out.push({ id: id + 'r' + x, type: 'circle_radius', c_id: EID(x), radius: e.r });
        else if (e?.type === 'ellipse' || e?.type === 'ellipseArc') out.push(radminFix(id + 'r' + x, d, e));
    }
    return out;
}

function P(d: Drawing, id: Id): Pt {
    const p = d.point(id);
    if (!p) throw new SolveError('Point ' + id + ' missing', []);
    return p;
}

// ---- solving ----

interface Pass {
    status: number;
    out: SketchPrimitive[];
    dof: number;
    conflicting: string[];
    redundant: string[];
}

// The solver's memory is fixed (about 21 MB): a system too big for it aborts the module, which
// cannot be used again. Its Solver loads a new one (owner 2026-12-18, big polylines).
export class SolverCrash extends Error {
    constructor() {
        super('The solver ran out of memory: too many unknowns are connected. It is restarted;'
            + ' try a smaller change or fewer constraints');
    }
}
const crashed = new WeakMap<GcsWrapper, () => void>();
const isAbort = (e: unknown): boolean => e instanceof Error && /^Aborted\(/.test(e.message);

function runOnce(gcs: GcsWrapper, prims: SketchPrimitive[]): Pass {
    try {
        return runGcs(gcs, prims);
    } catch (e) {
        if (!isAbort(e)) throw e;
        crashed.get(gcs)?.();
        throw new SolverCrash();
    }
}

function runGcs(gcs: GcsWrapper, prims: SketchPrimitive[]): Pass {
    gcs.clear_data();
    // Free parameters (point on spline) first: constraints refer to them by name.
    const free = prims.filter((p) => (p as { type: string }).type === 'param' && p.id.startsWith(FREE));
    for (const p of free) gcs.push_sketch_param(p.id, (p as unknown as { value: number }).value, false);
    gcs.push_primitives_and_params(prims.filter((p) => !free.includes(p)));
    const status = gcs.solve();
    gcs.apply_solution();
    // The wrapper gives each B-spline separate, unconstrained start and end point
    // parameters (4 values) that the drawing does not have.
    const splineDof = 4 * prims.filter((p) => p.type === 'bspline').length;
    return {
        status,
        out: [...free.map((p) => ({ ...p, value: gcs.get_sketch_param_value(p.id) }) as unknown as SketchPrimitive), ...gcs.sketch_index.get_primitives().map((p) => ({ ...p }))],
        dof: gcs.gcs.dof() - splineDof,
        conflicting: gcs.get_gcs_conflicting_constraints(),
        redundant: gcs.get_gcs_redundant_constraints(),
    };
}

const toConIds = (ids: string[]): Id[] => [...new Set(ids.map((s) => /^c(\d+)/.exec(s)).filter((m) => m !== null).map((m) => Number(m[1])))];

// Name of an entity the solution collapses (zero-length line, zero radius), or null.
function degenerate(d: Drawing, comp: Component, points: Map<Id, Pt>, radii: Map<Id, number>): string | null {
    const at = (id: Id): Pt | undefined => points.get(id) ?? d.point(id);
    const len = (a: Id, b: Id): number => {
        const p = at(a), q = at(b);
        return p && q ? Math.hypot(p.x - q.x, p.y - q.y) : Infinity;
    };
    for (const id of comp.entities) {
        const e = d.geo(id);
        if (e?.type === 'line' && len(e.p1, e.p2) < MIN_LENGTH) return 'line ' + id + ' would get zero length';
        if (e?.type === 'arc' && (len(e.c, e.s) < MIN_LENGTH || len(e.s, e.e) < MIN_LENGTH)) return 'arc ' + id + ' would collapse';
        if (e?.type === 'circle' && (radii.get(id) ?? e.r) < MIN_LENGTH) return 'circle ' + id + ' would get zero radius';
        if (e && (e.type === 'ellipse' || e.type === 'ellipseArc')) {
            if (len(e.c, e.m) * (radii.get(id) ?? e.ratio) < MIN_LENGTH) return 'ellipse ' + id + ' would collapse';
            if (e.type === 'ellipseArc' && len(e.s, e.e) < MIN_LENGTH) return 'ellipse arc ' + id + ' would collapse';
        }
    }
    return null;
}

// Solved free points and per-entity sizes: circle radius, ellipse ratio (minor radius over
// the solved major radius |m - c|).
function extract(d: Drawing, out: SketchPrimitive[], comp: Component): { points: Map<Id, Pt>; radii: Map<Id, number>; finite: boolean } {
    const free = new Set(comp.points);
    const points = new Map<Id, Pt>();
    const radii = new Map<Id, number>();
    const radmin = new Map<Id, number>();
    let finite = true;
    for (const p of out) {
        if (p.type === 'ellipse' || p.type === 'arc_of_ellipse') {
            if (!(Number.isFinite(p.radmin) && p.radmin > 0)) finite = false;
            radmin.set(Number(p.id.slice(1)), p.radmin);
        } else if (p.type === 'point' && !p.id.startsWith('p')) {
            continue; // Auxiliary point (ellipse focus, opposite axis end)
        } else if (p.type === 'point') {
            const id = Number(p.id.slice(1));
            if (!Number.isFinite(p.x) || !Number.isFinite(p.y)) finite = false;
            if (free.has(id)) points.set(id, { x: p.x, y: p.y });
        } else if (p.type === 'circle') {
            if (!(Number.isFinite(p.radius) && p.radius > 0)) finite = false;
            radii.set(Number(p.id.slice(1)), p.radius);
        } else if (p.type === 'arc') {
            if (!(Number.isFinite(p.radius) && p.radius > 0)) finite = false;
        }
    }
    for (const [id, b] of radmin) {
        const e = d.geo(id);
        if (!e || (e.type !== 'ellipse' && e.type !== 'ellipseArc')) continue;
        const c = points.get(e.c) ?? d.point(e.c), m = points.get(e.m) ?? d.point(e.m);
        const a = c && m ? Math.hypot(m.x - c.x, m.y - c.y) : 0;
        if (!(a > 0)) finite = false;
        else radii.set(id, Math.min(1, b / a));
    }
    return { points, radii, finite };
}

const OK_STATUS = (s: number): boolean => s === 0 || s === 1; // Success, Converged

// A component of polyline segments only, without constraints (owner 2026-12-18: simplified
// outlines with hundreds of arcs are too big for the solver's memory). It is not sent to the
// solver: a moved vertex takes the centers of its arc segments along, see followArcs.
function plainPolyline(d: Drawing, comp: Component): boolean {
    return comp.constraints.length === 0 && !comp.rigid?.length && !comp.axes?.length
        && comp.entities.every((id) => d.ownerOf(id) !== id);
}

// Places of a plain polyline component's free points after `moved` (new places). An arc segment
// with a moved end keeps its sweep (the center follows); a moved center alone slides along the
// middle line of the chord. Null: a center that has to follow is fixed or shared, or a chord or
// sweep collapses (then the solver decides).
function followArcs(d: Drawing, comp: Component, moved: ReadonlyMap<Id, Pt>): Map<Id, Pt> | null {
    const at = (id: Id): Pt => moved.get(id) ?? P(d, id);
    const out = new Map<Id, Pt>(comp.points.map((p) => [p, at(p)]));
    const fixed = new Set(comp.fixedPoints), placed = new Set<Id>();
    for (const id of comp.entities) {
        const e = d.geo(id);
        if (e?.type !== 'arc') continue;
        const s = at(e.s), t = at(e.e), c = at(e.c);
        const rs = Math.hypot(s.x - c.x, s.y - c.y), rt = Math.hypot(t.x - c.x, t.y - c.y);
        if (Math.abs(rs - rt) <= ARC_FOLLOW_EQ * Math.max(1, rs, rt)) continue;
        const l = Math.hypot(t.x - s.x, t.y - s.y);
        if (l < MIN_LENGTH || fixed.has(e.c) || placed.has(e.c)) return null;
        const n = { x: -(t.y - s.y) / l, y: (t.x - s.x) / l }, m = { x: (s.x + t.x) / 2, y: (s.y + t.y) / 2 };
        let k: number;
        if (moved.has(e.c) && !moved.has(e.s) && !moved.has(e.e)) {
            k = (c.x - m.x) * n.x + (c.y - m.y) * n.y;
        } else {
            // Counterclockwise sweep from s to e before the move
            const s0 = P(d, e.s), t0 = P(d, e.e), c0 = P(d, e.c);
            let sweep = Math.atan2(t0.y - c0.y, t0.x - c0.x) - Math.atan2(s0.y - c0.y, s0.x - c0.x);
            while (sweep <= 0) sweep += 2 * Math.PI;
            while (sweep > 2 * Math.PI) sweep -= 2 * Math.PI;
            const half = Math.sin(sweep / 2);
            if (half < MIN_LENGTH) return null;
            k = l / (2 * half) * Math.cos(sweep / 2);
        }
        out.set(e.c, { x: m.x + n.x * k, y: m.y + n.y * k });
        placed.add(e.c);
    }
    return out;
}

// The result of a plain polyline component: nothing is fully constrained.
function plainResult(d: Drawing, comp: Component, points: Map<Id, Pt>): CompResult {
    const free = new Set(comp.points);
    const entityFree = new Map(comp.entities.map((id) => {
        const e = d.geo(id);
        const n = e ? entityPointIds(e).filter((p) => free.has(p)).length * 2 - (e.type === 'arc' ? 1 : 0) : 0;
        return [id, Math.max(0, n)];
    }));
    return { ok: true, status: 0, dof: freeDof(d, comp), conflicting: [], redundant: [], points, radii: new Map(),
        entityFree, freePartial: new Map(), error: null };
}

export class Solver {
    private cache = new Map<string, CompResult>();
    private cacheOrder: string[] = [];
    private g: GcsWrapper;
    private reloading: Promise<void> | null = null;

    // `load` makes a new solver module after a crash (SolverCrash).
    constructor(gcs: GcsWrapper, private readonly load?: () => Promise<GcsWrapper>) {
        this.g = gcs;
        this.watch(gcs);
    }

    get gcs(): GcsWrapper { return this.g; }

    // Resolves when a restart after a crash is done (at once when there is none).
    restarted(): Promise<void> { return this.reloading ?? Promise.resolve(); }

    private watch(gcs: GcsWrapper): void {
        crashed.set(gcs, () => {
            const load = this.load;
            if (!load || this.reloading) return;
            this.reloading = load().then((g) => {
                this.g = g;
                this.watch(g);
                this.cache.clear();
                this.cacheOrder = [];
            }, () => { /* The next solve reports the crash again */ }).finally(() => { this.reloading = null; });
        });
    }

    // Cache key: everything the solve of `comp` depends on.
    private key(d: Drawing, comp: Component, values: ParamValues): string {
        const pts = [...comp.points, ...comp.fixedPoints].map((id) => {
            const p = d.point(id);
            return [id, p?.x, p?.y];
        });
        const ents = comp.entities.map((id) => d.geo(id));
        const cons = comp.constraints.map((id) => {
            const c = d.constraint(id);
            if (!c || !isDim(c)) return c;
            let v: number | string;
            try {
                v = evalExpr(c.expr, values) * dimFactor(c, d.settings.unit);
            } catch (e) {
                v = 'err:' + (e instanceof Error ? e.message : String(e));
            }
            return [c, v];
        });
        return JSON.stringify([pts, comp.fixedPoints, ents, cons, comp.rigid ?? null]);
    }

    private remember(k: string, r: CompResult): void {
        if (!this.cache.has(k)) this.cacheOrder.push(k);
        this.cache.set(k, r);
        while (this.cacheOrder.length > 200) this.cache.delete(this.cacheOrder.shift() ?? '');
    }

    // Full solve of one component with diagnosis (2 passes; per-entity DOF).
    solveComponent(d: Drawing, comp: Component, values: ParamValues): CompResult {
        const k = this.key(d, comp, values);
        const hit = this.cache.get(k);
        if (hit) return hit;
        const r = this.solveFresh(d, comp, values);
        this.remember(k, r);
        return r;
    }

    private solveFresh(d: Drawing, comp: Component, values: ParamValues, hold?: Hold): CompResult {
        const fail = (error: string, ids: Id[] = []): CompResult => ({
            ok: false, status: -1, dof: 0, conflicting: ids, redundant: [], points: new Map(), radii: new Map(),
            entityFree: null, freePartial: new Map(), error,
        });
        if (plainPolyline(d, comp)) {
            const pts = followArcs(d, comp, new Map());
            if (pts) return plainResult(d, comp, pts);
        }
        let prims: SketchPrimitive[];
        try {
            prims = buildPrims(d, comp, values, hold ? { hold } : {});
        } catch (e) {
            if (e instanceof SolveError) return fail(e.message, e.ids);
            throw e;
        }
        // Pass 1 converges. Its rank analysis (DOF, redundant, conflicting) is made at
        // the start state; pass 2 repeats the analysis from the solved state, where it is
        // reliable (SPEC 7.3; DECISIONS 2026-12-12: always two passes, budget 100 ms).
        const r1 = this.keepingRadii(d, comp, prims) ?? runOnce(this.gcs, prims);
        const areas = loopAreas(d, comp);
        let fit: AreaFit | null = null;
        let r2: Pass;
        if (areas.length) {
            try {
                fit = fitAreas(this.gcs, d, comp, values, r1.out, areas);
            } catch (e) {
                if (e instanceof SolveError) return fail(e.message, e.ids);
                throw e;
            }
            r2 = runOnce(this.gcs, buildPrims(new SolvedView(d, fit.points, fit.radii).asDrawing(), comp, values));
            // The area loop meets one equation per area constraint the solver did not see.
            r2.dof = Math.max(0, r2.dof - (fit.missed.length ? 0 : areas.length));
        } else {
            r2 = runOnce(this.gcs, r1.out);
        }
        const conflicting = toConIds(r2.conflicting.length ? r2.conflicting : r1.conflicting);
        for (const id of fit?.missed ?? []) if (!conflicting.includes(id)) conflicting.push(id);
        for (const id of this.frozenBroken(d, comp, values)) if (!conflicting.includes(id)) conflicting.push(id);
        const redundant = toConIds(r2.redundant).filter((id) => !conflicting.includes(id));
        const ex = extract(d, r2.out, comp);
        const degen = ex.finite ? degenerate(d, comp, ex.points, ex.radii) : null;
        const ok = OK_STATUS(r2.status) && conflicting.length === 0 && ex.finite && degen === null;
        let error: string | null = null;
        if (conflicting.length) error = 'Conflicting constraints: ' + conflicting.map((id) => this.name(d, id)).join(', ');
        else if (!ex.finite) error = 'The solution has an invalid size (zero or negative radius)';
        else if (degen) error = 'The constraints cannot be met: ' + degen;
        else if (!ok) error = 'The constraints could not be solved (status ' + r2.status + ')';
        const res: CompResult = {
            ok, status: r2.status, dof: r2.dof, conflicting, redundant, points: ex.points, radii: ex.radii,
            entityFree: null, freePartial: new Map(), error,
        };
        if (ok && r2.dof === 0) res.entityFree = new Map(comp.entities.map((id) => [id, 0]));
        return res;
    }

    // A dimension to the edge of a circle moves the circle, its radius only changes when it
    // has to (Phase 19). Null: nothing to keep, or it cannot be solved like that.
    private keepingRadii(d: Drawing, comp: Component, prims: SketchPrimitive[]): Pass | null {
        const keep = new Map<Id, SketchPrimitive>();
        for (const cid of comp.constraints) {
            const c = d.constraint(cid);
            if (!c || !isEdgeDim(c)) continue;
            for (const e of c.type === 'ccdist' ? [c.e1, c.e2] : [c.e]) {
                keep.set(e, { id: 'keep' + e, type: 'equal', param1: { o_id: EID(e), prop: 'radius' }, param2: curveRadius(d, e) });
            }
        }
        if (keep.size === 0) return null;
        const r = runOnce(this.gcs, [...prims, ...keep.values()]);
        if (!OK_STATUS(r.status) || r.conflicting.length) return null;
        return { ...r, out: r.out.filter((p) => !p.id.startsWith('keep')) };
    }

    // Constraints whose points are all fixed have no unknowns, so the solver ignores
    // them. Check each one: solved alone with its points free, it must not move them.
    private frozenBroken(d: Drawing, comp: Component, values: ParamValues): Id[] {
        if (comp.fixedPoints.length === 0) return [];
        const fixed = new Set(comp.fixedPoints);
        const out: Id[] = [];
        for (const cid of comp.constraints) {
            const c = d.constraint(cid);
            if (!c) continue;
            const pts = new Set(constraintPointRefs(c));
            const ents = constraintEntityRefs(c);
            let circle = false;
            for (const id of ents) {
                const e = d.geo(id);
                if (!e) continue;
                if (e.type === 'circle' && !e.locked) circle = true;
                for (const p of entityPointIds(e)) pts.add(p);
            }
            if (circle || pts.size === 0 || ![...pts].every((p) => fixed.has(p))) continue;
            const free = [...pts].filter((p) => !isReserved(p));
            const mini: Component = { entities: ents.filter((e) => !isAxis(e)), points: free,
                fixedPoints: [...pts].filter(isReserved), axes: ents.filter(isAxis), constraints: [cid], active: true };
            if (free.length === 0) continue;
            let r: Pass;
            try {
                r = runOnce(this.gcs, buildPrims(d, mini, values, { check: true }));
            } catch {
                out.push(cid);
                continue;
            }
            const ex = extract(d, r.out, mini);
            const moved = [...ex.points].some(([id, q]) => {
                const p0 = d.point(id);
                return !p0 || Math.hypot(q.x - p0.x, q.y - p0.y) > FROZEN_EQ;
            }) || [...ex.radii].some(([id, v]) => {
                const e = d.geo(id);
                return e?.type === 'circle' && e.locked && Math.abs(e.r - v) > FROZEN_EQ;
            });
            if (moved || !OK_STATUS(r.status)) out.push(cid);
        }
        return out;
    }

    private name(d: Drawing, id: Id): string {
        const c = d.constraint(id);
        return c ? CONSTRAINT_LABEL[c.type] + ' ' + id : String(id);
    }

    // Free DOF of each entity: fix the entity at its solved place and see how much the
    // component's DOF drops (the drop is the entity's own freedom). One solve per
    // entity, so this runs in slices outside the commit (until `deadline`, ms from
    // `clock`). Returns true when the component is complete (or too big to analyze).
    freedomStep(d: Drawing, comp: Component, values: ParamValues, res: CompResult, deadline: number,
        clock: () => number): boolean {
        if (res.entityFree || !res.ok) return true;
        if (comp.entities.length > ENTITY_DOF_LIMIT) return true;
        const solved = new SolvedView(d, res.points, res.radii).asDrawing();
        for (const id of comp.entities) {
            if (res.freePartial.has(id)) continue;
            if (clock() > deadline) return false;
            const e = d.geo(id);
            if (!e) {
                res.freePartial.set(id, 0);
                continue;
            }
            const own = entityPointIds(e).filter((p) => comp.points.includes(p));
            if (own.length === 0 && e.type !== 'circle') {
                res.freePartial.set(id, 0);
                continue;
            }
            const r = runOnce(this.gcs, buildPrims(solved, comp, values, { fixEntity: id }));
            res.freePartial.set(id, Math.max(0, res.dof - r.dof));
        }
        res.entityFree = new Map(res.freePartial);
        return true;
    }

    // After the solved positions were written back, remember each component's result
    // under the key of the new state, so the next analysis is a cache hit.
    adopt(d: Drawing, values: ParamValues, a: Analysis): void {
        for (const { comp, result } of a.components) {
            if (result?.ok) this.remember(this.key(d, comp, values), result);
        }
    }

    // Analyze the whole drawing: solve every active component (cached).
    // `keepSizes`: circles, arcs and ellipses keep their size (a moved selection; with pins).
    analyze(d0: Drawing, values: ParamValues, pins?: ReadonlySet<Id>, keepSizes = false): Analysis {
        const a: Analysis = {
            components: [], compOf: new Map(), dof: 0, ok: true, errors: [], conflicting: new Set(), redundant: new Set(),
            frames: new Map(),
        };
        const info = closedInfo(d0);
        const d = this.solveInner(d0, values, info, pins, a);
        const comps = partition(d, pins, info);
        comps.forEach((comp, i) => {
            for (const e of comp.entities) {
                a.compOf.set(e, i);
                const own = d.ownerOf(e); // A polyline belongs to the component of its first segment
                if (own !== e && !a.compOf.has(own)) a.compOf.set(own, i);
            }
            if (!comp.active) {
                const dof = freeDof(d, comp);
                a.components.push({ comp, result: null, dof });
                a.dof += dof;
                return;
            }
            const r = keepSizes ? this.solveFresh(d, comp, values, { move: pins ?? NO_PINS }) : this.solveComponent(d, comp, values);
            a.components.push({ comp, result: r, dof: r.dof });
            a.dof += r.dof;
            if (!r.ok) {
                a.ok = false;
                if (r.error) a.errors.push(r.error);
            }
            for (const c of r.conflicting) a.conflicting.add(c);
            for (const c of r.redundant) a.redundant.add(c);
            if (r.ok) for (const b of comp.rigid ?? []) this.turned(d, b, r, a.frames);
        });
        return a;
    }

    // How far the solve turned a closed group (its anchors' direction).
    private turned(d: Drawing, b: RigidBody, r: CompResult, frames: Map<Id, number>): void {
        const an = anchorPoints(b.points, (p) => d.point(p));
        if (!an || an[1] === null) return;
        const [p, q] = an;
        const p0 = d.point(p), q0 = d.point(q);
        const p1 = r.points.get(p) ?? p0, q1 = r.points.get(q) ?? q0;
        if (!p0 || !q0 || !p1 || !q1) return;
        const t = Math.atan2(q1.y - p1.y, q1.x - p1.x) - Math.atan2(q0.y - p0.y, q0.x - p0.x);
        const dt = Math.atan2(Math.sin(t), Math.cos(t));
        if (Math.abs(dt) > FRAME_ROT_EQ) frames.set(b.group, dt);
    }

    // Closed groups: solve each group's inner constraints in its frame first. Returns the
    // drawing seen with those results (the outer solve places the groups rigidly).
    private solveInner(d: Drawing, values: ParamValues, info: ClosedInfo, pins: ReadonlySet<Id> | undefined, a: Analysis): Drawing {
        const inner = innerComponents(d, info, pins);
        if (inner.length === 0) return d;
        const points = new Map<Id, Pt>();
        const radii = new Map<Id, number>();
        for (const { group, comp } of inner) {
            const rot = d.group(group)?.rot ?? 0;
            const local = new Set([...comp.points, ...comp.fixedPoints]);
            const view = new SolvedView(d, new Map(), new Map(), (id, p) => (local.has(id) ? toLocal(rot, p) : p)).asDrawing();
            const r = this.solveComponent(view, comp, values);
            if (!r.ok) {
                a.ok = false;
                if (r.error) a.errors.push(r.error);
            }
            for (const c of r.conflicting) a.conflicting.add(c);
            for (const c of r.redundant) a.redundant.add(c);
            for (const [id, p] of r.points) points.set(id, toWorld(rot, p));
            for (const [id, v] of r.radii) radii.set(id, v);
        }
        return new SolvedView(d, points, radii).asDrawing();
    }

    // Interactive drag: one pass with temporary pulls on the component(s) of the targets.
    // Returns the moved points and radii, or null when the solver failed.
    solveDrag(d: Drawing, values: ParamValues, comps: Component[], targets: readonly DragTarget[], hold?: Hold, still: readonly Still[] = []):
        { points: Map<Id, Pt>; radii: Map<Id, number> } | null {
        const points = new Map<Id, Pt>();
        const radii = new Map<Id, number>();
        for (const comp of comps) {
            const mine = targets.filter((t) => (t.kind === 'point' ? comp.points.includes(t.id) : comp.entities.includes(t.e)));
            if (mine.length === 0) continue;
            if (plainPolyline(d, comp)) {
                const moved = new Map<Id, Pt>();
                const [a] = mine;
                if (hold && a?.kind === 'point') {
                    const p = P(d, a.id), dx = a.x - p.x, dy = a.y - p.y;
                    for (const id of comp.points) {
                        if (!hold.move.has(id)) continue;
                        const q = P(d, id);
                        moved.set(id, { x: q.x + dx, y: q.y + dy });
                    }
                } else if (!hold) {
                    for (const t of mine) if (t.kind === 'point') moved.set(t.id, { x: t.x, y: t.y });
                }
                const pts = moved.size && mine.every((t) => t.kind === 'point') ? followArcs(d, comp, moved) : null;
                if (pts) {
                    for (const [k, v] of pts) points.set(k, v);
                    continue;
                }
            }
            let prims: SketchPrimitive[];
            try {
                prims = buildPrims(d, comp, values, hold ? { drag: mine, hold } : { drag: mine, still });
            } catch {
                return null;
            }
            const r = runOnce(this.gcs, prims);
            let ex = extract(d, r.out, comp);
            if (!OK_STATUS(r.status) || !ex.finite) return null;
            const areas = loopAreas(d, comp);
            if (areas.length) {
                let fit: AreaFit;
                try {
                    fit = fitAreas(this.gcs, d, comp, values, r.out, areas, mine);
                } catch {
                    return null;
                }
                if (fit.missed.length) return null;
                ex = { points: fit.points, radii: fit.radii, finite: true };
            }
            if (degenerate(d, comp, ex.points, ex.radii)) return null;
            for (const [k, v] of ex.points) points.set(k, v);
            for (const [k, v] of ex.radii) radii.set(k, v);
        }
        return { points, radii };
    }
}

// Read-only view of a drawing with solved positions on top (for the DOF tests).
class SolvedView {
    constructor(private readonly d: Drawing, private readonly pts: ReadonlyMap<Id, Pt>, private readonly sizes: ReadonlyMap<Id, number>,
        private readonly map: ((id: Id, p: Pt) => Pt) | null = null) {}
    asDrawing(): Drawing {
        const d = this.d, r = { points: this.pts, radii: this.sizes }, map = this.map;
        return new Proxy(d, {
            get(target, prop, recv): unknown {
                if (prop === 'point') return (id: Id) => {
                    const p = r.points.get(id);
                    if (p) return { id, x: p.x, y: p.y };
                    const q = target.point(id);
                    if (!q || !map) return q;
                    const m = map(id, q);
                    return { id, x: m.x, y: m.y };
                };
                if (prop === 'geo') return (id: Id) => {
                    const e = target.geo(id);
                    const rr = r.radii.get(id);
                    return e && rr !== undefined ? withSize(e, rr) : e;
                };
                const v: unknown = Reflect.get(target, prop, recv);
                return typeof v === 'function' ? (v as (...a: unknown[]) => unknown).bind(target) : v;
            },
        });
    }
}

// ---- area constraints (Phase 12) ----

export interface AreaFit {
    points: Map<Id, Pt>;
    radii: Map<Id, number>;
    missed: Id[]; // Area constraints that could not be met (the other constraints hold the shape)
}

const AREA_ITER = 80;
const AREA_TOL = 1e-11; // Relative

// Meets the area constraints the solver has no equation for: each round pulls the free
// points of each shape along the gradient of its area by the missing amount (minimum-norm
// step, a weak drag), and the solver keeps every other constraint exactly. The step gain
// adapts to how much of the asked change the constraints allowed. `keep`: drag targets of
// an interactive drag, held in every round.
export function fitAreas(gcs: GcsWrapper, d: Drawing, comp: Component, values: ParamValues, start: SketchPrimitive[],
    areas: readonly Constraint[], keep: readonly DragTarget[] = []): AreaFit {
    const target = areas.map((c) => {
        const v = value(d, c, values);
        if (!(v > 0)) throw new SolveError('Area ' + c.id + ' must be greater than zero', [c.id]);
        return v;
    });
    const kept = new Set(keep.flatMap((t) => (t.kind === 'point' ? [t.id] : [])));
    const free = new Set(comp.points);
    let ex = extract(d, start, comp);
    const gain = areas.map(() => 1);
    let missed: Id[] = [];
    for (let iter = 0; ; iter++) {
        const view = new SolvedView(d, ex.points, ex.radii).asDrawing();
        const have = areas.map((c) => (c.type === 'area' ? enclosedArea(view, c.e) : 0));
        const res = have.map((a, i) => (target[i] ?? 0) - a);
        missed = areas.filter((_, i) => Math.abs(res[i] ?? 0) > AREA_TOL * Math.max(1, target[i] ?? 0)).map((c) => c.id);
        if (missed.length === 0 || iter >= AREA_ITER) break;
        const moves = new Map<Id, Pt>();
        let pulled = 0;
        areas.forEach((c, i) => {
            if (!missed.includes(c.id) || c.type !== 'area') return;
            const g = areaGradient(view, c.e, free, kept);
            let g2 = 0;
            for (const v of g.values()) g2 += v.x * v.x + v.y * v.y;
            if (g2 < 1e-24) return;
            pulled++;
            const f = (res[i] ?? 0) * (gain[i] ?? 1) / g2;
            for (const [p, v] of g) {
                const m = moves.get(p) ?? { x: 0, y: 0 };
                moves.set(p, { x: m.x + v.x * f, y: m.y + v.y * f });
            }
        });
        if (pulled === 0) break;
        const drag: DragTarget[] = [...keep];
        for (const [p, m] of moves) {
            const q = view.point(p);
            if (q) drag.push({ kind: 'point', id: p, x: q.x + m.x, y: q.y + m.y });
        }
        // Weak pulls that cannot all be met make the pass report a failure: the hard
        // constraints still hold (checked by a plain pass when the loop ends).
        const r = runOnce(gcs, buildPrims(view, comp, values, { drag }));
        const next = extract(d, r.out, comp);
        if (!next.finite) break;
        // Adapt the gain: the constraints may let through only part of the asked change.
        const nview = new SolvedView(d, next.points, next.radii).asDrawing();
        areas.forEach((c, i) => {
            const asked = res[i] ?? 0;
            if (c.type !== 'area' || Math.abs(asked) < 1e-15) return;
            const got = enclosedArea(nview, c.e) - (have[i] ?? 0);
            const ratio = got / asked;
            gain[i] = Math.min(64, Math.max(0.05, (gain[i] ?? 1) / (ratio > 0.05 ? ratio : 0.5)));
        });
        ex = next;
    }
    // The other constraints must hold exactly: a plain pass from the fitted state.
    const view = new SolvedView(d, ex.points, ex.radii).asDrawing();
    const check = runOnce(gcs, buildPrims(view, comp, values, { drag: keep }));
    const fin = extract(d, check.out, comp);
    if (!fin.finite) return { points: ex.points, radii: ex.radii, missed: areas.map((c) => c.id) };
    const fview = new SolvedView(d, fin.points, fin.radii).asDrawing();
    missed = areas.filter((c, i) => c.type !== 'area'
        || Math.abs(enclosedArea(fview, c.e) - (target[i] ?? 0)) > AREA_TOL * 100 * Math.max(1, target[i] ?? 0)).map((c) => c.id);
    return { points: fin.points, radii: fin.radii, missed };
}

// Gradient of a shape's area by its free points (central differences).
function areaGradient(view: Drawing, id: Id, free: ReadonlySet<Id>, kept: ReadonlySet<Id>): Map<Id, Pt> {
    const e = view.geo(id);
    const out = new Map<Id, Pt>();
    if (!e) return out;
    const pts = entityPointIds(e).filter((p) => free.has(p) && !kept.has(p));
    let scale = 0;
    for (const p of pts) {
        const q = view.point(p);
        if (q) scale = Math.max(scale, Math.abs(q.x), Math.abs(q.y));
    }
    const h = 1e-6 * Math.max(1, scale);
    for (const p of pts) {
        const q = view.point(p);
        if (!q) continue;
        const at = (dx: number, dy: number): number => enclosedArea({
            point: (pid: Id) => (pid === p ? { x: q.x + dx, y: q.y + dy } : view.point(pid)),
            geo: (gid: Id) => view.geo(gid),
        }, id);
        out.set(p, { x: (at(h, 0) - at(-h, 0)) / (2 * h), y: (at(0, h) - at(0, -h)) / (2 * h) });
    }
    return out;
}
