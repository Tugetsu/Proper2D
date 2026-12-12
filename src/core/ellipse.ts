// Ellipse entities (SPEC 4.1, Phase 7): creation and changes from center, radii,
// rotation and parametric arc angles. The stored ratio stays in (0, 1]: when the minor
// radius grows past the major one, the axes swap (the major axis end moves by 90
// degrees and the arc parameters follow). No DOM.

import { curveAt, type Ell } from './curve';
import type { Tx } from './drawing';
import { ellShape, P } from './entities';
import { MIN_LENGTH } from './tolerance';
import type { EllipseArcEnt, EllipseEnt, Id, Pt } from './types';

export interface EllSpec {
    c: Pt;
    a: number; // Radius along rot
    b: number; // Radius across
    rot: number;
    t0?: number; // Arc: start and end parameter (CCW)
    t1?: number;
}

// Normalized: a >= b, parameters moved with a swap.
export function normEll(s: EllSpec): EllSpec {
    if (!(s.a >= MIN_LENGTH && s.b >= MIN_LENGTH)) throw new Error('Ellipse radii must be greater than zero');
    if (s.b <= s.a) return s;
    const sh = (t: number | undefined): number | undefined => (t === undefined ? undefined : t - Math.PI / 2);
    return { c: s.c, a: s.b, b: s.a, rot: s.rot + Math.PI / 2, t0: sh(s.t0), t1: sh(s.t1) };
}

const shape = (s: EllSpec): Ell => ({ k: 'ell', c: s.c, a: s.a, b: s.b, rot: s.rot, t0: 0, sweep: 2 * Math.PI });
const majorEnd = (s: EllSpec): Pt => ({ x: s.c.x + s.a * Math.cos(s.rot), y: s.c.y + s.a * Math.sin(s.rot) });

// New ellipse (no t0 / t1) or elliptic arc entity.
export function addEllipse(tx: Tx, spec: EllSpec): Id {
    const s = normEll(spec);
    const c = tx.addPoint(s.c.x, s.c.y);
    const me = majorEnd(s);
    const m = tx.addPoint(me.x, me.y);
    const ratio = s.b / s.a;
    if (s.t0 === undefined || s.t1 === undefined) return tx.addEntity({ type: 'ellipse', c, m, ratio });
    const ps = curveAt(shape(s), s.t0), pe = curveAt(shape(s), s.t1);
    return tx.addEntity({ type: 'ellipseArc', c, m, ratio, s: tx.addPoint(ps.x, ps.y), e: tx.addPoint(pe.x, pe.y) });
}

// Current spec of an ellipse entity.
export function ellSpecOf(tx: Tx, e: Readonly<EllipseEnt | EllipseArcEnt>): EllSpec {
    const g = ellShape(tx.drawing, e);
    const out: EllSpec = { c: g.c, a: g.a, b: g.b, rot: g.rot };
    if (e.type === 'ellipseArc') {
        out.t0 = g.t0;
        out.t1 = g.t0 + g.sweep;
    }
    return out;
}

// Move an ellipse entity's points to a new spec (arc ends at their parameters).
export function setEllipse(tx: Tx, e: Readonly<EllipseEnt | EllipseArcEnt>, spec: EllSpec): void {
    const s = normEll(spec);
    tx.movePoint(e.c, s.c.x, s.c.y);
    const me = majorEnd(s);
    tx.movePoint(e.m, me.x, me.y);
    tx.updateEntity(e.id, { ratio: s.b / s.a });
    if (e.type === 'ellipseArc' && s.t0 !== undefined && s.t1 !== undefined) {
        const ps = curveAt(shape(s), s.t0), pe = curveAt(shape(s), s.t1);
        tx.movePoint(e.s, ps.x, ps.y);
        tx.movePoint(e.e, pe.x, pe.y);
    }
}

// Major and minor radius, rotation of an ellipse entity (the stored geometry).
export function ellRadii(tx: Tx, e: Readonly<EllipseEnt | EllipseArcEnt>): { a: number; b: number } {
    const c = P(tx.drawing, e.c), m = P(tx.drawing, e.m);
    const a = Math.hypot(m.x - c.x, m.y - c.y);
    return { a, b: a * e.ratio };
}
