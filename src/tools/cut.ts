// Cut tools (ROADMAP Phase 6): Trim RM, Trim both TM, Lengthen LE, Auto trim AX, Divide DI,
// Break out segment D2, Break out manual B2, Break out gap D3, Clip to rectangle CLR,
// Stretch SS. They pick entities and points; the changes go through core/cut.ts in one
// transaction each. No DOM.

import {
    carrierMeet, cutAway, cutParams, endAt, hitInterval, hitsOf, inInterval, isCuttable, lengthOf, moveEnd,
    paramByLength, paramOf, paramRange, pointBeyond, splitAt, trimToPoint, type CutEnt,
} from '../core/cut';
import type { Tx } from '../core/drawing';
import { entityShape } from '../core/entities';
import { dist, intersect, shapeBox, type Shape } from '../core/geom';
import { entityPointIds, type Entity, type Id, type Pt } from '../core/types';
import { Tool, type ToolHost, type ToolOption } from './tool';

export interface CutHost extends ToolHost {
    // Top-level entity under a world point (pick radius) that can be changed, or null.
    entityAt(p: Pt): Id | null;
    // Visible entities that cut (boundaries for trim, auto trim, break out).
    cutters(): Iterable<Readonly<Entity>>;
    // Entities clip and stretch work on: the selection, else all changeable ones.
    targets(): Id[];
    // Run a change; points pushed to `pin` are held by the solver. False when refused.
    runEdit(label: string, fn: (tx: Tx, pin: Id[]) => void): boolean;
}

const YES_NO = [{ id: 'yes', label: 'Yes' }, { id: 'no', label: 'No' }];

function cuttable(h: CutHost, id: Id | null): Readonly<CutEnt> | null {
    if (id === null) return null;
    const e = h.drawing.entity(id);
    return isCuttable(e) ? e : null;
}

abstract class CutTool extends Tool {
    constructor(protected readonly ch: CutHost) {
        super(ch);
    }

    protected pickEntity(p: Pt, what = 'Click on a line, arc, circle or polyline'): Readonly<CutEnt> | null {
        const e = cuttable(this.ch, this.ch.entityAt(p));
        if (!e) this.ch.message(what, 'error');
        return e;
    }

    // Highlighted entity (preview of the pick).
    protected shapeOf(id: Id | null): Shape[] {
        const e = id === null ? undefined : this.ch.drawing.entity(id);
        return e ? [entityShape(this.ch.drawing, e)] : [];
    }
}

// The new end at x is put on the cutting element (an 'on' constraint) and held.
function onBoundary(tx: Tx, pin: Id[], pid: Id, by: Id): void {
    pin.push(pid);
    const g = tx.drawing.geo(by);
    if (!g || g.type === 'point' || g.type === 'polyline') return;
    tx.addConstraint({ type: 'on', p: pid, e: by });
}

// ---- Trim RM ----

export class TrimTool extends CutTool {
    readonly id = 'rm';
    readonly label = 'Trim';
    private limit: Id | null = null;
    get prompt(): string {
        return this.limit === null ? 'Select the limiting entity' : 'Click the part of the entity to keep';
    }
    override get wantsPoint(): boolean { return false; }

    point(p: Pt): void {
        if (this.limit === null) {
            const id = this.ch.entityAt(p);
            if (id === null) {
                this.ch.message('Click on the limiting entity', 'error');
                return;
            }
            this.limit = id;
            return;
        }
        const e = this.pickEntity(p);
        if (!e) return;
        if (e.id === this.limit) {
            this.ch.message('Pick another entity than the limiting one', 'error');
            return;
        }
        const lim = this.ch.drawing.entity(this.limit);
        if (!lim) {
            this.limit = null;
            return;
        }
        trimByLimit(this.ch, e, lim, p);
    }

    override escape(): boolean {
        if (this.limit === null) return false;
        this.limit = null;
        return true;
    }

    override preview(): Shape[] { return this.shapeOf(this.limit); }
}

