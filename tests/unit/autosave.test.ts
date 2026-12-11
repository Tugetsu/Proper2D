import { describe, expect, it } from 'vitest';
import { Autosaver, MemoryStore } from '../../src/app/autosave';
import { Drawing } from '../../src/core/drawing';
import { parseP2d } from '../../src/io/p2d/reader';
import { addLine } from '../../src/tools/create';

describe('autosave', () => {
    it('writes a dirty drawing once per change, clears when saved', async () => {
        const store = new MemoryStore();
        let d = new Drawing();
        const a = new Autosaver(store, () => ({ drawing: d, name: 'part.p2d' }), () => 1234);
        expect(await a.tick()).toBe(false); // Clean
        expect(store.rec).toBeNull();
        d.transact('Line', (tx) => { addLine(tx, { x: 0, y: 0 }, { x: 10, y: 0 }); });
        expect(await a.tick()).toBe(true);
        expect(store.rec?.name).toBe('part.p2d');
        expect(store.rec?.time).toBe(1234);
        expect(await a.tick()).toBe(false); // Unchanged
        const rec = parseP2d(store.rec?.text ?? '');
        expect(rec.entityCount).toBe(1);
        d.undo();
        expect(await a.tick()).toBe(false); // Undo back to the clean state clears
        expect(store.rec).toBeNull();
        d.redo();
        expect(await a.tick()).toBe(true);
        d.markSaved();
        await a.tick();
        expect(store.rec).toBeNull();
        d = new Drawing();
        d.transact('Line', (tx) => { addLine(tx, { x: 0, y: 0 }, { x: 1, y: 0 }); });
        await a.tick();
        await a.discard();
        expect(store.rec).toBeNull();
    });

    it('runs on an interval', async () => {
        const store = new MemoryStore();
        const d = new Drawing();
        d.transact('Line', (tx) => { addLine(tx, { x: 0, y: 0 }, { x: 10, y: 0 }); });
        const a = new Autosaver(store, () => ({ drawing: d, name: 'x' }));
        a.start(10);
        await new Promise((r) => setTimeout(r, 50));
        a.stop();
        expect(store.rec).not.toBeNull();
    });
});
