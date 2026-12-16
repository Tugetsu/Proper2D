// Phase 16: Tab expands the selection, a double-click selects everything connected, objects
// can be locked, and the image dialog.

import { readFileSync } from 'node:fs';
import { beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { Editor, type Mods } from '../../src/app/editor';
import { P } from '../../src/core/entities';
import { entityName, selectionName } from '../../src/core/names';
import { DEFAULT_ATTRS, type CircleEnt, type Id, type LineEnt, type Pt } from '../../src/core/types';
import { parseP2d } from '../../src/io/p2d/reader';
import { loadPlaneGcs } from '../../src/solver/planegcs';
import { Solver } from '../../src/solver/system';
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
const A = (): typeof DEFAULT_ATTRS & { layer: Id } => ({ layer: ed.drawing.layer0().id, ...DEFAULT_ATTRS });
const line = (x1: number, y1: number, x2: number, y2: number): Id => ed.drawing.transact('l', (tx) =>
    tx.addEntity({ type: 'line', p1: tx.addPoint(x1, y1), p2: tx.addPoint(x2, y2), ...A() }));
const circle = (x: number, y: number, r: number): Id => ed.drawing.transact('c', (tx) =>
    tx.addEntity({ type: 'circle', c: tx.addPoint(x, y), r, ...A() }));
const dbl = (x: number, y: number, m: Mods = NO): void => {
    const s = ed.view.toScreen({ x, y });
    ed.doubleClick(s.x, s.y, m);
};
const sel = (): Id[] => [...ed.selection].sort((a, b) => a - b);
const set = (...ids: Id[]): Id[] => [...ids].sort((a, b) => a - b);

function image(): Id {
    return ed.drawing.transact('im', (tx) => {
        const rec = tx.addImage({ name: 'a.png', mime: 'image/png', w: 100, h: 50, data: '', path: null });
        return tx.addEntity({ type: 'image', image: rec, p: tx.addPoint(-50, -25), ax: { x: 100, y: 0 }, ay: { x: 0, y: 50 }, opacity: 1,
            brightness: 0, contrast: 0, invert: false, ...A() });
    });
}

describe('Tab expands the selection', () => {
    it('connected, crossing, connected to those, ... then the first selection again', () => {
        // a - b connected; c crosses b; d is connected to c; e crosses d; f stands alone.
        const a = line(-60, 0, -20, 0), b = line(-20, 0, 40, 0), c = line(0, -20, 0, 20), d = line(0, 20, 60, 20);
        const e = line(50, 10, 50, 30), f = line(-60, -50, 60, -50);
        ed.setSelection([a]);
        const steps = [set(a, b), set(a, b, c), set(a, b, c, d), set(a, b, c, d, e), set(a), set(a, b)];
        for (const s of steps) {
            ed.expandSelection();
            expect(sel()).toEqual(s);
        }
        expect(sel()).not.toContain(f);
        expect(ed.messages.some((m) => m.text === 'Connected: 1 added, 2 selected')).toBe(true);
        expect(ed.messages.some((m) => m.text === 'Crossing: 1 added, 3 selected')).toBe(true);
        expect(ed.messages.some((m) => m.text === 'Back to the first selection: 1 selected')).toBe(true);
    });

    it('a kind that adds nothing is skipped; nothing at all is told', () => {
        const a = line(-20, 0, 20, 0), b = line(0, -20, 0, 20);
        ed.setSelection([a]);
        ed.expandSelection(); // Nothing connected: straight to what crosses
        expect(sel()).toEqual(set(a, b));
        ed.expandSelection();
        expect(sel()).toEqual([a]);
        const lone = line(100, 100, 120, 100);
        ed.setSelection([lone]);
        ed.expandSelection();
        expect(sel()).toEqual([lone]);
        expect(ed.messages.at(-1)?.text).toBe('Nothing is connected to the selection or crosses it');
    });

    it('another selection starts again; nothing selected does nothing; locked and hidden ones are left out', () => {
        const a = line(0, 0, 40, 0), b = line(40, 0, 80, 0), c = line(40, 0, 40, 40);
        ed.expandSelection();
        expect(sel()).toEqual([]);
        ed.setLocked([c], true);
        ed.setSelection([a]);
        ed.expandSelection();
        expect(sel()).toEqual(set(a, b));
        ed.setSelection([b]);
        ed.expandSelection();
        expect(sel()).toEqual(set(a, b));
        ed.expandSelection();
        expect(sel()).toEqual([b]);
    });

    it('an end on a circle, an ellipse or a spline connects', () => {
        const c = circle(0, 0, 20), l = line(20, 0, 60, 0);
        const el = ed.drawing.transact('e', (tx) => tx.addEntity({ type: 'ellipse', c: tx.addPoint(80, 0), m: tx.addPoint(100, 0), ratio: 0.5, ...A() }));
        ed.setSelection([el]);
        ed.expandSelection();
        expect(sel()).toEqual(set(c, l, el));
    });
});

describe('double-click selects everything connected', () => {
    it('the pieces of the polyline and the two ellipses of the owner file', () => {
        ed.setDrawing(parseP2d(readFileSync('tests/fixtures/phase16/connected.p2d', 'utf8')), 'c.p2d');
        const click = (id: Id): void => {
            const e = ed.drawing.entity(id);
            let p: Pt = { x: 0, y: 0 };
            if (e?.type === 'polyline') {
                const a = P(ed.drawing, e.v[0] ?? 0), b = P(ed.drawing, e.v[1] ?? 0);
                p = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
            } else if (e?.type === 'ellipse') p = P(ed.drawing, e.m);
            ed.view.cx = p.x;
            ed.view.cy = p.y;
            ed.view.scale = 20;
            dbl(p.x, p.y);
        };
        click(84);
        expect(sel()).toEqual(set(84, 89, 92, 95, 98, 110, 101, 107));
        expect(ed.nodesOn).toBe(true);
        click(69);
        expect(sel()).toEqual(set(69, 4581, 71));
        expect(ed.nodesOn).toBe(true);
    });
});

describe('locked objects', () => {
    it('a locked line cannot be selected; a double-click unlocks it; one undo step each', () => {
        const a = line(-20, 0, 20, 0);
        ed.setSelection([a]);
        ed.runCommand('lock');
        expect(ed.drawing.entity(a)?.locked).toBe(true);
        expect(sel()).toEqual([]);
        ed.clickSelect({ x: 0, y: 0 }, NO);
        expect(sel()).toEqual([]);
        dbl(0, 0);
        expect(ed.drawing.entity(a)?.locked).toBe(false);
        expect(sel()).toEqual([a]);
        ed.runCommand('oo');
        expect(ed.drawing.entity(a)?.locked).toBe(true);
        ed.runCommand('unlockall');
        expect(ed.drawing.entity(a)?.locked).toBe(false);
    });

    it('with a locked and a free object on each other the free one is edited', () => {
        const a = line(-20, 0, 20, 0), c = circle(0, 20, 20);
        ed.setLocked([a], true);
        dbl(0, 0); // The circle touches the line here
        expect(sel()).toEqual([c]);
        expect(ed.drawing.entity(a)?.locked).toBe(true);
    });

    it('a locked object stays: drags, Move and the solver leave it, also its size', () => {
        const c = circle(0, 0, 20), l = line(-40, 23, 40, 25);
        ed.setLocked([c], true);
        ed.drawing.transact('t', (tx) => tx.addConstraint({ type: 'tan', e1: l, e2: c }));
        const e = ed.drawing.entity(c) as CircleEnt;
        expect(e.r).toBeCloseTo(20, 9);
        expect(P(ed.drawing, e.c)).toMatchObject({ x: 0, y: 0 });
        const n = ed.drawing.entity(l) as LineEnt, p = P(ed.drawing, n.p1), q = P(ed.drawing, n.p2);
        expect(Math.abs(p.x * q.y - p.y * q.x) / Math.hypot(q.x - p.x, q.y - p.y)).toBeCloseTo(20, 6);
        expect(() => { ed.drawing.transact('m', (tx) => { tx.movePoint(e.c, 5, 5); }); }).toThrow(/Circle \d+ is locked/);
    });

    it('a line joined to a locked one stays in place as a whole and says why', () => {
        const ids = ed.drawing.transact('two', (tx) => {
            const p = tx.addPoint(0, 0);
            return [tx.addEntity({ type: 'line', p1: tx.addPoint(-40, 0), p2: p, ...A() }), tx.addEntity({ type: 'line', p1: p, p2: tx.addPoint(0, 40), ...A() })];
        });
        ed.setLocked([ids[0] ?? 0], true);
        ed.setSelection([ids[1] ?? 0]);
        const s = ed.view.toScreen({ x: 0, y: 20 });
        ed.pointerMove(s.x, s.y, { ...NO, ctrl: true });
        ed.pointerDown(s.x, s.y, 0, { ...NO, ctrl: true });
        for (let i = 1; i < 6; i++) ed.pointerMove(s.x + 10 * i, s.y, { ...NO, ctrl: true });
        ed.pointerUp(s.x + 50, s.y, 0, { ...NO, ctrl: true });
        const l = ed.drawing.entity(ids[1] ?? 0) as LineEnt;
        expect(P(ed.drawing, l.p1)).toMatchObject({ x: 0, y: 0 });
        expect(P(ed.drawing, l.p2).x).toBeCloseTo(0, 6);
        expect(ed.messages.at(-1)?.text).toMatch(/cannot move there/);
    });
});

describe('image dialog', () => {
    it('a double-click opens it, also for a locked image; transparency and lock are set in one step', async () => {
        const id = image();
        dbl(0, 0);
        expect(sel()).toEqual([id]);
        const spec = currentDialog();
        expect(spec?.title).toBe('Image ' + id);
        expect(spec?.fields?.map((f) => [f.key, f.value])).toEqual([['transparency', '0'], ['locked', 'no']]);
        expect(spec?.onChange?.({ transparency: '150', locked: 'no' })).toMatch(/0 to 100/);
        spec?.onChange?.({ transparency: '60', locked: 'no' });
        expect(ed.previewEnt).toMatchObject({ id, opacity: 0.4 });
        answerDialog('ok', undefined, { transparency: '60', locked: 'yes' });
        await ed.pendingDialog;
        expect(ed.drawing.entity(id)).toMatchObject({ opacity: 0.4, locked: true });
        expect(sel()).toEqual([]);
        dbl(0, 0); // Locked: the dialog again
        expect(currentDialog()?.fields?.[1]?.value).toBe('yes');
        answerDialog('ok', undefined, { transparency: '0', locked: 'no' });
        await ed.pendingDialog;
        expect(ed.drawing.entity(id)).toMatchObject({ opacity: 1, locked: false });
        expect(sel()).toEqual([id]);
        ed.runCommand('oo');
        expect(ed.drawing.entity(id)).toMatchObject({ opacity: 0.4, locked: true });
    });

    it('a line drawn over a locked image is what a double-click edits', async () => {
        const id = image(), l = line(-20, 0, 20, 0);
        ed.setLocked([id], true);
        dbl(0, 0);
        expect(currentDialog()).toBeNull();
        expect(sel()).toEqual([l]);
        await ed.pendingDialog;
    });
});

describe('names', () => {
    it('one object by type and number, several by count; a one-segment polyline is a line', () => {
        const a = line(0, 0, 10, 0), b = line(0, 5, 10, 5), c = circle(0, 0, 5);
        const pl = ed.drawing.transact('p', (tx) => tx.addEntity({ type: 'polyline', v: [tx.addPoint(0, 9), tx.addPoint(9, 9)], segs: [{ k: 'line' }], closed: false, ...A() }));
        expect(entityName(ed.drawing, a)).toBe('Line ' + a);
        expect(entityName(ed.drawing, pl)).toBe('Line ' + pl);
        expect(selectionName(ed.drawing, [a, b, pl, c])).toBe('3 lines, 1 circle');
    });
});
