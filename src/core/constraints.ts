// Constraint records (SPEC 7.1). Geometric constraints reference solver points and
// entities by id; dimensional constraints add a value expression, a driving flag and a
// label offset. Coincident is not a record: it merges points (Tx.mergePoints).

import { arcGeom } from './entities';
import { add, angleTo, dist, mul, normAngle, pathArea, projectOnLine, sub, type PathPart } from './geom';
import { MIN_LENGTH } from './tolerance';
import { entityPointIds, isReserved, segEnds, type DisplayUnit, type Entity, type Id, type PolylineEnt, type Pt } from './types';
import { isPlainNumber } from './expr';
import { unitScale } from './units';

export interface DimFields {
    expr: string; // Value expression: mm, degrees for 'ang', mm^2 for 'area'
    driving: boolean; // false = reference dimension (measures only)
    label: [number, number]; // Label offset from the dimension anchor, mm
}

export type GeoConstraint =
    | { id: Id; disabled?: boolean; type: 'hor' | 'ver'; l: Id } // Line horizontal / vertical
    | { id: Id; disabled?: boolean; type: 'horp' | 'verp'; a: Id; b: Id } // Two points level / plumb
    | { id: Id; disabled?: boolean; type: 'par' | 'perp'; l1: Id; l2: Id }
    | { id: Id; disabled?: boolean; type: 'tan'; e1: Id; e2: Id } // Line/circle/arc pairs (not two lines), line-ellipse
    | { id: Id; disabled?: boolean; type: 'smooth'; e1: Id; e2: Id } // G1 joint of two curves sharing an end point
    | { id: Id; disabled?: boolean; type: 'eq'; e1: Id; e2: Id } // Equal length (lines), radius (circles/arcs) or radii (ellipses)
    | { id: Id; disabled?: boolean; type: 'on'; p: Id; e: Id } // Point on line/circle/arc/ellipse/spline
    | { id: Id; disabled?: boolean; type: 'mid'; p: Id; l: Id } // Point at the middle of a line
    | { id: Id; disabled?: boolean; type: 'sym'; a: Id; b: Id; l: Id } // a, b symmetric about line l
    | { id: Id; disabled?: boolean; type: 'symp'; a: Id; b: Id; p: Id } // a, b symmetric about point p
    | { id: Id; disabled?: boolean; type: 'bis'; l: Id; l1: Id; l2: Id } // Line l halves the angle of l1 and l2 (Phase 16)
    | { id: Id; disabled?: boolean; type: 'fix'; p: Id } // Point keeps its coordinates
    | { id: Id; disabled?: boolean; type: 'fixent'; e: Id }; // All points (and the radius) of an entity fixed

// Dimensions to the edge of a circle or arc (Phase 19, as in Alibre): which part of it is
// meant, along the line through the centers. in: the edge towards the other object, out: the
// far edge, mid: the middle between the two centers.
export type EdgeAt = 'in' | 'out';
export type CircleAt = EdgeAt | 'center' | 'mid';
// Along the line between the centers, horizontal or vertical.
export type DimDir = 'near' | 'hor' | 'ver';

export type DimConstraint = DimFields & (
    | { id: Id; disabled?: boolean; type: 'dist' | 'hdist' | 'vdist'; a: Id; b: Id } // hdist = b.x - a.x, vdist = b.y - a.y
    | { id: Id; disabled?: boolean; type: 'pldist'; p: Id; l: Id }
    | { id: Id; disabled?: boolean; type: 'lldist'; l1: Id; l2: Id } // Implies parallel
    | { id: Id; disabled?: boolean; type: 'rad' | 'dia'; e: Id }
    | { id: Id; disabled?: boolean; type: 'ang'; l1: Id; l2: Id; sgn: 1 | -1 } // CCW (sgn 1) angle from l1 to l2, degrees
    | { id: Id; disabled?: boolean; type: 'angx'; l: Id } // CCW angle of a line from the X axis, degrees (Phase 15)
    | { id: Id; disabled?: boolean; type: 'area'; e: Id } // Enclosed area of a circle, ellipse or closed polyline (Phase 12)
    | { id: Id; disabled?: boolean; type: 'arclen'; e: Id } // Length of an arc (Phase 12)
    | { id: Id; disabled?: boolean; type: 'minr'; e: Id } // Minor radius of an ellipse (Phase 19)
    | { id: Id; disabled?: boolean; type: 'pcdist'; p: Id; e: Id; at: EdgeAt; dir: DimDir } // Point to a circle's edge
    | { id: Id; disabled?: boolean; type: 'lcdist'; l: Id; e: Id; at: EdgeAt } // Line to a circle's edge
    | { id: Id; disabled?: boolean; type: 'ccdist'; e1: Id; e2: Id; at1: CircleAt; at2: CircleAt; dir: DimDir }
);

