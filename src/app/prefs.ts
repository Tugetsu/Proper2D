// Application preferences (SPEC 18, Phase 13): settings of the program, kept in browser
// storage (the desktop app's webview storage), not in drawings. The drawing's own settings
// (display unit, precisions, grid) live in the file. The auto-constraint switches
// stay in the layout store (Phase 2 / 4); the preferences dialog edits them too.
// No DOM: the storage is injected.

import { CONNECT_EQ, SNAP_RADIUS_MAX_PX, SNAP_RADIUS_MIN_PX } from '../core/tolerance';
import { defaultKeyMap, KEYS_ADDED_V2, KEYS_ADDED_V3, KEYS_REMOVED_V4, keyMapFromJson, keyMapToJson } from './keymap';
import type { KeyValueStore } from './layoutStore';

export const PREFS_KEY = 'proper2d.prefs.v1';
const OLD_IMAGE_LAYER_KEY = 'proper2d.imageLayer';

// Canvas colors the user can change (keys of render COLORS).
export const THEME_KEYS = ['background', 'gridMinor', 'gridMajor', 'selected', 'hover', 'preview', 'snap'] as const;
export type ThemeKey = typeof THEME_KEYS[number];

export const THEME_LABELS: Record<ThemeKey, string> = {
    background: 'Drawing background', gridMinor: 'Grid (minor)', gridMajor: 'Grid (major)', selected: 'Selection',
    hover: 'Highlight under the cursor', preview: 'Tool preview', snap: 'Snap marker',
};

export const DEFAULT_THEME: Readonly<Record<ThemeKey, string>> = {
    background: '#000000', gridMinor: '#1c1c1c', gridMajor: '#343434', selected: '#ff5050', hover: '#ffffff',
    preview: '#e0e080', snap: '#ffcc00',
};

export interface ExportDefaults {
    dxfVersion: 'R2000' | 'R12';
    dxfCurves: 'exact' | '0.01' | '0.05' | '0.1';
    pdfPage: string; // Key of PAGE_SIZES
    pdfOrient: 'auto' | 'portrait' | 'landscape';
    pdfScale: 'fit' | '1';
    pdfMargin: number; // mm
    pngRes: string; // dpi96 ... px4096
    pngBg: 'white' | 'black' | 'transparent';
    pngAa: 'on' | 'off';
}

export interface AppPrefs {
    snapRadius: number; // px
    joinTol: number; // mm: ends closer than this are joined (OC, OG)
    autosaveMin: number; // Minutes between autosaves, 0 = off
    iconSize: number; // px of tool icons (at interface size 100 %)
    uiScale: number; // Percent: text, buttons and icons of the whole interface (owner 2026-12-15)
    theme: Record<ThemeKey, string>;
    exports: ExportDefaults;
    axes: boolean; // New drawings show the X / Y axes and the origin (Phase 16)
    author: string; // Shown by the smart text =.author; empty: not given
    imageLayer: 'current' | 'images'; // Layer of inserted images (DECISIONS 2026-12-13)
}

export const ICON_SIZES = [16, 18, 22, 26, 30] as const;
export const UI_SCALES = [90, 100, 115, 130, 150, 175, 200] as const;
export const AUTOSAVE_CHOICES = [0, 1, 2, 5, 10, 15, 30] as const;
export const PNG_RES = ['dpi96', 'dpi150', 'dpi300', 'dpi600', 'px1024', 'px2048', 'px4096'] as const;

export const DEFAULT_EXPORTS: Readonly<ExportDefaults> = {
    dxfVersion: 'R2000', dxfCurves: 'exact', pdfPage: 'A4', pdfOrient: 'auto', pdfScale: 'fit', pdfMargin: 10,
    pngRes: 'dpi300', pngBg: 'white', pngAa: 'on',
};

export function defaultPrefs(): AppPrefs {
    return {
        snapRadius: 10, joinTol: CONNECT_EQ, autosaveMin: 2, iconSize: 22, uiScale: 115, theme: { ...DEFAULT_THEME },
        exports: { ...DEFAULT_EXPORTS }, imageLayer: 'current', axes: true, author: '',
    };
}

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const HEX = /^#[0-9a-f]{6}$/i;

