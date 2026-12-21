// Snap engine (SPEC 9, Phase 1 modes). No DOM.
//
// Exclusive modes (end, middle, ...) take the candidate nearest to the cursor among
// entities within EXCLUSIVE_RANGE x snap radius; if there is none, the cursor is used.
// Auto snap looks within the snap radius and takes the first mode that has a candidate,
// in the priority order end > origin of the drawing > intersection > middle > center > perpendicular >
// tangential > bisector > on entity > grid. The X and Y axes are lines without ends (owner 2026-12-17):
// on entity, intersection and perpendicular find them, but a grid point on an axis wins.

import { centerPoints, endPoints, entityShape, midPoints, P } from '../core/entities';
import type { Drawing } from '../core/drawing';
import {
    angleOnArc, angleTo, dist, distToShape, closestOnShape, intersect, partLength, perpendicularFeet, pointAlongPart,
    reversePart, tangentPoints, type PathPart, type Shape,
} from '../core/geom';
import { curveAt, curveLength, isFullEll, onRange, paramAtLength } from '../core/curve';
import { POINT_EQ } from '../core/tolerance';
import { AXIS_X, AXIS_Y, isAxis, type Id, type Pt } from '../core/types';
import { snapToGrid } from '../render/grid';
import { instanceBox, instanceItems } from '../core/parts';
import { apply as transformPt } from '../core/transform';
import { itemsNear } from '../core/spatial';
import type { CornerRay } from './corner';

export type SnapMode = 'free' | 'grid' | 'end' | 'middle' | 'center' | 'on' | 'intersection' | 'perpendicular' |
    'tangential' | 'bisector' | 'reference' | 'refpoints' | 'distance' | 'auto';
export type SnapType = Exclude<SnapMode, 'auto'> | 'origin';

export const SNAP_CODES: Readonly<Record<SnapMode, string>> = {
    free: 'sf', grid: 'sg', end: 'se', middle: 'sm', center: 'sc', on: 'st', intersection: 'si',
    perpendicular: 'su', tangential: 'sb', bisector: 'sj', reference: 'sk', refpoints: 'sr', distance: 'sd', auto: 'sa',
};

export const SNAP_LABEL: Readonly<Record<SnapMode, string>> = {
    free: 'Free', grid: 'Grid', end: 'End', middle: 'Middle', center: 'Center', on: 'On entity',
    intersection: 'Intersection', perpendicular: 'Perpendicular', tangential: 'Tangential', bisector: 'Bisector',
    reference: 'Selection reference points', refpoints: 'Reference points', distance: 'Distance from end', auto: 'Auto',
};

export const AUTO_PRIORITY: readonly SnapType[] = ['end', 'origin', 'intersection', 'middle', 'center', 'reference',
    'perpendicular', 'tangential', 'bisector', 'on', 'grid'];

export const DEFAULT_SNAP_RADIUS_PX = 10;
export const EXCLUSIVE_RANGE = 5; // Exclusive modes search this many snap radii around the cursor

export interface SnapResult {
    p: Pt;
    type: SnapType;
    entity: Id | null;
    ray?: CornerRay; // Bisector: the one the point is on
}

export interface SnapInput {
    drawing: Drawing;
    cursor: Pt; // World
    mode: SnapMode;
    radius: number; // Snap radius in world units (snap radius px / scale)
    gridSpacing: number; // Current minor grid spacing in mm
    base: Pt | null; // Reference point for perpendicular / tangential (last point of the tool)
    snappable: (id: Id) => boolean; // Visible and not frozen
    exclude?: ReadonlySet<Id>; // Entities being edited / previewed
    refPoints?: readonly Pt[]; // Selection reference points (SK): box corners, side middles, center
    openEnds?: readonly { p: Pt; id: Id | null; r: number }[]; // Free ends, each with the distance it attracts from (auto snap)
    origin?: boolean; // The origin and the axes of the drawing are snapped to (axes switched on)
    rays?: readonly CornerRay[]; // Bisectors of the corner at the base (snap/corner.ts)
    distance?: number; // Distance snap (SD): mm from the nearer end along the entity
}

// Reference points of a box: 4 corners, 4 side middles, center (SPEC 6, SK snap).
export function boxRefPoints(b: { minX: number; minY: number; maxX: number; maxY: number }): Pt[] {
    const xs = [b.minX, (b.minX + b.maxX) / 2, b.maxX], ys = [b.minY, (b.minY + b.maxY) / 2, b.maxY];
    const out: Pt[] = [];
    for (const y of ys) for (const x of xs) out.push({ x, y });
    return out;
}

