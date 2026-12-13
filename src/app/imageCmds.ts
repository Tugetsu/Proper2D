// Bitmap commands (SPEC 12): insert from a file (IM) or the clipboard, linked image files,
// scale by two points, manual tracing set-up, and auto trace with a live preview.

import type { Editor } from './editor';
import type { Platform } from './platform';
import { ask } from '../ui/dialog';
import type { Drawing } from '../core/drawing';
import { angleTo, ccwSweep, type Shape } from '../core/geom';
import { DEFAULT_DPI } from '../core/image';
import type { Id, ImageEnt, ImageRec } from '../core/types';
import { bytesToBase64 } from '../io/base64';
import { imageInfo } from '../io/imageInfo';
import { decodeImage, imagePixels, setLinkedBytes } from '../render/imageCache';
import { PlaceImageTool, ScaleImageTool } from '../tools/image';
import { Tool } from '../tools/tool';
import { addTrace, DEFAULT_TRACE_OPTIONS, placeTrace, type OutSeg, type PixelMap, type TraceOptions } from '../trace/trace';
import { TraceCancelledError, traceInWorker, type TraceResult } from './traceClient';

const IMAGE_EXTS = ['png', 'jpg', 'jpeg', 'bmp', 'webp'];
const LAYER_KEY = 'proper2d.imageLayer'; // Remembered "Layer: current / Images" choice
export const TRACING_OPACITY = 0.5;

export interface PreparedImage {
    rec: Omit<ImageRec, 'id'>;
    dpi: number;
    linkable: boolean; // PNG or JPEG bytes as they are
}

// Image record of file bytes: PNG and JPEG are kept as they are, BMP and WebP become PNG.
// The pixel size comes from decoding (so it matches what is drawn).
export async function prepareImage(bytes: Uint8Array, name: string): Promise<PreparedImage> {
    const info = imageInfo(bytes);
    if (!info || info.kind === 'gif') throw new Error(name + ' is not a PNG, JPEG, BMP or WebP image');
    let bmp: ImageBitmap;
    try {
        bmp = await createImageBitmap(new Blob([bytes as BlobPart]));
    } catch {
        throw new Error(name + ': the image cannot be read');
    }
    const w = bmp.width, h = bmp.height, dpi = info.dpi ?? DEFAULT_DPI;
    if (info.kind === 'png' || info.kind === 'jpeg') {
        bmp.close();
        return { rec: { name, mime: info.kind === 'png' ? 'image/png' : 'image/jpeg', w, h, data: bytesToBase64(bytes), path: null },
            dpi, linkable: true };
    }
    const cv = document.createElement('canvas');
    cv.width = w;
    cv.height = h;
    cv.getContext('2d')?.drawImage(bmp, 0, 0);
    bmp.close();
    const blob = await new Promise<Blob | null>((r) => { cv.toBlob(r, 'image/png'); });
    if (!blob) throw new Error(name + ': cannot convert the image to PNG');
    const png = new Uint8Array(await blob.arrayBuffer());
    return { rec: { name: name.replace(/\.[^.]*$/, '') + '.png', mime: 'image/png', w, h, data: bytesToBase64(png), path: null },
        dpi, linkable: false };
}

function rememberedLayer(): 'current' | 'images' {
    try {
        return localStorage.getItem(LAYER_KEY) === 'images' ? 'images' : 'current';
    } catch {
        return 'current';
    }
}

function rememberLayer(v: string): void {
    try {
        localStorage.setItem(LAYER_KEY, v === 'images' ? 'images' : 'current');
    } catch { /* No storage: the choice is not kept */ }
}

// Shapes of traced segments (preview).
export function outShapes(curves: readonly OutSeg[][]): Shape[] {
    const out: Shape[] = [];
    for (const segs of curves) {
        for (const g of segs) {
            if (g.k === 'line') out.push({ k: 'seg', a: g.a, b: g.b });
            else if (g.k === 'cubic') out.push({ k: 'cubic', p0: g.a, p1: g.h1, p2: g.h2, p3: g.b });
            else {
                const r = Math.hypot(g.a.x - g.c.x, g.a.y - g.c.y);
                const s = g.ccw ? g.a : g.b, e = g.ccw ? g.b : g.a;
                const a0 = angleTo(g.c, s);
                out.push({ k: 'arc', c: g.c, r, a0, sweep: ccwSweep(a0, angleTo(g.c, e)) });
            }
        }
    }
    return out;
}

