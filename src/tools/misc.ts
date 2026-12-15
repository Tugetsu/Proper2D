// Helper tools: copy/cut reference point, paste, zoom window, select window, relative
// zero, pan.

import { entityTemplate, type Drawing, type Tx } from '../core/drawing';
import { dist, type Shape } from '../core/geom';
import { entityShape } from '../core/entities';
import { instanceItems } from '../core/parts';
import { instanceShape } from '../core/parts';
import { pasteDrawing } from '../core/paste';
import { transformShape, translate } from '../core/transform';
import { entityPointIds, remapEntityPoints, type Entity, type Id, type ImageRec, type Pt } from '../core/types';
import { Tool, type ToolHost } from './tool';

// Internal clipboard content: entities with their points, coordinates relative to the
// reference point; layer by name so a paste into a changed layer list still works.
export interface ClipData {
    points: { id: Id; x: number; y: number }[];
    entities: (Entity & { layerName: string })[];
    images: ImageRec[]; // Bitmap data of copied images (a paste into another drawing adds it)
}

export function copyToClip(d: Drawing, ids: Iterable<Id>, ref: Pt): ClipData {
    const pts = new Map<Id, { id: Id; x: number; y: number }>();
    const ents: ClipData['entities'] = [];
    for (const id of ids) {
        const e = d.entity(id);
        if (!e) continue;
        for (const pid of entityPointIds(e)) {
            const p = d.point(pid);
            if (p && !pts.has(pid)) pts.set(pid, { id: pid, x: p.x - ref.x, y: p.y - ref.y });
        }
        ents.push({ ...structuredClone(e), layerName: d.layer(e.layer)?.name ?? '0' });
    }
    const images = d.usedImages().filter((m) => ents.some((e) => e.type === 'image' && e.image === m.id));
    return { points: [...pts.values()], entities: ents, images: structuredClone(images) };
}

// Insert clip content with its reference point at `at`. Returns the new entity ids.
export function pasteClip(tx: Tx, clip: ClipData, at: Pt): Id[] {
    const d = tx.drawing;
    const map = new Map<Id, Id>();
    for (const p of clip.points) map.set(p.id, tx.addPoint(p.x + at.x, p.y + at.y));
    // Image data that this drawing does not have (same id and bytes) is added.
    const imap = new Map<Id, Id>();
    for (const m of clip.images) {
        const have = d.image(m.id);
        if (have && have.data === m.data && have.path === m.path) continue;
        const { id, ...rec } = m;
        imap.set(id, tx.addImage(structuredClone(rec)));
    }
    const out: Id[] = [];
    for (const ce of clip.entities) {
        const { layerName, ...e } = ce;
        if (e.type === 'image') e.image = imap.get(e.image) ?? e.image;
        const layer = d.layerByName(layerName)?.id ?? d.settings.currentLayer;
        out.push(tx.addEntity(entityTemplate(remapEntityPoints({ ...e, layer }, map))));
    }
    return out;
}

// Shapes of clip content placed at `at` (paste preview).
export function clipShapes(clip: ClipData, at: Pt): Shape[] {
    const pts = new Map(clip.points.map((p) => [p.id, { x: p.x + at.x, y: p.y + at.y }]));
    const P = (id: Id): Pt => pts.get(id) ?? at;
    const out: Shape[] = [];
    for (const e of clip.entities) {
        switch (e.type) {
            case 'point': out.push({ k: 'point', p: P(e.p) }); break;
            case 'line': out.push({ k: 'seg', a: P(e.p1), b: P(e.p2) }); break;
            case 'circle': out.push({ k: 'circle', c: P(e.c), r: e.r }); break;
            case 'arc': {
                const c = P(e.c), s = P(e.s), en = P(e.e);
                const a0 = Math.atan2(s.y - c.y, s.x - c.x);
                let sw = Math.atan2(en.y - c.y, en.x - c.x) - a0;
                sw = ((sw % (2 * Math.PI)) + 2 * Math.PI) % (2 * Math.PI);
                out.push({ k: 'arc', c, r: dist(c, s), a0, sweep: sw === 0 ? 2 * Math.PI : sw });
                break;
            }
            case 'image': {
                const o = P(e.p);
                const c = [o, { x: o.x + e.ax.x, y: o.y + e.ax.y }, { x: o.x + e.ax.x + e.ay.x, y: o.y + e.ax.y + e.ay.y },
                    { x: o.x + e.ay.x, y: o.y + e.ay.y }];
                out.push({ k: 'path', parts: c.map((a, i) => ({ k: 'seg' as const, a, b: c[(i + 1) % 4] ?? a })), closed: true });
                break;
            }
        }
    }
    return out;
}

// Copy / cut: ask for the reference point after the selection is taken.
export class CopyRefTool extends Tool {
    readonly id: string;
    readonly label: string;
    constructor(host: ToolHost, private readonly cut: boolean, private readonly store: (c: ClipData, ref: Pt) => void) {
        super(host);
        this.id = cut ? 'cut' : 'cp';
        this.label = cut ? 'Cut' : 'Copy';
    }
    get prompt(): string { return 'Specify reference point'; }
    point(p: Pt): void {
        const ids = [...this.host.selection];
        this.store(copyToClip(this.host.drawing, ids, p), p);
        if (this.cut) {
            this.host.drawing.transact('Cut', (tx) => { tx.removeEntities(ids); });
            this.host.setSelection([]);
        }
        this.host.message((this.cut ? 'Cut ' : 'Copied ') + ids.length + ' entities');
        this.host.exitTool();
    }
}

