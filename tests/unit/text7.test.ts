// Phase 7 text: fonts (bundled outline + Hershey, SVG fonts, OpenType-SVG single-line),
// layout (height, angle, spacing, alignment, multi-line), TE / MT, properties, missing
// font fallback, font references in the file, text to curves, transforms.

import { readFileSync } from 'node:fs';
import { Ajv2020 } from 'ajv/dist/2020.js';
import { Font, Glyph, Path } from 'opentype.js';
import { beforeAll, describe, expect, it } from 'vitest';
import { Editor } from '../../src/app/editor';
import { applyProperty, getProperties } from '../../src/app/properties';
import { Drawing } from '../../src/core/drawing';
import { BUNDLED_FONTS, getFont, loadFontFile, loadOpenType, parseSvgFont, registerFont } from '../../src/core/fonts';
import { parsePathData } from '../../src/core/svgpath';
import { layoutText, textLayout } from '../../src/core/text';
import { applyTransform, mirror, planTransform, rotate, scale } from '../../src/core/transform';
import type { Id, Pt, TextEnt } from '../../src/core/types';
import { parseP2d } from '../../src/io/p2d/reader';
import { writeP2d } from '../../src/io/p2d/writer';
import { answerDialog, currentDialog } from '../../src/ui/dialog';

beforeAll(async () => {
    for (const b of BUNDLED_FONTS) {
        const buf = readFileSync('assets/fonts/' + b.file);
        registerFont(await loadFontFile(b.file, buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength), b.name));
    }
});

type Style = Omit<TextEnt, 'id' | 'type' | 'p' | 'layer' | 'color' | 'linetype' | 'lineweight' | 'ltscale' | 'construction'
    | 'locked'>;
const STYLE: Style = { text: 'H', font: 'Liberation Sans', fontKind: 'outline', height: 10, angle: 0, spacing: 0,
    lineSpacing: 1, halign: 'left', valign: 'baseline' };

function ent(s: Partial<Style> = {}): TextEnt {
    return { ...STYLE, ...s, id: 1, type: 'text', p: 1, layer: 1, color: 'bylayer', linetype: 'bylayer',
        lineweight: 'bylayer', ltscale: 1, construction: false, locked: false };
}

function bounds(paths: { parts: ({ k: 'seg'; a: Pt; b: Pt } | { k: 'cubic'; p0: Pt; p1: Pt; p2: Pt; p3: Pt })[] }[]) {
    const b = { minX: Infinity, minY: Infinity, maxX: -Infinity, maxY: -Infinity };
    const add = (p: Pt): void => {
        b.minX = Math.min(b.minX, p.x);
        b.maxX = Math.max(b.maxX, p.x);
        b.minY = Math.min(b.minY, p.y);
        b.maxY = Math.max(b.maxY, p.y);
    };
    for (const g of paths) for (const q of g.parts) if (q.k === 'seg') { add(q.a); add(q.b); } else { add(q.p0); add(q.p3); }
    return b;
}

function addText(d: Drawing, at: Pt, s: Partial<Style> = {}): Id {
    let id = 0;
    d.transact('t', (tx) => { id = tx.addEntity({ type: 'text', p: tx.addPoint(at.x, at.y), ...STYLE, ...s }); });
    return id;
}