interface Cand {
    p: Pt;
    entity: Id | null;
    ray?: CornerRay;
}

function nearEntities(inp: SnapInput, range: number): { id: Id; s: Shape; d: number }[] {
    const out: { id: Id; s: Shape; d: number }[] = [];
    // Elements: a polyline snaps segment by segment (ends, middles, arc centers).
    // Candidates from the spatial index (SPEC 17), in draw order.
    for (const id of itemsNear(inp.drawing, 'elements', inp.cursor.x, inp.cursor.y, range)) {
        const e = inp.drawing.geo(id);
        if (!e) continue;
        const own = inp.drawing.ownerOf(e.id);
        if (!inp.snappable(own) || inp.exclude?.has(own)) continue;
        if (e.type === 'partRef') {
            // An instance snaps on its geometry (texts by their insert point) and its base point.
            const bx = instanceBox(inp.drawing, e);
            const far = inp.cursor.x < bx.minX - range || inp.cursor.x > bx.maxX + range || inp.cursor.y < bx.minY - range
                || inp.cursor.y > bx.maxY + range;
            const base: Shape = { k: 'point', p: P(inp.drawing, e.b) };
            for (const s of far ? [base] : [base, ...instanceItems(inp.drawing, e).map((it): Shape => (it.ent.type === 'text'
                ? { k: 'point', p: transformPt(it.m, P(it.src, it.ent.p)) } : it.shape))]) {
                const d = distToShape(inp.cursor, s);
                if (d <= range) out.push({ id: e.id, s, d });
            }
            continue;
        }
        // A text snaps by its insert point only.
        const s: Shape = e.type === 'text' ? { k: 'point', p: P(inp.drawing, e.p) } : entityShape(inp.drawing, e);
        const d = distToShape(inp.cursor, s);
        if (d <= range) out.push({ id: e.id, s, d });
    }
    out.sort((a, b) => a.d - b.d);
    return out;
}

// The axes near the cursor, long enough for everything near the cursor and for the foot of a
// perpendicular from the base.
function nearAxes(inp: SnapInput, range: number): { id: Id; s: Shape; d: number }[] {
    if (!inp.origin) return [];
    const c = inp.cursor, b = inp.base ?? c, far = range * 2;
    const x0 = Math.min(c.x, b.x) - far, x1 = Math.max(c.x, b.x) + far, y0 = Math.min(c.y, b.y) - far, y1 = Math.max(c.y, b.y) + far;
    const out: { id: Id; s: Shape; d: number }[] = [
        { id: AXIS_X, s: { k: 'seg', a: { x: x0, y: 0 }, b: { x: x1, y: 0 } }, d: Math.abs(c.y) },
        { id: AXIS_Y, s: { k: 'seg', a: { x: 0, y: y0 }, b: { x: 0, y: y1 } }, d: Math.abs(c.x) },
    ];
    return out.filter((a) => a.d <= range).sort((p, q) => p.d - q.d);
}

const AXIS_TYPES: ReadonlySet<SnapType> = new Set<SnapType>(['on', 'intersection', 'perpendicular']); // An axis has no ends and no middle

