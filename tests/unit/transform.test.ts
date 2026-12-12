// Phase 4 core: affine transforms, groups, constraint policy under transforms (SPEC 6).

import { beforeAll, describe, expect, it } from 'vitest';
import { Editor } from '../../src/app/editor';
import { SolveRejected } from '../../src/app/solveState';
import { Drawing, type Tx } from '../../src/core/drawing';
import {
    apply, applyTransform, classify, compose, mirror, planQuestions, planTransform, rotate, scale, skew, translate,
    type Affine,
} from '../../src/core/transform';
import type { Id } from '../../src/core/types';
import { parseP2d } from '../../src/io/p2d/reader';
import { writeP2d } from '../../src/io/p2d/writer';
import { loadPlaneGcs } from '../../src/solver/planegcs';
import { Solver } from '../../src/solver/system';

let solver: Solver;
beforeAll(async () => { solver = new Solver(await loadPlaneGcs()); });

function editor(): Editor {
    const ed = new Editor();
    ed.setSolver(solver);
    ed.solve.auto = { coincident: false, on: false, mid: false, hv: false };
    return ed;
}

const line = (tx: Tx, x1: number, y1: number, x2: number, y2: number): Id =>
    tx.addEntity({ type: 'line', p1: tx.addPoint(x1, y1), p2: tx.addPoint(x2, y2) });

// Rectangle 40 x 20 at the origin with H/V, a width (hdist) and height (vdist) dimension.
function rect(d: Drawing): { ids: Id[]; w: Id; h: Id } {
    return d.transact('rect', (tx) => {
        const a = tx.addPoint(0, 0), b = tx.addPoint(40, 0), c = tx.addPoint(40, 20), e = tx.addPoint(0, 20);
        const ids = [
            tx.addEntity({ type: 'line', p1: a, p2: b }), tx.addEntity({ type: 'line', p1: b, p2: c }),
            tx.addEntity({ type: 'line', p1: c, p2: e }), tx.addEntity({ type: 'line', p1: e, p2: a }),
        ];
        tx.addConstraint({ type: 'hor', l: ids[0] ?? 0 });
        tx.addConstraint({ type: 'ver', l: ids[1] ?? 0 });
        tx.addConstraint({ type: 'hor', l: ids[2] ?? 0 });
        tx.addConstraint({ type: 'ver', l: ids[3] ?? 0 });
        tx.addConstraint({ type: 'fix', p: a });
        const w = tx.addConstraint({ type: 'hdist', a, b, expr: '40', driving: true, label: [0, -5] });
        const h = tx.addConstraint({ type: 'vdist', a: b, b: c, expr: '20', driving: true, label: [5, 0] });
        return { ids, w, h };
    });
}

function run(d: Drawing, ids: Id[], m: Affine, ch = { scaleDims: true, drop: true, dropLinking: false }): Id[] {
    const plan = planTransform(d, ids, m);
    return d.transact('Transform', (tx) => applyTransform(tx, m, plan, ch), { pin: plan.points });
}

const P = (d: Drawing, id: Id): { x: number; y: number } => d.point(id) ?? { x: NaN, y: NaN };

describe('affine transforms', () => {
    it('rotate, scale, mirror, skew, compose and classify', () => {
        const r = rotate(Math.PI / 2, { x: 10, y: 0 });
        expect(apply(r, { x: 20, y: 0 })).toEqual({ x: 10, y: 10 }); // Exact for 90 degrees
        const k = classify(r);
        expect(k.similarity).toBe(true);
        expect(k.axes?.x).toEqual({ to: 'y', sign: 1, k: 1 });
        expect(classify(rotate(0.5)).axes).toBeNull();
        const mx = mirror({ x: 5, y: 0 }, { x: 5, y: 1 }); // Vertical line x = 5
        expect(apply(mx, { x: 0, y: 3 })).toEqual({ x: 10, y: 3 });
        expect(classify(mx).mirrored).toBe(true);
        const md = mirror({ x: 0, y: 0 }, { x: 1, y: 1 });
        const q = apply(md, { x: 3, y: 1 });
        expect(q.x).toBeCloseTo(1, 12);
        expect(q.y).toBeCloseTo(3, 12);
        const s = scale(2, 3, { x: 1, y: 1 });
        expect(apply(s, { x: 2, y: 2 })).toEqual({ x: 3, y: 4 });
        expect(classify(s).similarity).toBe(false);
        expect(classify(scale(2)).k).toBe(2);
        expect(classify(skew(0.5, 0)).similarity).toBe(false);
        expect(classify(skew(0.5, 0)).axes).toBeNull();
        const c = compose(translate(5, 0), rotate(Math.PI));
        expect(apply(c, { x: 1, y: 0 })).toEqual({ x: 4, y: 0 });
        expect(() => classify(scale(0, 1))).toThrow(/zero size/);
    });
});

