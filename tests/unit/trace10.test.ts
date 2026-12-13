// Phase 10 auto trace: Potrace port (shapes, holes, speckles, corners), threshold, arc
// fitting, polylines in the drawing and the 2000 x 2000 px performance budget.

import { describe, expect, it } from 'vitest';
import { Bitmap, traceBitmap, type TracePath } from '../../src/trace/potrace';
import { addTrace, cubicToArcs, otsuThreshold, placeTrace, threshold, traceRgba, type OutSeg } from '../../src/trace/trace';
import { Drawing } from '../../src/core/drawing';

function bitmap(w: number, h: number, black: (x: number, y: number) => boolean): Bitmap {
    const bm = new Bitmap(w, h);
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) bm.data[y * w + x] = black(x + 0.5, y + 0.5) ? 1 : 0;
    return bm;
}

// Signed area of a traced path (corners and curve end points as a polygon).
function polyArea(p: TracePath): number {
    const pts = p.segs.flatMap((s) => (s.k === 'corner' ? [s.c, s.e] : [s.c1, s.c2, s.e]));
    let a = 0;
    pts.forEach((q, i) => {
        const r = pts[(i + 1) % pts.length] ?? q;
        a += q.x * r.y - r.x * q.y;
    });
    return a / 2;
}

describe('Potrace port', () => {
    it('traces a square into 4 corners at the pixel edges', () => {
        const bm = bitmap(20, 20, (x, y) => x > 5 && x < 15 && y > 5 && y < 15);
        const paths = traceBitmap(bm, { alphamax: 0 });
        expect(paths).toHaveLength(1);
        const p = paths[0] as TracePath;
        expect(p.sign).toBe(1);
        expect(p.area).toBe(100);
        expect(p.segs.every((s) => s.k === 'corner')).toBe(true);
        const corners = p.segs.map((s) => (s.k === 'corner' ? s.c : s.e)).map((q) => q.x + ',' + q.y).sort();
        expect(corners).toEqual(['15,15', '15,5', '5,15', '5,5']);
    });

    it('traces a disk as a smooth curve close to the circle', () => {
        const bm = bitmap(100, 100, (x, y) => Math.hypot(x - 50, y - 50) < 30);
        const [p] = traceBitmap(bm);
        expect(p?.segs.every((s) => s.k === 'curve')).toBe(true);
        for (const s of p?.segs ?? []) expect(Math.abs(Math.hypot(s.e.x - 50, s.e.y - 50) - 30)).toBeLessThan(0.6);
    });

    it('a ring gives an outline and a hole; speckles are dropped', () => {
        const bm = bitmap(60, 60, (x, y) => {
            const r = Math.hypot(x - 30, y - 30);
            return (r < 25 && r > 12) || (x > 2 && x < 4 && y > 2 && y < 3);
        });
        const paths = traceBitmap(bm, { turdsize: 2 });
        expect(paths.map((p) => p.sign).sort()).toEqual([-1, 1]);
        const areas = paths.map(polyArea);
        expect(Math.sign(areas[0] ?? 0)).not.toBe(Math.sign(areas[1] ?? 0)); // Hole runs the other way
        expect(traceBitmap(bm, { turdsize: 0 })).toHaveLength(3);
    });

    it('threshold: auto (Otsu) splits two grey levels; invert traces the other part', () => {
        const w = 10, h = 10, rgba = new Uint8Array(w * h * 4);
        for (let i = 0; i < w * h; i++) {
            const v = i % w < 5 ? 40 : 200;
            rgba.set([v, v, v, 255], i * 4);
        }
        const t = threshold(rgba, w, h, { threshold: null, invert: false, speckle: 0, smoothing: 1, optimize: 0.2 });
        expect(t.t).toBeGreaterThan(40);
        expect(t.t).toBeLessThanOrEqual(200);
        expect(t.bm.at(0, 0)).toBe(true);
        expect(t.bm.at(9, 0)).toBe(false);
        const inv = threshold(rgba, w, h, { threshold: 128, invert: true, speckle: 0, smoothing: 1, optimize: 0.2 });
        expect(inv.bm.at(0, 0)).toBe(false);
        expect(inv.bm.at(9, 0)).toBe(true);
        expect(otsuThreshold(new Uint8Array([0, 0, 255, 255]))).toBeGreaterThan(0);
    });
});

