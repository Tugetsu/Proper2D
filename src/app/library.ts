// Part libraries (SPEC 11.3): folders of part files. A store reads and writes the files
// of one library by relative '/' path; subfolders are categories. Stores: memory
// (tests), browser storage (IndexedDB), a folder picked with the File System Access API
// (Chromium) and real folders in the desktop app (tauriPlatform.ts). The manager loads
// the entries, tracks the source of drawing parts and the "library version newer" flag.

import type { Drawing, Tx } from '../core/drawing';
import { Drawing as DrawingCls } from '../core/drawing';
import type { Id, Part } from '../core/types';
import {
    addPartFromFile, partFileText, readPartFile, replacePartFromFile, textHash, type PartFile,
} from '../io/p2d/partFile';
import { readZip, writeZip } from '../io/zip';

export type LibraryKind = 'memory' | 'browser' | 'fsa' | 'folder';

export interface LibraryStore {
    readonly id: string; // Stable id (kind and place)
    readonly name: string; // Shown name, recorded as a part's source library
    readonly kind: LibraryKind;
    list(): Promise<string[]>; // Relative paths of the .p2d files
    read(path: string): Promise<string>;
    write(path: string, text: string): Promise<void>;
    remove(path: string): Promise<void>; // Deletes the file for good
}

