// Document record types (SPEC 4). Lengths in mm, angles in radians.

import type { Constraint } from './constraints';

export type Id = number;

// The X and Y axes and the origin of a drawing (Phase 16): not records, but constraints can
// refer to them by these reserved ids. The axes are lines through the origin.
export const ORIGIN_PT: Id = -1;
export const AXIS_X_PT: Id = -2;
export const AXIS_Y_PT: Id = -3;
export const AXIS_X: Id = -4;
export const AXIS_Y: Id = -5;
export const isReserved = (id: Id): boolean => id < 0;
export const isAxis = (id: Id): boolean => id === AXIS_X || id === AXIS_Y;

export interface Pt {
    x: number;
    y: number;
}

export interface SolverPoint {
    id: Id;
    x: number;
    y: number;
}

// 'bylayer', '#rrggbb' or an ACI index 1..255 (strings checked at the file boundary).
export type Color = string | number;
// 'bylayer' or a linetype name from LINETYPES.
export type Linetype = string;
// 'bylayer' or a width in mm.
export type Lineweight = 'bylayer' | number;

export interface Attrs {
    layer: Id;
    color: Color;
    linetype: Linetype;
    lineweight: Lineweight;
    ltscale: number; // Linetype scale of this entity (dash lengths x this x the drawing's), > 0
    construction: boolean;
    locked: boolean;
}

export interface PointEnt extends Attrs {
    id: Id;
    type: 'point';
    p: Id;
}

export interface LineEnt extends Attrs {
    id: Id;
    type: 'line';
    p1: Id;
    p2: Id;
}

// CCW from s to e around c. Radius is |s - c|; e lies on the same circle.
export interface ArcEnt extends Attrs {
    id: Id;
    type: 'arc';
    c: Id;
    s: Id;
    e: Id;
}

export interface CircleEnt extends Attrs {
    id: Id;
    type: 'circle';
    c: Id;
    r: number;
}

// Polyline segment (SPEC 4.1). Segment i runs from v[i] to v[i + 1] (the last segment of a
// closed polyline back to v[0]). An arc segment keeps its center as a solver point and
// turns counterclockwise (ccw) or clockwise from its start vertex to its end vertex
// (owner decision 2026-12-12: center point instead of bulge). Segment ids share the id
// space of entities: constraints refer to a segment as to a line or arc.
export type PolySeg =
    | { id: Id; k: 'line' }
    | { id: Id; k: 'arc'; c: Id; ccw: boolean }
    | { id: Id; k: 'cubic'; h1: Id; h2: Id }; // Bezier handles (solver points), Phase 7

export interface PolylineEnt extends Attrs {
    id: Id;
    type: 'polyline';
    v: Id[]; // Vertex points, at least 2
    segs: PolySeg[]; // closed ? v.length : v.length - 1 segments
    closed: boolean;
}

// Ellipse (SPEC 4.1, Phase 7): center c and the end m of the major axis are solver points;
// ratio = minor / major radius in (0, 1].
export interface EllipseEnt extends Attrs {
    id: Id;
    type: 'ellipse';
    c: Id;
    m: Id;
    ratio: number;
}

// Elliptic arc: CCW from s to e, both solver points on the ellipse.
export interface EllipseArcEnt extends Attrs {
    id: Id;
    type: 'ellipseArc';
    c: Id;
    m: Id;
    ratio: number;
    s: Id;
    e: Id;
}

// Spline (NURBS, clamped): poles are solver points, knots.length = poles.length +
// degree + 1, weights.length = poles.length (all 1 = non-rational). A spline made through
// points keeps them in fit (plain coordinates) so the fit point tools can rebuild it;
// moving a pole directly turns it into a control point spline (fit = null).
export interface SplineEnt extends Attrs {
    id: Id;
    type: 'spline';
    degree: number;
    poles: Id[];
    knots: number[];
    weights: number[];
    fit: Pt[] | null;
}

