// Symmetric of whole objects (Phase 16): the second object becomes the mirror image of the
// first about an axis, and constraints keep the two mirrored (either one can be changed
// afterwards and the other follows). Both must be of the same kind; a polyline of one line
// segment counts as a line. No DOM.

import { P } from './entities';
import type { Tx } from './drawing';
import { dist } from './geom';
import type { Drawing } from './drawing';
import type { NewConstraint } from './constraints';
import { ENTITY_LABEL } from './entities';
import { entityPointIds, isAxis, type Entity, type Id, type PolylineEnt, type PolySeg, type Pt, type SplineEnt } from './types';

// The object a pick means: the line or arc of a polyline with one segment, else the object.
export function plainObject(d: Drawing, id: Id): Readonly<Entity> | undefined {
    const own = d.entity(d.ownerOf(id)) ?? d.geo(id);
    if (own?.type === 'polyline' && own.segs.length === 1 && own.segs[0]) return d.geo(own.segs[0].id) ?? own;
    return own;
}

interface Pair { a: Id; b: Id }

export function mirrorObject(tx: Tx, axis: Id, aId: Id, bId: Id): Id[] {
    const d = tx.drawing;
    const ax = d.geo(axis), a = plainObject(d, aId), b = plainObject(d, bId);
    if (ax?.type !== 'line' || !a || !b) throw new Error('Symmetric needs an axis and two objects');
    if (d.ownerOf(a.id) === d.ownerOf(b.id)) throw new Error('Symmetric needs two different objects');
    if (d.ownerOf(axis) === d.ownerOf(a.id) || d.ownerOf(axis) === d.ownerOf(b.id)) {
        throw new Error('The symmetry axis cannot be one of the mirrored objects');
    }
    if (a.type !== b.type) {
        throw new Error('Symmetric needs two objects of the same type (now ' + ENTITY_LABEL[a.type].toLowerCase() + ' and '
            + ENTITY_LABEL[b.type].toLowerCase() + ')');
    }
    const pairs: Pair[] = [], extra: NewConstraint[] = [];
    const mir = mirrorAbout(P(d, ax.p1), P(d, ax.p2));
    // How far the points of the second object have to go; a point both share stays itself.
    const cost = (ps: readonly Pair[]): number => ps.reduce((sum, { a: p, b: q }) => {
        if (p === q) return sum;
        return sum + dist(mir(P(d, p)), P(d, q));
    }, 0);
    const best = <T extends { pairs: Pair[] }>(list: T[]): T => list.reduce((x, y) => (cost(y.pairs) < cost(x.pairs) ? y : x));
    switch (a.type) {
        case 'point': if (b.type === 'point') pairs.push({ a: a.p, b: b.p }); break;
        case 'line':
            if (b.type === 'line') {
                pairs.push(...best([{ pairs: [{ a: a.p1, b: b.p1 }, { a: a.p2, b: b.p2 }] },
                    { pairs: [{ a: a.p1, b: b.p2 }, { a: a.p2, b: b.p1 }] }]).pairs);
            }
            break;
        case 'circle':
            if (b.type === 'circle') {
                pairs.push({ a: a.c, b: b.c });
                tx.updateEntity(b.id, { r: a.r });
                extra.push({ type: 'eq', e1: a.id, e2: b.id });
            }
            break;
        case 'arc': // Arcs turn counterclockwise: the mirrored one starts where the other ends
            if (b.type === 'arc') pairs.push({ a: a.s, b: b.e }, { a: a.e, b: b.s }, { a: a.c, b: b.c });
            break;
        case 'ellipse':
        case 'ellipseArc':
            if (b.type === a.type) {
                pairs.push({ a: a.c, b: b.c }, { a: a.m, b: b.m });
                if (a.type === 'ellipseArc' && b.type === 'ellipseArc') pairs.push({ a: a.s, b: b.e }, { a: a.e, b: b.s });
                tx.updateEntity(b.id, { ratio: a.ratio });
                extra.push({ type: 'eq', e1: a.id, e2: b.id });
            }
            break;
        case 'spline':
            if (b.type === 'spline') pairs.push(...splinePairs(tx, a, b, best));
            break;
        case 'polyline':
            if (b.type === 'polyline') pairs.push(...polyPairs(tx, a, b, best));
            break;
        default: throw new Error('Symmetric does not work with ' + ENTITY_LABEL[a.type].toLowerCase() + ' objects');
    }
    const out: Id[] = [], seen = new Set<string>();
    const has = (c: NewConstraint): boolean => d.constraints().some((o) => {
        if (o.disabled) return false;
        if (o.type === 'sym' && c.type === 'sym') return o.l === c.l && ((o.a === c.a && o.b === c.b) || (o.a === c.b && o.b === c.a));
        return o.type === 'on' && c.type === 'on' && o.p === c.p && o.e === c.e;
    });
    for (const { a: p, b: q } of pairs) {
        const key = Math.min(p, q) + ':' + Math.max(p, q);
        if (seen.has(key)) continue;
        seen.add(key);
        const m = mir(P(d, p));
        if (p === q) { // A shared point lies on the axis
            const o = P(d, p);
            tx.movePoint(p, (o.x + m.x) / 2, (o.y + m.y) / 2);
            const c: NewConstraint = { type: 'on', p, e: axis };
            if (!entityPointIds(ax).includes(p) && !has(c)) out.push(tx.addConstraint(c));
            continue;
        }
        tx.movePoint(q, m.x, m.y);
        const c: NewConstraint = { type: 'sym', a: p, b: q, l: axis };
        if (!has(c)) out.push(tx.addConstraint(c));
    }
    for (const c of extra) out.push(tx.addConstraint(c));
    return out;
}

