// Phase 17 file tabs: several drawings in one window, each with its own undo, view, selection,
// file and unsaved mark; New and Open make a tab (Open fills a tab nothing was done in, and shows
// a file that is open already); closing a tab or the program asks about unsaved changes, tab by
// tab; the recovery copy holds every unsaved tab; copy and paste between tabs bring constraints,
// parameters and layers along.

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Actions } from '../../src/app/actions';
import { Autosaver, MemoryStore, recoveredDrawings, recoveryFromJson } from '../../src/app/autosave';
import { Editor } from '../../src/app/editor';
import { Drawing } from '../../src/core/drawing';
import { writeP2d } from '../../src/io/p2d/writer';
import { answerDialog, currentDialog } from '../../src/ui/dialog';
import { FakeDesktop } from './fakeDesktop';

const tick = (): Promise<void> => new Promise((r) => { setTimeout(r, 0); });

function setup(store = new MemoryStore()): { ed: Editor; pf: FakeDesktop; act: Actions; store: MemoryStore; auto: Autosaver } {
    const ed = new Editor();
    ed.view.setSize(1000, 800);
    const pf = new FakeDesktop();
    let act: Actions | null = null;
    const auto = new Autosaver(store, () => (act ? act.tabs.all.map((t) => ({ drawing: t.drawing, name: t.fileName })) : []), () => 42);
    act = new Actions(ed, pf, auto, store);
    return { ed, pf, act, store, auto };
}

function drawLine(ed: Editor, y = 0): void {
    for (const l of ['li', '0,' + y, '10,' + y]) ed.submit(l);
    ed.escape();
    ed.escape();
}

function fileWith(n: number): string {
    const d = new Drawing();
    d.transact('x', (tx) => {
        for (let i = 0; i < n; i++) tx.addEntity({ type: 'line', p1: tx.addPoint(0, i), p2: tx.addPoint(10, i) });
    });
    return writeP2d(d);
}

// Wait for the unsaved-changes question (if any) and answer it; returns whether it was asked and about which file.
async function answer(button: 'save' | 'discard' | 'cancel'): Promise<string | null> {
    await tick();
    const dlg = currentDialog();
    if (dlg?.title !== 'Unsaved changes') return null;
    const text = dlg.text;
    answerDialog(button);
    await tick();
    return text;
}

