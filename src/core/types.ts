// Document record types (SPEC 4). Lengths in mm, angles in radians.

export type Id = number;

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
    | { id: Id; k: 'arc'; c: Id; ccw: boolean };

export interface PolylineEnt extends Attrs {
    id: Id;
    type: 'polyline';
    v: Id[]; // Vertex points, at least 2
    segs: PolySeg[]; // closed ? v.length : v.length - 1 segments
    closed: boolean;
}

export type Entity = PointEnt | LineEnt | ArcEnt | CircleEnt | PolylineEnt;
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
}

// Group (SPEC 10): members are entity ids or group ids (nested groups). Each entity
// and group belongs to at most one group; a group has at least one member.
export interface Group {
    id: Id;
    name: string;
    members: Id[];
}

export interface Param {
    name: string;
    expr: string;
}

export interface Settings {
    precision: number; // Display decimals
    grid: number; // Fixed grid spacing in mm; 0 = adaptive
    currentLayer: Id;
    ltscale: number; // Drawing linetype scale (DXF $LTSCALE), > 0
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
    polyline: [], // Vertices and arc centers are lists (v, segs[].c)
};

export function entityPointIds(e: Entity): Id[] {
    switch (e.type) {
        case 'point': return [e.p];
        case 'line': return [e.p1, e.p2];
        case 'arc': return [e.c, e.s, e.e];
        case 'circle': return [e.c];
        case 'polyline': {
            const out = [...e.v];
            for (const g of e.segs) if (g.k === 'arc') out.push(g.c);
            return out;
        }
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
        case 'polyline': return { ...e, v: e.v.map(m), segs: e.segs.map((g) => (g.k === 'arc' ? { ...g, c: m(g.c) } : { ...g })) };
    }
}

// Vertex index at the start and end of segment i.
export function segEnds(e: Readonly<PolylineEnt>, i: number): [Id, Id] {
    const n = e.v.length;
    return [e.v[i] ?? 0, e.v[(i + 1) % n] ?? 0];
}

// A polyline segment seen as a line or arc entity (same id as the segment, attributes of
// the polyline). Arc views run counterclockwise, so a clockwise segment swaps its ends.
export function segView(e: Readonly<PolylineEnt>, i: number): LineEnt | ArcEnt {
    const g = e.segs[i];
    if (!g) throw new Error('Polyline ' + e.id + ' has no segment ' + i);
    const [a, b] = segEnds(e, i);
    const attrs: Attrs = {
        layer: e.layer, color: e.color, linetype: e.linetype, lineweight: e.lineweight, ltscale: e.ltscale,
        construction: e.construction, locked: e.locked,
    };
    if (g.k === 'line') return { ...attrs, id: g.id, type: 'line', p1: a, p2: b };
    return { ...attrs, id: g.id, type: 'arc', c: g.c, s: g.ccw ? a : b, e: g.ccw ? b : a };
}

// Geometric elements: entities, with polylines replaced by their segment views.
export type Element = PointEnt | LineEnt | ArcEnt | CircleEnt;
