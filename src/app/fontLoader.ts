// Loads fonts into the font registry (core/fonts.ts): the bundled set at start, user font
// files, and system fonts (desktop: font folders; browser: Local Font Access API where
// it exists). Font references of a drawing are loaded again when it is opened.

import { BUNDLED_FONTS, getFont, loadFontFile, onFontChosen, registerFont, setKnownFonts, type KnownFont, type TextFont } from '../core/fonts';
import type { FontRef } from '../core/types';
import { isTauri } from './platform';

const URLS = import.meta.glob<string>('../../assets/fonts/**/*.{ttf,jhf}', { query: '?url', import: 'default', eager: true });

// License and attribution files of the bundled fonts, shipped beside them in the build.
const LICENSES = import.meta.glob<string>('../../assets/fonts/**/{LICENSE,AUTHORS,hershey.txt}',
    { query: '?url', import: 'default', eager: true });

// Shipped license / attribution file URLs, by path under assets/fonts.
export function fontLicenseUrls(): Record<string, string> {
    const out: Record<string, string> = {};
    for (const [k, v] of Object.entries(LICENSES)) out[k.replace('../../assets/fonts/', '')] = v;
    return out;
}

function bundledUrl(file: string): string | undefined {
    return URLS['../../assets/fonts/' + file];
}

let bundled: Promise<void> | null = null;

// Load every bundled font (once). `onEach` runs after each font is registered.
export function loadBundledFonts(onEach: () => void): Promise<void> {
    bundled ??= Promise.all(BUNDLED_FONTS.map(async (b) => {
        const url = bundledUrl(b.file);
        if (!url) return;
        try {
            const res = await fetch(url);
            if (!res.ok) return;
            registerFont(await loadFontFile(b.file, await res.arrayBuffer(), b.name));
            onEach();
        } catch {
            // A broken bundled font is skipped; texts using it show the fallback.
        }
    })).then(() => undefined);
    return bundled;
}

// Resolves when the bundled fonts are loaded (at once when loading never started).
export function bundledFontsLoaded(): Promise<void> {
    return bundled ?? Promise.resolve();
}

// Font from a user file (TTF / OTF / SVG / JHF).
export async function loadUserFont(fileName: string, bytes: ArrayBuffer): Promise<TextFont> {
    const f = await loadFontFile(fileName, bytes);
    registerFont(f);
    return f;
}

async function tauriInvoke<T>(cmd: string, args?: Record<string, unknown>): Promise<T> {
    const { invoke } = await import('@tauri-apps/api/core');
    return invoke<T>(cmd, args);
}

// Minimal typing of the Local Font Access API (Chromium; not in TypeScript's DOM lib).
interface LocalFontData {
    family: string;
    fullName: string;
    postscriptName: string;
    style: string;
    blob(): Promise<Blob>;
}

export function systemFontsAvailable(): boolean {
    return isTauri() || (typeof window !== 'undefined' && 'queryLocalFonts' in window);
}

// The computer's fonts by their full names; empty when there is no way to list them. The
// browser asks the user first (it needs a click or key press for that).
export async function listSystemFonts(): Promise<KnownFont[]> {
    if (isTauri()) {
        const list = await tauriInvoke<{ name: string; path: string; symbol: boolean }[]>('system_fonts');
        return list.map((f) => ({ ...f, source: 'file' }));
    }
    const q = (window as unknown as { queryLocalFonts?: () => Promise<LocalFontData[]> }).queryLocalFonts;
    if (!q) return [];
    const list = await q.call(window);
    return list.map((f) => ({ name: f.fullName, path: f.postscriptName, source: 'system' }));
}

// Puts the computer's fonts in the font list (Phase 16): at the start on the desktop and
// where the browser has the permission already, else when the list is opened first.
let listed: 'no' | 'asked' | 'yes' = 'no';
export async function offerSystemFonts(changed: () => void, asked: boolean): Promise<void> {
    if (listed === 'yes' || (listed === 'asked' && !asked) || !systemFontsAvailable()) return;
    if (!isTauri() && !asked) {
        const st = await navigator.permissions.query({ name: 'local-fonts' as PermissionName }).catch(() => null);
        if (st?.state !== 'granted') return;
    }
    listed = 'yes';
    const list = await listSystemFonts().catch(() => []); // Refused: the loaded fonts only
    if (!list.length) {
        listed = 'asked';
        return;
    }
    setKnownFonts(list);
    changed();
}

// Load a font of the computer; registered under its name in the list.
export async function loadSystemFont(sf: KnownFont): Promise<TextFont> {
    let font: TextFont;
    if (isTauri()) {
        font = await loadFontFile(sf.path, await tauriInvoke<ArrayBuffer>('read_bytes', { path: sf.path }), sf.name);
    } else {
        const q = (window as unknown as { queryLocalFonts?: (o?: { postscriptNames: string[] }) => Promise<LocalFontData[]> })
            .queryLocalFonts;
        if (!q) throw new Error('System fonts are not available in this browser');
        const [f] = await q.call(window, { postscriptNames: [sf.path] });
        if (!f) throw new Error('Font not found: ' + sf.name);
        font = await loadFontFile(sf.name + '.ttf', await (await f.blob()).arrayBuffer(), sf.name);
    }
    registerFont(font);
    return font;
}

// Loads what is chosen in a font list (once at a time) and redraws.
export function loadChosenFonts(changed: () => void, failed: (text: string) => void): void {
    const busy = new Set<string>();
    onFontChosen((f) => {
        if (busy.has(f.name)) return;
        busy.add(f.name);
        loadSystemFont(f).then(changed, (e: unknown) => { failed('Cannot load the font ' + f.name + ': ' + (e instanceof Error ? e.message : String(e))); })
            .finally(() => { busy.delete(f.name); });
    });
}

// Load the drawing's font references that are not loaded yet. Desktop: from their file
// paths; browser: system fonts where the API allows. Returns the names still missing.
export async function loadFontRefs(refs: readonly FontRef[]): Promise<string[]> {
    const missing: string[] = [];
    for (const r of refs) {
        if (getFont(r.name)) continue;
        try {
            if (isTauri()) {
                const bytes = await tauriInvoke<ArrayBuffer>('read_bytes', { path: r.path });
                registerFont(await loadFontFile(r.path, bytes, r.name));
            } else if (r.source === 'system' && 'queryLocalFonts' in window) {
                await loadSystemFont({ name: r.name, path: r.path, source: 'system' });
            } else {
                missing.push(r.name);
            }
        } catch {
            missing.push(r.name);
        }
    }
    return missing;
}