// Text (SPEC 4.1 / 4.2): insert point p (solver point); height is the cap height in mm;
// angle in radians; spacing is extra letter spacing in mm; lineSpacing a factor of the
// font's line height. Lines are separated by '\n'. The font is stored by name with its
// kind; a missing font is drawn with the fallback of that kind and flagged.
export type TextHAlign = 'left' | 'center' | 'right';
export type TextVAlign = 'baseline' | 'middle' | 'top';
export interface TextEnt extends Attrs {
    id: Id;
    type: 'text';
    p: Id;
    text: string;
    font: string;
    fontKind: 'outline' | 'single';
    height: number;
    angle: number;
    spacing: number;
    lineSpacing: number;
    halign: TextHAlign;
    valign: TextVAlign;
}

// Part instance (SPEC 11.2): base point b and direction point d are solver points (d is
// kept 1 mm from b and gives the rotation); uniform scale > 0; mirror flips the part's Y
// axis before rotation; overrides maps exposed parameter names to expressions (evaluated
// with the parameters of the drawing or part that holds the instance; missing = default).
export interface PartRefEnt extends Attrs {
    id: Id;
    type: 'partRef';
    part: Id;
    b: Id;
    d: Id;
    scale: number;
    mirror: boolean;
    // Proportions changed (Phase 15): [shear, height factor] applied to the part's own
    // coordinates before mirror, scale and rotation: x' = x + shear * y, y' = height * y.
    distort?: [number, number];
    overrides: Record<string, string>;
}

// Bitmap (SPEC 12): origin p (solver point) is the lower left corner of the picture; ax
// and ay are the vectors along its bottom edge and its left edge (whole width and height in
// mm), so any affine map (rotation, scale, mirror, skew) keeps it exact. The pixels are in
// Drawing.images (image = record id). Display adjustments do not change the data:
// opacity 0..1, brightness and contrast -100..100, invert.
export interface ImageEnt extends Attrs {
    id: Id;
    type: 'image';
    p: Id;
    image: Id;
    ax: Pt;
    ay: Pt;
    opacity: number;
    brightness: number;
    contrast: number;
    invert: boolean;
}

// Pixel data of a bitmap (SPEC 12): embedded as base64 (PNG or JPEG bytes as stored), or
// linked to a file (desktop only; data is then null in the file and read from path on
// open). w and h are the size in pixels.
export type ImageMime = 'image/png' | 'image/jpeg';
export interface ImageRec {
    id: Id;
    name: string;
    mime: ImageMime;
    w: number;
    h: number;
    data: string | null;
    path: string | null;
}

export type Entity = PointEnt | LineEnt | ArcEnt | CircleEnt | PolylineEnt | EllipseEnt | EllipseArcEnt | SplineEnt | TextEnt
    | PartRefEnt | ImageEnt;
export type EntityType = Entity['type'];

export interface Layer {
    id: Id;
    name: string;
    parent: Id | null;
    color: string; // '#rrggbb'
    linetype: Linetype;
    lineweight: number; // mm
    visible: boolean;
    frozen: boolean;
    locked: boolean;
    export: boolean;
    construction: boolean;
    snap?: boolean; // false: shown, but not snapped to (Phase 16); absent = true
    dims?: boolean; // false: dimensions of its objects are not shown (Phase 19); absent = true
    cons?: boolean; // false: constraint symbols of its objects are not shown; absent = true
}

// Group (SPEC 10): members are entity ids or group ids (nested groups). Each entity
// and group belongs to at most one group; a group has at least one member.
export interface Group {
    id: Id;
    name: string;
    members: Id[];
    // Closed group (Phase 13): one rigid body whose inner constraints are hidden. `rot` is the
    // rotation (radians) since it was closed: inner constraints are solved in that frame.
    closed?: boolean;
    rot?: number;
}

export interface Param {
    name: string;
    expr: string;
}

// Contents of a part definition (SPEC 11.1): a drawing of its own whose origin is the base
// point. Ids are local to the part. Layers are matched to the drawing's layers by name;
// layer "0" takes the instance's layer.
export interface PartContent {
    layers: Layer[];
    params: Param[];
    points: SolverPoint[];
    entities: Entity[];
    constraints: Constraint[];
    groups: Group[];
}

