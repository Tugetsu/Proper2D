// In-memory desktop platform for unit tests (file actions, prompts, recovery).

import type { FileKind, FileRef, OpenResult, Platform, UpdateCheck } from '../../src/app/platform';
import { baseName, pushRecent } from '../../src/app/tauriPlatform';
import type { LibraryStore } from '../../src/app/library';

export // A fake file system keyed by path.
class FakeDesktop implements Platform {
    readonly desktop = true;
    files = new Map<string, string>();
    recentList: string[] = [];
    nextOpen: string | null = null;
    nextSave: string | null = null;
    start: string | null = null;
    title = '';
    quitCalled = false;
    updateResult: UpdateCheck = { kind: 'latest', current: '0.0.1' };
    installed = 0; // installUpdate calls
    installError: string | null = null;

    checkUpdate(): Promise<UpdateCheck> { return Promise.resolve(this.updateResult); }
    installUpdate(progress: (done: number, total: number | null) => void): Promise<void> {
        if (this.installError) return Promise.reject(new Error(this.installError));
        for (const d of [10, 30, 60, 100]) progress(d, 100);
        this.installed++;
        return Promise.resolve();
    }

    private ref(path: string): FileRef { return { name: baseName(path), handle: null, path }; }

    open(_k: FileKind): Promise<OpenResult | null> {
        const p = this.nextOpen;
        if (!p) return Promise.resolve(null);
        return Promise.resolve({ ref: this.ref(p), text: this.files.get(p) ?? '' });
    }
    nextBytes: { path: string; bytes: Uint8Array } | null = null; // What openBytes gives
    openBytes(): Promise<{ ref: FileRef; bytes: ArrayBuffer } | null> {
        const b = this.nextBytes;
        return Promise.resolve(b ? { ref: this.ref(b.path), bytes: b.bytes.slice().buffer } : null);
    }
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
