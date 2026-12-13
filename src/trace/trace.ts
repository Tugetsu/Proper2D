// Auto trace (SPEC 12): threshold an image into a bilevel bitmap, trace it (potrace.ts),
// place the curves on the image in the drawing and build closed polylines (line and cubic
// segments, or line and arc segments with "fit arcs"). No DOM.

import type { Tx } from '../core/drawing';
import type { Id, Pt } from '../core/types';
import { Bitmap, traceBitmap, type TraceParams, type TracePath, type XY } from './potrace';

// Luminance 0..255 of RGBA pixels, transparent parts as white.
export function grayOf(rgba: Uint8Array | Uint8ClampedArray): Uint8Array {
    const n = rgba.length >> 2;
    const g = new Uint8Array(n);
    for (let i = 0; i < n; i++) {
        const r = rgba[4 * i] ?? 0, gr = rgba[4 * i + 1] ?? 0, b = rgba[4 * i + 2] ?? 0, a = rgba[4 * i + 3] ?? 255;
        const y = 0.2126 * r + 0.7152 * gr + 0.0722 * b;
        g[i] = Math.round(255 - (a * (255 - y)) / 255);
    }
    return g;
}

// Otsu's threshold: the grey level that best splits the histogram into two classes.
export function otsuThreshold(gray: Uint8Array): number {
    const hist = new Float64Array(256);
    for (const v of gray) hist[v] = (hist[v] ?? 0) + 1;
    const total = gray.length;
    let sum = 0;
    for (let i = 0; i < 256; i++) sum += i * (hist[i] ?? 0);
    let sumB = 0, wB = 0, best = 0, t = 128;
    for (let i = 0; i < 256; i++) {
        wB += hist[i] ?? 0;
        if (wB === 0) continue;
        const wF = total - wB;
        if (wF === 0) break;
        sumB += i * (hist[i] ?? 0);
        const mB = sumB / wB, mF = (sum - sumB) / wF;
        const between = wB * wF * (mB - mF) * (mB - mF);
        if (between > best) {
            best = between;
            t = i + 1; // Black: gray < t
        }
    }
    return t;
}

export interface TraceOptions {
    threshold: number | null; // Grey level 1..255 (pixels darker are traced); null = auto (Otsu)
    invert: boolean; // Trace the light parts instead
    speckle: number; // Ignore areas of at most this many pixels
    smoothing: number; // Potrace alphamax 0..1.3334 (0 = sharp corners)
    optimize: number; // Curve optimization tolerance in px; 0 = off
}

export const DEFAULT_TRACE_OPTIONS: Readonly<TraceOptions> = {
    threshold: null, invert: false, speckle: 2, smoothing: 1, optimize: 0.2,
};

export function traceParams(o: Readonly<TraceOptions>): Partial<TraceParams> {
    return { turdsize: Math.max(0, Math.round(o.speckle)), alphamax: o.smoothing, optcurve: o.optimize > 0, opttolerance: o.optimize };
}

// Bilevel bitmap of RGBA pixels and the threshold used.
export function threshold(rgba: Uint8Array | Uint8ClampedArray, w: number, h: number, o: Readonly<TraceOptions>): { bm: Bitmap; t: number } {
    const g = grayOf(rgba);
    const t = o.threshold ?? otsuThreshold(g);
    const bm = new Bitmap(w, h);
    for (let i = 0; i < g.length; i++) bm.data[i] = ((g[i] ?? 0) < t) !== o.invert ? 1 : 0;
    return { bm, t };
}

// Threshold and trace (the worker's job).
export function traceRgba(rgba: Uint8Array | Uint8ClampedArray, w: number, h: number, o: Readonly<TraceOptions>,
    cancelled?: () => boolean): { paths: TracePath[]; threshold: number } {
    const { bm, t } = threshold(rgba, w, h, o);
    return { paths: traceBitmap(bm, traceParams(o), cancelled), threshold: t };
}

// ---- placing the result ----

export type OutSeg =
    | { k: 'line'; a: Pt; b: Pt }
    | { k: 'cubic'; a: Pt; h1: Pt; h2: Pt; b: Pt }
    | { k: 'arc'; a: Pt; b: Pt; c: Pt; ccw: boolean };

// Image placement: pixel (x, y), y down from the top, of a w x h picture -> drawing point.
export interface PixelMap {
    o: Pt; // Lower left corner
    ax: Pt; // Bottom edge vector
    ay: Pt; // Left edge vector
    w: number;
    h: number;
}

export function pixelToWorld(m: Readonly<PixelMap>, p: XY): Pt {
    const u = p.x / m.w, v = (m.h - p.y) / m.h;
    return { x: m.o.x + m.ax.x * u + m.ay.x * v, y: m.o.y + m.ax.y * u + m.ay.y * v };
}

// Size of one pixel in the drawing (mean of both axes).
export function pixelSize(m: Readonly<PixelMap>): number {
    return Math.sqrt(Math.hypot(m.ax.x, m.ax.y) / m.w * Math.hypot(m.ay.x, m.ay.y) / m.h);
}

const lerp = (a: Pt, b: Pt, t: number): Pt => ({ x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t });

function bez(a: Pt, h1: Pt, h2: Pt, b: Pt, t: number): Pt {
    const s = 1 - t;
    return {
        x: s * s * s * a.x + 3 * s * s * t * h1.x + 3 * s * t * t * h2.x + t * t * t * b.x,
        y: s * s * s * a.y + 3 * s * s * t * h1.y + 3 * s * t * t * h2.y + t * t * t * b.y,
    };
}

