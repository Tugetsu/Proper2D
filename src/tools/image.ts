// Bitmap tools (SPEC 12): place an inserted or pasted image, scale an image by two points.

import type { Tx } from '../core/drawing';
import { dist, type Shape } from '../core/geom';
import { apply, applyVec, compose, rotate, scale, type Affine } from '../core/transform';
import type { Id, ImageRec, Pt } from '../core/types';
import { Tool, type ToolHost, type ToolOption } from './tool';

export const IMAGES_LAYER = 'Images';

export interface ImagePlacement {
    rec: Omit<ImageRec, 'id'>;
    w: number; // mm
    h: number;
    toImagesLayer: boolean; // Else the current layer
}

function frame(o: Pt, w: number, h: number): Shape {
    const c = [o, { x: o.x + w, y: o.y }, { x: o.x + w, y: o.y + h }, { x: o.x, y: o.y + h }];
    return { k: 'path', parts: c.map((a, i) => ({ k: 'seg' as const, a, b: c[(i + 1) % 4] ?? a })), closed: true };
}

// Adds the image data and an image entity with its lower left corner at `at`. Returns the
// entity id.
export function insertImage(tx: Tx, pl: Readonly<ImagePlacement>, at: Pt): Id {
    const d = tx.drawing;
    let layer = d.settings.currentLayer;
    if (pl.toImagesLayer) {
        layer = d.layerByName(IMAGES_LAYER)?.id ?? tx.addLayer({
            name: IMAGES_LAYER, parent: null, color: '#ffffff', linetype: 'CONTINUOUS', lineweight: 0.25, visible: true,
            frozen: false, locked: false, export: true, construction: false,
        });
    }
    const image = tx.addImage(structuredClone(pl.rec));
    return tx.addEntity({
        type: 'image', layer, p: tx.addPoint(at.x, at.y), image, ax: { x: pl.w, y: 0 }, ay: { x: 0, y: pl.h }, opacity: 1,
        brightness: 0, contrast: 0, invert: false,
    });
}

// Place: the picture's lower left corner follows the cursor; a click places it.
export class PlaceImageTool extends Tool {
    readonly id = 'im';
    readonly label = 'Insert image';
    constructor(host: ToolHost, private readonly pl: ImagePlacement) {
        super(host);
    }
    get prompt(): string { return 'Specify lower left corner of the image'; }
    point(p: Pt): void {
        try {
            const id = this.host.drawing.transact('Insert image', (tx) => insertImage(tx, this.pl, p));
            this.host.setSelection([id]);
            this.host.message('Image ' + this.pl.rec.name + ' inserted (' + this.host.formatLength(this.pl.w) + ' x '
                + this.host.formatLength(this.pl.h) + ')');
            this.host.exitTool();
        } catch (e) {
            this.host.message(e instanceof Error ? e.message : String(e), 'error');
        }
    }
    override preview(): Shape[] { return this.cursor ? [frame(this.cursor, this.pl.w, this.pl.h)] : []; }
}

// Map of "scale by two points": scale about a by real / |ab|; with align, also turn about
// a so that ab becomes horizontal (by the smaller turn, so the picture is not upside down
// unless ab pointed left).
export function scale2Matrix(a: Pt, b: Pt, real: number, align: boolean): Affine {
    const l = dist(a, b);
    if (!(l > 0)) throw new Error('The two points must differ');
    if (!(real > 0)) throw new Error('The distance must be greater than zero');
    const k = real / l;
    const m = scale(k, k, a);
    if (!align) return m;
    const ang = Math.atan2(b.y - a.y, b.x - a.x);
    const target = Math.round(ang / Math.PI) * Math.PI;
    return compose(rotate(target - ang, a), m);
}

// Scale by two points (SPEC 12): pick two points on the image, type the real distance;
// the image is scaled about the first point (option: also turned so the line is
// horizontal).
export class ScaleImageTool extends Tool {
    readonly id = 'is';
    readonly label = 'Scale image by two points';
    private a: Pt | null = null;
    private b: Pt | null = null;
    private align = false;
    constructor(host: ToolHost, private readonly image: Id) {
        super(host);
    }
    get prompt(): string {
        return !this.a ? 'Specify first point on the image' : !this.b ? 'Specify second point on the image'
            : 'Enter the real distance between the points (measured ' + this.host.formatLength(dist(this.a, this.b)) + ')';
    }
    override base(): Pt | null { return this.b ? null : this.a; }
    override get wantsPoint(): boolean { return !this.b; }
    point(p: Pt): void {
        if (!this.a) {
            this.a = p;
            return;
        }
        if (!this.b) {
            if (dist(this.a, p) <= 0) {
                this.host.message('The two points must differ', 'error');
                return;
            }
            this.b = p;
        }
    }
    override valueBox(): { label: string; kind: 'length'; value: number } | null {
        return this.a && this.b ? { label: 'Real distance', kind: 'length', value: dist(this.a, this.b) } : null;
    }
    override value(v: number): boolean {
        if (!this.a || !this.b) return false;
        const a = this.a, b = this.b;
        try {
            const m = scale2Matrix(a, b, this.host.len(v), this.align);
            this.host.drawing.transact('Scale image', (tx) => {
                const e = tx.drawing.entity(this.image);
                const p = e?.type === 'image' ? tx.drawing.point(e.p) : undefined;
                if (e?.type !== 'image' || !p) throw new Error('The image is gone');
                const q = apply(m, p);
                tx.movePoint(e.p, q.x, q.y);
                tx.updateEntity(e.id, { ax: applyVec(m, e.ax), ay: applyVec(m, e.ay) });
            });
            this.host.message('Image scaled by ' + (v / dist(a, b)).toPrecision(6) + (this.align ? ' and aligned' : ''));
            this.host.exitTool();
        } catch (e) {
            this.host.message(e instanceof Error ? e.message : String(e), 'error');
        }
        return true;
    }
    override escape(): boolean {
        if (this.b) {
            this.b = null;
            return true;
        }
        if (this.a) {
            this.a = null;
            return true;
        }
        return false;
    }
    override preview(): Shape[] {
        const a = this.a, e = this.b ?? this.cursor;
        return a && e ? [{ k: 'seg', a, b: e }] : [];
    }
    override readout(): string[] {
        const a = this.a, e = this.b ?? this.cursor;
        return a && e ? ['Distance: ' + this.host.formatLength(dist(a, e))] : [];
    }
    override options(): ToolOption[] {
        return [{ key: 'align', label: 'Align to horizontal', kind: 'choice', value: this.align ? 'yes' : 'no',
            choices: [{ id: 'no', label: 'No' }, { id: 'yes', label: 'Yes' }] }];
    }
    override setOption(key: string, value: string): string | null {
        if (key !== 'align') return super.setOption(key, value);
        if (value !== 'yes' && value !== 'no') return 'Align must be yes or no';
        this.align = value === 'yes';
        return null;
    }
}
