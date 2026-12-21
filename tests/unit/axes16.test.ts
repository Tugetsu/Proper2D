// Phase 16, file format 7 and solver: constraints on the X / Y axes and the origin
// (reserved ids), the bisector constraint, equal ellipses, stored next number, layer
// "snap" and the drawing's "axes" setting.

import { readFileSync } from 'node:fs';
import { Ajv2020 } from 'ajv/dist/2020.js';
import { beforeAll, describe, expect, it } from 'vitest';
import type { NewConstraint } from '../../src/core/constraints';
import { contentFromSelection } from '../../src/core/parts';
import { Drawing } from '../../src/core/drawing';
import { duplicateEntities } from '../../src/core/duplicate';
import { P } from '../../src/core/entities';
import { applyTransform, planTransform, translate } from '../../src/core/transform';
import { AXIS_X, AXIS_Y, DEFAULT_ATTRS, ORIGIN_PT, type EllipseEnt, type Id, type LineEnt } from '../../src/core/types';
import { parseP2d } from '../../src/io/p2d/reader';
import { writeP2d } from '../../src/io/p2d/writer';
import { SolveState } from '../../src/app/solveState';
import { loadPlaneGcs } from '../../src/solver/planegcs';
import { Solver } from '../../src/solver/system';

let solver: Solver;
beforeAll(async () => { solver = new Solver(await loadPlaneGcs()); });
const validate = new Ajv2020({ allErrors: true })
    .compile(JSON.parse(readFileSync('src/io/p2d/p2d-v9.schema.json', 'utf8')) as object);

function fresh(): Drawing {
    const d = new Drawing(), st = new SolveState();
    st.solver = solver;
    d.setCommitHook((tx, _l, opts) => { st.hook(tx, opts, 0); });
    st.refresh(d);
    d.onChange(() => { st.refresh(d); });
    return d;
}
function line(d: Drawing, x1: number, y1: number, x2: number, y2: number, start?: Id): Id {
    return d.transact('line', (tx) => tx.addEntity({ type: 'line', p1: start ?? tx.addPoint(x1, y1), p2: tx.addPoint(x2, y2),
        layer: d.layer0().id, ...DEFAULT_ATTRS }));
}
function ellipse(d: Drawing, x: number, y: number, mx: number, my: number, ratio: number): Id {
    return d.transact('ell', (tx) => tx.addEntity({ type: 'ellipse', c: tx.addPoint(x, y), m: tx.addPoint(mx, my), ratio,
        layer: d.layer0().id, ...DEFAULT_ATTRS }));
}
const con = (d: Drawing, ...c: NewConstraint[]): Id[] => d.transact('con', (tx) => c.map((x) => tx.addConstraint(x)));
const ln = (d: Drawing, id: Id): LineEnt => d.entity(id) as LineEnt;
const ang = (d: Drawing, id: Id): number => {
    const a = P(d, ln(d, id).p1), b = P(d, ln(d, id).p2);
    return Math.atan2(b.y - a.y, b.x - a.x) * 180 / Math.PI;
};
const roundTrip = (d: Drawing): Drawing => {
    const text = writeP2d(d);
    expect(validate(JSON.parse(text)), JSON.stringify(validate.errors)).toBe(true);
    const back = parseP2d(text);
    expect(writeP2d(back)).toBe(text);
    return back;
};

