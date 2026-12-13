// Desktop platform (Tauri 2, SPEC 2): native open/save dialogs, real paths with save in
// place, recent files and the recovery record in the app data folder, the file given on
// the command line, and the window close request. Rust side: src-tauri/src/lib.rs.

import { invoke } from '@tauri-apps/api/core';
import { getCurrentWindow } from '@tauri-apps/api/window';
import { open as openDialog, save as saveDialog } from '@tauri-apps/plugin-dialog';
import type { RecoveryRecord, RecoveryStore } from './autosave';
import { libPath, type LibraryStore } from './library';
import type { FileKind, FileRef, OpenResult, Platform } from './platform';

const LIB_KEY = 'proper2d.libraryFolders';

// A library folder on disk (Rust: lib_list, lib_read, lib_write).
export class FolderLibrary implements LibraryStore {
    readonly kind = 'folder';
    readonly id: string;
    readonly name: string;
    constructor(readonly root: string) {
        this.id = 'folder:' + root;
        this.name = baseName(root.replace(/[\\/]+$/, '')) || root;
    }
    list(): Promise<string[]> { return invoke<string[]>('lib_list', { root: this.root }); }
    read(path: string): Promise<string> { return invoke<string>('lib_read', { root: this.root, path: libPath(path) }); }
    async write(path: string, text: string): Promise<void> {
        await invoke('lib_write', { root: this.root, path: libPath(path), text });
    }
}

function folderList(): string[] {
    try {
        const v = JSON.parse(localStorage.getItem(LIB_KEY) ?? '[]') as unknown;
        return Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : [];
    } catch {
        return [];
    }
}

export const RECENT_MAX = 10;

// File name of a path (both separators: Windows and Linux).
export function baseName(path: string): string {
    const i = Math.max(path.lastIndexOf('/'), path.lastIndexOf('\\'));
    return i >= 0 ? path.slice(i + 1) : path;
}

// Add a path to the front of a recent list (case-insensitive on Windows-style paths).
export function pushRecent(list: readonly string[], path: string, max = RECENT_MAX): string[] {
    const key = (p: string): string => (/^[A-Za-z]:\\/.test(p) ? p.toLowerCase() : p);
    return [path, ...list.filter((p) => key(p) !== key(path))].slice(0, max);
}

const filters = (k: FileKind): { name: string; extensions: string[] }[] =>
    [{ name: k.description, extensions: [k.ext.replace(/^\./, '')] }];

const ref = (path: string): FileRef => ({ name: baseName(path), handle: null, path });

export class TauriPlatform implements Platform {
    readonly desktop = true;

    async open(kind: FileKind): Promise<OpenResult | null> {
        const path = await openDialog({ multiple: false, directory: false, filters: filters(kind) });
        if (typeof path !== 'string') return null;
        return { ref: ref(path), text: await invoke<string>('read_text', { path }) };
    }

    async openBytes(description: string, exts: readonly string[]): Promise<{ ref: FileRef; bytes: ArrayBuffer } | null> {
        const path = await openDialog({ multiple: false, directory: false, filters: [{ name: description, extensions: [...exts] }] });
        if (typeof path !== 'string') return null;
        return { ref: ref(path), bytes: await invoke<ArrayBuffer>('read_bytes', { path }) };
    }

    async readBytes(path: string): Promise<Uint8Array | null> {
        try {
            return new Uint8Array(await invoke<ArrayBuffer>('read_bytes', { path }));
        } catch {
            return null;
        }
    }

    async save(kind: FileKind, name: string, text: string, r: FileRef | null, saveAs: boolean): Promise<FileRef | null> {
        let path = !saveAs && r?.path ? r.path : null;
        if (!path) {
            const def = r?.path ? r.path.slice(0, r.path.length - baseName(r.path).length) + name : name;
            path = await saveDialog({ defaultPath: def, filters: filters(kind) });
            if (!path) return null;
            if (!path.toLowerCase().endsWith(kind.ext)) path += kind.ext;
        }
        await invoke('write_text', { path, text });
        return ref(path);
    }

    async read(r: FileRef): Promise<string | null> {
        if (!r.path) return null;
        return invoke<string>('read_text', { path: r.path });
    }

    canRead(r: FileRef | null): boolean { return !!r?.path; }

    async recent(): Promise<FileRef[]> {
        const list = await invoke<string[]>('recent_get');
        return list.map(ref);
    }

    async addRecent(r: FileRef): Promise<void> {
        if (!r.path) return;
        const list = await invoke<string[]>('recent_get');
        await invoke('recent_set', { list: pushRecent(list, r.path) });
    }

    async startFile(): Promise<OpenResult | null> {
        const path = await invoke<string | null>('start_file');
        if (!path) return null;
        return { ref: ref(path), text: await invoke<string>('read_text', { path }) };
    }

    onCloseRequest(fn: () => Promise<boolean>): void {
        void getCurrentWindow().onCloseRequested(async (ev) => {
            ev.preventDefault();
            if (await fn()) await invoke('quit');
        });
    }

    async quit(): Promise<void> { await invoke('quit'); }

    private title = '';

    // Called after every render: the window title changes only when the text does.
    setTitle(title: string): void {
        if (title === this.title) return;
        this.title = title;
        document.title = title;
        void getCurrentWindow().setTitle(title);
    }

    libraries(): Promise<LibraryStore[]> {
        return Promise.resolve(folderList().map((p) => new FolderLibrary(p)));
    }

    async addLibrary(): Promise<LibraryStore | null> {
        const path = await openDialog({ multiple: false, directory: true });
        if (typeof path !== 'string') return null;
        localStorage.setItem(LIB_KEY, JSON.stringify([...folderList().filter((p) => p !== path), path]));
        return new FolderLibrary(path);
    }

    removeLibrary(id: string): Promise<void> {
        localStorage.setItem(LIB_KEY, JSON.stringify(folderList().filter((p) => 'folder:' + p !== id)));
        return Promise.resolve();
    }

    async saveBytes(name: string, bytes: Uint8Array, description: string, ext: string): Promise<boolean> {
        const path = await saveDialog({ defaultPath: name, filters: [{ name: description, extensions: [ext] }] });
        if (!path) return false;
        await invoke('write_bytes', { path, bytes: Array.from(bytes) });
        return true;
    }

    async reveal(r: FileRef): Promise<boolean> {
        if (!r.path) return false;
        await invoke('reveal', { path: r.path });
        return true;
    }
}

// Recovery record as a file in the app data folder (SPEC 16).
export class TauriRecoveryStore implements RecoveryStore {
    async get(): Promise<RecoveryRecord | null> {
        const t = await invoke<string | null>('recovery_get');
        if (!t) return null;
        try {
            const r = JSON.parse(t) as Partial<RecoveryRecord>;
            if (typeof r.name === 'string' && typeof r.time === 'number' && typeof r.text === 'string') {
                return { name: r.name, time: r.time, text: r.text };
            }
        } catch { /* A broken record is ignored */ }
        return null;
    }
    async put(r: RecoveryRecord): Promise<void> { await invoke('recovery_put', { text: JSON.stringify(r) }); }
    async clear(): Promise<void> { await invoke('recovery_clear'); }
}
