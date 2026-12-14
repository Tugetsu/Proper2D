// Phase 13 unsaved-changes prompts everywhere and recovery: every action that replaces or
// closes the drawing asks first when it has unsaved changes (Save / Don't save / Cancel),
// a part being edited counts as a change, a failed save keeps the drawing open, and an
// autosaved drawing is offered back after a crash.

import { describe, expect, it } from 'vitest';
import { Actions } from '../../src/app/actions';
import { Autosaver, MemoryStore } from '../../src/app/autosave';
import { Editor } from '../../src/app/editor';
import type { FileKind, FileRef } from '../../src/app/platform';
import { Drawing } from '../../src/core/drawing';
import type { Id } from '../../src/core/types';
import { writeP2d } from '../../src/io/p2d/writer';
import { answerDialog, currentDialog } from '../../src/ui/dialog';
import { FakeDesktop } from './fakeDesktop';

const tick = (): Promise<void> => new Promise((r) => { setTimeout(r, 0); });

function setup(ed = new Editor(), store = new MemoryStore()): { ed: Editor; pf: FakeDesktop; act: Actions; store: MemoryStore;
    auto: Autosaver } {
    ed.view.setSize(1000, 800);
    ed.view.scale = 1;
    ed.view.cx = 0;
    ed.view.cy = 0;
    const pf = new FakeDesktop();
    const auto = new Autosaver(store, () => ({ drawing: ed.rootDrawing, name: ed.fileName }), () => 42);
    return { ed, pf, act: new Actions(ed, pf, auto, store), store, auto };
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

// Run an action, answer the unsaved-changes question (if asked) and wait for the end.
async function answered<T>(p: Promise<T>, button: 'save' | 'discard' | 'cancel' | null): Promise<{ asked: boolean; r: T }> {
    await tick();
    const asked = currentDialog()?.title === 'Unsaved changes';
    if (asked && button) answerDialog(button);
    const r = await p;
    return { asked, r };
}

describe('unsaved-changes prompts', () => {
    // Each action that leaves the current drawing, and how to start it.
    const actions: [string, (a: Actions, pf: FakeDesktop) => Promise<unknown>][] = [
        ['New', (a) => a.newDrawing()],
        ['Open', (a, pf) => {
            pf.files.set('C:/d/other.p2d', fileWith(3));
            pf.nextOpen = 'C:/d/other.p2d';
            return a.open();
        }],
        ['Open recent', (a, pf) => {
            pf.files.set('C:/d/recent.p2d', fileWith(3));
            return a.openRef({ name: 'recent.p2d', handle: null, path: 'C:/d/recent.p2d' });
        }],
        ['Close', (a) => a.closeDrawing()],
        ['Quit', (a) => a.quit()],
        ['Window close', (a) => a.allowClose()],
    ];

    for (const [name, run] of actions) {
        it(name + ': asks only with unsaved changes; Cancel keeps the drawing', async () => {
            const { ed, pf, act } = setup();
            // Clean drawing: no question.
            const clean = await answered(run(act, pf), null);
            expect(clean.asked).toBe(false);
            pf.quitCalled = false;
            drawLine(ed, 100);
            const before = ed.drawing, n = before.entityCount;
            const c = await answered(run(act, pf), 'cancel');
            expect(c.asked).toBe(true);
            expect(ed.drawing).toBe(before);
            expect(ed.drawing.entityCount).toBe(n);
            expect(ed.drawing.dirty).toBe(true);
            expect(pf.quitCalled).toBe(false);
            // Don't save: the action goes on.
            const d = await answered(run(act, pf), 'discard');
            expect(d.asked).toBe(true);
            if (name === 'Quit') expect(pf.quitCalled).toBe(true);
            else if (name === 'Window close') expect(d.r).toBe(true);
            else expect(ed.drawing).not.toBe(before);
        });
    }

    it('Save in the question saves first; cancelling the file dialog cancels the action', async () => {
        const { ed, pf, act } = setup();
        drawLine(ed);
        pf.nextSave = null; // The Save As dialog is cancelled
        const c = await answered(act.newDrawing(), 'save');
        expect(c.asked).toBe(true);
        expect(ed.drawing.entityCount).toBe(1);
        pf.nextSave = 'C:/d/kept.p2d';
        await answered(act.newDrawing(), 'save');
        expect(pf.files.get('C:/d/kept.p2d')).toContain('"line"');
        expect(ed.drawing.entityCount).toBe(0);
    });

    it('a failed save keeps the drawing and the window open, with the reason', async () => {
        const { ed, pf, act } = setup();
        drawLine(ed);
        pf.save = (_k: FileKind, _n: string, _t: string, _r: FileRef | null): Promise<FileRef | null> =>
            Promise.reject(new Error('Disk full'));
        const c = await answered(act.allowClose(), 'save');
        expect(c.r).toBe(false);
        expect(ed.drawing.entityCount).toBe(1);
        expect(ed.messages.at(-1)?.text).toMatch(/Not saved: Disk full/);
    });

    it('revert asks before dropping changes', async () => {
        const { ed, pf, act } = setup();
        pf.files.set('C:/d/a.p2d', fileWith(2));
        pf.nextOpen = 'C:/d/a.p2d';
        await act.open();
        drawLine(ed, 50);
        expect(ed.drawing.entityCount).toBe(3);
        const p = act.revert();
        await tick();
        expect(currentDialog()?.title).toBe('Revert');
        answerDialog('cancel');
        await p;
        expect(ed.drawing.entityCount).toBe(3);
        const q = act.revert();
        await tick();
        answerDialog('revert');
        await q;
        expect(ed.drawing.entityCount).toBe(2);
        expect(ed.drawing.dirty).toBe(false);
    });

    it('a part being edited counts as an unsaved change; it is written back before saving', async () => {
        const { ed, pf, act } = setup();
        const ids: Id[] = ed.drawing.transact('rect', (tx) => {
            const c = [[10, 20], [40, 20], [40, 30], [10, 30]].map(([x = 0, y = 0]) => tx.addPoint(x, y));
            return c.map((p, i) => tx.addEntity({ type: 'line', p1: p, p2: c[(i + 1) % 4] ?? p }));
        });
        ed.setSelection(ids);
        ed.submit('bc');
        const s = ed.view.toScreen({ x: 10, y: 20 });
        ed.pointerMove(s.x, s.y, { shift: false, ctrl: false, alt: false });
        ed.pointerDown(s.x, s.y, 0, { shift: false, ctrl: false, alt: false });
        ed.pointerUp(s.x, s.y, 0, { shift: false, ctrl: false, alt: false });
        answerDialog('ok', undefined, { name: 'Plate', category: 'Misc', keep: 'instance' });
        await tick();
        const part = ed.drawing.parts()[0]?.id ?? 0;
        pf.nextSave = 'C:/d/with-part.p2d';
        await act.save(true);
        expect(ed.drawing.dirty).toBe(false);
        expect(ed.partCmds.begin(part, null)).toBe(true);
        expect(act.title()).toMatch(/^\*/);
        drawLine(ed, 60); // Inside the part
        const c = await answered(act.closeDrawing(), 'cancel');
        expect(c.asked).toBe(true);
        expect(ed.partCmds.edit).toBeNull(); // Written back before asking
        expect(ed.rootDrawing.dirty).toBe(true);
        await answered(act.save(false), null);
        expect(ed.drawing.dirty).toBe(false);
    });
});

describe('recovery', () => {
    it('an autosaved drawing is offered at the next start; Recover restores it as unsaved', async () => {
        const store = new MemoryStore();
        const s1 = setup(new Editor(), store);
        s1.ed.fileName = 'bracket.p2d';
        drawLine(s1.ed);
        drawLine(s1.ed, 20);
        expect(await s1.auto.tick()).toBe(true);
        expect(store.rec).toMatchObject({ name: 'bracket.p2d', time: 42 });
        // The app is gone (crash); a new one starts with the same store.
        const s2 = setup(new Editor(), store);
        const p = s2.act.offerRecovery();
        await tick();
        expect(currentDialog()?.title).toBe('Recover drawing');
        expect(currentDialog()?.text).toContain('bracket.p2d');
        answerDialog('recover');
        await p;
        expect(s2.ed.drawing.entityCount).toBe(2);
        expect(s2.ed.fileName).toBe('bracket.p2d');
        expect(s2.ed.drawing.dirty).toBe(true);
        expect(s2.act.title()).toBe('*bracket.p2d - Proper2D');
        expect(store.rec).not.toBeNull(); // Kept until saved
        // Closing it asks like any unsaved drawing.
        const c = await answered(s2.act.closeDrawing(), 'discard');
        expect(c.asked).toBe(true);
        expect(store.rec).toBeNull();
    });

    it('Discard drops the record; an unreadable record is reported and dropped', async () => {
        const store = new MemoryStore();
        await store.put({ name: 'a.p2d', time: 1, text: fileWith(1) });
        const s = setup(new Editor(), store);
        const p = s.act.offerRecovery();
        await tick();
        answerDialog('discard');
        await p;
        expect(store.rec).toBeNull();
        expect(s.ed.drawing.entityCount).toBe(0);
        await store.put({ name: 'b.p2d', time: 1, text: '{ broken' });
        const q = s.act.offerRecovery();
        await tick();
        answerDialog('recover');
        await q;
        expect(store.rec).toBeNull();
        expect(s.ed.messages.at(-1)?.text).toMatch(/Cannot open/);
    });

    it('saving, or undoing back to the saved state, clears the record', async () => {
        const { ed, pf, act, auto, store } = setup();
        drawLine(ed);
        await auto.tick();
        expect(store.rec).not.toBeNull();
        pf.nextSave = 'C:/d/s.p2d';
        await act.save(true);
        expect(store.rec).toBeNull();
        drawLine(ed, 5);
        await auto.tick();
        expect(store.rec).not.toBeNull();
        ed.drawing.undo();
        await auto.tick();
        expect(store.rec).toBeNull();
    });
});
