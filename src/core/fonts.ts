// Fonts for text entities (SPEC 4.2): outline fonts (TTF / OTF through opentype.js) and
// single-line fonts (Hershey .jhf, SVG fonts, OpenType-SVG single-line fonts). Glyphs
// are contours in font units, y up, origin on the baseline. No DOM: the app loads the
// font bytes and registers them here.

import { parse as parseOpenType, type Font as OtFont, type Glyph as OtGlyph } from 'opentype.js';
import { parsePathData, type Contour, type ContourPart } from './svgpath';
import type { FontRef, Pt } from './types';

export type FontKind = 'outline' | 'single';

export interface FontGlyph {
    advance: number; // Font units
    contours: Contour[];
}

export interface TextFont {
    readonly name: string;
    readonly kind: FontKind;
    readonly capHeight: number; // Font units
    readonly lineHeight: number; // Font units, baseline to baseline
    glyph(ch: string): FontGlyph | null;
    kerning(a: string, b: string): number; // Font units added between a and b
}

// Bundled fonts (assets/fonts, license files beside them; THIRD_PARTY.md).
export interface BundledFont {
    name: string;
    kind: FontKind;
    file: string; // Path under assets/fonts
}

export const BUNDLED_FONTS: readonly BundledFont[] = [
    { name: 'Liberation Sans', kind: 'outline', file: 'liberation/LiberationSans-Regular.ttf' },
    { name: 'Liberation Serif', kind: 'outline', file: 'liberation/LiberationSerif-Regular.ttf' },
    { name: 'Liberation Mono', kind: 'outline', file: 'liberation/LiberationMono-Regular.ttf' },
    { name: 'DejaVu Sans', kind: 'outline', file: 'dejavu/DejaVuSans.ttf' },
    { name: 'Hershey Roman Simplex', kind: 'single', file: 'hershey/rowmans.jhf' },
    { name: 'Hershey Roman Duplex', kind: 'single', file: 'hershey/rowmand.jhf' },
    { name: 'Hershey Roman Triplex', kind: 'single', file: 'hershey/rowmant.jhf' },
    { name: 'Hershey Script Simplex', kind: 'single', file: 'hershey/scripts.jhf' },
    { name: 'Hershey Script Complex', kind: 'single', file: 'hershey/scriptc.jhf' },
    { name: 'Hershey Italic', kind: 'single', file: 'hershey/timesi.jhf' },
    { name: 'Hershey Gothic English', kind: 'single', file: 'hershey/gothiceng.jhf' },
    { name: 'Hershey Gothic German', kind: 'single', file: 'hershey/gothicger.jhf' },
    { name: 'Hershey Gothic Italian', kind: 'single', file: 'hershey/gothicita.jhf' },
    { name: 'Hershey Greek', kind: 'single', file: 'hershey/greek.jhf' },
    { name: 'Hershey Greek Simplex', kind: 'single', file: 'hershey/greeks.jhf' },
    { name: 'Hershey Cyrillic', kind: 'single', file: 'hershey/cyrillic.jhf' },
    { name: 'Hershey Futura Light', kind: 'single', file: 'hershey/futural.jhf' },
];

// Fonts used when a text's font is not available (SPEC 4.2).
export const FALLBACK_FONT: Readonly<Record<FontKind, string>> = {
    outline: 'Liberation Sans',
    single: 'Hershey Roman Simplex',
};

// ---- registry ----

const registry = new Map<string, TextFont>();
let version = 0;

export function registerFont(f: TextFont): void {
    registry.set(f.name, f);
    version++;
}

export function getFont(name: string): TextFont | undefined {
    return registry.get(name);
}

// Fonts of the computer by their full names, not loaded yet: choosing one loads it (Phase 16).
export interface KnownFont {
    name: string;
    path: string; // Desktop: file path; browser: PostScript name
    source: FontRef['source'];
    symbol?: boolean; // Pictures instead of letters
}

const known = new Map<string, KnownFont>();
let load: ((f: KnownFont) => void) | null = null;

export function setKnownFonts(list: readonly KnownFont[]): void {
    known.clear();
    for (const f of list) if (!known.has(f.name)) known.set(f.name, f);
}

export function knownFont(name: string): KnownFont | undefined { return known.get(name); }

// The app's loader; it registers the font when it has read it.
export function onFontChosen(fn: ((f: KnownFont) => void) | null): void { load = fn; }

