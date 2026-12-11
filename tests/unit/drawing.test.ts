import { describe, expect, it } from 'vitest';
import { Drawing, UNDO_LIMIT } from '../../src/core/drawing';
import type { LineEnt } from '../../src/core/types';

function addLine(d: Drawing, x1: number, y1: number, x2: number, y2: number): number {
    return d.transact('Line', (tx) => tx.addEntity({ type: 'line', p1: tx.addPoint(x1, y1), p2: tx.addPoint(x2, y2) }));
}

describe('Drawing basics', () => {
    it('new drawing has layer 0 as current layer and is clean', () => {
        const d = new Drawing();
        expect(d.layer0().name).toBe('0');
        expect(d.settings.currentLayer).toBe(d.layer0().id);
        expect(d.dirty).toBe(false);
        expect(d.entityCount).toBe(0);
    });

    it('entities get ByLayer attributes and the current layer', () => {
        const d = new Drawing();
        const id = addLine(d, 0, 0, 10, 0);
        const e = d.entity(id);
        expect(e).toMatchObject({ type: 'line', layer: d.layer0().id, color: 'bylayer', linetype: 'bylayer',
            lineweight: 'bylayer', construction: false, locked: false });
    });

    it('ids are unique and never reused, also after undo', () => {
        const d = new Drawing();
        const a = addLine(d, 0, 0, 1, 0);
        d.undo();
        const b = addLine(d, 0, 0, 1, 0);
        expect(b).toBeGreaterThan(a);
    });
});

describe('transactions and undo', () => {
    it('undo/redo restores before and after state', () => {
        const d = new Drawing();
        const id = addLine(d, 0, 0, 10, 0);
        const p2 = (d.entity(id) as LineEnt).p2;
        d.transact('Move', (tx) => { tx.movePoint(p2, 20, 5); });
        expect(d.point(p2)).toMatchObject({ x: 20, y: 5 });
        d.undo();
        expect(d.point(p2)).toMatchObject({ x: 10, y: 0 });
        d.undo();
        expect(d.entityCount).toBe(0);
        expect(d.points.size).toBe(0);
        d.redo();
        d.redo();
        expect(d.point(p2)).toMatchObject({ x: 20, y: 5 });
        expect(d.canRedo).toBe(false);
    });

    it('a throwing transaction is rolled back and leaves no history', () => {
        const d = new Drawing();
        addLine(d, 0, 0, 10, 0);
        expect(() => { d.transact('Bad', (tx) => {
            tx.addPoint(5, 5);
            tx.addEntity({ type: 'line', p1: 9999, p2: 9998 }); // Integrity check fails at the end
        }); }).toThrow('point 9999 missing');
        expect(d.points.size).toBe(2);
        expect(d.entityCount).toBe(1);
        expect(d.undoDepth).toBe(1);
    });

    it('a transaction without changes is not recorded', () => {
        const d = new Drawing();
        d.transact('Nothing', () => undefined);
        expect(d.canUndo).toBe(false);
        expect(d.dirty).toBe(false);
    });

    it('new change after undo clears redo', () => {
        const d = new Drawing();
        addLine(d, 0, 0, 1, 0);
        d.undo();
        addLine(d, 0, 0, 2, 0);
        expect(d.canRedo).toBe(false);
    });

    it('removing entities drops unused points and restores draw order on undo', () => {
        const d = new Drawing();
        const a = addLine(d, 0, 0, 1, 0);
        const b = addLine(d, 0, 1, 1, 1);
        const c = addLine(d, 0, 2, 1, 2);
        d.transact('Delete', (tx) => { tx.removeEntities([b]); });
        expect(d.entityIds()).toEqual([a, c]);
        expect(d.points.size).toBe(4);
        d.undo();
        expect(d.entityIds()).toEqual([a, b, c]);
        expect(d.points.size).toBe(6);
    });

    it(`keeps at most ${UNDO_LIMIT} undo steps`, () => {
        const d = new Drawing();
        for (let i = 0; i < UNDO_LIMIT + 20; i++) addLine(d, i, 0, i, 1);
        expect(d.undoDepth).toBe(UNDO_LIMIT);
        let n = 0;
        while (d.undo()) n++;
        expect(n).toBe(UNDO_LIMIT);
        expect(d.entityCount).toBe(20); // The 20 oldest steps can no longer be undone
    });

    it('nested transactions are refused', () => {
        const d = new Drawing();
        expect(() => { d.transact('a', () => { d.transact('b', () => undefined); }); }).toThrow('Nested');
    });

    it('changes outside a transaction are refused', () => {
        const d = new Drawing();
        let leaked: Parameters<Parameters<Drawing['transact']>[1]>[0] | null = null;
        d.transact('x', (tx) => { leaked = tx; });
        expect(() => (leaked as unknown as { addPoint: (x: number, y: number) => number }).addPoint(1, 1))
            .toThrow('outside a transaction');
    });
});

describe('unsaved-changes tracking', () => {
    it('dirty follows the saved state through undo/redo', () => {
        const d = new Drawing();
        addLine(d, 0, 0, 1, 0);
        expect(d.dirty).toBe(true);
        d.markSaved();
        expect(d.dirty).toBe(false);
        addLine(d, 0, 0, 2, 0);
        expect(d.dirty).toBe(true);
        d.undo();
        expect(d.dirty).toBe(false);
        d.undo();
        expect(d.dirty).toBe(true);
        d.redo();
        expect(d.dirty).toBe(false);
    });

    it('state saved on a discarded redo branch stays dirty', () => {
        const d = new Drawing();
        addLine(d, 0, 0, 1, 0);
        d.markSaved();
        d.undo();
        addLine(d, 0, 0, 3, 0);
        expect(d.dirty).toBe(true);
    });

    it('change listeners get commit/undo/redo', () => {
        const d = new Drawing();
        const seen: string[] = [];
        d.onChange((k, label) => seen.push(k + ':' + label));
        addLine(d, 0, 0, 1, 0);
        d.undo();
        d.redo();
        expect(seen).toEqual(['commit:Line', 'undo:Line', 'redo:Line']);
    });
});

describe('layers', () => {
    it('layer 0 cannot be deleted or renamed; names are unique', () => {
        const d = new Drawing();
        const l0 = d.layer0().id;
        expect(() => { d.transact('x', (tx) => { tx.removeLayer(l0); }); }).toThrow('cannot be deleted');
        expect(() => { d.transact('x', (tx) => { tx.updateLayer(l0, { name: 'zero' }); }); }).toThrow('cannot be renamed');
        const base = { ...d.layer0(), name: 'cut' } as Record<string, unknown>;
        delete base['id'];
        d.transact('Add', (tx) => tx.addLayer(base as never));
        expect(() => d.transact('Add', (tx) => tx.addLayer(base as never))).toThrow('Duplicate layer name');
    });

    it('a layer with entities cannot be removed; removing the current layer switches to 0', () => {
        const d = new Drawing();
        const l = d.transact('Add', (tx) => tx.addLayer({ ...d.layer0(), name: 'cut' }));
        d.transact('Cur', (tx) => { tx.setSettings({ currentLayer: l }); });
        addLine(d, 0, 0, 1, 0);
        expect(() => { d.transact('Del', (tx) => { tx.removeLayer(l); }); }).toThrow('layer ' + l + ' missing');
        d.transact('Del all', (tx) => {
            tx.removeEntities([...d.entityIds()]);
            tx.removeLayer(l);
        });
        expect(d.settings.currentLayer).toBe(d.layer0().id);
        d.undo();
        expect(d.settings.currentLayer).toBe(l);
        expect(d.entityCount).toBe(1);
    });
});