// `disabled`: kept in the drawing but ignored by the solver (a newer constraint overrode
// it; owner decision 2026-12-12). Absent = enabled.
export type Constraint = GeoConstraint | DimConstraint;

export const isActive = (c: Readonly<Constraint>): boolean => c.disabled !== true;
export type ConstraintType = Constraint['type'];
export type NewConstraint = Constraint extends infer C ? C extends Constraint ? Omit<C, 'id'> : never : never;

// Geometry part of a dimension (no id, value, driving flag or label).
export type DimGeo = DimConstraint extends infer C ? C extends DimConstraint ? Omit<C, 'id' | keyof DimFields> : never : never;

export const DIM_TYPES: ReadonlySet<ConstraintType> = new Set(['dist', 'hdist', 'vdist', 'pldist', 'lldist', 'rad', 'dia', 'ang',
    'angx', 'area', 'arclen', 'minr', 'pcdist', 'lcdist', 'ccdist']);

export type EdgeDim = DimConstraint & { type: 'pcdist' | 'lcdist' | 'ccdist' };
export const isEdgeDim = (c: Readonly<Constraint>): c is EdgeDim => c.type === 'pcdist' || c.type === 'lcdist' || c.type === 'ccdist';

// Dimensions whose value is an angle in degrees (no length unit).
export const isAngleDim = (c: { readonly type: string }): boolean => c.type === 'ang' || c.type === 'angx';

export const isDim = (c: Readonly<Constraint>): c is DimConstraint => DIM_TYPES.has(c.type);

export const CONSTRAINT_LABEL: Readonly<Record<ConstraintType, string>> = {
    hor: 'Horizontal', ver: 'Vertical', horp: 'Horizontal', verp: 'Vertical', par: 'Parallel', perp: 'Perpendicular',
    tan: 'Tangent', smooth: 'Tangent', eq: 'Equal', on: 'Point on object', mid: 'Midpoint', sym: 'Symmetric', symp: 'Symmetric',
    bis: 'Bisector',
    fix: 'Fix', fixent: 'Fix entity', dist: 'Distance', hdist: 'Horizontal distance', vdist: 'Vertical distance',
    pldist: 'Point-line distance', lldist: 'Line-line distance', rad: 'Radius', dia: 'Diameter', ang: 'Angle', angx: 'Angle from X axis',
    area: 'Area', arclen: 'Arc length', minr: 'Minor radius', pcdist: 'Point-circle distance', lcdist: 'Line-circle distance',
    ccdist: 'Circle-circle distance',
};

// Field names in file key order: point refs, then entity refs (per type).
export const CONSTRAINT_POINT_KEYS: Readonly<Record<ConstraintType, readonly string[]>> = {
    hor: [], ver: [], horp: ['a', 'b'], verp: ['a', 'b'], par: [], perp: [], tan: [], smooth: [], eq: [], on: ['p'], mid: ['p'],
    sym: ['a', 'b'], symp: ['a', 'b', 'p'], bis: [], fix: ['p'], fixent: [], dist: ['a', 'b'], hdist: ['a', 'b'],
    vdist: ['a', 'b'], pldist: ['p'], lldist: [], rad: [], dia: [], ang: [], angx: [], area: [], arclen: [],
    minr: [], pcdist: ['p'], lcdist: [], ccdist: [],
};

