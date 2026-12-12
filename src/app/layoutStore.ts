// Remember the window layout (docks shown, right-dock panel order, collapsed panels,
// minimized dock), the view switches (auto-constraints, glyphs, state colors) and the nudge step
// between sessions. The storage is injected so it is testable.

import { ALL_PANELS, type Editor, type PanelId } from './editor';

export const LAYOUT_KEY = 'proper2d.layout.v1';
const PANELS: readonly PanelId[] = ALL_PANELS;

interface StoredLayout {
    docks: Editor['docks'];
    order: PanelId[];
    collapsed: PanelId[];
    rightMin: boolean;
    auto?: Editor['solve']['auto']; // Auto-constraint switches (Phase 2)
    glyphs?: boolean;
    stateColors?: boolean;
    nudge?: number; // Nudge step preference in mm, 0 = follow the grid (Phase 4 follow-up)
}

export interface KeyValueStore {
    getItem(k: string): string | null;
    setItem(k: string, v: string): void;
}

function snapshot(ed: Editor): StoredLayout {
    return {
        docks: { ...ed.docks }, order: [...ed.panelOrder], collapsed: [...ed.panelCollapsed], rightMin: ed.rightDockMin,
        auto: { ...ed.solve.auto }, glyphs: ed.showGlyphs, stateColors: ed.stateColors,
        nudge: ed.nudgeSetting,
    };
}

// Apply a stored layout; unknown or broken data is ignored.
export function loadLayout(ed: Editor, store: KeyValueStore): void {
    let v: unknown;
    try {
        v = JSON.parse(store.getItem(LAYOUT_KEY) ?? 'null');
    } catch {
        return;
    }
    if (typeof v !== 'object' || v === null) return;
    const l = v as Partial<StoredLayout>;
    if (l.docks && typeof l.docks === 'object') {
        for (const k of Object.keys(ed.docks) as (keyof Editor['docks'])[]) {
            if (typeof l.docks[k] === 'boolean') ed.docks[k] = l.docks[k];
        }
    }
    if (Array.isArray(l.order)) {
        const known = l.order.filter((p): p is PanelId => PANELS.includes(p));
        ed.panelOrder = [...new Set([...known, ...PANELS])];
    }
    if (Array.isArray(l.collapsed)) ed.panelCollapsed = new Set(l.collapsed.filter((p) => PANELS.includes(p)));
    if (typeof l.rightMin === 'boolean') ed.rightDockMin = l.rightMin;
    if (l.auto && typeof l.auto === 'object') {
        for (const k of Object.keys(ed.solve.auto) as (keyof Editor['solve']['auto'])[]) {
            if (typeof l.auto[k] === 'boolean') ed.solve.auto[k] = l.auto[k];
        }
    }
    if (typeof l.glyphs === 'boolean') ed.showGlyphs = l.glyphs;
    if (typeof l.stateColors === 'boolean') ed.stateColors = l.stateColors;
    if (typeof l.nudge === 'number' && Number.isFinite(l.nudge) && l.nudge >= 0) ed.nudgeSetting = l.nudge;
}

// Save the layout whenever it changes. Returns the unsubscribe function.
export function keepLayout(ed: Editor, store: KeyValueStore): () => void {
    let last = JSON.stringify(snapshot(ed));
    return ed.onChange(() => {
        const now = JSON.stringify(snapshot(ed));
        if (now !== last) {
            last = now;
            try {
                store.setItem(LAYOUT_KEY, now);
            } catch {
                // Storage full or disabled: the layout is simply not remembered.
            }
        }
    });
}
