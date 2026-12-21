// Smart texts (owner 2026-12-21): =.date, =.time, =.saved, =.filename, =.path, =.author, =.scale and
// =.param(...) in a text show their values on the canvas, in exports and in print; the file keeps
// the codes and the time of the last save (format 9); parameters in texts follow renames, parts
// and paste; the list after "=" and the one of the text dialog.

import { readFileSync } from 'node:fs';
import { Ajv2020 } from 'ajv/dist/2020.js';
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { Actions } from '../../src/app/actions';
import { Autosaver, MemoryStore } from '../../src/app/autosave';
import { Editor } from '../../src/app/editor';
import { defaultPrefs, loadPrefs, savePrefs } from '../../src/app/prefs';
import { PrintPreview } from '../../src/app/printCmds';
import { getProperties } from '../../src/app/properties';
import { newTextDialog } from '../../src/app/textCmds';
import { Drawing } from '../../src/core/drawing';
import { BUNDLED_FONTS, loadFontFile, registerFont } from '../../src/core/fonts';
import { pasteDrawing } from '../../src/core/paste';
import { contentFromSelection } from '../../src/core/parts';
import { formatDate, hasSmart, literalText, setTextInfo, shownText, smartItems, smartProblem, suggestSmart } from '../../src/core/smartText';
import { textLayout } from '../../src/core/text';
import type { Id } from '../../src/core/types';
import { writeDxf } from '../../src/io/dxf/writer';
import { exportGeometry } from '../../src/io/exportGeom';
import { clipText, parseClipText } from '../../src/io/p2d/clip';
import { fileHash } from '../../src/io/p2d/partFile';
import { parseP2d } from '../../src/io/p2d/reader';
import { writeP2d } from '../../src/io/p2d/writer';
import { addLine } from '../../src/tools/create';
import { answerDialog, currentDialog } from '../../src/ui/dialog';
import { FakeDesktop } from './fakeDesktop';

const T1 = new Date(2026, 11, 21, 9, 5, 7).getTime(); // Local time, as the texts show it
const T2 = new Date(2026, 11, 22, 14, 30, 0).getTime();
const tick = (): Promise<void> => new Promise((r) => { setTimeout(r, 0); });

beforeAll(async () => {
    const b = BUNDLED_FONTS.find((f) => f.name === 'Liberation Sans');
    if (!b) throw new Error('no font');
    const buf = readFileSync('assets/fonts/' + b.file);
    registerFont(await loadFontFile(b.file, buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength), b.name));
});

function addText(d: Drawing, text: string, x = 0, y = 0): Id {
    let id = 0;
    d.transact('t', (tx) => {
        id = tx.addEntity({ type: 'text', p: tx.addPoint(x, y), text, font: 'Liberation Sans', fontKind: 'outline', height: 5, angle: 0,
            spacing: 0, lineSpacing: 1, halign: 'left', valign: 'baseline' });
    });
    return id;
}

const textOf = (d: Drawing, id: Id): string => { const e = d.entity(id); return e?.type === 'text' ? e.text : ''; };
const shown = (d: Drawing, id: Id): string => { const e = d.entity(id); return e?.type === 'text' ? textLayout(d, e).lines.join('\n') : ''; };

function setup(): { ed: Editor; pf: FakeDesktop; act: Actions; at: { now: number } } {
    const ed = new Editor();
    const at = { now: T1 };
    ed.clock = () => at.now;
    ed.view.setSize(1000, 800);
    const pf = new FakeDesktop();
    const store = new MemoryStore();
    const act = new Actions(ed, pf, new Autosaver(store, () => ({ drawing: ed.rootDrawing, name: ed.fileName })), store);
    ed.refreshTexts();
    ed.changed();
    return { ed, pf, act, at };
}