export const CONSTRAINT_ENTITY_KEYS: Readonly<Record<ConstraintType, readonly string[]>> = {
    hor: ['l'], ver: ['l'], horp: [], verp: [], par: ['l1', 'l2'], perp: ['l1', 'l2'], tan: ['e1', 'e2'],
    smooth: ['e1', 'e2'], eq: ['e1', 'e2'], on: ['e'], mid: ['l'], sym: ['l'], symp: [], bis: ['l', 'l1', 'l2'], fix: [], fixent: ['e'], dist: [], hdist: [],
    vdist: [], pldist: ['l'], lldist: ['l1', 'l2'], rad: ['e'], dia: ['e'], ang: ['l1', 'l2'], angx: ['l'],
    area: ['e'], arclen: ['e'], minr: ['e'], pcdist: ['e'], lcdist: ['l', 'e'], ccdist: ['e1', 'e2'],
};

const field = (c: Readonly<Constraint>, k: string): Id => (c as unknown as Record<string, Id>)[k] ?? 0;

export function constraintPointRefs(c: Readonly<Constraint>): Id[] {
    return CONSTRAINT_POINT_KEYS[c.type].map((k) => field(c, k));
}

export function constraintEntityRefs(c: Readonly<Constraint>): Id[] {
    return CONSTRAINT_ENTITY_KEYS[c.type].map((k) => field(c, k));
}

// Copy of c with point ids replaced through map.
export function remapConstraintPoints<C extends Constraint>(c: C, map: ReadonlyMap<Id, Id>): C {
    const out = { ...c } as unknown as Record<string, Id>;
    for (const k of CONSTRAINT_POINT_KEYS[c.type]) {
        const v = out[k];
        if (v !== undefined) out[k] = map.get(v) ?? v;
    }
    return out as unknown as C;
}

// Read access needed to check and measure constraints (Drawing implements it).
export interface GeoSource {
    point(id: Id): Readonly<Pt> | undefined;
    geo(id: Id): Readonly<Entity> | undefined; // Entity or polyline segment view
}

// lcc = line, circle or arc; tan = lcc or ellipse (arc); on = tan or spline; joint = line, arc or spline
// area = circle, ellipse or closed polyline; arc = arc (or polyline arc segment)
type Kind = 'line' | 'curve' | 'lcc' | 'eq' | 'tan' | 'on' | 'joint' | 'any' | 'area' | 'arc' | 'ell';

const isEll = (e: Readonly<Entity>): boolean => e.type === 'ellipse' || e.type === 'ellipseArc';

// End points of an open curve (line, arc, spline), for joints.
export function curveEnds(e: Readonly<Entity>): Id[] {
    if (e.type === 'line') return [e.p1, e.p2];
    if (e.type === 'arc' || e.type === 'ellipseArc') return [e.s, e.e];
    if (e.type === 'spline') return [e.poles[0] ?? 0, e.poles[e.poles.length - 1] ?? 0];
    return [];
}

function kindOk(e: Readonly<Entity> | undefined, k: Kind): boolean {
    if (!e) return false;
    switch (k) {
        case 'line': return e.type === 'line';
        case 'curve': return e.type === 'circle' || e.type === 'arc';
        case 'lcc': return e.type === 'line' || e.type === 'circle' || e.type === 'arc';
        case 'tan':
        case 'eq': return kindOk(e, 'lcc') || isEll(e);
        case 'on': return kindOk(e, 'tan') || e.type === 'spline';
        case 'joint': return e.type === 'line' || e.type === 'arc' || e.type === 'spline';
        case 'any': return true;
        case 'area': return e.type === 'circle' || e.type === 'ellipse' || (e.type === 'polyline' && e.closed);
        case 'arc': return e.type === 'arc';
        case 'ell': return isEll(e);
    }
}

