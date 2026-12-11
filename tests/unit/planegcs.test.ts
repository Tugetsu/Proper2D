// PlaneGCS WASM loads and solves in Node (vitest).

import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { loadPlaneGcs, solveSmoke } from '../../src/solver/planegcs';
import { SOLVE_CHECK } from '../../src/core/tolerance';

const require = createRequire(import.meta.url);

describe('PlaneGCS in Node', () => {
    it('loads with the default wasm location and solves', async () => {
        const gcs = await loadPlaneGcs();
        const r = solveSmoke(gcs);
        expect(r.status).toBe(0);
        expect(Math.abs(r.p2.x - 25)).toBeLessThan(SOLVE_CHECK);
        expect(Math.abs(r.p2.y)).toBeLessThan(SOLVE_CHECK);
        expect(r.dof).toBe(0);
    });

    it('loads from wasm bytes (worker / single-file path) and solves', async () => {
        const wasmPath = require.resolve('@salusoft89/planegcs/dist/planegcs_dist/planegcs.wasm');
        const gcs = await loadPlaneGcs({ wasmBytes: new Uint8Array(readFileSync(wasmPath)) });
        const r = solveSmoke(gcs);
        expect(r.status).toBe(0);
        expect(Math.abs(r.p2.x - 25)).toBeLessThan(SOLVE_CHECK);
        expect(Math.abs(r.p2.y)).toBeLessThan(SOLVE_CHECK);
    });
});
