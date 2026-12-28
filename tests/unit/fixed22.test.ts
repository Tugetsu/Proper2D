// Owner notes of 2026-12-23: a fixed point stays when its object is scaled, turned or
// distorted, and only the bisector turns when a corner it starts from is dragged.

import { beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { Drag } from '../../src/app/drag';
import { Editor, type Mods } from '../../src/app/editor';
import { handleOffset, type HandleId } from '../../src/app/transformBox';
import { P } from '../../src/core/entities';
import type { Id, Pt } from '../../src/core/types';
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
    ed.view.scale = 1;
    ed.view.cx = 0;
    ed.view.cy = 0;
});

const at = (id: Id): Pt => {
    const p = P(ed.drawing, id);
    return { x: p.x, y: p.y };
};
const near = (a: Pt, b: Pt, digits = 6): void => {
    expect(a.x).toBeCloseTo(b.x, digits);
    expect(a.y).toBeCloseTo(b.y, digits);
};
const text = (): string => ed.messages.at(-1)?.text ?? '';
const settle = async (): Promise<void> => { await ed.pendingTransform; };

function dragHandle(id: HandleId, dx: number, dy: number): void {
    const h = ed.boxView()?.handles.find((x) => x.id === id);
    if (!h) throw new Error('handle');
    const s = ed.view.toScreen(h.p), [ox, oy] = handleOffset(id);
    const a = { x: s.x + ox, y: s.y + oy };
    ed.pointerMove(a.x, a.y, NO);
    ed.pointerDown(a.x, a.y, 0, NO);
    ed.pointerMove(a.x + dx / 2, a.y - dy / 2, NO);
    ed.pointerMove(a.x + dx, a.y - dy, NO);
    ed.pointerUp(a.x + dx, a.y - dy, 0, NO);
}

describe('a fixed point stays (test3.p2d)', () => {
    let circle: Id, c: Id, fix: Id;
    beforeEach(() => {
        ed.drawing.transact('x', (tx) => {
            c = tx.addPoint(0, 0);
            circle = tx.addEntity({ type: 'circle', c, r: 20 });
            fix = tx.addConstraint({ type: 'fix', p: c });
        });
        ed.setSelection([circle]);
    });

    it('distorting a dimensioned circle from the corner: the diameter goes, the center stays', async () => {
        ed.drawing.transact('x', (tx) => tx.addConstraint({ type: 'dia', e: circle, expr: '40', driving: true, label: [0, 0] }));
        dragHandle('ne', 10, -5);
        await Promise.resolve();
        expect(currentDialog()?.text).toContain('Diameter');
        answerDialog('ok');
        await settle();
        const e = ed.drawing.entity(circle);
        if (e?.type !== 'ellipse') throw new Error('ellipse');
        near(at(e.c), { x: 0, y: 0 });
        expect(ed.drawing.constraint(fix)).toMatchObject({ type: 'fix', p: e.c });
        const b = ed.selectionBox();
        expect([b?.minX, b?.maxX, b?.minY, b?.maxY].map((v) => Math.round((v ?? 0) * 1e6) / 1e6)).toEqual([-30, 30, -15, 15]); // The corner is under the cursor
    });

    it('the preview is what comes; the opposite handle keeps the center too', async () => {
        dragHandle('w', -10, 0);
        await settle();
        const b = ed.selectionBox();
        near({ x: b?.minX ?? 0, y: b?.maxX ?? 0 }, { x: -30, y: 30 });
    });

    it('typed width, factors, turns and flips keep it; moves already did', async () => {
        ed.barAnchor = 0; // Top left
        expect(ed.applyBar('w', '60')).toBe(true);
        await settle();
        near(at(c), { x: 0, y: 0 });
        expect(text()).toContain('Fix ' + fix + ' keeps its place');
        ed.scaleBy('2', '', { x: 100, y: 100 }, false, false);
        await settle();
        near(at(c), { x: 0, y: 0 });
        ed.rotateQuarter(1);
        await settle();
        near(at(c), { x: 0, y: 0 });
    });

    it('a rectangle fixed at a corner scales from that corner; two fixed points refuse', async () => {
        let l: Id = 0, a: Id = 0, b: Id = 0;
        ed.drawing.transact('x', (tx) => {
            a = tx.addPoint(100, 100);
            b = tx.addPoint(140, 120);
            l = tx.addEntity({ type: 'line', p1: a, p2: b });
            tx.addConstraint({ type: 'fix', p: a });
        });
        ed.setSelection([l]);
        dragHandle('sw', -10, -10); // The dragged corner is the fixed one: the size changes, it stays
        await settle();
        near(at(a), { x: 100, y: 100 });
        near(at(b), { x: 150, y: 130 });
        ed.drawing.transact('x', (tx) => { tx.addConstraint({ type: 'fix', p: b }); });
        ed.setSelection([l]);
        const undo = ed.drawing.undoDepth;
        dragHandle('ne', 10, 10);
        await settle();
        expect(text()).toContain('cannot all stay in place');
        expect(ed.drawing.undoDepth).toBe(undo);
    });

    it('a fixed entity keeps its size', async () => {
        ed.drawing.transact('x', (tx) => { tx.addConstraint({ type: 'fixent', e: circle }); });
        ed.scaleBy('2', '', { x: 0, y: 0 }, false, false);
        await settle();
        expect(ed.drawing.entity(circle)).toMatchObject({ r: 20 });
        expect(text()).toContain('keeps the size');
    });

    it('align and distribute leave fixed objects where they are', async () => {
        const other = ed.drawing.transact('x', (tx) => tx.addEntity({ type: 'circle', c: tx.addPoint(100, 50), r: 5 }));
        ed.setSelection([circle, other]);
        ed.align('top');
        await settle();
        near(at(c), { x: 0, y: 0 });
        ed.align('right');
        await settle();
        near(at(c), { x: 0, y: 0 });
        expect(ed.messages.some((m) => /1 fixed object stays in place/.test(m.text))).toBe(true);
    });
});