// Trim (or extend) e at the limit's intersection nearest to the click; the clicked
// part stays. Circles and closed polylines keep the part between two intersections.
export function trimByLimit(h: CutHost, e: Readonly<CutEnt>, lim: Readonly<Entity>, click: Pt): boolean {
    const d = h.drawing;
    const closed = paramRange(d, e).closed;
    const hits = hitsOf(d, e, [lim], !closed && e.type !== 'polyline');
    if (hits.length === 0) {
        h.message('The entities do not meet', 'error');
        return false;
    }
    if (closed) {
        const uc = paramOf(d, e, click);
        const iv = hitInterval(d, e, hits, uc);
        if (!iv || iv.a === null || iv.b === null) {
            h.message('A closed entity is trimmed between two intersections', 'error');
            return false;
        }
        const a = iv.a, b = iv.b;
        const ha = hits.find((x) => x.u === a), hb = hits.find((x) => x.u === b);
        return h.runEdit('Trim', (tx, pin) => {
            const left = cutAway(tx, e.id, [a, b], (m) => !inInterval(d, e, paramOf(d, e, m), a, b));
            for (const hh of [ha, hb]) {
                if (!hh) continue;
                for (const p of left) {
                    const q = endAt(tx.drawing, p, hh.p);
                    if (q !== null) {
                        onBoundary(tx, pin, q, hh.by);
                        break;
                    }
                }
            }
        });
    }
    const h0 = hits.reduce((m, x) => (dist(x.p, click) < dist(m.p, click) ? x : m));
    return h.runEdit('Trim', (tx, pin) => {
        const q = trimToPoint(tx, e.id, h0.p, click);
        onBoundary(tx, pin, q, h0.by);
    });
}

// ---- Trim both TM ----

export class TrimBothTool extends CutTool {
    readonly id = 'tm';
    readonly label = 'Trim both';
    private first: { id: Id; at: Pt } | null = null;
    get prompt(): string {
        return this.first ? 'Click the second entity at the part to keep' : 'Click the first entity at the part to keep';
    }
    override get wantsPoint(): boolean { return false; }

    point(p: Pt): void {
        const e = this.pickEntity(p, 'Click on a line, an arc or an open polyline');
        if (!e) return;
        if (!this.first) {
            this.first = { id: e.id, at: p };
            return;
        }
        const a = this.ch.drawing.entity(this.first.id);
        const at = this.first.at;
        this.first = null;
        if (!isCuttable(a) || a.id === e.id) {
            this.ch.message('Pick two different entities', 'error');
            return;
        }
        const meets = carrierMeet(this.ch.drawing, a, e);
        if (meets.length === 0) {
            this.ch.message('The entities do not meet', 'error');
            return;
        }
        const x = meets.reduce((m, q) => (dist(q, at) + dist(q, p) < dist(m, at) + dist(m, p) ? q : m));
        this.ch.runEdit('Trim both', (tx, pin) => {
            const qa = trimToPoint(tx, a.id, x, at);
            const qb = trimToPoint(tx, e.id, x, p);
            if (qa !== qb) tx.mergePoints(qa, qb);
            pin.push(qa);
        });
    }

    override escape(): boolean {
        if (!this.first) return false;
        this.first = null;
        return true;
    }

    override preview(): Shape[] { return this.shapeOf(this.first?.id ?? null); }
}

// ---- Lengthen LE ----

export class LengthenTool extends CutTool {
    readonly id = 'le';
    readonly label = 'Lengthen / shorten';
    private amount = '10';
    get prompt(): string { return 'Click near the end to lengthen by ' + this.amount + ' (negative shortens)'; }
    override get wantsPoint(): boolean { return false; }

    override options(): ToolOption[] {
        return [{ key: 'd', label: 'Amount', kind: 'number', value: this.amount }];
    }

    override setOption(key: string, value: string): string | null {
        if (key !== 'd') return super.setOption(key, value);
        try {
            const v = this.ch.evalExpr(value);
            if (!Number.isFinite(v) || v === 0) return 'The amount must not be zero';
        } catch (e) {
            return e instanceof Error ? e.message : String(e);
        }
        this.amount = value;
        return null;
    }

    override value(v: number): boolean {
        if (v === 0) return false;
        this.amount = String(v);
        return true;
    }