// Shows the trace preview while the trace dialog is open.
class TracePreviewTool extends Tool {
    readonly id = 'imagetrace';
    readonly label = 'Trace image';
    shapes: Shape[] = [];
    get prompt(): string { return 'Set the trace options in the dialog'; }
    override get wantsPoint(): boolean { return false; }
    point(): void { /* The dialog drives this tool */ }
    override preview(): Shape[] { return this.shapes; }
}

export function pixelMapOf(d: Drawing, e: Readonly<ImageEnt>): PixelMap | null {
    const rec = d.image(e.image), o = d.point(e.p);
    return rec && o ? { o: { x: o.x, y: o.y }, ax: e.ax, ay: e.ay, w: rec.w, h: rec.h } : null;
}

// Trace options from the dialog's field values; an error text for bad input.
export function traceOptionsOf(v: Readonly<Record<string, string>>): TraceOptions | string {
    const num = (k: string): number => Number((v[k] ?? '').trim());
    const t = (v['threshold'] ?? 'auto').trim().toLowerCase();
    const threshold = t === 'auto' || t === '' ? null : Number(t);
    if (threshold !== null && !(Number.isInteger(threshold) && threshold >= 1 && threshold <= 255)) {
        return 'Threshold must be auto or 1..255';
    }
    const speckle = num('speckle'), smoothing = num('smoothing'), optimize = num('optimize');
    if (!(Number.isFinite(speckle) && speckle >= 0)) return 'Speckle size must be 0 or more';
    if (!(smoothing >= 0 && smoothing <= 1.3334)) return 'Smoothing must be 0..1.33';
    if (!(optimize >= 0 && optimize <= 5)) return 'Optimization must be 0..5 px';
    return { threshold, invert: v['invert'] === 'yes', speckle, smoothing, optimize };
}

export class ImageCommands {
    constructor(private readonly ed: Editor, private readonly platform: Platform) {}

    register(add: (id: string, label: string, run: () => void) => void, later: (p: Promise<unknown>) => void): void {
        add('im', 'Insert image', () => { later(this.insertFromFile()); });
        add('imagescale', 'Scale image by two points', () => { this.scaleByTwoPoints(); });
        add('imagetrace', 'Trace image', () => { later(this.trace()); });
        add('imagetracing', 'Set up manual tracing', () => { this.setUpTracing(); });
        add('imageunlock', 'Unlock images', () => { this.unlockImages(); });
    }

    private selectedImages(): Readonly<ImageEnt>[] {
        return [...this.ed.selection].map((id) => this.ed.drawing.entity(id)).filter((e): e is Readonly<ImageEnt> => e?.type === 'image');
    }

    private oneImage(what: string): Readonly<ImageEnt> | null {
        const imgs = this.selectedImages();
        if (imgs.length !== 1) {
            this.ed.message('Select one image to ' + what, 'error');
            this.ed.changed();
            return null;
        }
        return imgs[0] ?? null;
    }