describe('fonts', () => {
    it('loads the bundled outline and Hershey fonts: closed outlines vs open strokes', () => {
        expect(BUNDLED_FONTS.filter((b) => b.kind === 'outline')).toHaveLength(4);
        for (const b of BUNDLED_FONTS) {
            const f = getFont(b.name);
            expect(f?.kind, b.name).toBe(b.kind);
            expect(f?.glyph('A')?.contours.length, b.name).toBeGreaterThan(0);
        }
        const o = getFont('Liberation Sans')?.glyph('O');
        expect(o?.contours).toHaveLength(2);
        expect(o?.contours.every((c) => c.closed)).toBe(true);
        const l = getFont('Hershey Roman Simplex')?.glyph('L');
        expect(l?.contours.length).toBeGreaterThan(0);
        expect(l?.contours.some((c) => c.closed)).toBe(false);
        // Hershey cap height: H spans 21 units from the baseline (y up).
        const hf = getFont('Hershey Roman Simplex');
        expect(hf?.capHeight).toBe(21);
        const hb = bounds(hf?.glyph('H')?.contours ?? []);
        expect(hb.minY).toBe(0);
        expect(hb.maxY).toBe(21);
    });

    it('reads SVG fonts: glyph paths with arcs, quadratics, entities; open strokes stay open', () => {
        const svg = '<svg xmlns="http://www.w3.org/2000/svg"><defs><font id="Plot" horiz-adv-x="500">'
            + '<font-face font-family="Plotter Sans" units-per-em="1000" ascent="800" descent="-200" cap-height="700"/>'
            + '<glyph unicode="&#x41;" horiz-adv-x="600" d="M0 0L300 700L600 0M100 250H500"/>'
            + '<glyph unicode="o" d="M50 250A200 250 0 1 1 450 250A200 250 0 1 1 50 250Z"/>'
            + '<glyph unicode="&amp;" d="M0 0Q250 500 500 0T1000 0"/></font></defs></svg>';
        const f = parseSvgFont(svg);
        expect(f.name).toBe('Plotter Sans');
        expect(f.kind).toBe('single');
        expect(f.capHeight).toBe(700);
        const a = f.glyph('A');
        expect(a?.advance).toBe(600);
        expect(a?.contours).toHaveLength(2);
        expect(a?.contours.every((c) => !c.closed)).toBe(true);
        const o = f.glyph('o');
        expect(o?.advance).toBe(500);
        expect(o?.contours[0]?.closed).toBe(true);
        // Arc pieces end on the ellipse: the far point is (450, 250).
        const ends = o?.contours[0]?.parts.map((q) => (q.k === 'cubic' ? q.p3 : q.b)) ?? [];
        expect(ends.some((p) => Math.abs(p.x - 450) < 1e-9 && Math.abs(p.y - 250) < 1e-9)).toBe(true);
        expect(f.glyph('&')?.contours[0]?.parts).toHaveLength(2);
        expect(() => parsePathData('M0 0 L x')).toThrow(/Bad path/);
    });

    it('reads OpenType-SVG single-line fonts from the SVG table (y flipped, open paths)', async () => {
        const notdef = new Glyph({ name: '.notdef', advanceWidth: 500, path: new Path() });
        const outline = new Path();
        outline.moveTo(0, 0);
        outline.lineTo(300, 700);
        outline.lineTo(600, 0);
        outline.close();
        const a = new Glyph({ name: 'A', unicode: 65, advanceWidth: 650, path: outline });
        const font = new Font({ familyName: 'Single Test', styleName: 'Regular', unitsPerEm: 1000, ascender: 800,
            descender: -200, glyphs: [notdef, a] });
        const doc = '<svg xmlns="http://www.w3.org/2000/svg"><path id="glyph1" d="M0 0L300 -700L600 0"/></svg>';
        font.tables.svg = new Map([[1, new TextEncoder().encode(doc)]]);
        const f = await loadOpenType(font.toArrayBuffer());
        expect(f.kind).toBe('single');
        expect(f.name).toBe('Single Test');
        const g = f.glyph('A');
        expect(g?.advance).toBe(650);
        expect(g?.contours).toHaveLength(1);
        expect(g?.contours[0]?.closed).toBe(false);
        expect(g?.contours[0]?.parts[0]).toEqual({ k: 'seg', a: { x: 0, y: 0 }, b: { x: 300, y: 700 } });
        // The same font without the SVG table is an outline font.
        delete font.tables.svg;
        expect((await loadOpenType(font.toArrayBuffer())).kind).toBe('outline');
    });
});