describe('groups', () => {
    it('group, nest, ungroup, delete members; integrity and file round trip', () => {
        const d = new Drawing();
        const [a, b, c] = d.transact('x', (tx) => [line(tx, 0, 0, 1, 0), line(tx, 0, 1, 1, 1), line(tx, 0, 2, 1, 2)]);
        const g1 = d.transact('Group', (tx) => tx.addGroup('Group 1', [a, b]));
        const g2 = d.transact('Group', (tx) => tx.addGroup('Group 2', [g1, c]));
        expect(d.topGroup(a)).toBe(g2);
        expect(d.parentGroup(a)).toBe(g1);
        expect(d.groupEntities(g2)).toEqual([a, b, c]);
        // File round trip (schema-checked format in p2d.test.ts).
        const text = writeP2d(d);
        expect(text).toContain('"groups": [\n{"id": ' + String(g1) + ', "name": "Group 1", "members": [');
        const back = parseP2d(text);
        expect(back.groups()).toEqual(d.groups());
        // Ungroup the outer group: the inner group and c are top level again.
        d.transact('Ungroup', (tx) => { tx.removeGroup(g2); });
        expect(d.topGroup(a)).toBe(g1);
        expect(d.topGroup(c)).toBeNull();
        d.undo();
        expect(d.topGroup(c)).toBe(g2);
        // Deleting all members of g1 removes g1 from g2; deleting c then removes g2.
        d.transact('Delete', (tx) => { tx.removeEntities([a, b]); });
        expect(d.group(g1)).toBeUndefined();
        expect(d.group(g2)?.members).toEqual([c]);
        d.transact('Delete', (tx) => { tx.removeEntities([c]); });
        expect(d.groups()).toHaveLength(0);
        // Grouping a member of a group: the new group takes its place in the parent.
        const d2 = new Drawing();
        const [x, y, z] = d2.transact('x', (tx) => [line(tx, 0, 0, 1, 0), line(tx, 0, 1, 1, 1), line(tx, 0, 2, 1, 2)]);
        const outer = d2.transact('g', (tx) => tx.addGroup('O', [x, y, z]));
        const inner = d2.transact('g', (tx) => tx.addGroup('I', [x, y]));
        expect(d2.group(outer)?.members).toEqual([z, inner]);
        // Integrity: a member in two groups, a missing member, a cycle.
        expect(() => { d2.transact('bad', (tx) => { tx.updateGroup(outer, { members: [x, inner, z] }); }); })
            .toThrow(/in groups/);
        expect(() => { d2.transact('bad', (tx) => { tx.updateGroup(inner, { members: [999] }); }); }).toThrow(/missing/);
        expect(() => { d2.transact('bad', (tx) => { tx.updateGroup(inner, { members: [x, y, outer] }); }); })
            .toThrow(/contains itself|in groups/);
    });
});