describe('file tabs', () => {
    it('New makes a tab; each tab keeps its own drawing, undo, view, selection and unsaved mark', async () => {
        const { ed, act } = setup();
        drawLine(ed, 0);
        drawLine(ed, 20);
        const first = ed.drawing;
        ed.view.scale = 7;
        ed.view.cx = 123;
        ed.setSelection([...first.entityIds()].slice(0, 1));
        await act.newDrawing();
        expect(act.tabs.count).toBe(2);
        expect(act.tabs.index).toBe(1);
        expect(ed.drawing).not.toBe(first);
        expect(ed.drawing.entityCount).toBe(0);
        expect(ed.fileName).toBe('untitled-2.p2d');
        expect(ed.selection.size).toBe(0);
        drawLine(ed, 5);
        ed.drawing.undo(); // Undo in this tab only
        expect(ed.drawing.entityCount).toBe(0);
        expect(first.entityCount).toBe(2);
        expect(act.tabs.all.map((t) => act.tabs.dirty(t))).toEqual([true, false]);
        act.showTab(0);
        expect(ed.drawing).toBe(first);
        expect(ed.fileName).toBe('untitled.p2d');
        expect(ed.view.scale).toBe(7);
        expect(ed.view.cx).toBe(123);
        expect(ed.selection.size).toBe(1);
        expect(act.title()).toBe('*untitled.p2d - Proper2D');
        first.undo();
        expect(first.entityCount).toBe(1);
        // Next / previous wrap around
        ed.runCommand('nexttab');
        expect(act.tabs.index).toBe(1);
        ed.runCommand('nexttab');
        expect(act.tabs.index).toBe(0);
        ed.runCommand('prevtab');
        expect(act.tabs.index).toBe(1);
        expect(act.title()).toBe('untitled-2.p2d - Proper2D');
    });

    it('Open makes a tab, fills a tab nothing was done in, and shows a file that is open already', async () => {
        const { ed, pf, act } = setup();
        pf.files.set('C:/d/a.p2d', fileWith(2));
        pf.files.set('C:/d/b.p2d', fileWith(3));
        pf.nextOpen = 'C:/d/a.p2d';
        await act.open();
        expect(currentDialog()).toBeNull(); // Nothing asked
        expect(act.tabs.count).toBe(1); // The empty start tab took it
        expect(ed.fileName).toBe('a.p2d');
        drawLine(ed, 50);
        pf.nextOpen = 'C:/d/b.p2d';
        await act.open();
        expect(act.tabs.count).toBe(2);
        expect(ed.drawing.entityCount).toBe(3);
        expect(act.fileRef?.path).toBe('C:/d/b.p2d');
        // a.p2d again (another spelling of the path): its tab, with the unsaved line
        const ok = await act.openRef({ name: 'a.p2d', handle: null, path: 'c:\\d\\A.p2d' });
        expect(ok).toBe(true);
        expect(act.tabs.count).toBe(2);
        expect(act.tabs.index).toBe(0);
        expect(ed.drawing.entityCount).toBe(3);
        expect(ed.messages.at(-1)?.text).toMatch(/open already/);
        // Revert stays in the tab
        const p = act.revert();
        await tick();
        answerDialog('revert');
        await p;
        expect(act.tabs.count).toBe(2);
        expect(ed.drawing.entityCount).toBe(2);
    });

    it('Save and Save As write the shown tab to its own file', async () => {
        const { ed, pf, act } = setup();
        drawLine(ed);
        pf.nextSave = 'C:/d/one.p2d';
        await act.save(false);
        await act.newDrawing();
        drawLine(ed);
        drawLine(ed, 9);
        pf.nextSave = 'C:/d/two.p2d';
        await act.save(false);
        expect(act.tabs.all.map((t) => t.fileName)).toEqual(['one.p2d', 'two.p2d']);
        act.showTab(0);
        drawLine(ed, 30);
        await act.save(false); // In place
        expect((pf.files.get('C:/d/one.p2d') ?? '').match(/"line"/g)).toHaveLength(2);
        expect((pf.files.get('C:/d/two.p2d') ?? '').match(/"line"/g)).toHaveLength(2);
    });

    it('closing a tab asks only with unsaved changes, shows it while asking, and goes back to the shown one', async () => {
        const { ed, act } = setup();
        drawLine(ed); // Tab 0: unsaved
        await act.newDrawing(); // Tab 1: clean
        await act.newDrawing(); // Tab 2: shown
        const shown = ed.drawing;
        expect(await act.closeTab(1)).toBe(true); // Clean: no question
        expect(currentDialog()).toBeNull();
        expect(act.tabs.count).toBe(2);
        expect(ed.drawing).toBe(shown);
        let p = act.closeTab(0);
        expect(await answer('cancel')).toMatch(/untitled\.p2d/);
        expect(await p).toBe(false);
        expect(act.tabs.count).toBe(2);
        expect(act.tabs.index).toBe(0); // Shown to be asked about
        act.showTab(1);
        p = act.closeTab(0);
        expect(await answer('discard')).not.toBeNull();
        expect(await p).toBe(true);
        expect(act.tabs.count).toBe(1);
        expect(ed.drawing).toBe(shown);
        // The last tab leaves an empty drawing
        drawLine(ed);
        p = act.closeTab(0);
        await answer('discard');
        await p;
        expect(act.tabs.count).toBe(1);
        expect(ed.drawing.entityCount).toBe(0);
        expect(ed.fileName).toBe('untitled.p2d');
        expect(ed.drawing.dirty).toBe(false);
    });

    it('quitting asks about every unsaved tab in turn; Cancel stops it', async () => {
        const { ed, pf, act } = setup();
        drawLine(ed);
        await act.newDrawing();
        await act.newDrawing();
        drawLine(ed);
        act.showTab(1); // Clean tab shown
        let q = act.quit();
        expect(await answer('discard')).toMatch(/"untitled\.p2d"/);
        expect(await answer('cancel')).toMatch(/"untitled-3\.p2d"/);
        await q;
        expect(pf.quitCalled).toBe(false);
        expect(act.tabs.count).toBe(3);
        q = act.quit();
        expect(await answer('discard')).not.toBeNull();
        expect(await answer('discard')).not.toBeNull();
        await q;
        expect(pf.quitCalled).toBe(true);
    });

    it('the recovery copy holds every unsaved tab; saving one keeps the others; recovery opens each in a tab', async () => {
        const { ed, pf, act, store, auto } = setup();
        drawLine(ed);
        await act.newDrawing();
        await act.newDrawing();
        drawLine(ed);
        drawLine(ed, 7);
        expect(await auto.tick()).toBe(true);
        expect(store.rec && recoveredDrawings(store.rec).map((r) => r.name)).toEqual(['untitled.p2d', 'untitled-3.p2d']);
        expect(await auto.tick()).toBe(false); // Unchanged
        pf.nextSave = 'C:/d/s.p2d';
        await act.save(false); // Tab 3 saved: the record keeps tab 1
        expect(store.rec && recoveredDrawings(store.rec).map((r) => r.name)).toEqual(['untitled.p2d']);
        await act.newDrawing();
        drawLine(ed, 3);
        await auto.tick();
        const rec = store.rec;
        if (!rec) throw new Error('no record');
        // Start again with that record
        const s2 = setup(new MemoryStore());
        await s2.store.put(rec);
        const r = s2.act.offerRecovery();
        await tick();
        expect(currentDialog()?.text).toMatch(/2 unsaved drawings .*"untitled\.p2d", "untitled-3\.p2d".*Recover them\?/);
        answerDialog('recover');
        await r;
        expect(s2.act.tabs.all.map((t) => t.fileName)).toEqual(['untitled.p2d', 'untitled-3.p2d']);
        expect(s2.act.tabs.all.map((t) => t.drawing.entityCount)).toEqual([1, 1]);
        expect(s2.act.tabs.all.every((t) => s2.act.tabs.dirty(t))).toBe(true);
        expect(s2.store.rec).not.toBeNull(); // Kept until saved
    });

    it('a recovery record from before the tabs still reads, and a broken one does not', () => {
        expect(recoveryFromJson({ name: 'a.p2d', time: 1, text: 'x' })).toEqual({ name: 'a.p2d', time: 1, text: 'x' });
        expect(recoveryFromJson({ name: 'a.p2d', time: 1, text: 'x', more: [{ name: 'b', text: 'y' }, { name: 3 }] }))
            .toEqual({ name: 'a.p2d', time: 1, text: 'x', more: [{ name: 'b', text: 'y' }] });
        expect(recoveryFromJson({ name: 'a.p2d', text: 'x' })).toBeNull();
        expect(recoveryFromJson('x')).toBeNull();
    });

    describe('copy and paste between tabs', () => {
        let written: string | null = null;
        beforeEach(() => {
            written = null;
            vi.stubGlobal('navigator', { clipboard: {
                writeText: (t: string) => {
                    written = t;
                    return Promise.resolve();
                },
                readText: () => (written === null ? Promise.reject(new Error('empty')) : Promise.resolve(written)),
            } });
        });
        afterEach(() => { vi.unstubAllGlobals(); });

        it('brings constraints, parameters and layers along; in the same tab the internal clipboard is used', async () => {
            const { ed, act } = setup();
            ed.drawing.transact('src', (tx) => {
                const lay = tx.addLayer({ ...structuredClone(ed.drawing.layer0()), name: 'Cut', color: '#ff0000' });
                const a = tx.addPoint(0, 0), b = tx.addPoint(40, 0);
                const l = tx.addEntity({ type: 'line', p1: a, p2: b });
                tx.updateEntity(l, { layer: lay });
                tx.addConstraint({ type: 'hdist', a, b, expr: 'w', driving: true, label: [0, -10] });
                tx.setParams([{ name: 'w', expr: '40' }]);
            });
            ed.setSelection([...ed.drawing.entityIds()]);
            act.copy(false);
            ed.submit('0,0'); // Reference point
            expect(written).toContain('"hdist"');
            await act.newDrawing();
            await act.paste();
            ed.submit('100,0');
            const d = ed.drawing;
            expect(d.entityCount).toBe(1);
            expect([...d.constraints()].map((c) => c.type)).toContain('hdist');
            expect(d.params.map((p) => p.name)).toContain('w');
            expect(d.layerByName('Cut')).toBeDefined();
            // Back in the first tab: the internal clipboard (geometry only, as before)
            act.showTab(0);
            const before = ed.drawing.constraints().length;
            await act.paste();
            ed.submit('0,100');
            expect(ed.drawing.entityCount).toBe(2);
            expect(ed.drawing.constraints().length).toBe(before);
        });
    });
});
