// Main-thread side of the DWG import: runs the conversion in dwgWorker.ts (one worker,
// created on first use, kept for later files).

let worker: Worker | null = null;
let busy: Promise<unknown> = Promise.resolve();

export function dwgToDxfInWorker(bytes: Uint8Array): Promise<{ text: string; warning: string | null }> {
    worker ??= new Worker(new URL('./dwgWorker.ts', import.meta.url), { type: 'module' });
    const w = worker;
    // One file at a time: the replies carry no id.
    const job = busy.then(() => new Promise<{ text: string; warning: string | null }>((resolve, reject) => {
        w.onmessage = (e: MessageEvent<{ text?: string; warning?: string | null; error?: string }>) => {
            if (e.data.error !== undefined || e.data.text === undefined) reject(new Error(e.data.error ?? 'No DXF from LibreDWG'));
            else resolve({ text: e.data.text, warning: e.data.warning ?? null });
        };
        w.onerror = (e) => { reject(new Error(e.message || 'DWG worker failed')); };
        w.postMessage({ bytes }, [bytes.buffer]);
    }));
    busy = job.catch(() => undefined);
    return job;
}
