// Phase 7 font loading in the app: system fonts through the Local Font Access API
// (browser), font references of a drawing loaded on open, and the missing-font warning.

import { readFileSync } from 'node:fs';
import { afterEach, beforeAll, describe, expect, it } from 'vitest';
import { Editor } from '../../src/app/editor';
import { listSystemFonts, loadFontRefs, loadSystemFont, systemFontsAvailable } from '../../src/app/fontLoader';
import { Drawing } from '../../src/core/drawing';
import { BUNDLED_FONTS, getFont, loadFontFile, registerFont } from '../../src/core/fonts';

const bytes = (path: string): ArrayBuffer => {
    const b = readFileSync(path);
    return b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength);
};

beforeAll(async () => {
    for (const b of BUNDLED_FONTS) registerFont(await loadFontFile(b.file, bytes('assets/fonts/' + b.file), b.name));
});

const g = globalThis as unknown as { window?: unknown };
afterEach(() => { delete g.window; });

// A fake Local Font Access API serving one font file under a system name.
function fakeLocalFonts(): void {
    const file = bytes('assets/fonts/liberation/LiberationSerif-Regular.ttf');
    const font = { family: 'Office Serif', fullName: 'Office Serif Regular', postscriptName: 'OfficeSerif-Regular',
        style: 'Regular', blob: () => Promise.resolve(new Blob([file])) };
    g.window = { queryLocalFonts: (o?: { postscriptNames: string[] }) =>
        Promise.resolve(!o || o.postscriptNames.includes(font.postscriptName) ? [font] : []) };
}

describe('system fonts (browser, Local Font Access API)', () => {
    it('lists and loads system fonts where the API exists; none without it', async () => {
        g.window = {};
        expect(systemFontsAvailable()).toBe(false);
        expect(await listSystemFonts()).toEqual([]);
        fakeLocalFonts();
        expect(systemFontsAvailable()).toBe(true);
        const list = await listSystemFonts();
        expect(list).toEqual([{ name: 'Office Serif Regular', path: 'OfficeSerif-Regular', source: 'system' }]);
        const f = await loadSystemFont(list[0] ?? { name: '', path: '', source: 'system' });
        expect(f.name).toBe('Office Serif Regular');
        expect(f.kind).toBe('outline');
        expect(getFont('Office Serif Regular')?.glyph('A')?.contours.length).toBeGreaterThan(0);
    });

    it('font references of a drawing: system fonts load again, browser file fonts are reported missing', async () => {
        fakeLocalFonts();
        const missing = await loadFontRefs([
            { name: 'Other Serif', kind: 'outline', source: 'system', path: 'OfficeSerif-Regular' },
            { name: 'From File', kind: 'single', source: 'file', path: 'plot.svg' },
        ]);
        expect(missing).toEqual(['From File']);
    });
});

describe('missing font warning', () => {
    it('opening a drawing whose texts use an unloaded font warns and names the fonts', async () => {
        const d = new Drawing();
        d.transact('t', (tx) => {
            for (const font of ['Gone Sans', 'Liberation Sans']) {
                tx.addEntity({ type: 'text', p: tx.addPoint(0, 0), text: 'x', font, fontKind: 'outline', height: 5, angle: 0,
                    spacing: 0, lineSpacing: 1, halign: 'left', valign: 'baseline' });
            }
        });
        const ed = new Editor();
        ed.setDrawing(d, 'x.p2d');
        await new Promise((r) => setTimeout(r, 0));
        await new Promise((r) => setTimeout(r, 0));
        const warn = ed.messages.filter((m) => m.level === 'warn').map((m) => m.text);
        expect(warn).toEqual(['Missing fonts, shown with a fallback font: Gone Sans. Choose another font in their properties, or load the font file (Draw > Text > Load font file).']);
    });
});
