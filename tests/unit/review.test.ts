// Phase 1 review fixes (owner feedback 2026-12-11).

import { beforeEach, describe, expect, it } from 'vitest';
import { Editor, type Mods } from '../../src/app/editor';
import { keepLayout, LAYOUT_KEY, loadLayout, type KeyValueStore } from '../../src/app/layoutStore';
import type { Pt } from '../../src/core/types';

const NO: Mods = { shift: false, ctrl: false, alt: false };
let ed: Editor;

beforeEach(() => {
    ed = new Editor();
    ed.view.setSize(1000, 800);
    ed.view.scale = 1;
    ed.view.cx = 0;
    ed.view.cy = 0;
});

const scr = (x: number, y: number): Pt => ed.view.toScreen({ x, y });
function click(x: number, y: number, button = 0, mods: Mods = NO): void {
    const s = scr(x, y);
    ed.pointerMove(s.x, s.y);
    ed.pointerDown(s.x, s.y, button, mods);
    ed.pointerUp(s.x, s.y, button, mods);
}
const cmd = (...lines: string[]): void => { for (const l of lines) ed.submit(l); };

describe('relative zero', () => {
    it('moves to each point placed by a tool (first point = @0,0)', () => {
        cmd('li', '10,20');
        expect(ed.relZero).toEqual({ x: 10, y: 20 });
        cmd('@5,0');
        expect(ed.relZero).toEqual({ x: 15, y: 20 });
    });

    it('a click in select mode moves it, with auto snap', () => {
        cmd('li', '0,0', '100,0', '', '');
        click(37, 60); // Empty space: grid snap (10 mm grid at 1 px/mm)
        expect(ed.relZero).toEqual({ x: 40, y: 60 });
        click(98, 3); // Near the end point
        expect(ed.relZero).toEqual({ x: 100, y: 0 });
    });
});

describe('double click selects connected entities', () => {
    it('follows coinciding end points, not unconnected geometry', () => {
        cmd('li', '0,0', '40,0', '40,30', '0,30', '0,0', '', ''); // Four connected lines
        cmd('li', '100,0', '150,0', '', '');
        const ids = [...ed.drawing.entityIds()];
        const s = scr(20, 0);
        ed.doubleClick(s.x, s.y, NO);
        expect(ed.selection.size).toBe(4);
        expect(ed.selection.has(ids[4] ?? -1)).toBe(false);
        // Shift adds; Select connected (TC) extends a single selection.
        ed.selection = new Set([ids[4] ?? -1]);
        cmd('tc');
        expect(ed.selection.size).toBe(1);
        const t = scr(20, 30);
        ed.doubleClick(t.x, t.y, { ...NO, shift: true });
        expect(ed.selection.size).toBe(5);
    });
});

describe('context menu', () => {
    it('right click with no tool opens it; items depend on the selection', () => {
        cmd('ci', '0,0', '10');
        ed.escape();
        click(200, 200, 2);
        expect(ed.contextMenu).not.toBeNull();
        let labels = ed.contextItems().map((i) => i.label);
        expect(labels).not.toContain('Delete');
        expect(labels).toContain('Line');
        ed.closeContextMenu();
        click(10, 0, 2); // On the circle: selects it, menu has selection actions
        expect(ed.selection.size).toBe(1);
        labels = ed.contextItems().map((i) => i.label);
        expect(labels).toContain('Delete');
        expect(labels).toContain('Radius'); // Constraint items for a circle (Phase 2)
        expect(ed.contextItems().find((i) => i.label === 'Paste')?.enabled).toBe(false);
    });

    it('right click inside a tool finishes like Enter', () => {
        cmd('li', '0,0', '10,0');
        click(50, 50, 2);
        expect(ed.contextMenu).toBeNull();
        expect(ed.tool?.id).toBe('li');
        expect(ed.tool?.base()).toBeNull(); // Chain ended, back to first point
    });
});

describe('selection info', () => {
    it('total length of lines, arcs and circles; angle between two lines', () => {
        cmd('li', '0,0', '30,40', '', '');
        cmd('li', '0,0', '10,0', '', '');
        cmd('ci', '100,100', '1');
        ed.escape();
        cmd('ar', '0,0', '10,0', '90');
        ed.escape();
        const ids = [...ed.drawing.entityIds()];
        ed.selection = new Set([ids[0] ?? -1, ids[1] ?? -1]);
        let i = ed.selectionInfo();
        expect(i.count).toBe(2);
        expect(i.length).toBeCloseTo(60, 12);
        expect((i.angle ?? 0) * 180 / Math.PI).toBeCloseTo(53.1301, 3);
        ed.selection = new Set(ids);
        i = ed.selectionInfo();
        expect(i.length).toBeCloseTo(60 + 2 * Math.PI + 5 * Math.PI, 12);
        expect(i.angle).toBeNull();
    });
});

