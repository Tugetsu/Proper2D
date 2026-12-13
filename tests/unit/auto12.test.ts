// Phase 12 auto-constrain command (SPEC 7.3) for imported geometry: coincident end points
// within a tolerance, horizontal / vertical within an angle, tangent smooth joints, equal
// radii; options, preview marks, one undo step, refused constraints left out.

import { beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { Editor } from '../../src/app/editor';
import { foundText } from '../../src/app/autoCmds';
import { findAutoConstraints, FIND_DEFAULTS } from '../../src/core/autoconstrain';
import type { Id } from '../../src/core/types';
import { addLine } from '../../src/tools/create';
import { loadPlaneGcs } from '../../src/solver/planegcs';
import { Solver } from '../../src/solver/system';
import { answerDialog, currentDialog } from '../../src/ui/dialog';

let solver: Solver;
beforeAll(async () => { solver = new Solver(await loadPlaneGcs()); });

let ed: Editor;
beforeEach(() => {
    ed = new Editor();
    ed.setSolver(solver);
    ed.solve.auto = { coincident: false, on: false, mid: false, hv: false };
});
const all = (): Id[] => [...ed.drawing.entities()].map((e) => e.id);
const types = (): string[] => ed.drawing.constraints().map((c) => c.type).sort();

// Like a DXF import: separate lines whose ends almost meet, edges a little off axis.
function imported(): void {
    ed.drawing.transact('Import', (tx) => {
        addLine(tx, { x: 0, y: 0 }, { x: 100, y: 0.2 }); // 0.11 deg
        addLine(tx, { x: 100.004, y: 0.2 }, { x: 100, y: 50 });
        addLine(tx, { x: 100, y: 50.003 }, { x: 0, y: 50 });
        addLine(tx, { x: 0, y: 50 }, { x: 0.002, y: 0.001 });
        tx.addEntity({ type: 'circle', c: tx.addPoint(20, 25), r: 5 });
        tx.addEntity({ type: 'circle', c: tx.addPoint(80, 25), r: 5.0004 });
    }, { hook: false });
}

describe('find', () => {
    it('coincident ends, H / V lines, equal radii; options switch each kind off', () => {
        imported();
        const f = findAutoConstraints(ed.drawing, all(), FIND_DEFAULTS);
        expect(f.merges).toHaveLength(4);
        expect(f.constraints.map((c) => c.type).sort()).toEqual(['eq', 'hor', 'hor', 'ver', 'ver']);
        expect(foundText(f)).toBe('Found: 4 coincident, 2 horizontal, 2 vertical, 1 equal radius');
        expect(f.marks).toHaveLength(9);
        const none = findAutoConstraints(ed.drawing, all(), { ...FIND_DEFAULTS, coincident: false, hv: false, equal: false });
        expect(foundText(none)).toBe('Nothing found');
        // Tighter tolerances: the 4 um gap and the 0.4 um radius difference are left alone.
        const tight = findAutoConstraints(ed.drawing, all(), { ...FIND_DEFAULTS, pointTol: 0.0035, radiusTol: 0.0001 });
        expect(tight.merges).toHaveLength(3);
        expect(tight.constraints.filter((c) => c.type === 'eq')).toHaveLength(0);
        // A smaller angle tolerance leaves the 0.11 deg edge alone.
        const strict = findAutoConstraints(ed.drawing, all(), { ...FIND_DEFAULTS, angleTol: 0.1 * Math.PI / 180 });
        expect(strict.constraints.filter((c) => c.type === 'hor')).toHaveLength(1);
    });

    it('tangent joints: line into arc smoothly; a corner is not tangent', () => {
        ed.drawing.transact('Import', (tx) => {
            addLine(tx, { x: 0, y: 0 }, { x: 50, y: 0 });
            tx.addEntity({ type: 'arc', c: tx.addPoint(50, 10), s: tx.addPoint(50.001, 0), e: tx.addPoint(60, 10) });
            addLine(tx, { x: 60, y: 10 }, { x: 60, y: 40 });
            addLine(tx, { x: 60, y: 40 }, { x: 30, y: 40 });
        }, { hook: false });
        const f = findAutoConstraints(ed.drawing, all(), { ...FIND_DEFAULTS, hv: false });
        expect(f.merges).toHaveLength(3);
        expect(f.constraints.map((c) => c.type)).toEqual(['tan', 'tan']);
    });

    it('existing constraints are not added again', () => {
        imported();
        const f = findAutoConstraints(ed.drawing, all(), FIND_DEFAULTS);
        ed.autoCmds.apply(f);
        const again = findAutoConstraints(ed.drawing, all(), FIND_DEFAULTS);
        expect(again.merges).toEqual([]);
        expect(again.constraints).toEqual([]);
    });
});

describe('KA command', () => {
    it('dialog with live preview; Apply merges and constrains in one undo step', async () => {
        imported();
        ed.runCommand('ka');
        await Promise.resolve();
        const spec = currentDialog();
        expect(spec?.title).toBe('Auto-constrain');
        expect(spec?.side).toBe(true);
        expect(spec?.onChange?.({})).toBe('Found: 4 coincident, 2 horizontal, 2 vertical, 1 equal radius');
        expect(ed.autoPreview).toHaveLength(9);
        expect(spec?.onChange?.({ hv: 'off' })).toBe('Found: 4 coincident, 1 equal radius');
        expect(spec?.onChange?.({ pointTol: '-1' })).toBe('Tolerances must be numbers >= 0');
        spec?.onChange?.({});
        answerDialog('ok');
        await Promise.resolve();
        await Promise.resolve();
        expect(ed.autoPreview).toBeNull();
        expect(types()).toEqual(['eq', 'hor', 'hor', 'ver', 'ver']);
        expect(ed.drawing.points.size).toBe(6); // 4 corners, 2 centers
        // Solved: the rectangle is exact now.
        for (const l of ed.drawing.entities()) {
            if (l.type !== 'line') continue;
            const a = ed.drawing.point(l.p1), b = ed.drawing.point(l.p2);
            expect(Math.min(Math.abs((a?.x ?? 0) - (b?.x ?? 0)), Math.abs((a?.y ?? 0) - (b?.y ?? 0)))).toBeLessThan(1e-9);
        }
        expect(ed.messages.at(-1)?.text).toBe('Auto-constrain: 4 points merged, 5 constraints added');
        ed.drawing.undo();
        expect(ed.drawing.constraints()).toEqual([]);
        expect(ed.drawing.points.size).toBe(10);
    });

    it('works on the selection only; refused constraints are left out and counted', () => {
        imported();
        const [l1] = all();
        // Both ends of the slightly tilted edge fixed: horizontal cannot be met.
        ed.drawing.transact('Fix', (tx) => {
            const e = ed.drawing.entity(l1 ?? 0);
            if (e?.type === 'line') {
                tx.addConstraint({ type: 'fix', p: e.p1 });
                tx.addConstraint({ type: 'fix', p: e.p2 });
            }
        });
        ed.setSelection([l1 ?? 0]);
        const f = findAutoConstraints(ed.drawing, [...ed.selection], FIND_DEFAULTS);
        expect(f.constraints.map((c) => c.type)).toEqual(['hor']);
        const r = ed.autoCmds.apply(f);
        expect(r).toEqual({ merged: 0, added: 0, dropped: 1 });
        expect(ed.messages.at(-1)?.text).toBe('Auto-constrain: 0 points merged, 0 constraints added, 1 left out (conflicting or redundant)');
    });
});