// Entity kinds each constraint type accepts, per entity key.
const ENTITY_KINDS: Readonly<Record<ConstraintType, readonly Kind[]>> = {
    hor: ['line'], ver: ['line'], horp: [], verp: [], par: ['line', 'line'], perp: ['line', 'line'],
    tan: ['tan', 'tan'], smooth: ['joint', 'joint'], eq: ['eq', 'eq'], on: ['on'], mid: ['line'], sym: ['line'], symp: [],
    bis: ['line', 'line', 'line'], fix: [],
    fixent: ['any'], dist: [], hdist: [], vdist: [], pldist: ['line'], lldist: ['line', 'line'], rad: ['curve'],
    dia: ['curve'], ang: ['line', 'line'], angx: ['line'], area: ['area'], arclen: ['arc'], minr: ['ell'], pcdist: ['curve'],
    lcdist: ['line', 'curve'], ccdist: ['curve', 'curve'],
};

// Readable problem with a constraint record against the geometry, or null when valid.
// Constraints that would have to move or size an axis or the origin.
const NO_AXES: ReadonlySet<ConstraintType> = new Set<ConstraintType>(['hor', 'ver', 'eq', 'mid', 'smooth', 'fix', 'fixent', 'angx', 'rad',
    'dia', 'area', 'arclen', 'minr']);

export function constraintProblem(d: GeoSource, c: Readonly<Constraint>): string | null {
    const name = CONSTRAINT_LABEL[c.type] + ' ' + c.id;
    const pts = constraintPointRefs(c);
    for (const p of pts) if (!d.point(p)) return name + ': point ' + p + ' missing';
    if (new Set(pts).size !== pts.length) return name + ': uses the same point twice';
    const ents = constraintEntityRefs(c);
    const kinds = ENTITY_KINDS[c.type];
    for (let i = 0; i < ents.length; i++) {
        const id = ents[i] ?? 0;
        const e = d.geo(id);
        if (!e) return name + ': entity ' + id + ' missing';
        if (!kindOk(e, kinds[i] ?? 'any')) return name + ': entity ' + id + ' (' + e.type + ') does not fit';
    }
    if (ents.some(isReserved) || pts.some(isReserved)) {
        // The axes and the origin: only where they can hold something, and never alone.
        const ok = NO_AXES.has(c.type) || (c.type === 'bis' && isReserved(c.l)) ? false
            : [...ents, ...pts].some((x) => !isReserved(x));
        if (!ok) return name + ': the axes and the origin cannot be used here';
    }
    if (new Set(ents).size !== ents.length) return name + ': uses the same entity twice';
    const e1 = d.geo(ents[0] ?? 0), e2 = d.geo(ents[1] ?? 0);
    if (c.type === 'tan' && e1?.type === 'line' && e2?.type === 'line') return name + ': two lines cannot be tangent';
    if (c.type === 'tan' && e1 && e2 && (isEll(e1) || isEll(e2)) && e1.type !== 'line' && e2.type !== 'line') {
        return name + ': an ellipse can be tangent to a line only';
    }
    if (c.type === 'smooth' && e1 && e2) {
        const b = curveEnds(e2);
        if (!curveEnds(e1).some((p) => b.includes(p))) return name + ': the two curves must share an end point';
    }
    if (c.type === 'eq' && e1 && e2 && ((e1.type === 'line') !== (e2.type === 'line') || isEll(e1) !== isEll(e2))) {
        return name + ': equal needs two lines, two circles/arcs or two ellipses';
    }
    if ((c.type === 'on' || c.type === 'mid' || c.type === 'pldist') && e1) {
        // A point of the entity itself cannot be on it / its own midpoint.
        const own = entityPointIds(e1);
        if (own.includes(field(c, 'p'))) return name + ': point belongs to entity ' + e1.id;
    }
    if (c.type === 'pcdist' && e1 && (e1.type === 'circle' || e1.type === 'arc') && entityPointIds(e1).includes(c.p)) {
        return name + ': point belongs to entity ' + e1.id;
    }
    if (c.type === 'ccdist' && (c.at1 === 'mid' || c.at1 === 'center') && (c.at2 === 'mid' || c.at2 === 'center')) {
        return name + ': one of the two has to be an edge';
    }
    if (isDim(c)) {
        if (!(Number.isFinite(c.label[0]) && Number.isFinite(c.label[1]))) return name + ': bad label';
    }
    return null;
}

const P = (d: GeoSource, id: Id): Pt => {
    const p = d.point(id);
    if (!p) throw new Error('No point ' + id);
    return p;
};

