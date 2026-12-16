// Phase 10 image entity: file format (version 3, images table, schema, migration),
// transforms, properties, copy and paste, parts, picking, locking and snapping, display
// adjustments, image headers and base64, scale by two points, export geometry, PDF
// images and DXF.

import { readFileSync } from 'node:fs';
import { Ajv2020 } from 'ajv/dist/2020.js';
import * as pdfjs from 'pdfjs-dist/legacy/build/pdf.mjs';
import { beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { Editor } from '../../src/app/editor';
import { applyProperty, getProperties } from '../../src/app/properties';
import { Drawing } from '../../src/core/drawing';
import { adjustPixels, adjustTable, frameVectors, imageCorners, imageFrame, imageUv } from '../../src/core/image';
import { pasteDrawing } from '../../src/core/paste';
import { applyTransform, planTransform, rotate, mirror, scale, translate, compose, type Affine } from '../../src/core/transform';
import type { ImageEnt, ImageRec, Pt } from '../../src/core/types';
import { base64ToBytes, bytesToBase64 } from '../../src/io/base64';
import { writeDxf } from '../../src/io/dxf/writer';
import { exportGeometry } from '../../src/io/exportGeom';
import { imageInfo, sniffImage } from '../../src/io/imageInfo';
import { clipText, parseClipText } from '../../src/io/p2d/clip';
import { parseP2d, P2dError } from '../../src/io/p2d/reader';
import { writeP2d } from '../../src/io/p2d/writer';
import { writePdf } from '../../src/io/pdf/writer';
import { loadPlaneGcs } from '../../src/solver/planegcs';
import { Solver } from '../../src/solver/system';
import { addLine } from '../../src/tools/create';
import { copyToClip, pasteClip } from '../../src/tools/misc';
import { insertImage, scale2Matrix } from '../../src/tools/image';

const schema = JSON.parse(readFileSync('src/io/p2d/p2d-v7.schema.json', 'utf8')) as object;
const valid = new Ajv2020({ allErrors: true }).compile(schema);
const PNG = new Uint8Array(readFileSync('tests/fixtures/images/shapes.png'));

const rec = (over: Partial<Omit<ImageRec, 'id'>> = {}): Omit<ImageRec, 'id'> => ({
    name: 'shapes.png', mime: 'image/png', w: 400, h: 200, data: bytesToBase64(PNG), path: null, ...over,
});

// A drawing with one 100 x 50 mm image at (10, 20) and a line.
function sample(): { d: Drawing; img: number } {
    const d = new Drawing();
    const img = d.transact('Insert', (tx) => insertImage(tx, { rec: rec(), w: 100, h: 50, toImagesLayer: false }, { x: 10, y: 20 }));
    d.transact('Line', (tx) => addLine(tx, { x: 0, y: 0 }, { x: 5, y: 5 }));
    return { d, img };
}

const ent = (d: Drawing, id: number): Readonly<ImageEnt> => {
    const e = d.entity(id);
    if (e?.type !== 'image') throw new Error('not an image');
    return e;
};

const near = (a: Pt, b: Pt): void => {
    expect(a.x).toBeCloseTo(b.x, 9);
    expect(a.y).toBeCloseTo(b.y, 9);
};

describe('image entity and .p2d version 3', () => {
    it('round trip keeps the image and its data; one line per image; schema valid', () => {
        const { d, img } = sample();
        d.transact('Adjust', (tx) => { tx.updateEntity(img, { opacity: 0.5, brightness: 20, contrast: -10, invert: true, locked: true }); });
        const text = writeP2d(d);
        expect(text).toMatch(/^\{\n"format": "proper2d",\n"version": 7,/);
        expect(text).toContain('"type": "image"');
        const imgLines = text.split('\n').filter((l) => l.includes('"mime": "image/png"'));
        expect(imgLines).toHaveLength(1);
        expect(imgLines[0]).toContain('"data": "' + bytesToBase64(PNG) + '"');
        expect(/[^\x20-\x7e\n]/.test(text)).toBe(false);
        expect(valid(JSON.parse(text)), JSON.stringify(valid.errors)).toBe(true);
        const back = parseP2d(text);
        expect(writeP2d(back)).toBe(text);
        const e = ent(back, img);
        expect(e).toMatchObject({ opacity: 0.5, brightness: 20, contrast: -10, invert: true, locked: true });
        expect(base64ToBytes(back.image(e.image)?.data ?? '')).toEqual(PNG);
    });

    it('image data no longer used is not saved; undo brings image and data back', () => {
        const { d, img } = sample();
        d.transact('Delete', (tx) => { tx.removeEntities([img]); });
        expect(writeP2d(d)).toContain('"images": []');
        d.undo();
        expect(writeP2d(d)).toContain('"mime": "image/png"');
    });

    it('a linked image stores its path and no data', () => {
        const d = new Drawing();
        d.transact('Insert', (tx) => insertImage(tx, { rec: rec({ data: null, path: 'C:/scans/plan.png' }), w: 10, h: 5,
            toImagesLayer: true }, { x: 0, y: 0 }));
        const text = writeP2d(d);
        expect(text).toContain('"data": null, "path": "C:/scans/plan.png"');
        expect(valid(JSON.parse(text))).toBe(true);
        expect(parseP2d(text).layerByName('Images')).toBeDefined();
    });

    it('rejects broken image records and entities with readable errors', () => {
        const text = writeP2d(sample().d);
        expect(() => parseP2d(text.replace('"opacity": 1', '"opacity": 2'))).toThrow('"opacity" must be 0..1');
        expect(() => parseP2d(text.replace('"mime": "image/png"', '"mime": "image/gif"'))).toThrow('"mime" must be one of');
        expect(() => parseP2d(text.replace(/"data": "[^"]*"/, '"data": "@@@"'))).toThrow('base64');
        expect(() => parseP2d(text.replace(/"data": "[^"]*"/, '"data": null'))).toThrow('needs "data" or "path"');
        expect(() => parseP2d(text.replace(/"ax": \[[^\]]*\]/, '"ax": [1]'))).toThrow('"ax" must be [x, y]');
        expect(() => parseP2d(text.replace(/"images": \[\n\{"id": \d+/, (m) => m.replace(/\d+$/, '999'))))
            .toThrow(P2dError);
    });
});

describe('image geometry', () => {
    it('frame, corners and image coordinates', () => {
        const { d, img } = sample();
        const e = ent(d, img);
        expect(imageCorners(d, e)).toEqual([{ x: 10, y: 20 }, { x: 110, y: 20 }, { x: 110, y: 70 }, { x: 10, y: 70 }]);
        expect(imageFrame(e)).toEqual({ w: 100, h: 50, angle: 0, mirrored: false });
        expect(imageUv(d, e, { x: 60, y: 45 })).toEqual({ x: 0.5, y: 0.5 });
        const f = frameVectors(10, 5, Math.PI / 2, true);
        near(f.ax, { x: 0, y: 10 });
        near(f.ay, { x: 5, y: 0 });
    });

    it('move, rotate, scale, mirror and skew map the frame exactly; undo restores it', () => {
        const maps: Affine[] = [translate(5, -3), rotate(0.7, { x: 1, y: 2 }), scale(2, 0.5, { x: 3, y: 3 }), mirror({ x: 0, y: 0 }, { x: 1, y: 1 }),
            compose(translate(1, 1), { a: 1, b: 0, c: 0.4, d: 1, e: 0, f: 0 })];
        for (const m of maps) {
            const { d, img } = sample();
            const before = imageCorners(d, ent(d, img));
            d.transact('T', (tx) => {
                const plan = planTransform(d, [img], m);
                applyTransform(tx, m, plan, { scaleDims: false, drop: true, dropLinking: true });
            });
            const after = imageCorners(d, ent(d, img));
            before.forEach((p, i) => { near(after[i] ?? p, { x: m.a * p.x + m.c * p.y + m.e, y: m.b * p.x + m.d * p.y + m.f }); });
            d.undo();
            expect(imageCorners(d, ent(d, img))).toEqual(before);
        }
    });

    it('scale by two points: about the first point, optionally turned horizontal', () => {
        const a = { x: 10, y: 20 }, b = { x: 13, y: 24 }; // 5 apart
        const m = scale2Matrix(a, b, 50, false);
        near({ x: m.a * b.x + m.c * b.y + m.e, y: m.b * b.x + m.d * b.y + m.f }, { x: 10 + 30, y: 20 + 40 });
        const al = scale2Matrix(a, b, 50, true);
        near({ x: al.a * b.x + al.c * b.y + al.e, y: al.b * b.x + al.d * b.y + al.f }, { x: 60, y: 20 });
        near({ x: al.a * a.x + al.c * a.y + al.e, y: al.b * a.x + al.d * a.y + al.f }, a);
        expect(() => scale2Matrix(a, a, 5, false)).toThrow('differ');
        expect(() => scale2Matrix(a, b, 0, false)).toThrow('greater than zero');
    });
});

describe('properties', () => {
    it('position, size (aspect kept), angle, opacity, brightness, contrast, invert, locked', () => {
        const { d, img } = sample();
        const ids = new Set([img]);
        const num = (s: string): number => Number(s);
        const val = (k: string): unknown => getProperties(d, ids).find((f) => f.key === k)?.value;
        expect(val('type')).toBe('Image ' + img);
        expect(val('width')).toBe('100');
        expect(val('source')).toBe('shapes.png, 400 x 200 px, embedded');
        applyProperty(d, ids, 'width', '200', num);
        expect(val('height')).toBe('100');
        applyProperty(d, ids, 'angle', '90', num);
        near(ent(d, img).ax, { x: 0, y: 200 });
        near(ent(d, img).ay, { x: -100, y: 0 });
        applyProperty(d, ids, 'x', '1', num);
        expect(d.point(ent(d, img).p)?.x).toBe(1);
        applyProperty(d, ids, 'opacity', '40', num);
        expect(ent(d, img).opacity).toBeCloseTo(0.4, 12);
        applyProperty(d, ids, 'brightness', '-30', num);
        applyProperty(d, ids, 'contrast', '25', num);
        applyProperty(d, ids, 'invert', true, num);
        expect(ent(d, img)).toMatchObject({ brightness: -30, contrast: 25, invert: true });
        expect(() => { applyProperty(d, ids, 'opacity', '120', num); }).toThrow('Opacity must be 0..100');
        expect(() => { applyProperty(d, ids, 'brightness', '101', num); }).toThrow('Brightness must be -100..100');
        applyProperty(d, ids, 'locked', true, num);
        expect(ent(d, img).locked).toBe(true);
        expect(() => { applyProperty(d, ids, 'opacity', '10', num); }).toThrow('locked');
    });

    it('adjustments: brightness, contrast and invert tables; pixels keep alpha', () => {
        expect([...adjustTable({ brightness: 0, contrast: 0, invert: false })].slice(0, 3)).toEqual([0, 1, 2]);
        expect(adjustTable({ brightness: 100, contrast: 0, invert: false })[0]).toBe(255);
        expect(adjustTable({ brightness: -50, contrast: 0, invert: false })[200]).toBe(Math.round(200 - 127.5));
        const c = adjustTable({ brightness: 0, contrast: 50, invert: false });
        expect(c[100]).toBeLessThan(100);
        expect(c[160]).toBeGreaterThan(160);
        expect(adjustTable({ brightness: 0, contrast: -100, invert: false })[0]).toBe(128);
        expect(adjustTable({ brightness: 0, contrast: 0, invert: true })[10]).toBe(245);
        const px = new Uint8Array([10, 20, 30, 40]);
        adjustPixels(px, { brightness: 0, contrast: 0, invert: true });
        expect([...px]).toEqual([245, 235, 225, 40]);
    });
});

describe('copy, paste and parts', () => {
    it('internal clipboard into another drawing brings the image data along', () => {
        const { d, img } = sample();
        const clip = copyToClip(d, [img], { x: 10, y: 20 });
        expect(clip.images).toHaveLength(1);
        const other = new Drawing();
        const ids = other.transact('Paste', (tx) => pasteClip(tx, clip, { x: 0, y: 0 }));
        const e = ent(other, ids[0] ?? 0);
        expect(other.image(e.image)?.data).toBe(bytesToBase64(PNG));
        expect(imageCorners(other, e)[2]).toEqual({ x: 100, y: 50 });
        // Into the same drawing: the data is shared, not copied.
        d.transact('Paste', (tx) => pasteClip(tx, clip, { x: 0, y: 0 }));
        expect(d.usedImages()).toHaveLength(1);
    });

    it('system clipboard text (another window) holds the image data; paste adds it', () => {
        const { d, img } = sample();
        const text = clipText(d, [img], { x: 10, y: 20 });
        expect(text).toContain('"mime": "image/png"');
        const src = parseClipText(text);
        expect(src).not.toBeNull();
        const other = new Drawing();
        const r = other.transact('Paste', (tx) => pasteDrawing(tx, src as Drawing, { x: 5, y: 5 }));
        const e = ent(other, r.entities[0] ?? 0);
        expect(other.image(e.image)?.w).toBe(400);
        expect(imageCorners(other, e)[0]).toEqual({ x: 5, y: 5 });
        expect(other.parts()).toEqual([]); // The temporary part is gone
        expect(valid(JSON.parse(writeP2d(other)))).toBe(true);
    });
});

describe('editor: picking, locking, snapping', () => {
    let solver: Solver;
    beforeAll(async () => { solver = new Solver(await loadPlaneGcs()); });
    let ed: Editor;
    beforeEach(() => {
        ed = new Editor();
        ed.setSolver(solver);
        ed.view.setSize(1000, 800);
        ed.view.scale = 4;
        ed.view.cx = 50;
        ed.view.cy = 50;
    });

    it('an image is picked inside its frame; geometry over it is picked first; locked images are not', () => {
        const d = ed.drawing;
        const img = d.transact('Insert', (tx) => insertImage(tx, { rec: rec(), w: 100, h: 50, toImagesLayer: false }, { x: 0, y: 0 }));
        const line = d.transact('Line', (tx) => addLine(tx, { x: 10, y: 10 }, { x: 90, y: 10 }));
        expect(ed.entityAt({ x: 50, y: 30 })).toBe(img);
        expect(ed.entityAt({ x: 50, y: 10.1 })).toBe(line);
        d.transact('Lock', (tx) => { tx.updateEntity(img, { locked: true }); });
        expect(ed.entityAt({ x: 50, y: 30 })).toBeNull();
        expect(ed.isSelectable(img)).toBe(false);
    });

    it('images never snap (corners included); a selected image gives selection reference points', () => {
        const d = ed.drawing;
        // Corners off the grid: (0.37, 0.41) .. (100.37, 50.41).
        const img = d.transact('Insert', (tx) => insertImage(tx, { rec: rec(), w: 100, h: 50, toImagesLayer: false },
            { x: 0.37, y: 0.41 }));
        const corner = { x: 100.37, y: 50.41 };
        ed.setSnapMode('auto');
        ed.submit('li');
        const s = ed.view.toScreen({ x: 100.6, y: 50.6 });
        ed.pointerMove(s.x, s.y);
        const p = ed.snapped?.p ?? { x: 0, y: 0 };
        expect(Math.hypot(p.x - corner.x, p.y - corner.y)).toBeGreaterThan(0.01);
        ed.escape();
        ed.escape();
        ed.setSelection([img]);
        expect(ed.selectionRefPoints().some((q) => Math.hypot(q.x - corner.x, q.y - corner.y) < 1e-9)).toBe(true);
    });
});

describe('image headers and base64', () => {
    it('base64 round trip of all byte values and odd lengths', () => {
        const b = new Uint8Array(1000).map((_, i) => (i * 7) & 255);
        for (const n of [0, 1, 2, 3, 999, 1000]) {
            const s = bytesToBase64(b.subarray(0, n));
            expect(s).toBe(Buffer.from(b.subarray(0, n)).toString('base64'));
            expect(base64ToBytes(s)).toEqual(b.subarray(0, n));
        }
        expect(() => base64ToBytes('ab$c')).toThrow('Not base64');
    });

    it('reads kind, size and resolution of PNG, JPEG, BMP and WebP', () => {
        const f = (n: string): Uint8Array => new Uint8Array(readFileSync('tests/fixtures/images/' + n));
        expect(imageInfo(PNG)).toEqual({ kind: 'png', w: 400, h: 200, dpi: 200 });
        expect(imageInfo(f('shapes.jpg'))).toEqual({ kind: 'jpeg', w: 400, h: 200, dpi: 100 });
        expect(imageInfo(f('small.bmp'))).toMatchObject({ kind: 'bmp', w: 40, h: 20 });
        expect(imageInfo(f('small.webp'))).toMatchObject({ kind: 'webp', w: 40, h: 20, dpi: null });
        expect(sniffImage(new TextEncoder().encode('hello world!'))).toBeNull();
    });
});

describe('export', () => {
    it('images are left out of the export geometry unless asked for, and never go to DXF', () => {
        const { d } = sample();
        const plain = exportGeometry(d);
        expect(plain.images).toEqual([]);
        expect(plain.items).toHaveLength(1); // The line only
        const g = exportGeometry(d, { images: true });
        expect(g.images).toHaveLength(1);
        expect(g.images[0]).toMatchObject({ o: { x: 10, y: 20 }, ax: { x: 100, y: 0 }, ay: { x: 0, y: 50 }, opacity: 1 });
        expect(g.box).toEqual({ minX: 0, minY: 0, maxX: 110, maxY: 70 });
        const dxf = writeDxf(d, { version: 'R2000' });
        expect(dxf.text).not.toMatch(/\nIMAGE\n/);
        expect(dxf.skipped).toBe(1);
    });

    it('PDF with an image: an image XObject placed on the frame, readable by pdf.js', async () => {
        const { d } = sample();
        const g = exportGeometry(d, { images: true });
        const rgb = new Uint8Array(2 * 1 * 3).fill(128);
        const r = writePdf(g, { fit: false, page: 'A4', margin: 0, images: [{ w: 2, h: 1, filter: 'FlateDecode',
            data: new Uint8Array(await new Response(new Blob([rgb]).stream().pipeThrough(new CompressionStream('deflate'))).arrayBuffer()),
            alpha: null, o: { x: 10, y: 20 }, ax: { x: 100, y: 0 }, ay: { x: 0, y: 50 } }] });
        const text = new TextDecoder('latin1').decode(r.bytes);
        expect(text).toContain('/XObject << /Im1 6 0 R >>');
        expect(text).toContain('100 0 0 50 10 20 cm /Im1 Do');
        const lib = pdfjs as unknown as { getDocument(o: object): { promise: Promise<{ getPage(n: number): Promise<{
            getOperatorList(): Promise<{ fnArray: number[] }> }> }>; destroy(): Promise<void> }; OPS: Record<string, number> };
        const task = lib.getDocument({ data: r.bytes.slice(), isEvalSupported: false });
        const page = await (await task.promise).getPage(1);
        const ops = await page.getOperatorList();
        expect(ops.fnArray).toContain(lib.OPS['paintImageXObject']);
        await task.destroy();
    });
});