describe('codes and values', () => {
    let d: Drawing;
    beforeEach(() => {
        d = new Drawing();
        d.transact('p', (tx) => { tx.setParams([{ name: 'L', expr: '25' }, { name: 'W', expr: 'L/3' }]); });
        setTextInfo({ now: T1, savedAt: T2, fileName: 'bracket.p2d', path: 'C:\\d\\bracket.p2d', author: 'A. Maker', scale: '1:10' });
    });

    it('every code shows its value, also in the middle of a text and on several lines', () => {
        expect(shownText(d, 'Date =.date, =.time\nSaved: =.saved')).toBe('Date 2026-12-21, 09:05\nSaved: 2026-12-22 14:30');
        expect(shownText(d, '=.filename|=.filename(noext)|=.path|=.author|=.scale'))
            .toBe('bracket.p2d|bracket|C:\\d\\bracket.p2d|A. Maker|1:10');
        expect(shownText(d, 'L=.param(L) W=.param(W) =.param(W, 1) =.param(max(L, W)*2, 2)')).toBe('L25 W8.333 8.3 50.00');
        expect(shownText(d, '=.FileName_rev2')).toBe('bracket.p2d_rev2');
        expect(shownText(d, '=.date()x')).toBe('2026-12-21x');
    });

    it('date formats: m is the month, the minutes next to hours or seconds', () => {
        expect(formatDate(T1, 'd.m.yyyy h:mm')).toBe('21.12.2026 9:05');
        expect(formatDate(T1, 'dd/mm/yy hh:mm:ss')).toBe('21/12/26 09:05:07');
        expect(formatDate(T1, 'm:ss')).toBe('5:07');
        expect(formatDate(T1, 'today')).toBeNull();
        expect(formatDate(T1, '...')).toBeNull();
        expect(shownText(d, '=.saved(d.m.yyyy)')).toBe('22.12.2026');
    });

    it('what means nothing stays as typed, with the reason for the dialog', () => {
        for (const t of ['R=5', '=5', 'a = .5', '=.dates', '=.', '=.foo(1)', '=.param(X)', '=.param', '=.date(today)', '=.param(L']) {
            expect(shownText(d, t)).toBe(t);
        }
        expect(smartProblem(d, 'R=5')).toBeNull();
        expect(smartProblem(d, 'a =.param(X)')).toMatch(/^=\.param\(X\): .*X/);
        expect(smartProblem(d, '=.date(today)')).toMatch(/format "today" is not known/);
        expect(shownText(d, '=.filename(old)')).toBe('bracket.p2d(old)');
        setTextInfo({ now: T1, savedAt: null, fileName: 'untitled.p2d', path: 'untitled.p2d', author: '', scale: '1:1' });
        expect(shownText(d, '=.saved')).toBe('not saved');
        expect(shownText(d, 'By =.author')).toBe('By =.author');
        expect(smartProblem(d, '=.author')).toMatch(/Preferences/);
    });

    it('==.date shows =.date; literalText makes a text show itself', () => {
        expect(shownText(d, 'Type ==.date')).toBe('Type =.date');
        for (const t of ['x =.date y', '==.param(L)', 'R=5', '=.foo']) expect(shownText(d, literalText(t))).toBe(t);
        expect(hasSmart('==.date')).toBe(false);
    });

    it('the list after "=" narrows while typing and closes for other text', () => {
        const items = smartItems(d);
        const codes = (t: string, at = t.length): string[] => suggestSmart(t, at, items).list.map((i) => i.code);
        expect(codes('Date: =')).toEqual(items.map((i) => i.code));
        expect(codes('Date: =.da')).toEqual(['=.date', '=.date(d.m.yyyy)']);
        expect(codes('=.param(')).toEqual(['=.param(L)', '=.param(W)']);
        expect(codes('=.path')).toEqual([]); // Complete
        for (const t of ['R=5', 'R= ', 'abc', '==.da', '']) expect(codes(t)).toEqual([]);
        expect(suggestSmart('a =.da b', 6, items)).toMatchObject({ from: 2, to: 6 });
        expect(items.find((i) => i.code === '=.filename')).toMatchObject({ value: 'bracket.p2d' });
        expect(items.find((i) => i.code === '=.param(L)')).toMatchObject({ value: '25' });
    });
});

