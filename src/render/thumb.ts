// Part thumbnails (SPEC 11.1: generated, not stored): the part's shapes as one SVG path
// in a view box around them (Y up turned to SVG's Y down). No DOM.

import { hasSmart, textInfoVersion } from '../core/smartText';
import type { Drawing } from '../core/drawing';
import { flatten } from '../core/curve';
import { boxUnion, shapeBox, shapeParts, type Box, type Shape } from '../core/geom';
import { partPreview } from '../core/parts';
import type { Id, Part, Pt } from '../core/types';

export interface Thumb {
    viewBox: string;
    d: string; // SVG path data
}

const ARC_STEP = Math.PI / 18; // 10 degrees
const n = (v: number): string => (Math.round(v * 1000) / 1000).toString();

function arcPts(c: Pt, r: number, a0: number, sweep: number): Pt[] {
    const k = Math.max(2, Math.ceil(Math.abs(sweep) / ARC_STEP));
    return Array.from({ length: k + 1 }, (_, i) => {
        const a = a0 + (sweep * i) / k;
        return { x: c.x + r * Math.cos(a), y: c.y + r * Math.sin(a) };
    });
}

// Points of one plain shape along its run (null: a point shape).
function shapePts(s: Shape, tol: number): Pt[] | null {
    switch (s.k) {
        case 'point': return null;
        case 'seg': return [s.a, s.b];
        case 'arc': return arcPts(s.c, s.r, s.a0, s.sweep);
        case 'circle': return arcPts(s.c, s.r, 0, 2 * Math.PI);
        case 'path': return null; // Split by shapeParts
        default: return flatten(s, tol).map((q) => q.p);
    }
}

export function shapesToThumb(shapes: readonly Shape[]): Thumb | null {
    let box: Box | null = null;
    for (const s of shapes) box = box ? boxUnion(box, shapeBox(s)) : shapeBox(s);
    if (!box) return null;
    const size = Math.max(box.maxX - box.minX, box.maxY - box.minY, 1e-6);
    const pad = size * 0.06;
    const tol = size / 400;
    const out: string[] = [];
    const mark = size * 0.03;
    for (const s of shapes) {
        for (const part of shapeParts(s)) {
            if (part.k === 'point') {
                const p = part.p;
                out.push('M' + n(p.x - mark) + ' ' + n(-p.y) + 'H' + n(p.x + mark) + 'M' + n(p.x) + ' ' + n(-p.y - mark)
                    + 'V' + n(-p.y + mark));
                continue;
            }
            const pts = shapePts(part, tol);
            if (!pts?.length) continue;
            out.push(pts.map((p, i) => (i ? 'L' : 'M') + n(p.x) + ' ' + n(-p.y)).join(''));
        }
    }
    return {
        viewBox: [box.minX - pad, -box.maxY - pad, box.maxX - box.minX + 2 * pad, box.maxY - box.minY + 2 * pad].map(n).join(' '),
        d: out.join(''),
    };
}

const IDENT = { a: 1, b: 0, c: 0, d: 1, e: 0, f: 0 };
const cache = new WeakMap<Readonly<Part>, { thumb: Thumb | null; info: number }>();

// Thumbnail of a part of `holder` (cached per part record: a changed part gets a new one).
export function partThumb(holder: Drawing, id: Id): Thumb | null {
    const p = holder.part(id);
    if (!p) return null;
    // Smart texts change with the file's name, date ...
    const info = p.content.entities.some((e) => e.type === 'text' && hasSmart(e.text)) ? textInfoVersion() : 0;
    const hit = cache.get(p);
    if (hit && hit.info === info) return hit.thumb;
    let t: Thumb | null;
    try {
        t = shapesToThumb(partPreview(holder, id, IDENT));
    } catch {
        t = null;
    }
    cache.set(p, { thumb: t, info });
    return t;
}
