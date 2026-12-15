// Dragging under constraints (Phase 2): nodes, selected entities, circle radius, labels.

import { beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { Editor, type Mods } from '../../src/app/editor';
import type { DimConstraint } from '../../src/core/constraints';
import type { Id, Pt } from '../../src/core/types';
import { loadPlaneGcs } from '../../src/solver/planegcs';
import { Solver } from '../../src/solver/system';

let solver: Solver;
beforeAll(async () => { solver = new Solver(await loadPlaneGcs()); });

const NO: Mods = { shift: false, ctrl: false, alt: false };
let ed: Editor;

beforeEach(() => {
    ed = new Editor();
    ed.setSolver(solver);
    ed.view.setSize(1000, 800);
    ed.view.scale = 1;
    ed.view.cx = 0;
    ed.view.cy = 0;
    ed.solve.auto = { coincident: true, on: false, mid: false, hv: false };
    ed.setSnapMode('free'); // Drag mechanics; snapping while dragging has its own tests
});

const cmd = (...lines: string[]): void => { for (const l of lines) ed.submit(l); };
function drag(from: Pt, to: Pt, steps = 4, end = true, mods: Mods = NO): void {
    const a = ed.view.toScreen(from), b = ed.view.toScreen(to);
    ed.pointerMove(a.x, a.y, mods);
    ed.pointerDown(a.x, a.y, 0, mods);
    for (let i = 1; i <= steps; i++) ed.pointerMove(a.x + (b.x - a.x) * i / steps, a.y + (b.y - a.y) * i / steps, mods);
    if (end) ed.pointerUp(b.x, b.y, 0, mods);
}
const ents = (): Id[] => [...ed.drawing.entityIds()];
const pt = (id: Id): Pt => {
    const p = ed.drawing.point(id);
    if (!p) throw new Error('point');
    return p;
};
const lineEnds = (id: Id): [Pt, Pt] => {
    const e = ed.drawing.entity(id);
    if (e?.type !== 'line') throw new Error('line');
    return [pt(e.p1), pt(e.p2)];
};

describe('drag', () => {
    it('a node of a selected line follows the cursor and keeps the constraints; one undo step', () => {
        cmd('li', '0,0', '40,0', '', '');
        const [l] = ents();
        ed.setSelection([l ?? 0]);
        cmd('kh');
        ed.setSelection([l ?? 0]);
        const depth = ed.drawing.undoDepth;
        drag({ x: 40, y: 0 }, { x: 60, y: 10 });
        const [a, b] = lineEnds(l ?? 0);
        expect(a.y).toBeCloseTo(b.y, 9); // Still horizontal
        expect(ed.drawing.undoDepth).toBe(depth + 1);
        expect(ed.drawing.undoLabel).toBe('Drag');
        expect(ed.drag).toBeNull();
        ed.drawing.undo();
        expect(lineEnds(l ?? 0)[1]).toMatchObject({ x: 40, y: 0 });
    });

    it('a dimension holds while dragging the end; connected lines follow (shared point)', () => {
        cmd('li', '0,0', '30,0', '40,20', '', '');
        const [l1, l2] = ents();
        ed.setSelection([l1 ?? 0]);
        cmd('da');
        ed.escape();
        ed.setSelection([l1 ?? 0]);
        drag({ x: 30, y: 0 }, { x: 30, y: 30 });
        const [a, b] = lineEnds(l1 ?? 0);
        expect(Math.hypot(b.x - a.x, b.y - a.y)).toBeCloseTo(30, 6);
        expect(lineEnds(l2 ?? 0)[0]).toEqual(b);
        expect(b.y).toBeGreaterThan(5);
    });

    it('selected entities translate together; a fixed point keeps the line in place', () => {
        cmd('li', '0,0', '20,0', '', '');
        cmd('li', '0,10', '20,10', '', '');
        const [l1, l2] = ents();
        ed.setSelection([l1 ?? 0, l2 ?? 0]);
        drag({ x: 10, y: 0 }, { x: 15, y: 5 });
        expect(lineEnds(l1 ?? 0)[0]).toMatchObject({ x: 5, y: 5 });
        expect(lineEnds(l2 ?? 0)[1]).toMatchObject({ x: 25, y: 15 });
        // Fix both ends of l1: dragging it moves nothing, and nothing is committed.
        const e = ed.drawing.entity(l1 ?? 0);
        if (e?.type !== 'line') throw new Error('line');
        ed.drawing.transact('fix', (tx) => {
            tx.addConstraint({ type: 'fixent', e: l1 ?? 0 });
        });
        ed.setSelection([l1 ?? 0]);
        const depth = ed.drawing.undoDepth;
        drag({ x: 15, y: 5 }, { x: 40, y: 40 });
        expect(lineEnds(l1 ?? 0)[0]).toMatchObject({ x: 5, y: 5 });
        expect(ed.drawing.undoDepth).toBe(depth);
    });

    it('a lone selected circle: dragging the edge changes the radius; Escape cancels a drag', () => {
        cmd('ci', '0,0', '10');
        ed.escape();
        const [c] = ents();
        ed.setSelection([c ?? 0]);
        ed.editNodes(); // As a double-click
        drag({ x: 10, y: 0 }, { x: 25, y: 0 });
        const e = ed.drawing.entity(c ?? 0);
        expect(e?.type === 'circle' ? e.r : 0).toBeCloseTo(25, 9);
        drag({ x: 25, y: 0 }, { x: 50, y: 0 }, 3, false);
        expect(ed.drag).not.toBeNull();
        ed.escape();
        const e2 = ed.drawing.entity(c ?? 0);
        expect(e2?.type === 'circle' ? e2.r : 0).toBeCloseTo(25, 9);
        expect(ed.drawing.undoLabel).toBe('Drag');
    });

    it('a lone selected arc: dragging the edge changes the radius, center and angles kept', () => {
        let a = 0;
        ed.drawing.transact('Arc', (tx) => {
            a = tx.addEntity({ type: 'arc', c: tx.addPoint(0, 0), s: tx.addPoint(20, 0), e: tx.addPoint(0, 20) });
        });
        ed.setSelection([a]);
        ed.editNodes();
        const m = { x: 20 * Math.SQRT1_2, y: 20 * Math.SQRT1_2 };
        drag(m, { x: m.x * 1.5, y: m.y * 1.5 });
        const e = ed.drawing.entity(a);
        if (e?.type !== 'arc') throw new Error('arc');
        expect(pt(e.c)).toMatchObject({ x: 0, y: 0 });
        expect(pt(e.s).x).toBeCloseTo(30, 9);
        expect(pt(e.s).y).toBeCloseTo(0, 9);
        expect(pt(e.e).y).toBeCloseTo(30, 9);
    });

    it('a radius dimension stops the radius drag (the solver keeps the value)', () => {
        cmd('ci', '0,0', '10');
        ed.escape();
        const [c] = ents();
        ed.setSelection([c ?? 0]);
        cmd('dr');
        ed.escape();
        ed.setSelection([c ?? 0]);
        drag({ x: 10, y: 0 }, { x: 25, y: 0 });
        const e = ed.drawing.entity(c ?? 0);
        expect(e?.type === 'circle' ? e.r : 0).toBeCloseTo(10, 6);
    });

    it('a dimension label can be dragged; the label offset is stored (one undo step)', () => {
        cmd('li', '0,0', '30,0', '', '');
        ed.setSelection(ents());
        cmd('da');
        ed.escape();
        ed.escape();
        const d0 = ed.drawing.constraints()[0] as DimConstraint;
        const an = ed.annots().find((a) => a.id === d0.id && a.dim);
        if (!an) throw new Error('label');
        const w = ed.view.toWorld(an.c);
        drag(w, { x: w.x + 10, y: w.y + 20 });
        const d1 = ed.drawing.constraint(d0.id) as DimConstraint;
        expect(d1.label[0] - d0.label[0]).toBeCloseTo(10, 9);
        expect(d1.label[1] - d0.label[1]).toBeCloseTo(20, 9);
        expect(ed.drawing.undoLabel).toBe('Move label');
        cmd('dz');
        expect(lastErrorText()).toMatch(/Select dimensions/);
    });
});

function lastErrorText(): string {
    return [...ed.messages].reverse().find((m) => m.level === 'error')?.text ?? '';
}

describe('snapping while dragging (owner 2026-12-13)', () => {
    const CTRL: Mods = { shift: false, ctrl: true, alt: false };
    beforeEach(() => { ed.setSnapMode('auto'); });

    it('a dragged node snaps to an end point of other geometry; Ctrl turns snapping off', () => {
        cmd('li', '0,0', '40,0', '', '');
        cmd('li', '60,23', '90,23', '', '');
        const [l1] = ents();
        ed.setSelection([l1 ?? 0]);
        drag({ x: 40, y: 0 }, { x: 57, y: 21 }); // 3.6 px from (60, 23)
        expect(lineEnds(l1 ?? 0)[1]).toMatchObject({ x: 60, y: 23 });
        expect(ed.snapped).toBeNull(); // Marker gone after the drag
        ed.drawing.undo();
        ed.setSelection([l1 ?? 0]);
        drag({ x: 40, y: 0 }, { x: 57, y: 21 }, 4, true, CTRL);
        expect(lineEnds(l1 ?? 0)[1]).toMatchObject({ x: 57, y: 21 });
    });

    it('moving the selection snaps the grabbed point (the moved line is no target)', () => {
        cmd('li', '0,0', '20,0', '', '');
        cmd('li', '100,37', '120,37', '', '');
        const [l1] = ents();
        ed.setSelection([l1 ?? 0]);
        ed.view.scale = 4; // The line's own end points are 40 px from the press: not the anchor
        drag({ x: 10, y: 0 }, { x: 99, y: 38 }); // Grabbed at its middle; (100, 37) is 6 px away
        expect(lineEnds(l1 ?? 0)[0]).toMatchObject({ x: 90, y: 37 });
        expect(lineEnds(l1 ?? 0)[1]).toMatchObject({ x: 110, y: 37 });
    });

    it('a dragged node snaps to the grid in empty space', () => {
        cmd('li', '0,0', '40,0', '', '');
        const [l1] = ents();
        ed.setSelection([l1 ?? 0]);
        drag({ x: 40, y: 0 }, { x: 52, y: 18 });
        expect(lineEnds(l1 ?? 0)[1]).toMatchObject({ x: 50, y: 20 });
    });
});
