// Test hook window.__proper2d. Installed only in dev and test builds (see main.ts).
// e2e tests assert on the document model through it.

import type { GcsWrapper } from '@salusoft89/planegcs';
import { solveSmoke, type SmokeResult } from '../solver/planegcs';
import type { Actions } from './actions';
import type { Autosaver, RecoveryStore } from './autosave';
import type { Editor } from './editor';
import type { BrowserPlatform } from './platform';

export interface AppParts {
    editor: Editor;
    actions: Actions;
    platform: BrowserPlatform;
    autosave: Autosaver;
    store: RecoveryStore;
}

export interface TestHook extends AppParts {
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

export function installTestHook(state: { gcs: GcsWrapper | null; error: string | null }, parts: AppParts): void {
    window.__proper2d = {
        ...parts,
        mode: import.meta.env.MODE,
        get solverReady() { return state.gcs !== null; },
        get solverError() { return state.error; },
        solveSmoke: () => {
            if (!state.gcs) throw new Error('solver not loaded');
            return solveSmoke(state.gcs);
        },
    };
}
