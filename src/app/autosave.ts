// Autosave and recovery (SPEC 16): every `intervalMs` (default 2 min) a dirty drawing is
// written to a recovery store; on start the app offers to recover it. The record is
// removed when the drawing is saved, closed with New/Open, or recovery is declined.

import type { Drawing } from '../core/drawing';
import { writeP2d } from '../io/p2d/writer';

export const AUTOSAVE_INTERVAL_MS = 2 * 60 * 1000;

export interface RecoveryRecord {
    name: string; // File name shown to the user
    time: number; // Date.now() of the autosave
    text: string; // Canonical .p2d text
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
        return (await this.run<RecoveryRecord | undefined>('readonly', (s) => s.get(KEY))) ?? null;
    }
    async put(r: RecoveryRecord): Promise<void> { await this.run('readwrite', (s) => s.put(r, KEY)); }
    async clear(): Promise<void> { await this.run('readwrite', (s) => s.delete(KEY)); }
}

export class Autosaver {
    private timer: ReturnType<typeof setInterval> | null = null;
    private lastSeq = -1;

    constructor(
        private readonly store: RecoveryStore,
        private readonly current: () => { drawing: Drawing; name: string },
        private readonly now: () => number = Date.now,
    ) {}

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
        const { drawing, name } = this.current();
        if (!drawing.dirty) {
            if (this.lastSeq !== -1) {
                this.lastSeq = -1;
                await this.store.clear();
            }
            return false;
        }
        if (drawing.seq === this.lastSeq) return false;
        this.lastSeq = drawing.seq;
        await this.store.put({ name, time: this.now(), text: writeP2d(drawing) });
        return true;
    }

    async discard(): Promise<void> {
        this.lastSeq = -1;
        await this.store.clear();
    }
}
