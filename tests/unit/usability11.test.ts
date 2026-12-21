// Phase 11 (owner feedback 2026-12-13): selection rectangle kept under zoom, Measure
// only re-driving, click inside the selection box, DXF unit always offered with the
// size, Scale by factors, cursors per handle mode, groups panel actions, and the
// on-canvas value boxes of the draw tools.

import { beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { Editor, type Mods } from '../../src/app/editor';
import { dxfBox, IoCommands } from '../../src/app/ioCmds';
import type { Platform } from '../../src/app/platform';
import { handleOffset, handlePos } from '../../src/app/transformBox';
import { Drawing } from '../../src/core/drawing';
import { P } from '../../src/core/entities';
import type { Id, Pt } from '../../src/core/types';
import { parseDxf } from '../../src/io/dxf/reader';
import { writeDxf } from '../../src/io/dxf/writer';
import { loadPlaneGcs } from '../../src/solver/planegcs';
import { Solver } from '../../src/solver/system';
import { addLine } from '../../src/tools/create';
import { answerDialog, currentDialog } from '../../src/ui/dialog';

const NO: Mods = { shift: false, ctrl: false, alt: false };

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
    ed.snapMode = 'free';
});

const scr = (x: number, y: number): Pt => ed.view.toScreen({ x, y });
function click(x: number, y: number, mods: Mods = NO): void {
    const s = scr(x, y);
    ed.pointerMove(s.x, s.y, mods);
    ed.pointerDown(s.x, s.y, 0, mods);
    ed.pointerUp(s.x, s.y, 0, mods);
}
const cmd = (...lines: string[]): void => { for (const l of lines) ed.submit(l); };
const moveTo = (x: number, y: number): void => {
    const s = scr(x, y);
    ed.pointerMove(s.x, s.y);
};

function lines(): { a: Pt; b: Pt }[] {
    const d = ed.drawing;
    return [...d.entities()].flatMap((e) => (e.type === 'line' ? [{ a: xy(P(d, e.p1)), b: xy(P(d, e.p2)) }] : []));
}

const xy = (p: Pt): Pt => ({ x: p.x, y: p.y });

function near(p: Pt | undefined, q: Pt, digits = 9): void {
    expect(p?.x).toBeCloseTo(q.x, digits);
    expect(p?.y).toBeCloseTo(q.y, digits);
}

describe('selection rectangle and zoom', () => {
    it('zooming during the rectangle keeps its start on the same drawing point', () => {
        cmd('li', '0,0', '10,0', '', '');
        cmd('li', '100,0', '110,0', '', '');
        const a = scr(-5, 5);
        ed.pointerMove(a.x, a.y);
        ed.pointerDown(a.x, a.y, 0, NO);
        const m = scr(30, -5);
        ed.pointerMove(m.x, m.y); // The rectangle has started
        expect(ed.boxDrag?.startWorld).toEqual({ x: -5, y: 5 });
        ed.wheel(m.x, m.y, -100); // Zoom in at the cursor
        expect(ed.view.scale).toBeGreaterThan(1);
        expect(ed.boxDrag?.startWorld).toEqual({ x: -5, y: 5 });
        // Release where the drawing point (30, -5) is now: only the first line is inside.
        const e = ed.view.toScreen({ x: 30, y: -5 });
        ed.pointerMove(e.x, e.y);
        ed.pointerUp(e.x, e.y, 0, NO);
        expect(ed.selection.size).toBe(1);
    });

    it('a press zoomed before the drag starts keeps its drawing point too', () => {
        const a = scr(-5, 5);
        ed.pointerMove(a.x, a.y);
        ed.pointerDown(a.x, a.y, 0, NO);
        ed.wheel(a.x + 200, a.y + 100, -100);
        const m = scr(40, -10);
        ed.pointerMove(m.x, m.y);
        expect(ed.boxDrag?.startWorld.x).toBeCloseTo(-5, 9);
        expect(ed.boxDrag?.startWorld.y).toBeCloseTo(5, 9);
        ed.pointerUp(m.x, m.y, 0, NO);
    });
});

describe('selection box clicks', () => {
    it('a click on empty space inside the box toggles scale / rotate; on another entity it selects that', () => {
        cmd('li', '0,0', '10,0', '', '');
        cmd('li', '100,50', '110,50', '', '');
        cmd('li', '50,20', '60,20', '', '');
        const [l1, l2, l3] = [...ed.drawing.entities()].map((e) => e.id);
        ed.setSelection([l1 ?? 0, l2 ?? 0]);
        expect(ed.boxMode).toBe('scale');
        click(30, 40); // Empty space inside the box
        expect(ed.boxMode).toBe('rotate');
        expect(ed.selection.size).toBe(2);
        click(30, 40);
        expect(ed.boxMode).toBe('scale');
        click(55, 20); // Another entity inside the box
        expect([...ed.selection]).toEqual([l3]);
        click(300, 300); // Outside: clears
        expect(ed.selection.size).toBe(0);
    });
});