    async insertFromFile(): Promise<void> {
        const f = await this.platform.openBytes('Images', IMAGE_EXTS);
        if (!f) return;
        const bytes = new Uint8Array(f.bytes);
        let img: PreparedImage;
        try {
            img = await prepareImage(bytes, f.ref.name);
        } catch (e) {
            this.ed.message(e instanceof Error ? e.message : String(e), 'error');
            this.ed.changed();
            return;
        }
        const { rec, dpi } = img;
        const w0 = rec.w * 25.4 / dpi;
        const link = this.platform.desktop && img.linkable && !!f.ref.path;
        const r = await ask({
            title: 'Insert image',
            text: rec.name + ': ' + rec.w + ' x ' + rec.h + ' px, ' + dpi + ' dpi. The height follows the aspect ratio.',
            fields: [
                { key: 'width', label: 'Width (mm)', value: String(Math.round(w0 * 1000) / 1000) },
                { key: 'layer', label: 'Layer', value: rememberedLayer(), options: [
                    { id: 'current', label: 'Current layer' }, { id: 'images', label: 'Layer "Images"' }] },
                ...(link ? [{ key: 'store', label: 'Image data', value: 'embed', options: [
                    { id: 'embed', label: 'Embed in the drawing' }, { id: 'link', label: 'Link to the file' }] }] : []),
            ],
            buttons: [{ id: 'ok', label: 'Place' }, { id: 'cancel', label: 'Cancel' }], cancel: 'cancel',
        });
        if (r.button !== 'ok') return;
        let w: number;
        try {
            w = this.ed.evalExpr(r.values['width'] ?? '');
        } catch (e) {
            this.ed.message(e instanceof Error ? e.message : String(e), 'error');
            this.ed.changed();
            return;
        }
        if (!(w > 0)) {
            this.ed.message('The width must be greater than zero', 'error');
            this.ed.changed();
            return;
        }
        rememberLayer(r.values['layer'] ?? 'current');
        const final = { ...rec };
        if (link && r.values['store'] === 'link' && f.ref.path) {
            final.data = null;
            final.path = f.ref.path;
            setLinkedBytes(f.ref.path, bytes);
        }
        this.ed.startTool(new PlaceImageTool(this.ed, { rec: final, w, h: w * rec.h / rec.w,
            toImagesLayer: r.values['layer'] === 'images' }));
    }

    // Ctrl+V with an image on the system clipboard: placed at its resolution (96 dpi when
    // it has none) on the remembered layer, embedded.
    async pasteImage(blob: Blob): Promise<void> {
        try {
            const img = await prepareImage(new Uint8Array(await blob.arrayBuffer()), 'Pasted image');
            const w = img.rec.w * 25.4 / img.dpi;
            this.ed.startTool(new PlaceImageTool(this.ed, { rec: img.rec, w, h: w * img.rec.h / img.rec.w,
                toImagesLayer: rememberedLayer() === 'images' }));
        } catch (e) {
            this.ed.message(e instanceof Error ? e.message : String(e), 'error');
            this.ed.changed();
        }
    }

    // Reads the files of linked images of a drawing that was just opened (desktop). A file
    // that cannot be read shows as a placeholder.
    async loadLinked(d: Drawing): Promise<void> {
        const missing: string[] = [];
        for (const m of d.usedImages()) {
            if (m.data !== null || m.path === null) continue;
            const bytes = await this.platform.readBytes(m.path);
            if (bytes) setLinkedBytes(m.path, bytes); else missing.push(m.path);
        }
        if (missing.length) this.ed.message('Linked image not found: ' + missing.join(', '), 'error');
        this.ed.changed();
    }

    scaleByTwoPoints(): void {
        const e = this.oneImage('scale it');
        if (e) this.ed.startTool(new ScaleImageTool(this.ed, e.id));
    }

    // Manual tracing (SPEC 12): the selected images fade to half opacity and are locked, so
    // drawing over them neither selects nor snaps to them.
    setUpTracing(): void {
        const imgs = this.selectedImages();
        if (!imgs.length) {
            this.ed.message('Select the images to trace over', 'error');
            this.ed.changed();
            return;
        }
        if (this.ed.runChange('Set up manual tracing', (tx) => {
            for (const e of imgs) tx.updateEntity(e.id, { opacity: Math.min(e.opacity, TRACING_OPACITY), locked: true });
        })) {
            this.ed.setSelection([]);
            this.ed.message(imgs.length + ' image(s) locked at ' + TRACING_OPACITY * 100
                + '% opacity for tracing; Image > Unlock images unlocks them');
        }
    }

    unlockImages(): void {
        const ids = [...this.ed.drawing.entities()].filter((e) => e.type === 'image' && e.locked).map((e) => e.id);
        if (!ids.length) {
            this.ed.message('No locked images');
            this.ed.changed();
            return;
        }
        if (this.ed.runChange('Unlock images', (tx) => { for (const id of ids) tx.updateEntity(id, { locked: false }); })) {
            this.ed.setSelection(ids);
            this.ed.message(ids.length + ' image(s) unlocked');
        }
    }