// A font of the list by name; one that is not loaded yet starts loading (until then its
// texts show the fallback font).
export function chooseFont(name: string): { name: string; kind: FontKind } | null {
    const own = registry.get(name);
    if (own) return { name, kind: own.kind };
    const k = known.get(name);
    if (!k) return null;
    load?.(k);
    return { name, kind: 'outline' };
}

// Names for a font list: the loaded fonts and those of the computer.
export function fontList(extra: Iterable<string> = []): string[] {
    return [...new Set([...registry.keys(), ...known.keys(), ...extra])].sort((a, b) => a.localeCompare(b));
}

// The font references of a drawing with the one a text needs (a font of the computer).
export function withFontRef(refs: readonly FontRef[], name: string, kind: FontKind): FontRef[] | null {
    const k = known.get(name);
    return k && !refs.some((r) => r.name === name) ? [...refs, { name, kind, source: k.source, path: k.path }] : null;
}

export function fontNames(): { name: string; kind: FontKind }[] {
    return [...registry.values()].map((f) => ({ name: f.name, kind: f.kind }));
}

// Changes whenever a font is registered (text shape caches use it).
export function fontsVersion(): number {
    return version;
}

// ---- Hershey .jhf ----

// One glyph per line (long glyphs may continue on following lines): number (5), vertex
// count (3), left and right bounds, then coordinate pairs as letters relative to 'R';
// " R" lifts the pen. Glyph i of a file is character 32 + i. Hershey y points down with
// the baseline at y = 9.
export function parseJhf(text: string, name: string): TextFont {
    const lines = text.split(/\r?\n/);
    const raw: string[] = [];
    let cur = '';
    let need = 0;
    for (const l of lines) {
        if (cur === '') {
            if (l.trim() === '') continue;
            cur = l;
            need = Number(l.slice(5, 8)) * 2 + 8;
        } else {
            cur += l;
        }
        if (cur.length >= need) {
            raw.push(cur);
            cur = '';
        }
    }
    if (cur) raw.push(cur);
    const R = 'R'.charCodeAt(0);
    const glyphs = new Map<string, { left: number; right: number; strokes: Pt[][] }>();
    raw.forEach((g, i) => {
        const left = g.charCodeAt(8) - R, right = g.charCodeAt(9) - R;
        const strokes: Pt[][] = [];
        let s: Pt[] = [];
        for (let k = 10; k + 1 < g.length; k += 2) {
            if (g[k] === ' ' && g[k + 1] === 'R') {
                if (s.length) strokes.push(s);
                s = [];
                continue;
            }
            s.push({ x: g.charCodeAt(k) - R, y: g.charCodeAt(k + 1) - R });
        }
        if (s.length) strokes.push(s);
        glyphs.set(String.fromCharCode(32 + i), { left, right, strokes });
    });
    const h = glyphs.get('H') ?? glyphs.get('A');
    const ys = h ? h.strokes.flat().map((p) => p.y) : [-12, 9];
    const base = Math.max(...ys), top = Math.min(...ys);
    const cap = base - top || 21;
    const out = new Map<string, FontGlyph>();
    for (const [ch, g] of glyphs) {
        const map = (p: Pt): Pt => ({ x: p.x - g.left, y: base - p.y });
        const contours: Contour[] = g.strokes.filter((s) => s.length > 1).map((s) => {
            const parts: ContourPart[] = [];
            for (let i = 0; i + 1 < s.length; i++) parts.push({ k: 'seg', a: map(s[i] ?? { x: 0, y: 0 }), b: map(s[i + 1] ?? { x: 0, y: 0 }) });
            const f = s[0], l = s[s.length - 1];
            return { parts, closed: !!f && !!l && f.x === l.x && f.y === l.y };
        });
        out.set(ch, { advance: g.right - g.left, contours });
    }
    return {
        name, kind: 'single', capHeight: cap, lineHeight: cap * 32 / 21,
        glyph: (ch) => out.get(ch) ?? null,
        kerning: () => 0,
    };
}

// ---- SVG fonts ----

const attr = (tag: string, a: string): string | null => {
    const m = new RegExp('\\s' + a + '\\s*=\\s*("([^"]*)"|\'([^\']*)\')').exec(tag);
    return m ? m[2] ?? m[3] ?? null : null;
};