    point(p: Pt): void {
        const e = this.pickEntity(p, 'Click near the end of a line, an arc or an open polyline');
        if (!e) return;
        const d = this.ch.drawing;
        if (paramRange(d, e).closed) {
            this.ch.message('Circles and closed polylines have no ends', 'error');
            return;
        }
        const by = this.ch.evalExpr(this.amount);
        const atStart = dist(pointBeyond(d, e, true, 0), p) < dist(pointBeyond(d, e, false, 0), p);
        const L = e.type === 'polyline' ? endSegLength(this.ch, e, atStart) : lengthOf(d, e);
        if (by <= -L) {
            this.ch.message('Cannot shorten by ' + this.ch.formatLength(-by) + ': the '
                + (e.type === 'polyline' ? 'end segment' : 'entity') + ' is ' + this.ch.formatLength(L) + ' long', 'error');
            return;
        }
        if (e.type === 'arc' && lengthOf(d, e) + by >= 2 * Math.PI * dist(pointBeyond(d, e, true, 0), arcCenter(this.ch, e))) {
            this.ch.message('An arc cannot become a full circle', 'error');
            return;
        }
        const q = pointBeyond(d, e, atStart, by);
        this.ch.runEdit(by > 0 ? 'Lengthen' : 'Shorten', (tx, pin) => { pin.push(moveEnd(tx, e.id, atStart, q)); });
    }
}

function endSegLength(h: CutHost, e: Readonly<Extract<Entity, { type: 'polyline' }>>, atStart: boolean): number {
    const one = { ...e, v: atStart ? e.v.slice(0, 2) : e.v.slice(-2), segs: atStart ? e.segs.slice(0, 1) : e.segs.slice(-1),
        closed: false };
    return lengthOf(h.drawing, one);
}

function arcCenter(h: CutHost, e: Readonly<Extract<Entity, { type: 'arc' }>>): Pt {
    const c = h.drawing.point(e.c);
    if (!c) throw new Error('No point ' + e.c);
    return c;
}

// ---- Break out segment D2 ----

export class BreakOutTool extends CutTool {
    readonly id = 'd2';
    readonly label = 'Break out segment';
    private remove = 'yes';
    get prompt(): string { return 'Click the part between intersections to ' + (this.remove === 'yes' ? 'remove' : 'cut out'); }
    override get wantsPoint(): boolean { return false; }

    override options(): ToolOption[] {
        return [{ key: 'remove', label: 'Remove', kind: 'choice', value: this.remove, choices: YES_NO }];
    }

    override setOption(key: string, value: string): string | null {
        if (key !== 'remove') return super.setOption(key, value);
        if (value !== 'yes' && value !== 'no') return 'Remove is yes or no';
        this.remove = value;
        return null;
    }

    point(p: Pt): void {
        const e = this.pickEntity(p);
        if (!e) return;
        const d = this.ch.drawing;
        const hits = hitsOf(d, e, this.ch.cutters());
        const iv = hitInterval(d, e, hits, paramOf(d, e, p));
        if (!iv || (iv.a === null && iv.b === null)) {
            this.ch.message('The entity has no intersections to break at', 'error');
            return;
        }
        const cuts = [iv.a, iv.b].filter((x): x is number => x !== null);
        const remove = this.remove === 'yes';
        this.ch.runEdit(this.label, (tx) => {
            if (remove) cutAway(tx, e.id, cuts, (m) => inInterval(d, e, paramOf(d, e, m), iv.a, iv.b));
            else splitAt(tx, e.id, cuts);
        });
    }
}

// ---- Auto trim AX ----

// A fence line: every part of an entity between intersections that the fence crosses
// is removed (an entity without intersections is removed whole).
export class AutoTrimTool extends CutTool {
    readonly id = 'ax';
    readonly label = 'Auto trim';
    private a: Pt | null = null;
    get prompt(): string { return this.a ? 'Specify the end of the fence' : 'Specify the start of the fence across the parts to remove'; }
    override base(): Pt | null { return this.a; }

    point(p: Pt): void {
        if (!this.a) {
            this.a = p;
            return;
        }
        const fence: Shape = { k: 'seg', a: this.a, b: p };
        this.a = null;
        const d = this.ch.drawing;
        const cutters = [...this.ch.cutters()];
        const plans: { e: Readonly<CutEnt>; ivs: { a: number | null; b: number | null }[] }[] = [];
        for (const o of cutters) {
            if (!isCuttable(o) || !this.changeable(o.id)) continue;
            const xs = intersect(entityShape(d, o), fence);
            if (xs.length === 0) continue;
            const hits = hitsOf(d, o, cutters);
            const ivs: { a: number | null; b: number | null }[] = [];
            for (const x of xs) {
                const iv = hitInterval(d, o, hits, paramOf(d, o, x)) ?? { a: null, b: null };
                if (!ivs.some((v) => v.a === iv.a && v.b === iv.b)) ivs.push(iv);
            }
            plans.push({ e: o, ivs });
        }
        if (plans.length === 0) {
            this.ch.message('The fence crosses nothing', 'error');
            return;
        }
        this.ch.runEdit(this.label, (tx) => {
            for (const { e, ivs } of plans) {
                if (!tx.drawing.entity(e.id)) continue;
                const cuts = ivs.flatMap((v) => [v.a, v.b]).filter((x): x is number => x !== null);
                cutAway(tx, e.id, cuts, (m) => {
                    const u = paramOf(d, e, m);
                    return ivs.some((v) => (v.a === null && v.b === null) || inInterval(d, e, u, v.a, v.b));
                });
            }
        });
    }

