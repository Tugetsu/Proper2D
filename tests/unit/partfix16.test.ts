// Phase 16 (owner 2026-12-16): a part made from a selection with a fixed line moves as one;
// constraints to what is not selected are dropped and counted.

import { beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { Editor, type Mods } from '../../src/app/editor';
import { instanceItems } from '../../src/core/parts';
import { AXIS_X, DEFAULT_ATTRS, ORIGIN_PT, type Id, type LineEnt, type PartRefEnt, type Pt } from '../../src/core/types';
import { loadPlaneGcs } from '../../src/solver/planegcs';
import { Solver } from '../../src/solver/system';
import { answerDialog, currentDialog } from '../../src/ui/dialog';

const NO: Mods = { shift: false, ctrl: true, alt: false }; // Ctrl: no snapping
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

function drag(from: Pt, to: Pt): void {
    const s = ed.view.toScreen(from), e = ed.view.toScreen(to);
    ed.pointerMove(s.x, s.y, NO);
    ed.pointerDown(s.x, s.y, 0, NO);
    for (let i = 1; i <= 6; i++) ed.pointerMove(s.x + (e.x - s.x) * i / 6, s.y + (e.y - s.y) * i / 6, NO);
    ed.pointerUp(e.x, e.y, 0, NO);
}

// A fixed horizontal line and a second line from its end, 30 long.
function make(): Id[] {
    return ed.drawing.transact('make', (tx) => {
        const A = { layer: ed.drawing.layer0().id, ...DEFAULT_ATTRS };
        const p = tx.addPoint(0, 10), q = tx.addPoint(40, 10), r = tx.addPoint(40, 40);
        const a = tx.addEntity({ type: 'line', p1: p, p2: q, ...A }), b = tx.addEntity({ type: 'line', p1: q, p2: r, ...A });
        tx.addConstraint({ type: 'fixent', e: a });
        tx.addConstraint({ type: 'dist', a: q, b: r, expr: '30', label: [5, 0], driving: true });
        return [a, b];
    });
}

async function part(ids: Id[]): Promise<PartRefEnt> {
    ed.setSelection(ids);
    ed.submit('bc');
    ed.submit('0,10');
    await Promise.resolve();
    expect(currentDialog()?.title).toBe('Create part');
    answerDialog('ok', undefined, { name: 'P' });
    await new Promise((r) => setTimeout(r, 0));
    const e = [...ed.drawing.entities()].find((x) => x.type === 'partRef');
    if (e?.type !== 'partRef') throw new Error('no instance');
    return e;
}

const corners = (e: PartRefEnt): string[] => instanceItems(ed.drawing, e).map((it) => {
    const s = it.shape;
    return s.k === 'seg' ? [s.a.x, s.a.y, s.b.x, s.b.y].map((v) => (v + 0).toFixed(3)).join(' ') : s.k;
});

describe('part from constrained objects', () => {
    it('a fixed line moves with the part', async () => {
        const e = await part(make());
        expect(corners(e)).toEqual(['0.000 10.000 40.000 10.000', '40.000 10.000 40.000 40.000']);
        drag({ x: 20, y: 10 }, { x: 30, y: -10 });
        const n = ed.drawing.entity(e.id) as PartRefEnt;
        expect(corners(n)).toEqual(['10.000 -10.000 50.000 -10.000', '50.000 -10.000 50.000 20.000']);
        expect(ed.drawing.part(n.part)?.content.constraints.map((c) => c.type)).toEqual(['fixent', 'dist']);
    });

    it('constraints to the origin, the axes and other objects are dropped and counted', async () => {
        const ids = make();
        const la = ed.drawing.entity(ids[0] ?? 0) as LineEnt;
        ed.drawing.transact('c', (tx) => {
            tx.removeConstraint(ed.drawing.constraints().find((c) => c.type === 'fixent')?.id ?? 0);
            const o = tx.addEntity({ type: 'line', p1: tx.addPoint(0, -30), p2: tx.addPoint(40, -30), layer: ed.drawing.layer0().id, ...DEFAULT_ATTRS });
            tx.addConstraint({ type: 'par', l1: ids[0] ?? 0, l2: o });
            tx.addConstraint({ type: 'vdist', a: ORIGIN_PT, b: la.p1, expr: '10', label: [5, 0], driving: true });
            tx.addConstraint({ type: 'par', l1: AXIS_X, l2: o });
        });
        const e = await part(ids);
        drag({ x: 20, y: 10 }, { x: 30, y: -10 });
        expect(corners(ed.drawing.entity(e.id) as PartRefEnt)[0]).toBe('10.000 -10.000 50.000 -10.000');
        expect(ed.drawing.constraints().map((c) => c.type)).toEqual(['par']); // The one of the other line stays
        expect(ed.messages.some((m) => /2 constraint\(s\)/.test(m.text))).toBe(true);
    });

    it('the same with the arrow keys, the Move tool, the X box and a quarter turn', async () => {
        const e = await part(make()), now = (): string[] => corners(ed.drawing.entity(e.id) as PartRefEnt);
        ed.setSelection([e.id]);
        ed.nudge(1, 0, false);
        await ed.pendingTransform;
        const x = ed.nudgeStep;
        expect(now()[0]).toBe([x, 10, x + 40, 10].map((v) => v.toFixed(3)).join(' '));
        ed.runCommand('mv');
        ed.submit('0,0');
        ed.submit('5,-10');
        await ed.pendingTransform;
        ed.exitTool();
        expect(now()[0]).toBe([x + 5, 0, x + 45, 0].map((v) => v.toFixed(3)).join(' '));
        ed.applyBar('x', String((ed.barValues()?.x ?? 0) + 5));
        await ed.pendingTransform;
        expect(now()[0]).toBe([x + 10, 0, x + 50, 0].map((v) => v.toFixed(3)).join(' '));
        ed.runCommand('rot+');
        await ed.pendingTransform;
        const n = (now()[0] ?? '').split(' ').map(Number);
        expect((n[2] ?? 0) - (n[0] ?? 0)).toBeCloseTo(0, 3); // The fixed line turns too
        expect(Math.abs((n[3] ?? 0) - (n[1] ?? 0))).toBeCloseTo(40, 3);
    });

    it('a fixed polyline with an arc, and a part edited in place, move as one', async () => {
        const id = ed.drawing.transact('make', (tx) => {
            const c = tx.addPoint(40, 20);
            const pl = tx.addEntity({ type: 'polyline', v: [tx.addPoint(0, 10), tx.addPoint(40, 10), tx.addPoint(50, 20)],
                segs: [{ k: 'line' }, { k: 'arc', c, ccw: true }], closed: false, layer: ed.drawing.layer0().id, ...DEFAULT_ATTRS });
            tx.addConstraint({ type: 'fixent', e: pl });
            return pl;
        });
        const e = await part([id]);
        ed.partCmds.begin(e.part, e.id);
        ed.partCmds.finish();
        await new Promise((r) => setTimeout(r, 0));
        const box = (): string => JSON.stringify(instanceItems(ed.drawing, ed.drawing.entity(e.id) as PartRefEnt)[0]?.shape);
        const before = box();
        drag({ x: 20, y: 10 }, { x: 30, y: -10 });
        expect(box()).not.toBe(before);
    });
});
