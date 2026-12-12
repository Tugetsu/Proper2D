// Bridge between the drawing and PlaneGCS (ported from prototype/src/solver.js).
// No DOM. Elements (entities; a polyline counts as its segments) connected through shared
// points and constraints form subsystems (components); each is solved on its own and unconstrained ones are never sent to the
// solver (SPEC 7.3). Fixed points are constants, so they do not connect components.

import type { GcsWrapper, SketchPrimitive } from '@salusoft89/planegcs';
import {
    constraintEntityRefs, constraintPointRefs, CONSTRAINT_LABEL, isDim, type Constraint,
} from '../core/constraints';
import type { Drawing } from '../core/drawing';
import { arcGeom } from '../core/entities';
import { evalExpr, type ParamValues } from '../core/expr';
import { MIN_LENGTH, FROZEN_EQ } from '../core/tolerance';
import { entityPointIds, type Entity, type Id, type Pt } from '../core/types';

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

// Points kept constant: fix constraints and all points of fixed entities.
export function fixedPoints(d: Drawing): Set<Id> {
    const out = new Set<Id>();
    for (const c of d.constraints()) {
        if (c.disabled) continue;
        if (c.type === 'fix') out.add(c.p);
        else if (c.type === 'fixent') {
            const e = d.geo(c.e);
            if (e) for (const p of entityPointIds(e)) out.add(p);
        }
    }
    return out;
}

// `pins`: points held where they are for this solve (a transformed selection, SPEC 6).
// Constraints among pinned points only are checked, not solved (Solver.frozenBroken).
export function partition(d: Drawing, pins: ReadonlySet<Id> = NO_PINS): Component[] {
    const fixed = fixedPoints(d);
    for (const p of pins) fixed.add(p);
    const uf = new UnionFind();
    const E = (id: Id): string => 'e' + id;
    for (const e of d.elements()) {
        uf.find(E(e.id));
        for (const p of entityPointIds(e)) if (!fixed.has(p)) uf.union(E(e.id), 'p' + p);
    }
    const solvable = (c: Readonly<Constraint>): boolean => c.type !== 'fix' && !c.disabled && !(isDim(c) && !c.driving);
    for (const c of d.constraints()) {
        if (!solvable(c)) continue;
        const node = 'c' + c.id;
        uf.find(node);
        for (const e of constraintEntityRefs(c)) uf.union(node, E(e));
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
                comp.active = true;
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
    }
    return [...byRoot.values()];
}

// DOF of a component that is not sent to the solver: 2 per point, 1 per circle radius,
// minus 1 per arc (its end lies on the circle through its start).
export function freeDof(d: Drawing, comp: Component): number {
    let n = 2 * comp.points.length;
    for (const id of comp.entities) {
        const e = d.geo(id);
        if (e?.type === 'circle') n += 1;
        else if (e?.type === 'arc') n -= 1;
    }
    return n;
}

// ---- primitives ----

const PID = (id: Id): string => 'p' + id;
const EID = (id: Id): string => 'e' + id;

function sharedEnd(a: Readonly<Entity>, b: Readonly<Entity>): Id | null {
    const ends = (e: Readonly<Entity>): Id[] => (e.type === 'line' ? [e.p1, e.p2] : e.type === 'arc' ? [e.s, e.e] : []);
    const eb = ends(b);
    for (const p of ends(a)) if (eb.includes(p)) return p;
    return null;
}

function value(c: Readonly<Constraint>, values: ParamValues): number {
    if (!isDim(c)) return NaN;
    try {
        return evalExpr(c.expr, values);
    } catch (e) {
        throw new SolveError(CONSTRAINT_LABEL[c.type] + ' ' + c.id + ': ' + (e instanceof Error ? e.message : String(e)), [c.id]);
    }
}