describe('trace output', () => {
    it('arc fitting keeps the curve within tolerance', () => {
        const out: OutSeg[] = [];
        // Quarter circle r = 10 as a cubic (k = 0.5523).
        const k = 0.5522847 * 10;
        cubicToArcs({ x: 10, y: 0 }, { x: 10, y: k }, { x: k, y: 10 }, { x: 0, y: 10 }, 0.01, out);
        expect(out.every((s) => s.k === 'arc')).toBe(true);
        for (const s of out) {
            if (s.k !== 'arc') continue;
            expect(Math.hypot(s.c.x, s.c.y)).toBeLessThan(0.05);
            expect(s.ccw).toBe(true);
        }
        const line: OutSeg[] = [];
        cubicToArcs({ x: 0, y: 0 }, { x: 1, y: 0 }, { x: 2, y: 0 }, { x: 3, y: 0 }, 0.01, line);
        expect(line).toEqual([{ k: 'line', a: { x: 0, y: 0 }, b: { x: 3, y: 0 } }]);
    });

    it('places curves on the image (y up, scaled) and adds closed polylines as a group', () => {
        const bm = bitmap(20, 10, (x, y) => x > 2 && x < 8 && y > 2 && y < 8);
        const paths = traceBitmap(bm, { alphamax: 0 });
        const map = { o: { x: 100, y: 50 }, ax: { x: 40, y: 0 }, ay: { x: 0, y: 20 }, w: 20, h: 10 };
        for (const fit of [false, true]) {
            const curves = placeTrace(paths, map, fit);
            expect(curves).toHaveLength(1);
            const xs = (curves[0] ?? []).map((s) => s.a);
            // Pixel x 2..8 -> 100 + 2 * (2..8); pixel y 2..8 (from top) -> 50 + 20 * (10 - y) / 10.
            expect(Math.min(...xs.map((q) => q.x))).toBeCloseTo(104, 6);
            expect(Math.max(...xs.map((q) => q.x))).toBeCloseTo(116, 6);
            expect(Math.min(...xs.map((q) => q.y))).toBeCloseTo(54, 6);
            expect(Math.max(...xs.map((q) => q.y))).toBeCloseTo(66, 6);
            const d = new Drawing();
            const ids = d.transact('Trace', (tx) => addTrace(tx, curves, d.settings.currentLayer));
            expect(ids).toHaveLength(1);
            const e = d.entity(ids[0] ?? 0);
            expect(e?.type === 'polyline' && e.closed).toBe(true);
            expect(d.groups()).toHaveLength(1);
            expect(d.groups()[0]?.members).toEqual(ids);
        }
    });

    it('performance: a 2000 x 2000 px image traces in < 3 s', () => {
        const w = 2000, h = 2000, rgba = new Uint8Array(w * h * 4).fill(255);
        // 400 disks and rings of different sizes, plus text-like bars.
        for (let i = 0; i < 20; i++) {
            for (let j = 0; j < 20; j++) {
                const cx = 50 + i * 100, cy = 50 + j * 100, r = 15 + ((i * 7 + j * 3) % 30);
                for (let y = cy - r; y <= cy + r; y++) {
                    for (let x = cx - r; x <= cx + r; x++) {
                        const dd = Math.hypot(x - cx, y - cy);
                        if (dd < r && (dd > r / 2 || (i + j) % 2 === 0)) rgba.fill(0, (y * w + x) * 4, (y * w + x) * 4 + 3);
                    }
                }
            }
        }
        const t0 = performance.now();
        const r = traceRgba(rgba, w, h, { threshold: null, invert: false, speckle: 2, smoothing: 1, optimize: 0.2 });
        const ms = performance.now() - t0;
        expect(r.paths.length).toBeGreaterThanOrEqual(400);
        expect(ms).toBeLessThan(3000);
        console.log('2000x2000 trace: ' + r.paths.length + ' paths in ' + Math.round(ms) + ' ms');
    });
});
