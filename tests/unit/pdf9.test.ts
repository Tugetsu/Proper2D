// Phase 9 PDF: vector export (1:1 or fit, page size and orientation, margins, line
// weights, dimensions) read back with pdf.js, and PDF import of the page's paths.

import * as pdfjs from 'pdfjs-dist/legacy/build/pdf.mjs';
import { describe, expect, it } from 'vitest';
import { Drawing } from '../../src/core/drawing';
import { addEllipse } from '../../src/core/ellipse';
import { entityShape } from '../../src/core/entities';
import { distToShape, shapeParts, type Shape } from '../../src/core/geom';
import { curveAt } from '../../src/core/curve';
import type { Pt } from '../../src/core/types';
import { exportGeometry } from '../../src/io/exportGeom';
import { importPdfOps, loadPdfPage, type PdfJs } from '../../src/io/pdf/reader';
import { PAGE_SIZES, pdfFile, writePdf } from '../../src/io/pdf/writer';
import { addArc, addCircle, addLine, addPolyline } from '../../src/tools/create';

const lib = pdfjs as unknown as PdfJs;

function sample(): Drawing {
    const d = new Drawing();
    d.transact('s', (tx) => {
        const cut = tx.addLayer({ ...structuredClone(d.layer0()), name: 'Cut', color: '#ff0000', lineweight: 0.5 });
        const l = addLine(tx, { x: 0, y: 0 }, { x: 100, y: 0 });
        tx.updateEntity(l, { layer: cut });
        addCircle(tx, { x: 20, y: 20 }, 10);
        addArc(tx, { x: 60, y: 20 }, 8, 0.3, 2.5);
        addPolyline(tx, [{ x: 0, y: 40 }, { x: 30, y: 40 }, { x: 30, y: 50 }], [0, 0.5], false);
        addEllipse(tx, { c: { x: 80, y: 40 }, a: 12, b: 5, rot: 0.4 });
    });
    return d;
}

function samples(s: Shape): Pt[] {
    const out: Pt[] = [];
    for (const q of shapeParts(s)) {
        if (q.k === 'seg') for (let i = 0; i <= 8; i++) out.push({ x: q.a.x + (q.b.x - q.a.x) * i / 8, y: q.a.y + (q.b.y - q.a.y) * i / 8 });
        else if (q.k === 'arc' || q.k === 'circle') {
            const [a0, sw] = q.k === 'arc' ? [q.a0, q.sweep] : [0, 2 * Math.PI];
            for (let i = 0; i <= 8; i++) out.push({ x: q.c.x + q.r * Math.cos(a0 + sw * i / 8), y: q.c.y + q.r * Math.sin(a0 + sw * i / 8) });
        } else if (q.k === 'ell') for (let i = 0; i <= 8; i++) out.push(curveAt(q, q.t0 + q.sweep * i / 8));
        else if (q.k === 'cubic') for (let i = 0; i <= 8; i++) out.push(curveAt(q, i / 8));
    }
    return out;
}

function offBy(from: readonly Shape[], to: readonly Shape[], map: (p: Pt) => Pt): number {
    let w = 0;
    for (const s of from) for (const p of samples(s)) w = Math.max(w, Math.min(...to.map((t) => distToShape(map(p), t))));
    return w;
}

async function readBack(bytes: Uint8Array): Promise<{ d: Drawing; widths: number[]; colors: string[]; texts: number; view: number[] }> {
    const task = lib.getDocument({ data: bytes.slice(), isEvalSupported: false });
    const doc = await task.promise;
    const page = await doc.getPage(1) as unknown as { view: number[]; getOperatorList(): Promise<{ fnArray: number[]; argsArray: unknown[] }> };
    const ops = await page.getOperatorList();
    const widths: number[] = [], colors: string[] = [];
    let texts = 0;
    ops.fnArray.forEach((fn, i) => {
        const a = ops.argsArray[i] as unknown[];
        if (fn === lib.OPS['setLineWidth']) widths.push(a[0] as number);
        if (fn === lib.OPS['setStrokeRGBColor']) colors.push(String(a[0]));
        if (fn === lib.OPS['showText']) texts++;
    });
    const view = page.view;
    await task.destroy();
    const d = new Drawing();
    importPdfOps(d, ops, lib.OPS);
    return { d, widths, colors, texts, view };
}