function lineEnds(d: GeoSource, id: Id): [Pt, Pt] {
    const e = d.geo(id);
    if (e?.type !== 'line') throw new Error('Entity ' + id + ' is not a line');
    return [P(d, e.p1), P(d, e.p2)];
}

export function curveRadius(d: GeoSource, id: Id): number {
    const e = d.geo(id);
    if (e?.type === 'circle') return e.r;
    if (e?.type === 'arc') return arcGeom(P(d, e.c), P(d, e.s), P(d, e.e)).r;
    throw new Error('Entity ' + id + ' is not a circle or arc');
}

function minorRadius(d: GeoSource, id: Id): number {
    const e = d.geo(id);
    if (e?.type !== 'ellipse' && e?.type !== 'ellipseArc') throw new Error('Entity ' + id + ' is not an ellipse');
    return dist(P(d, e.c), P(d, e.m)) * e.ratio;
}

export function curveCenter(d: GeoSource, id: Id): Pt {
    const e = d.geo(id);
    if (e?.type !== 'circle' && e?.type !== 'arc') throw new Error('Entity ' + id + ' is not a circle or arc');
    return P(d, e.c);
}

// What a dimension to the edge of a circle measures: from a to b along the unit vector u.
// `signed` is negative when the two are the other way round (a point inside the circle). The
// solver uses signed = k * D + s1 * r1 + s2 * r2 with the distance D of the centers along u.
export interface EdgeSpan {
    a: Pt;
    b: Pt;
    u: Pt;
    signed: number;
    k: number;
    s1: number;
    s2: number;
}

export function edgeSpan(d: GeoSource, c: Readonly<EdgeDim>): EdgeSpan {
    const C = curveCenter(d, c.type === 'ccdist' ? c.e2 : c.e), r2 = curveRadius(d, c.type === 'ccdist' ? c.e2 : c.e);
    let A: Pt, r1 = 0, s1 = 0, s2: number, k = 1, dir: DimDir = 'near', flat: Pt | null = null;
    const sign = (at: CircleAt): number => (at === 'out' ? 1 : at === 'in' ? -1 : 0);
    if (c.type === 'ccdist') {
        A = curveCenter(d, c.e1);
        r1 = curveRadius(d, c.e1);
        s1 = sign(c.at1);
        s2 = sign(c.at2);
        if (c.at1 === 'mid' || c.at2 === 'mid') k = 0.5;
        dir = c.dir;
    } else {
        s2 = sign(c.at);
        if (c.type === 'pcdist') {
            A = P(d, c.p);
            dir = c.dir;
        } else {
            const [a, b] = lineEnds(d, c.l), L = dist(a, b) || 1;
            A = projectOnLine(C, a, b).p;
            flat = { x: -(b.y - a.y) / L, y: (b.x - a.x) / L };
        }
    }
    const v = sub(C, A), L = Math.hypot(v.x, v.y);
    let u: Pt;
    if (dir === 'hor') u = { x: v.x < 0 ? -1 : 1, y: 0 };
    else if (dir === 'ver') u = { x: 0, y: v.y < 0 ? -1 : 1 };
    else if (L >= MIN_LENGTH) u = mul(v, 1 / L);
    else { // Concentric: towards the label
        const l = Math.hypot(c.label[0], c.label[1]);
        u = flat ?? (l >= MIN_LENGTH ? { x: c.label[0] / l, y: c.label[1] / l } : { x: 1, y: 0 });
    }
    const D = v.x * u.x + v.y * u.y, m = mul(add(A, C), 0.5);
    const a = c.type === 'ccdist' && c.at1 === 'mid' ? m : add(A, mul(u, -s1 * r1));
    const b = c.type === 'ccdist' && c.at2 === 'mid' ? m : add(C, mul(u, s2 * r2));
    return { a, b, u, signed: k * D + s1 * r1 + s2 * r2, k, s1, s2 };
}

// Signed CCW angle from direction a to direction b, in (-pi, pi].
export function signedAngle(a: number, b: number): number {
    let x = (b - a) % (2 * Math.PI);
    if (x <= -Math.PI) x += 2 * Math.PI;
    if (x > Math.PI) x -= 2 * Math.PI;
    return x;
}

