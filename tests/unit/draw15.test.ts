// Phase 15 drawing feedback: values typed in the value boxes become constraints (Enter or
// click, no Tab needed), the angle from the X axis (constraint "angx"), the length and
// angle guide beside the segment.

import { readFileSync } from 'node:fs';
import { Ajv2020 } from 'ajv/dist/2020.js';
import { beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { Editor, type Mods } from '../../src/app/editor';
import { measureDim, type Constraint, type DimConstraint } from '../../src/core/constraints';
import { P } from '../../src/core/entities';
import { reversePoly } from '../../src/core/polyedit';
import { applyTransform, mirror, planTransform, rotate, scale } from '../../src/core/transform';
import type { Id, LineEnt, Pt } from '../../src/core/types';
import { parseP2d } from '../../src/io/p2d/reader';
import { writeP2d } from '../../src/io/p2d/writer';
import { loadPlaneGcs } from '../../src/solver/planegcs';
import { Solver } from '../../src/solver/system';

const NO: Mods = { shift: false, ctrl: false, alt: false };
let solver: Solver;
beforeAll(async () => { solver = new Solver(await loadPlaneGcs()); });
let ed: Editor;
beforeEach(() => {
    ed = new Editor();
    ed.setSolver(solver);
    ed.view.setSize(1000, 800);
    ed.view.scale = 4;
    ed.view.cx = ed.view.cy = 0;
    ed.setSnapMode('free');
});
const move = (x: number, y: number): void => { const s = ed.view.toScreen({ x, y }); ed.pointerMove(s.x, s.y, NO); };
function click(x: number, y: number): void {
    const s = ed.view.toScreen({ x, y });
    move(x, y);
    ed.pointerDown(s.x, s.y, 0, NO);
    ed.pointerUp(s.x, s.y, 0, NO);
}
const cons = (type?: string): Constraint[] => [...ed.drawing.constraints()].filter((c) => !type || c.type === type);
const dims = (type: string): DimConstraint[] => cons(type) as DimConstraint[];
const ents = (): Id[] => [...ed.drawing.entities()].map((e) => e.id);
const ends = (id: Id): [Pt, Pt] => { const e = ed.drawing.entity(id) as LineEnt; return [P(ed.drawing, e.p1), P(ed.drawing, e.p2)]; };
const setExpr = (id: Id, expr: string): void => { ed.drawing.transact('v', (tx) => { tx.updateConstraint(id, { expr }); }); };

describe('typed values become constraints', () => {
    it('line: length and angle typed, confirmed with Enter only', () => {
        ed.runCommand('li');
        click(0, 0);
        move(30, 10);
        ed.setInput('length', '50');
        ed.setInput('angle', '30');
        ed.inputEnter();
        expect(dims('dist').map((c) => c.expr)).toEqual(['50']);
        expect(dims('angx').map((c) => [c.expr, c.driving])).toEqual([['30', true]]);
        // Adjustable later: the line follows.
        setExpr(dims('angx')[0]?.id ?? 0, '60');
        setExpr(dims('dist')[0]?.id ?? 0, '20');
        const [a, b] = ends(ents()[0] ?? 0);
        expect(Math.hypot(b.x - a.x, b.y - a.y)).toBeCloseTo(20, 6);
        expect(Math.atan2(b.y - a.y, b.x - a.x) * 180 / Math.PI).toBeCloseTo(60, 6);
    });

    it('only what was typed is kept; a click confirms too; nothing typed adds no dimension', () => {
        ed.runCommand('li');
        click(0, 0);
        click(30, 20);
        expect(cons().filter((c) => 'expr' in c)).toEqual([]);
        move(60, 50);
        ed.setInput('length', '25');
        click(60, 50);
        expect(dims('dist').map((c) => c.expr)).toEqual(['25']);
        expect(dims('angx')).toEqual([]);
    });

    it('an angle along an axis becomes horizontal / vertical; a parameter stays a formula', () => {
        ed.drawing.transact('p', (tx) => { tx.setParams([{ name: 'w', expr: '40' }]); });
        ed.runCommand('li');
        click(0, 0);
        move(30, 30);
        ed.setInput('length', 'w/2');
        ed.setInput('angle', '90');
        ed.inputEnter();
        expect(dims('angx')).toEqual([]);
        expect(cons('ver')).toHaveLength(1);
        ed.drawing.transact('p', (tx) => { tx.setParams([{ name: 'w', expr: '60' }]); });
        const [a, b] = ends(ents()[0] ?? 0);
        expect(Math.hypot(b.x - a.x, b.y - a.y)).toBeCloseTo(30, 6);
    });

    it('angle to the previous segment: an angle between the two lines', () => {
        ed.runCommand('li');
        click(0, 0);
        click(40, 12);
        move(60, 40);
        ed.toggleAngleRef();
        ed.setInput('angle', '50');
        ed.inputEnter();
        const c = dims('ang')[0];
        expect(c).toMatchObject({ expr: '50', l1: ents()[0], l2: ents()[1], sgn: 1 });
        expect(c ? measureDim(ed.drawing, c) : 0).toBeCloseTo(50, 6);
    });

    it('polyline segments, circle and rectangle in the same way', () => {
        ed.runCommand('py');
        click(0, 0);
        move(30, 10);
        ed.setInput('length', '40');
        ed.setInput('angle', '20');
        ed.inputEnter();
        click(60, 60);
        ed.enter();
        expect(dims('dist').map((c) => c.expr)).toEqual(['40']);
        expect(dims('angx').map((c) => c.expr)).toEqual(['20']);
        ed.escape();
        ed.runCommand('ci');
        click(-50, 0);
        move(-40, 0);
        ed.setInput('diameter', '24');
        ed.inputEnter();
        expect(dims('dia').map((c) => c.expr)).toEqual(['24']);
        ed.escape();
        ed.runCommand('re');
        click(-100, -50);
        move(-80, -40);
        ed.setInput('w', '30');
        ed.setInput('h', '15');
        ed.inputEnter();
        expect(dims('dist').map((c) => c.expr).sort()).toEqual(['15', '30', '40']);
    });
});

describe('angle from the X axis (angx)', () => {
    const build = (expr = '30'): { l: Id; c: Id } => ed.drawing.transact('b', (tx) => {
        const a = tx.addPoint(0, 0), b = tx.addPoint(40 * Math.cos(Math.PI / 6), 20);
        const l = tx.addEntity({ type: 'line', p1: a, p2: b });
        return { l, c: tx.addConstraint({ type: 'angx', l, expr, driving: true, label: [10, 3] }) };
    });
    const expr = (id: Id): string | undefined => { const c = ed.drawing.constraint(id); return c?.type === 'angx' ? (c.disabled ? 'off' : c.expr) : undefined; };
    const run = (l: Id, m: ReturnType<typeof rotate>): void => {
        ed.drawing.transact('t', (tx) => applyTransform(tx, m, planTransform(ed.drawing, [l], m), { scaleDims: true, drop: true, dropLinking: true }));
    };

    it('the command adds it to the selected line with the measured value', () => {
        ed.drawing.transact('l', (tx) => tx.addEntity({ type: 'line', p1: tx.addPoint(0, 0), p2: tx.addPoint(-10, -10) }));
        ed.setSelection(ents());
        ed.runCommand('dx');
        expect(dims('angx').map((c) => c.expr)).toEqual(['225']);
    });

    it('turns with the line; a formula that cannot follow is switched off; scaling keeps it', () => {
        const { l, c } = build();
        run(l, rotate(Math.PI / 4));
        expect(expr(c)).toBe('75');
        run(l, mirror({ x: 0, y: 0 }, { x: 1, y: 0 }));
        expect(expr(c)).toBe('285');
        run(l, scale(2, 2));
        expect(expr(c)).toBe('285');
        ed.drawing.transact('x', (tx) => { tx.updateConstraint(c, { expr: '280+5' }); });
        run(l, rotate(0.3));
        expect(expr(c)).toBe('off');
    });

    it('follows a reversed polyline by 180 degrees', () => {
        const { pl, c } = ed.drawing.transact('p', (tx) => {
            const id = tx.addEntity({ type: 'polyline', v: [tx.addPoint(0, 0), tx.addPoint(10, 10), tx.addPoint(30, 10)], segs: [{ k: 'line' }, { k: 'line' }], closed: false });
            const e = tx.drawing.entity(id);
            const seg = e?.type === 'polyline' ? e.segs[0]?.id ?? 0 : 0;
            return { pl: id, c: tx.addConstraint({ type: 'angx', l: seg, expr: '45', driving: true, label: [5, 5] }) };
        });
        ed.drawing.transact('r', (tx) => { reversePoly(tx, pl); });
        const k = ed.drawing.constraint(c);
        expect(k?.type === 'angx' ? ((Number(k.expr) % 360) + 360) % 360 : 0).toBeCloseTo(225, 9);
        expect(k?.type === 'angx' ? measureDim(ed.drawing, k) : 0).toBeCloseTo(225, 6);
    });

    it('is saved and opened again; the file fits the schema', () => {
        const { c } = build();
        const text = writeP2d(ed.drawing);
        const validate = new Ajv2020({ allErrors: true }).compile(JSON.parse(readFileSync('src/io/p2d/p2d-v7.schema.json', 'utf8')) as object);
        expect(validate(JSON.parse(text)), JSON.stringify(validate.errors)).toBe(true);
        expect(parseP2d(text).constraint(c)).toEqual(ed.drawing.constraint(c));
    });
});

describe('length and angle beside the segment', () => {
    it('from the X axis, and from the previous segment going on', () => {
        ed.runCommand('li');
        expect(ed.drawGuide()).toBeNull();
        click(0, 0);
        move(0, 30);
        expect(ed.drawGuide()?.from).toBeCloseTo(0, 9);
        expect(ed.drawGuide()?.sweep).toBeCloseTo(Math.PI / 2, 9);
        click(0, 30);
        ed.toggleAngleRef();
        move(-30, 30);
        expect(ed.drawGuide()?.from).toBeCloseTo(Math.PI / 2, 9);
        expect(ed.drawGuide()?.sweep).toBeCloseTo(Math.PI / 2, 9);
        ed.escape();
        ed.escape();
        ed.runCommand('ci');
        click(0, 0);
        move(10, 0);
        expect(ed.drawGuide()).toBeNull(); // Radius and diameter boxes only
    });
});
