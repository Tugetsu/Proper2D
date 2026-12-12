// Drawing checks (ROADMAP Phase 6): duplicate entities MD and zero-length entities MZ.
// No DOM.

import type { Drawing } from './drawing';
import { ellPoint, entityShape } from './entities';
import type { Ell } from './curve';
import { dist, partLength, type PathPart, type Shape } from './geom';
import { CONNECT_EQ } from './tolerance';
import type { Entity, Id, Pt } from './types';

const same = (a: Pt, b: Pt): boolean => dist(a, b) <= CONNECT_EQ;
const ellEnd = (s: Ell, f: number): Pt => ellPoint(s, s.t0 + s.sweep * f);

function partsEqual(a: readonly PathPart[], b: readonly PathPart[]): boolean {
    if (a.length !== b.length) return false;
    return a.every((p, i) => {
        const q = b[i];
        if (!q || p.k !== q.k) return false;
        if (p.k === 'seg' && q.k === 'seg') return same(p.a, q.a) && same(p.b, q.b);
        if (p.k === 'cubic' && q.k === 'cubic') return same(p.p0, q.p0) && same(p.p1, q.p1) && same(p.p2, q.p2) && same(p.p3, q.p3);
        if (p.k === 'arc' && q.k === 'arc') {
            return same(p.c, q.c) && Math.abs(p.r - q.r) <= CONNECT_EQ && Math.abs(p.a0 - q.a0) * p.r <= CONNECT_EQ
                && Math.abs(p.sweep - q.sweep) * p.r <= CONNECT_EQ;
        }
        return false;
    });
}

// Path read backwards (open polylines drawn the other way are the same).
function reversed(parts: readonly PathPart[]): PathPart[] {
    return [...parts].reverse().map((p) => (p.k === 'seg' ? { k: 'seg', a: p.b, b: p.a }
        : p.k === 'cubic' ? { k: 'cubic', p0: p.p3, p1: p.p2, p2: p.p1, p3: p.p0 } : { ...p, rev: !p.rev }));
}

export function sameShape(a: Shape, b: Shape): boolean {
    if (a.k !== b.k) return false;
    switch (a.k) {
        case 'point': return b.k === 'point' && same(a.p, b.p);
        case 'seg': return b.k === 'seg' && ((same(a.a, b.a) && same(a.b, b.b)) || (same(a.a, b.b) && same(a.b, b.a)));
        case 'circle': return b.k === 'circle' && same(a.c, b.c) && Math.abs(a.r - b.r) <= CONNECT_EQ;
        case 'arc': return b.k === 'arc' && partsEqual([{ ...a, rev: false }], [{ ...b, rev: false }]);
        case 'cubic': return b.k === 'cubic' && (partsEqual([a], [b]) || partsEqual([a], reversed([b])));
        case 'ell': return b.k === 'ell' && same(a.c, b.c) && Math.abs(a.a - b.a) <= CONNECT_EQ
            && Math.abs(a.b - b.b) <= CONNECT_EQ && same(ellEnd(a, 0), ellEnd(b, 0)) && same(ellEnd(a, 1), ellEnd(b, 1))
            && Math.abs(a.sweep - b.sweep) * a.a <= CONNECT_EQ;
        case 'path':
            if (b.k !== 'path' || a.closed !== b.closed) return false;
            return partsEqual(a.parts, b.parts) || (!a.closed && partsEqual(a.parts, reversed(b.parts)));
    }
}

// Entities that repeat an earlier one (same type and geometry); the first stays out.
export function findDuplicates(d: Drawing, ids: readonly Id[]): Id[] {
    const seen: { id: Id; s: Shape }[] = [];
    const out: Id[] = [];
    for (const id of ids) {
        const e = d.entity(id);
        if (!e) continue;
        const s = entityShape(d, e);
        if (seen.some((x) => sameShape(x.s, s))) out.push(id);
        else seen.push({ id, s });
    }
    return out;
}

export function isZeroLength(d: Drawing, e: Readonly<Entity>): boolean {
    const s = entityShape(d, e);
    switch (s.k) {
        case 'point': return false;
        case 'seg': return dist(s.a, s.b) <= CONNECT_EQ;
        case 'circle': return s.r <= CONNECT_EQ;
        case 'arc': return s.r <= CONNECT_EQ || s.r * s.sweep <= CONNECT_EQ;
        case 'path': return s.parts.reduce((t, p) => t + partLength(p), 0) <= CONNECT_EQ;
        case 'ell': return s.b <= CONNECT_EQ || s.a * s.sweep <= CONNECT_EQ;
        case 'cubic': return partLength(s) <= CONNECT_EQ;
    }
}

export function findZeroLength(d: Drawing, ids: readonly Id[]): Id[] {
    return ids.filter((id) => {
        const e = d.entity(id);
        return e !== undefined && isZeroLength(d, e);
    });
}
