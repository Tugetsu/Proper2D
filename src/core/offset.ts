// Offset of several entities at once (ROADMAP Phase 15, as Alibre): lines, arcs and open
// polylines that meet end to end are offset as one chain, so their pieces join again at
// the corners. No DOM.

import { isCuttable, type CutEnt } from './cut';
import type { Drawing, NewSeg, Tx } from './drawing';
import { arcGeom, entityShape, P } from './entities';
import { dist, partEnd, partStart, type PathPart, type Shape } from './geom';
import { bulgeArc, polyParts } from './poly';
import { bulgeAngle, offsetParts, offsetSide, type Gap } from './round';
import { MIN_LENGTH, POINT_EQ } from './tolerance';
import type { Attrs, Id, Pt } from './types';

// An entity to offset; `at` is the click (its side of the entity is the offset side), null
// when it was not clicked (closed shapes then grow, open ones go to their left).
export interface OffsetPick {
    id: Id;
    at: Pt | null;
}

type Look = Pick<Attrs, 'layer' | 'color' | 'linetype' | 'lineweight' | 'ltscale'>;

export type OffsetPiece =
    | { k: 'circle'; c: Pt; r: number; look: Look }
    // Corner points with the bulge of the piece after each; looks by piece.
    | { k: 'path'; pts: Pt[]; bulges: number[]; closed: boolean; poly: boolean; looks: Look[] };

interface Item {
    e: Readonly<CutEnt>;
    parts: PathPart[];
    rev: boolean;
}

const look = (e: Readonly<CutEnt>): Look => ({ layer: e.layer, color: e.color, linetype: e.linetype, lineweight: e.lineweight, ltscale: e.ltscale });

const turned = (parts: readonly PathPart[]): PathPart[] => [...parts].reverse().map((p) => (p.k === 'seg' ? { k: 'seg', a: p.b, b: p.a }
    : p.k === 'arc' ? { ...p, rev: !p.rev } : p));

function partsOf(d: Drawing, e: Readonly<CutEnt>): PathPart[] {
    if (e.type === 'line') return [{ k: 'seg', a: P(d, e.p1), b: P(d, e.p2) }];
    if (e.type === 'polyline') return polyParts(d, e);
    if (e.type === 'circle') return [];
    const g = arcGeom(P(d, e.c), P(d, e.s), P(d, e.e));
    return [{ k: 'arc', c: g.c, r: g.r, a0: g.a0, sweep: g.sweep, rev: false }];
}

const first = (c: readonly Item[]): Pt => { const p = c[0]?.parts[0]; return p ? partStart(p) : { x: NaN, y: NaN }; };
const last = (c: readonly Item[]): Pt => { const p = c.at(-1)?.parts.at(-1); return p ? partEnd(p) : { x: NaN, y: NaN }; };
const same = (a: Pt, b: Pt): boolean => dist(a, b) <= POINT_EQ * 10;

// Chains of items that meet end to end, in path order.
function chains(items: readonly Item[]): Item[][] {
    const left = [...items];
    const out: Item[][] = [];
    for (let a = left.shift(); a; a = left.shift()) {
        const c: Item[] = [a];
        if (!(a.e.type === 'polyline' && a.e.closed)) {
            for (let grown = true; grown && !(c.length > 1 && same(first(c), last(c)));) {
                grown = false;
                for (const [i, b] of left.entries()) {
                    if (b.e.type === 'polyline' && b.e.closed) continue;
                    const s = first([b]), t = last([b]);
                    const flip = { ...b, parts: turned(b.parts), rev: !b.rev };
                    if (same(last(c), s)) c.push(b);
                    else if (same(last(c), t)) c.push(flip);
                    else if (same(first(c), t)) c.unshift(b);
                    else if (same(first(c), s)) c.unshift(flip);
                    else continue;
                    left.splice(i, 1);
                    grown = true;
                    break;
                }
            }
        }
        out.push(c);
    }
    return out;
}

