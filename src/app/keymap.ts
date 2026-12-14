// Keyboard shortcuts (SPEC 3.2, SPEC 18: all shortcuts are configurable). A key combination
// is written "Ctrl+Shift+Z", "Alt+X", "F8", "Delete". Single letters, digits and Shift+letter
// are not bindable: they type command codes and values. Esc, Enter, Space, Tab and the
// arrow keys are fixed (cancel, finish, pan / pending keys, value boxes, nudge), and so is
// Ctrl+V (it reads the system clipboard through the browser's paste event). No DOM.

export type KeyMap = ReadonlyMap<string, string>; // Combination -> command id

export const DEFAULT_KEYS: readonly (readonly [string, string])[] = [
    ['Ctrl+Z', 'oo'], ['Ctrl+Y', 'uu'], ['Ctrl+Shift+Z', 'uu'],
    ['Ctrl+C', 'cp'], ['Ctrl+X', 'cut'], ['Ctrl+A', 'ta'], ['Ctrl+D', 'duplicate'],
    ['Ctrl+S', 'save'], ['Ctrl+Shift+S', 'saveas'], ['Ctrl+O', 'open'], ['Ctrl+N', 'new'],
    ['Ctrl+W', 'close'], ['Ctrl+Q', 'quit'], ['Ctrl+G', 'group'], ['Ctrl+Shift+G', 'ungroup'],
    ['F8', 'readout'], ['Delete', 'er'], ['F5', 'rot+'], ['F6', 'rot-'],
];

export function defaultKeyMap(): Map<string, string> {
    return new Map(DEFAULT_KEYS);
}

// Fixed keys shown in the shortcut editor (not editable).
export const FIXED_KEYS: readonly (readonly [string, string])[] = [
    ['Ctrl+V', 'Paste'], ['Esc', 'Cancel step / leave tool / clear selection'], ['Enter', 'Finish / repeat'],
    ['Space', 'Pan while held; pending keys'], ['Arrows', 'Nudge the selection (Shift: 10x)'], ['Tab', 'Value boxes'],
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
    if (/^F([1-9]|1[0-2])$/.test(k)) name = k;
    else if (NAMED[k.toLowerCase()]) name = NAMED[k.toLowerCase()] ?? null;
    else if (/^[a-zA-Z0-9]$/.test(k)) name = k.toUpperCase();
    else if (k.length === 1 && /^[-=,./;'[\]\\`]$/.test(k)) name = k;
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
    const k = key.length === 1 ? key : (NAMED[key.toLowerCase()] ?? (/^f([1-9]|1[0-2])$/i.test(key) ? key.toUpperCase() : null));
    if (k === null) return null;
    return comboOf({ key: k, ctrlKey: mods.has('ctrl') || mods.has('cmd'), shiftKey: mods.has('shift'), altKey: mods.has('alt') });
}

// Keys the program keeps for itself: they cannot be bound.
export function reservedCombo(combo: string): string | null {
    if (combo === 'Ctrl+V' || combo === 'Ctrl+Shift+V') return 'Ctrl+V pastes from the system clipboard';
    return null;
}

// First combination bound to a command (for menus), or null.
export function comboFor(map: KeyMap, cmd: string): string | null {
    for (const [k, v] of map) if (v === cmd) return k;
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