function ent(d: Drawing, id: Id): Readonly<Entity> {
    const e = d.geo(id);
    if (!e) throw new SolveError('Entity ' + id + ' missing', []);
    return e;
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
            break;
        }
        case 'mid': {
            const l = ent(d, c.l);
            if (l.type === 'line') return [{ id, type: 'p2p_symmetric_ppp', p1_id: PID(l.p1), p2_id: PID(l.p2), p_id: PID(c.p) }];
            break;
        }
        case 'sym': return [{ id, type: 'p2p_symmetric_ppl', p1_id: PID(c.a), p2_id: PID(c.b), l_id: EID(c.l) }];
        case 'symp': return [{ id, type: 'p2p_symmetric_ppp', p1_id: PID(c.a), p2_id: PID(c.b), p_id: PID(c.p) }];
        case 'fix': return [];
        case 'fixent': {
            const e = ent(d, c.e);
            // Points are fixed parameters; a circle also keeps its radius.
            if (e.type === 'circle') return [{ id, type: 'circle_radius', c_id: EID(e.id), radius: e.r }];
            return [];
        }
        case 'dist': return [{ id, type: 'p2p_distance', p1_id: PID(c.a), p2_id: PID(c.b), distance: value(c, values) }];
        case 'hdist':
        case 'vdist': {
            const prop = c.type === 'hdist' ? 'x' : 'y';
            return [{
                id, type: 'difference', param1: { o_id: PID(c.a), prop }, param2: { o_id: PID(c.b), prop },
                difference: value(c, values),
            }];
        }
        case 'pldist': return [{ id, type: 'p2l_distance', p_id: PID(c.p), l_id: EID(c.l), distance: value(c, values) }];
        case 'lldist': {
            const l2 = ent(d, c.l2);
            if (l2.type !== 'line') break;
            const out: SketchPrimitive[] = [{ id, type: 'p2l_distance', p_id: PID(l2.p1), l_id: EID(c.l1), distance: value(c, values) }];
            // The distance implies parallel lines unless a parallel constraint says so already.
            const par = all.some((o) => o.type === 'par' && !o.disabled && ((o.l1 === c.l1 && o.l2 === c.l2) || (o.l1 === c.l2 && o.l2 === c.l1)));
            if (!par) out.push({ id: id + 'p', type: 'parallel', l1_id: EID(c.l1), l2_id: EID(c.l2) });
            return out;
        }
        case 'rad':
        case 'dia': {
            const e = ent(d, c.e);
            const v = value(c, values);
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
            return [{ id, type: 'l2l_angle_ll', l1_id: EID(c.l1), l2_id: EID(c.l2), angle: c.sgn * value(c, values) * DEG }];
    }
    throw new SolveError(CONSTRAINT_LABEL[c.type] + ' ' + c.id + ' does not fit its geometry', [c.id]);
}

export interface BuildOptions {
    drag?: readonly DragTarget[];
    fixEntity?: Id; // Per-entity DOF test: fix this entity's points (and radius)
}

export function buildPrims(d: Drawing, comp: Component, values: ParamValues, opts: BuildOptions = {}): SketchPrimitive[] {
    const prims: SketchPrimitive[] = [];
    const fixed = new Set(comp.fixedPoints);
    const testEnt = opts.fixEntity !== undefined ? d.geo(opts.fixEntity) : undefined;
    if (testEnt) for (const p of entityPointIds(testEnt)) fixed.add(p);
    for (const pid of [...comp.points, ...comp.fixedPoints]) {
        const p = d.point(pid);
        if (!p) throw new SolveError('Point ' + pid + ' missing', []);
        prims.push({ id: PID(pid), type: 'point', x: p.x, y: p.y, fixed: fixed.has(pid) });
    }
    for (const id of comp.entities) {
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
        }
    }
    const all = d.constraints();
    for (const cid of comp.constraints) {
        const c = d.constraint(cid);
        if (c) prims.push(...constraintPrims(d, c, values, all));
    }
    if (testEnt?.type === 'circle') prims.push({ id: 'tr', type: 'circle_radius', c_id: EID(testEnt.id), radius: testEnt.r });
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

function runOnce(gcs: GcsWrapper, prims: SketchPrimitive[]): Pass {
    gcs.clear_data();
    gcs.push_primitives_and_params(prims);
    const status = gcs.solve();
    gcs.apply_solution();
    return {
        status,
        out: gcs.sketch_index.get_primitives().map((p) => ({ ...p })),
        dof: gcs.gcs.dof(),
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
    }
    return null;
}