    private changeable(id: Id): boolean {
        return this.ch.targets().includes(id);
    }

    override escape(): boolean {
        if (!this.a) return false;
        this.a = null;
        return true;
    }

    override preview(): Shape[] {
        return this.a && this.cursor ? [{ k: 'seg', a: this.a, b: this.cursor }] : [];
    }
}

// ---- Divide DI ----

export class DivideTool extends CutTool {
    readonly id = 'di';
    readonly label = 'Divide';
    private circle: { id: Id; at: Pt } | null = null;
    get prompt(): string {
        return this.circle ? 'Specify the second point on the circle' : 'Click the entity at the point to divide it';
    }
    override get wantsPoint(): boolean { return this.circle !== null; }

    point(p: Pt): void {
        const d = this.ch.drawing;
        if (this.circle) {
            const c = d.entity(this.circle.id);
            const at = this.circle.at;
            this.circle = null;
            if (!isCuttable(c)) return;
            this.ch.runEdit(this.label, (tx) => { splitAt(tx, c.id, [paramOf(d, c, at), paramOf(d, c, p)]); });
            return;
        }
        const e = this.pickEntity(p);
        if (!e) return;
        const u = paramOf(d, e, p);
        if (e.type === 'circle') {
            this.circle = { id: e.id, at: p };
            return;
        }
        if (!paramRange(d, e).closed && cutParams(d, e, [u]).length === 0) {
            this.ch.message('Click away from the ends', 'error');
            return;
        }
        this.ch.runEdit(this.label, (tx) => { splitAt(tx, e.id, [u]); });
    }

    override escape(): boolean {
        if (!this.circle) return false;
        this.circle = null;
        return true;
    }
}

// ---- Break out manual B2 ----

export class BreakManualTool extends CutTool {
    readonly id = 'b2';
    readonly label = 'Break out manual';
    private ent: Id | null = null;
    private p1: Pt | null = null;
    private remove = 'yes';
    get prompt(): string {
        if (this.ent === null) return 'Click the entity to break';
        return this.p1 ? 'Specify the second break point' : 'Specify the first break point';
    }
    override get wantsPoint(): boolean { return this.ent !== null; }
    override base(): Pt | null { return this.p1; }

    override options(): ToolOption[] {
        return [{ key: 'remove', label: 'Remove', kind: 'choice', value: this.remove, choices: YES_NO }];
    }

    override setOption(key: string, value: string): string | null {
        if (key !== 'remove') return super.setOption(key, value);
        if (value !== 'yes' && value !== 'no') return 'Remove is yes or no';
        this.remove = value;
        return null;
    }

    point(p: Pt): void {
        const d = this.ch.drawing;
        if (this.ent === null) {
            const e = this.pickEntity(p);
            if (e) this.ent = e.id;
            return;
        }
        if (!this.p1) {
            this.p1 = p;
            return;
        }
        const e = cuttable(this.ch, this.ent);
        const p1 = this.p1;
        this.ent = null;
        this.p1 = null;
        if (!e) return;
        let a = paramOf(d, e, p1), b = paramOf(d, e, p);
        const closed = paramRange(d, e).closed;
        if (!closed && a > b) [a, b] = [b, a];
        if (Math.abs(a - b) < 1e-12) {
            this.ch.message('Pick two different points', 'error');
            return;
        }
        const remove = this.remove === 'yes';
        // Closed entities: the part from the first point forward (CCW on a circle) to the second.
        this.ch.runEdit(this.label, (tx) => {
            if (remove) cutAway(tx, e.id, [a, b], (m) => inInterval(d, e, paramOf(d, e, m), a, b));
            else splitAt(tx, e.id, [a, b]);
        });
    }

    override escape(): boolean {
        if (this.ent === null) return false;
        if (this.p1) this.p1 = null;
        else this.ent = null;
        return true;
    }

    override preview(): Shape[] { return this.shapeOf(this.ent); }
}

// ---- Break out gap D3 ----

