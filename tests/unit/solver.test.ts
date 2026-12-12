// Solver bridge (Phase 2): partition, constraint mapping, rejection, DOF, cache.

import { beforeAll, describe, expect, it } from 'vitest';
import type { NewConstraint } from '../../src/core/constraints';
import { Drawing, type Tx } from '../../src/core/drawing';
import { SOLVE_CHECK } from '../../src/core/tolerance';
import type { Id, Pt } from '../../src/core/types';
import { Editor } from '../../src/app/editor';
import { loadPlaneGcs } from '../../src/solver/planegcs';
import { partition, Solver } from '../../src/solver/system';

let solver: Solver;
beforeAll(async () => { solver = new Solver(await loadPlaneGcs()); });

function line(tx: Tx, a: Pt, b: Pt): Id {
    return tx.addEntity({ type: 'line', p1: tx.addPoint(a.x, a.y), p2: tx.addPoint(b.x, b.y) });
}
const pt = (d: Drawing, id: Id): Pt => {
    const p = d.point(id);
    if (!p) throw new Error('no point');
    return p;
};
const ln = (d: Drawing, id: Id): { a: Pt; b: Pt; p1: Id; p2: Id } => {
    const e = d.entity(id);
    if (e?.type !== 'line') throw new Error('not a line');
    return { a: pt(d, e.p1), b: pt(d, e.p2), p1: e.p1, p2: e.p2 };
};
function editor(): Editor {
    const ed = new Editor();
    ed.setSolver(solver);
    return ed;
}
const dim = (expr: string): { expr: string; driving: boolean; label: [number, number] } => ({ expr, driving: true, label: [0, 5] });

describe('partition', () => {
    it('groups by shared points and constraints; unconstrained parts are inactive; fixed points do not connect', () => {
        const d = new Drawing();
        let a = 0, b = 0, c = 0;
        d.transact('t', (tx) => {
            a = line(tx, { x: 0, y: 0 }, { x: 10, y: 1 });
            b = line(tx, { x: 20, y: 0 }, { x: 30, y: 1 });
            c = line(tx, { x: 40, y: 0 }, { x: 50, y: 1 });
            tx.addConstraint({ type: 'par', l1: a, l2: b });
            tx.mergePoints(ln(d, c).p1, ln(d, b).p2);
        });
        const comps = partition(d);
        expect(comps).toHaveLength(1); // a-b by constraint, b-c by shared point
        expect(comps[0]?.active).toBe(true);
        d.transact('t2', (tx) => { tx.addConstraint({ type: 'fix', p: ln(d, b).p2 }); });
        const comps2 = partition(d);
        expect(comps2).toHaveLength(2); // c is only connected through the fixed point
        expect(comps2.every((k) => k.active)).toBe(true);
        d.transact('t3', (tx) => { line(tx, { x: 0, y: 50 }, { x: 5, y: 50 }); });
        expect(partition(d).filter((k) => !k.active)).toHaveLength(1);
    });
});

