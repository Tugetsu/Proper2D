// PNG export helpers (SPEC 14), no DOM: image size from DPI or a pixel size, the
// anti-aliasing off step (every pixel becomes either the background or the nearest line
// color by coverage), and the pHYs chunk that stores the DPI in the PNG file. The
// drawing itself is rasterized by the app (canvas).

import type { Box } from '../core/geom';

export interface PngSizeOptions {
    dpi?: number; // Pixels per inch at 1:1
    px?: number; // Longer side in pixels (instead of dpi)
    margin?: number; // mm around the drawing, default 0
}

export const MAX_PNG_PX = 16384; // Canvas limit of common browsers per side

// Pixel size and pixels per mm of the image of box. The size is limited to MAX_PNG_PX per
// side (the scale shrinks to fit; `limited` says so).
export function pngSize(box: Box, o: PngSizeOptions): { w: number; h: number; pxPerMm: number; limited: boolean } {
    const m = Math.max(0, o.margin ?? 0);
    const bw = Math.max(box.maxX - box.minX + 2 * m, 1e-6), bh = Math.max(box.maxY - box.minY + 2 * m, 1e-6);
    let k = o.px ? o.px / Math.max(bw, bh) : (o.dpi ?? 300) / 25.4;
    let limited = false;
    if (Math.ceil(bw * k) > MAX_PNG_PX || Math.ceil(bh * k) > MAX_PNG_PX) {
        k = Math.min(MAX_PNG_PX / bw, MAX_PNG_PX / bh);
        limited = true;
    }
    return { w: Math.max(1, Math.ceil(bw * k - 1e-9)), h: Math.max(1, Math.ceil(bh * k - 1e-9)), pxPerMm: k, limited };
}

// Anti-aliasing off: RGBA pixels (not premultiplied, as getImageData gives them) drawn
// over a transparent background become fully opaque (coverage >= 50 %) or fully
// transparent. The caller composes the result over its background afterwards.
export function hardEdges(data: Uint8ClampedArray): void {
    for (let i = 0; i < data.length; i += 4) {
        if ((data[i + 3] ?? 0) >= 128) data[i + 3] = 255;
        else data[i] = data[i + 1] = data[i + 2] = data[i + 3] = 0;
    }
}

const CRC_TABLE = ((): Uint32Array => {
    const t = new Uint32Array(256);
    for (let n = 0; n < 256; n++) {
        let c = n;
        for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
        t[n] = c >>> 0;
    }
    return t;
})();

export function crc32(bytes: Uint8Array): number {
    let c = 0xffffffff;
    for (const b of bytes) c = (CRC_TABLE[(c ^ b) & 255] ?? 0) ^ (c >>> 8);
    return (c ^ 0xffffffff) >>> 0;
}

// The PNG with a pHYs chunk (pixels per metre) after IHDR; an existing pHYs is replaced.
export function setPngDpi(png: Uint8Array, dpi: number): Uint8Array {
    const sig = [137, 80, 78, 71, 13, 10, 26, 10];
    if (png.length < 33 || sig.some((v, i) => png[i] !== v)) throw new Error('Not a PNG');
    const view = new DataView(png.buffer, png.byteOffset, png.byteLength);
    const ppm = Math.round(dpi / 0.0254);
    const chunk = new Uint8Array(21);
    const cv = new DataView(chunk.buffer);
    cv.setUint32(0, 9);
    chunk.set([112, 72, 89, 115], 4); // pHYs
    cv.setUint32(8, ppm);
    cv.setUint32(12, ppm);
    chunk[16] = 1; // Unit: metre
    cv.setUint32(17, crc32(chunk.subarray(4, 17)));
    // Copy the chunks, leaving out an old pHYs, with the new one after IHDR.
    const parts: Uint8Array[] = [png.subarray(0, 8)];
    for (let i = 8; i + 8 <= png.length;) {
        const len = view.getUint32(i);
        const type = String.fromCharCode(...png.subarray(i + 4, i + 8));
        const end = i + 12 + len;
        if (type !== 'pHYs') parts.push(png.subarray(i, end));
        if (type === 'IHDR') parts.push(chunk);
        i = end;
    }
    const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
    let o = 0;
    for (const p of parts) {
        out.set(p, o);
        o += p.length;
    }
    return out;
}
