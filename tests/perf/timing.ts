// Timing helpers for the performance budgets (SPEC 17, Phase 13).

export const ms = (f: () => void): number => {
    const t0 = performance.now();
    f();
    return performance.now() - t0;
};
export const median = (xs: number[]): number => [...xs].sort((a, b) => a - b)[Math.floor(xs.length / 2)] ?? 0;
export const p95 = (xs: number[]): number => [...xs].sort((a, b) => a - b)[Math.floor(xs.length * 0.95)] ?? 0;
export const report = (name: string, xs: number[]): void => {
    console.log(name + ': median ' + median(xs).toFixed(2) + ' ms, p95 ' + p95(xs).toFixed(2) + ' ms, max '
        + Math.max(...xs).toFixed(2) + ' ms');
};
