// File tabs (Phase 17): several drawings open in one window. Each tab has its own file, undo
// (kept by its Drawing), view, selection and recovery copy; the editor shows one of them. There is
// always at least one tab.

import type { Drawing } from '../core/drawing';
import type { DocView, Editor } from './editor';
import type { FileRef } from './platform';

export interface DocTab {
    readonly id: number;
    drawing: Drawing; // The file's drawing (the shown tab: as the editor has it, see Tabs.all)
    fileName: string;
    fileRef: FileRef | null;
    saved: DocView | null; // The editor state while another tab is shown
}

export const UNTITLED = 'untitled.p2d';

// Same file: by path when both have one (Windows paths ignore case and slash direction).
function sameFile(a: FileRef, b: FileRef): boolean {
    if (a.path && b.path) {
        const n = (p: string): string => p.replace(/\\/g, '/').toLowerCase();
        return n(a.path) === n(b.path);
    }
    return a.handle !== null && a.handle === b.handle;
}

export class Tabs {
    private list: DocTab[];
    private at = 0;
    private nextId = 1;

    constructor(private readonly ed: Editor) {
        this.list = [this.make(ed.rootDrawing, ed.fileName, null)];
    }

    private make(drawing: Drawing, fileName: string, fileRef: FileRef | null): DocTab {
        return { id: this.nextId++, drawing, fileName, fileRef, saved: null };
    }

    // The shown tab's drawing and name as the editor has them now.
    private sync(): DocTab {
        const t = this.list[this.at];
        if (!t) throw new Error('no tab');
        t.drawing = this.ed.rootDrawing;
        t.fileName = this.ed.fileName;
        return t;
    }

    get all(): readonly DocTab[] {
        this.sync();
        return this.list;
    }

    get current(): DocTab { return this.sync(); }
    get index(): number { return this.at; }
    get path(): string | null { return this.list[this.at]?.fileRef?.path ?? null; } // Of the shown file
    get count(): number { return this.list.length; }

    // Unsaved changes of a tab (the shown one also while a part is edited in it).
    dirty(t: DocTab): boolean {
        return t === this.current ? this.ed.rootDrawing.dirty || this.ed.partCmds.edit !== null : t.drawing.dirty;
    }

    // A tab that nothing was done in: a file opened next replaces it.
    blank(t: DocTab): boolean {
        const d = t === this.current ? this.ed.rootDrawing : t.drawing;
        return t.fileRef === null && !this.dirty(t) && d.entityCount === 0 && !d.canUndo && !d.canRedo;
    }

    find(ref: FileRef): number { return this.list.findIndex((t) => t.fileRef !== null && sameFile(t.fileRef, ref)); }

    // A name for a new drawing that no other tab has: untitled.p2d, untitled-2.p2d ...
    newName(): string {
        const names = new Set(this.all.map((t) => t.fileName));
        if (!names.has(UNTITLED)) return UNTITLED;
        for (let i = 2; ; i++) if (!names.has('untitled-' + String(i) + '.p2d')) return 'untitled-' + String(i) + '.p2d';
    }

    // A new tab after the shown one, shown. A part being edited must be left before.
    add(drawing: Drawing, fileName: string, fileRef: FileRef | null): DocTab {
        this.leave();
        const t = this.make(drawing, fileName, fileRef);
        this.list.splice(this.at + 1, 0, t);
        this.at += 1;
        this.ed.showDoc(drawing, fileName, null);
        return t;
    }

    // Another drawing in the shown tab (Revert, a file opened into a blank tab).
    replace(drawing: Drawing, fileName: string, fileRef: FileRef | null): void {
        const t = this.sync();
        t.fileRef = fileRef;
        t.saved = null;
        this.ed.setDrawing(drawing, fileName);
        t.drawing = drawing;
        t.fileName = fileName;
    }

    show(i: number): void {
        if (i === this.at || i < 0 || i >= this.list.length) return;
        this.leave();
        this.at = i;
        this.enter();
    }

    // Remove a tab without asking (the caller has asked). The last one leaves an empty drawing.
    remove(i: number, empty: () => Drawing): void {
        if (i < 0 || i >= this.list.length) return;
        if (this.list.length === 1) {
            this.replace(empty(), UNTITLED, null);
            return;
        }
        const shown = i === this.at;
        if (!shown) this.sync();
        this.list.splice(i, 1);
        if (i < this.at || (shown && this.at >= this.list.length)) this.at -= 1;
        if (shown) this.enter();
    }

    // Keep the shown tab's state before another one is shown.
    private leave(): void {
        const t = this.sync();
        t.saved = this.ed.saveDoc();
    }

    private enter(): void {
        const t = this.list[this.at];
        if (!t) return;
        this.ed.showDoc(t.drawing, t.fileName, t.saved);
        t.saved = null;
    }
}
