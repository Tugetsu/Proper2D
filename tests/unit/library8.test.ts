// Phase 8 library: part files (metadata, nested parts, hash), library stores and the
// manager (categories, search, insert with source tracking, "library version newer",
// update from library, export), zip import / export (also a zip made by Python).

import { readFileSync } from 'node:fs';
import { beforeAll, describe, expect, it } from 'vitest';
import { Drawing } from '../../src/core/drawing';
import { addInstance, contentFromSelection, instanceItems, instancesOf, setPartSolver } from '../../src/core/parts';
import type { Id } from '../../src/core/types';
import { LibraryManager, MemoryLibrary, defaultPartPath, entryName, libPath, libraryToZip, zipToLibrary } from '../../src/app/library';
import { partFileText, readPartFile, textHash } from '../../src/io/p2d/partFile';
import { crc32, readZip, writeZip } from '../../src/io/zip';
import { Editor } from '../../src/app/editor';
import { entryKey, LibraryCommands } from '../../src/app/libCmds';
import type { Platform } from '../../src/app/platform';
import { apply } from '../../src/core/transform';
import { instanceMatrix } from '../../src/core/parts';
import { partThumb } from '../../src/render/thumb';
import { loadPlaneGcs } from '../../src/solver/planegcs';
import { partSolver } from '../../src/solver/partSolve';
import { Solver } from '../../src/solver/system';

beforeAll(async () => { setPartSolver(partSolver(new Solver(await loadPlaneGcs()))); });

// Drawing with part Hole (circle, d exposed) and part Pair (two Hole instances).
function shop(): { d: Drawing; hole: Id; pair: Id } {
    const d = new Drawing();
    let hole = 0, pair = 0;
    d.transact('Setup', (tx) => {
        tx.setParams([{ name: 'd', expr: '3.2' }]);
        const c = tx.addPoint(0, 0);
        tx.addConstraint({ type: 'fix', p: c });
        const circle = tx.addEntity({ type: 'circle', c, r: 1.6 });
        tx.addConstraint({ type: 'dia', e: circle, expr: 'd', driving: true, label: [2, 2] });
        hole = tx.addPart({ name: 'Hole', description: 'Round hole', category: 'Holes/Round', tags: ['m3'], exposed: ['d'],
            content: contentFromSelection(tx.drawing, [circle], { x: 0, y: 0 }).content, source: null });
        tx.removeEntities([circle]);
        tx.setParams([]);
        const a = addInstance(tx, hole, { x: 0, y: 0 });
        const b = addInstance(tx, hole, { x: 10, y: 0 });
        pair = tx.addPart({ name: 'Pair', description: 'Two holes', category: 'Holes', tags: ['pattern'], exposed: [],
            content: contentFromSelection(tx.drawing, [a, b], { x: 0, y: 0 }).content, source: null });
        tx.removeEntities([a, b]);
    });
    return { d, hole, pair };
}

const radii = (d: Drawing): number[] => [...d.entities()].flatMap((e) => (e.type === 'partRef' ? instanceItems(d, e) : []))
    .map((it) => (it.shape.k === 'circle' ? Number(it.shape.r.toFixed(6)) : NaN));