// What the offset of the picked entities gives; `other`: on the other side. Throws when
// the distance is too large for a shape.
export function planOffset(d: Drawing, picks: readonly OffsetPick[], by: number, gap: Gap, other: boolean): OffsetPiece[] {
    const out: OffsetPiece[] = [];
    const items: Item[] = [];
    const flip = other ? -1 : 1;
    for (const pk of picks) {
        const e = d.entity(pk.id);
        if (!isCuttable(e)) throw new Error('Only lines, arcs, circles and polylines can be offset');
        if (e.type !== 'circle') {
            items.push({ e, parts: partsOf(d, e), rev: false });
            continue;
        }
        const r = e.r - by * flip * (pk.at ? offsetSide(d, e, pk.at) : -1);
        if (r <= MIN_LENGTH) throw new Error('The offset is larger than the radius');
        out.push({ k: 'circle', c: P(d, e.c), r, look: look(e) });
    }
    for (const c of chains(items)) {
        const parts = c.flatMap((i) => i.parts);
        const lead = picks.find((p) => c.some((i) => i.e.id === p.id));
        const own = c.find((i) => i.e.id === lead?.id);
        const closed = c.length > 1 ? same(first(c), last(c)) : own?.e.type === 'polyline' && own.e.closed;
        const side = own && lead?.at ? offsetSide(d, own.e, lead.at) * (own.rev ? -1 : 1) : closed ? (area(parts) > 0 ? -1 : 1) : 1;
        const p = offsetParts(parts, closed, by * side * flip, gap);
        if (!p) throw new Error('The offset is larger than an arc radius');
        const looks = c.flatMap((i) => i.parts.map(() => look(i.e)));
        out.push({ k: 'path', pts: p.pts, bulges: p.bulges, closed, poly: c.some((i) => i.e.type === 'polyline'),
            looks: p.src.map((i) => looks[i] ?? look(c[0]?.e ?? items[0]?.e as CutEnt)) });
    }
    return out;
}

// Signed area of a closed run (arcs as their chords with the bulge part): the turning
// direction only.
function area(parts: readonly PathPart[]): number {
    let s = 0;
    for (const p of parts) {
        const a = partStart(p), b = partEnd(p);
        s += (a.x * b.y - b.x * a.y) / 2;
        if (p.k === 'arc') s += (p.rev ? -1 : 1) * p.r * p.r * (p.sweep - Math.sin(p.sweep)) / 2;
    }
    return s;
}

const runs = (p: Extract<OffsetPiece, { k: 'path' }>): { a: Pt; b: Pt; bulge: number; i: number; j: number }[] =>
    Array.from({ length: p.closed ? p.pts.length : p.pts.length - 1 }, (_, i) => {
        const j = (i + 1) % p.pts.length;
        return { a: p.pts[i] ?? { x: 0, y: 0 }, b: p.pts[j] ?? { x: 0, y: 0 }, bulge: p.bulges[i] ?? 0, i, j };
    });

// Shapes of the result (the ghost).
export function offsetShapes(pieces: readonly OffsetPiece[]): Shape[] {
    return pieces.flatMap((p): Shape[] => {
        if (p.k === 'circle') return [{ k: 'circle', c: p.c, r: p.r }];
        return runs(p).map(({ a, b, bulge }) => {
            if (bulge === 0) return { k: 'seg', a, b };
            const { c } = bulgeArc(a, b, bulge), s = bulge > 0 ? a : b;
            return { k: 'arc', c, r: dist(c, a), a0: Math.atan2(s.y - c.y, s.x - c.x), sweep: bulgeAngle(bulge) };
        });
    });
}

// Add the result: a chain with a polyline in it gives a polyline, others lines and arcs
// that share their end points.
export function addOffset(tx: Tx, pieces: readonly OffsetPiece[]): Id[] {
    const made: Id[] = [];
    for (const p of pieces) {
        if (p.k === 'circle') {
            made.push(tx.addEntity({ type: 'circle', c: tx.addPoint(p.c.x, p.c.y), r: p.r, ...p.look }));
            continue;
        }
        const v = p.pts.map((q) => tx.addPoint(q.x, q.y));
        const at = runs(p).map((r) => {
            const g = r.bulge === 0 ? null : bulgeArc(r.a, r.b, r.bulge);
            return { ...r, g, c: g ? tx.addPoint(g.c.x, g.c.y) : 0 };
        });
        if (p.poly) {
            const segs = at.map((r): NewSeg => (r.g ? { k: 'arc', c: r.c, ccw: r.g.ccw } : { k: 'line' }));
            made.push(tx.addEntity({ type: 'polyline', v, segs, closed: p.closed, ...p.looks[0] }));
            continue;
        }
        for (const r of at) {
            const a = v[r.i] ?? 0, b = v[r.j] ?? 0, l = p.looks[r.i];
            made.push(r.g ? tx.addEntity({ type: 'arc', c: r.c, s: r.g.ccw ? a : b, e: r.g.ccw ? b : a, ...l })
                : tx.addEntity({ type: 'line', p1: a, p2: b, ...l }));
        }
    }
    return made;
}

// Shape of an entity for highlighting the picks.
export const pickShape = (d: Drawing, id: Id): Shape[] => { const e = d.entity(id); return e ? [entityShape(d, e)] : []; };
