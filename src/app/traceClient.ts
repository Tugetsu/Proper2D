// Main-thread side of the auto trace: runs trace jobs in traceWorker.ts. A new job
// replaces a running one (the worker is stopped and a fresh one started), so the live
// preview follows the latest settings without waiting.

import type { TracePath } from '../trace/potrace';
import type { TraceOptions } from '../trace/trace';

export interface TraceResult {
    paths: TracePath[];
    threshold: number;
    ms: number;
}

export class TraceCancelledError extends Error {
    constructor() {
        super('Trace replaced by a newer one');
        this.name = 'TraceCancelledError';
    }
}

let worker: Worker | null = null;
let running: { reject: (e: Error) => void } | null = null;

const newWorker = (): Worker => new Worker(new URL('./traceWorker.ts', import.meta.url), { type: 'module' });

export function traceInWorker(rgba: Uint8ClampedArray, w: number, h: number, opts: TraceOptions): Promise<TraceResult> {
    if (running && worker) {
        worker.terminate(); // Busy with settings no longer wanted
        worker = null;
        running.reject(new TraceCancelledError());
        running = null;
    }
    worker ??= newWorker();
    const wk = worker;
    return new Promise<TraceResult>((resolve, reject) => {
        const job = { reject };
        running = job;
        const done = (): void => { if (running === job) running = null; };
        wk.onmessage = (e: MessageEvent<Partial<TraceResult> & { error?: string }>) => {
            done();
            if (e.data.error !== undefined || !e.data.paths) reject(new Error(e.data.error ?? 'Trace failed'));
            else resolve({ paths: e.data.paths, threshold: e.data.threshold ?? 0, ms: e.data.ms ?? 0 });
        };
        wk.onerror = (e) => {
            done();
            reject(new Error(e.message || 'Trace worker failed'));
        };
        const copy = rgba.slice(); // The caller keeps its pixels
        wk.postMessage({ rgba: copy, w, h, opts }, [copy.buffer]);
    });
}