describe('PDF export (Phase 9)', () => {
    it('1:1 on A4 landscape: page size, centered geometry within 1e-3 mm, line weights in mm, colors', async () => {
        const d = sample();
        const g = exportGeometry(d);
        const r = writePdf(g, { page: 'A4', orientation: 'landscape', margin: 10, fit: false });
        expect(r.scale).toBe(1);
        expect(r.fits).toBe(true);
        expect(r.page).toEqual([297, 210]);
        const head = new TextDecoder('latin1').decode(r.bytes.slice(0, 8));
        expect(head).toBe('%PDF-1.4');
        const back = await readBack(r.bytes);
        expect(back.view.map((v) => Math.round(v * 100) / 100)).toEqual([0, 0, 841.89, 595.28]);
        // Centered inside the margins.
        const b = g.box ?? { minX: 0, minY: 0, maxX: 0, maxY: 0 };
        const dx = 148.5 - (b.minX + b.maxX) / 2, dy = 105 - (b.minY + b.maxY) / 2;
        const orig = g.items.map((i) => i.shape), got = [...back.d.entities()].map((e) => entityShape(back.d, e));
        expect(got).toHaveLength(orig.length);
        expect(offBy(orig, got, (p) => ({ x: p.x + dx, y: p.y + dy }))).toBeLessThan(1e-3); // Arcs as cubics of 45 degrees
        expect(offBy(got, orig, (p) => ({ x: p.x - dx, y: p.y - dy }))).toBeLessThan(1e-3);
        // Line weights 0.5 and 0.25 mm in user space (scale 1 means user units are mm).
        expect(back.widths).toEqual(expect.arrayContaining([0.5, 0.25]));
        expect(back.colors).toEqual(expect.arrayContaining(['#ff0000', '#000000'])); // White as black
    });

    it('fit to page with margins; portrait auto for a tall drawing; 1:1 too large is reported', async () => {
        const d = new Drawing();
        d.transact('s', (tx) => { addLine(tx, { x: 0, y: 0 }, { x: 10, y: 1000 }); });
        const g = exportGeometry(d);
        const r = writePdf(g, { page: 'A3', margin: 15 });
        expect(r.page).toEqual([297, 420]); // Auto: portrait
        expect(r.scale).toBeCloseTo(390 / 1000, 12);
        const back = await readBack(r.bytes);
        const l = [...back.d.entities()][0];
        const s = l ? entityShape(back.d, l) : null;
        const ends = s?.k === 'seg' ? [s.a.y, s.b.y].sort((a, b) => a - b) : [];
        expect(ends[0]).toBeCloseTo(15, 3);
        expect(ends[1]).toBeCloseTo(405, 3);
        // Line weight stays 0.25 mm on paper: in user space it is 0.25 / scale.
        expect(back.widths.some((w) => Math.abs(w - 0.25 / r.scale) < 1e-3)).toBe(true);
        const big = writePdf(g, { page: 'A4', fit: false });
        expect(big.fits).toBe(false);
        expect(Object.keys(PAGE_SIZES)).toEqual(expect.arrayContaining(['A4', 'A3', 'Letter']));
    });

    it('dimensions: geometry and value labels', async () => {
        const d = new Drawing();
        d.transact('s', (tx) => {
            const l = addLine(tx, { x: 0, y: 0 }, { x: 50, y: 0 });
            const e = d.geo(l);
            if (e?.type !== 'line') throw new Error('line');
            tx.addConstraint({ type: 'hdist', a: e.p1, b: e.p2, expr: '50', driving: true, label: [0, -10] });
        });
        const g = exportGeometry(d);
        const plain = writePdf(g, { fit: false });
        const withDims = writePdf(g, { fit: false, dims: { d, values: new Map(), precision: 2 } });
        expect(plain.dims).toBe(0);
        expect(withDims.dims).toBe(1);
        const a = await readBack(plain.bytes), b = await readBack(withDims.bytes);
        expect(a.texts).toBe(0);
        expect(b.texts).toBe(1);
        expect(new TextDecoder('latin1').decode(withDims.bytes)).toContain('(50.00) Tj');
        expect(b.d.entityCount).toBeGreaterThan(a.d.entityCount); // Extension and dimension lines, arrows
    });
});