function extract(out: SketchPrimitive[], comp: Component): { points: Map<Id, Pt>; radii: Map<Id, number>; finite: boolean } {
    const free = new Set(comp.points);
    const points = new Map<Id, Pt>();
    const radii = new Map<Id, number>();
    let finite = true;
    for (const p of out) {
        if (p.type === 'point') {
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
    return { points, radii, finite };
}

const OK_STATUS = (s: number): boolean => s === 0 || s === 1; // Success, Converged

export class Solver {
    private cache = new Map<string, CompResult>();
    private cacheOrder: string[] = [];

    constructor(readonly gcs: GcsWrapper) {}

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
                v = evalExpr(c.expr, values);
            } catch (e) {
                v = 'err:' + (e instanceof Error ? e.message : String(e));
            }
            return [c, v];
        });
        return JSON.stringify([pts, comp.fixedPoints, ents, cons]);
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

    private solveFresh(d: Drawing, comp: Component, values: ParamValues): CompResult {
        const fail = (error: string, ids: Id[] = []): CompResult => ({
            ok: false, status: -1, dof: 0, conflicting: ids, redundant: [], points: new Map(), radii: new Map(),
            entityFree: null, freePartial: new Map(), error,
        });
        let prims: SketchPrimitive[];
        try {
            prims = buildPrims(d, comp, values);
        } catch (e) {
            if (e instanceof SolveError) return fail(e.message, e.ids);
            throw e;
        }
        // Pass 1 converges. Its rank analysis (DOF, redundant, conflicting) is made at
        // the start state; pass 2 repeats the analysis from the solved state, where it is
        // reliable (SPEC 7.3; DECISIONS 2026-12-12: always two passes, budget 100 ms).
        const r1 = runOnce(this.gcs, prims);
        const r2 = runOnce(this.gcs, r1.out);
        const conflicting = toConIds(r2.conflicting.length ? r2.conflicting : r1.conflicting);
        for (const id of this.frozenBroken(d, comp, values)) if (!conflicting.includes(id)) conflicting.push(id);
        const redundant = toConIds(r2.redundant).filter((id) => !conflicting.includes(id));
        const ex = extract(r2.out, comp);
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
                if (e.type === 'circle') circle = true;
                for (const p of entityPointIds(e)) pts.add(p);
            }
            if (circle || pts.size === 0 || ![...pts].every((p) => fixed.has(p))) continue;
            const mini: Component = { entities: ents, points: [...pts], fixedPoints: [], constraints: [cid], active: true };
            let r: Pass;
            try {
                r = runOnce(this.gcs, buildPrims(d, mini, values));
            } catch {
                out.push(cid);
                continue;
            }
            const ex = extract(r.out, mini);
            const moved = [...ex.points].some(([id, q]) => {
                const p0 = d.point(id);
                return !p0 || Math.hypot(q.x - p0.x, q.y - p0.y) > FROZEN_EQ;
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
        const solved = new SolvedView(d, res).asDrawing();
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
    analyze(d: Drawing, values: ParamValues, pins?: ReadonlySet<Id>): Analysis {
        const comps = partition(d, pins);
        const a: Analysis = {
            components: [], compOf: new Map(), dof: 0, ok: true, errors: [], conflicting: new Set(), redundant: new Set(),
        };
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
            const r = this.solveComponent(d, comp, values);
            a.components.push({ comp, result: r, dof: r.dof });
            a.dof += r.dof;
            if (!r.ok) {
                a.ok = false;
                if (r.error) a.errors.push(r.error);
            }
            for (const c of r.conflicting) a.conflicting.add(c);
            for (const c of r.redundant) a.redundant.add(c);
        });
        return a;
    }

    // Interactive drag: one pass with temporary pulls on the component(s) of the targets.
    // Returns the moved points and radii, or null when the solver failed.
    solveDrag(d: Drawing, values: ParamValues, comps: Component[], targets: readonly DragTarget[]):
        { points: Map<Id, Pt>; radii: Map<Id, number> } | null {
        const points = new Map<Id, Pt>();
        const radii = new Map<Id, number>();
        for (const comp of comps) {
            const mine = targets.filter((t) => (t.kind === 'point' ? comp.points.includes(t.id) : comp.entities.includes(t.e)));
            if (mine.length === 0) continue;
            let prims: SketchPrimitive[];
            try {
                prims = buildPrims(d, comp, values, { drag: mine });
            } catch {
                return null;
            }
            const r = runOnce(this.gcs, prims);
            const ex = extract(r.out, comp);
            if (!OK_STATUS(r.status) || !ex.finite || degenerate(d, comp, ex.points, ex.radii)) return null;
            for (const [k, v] of ex.points) points.set(k, v);
            for (const [k, v] of ex.radii) radii.set(k, v);
        }
        return { points, radii };
    }
}

// Read-only view of a drawing with solved positions on top (for the DOF tests).
class SolvedView {
    constructor(private readonly d: Drawing, private readonly r: CompResult) {}
    asDrawing(): Drawing {
        const d = this.d, r = this.r;
        return new Proxy(d, {
            get(target, prop, recv): unknown {
                if (prop === 'point') return (id: Id) => {
                    const p = r.points.get(id);
                    return p ? { id, x: p.x, y: p.y } : target.point(id);
                };
                if (prop === 'geo') return (id: Id) => {
                    const e = target.geo(id);
                    const rr = r.radii.get(id);
                    return e?.type === 'circle' && rr !== undefined ? { ...e, r: rr } : e;
                };
                const v: unknown = Reflect.get(target, prop, recv);
                return typeof v === 'function' ? (v as (...a: unknown[]) => unknown).bind(target) : v;
            },
        });
    }
}