// Millimetres (mm^2 for an area) per unit of a dimension value in a drawing with display
// unit `u` (DECISIONS 2026-12-14: values of length dimensions are in the display unit);
// 1 for an angle.
export function dimFactor(c: { readonly type: string }, u: DisplayUnit): number {
    if (isAngleDim(c)) return 1;
    const k = unitScale(u);
    return c.type === 'area' ? k * k : k;
}

// Expression of a dimension moved from a drawing with unit `from` to one with unit `to`
// (part content is always mm): a plain number is converted; an expression is multiplied by
// the factor, and an earlier "(x)*k" is unwrapped when the factors cancel.
export function convertDimExpr(c: { readonly type: string }, expr: string, from: DisplayUnit, to: DisplayUnit): string {
    const f = dimFactor(c, from) / dimFactor(c, to);
    if (f === 1) return expr;
    const num = (v: number): string => String(Number(v.toPrecision(12)));
    const t = expr.trim();
    if (isPlainNumber(t)) return num(Number(t) * f);
    const m = /^\((.*)\)\*([0-9.e+-]+)$/i.exec(t);
    if (m && Math.abs(Number(m[2]) * f - 1) < 1e-9) return m[1] ?? t;
    return '(' + t + ')*' + num(f);
}

// Measured value of a dimension in the drawing's display unit (the value its expression
// stands for).
export function measureDimShown(d: GeoSource & { readonly settings: { readonly unit: DisplayUnit } },
    c: Readonly<DimConstraint>): number {
    return measureDim(d, c) / dimFactor(c, d.settings.unit);
}

// Current measured value of a dimension in mm (mm^2 for an area, degrees for 'ang').
export function measureDim(d: GeoSource, c: Readonly<DimConstraint>): number {
    switch (c.type) {
        case 'dist': return dist(P(d, c.a), P(d, c.b));
        case 'hdist': return P(d, c.b).x - P(d, c.a).x;
        case 'vdist': return P(d, c.b).y - P(d, c.a).y;
        case 'pldist': {
            const [a, b] = lineEnds(d, c.l);
            const p = P(d, c.p);
            return dist(p, projectOnLine(p, a, b).p);
        }
        case 'lldist': {
            const [a, b] = lineEnds(d, c.l1);
            const [p] = lineEnds(d, c.l2);
            return dist(p, projectOnLine(p, a, b).p);
        }
        case 'minr': return minorRadius(d, c.e);
        case 'pcdist':
        case 'lcdist':
        case 'ccdist': return Math.abs(edgeSpan(d, c).signed);
        case 'rad': return curveRadius(d, c.e);
        case 'dia': return 2 * curveRadius(d, c.e);
        case 'ang': {
            const [a1, a2] = lineEnds(d, c.l1);
            const [b1, b2] = lineEnds(d, c.l2);
            return c.sgn * signedAngle(angleTo(a1, a2), angleTo(b1, b2)) * 180 / Math.PI;
        }
        case 'angx': {
            const [a, b] = lineEnds(d, c.l);
            return normAngle(angleTo(a, b)) * 180 / Math.PI; // 0 .. 360
        }
        case 'area': return enclosedArea(d, c.e);
        case 'arclen': {
            const e = d.geo(c.e);
            if (e?.type !== 'arc') throw new Error('Entity ' + c.e + ' is not an arc');
            const g = arcGeom(P(d, e.c), P(d, e.s), P(d, e.e));
            return g.r * g.sweep;
        }
    }
}

// Resolved parts of a polyline (as core/poly segPart, on a GeoSource).
function polyPartsOf(d: GeoSource, e: Readonly<PolylineEnt>): PathPart[] {
    return e.segs.map((g, i): PathPart => {
        const [a, b] = segEnds(e, i);
        const pa = P(d, a), pb = P(d, b);
        if (g.k === 'line') return { k: 'seg', a: pa, b: pb };
        if (g.k === 'cubic') return { k: 'cubic', p0: pa, p1: P(d, g.h1), p2: P(d, g.h2), p3: pb };
        const ag = g.ccw ? arcGeom(P(d, g.c), pa, pb) : arcGeom(P(d, g.c), pb, pa);
        return { k: 'arc', c: ag.c, r: ag.r, a0: ag.a0, sweep: ag.sweep, rev: !g.ccw };
    });
}

