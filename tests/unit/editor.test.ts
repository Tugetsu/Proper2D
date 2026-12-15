import { beforeEach, describe, expect, it } from 'vitest';
import { Editor, type Mods } from '../../src/app/editor';
import { arcGeom, P } from '../../src/core/entities';
import type { ArcEnt, CircleEnt, Entity, LineEnt, Pt } from '../../src/core/types';

const NO: Mods = { shift: false, ctrl: false, alt: false };
let ed: Editor;

// View: 1000 x 800 px, 1 px per mm, world origin at screen center.
beforeEach(() => {
    ed = new Editor();
    ed.view.setSize(1000, 800);
    ed.view.scale = 1;
    ed.view.cx = 0;
    ed.view.cy = 0;
});

const scr = (x: number, y: number): Pt => ed.view.toScreen({ x, y });
function moveTo(x: number, y: number): void {
    const s = scr(x, y);
    ed.pointerMove(s.x, s.y);
}
function click(x: number, y: number, mods: Mods = NO): void {
    const s = scr(x, y);
    ed.pointerMove(s.x, s.y);
    ed.pointerDown(s.x, s.y, 0, mods);
    ed.pointerUp(s.x, s.y, 0, mods);
}
function drag(x1: number, y1: number, x2: number, y2: number, mods: Mods = NO): void {
    const a = scr(x1, y1), b = scr(x2, y2);
    ed.pointerMove(a.x, a.y);
    ed.pointerDown(a.x, a.y, 0, mods);
    ed.pointerMove((a.x + b.x) / 2, (a.y + b.y) / 2);
    ed.pointerMove(b.x, b.y);
    ed.pointerUp(b.x, b.y, 0, mods);
}
const cmd = (...lines: string[]): void => { for (const l of lines) ed.submit(l); };
const ents = (): Readonly<Entity>[] => [...ed.drawing.entities()];
const last = (): Entity => { const e = ents().at(-1); if (!e) throw new Error('no entity'); return e; };
const lineEnds = (l: LineEnt): [Pt, Pt] => [P(ed.drawing, l.p1), P(ed.drawing, l.p2)];
const close = (a: Pt, b: Pt): void => {
    expect(a.x).toBeCloseTo(b.x, 9);
    expect(a.y).toBeCloseTo(b.y, 9);
};
const errors = (): string[] => ed.messages.filter((m) => m.level === 'error').map((m) => m.text);