describe('solving through the editor commit hook', () => {
    it('applies horizontal + distance and writes the solution in the same undo step', () => {
        const ed = editor();
        const d = ed.drawing;
        let l = 0;
        d.transact('Line', (tx) => { l = line(tx, { x: 0, y: 0 }, { x: 10, y: 3 }); });
        const p1 = ln(d, l).p1;
        d.transact('Constrain', (tx) => {
            tx.addConstraint({ type: 'fix', p: p1 });
            tx.addConstraint({ type: 'hor', l });
            tx.addConstraint({ type: 'dist', a: p1, b: ln(d, l).p2, ...dim('25') });
        });
        const g = ln(d, l);
        expect(g.a).toEqual({ id: p1, x: 0, y: 0 });
        expect(g.b.y).toBeCloseTo(0, 9);
        expect(g.b.x).toBeCloseTo(25, 9);
        expect(ed.solve.analysis?.dof).toBe(0);
        expect(ed.solve.entityState(l)).toBe('full');
        d.undo();
        expect(ln(d, l).b).toMatchObject({ x: 10, y: 3 });
        expect(d.constraintCount).toBe(0);
    });

    it('a new geometric constraint disables the older ones it overrides (one undo step)', () => {
        const ed = editor();
        const d = ed.drawing;
        let l = 0, h = 0, v = 0;
        d.transact('Line', (tx) => { l = line(tx, { x: 0, y: 0 }, { x: 10, y: 3 }); });
        d.transact('H', (tx) => { h = tx.addConstraint({ type: 'hor', l }); });
        const depth = d.undoDepth;
        d.transact('V', (tx) => { v = tx.addConstraint({ type: 'ver', l }); });
        expect(d.constraint(h)?.disabled).toBe(true);
        expect(d.constraint(v)?.disabled).toBeUndefined();
        expect(ed.messages.at(-1)).toMatchObject({ level: 'warn', text: expect.stringContaining('Horizontal ' + String(h)) as string });
        const L = ln(d, l);
        expect(d.point(L.p1)?.x).toBeCloseTo(d.point(L.p2)?.x ?? NaN, 9);
        expect(d.undoDepth).toBe(depth + 1);
        d.undo();
        expect(d.constraint(h)?.disabled).toBeUndefined();
        expect(d.constraintCount).toBe(1);
    });

    it('rejects conflicting dimensions and redundancy among new constraints, rolls back and flashes', () => {
        const ed = editor();
        const d = ed.drawing;
        let l = 0;
        d.transact('Line', (tx) => { l = line(tx, { x: 0, y: 0 }, { x: 10, y: 3 }); });
        const L = ln(d, l);
        d.transact('D', (tx) => { tx.addConstraint({ type: 'dist', a: L.p1, b: L.p2, ...dim('10') }); });
        const depth = d.undoDepth;
        expect(() => { d.transact('D2', (tx) => { tx.addConstraint({ type: 'dist', a: L.p1, b: L.p2, ...dim('20') }); }); })
            .toThrow(/refused/);
        expect(d.undoDepth).toBe(depth);
        expect(d.constraintCount).toBe(1);
        expect(ed.solve.flashing(Date.now()).size).toBeGreaterThan(0);
        expect(() => {
            d.transact('H2', (tx) => {
                tx.addConstraint({ type: 'hor', l });
                tx.addConstraint({ type: 'horp', a: L.p1, b: L.p2 });
            });
        }).toThrow(/redundant/);
        expect(d.constraintCount).toBe(1);
    });

    it('maps every constraint type and satisfies it', () => {
        const ed = editor();
        const d = ed.drawing;
        const ids: Record<string, Id> = {};
        d.transact('geo', (tx) => {
            ids['a'] = line(tx, { x: 0, y: 0 }, { x: 40, y: 2 });
            ids['b'] = line(tx, { x: 0, y: 20 }, { x: 35, y: 25 });
            ids['c'] = tx.addEntity({ type: 'circle', c: tx.addPoint(80, 10), r: 7 });
            ids['k'] = tx.addEntity({ type: 'circle', c: tx.addPoint(120, 10), r: 4 });
            ids['p'] = tx.addEntity({ type: 'point', p: tx.addPoint(15, 9) });
        });
        const a = ln(d, ids['a'] ?? 0), b = ln(d, ids['b'] ?? 0);
        const cons: NewConstraint[] = [
            { type: 'fix', p: a.p1 }, { type: 'hor', l: ids['a'] ?? 0 }, { type: 'par', l1: ids['a'] ?? 0, l2: ids['b'] ?? 0 },
            { type: 'eq', e1: ids['a'] ?? 0, e2: ids['b'] ?? 0 }, { type: 'dist', a: a.p1, b: a.p2, ...dim('50') },
            { type: 'vdist', a: a.p1, b: b.p1, ...dim('20') }, { type: 'hdist', a: a.p1, b: b.p1, ...dim('5') },
            { type: 'tan', e1: ids['a'] ?? 0, e2: ids['c'] ?? 0 }, { type: 'rad', e: ids['c'] ?? 0, ...dim('7') },
            { type: 'eq', e1: ids['c'] ?? 0, e2: ids['k'] ?? 0 },
        ];
        d.transact('cons', (tx) => { for (const c of cons) tx.addConstraint(c); });
        const A = ln(d, ids['a'] ?? 0), B = ln(d, ids['b'] ?? 0);
        expect(A.b.x - A.a.x).toBeCloseTo(50, 6);
        expect(A.b.y).toBeCloseTo(0, 6);
        expect(B.a.x).toBeCloseTo(5, 6);
        expect(B.a.y).toBeCloseTo(20, 6);
        expect(Math.hypot(B.b.x - B.a.x, B.b.y - B.a.y)).toBeCloseTo(50, 6);
        expect(B.b.y - B.a.y).toBeCloseTo(0, 6);
        const c = d.entity(ids['c'] ?? 0), k = d.entity(ids['k'] ?? 0);
        if (c?.type !== 'circle' || k?.type !== 'circle') throw new Error('circles');
        expect(Math.abs(pt(d, c.c).y)).toBeCloseTo(7, 6); // Tangent to the line y = 0
        expect(k.r).toBeCloseTo(7, 6);
        // Point constraints: on, mid, sym; angle and point-line distance on new lines.
        let l3 = 0, l4 = 0;
        d.transact('more', (tx) => {
            l3 = line(tx, { x: 0, y: -30 }, { x: 30, y: -28 });
            l4 = line(tx, { x: 0, y: -60 }, { x: 25, y: -40 });
        });
        const L3 = ln(d, l3), L4 = ln(d, l4);
        const p = d.entity(ids['p'] ?? 0);
        if (p?.type !== 'point') throw new Error('point');
        d.transact('more cons', (tx) => {
            tx.addConstraint({ type: 'mid', p: p.p, l: l3 });
            tx.addConstraint({ type: 'ang', l1: ids['a'] ?? 0, l2: l4, sgn: 1, ...dim('30') });
            tx.addConstraint({ type: 'pldist', p: L4.p1, l: ids['a'] ?? 0, ...dim('60') });
            tx.addConstraint({ type: 'on', p: L3.p1, e: l4 });
        });
        const M = ln(d, l3), N = ln(d, l4), pp = pt(d, p.p);
        expect(pp.x).toBeCloseTo((M.a.x + M.b.x) / 2, 6);
        expect(pp.y).toBeCloseTo((M.a.y + M.b.y) / 2, 6);
        expect(Math.atan2(N.b.y - N.a.y, N.b.x - N.a.x) * 180 / Math.PI).toBeCloseTo(30, 6);
        expect(Math.abs(N.a.y)).toBeCloseTo(60, 6);
        const cr = (N.b.x - N.a.x) * (M.a.y - N.a.y) - (N.b.y - N.a.y) * (M.a.x - N.a.x);
        expect(Math.abs(cr)).toBeLessThan(SOLVE_CHECK);
    });

    it('per-entity DOF: a fixed line is full while a free line in the same subsystem is not', () => {
        const ed = editor();
        const d = ed.drawing;
        let l1 = 0, l2 = 0;
        d.transact('geo', (tx) => {
            l1 = line(tx, { x: 0, y: 0 }, { x: 10, y: 0 });
            l2 = line(tx, { x: 0, y: 10 }, { x: 10, y: 12 });
        });
        d.transact('c', (tx) => {
            tx.addConstraint({ type: 'fixent', e: l1 });
            tx.addConstraint({ type: 'par', l1, l2 });
        });
        expect(ed.solve.entityState(l1)).toBe('free'); // Not analyzed yet (runs in idle slices)
        ed.solve.finishWork(d);
        expect(ed.solve.entityState(l1)).toBe('full');
        expect(ed.solve.entityState(l2)).toBe('free');
        expect(ed.solve.analysis?.dof).toBe(3);
    });

    it('parameters drive dimensions; a bad expression is refused', () => {
        const ed = editor();
        const d = ed.drawing;
        let l = 0;
        d.transact('Line', (tx) => { l = line(tx, { x: 0, y: 0 }, { x: 10, y: 0 }); });
        d.transact('p', (tx) => {
            tx.setParams([{ name: 'w', expr: '30' }, { name: 'h', expr: 'w/2' }]);
            tx.addConstraint({ type: 'fix', p: ln(d, l).p1 });
            tx.addConstraint({ type: 'hor', l });
            tx.addConstraint({ type: 'dist', a: ln(d, l).p1, b: ln(d, l).p2, ...dim('h') });
        });
        expect(ln(d, l).b.x).toBeCloseTo(15, 9);
        d.transact('w', (tx) => { tx.setParams([{ name: 'w', expr: '50' }, { name: 'h', expr: 'w/2' }]); });
        expect(ln(d, l).b.x).toBeCloseTo(25, 9);
        expect(() => { d.transact('bad', (tx) => { tx.setParams([{ name: 'w', expr: '50' }]); }); }).toThrow(/Unknown parameter "h"/);
        expect(ln(d, l).b.x).toBeCloseTo(25, 9);
    });

    it('auto-constraints from draw tools: shared corners and H/V for a rectangle', () => {
        const ed = editor();
        ed.submit('re');
        ed.submit('0,0');
        ed.submit('40,20');
        const d = ed.drawing;
        expect(d.entityCount).toBe(4);
        expect(d.points.size).toBe(4);
        const types = d.constraints().map((c) => c.type).sort();
        expect(types).toEqual(['hor', 'hor', 'ver', 'ver']);
        expect(ed.solve.analysis?.dof).toBe(4);
        expect(ed.dofText()).toBe('DOF 4');
    });
});

