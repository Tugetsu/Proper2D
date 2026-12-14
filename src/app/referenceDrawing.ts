// Reference drawing for the performance budgets (SPEC 17, Phase 13; tests/perf and the
// e2e frame rate test through the test hook), built the same way every time: a sheet of 20 000 segments in rows of plates (a closed polyline outline with
// line and arc segments, two holes and a slot of lines and arcs) on four layers.

import { Drawing } from '../core/drawing';
import { addPolyline } from '../tools/create';

export const REF_SEGMENTS = 20000;

// Segments as the hit test and the solver see them: a line, arc or circle is one, a
// polyline one per segment.
export function referenceDrawing(segments = REF_SEGMENTS): Drawing {
    const d = new Drawing();
    let n = 0;
    d.transact('Reference', (tx) => {
        const layers = [d.settings.currentLayer];
        for (let i = 1; i < 4; i++) {
            const base = d.layer(d.settings.currentLayer);
            if (!base) throw new Error('No layer');
            const { id: _id, ...rest } = base;
            layers.push(tx.addLayer({ ...rest, name: 'L' + i }));
        }
        for (let k = 0; n < segments; k++) {
            const ox = (k % 50) * 60, oy = Math.floor(k / 50) * 60;
            const layer = layers[k % layers.length] ?? 0;
            tx.setSettings({ currentLayer: layer });
            const outline = [[0, 0], [40, 0], [50, 10], [50, 40], [10, 40], [0, 30]].map(([x = 0, y = 0]) => ({ x: ox + x, y: oy + y }));
            addPolyline(tx, outline, [0, 0.3, 0, 0, -0.3, 0], true);
            n += 6;
            for (const [cx = 0, cy = 0] of [[12, 12], [38, 28]]) {
                tx.addEntity({ type: 'circle', c: tx.addPoint(ox + cx, oy + cy), r: 3, layer });
                n++;
            }
            const a = tx.addPoint(ox + 15, oy + 25), b = tx.addPoint(ox + 30, oy + 25);
            const c = tx.addPoint(ox + 30, oy + 31), e = tx.addPoint(ox + 15, oy + 31);
            tx.addEntity({ type: 'line', p1: a, p2: b, layer });
            tx.addEntity({ type: 'line', p1: c, p2: e, layer });
            tx.addEntity({ type: 'arc', c: tx.addPoint(ox + 30, oy + 28), s: b, e: c, layer });
            tx.addEntity({ type: 'arc', c: tx.addPoint(ox + 15, oy + 28), s: e, e: a, layer });
            n += 4;
        }
        tx.setSettings({ currentLayer: layers[0] ?? 0 });
    });
    return d;
}
