// Application entry: load the solver, build the editor and the UI shell, start autosave
// and offer recovery.

import type { GcsWrapper } from '@salusoft89/planegcs';
import wasmUrl from '@salusoft89/planegcs/dist/planegcs_dist/planegcs.wasm?url';
import { h, render } from 'preact';
import { loadPlaneGcs } from '../solver/planegcs';
import { domPrinter } from '../ui/printer';
import { Solver } from '../solver/system';
import { App } from '../ui/app';
import { S } from '../ui/strings';
import { Actions } from './actions';
import { Autosaver, IdbStore, MemoryStore, type RecoveryStore } from './autosave';
import { Editor } from './editor';
import { loadBundledFonts, loadChosenFonts, offerSystemFonts } from './fontLoader';
import { keepLayout, loadLayout } from './layoutStore';
import { loadPrefs, savePrefs } from './prefs';
import { BrowserPlatform, isTauri, type Platform } from './platform';
import './style.css';

export interface AppState {
    gcs: GcsWrapper | null;
    error: string | null;
    solverText: string;
}

const state: AppState = { gcs: null, error: null, solverText: S.loadingSolver };

async function start(): Promise<void> {
    const ed = new Editor();
    const desktop = isTauri();
    let platform: Platform = new BrowserPlatform();
    let store: RecoveryStore = typeof indexedDB === 'undefined' ? new MemoryStore() : new IdbStore();
    if (desktop) {
        // Loaded only in the desktop app (a separate chunk in the browser build).
        const t = await import('./tauriPlatform');
        platform = new t.TauriPlatform();
        store = new t.TauriRecoveryStore();
        document.body.dataset['desktop'] = '1';
    }
    // Every open file tab (Phase 17); `actions` is set before the first autosave.
    const autosave = new Autosaver(store, () => actions.tabs.all.map((t) => ({ drawing: t.drawing, name: t.fileName })));
    const actions: Actions = new Actions(ed, platform, autosave, store);

    // Statically false in production builds, so the hook module is dropped from dist/.
    if (import.meta.env.DEV || import.meta.env.MODE === 'test') {
        const { installTestHook } = await import('./testHook');
        installTestHook(state, { editor: ed, actions, platform, autosave, store });
    }

    if (typeof localStorage !== 'undefined') {
        loadLayout(ed, localStorage);
        keepLayout(ed, localStorage);
        // Application preferences (Phase 13): stored on every change.
        const ls = localStorage;
        const p = loadPrefs(ls);
        ed.setPrefs(p.prefs, p.keys, false);
        if (!p.prefs.axes) ed.setDrawing(actions.emptyDrawing(), ed.fileName);
        ed.onPrefs(() => {
            savePrefs(ls, ed.prefs, ed.keys);
            startAutosave(autosave, ed.prefs.autosaveMin);
        });
    }
    const root = document.getElementById('app');
    if (root) render(h(App, { ed, actions, solver: () => state.solverText }), root);
    ed.message('Ready. Type letters on the canvas (e.g. D L L for a line; Help > Key tree) or pick a tool.');
    ed.changed();
    loadChosenFonts(() => { ed.changed(); }, (text) => {
        ed.message(text, 'error');
        ed.changed();
    });
    void loadBundledFonts(() => { ed.changed(); }).then(() => { ed.checkFonts(); });
    void offerSystemFonts(() => { ed.changed(); }, false);
    void actions.library.init().catch((e: unknown) => {
        ed.message('Libraries: ' + (e instanceof Error ? e.message : String(e)), 'warn');
        ed.changed();
    });

    ed.printer = domPrinter; // Phase 17
    try {
        state.gcs = await loadPlaneGcs({ wasmUrl });
        state.solverText = S.solverReady;
        ed.setSolver(new Solver(state.gcs, () => loadPlaneGcs({ wasmUrl })));
    } catch (e) {
        state.error = e instanceof Error ? e.message : String(e);
        state.solverText = S.solverFailed + state.error;
    }
    document.body.dataset['solver'] = state.gcs ? 'ready' : 'failed';
    ed.changed();

    startIdleWork(ed);
    startAutosave(autosave, ed.prefs.autosaveMin);
    platform.onCloseRequest(() => actions.allowClose());
    let opened = false;
    try {
        void actions.loadRecent();
        opened = await actions.openStartFile();
    } catch (e) {
        ed.message('Cannot open the start file: ' + (e instanceof Error ? e.message : String(e)), 'error');
    }
    try {
        // A file opened from the command line comes first; recovery is offered next time.
        if (!opened) await actions.offerRecovery();
    } catch (e) {
        ed.message('Recovery check failed: ' + (e instanceof Error ? e.message : String(e)), 'error');
    }
    document.body.dataset['ready'] = '1';
    ed.changed();
}

// Autosave every `min` minutes (preferences); 0 = off.
function startAutosave(a: Autosaver, min: number): void {
    if (min > 0) a.start(min * 60 * 1000);
    else a.stop();
}

// Background work: per-entity DOF analysis in small slices, and the end of a refusal
// flash (both need a redraw).
const IDLE_SLICE_MS = 8;
const IDLE_PERIOD_MS = 40;
function startIdleWork(ed: Editor): void {
    let flashSeen = 0;
    setInterval(() => {
        let redraw = false;
        if (ed.solve.pending()) {
            ed.solve.work(ed.drawing, IDLE_SLICE_MS);
            redraw = true;
        }
        const until = ed.solve.flashUntil();
        if (until !== flashSeen && Date.now() > until) {
            flashSeen = until;
            redraw = true;
        }
        if (redraw) ed.changed();
    }, IDLE_PERIOD_MS);
}

void start();