export class BreakGapTool extends CutTool {
    readonly id = 'd3';
    readonly label = 'Break out gap';
    private gap = '2';
    get prompt(): string { return 'Click the entity at the middle of the gap (' + this.gap + ' wide)'; }
    override get wantsPoint(): boolean { return false; }

    override options(): ToolOption[] {
        return [{ key: 'gap', label: 'Gap', kind: 'number', value: this.gap }];
    }

    override setOption(key: string, value: string): string | null {
        if (key !== 'gap') return super.setOption(key, value);
        try {
            if (!(this.ch.evalExpr(value) > 0)) return 'The gap must be greater than zero';
        } catch (e) {
            return e instanceof Error ? e.message : String(e);
        }
        this.gap = value;
        return null;
    }

    override value(v: number): boolean {
        if (!(v > 0)) return false;
        this.gap = String(v);
        return true;
    }

    point(p: Pt): void {
        const e = this.pickEntity(p);
        if (!e) return;
        const d = this.ch.drawing;
        const g = this.ch.evalExpr(this.gap);
        if (g >= lengthOf(d, e)) {
            this.ch.message('The gap is longer than the entity', 'error');
            return;
        }
        const u = paramOf(d, e, p);
        const a = paramByLength(d, e, u, -g / 2), b = paramByLength(d, e, u, g / 2);
        const { hi, closed } = paramRange(d, e);
        if (!closed && (a <= 0 || b >= hi)) {
            this.ch.message('The gap reaches past the end', 'error');
            return;
        }
        const wrap = (x: number): number => (closed ? ((x % hi) + hi) % hi : x);
        const wa = wrap(a), wb = wrap(b);
        this.ch.runEdit(this.label, (tx) => {
            cutAway(tx, e.id, [wa, wb], (m) => inInterval(d, e, paramOf(d, e, m), wa, wb));
        });
    }
}

// ---- Clip to rectangle CLR ----

export class ClipTool extends CutTool {
    readonly id = 'clr';
    readonly label = 'Clip to rectangle';
    private c1: Pt | null = null;
    private keep = 'inside';
    get prompt(): string { return this.c1 ? 'Specify the second corner' : 'Specify the first corner of the clip rectangle'; }
    override base(): Pt | null { return this.c1; }

    override options(): ToolOption[] {
        return [{ key: 'keep', label: 'Keep', kind: 'choice', value: this.keep,
            choices: [{ id: 'inside', label: 'Inside' }, { id: 'outside', label: 'Outside' }] }];
    }

    override setOption(key: string, value: string): string | null {
        if (key !== 'keep') return super.setOption(key, value);
        if (value !== 'inside' && value !== 'outside') return 'Keep is inside or outside';
        this.keep = value;
        return null;
    }

    point(p: Pt): void {
        if (!this.c1) {
            this.c1 = p;
            return;
        }
        const a = this.c1;
        this.c1 = null;
        const box = { minX: Math.min(a.x, p.x), minY: Math.min(a.y, p.y), maxX: Math.max(a.x, p.x), maxY: Math.max(a.y, p.y) };
        if (box.maxX - box.minX <= 0 || box.maxY - box.minY <= 0) {
            this.ch.message('The rectangle has no area', 'error');
            return;
        }
        clipTo(this.ch, box, this.keep === 'inside');
    }

    override escape(): boolean {
        if (!this.c1) return false;
        this.c1 = null;
        return true;
    }

    override preview(): Shape[] {
        if (!this.c1 || !this.cursor) return [];
        return rectParts(this.c1, this.cursor);
    }
}

function rectParts(a: Pt, b: Pt): Shape[] {
    const p = [a, { x: b.x, y: a.y }, b, { x: a.x, y: b.y }];
    return p.map((q, i) => ({ k: 'seg', a: q, b: p[(i + 1) % 4] ?? q }));
}

type Box = { minX: number; minY: number; maxX: number; maxY: number };