// Two single points about the axis.
export function mirrorPoints(tx: Tx, axis: Id, a: Id, b: Id): Id[] {
    const d = tx.drawing, ax = d.geo(axis);
    if (ax?.type !== 'line') throw new Error('Symmetric needs an axis');
    if (!isAxis(axis) && entityPointIds(ax).some((p) => p === a || p === b)) {
        throw new Error('The points of the symmetry axis cannot be mirrored about it');
    }
    const m = mirrorAbout(P(d, ax.p1), P(d, ax.p2))(P(d, a));
    tx.movePoint(b, m.x, m.y);
    return [tx.addConstraint({ type: 'sym', a, b, l: axis })];
}

function mirrorAbout(p: Pt, q: Pt): (x: Pt) => Pt {
    const dx = q.x - p.x, dy = q.y - p.y, k = dx * dx + dy * dy;
    if (k === 0) throw new Error('The symmetry axis has no length');
    return (x) => {
        const t = ((x.x - p.x) * dx + (x.y - p.y) * dy) / k;
        return { x: 2 * (p.x + t * dx) - x.x, y: 2 * (p.y + t * dy) - x.y };
    };
}

type Best = <T extends { pairs: Pair[] }>(list: T[]) => T;

function splinePairs(tx: Tx, a: Readonly<SplineEnt>, b: Readonly<SplineEnt>, best: Best): Pair[] {
    if (a.degree !== b.degree || a.poles.length !== b.poles.length) {
        throw new Error('Symmetric splines need the same degree and number of control points (now ' + a.poles.length + ' and '
            + b.poles.length + ')');
    }
    const n = a.poles.length;
    const r = best([false, true].map((rev) => ({ rev, pairs: a.poles.map((p, i) => ({ a: p, b: b.poles[rev ? n - 1 - i : i] ?? 0 })) })));
    const k0 = a.knots[0] ?? 0, k1 = a.knots[a.knots.length - 1] ?? 1;
    tx.updateEntity(b.id, {
        knots: r.rev ? [...a.knots].reverse().map((k) => k0 + k1 - k) : [...a.knots],
        weights: r.rev ? [...a.weights].reverse() : [...a.weights], fit: null,
    });
    return r.pairs;
}

function polyPairs(tx: Tx, a: Readonly<PolylineEnt>, b: Readonly<PolylineEnt>, best: Best): Pair[] {
    if (a.segs.length !== b.segs.length || a.closed !== b.closed) {
        throw new Error('Symmetric polylines need the same number of segments (now ' + a.segs.length + ' and ' + b.segs.length + ')');
    }
    const n = a.v.length, m = a.segs.length, list: { pairs: Pair[]; segs: PolySeg[] }[] = [];
    for (const rev of [false, true]) {
        for (let s = 0; s < (a.closed ? n : 1); s++) {
            const at = (i: number): number => (rev ? (s - i + 2 * n) % n : (s + i) % n);
            const j = (i: number): number => (a.closed ? at(i) : rev ? n - 1 - i : i);
            const pairs = a.v.map((p, i) => ({ a: p, b: b.v[j(i)] ?? 0 }));
            const segs = b.segs.map((g) => ({ ...g }));
            const fits = a.segs.every((g, i) => {
                const k = rev ? j((i + 1) % n) : j(i); // The segment of b between the two partner vertices
                const h = segs[k % m];
                if (h?.k !== g.k) return false;
                if (g.k === 'arc' && h.k === 'arc') {
                    pairs.push({ a: g.c, b: h.c });
                    segs[k % m] = { ...h, ccw: rev ? g.ccw : !g.ccw };
                } else if (g.k === 'cubic' && h.k === 'cubic') {
                    pairs.push({ a: g.h1, b: rev ? h.h2 : h.h1 }, { a: g.h2, b: rev ? h.h1 : h.h2 });
                }
                return true;
            });
            if (fits) list.push({ pairs, segs });
        }
    }
    if (!list.length) throw new Error('Symmetric polylines need the same kinds of segments (lines and arcs) in the same order');
    const r = best(list);
    tx.updateEntity(b.id, { segs: r.segs });
    return r.pairs;
}
