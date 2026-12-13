// Loads fonts into the font registry (core/fonts.ts): the bundled set at start, user font
// files, and system fonts (desktop: font folders; browser: Local Font Access API where
// it exists). Font references of a drawing are loaded again when it is opened.

import { BUNDLED_FONTS, getFont, loadFontFile, registerFont, type TextFont } from '../core/fonts';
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

export interface SystemFont {
    name: string; // Shown in the list (file name on the desktop, full name in the browser)
    path: string; // Desktop: file path; browser: PostScript name
}

export function systemFontsAvailable(): boolean {
    return isTauri() || (typeof window !== 'undefined' && 'queryLocalFonts' in window);
}

// List of system fonts; empty when there is no way to list them.
export async function listSystemFonts(): Promise<SystemFont[]> {
    if (isTauri()) {
        const files = await tauriInvoke<string[]>('system_fonts');
        return files.map((p) => ({ name: p.replace(/^.*[\\/]/, ''), path: p }));
    }
    const q = (window as unknown as { queryLocalFonts?: () => Promise<LocalFontData[]> }).queryLocalFonts;
    if (!q) return [];
    const list = await q.call(window);
    return list.map((f) => ({ name: f.fullName, path: f.postscriptName }));
}

// Load a system font from the list; registered under its family name (desktop) or full name.
export async function loadSystemFont(sf: SystemFont): Promise<TextFont> {
    if (isTauri()) {
        const bytes = await tauriInvoke<ArrayBuffer>('read_bytes', { path: sf.path });
        return loadUserFont(sf.path, bytes);
    }
    const q = (window as unknown as { queryLocalFonts?: (o?: { postscriptNames: string[] }) => Promise<LocalFontData[]> })
        .queryLocalFonts;
    if (!q) throw new Error('System fonts are not available in this browser');
    const [f] = await q.call(window, { postscriptNames: [sf.path] });
    if (!f) throw new Error('Font not found: ' + sf.name);
    const font = await loadFontFile(sf.name + '.ttf', await (await f.blob()).arrayBuffer(), f.fullName);
    registerFont(font);
    return font;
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
                await loadSystemFont({ name: r.name, path: r.path });
            } else {
                missing.push(r.name);
            }
        } catch {
            missing.push(r.name);
        }
    }
    return missing;
}