function lineDist(p: Pt, a: Pt, b: Pt): number {
    const dx = b.x - a.x, dy = b.y - a.y, l = Math.hypot(dx, dy);
    if (l === 0) return Math.hypot(p.x - a.x, p.y - a.y);
    return Math.abs((p.x - a.x) * dy - (p.y - a.y) * dx) / l;
}

// Circle through three points, or null when they are (nearly) on a line.
function circle3(a: Pt, b: Pt, c: Pt): { c: Pt; r: number } | null {
    const d = 2 * (a.x * (b.y - c.y) + b.x * (c.y - a.y) + c.x * (a.y - b.y));
    if (Math.abs(d) < 1e-12) return null;
    const a2 = a.x * a.x + a.y * a.y, b2 = b.x * b.x + b.y * b.y, c2 = c.x * c.x + c.y * c.y;
    const x = (a2 * (b.y - c.y) + b2 * (c.y - a.y) + c2 * (a.y - b.y)) / d;
    const y = (a2 * (c.x - b.x) + b2 * (a.x - c.x) + c2 * (b.x - a.x)) / d;
    return { c: { x, y }, r: Math.hypot(a.x - x, a.y - y) };
}

// Lines and arcs within tol of a cubic (split in halves until each piece fits).
export function cubicToArcs(a: Pt, h1: Pt, h2: Pt, b: Pt, tol: number, out: OutSeg[], depth = 0): void {
    if (lineDist(h1, a, b) <= tol && lineDist(h2, a, b) <= tol) {
        out.push({ k: 'line', a, b });
        return;
    }
    const m = bez(a, h1, h2, b, 0.5);
    const c = circle3(a, m, b);
    if (c && c.r < 1e6 * Math.max(tol, 1e-9)) {
        let ok = true;
        for (const t of [0.125, 0.25, 0.375, 0.625, 0.75, 0.875]) {
            const q = bez(a, h1, h2, b, t);
            if (Math.abs(Math.hypot(q.x - c.c.x, q.y - c.c.y) - c.r) > tol) {
                ok = false;
                break;
            }
        }
        if (ok) {
            const ccw = (m.x - a.x) * (b.y - m.y) - (m.y - a.y) * (b.x - m.x) > 0;
            out.push({ k: 'arc', a, b, c: c.c, ccw });
            return;
        }
    }
    if (depth >= 12) {
        out.push({ k: 'line', a, b });
        return;
    }
    // De Casteljau split at 0.5.
    const p01 = lerp(a, h1, 0.5), p12 = lerp(h1, h2, 0.5), p23 = lerp(h2, b, 0.5);
    const p012 = lerp(p01, p12, 0.5), p123 = lerp(p12, p23, 0.5);
    cubicToArcs(a, p01, p012, m, tol, out, depth + 1);
    cubicToArcs(m, p123, p23, b, tol, out, depth + 1);
}

// The traced curves in the drawing: one closed list of segments per path.
export function placeTrace(paths: readonly TracePath[], m: Readonly<PixelMap>, fitArcs: boolean): OutSeg[][] {
    const W = (p: XY): Pt => pixelToWorld(m, p);
    const tol = 0.25 * pixelSize(m);
    const out: OutSeg[][] = [];
    for (const p of paths) {
        const last = p.segs[p.segs.length - 1];
        if (!last) continue;
        let cur = W(last.e);
        const segs: OutSeg[] = [];
        for (const s of p.segs) {
            const e = W(s.e);
            if (s.k === 'corner') {
                const c = W(s.c);
                segs.push({ k: 'line', a: cur, b: c }, { k: 'line', a: c, b: e });
            } else if (fitArcs) {
                cubicToArcs(cur, W(s.c1), W(s.c2), e, tol, segs);
            } else {
                segs.push({ k: 'cubic', a: cur, h1: W(s.c1), h2: W(s.c2), b: e });
            }
            cur = e;
        }
        const keep = segs.filter((g) => Math.hypot(g.b.x - g.a.x, g.b.y - g.a.y) > 1e-9);
        if (keep.length >= 3 || (keep.length === 2 && keep.some((g) => g.k !== 'line'))) out.push(keep);
    }
    return out;
}

// Closed polylines of placed curves on a layer, as one group. Returns the polyline ids.
export function addTrace(tx: Tx, curves: readonly OutSeg[][], layer: Id, name = 'Trace'): Id[] {
    const ids: Id[] = [];
    for (const segs of curves) {
        const first = segs[0];
        if (!first) continue;
        const v: Id[] = [];
        let start = tx.addPoint(first.a.x, first.a.y);
        const v0 = start;
        const out: ({ k: 'line' } | { k: 'arc'; c: Id; ccw: boolean } | { k: 'cubic'; h1: Id; h2: Id })[] = [];
        segs.forEach((g, i) => {
            v.push(start);
            if (g.k === 'line') out.push({ k: 'line' });
            else if (g.k === 'arc') out.push({ k: 'arc', c: tx.addPoint(g.c.x, g.c.y), ccw: g.ccw });
            else out.push({ k: 'cubic', h1: tx.addPoint(g.h1.x, g.h1.y), h2: tx.addPoint(g.h2.x, g.h2.y) });
            start = i + 1 < segs.length ? tx.addPoint(g.b.x, g.b.y) : v0;
        });
        ids.push(tx.addEntity({ type: 'polyline', layer, v, segs: out, closed: true }));
    }
    if (ids.length) tx.addGroup(name, ids);
    return ids;
}
