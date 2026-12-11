// Application entry. Phase 0: load the solver and show its state.

import type { GcsWrapper } from '@salusoft89/planegcs';
import wasmUrl from '@salusoft89/planegcs/dist/planegcs_dist/planegcs.wasm?url';
import { loadPlaneGcs } from '../solver/planegcs';
import { S } from '../ui/strings';
import './style.css';

const state: { gcs: GcsWrapper | null; error: string | null } = { gcs: null, error: null };

async function start(): Promise<void> {
    // Statically false in production builds, so the hook module is dropped from dist/.
    if (import.meta.env.DEV || import.meta.env.MODE === 'test') {
        const { installTestHook } = await import('./testHook');
        installTestHook(state);
    }
    const status = document.getElementById('status');
    if (status) status.textContent = S.loadingSolver;
    try {
        state.gcs = await loadPlaneGcs({ wasmUrl });
        if (status) status.textContent = S.solverReady;
    } catch (e) {
        state.error = e instanceof Error ? e.message : String(e);
        if (status) status.textContent = S.solverFailed + state.error;
    }
    document.body.dataset['solver'] = state.gcs ? 'ready' : 'failed';
}

void start();