// Paste: content follows the cursor by its reference point; each click places a copy.
export class PasteTool extends Tool {
    readonly id = 'ps';
    readonly label = 'Paste';
    constructor(host: ToolHost, private readonly clip: ClipData) {
        super(host);
    }
    get prompt(): string { return 'Specify position, Esc to finish'; }
    point(p: Pt): void {
        try {
            const ids = this.host.drawing.transact('Paste', (tx) => pasteClip(tx, this.clip, p));
            this.host.setSelection(ids);
            this.host.setRelZero(p);
        } catch (e) {
            this.host.message(e instanceof Error ? e.message : String(e), 'error');
        }
    }
    override preview(): Shape[] { return this.cursor ? clipShapes(this.clip, this.cursor) : []; }
    override readout(): string[] {
        if (!this.cursor) return [];
        const z = this.host.relZero;
        return ['dX: ' + this.host.formatLength(this.cursor.x - z.x), 'dY: ' + this.host.formatLength(this.cursor.y - z.y)];
    }
}

// Paste of a whole drawing from the system clipboard (Proper2D text of another window, or
// SVG): its origin follows the cursor; each click places a copy (core/paste.ts).
export class PasteDrawingTool extends Tool {
    readonly id = 'ps';
    readonly label = 'Paste';
    private readonly shapes: Shape[];
    constructor(host: ToolHost, private readonly src: Drawing, private readonly what: string) {
        super(host);
        this.shapes = [...src.entities()].map((e) => (e.type === 'partRef' ? instanceShape(src, e) : entityShape(src, e)));
    }
    get prompt(): string { return 'Specify position of the ' + this.what + ' (reference point), Esc to finish'; }
    point(p: Pt): void {
        try {
            const r = this.host.drawing.transact('Paste', (tx) => pasteDrawing(tx, this.src, p));
            this.host.setSelection(r.entities);
            this.host.setRelZero(p);
            if (r.params.length) this.host.message('Parameters added: ' + r.params.join(', '));
        } catch (e) {
            this.host.message(e instanceof Error ? e.message : String(e), 'error');
        }
    }
    override preview(): Shape[] {
        const c = this.cursor;
        return c ? this.shapes.map((s) => transformShape(s, translate(c.x, c.y))) : [];
    }
}

// Two corners, then a callback (zoom window ZW, select window TR).
export class TwoCornerTool extends Tool {
    private c1: Pt | null = null;
    // line: two points of a line (preview a line, not a box)
    constructor(host: ToolHost, readonly id: string, readonly label: string,
        private readonly done: (a: Pt, b: Pt) => void, private readonly kind: 'box' | 'line' = 'box') {
        super(host);
    }
    get prompt(): string {
        const w = this.kind === 'line' ? 'point' : 'corner';
        return this.c1 ? 'Specify second ' + w : 'Specify first ' + w;
    }
    override base(): Pt | null { return this.c1; }
    point(p: Pt): void {
        if (!this.c1) {
            this.c1 = p;
            return;
        }
        const a = this.c1;
        this.c1 = null;
        this.done(a, p);
        this.host.exitTool();
    }
    override escape(): boolean {
        if (!this.c1) return false;
        this.c1 = null;
        return true;
    }
    override preview(): Shape[] {
        if (!this.c1 || !this.cursor) return [];
        const a = this.c1, b = this.cursor;
        if (this.kind === 'line') return [{ k: 'seg', a, b }];
        const cs = [a, { x: b.x, y: a.y }, b, { x: a.x, y: b.y }];
        return cs.map((c, i) => ({ k: 'seg', a: c, b: cs[(i + 1) % 4] ?? c }));
    }
}

// RZ: move the relative zero.
export class RelZeroTool extends Tool {
    readonly id = 'rz';
    readonly label = 'Set relative zero';
    get prompt(): string { return 'Specify relative zero position'; }
    point(p: Pt): void {
        this.host.setRelZero(p);
        this.host.exitTool();
    }
}

// One point, then a callback (for example the base point of Scale by factors).
export class PickPointTool extends Tool {
    constructor(host: ToolHost, readonly id: string, readonly label: string, private readonly ask: string,
        private readonly done: (p: Pt) => void) {
        super(host);
    }
    get prompt(): string { return this.ask; }
    point(p: Pt): void {
        this.host.exitTool();
        this.done(p);
    }
}

const MAX_PREVIEW_ITEMS = 2000; // Of one part instance

// Shapes of entities by id (selection highlight in previews).
export function shapesOf(d: Drawing, ids: Iterable<Id>): Shape[] {
    const out: Shape[] = [];
    for (const id of ids) {
        const e = d.entity(id);
        if (e?.type === 'partRef') { // Its real geometry (its box when that is a lot)
            const items = instanceItems(d, e);
            if (items.length > 0 && items.length <= MAX_PREVIEW_ITEMS) out.push(...items.map((it) => it.shape));
            else out.push(entityShape(d, e));
        } else if (e) out.push(entityShape(d, e));
    }
    return out;
}