// A relative library path: '/' separated, no empty, '.' or '..' parts, no drive or
// characters file systems refuse. Returns the cleaned path or throws.
export function libPath(path: string): string {
    const parts = path.replace(/\\/g, '/').split('/').map((s) => s.trim());
    if (parts.some((s) => s === '' || s === '.' || s === '..' || /[<>:"|?*]/.test(s) || Array.from(s, (ch) => ch.charCodeAt(0)).some((c) => c < 32))) {
        throw new Error('Bad library path "' + path + '"');
    }
    return parts.join('/');
}

export const isPartPath = (p: string): boolean => /\.p2d$/i.test(p);

export class MemoryLibrary implements LibraryStore {
    readonly kind = 'memory';
    readonly files = new Map<string, string>();
    constructor(readonly name = 'Memory', readonly id = 'memory:' + name) {}
    list(): Promise<string[]> { return Promise.resolve([...this.files.keys()].filter(isPartPath).sort()); }
    read(path: string): Promise<string> {
        const t = this.files.get(libPath(path));
        return t === undefined ? Promise.reject(new Error('No file ' + path)) : Promise.resolve(t);
    }
    write(path: string, text: string): Promise<void> {
        this.files.set(libPath(path), text);
        return Promise.resolve();
    }
    remove(path: string): Promise<void> {
        return this.files.delete(libPath(path)) ? Promise.resolve() : Promise.reject(new Error('No file ' + path));
    }
}

// ---- browser storage (IndexedDB) ----

const DB = 'proper2d-library';
const FILES = 'files';
const HANDLES = 'handles';

let dbp: Promise<IDBDatabase> | null = null;
function libDb(): Promise<IDBDatabase> {
    dbp ??= new Promise((resolve, reject) => {
        const rq = indexedDB.open(DB, 1);
        rq.onupgradeneeded = (): void => {
            rq.result.createObjectStore(FILES);
            rq.result.createObjectStore(HANDLES);
        };
        rq.onsuccess = (): void => { resolve(rq.result); };
        rq.onerror = (): void => { reject(rq.error ?? new Error('IndexedDB open failed')); };
    });
    return dbp;
}

async function idb<T>(store: string, mode: IDBTransactionMode, f: (s: IDBObjectStore) => IDBRequest): Promise<T> {
    const db = await libDb();
    return new Promise((resolve, reject) => {
        const rq = f(db.transaction(store, mode).objectStore(store));
        rq.onsuccess = (): void => { resolve(rq.result as T); };
        rq.onerror = (): void => { reject(rq.error ?? new Error('IndexedDB request failed')); };
    });
}

export class IdbLibrary implements LibraryStore {
    readonly kind = 'browser';
    readonly id = 'browser';
    readonly name = 'Browser library';
    async list(): Promise<string[]> {
        return (await idb<IDBValidKey[]>(FILES, 'readonly', (s) => s.getAllKeys())).map(String).filter(isPartPath).sort();
    }
    async read(path: string): Promise<string> {
        const t = await idb<string | undefined>(FILES, 'readonly', (s) => s.get(libPath(path)));
        if (t === undefined) throw new Error('No file ' + path);
        return t;
    }
    async write(path: string, text: string): Promise<void> {
        await idb(FILES, 'readwrite', (s) => s.put(text, libPath(path)));
    }
    async remove(path: string): Promise<void> { await idb(FILES, 'readwrite', (s) => s.delete(libPath(path))); }
}

// ---- File System Access API folder ----

// Minimal typings (not in TypeScript's DOM lib).
interface FsWritable { write(data: string): Promise<void>; close(): Promise<void> }
interface FsFileHandle { kind: 'file'; name: string; getFile(): Promise<File>; createWritable(): Promise<FsWritable> }
export interface FsDirHandle {
    kind: 'directory';
    name: string;
    values(): AsyncIterable<FsFileHandle | FsDirHandle>;
    getDirectoryHandle(name: string, o?: { create?: boolean }): Promise<FsDirHandle>;
    getFileHandle(name: string, o?: { create?: boolean }): Promise<FsFileHandle>;
    removeEntry(name: string): Promise<void>;
    queryPermission?(o: { mode: 'read' | 'readwrite' }): Promise<string>;
    requestPermission?(o: { mode: 'read' | 'readwrite' }): Promise<string>;
}

const MAX_DEPTH = 8;

export class FsaLibrary implements LibraryStore {
    readonly kind = 'fsa';
    readonly id: string;
    readonly name: string;
    constructor(readonly dir: FsDirHandle) {
        this.name = dir.name;
        this.id = 'fsa:' + dir.name;
    }

    // Ask for access again after a restart (needs a user gesture in the browser).
    private async allowed(mode: 'read' | 'readwrite'): Promise<void> {
        if (!this.dir.queryPermission || !this.dir.requestPermission) return;
        if (await this.dir.queryPermission({ mode }) === 'granted') return;
        if (await this.dir.requestPermission({ mode }) !== 'granted') throw new Error('No access to folder "' + this.name + '"');
    }

    async list(): Promise<string[]> {
        await this.allowed('read');
        const out: string[] = [];
        const walk = async (d: FsDirHandle, pre: string, depth: number): Promise<void> => {
            for await (const h of d.values()) {
                if (h.kind === 'directory') {
                    if (depth < MAX_DEPTH) await walk(h, pre + h.name + '/', depth + 1);
                } else if (isPartPath(h.name)) out.push(pre + h.name);
            }
        };
        await walk(this.dir, '', 0);
        return out.sort();
    }

    private async file(path: string, create: boolean): Promise<FsFileHandle> {
        const parts = libPath(path).split('/');
        const name = parts.pop() ?? '';
        let d = this.dir;
        for (const p of parts) d = await d.getDirectoryHandle(p, { create });
        return d.getFileHandle(name, { create });
    }

    async read(path: string): Promise<string> {
        await this.allowed('read');
        return (await (await this.file(path, false)).getFile()).text();
    }

    async write(path: string, text: string): Promise<void> {
        await this.allowed('readwrite');
        const w = await (await this.file(path, true)).createWritable();
        await w.write(text);
        await w.close();
    }

    async remove(path: string): Promise<void> {
        await this.allowed('readwrite');
        const parts = libPath(path).split('/');
        const name = parts.pop() ?? '';
        let d = this.dir;
        for (const p of parts) d = await d.getDirectoryHandle(p);
        await d.removeEntry(name);
    }
}

// Folder handles kept between sessions (browser storage).
export async function savedFolders(): Promise<FsaLibrary[]> {
    const hs = await idb<FsDirHandle[]>(HANDLES, 'readonly', (s) => s.getAll());
    return hs.map((h) => new FsaLibrary(h));
}
export async function saveFolder(h: FsDirHandle): Promise<void> { await idb(HANDLES, 'readwrite', (s) => s.put(h, h.name)); }
export async function forgetFolder(name: string): Promise<void> { await idb(HANDLES, 'readwrite', (s) => s.delete(name)); }

// ---- zip import / export ----

export async function libraryToZip(store: LibraryStore): Promise<Uint8Array> {
    const enc = new TextEncoder();
    const files = await store.list();
    return writeZip(await Promise.all(files.map(async (p) => ({ name: p, data: enc.encode(await store.read(p)) }))));
}

// Part files of a zip written into a library. Files that do not read as part files are
// reported and skipped. Returns the paths written and the problems.
export async function zipToLibrary(bytes: Uint8Array, store: LibraryStore): Promise<{ written: string[]; skipped: string[] }> {
    const dec = new TextDecoder();
    const written: string[] = [];
    const skipped: string[] = [];
    for (const e of await readZip(bytes)) {
        if (!isPartPath(e.name)) continue;
        try {
            const path = libPath(e.name);
            const text = dec.decode(e.data);
            readPartFile(text, path);
            await store.write(path, text);
            written.push(path);
        } catch (err) {
            skipped.push(e.name + ': ' + (err instanceof Error ? err.message : String(err)));
        }
    }
    return { written, skipped };
}

// ---- entries and the manager ----

export interface LibEntry {
    lib: LibraryStore;
    path: string;
    category: string; // Folder of the file ('' at the top)
    hash: string;
    text: string;
    file: PartFile | null;
    error: string | null;
}

export const entryName = (e: LibEntry): string => e.file?.meta.name ?? e.path.replace(/^.*\//, '').replace(/\.p2d$/i, '');

export class LibraryManager {
    stores: LibraryStore[] = [];
    entries: LibEntry[] = [];
    errors: string[] = []; // Libraries that could not be listed
    private previews = new WeakMap<LibEntry, { holder: Drawing; part: Id }>();

    async refresh(): Promise<void> {
        const entries: LibEntry[] = [];
        const errors: string[] = [];
        for (const lib of this.stores) {
            let files: string[];
            try {
                files = await lib.list();
            } catch (e) {
                errors.push(lib.name + ': ' + (e instanceof Error ? e.message : String(e)));
                continue;
            }
            for (const path of files) entries.push(await this.load(lib, path));
        }
        this.entries = entries;
        this.errors = errors;
    }

    private async load(lib: LibraryStore, path: string): Promise<LibEntry> {
        const category = path.includes('/') ? path.slice(0, path.lastIndexOf('/')) : '';
        let text = '';
        try {
            text = await lib.read(path);
            return { lib, path, category, hash: textHash(text), text, file: readPartFile(text, path), error: null };
        } catch (e) {
            return { lib, path, category, hash: textHash(text), text, file: null, error: e instanceof Error ? e.message : String(e) };
        }
    }

    // Entries whose name, tags, description or category contain every word of the query.
    search(q: string, category: string | null = null, lib: string | null = null): LibEntry[] {
        const words = q.toLowerCase().split(/\s+/).filter(Boolean);
        return this.entries.filter((e) => {
            if (lib !== null && e.lib.id !== lib) return false;
            if (category !== null && e.category !== category && !e.category.startsWith(category + '/')) return false;
            const m = e.file?.meta;
            const hay = [entryName(e), e.path, ...(m?.tags ?? []), m?.description ?? ''].join(' ').toLowerCase();
            return words.every((w) => hay.includes(w));
        });
    }

    // Category tree of one library: every folder path (parents included), sorted.
    categories(lib: string): string[] {
        const out = new Set<string>();
        for (const e of this.entries) {
            if (e.lib.id !== lib || !e.category) continue;
            const parts = e.category.split('/');
            for (let i = 1; i <= parts.length; i++) out.add(parts.slice(0, i).join('/'));
        }
        return [...out].sort();
    }

    sourceEntry(p: Readonly<Part>): LibEntry | undefined {
        const s = p.source;
        if (!s) return undefined;
        return this.entries.find((e) => e.lib.name === s.library && e.path === s.path);
    }

    // The library file of a drawing part changed since it was inserted or updated.
    isNewer(p: Readonly<Part>): boolean {
        const e = this.sourceEntry(p);
        return !!e?.file && !!p.source && e.hash !== p.source.hash;
    }

    // Add the entry's part to tx's drawing (reused when the same version is there).
    insertPart(tx: Tx, e: LibEntry): Id {
        if (!e.file) throw new Error(e.path + ': ' + (e.error ?? 'not a part file'));
        return addPartFromFile(tx, e.file, { library: e.lib.name, path: e.path, hash: e.hash });
    }

    // Replace a drawing part with its library version.
    updatePart(tx: Tx, id: Id): void {
        const p = tx.drawing.part(id);
        const e = p ? this.sourceEntry(p) : undefined;
        if (!e?.file) throw new Error('The library file of part "' + (p?.name ?? id) + '" is not found');
        replacePartFromFile(tx, id, e.file, { library: e.lib.name, path: e.path, hash: e.hash });
    }

    // Write a drawing part to a library; returns the source to record on the part.
    async exportPart(root: Drawing, id: Id, lib: LibraryStore, path: string): Promise<{ library: string; path: string; hash: string }> {
        const clean = libPath(path);
        const text = partFileText(root, id);
        await lib.write(clean, text);
        const entry = await this.load(lib, clean);
        this.entries = [...this.entries.filter((e) => !(e.lib === lib && e.path === clean)), entry];
        return { library: lib.name, path: clean, hash: entry.hash };
    }

    // A drawing that holds the entry's part (thumbnails and the insert preview).
    preview(e: LibEntry): { holder: Drawing; part: Id } | null {
        const have = this.previews.get(e);
        if (have) return have;
        if (!e.file) return null;
        const holder = new DrawingCls();
        let part = 0;
        holder.transact('Preview', (tx) => { part = addPartFromFile(tx, e.file as PartFile, null); });
        const r = { holder, part };
        this.previews.set(e, r);
        return r;
    }
}

// Default path of a part in a library: its category folders and its name.
export function defaultPartPath(p: Readonly<Part>): string {
    const cat = p.category.split('/').map((s) => s.trim()).filter(Boolean);
    return libPath([...cat, p.name + '.p2d'].join('/'));
}