describe('text layout', () => {
    it('height is the cap height; angle, alignment, spacing and lines', () => {
        const at = { x: 100, y: 50 };
        const h = layoutText(ent(), at);
        expect(h.missing).toBe(false);
        const b = bounds(h.paths);
        expect(b.minY).toBeCloseTo(50, 6);
        expect(b.maxY - b.minY).toBeCloseTo(10, 2);
        // Rotated 90 degrees: the H stands to the left of the insert point.
        const r = bounds(layoutText(ent({ angle: Math.PI / 2 }), at).paths);
        expect(r.maxX).toBeCloseTo(100, 6);
        expect(r.maxX - r.minX).toBeCloseTo(10, 2);
        // Center / top: the box is centered on x and its top is at the insert point.
        const c = layoutText(ent({ text: 'HHH', halign: 'center', valign: 'top' }), at).box;
        expect((c[0].x + c[1].x) / 2).toBeCloseTo(100, 9);
        expect(c[2].y).toBeCloseTo(50, 9);
        const right = layoutText(ent({ text: 'HHH', halign: 'right', valign: 'middle' }), at).box;
        expect(right[1].x).toBeCloseTo(100, 9);
        expect((right[0].y + right[3].y) / 2).toBeCloseTo(50, 9);
        // Letter spacing adds (n - 1) * spacing.
        const w0 = layoutText(ent({ text: 'HHH' }), at).box, w1 = layoutText(ent({ text: 'HHH', spacing: 2 }), at).box;
        expect(w1[1].x - w1[0].x - (w0[1].x - w0[0].x)).toBeCloseTo(4, 9);
        // Two lines; line spacing 2 doubles the baseline distance.
        const two = (ls: number): number => {
            const l = layoutText(ent({ text: 'H\nH', lineSpacing: ls }), at);
            const ys = l.paths.map((g) => bounds([g]).minY);
            return Math.max(...ys) - Math.min(...ys);
        };
        expect(two(1)).toBeGreaterThan(10);
        expect(two(2)).toBeCloseTo(2 * two(1), 6);
        // Single-line font: open strokes, stroked not filled.
        const s = layoutText(ent({ text: 'L', font: 'Hershey Roman Simplex', fontKind: 'single' }), at);
        expect(s.kind).toBe('single');
        expect(s.paths.every((g) => !g.closed)).toBe(true);
        expect(bounds(s.paths).maxY - 50).toBeCloseTo(10, 9);
    });

    it('a missing font is drawn with the fallback of its kind and flagged in the properties', () => {
        const d = new Drawing();
        const id = addText(d, { x: 0, y: 0 }, { font: 'No Such Font', fontKind: 'single' });
        const e = d.entity(id);
        if (e?.type !== 'text') throw new Error('no text');
        const lay = textLayout(d, e);
        expect(lay.missing).toBe(true);
        expect(lay.font?.name).toBe('Hershey Roman Simplex');
        expect(lay.paths.length).toBeGreaterThan(0);
        const f = getProperties(d, new Set([id])).find((p) => p.key === 'fontStatus');
        expect(f?.value).toBe('Missing - shown with Hershey Roman Simplex');
    });
});

