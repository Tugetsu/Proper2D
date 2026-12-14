// Performance budget (SPEC 17, Phase 13): committed solve of 500 constraints under 100 ms, drag solve of
// 200 constraints at 20 updates/s or more. Run alone with `npm run test:perf`
// (one file at a time, each in a fresh worker, nothing else on the CPU).

import { beforeAll, describe, expect, it } from 'vitest';
import { Editor } from '../../src/app/editor';
import type { Id } from '../../src/core/types';
import { loadPlaneGcs } from '../../src/solver/planegcs';
import { partition, Solver } from '../../src/solver/system';
import { median, ms, report } from './timing';

let solver: Solver;
beforeAll(async () => { solver = new Solver(await loadPlaneGcs()); });

describe('SPEC 17 budgets', () => {
    // Zig-zag chain of n lines sharing end points; per line H or V alternately and its
    // length: 2 n independent constraints in one subsystem.
    function chain(n: number): { ed: Editor; lines: Id[] } {
        const ed = new Editor();
        ed.setSolver(solver);
        ed.solve.auto = { coincident: false, on: false, mid: false, hv: false };
        const d = ed.drawing;
        const lines: Id[] = [];
        d.transact('geo', (tx) => {
            let prev: Id | null = null;
            let x = 0, y = 0;
            for (let i = 0; i < n; i++) {
                const nx = i % 2 === 0 ? x + 10 + (i % 3) : x + 0.3, ny = i % 2 === 0 ? y + 0.2 : y + 10 + (i % 5);
                const p1: Id = prev ?? tx.addPoint(x, y);
                const p2 = tx.addPoint(nx, ny);
                lines.push(tx.addEntity({ type: 'line', p1, p2 }));
                prev = p2;
                x = nx;
                y = ny;
            }
        });
        d.transact('cons', (tx) => {
            lines.forEach((l, i) => {
                const e = d.entity(l);
                if (e?.type !== 'line') return;
                tx.addConstraint(i % 2 === 0 ? { type: 'hor', l } : { type: 'ver', l });
                tx.addConstraint({ type: 'dist', a: e.p1, b: e.p2, expr: String(10 + (i % 7)), driving: true, label: [0, 0] });
            });
        });
        return { ed, lines };
    }

    it('committed solve of a 500-constraint subsystem: under 100 ms', () => {
        const { ed } = chain(250);
        const d = ed.drawing;
        expect(d.constraintCount).toBe(500);
        expect(partition(d).filter((c) => c.active)).toHaveLength(1);
        const dim = d.constraints().filter((c) => c.type === 'dist')[40]?.id ?? 0;
        const times: number[] = [];
        for (let k = 0; k < 6; k++) times.push(ms(() => { d.transact('Edit', (tx) => { tx.updateConstraint(dim, { expr: String(20 + k) }); }); }));
        report('500-constraint committed solve', times.slice(1));
        expect(median(times.slice(1))).toBeLessThan(100); // The first run includes JIT warm-up
    });

    it('drag solve of a 200-constraint subsystem: 20 updates/s or more', () => {
        const { ed, lines } = chain(100);
        const d = ed.drawing;
        expect(d.constraintCount).toBe(200);
        const comps = ed.solve.analysis?.components.map((c) => c.comp).filter((c) => c.active) ?? [];
        const last = d.entity(lines.at(-1) ?? 0);
        if (last?.type !== 'line') throw new Error('line');
        const p0 = d.point(last.p2) ?? { x: 0, y: 0 };
        const times: number[] = [];
        for (let k = 0; k < 30; k++) {
            times.push(ms(() => {
                const r = solver.solveDrag(d, new Map(), comps, [{ kind: 'point', id: last.p2, x: p0.x + k, y: p0.y + k / 2 }]);
                expect(r).not.toBeNull();
            }));
        }
        report('200-constraint drag update', times.slice(1));
        expect(1000 / median(times.slice(1))).toBeGreaterThanOrEqual(20);
    });

});
