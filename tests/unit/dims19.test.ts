// Phase 19, Smart dimension as in Alibre: the dimension follows the cursor and a click puts it
// there; the place chooses the length, the horizontal or the vertical distance; a circle or an
// arc picked second asks which part of it is meant. Measure shows the distance at its line.

import { beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { dimDir } from '../../src/app/dimTool';
import { Editor, type Mods } from '../../src/app/editor';
import type { MeasureTool } from '../../src/app/measureTool';
import { dimAnchor, measureDim, type DimConstraint } from '../../src/core/constraints';
import type { Id, Pt } from '../../src/core/types';
import { loadPlaneGcs } from '../../src/solver/planegcs';
import { Solver } from '../../src/solver/system';
import { addArc, addCircle, addLine } from '../../src/tools/create';
import type { PickTool } from '../../src/tools/pick';
import { answerDialog, currentDialog } from '../../src/ui/dialog';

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
const dims = (): DimConstraint[] => ed.drawing.constraints() as DimConstraint[];
const last = (): DimConstraint => dims().at(-1) as DimConstraint;
const labelAt = (c: DimConstraint): Pt => { const a = dimAnchor(ed.drawing, c); return { x: a.x + c.label[0], y: a.y + c.label[1] }; };
const ghost = (): string => { const g = (ed.tool as PickTool).ghost(); return g ? g.type + ' ' + g.expr : ''; };
const line = (x1: number, y1: number, x2: number, y2: number): Id => ed.drawing.transact('l', (tx) => addLine(tx, { x: x1, y: y1 }, { x: x2, y: y2 }));
const circle = (x: number, y: number, r: number): Id => ed.drawing.transact('c', (tx) => addCircle(tx, { x, y }, r));
const settle = async (): Promise<void> => { for (let i = 0; i < 5; i++) await Promise.resolve(); };
const start = (): void => {
    ed.editingDim = null;
    ed.runCommand('d');
};
// Placed where it was clicked, with the value it measures.
function placed(type: string, value: number, x: number, y: number): void {
    const c = last();
    expect([c.type, Number(c.expr)]).toEqual([type, expect.closeTo(value, 2)]);
    expect(measureDim(ed.drawing, c)).toBeCloseTo(Number(c.expr), 5);
    expect(labelAt(c).x).toBeCloseTo(x, 2);
    expect(labelAt(c).y).toBeCloseTo(y, 2);
    expect(ed.editingDim).toBe(c.id); // Its value can be typed at once
    expect(ed.tool?.id).toBe('d'); // And the tool is ready for the next
}

describe('the place of the cursor chooses the distance', () => {
    it('near the points the shortest, above or below horizontal, beside vertical, at a corner the farther way', () => {
        const a = { x: 0, y: 0 }, b = { x: 40, y: 30 };
        expect([[20, 5], [20, 40], [5, -3], [-8, 10], [50, 12], [60, 35], [45, 50]].map(([x, y]) => dimDir(a, b, { x: x ?? 0, y: y ?? 0 })))
            .toEqual(['near', 'hor', 'hor', 'ver', 'ver', 'ver', 'hor']);
        expect(dimDir(a, { x: 40, y: 0 }, { x: 60, y: 5 })).toBe('near'); // A level line: its length everywhere
    });

    it.each([['dist', 50, 15, 25], ['hdist', 40, 20, 45], ['hdist', 40, 20, -20], ['vdist', 30, 60, 15], ['vdist', 30, -30, 10]])(
        'a line: %s %d at %d, %d', (type, v, x, y) => {
            line(0, 0, 40, 30);
            start();
            click(20, 15);
            expect(dims()).toHaveLength(0); // Follows the cursor
            move(x, y);
            expect(ghost()).toBe(type + ' ' + v);
            click(x, y);
            placed(type, v, x, y);
        });

    it('two points', () => {
        line(0, 0, 10, -20);
        line(40, 30, 60, 40);
        start();
        click(0, 0);
        expect(ghost()).toBe('');
        click(40, 30);
        click(20, 60);
        placed('hdist', 40, 20, 60);
    });

    it('Enter puts it at the usual place; Esc takes the last object back, then leaves the tool', () => {
        line(0, 0, 40, 30);
        start();
        click(20, 15);
        move(20, 60);
        ed.enter();
        expect(last().type).toBe('dist');
        ed.editingDim = null;
        click(20, 15);
        ed.escape();
        expect((ed.tool as PickTool).picked).toHaveLength(0);
        ed.escape();
        expect(ed.tool).toBeNull();
    });

    it('a selected line is taken at once', () => {
        const l = line(0, 0, 40, 30);
        ed.setSelection([l]);
        start();
        click(20, 45);
        placed('hdist', 40, 20, 45);
    });
});

describe('a second object', () => {
    it('two lines: the angle, parallel ones the distance, at the click', () => {
        line(0, 0, 50, 0);
        line(0, 0, 40, 40);
        line(0, -20, 50, -20);
        start();
        click(40, 0);
        click(30, 30);
        click(25, 10);
        placed('ang', 45, 25, 10);
        ed.editingDim = null;
        click(40, 0);
        click(30, -20);
        click(60, -10);
        placed('lldist', 20, 60, -10);
    });

    it('a point and a line', () => {
        line(0, 0, 50, 0);
        line(10, 30, 20, 60);
        start();
        click(10, 30);
        click(40, 0);
        click(30, 12);
        placed('pldist', 30, 30, 12);
    });

    it.each([['0', 'dist', 50], ['1', 'pcdist', 40], ['2', 'pcdist', 60]])('a point and a circle, part %s', async (part, type, v) => {
        line(0, 0, -20, -20);
        circle(40, 30, 10);
        start();
        click(0, 0);
        click(50, 30);
        expect(currentDialog()?.choices?.picture).toBe('point');
        expect(currentDialog()?.choices?.options.map((o) => o.label)).toEqual(['Center', 'Inside (nearest edge)', 'Outside (farthest edge)']);
        answerDialog('ok', undefined, { part });
        await settle();
        click(20, 12);
        placed(type, v, 20, 12);
    });

    it('horizontal and vertical to the edge of a circle', async () => {
        line(0, 0, -20, -20);
        circle(40, 30, 10);
        start();
        click(0, 0);
        click(50, 30);
        answerDialog('ok', undefined, { part: '1' });
        await settle();
        click(20, 60);
        placed('pcdist', 30, 20, 60);
        expect(last()).toMatchObject({ dir: 'hor', at: 'in' });
    });

    it.each([['0', 'pldist', 30], ['1', 'lcdist', 20], ['2', 'lcdist', 40]])('a circle and a line, part %s; also an axis', async (part, type, v) => {
        line(0, -10, 80, -10);
        circle(40, 20, 10);
        start();
        click(50, 20);
        click(10, -10);
        expect(currentDialog()?.choices?.picture).toBe('line');
        answerDialog('ok', undefined, { part });
        await settle();
        click(60, 4);
        placed(type, v, 60, 4);
        ed.editingDim = null;
        click(-30, 0); // The X axis
        click(30, 20);
        answerDialog('ok', undefined, { part });
        await settle();
        click(70, 4);
        expect([last().type, last().expr]).toEqual([type, String(v - 10)]);
    });

    it('a circle and an empty place: the diameter; an arc: the radius', () => {
        circle(0, 0, 10);
        ed.drawing.transact('a', (tx) => { addArc(tx, { x: 50, y: 0 }, 12, 0, 2); });
        start();
        click(10, 0);
        click(20, 15);
        placed('dia', 20, 20, 15);
        ed.editingDim = null;
        click(50 + 12 * Math.cos(1), 12 * Math.sin(1));
        click(70, 20);
        placed('rad', 12, 70, 20);
    });
});

describe('two circles', () => {
    // Values of the 13 choices for radii 5 and 10, centers 50 apart.
    const WANT = [65, 30, 35, 50, 35, 20, 15, 55, 60, 45, 55, 40, 45];
    const NAMES = ['Outside - outside', 'Outside - middle', 'Middle - outside', 'Center - center', 'Inside - inside', 'Inside - middle',
        'Middle - inside', 'Outside - center', 'Center - outside', 'Outside - inside', 'Inside - outside', 'Center - inside', 'Inside - center'];
    const pick = (): void => {
        circle(0, 0, 5);
        circle(40, 30, 10);
        start();
        click(0, 5);
        click(40, 40);
    };
    it.each(WANT.map((v, i) => [i, NAMES[i], v] as const))('choice %i (%s) gives %d', async (i, name, v) => {
        pick();
        const c = currentDialog()?.choices;
        expect([c?.picture, c?.value, c?.options[i]?.label, c?.options.length]).toEqual(['circles', '3', name, 13]); // Center - center first
        answerDialog('ok', undefined, { part: String(i) });
        await settle();
        const x = name?.startsWith('Middle') ? 25 : 18, y = x - 5; // Inside the measured length: the nearest distance
        click(x, y);
        placed(i === 3 ? 'dist' : 'ccdist', v, x, y);
        // It drives: a new value is met.
        expect(ed.setDimExpr(last().id, String(v + 3))).toBe(true);
        expect(measureDim(ed.drawing, last())).toBeCloseTo(v + 3, 5);
    });

    it('Cancel takes the second circle back', async () => {
        pick();
        answerDialog('cancel');
        await settle();
        expect((ed.tool as PickTool).picked).toHaveLength(1);
        click(-20, 20); // The diameter of the first is still possible
        placed('dia', 10, -20, 20);
    });

    it('around one center: the width of the ring, to the side of the cursor', async () => {
        ed.drawing.transact('r', (tx) => {
            const c = tx.addPoint(0, 0);
            tx.addEntity({ type: 'circle', c, r: 10 });
            tx.addEntity({ type: 'circle', c, r: 25 });
        });
        start();
        click(0, 10);
        click(0, 25);
        answerDialog('ok', undefined, { part: '9' }); // Outside - inside: both edges to one side
        await settle();
        click(-20, 20);
        placed('ccdist', 15, -20, 20);
        expect(last()).toMatchObject({ dir: 'near' });
    });
});

describe('Measure', () => {
    it('shows the distance at the middle of its line', () => {
        circle(0, 0, 5);
        circle(40, 0, 10);
        ed.runCommand('measure');
        click(0, 5);
        move(40, 10);
        const t = ed.tool as MeasureTool;
        expect(t.tags()).toEqual([{ p: { x: expect.closeTo(17.5, 6) as number, y: expect.closeTo(0, 6) as number }, text: '25' }]);
        click(40, 10);
        expect(t.tags()[0]?.text).toBe('25');
    });
});
