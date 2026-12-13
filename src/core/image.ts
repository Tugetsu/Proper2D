// Bitmap entity helpers (SPEC 12): frame geometry and the display adjustments. No DOM.

import type { Shape } from './geom';
import type { Drawing } from './drawing';
import type { ImageEnt, Pt } from './types';

// Corners in order: origin (lower left), lower right, upper right, upper left.
export function imageCorners(d: Drawing, e: Readonly<ImageEnt>): [Pt, Pt, Pt, Pt] {
    const p = d.point(e.p);
    if (!p) throw new Error('No point ' + e.p);
    return [
        { x: p.x, y: p.y },
        { x: p.x + e.ax.x, y: p.y + e.ax.y },
        { x: p.x + e.ax.x + e.ay.x, y: p.y + e.ax.y + e.ay.y },
        { x: p.x + e.ay.x, y: p.y + e.ay.y },
    ];
}

// An image is picked, boxed and measured by its frame.
export function imageShape(d: Drawing, e: Readonly<ImageEnt>): Shape {
    const c = imageCorners(d, e);
    return { k: 'path', parts: c.map((a, i) => ({ k: 'seg' as const, a, b: c[(i + 1) % 4] ?? a })), closed: true };
}

// Center of the frame.
export function imageCenter(d: Drawing, e: Readonly<ImageEnt>): Pt {
    const c = imageCorners(d, e);
    return { x: (c[0].x + c[2].x) / 2, y: (c[0].y + c[2].y) / 2 };
}

// Width, height (lengths of ax and ay), angle of ax and whether the picture is mirrored
// (ay is clockwise from ax).
export function imageFrame(e: Readonly<ImageEnt>): { w: number; h: number; angle: number; mirrored: boolean } {
    return {
        w: Math.hypot(e.ax.x, e.ax.y), h: Math.hypot(e.ay.x, e.ay.y), angle: Math.atan2(e.ax.y, e.ax.x),
        mirrored: e.ax.x * e.ay.y - e.ax.y * e.ay.x < 0,
    };
}

// ax and ay for a frame of width w, height h turned by angle (mirrored: ay the other way).
export function frameVectors(w: number, h: number, angle: number, mirrored: boolean): { ax: Pt; ay: Pt } {
    const c = Math.cos(angle), s = Math.sin(angle), k = mirrored ? -1 : 1;
    return { ax: { x: w * c, y: w * s }, ay: { x: -h * s * k, y: h * c * k } };
}

// Image point of a world point: (0, 0) at the origin, (1, 1) at the upper right corner.
// Null when the frame is degenerate.
export function imageUv(d: Drawing, e: Readonly<ImageEnt>, q: Pt): Pt | null {
    const p = d.point(e.p);
    const det = e.ax.x * e.ay.y - e.ax.y * e.ay.x;
    if (!p || Math.abs(det) < 1e-18) return null;
    const dx = q.x - p.x, dy = q.y - p.y;
    return { x: (dx * e.ay.y - dy * e.ay.x) / det, y: (e.ax.x * dy - e.ax.y * dx) / det };
}

export interface ImageAdjust {
    brightness: number; // -100..100
    contrast: number; // -100..100
    invert: boolean;
}

export function isPlainAdjust(a: Readonly<ImageAdjust>): boolean {
    return a.brightness === 0 && a.contrast === 0 && !a.invert;
}

// Lookup table of the adjustments for one 8-bit channel: brightness adds up to +-255,
// contrast scales about mid grey by (100 + c) / (100 - c) (0 at -100, infinite at 100),
// then invert.
export function adjustTable(a: Readonly<ImageAdjust>): Uint8Array {
    const t = new Uint8Array(256);
    const c = Math.max(-100, Math.min(99.9, a.contrast));
    const k = (100 + c) / (100 - c);
    const b = Math.max(-100, Math.min(100, a.brightness)) * 2.55;
    for (let i = 0; i < 256; i++) {
        let v = (i - 127.5) * k + 127.5 + b;
        v = Math.max(0, Math.min(255, Math.round(v)));
        t[i] = a.invert ? 255 - v : v;
    }
    return t;
}

// Applies the adjustments to RGBA pixels in place (alpha unchanged).
export function adjustPixels(rgba: Uint8ClampedArray | Uint8Array, a: Readonly<ImageAdjust>): void {
    if (isPlainAdjust(a)) return;
    const t = adjustTable(a);
    for (let i = 0; i < rgba.length; i += 4) {
        rgba[i] = t[rgba[i] ?? 0] ?? 0;
        rgba[i + 1] = t[rgba[i + 1] ?? 0] ?? 0;
        rgba[i + 2] = t[rgba[i + 2] ?? 0] ?? 0;
    }
}

// Default millimetres per pixel when the file has no resolution: 96 dpi.
export const DEFAULT_DPI = 96;