describe('constraints under transforms (SPEC 6)', () => {
    it('rotation by 90 degrees converts H <-> V and horizontal <-> vertical distances', () => {
        const ed = editor();
        const d = ed.drawing;
        const { ids, w, h } = rect(d);
        run(d, ids, rotate(Math.PI / 2, { x: 0, y: 0 }));
        const types = d.constraints().map((c) => c.type);
        expect(types.filter((t) => t === 'hor')).toHaveLength(2);
        expect(types.filter((t) => t === 'ver')).toHaveLength(2);
        const onBottom = d.constraints().find((c) => (c.type === 'hor' || c.type === 'ver') && c.l === ids[0]);
        expect(onBottom?.type).toBe('ver'); // Was horizontal before the turn
        expect(d.constraint(w)?.type).toBe('vdist');
        expect(d.constraint(h)?.type).toBe('hdist');
        // b went to (0, 40): vdist from a to b is +40; c went to (-20, 40): hdist b -> c is -20, so the
        // points were swapped to keep the value positive.
        const hc = d.constraint(h);
        expect(hc?.type === 'hdist' && P(d, hc.b).x - P(d, hc.a).x).toBeCloseTo(20, 9);
        expect(d.constraints().every((c) => !c.disabled)).toBe(true);
        ed.solve.refresh(d);
        expect(ed.solve.analysis?.ok).toBe(true);
        expect(ed.solve.analysis?.dof).toBe(0);
    });

    it('rotation by another angle asks to drop orientation constraints (they are disabled)', () => {
        const d = editor().drawing;
        const { ids, w, h } = rect(d);
        const m = rotate(Math.PI / 6);
        const plan = planTransform(d, ids, m);
        expect(plan.dropOrient).toHaveLength(6); // 4 H/V + hdist + vdist
        expect(planQuestions(plan).drop).toBe(6);
        expect(() => run(d, ids, m, { scaleDims: true, drop: false, dropLinking: false })).toThrow(/cannot follow/);
        const off = run(d, ids, m);
        expect(off).toHaveLength(6);
        expect(d.constraint(w)?.disabled).toBe(true);
        expect(d.constraint(h)?.disabled).toBe(true);
    });

    it('uniform scale updates plain driving dimension values after consent; expressions refuse', () => {
        const d = editor().drawing;
        const { ids, w, h } = rect(d);
        const m = scale(2);
        const plan = planTransform(d, ids, m);
        expect(planQuestions(plan).scaleDims).toBe(2);
        expect(() => run(d, ids, m, { scaleDims: false, drop: true, dropLinking: false })).toThrow(/dimension value/);
        run(d, ids, m);
        const wc = d.constraint(w), hc = d.constraint(h);
        expect(wc && 'expr' in wc ? wc.expr : '').toBe('80');
        expect(hc && 'expr' in hc ? hc.expr : '').toBe('40');
        d.transact('expr', (tx) => { tx.updateConstraint(w, { expr: '80 + 0' }); });
        const p2 = planTransform(d, ids, scale(0.5));
        expect(p2.exprDims).toEqual([w]);
        expect(() => run(d, ids, scale(0.5))).toThrow(/expression/);
        // Reference dimensions just measure: no question.
        d.transact('ref', (tx) => { tx.updateConstraint(w, { driving: false }); });
        expect(planTransform(d, ids, scale(0.5)).exprDims).toEqual([]);
    });

    it('mirror flips arcs and angle signs; stretched arcs become ellipse arcs; skew drops perpendicular', () => {
        const d = editor().drawing;
        const [arc, l1, l2, ang] = d.transact('x', (tx) => {
            const c = tx.addPoint(0, 0);
            const a = tx.addEntity({ type: 'arc', c, s: tx.addPoint(10, 0), e: tx.addPoint(0, 10) });
            const x1 = line(tx, 20, 0, 30, 0), x2 = line(tx, 20, 0, 20, 10);
            const an = tx.addConstraint({ type: 'ang', l1: x1, l2: x2, sgn: 1, expr: '90', driving: false, label: [0, 0] });
            return [a, x1, x2, an];
        });
        const before = d.entity(arc);
        run(d, [arc, l1, l2], mirror({ x: 0, y: 0 }, { x: 0, y: 1 }));
        const after = d.entity(arc);
        expect(after?.type === 'arc' && before?.type === 'arc' && after.s === before.e && after.e === before.s).toBe(true);
        if (after?.type === 'arc') expect(P(d, after.e).x).toBeCloseTo(-10, 12); // Old start (10,0) mirrored, now the end
        const ac = d.constraint(ang);
        expect(ac?.type === 'ang' && ac.sgn).toBe(-1);
        // Phase 7: a stretch turns the arc into an ellipse arc (keepCircles keeps it round).
        expect(planTransform(d, [arc], scale(2, 1)).toEll).toEqual([arc]);
        expect(planTransform(d, [arc], scale(2, 1), { keepCircles: true }).round).toEqual([arc]);
        const d2 = editor().drawing;
        const [p1, p2] = d2.transact('x', (tx) => {
            const a = line(tx, 0, 0, 10, 0), b = line(tx, 0, 5, 0, 15);
            tx.addConstraint({ type: 'perp', l1: a, l2: b });
            tx.addConstraint({ type: 'hor', l: a });
            return [a, b];
        });
        const pl = planTransform(d2, [p1, p2], skew(0.5, 0));
        expect(pl.dropOther).toHaveLength(1);
        expect(pl.dropOrient).toHaveLength(1); // A skew is not axis-aligned: H cannot follow
    });

    it('linking constraints: unselected geometry follows through the solver; a blocked link asks to drop', () => {
        const ed = editor();
        const d = ed.drawing;
        // Selected line A; unselected line B shares no point but has a distance dimension to A's end.
        const [la, lb, dimId] = d.transact('x', (tx) => {
            const a = line(tx, 0, 0, 10, 0);
            const b = line(tx, 30, 0, 40, 0);
            const ea = tx.drawing.entity(a), eb = tx.drawing.entity(b);
            if (ea?.type !== 'line' || eb?.type !== 'line') throw new Error('lines');
            const dm = tx.addConstraint({ type: 'dist', a: ea.p2, b: eb.p1, expr: '20', driving: true, label: [0, 5] });
            return [a, b, dm];
        });
        const plan = planTransform(d, [la], translate(0, 5));
        expect(plan.linking).toEqual([dimId]);
        run(d, [la], translate(0, 5));
        const eb = d.entity(lb), ea = d.entity(la);
        if (eb?.type !== 'line' || ea?.type !== 'line') throw new Error('lines');
        expect(P(d, ea.p1)).toMatchObject({ x: 0, y: 5 }); // Selection exactly where it was put (pinned)
        expect(Math.hypot(P(d, eb.p1).x - 10, P(d, eb.p1).y - 5)).toBeCloseTo(20, 6); // B followed
        // Fix B: the link cannot follow any more -> refused; dropping the link works.
        d.transact('fix', (tx) => { tx.addConstraint({ type: 'fixent', e: lb }); });
        expect(() => run(d, [la], translate(0, 5))).toThrow(SolveRejected);
        const off = run(d, [la], translate(0, 5), { scaleDims: true, drop: true, dropLinking: true });
        expect(off).toEqual([dimId]);
        expect(P(d, ea.p1)).toMatchObject({ x: 0, y: 10 });
    });
});
