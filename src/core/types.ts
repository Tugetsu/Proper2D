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

export type Entity = PointEnt | LineEnt | ArcEnt | CircleEnt;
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
}

export const DEFAULT_ATTRS: Omit<Attrs, 'layer'> = {
    color: 'bylayer',
    linetype: 'bylayer',
    lineweight: 'bylayer',
    construction: false,
    locked: false,
};

// Point-id fields of each entity type, in file key order.
export const ENTITY_POINT_KEYS: Readonly<Record<EntityType, readonly string[]>> = {
    point: ['p'],
    line: ['p1', 'p2'],
    arc: ['c', 's', 'e'],
    circle: ['c'],
};

export function entityPointIds(e: Entity): Id[] {
    switch (e.type) {
        case 'point': return [e.p];
        case 'line': return [e.p1, e.p2];
        case 'arc': return [e.c, e.s, e.e];
        case 'circle': return [e.c];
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
    }
}