// Enclosed area of a circle, ellipse or closed polyline (mm^2).
export function enclosedArea(d: GeoSource, id: Id): number {
    const e = d.geo(id);
    if (e?.type === 'circle') return Math.PI * e.r * e.r;
    if (e?.type === 'ellipse') {
        const a = dist(P(d, e.c), P(d, e.m));
        return Math.PI * a * a * e.ratio;
    }
    if (e?.type === 'polyline' && e.closed) return Math.abs(pathArea(polyPartsOf(d, e)));
    throw new Error('Entity ' + id + ' has no enclosed area');
}

// Middle of the bounding box of a polyline's vertices (area label anchor).
function polyMiddle(d: GeoSource, e: Readonly<PolylineEnt>): Pt {
    let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
    for (const id of e.v) {
        const p = P(d, id);
        x0 = Math.min(x0, p.x);
        y0 = Math.min(y0, p.y);
        x1 = Math.max(x1, p.x);
        y1 = Math.max(y1, p.y);
    }
    return { x: (x0 + x1) / 2, y: (y0 + y1) / 2 };
}

// Point the label offset is measured from (world mm).
export function dimAnchor(d: GeoSource, c: Readonly<DimConstraint>): Pt {
    const midOf = (a: Pt, b: Pt): Pt => ({ x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 });
    switch (c.type) {
        case 'dist':
        case 'hdist':
        case 'vdist': return midOf(P(d, c.a), P(d, c.b));
        case 'pldist': {
            const [a, b] = lineEnds(d, c.l);
            const p = P(d, c.p);
            return midOf(p, projectOnLine(p, a, b).p);
        }
        case 'lldist': {
            const [a, b] = lineEnds(d, c.l1);
            const [p] = lineEnds(d, c.l2);
            return midOf(p, projectOnLine(p, a, b).p);
        }
        case 'pcdist':
        case 'lcdist':
        case 'ccdist': {
            const s = edgeSpan(d, c);
            return midOf(s.a, s.b);
        }
        case 'minr': {
            const e = d.geo(c.e);
            if (e?.type !== 'ellipse' && e?.type !== 'ellipseArc') throw new Error('Entity ' + c.e + ' is not an ellipse');
            return P(d, e.c);
        }
        case 'rad':
        case 'dia': {
            const e = d.geo(c.e);
            if (!e || (e.type !== 'circle' && e.type !== 'arc')) throw new Error('Entity ' + c.e + ' is not a circle or arc');
            return P(d, e.c);
        }
        case 'ang': {
            const [a1, a2] = lineEnds(d, c.l1);
            const [b1, b2] = lineEnds(d, c.l2);
            const den = (a2.x - a1.x) * (b2.y - b1.y) - (a2.y - a1.y) * (b2.x - b1.x);
            if (den === 0) return midOf(a1, b1);
            const t = ((b1.x - a1.x) * (b2.y - b1.y) - (b1.y - a1.y) * (b2.x - b1.x)) / den;
            return { x: a1.x + t * (a2.x - a1.x), y: a1.y + t * (a2.y - a1.y) };
        }
        case 'angx': return lineEnds(d, c.l)[0];
        case 'area': {
            const e = d.geo(c.e);
            if (e?.type === 'circle' || e?.type === 'ellipse') return P(d, e.c);
            if (e?.type === 'polyline') return polyMiddle(d, e);
            throw new Error('Entity ' + c.e + ' has no enclosed area');
        }
        case 'arclen': {
            const e = d.geo(c.e);
            if (e?.type !== 'arc') throw new Error('Entity ' + c.e + ' is not an arc');
            const g = arcGeom(P(d, e.c), P(d, e.s), P(d, e.e));
            const am = g.a0 + g.sweep / 2;
            return { x: g.c.x + g.r * Math.cos(am), y: g.c.y + g.r * Math.sin(am) };
        }
    }
}
