// Loader for PlaneGCS (FreeCAD constraint solver compiled to WASM).
// No DOM access here: runs in the browser, in Web Workers and in vitest (Node).

import { GcsWrapper, type SketchPrimitive } from '@salusoft89/planegcs';
import initPlaneGcsModule, { type PlaneGcsModuleOptions } from '@salusoft89/planegcs/dist/planegcs_dist/planegcs.js';

export interface LoadOptions {
    wasmUrl?: string; // Browser: URL of planegcs.wasm (from a Vite ?url import)
    wasmBytes?: Uint8Array<ArrayBuffer>; // Node / tests: the wasm file contents
}

export async function loadPlaneGcs(opts: LoadOptions = {}): Promise<GcsWrapper> {
    const mopts: PlaneGcsModuleOptions = {};
    const { wasmUrl, wasmBytes } = opts;
    if (wasmBytes) {
        mopts.instantiateWasm = (imports, done) => {
            void WebAssembly.instantiate(wasmBytes, imports).then((r) => { done(r.instance); });
            return {};
        };
    } else if (wasmUrl) {
        mopts.locateFile = () => wasmUrl;
    }
    const mod = await initPlaneGcsModule(mopts);
    const gcs = new GcsWrapper(new mod.GcsSystem(), mod);
    gcs.debug_mode = 0;
    return gcs;
}

export interface SmokeResult {
    status: number; // 0 = success (PlaneGCS SolveStatus)
    p2: { x: number; y: number };
    dof: number;
}

// Minimal end-to-end solver check: line from a fixed point (0,0) to (10,3) with a
// horizontal constraint and a length of 25. Expected result: p2 = (25, 0) or (-25, 0)
// (solver keeps the side it starts on, so (25, 0)), DOF 0.
export function solveSmoke(gcs: GcsWrapper): SmokeResult {
    const prims: SketchPrimitive[] = [
        { id: 'p1', type: 'point', x: 0, y: 0, fixed: true },
        { id: 'p2', type: 'point', x: 10, y: 3, fixed: false },
        { id: 'l1', type: 'line', p1_id: 'p1', p2_id: 'p2' },
        { id: 'c1', type: 'horizontal_l', l_id: 'l1' },
        { id: 'c2', type: 'p2p_distance', p1_id: 'p1', p2_id: 'p2', distance: 25 },
    ];
    gcs.clear_data();
    gcs.push_primitives_and_params(prims);
    const status = gcs.solve();
    gcs.apply_solution();
    const p2 = gcs.sketch_index.get_primitive_or_fail('p2');
    if (p2.type !== 'point') throw new Error('p2 is not a point');
    return { status, p2: { x: p2.x, y: p2.y }, dof: gcs.gcs.dof() };
}