    // Auto trace (SPEC 12): options in a side dialog, the result previewed over the image
    // while they change; OK adds the closed polylines as a group on the chosen layer.
    async trace(): Promise<void> {
        const e = this.oneImage('trace it');
        if (!e) return;
        const d = this.ed.drawing;
        const rec = d.image(e.image);
        const map = pixelMapOf(d, e);
        if (!rec || !map || !(await decodeImage(rec))) {
            this.ed.message('The image data cannot be read', 'error');
            this.ed.changed();
            return;
        }
        const px = imagePixels(rec);
        if (!px) return;
        const tool = new TracePreviewTool(this.ed);
        this.ed.startTool(tool);
        let latest: { key: string; job: Promise<TraceResult> } | null = null;
        let note = 'Tracing...';
        let timer = 0;
        const run = (opts: TraceOptions, fitArcs: boolean): Promise<TraceResult> => {
            const key = JSON.stringify(opts);
            if (latest?.key === key) return latest.job;
            const job = traceInWorker(px.data, px.width, px.height, opts);
            latest = { key, job };
            job.then((res) => {
                if (latest?.job !== job) return;
                const curves = placeTrace(res.paths, map, fitArcs);
                tool.shapes = outShapes(curves);
                note = curves.length + ' curves, threshold ' + res.threshold + ', ' + Math.round(res.ms) + ' ms';
                this.ed.message('Trace preview: ' + note);
                this.ed.changed();
            }, (err: unknown) => {
                if (err instanceof TraceCancelledError) return;
                note = 'Trace failed: ' + (err instanceof Error ? err.message : String(err));
                this.ed.message(note, 'error');
                this.ed.changed();
            });
            return job;
        };
        const layers = [...d.layers.values()].map((l) => ({ id: String(l.id), label: l.name }));
        const o = DEFAULT_TRACE_OPTIONS;
        const r = await ask({
            title: 'Trace image',
            text: rec.name + ' (' + rec.w + ' x ' + rec.h + ' px). The preview updates as the options change.',
            side: true,
            fields: [
                { key: 'threshold', label: 'Threshold (auto or 1..255)', value: 'auto' },
                { key: 'invert', label: 'Invert', value: 'no', options: [{ id: 'no', label: 'No' }, { id: 'yes', label: 'Yes' }] },
                { key: 'speckle', label: 'Ignore speckles up to (px)', value: String(o.speckle) },
                { key: 'smoothing', label: 'Smoothing (0 sharp .. 1.33)', value: String(o.smoothing) },
                { key: 'optimize', label: 'Optimization tolerance (px, 0 off)', value: String(o.optimize) },
                { key: 'arcs', label: 'Fit lines and arcs', value: 'no', options: [{ id: 'no', label: 'No (lines and Beziers)' },
                    { id: 'yes', label: 'Yes' }] },
                { key: 'layer', label: 'Layer', value: String(d.settings.currentLayer), options: layers },
            ],
            buttons: [{ id: 'ok', label: 'Trace' }, { id: 'cancel', label: 'Cancel' }], cancel: 'cancel',
            onChange: (v) => {
                const opts = traceOptionsOf(v);
                if (typeof opts === 'string') return opts;
                window.clearTimeout(timer);
                timer = window.setTimeout(() => { void run(opts, v['arcs'] === 'yes').catch(() => undefined); }, 150);
                return undefined;
            },
        });
        window.clearTimeout(timer);
        try {
            if (r.button !== 'ok') return;
            const opts = traceOptionsOf(r.values);
            if (typeof opts === 'string') {
                this.ed.message(opts, 'error');
                return;
            }
            const res = await run(opts, r.values['arcs'] === 'yes');
            const curves = placeTrace(res.paths, map, r.values['arcs'] === 'yes');
            const layer = Number(r.values['layer']);
            let ids: Id[] = [];
            if (this.ed.runChange('Trace image', (tx) => {
                if (!tx.drawing.layer(layer)) throw new Error('The layer no longer exists');
                ids = addTrace(tx, curves, layer);
            })) {
                this.ed.setSelection(ids);
                this.ed.message('Traced ' + ids.length + ' closed polylines (group "Trace")');
            }
        } catch (err) {
            this.ed.message('Trace failed: ' + (err instanceof Error ? err.message : String(err)), 'error');
        } finally {
            if (this.ed.tool === tool) this.ed.exitTool();
            this.ed.changed();
        }
    }
}