// Library file a part came from: path inside its library and the content hash when
// it was inserted or last updated (SPEC 11.3).
export interface PartSource {
    library: string;
    path: string;
    hash: string;
}

export interface Part {
    id: Id;
    name: string;
    description: string;
    category: string; // Subfolder path in a library, '/' separated; '' = top level
    tags: string[];
    exposed: string[]; // Parameter names an instance may override; default = the parameter's expression
    content: PartContent;
    source: PartSource | null;
}

export type DisplayUnit = 'mm' | 'in';

export interface Settings {
    precision: number; // Display decimals of lengths
    anglePrecision: number; // Display decimals of angles (Phase 13)
    unit: DisplayUnit; // Unit of shown and typed lengths (Phase 13); stored values stay mm
    grid: number; // Fixed grid spacing in mm; 0 = adaptive
    currentLayer: Id;
    ltscale: number; // Drawing linetype scale (DXF $LTSCALE), > 0
    fonts: FontRef[]; // Fonts loaded from files or the system (bundled fonts are not listed)
    layerStates: LayerState[]; // Saved layer flags (SPEC 8, Phase 12)
    axes?: boolean; // false: axes and origin not shown and not usable (Phase 16); absent = true
}

// Named layer state (SPEC 8): visibility, freeze and lock of each layer, restored together.
export interface LayerState {
    name: string;
    layers: { layer: Id; visible: boolean; frozen: boolean; locked: boolean }[];
}

// Reference to a font that is not bundled (SPEC 4.2): loaded again from `path` when the
// drawing is opened (desktop), else the user is asked to load it.
export interface FontRef {
    name: string;
    kind: 'outline' | 'single';
    source: 'file' | 'system';
    path: string; // File path or system font name
}

export const DEFAULT_ATTRS: Omit<Attrs, 'layer'> = {
    color: 'bylayer',
    linetype: 'bylayer',
    lineweight: 'bylayer',
    ltscale: 1,
    construction: false,
    locked: false,
};

// Point-id fields of each entity type, in file key order.
export const ENTITY_POINT_KEYS: Readonly<Record<EntityType, readonly string[]>> = {
    point: ['p'],
    line: ['p1', 'p2'],
    arc: ['c', 's', 'e'],
    circle: ['c'],
    polyline: [], // Vertices, arc centers and handles are lists (v, segs[].c, segs[].h1 / h2)
    ellipse: ['c', 'm'],
    ellipseArc: ['c', 'm', 's', 'e'],
    spline: [], // Poles are a list
    text: ['p'],
    partRef: ['b', 'd'],
    image: ['p'],
};

export function entityPointIds(e: Entity): Id[] {
    switch (e.type) {
        case 'point': return [e.p];
        case 'line': return [e.p1, e.p2];
        case 'arc': return [e.c, e.s, e.e];
        case 'circle': return [e.c];
        case 'polyline': {
            const out = [...e.v], centers = new Set<Id>(); // Arcs of one polyline may share a center (slots)
            for (const g of e.segs) {
                if (g.k === 'arc' && !centers.has(g.c)) {
                    centers.add(g.c);
                    out.push(g.c);
                }
                if (g.k === 'cubic') out.push(g.h1, g.h2);
            }
            return out;
        }
        case 'ellipse': return [e.c, e.m];
        case 'ellipseArc': return [e.c, e.m, e.s, e.e];
        case 'spline': return [...e.poles];
        case 'text': return [e.p];
        case 'partRef': return [e.b, e.d];
        case 'image': return [e.p];
    }
}

