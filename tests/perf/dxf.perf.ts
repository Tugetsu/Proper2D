// Performance budget (SPEC 17, Phase 13): DXF import of a 5 MB file under 3 s. Run alone with `npm run test:perf`
// (one file at a time, each in a fresh worker, nothing else on the CPU).

import { describe, expect, it } from 'vitest';
import { Editor } from '../../src/app/editor';
import { importDxf, parseDxf } from '../../src/io/dxf/reader';
import { writeDxf } from '../../src/io/dxf/writer';
import { REF_SEGMENTS, referenceDrawing } from './reference';
import { ms } from './timing';

describe('SPEC 17 budgets', () => {
    it('DXF import of a 5 MB file: under 3 s', () => {
        let d = referenceDrawing();
        let text = writeDxf(d).text;
        // Enough parts for 5 MB.
        if (text.length < 5e6) {
            d = referenceDrawing(Math.ceil(REF_SEGMENTS * 5.2e6 / text.length));
            text = writeDxf(d).text;
        }
        expect(text.length).toBeGreaterThanOrEqual(5e6);
        const times: number[] = [];
        for (let k = 0; k < 2; k++) {
            const t = ms(() => {
                const data = parseDxf(text);
                const into = new Editor().drawing;
                const { ids } = importDxf(into, data, data.unitMm ?? 1);
                expect(ids.length).toBeGreaterThan(d.entityCount / 2);
            });
            times.push(t);
        }
        console.log('DXF import of ' + (text.length / 1e6).toFixed(1) + ' MB: ' + times.map((t) => t.toFixed(0)).join(', ') + ' ms');
        expect(Math.min(...times)).toBeLessThan(3000);
    });

});