function dimmed(): Drawing {
    const d = new Drawing();
    d.transact('s', (tx) => {
        const l = addLine(tx, { x: 0, y: 0 }, { x: 50, y: 0 });
        const e = d.geo(l);
        if (e?.type !== 'line') throw new Error('line');
        tx.addConstraint({ type: 'hdist', a: e.p1, b: e.p2, expr: '50', driving: true, label: [0, -10] });
    });
    return d;
}

describe('PDF import (Phase 9)', () => {
    it('loads one page via pdf.js, points to mm, text skipped and reported', async () => {
        const d = sample();
        const pdf = writePdf(exportGeometry(d), { fit: false, dims: { d, values: new Map(), precision: 2 } });
        const { ops, pages } = await loadPdfPage(lib, pdf.bytes.slice(), 1);
        expect(pages).toBe(1);
        const d2 = new Drawing();
        const { report, ids } = importPdfOps(d2, ops, lib.OPS);
        expect(report.entities).toBe(ids.length);
        expect(report.entities).toBeGreaterThanOrEqual(5);
        expect(report.skipped.get('text') ?? 0).toBe(0); // sample() has no dimensions
        expect([...d2.constraints()]).toHaveLength(0);
        const withText = writePdf(exportGeometry(d), { fit: false, dims: { d: dimmed(), values: new Map(), precision: 1 } });
        const t = importPdfOps(new Drawing(), (await loadPdfPage(lib, withText.bytes.slice())).ops, lib.OPS);
        expect(t.report.skipped.get('text')).toBe(1);
    });

    it('rectangles, curves, transforms (cm, q/Q), fill colors, text and an inline image', async () => {
        const content = [
            'q 2 0 0 2 72 72 cm', // Points doubled, origin at 1 inch
            '0 0 1 RG 0 0 36 18 re S', // 36 x 18 pt rect -> 72 x 36 pt on the page
            'Q',
            '0 1 0 rg 0 0 m 72 0 l 72 72 72 72 0 72 c f', // Filled: green
            '1 0 0 RG 100 100 m 172 100 l S',
            'BT /F1 12 Tf 10 10 Td (Hi) Tj ET',
            'q 10 0 0 10 200 200 cm BI /W 1 /H 1 /CS /G /BPC 8 ID \xff EI Q',
        ].join('\n');
        const bytes = pdfFile(content, 300, 300, 't');
        const { ops } = await loadPdfPage(lib, bytes);
        const d = new Drawing();
        const { report } = importPdfOps(d, ops, lib.OPS);
        expect(Object.fromEntries(report.skipped)).toEqual({ text: 1, image: 1 });
        const ents = [...d.entities()];
        expect(ents.map((e) => e.type)).toEqual(['polyline', 'polyline', 'line']);
        const mm = 25.4 / 72;
        const rect = ents[0] ? entityShape(d, ents[0]) : null;
        expect(rect?.k).toBe('path');
        const pts = rect?.k === 'path' ? rect.parts.map((q) => (q.k === 'seg' ? q.a : { x: NaN, y: NaN })) : [];
        expect(pts.map((p) => [Math.round(p.x / mm * 1e3) / 1e3, Math.round(p.y / mm * 1e3) / 1e3])).toEqual([[72, 72], [144, 72],
            [144, 108], [72, 108]]);
        expect(ents[0]?.color).toBe('#0000ff');
        expect(ents[1]?.color).toBe('#00ff00');
        expect(ents[1]?.type === 'polyline' ? ents[1].segs.map((g) => g.k) : null).toEqual(['line', 'cubic', 'line']);
        expect(ents[2]?.color).toBe('#ff0000');
    });
});