describe('decimals and dock panels', () => {
    it('precision is a drawing setting, 0..8, undoable', () => {
        expect(ed.setPrecision(5)).toBe(true);
        expect(ed.drawing.settings.precision).toBe(5);
        expect(ed.setPrecision(9)).toBe(false);
        expect(ed.setPrecision(1.5)).toBe(false);
        ed.drawing.undo();
        expect(ed.drawing.settings.precision).toBe(3);
    });

    it('panels reorder, collapse, and the layout is remembered', () => {
        expect(ed.panelOrder).toEqual(['layers', 'groups', 'props', 'constraints', 'params']);
        ed.movePanel('constraints', 'layers');
        expect(ed.panelOrder).toEqual(['constraints', 'layers', 'groups', 'props', 'params']);
        ed.movePanel('constraints', null);
        expect(ed.panelOrder).toEqual(['layers', 'groups', 'props', 'params', 'constraints']);
        const mem = new Map<string, string>();
        const store: KeyValueStore = { getItem: (k) => mem.get(k) ?? null, setItem: (k, v) => { mem.set(k, v); } };
        keepLayout(ed, store);
        ed.movePanel('constraints', 'layers');
        ed.togglePanelCollapsed('props');
        ed.docks.layers = false;
        ed.rightDockMin = true;
        ed.changed();
        const ed2 = new Editor();
        loadLayout(ed2, store);
        expect(ed2.panelOrder).toEqual(['constraints', 'layers', 'groups', 'props', 'params']);
        expect([...ed2.panelCollapsed]).toEqual(['props']);
        expect(ed2.docks.layers).toBe(false);
        expect(ed2.rightDockMin).toBe(true);
        expect(ed2.solve.auto.hv).toBe(true);
        ed.solve.auto.hv = false;
        ed.showGlyphs = false;
        ed.changed();
        const ed2b = new Editor();
        loadLayout(ed2b, store);
        expect(ed2b.solve.auto.hv).toBe(false);
        expect(ed2b.showGlyphs).toBe(false);
        expect(ed2b.nudgeSetting).toBe(0);
        ed.setNudgeStep(100); // Application preference (owner, 2026-12-12)
        ed.changed();
        const ed2c = new Editor();
        loadLayout(ed2c, store);
        expect(ed2c.nudgeSetting).toBe(100);
        mem.set(LAYOUT_KEY, '{broken');
        const ed3 = new Editor();
        loadLayout(ed3, store);
        expect(ed3.panelOrder).toEqual(['layers', 'groups', 'props', 'constraints', 'params']);
        // A layout saved before Phase 2 (two panels) gets the new panels at the end.
        mem.set(LAYOUT_KEY, JSON.stringify({ order: ['props', 'layers'] }));
        const ed4 = new Editor();
        loadLayout(ed4, store);
        expect(ed4.panelOrder).toEqual(['props', 'layers', 'groups', 'constraints', 'params']);
        // A layout saved before Phase 11 gets the Groups panel at the end, shown.
        mem.set(LAYOUT_KEY, JSON.stringify({ order: ['params', 'layers', 'props', 'constraints'],
            docks: { layers: true, props: true, constraints: true, params: true, cmdline: true, status: true } }));
        const ed5 = new Editor();
        loadLayout(ed5, store);
        expect(ed5.panelOrder).toEqual(['params', 'layers', 'props', 'constraints', 'groups']);
        expect(ed5.docks.groups).toBe(true);
    });
});

describe('selected entity nodes', () => {
    it('nodes of selected entities are hit-tested', () => {
        cmd('li', '0,0', '100,0', '', '');
        expect(ed.nodeAt({ x: 1, y: 1 })).toBeNull(); // Not selected
        cmd('ta');
        expect(ed.nodeAt({ x: 1, y: 1 })?.p).toEqual({ x: 0, y: 0 });
        expect(ed.nodeAt({ x: 50, y: 0 })).toBeNull();
    });
});

describe('context menu closing', () => {
    it('Esc and a canvas press close it without other effects', () => {
        cmd('ci', '0,0', '10');
        ed.escape();
        cmd('ta');
        click(200, 200, 2);
        expect(ed.contextMenu).not.toBeNull();
        ed.escape();
        expect(ed.contextMenu).toBeNull();
        expect(ed.selection.size).toBe(1); // First Esc only closed the menu
        click(200, 200, 2);
        click(300, 300); // Left press closes; the click does not clear the selection
        expect(ed.contextMenu).toBeNull();
        expect(ed.selection.size).toBe(1);
    });
});
