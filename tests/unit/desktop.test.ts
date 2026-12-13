// Phase 3: file actions through the platform adapter (desktop features), recent list,
// start file, close confirmation, desktop key blocking.

import { describe, expect, it } from 'vitest';
import { Actions } from '../../src/app/actions';
import { Autosaver, MemoryStore } from '../../src/app/autosave';
import { Editor } from '../../src/app/editor';
import type { FileKind, FileRef, OpenResult, Platform } from '../../src/app/platform';
import { baseName, pushRecent } from '../../src/app/tauriPlatform';
import { writeP2d } from '../../src/io/p2d/writer';
import { Drawing } from '../../src/core/drawing';
import { blockedDesktopKey } from '../../src/ui/app';
import type { LibraryStore } from '../../src/app/library';
import { answerDialog, currentDialog } from '../../src/ui/dialog';
import { imageSource, linkedBytes } from '../../src/render/imageCache';
import { insertImage } from '../../src/tools/image';

// In-memory desktop platform: a fake file system keyed by path.
class FakeDesktop implements Platform {
    readonly desktop = true;
    files = new Map<string, string>();
    recentList: string[] = [];
    nextOpen: string | null = null;
    nextSave: string | null = null;
    start: string | null = null;
    title = '';
    quitCalled = false;

    private ref(path: string): FileRef { return { name: baseName(path), handle: null, path }; }

    open(_k: FileKind): Promise<OpenResult | null> {
        const p = this.nextOpen;
        if (!p) return Promise.resolve(null);
        return Promise.resolve({ ref: this.ref(p), text: this.files.get(p) ?? '' });
    }
    openBytes(): Promise<{ ref: FileRef; bytes: ArrayBuffer } | null> { return Promise.resolve(null); }
    save(_k: FileKind, name: string, text: string, r: FileRef | null, saveAs: boolean): Promise<FileRef | null> {
        const p = !saveAs && r?.path ? r.path : this.nextSave ?? null;
        if (!p) return Promise.resolve(null);
        this.files.set(p, text);
        return Promise.resolve(this.ref(p));
    }
    read(r: FileRef): Promise<string | null> {
        return Promise.resolve(r.path ? this.files.get(r.path) ?? null : null);
    }
    canRead(r: FileRef | null): boolean { return !!r?.path; }
    recent(): Promise<FileRef[]> { return Promise.resolve(this.recentList.map((p) => this.ref(p))); }
    addRecent(r: FileRef): Promise<void> {
        if (r.path) this.recentList = pushRecent(this.recentList, r.path);
        return Promise.resolve();
    }
    startFile(): Promise<OpenResult | null> {
        const p = this.start;
        return Promise.resolve(p ? { ref: this.ref(p), text: this.files.get(p) ?? '' } : null);
    }
    onCloseRequest(): void { /* Not used in tests */ }
    quit(): Promise<void> {
        this.quitCalled = true;
        return Promise.resolve();
    }
    setTitle(t: string): void { this.title = t; }
    reveal(): Promise<boolean> { return Promise.resolve(true); }
    libraries(): Promise<LibraryStore[]> { return Promise.resolve([]); }
    addLibrary(): Promise<LibraryStore | null> { return Promise.resolve(null); }
    removeLibrary(): Promise<void> { return Promise.resolve(); }
    saveBytes(): Promise<boolean> { return Promise.resolve(false); }
    bytes = new Map<string, Uint8Array>();
    readBytes(path: string): Promise<Uint8Array | null> { return Promise.resolve(this.bytes.get(path) ?? null); }
}

function setup(): { ed: Editor; pf: FakeDesktop; act: Actions; store: MemoryStore } {
    const ed = new Editor();
    const pf = new FakeDesktop();
    const store = new MemoryStore();
    const auto = new Autosaver(store, () => ({ drawing: ed.drawing, name: ed.fileName }));
    return { ed, pf, act: new Actions(ed, pf, auto, store), store };
}

function drawingText(n: number): string {
    const d = new Drawing();
    d.transact('x', (tx) => {
        for (let i = 0; i < n; i++) tx.addEntity({ type: 'line', p1: tx.addPoint(0, i), p2: tx.addPoint(10, i) });
    });
    return writeP2d(d);
}

// Let pending promises run (dialogs open asynchronously).
const tick = (): Promise<void> => new Promise((r) => { setTimeout(r, 0); });

