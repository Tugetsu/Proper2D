// Performance budget (SPEC 17, Phase 13): hover on 20 000 segments under 5 ms. Run alone with `npm run test:perf`
// (one file at a time, each in a fresh worker, nothing else on the CPU).

import { describe, expect, it } from 'vitest';
import { Editor } from '../../src/app/editor';
import type { Drawing } from '../../src/core/drawing';
import { REF_SEGMENTS, referenceDrawing } from './reference';
import { ms, p95, report } from './timing';

// Segments of a drawing as the hit test sees them.
function segments(d: Drawing): number {
    let n = 0;
    for (const e of d.entities()) n += e.type === 'polyline' ? e.segs.length : 1;
    return n;
}

describe('SPEC 17 budgets', () => {
    it('20k segments: hover (hit test and snap) under 5 ms, also right after an edit', () => {
        const d = referenceDrawing();
        expect(segments(d)).toBeGreaterThanOrEqual(REF_SEGMENTS);
        const ed = new Editor();
        ed.setDrawing(d, 'reference.p2d');
        ed.view.setSize(1600, 1000);
        ed.zoomExtents();
        ed.view.scale *= 8; // A few parts across the screen, as when working
        // Deterministic cursor walk over the sheet.
        let seed = 7;
        const rnd = (): number => {
            seed = (seed * 16807) % 2147483647;
            return seed / 2147483647;
        };
        ed.entityAt({ x: 0, y: 0 }); // Builds the index once
        const hit: number[] = [], hover: number[] = [], afterEdit: number[] = [];
        for (let i = 0; i < 300; i++) {
            const w = { x: rnd() * 3000, y: rnd() * 1500 };
            hit.push(ms(() => { ed.entityAt(w); }));
            ed.view.cx = w.x;
            ed.view.cy = w.y;
            hover.push(ms(() => { ed.pointerMove(800 + rnd() * 20, 500 + rnd() * 20); }));
        }
        // An edit (a moved point, as in a drag) and the next hover.
        const pts = [...d.points.keys()];
        for (let i = 0; i < 50; i++) {
            const p = pts[Math.floor(rnd() * pts.length)] ?? 0;
            const q = d.point(p);
            d.transact('Move', (tx) => { tx.movePoint(p, (q?.x ?? 0) + 0.5, q?.y ?? 0); });
            afterEdit.push(ms(() => { ed.pointerMove(800 + rnd() * 20, 500 + rnd() * 20); }));
        }
        report('hit test', hit);
        report('hover', hover);
        report('hover after an edit', afterEdit);
        expect(p95(hit)).toBeLessThan(5);
        expect(p95(hover)).toBeLessThan(5);
        expect(p95(afterEdit)).toBeLessThan(5);
    });

});
