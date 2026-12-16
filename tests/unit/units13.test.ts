// Phase 13 display unit (mm / inch): typed and shown lengths, dimension values in the
// display unit, unit switching, parts / paste / explode across units, angle precision,
// .p2d version 5.

import { beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { Editor } from '../../src/app/editor';
import { applyProperty, getProperties } from '../../src/app/properties';
import { parseInput } from '../../src/app/cmdparse';
import { entityReadout } from '../../src/app/readout';
import { convertDimExpr, measureDim, measureDimShown, type DimConstraint } from '../../src/core/constraints';
import { P } from '../../src/core/entities';
import { contentFromSelection, explodeInstance, addInstance } from '../../src/core/parts';
import { applyUnitChange, planUnitChange } from '../../src/core/unitChange';
import type { LineEnt } from '../../src/core/types';
import { parseP2d } from '../../src/io/p2d/reader';
import { writeP2d } from '../../src/io/p2d/writer';
import { loadPlaneGcs } from '../../src/solver/planegcs';
import { Solver } from '../../src/solver/system';

let solver: Solver;
beforeAll(async () => { solver = new Solver(await loadPlaneGcs()); });

let ed: Editor;
beforeEach(() => {
    ed = new Editor();
    ed.setSolver(solver);
    ed.solve.auto = { coincident: false, on: false, mid: false, hv: false };
    ed.view.setSize(1000, 800);
    ed.view.scale = 1;
});

const cmd = (...lines: string[]): void => { for (const l of lines) ed.submit(l); };
const inch = (): void => { ed.drawing.transact('Unit', (tx) => { tx.setSettings({ unit: 'in' }); }); };
const lines = (): LineEnt[] => [...ed.drawing.entities()].filter((e): e is LineEnt => e.type === 'line');
const dims = (): DimConstraint[] => ed.drawing.constraints().filter((c): c is DimConstraint => 'expr' in c);

function addDist(l: LineEnt, expr: string): number {
    return ed.drawing.transact('Dim', (tx) => tx.addConstraint({ type: 'dist', a: l.p1, b: l.p2, expr, driving: true,
        label: [0, 5] }));
}

describe('inch display unit', () => {
    it('coordinates typed in a drawing in inches are stored in mm', () => {
        inch();
        cmd('li', '1,0', '@2,0');
        ed.escape();
        const l = lines()[0];
        if (!l) throw new Error('no line');
        expect(P(ed.drawing, l.p1)).toMatchObject({ x: 25.4, y: 0 });
        expect(P(ed.drawing, l.p2).x).toBeCloseTo(3 * 25.4, 9);
        expect(parseInput('@1<90', { x: 0, y: 0 }, new Map(), 25.4)).toEqual({ kind: 'point', p: { x: expect.closeTo(0, 9) as number, y: 25.4 } });
    });

    it('lengths are shown in inches, angles with the angle precision', () => {
        cmd('li', '0,0', '50.8,0');
        ed.escape();
        inch();
        ed.drawing.transact('Prec', (tx) => { tx.setSettings({ precision: 2, anglePrecision: 1 }); });
        const l = lines()[0];
        if (!l) throw new Error('no line');
        expect(ed.formatLength(50.8)).toBe('2');
        expect(ed.formatAngle(Math.PI / 3)).toBe('60\u00b0');
        expect(ed.formatArea(25.4 * 25.4 * 3)).toBe('3');
        expect(entityReadout(ed.drawing, l, 2)).toEqual(['Line ' + l.id, 'Length: 2', 'Angle: 0\u00b0']);
        const fs = getProperties(ed.drawing, new Set([l.id]));
        expect(fs.find((f) => f.key === 'length')?.value).toBe('2');
        expect(fs.find((f) => f.key === 'x2')?.value).toBe('2');
        applyProperty(ed.drawing, new Set([l.id]), 'length', '3', (s) => ed.evalExpr(s));
        expect(P(ed.drawing, l.p2).x).toBeCloseTo(76.2, 9);
        applyProperty(ed.drawing, new Set([l.id]), 'angle', '90', (s) => ed.evalExpr(s));
        expect(P(ed.drawing, l.p2).y).toBeCloseTo(76.2, 9); // Angle fields are not scaled
    });

    it('dimension values are in the display unit: "2" in an inch drawing solves to 50.8 mm', () => {
        inch();
        cmd('li', '0,0', '1,0');
        ed.escape();
        const l = lines()[0];
        if (!l) throw new Error('no line');
        const len = (): number => Math.hypot(P(ed.drawing, l.p2).x - P(ed.drawing, l.p1).x, P(ed.drawing, l.p2).y - P(ed.drawing, l.p1).y);
        const id = addDist(l, '2');
        expect(len()).toBeCloseTo(50.8, 6);
        const c = ed.drawing.constraint(id) as DimConstraint;
        expect(measureDim(ed.drawing, c)).toBeCloseTo(50.8, 6);
        expect(measureDimShown(ed.drawing, c)).toBeCloseTo(2, 9);
        expect(ed.dimValue(id)).toBeCloseTo(2, 9);
        // A parameter used in a length dimension is in inches too.
        cmd('w = 3');
        expect(ed.setDimExpr(id, 'w')).toBe(true);
        expect(len()).toBeCloseTo(76.2, 6);
    });

    it('a new dimension takes the measured value in the display unit', () => {
        inch();
        cmd('li', '0,0', '1.5,0');
        ed.escape();
        ed.setSelection(lines().map((l) => l.id));
        cmd('da');
        expect(dims().at(-1)?.expr).toBe('1.5');
    });

    it('switching the unit converts plain values and lists dimensions with parameters', () => {
        cmd('li', '0,0', '50.8,0', '50.8,25.4');
        ed.escape();
        const [a, b] = lines();
        if (!a || !b) throw new Error('no lines');
        cmd('h = 25.4');
        const d1 = addDist(a, '50.8');
        const d2 = addDist(b, 'h');
        const plan = planUnitChange(ed.drawing, 'in');
        expect(plan.exprs).toEqual([{ id: d1, expr: '2' }]);
        expect(plan.withParams).toEqual([d2]);
        cmd('h = 1'); // The user updates the parameter for inches
        ed.drawing.transact('Unit', (tx) => { applyUnitChange(tx, plan); });
        expect(ed.drawing.settings.unit).toBe('in');
        expect(P(ed.drawing, a.p2).x).toBeCloseTo(50.8, 6);
        expect(P(ed.drawing, b.p2).y).toBeCloseTo(25.4, 6);
    });

    it('expression conversion: plain numbers, areas squared, wrapped expressions unwrap', () => {
        expect(convertDimExpr({ type: 'dist' }, '2', 'in', 'mm')).toBe('50.8');
        expect(convertDimExpr({ type: 'area' }, '1', 'in', 'mm')).toBe('645.16');
        expect(convertDimExpr({ type: 'ang' }, '30', 'in', 'mm')).toBe('30');
        expect(convertDimExpr({ type: 'dist' }, 'w+1', 'in', 'mm')).toBe('(w+1)*25.4');
        expect(convertDimExpr({ type: 'dist' }, '(w+1)*25.4', 'mm', 'in')).toBe('w+1');
    });

    it('a part from an inch selection is stored in mm and explodes back in inches', () => {
        inch();
        cmd('li', '0,0', '1,0');
        ed.escape();
        const l = lines()[0];
        if (!l) throw new Error('no line');
        cmd('w = 2');
        addDist(l, 'w');
        const r = contentFromSelection(ed.drawing, [l.id], { x: 0, y: 0 });
        const c = r.content.constraints[0] as DimConstraint;
        expect(c.expr).toBe('(w)*25.4');
        const d = ed.drawing;
        const pid = d.transact('Part', (tx) => tx.addPart({ name: 'P', description: '', category: '', tags: [], exposed: [],
            content: r.content, source: null }));
        d.transact('Explode', (tx) => {
            const inst = addInstance(tx, pid, { x: 100, y: 0 }, { layer: d.layer0().id });
            explodeInstance(tx, inst);
        });
        const exprs = dims().map((x) => x.expr);
        expect(exprs).toContain('w');
        expect(exprs.filter((x) => x !== 'w')).toEqual(['w_2']); // The part's parameter came along, renamed
    });

    it('.p2d keeps the unit and the angle precision', () => {
        inch();
        ed.drawing.transact('Prec', (tx) => { tx.setSettings({ anglePrecision: 1 }); });
        const text = writeP2d(ed.drawing);
        expect(text).toContain('"anglePrecision": 1, "unit": "in"');
        const back = parseP2d(text);
        expect(back.settings.unit).toBe('in');
        expect(back.settings.anglePrecision).toBe(1);
        expect(() => parseP2d(text.replace('"unit": "in"', '"unit": "ft"'))).toThrow('unit');
    });
});
