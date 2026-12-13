// Decoded bitmaps for drawing (SPEC 12). Image data is decoded once per record; display
// adjustments (brightness, contrast, invert) make an adjusted copy, cached per setting.
// Decoding is asynchronous: listeners are told when a bitmap becomes ready, so the
// canvas draws again. Linked images (data null) take their bytes from setLinkedBytes.

import { adjustPixels, isPlainAdjust, type ImageAdjust } from '../core/image';
import type { ImageRec } from '../core/types';
import { base64ToBytes } from '../io/base64';

type Source = HTMLCanvasElement | ImageBitmap;
interface Entry {
    state: 'loading' | 'ready' | 'failed';
    bmp: ImageBitmap | null;
    adjusted: Map<string, HTMLCanvasElement>;
}

const cache = new Map<string, Entry>();
const linked = new Map<string, Uint8Array>();
const listeners = new Set<() => void>();

// Called when a bitmap finished decoding (or failed). Returns the unsubscribe function.
export function onImageReady(fn: () => void): () => void {
    listeners.add(fn);
    return () => { listeners.delete(fn); };
}

// Bytes of a linked image file (read by the desktop app when a drawing opens).
export function setLinkedBytes(path: string, bytes: Uint8Array): void {
    linked.set(path, bytes);
    for (const k of [...cache.keys()]) if (k.endsWith('|' + path)) cache.delete(k);
}

export function linkedBytes(path: string): Uint8Array | undefined {
    return linked.get(path);
}

// Bytes of a record: embedded data, or the linked file's bytes when loaded.
export function imageBytes(rec: Readonly<ImageRec>): Uint8Array | null {
    if (rec.data !== null) return base64ToBytes(rec.data);
    return rec.path !== null ? linked.get(rec.path) ?? null : null;
}

function keyOf(rec: Readonly<ImageRec>): string {
    return rec.id + '|' + String(rec.data?.length ?? -1) + '|' + (rec.data?.slice(-16) ?? '') + '|' + (rec.path ?? '');
}

function notify(): void {
    for (const fn of [...listeners]) fn();
}

function load(rec: Readonly<ImageRec>, key: string): Entry {
    const entry: Entry = { state: 'loading', bmp: null, adjusted: new Map() };
    cache.set(key, entry);
    const bytes = imageBytes(rec);
    if (!bytes) {
        entry.state = 'failed';
        return entry;
    }
    createImageBitmap(new Blob([bytes as BlobPart], { type: rec.mime })).then((bmp) => {
        entry.bmp = bmp;
        entry.state = 'ready';
        notify();
    }, () => {
        entry.state = 'failed';
        notify();
    });
    return entry;
}

// The bitmap to draw with these adjustments; 'loading' while decoding, 'missing' when the
// data cannot be read (a linked file not found, broken data).
export function imageSource(rec: Readonly<ImageRec>, adj: Readonly<ImageAdjust>): Source | 'loading' | 'missing' {
    const key = keyOf(rec);
    const entry = cache.get(key) ?? load(rec, key);
    if (entry.state === 'loading') return 'loading';
    if (entry.state === 'failed' || !entry.bmp) return 'missing';
    if (isPlainAdjust(adj)) return entry.bmp;
    const ak = adj.brightness + '|' + adj.contrast + '|' + (adj.invert ? 1 : 0);
    let cv = entry.adjusted.get(ak);
    if (!cv) {
        cv = adjustedCanvas(entry.bmp, adj);
        if (entry.adjusted.size > 4) entry.adjusted.clear(); // Only the last few settings stay
        entry.adjusted.set(ak, cv);
    }
    return cv;
}

// RGBA pixels of a decoded bitmap (null while loading or missing).
export function imagePixels(rec: Readonly<ImageRec>): ImageData | null {
    const src = imageSource(rec, { brightness: 0, contrast: 0, invert: false });
    if (typeof src === 'string') return null;
    const cv = document.createElement('canvas');
    cv.width = src.width;
    cv.height = src.height;
    const ctx = cv.getContext('2d', { willReadFrequently: true });
    if (!ctx) return null;
    ctx.drawImage(src, 0, 0);
    return ctx.getImageData(0, 0, cv.width, cv.height);
}

// Decodes a record now (export, tracing): resolves when its bitmap is ready or missing.
export async function decodeImage(rec: Readonly<ImageRec>): Promise<boolean> {
    for (let i = 0; i < 400; i++) {
        const s = imageSource(rec, { brightness: 0, contrast: 0, invert: false });
        if (s === 'missing') return false;
        if (s !== 'loading') return true;
        await new Promise((r) => setTimeout(r, 10));
    }
    return false;
}

function adjustedCanvas(bmp: ImageBitmap, adj: Readonly<ImageAdjust>): HTMLCanvasElement {
    const cv = document.createElement('canvas');
    cv.width = bmp.width;
    cv.height = bmp.height;
    const ctx = cv.getContext('2d', { willReadFrequently: true });
    if (!ctx) return cv;
    ctx.drawImage(bmp, 0, 0);
    const px = ctx.getImageData(0, 0, cv.width, cv.height);
    adjustPixels(px.data, adj);
    ctx.putImageData(px, 0, 0);
    return cv;
}
