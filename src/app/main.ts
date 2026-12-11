// Application entry: load the solver, build the editor and the UI shell, start autosave
// and offer recovery.

import type { GcsWrapper } from '@salusoft89/planegcs';
import wasmUrl from '@salusoft89/planegcs/dist/planegcs_dist/planegcs.wasm?url';
import { h, render } from 'preact';
import { loadPlaneGcs } from '../solver/planegcs';
import { App } from '../ui/app';
import { S } from '../ui/strings';
import { Actions } from './actions';
import { Autosaver, IdbStore, MemoryStore, type RecoveryStore } from './autosave';
import { Editor } from './editor';
import { keepLayout, loadLayout } from './layoutStore';
import { BrowserPlatform } from './platform';
import './style.css';

export interface AppState {
    gcs: GcsWrapper | null;
    error: string | null;
    solverText: string;
}

const state: AppState = { gcs: null, error: null, solverText: S.loadingSolver };

async function start(): Promise<void> {
    const ed = new Editor();
    const platform = new BrowserPlatform();
    const store: RecoveryStore = typeof indexedDB === 'undefined' ? new MemoryStore() : new IdbStore();
    const autosave = new Autosaver(store, () => ({ drawing: ed.drawing, name: ed.fileName }));
    const actions = new Actions(ed, platform, autosave, store);

    // Statically false in production builds, so the hook module is dropped from dist/.
    if (import.meta.env.DEV || import.meta.env.MODE === 'test') {
        const { installTestHook } = await import('./testHook');
        installTestHook(state, { editor: ed, actions, platform, autosave, store });
    }

    if (typeof localStorage !== 'undefined') {
        loadLayout(ed, localStorage);
        keepLayout(ed, localStorage);
    }
    const root = document.getElementById('app');
    if (root) render(h(App, { ed, actions, solver: () => state.solverText }), root);
    ed.message('Ready. Type a two-letter code (e.g. LI) or pick a tool.');
    ed.changed();

    try {
        state.gcs = await loadPlaneGcs({ wasmUrl });
        state.solverText = S.solverReady;
    } catch (e) {
        state.error = e instanceof Error ? e.message : String(e);
        state.solverText = S.solverFailed + state.error;
    }
    document.body.dataset['solver'] = state.gcs ? 'ready' : 'failed';
    ed.changed();

    autosave.start();
    try {
        await actions.offerRecovery();
    } catch (e) {
        ed.message('Recovery check failed: ' + (e instanceof Error ? e.message : String(e)), 'error');
    }
    document.body.dataset['ready'] = '1';
    ed.changed();
}

void start();
