// Phase 8 file format: version 2 stores part definitions (nested ones too) and part
// instances; library part files carry part metadata; the schema accepts both.

import { readFileSync } from 'node:fs';
import { Ajv2020 } from 'ajv/dist/2020.js';
import { beforeAll, describe, expect, it } from 'vitest';
import { Drawing } from '../../src/core/drawing';
import { addInstance, contentFromSelection, instanceItems, setPartSolver } from '../../src/core/parts';
import { loadPlaneGcs } from '../../src/solver/planegcs';
import { partSolver } from '../../src/solver/partSolve';
import { Solver } from '../../src/solver/system';
import type { Id } from '../../src/core/types';
import { P2dError, parseP2d, parseP2dFile } from '../../src/io/p2d/reader';
import { writeP2d } from '../../src/io/p2d/writer';
import { writeDxfR12 } from '../../src/io/dxf/writer';

const schema = JSON.parse(readFileSync('src/io/p2d/p2d-v9.schema.json', 'utf8')) as object;
const ajv = new Ajv2020({ allErrors: true });
const valid = ajv.compile(schema);

let solver: Solver;
beforeAll(async () => { solver = new Solver(await loadPlaneGcs()); });

// Drawing: part Hole (circle + parameter d exposed), part Pair (two Hole instances, one
// with an override), and instances of both in the drawing.
function sample(): { d: Drawing; hole: Id; pair: Id } {
    const d = new Drawing();
    let hole = 0, pair = 0;
    d.transact('Setup', (tx) => {
        tx.setParams([{ name: 'd', expr: '3.2' }]);
        const cut = tx.addLayer({ ...structuredClone(d.layer0()), name: 'Cut', color: '#ff0000' });
        const c = tx.addPoint(5, 5);
        const circle = tx.addEntity({ type: 'circle', c, r: 1.6, layer: cut });
        tx.addConstraint({ type: 'dia', e: circle, expr: 'd', driving: true, label: [2, 2] });
        hole = tx.addPart({ name: 'Hole', description: 'Round hole', category: 'Holes/Round', tags: ['m3', 'hole'],
            exposed: ['d'], content: contentFromSelection(tx.drawing, [circle], { x: 5, y: 5 }).content, source: null });
        tx.removeEntities([circle]);
        tx.setParams([]);
        const a = addInstance(tx, hole, { x: 0, y: 0 });
        const b = addInstance(tx, hole, { x: 10, y: 0 }, { overrides: { d: '5' } });
        pair = tx.addPart({ name: 'Pair', description: '', category: 'Holes', tags: [], exposed: [],
            content: contentFromSelection(tx.drawing, [a, b], { x: 0, y: 0 }).content,
            source: { library: 'Shop', path: 'Holes/Pair.p2d', hash: 'abc123' } });
        tx.removeEntities([a, b]);
        addInstance(tx, pair, { x: 100, y: 50 }, { angle: 0.5, scale: 2, mirror: true });
        addInstance(tx, hole, { x: -20, y: 0 }, { overrides: { d: '6' } });
    });
    return { d, hole, pair };
}