describe('axes and origin in constraints', () => {
    it('a dimension to the axes places a point and the origin stays', () => {
        const d = fresh(), l = line(d, 30, 20, 60, 25), p = ln(d, l).p1;
        con(d, { type: 'pldist', p, l: AXIS_Y, expr: '12', driving: true, label: [0, 0] },
            { type: 'pldist', p, l: AXIS_X, expr: '7', driving: true, label: [0, 0] });
        expect(P(d, p).x).toBeCloseTo(12, 6);
        expect(P(d, p).y).toBeCloseTo(7, 6);
        expect(P(d, ORIGIN_PT)).toMatchObject({ x: 0, y: 0 });
        roundTrip(d);
    });

    it('parallel, point on axis, symmetric and distance to the origin hold', () => {
        const d = fresh(), a = line(d, 5, 10, 30, 14), b = line(d, 10, -8, 20, 3), c = line(d, 8, 20, 25, 31), m = line(d, -9, 21, -24, 30);
        con(d, { type: 'par', l1: AXIS_X, l2: a });
        expect(ang(d, a)).toBeCloseTo(0, 6);
        con(d, { type: 'on', p: ln(d, b).p2, e: AXIS_X });
        expect(P(d, ln(d, b).p2).y).toBeCloseTo(0, 6);
        con(d, { type: 'dist', a: ORIGIN_PT, b: ln(d, b).p1, expr: '25', driving: true, label: [0, 0] });
        expect(Math.hypot(P(d, ln(d, b).p1).x, P(d, ln(d, b).p1).y)).toBeCloseTo(25, 6);
        con(d, { type: 'sym', a: ln(d, c).p1, b: ln(d, m).p1, l: AXIS_Y });
        expect(P(d, ln(d, c).p1).x).toBeCloseTo(-P(d, ln(d, m).p1).x, 6);
        expect(P(d, ln(d, c).p1).y).toBeCloseTo(P(d, ln(d, m).p1).y, 6);
        roundTrip(d);
    });

    it('an axis fully constrains: fixed angle and distance leave no freedom', () => {
        const d = fresh(), st = new SolveState(), l = line(d, 3, 4, 20, 9), e = ln(d, l);
        con(d, { type: 'par', l1: AXIS_X, l2: l }, { type: 'pldist', p: e.p1, l: AXIS_X, expr: '5', driving: true, label: [0, 0] },
            { type: 'pldist', p: e.p1, l: AXIS_Y, expr: '5', driving: true, label: [0, 0] },
            { type: 'dist', a: e.p1, b: e.p2, expr: '20', driving: true, label: [0, 0] });
        st.solver = solver;
        st.refresh(d);
        expect(st.analysis?.dof).toBe(0);
    });

    it('two free pieces tied to the same axis stay separate (one does not move the other)', () => {
        const d = fresh(), a = line(d, 5, 10, 30, 14), b = line(d, 10, -8, 20, -3);
        con(d, { type: 'par', l1: AXIS_X, l2: a });
        const before = { ...P(d, ln(d, a).p1) };
        con(d, { type: 'on', p: ln(d, b).p1, e: AXIS_X });
        expect(P(d, ln(d, a).p1)).toEqual(before);
    });

    it('copies leave the axes constraints behind, and a move solves with them', () => {
        const d = fresh(), l = line(d, 5, 10, 30, 14);
        con(d, { type: 'on', p: ln(d, l).p1, e: AXIS_X });
        const n = d.constraintCount;
        d.transact('dup', (tx) => { duplicateEntities(tx, [l]); });
        expect(d.constraintCount).toBe(n);
        expect(contentFromSelection(d, [l], { x: 0, y: 0 }).content.constraints).toEqual([]);
        const plan = planTransform(d, [l], translate(10, 0));
        expect(plan.linking).toHaveLength(1);
        d.transact('move', (tx) => { applyTransform(tx, translate(10, 0), plan, { scaleDims: true, drop: true, dropLinking: false }); });
        expect(P(d, ln(d, l).p1).x).toBeCloseTo(15, 6);
        expect(P(d, ln(d, l).p1).y).toBeCloseTo(0, 6);
    });

    it('the reserved ids are refused for geometry and anything else', () => {
        const d = fresh();
        line(d, 0, 0, 10, 0);
        const bad = writeP2d(d).replace(/"p1": \d+/, '"p1": -1');
        expect(() => parseP2d(bad)).toThrow();
    });
});