describe('in the drawing', () => {
    it('the box follows the value; a parameter change shows at once', () => {
        const { ed } = setup();
        ed.setParam('L', '1');
        const id = addText(ed.drawing, '=.param(L)');
        const w = (): number => { const e = ed.drawing.entity(id); return e?.type === 'text' ? textLayout(ed.drawing, e).box[1].x : 0; };
        const before = w();
        ed.setParam('L', '1000');
        expect(shown(ed.drawing, id)).toBe('1000');
        expect(w()).toBeGreaterThan(before * 3);
    });

    it('renaming a parameter follows in texts; a used one is not deleted', () => {
        const { ed } = setup();
        ed.setParam('L', '12');
        const id = addText(ed.drawing, 'Len =.param(L*2, 1) L');
        expect(ed.deleteParam('L')).toBe(false);
        expect(ed.messages.at(-1)?.text).toMatch(/used by text/);
        expect(ed.renameParam('L', 'Len')).toBe(true);
        expect(textOf(ed.drawing, id)).toBe('Len =.param(Len*2, 1) L');
        expect(shown(ed.drawing, id)).toBe('Len 24.0 L');
    });

    it('a part and a paste take the parameters of their texts along', () => {
        const { ed } = setup();
        ed.setParam('L', '12');
        ed.setParam('other', '1');
        const id = addText(ed.drawing, '=.param(L)');
        expect(contentFromSelection(ed.drawing, [id], { x: 0, y: 0 }).content.params).toEqual([{ name: 'L', expr: '12' }]);
        const src = parseClipText(clipText(ed.drawing, [id], { x: 0, y: 0 }));
        if (!src) throw new Error('no clip');
        const d = new Drawing();
        d.transact('p', (tx) => { tx.setParams([{ name: 'L', expr: '99' }]); });
        let made: Id[] = [];
        d.transact('paste', (tx) => { made = pasteDrawing(tx, src, { x: 0, y: 0 }).entities; });
        expect(textOf(d, made[0] ?? 0)).toBe('=.param(L_2)');
        expect(shown(d, made[0] ?? 0)).toBe('12');
    });

    it('DXF, SVG and PDF geometry and Explode get the value', () => {
        const { ed } = setup();
        ed.fileName = 'plate.p2d';
        ed.changed();
        const id = addText(ed.drawing, '=.filename\n=.date');
        const dxf = writeDxf(ed.drawing, { version: 'R2000' }).text;
        expect(dxf).toContain('plate.p2d');
        expect(dxf).toContain('2026-12-21');
        expect(dxf).not.toContain('=.');
        const lit = new Drawing();
        addText(lit, 'plate.p2d\n2026-12-21');
        expect(exportGeometry(ed.drawing).items.map((i) => i.shape)).toEqual(exportGeometry(lit).items.map((i) => i.shape));
        ed.setSelection([id]);
        const n = exportGeometry(lit).items.length;
        ed.explodeSelection();
        expect([...ed.drawing.entities()].map((e) => e.type)).toEqual(Array(n).fill('polyline'));
    });

    it('Properties keep the code', () => {
        const { ed } = setup();
        const id = addText(ed.drawing, '=.filename');
        expect(getProperties(ed.drawing, new Set([id])).find((f) => f.key === 'text')).toMatchObject({ value: '=.filename', smart: true });
    });
});

describe('file, save and tabs', () => {
    it('Save writes its time, which =.saved shows; the date moves on without an unsaved change', async () => {
        const { ed, pf, act, at } = setup();
        const id = addText(ed.drawing, '=.saved =.filename =.path =.date');
        expect(shown(ed.drawing, id)).toBe('not saved untitled.p2d untitled.p2d 2026-12-21');
        pf.nextSave = 'C:/d/a.p2d';
        at.now = T2;
        expect(await act.save(false)).toBe(true);
        expect(shown(ed.drawing, id)).toBe('2026-12-22 14:30 a.p2d C:/d/a.p2d 2026-12-22');
        expect(ed.drawing.dirty).toBe(false);
        const text = pf.files.get('C:/d/a.p2d') ?? '';
        expect(text).toContain('"saved": "' + new Date(T2).toISOString().slice(0, 19) + 'Z"');
        expect(text).toContain('=.saved =.filename');
        // Opened again later: the same save time
        at.now = T2 + 5 * 86400000;
        const other = setup();
        other.at.now = at.now;
        other.act.openText(text, { name: 'b.p2d', handle: null, path: 'C:/d/b.p2d' });
        expect(shown(other.ed.drawing, id)).toBe('2026-12-22 14:30 b.p2d C:/d/b.p2d 2026-12-27');
        expect(other.ed.drawing.dirty).toBe(false);
    });

    it('a cancelled or failed Save keeps the time before', async () => {
        const { ed, pf, act } = setup();
        addText(ed.drawing, 'x');
        expect(await act.save(false)).toBe(false); // No name chosen
        expect(ed.drawing.savedAt).toBeNull();
        vi.spyOn(pf, 'save').mockRejectedValue(new Error('disk full'));
        await expect(act.save(false)).rejects.toThrow('disk full');
        expect(ed.drawing.savedAt).toBeNull();
    });

    it('each tab shows its own file name', async () => {
        const { ed, act } = setup();
        const one = addText(ed.drawing, '=.filename');
        await act.newDrawing();
        const two = addText(ed.drawing, '=.filename');
        expect(shown(ed.drawing, two)).toBe('untitled-2.p2d');
        act.tabs.show(0);
        expect(shown(ed.drawing, one)).toBe('untitled.p2d');
    });

    it('format 9: valid by the schema; "saved" is checked; texts of version 8 that look like codes keep their looks', () => {
        const d = new Drawing();
        const id = addText(d, 'a =.date');
        d.savedAt = Date.UTC(2026, 11, 21, 8, 30, 0);
        const text = writeP2d(d);
        expect(text).toContain('"saved": "2026-12-21T08:30:00Z",\n"settings"');
        expect(writeP2d(parseP2d(text))).toBe(text);
        const ok = new Ajv2020({ allErrors: true }).compile(JSON.parse(readFileSync('src/io/p2d/p2d-v9.schema.json', 'utf8')) as object);
        expect(ok(JSON.parse(text)), JSON.stringify(ok.errors)).toBe(true);
        expect(() => parseP2d(text.replace('T08:30:00Z', ''))).toThrow('"saved" must be a time');
        const old = parseP2d(writeP2d((() => { d.savedAt = null; return d; })()).replace('"version": 9', '"version": 8'));
        expect(textOf(old, id)).toBe('a ==.date');
        expect(shown(old, id)).toBe('a =.date');
        // The time of a save does not make a library part a new version
        expect(fileHash(text)).toBe(fileHash(writeP2d(d)));
    });
});

