// Entity geometry helpers: resolve point ids, measurements, effective attributes.

import {
    angleTo, arcEnd, arcStart, ccwSweep, dist, mid, shapeBox, type Box, type Shape, TAU,
} from './geom';
import type { Drawing } from './drawing';
import type { Entity, Id, Layer, Pt } from './types';
import { aciToHex } from './colors';
import { polyShape } from './poly';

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
    }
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
        default: return [];
    }
}

export function centerPoints(s: Shape): Pt[] {
    if (s.k === 'path') return s.parts.flatMap((q) => centerPoints(q));
    return s.k === 'arc' || s.k === 'circle' ? [s.c] : [];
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
    point: 'Point', line: 'Line', arc: 'Arc', circle: 'Circle', polyline: 'Polyline',
};
