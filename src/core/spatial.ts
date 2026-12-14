// Spatial index of a drawing (Phase 13, SPEC 17: hover hit test under 5 ms on 20 000
// segments). A uniform grid of bounding boxes, kept up to date from the drawing's change
// log (a drag changes a few records per move), rebuilt when much has changed. Texts and
// part instances are always candidates (their boxes depend on fonts and part content).
// No DOM.

import type { Drawing } from './drawing';
import { entityShape } from './entities';
import { boxIsEmpty, shapeBox, type Box } from './geom';
import { entityPointIds, type Element, type Entity, type Id } from './types';

const BIG_CELLS = 256; // A box over more cells than this is always a candidate
const OFFSET = 2 ** 20; // Cell coordinates are kept within +-OFFSET (else: always a candidate)
const REBUILD_SHARE = 0.25; // Rebuild when more than this share of the items changed

export type IndexKind = 'entities' | 'elements';

export class DrawingIndex {
    private rev = -1;
    private cell = 1;
    private cells = new Map<number, Id[]>();
    private boxes = new Map<Id, Box>();
    private keys = new Map<Id, number[]>(); // Item -> its cells
    private always = new Set<Id>(); // Texts, instances, huge or far boxes
    private users = new Map<Id, Set<Id>>(); // Point -> items using it
    private itemPoints = new Map<Id, Id[]>();
    private polySegs = new Map<Id, Set<Id>>(); // Polyline -> its segment items (elements)
    private pos = new Map<Id, number>(); // Item -> draw order
    private ordered: Id[] = []; // Items in draw order
    private ext: Box | null = null; // Covers every box (grows on updates)
    private orderStale = true;

    constructor(private readonly d: Drawing, readonly kind: IndexKind) {}

    // Items whose boxes touch `b`, in draw order.
    query(b: Box): Id[] {
        this.sync();
        if (this.orderStale) this.reorder();
        // The whole drawing in the box (a view of everything): all items, no sorting.
        const e = this.ext;
        if (e && b.minX <= e.minX && b.minY <= e.minY && b.maxX >= e.maxX && b.maxY >= e.maxY) return [...this.ordered];
        const out = new Set<Id>();
        for (const id of this.always) {
            const bx = this.boxes.get(id);
            if (!bx || touches(bx, b)) out.add(id);
        }
        const x0 = this.ci(b.minX), x1 = this.ci(b.maxX), y0 = this.ci(b.minY), y1 = this.ci(b.maxY);
        if ((x1 - x0 + 1) * (y1 - y0 + 1) > this.cells.size) {
            // A box larger than the grid: test every item.
            for (const [id, bx] of this.boxes) if (touches(bx, b)) out.add(id);
        } else {
            for (let x = x0; x <= x1; x++) {
                for (let y = y0; y <= y1; y++) {
                    for (const id of this.cells.get(key(x, y)) ?? []) {
                        const bx = this.boxes.get(id);
                        if (bx && touches(bx, b)) out.add(id);
                    }
                }
            }
        }
        // Many hits: filter the ordered list (linear); few: sort them.
        if (out.size * 8 > this.ordered.length) return this.ordered.filter((id) => out.has(id));
        return [...out].filter((id) => this.pos.has(id)).sort((p, q) => (this.pos.get(p) ?? 0) - (this.pos.get(q) ?? 0));
    }

    private ci(v: number): number { return Math.floor(v / this.cell); }

    private items(): Iterable<Readonly<Entity | Element>> {
        return this.kind === 'entities' ? this.d.entities() : this.d.elements();
    }

    private sync(): void {
        const now = this.d.changeRev;
        if (now === this.rev) return;
        const changes = this.rev < 0 ? null : this.d.changesSince(this.rev);
        this.rev = now;
        if (changes === null || changes.length > Math.max(64, this.boxes.size * REBUILD_SHARE)
            || changes.some((k) => k.startsWith('part:') || k.startsWith('settings:'))) {
            this.rebuild();
            return;
        }
        const dirty = new Set<Id>();
        for (const k of changes) {
            const i = k.indexOf(':');
            const kind = k.slice(0, i), id = Number(k.slice(i + 1));
            if (kind === 'point') for (const u of this.users.get(id) ?? []) dirty.add(u);
            else if (kind === 'entity') dirty.add(id);
            else if (kind === 'order') this.orderStale = true;
        }
        for (const id of dirty) this.update(id);
    }

    private rebuild(): void {
        this.cells.clear();
        this.boxes.clear();
        this.keys.clear();
        this.always.clear();
        this.users.clear();
        this.itemPoints.clear();
        this.polySegs.clear();
        this.ext = null;
        const list: { e: Readonly<Entity | Element>; b: Box | null }[] = [];
        let area = 0;
        let ext: Box | null = null;
        for (const e of this.items()) {
            const b = this.boxOf(e);
            list.push({ e, b });
            if (b) {
                ext = ext ? { minX: Math.min(ext.minX, b.minX), minY: Math.min(ext.minY, b.minY), maxX: Math.max(ext.maxX, b.maxX),
                    maxY: Math.max(ext.maxY, b.maxY) } : { ...b };
            }
        }
        if (ext) area = (ext.maxX - ext.minX) * (ext.maxY - ext.minY);
        // About two items per cell on average.
        const n = Math.max(1, list.length);
        this.cell = area > 0 ? Math.sqrt((2 * area) / n) : 1;
        if (!(this.cell > 0) || !Number.isFinite(this.cell)) this.cell = 1;
        for (const { e, b } of list) this.place(e, b);
        this.orderStale = true;
    }