describe('scale', () => {
    it('1:1 on the canvas, the scale of the sheet in the print preview, and back', () => {
        const { ed } = setup();
        ed.drawing.transact('l', (tx) => { addLine(tx, { x: 0, y: 0 }, { x: 1500, y: 0 }); });
        const id = addText(ed.drawing, '=.scale', 10, 10);
        const same = (text: string): boolean => {
            const lit = new Drawing();
            lit.transact('l', (tx) => { addLine(tx, { x: 0, y: 0 }, { x: 1500, y: 0 }); });
            addText(lit, text, 10, 10);
            return JSON.stringify(exportGeometry(lit).items.map((i) => i.shape)) === JSON.stringify(ed.print?.geom.items.map((i) => i.shape));
        };
        expect(shown(ed.drawing, id)).toBe('1:1');
        ed.openPrint();
        ed.print?.set({ scale: 1 / 10 });
        expect(same('1:10')).toBe(true);
        expect(shown(ed.drawing, id)).toBe('1:10');
        ed.print?.fit();
        expect(ed.print?.setup.scale).toBeCloseTo(190 / 1500, 6);
        expect(same('1:7.895')).toBe(true);
        ed.closePrint();
        expect(shown(ed.drawing, id)).toBe('1:1');
    });

    it('printing takes the time of the printing', async () => {
        const { ed, at } = setup();
        addText(ed.drawing, '=.date');
        ed.openPrint();
        const before = JSON.stringify(ed.print?.geom.items);
        at.now = T2;
        await (ed.print as PrintPreview).print(() => Promise.resolve());
        expect(JSON.stringify(ed.print?.geom.items)).not.toBe(before);
    });

    it('a PDF fitted to the page shows its scale', async () => {
        const { ed, act } = setup();
        ed.drawing.transact('l', (tx) => { addLine(tx, { x: 0, y: 0 }, { x: 1900, y: 0 }); });
        const id = addText(ed.drawing, '=.scale', 10, 10);
        const seen: string[] = [];
        const real = ed.atTextScale.bind(ed);
        vi.spyOn(ed, 'atTextScale').mockImplementation((k, f) => real(k, () => { seen.push(shown(ed.drawing, id)); return f(); }));
        const p = act.io.exportPdf();
        await tick();
        answerDialog('ok', undefined, { page: 'A4', orient: 'portrait', scale: 'fit', margin: '10' });
        await p;
        expect(seen).toEqual(['1:10']);
        expect(shown(ed.drawing, id)).toBe('1:1');
    });
});

describe('text dialog and preferences', () => {
    it('lists the smart texts, says what the text shows and what is wrong', async () => {
        const { ed } = setup();
        ed.setParam('L', '12');
        ed.submit('te');
        void newTextDialog(ed);
        await tick();
        const spec = currentDialog();
        expect(spec?.fields?.find((f) => f.key === 'text')?.smart?.map((s) => s.code)).toContain('=.param(L)');
        expect(spec?.onChange?.({ text: 'L: =.param(L)' })).toBe('Shows: L: 12');
        expect(spec?.onChange?.({ text: '=.param(X)' })).toMatch(/^=\.param\(X\): /);
        expect(spec?.onChange?.({ text: 'plain' })).toBe('');
        answerDialog('cancel');
        await tick();
    });

    it('the author is kept in the preferences', () => {
        const m = new Map<string, string>();
        const st = { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => { m.set(k, v); } };
        expect(loadPrefs(st).prefs.author).toBe('');
        savePrefs(st, { ...defaultPrefs(), author: 'A. Maker' }, new Map());
        const p = loadPrefs(st).prefs;
        expect(p.author).toBe('A. Maker');
        const { ed } = setup();
        ed.setPrefs(p);
        expect(shown(ed.drawing, addText(ed.drawing, '=.author'))).toBe('A. Maker');
    });
});