describe('bisector constraint', () => {
    it('keeps halving the angle when the lines turn', () => {
        const d = fresh(), a = line(d, 0, 0, 50, 0), b = line(d, 0, 0, 0, 40, ln(d, a).p1), m = line(d, 0, 0, 20, 20, ln(d, a).p1);
        con(d, { type: 'bis', l: m, l1: a, l2: b }, { type: 'angx', l: a, expr: '0', driving: true, label: [0, 0] });
        const [id] = con(d, { type: 'ang', l1: a, l2: b, sgn: 1, expr: '90', driving: true, label: [0, 0] });
        expect(ang(d, m)).toBeCloseTo(45, 5);
        d.transact('v', (tx) => { tx.updateConstraint(id ?? 0, { expr: '50' }); });
        expect(ang(d, b)).toBeCloseTo(50, 5);
        expect(ang(d, m)).toBeCloseTo(25, 5);
        roundTrip(d);
    });

    it('works with lines drawn the other way round and a crossing away from their ends', () => {
        const d = fresh(), a = line(d, 50, 0, 10, 0), b = line(d, 0, 10, 0, 40), m = line(d, 0, 0, 20, 21);
        con(d, { type: 'angx', l: a, expr: '180', driving: true, label: [0, 0] },
            { type: 'angx', l: b, expr: '90', driving: true, label: [0, 0] });
        con(d, { type: 'bis', l: m, l1: a, l2: b });
        expect(ang(d, m)).toBeCloseTo(45, 5);
        // Its start lies on both lines (the corner).
        const s = P(d, ln(d, m).p1), pa = P(d, ln(d, a).p1), pb = P(d, ln(d, b).p1);
        expect(s.y).toBeCloseTo(pa.y, 5);
        expect(s.x).toBeCloseTo(pb.x, 5);
    });
});

describe('equal ellipses', () => {
    it('makes both radii the same', () => {
        const d = fresh(), a = ellipse(d, 0, 0, 20, 0, 0.5), b = ellipse(d, 100, 0, 100, 12, 0.8);
        con(d, { type: 'eq', e1: a, e2: b });
        const size = (id: Id): number[] => {
            const e = d.entity(id) as EllipseEnt, c = P(d, e.c), m = P(d, e.m), r = Math.hypot(m.x - c.x, m.y - c.y);
            return [r, r * e.ratio];
        };
        expect(size(a)[0]).toBeCloseTo(size(b)[0] ?? 0, 5);
        expect(size(a)[1]).toBeCloseTo(size(b)[1] ?? 0, 5);
        expect(() => con(d, { type: 'eq', e1: a, e2: line(d, 0, 50, 10, 50) })).toThrow();
    });
});

describe('numbers, layers and settings in the file', () => {
    it('numbers of deleted objects are not used again after saving and opening', () => {
        const d = fresh(), keep = line(d, 0, 0, 10, 0);
        expect(writeP2d(d)).not.toContain('"nextId"'); // Only when needed
        const gone = line(d, 0, 5, 10, 5);
        d.transact('del', (tx) => { tx.removeEntities([gone]); });
        const back = roundTrip(d), id = line(back, 0, 9, 10, 9);
        expect(id).toBeGreaterThan(gone);
        expect(back.entity(keep)).toBeDefined();
    });

    it('layer "snap" and setting "axes" are stored only when off', () => {
        const d = fresh();
        expect(writeP2d(d)).not.toMatch(/"snap"|"axes"/);
        d.transact('x', (tx) => { tx.updateLayer(d.layer0().id, { snap: false }); tx.setSettings({ axes: false }); });
        const back = roundTrip(d);
        expect(back.layer0().snap).toBe(false);
        expect(back.settings.axes).toBe(false);
    });

    it('opens a version 6 file', () => {
        const d = parseP2d(readFileSync('tests/fixtures/phase16/move-line.p2d', 'utf8'));
        expect(writeP2d(d)).toContain('"version": 9,');
    });
});
