// Polyline geometry (SPEC 4.1): resolved paths, lengths, area, bulges. No DOM.

import { P, arcGeom } from './entities';
import type { Drawing } from './drawing';
import {
    angleTo, dist, distToShape, pathArea, partLength, polar, type PathPart, type Shape,
} from './geom';
import { POINT_EQ } from './tolerance';
import { segEnds, type Id, type PolylineEnt, type Pt } from './types';

// Resolved part of segment i (path order).
export function segPart(d: Drawing, e: Readonly<PolylineEnt>, i: number): PathPart {
    const g = e.segs[i];
    if (!g) throw new Error('Polyline ' + e.id + ' has no segment ' + i);
    const [a, b] = segEnds(e, i);
    const pa = P(d, a), pb = P(d, b);
    if (g.k === 'line') return { k: 'seg', a: pa, b: pb };
    if (g.k === 'cubic') return { k: 'cubic', p0: pa, p1: P(d, g.h1), p2: P(d, g.h2), p3: pb };
    const ag = g.ccw ? arcGeom(P(d, g.c), pa, pb) : arcGeom(P(d, g.c), pb, pa);
    return { k: 'arc', c: ag.c, r: ag.r, a0: ag.a0, sweep: ag.sweep, rev: !g.ccw };
}

export function polyParts(d: Drawing, e: Readonly<PolylineEnt>): PathPart[] {
    return e.segs.map((_, i) => segPart(d, e, i));
}

export function polyShape(d: Drawing, e: Readonly<PolylineEnt>): Shape {
    return { k: 'path', parts: polyParts(d, e), closed: e.closed };
}

export function polyLength(d: Drawing, e: Readonly<PolylineEnt>): number {
    return polyParts(d, e).reduce((s, p) => s + partLength(p), 0);
}

// Enclosed area of a closed polyline (absolute), null when open.
export function polyArea(d: Drawing, e: Readonly<PolylineEnt>): number | null {
    return e.closed ? Math.abs(pathArea(polyParts(d, e))) : null;
}

// Index of the segment nearest to p.
export function nearestSeg(d: Drawing, e: Readonly<PolylineEnt>, p: Pt): number {
    let best = 0, bd = Infinity;
    polyParts(d, e).forEach((q, i) => {
        const dd = distToShape(p, q);
        if (dd < bd) {
            bd = dd;
            best = i;
        }
    });
    return best;
}

// Bulge of an arc part (DXF): tan(sweep / 4), negative when clockwise.
export function partBulge(p: PathPart): number {
    if (p.k === 'seg' || p.k === 'cubic') return 0;
    const b = Math.tan(p.sweep / 4);
    return p.rev ? -b : b;
}

// Center of the arc from a to b with the given bulge (non-zero), and its direction.
export function bulgeArc(a: Pt, b: Pt, bulge: number): { c: Pt; ccw: boolean } {
    const chord = dist(a, b);
    const sweep = 4 * Math.atan(Math.abs(bulge));
    const r = chord / (2 * Math.sin(sweep / 2));
    const ccw = bulge > 0;
    // The center lies on the chord's perpendicular bisector, to the left when CCW and
    // the arc is shorter than half a turn.
    const m = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
    const h = r * Math.cos(sweep / 2); // Signed: negative for arcs over half a turn
    const ang = angleTo(a, b) + (ccw ? Math.PI / 2 : -Math.PI / 2);
    return { c: polar(m, h, ang), ccw };
}

// Vertex positions of a polyline.
export function polyVertices(d: Drawing, e: Readonly<PolylineEnt>): Pt[] {
    return e.v.map((id) => P(d, id));
}

// Is a point (id) one of the polyline's vertices?
export function vertexIndex(e: Readonly<PolylineEnt>, id: Id): number {
    return e.v.indexOf(id);
}

// Do two points coincide within the point tolerance?
export const coincide = (a: Pt, b: Pt): boolean => dist(a, b) <= POINT_EQ;
