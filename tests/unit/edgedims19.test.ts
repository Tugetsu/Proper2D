// Phase 19: dimensions to the edges of circles and arcs (Alibre's slot dimension options) and
// the minor radius of an ellipse: measuring, solving, file format, transforms.

import { readFileSync } from 'node:fs';
import Ajv2020 from 'ajv/dist/2020';
import { beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { Editor } from '../../src/app/editor';
import { edgeSpan, measureDim, type CircleAt, type DimConstraint, type DimDir, type NewConstraint } from '../../src/core/constraints';
import { P } from '../../src/core/entities';
import type { Id } from '../../src/core/types';
import { parseP2d } from '../../src/io/p2d/reader';
import { writeP2d } from '../../src/io/p2d/writer';
import { loadPlaneGcs } from '../../src/solver/planegcs';
import { Solver } from '../../src/solver/system';
import { addArc, addCircle, addLine } from '../../src/tools/create';
import { addEllipse } from '../../src/core/ellipse';
import { answerDialog, currentDialog } from '../../src/ui/dialog';

let solver: Solver;
beforeAll(async () => { solver = new Solver(await loadPlaneGcs()); });
let ed: Editor;
beforeEach(() => {
    ed = new Editor();
    ed.setSolver(solver);
});
const F = { expr: '1', driving: true, label: [0, 5] as [number, number] };
const cc = (e1: Id, e2: Id, at1: CircleAt, at2: CircleAt, dir: DimDir = 'near'): NewConstraint => ({ type: 'ccdist', e1, e2, at1, at2, dir, ...F });
const measure = (c: NewConstraint): number => measureDim(ed.drawing, { ...c, id: 0 } as DimConstraint);
const add = (c: NewConstraint, expr: string): Id => ed.drawing.transact('d', (tx) => tx.addConstraint({ ...c, expr } as NewConstraint));
const set = (id: Id, expr: string): void => { ed.drawing.transact('e', (tx) => { tx.updateConstraint(id, { expr }); }); };
const value = (id: Id): number => measureDim(ed.drawing, ed.drawing.constraint(id) as DimConstraint);
const r = (id: Id): number => { const e = ed.drawing.entity(id); return e?.type === 'circle' ? e.r : NaN; };

// Circles of radius 2 and 3, centers 10 apart in x and 0 in y.
const two = (x = 10, y = 0): [Id, Id] => ed.drawing.transact('c', (tx) => [addCircle(tx, { x: 0, y: 0 }, 2), addCircle(tx, { x, y }, 3)]);

describe('two circles', () => {
    // Alibre's numbering: 0 outside, 1 outside-middle, 2 middle-outside, 4 inside, 5 inside-middle,
    // 6 middle-inside, 7 outside-center, 8 center-outside, 9 outside-inside, 10 inside-outside,
    // 11 center-inside, 12 inside-center (3 center-center is a plain distance).
    const CASES: [number, CircleAt, CircleAt, number][] = [[0, 'out', 'out', 15], [1, 'out', 'mid', 7], [2, 'mid', 'out', 8],
        [4, 'in', 'in', 5], [5, 'in', 'mid', 3], [6, 'mid', 'in', 2], [7, 'out', 'center', 12], [8, 'center', 'out', 13],
        [9, 'out', 'in', 9], [10, 'in', 'out', 11], [11, 'center', 'in', 7], [12, 'in', 'center', 8]];
    it.each(CASES)('choice %i (%s - %s) measures and drives', (_n, a, b, want) => {
        const [c1, c2] = two();
        expect(measure(cc(c1, c2, a, b))).toBeCloseTo(want, 9);
        const id = add(cc(c1, c2, a, b), String(want));
        set(id, String(want + 4));
        expect(value(id)).toBeCloseTo(want + 4, 6);
        expect(ed.solve.analysis?.redundant.size).toBe(0);
    });

    it('horizontal and vertical', () => {
        const [c1, c2] = two(10, -20);
        expect(measure(cc(c1, c2, 'out', 'out', 'hor'))).toBeCloseTo(15, 9);
        expect(measure(cc(c1, c2, 'in', 'in', 'ver'))).toBeCloseTo(15, 9);
        const h = add(cc(c1, c2, 'out', 'out', 'hor'), '15'), v = add(cc(c1, c2, 'in', 'in', 'ver'), '15');
        set(h, '30');
        set(v, '40');
        expect(value(h)).toBeCloseTo(30, 6);
        expect(value(v)).toBeCloseTo(40, 6);
        const s = edgeSpan(ed.drawing, ed.drawing.constraint(h) as never);
        expect(s.a.x).toBeLessThan(s.b.x);
    });

    it('with both radii and one center held the other circle moves', () => {
        const [c1, c2] = two();
        ed.drawing.transact('r', (tx) => {
            tx.addConstraint({ type: 'rad', e: c1, expr: '2', driving: true, label: [0, 0] });
            tx.addConstraint({ type: 'rad', e: c2, expr: '3', driving: true, label: [0, 0] });
            const e = tx.drawing.entity(c1);
            if (e?.type === 'circle') tx.addConstraint({ type: 'fix', p: e.c });
        });
        const id = add(cc(c1, c2, 'in', 'in'), '20');
        const e = ed.drawing.entity(c2);
        const p = e?.type === 'circle' ? P(ed.drawing, e.c) : { x: 0, y: 0 };
        expect(Math.hypot(p.x, p.y)).toBeCloseTo(25, 6);
        expect([r(c1), r(c2)]).toEqual([2, 3].map((x) => expect.closeTo(x, 6) as number));
        expect(value(id)).toBeCloseTo(20, 6);
        expect(ed.solve.analysis?.dof).toBe(1); // Around the first one
    });

    it('circles with one center: the width of the ring', () => {
        const [a, b] = ed.drawing.transact('c', (tx) => {
            const c = tx.addPoint(0, 0);
            return [tx.addEntity({ type: 'circle', c, r: 5 }), tx.addEntity({ type: 'circle', c, r: 8 })];
        });
        const id = add(cc(a, b, 'out', 'in'), '3');
        expect(value(id)).toBeCloseTo(3, 9);
        set(id, '6');
        expect(Math.abs(r(b) - r(a))).toBeCloseTo(6, 6);
    });

    it('two edges or an edge and a center, not center and middle', () => {
        const [c1, c2] = two();
        expect(() => add(cc(c1, c2, 'center', 'mid'), '5')).toThrow('has to be an edge');
    });
});

describe('a point or a line and a circle', () => {
    it('point: inside and outside edge, also with the point in the circle', () => {
        const [c, p, q] = ed.drawing.transact('c', (tx) => [addCircle(tx, { x: 10, y: 0 }, 3), tx.addEntity({ type: 'point', p: tx.addPoint(0, 0) }),
            tx.addEntity({ type: 'point', p: tx.addPoint(9, 0) })]);
        const pt = (id: Id | undefined): Id => { const e = ed.drawing.entity(id ?? 0); return e?.type === 'point' ? e.p : 0; };
        const pc = (id: Id | undefined, at: 'in' | 'out', dir: DimDir = 'near'): NewConstraint => ({ type: 'pcdist', p: pt(id), e: c, at, dir, ...F });
        expect(measure(pc(p, 'in'))).toBeCloseTo(7, 9);
        expect(measure(pc(p, 'out'))).toBeCloseTo(13, 9);
        expect(measure(pc(p, 'out', 'hor'))).toBeCloseTo(13, 9);
        expect(measure(pc(q, 'in'))).toBeCloseTo(2, 9);
        const id = add(pc(q, 'in'), '1.5');
        expect(value(id)).toBeCloseTo(1.5, 6);
        const id2 = add(pc(p, 'in'), '9');
        expect(value(id2)).toBeCloseTo(9, 6);
    });

    it('line to a circle and to an arc', () => {
        const [l, c, a] = ed.drawing.transact('c', (tx) => [addLine(tx, { x: 0, y: 0 }, { x: 50, y: 0 }), addCircle(tx, { x: 20, y: 10 }, 3),
            addArc(tx, { x: 40, y: -10 }, 4, 0, 2)]);
        const lc = (e: Id | undefined, at: 'in' | 'out'): NewConstraint => ({ type: 'lcdist', l, e: e ?? 0, at, ...F });
        expect(measure(lc(c, 'in'))).toBeCloseTo(7, 9);
        expect(measure(lc(a, 'out'))).toBeCloseTo(14, 9);
        const i = add(lc(c, 'in'), '5'), o = add(lc(a, 'out'), '20');
        expect(value(i)).toBeCloseTo(5, 6);
        expect(value(o)).toBeCloseTo(20, 6);
    });

    it('minor radius of an ellipse', () => {
        const e = ed.drawing.transact('c', (tx) => addEllipse(tx, { c: { x: 0, y: 0 }, a: 20, b: 10, rot: 0.3 }));
        const id = add({ type: 'minr', e, ...F }, '8');
        expect(value(id)).toBeCloseTo(8, 6);
    });
});

describe('file and transforms', () => {
    const build = (): Id[] => {
        const [c1, c2] = two();
        const l = ed.drawing.transact('l', (tx) => addLine(tx, { x: 0, y: -30 }, { x: 50, y: -30 }));
        const p = ed.drawing.transact('p', (tx) => tx.addPoint(-20, 0));
        ed.drawing.transact('q', (tx) => { tx.addEntity({ type: 'point', p }); });
        return [add(cc(c1, c2, 'out', 'mid', 'hor'), '7'), add({ type: 'lcdist', l, e: c1, at: 'out', ...F }, '32'), add({ type: 'pcdist', p, e: c1, at: 'in', dir: 'near', ...F }, '18')];
    };

    it('written in the current version, read back the same, valid by the schema; version 7 still opens', () => {
        build();
        const text = writeP2d(ed.drawing);
        expect(text).toContain('"type": "ccdist", "e1": ');
        expect(text).toContain('"at1": "out", "at2": "mid", "dir": "hor", "expr": "7"');
        expect(writeP2d(parseP2d(text))).toBe(text);
        const ok = new Ajv2020({ allErrors: true }).compile(JSON.parse(readFileSync('src/io/p2d/p2d-v9.schema.json', 'utf8')) as object);
        expect(ok(JSON.parse(text)), JSON.stringify(ok.errors)).toBe(true);
        expect(() => parseP2d(text.replace('"at2": "mid"', '"at2": "top"'))).toThrow('"at2" must be one of');
        const old = writeP2d(new Editor().drawing).replace('"version": 9', '"version": 7');
        expect(writeP2d(parseP2d(old))).toContain('"version": 9');
    });

    it('a quarter turn makes horizontal vertical; scaling scales the values', async () => {
        const [h, l] = build() as [Id, Id, Id];
        ed.selectAll();
        ed.runTransform({ a: 0, b: 2, c: -2, d: 0, e: 0, f: 0 }, 'Turn and scale', 0);
        await Promise.resolve();
        expect(currentDialog()?.title).toBe('Scale dimensions');
        answerDialog('ok');
        await ed.pendingTransform;
        expect(ed.drawing.constraint(h)).toMatchObject({ dir: 'ver', expr: '14' });
        expect(ed.drawing.constraint(l)).toMatchObject({ expr: '64' });
        expect(value(h)).toBeCloseTo(14, 6);
    });
});
