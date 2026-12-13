// Entity geometry helpers: resolve point ids, measurements, effective attributes.

import {
    angleTo, arcEnd, arcStart, ccwSweep, dist, mid, shapeBox, type Box, type Shape, TAU,
} from './geom';
import type { Drawing } from './drawing';
import type { EllipseArcEnt, EllipseEnt, Entity, Id, Layer, Pt, SplineEnt, TextEnt } from './types';
import { textLayout } from './text';
import { aciToHex } from './colors';
import { ellParamOfPoint, type Ell } from './curve';
import { toCubics, type Nurbs } from './nurbs';
import { polyShape } from './poly';
import { instanceShape } from './parts';
import { imageShape } from './image';

export function P(d: Drawing, id: Id): Pt {
    const p = d.point(id);
    if (!p) throw new Error('No point ' + id);
    return p;
}

export interface ArcGeom {
    c: Pt;
    r: number;
    a0: number; // Start angle
    a1: number; // End angle (normalized like a0 + sweep)
    sweep: number; // CCW sweep (0, 2pi]
}

export function arcGeom(c: Pt, s: Pt, e: Pt): ArcGeom {
    const r = dist(c, s);
    const a0 = angleTo(c, s);
    const sweep = ccwSweep(a0, angleTo(c, e));
    return { c, r, a0, a1: a0 + sweep, sweep };
}

// Ellipse or elliptic arc shape. The arc runs CCW from the parameter of s to that of e.
export function ellShape(d: Drawing, e: Readonly<EllipseEnt | EllipseArcEnt>): Ell {
    const c = P(d, e.c), m = P(d, e.m);
    const a = Math.max(dist(c, m), 1e-12);
    const base: Ell = { k: 'ell', c, a, b: a * e.ratio, rot: angleTo(c, m), t0: 0, sweep: TAU };
    if (e.type === 'ellipse') return base;
    const t0 = ellParamOfPoint(base, P(d, e.s)), t1 = ellParamOfPoint(base, P(d, e.e));
    return { ...base, t0, sweep: ccwSweep(t0, t1) };
}

export function splineNurbs(d: Drawing, e: Readonly<SplineEnt>): Nurbs {
    return { degree: e.degree, poles: e.poles.map((id) => P(d, id)), knots: e.knots, weights: e.weights };
}

// A spline is drawn and measured as its cubic Bezier pieces.
export function splineShape(d: Drawing, e: Readonly<SplineEnt>): Shape {
    const parts = toCubics(splineNurbs(d, e));
    const first = parts[0], last = parts[parts.length - 1];
    const closed = !!first && !!last && dist(first.p0, last.p3) <= 1e-9 && parts.length > 1;
    return { k: 'path', parts, closed };
}

export function entityShape(d: Drawing, e: Readonly<Entity>): Shape {
    switch (e.type) {
        case 'point': return { k: 'point', p: P(d, e.p) };
        case 'line': return { k: 'seg', a: P(d, e.p1), b: P(d, e.p2) };
        case 'circle': return { k: 'circle', c: P(d, e.c), r: e.r };
        case 'arc': {
            const g = arcGeom(P(d, e.c), P(d, e.s), P(d, e.e));
            return { k: 'arc', c: g.c, r: g.r, a0: g.a0, sweep: g.sweep };
        }
        case 'polyline': return polyShape(d, e);
        case 'ellipse':
        case 'ellipseArc': return ellShape(d, e);
        case 'spline': return splineShape(d, e);
        case 'text': return textShape(d, e);
        case 'partRef': return instanceShape(d, e);
        case 'image': return imageShape(d, e);
    }
}

// A text is picked, boxed and snapped by its box outline (its glyphs are drawn apart).
export function textShape(d: Drawing, e: Readonly<TextEnt>): Shape {
    const b = textLayout(d, e).box;
    const parts = b.map((a, i) => ({ k: 'seg' as const, a, b: b[(i + 1) % 4] ?? a }));
    return { k: 'path', parts, closed: true };
}

