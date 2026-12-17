// Auto snap to the X and Y axes while drawing (owner 2026-12-17).

import { describe, expect, test } from 'vitest';
import { Drawing } from '../../src/core/drawing';
import { AXIS_X, AXIS_Y, type Pt } from '../../src/core/types';
import { snap, type SnapMode, type SnapResult } from '../../src/snap/snap';

const at = (d: Drawing, cursor: Pt, o: { mode?: SnapMode; base?: Pt; origin?: boolean; grid?: number } = {}): SnapResult =>
    snap({ drawing: d, cursor, mode: o.mode ?? 'auto', radius: 1, gridSpacing: o.grid ?? 10, base: o.base ?? null,
        snappable: () => true, origin: o.origin ?? true });

describe('snap to the axes', () => {
    test('near an axis the point goes on it', () => {
        const d = new Drawing();
        expect(at(d, { x: 13.3, y: 0.6 })).toEqual({ p: { x: 13.3, y: 0 }, type: 'on', entity: AXIS_X });
        expect(at(d, { x: -0.5, y: 1234.5 })).toEqual({ p: { x: 0, y: 1234.5 }, type: 'on', entity: AXIS_Y });
        expect(at(d, { x: 13.3, y: 1.5 }).type).toBe('free');
        expect(at(d, { x: 13.3, y: 0.6 }, { mode: 'on' }).p).toEqual({ x: 13.3, y: 0 });
    });

    test('the foot of a perpendicular on an axis, however far the start is along it', () => {
        const d = new Drawing();
        const r = at(d, { x: 13.9, y: 0.4 }, { base: { x: 13.3, y: 25 } });
        expect(r.type).toBe('perpendicular');
        expect(r.p.x).toBeCloseTo(13.3, 9);
        expect(r.p.y).toBeCloseTo(0, 9);
        expect(at(d, { x: 0.3, y: 7.5 }, { base: { x: 5000, y: 7.2 } })).toMatchObject({ type: 'perpendicular', entity: AXIS_Y });
        // A line that starts on the axis does not snap to its own start.
        expect(at(d, { x: 13.9, y: 0.1 }, { base: { x: 13.3, y: 0 } }).type).toBe('on');
    });

    test('where an object crosses an axis is an intersection', () => {
        const d = new Drawing();
        d.transact('x', (tx) => tx.addEntity({ type: 'line', p1: tx.addPoint(3, -10), p2: tx.addPoint(7, 14) }));
        const r = at(d, { x: 4.9, y: 0.4 });
        expect(r.type).toBe('intersection');
        expect(r.p.x).toBeCloseTo(3 + 4 * 10 / 24, 9);
        expect(r.p.y).toBeCloseTo(0, 9);
    });

    test('the origin and the grid points of an axis come first; an axis has no middle or end', () => {
        const d = new Drawing();
        expect(at(d, { x: 0.4, y: 0.3 }).type).toBe('origin');
        expect(at(d, { x: 20.5, y: 0.4 })).toEqual({ p: { x: 20, y: 0 }, type: 'grid', entity: null });
        expect(at(d, { x: 13.3, y: 0.2 }, { mode: 'middle' }).type).toBe('free');
    });

    test('axes switched off: nothing to snap to', () => {
        expect(at(new Drawing(), { x: 13.3, y: 0.6 }, { origin: false }).type).toBe('free');
    });
});