describe('desktop file actions', () => {
    it('linked images (Phase 10): the files are read again on open; a missing one is reported and drawn as missing',
        async () => {
            const { ed, pf, act } = setup();
            const d = new Drawing();
            const link = (path: string, x: number): void => {
                d.transact('Insert', (tx) => insertImage(tx, { rec: { name: path, mime: 'image/png', w: 4, h: 2, data: null,
                    path }, w: 4, h: 2, toImagesLayer: true }, { x, y: 0 }));
            };
            link('/w/plan.png', 0);
            link('/w/gone.png', 10);
            pf.files.set('/w/linked.p2d', writeP2d(d));
            pf.bytes.set('/w/plan.png', new Uint8Array([137, 80, 78, 71]));
            pf.nextOpen = '/w/linked.p2d';
            await act.open();
            await expect.poll(() => ed.messages.at(-1)?.text).toBe('Linked image not found: /w/gone.png');
            expect(linkedBytes('/w/plan.png')).toEqual(new Uint8Array([137, 80, 78, 71]));
            const gone = ed.drawing.usedImages().find((m) => m.path === '/w/gone.png');
            expect(gone?.data).toBeNull();
            expect(imageSource(gone ?? { id: 0, name: '', mime: 'image/png', w: 1, h: 1, data: null, path: null },
                { brightness: 0, contrast: 0, invert: false })).toBe('missing');
            // Saving keeps the links (paths, no data).
            expect(await act.save(false)).toBe(true);
            expect(pf.files.get('/w/linked.p2d')).toContain('"data": null, "path": "/w/plan.png"');
        });

    it('recent list: newest first, no duplicates (Windows paths case-insensitive), at most 10', () => {
        let l: string[] = [];
        for (let i = 0; i < 12; i++) l = pushRecent(l, 'C:\\d\\f' + String(i) + '.p2d');
        expect(l).toHaveLength(10);
        expect(l[0]).toBe('C:\\d\\f11.p2d');
        l = pushRecent(l, 'c:\\D\\F5.p2d');
        expect(l[0]).toBe('c:\\D\\F5.p2d');
        expect(l.filter((p) => p.toLowerCase() === 'c:\\d\\f5.p2d')).toHaveLength(1);
        expect(pushRecent(['/home/a/X.p2d'], '/home/a/x.p2d')).toEqual(['/home/a/x.p2d', '/home/a/X.p2d']);
        expect(baseName('C:\\a\\b c.p2d')).toBe('b c.p2d');
        expect(baseName('/home/u/part.p2d')).toBe('part.p2d');
    });

    it('open adds to recent; save writes in place to the same path; save as asks for a path', async () => {
        const { ed, pf, act } = setup();
        pf.files.set('/w/a.p2d', drawingText(2));
        pf.nextOpen = '/w/a.p2d';
        await act.open();
        expect(ed.drawing.entityCount).toBe(2);
        expect(ed.fileName).toBe('a.p2d');
        expect(pf.recentList).toEqual(['/w/a.p2d']);
        ed.submit('li');
        ed.submit('0,50');
        ed.submit('5,50');
        ed.escape();
        expect(await act.save(false)).toBe(true);
        expect(pf.files.get('/w/a.p2d')).toBe(writeP2d(ed.drawing));
        pf.nextSave = '/w/b.p2d';
        expect(await act.save(true)).toBe(true);
        expect(ed.fileName).toBe('b.p2d');
        expect(pf.recentList).toEqual(['/w/b.p2d', '/w/a.p2d']);
        act.setTitle();
        expect(pf.title).toBe('b.p2d - Proper2D');
    });

    it('revert reads the file again; recent files dialog opens the chosen file', async () => {
        const { ed, pf, act } = setup();
        pf.files.set('/w/a.p2d', drawingText(1));
        pf.files.set('/w/c.p2d', drawingText(3));
        pf.nextOpen = '/w/a.p2d';
        await act.open();
        ed.submit('li');
        ed.submit('0,50');
        ed.submit('5,50');
        ed.escape();
        expect(ed.drawing.entityCount).toBe(2);
        const rv = act.revert();
        await tick();
        expect(currentDialog()?.title).toBe('Revert');
        answerDialog('revert');
        await rv;
        expect(ed.drawing.entityCount).toBe(1);
        pf.recentList = ['/w/c.p2d', '/w/a.p2d'];
        const rc = act.openRecentDialog();
        await tick();
        expect(currentDialog()?.field?.options.map((o) => o.label)).toEqual(['/w/c.p2d', '/w/a.p2d']);
        answerDialog('open', '0');
        await rc;
        expect(ed.drawing.entityCount).toBe(3);
        expect(ed.fileName).toBe('c.p2d');
    });

    it('the start file (command line / file association) is opened at start', async () => {
        const { ed, pf, act } = setup();
        pf.files.set('C:\\Parts\\gear.p2d', drawingText(4));
        pf.start = 'C:\\Parts\\gear.p2d';
        expect(await act.openStartFile()).toBe(true);
        expect(ed.drawing.entityCount).toBe(4);
        expect(ed.fileName).toBe('gear.p2d');
        expect(pf.recentList).toEqual(['C:\\Parts\\gear.p2d']);
        pf.start = null;
        expect(await act.openStartFile()).toBe(false);
    });

    it('closing with unsaved changes asks; Cancel keeps the window, Don\'t save quits; Ctrl+W closes the drawing', async () => {
        const { ed, pf, act, store } = setup();
        ed.submit('li');
        ed.submit('0,0');
        ed.submit('5,0');
        ed.escape();
        await store.put({ name: 'x', time: 1, text: '' });
        const c1 = act.allowClose();
        await tick();
        expect(currentDialog()?.title).toBe('Unsaved changes');
        answerDialog('cancel');
        expect(await c1).toBe(false);
        const q = act.quit();
        await tick();
        answerDialog('discard');
        await q;
        expect(pf.quitCalled).toBe(true);
        expect(await store.get()).toBeNull();
        const cl = act.closeDrawing();
        await tick();
        answerDialog('discard');
        await cl;
        expect(ed.drawing.entityCount).toBe(0);
        expect(ed.fileName).toBe('untitled.p2d');
    });

    it('desktop blocks webview reload, print, find and zoom keys; editor shortcuts stay', () => {
        const k = (key: string, ctrl = false, shift = false): boolean =>
            blockedDesktopKey({ key, ctrlKey: ctrl, metaKey: false, shiftKey: shift });
        expect(k('F5')).toBe(true);
        expect(k('r', true)).toBe(true);
        expect(k('p', true)).toBe(true);
        expect(k('f', true)).toBe(true);
        expect(k('+', true)).toBe(true);
        expect(k('0', true)).toBe(true);
        expect(k('I', true, true)).toBe(true);
        expect(k('t', true)).toBe(true);
        expect(k('s', true)).toBe(false);
        expect(k('z', true)).toBe(false);
        expect(k('l')).toBe(false);
        expect(k('F8')).toBe(false);
    });
});