function candidates(type: SnapType, inp: SnapInput, ents: { id: Id; s: Shape }[]): Cand[] {
    const c: Cand[] = [];
    switch (type) {
        case 'free':
            return [{ p: inp.cursor, entity: null }];
        case 'grid': {
            if (!(inp.gridSpacing > 0)) return [];
            return [{ p: { x: snapToGrid(inp.cursor.x, inp.gridSpacing), y: snapToGrid(inp.cursor.y, inp.gridSpacing) },
                entity: null }];
        }
        case 'origin': return inp.origin ? [{ p: { x: 0, y: 0 }, entity: null }] : [];
        case 'end':
            for (const e of ents) for (const p of endPoints(e.s)) c.push({ p, entity: e.id });
            return inp.mode === 'end' ? [...c, ...candidates('origin', inp, ents)] : c;
        case 'middle':
            for (const e of ents) for (const p of midPoints(e.s)) c.push({ p, entity: e.id });
            return c;
        case 'center':
            for (const e of ents) for (const p of centerPoints(e.s)) c.push({ p, entity: e.id });
            return c;
        case 'on': {
            const e = ents[0];
            return e ? [{ p: closestOnShape(inp.cursor, e.s), entity: e.id }] : [];
        }
        case 'intersection':
            for (let i = 0; i < ents.length; i++) {
                for (let j = i + 1; j < ents.length; j++) {
                    const a = ents[i], b = ents[j];
                    if (!a || !b) continue;
                    for (const p of intersect(a.s, b.s)) c.push({ p, entity: a.id });
                }
            }
            return c;
        case 'perpendicular': {
            if (!inp.base) return [];
            for (const e of ents) {
                for (const p of perpendicularFeet(inp.base, e.s)) {
                    if (isAxis(e.id) && dist(p, inp.base) <= POINT_EQ) continue; // The line starts on the axis
                    if (onExtent(p, e.s)) c.push({ p, entity: e.id });
                }
            }
            return c;
        }
        case 'bisector': return onRays(inp, ents);
        case 'reference':
            return (inp.refPoints ?? []).map((p) => ({ p, entity: null }));
        case 'refpoints':
            // End, middle and center points, and the quadrant points of circles and arcs.
            for (const e of ents) {
                for (const p of [...endPoints(e.s), ...midPoints(e.s), ...centerPoints(e.s), ...quadrants(e.s)]) {
                    c.push({ p, entity: e.id });
                }
            }
            return [...c, ...candidates('origin', inp, ents)];
        case 'distance': {
            const dd = inp.distance ?? 0;
            for (const e of ents) for (const p of fromEnds(e.s, dd)) c.push({ p, entity: e.id });
            return c;
        }
        case 'tangential': {
            if (!inp.base) return [];
            for (const e of ents) {
                if (e.s.k !== 'circle' && e.s.k !== 'arc') continue;
                for (const p of tangentPoints(inp.base, e.s.c, e.s.r)) {
                    if (onExtent(p, e.s)) c.push({ p, entity: e.id });
                }
            }
            return c;
        }
    }
}

// On a bisector: where it crosses an object near the cursor, else a grid point on it, else the
// place next to the cursor.
function onRays(inp: SnapInput, ents: { id: Id; s: Shape }[]): Cand[] {
    const base = inp.base, near = (q: Pt): boolean => dist(q, inp.cursor) <= inp.radius;
    if (!base) return [];
    return (inp.rays ?? []).flatMap((ray): Cand[] => {
        const ux = Math.cos(ray.dir), uy = Math.sin(ray.dir);
        const t = (inp.cursor.x - base.x) * ux + (inp.cursor.y - base.y) * uy;
        if (t <= POINT_EQ) return [];
        const at = (s: number): Pt => ({ x: base.x + s * ux, y: base.y + s * uy });
        const line: Shape = { k: 'seg', a: base, b: at(t + 2 * inp.radius) };
        const hits = ents.flatMap((e) => intersect(line, e.s).filter((q) => near(q) && dist(q, base) > POINT_EQ)
            .map((q): Cand => ({ p: q, entity: e.id, ray })));
        if (hits.length) return hits;
        const g = candidates('grid', inp, [])[0]?.p;
        const onGrid = g && near(g) && dist(g, base) > POINT_EQ && dist(closestOnShape(g, line), g) <= POINT_EQ;
        return [{ p: onGrid ? g : at(t), entity: null, ray }];
    });
}

function quadrants(s: Shape): Pt[] {
    if (s.k === 'ell') return [0, 1, 2, 3].map((k) => k * Math.PI / 2).filter((t) => onRange(s, t)).map((t) => curveAt(s, t));
    if (s.k !== 'circle' && s.k !== 'arc') return [];
    const q = [0, 1, 2, 3].map((k) => ({ x: s.c.x + s.r * Math.cos((k * Math.PI) / 2), y: s.c.y + s.r * Math.sin((k * Math.PI) / 2) }));
    return s.k === 'circle' ? q : q.filter((p) => onExtent(p, s));
}