export function clipTo(h: CutHost, box: Box, inside: boolean): boolean {
    const d = h.drawing;
    const inBox = (q: Pt): boolean => q.x >= box.minX && q.x <= box.maxX && q.y >= box.minY && q.y <= box.maxY;
    const edges = rectParts({ x: box.minX, y: box.minY }, { x: box.maxX, y: box.maxY });
    const ids = h.targets();
    if (ids.length === 0) {
        h.message('Nothing to clip', 'error');
        return false;
    }
    return h.runEdit('Clip', (tx) => {
        for (const id of ids) {
            const e = tx.drawing.entity(id);
            if (!e) continue;
            if (e.type === 'point') {
                const q = d.point(e.p);
                if (q && inBox(q) !== inside) tx.removeEntities([id]);
                continue;
            }
            const sh = entityShape(d, e);
            if (!isCuttable(e)) {
                // Curves that cannot be cut yet: kept or removed whole (by their middle).
                const bb = shapeBox(sh);
                if (inBox({ x: (bb.minX + bb.maxX) / 2, y: (bb.minY + bb.maxY) / 2 }) !== inside) tx.removeEntities([id]);
                continue;
            }
            const us: number[] = [];
            for (const ed of edges) for (const q of intersect(sh, ed)) us.push(paramOf(d, e, q));
            cutAway(tx, id, us, (m) => inBox(m) !== inside);
        }
    });
}

// ---- Stretch SS ----

export class StretchTool extends CutTool {
    readonly id = 'ss';
    readonly label = 'Stretch';
    private c1: Pt | null = null;
    private box: Box | null = null;
    private ref: Pt | null = null;
    get prompt(): string {
        if (!this.box) return this.c1 ? 'Specify the second corner of the stretch window' : 'Specify the first corner of the stretch window';
        return this.ref ? 'Specify the target point' : 'Specify the reference point';
    }
    override base(): Pt | null { return this.ref ?? this.c1; }

    point(p: Pt): void {
        if (!this.box) {
            if (!this.c1) {
                this.c1 = p;
                return;
            }
            const a = this.c1;
            this.box = { minX: Math.min(a.x, p.x), minY: Math.min(a.y, p.y), maxX: Math.max(a.x, p.x), maxY: Math.max(a.y, p.y) };
            this.c1 = null;
            if (this.pointsIn(this.box).length === 0) {
                this.ch.message('No points in the window', 'error');
                this.box = null;
            }
            return;
        }
        if (!this.ref) {
            this.ref = p;
            return;
        }
        const dx = p.x - this.ref.x, dy = p.y - this.ref.y;
        const pts = this.pointsIn(this.box);
        this.box = null;
        this.ref = null;
        this.ch.runEdit(this.label, (tx, pin) => {
            for (const id of pts) {
                const q = tx.drawing.point(id);
                if (!q) continue;
                tx.movePoint(id, q.x + dx, q.y + dy);
                pin.push(id);
            }
        });
        this.ch.exitTool();
    }

    // Solver points of the target entities inside the window.
    private pointsIn(b: Box): Id[] {
        const d = this.ch.drawing;
        const out = new Set<Id>();
        for (const id of this.ch.targets()) {
            const e = d.entity(id);
            if (!e) continue;
            const ids: Id[] = entityPointIds(e);
            for (const p of ids) {
                const q = d.point(p);
                if (q && q.x >= b.minX && q.x <= b.maxX && q.y >= b.minY && q.y <= b.maxY) out.add(p);
            }
        }
        return [...out];
    }

    override escape(): boolean {
        if (this.ref) this.ref = null;
        else if (this.box) this.box = null;
        else if (this.c1) this.c1 = null;
        else return false;
        return true;
    }

    override preview(): Shape[] {
        if (this.c1 && this.cursor) return rectParts(this.c1, this.cursor);
        const b = this.box;
        if (!b) return [];
        const r = rectParts({ x: b.minX, y: b.minY }, { x: b.maxX, y: b.maxY });
        if (this.ref && this.cursor) r.push({ k: 'seg', a: this.ref, b: this.cursor });
        return r;
    }
}

// ---- Split entities MS ----

// Every target entity is split where it meets the other targets.
export function splitEntities(h: CutHost, ids: readonly Id[]): number {
    const d = h.drawing;
    const ents = ids.map((id) => d.entity(id)).filter((e): e is Readonly<Entity> => e !== undefined);
    const plans: { id: Id; us: number[] }[] = [];
    for (const e of ents) {
        if (!isCuttable(e)) continue;
        const us = cutParams(d, e, hitsOf(d, e, ents).map((x) => x.u));
        if (e.type === 'circle' && us.length < 2) continue;
        if (us.length) plans.push({ id: e.id, us });
    }
    if (plans.length === 0) {
        h.message('The selected entities do not cross', 'error');
        return 0;
    }
    let n = 0;
    h.runEdit('Split', (tx) => {
        for (const p of plans) n += splitAt(tx, p.id, p.us).length - 1;
    });
    return n;
}
