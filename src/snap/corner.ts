// Bisectors at a corner (owner 2026-12-21: a snap in place of the bisector tool): a line that
// starts where at least two lines end can halve the angle between two neighbours. No DOM.

import type { Drawing } from '../core/drawing';
import { P } from '../core/entities';
import { angleTo, dist } from '../core/geom';
import { itemsNear } from '../core/spatial';
import { AUTO_COINCIDENT_EQ, TRANSFORM_EPS } from '../core/tolerance';
import type { Id, Pt } from '../core/types';

export interface CornerRay {
    dir: number; // Radians, from the corner
    l1: Id | null; // The lines beside it; null: the last segment of what is being drawn
    l2: Id | null;
}

// One ray in the middle of each angle between neighbouring lines at p (two lines: the inside
// and the outside). `own`: direction of the segment being drawn that ends at p.
export function cornerRays(d: Drawing, p: Pt, ok: (id: Id) => boolean, own: number | null = null): CornerRay[] {
    const found: { dir: number; id: Id | null }[] = own === null ? [] : [{ dir: turn(own), id: null }];
    for (const id of itemsNear(d, 'elements', p.x, p.y, AUTO_COINCIDENT_EQ)) {
        const e = d.geo(id);
        if (e?.type !== 'line' || !ok(d.ownerOf(id))) continue;
        const a = P(d, e.p1), b = P(d, e.p2);
        if (dist(a, p) <= AUTO_COINCIDENT_EQ) found.push({ dir: turn(angleTo(a, b)), id });
        else if (dist(b, p) <= AUTO_COINCIDENT_EQ) found.push({ dir: turn(angleTo(b, a)), id });
    }
    found.sort((a, b) => a.dir - b.dir);
    // Lines on top of each other are one.
    const lines = found.filter((x, i) => i === 0 || x.dir - (found[i - 1]?.dir ?? 0) > TRANSFORM_EPS);
    const first = lines[0];
    if (!first || lines.length < 2) return [];
    return lines.map((x, i) => {
        const next = lines[i + 1] ?? { ...first, dir: first.dir + 2 * Math.PI };
        return { dir: (x.dir + next.dir) / 2, l1: x.id, l2: next.id };
    });
}

// Into 0 .. 2 pi.
function turn(a: number): number {
    const x = a % (2 * Math.PI);
    return x < 0 ? x + 2 * Math.PI : x;
}