    // An item changed (an entity added, changed or removed, or a polyline segment whose
    // points moved): place it again.
    private update(id: Id): void {
        if (!this.pos.has(id)) this.orderStale = true; // A new item (removed ones are left out by the boxes)
        if (this.kind === 'elements' && (this.polySegs.has(id) || this.d.entity(id)?.type === 'polyline')) {
            for (const s of this.polySegs.get(id) ?? []) this.remove(s);
            this.polySegs.delete(id);
            this.remove(id);
            const e = this.d.entity(id);
            if (e?.type !== 'polyline') return;
            for (const g of e.segs) {
                const el = this.d.geo(g.id);
                if (el) this.place(el, this.boxOf(el));
            }
            return;
        }
        this.remove(id);
        const e = this.kind === 'entities' ? this.d.entity(id) : this.d.geo(id);
        if (e) this.place(e, this.boxOf(e));
    }

    private boxOf(e: Readonly<Entity | Element>): Box | null {
        if (e.type === 'text' || e.type === 'partRef') return null;
        try {
            const b = shapeBox(entityShape(this.d, e));
            return boxIsEmpty(b) ? null : b;
        } catch {
            return null; // Broken geometry: always a candidate (the hit test decides)
        }
    }

    private place(e: Readonly<Entity | Element>, b: Box | null): void {
        const id = e.id;
        if (b) {
            const x = this.ext;
            this.ext = x ? { minX: Math.min(x.minX, b.minX), minY: Math.min(x.minY, b.minY), maxX: Math.max(x.maxX, b.maxX),
                maxY: Math.max(x.maxY, b.maxY) } : { ...b };
        } // Items without a box are in every answer anyway
        const own = this.d.ownerOf(id);
        if (this.kind === 'elements' && own !== id) {
            const l = this.polySegs.get(own);
            if (l) l.add(id); else this.polySegs.set(own, new Set([id]));
        }
        const pts = entityPointIds(e);
        this.itemPoints.set(id, pts);
        for (const p of pts) {
            const u = this.users.get(p);
            if (u) u.add(id); else this.users.set(p, new Set([id]));
        }
        const x0 = b ? this.ci(b.minX) : 0, x1 = b ? this.ci(b.maxX) : 0, y0 = b ? this.ci(b.minY) : 0, y1 = b ? this.ci(b.maxY) : 0;
        if (!b || (x1 - x0 + 1) * (y1 - y0 + 1) > BIG_CELLS || Math.max(Math.abs(x0), Math.abs(x1), Math.abs(y0), Math.abs(y1)) >= OFFSET) {
            this.always.add(id);
            if (b) this.boxes.set(id, b);
            return;
        }
        this.boxes.set(id, b);
        const ks: number[] = [];
        for (let x = x0; x <= x1; x++) {
            for (let y = y0; y <= y1; y++) {
                const k = key(x, y);
                ks.push(k);
                const c = this.cells.get(k);
                if (c) c.push(id); else this.cells.set(k, [id]);
            }
        }
        this.keys.set(id, ks);
    }

    private remove(id: Id): void {
        for (const k of this.keys.get(id) ?? []) {
            const c = this.cells.get(k);
            if (!c) continue;
            const i = c.indexOf(id);
            if (i >= 0) c.splice(i, 1);
            if (c.length === 0) this.cells.delete(k);
        }
        this.keys.delete(id);
        this.boxes.delete(id);
        this.always.delete(id);
        for (const p of this.itemPoints.get(id) ?? []) this.users.get(p)?.delete(id);
        this.itemPoints.delete(id);
    }

    private reorder(): void {
        this.pos.clear();
        this.ordered = [];
        for (const e of this.items()) {
            this.pos.set(e.id, this.ordered.length);
            this.ordered.push(e.id);
        }
        this.orderStale = false;
    }
}

const key = (x: number, y: number): number => (x + OFFSET) * 2 * OFFSET + (y + OFFSET);

const touches = (a: Box, b: Box): boolean => a.minX <= b.maxX && a.maxX >= b.minX && a.minY <= b.maxY && a.maxY >= b.minY;

const caches: Record<IndexKind, WeakMap<Drawing, DrawingIndex>> = { entities: new WeakMap(), elements: new WeakMap() };

// The index of a drawing's entities (draw order; selection and hover) or elements
// (polyline segments separately; snapping).
export function drawingIndex(d: Drawing, kind: IndexKind): DrawingIndex {
    let ix = caches[kind].get(d);
    if (!ix) {
        ix = new DrawingIndex(d, kind);
        caches[kind].set(d, ix);
    }
    return ix;
}

// Items near a point (within `r`), in draw order: candidates for an exact distance test.
export function itemsNear(d: Drawing, kind: IndexKind, x: number, y: number, r: number): Id[] {
    return drawingIndex(d, kind).query({ minX: x - r, minY: y - r, maxX: x + r, maxY: y + r });
}