const XML_ENT: Readonly<Record<string, string>> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: '\'' };
function unescapeXml(s: string): string {
    return s.replace(/&(#x[0-9a-f]+|#\d+|amp|lt|gt|quot|apos);/gi, (_, e: string) => {
        if (e[0] === '#') return String.fromCodePoint(e[1] === 'x' || e[1] === 'X' ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10));
        return XML_ENT[e.toLowerCase()] ?? '';
    });
}

// SVG font (<font><font-face/><glyph unicode d/></font>), font units y up. Treated as a
// single-line font (SPEC 4.2: plotter fonts); closed contours stay closed.
export function parseSvgFont(text: string, nameOverride?: string): TextFont {
    const fontTag = /<font[\s>][^>]*>/.exec(text)?.[0] ?? '';
    const faceTag = /<font-face[\s>][^>]*>/.exec(text)?.[0] ?? '';
    const defAdv = Number(attr(fontTag, 'horiz-adv-x') ?? '0');
    const upm = Number(attr(faceTag, 'units-per-em') ?? '1000');
    const ascent = Number(attr(faceTag, 'ascent') ?? String(upm * 0.8));
    const descent = Number(attr(faceTag, 'descent') ?? String(-upm * 0.2));
    const glyphs = new Map<string, FontGlyph>();
    for (const m of text.matchAll(/<glyph[\s][^>]*>/g)) {
        const tag = m[0];
        const u = attr(tag, 'unicode');
        if (u === null) continue;
        const d = attr(tag, 'd');
        glyphs.set(unescapeXml(u), { advance: Number(attr(tag, 'horiz-adv-x') ?? String(defAdv)), contours: safePath(d) });
    }
    const capAttr = attr(faceTag, 'cap-height');
    const cap = capAttr !== null ? Number(capAttr) : glyphTop(glyphs.get('H')) ?? ascent * 0.9;
    const name = nameOverride ?? attr(faceTag, 'font-family') ?? attr(fontTag, 'id') ?? 'SVG font';
    return {
        name, kind: 'single', capHeight: cap, lineHeight: (ascent - descent) * 1.15,
        glyph: (ch) => glyphs.get(ch) ?? null,
        kerning: () => 0,
    };
}

function safePath(d: string | null): Contour[] {
    try {
        return d ? parsePathData(d) : [];
    } catch {
        return []; // A broken glyph path draws nothing
    }
}

function glyphTop(g: FontGlyph | undefined): number | null {
    if (!g) return null;
    let top = -Infinity;
    for (const c of g.contours) for (const p of c.parts) top = Math.max(top, p.k === 'seg' ? Math.max(p.a.y, p.b.y) : Math.max(p.p0.y, p.p3.y));
    return Number.isFinite(top) ? top : null;
}

// ---- OpenType (outline) and OpenType-SVG (single-line) ----

function otContours(g: OtGlyph): Contour[] {
    const out: Contour[] = [];
    let cur: Contour | null = null;
    let pos: Pt = { x: 0, y: 0 }, start: Pt = { x: 0, y: 0 };
    const lerp = (a: Pt, b: Pt, t: number): Pt => ({ x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t });
    for (const c of g.path.commands) {
        if (c.type === 'M') {
            cur = { parts: [], closed: false };
            out.push(cur);
            pos = start = { x: c.x, y: c.y };
            continue;
        }
        if (!cur) continue;
        if (c.type === 'Z') {
            if (pos.x !== start.x || pos.y !== start.y) cur.parts.push({ k: 'seg', a: pos, b: start });
            cur.closed = true;
            pos = start;
            continue;
        }
        const b = { x: c.x, y: c.y };
        if (c.type === 'L') {
            if (b.x !== pos.x || b.y !== pos.y) cur.parts.push({ k: 'seg', a: pos, b });
        } else if (c.type === 'C') {
            cur.parts.push({ k: 'cubic', p0: pos, p1: { x: c.x1, y: c.y1 }, p2: { x: c.x2, y: c.y2 }, p3: b });
        } else {
            const q = { x: c.x1, y: c.y1 };
            cur.parts.push({ k: 'cubic', p0: pos, p1: lerp(pos, q, 2 / 3), p2: lerp(b, q, 2 / 3), p3: b });
        }
        pos = b;
    }
    return out.filter((k) => k.parts.length > 0);
}

function otName(f: OtFont): string {
    const en = f.getEnglishName('fontFamily');
    if (en) return en;
    const fam = f.names.windows?.fontFamily ?? f.names.macintosh?.fontFamily ?? f.names.unicode?.fontFamily;
    return fam ? Object.values(fam)[0] ?? 'Font' : 'Font';
}