describe('draw tools via command line', () => {
    it('LI chains lines with absolute, relative and polar input; Enter ends the chain', () => {
        cmd('li', '0,0', '100,0', '@0,50', '@50<180', '');
        expect(ents()).toHaveLength(3);
        const [l1, l2, l3] = ents() as LineEnt[];
        if (!l1 || !l2 || !l3) throw new Error('missing');
        close(lineEnds(l1)[1], { x: 100, y: 0 });
        close(lineEnds(l2)[1], { x: 100, y: 50 });
        close(lineEnds(l3)[1], { x: 50, y: 50 });
        expect(ed.tool?.id).toBe('li'); // Enter ends the chain, tool stays
        cmd('');
        expect(ed.tool).toBeNull(); // Second Enter leaves the tool
    });

    it('LI plain number = length along the cursor direction', () => {
        cmd('li', '0,0');
        moveTo(30, 30);
        cmd('20');
        close(lineEnds((last() as LineEnt))[1], { x: 20 / Math.SQRT2, y: 20 / Math.SQRT2 });
    });

    it('LI with mouse clicks; a chain shares its corner point (auto coincident, Phase 2)', () => {
        ed.setSnapMode('free');
        cmd('li');
        click(0, 0);
        click(40, 0);
        click(40, 40);
        expect(ents()).toHaveLength(2);
        const [a, b] = ents() as LineEnt[];
        expect(a?.p2).toBe(b?.p1);
        ed.solve.auto.coincident = false;
        click(80, 40);
        const c = ents()[2] as LineEnt;
        expect(c.p1).not.toBe(b?.p2);
    });

    it('LH, LV, LA place a line of given length/angle by its snap point', () => {
        cmd('lh', 'l=30', 'ref=middle', '0,0');
        const [a, b] = lineEnds(last() as LineEnt);
        close(a, { x: -15, y: 0 });
        close(b, { x: 15, y: 0 });
        cmd('lv', 'l=10', '5,5');
        close(lineEnds(last() as LineEnt)[1], { x: 5, y: 15 });
        cmd('la', 'a=30', 'l=2*5', '0,0');
        close(lineEnds(last() as LineEnt)[1], { x: 10 * Math.cos(Math.PI / 6), y: 5 });
    });

    it('RE makes one closed polyline of 4 corners (owner decision 2026-12-12)', () => {
        cmd('re', '0,0', '40,30');
        expect(ents()).toHaveLength(1);
        const e = ents()[0];
        expect(e?.type === 'polyline' && e.closed && e.v.length === 4).toBe(true);
    });

    it('PO places points', () => {
        cmd('po', '1,2', '3,4');
        expect(ents().map((e) => e.type)).toEqual(['point', 'point']);
    });

    it('CI, CR, CA, C2, C3 circles', () => {
        cmd('ci', '0,0', '5');
        expect((last() as CircleEnt).r).toBe(5);
        cmd('ci', '0,0', '3,4');
        expect((last() as CircleEnt).r).toBeCloseTo(5, 12);
        cmd('cr', 'r=7', '10,10');
        expect((last() as CircleEnt).r).toBe(7);
        cmd('ca', 'd=20', '0,0');
        expect((last() as CircleEnt).r).toBe(10);
        cmd('c2', '0,0', '10,0');
        close(P(ed.drawing, (last() as CircleEnt).c), { x: 5, y: 0 });
        cmd('c3', '10,0', '0,10', '-10,0');
        expect((last() as CircleEnt).r).toBeCloseTo(10, 12);
        cmd('ci', '0,0', '0');
        expect(errors().at(-1)).toContain('Radius must be greater than zero');
    });

    it('AR center, start point, end angle; CW option reverses', () => {
        cmd('ar', '0,0', '10,0', '90');
        let a = (last() as ArcEnt);
        let g = arcGeom(P(ed.drawing, a.c), P(ed.drawing, a.s), P(ed.drawing, a.e));
        expect(g.r).toBeCloseTo(10, 12);
        expect(g.sweep).toBeCloseTo(Math.PI / 2, 12);
        cmd('ar', 'dir=cw', '0,0', '10,0', '0,10');
        a = (last() as ArcEnt);
        g = arcGeom(P(ed.drawing, a.c), P(ed.drawing, a.s), P(ed.drawing, a.e));
        expect(g.sweep).toBeCloseTo(1.5 * Math.PI, 12); // CW from 0 to 90 = CCW 90 -> 0
    });

    it('A3 arc through three points', () => {
        cmd('a3', '10,0', '0,10', '-10,0');
        const a = (last() as ArcEnt);
        const g = arcGeom(P(ed.drawing, a.c), P(ed.drawing, a.s), P(ed.drawing, a.e));
        expect(g.sweep).toBeCloseTo(Math.PI, 12);
        close(g.c, { x: 0, y: 0 });
    });

    it('Esc steps back, then leaves the tool, then clears the selection', () => {
        cmd('c3', '10,0', '0,10');
        ed.escape();
        expect(ed.tool?.id).toBe('c3');
        ed.escape();
        ed.escape();
        expect(ed.tool).toBeNull();
    });

    it('unknown commands and bad input are reported', () => {
        cmd('qq');
        expect(errors().at(-1)).toBe('Unknown command "qq"');
        cmd('li', '1,2,3');
        expect(errors().at(-1)).toContain('Too many values');
        cmd('w = 5 +');
        expect(errors().at(-1)).toContain('Parameter w');
    });

    it('command line history keeps the input lines', () => {
        cmd('li', '0,0', '10,0');
        expect(ed.messages.filter((m) => m.level === 'input').map((m) => m.text)).toEqual(['li', '0,0', '10,0']);
    });
});

