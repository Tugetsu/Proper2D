// Helpers that add entities inside a transaction. Each entity gets its own points
// (Phase 1: no shared points; sharing comes with constraints in Phase 2).

import type { Tx } from '../core/drawing';
import { polar } from '../core/geom';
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

export function addPointEntity(tx: Tx, p: Pt): Id {
    return tx.addEntity({ type: 'point', p: tx.addPoint(p.x, p.y) });
}
