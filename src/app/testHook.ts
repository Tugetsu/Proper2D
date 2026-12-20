// Test hook window.__proper2d. Installed only in dev and test builds (see main.ts).
// e2e tests assert on the document model through it.

import type { GcsWrapper } from '@salusoft89/planegcs';
import { solveSmoke, type SmokeResult } from '../solver/planegcs';
import type { Actions } from './actions';
import type { Autosaver, RecoveryStore } from './autosave';
import type { Editor } from './editor';
import type { Platform } from './platform';
import { FsaLibrary, IdbLibrary } from './library';
import { addInstance, contentFromSelection } from '../core/parts';
import { readZip } from '../io/zip';
import { Drawing } from '../core/drawing';
import { clipText } from '../io/p2d/clip';
import { pdfFile } from '../io/pdf/writer';
import { writeDxf } from '../io/dxf/writer';
import { referenceDrawing } from './referenceDrawing';
import { setKnownFonts } from '../core/fonts';

export interface AppParts {
    editor: Editor;
    actions: Actions;
    platform: Platform;
    autosave: Autosaver;
    store: RecoveryStore;
}

export interface TestHook extends AppParts {
    mode: string; // Vite mode the bundle was built with
    solverReady: boolean;
    solverError: string | null;
    solveSmoke: () => SmokeResult;
    // Library stores and part / zip helpers for e2e (File System Access through OPFS).
    lib: {
        FsaLibrary: typeof FsaLibrary;
        IdbLibrary: typeof IdbLibrary;
        contentFromSelection: typeof contentFromSelection;
        addInstance: typeof addInstance;
        readZip: typeof readZip;
        Drawing: typeof Drawing;
        clipText: typeof clipText; // Proper2D clipboard text (another window)
        pdfFile: typeof pdfFile; // One-page PDF of a content stream
        writeDxf: typeof writeDxf; // DXF text of a drawing (Phase 11 import tests)
        referenceDrawing: typeof referenceDrawing; // Performance budgets (Phase 13)
        setKnownFonts: typeof setKnownFonts; // Fonts of the computer in the font list (no permission needed)
    };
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
        lib: { FsaLibrary, IdbLibrary, contentFromSelection, addInstance, readZip, Drawing, clipText, pdfFile, writeDxf,
            referenceDrawing, setKnownFonts },
        solveSmoke: () => {
            if (!state.gcs) throw new Error('solver not loaded');
            return solveSmoke(state.gcs);
        },
    };
}