describe('performance', () => {
    it('committed solve of a 500-constraint subsystem takes < 100 ms (two passes) (one value changed)', () => {
        // Zig-zag chain of 250 lines sharing end points; per line H or V alternately and
        // its length: 500 independent constraints in one subsystem.
        const ed = editor();
        const d = ed.drawing;
        const ls: Id[] = [];
        d.transact('geo', (tx) => {
            let prev: Id | null = null;
            let x = 0, y = 0;
            for (let i = 0; i < 250; i++) {
                const nx = i % 2 === 0 ? x + 10 + (i % 3) : x + 0.3, ny = i % 2 === 0 ? y + 0.2 : y + 10 + (i % 5);
                const p1: Id = prev ?? tx.addPoint(x, y);
                const p2 = tx.addPoint(nx, ny);
                ls.push(tx.addEntity({ type: 'line', p1, p2 }));
                prev = p2;
                x = nx;
                y = ny;
            }
        });
        let lenId = 0;
        d.transact('cons', (tx) => {
            ls.forEach((l, i) => {
                const e = d.entity(l);
                if (e?.type !== 'line') return;
                tx.addConstraint(i % 2 === 0 ? { type: 'hor', l } : { type: 'ver', l });
                const id = tx.addConstraint({ type: 'dist', a: e.p1, b: e.p2, ...dim(String(10 + (i % 7))) });
                if (i === 80) lenId = id;
            });
        });
        expect(d.constraintCount).toBe(500);
        expect(partition(d).filter((c) => c.active)).toHaveLength(1);
        const times: number[] = [];
        for (let k = 0; k < 5; k++) {
            const t0 = performance.now();
            d.transact('Edit dimension', (tx) => { tx.updateConstraint(lenId, { expr: String(20 + k) }); });
            times.push(performance.now() - t0);
        }
        const e = d.entity(ls[80] ?? 0);
        if (e?.type !== 'line') throw new Error('line');
        expect(Math.hypot((d.point(e.p2)?.x ?? 0) - (d.point(e.p1)?.x ?? 0), (d.point(e.p2)?.y ?? 0) - (d.point(e.p1)?.y ?? 0)))
            .toBeCloseTo(24, 6);
        const best = Math.min(...times.slice(1)); // First run includes JIT warm-up
        console.log('500-constraint committed solve: ' + times.map((t) => t.toFixed(1)).join(', ') + ' ms');
        expect(best).toBeLessThan(100); // Budget relaxed by the owner (DECISIONS 2026-12-12)
    });
});