export function entityBox(d: Drawing, e: Readonly<Entity>): Box {
    return shapeBox(entityShape(d, e));
}

// Snap-relevant characteristic points.
export function endPoints(s: Shape): Pt[] {
    switch (s.k) {
        case 'point': return [s.p];
        case 'seg': return [s.a, s.b];
        case 'arc': return [arcStart(s), arcEnd(s)];
        case 'circle': return [];
        case 'ell': return e2(s);
        case 'cubic': return [s.p0, s.p3];
        case 'path': {
            const out: Pt[] = [];
            for (const q of s.parts) for (const p of endPoints(q)) if (!out.some((o) => o.x === p.x && o.y === p.y)) out.push(p);
            return out;
        }
    }
}

export function midPoints(s: Shape): Pt[] {
    switch (s.k) {
        case 'seg': return [mid(s.a, s.b)];
        case 'arc': return [{ x: s.c.x + s.r * Math.cos(s.a0 + s.sweep / 2), y: s.c.y + s.r * Math.sin(s.a0 + s.sweep / 2) }];
        case 'path': return s.parts.flatMap((q) => midPoints(q));
        case 'ell': return s.sweep >= TAU - 1e-12 ? [] : [ellPoint(s, s.t0 + s.sweep / 2)];
        default: return [];
    }
}

export function centerPoints(s: Shape): Pt[] {
    if (s.k === 'path') return s.parts.flatMap((q) => centerPoints(q));
    return s.k === 'arc' || s.k === 'circle' || s.k === 'ell' ? [s.c] : [];
}

// Ends of an elliptic arc (none for a full ellipse).
function e2(s: Ell): Pt[] {
    if (s.sweep >= TAU - 1e-12) return [];
    return [ellPoint(s, s.t0), ellPoint(s, s.t0 + s.sweep)];
}

export function ellPoint(s: Ell, t: number): Pt {
    const x = s.a * Math.cos(t), y = s.b * Math.sin(t);
    return { x: s.c.x + x * Math.cos(s.rot) - y * Math.sin(s.rot), y: s.c.y + x * Math.sin(s.rot) + y * Math.cos(s.rot) };
}

// Measurements shown in cursor readout and property editor.
export function lineLength(a: Pt, b: Pt): number { return dist(a, b); }

// Line angle in [0, 2pi).
export function lineAngle(a: Pt, b: Pt): number {
    const r = angleTo(a, b);
    return r < 0 ? r + TAU : r;
}

export function arcLength(r: number, sweep: number): number { return r * sweep; }

// ---- effective attributes ----

export function effectiveColor(e: Readonly<Entity>, layer: Readonly<Layer> | undefined): string {
    if (e.color === 'bylayer') return layer?.color ?? '#ffffff';
    if (typeof e.color === 'number') return aciToHex(e.color);
    return e.color;
}

export function effectiveLinetype(e: Readonly<Entity>, layer: Readonly<Layer> | undefined): string {
    return e.linetype === 'bylayer' ? layer?.linetype ?? 'CONTINUOUS' : e.linetype;
}

export function effectiveLineweight(e: Readonly<Entity>, layer: Readonly<Layer> | undefined): number {
    return e.lineweight === 'bylayer' ? layer?.lineweight ?? 0.25 : e.lineweight;
}

export function isConstruction(e: Readonly<Entity>, layer: Readonly<Layer> | undefined): boolean {
    return e.construction || (layer?.construction ?? false);
}

export const ENTITY_LABEL: Readonly<Record<Entity['type'], string>> = {
    point: 'Point', line: 'Line', arc: 'Arc', circle: 'Circle', polyline: 'Polyline', ellipse: 'Ellipse',
    ellipseArc: 'Ellipse arc', spline: 'Spline', text: 'Text', partRef: 'Part instance', image: 'Image',
};