// Points at distance d from both ends along a line, an arc or a path (polyline).
function fromEnds(s: Shape, d: number): Pt[] {
    if (!(d > 0)) return [];
    if (s.k === 'ell') {
        if (isFullEll(s)) return [];
        const L = curveLength(s);
        return d > L ? [] : [curveAt(s, paramAtLength(s, d)), curveAt(s, paramAtLength(s, L - d))];
    }
    const parts: PathPart[] = s.k === 'path' ? s.parts : s.k === 'seg' || s.k === 'cubic' ? [s] : s.k === 'arc' ? [{ ...s, rev: false }] : [];
    if (parts.length === 0 || (s.k === 'path' && s.closed)) return [];
    const along = (ps: readonly PathPart[], dd: number): Pt | null => {
        let left = dd;
        for (const p of ps) {
            const L = partLength(p);
            if (left <= L) return pointAlongPart(p, left);
            left -= L;
        }
        return null;
    };
    const back = [...parts].reverse().map(reversePart);
    return [along(parts, d), along(back, d)].filter((p): p is Pt => p !== null);
}

function onExtent(p: Pt, s: Shape): boolean {
    if (s.k === 'arc') return angleOnArc(angleTo(s.c, p), s.a0, s.sweep, POINT_EQ / Math.max(s.r, POINT_EQ));
    if (s.k === 'seg') return dist(closestOnShape(p, s), p) <= POINT_EQ;
    return true;
}

function nearest(cs: Cand[], cursor: Pt, maxDist: number): Cand | null {
    let best: Cand | null = null;
    let bd = Infinity;
    for (const c of cs) {
        const d = dist(c.p, cursor);
        if (d <= maxDist && d < bd) {
            bd = d;
            best = c;
        }
    }
    return best;
}

// Free ends come before the grid, from a little farther than other points (Phase 16).
export function snap(inp: SnapInput): SnapResult {
    const s = snapMode(inp);
    if (!inp.openEnds?.length) return s;
    let best: { p: Pt; id: Id | null } | null = null, bd = Infinity;
    for (const e of inp.openEnds) {
        const d = dist(e.p, inp.cursor);
        if (d <= e.r && d < bd) {
            best = e;
            bd = d;
        }
    }
    if (!best || (s.type !== 'grid' && s.type !== 'free' && s.type !== 'on' && dist(s.p, inp.cursor) <= bd)) return s;
    return { p: best.p, type: 'end', entity: best.id };
}

// Nearest first; an object at the same place comes before the axis.
function addAxes(ents: { id: Id; s: Shape; d: number }[], inp: SnapInput, range: number): { id: Id; s: Shape; d: number }[] {
    const axes = nearAxes(inp, range);
    return axes.length ? [...ents, ...axes].sort((a, b) => a.d - b.d) : ents;
}

const found = (c: Cand, type: SnapType): SnapResult => ({ p: c.p, type, entity: c.entity, ...(c.ray ? { ray: c.ray } : {}) });

function snapMode(inp: SnapInput): SnapResult {
    if (inp.mode === 'free') return { p: inp.cursor, type: 'free', entity: null };
    if (inp.mode === 'grid') {
        const g = candidates('grid', inp, [])[0];
        return g ? { p: g.p, type: 'grid', entity: null } : { p: inp.cursor, type: 'free', entity: null };
    }
    if (inp.mode === 'auto') {
        const ents = nearEntities(inp, inp.radius * 2); // Entities near enough to have a candidate in range
        const withAxes = addAxes(ents, inp, inp.radius * 2);
        for (const t of AUTO_PRIORITY) {
            const c = nearest(candidates(t, inp, AXIS_TYPES.has(t) ? withAxes : ents), inp.cursor, t === 'grid' ? Infinity : inp.radius);
            if (c && t === 'on' && c.entity !== null && isAxis(c.entity)) {
                const g = candidates('grid', inp, [])[0]; // A grid point on the axis: round values stay easy
                if (g && dist(g.p, inp.cursor) <= inp.radius && (c.entity === AXIS_X ? g.p.y : g.p.x) === 0) continue;
            }
            if (c && (t !== 'grid' || dist(c.p, inp.cursor) <= inp.radius)) return found(c, t);
        }
        return { p: inp.cursor, type: 'free', entity: null };
    }
    const range = inp.radius * EXCLUSIVE_RANGE;
    const near = nearEntities(inp, range), ents = AXIS_TYPES.has(inp.mode) ? addAxes(near, inp, range) : near;
    const c = nearest(candidates(inp.mode, inp, ents), inp.cursor, range * 2);
    return c ? found(c, inp.mode) : { p: inp.cursor, type: 'free', entity: null };
}