// Copy of e with point ids replaced through map (ids not in map stay).
export function remapEntityPoints<E extends Entity>(e: E, map: ReadonlyMap<Id, Id>): E {
    const m = (id: Id): Id => map.get(id) ?? id;
    switch (e.type) {
        case 'point': return { ...e, p: m(e.p) };
        case 'line': return { ...e, p1: m(e.p1), p2: m(e.p2) };
        case 'arc': return { ...e, c: m(e.c), s: m(e.s), e: m(e.e) };
        case 'circle': return { ...e, c: m(e.c) };
        case 'polyline': return {
            ...e, v: e.v.map(m),
            segs: e.segs.map((g) => (g.k === 'arc' ? { ...g, c: m(g.c) } : g.k === 'cubic' ? { ...g, h1: m(g.h1), h2: m(g.h2) } : { ...g })),
        };
        case 'ellipse': return { ...e, c: m(e.c), m: m(e.m) };
        case 'ellipseArc': return { ...e, c: m(e.c), m: m(e.m), s: m(e.s), e: m(e.e) };
        case 'spline': return { ...e, poles: e.poles.map(m) };
        case 'text': return { ...e, p: m(e.p) };
        case 'partRef': return { ...e, b: m(e.b), d: m(e.d), overrides: { ...e.overrides },
            ...(e.distort ? { distort: [...e.distort] as [number, number] } : {}) };
        case 'image': return { ...e, p: m(e.p), ax: { ...e.ax }, ay: { ...e.ay } };
    }
}

// Vertex index at the start and end of segment i.
export function segEnds(e: Readonly<PolylineEnt>, i: number): [Id, Id] {
    const n = e.v.length;
    return [e.v[i] ?? 0, e.v[(i + 1) % n] ?? 0];
}

// A polyline segment seen as a line or arc entity (same id as the segment, attributes of
// the polyline). Arc views run counterclockwise, so a clockwise segment swaps its ends. A
// cubic segment is seen as a degree 3 spline (Bezier knots).
export function segView(e: Readonly<PolylineEnt>, i: number): LineEnt | ArcEnt | SplineEnt {
    const g = e.segs[i];
    if (!g) throw new Error('Polyline ' + e.id + ' has no segment ' + i);
    const [a, b] = segEnds(e, i);
    const attrs: Attrs = {
        layer: e.layer, color: e.color, linetype: e.linetype, lineweight: e.lineweight, ltscale: e.ltscale,
        construction: e.construction, locked: e.locked,
    };
    if (g.k === 'line') return { ...attrs, id: g.id, type: 'line', p1: a, p2: b };
    if (g.k === 'cubic') {
        return { ...attrs, id: g.id, type: 'spline', degree: 3, poles: [a, g.h1, g.h2, b], knots: BEZIER_KNOTS,
            weights: [1, 1, 1, 1], fit: null };
    }
    return { ...attrs, id: g.id, type: 'arc', c: g.c, s: g.ccw ? a : b, e: g.ccw ? b : a };
}

const BEZIER_KNOTS = [0, 0, 0, 0, 1, 1, 1, 1];

// Geometric elements: entities, with polylines replaced by their segment views.
export type Element = PointEnt | LineEnt | ArcEnt | CircleEnt | EllipseEnt | EllipseArcEnt | SplineEnt | TextEnt | PartRefEnt
    | ImageEnt;

const AXIS_LEN = 100; // mm: any length does, the lines are infinite

export const RESERVED_POINTS: ReadonlyMap<Id, Readonly<SolverPoint>> = new Map([
    [ORIGIN_PT, { id: ORIGIN_PT, x: 0, y: 0 }],
    [AXIS_X_PT, { id: AXIS_X_PT, x: AXIS_LEN, y: 0 }],
    [AXIS_Y_PT, { id: AXIS_Y_PT, x: 0, y: AXIS_LEN }],
]);

const axisLine = (id: Id, p2: Id): LineEnt => ({
    id, type: 'line', p1: ORIGIN_PT, p2, layer: 0, color: 'bylayer', linetype: 'bylayer', lineweight: 'bylayer', ltscale: 1,
    construction: true, locked: true,
});

export const RESERVED_ENTS: ReadonlyMap<Id, Readonly<LineEnt>> = new Map([
    [AXIS_X, axisLine(AXIS_X, AXIS_X_PT)], [AXIS_Y, axisLine(AXIS_Y, AXIS_Y_PT)],
]);
