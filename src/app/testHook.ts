// Test hook window.__proper2d. Installed only in dev and test builds (see main.ts).
// e2e tests assert on the document model through it.

import type { GcsWrapper } from '@salusoft89/planegcs';
import { solveSmoke, type SmokeResult } from '../solver/planegcs';

export interface TestHook {
    mode: string; // Vite mode the bundle was built with
    solverReady: boolean;
    solverError: string | null;
    solveSmoke: () => SmokeResult;
}

declare global {
    interface Window {
        __proper2d?: TestHook;
    }
}

export function installTestHook(state: { gcs: GcsWrapper | null; error: string | null }): void {
    window.__proper2d = {
        mode: import.meta.env.MODE,
        get solverReady() { return state.gcs !== null; },
        get solverError() { return state.error; },
        solveSmoke: () => {
            if (!state.gcs) throw new Error('solver not loaded');
            return solveSmoke(state.gcs);
        },
    };
}