// Since Phase 14 the canvas letters drive the key tree (owner 2026-12-14); the codes are
// typed in the command line.
describe('keys typed on the canvas (key tree)', () => {
    it('D L L starts the line tool; D C 2 with a digit works; other text goes to the command line', () => {
        for (const k of 'dll') expect(ed.typeOnCanvas(k)).toBeNull();
        expect(ed.tool?.id).toBe('li');
        ed.escape();
        for (const k of 'dc2') expect(ed.typeOnCanvas(k)).toBeNull();
        expect(ed.tool?.id).toBe('c2');
        ed.escape();
        expect(ed.typeOnCanvas('w')).toBe('w'); // Not a top-level key
        expect(ed.typeOnCanvas('5')).toBe('5');
        expect(ed.typeOnCanvas('l')).toBeNull(); // L: Layer group
        expect(ed.keyPanel()?.title).toBe('Layer');
        ed.escape();
        cmd('li');
        expect(ed.tool?.id).toBe('li');
        ed.escape();
    });
});

describe('snaps', () => {
    beforeEach(() => {
        cmd('li', '0,0', '100,0', '', '');
        cmd('li', '50,-50', '50,50', '', '');
        cmd('li', '0,100', '40,100', '', '');
        cmd('ci', '200,0', '20');
        ed.escape();
    });
    const snapAt = (x: number, y: number): { x: number; y: number; type: string } => {
        moveTo(x, y);
        const s = ed.snapped;
        if (!s) throw new Error('no snap');
        return { x: s.p.x, y: s.p.y, type: s.type };
    };

    it('auto snap priority: end, intersection, middle, center, on entity, grid', () => {
        cmd('li');
        expect(snapAt(2, 3)).toMatchObject({ x: 0, y: 0, type: 'end' });
        expect(snapAt(52, 2)).toMatchObject({ x: 50, y: 0, type: 'intersection' });
        expect(snapAt(21, 101)).toMatchObject({ x: 20, y: 100, type: 'middle' });
        expect(snapAt(203, 2)).toMatchObject({ x: 200, y: 0, type: 'center' });
        expect(snapAt(75, 3)).toMatchObject({ x: 75, y: 0, type: 'on' });
        const g = snapAt(-63, 43);
        expect(g.type).toBe('grid');
    });

    it('exclusive modes: end, middle, center, on entity, grid, free', () => {
        cmd('li');
        cmd('se');
        expect(snapAt(90, 20)).toMatchObject({ x: 100, y: 0, type: 'end' });
        cmd('sm');
        expect(snapAt(25, 95)).toMatchObject({ x: 20, y: 100, type: 'middle' });
        cmd('sc');
        expect(snapAt(215, 15)).toMatchObject({ x: 200, y: 0, type: 'center' });
        cmd('st');
        expect(snapAt(80, 7)).toMatchObject({ x: 80, y: 0, type: 'on' });
        cmd('sf');
        expect(snapAt(80.5, 7.25)).toMatchObject({ x: 80.5, y: 7.25, type: 'free' });
        cmd('sg');
        const g = snapAt(12.3, 7.9);
        expect(g.type).toBe('grid');
        expect(Number.isInteger(g.x / ed.gridSpacing())).toBe(true);
    });

    it('snap radius setting limits the auto snap distance', () => {
        cmd('li');
        moveTo(6, 0); // 6 px from the end point (0,0) at 1 px/mm
        expect(ed.snapped?.type).toBe('end');
        expect(ed.setSnapRadius(4)).toBe(true);
        moveTo(6, 0);
        expect(ed.snapped?.type).not.toBe('end');
        expect(ed.setSnapRadius(0)).toBe(false);
        expect(ed.snapRadiusPx).toBe(4);
    });

    it('intersection SI', () => {
        cmd('li', 'si');
        expect(snapAt(45, 8)).toMatchObject({ x: 50, y: 0, type: 'intersection' });
    });

    it('perpendicular SU and tangential SB use the last point', () => {
        cmd('li', '20,30', 'su');
        expect(snapAt(25, 5)).toMatchObject({ x: 20, y: 0, type: 'perpendicular' });
        cmd('', '', 'li', '200,40', 'sb');
        const t = snapAt(215, 10);
        expect(t.type).toBe('tangential');
        const dx = t.x - 200, dy = t.y; // Tangent point: radius vector perpendicular to the line from base
        expect(dx * (200 - t.x) + dy * (40 - t.y)).toBeCloseTo(0, 6);
        expect(Math.hypot(dx, dy)).toBeCloseTo(20, 6);
    });

    it('restrictions EH, EV, EO apply relative to the last point', () => {
        cmd('sf', 'li', '10,10', 'eh');
        expect(snapAt(40, 37)).toMatchObject({ x: 40, y: 10 });
        cmd('ev');
        expect(snapAt(40, 37)).toMatchObject({ x: 10, y: 37 });
        cmd('eo');
        expect(snapAt(40, 17)).toMatchObject({ x: 40, y: 10 });
        expect(snapAt(15, 50)).toMatchObject({ x: 10, y: 50 });
        cmd('en');
        expect(snapAt(15, 50)).toMatchObject({ x: 15, y: 50 });
    });

    it('relative zero RZ is used by @ input', () => {
        cmd('rz', '100,100', 'li', '@1,1');
        cmd('@10,0');
        const l = (last() as LineEnt);
        close(lineEnds(l)[0], { x: 101, y: 101 });
    });
});