describe('measure only', () => {
    it('a measure-only dimension becomes driving again with its unchanged value', () => {
        cmd('li', '0,0', '50,0', '', '');
        const e = [...ed.drawing.entities()][0];
        if (e?.type !== 'line') throw new Error('no line');
        const c = ed.drawing.transact('Dim', (tx) => tx.addConstraint({ type: 'dist', a: e.p1, b: e.p2, expr: '50', label: [0, 5],
            driving: true }));
        expect(ed.setDimExpr(c, '', true)).toBe(true);
        expect(ed.drawing.constraint(c)).toMatchObject({ driving: false, expr: '50' });
        expect(ed.setDimExpr(c, '50')).toBe(true);
        expect(ed.drawing.constraint(c)).toMatchObject({ driving: true, expr: '50' });
    });
});

describe('DXF import unit', () => {
    function dxf(): string {
        const d = new Drawing();
        d.transact('L', (tx) => {
            addLine(tx, { x: 0, y: 0 }, { x: 778, y: 0 });
            addLine(tx, { x: 0, y: 0 }, { x: 0, y: 2486 });
        });
        // A header that says centimetres (QCAD wrote this for a drawing in mm).
        return writeDxf(d).text.replace(/\$INSUNITS(\r?\n\s*70\r?\n)4/, '$INSUNITS$15');
    }

    it('the size of the file in its own units', () => {
        expect(dxfBox(parseDxf(dxf()))).toEqual({ minX: 0, minY: 0, maxX: 778, maxY: 2486 });
    });

    it('the dialog always offers the unit, preset from the header, with the resulting size', async () => {
        const io = new IoCommands(ed, {} as Platform, { newDrawing: () => Promise.resolve(), leavePart: () => undefined });
        const done = io.importDxfText(dxf(), 'valas.dxf');
        await Promise.resolve();
        const spec = currentDialog();
        expect(spec?.text).toContain('valas.dxf says its unit is centimetres');
        const unit = spec?.fields?.find((f) => f.key === 'unit');
        expect(unit?.value).toBe('cm');
        expect(spec?.onChange?.({ unit: 'cm' })).toBe('Size: 778 x 2486 units = 7780 x 24860 mm (7.78 x 24.86 m)');
        expect(spec?.onChange?.({ unit: 'mm' })).toBe('Size: 778 x 2486 units = 778 x 2486 mm');
        answerDialog('ok', undefined, { target: 'current', unit: 'mm' });
        await done;
        expect(lines().map((l) => l.b)).toEqual([{ x: 778, y: 0 }, { x: 0, y: 2486 }]);
    });
});

describe('scale by factors', () => {
    it('separate X and Y factors about the anchor; copy; expressions; errors', async () => {
        cmd('li', '0,0', '100,0', '', '');
        cmd('li', '0,0', '0,50', '', '');
        ed.setSelection([...ed.drawing.entities()].map((e) => e.id));
        ed.barAnchor = 6; // Bottom left
        expect(ed.scaleBy('1/10', '2', { x: 0, y: 0 }, false, false)).toBe(true);
        await ed.pendingTransform;
        expect(lines().map((l) => l.b)).toEqual([{ x: 10, y: 0 }, { x: 0, y: 100 }]);
        expect(ed.scaleBy('2', '', { x: 0, y: 0 }, true, false)).toBe(true); // Copy, same factor in Y
        await ed.pendingTransform;
        expect(lines()).toHaveLength(4);
        near(lines()[2]?.b, { x: 20, y: 0 });
        near(lines()[3]?.b, { x: 0, y: 200 });
        expect(ed.scaleBy('0', '', { x: 0, y: 0 }, false, false)).toBe(false);
        expect(ed.messages.at(-1)?.text).toBe('Scale factors must be greater than zero');
        expect(ed.scaleBy('nope', '', { x: 0, y: 0 }, false, false)).toBe(false);
    });

    it('the dialog: anchor of the selection box, circles kept round on request', async () => {
        cmd('ci', '0,0', '10', '');
        ed.setSelection([...ed.drawing.entities()].map((e) => e.id));
        ed.barAnchor = 4; // Center
        ed.runCommand('scaleby');
        expect(currentDialog()?.title).toBe('Scale by factors');
        answerDialog('ok', undefined, { fx: '2', fy: '3', base: 'anchor', copy: 'move', circles: 'keep' });
        await Promise.resolve();
        await ed.pendingTransform;
        const e = [...ed.drawing.entities()][0];
        expect(e?.type).toBe('circle');
        near(e?.type === 'circle' ? P(ed.drawing, e.c) : undefined, { x: 0, y: 0 });
        ed.runCommand('scaleby');
        answerDialog('ok', undefined, { fx: '2', fy: '1', base: 'pick', copy: 'move', circles: 'ellipse' });
        await Promise.resolve();
        expect(ed.tool?.prompt).toBe('Specify base point');
        cmd('-20,0');
        await ed.pendingTransform;
        expect([...ed.drawing.entities()][0]?.type).toBe('ellipse');
    });
});

