// Keyboard shortcuts (SPEC 3.2, SPEC 18: all shortcuts are configurable). A key combination
// is written "Ctrl+Shift+Z", "Alt+X", "F8", "Delete". Single letters, digits and Shift+letter
// are not bindable: they type command codes and values. Esc, Enter, Space, Tab and the
// arrow keys are fixed (cancel, finish, pan, value boxes, nudge), and so is
// Ctrl+V (it reads the system clipboard through the browser's paste event). No DOM.

export type KeyMap = ReadonlyMap<string, string>; // Combination -> command id

// Added in Phase 15: zoom keys, and New / Close keys that also work in a browser tab.
export const KEYS_ADDED_V2: readonly (readonly [string, string])[] = [
    ['Ctrl+Plus', 'zoomin'], ['Ctrl+Minus', 'zoomout'], ['Ctrl+0', 'za'], ['Alt+N', 'new'], ['Alt+W', 'close'],
];

// Added in Phase 17: print.
export const KEYS_ADDED_V3: readonly (readonly [string, string])[] = [['Ctrl+P', 'print']];

// Given to the file tabs in 0.5.0 and taken back in 0.5.1, where Ctrl+Tab does it (a fixed key).
export const KEYS_REMOVED_V4: readonly (readonly [string, string])[] = [['Ctrl+PageDown', 'nexttab'], ['Ctrl+PageUp', 'prevtab']];

// A browser tab never hands these to a page.
export const BROWSER_KEPT: readonly string[] = ['Ctrl+N', 'Ctrl+W'];

export const DEFAULT_KEYS: readonly (readonly [string, string])[] = [
    ['Ctrl+Z', 'oo'], ['Ctrl+Y', 'uu'], ['Ctrl+Shift+Z', 'uu'],
    ['Ctrl+C', 'cp'], ['Ctrl+X', 'cut'], ['Ctrl+A', 'ta'], ['Ctrl+D', 'duplicate'],
    ['Ctrl+S', 'save'], ['Ctrl+Shift+S', 'saveas'], ['Ctrl+O', 'open'], ['Ctrl+N', 'new'],
    ['Ctrl+W', 'close'], ['Ctrl+Q', 'quit'], ['Ctrl+G', 'group'], ['Ctrl+Shift+G', 'ungroup'],
    ['F8', 'readout'], ['Delete', 'er'], ['F5', 'rot+'], ['F6', 'rot-'],
    ...KEYS_ADDED_V2, ...KEYS_ADDED_V3,
];

export function defaultKeyMap(): Map<string, string> {
    return new Map(DEFAULT_KEYS);
}

// Fixed keys shown in the shortcut editor (not editable).
export const FIXED_KEYS: readonly (readonly [string, string])[] = [
    ['Ctrl+V', 'Paste'], ['Esc', 'Cancel step / leave tool / clear selection'], ['Enter', 'Finish / repeat'],
    ['Space', 'Pan while held'], ['Ctrl+Tab', 'Next file tab (Ctrl+Shift+Tab: previous)'], ['Arrows', 'Move the selection by one grid step (Shift: 10 steps)'], ['Tab', 'Value boxes'],
    ['Backspace', 'Drawing: take back the last segment. Key panel: one level up'], ['Ctrl (held)', 'No snapping'],
    ['Shift (held)', 'Click: add to or remove from the selection. Drawing, moving: 15 degree steps. Scaling: keep the proportions'],
    ['Alt (held)', 'Selection box: about the center; parts: change the proportions or skew'],
    ['Wheel', 'Zoom (Shift: pan sideways)'], ['Middle button', 'Drag: pan. Double-click: zoom extents'],
];

interface KeyLike {
    key: string;
    ctrlKey: boolean;
    metaKey?: boolean;
    shiftKey: boolean;
    altKey: boolean;
}

const NAMED: Record<string, string> = {
    delete: 'Delete', insert: 'Insert', home: 'Home', end: 'End', pageup: 'PageUp', pagedown: 'PageDown',
    backspace: 'Backspace',
};

// Canonical combination of a key event, or null for a key that is not bindable.
export function comboOf(e: KeyLike): string | null {
    const ctrl = e.ctrlKey || e.metaKey === true;
    const k = e.key;
    let name: string | null = null;
    // Plus and minus by name, whatever the keyboard layout puts them on (and "=", the plus
    // key without Shift on US keyboards).
    const sign = k === '+' || k === '=' ? 'Plus' : k === '-' || k === '_' ? 'Minus' : null;
    if (sign) return ctrl || e.altKey ? (ctrl ? 'Ctrl+' : '') + (e.altKey ? 'Alt+' : '') + sign : null;
    if (/^F([1-9]|1[0-2])$/.test(k)) name = k;
    else if (NAMED[k.toLowerCase()]) name = NAMED[k.toLowerCase()] ?? null;
    else if (/^[a-zA-Z0-9]$/.test(k)) name = k.toUpperCase();
    else if (k.length === 1 && /^[,./;'[\]\\`]$/.test(k)) name = k;
    if (name === null) return null;
    const fkey = /^F\d+$/.test(name) || name in REVERSE_NAMED;
    // Plain characters (with or without Shift) type commands and values.
    if (!fkey && !ctrl && !e.altKey) return null;
    return (ctrl ? 'Ctrl+' : '') + (e.altKey ? 'Alt+' : '') + (e.shiftKey ? 'Shift+' : '') + name;
}

const REVERSE_NAMED: Record<string, true> = Object.fromEntries(Object.values(NAMED).map((v) => [v, true]));

// Combination typed as text ("ctrl + shift + z", "Shift+Ctrl+Z") in canonical form, or null.
export function parseCombo(text: string): string | null {
    const parts = text.split('+').map((s) => s.trim()).filter((s) => s !== '');
    const key = parts.pop();
    if (key === undefined) return null;
    const mods = new Set(parts.map((m) => m.toLowerCase()));
    for (const m of mods) if (!['ctrl', 'alt', 'shift', 'cmd'].includes(m)) return null;
    const signs: Record<string, string> = { plus: '+', minus: '-' };
    const k = key.length === 1 ? key : signs[key.toLowerCase()] ?? (NAMED[key.toLowerCase()] ?? (/^f([1-9]|1[0-2])$/i.test(key) ? key.toUpperCase() : null));
    if (k === null) return null;
    return comboOf({ key: k, ctrlKey: mods.has('ctrl') || mods.has('cmd'), shiftKey: mods.has('shift'), altKey: mods.has('alt') });
}

// Keys the program keeps for itself: they cannot be bound.
export function reservedCombo(combo: string): string | null {
    if (combo === 'Ctrl+V' || combo === 'Ctrl+Shift+V') return 'Ctrl+V pastes from the system clipboard';
    return null;
}

// First combination bound to a command (for menus), or null.
// In a browser tab a key the browser keeps is passed over.
export function comboFor(map: KeyMap, cmd: string, browser = false): string | null {
    for (const [k, v] of map) if (v === cmd && !(browser && BROWSER_KEPT.includes(k))) return k;
    return null;
}

// Stored form: the full list of bindings. Unknown or broken entries are dropped.
export function keyMapFromJson(v: unknown): Map<string, string> | null {
    if (!Array.isArray(v)) return null;
    const out = new Map<string, string>();
    for (const x of v) {
        if (!Array.isArray(x) || typeof x[0] !== 'string' || typeof x[1] !== 'string') continue;
        const c = parseCombo(x[0]);
        if (c && !reservedCombo(c)) out.set(c, x[1]);
    }
    return out;
}

export function keyMapToJson(map: KeyMap): [string, string][] {
    return [...map];
}