describe('selection', () => {
    beforeEach(() => {
        cmd('li', '0,0', '100,0', '', '');
        cmd('li', '0,50', '100,50', '', '');
        cmd('ci', '300,0', '10');
        ed.escape();
    });
    const ids = (): number[] => [...ed.drawing.entityIds()];

    it('click replaces, Shift adds or removes, Ctrl is a plain click (Phase 15), empty click clears', () => {
        const [a, b] = ids();
        click(50, 2);
        expect([...ed.selection]).toEqual([a]);
        click(50, 48, { ...NO, shift: true });
        expect([...ed.selection]).toEqual([a, b]);
        click(50, 1, { ...NO, shift: true });
        expect([...ed.selection]).toEqual([b]);
        click(50, 1, { ...NO, ctrl: true });
        expect([...ed.selection]).toEqual([a]);
        click(50, 25);
        expect(ed.selection.size).toBe(0);
    });

    it('window (left to right) needs full inside; crossing (right to left) touches', () => {
        const [a, b] = ids();
        drag(-10, -10, 110, 30); // Window: only the bottom line is fully inside
        expect([...ed.selection]).toEqual([a]);
        drag(60, 60, 40, 40); // Crossing: touches the top line
        expect([...ed.selection]).toEqual([b]);
        drag(60, -10, 40, 10, { ...NO, shift: true }); // Shift adds
        expect(new Set(ed.selection)).toEqual(new Set([a, b]));
    });

    it('Esc, select all, deselect, invert', () => {
        cmd('ta');
        expect(ed.selection.size).toBe(3);
        ed.escape();
        expect(ed.selection.size).toBe(0);
        click(50, 0);
        cmd('ti');
        expect(ed.selection.size).toBe(2);
        cmd('tn');
        expect(ed.selection.size).toBe(0);
    });

    it('TR selects a rectangular area (window)', () => {
        cmd('tr', '-10,-10', '110,60');
        expect(ed.selection.size).toBe(2);
    });

    it('locked entities and locked / hidden / frozen layers are not selectable', () => {
        const [a, b, c] = ids();
        if (a === undefined || b === undefined || c === undefined) throw new Error('missing');
        ed.drawing.transact('lock', (tx) => { tx.updateEntity(a, { locked: true }); });
        const l = ed.addLayer('hidden');
        ed.drawing.transact('mv', (tx) => { tx.updateEntity(b, { layer: l }); });
        ed.updateLayer(l, { visible: false });
        cmd('ta');
        expect([...ed.selection]).toEqual([c]);
        ed.updateLayer(l, { visible: true, locked: true });
        cmd('ta');
        expect([...ed.selection]).toEqual([c]);
        ed.updateLayer(l, { locked: false, frozen: true });
        cmd('ta');
        expect([...ed.selection]).toEqual([c]);
    });

    it('delete and undo', () => {
        cmd('ta', 'er');
        expect(ed.drawing.entityCount).toBe(0);
        cmd('oo');
        expect(ed.drawing.entityCount).toBe(3);
        cmd('uu');
        expect(ed.drawing.entityCount).toBe(0);
    });
});

