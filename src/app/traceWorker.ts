// Web Worker of the auto trace (SPEC 12, 17: the UI stays responsive). Message in:
// { rgba, w, h, opts }; out: { paths, threshold, ms } or { error }.

import { traceRgba, type TraceOptions } from '../trace/trace';

interface Job {
    rgba: Uint8ClampedArray;
    w: number;
    h: number;
    opts: TraceOptions;
}

interface Scope {
    onmessage: ((e: MessageEvent<Job>) => void) | null;
    postMessage(m: unknown): void;
}
const scope = self as unknown as Scope;

scope.onmessage = (e) => {
    try {
        const t0 = performance.now();
        const r = traceRgba(e.data.rgba, e.data.w, e.data.h, e.data.opts);
        scope.postMessage({ paths: r.paths, threshold: r.threshold, ms: performance.now() - t0 });
    } catch (err) {
        scope.postMessage({ error: err instanceof Error ? err.message : String(err) });
    }
};