describe('cursor per handle mode', () => {
    it('move, scale, skew, rotate and the rotation center', () => {
        cmd('li', '0,0', '100,0', '', '');
        cmd('li', '0,50', '100,50', '', '');
        expect(ed.cursorKind()).toBe('draw');
        ed.setSelection([...ed.drawing.entities()].map((e) => e.id));
        const bv = ed.boxView();
        if (!bv) throw new Error('no box');
        const at = (h: 'nw' | 'n' | 'e' | 'se' | 'center'): void => {
            const p = ed.view.toScreen(handlePos(bv.box, h, bv.center));
            const [ox, oy] = handleOffset(h);
            ed.pointerMove(p.x + ox, p.y + oy);
        };
        at('nw');
        expect(ed.cursorKind()).toBe('scale-nwse');
        at('n');
        expect(ed.cursorKind()).toBe('scale-ns');
        at('e');
        expect(ed.cursorKind()).toBe('scale-ew');
        moveTo(50, 25);
        expect(ed.cursorKind()).toBe('move');
        moveTo(300, 300);
        expect(ed.cursorKind()).toBe('draw');
        click(50, 25); // Inside the box: rotate mode
        at('se');
        expect(ed.cursorKind()).toBe('rotate');
        at('n');
        expect(ed.cursorKind()).toBe('skew-h');
        at('e');
        expect(ed.cursorKind()).toBe('skew-v');
        at('center');
        expect(ed.cursorKind()).toBe('center');
        cmd('li');
        expect(ed.cursorKind()).toBe('draw');
    });
});

describe('groups panel actions', () => {
    it('select a nested group, rename, ungroup one group', () => {
        const d = ed.drawing;
        const ids: Id[] = [];
        d.transact('L', (tx) => {
            for (let i = 0; i < 3; i++) ids.push(addLine(tx, { x: 0, y: 10 * i }, { x: 10, y: 10 * i }));
        });
        const inner = d.transact('G', (tx) => tx.addGroup('Fin', [ids[0] ?? 0, ids[1] ?? 0]));
        const outer = d.transact('G', (tx) => tx.addGroup('Whale', [inner, ids[2] ?? 0]));
        ed.selectGroup(outer);
        expect(ed.selection.size).toBe(3);
        expect(ed.groupSelected(outer)).toBe(true);
        ed.selectGroup(inner); // Inside its parent: the parent is entered
        expect(ed.editGroup).toBe(outer);
        expect([...ed.selection].sort()).toEqual([ids[0], ids[1]].sort());
        expect(ed.groupSelected(inner)).toBe(true);
        expect(ed.groupSelected(outer)).toBe(false);
        expect(ed.renameGroup(inner, '  Tail ')).toBe(true);
        expect(d.group(inner)?.name).toBe('Tail');
        expect(ed.renameGroup(inner, ' ')).toBe(false);
        ed.ungroupOne(outer);
        expect(d.group(outer)).toBeUndefined();
        expect(d.parentGroup(inner)).toBeNull();
        d.undo();
        expect(d.group(outer)?.members).toEqual([inner, ids[2]]);
    });
});

