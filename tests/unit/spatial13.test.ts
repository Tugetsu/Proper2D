// Phase 13 spatial index (SPEC 17): candidates for hit tests, box selection and snapping
// come from a grid kept up to date incrementally. After any mix of edits, undo, redo and
// rolled-back transactions it must give the same items as a scan of all of them.

import { describe, expect, it } from 'vitest';
import { Drawing } from '../../src/core/drawing';
import { entityShape } from '../../src/core/entities';
import { shapeBox, type Box } from '../../src/core/geom';
import { drawingIndex } from '../../src/core/spatial';
import type { Id } from '../../src/core/types';
import { addArc, addCircle, addLine, addPolyline } from '../../src/tools/create';

let seed = 11;
const rnd = (): number => {
    seed = (seed * 16807) % 2147483647;
    return seed / 2147483647;
};

const touches = (a: Box, b: Box): boolean => a.minX <= b.maxX && a.maxX >= b.minX && a.minY <= b.maxY && a.maxY >= b.minY;

function brute(d: Drawing, kind: 'entities' | 'elements', b: Box): Id[] {
    const out: Id[] = [];
    for (const e of kind === 'entities' ? d.entities() : d.elements()) {
        if (e.type === 'text' || e.type === 'partRef' || touches(shapeBox(entityShape(d, e)), b)) out.push(e.id);
    }
    return out;
}

function check(d: Drawing): void {
    for (let i = 0; i < 25; i++) {
        const x = rnd() * 400 - 50, y = rnd() * 400 - 50, w = rnd() * (i % 5 === 0 ? 300 : 20);
        const b = { minX: x, minY: y, maxX: x + w, maxY: y + w };
        for (const kind of ['entities', 'elements'] as const) expect(drawingIndex(d, kind).query(b)).toEqual(brute(d, kind, b));
    }
}

describe('spatial index', () => {
    it('matches a full scan after edits, deletes, polyline changes, undo, redo and rollbacks', () => {
        const d = new Drawing();
        d.transact('Make', (tx) => {
            for (let i = 0; i < 300; i++) {
                const x = rnd() * 300, y = rnd() * 300;
                const k = i % 4;
                if (k === 0) addLine(tx, { x, y }, { x: x + rnd() * 30, y: y + rnd() * 30 });
                else if (k === 1) addCircle(tx, { x, y }, 1 + rnd() * 10);
                else if (k === 2) addArc(tx, { x, y }, 2 + rnd() * 10, rnd() * 6, rnd() * 6);
                else addPolyline(tx, [{ x, y }, { x: x + 10, y }, { x: x + 10, y: y + 10 }], [0, 0.5, 0], true);
            }
            // A huge line (always a candidate) far outside.
            addLine(tx, { x: -1e7, y: 0 }, { x: 1e7, y: 1 });
        });
        check(d);
        for (let round = 0; round < 40; round++) {
            const pts = [...d.points.keys()];
            const ids = [...d.entityIds()];
            const op = round % 6;
            if (op === 0) {
                d.transact('Move', (tx) => {
                    for (let j = 0; j < 5; j++) {
                        const p = pts[Math.floor(rnd() * pts.length)] ?? 0;
                        const q = d.point(p);
                        if (q) tx.movePoint(p, q.x + rnd() * 50 - 25, q.y + rnd() * 50 - 25);
                    }
                });
            } else if (op === 1) {
                d.transact('Delete', (tx) => { tx.removeEntities([ids[Math.floor(rnd() * ids.length)] ?? 0]); });
            } else if (op === 2) {
                d.transact('Add', (tx) => { addLine(tx, { x: rnd() * 300, y: rnd() * 300 }, { x: rnd() * 300, y: rnd() * 300 }); });
            } else if (op === 3) {
                const pl = [...d.entities()].find((e) => e.type === 'polyline');
                if (pl?.type === 'polyline') {
                    d.transact('Straighten', (tx) => { tx.updateEntity(pl.id, { segs: pl.segs.map(() => ({ k: 'line' as const })) }); });
                }
            } else if (op === 4) {
                d.undo();
            } else {
                expect(() => d.transact('Fail', (tx) => {
                    const p = pts[0] ?? 0;
                    tx.movePoint(p, 1000, 1000);
                    throw new Error('rolled back');
                })).toThrow('rolled back');
                d.redo();
            }
            check(d);
        }
    });
});
