// Autosave and recovery (SPEC 16): every `intervalMs` (default 2 min) the dirty drawings (one per
// file tab, Phase 17) are written to a recovery store; on start the app offers to recover them.
// The record is rewritten when a drawing is saved or its tab closed, and removed when none is
// left unsaved, when the program is closed after asking, or when recovery is declined.

import type { Drawing } from '../core/drawing';
import { writeP2d } from '../io/p2d/writer';

export const AUTOSAVE_INTERVAL_MS = 2 * 60 * 1000;

export interface RecoveredDrawing {
    name: string; // File name shown to the user
    text: string; // Canonical .p2d text
}

// The first drawing in name and text (as records were before the file tabs), further tabs in more.
export interface RecoveryRecord extends RecoveredDrawing {
    time: number; // Date.now() of the autosave
    more?: RecoveredDrawing[];
}

// All drawings of a record.
export function recoveredDrawings(r: RecoveryRecord): RecoveredDrawing[] {
    return [{ name: r.name, text: r.text }, ...(r.more ?? [])];
}

// A record read back from JSON, or null when it is not one.
export function recoveryFromJson(v: unknown): RecoveryRecord | null {
    if (typeof v !== 'object' || v === null) return null;
    const r = v as Partial<RecoveryRecord>;
    if (typeof r.name !== 'string' || typeof r.time !== 'number' || typeof r.text !== 'string') return null;
    const more = Array.isArray(r.more) ? r.more.filter((m: Partial<RecoveredDrawing>): m is RecoveredDrawing =>
        typeof m.name === 'string' && typeof m.text === 'string').map((m) => ({ name: m.name, text: m.text })) : [];
    return { name: r.name, time: r.time, text: r.text, ...(more.length ? { more } : {}) };
}

export interface AutosaveDoc {
    drawing: Drawing;
    name: string;
}

export interface RecoveryStore {
    get(): Promise<RecoveryRecord | null>;
    put(r: RecoveryRecord): Promise<void>;
    clear(): Promise<void>;
}

export class MemoryStore implements RecoveryStore {
    rec: RecoveryRecord | null = null;
    get(): Promise<RecoveryRecord | null> { return Promise.resolve(this.rec); }
    put(r: RecoveryRecord): Promise<void> {
        this.rec = r;
        return Promise.resolve();
    }
    clear(): Promise<void> {
        this.rec = null;
        return Promise.resolve();
    }
}

const DB = 'proper2d';
const STORE = 'recovery';
const KEY = 'current';

export class IdbStore implements RecoveryStore {
    private db: Promise<IDBDatabase> | null = null;

    private open(): Promise<IDBDatabase> {
        this.db ??= new Promise((resolve, reject) => {
            const rq = indexedDB.open(DB, 1);
            rq.onupgradeneeded = (): void => { rq.result.createObjectStore(STORE); };
            rq.onsuccess = (): void => { resolve(rq.result); };
            rq.onerror = (): void => { reject(rq.error ?? new Error('IndexedDB open failed')); };
        });
        return this.db;
    }

    private async run<T>(mode: IDBTransactionMode, f: (s: IDBObjectStore) => IDBRequest): Promise<T> {
        const db = await this.open();
        return new Promise((resolve, reject) => {
            const rq = f(db.transaction(STORE, mode).objectStore(STORE));
            rq.onsuccess = (): void => { resolve(rq.result as T); };
            rq.onerror = (): void => { reject(rq.error ?? new Error('IndexedDB request failed')); };
        });
    }

    async get(): Promise<RecoveryRecord | null> {
        return recoveryFromJson(await this.run<unknown>('readonly', (s) => s.get(KEY)));
    }
    async put(r: RecoveryRecord): Promise<void> { await this.run('readwrite', (s) => s.put(r, KEY)); }
    async clear(): Promise<void> { await this.run('readwrite', (s) => s.delete(KEY)); }
}

export class Autosaver {
    private timer: ReturnType<typeof setInterval> | null = null;
    private last: string | null = null; // What the record holds (drawings and their changes); null: none written
    private readonly ids = new WeakMap<Drawing, number>();
    private nextId = 1;

    constructor(
        private readonly store: RecoveryStore,
        private readonly current: () => AutosaveDoc | readonly AutosaveDoc[], // The open drawings
        private readonly now: () => number = Date.now,
    ) {}

    private idOf(d: Drawing): number {
        let id = this.ids.get(d);
        if (id === undefined) {
            id = this.nextId++;
            this.ids.set(d, id);
        }
        return id;
    }

    start(intervalMs = AUTOSAVE_INTERVAL_MS): void {
        this.stop();
        this.timer = setInterval(() => { void this.tick(); }, intervalMs);
    }

    stop(): void {
        if (this.timer !== null) clearInterval(this.timer);
        this.timer = null;
    }

    // Save when dirty and changed since the last autosave; clear when clean. Returns
    // true when a record was written.
    async tick(): Promise<boolean> {
        const cur = this.current();
        const docs = ('drawing' in cur ? [cur] : cur).filter((c) => c.drawing.dirty);
        const first = docs[0];
        if (!first) {
            if (this.last !== null) {
                this.last = null;
                await this.store.clear();
            }
            return false;
        }
        const key = docs.map((c) => String(this.idOf(c.drawing)) + ':' + String(c.drawing.seq) + ':' + c.name).join('|');
        if (key === this.last) return false;
        this.last = key;
        const more = docs.slice(1).map((c) => ({ name: c.name, text: writeP2d(c.drawing) }));
        await this.store.put({ name: first.name, time: this.now(), text: writeP2d(first.drawing), ...(more.length ? { more } : {}) });
        return true;
    }

    // Write the record again now (a drawing was saved or its tab closed): the unsaved ones stay.
    async sync(): Promise<void> {
        this.last = '';
        await this.tick();
    }

    async discard(): Promise<void> {
        this.last = null;
        await this.store.clear();
    }
}