describe('on-canvas value boxes', () => {
    it('line: no boxes for the first point; length and angle lock the end; Enter places it', () => {
        cmd('li');
        moveTo(5, 5);
        expect(ed.drawInputs()).toEqual([]);
        click(0, 0);
        moveTo(30, 40);
        const f = ed.drawInputs();
        expect(f.map((x) => x.key)).toEqual(['length', 'angle']);
        expect(f[0]?.value).toBeCloseTo(50, 9);
        expect(f[1]?.value).toBeCloseTo(Math.atan2(40, 30), 9);
        expect(ed.setInput('length', '100')).toBe(true);
        near(ed.snapped?.p, { x: 60, y: 80 }); // Length locked, direction from the cursor
        expect(ed.setInput('angle', '90')).toBe(true);
        near(ed.snapped?.p, { x: 0, y: 100 });
        ed.inputEnter();
        near(lines()[0]?.b, { x: 0, y: 100 });
        expect(ed.inputTexts.size).toBe(0); // The next step starts empty
        // A locked angle alone: the cursor is projected onto that direction.
        moveTo(30, 140);
        ed.setInput('angle', '0');
        near(ed.snapped?.p, { x: 30, y: 100 });
        click(30, 140); // A click also takes the locked value
        near(lines()[1]?.b, { x: 30, y: 100 });
    });

    it('the angle relative to the previous segment, toggled; expressions; Esc clears', () => {
        cmd('li', '0,0', '10,0');
        moveTo(20, 10);
        ed.toggleAngleRef();
        expect(ed.drawInputs()[1]?.label).toBe('Angle to previous');
        ed.setInput('length', '2*5');
        ed.setInput('angle', '90');
        ed.inputEnter();
        near(lines()[1]?.b, { x: 10, y: 10 });
        moveTo(0, 30);
        ed.setInput('angle', '90'); // Relative to the segment going up: points left
        ed.setInput('length', '10');
        near(ed.snapped?.p, { x: 0, y: 10 });
        ed.escape(); // First Esc: the typed values go
        expect(ed.inputTexts.size).toBe(0);
        expect(ed.tool?.id).toBe('li');
        ed.toggleAngleRef();
        expect(ed.drawInputs()[1]?.label).toBe('Angle');
    });

    it('a whole point can be typed in one box; other text is refused and stays (Phase 16)', () => {
        cmd('py', '0,0');
        moveTo(10, 10);
        expect(ed.setInput('length', '50,0')).toBe(false);
        ed.inputEnter();
        moveTo(50, 30);
        ed.setInput('length', '30');
        ed.setInput('angle', '90');
        ed.inputEnter();
        moveTo(0, 30);
        ed.setInput('length', 'c');
        ed.inputEnter();
        expect(ed.inputTexts.get('length')).toBe('c');
        expect(ed.messages.at(-1)).toMatchObject({ level: 'error' });
        ed.escape();
        const s = ed.view.toScreen({ x: 0, y: 0 }); // Closed at its first point
        ed.pointerMove(s.x, s.y, NO);
        ed.pointerDown(s.x, s.y, 0, NO);
        ed.pointerUp(s.x, s.y, 0, NO);
        const e = [...ed.drawing.entities()][0];
        expect(e?.type === 'polyline' && e.closed).toBe(true);
        expect(e?.type === 'polyline' ? e.v.map((v) => xy(P(ed.drawing, v))) : []).toEqual([
            { x: 0, y: 0 }, { x: 50, y: 0 }, { x: 50, y: 30 }]);
    });

    it('circle radius or diameter (the box typed last wins); arc radius, start and end angle', () => {
        cmd('ci', '0,0');
        moveTo(10, 0);
        expect(ed.drawInputs().map((f) => f.key)).toEqual(['radius', 'diameter']);
        ed.setInput('radius', '5');
        ed.setInput('diameter', '30');
        ed.inputEnter();
        const c = [...ed.drawing.entities()][0];
        expect(c?.type === 'circle' && c.r).toBeCloseTo(15, 9);
        ed.escape();
        cmd('ar', '0,0');
        moveTo(10, 10);
        ed.setInput('radius', '20');
        ed.setInput('start', '0');
        ed.inputEnter();
        expect(ed.drawInputs().map((f) => f.key)).toEqual(['end']);
        ed.setInput('end', '90');
        ed.inputEnter();
        const a = [...ed.drawing.entities()][1];
        expect(a?.type).toBe('arc');
        if (a?.type === 'arc') {
            near(P(ed.drawing, a.c), { x: 0, y: 0 });
            near(P(ed.drawing, a.s), { x: 20, y: 0 });
            near(P(ed.drawing, a.e), { x: 0, y: 20 });
        }
    });

    it('rectangle width and height (towards the cursor); polygon radius and angle', () => {
        cmd('re', '10,10');
        moveTo(0, 0); // Down and left of the first corner
        expect(ed.drawInputs().map((f) => f.key)).toEqual(['w', 'h']);
        ed.setInput('w', '40');
        ed.setInput('h', '20');
        near(ed.snapped?.p, { x: -30, y: -10 });
        ed.inputEnter();
        const polys = (): number => [...ed.drawing.entities()].filter((x) => x.type === 'polyline').length;
        expect(polys()).toBe(1);
        const r = [...ed.drawing.entities()].find((x) => x.type === 'polyline');
        const xs = r?.type === 'polyline' ? r.v.map((v) => P(ed.drawing, v)) : [];
        expect(Math.min(...xs.map((q) => q.x))).toBeCloseTo(-30, 9);
        expect(Math.min(...xs.map((q) => q.y))).toBeCloseTo(-10, 9);
        ed.escape();
        cmd('pg1', '0,0');
        moveTo(5, 5);
        ed.setInput('radius', '10');
        ed.setInput('angle', '90');
        near(ed.snapped?.p, { x: 0, y: 10 });
        ed.inputEnter();
        expect(polys()).toBe(2);
    });
});