function isGzip(b: Uint8Array): boolean {
    return b[0] === 0x1f && b[1] === 0x8b;
}

async function gunzip(b: Uint8Array): Promise<Uint8Array> {
    const ds = new DecompressionStream('gzip');
    const stream = new Blob([b as Uint8Array<ArrayBuffer>]).stream().pipeThrough(ds);
    return new Uint8Array(await new Response(stream).arrayBuffer());
}

// Paths of glyph `index` in an OpenType-SVG document (element id="glyph<index>" and the
// paths inside it). SVG glyph coordinates are y down from the baseline.
function svgGlyphContours(doc: string, index: number): Contour[] {
    const idRe = new RegExp('<([a-zA-Z]+)[^>]*\\sid\\s*=\\s*["\']glyph' + index + '["\'][^>]*?(/?)>');
    const m = idRe.exec(doc);
    if (!m) return [];
    const tag = m[1] ?? '';
    let body: string;
    if (m[2] === '/') body = m[0];
    else {
        const end = doc.indexOf('</' + tag + '>', m.index);
        body = doc.slice(m.index, end < 0 ? undefined : end);
    }
    const out: Contour[] = [];
    for (const p of body.matchAll(/<path[\s][^>]*>/g)) {
        const d = attr(p[0], 'd');
        if (!d) continue;
        try {
            out.push(...parsePathData(d, (q) => ({ x: q.x, y: 0 - q.y }))); // 0 - y: no -0
        } catch {
            // Skip a broken path
        }
    }
    return out;
}

// Load a TTF / OTF. A font with an SVG table is a single-line font read from that table
// (OpenType-SVG, e.g. Relief SingleLine); otherwise an outline font.
export async function loadOpenType(bytes: ArrayBuffer, nameOverride?: string): Promise<TextFont> {
    const f = parseOpenType(bytes);
    const name = nameOverride ?? otName(f);
    const capHeight = f.tables.os2?.sCapHeight || f.unitsPerEm * 0.7;
    const lineHeight = (f.ascender - f.descender) + (f.tables.hhea?.lineGap ?? 0);
    const svg = f.tables.svg;
    const cache = new Map<string, FontGlyph | null>();
    if (svg && svg.size > 0) {
        const docs = new Map<Uint8Array, string>();
        for (const b of new Set(svg.values())) docs.set(b, new TextDecoder().decode(isGzip(b) ? await gunzip(b) : b));
        return {
            name, kind: 'single', capHeight, lineHeight,
            glyph: (ch) => {
                if (cache.has(ch)) return cache.get(ch) ?? null;
                const idx = f.charToGlyphIndex(ch);
                const b = svg.get(idx);
                const doc = b ? docs.get(b) : undefined;
                const g = idx > 0 ? { advance: f.glyphs.get(idx).advanceWidth ?? 0, contours: doc ? svgGlyphContours(doc, idx) : [] } : null;
                cache.set(ch, g);
                return g;
            },
            kerning: () => 0,
        };
    }
    return {
        name, kind: 'outline', capHeight, lineHeight,
        glyph: (ch) => {
            if (cache.has(ch)) return cache.get(ch) ?? null;
            const idx = f.charToGlyphIndex(ch);
            const og = idx > 0 ? f.glyphs.get(idx) : null;
            const g = og ? { advance: og.advanceWidth ?? 0, contours: otContours(og) } : null;
            cache.set(ch, g);
            return g;
        },
        kerning: (a, b) => {
            try {
                return f.getKerningValue(f.charToGlyph(a), f.charToGlyph(b));
            } catch {
                return 0;
            }
        },
    };
}

// Load a font file by its name: .jhf, .svg or TTF / OTF.
export async function loadFontFile(fileName: string, bytes: ArrayBuffer, nameOverride?: string): Promise<TextFont> {
    const lower = fileName.toLowerCase();
    if (lower.endsWith('.jhf')) return parseJhf(new TextDecoder().decode(bytes), nameOverride ?? fileName.replace(/^.*[\\/]/, '').replace(/\.jhf$/i, ''));
    if (lower.endsWith('.svg')) return parseSvgFont(new TextDecoder().decode(bytes), nameOverride);
    return loadOpenType(bytes, nameOverride);
}