describe('part files', () => {
    it('carry the metadata and the nested parts; read back as the same part', () => {
        const { d, pair } = shop();
        const text = partFileText(d, pair);
        const f = readPartFile(text, 'x/Pair.p2d');
        expect(f.meta).toEqual({ name: 'Pair', description: 'Two holes', category: 'Holes', tags: ['pattern'], exposed: [] });
        expect(f.drawing.parts().map((p) => p.name)).toEqual(['Hole']);
        expect([...f.drawing.entities()].map((e) => e.type)).toEqual(['partRef', 'partRef']);
        // A plain drawing reads as a part named after its file.
        expect(readPartFile(partFileText(d, pair).replace(/"part": \{[^\n]*\n/, ''), 'C:\\lib\\Bracket.p2d').meta.name)
            .toBe('Bracket');
        expect(textHash(text)).toMatch(/^[0-9a-f]{16}$/);
        expect(textHash(text)).not.toBe(textHash(text + ' '));
        expect(textHash('')).toBe('cbf29ce484222325'); // FNV-1a 64 offset basis
    });

    it('library paths are relative and clean', () => {
        expect(libPath('Holes\\Round/M3.p2d')).toBe('Holes/Round/M3.p2d');
        for (const bad of ['../x.p2d', '/abs.p2d', 'a//b.p2d', 'C:/x.p2d', 'a/./b.p2d', 'a/b?.p2d']) {
            expect(() => libPath(bad), bad).toThrow(/Bad library path/);
        }
        expect(defaultPartPath({ name: 'M3', category: ' Holes / Round ' } as never)).toBe('Holes/Round/M3.p2d');
    });
});

describe('library manager', () => {
    async function libWithParts(): Promise<{ lib: MemoryLibrary; m: LibraryManager; shopD: Drawing; hole: Id; pair: Id }> {
        const { d, hole, pair } = shop();
        const lib = new MemoryLibrary('Shop');
        const m = new LibraryManager();
        m.stores = [lib];
        const src = await m.exportPart(d, pair, lib, defaultPartPath(d.part(pair) as never));
        expect(src).toEqual({ library: 'Shop', path: 'Holes/Pair.p2d', hash: textHash(lib.files.get('Holes/Pair.p2d') ?? '') });
        await m.exportPart(d, hole, lib, defaultPartPath(d.part(hole) as never));
        await lib.write('Broken.p2d', '{ nope');
        await m.refresh();
        return { lib, m, shopD: d, hole, pair };
    }

    it('lists entries with categories, searches, reports broken files', async () => {
        const { m } = await libWithParts();
        expect(m.entries.map((e) => e.path)).toEqual(['Broken.p2d', 'Holes/Pair.p2d', 'Holes/Round/Hole.p2d']);
        expect(m.categories('memory:Shop')).toEqual(['Holes', 'Holes/Round']);
        expect(m.search('', 'Holes').map(entryName)).toEqual(['Pair', 'Hole']);
        expect(m.search('', 'Holes/Round').map(entryName)).toEqual(['Hole']);
        expect(m.search('m3').map(entryName)).toEqual(['Hole']);
        expect(m.search('two holes').map(entryName)).toEqual(['Pair']);
        expect(m.entries[0]?.error).toMatch(/JSON/);
    });

    it('inserts with source and hash; flags a newer library version; updates all instances', async () => {
        const { lib, m } = await libWithParts();
        const d = new Drawing();
        const entry = m.entries.find((e) => e.path === 'Holes/Pair.p2d');
        if (!entry) throw new Error('no entry');
        let pid = 0;
        d.transact('Insert', (tx) => {
            pid = m.insertPart(tx, entry);
            addInstance(tx, pid, { x: 0, y: 0 });
            addInstance(tx, pid, { x: 0, y: 50 });
        });
        expect(d.parts().map((p) => p.name)).toEqual(['Hole', 'Pair']); // Nested part came along
        expect(d.part(pid)?.source).toEqual({ library: 'Shop', path: 'Holes/Pair.p2d', hash: entry.hash });
        // The same version again reuses the part.
        d.transact('Again', (tx) => { expect(m.insertPart(tx, entry)).toBe(pid); });
        expect(m.isNewer(d.part(pid) as never)).toBe(false);
        expect(radii(d)).toEqual([1.6, 1.6, 1.6, 1.6]);
        // The library file changes: the hole of Pair gets d = 5 by default.
        const other = shop();
        other.d.transact('Bigger', (tx) => {
            const h = other.d.part(other.hole);
            const c = structuredClone(h?.content);
            if (!c) throw new Error('no part');
            // Stored content is solved for the defaults: the circle changes with d.
            c.entities = c.entities.map((e) => (e.type === 'circle' ? { ...e, r: 2.5 } : e));
            tx.updatePart(other.hole, { content: { ...c, params: [{ name: 'd', expr: '5' }] } });
        });
        await m.exportPart(other.d, other.pair, lib, 'Holes/Pair.p2d');
        expect(m.isNewer(d.part(pid) as never)).toBe(true);
        d.transact('Update from library', (tx) => { m.updatePart(tx, pid); });
        expect(m.isNewer(d.part(pid) as never)).toBe(false);
        expect(instancesOf(d, pid)).toHaveLength(2);
        expect(radii(d)).toEqual([2.5, 2.5, 2.5, 2.5]); // Content was solved for d = 5 when written
        d.undo();
        expect(radii(d)).toEqual([1.6, 1.6, 1.6, 1.6]);
    });
});

describe('zip', () => {
    it('crc32 of a known string', () => {
        expect(crc32(new TextEncoder().encode('123456789')).toString(16)).toBe('cbf43926');
    });

    it('round trip: library to zip and back (deflated and stored entries)', async () => {
        const { d, hole, pair } = shop();
        const lib = new MemoryLibrary('A');
        const m = new LibraryManager();
        await m.exportPart(d, pair, lib, 'Holes/Pair.p2d');
        await m.exportPart(d, hole, lib, 'Holes/Round/Hole.p2d');
        const zip = await libraryToZip(lib);
        const entries = await readZip(zip);
        expect(entries.map((e) => e.name)).toEqual(['Holes/Pair.p2d', 'Holes/Round/Hole.p2d']);
        const back = new MemoryLibrary('B');
        const r = await zipToLibrary(zip, back);
        expect(r).toEqual({ written: ['Holes/Pair.p2d', 'Holes/Round/Hole.p2d'], skipped: [] });
        expect(back.files).toEqual(lib.files);
        // Tiny entries are stored, not deflated.
        const small = await writeZip([{ name: 'a.txt', data: new Uint8Array([65]) }]);
        expect(new DataView(small.buffer).getUint16(8, true)).toBe(0);
        expect((await readZip(small))[0]?.data).toEqual(new Uint8Array([65]));
    });

    it('reads a zip written by Python zipfile; skips files that are not part files', async () => {
        const bytes = new Uint8Array(readFileSync('tests/fixtures/lib8.zip'));
        const entries = await readZip(bytes);
        expect(entries.map((e) => e.name)).toEqual(['Holes/Round/ring.txt', 'readme.txt']);
        expect(new TextDecoder().decode(entries[0]?.data)).toBe('ring '.repeat(200));
        expect(new TextDecoder().decode(entries[1]?.data)).toBe('Stored entry');
        const bad = await writeZip([{ name: 'x/Bad.p2d', data: new TextEncoder().encode('{}') }]);
        const r = await zipToLibrary(bad, new MemoryLibrary());
        expect(r.written).toEqual([]);
        expect(r.skipped[0]).toMatch(/^x\/Bad.p2d: /);
        await expect(readZip(new Uint8Array(10))).rejects.toThrow(/Not a zip/);
        const broken = bad.slice();
        broken[40] = (broken[40] ?? 0) ^ 0xff; // Inside the stored data
        await expect(readZip(broken)).rejects.toThrow(/checksum/);
    });
});

describe('library commands in the editor', () => {
    async function setup(): Promise<{ ed: Editor; lc: LibraryCommands; lib: MemoryLibrary }> {
        const ed = new Editor();
        ed.setSolver(new Solver(await loadPlaneGcs()));
        ed.view.setSize(1000, 800);
        ed.view.scale = 1;
        ed.view.cx = 0;
        ed.view.cy = 0;
        const lib = new MemoryLibrary('Shop');
        const platform = { libraries: () => Promise.resolve([lib]) } as unknown as Platform;
        const lc = new LibraryCommands(ed, platform);
        lc.register((id, label, run) => { ed.commands.set(id, { id, label, run }); });
        const { d, hole, pair } = shop();
        const m = new LibraryManager();
        await m.exportPart(d, pair, lib, 'Holes/Pair.p2d');
        await m.exportPart(d, hole, lib, 'Holes/Round/Hole.p2d');
        await lc.init();
        return { ed, lc, lib };
    }
    const key = (lc: LibraryCommands, path: string): string => {
        const e = lc.manager.entries.find((x) => x.path === path);
        if (!e) throw new Error('no entry ' + path);
        return entryKey(e);
    };

    it('inserting an entry adds the part and the instance in one undo step, with overrides', async () => {
        const { ed, lc } = await setup();
        const e = lc.entry(key(lc, 'Holes/Round/Hole.p2d'));
        if (!e) throw new Error('no entry');
        lc.insertEntry(e, { d: '8', nope: '1' });
        expect(ed.tool?.id).toBe('bi');
        const s = ed.view.toScreen({ x: 50, y: 0 });
        ed.pointerMove(s.x, s.y);
        expect(ed.tool?.preview()[0]).toMatchObject({ k: 'circle', r: 4 }); // Preview with the override
        ed.pointerDown(s.x, s.y, 0, { shift: false, ctrl: false, alt: false });
        ed.pointerUp(s.x, s.y, 0, { shift: false, ctrl: false, alt: false });
        const [inst] = [...ed.drawing.entities()];
        expect(inst?.type === 'partRef' && inst.overrides).toEqual({ d: '8' });
        expect(radii(ed.drawing)).toEqual([4]);
        expect(ed.drawing.parts()[0]?.source?.path).toBe('Holes/Round/Hole.p2d');
        ed.drawing.undo();
        expect(ed.drawing.parts()).toHaveLength(0);
        expect(ed.drawing.entityCount).toBe(0);
    });

    it('drop on the canvas places one instance at the drop point (library entry or drawing part)', async () => {
        const { ed, lc } = await setup();
        const s = ed.view.toScreen({ x: 100, y: 20 });
        const id = lc.dropAt(key(lc, 'Holes/Pair.p2d'), s);
        expect(id).not.toBeNull();
        const e = ed.drawing.entity(id ?? 0);
        expect(e?.type === 'partRef' && apply(instanceMatrix(ed.drawing, e), { x: 0, y: 0 })).toEqual({ x: 100, y: 20 });
        const pair = ed.drawing.parts().find((p) => p.name === 'Pair');
        expect(lc.dropAt('d:' + String(pair?.id), ed.view.toScreen({ x: 0, y: 0 }))).not.toBeNull();
        expect(instancesOf(ed.drawing, pair?.id ?? 0)).toHaveLength(2);
        expect(lc.dropAt('nope|x.p2d', s)).toBeNull();
    });

    it('newer flag is reported; keep acknowledges it; update replaces the part', async () => {
        const { ed, lc, lib } = await setup();
        lc.dropAt(key(lc, 'Holes/Round/Hole.p2d'), ed.view.toScreen({ x: 0, y: 0 }));
        const hole = ed.drawing.parts()[0];
        if (!hole) throw new Error('no part');
        // The file changes (a tag added).
        await lib.write('Holes/Round/Hole.p2d', (lib.files.get('Holes/Round/Hole.p2d') ?? '').replace('"tags": ["m3"]',
            '"tags": ["m3", "new"]'));
        await lc.refresh();
        expect(ed.messages.at(-1)?.text).toMatch(/Library version newer: "Hole"/);
        expect(lc.checkNewer()).toEqual(['Hole']);
        expect(lc.keep([hole.id])).toBe(true);
        expect(lc.checkNewer()).toEqual([]);
        ed.drawing.undo();
        expect(lc.update([hole.id])).toBe(true);
        expect(ed.drawing.part(hole.id)?.tags).toEqual(['m3', 'new']);
        expect(lc.checkNewer()).toEqual([]);
    });

    it('export records the source; import of a part file adds it without a source', async () => {
        const { ed, lc, lib } = await setup();
        const text = lib.files.get('Holes/Pair.p2d') ?? '';
        const pid = lc.importText(text, 'Pair.p2d');
        expect(ed.drawing.parts().map((p) => p.name)).toEqual(['Hole', 'Pair']);
        expect(ed.drawing.part(pid ?? 0)?.source).toBeNull();
        expect(await lc.exportPart(pid ?? 0, lib, 'Copies/Pair2.p2d')).toBe(true);
        expect(ed.drawing.part(pid ?? 0)?.source).toEqual({ library: 'Shop', path: 'Copies/Pair2.p2d',
            hash: textHash(lib.files.get('Copies/Pair2.p2d') ?? '') });
        expect(lc.manager.categories('memory:Shop')).toEqual(['Copies', 'Holes', 'Holes/Round']);
    });

    it('thumbnails are generated from the part geometry (cached per definition)', async () => {
        const { lc } = await setup();
        const e = lc.entry(key(lc, 'Holes/Pair.p2d'));
        const pv = e ? lc.manager.preview(e) : null;
        if (!pv) throw new Error('no preview');
        const t = partThumb(pv.holder, pv.part);
        expect(t?.d.match(/M/g)).toHaveLength(2); // Two circles
        expect(t?.viewBox.split(' ').map(Number)[2]).toBeCloseTo(13.2 * 1.12, 3); // 3.2 + 10 wide, 6 % margin
        expect(partThumb(pv.holder, pv.part)).toBe(t);
    });
});