describe('.p2d version 2: parts and instances', () => {
    it('round trip keeps part definitions (nested), instances and overrides; schema valid', () => {
        const { d } = sample();
        const text = writeP2d(d);
        expect(text).toMatch(/^\{\n"format": "proper2d",\n"version": 9,/);
        expect(text).toContain('"parts": [\n{"id": ');
        expect(text).toContain('"type": "partRef"');
        expect(/[^\x20-\x7e\n]/.test(text)).toBe(false);
        expect(valid(JSON.parse(text)), JSON.stringify(valid.errors)).toBe(true);
        const back = parseP2d(text);
        expect(writeP2d(back)).toBe(text);
        expect(back.parts().map((p) => p.name)).toEqual(['Hole', 'Pair']);
        expect(back.parts()[1]?.source).toEqual({ library: 'Shop', path: 'Holes/Pair.p2d', hash: 'abc123' });
        // The nested instance geometry is the same after reading.
        const geo = (x: Drawing): string[] => [...x.entities()].flatMap((e) => (e.type === 'partRef' ? instanceItems(x, e) : []))
            .map((it) => JSON.stringify(it.shape, (_, v: unknown) => (typeof v === 'number' ? Number(v.toFixed(6)) : v)));
        expect(geo(back)).toEqual(geo(d));
        expect(geo(back)).toHaveLength(3);
    });

    it('refuses broken part data with readable errors', () => {
        const { d, hole } = sample();
        const text = writeP2d(d);
        expect(() => parseP2d(text.replace('"part": ' + hole, '"part": 999'))).toThrow(/part 999 missing/);
        expect(() => parseP2d(text.replace('"exposed": ["d"]', '"exposed": ["nope"]'))).toThrow(/no parameter nope/);
        expect(() => parseP2d(text.replace('"name": "Pair"', '"name": "Hole"'))).toThrow(/Duplicate part name/);
        expect(() => parseP2d(text.replace('"scale": 2', '"scale": 0'))).toThrow(P2dError);
        // A part containing itself (Hole holding an instance of Pair, which holds Hole).
        const raw = JSON.parse(text) as { parts: { content: { entities: Record<string, unknown>[]; points: unknown[] } }[] };
        const holePart = raw.parts[0];
        holePart?.content.points.push({ id: 9001, x: 0, y: 0 }, { id: 9002, x: 1, y: 0 });
        holePart?.content.entities.push({ id: 9003, type: 'partRef', layer: 1, b: 9001, d: 9002, part: raw.parts.length
            ? (JSON.parse(text) as { parts: { id: number }[] }).parts[1]?.id : 0, scale: 1, mirror: false, overrides: {} });
        expect(() => parseP2d(JSON.stringify(raw))).toThrow(/contains itself/);
    });

    it('library part file: metadata block, the drawing is the part; schema valid', () => {
        const d = new Drawing();
        d.transact('Part', (tx) => {
            tx.setParams([{ name: 'w', expr: '20' }]);
            const a = tx.addPoint(0, 0), b = tx.addPoint(20, 0);
            tx.addEntity({ type: 'line', p1: a, p2: b });
            tx.addConstraint({ type: 'dist', a, b, expr: 'w', driving: true, label: [0, 3] });
        });
        const meta = { name: 'Bar', description: 'A bar', category: 'Bars', tags: ['x'], exposed: ['w'] };
        const text = writeP2d(d, meta);
        expect(text.split('\n')[4]).toBe('"part": {"name": "Bar", "description": "A bar", "category": "Bars", "tags": ["x"], '
            + '"exposed": ["w"]},');
        expect(valid(JSON.parse(text)), JSON.stringify(valid.errors)).toBe(true);
        const r = parseP2dFile(text);
        expect(r.part).toEqual(meta);
        expect(r.drawing.entityCount).toBe(1);
        expect(parseP2dFile(writeP2d(d)).part).toBeNull();
        expect(() => parseP2dFile(text.replace('"exposed": ["w"]', '"exposed": ["q"]'))).toThrow(/exposed parameter "q"/);
    });

    it('DXF R12 export writes instances as their (exploded) geometry; the drawing is unchanged', () => {
        setPartSolver(partSolver(solver)); // Overrides are solved
        const { d } = sample();
        const before = writeP2d(d);
        const r = writeDxfR12(d);
        expect(writeP2d(d)).toBe(before);
        expect(r.text).not.toMatch(/^(INSERT|BLOCK)$/m);
        // Circles: two nested in Pair (scaled 2), one Hole instance: centers and radii.
        const circles: number[][] = [];
        const lines = r.text.split('\n').map((x) => x.trim());
        lines.forEach((v, i) => {
            if (v === 'CIRCLE') {
                const at = (code: string): number => Number(lines[lines.indexOf(code, i) + 1]);
                circles.push([at('10'), at('20'), at('40')].map((x) => Number(x.toFixed(4))));
            }
        });
        const m = { c: Math.cos(0.5), s: Math.sin(0.5) };
        // Pair is mirrored (part y -> -y) and scaled 2, then turned 0.5 rad, at (100, 50).
        const pairPt = (x: number, y: number): number[] => [100 + 2 * (m.c * x + m.s * y), 50 + 2 * (m.s * x - m.c * y)]
            .map((v) => Number(v.toFixed(4)));
        expect(circles.sort((a, b) => (a[0] ?? 0) - (b[0] ?? 0))).toEqual([
            [-20, 0, 3], [...pairPt(0, 0), 3.2], [...pairPt(10, 0), 5], // Radii x 2 in Pair
        ].sort((a, b) => (a[0] ?? 0) - (b[0] ?? 0)));
        expect(r.text).toContain("\n  8\nCut\n");
    });
});