// Check a preferences value; returns an error text or null. Used by the dialog and on load.
export function prefsProblem(p: AppPrefs): string | null {
    if (!(Number.isInteger(p.snapRadius) && p.snapRadius >= SNAP_RADIUS_MIN_PX && p.snapRadius <= SNAP_RADIUS_MAX_PX)) {
        return 'Snap radius must be a whole number from ' + SNAP_RADIUS_MIN_PX + ' to ' + SNAP_RADIUS_MAX_PX + ' px';
    }
    if (!(p.joinTol > 0 && p.joinTol <= 10)) return 'Join tolerance must be greater than 0 and at most 10 mm';
    if (!(AUTOSAVE_CHOICES as readonly number[]).includes(p.autosaveMin)) return 'Unknown autosave interval';
    if (!(ICON_SIZES as readonly number[]).includes(p.iconSize)) return 'Unknown icon size';
    if (!(UI_SCALES as readonly number[]).includes(p.uiScale)) return 'Unknown interface size';
    for (const k of THEME_KEYS) if (!HEX.test(p.theme[k])) return THEME_LABELS[k] + ': color must be #rrggbb';
    if (!(p.exports.pdfMargin >= 0 && p.exports.pdfMargin <= 100)) return 'PDF margin must be 0 to 100 mm';
    if (!(PNG_RES as readonly string[]).includes(p.exports.pngRes)) return 'Unknown PNG resolution';
    return null;
}

// Stored preferences over the defaults; unknown or broken values keep the default.
export function loadPrefs(store: KeyValueStore): { prefs: AppPrefs; keys: Map<string, string> } {
    const prefs = defaultPrefs();
    let keys = defaultKeyMap();
    let v: unknown = null;
    try {
        v = JSON.parse(store.getItem(PREFS_KEY) ?? 'null');
    } catch { /* Broken: defaults */ }
    // The image layer choice was kept under its own key before Phase 13.
    if (store.getItem(OLD_IMAGE_LAYER_KEY) === 'images') prefs.imageLayer = 'images';
    if (!isObj(v)) return { prefs, keys };
    const num = (k: keyof AppPrefs): void => {
        const x = v[k];
        if (typeof x === 'number' && Number.isFinite(x)) (prefs as unknown as Record<string, number>)[k] = x;
    };
    num('snapRadius');
    num('joinTol');
    num('autosaveMin');
    num('iconSize');
    num('uiScale');
    if (v['imageLayer'] === 'images' || v['imageLayer'] === 'current') prefs.imageLayer = v['imageLayer'];
    if (typeof v['axes'] === 'boolean') prefs.axes = v['axes'];
    if (typeof v['author'] === 'string') prefs.author = v['author'];
    const th = v['theme'];
    if (isObj(th)) for (const k of THEME_KEYS) if (typeof th[k] === 'string' && HEX.test(th[k])) prefs.theme[k] = th[k];
    const ex = v['exports'];
    if (isObj(ex)) {
        const e = prefs.exports as unknown as Record<string, unknown>;
        for (const k of Object.keys(DEFAULT_EXPORTS)) {
            if (typeof ex[k] === typeof e[k]) e[k] = ex[k];
        }
    }
    // A bad stored value falls back to its default, one field at a time.
    const d = defaultPrefs();
    for (const k of ['snapRadius', 'joinTol', 'autosaveMin', 'iconSize', 'uiScale', 'theme', 'exports'] as const) {
        if (prefsProblem({ ...d, [k]: prefs[k] }) !== null) Object.assign(prefs, { [k]: d[k] });
    }
    const km = keyMapFromJson(v['keys']);
    if (km) {
        keys = km;
        // Shortcuts added to the program after these were saved appear, unless the key is taken.
        const since = typeof v['keysVersion'] === 'number' ? v['keysVersion'] : 1;
        if (since < 2) for (const [c, id] of KEYS_ADDED_V2) if (!keys.has(c)) keys.set(c, id);
        if (since < 3) for (const [c, id] of KEYS_ADDED_V3) if (!keys.has(c)) keys.set(c, id);
        if (since < 4) for (const [c, id] of KEYS_REMOVED_V4) if (keys.get(c) === id) keys.delete(c);
    }
    return { prefs, keys };
}

export function savePrefs(store: KeyValueStore, prefs: AppPrefs, keys: ReadonlyMap<string, string>): void {
    try {
        store.setItem(PREFS_KEY, JSON.stringify({ ...prefs, keys: keyMapToJson(keys), keysVersion: 4 }));
    } catch {
        // Storage full or disabled: the preferences hold for this session only.
    }
}