describe('text tools and file', () => {
    it('TE places multi-line text; MT edits it; properties edit height and alignment', async () => {
        const ed = new Editor();
        ed.view.setSize(1000, 800);
        ed.setSnapMode('free');
        ed.submit('te');
        ed.submit('Hello world\\nline 2');
        ed.setToolOption('height', '7');
        ed.setToolOption('halign', 'center');
        ed.setToolOption('font', 'DejaVu Sans');
        ed.submit('10,20');
        const [t] = [...ed.drawing.entities()];
        if (t?.type !== 'text') throw new Error('no text: ' + ed.messages.map((m) => m.text).join('; '));
        expect(t.text).toBe('Hello world\nline 2');
        expect(t.height).toBe(7);
        expect(t.halign).toBe('center');
        expect(t.font).toBe('DejaVu Sans');
        expect(ed.drawing.point(t.p)).toMatchObject({ x: 10, y: 20 });
        // A click inside the text box picks it.
        const box = textLayout(ed.drawing, t).box;
        expect(ed.entityAt({ x: (box[0].x + box[2].x) / 2, y: (box[0].y + box[2].y) / 2 })).toBe(t.id);
        ed.setSelection([t.id]);
        ed.submit('mt');
        expect(currentDialog()?.title).toBe('Edit text');
        answerDialog('ok', undefined, { text: 'Changed', angle: '30' });
        expect(await ed.pendingDialog).toBe(true);
        const t2 = ed.drawing.entity(t.id);
        if (t2?.type !== 'text') throw new Error('gone');
        expect(t2.text).toBe('Changed');
        expect(t2.angle).toBeCloseTo(Math.PI / 6, 12);
        ed.exitTool();
        const set = (k: string, v: string): void => { applyProperty(ed.drawing, new Set([t.id]), k, v, (x) => ed.evalExpr(x)); };
        set('height', '12');
        set('valign', 'top');
        set('text', 'a\\nb');
        const t3 = ed.drawing.entity(t.id);
        expect(t3).toMatchObject({ height: 12, valign: 'top', text: 'a\nb' });
        expect(() => { set('halign', 'middle'); }).toThrow(/Align/);
    });

    it('file round trip keeps texts and font references; schema valid; the reader refuses bad values', () => {
        const d = new Drawing();
        const id = addText(d, { x: 1, y: 2 }, { text: 'A\nB', angle: 0.5, spacing: 0.25, halign: 'right', valign: 'middle' });
        d.transact('f', (tx) => { tx.setSettings({ fonts: [{ name: 'My Font', kind: 'single', source: 'file', path: 'C:/f/my.svg' }] }); });
        const text = writeP2d(d);
        const schema = JSON.parse(readFileSync('src/io/p2d/p2d-v9.schema.json', 'utf8')) as object;
        const validate = new Ajv2020({ allErrors: true }).compile(schema);
        expect(validate(JSON.parse(text)), JSON.stringify(validate.errors)).toBe(true);
        const d2 = parseP2d(text);
        expect(d2.entity(id)).toEqual(d.entity(id));
        expect(d2.settings.fonts).toEqual(d.settings.fonts);
        expect(writeP2d(d2)).toBe(text);
        const f = JSON.parse(text) as { entities: Record<string, unknown>[] };
        const te = f.entities[0];
        if (!te) throw new Error('no entity');
        te['halign'] = 'middle';
        expect(() => parseP2d(JSON.stringify(f))).toThrow(/halign/);
        te['halign'] = 'left';
        te['text'] = ' ';
        expect(() => parseP2d(JSON.stringify(f))).toThrow(/text/);
        te['text'] = 'x';
        te['height'] = 0;
        expect(() => parseP2d(JSON.stringify(f))).toThrow(/height/);
    });

    it('text to curves: closed polylines for outline fonts, open ones for single-line fonts; undo', () => {
        const ed = new Editor();
        const o = addText(ed.drawing, { x: 0, y: 0 }, { text: 'O' });
        const l = addText(ed.drawing, { x: 20, y: 0 }, { text: 'L', font: 'Hershey Roman Simplex', fontKind: 'single' });
        ed.setSelection([o]);
        ed.runCommand('xp');
        const polys = [...ed.drawing.entities()].filter((e) => e.type === 'polyline');
        expect(polys).toHaveLength(2);
        expect(polys.every((p) => p.closed && p.segs.some((g) => g.k === 'cubic'))).toBe(true);
        expect(ed.drawing.entity(o)).toBeUndefined();
        ed.setSelection([l]);
        ed.runCommand('xp');
        const open = [...ed.drawing.entities()].filter((e) => e.type === 'polyline' && !e.closed);
        expect(open.length).toBeGreaterThan(0);
        expect(open.every((p) => p.type === 'polyline' && p.segs.every((g) => g.k === 'line'))).toBe(true);
        ed.drawing.undo();
        ed.drawing.undo();
        expect(ed.drawing.entity(o)?.type).toBe('text');
        expect([...ed.drawing.entities()].filter((e) => e.type === 'polyline')).toHaveLength(0);
    });

    it('rotate, scale and mirror: angle follows, height scales, a mirrored text stays readable', () => {
        const d = new Drawing();
        const id = addText(d, { x: 10, y: 0 });
        const run = (m: ReturnType<typeof rotate>): TextEnt => {
            const plan = planTransform(d, [id], m);
            d.transact('m', (tx) => { applyTransform(tx, m, plan, { scaleDims: false, drop: true, dropLinking: false }); });
            const e = d.entity(id);
            if (e?.type !== 'text') throw new Error('gone');
            return e;
        };
        const r = run(rotate(Math.PI / 2));
        expect(r.angle).toBeCloseTo(Math.PI / 2, 12);
        expect(d.point(r.p)?.x).toBeCloseTo(0, 12);
        expect(d.point(r.p)?.y).toBeCloseTo(10, 12);
        const s = run(scale(2));
        expect(s.height).toBeCloseTo(20, 12);
        // Mirror across the x axis of a text at 90 degrees: up (-x) stays -x, so the angle
        // stays 90 degrees and the glyphs are not mirrored.
        const m = run(mirror({ x: 0, y: 0 }, { x: 1, y: 0 }));
        expect(m.angle).toBeCloseTo(Math.PI / 2, 12);
        expect(m.height).toBeCloseTo(20, 12);
        expect(d.point(m.p)?.y).toBeCloseTo(-20, 12);
    });
});
