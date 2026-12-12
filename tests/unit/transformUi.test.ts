// Phase 4 editor level: groups in the selection, nudge, quick turns and flips, align /
// distribute, QCAD modify tools, arrays, SK snap, selection box handles, transform bar,
// and the constraint dialogs under transforms (SPEC 5, 6).

import { beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { Editor, type Mods } from '../../src/app/editor';
import { handleOffset } from '../../src/app/transformBox';
import { P } from '../../src/core/entities';
import type { Box } from '../../src/core/geom';
import type { Id, LineEnt, Pt } from '../../src/core/types';
import { loadPlaneGcs } from '../../src/solver/planegcs';
import { Solver } from '../../src/solver/system';
import { answerDialog, currentDialog } from '../../src/ui/dialog';

const NO: Mods = { shift: false, ctrl: false, alt: false };
const SHIFT: Mods = { shift: true, ctrl: false, alt: false };
const CTRL: Mods = { shift: false, ctrl: true, alt: false };
const ALT: Mods = { shift: false, ctrl: false, alt: true };

let solver: Solver;
beforeAll(async () => { solver = new Solver(await loadPlaneGcs()); });

let ed: Editor;
// View: 1000 x 800 px, 1 px per mm, world origin at the screen center.
beforeEach(() => {
    ed = new Editor();
    ed.setSolver(solver);
    ed.solve.auto = { coincident: false, on: false, mid: false, hv: false };
    ed.view.setSize(1000, 800);
    ed.view.scale = 1;
    ed.view.cx = 0;
    ed.view.cy = 0;
});

const scr = (x: number, y: number): Pt => ed.view.toScreen({ x, y });
function click(x: number, y: number, mods: Mods = NO): void {
    const s = scr(x, y);
    ed.pointerMove(s.x, s.y, mods);
    ed.pointerDown(s.x, s.y, 0, mods);
    ed.pointerUp(s.x, s.y, 0, mods);
}
function dragScreen(a: Pt, b: Pt, mods: Mods = NO): void {
    ed.pointerMove(a.x, a.y, mods);
    ed.pointerDown(a.x, a.y, 0, mods);
    ed.pointerMove((a.x + b.x) / 2, (a.y + b.y) / 2, mods);
    ed.pointerMove(b.x, b.y, mods);
    ed.pointerUp(b.x, b.y, 0, mods);
}
const drag = (x1: number, y1: number, x2: number, y2: number, mods: Mods = NO): void => {
    dragScreen(scr(x1, y1), scr(x2, y2), mods);
};
const cmd = (...lines: string[]): void => { for (const l of lines) ed.submit(l); };
const settle = async (): Promise<void> => { await ed.pendingTransform; };
const errors = (): string[] => ed.messages.filter((m) => m.level === 'error').map((m) => m.text);

function line(x1: number, y1: number, x2: number, y2: number): Id {
    return ed.drawing.transact('line', (tx) => tx.addEntity({ type: 'line', p1: tx.addPoint(x1, y1), p2: tx.addPoint(x2, y2) }));
}
const ends = (id: Id): [Pt, Pt] => {
    const l = ed.drawing.entity(id) as LineEnt;
    return [P(ed.drawing, l.p1), P(ed.drawing, l.p2)];
};
const near = (a: Pt, b: Pt): void => {
    expect(a.x).toBeCloseTo(b.x, 7);
    expect(a.y).toBeCloseTo(b.y, 7);
};
const lineCount = (): number => [...ed.drawing.entities()].length;
const sel = (...ids: Id[]): void => { ed.selection = new Set(ids); ed.changed(); };
const box = (): Box => {
    const b = ed.selectionBox();
    if (!b) throw new Error('no box');
    return b;
};

// Square 20 x 20 with corners (0,0)-(20,20).
function square(x = 0, y = 0, s = 20): Id[] {
    return [line(x, y, x + s, y), line(x + s, y, x + s, y + s), line(x + s, y + s, x, y + s), line(x, y + s, x, y)];
}

describe('groups in the selection (SPEC 5)', () => {
    it('Ctrl+G groups; a click on a member selects the whole group; Ctrl+Shift+G ungroups', () => {
        const sq = square();
        const other = line(100, 0, 120, 0);
        sel(...sq);
        expect(ed.runCommand('group')).toBe(true);
        expect(ed.drawing.groups()).toHaveLength(1);
        click(100, 50); // Empty
        expect(ed.selection.size).toBe(0);
        click(10, 0); // Bottom side of the square
        expect([...ed.selection].sort()).toEqual([...sq].sort());
        click(110, 0, SHIFT);
        expect(ed.selection.size).toBe(5);
        click(20, 10, CTRL); // Ctrl toggles the whole group off
        expect([...ed.selection]).toEqual([other]);
        click(0, 10);
        ed.runCommand('ungroup');
        expect(ed.drawing.groups()).toHaveLength(0);
        click(100, 50);
        click(10, 0);
        expect([...ed.selection]).toEqual([sq[0]]);
    });

    it('window selection takes a group only when all members are inside; crossing when one is touched', () => {
        const sq = square();
        sel(...sq);
        ed.runCommand('group');
        click(100, 50);
        drag(-5, -5, 25, 15); // Window (left to right) without the top side
        expect(ed.selection.size).toBe(0);
        drag(-5, -5, 25, 25);
        expect(ed.selection.size).toBe(4);
        click(100, 50);
        drag(25, 15, 15, -5); // Crossing (right to left) touching two sides
        expect(ed.selection.size).toBe(4);
    });

    it('nested groups: double-click enters a group, members are picked one level down, Escape leaves', () => {
        const sq = square();
        const l2 = line(50, 0, 70, 0);
        sel(sq[0] ?? 0, sq[1] ?? 0);
        ed.runCommand('group'); // Inner
        sel(...sq, l2);
        ed.runCommand('group'); // Outer: inner group, two sides, l2
        const outer = ed.drawing.groups().find((g) => g.name === 'Group 2');
        if (!outer) throw new Error('no outer');
        click(100, 50);
        click(10, 0);
        expect(ed.selection.size).toBe(5); // Whole outer group
        const s = scr(10, 0);
        ed.doubleClick(s.x, s.y, NO);
        expect(ed.editGroup).toBe(outer.id);
        expect(ed.isDimmed(line(200, 200, 210, 200))).toBe(true); // Outside the edited group
        click(10, 0);
        expect([...ed.selection].sort()).toEqual([sq[0], sq[1]].sort()); // Inner group as one unit
        click(60, 0);
        expect([...ed.selection]).toEqual([l2]);
        click(205, 200); // Outside the group: not selectable
        expect(ed.selection.size).toBe(0);
        ed.escape();
        expect(ed.editGroup).toBeNull();
        click(60, 0);
        expect(ed.selection.size).toBe(5);
    });

    it('move keeps the group; copy duplicates the group with its members', async () => {
        const sq = square();
        sel(...sq);
        ed.runCommand('group');
        cmd('mv', 'n=1', '0,0', '50,0');
        await settle();
        expect(lineCount()).toBe(8);
        expect(ed.drawing.groups()).toHaveLength(2);
        const copy = ed.drawing.groups()[1];
        expect(copy?.members).toHaveLength(4);
        expect([...ed.selection].every((id) => !sq.includes(id))).toBe(true); // The copies are selected
    });
});

describe('quick modify (SPEC 6)', () => {
    it('arrow nudge moves by the step, Shift by 10 steps; the step is a setting', async () => {
        const l = line(0, 0, 10, 0);
        sel(l);
        expect(ed.setNudgeStep(1)).toBe(true);
        ed.nudge(1, 0, false);
        await settle();
        near(ends(l)[0], { x: 1, y: 0 });
        ed.nudge(0, -1, true);
        await settle();
        near(ends(l)[0], { x: 1, y: -10 });
        expect(ed.setNudgeStep(0.5)).toBe(true);
        ed.nudge(-1, 0, false);
        await settle();
        near(ends(l)[0], { x: 0.5, y: -10 });
        expect(ed.setNudgeStep(-1)).toBe(false);
        expect(ed.drawing.undoLabel).toBe('Nudge');
    });

    it('nudge step 0 (default) follows the grid spacing, which grows with the zoom out', () => {
        expect(ed.nudgeSetting).toBe(0);
        ed.view.scale = 5; // 5 px/mm: minor grid 2 mm
        expect(ed.nudgeStep).toBe(ed.gridSpacing());
        const near = ed.nudgeStep;
        ed.view.scale = 0.05; // House scale
        expect(ed.nudgeStep).toBeGreaterThan(near * 50);
        ed.setNudgeStep(2);
        expect(ed.nudgeStep).toBe(2);
    });

    it('F5 turns +90 (counterclockwise) and F6 -90 about the selection center; FH / FV mirror', async () => {
        const l = line(0, 0, 20, 0);
        sel(l);
        ed.rotateQuarter(1);
        await settle();
        near(ends(l)[0], { x: 10, y: -10 });
        near(ends(l)[1], { x: 10, y: 10 });
        ed.rotateQuarter(-1);
        await settle();
        near(ends(l)[0], { x: 0, y: 0 });
        const l2 = line(0, 0, 20, 10);
        sel(l2);
        ed.runCommand('fh');
        await settle();
        near(ends(l2)[0], { x: 20, y: 0 });
        near(ends(l2)[1], { x: 0, y: 10 });
        ed.runCommand('fv');
        await settle();
        near(ends(l2)[0], { x: 20, y: 10 });
    });

    it('Ctrl+D duplicates in place and selects the copy', async () => {
        const l = line(0, 0, 20, 0);
        sel(l);
        ed.runCommand('duplicate');
        await settle();
        expect(lineCount()).toBe(2);
        expect(ed.selection.has(l)).toBe(false);
    });
});

describe('align and distribute (SPEC 6)', () => {
    it('six align modes to the selection box; align to last selected; groups move as one', async () => {
        const a = line(0, 0, 10, 0), b = line(30, 20, 50, 20), c = line(5, 40, 25, 40);
        sel(a, b, c);
        ed.align('left');
        await settle();
        expect(ends(b)[0].x).toBeCloseTo(0, 9);
        expect(ends(c)[0].x).toBeCloseTo(0, 9);
        ed.align('right');
        await settle();
        for (const id of [a, b, c]) expect(Math.max(ends(id)[0].x, ends(id)[1].x)).toBeCloseTo(20, 9);
        ed.align('hcenter');
        await settle();
        for (const id of [a, b, c]) expect((ends(id)[0].x + ends(id)[1].x) / 2).toBeCloseTo(10, 9);
        ed.align('bottom');
        await settle();
        for (const id of [a, b, c]) expect(ends(id)[0].y).toBeCloseTo(0, 9);
        ed.align('top');
        await settle();
        for (const id of [a, b, c]) expect(ends(id)[0].y).toBeCloseTo(0, 9); // All flat at y = 0 after bottom
        sel(a, line(0, 30, 5, 30));
        ed.align('vcenter');
        await settle();
        expect(ends(a)[0].y).toBeCloseTo(15, 9);
        // Last selected as the reference.
        const d1 = line(100, 0, 110, 0), d2 = line(200, 50, 220, 50);
        ed.alignToLast = true;
        sel(d1, d2);
        ed.align('left');
        await settle();
        expect(ends(d1)[0].x).toBeCloseTo(200, 9);
        expect(ends(d2)[0].x).toBeCloseTo(200, 9);
        sel(d1);
        ed.align('left');
        await settle();
        expect(errors().at(-1)).toMatch(/two/i);
        // A group moves as one object: its members keep their offsets.
        ed.alignToLast = false;
        const g1 = line(300, 0, 310, 0), g2 = line(320, 10, 330, 10), solo = line(250, 50, 260, 50);
        sel(g1, g2);
        ed.runCommand('group');
        sel(g1, g2, solo);
        ed.align('right');
        await settle();
        expect(ends(g2)[1].x).toBeCloseTo(330, 9);
        expect(ends(g1)[1].x).toBeCloseTo(310, 9);
        expect(ends(solo)[1].x).toBeCloseTo(330, 9);
    });

    it('distribute horizontally / vertically makes equal gaps between three or more objects', async () => {
        const a = line(0, 0, 10, 0), b = line(12, 0, 22, 0), c = line(50, 0, 60, 0);
        sel(a, b, c);
        ed.distribute(true);
        await settle();
        expect(ends(b)[0].x).toBeCloseTo(25, 9); // Gaps (60 - 30) / 2 = 15
        const u = line(0, 100, 0, 110), v = line(0, 120, 0, 125), w = line(0, 200, 0, 210);
        sel(u, v, w);
        ed.distribute(false);
        await settle();
        const gap1 = ends(v)[0].y - 110, gap2 = 200 - ends(v)[1].y;
        expect(gap1).toBeCloseTo(gap2, 9);
    });
});

describe('QCAD modify tools via the command line (SPEC 6)', () => {
    it('MV with a copy count; RO with a typed angle; SZ with a factor', async () => {
        const l = line(0, 0, 10, 0);
        sel(l);
        cmd('mv', 'n=2', '0,0', '0,10');
        await settle();
        expect(lineCount()).toBe(3);
        const ys = [...ed.drawing.entities()].map((e) => ends(e.id)[0].y).sort((p, q) => p - q);
        expect(ys).toEqual([0, 10, 20]);
        sel(l);
        cmd('ro', '0,0', '90');
        await settle();
        near(ends(l)[1], { x: 0, y: 10 });
        cmd('sz', '0,0', '2.5');
        await settle();
        near(ends(l)[1], { x: 0, y: 25 });
        cmd('sz', '0,0', '0');
        expect(errors().at(-1)).toMatch(/greater than zero/);
    });

    it('MI with keep original makes a mirrored copy; MR moves then turns; R2 turns twice; AE aligns', async () => {
        const l = line(10, 0, 20, 0);
        sel(l);
        cmd('mi', 'k=yes', '0,0', '0,10');
        await settle();
        expect(lineCount()).toBe(2);
        const copy = [...ed.selection][0] ?? 0;
        near(ends(copy)[0], { x: -10, y: 0 });
        sel(l);
        cmd('mr', '10,0', '0,0', '90');
        await settle();
        near(ends(l)[0], { x: 0, y: 0 });
        near(ends(l)[1], { x: 0, y: 10 });
        cmd('r2', '0,0', '0,10', '90', '-90'); // Turn about the origin, then back about the moved (-10,0)
        await settle();
        near(ends(l)[0], { x: -10, y: -10 });
        near(ends(l)[1], { x: -10, y: 0 });
        const m = line(0, 0, 10, 0);
        sel(m);
        cmd('ae', 's=yes', '0,0', '100,100', '10,0', '100,120');
        await settle();
        near(ends(m)[0], { x: 100, y: 100 });
        near(ends(m)[1], { x: 100, y: 120 }); // Turned 90 and scaled 2
    });

    it('grid array (AY) and circular array (AC) with limits', async () => {
        const l = line(0, 0, 5, 0);
        sel(l);
        cmd('ay', 'r=2', 'c=3', 'dx=10', 'dy=20', '');
        await settle();
        expect(lineCount()).toBe(6);
        const l2 = line(10, 100, 15, 100);
        sel(l2);
        cmd('ac', 'n=4', '0,100');
        await settle();
        expect(lineCount()).toBe(10);
        sel(l2);
        cmd('ac', 'n=1', '0,100');
        expect(errors().at(-1)).toMatch(/Count must be/);
        ed.escape();
        sel(l2);
        cmd('ay', 'r=100', 'c=100', '');
        expect(errors().at(-1)).toMatch(/at most/);
    });

    it('MA asks for the align mode in a dialog', async () => {
        const a = line(0, 0, 10, 0), b = line(30, 20, 50, 20);
        sel(a, b);
        ed.runCommand('ma');
        const dlg = currentDialog();
        expect(dlg?.title).toBe('Align');
        expect(dlg?.field?.options.map((o) => o.id)).toEqual(['left', 'hcenter', 'right', 'top', 'vcenter', 'bottom']);
        answerDialog('ok', 'right');
        await new Promise((r) => setTimeout(r, 0));
        await settle();
        expect(ends(a)[1].x).toBeCloseTo(50, 9);
    });

    it('a modify tool needs a selection first', () => {
        cmd('mv');
        expect(ed.tool).toBeNull();
        expect(errors().at(-1)).toMatch(/Select the entities/);
    });
});

describe('selection reference point snap SK', () => {
    it('snaps to the corners, side middles and center of the selection box', () => {
        square();
        sel(...[...ed.drawing.entities()].map((e) => e.id));
        cmd('sk');
        cmd('mv');
        ed.pointerMove(scr(10.6, 9.7).x, scr(10.6, 9.7).y);
        expect(ed.snapped?.p).toEqual({ x: 10, y: 10 });
        ed.pointerMove(scr(20.4, 9.5).x, scr(20.4, 9.5).y);
        expect(ed.snapped?.p).toEqual({ x: 20, y: 10 });
    });
});

describe('selection box handles (SPEC 6)', () => {
    // Screen position of a handle (with its outside offset).
    function handle(id: string): Pt {
        const bv = ed.boxView();
        const h = bv?.handles.find((x) => x.id === id);
        if (!h) throw new Error('no handle ' + id);
        const s = ed.view.toScreen(h.p);
        const [dx, dy] = handleOffset(h.id);
        return { x: s.x + dx, y: s.y + dy };
    }
    const by = (p: Pt, dx: number, dy: number): Pt => ({ x: p.x + dx, y: p.y - dy }); // World mm at scale 1

    it('a scale handle snaps: the corner lands on a point; Ctrl turns snapping off (owner 2026-12-13)', async () => {
        const sq = square();
        line(30, 25, 50, 25); // Its end (30, 25) is the snap target
        ed.setSelection(sq);
        const ne = handle('ne');
        dragScreen(ne, by(ne, 9, 4)); // Corner (20, 20) dragged to (29, 24): 1.4 px from (30, 25)
        await settle();
        expect(ed.xf.selectionBox()).toEqual({ minX: 0, minY: 0, maxX: 30, maxY: 25 });
        ed.drawing.undo();
        ed.setSelection(sq);
        const ne2 = handle('ne');
        dragScreen(ne2, by(ne2, 9, 4), { shift: false, ctrl: true, alt: false });
        await settle();
        const b = ed.xf.selectionBox();
        expect(b?.maxX).toBeCloseTo(29, 9);
        expect(b?.maxY).toBeCloseTo(24, 9);
    });

    it('8 scale handles: a corner scales from the opposite corner, Shift keeps the aspect, Alt about the center', async () => {
        square();
        ed.setSnapMode('free'); // Exact handle mechanics; snapping has its own test
        ed.runCommand('ta');
        expect(ed.boxView()?.handles).toHaveLength(8);
        const ne = handle('ne');
        dragScreen(ne, by(ne, 20, 10));
        await settle();
        expect(box()).toEqual({ minX: 0, minY: 0, maxX: 40, maxY: 30 });
        const e = handle('e');
        dragScreen(e, by(e, 40, 0), SHIFT);
        await settle();
        const b = box(); // From the opposite side middle (0, 15)
        expect(b.maxX).toBeCloseTo(80, 9);
        expect(b.minY).toBeCloseTo(-15, 9);
        expect(b.maxY).toBeCloseTo(45, 9); // Aspect kept
        const n = handle('n');
        dragScreen(n, by(n, 0, 30), ALT); // About the center y = 15: height 60 -> 120 (Alt since 2026-12-13)
        await settle();
        expect(box().minY).toBeCloseTo(-45, 9);
        expect(box().maxY).toBeCloseTo(75, 9);
        expect(box().maxX).toBeCloseTo(80, 9);
    });

    it('a second click switches to rotate / skew handles; Shift snaps to 15 degrees; the center can be moved', async () => {
        const l = line(0, 0, 20, 0);
        click(10, 0);
        expect(ed.boxMode).toBe('scale');
        click(10, 0);
        expect(ed.boxMode).toBe('rotate');
        expect(ed.boxView()?.handles).toHaveLength(9);
        const c = handle('center');
        dragScreen(c, scr(0, 0)); // Rotation center to the start point
        expect(ed.rotCenter).toEqual({ x: 0, y: 0 });
        const ne = handle('ne');
        // Turn the corner handle by 47 degrees about the center; Shift rounds to 45.
        const from = ed.view.toWorld(ne);
        const a0 = Math.atan2(from.y, from.x);
        const t = { x: Math.hypot(from.x, from.y) * Math.cos(a0 + 47 * Math.PI / 180),
            y: Math.hypot(from.x, from.y) * Math.sin(a0 + 47 * Math.PI / 180) };
        dragScreen(ne, scr(t.x, t.y), SHIFT);
        await settle();
        near(ends(l)[1], { x: 20 * Math.SQRT1_2, y: 20 * Math.SQRT1_2 });
        near(ends(l)[0], { x: 0, y: 0 });
        click(200, 200);
        click(10, 0); // New selection: back to scale handles and the default center
        expect(ed.boxMode).toBe('scale');
        expect(ed.rotCenter).toBeNull();
    });

    it('a side handle in rotate mode skews; a drag inside the box moves the selection', async () => {
        const sq = square();
        ed.setSnapMode('free'); // Exact handle mechanics; snapping has its own test
        ed.runCommand('ta');
        click(10, 0); // Second click on the selection
        expect(ed.boxMode).toBe('rotate');
        const n = handle('n');
        dragScreen(n, by(n, 10, 0)); // Shear x by 10 over the half height 10 about the center
        await settle();
        near(ends(sq[2] ?? 0)[0], { x: 30, y: 20 });
        near(ends(sq[0] ?? 0)[0], { x: -10, y: 0 });
        drag(0, 15, 5, 18); // Inside the box (no entity or handle there)
        await settle();
        near(ends(sq[0] ?? 0)[0], { x: -5, y: 3 });
    });
});

describe('transform bar (SPEC 6)', () => {
    it('X, Y of the anchor, W / H with and without lock, angle; expressions accepted', async () => {
        square();
        ed.runCommand('ta');
        expect(ed.barValues()).toEqual({ x: 10, y: 10, w: 20, h: 20 });
        ed.barAnchor = 6; // Bottom left
        expect(ed.applyBar('x', '50 + 50')).toBe(true);
        await settle();
        expect(box().minX).toBeCloseTo(100, 9);
        ed.drawing.transact('p', (tx) => { tx.setParams([{ name: 'k', expr: '2' }]); });
        expect(ed.applyBar('w', '20 * k')).toBe(true);
        await settle();
        expect(box()).toEqual({ minX: 100, minY: 0, maxX: 140, maxY: 40 });
        ed.lockAspect = false;
        ed.applyBar('h', '10');
        await settle();
        expect(box()).toEqual({ minX: 100, minY: 0, maxX: 140, maxY: 10 });
        ed.barAnchor = 4;
        ed.applyBar('angle', '90');
        await settle();
        const b = box();
        expect(b.maxX - b.minX).toBeCloseTo(10, 9);
        expect(b.maxY - b.minY).toBeCloseTo(40, 9);
        expect(ed.applyBar('w', '-1')).toBe(false);
        expect(ed.applyBar('x', 'nope')).toBe(false);
    });
});

describe('constraint policy dialogs (SPEC 6)', () => {
    it('scaling a dimensioned line asks; Scale updates the value; Cancel leaves the drawing unchanged', async () => {
        const l = line(0, 0, 40, 0);
        ed.drawing.transact('dim', (tx) => tx.addConstraint({ type: 'dist', a: ends2(l)[0], b: ends2(l)[1], expr: '40', driving: true, label: [0, 5] }));
        sel(l);
        cmd('sz', '0,0', '2');
        await Promise.resolve();
        await new Promise((r) => setTimeout(r, 0));
        expect(currentDialog()?.text).toMatch(/dimension/i);
        answerDialog('cancel');
        await settle();
        near(ends(l)[1], { x: 40, y: 0 });
        expect(ed.xf.last).toBe('cancelled');
        cmd('sz', '0,0', '2');
        await new Promise((r) => setTimeout(r, 0));
        const dlg = currentDialog();
        expect(dlg).not.toBeNull();
        answerDialog(dlg?.buttons[0]?.id ?? '');
        await settle();
        near(ends(l)[1], { x: 80, y: 0 });
        const dim = [...ed.drawing.constraints()][0];
        expect(dim && 'expr' in dim ? dim.expr : '').toBe('80');
    });
});

function ends2(id: Id): [Id, Id] {
    const l = ed.drawing.entity(id) as LineEnt;
    return [l.p1, l.p2];
}
