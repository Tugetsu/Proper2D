// PNG export (SPEC 14): rasterizes the export geometry on a canvas at a DPI or a pixel
// size, background white, black or transparent, anti-aliasing on or off; the DPI is
// stored in the file (pHYs). Line weights are drawn at their real width (at least one
// pixel). On a black background the colors are used as they are (white stays white).
// Images (when the geometry has them) are drawn first, with their adjustments and opacity.

import type { ExportGeom } from '../io/exportGeom';
import { hardEdges, pngSize, setPngDpi } from '../io/png';
import { tracePath } from '../render/renderer';
import { decodeImage, imageSource } from '../render/imageCache';

export interface PngOptions {
    dpi?: number;
    px?: number;
    background: 'white' | 'black' | 'transparent';
    antialias: boolean;
    margin?: number; // mm
}

export interface PngResult {
    bytes: Uint8Array;
    w: number;
    h: number;
    dpi: number;
    limited: boolean;
}

export async function renderPng(g: ExportGeom, o: PngOptions): Promise<PngResult> {
    const box = g.box ?? { minX: 0, minY: 0, maxX: 1, maxY: 1 };
    const m = o.margin ?? 0;
    const size = pngSize(box, { dpi: o.dpi, px: o.px, margin: m });
    const canvas = document.createElement('canvas');
    canvas.width = size.w;
    canvas.height = size.h;
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('No 2D canvas');
    const k = size.pxPerMm;
    const view = {
        scale: k,
        toScreen: (p: { x: number; y: number }): { x: number; y: number } => ({ x: (p.x - box.minX + m) * k, y: (box.maxY + m - p.y) * k }),
    };
    for (const im of g.images) {
        if (!(await decodeImage(im.rec))) continue;
        const src = imageSource(im.rec, im);
        if (typeof src === 'string') continue;
        // Unit square (top left origin) of the picture -> PNG pixels.
        ctx.setTransform(k * im.ax.x, -k * im.ax.y, -k * im.ay.x, k * im.ay.y, k * (im.o.x + im.ay.x - box.minX + m),
            k * (box.maxY + m - im.o.y - im.ay.y));
        ctx.globalAlpha = im.opacity;
        ctx.drawImage(src, 0, 0, 1, 1);
    }
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.globalAlpha = 1;
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    for (const it of g.items) {
        ctx.strokeStyle = it.color;
        ctx.lineWidth = Math.max(1, it.width * k);
        ctx.beginPath();
        tracePath(ctx, view, it.shape);
        ctx.stroke();
    }
    if (!o.antialias) {
        const img = ctx.getImageData(0, 0, size.w, size.h);
        hardEdges(img.data);
        ctx.putImageData(img, 0, 0);
    }
    if (o.background !== 'transparent') {
        ctx.globalCompositeOperation = 'destination-over';
        ctx.fillStyle = o.background === 'white' ? '#ffffff' : '#000000';
        ctx.fillRect(0, 0, size.w, size.h);
        ctx.globalCompositeOperation = 'source-over';
    }
    const blob = await new Promise<Blob | null>((res) => { canvas.toBlob(res, 'image/png'); });
    if (!blob) throw new Error('PNG encoding failed');
    const dpi = k * 25.4;
    const bytes = setPngDpi(new Uint8Array(await blob.arrayBuffer()), dpi);
    return { bytes, w: size.w, h: size.h, dpi, limited: size.limited };
}