describe('a corner with a bisector (test4.p2d)', () => {
    let left: Id, corner: Id, up: Id, end: Id;
    const start = { left: { x: -30, y: 27 }, corner: { x: 58, y: 27 }, up: { x: 18, y: 80 } };
    beforeEach(() => {
        ed.drawing.transact('x', (tx) => {
            const p = (q: Pt): Id => tx.addPoint(q.x, q.y);
            left = p(start.left);
            corner = p(start.corner);
            up = p(start.up);
            const a1 = Math.PI, a2 = Math.atan2(80 - 27, 18 - 58), m = (a1 + a2) / 2;
            end = p({ x: 58 + 120 * Math.cos(m), y: 27 + 120 * Math.sin(m) });
            const seg = (): Id => tx.drawing.allocId();
            const s1 = seg(), s2 = seg(), s3 = seg();
            tx.addEntity({ type: 'polyline', v: [left, corner, up], segs: [{ id: s1, k: 'line' }, { id: s2, k: 'line' }], closed: false });
            tx.addEntity({ type: 'polyline', v: [corner, end], segs: [{ id: s3, k: 'line' }], closed: false });
            tx.addConstraint({ type: 'hor', l: s1 });
            tx.addConstraint({ type: 'bis', l: s3, l1: s2, l2: s1 });
        });
        ed.solve.refresh(ed.drawing);
    });

    const go = (point: Id, ...to: Pt[]): void => {
        const from = at(point);
        const dr = new Drag(ed.drawing, ed.solve, { kind: 'node', point }, from);
        let q = from;
        for (const t of to) {
            for (let i = 1; i <= 10; i++) dr.move({ x: q.x + (t.x - q.x) * i / 10, y: q.y + (t.y - q.y) * i / 10 });
            q = t;
        }
        dr.finish();
        ed.solve.refresh(ed.drawing);
    };
    const dir = (a: Id, b: Id): number => Math.atan2(at(b).y - at(a).y, at(b).x - at(a).x);
    const halves = (): void => {
        const turn = (x: number): number => Math.atan2(Math.sin(x), Math.cos(x));
        expect(turn(dir(corner, end) - dir(corner, up))).toBeCloseTo(turn(dir(corner, left) - dir(corner, end)), 6);
    };

    it('dragging the corner: the horizontal line follows in y only, the other end stays, the bisector turns', () => {
        const e0 = at(end);
        go(corner, { x: 70, y: 40 });
        near(at(corner), { x: 70, y: 40 });
        near(at(up), start.up);
        near(at(left), { x: start.left.x, y: 40 });
        halves();
        expect(Math.hypot(at(end).x - e0.x, at(end).y - e0.y)).toBeLessThan(15); // Only as far as the new direction asks
    });

    it('there and back again leaves everything where it was', () => {
        const e0 = at(end);
        go(corner, { x: 90, y: 60 }, { x: 20, y: 10 }, start.corner);
        near(at(end), e0, 5);
        near(at(left), start.left);
        near(at(up), start.up);
    });

    it('dragging the end of a line beside it: the corner and the other line stay', () => {
        go(up, { x: 40, y: 90 });
        near(at(up), { x: 40, y: 90 });
        near(at(corner), start.corner);
        near(at(left), start.left);
        halves();
    });

    it('the end of the bisector slides along it', () => {
        go(end, { x: -20, y: 120 });
        near(at(corner), start.corner);
        near(at(left), start.left);
        near(at(up), start.up);
        halves();
    });

    it('a dimension on a line beside it still holds', () => {
        ed.drawing.transact('x', (tx) => tx.addConstraint({ type: 'dist', a: corner, b: up, expr: String(Math.hypot(40, 53)), driving: true, label: [0, 0] }));
        ed.solve.refresh(ed.drawing);
        go(corner, { x: 70, y: 40 });
        near(at(corner), { x: 70, y: 40 });
        expect(Math.hypot(at(up).x - at(corner).x, at(up).y - at(corner).y)).toBeCloseTo(Math.hypot(40, 53), 6);
        expect(at(left).x).toBeCloseTo(start.left.x, 6);
        halves();
    });
});
