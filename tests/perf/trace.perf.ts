// Performance budget (SPEC 17, Phase 13): auto trace of 2000 x 2000 px under 3 s. Run alone with `npm run test:perf`
// (one file at a time, each in a fresh worker, nothing else on the CPU).

import { describe, expect, it } from 'vitest';
import { traceRgba } from '../../src/trace/trace';
import { ms } from './timing';

describe('SPEC 17 budgets', () => {
    it('auto trace of 2000 x 2000 px: under 3 s', () => {
        const w = 2000, h = 2000;
        const rgba = new Uint8ClampedArray(w * h * 4).fill(255);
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
        let paths = 0;
        const t = ms(() => {
            paths = traceRgba(rgba, w, h, { threshold: null, invert: false, speckle: 2, smoothing: 1, optimize: 0.2 }).paths.length;
        });
        console.log('2000x2000 trace: ' + paths + ' paths in ' + t.toFixed(0) + ' ms');
        expect(paths).toBeGreaterThanOrEqual(400);
        expect(t).toBeLessThan(3000);
    });
});
