// Helpers that add entities inside a transaction. Each entity gets its own points
// (Phase 1: no shared points; sharing comes with constraints in Phase 2).

import type { Tx } from '../core/drawing';
import type { NewSeg } from '../core/drawing';
import { dist, polar } from '../core/geom';
import { bulgeArc } from '../core/poly';
import { MIN_LENGTH } from '../core/tolerance';
import type { Id, Pt } from '../core/types';

export function addLine(tx: Tx, a: Pt, b: Pt): Id {
    if (Math.hypot(b.x - a.x, b.y - a.y) < MIN_LENGTH) throw new Error('Line has zero length');
    return tx.addEntity({ type: 'line', p1: tx.addPoint(a.x, a.y), p2: tx.addPoint(b.x, b.y) });
}

export function addCircle(tx: Tx, c: Pt, r: number): Id {
    if (!(r >= MIN_LENGTH)) throw new Error('Radius must be greater than zero');
    return tx.addEntity({ type: 'circle', c: tx.addPoint(c.x, c.y), r });
}

// Arc CCW from angle a0 to a1 (radians).
export function addArc(tx: Tx, c: Pt, r: number, a0: number, a1: number): Id {
    if (!(r >= MIN_LENGTH)) throw new Error('Radius must be greater than zero');
    const s = polar(c, r, a0), e = polar(c, r, a1);
    return tx.addEntity({ type: 'arc', c: tx.addPoint(c.x, c.y), s: tx.addPoint(s.x, s.y), e: tx.addPoint(e.x, e.y) });
}

// Polyline through pts; bulges[i] (0 = line) is the segment from pts[i] to the next.
// Repeated points are dropped; a closed polyline whose last point equals its first
// drops the last. Throws when fewer than 2 distinct points remain.
export function addPolyline(tx: Tx, pts: readonly Pt[], bulges: readonly number[], closed: boolean): Id {
    const vs: Pt[] = [];
    const bs: number[] = [];
    pts.forEach((p, i) => {
        const last = vs[vs.length - 1];
        if (last && dist(last, p) < MIN_LENGTH) {
            bs[bs.length - 1] = bulges[i] ?? 0; // The zero-length segment goes; the next one starts here
            return;
        }
        vs.push(p);
        bs.push(bulges[i] ?? 0);
    });
    let isClosed = closed;
    const first = vs[0], lastP = vs[vs.length - 1];
    if (vs.length > 2 && first && lastP && dist(first, lastP) < MIN_LENGTH) {
        vs.pop();
        bs.pop();
        isClosed = true;
    }
    if (vs.length < 2) throw new Error('A polyline needs at least 2 different points');
    if (isClosed && vs.length === 2 && bs.every((b) => b === 0)) throw new Error('A closed polyline needs 3 points');
    const v = vs.map((p) => tx.addPoint(p.x, p.y));
    const n = isClosed ? vs.length : vs.length - 1;
    const segs: NewSeg[] = [];
    for (let i = 0; i < n; i++) {
        const b = bs[i] ?? 0;
        const a = vs[i], c = vs[(i + 1) % vs.length];
        if (b === 0 || !a || !c) {
            segs.push({ k: 'line' });
            continue;
        }
        const arc = bulgeArc(a, c, b);
        segs.push({ k: 'arc', c: tx.addPoint(arc.c.x, arc.c.y), ccw: arc.ccw });
    }
    return tx.addEntity({ type: 'polyline', v, segs, closed: isClosed });
}

export function addPointEntity(tx: Tx, p: Pt): Id {
    return tx.addEntity({ type: 'point', p: tx.addPoint(p.x, p.y) });
}