describe('internal clipboard', () => {
    it('copy asks for a reference point, paste places by it, repeats until Esc', () => {
        cmd('li', '0,0', '10,0', '', '');
        cmd('ta', 'cp');
        expect(ed.tool?.id).toBe('cp');
        cmd('0,0');
        expect(ed.tool).toBeNull();
        cmd('ps', '100,100', '200,0');
        ed.escape();
        expect(ed.drawing.entityCount).toBe(3);
        const ls = ents() as LineEnt[];
        close(lineEnds(ls[1] as LineEnt)[0], { x: 100, y: 100 });
        close(lineEnds(ls[2] as LineEnt)[1], { x: 210, y: 0 });
        expect(ls[1]?.p1).not.toBe(ls[0]?.p1);
    });

    it('cut removes the selection; paste with empty clipboard is reported', () => {
        cmd('ps');
        expect(errors().at(-1)).toBe('Clipboard is empty');
        cmd('ci', '5,5', '2');
        ed.escape();
        cmd('ta');
        ed.copy(true);
        cmd('5,5');
        expect(ed.drawing.entityCount).toBe(0);
        cmd('ps', '0,0');
        close(P(ed.drawing, (last() as CircleEnt).c), { x: 0, y: 0 });
    });

    it('copy with nothing selected is reported', () => {
        cmd('cp');
        expect(errors().at(-1)).toBe('Nothing selected');
    });
});

describe('view', () => {
    it('wheel zooms at the cursor (point under cursor stays)', () => {
        const s = scr(123, -45);
        ed.wheel(s.x, s.y, -100);
        const w = ed.view.toWorld(s);
        expect(w.x).toBeCloseTo(123, 9);
        expect(w.y).toBeCloseTo(-45, 9);
        expect(ed.view.scale).toBeGreaterThan(1);
    });

    it('zoom extents, previous view, zoom window, zoom selection', () => {
        cmd('li', '1000,1000', '1100,1050', '', '');
        cmd('za');
        const vb = ed.view.visibleBox();
        expect(vb.minX).toBeLessThanOrEqual(1000);
        expect(vb.maxX).toBeGreaterThanOrEqual(1100);
        cmd('zv');
        expect(ed.view.scale).toBe(1);
        cmd('zw', '0,0', '10,10');
        expect(ed.view.scale).toBeCloseTo(80, 9); // 800 px / 10 mm
        cmd('ta', 'zs');
        expect(ed.view.cx).toBeCloseTo(1050, 9);
    });

    it('middle drag pans', () => {
        ed.pointerDown(500, 400, 1, NO);
        ed.pointerMove(600, 400);
        ed.pointerUp(600, 400, 1, NO);
        expect(ed.view.cx).toBeCloseTo(-100, 9);
    });
});

describe('cursor readout', () => {
    it('shows line, circle and arc measures on hover, and tool values while drawing', () => {
        cmd('li', '0,0', '30,40', '', '');
        moveTo(15, 20);
        expect(ed.readoutLines()).toEqual(['Length: 50', 'Angle: 53.13\u00B0']);
        cmd('ci', '200,0', '10');
        ed.escape();
        moveTo(210, 0);
        expect(ed.readoutLines()).toEqual(['Radius: 10', 'Diameter: 20', 'Circumference: 62.832']);
        cmd('ar', '0,100', '10,100', '90');
        ed.escape();
        moveTo(10 * Math.SQRT1_2, 100 + 10 * Math.SQRT1_2);
        expect(ed.readoutLines()).toEqual(['Radius: 10', 'Diameter: 20', 'Sweep: 90\u00B0', 'Arc length: 15.708']);
        cmd('sf', 'li', '0,0');
        moveTo(0, 10);
        // Since Phase 11 the on-canvas value boxes show the tool values instead.
        expect(ed.readoutLines()).toEqual([]);
        expect(ed.drawInputs().map((f) => [f.key, f.value])).toEqual([['length', 10], ['angle', Math.PI / 2]]);
        ed.readoutOn = false;
        expect(ed.readoutLines()).toEqual([]);
    });
});
