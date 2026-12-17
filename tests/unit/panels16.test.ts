// Phase 16: names of what is selected, areas and lengths of outlines, the Measure tool, the
// yellow cross, layers, the axes preference and the fonts of the computer.

import { readFileSync } from 'node:fs';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { Actions } from '../../src/app/actions';
import { Autosaver, MemoryStore } from '../../src/app/autosave';
import { Editor, type Mods } from '../../src/app/editor';
import { layerDialog } from '../../src/app/layerDialog';
import { getProperties } from '../../src/app/properties';
import { fontList, getFont, knownFont, loadFontFile, onFontChosen, registerFont, setKnownFonts } from '../../src/core/fonts';
import { outlineArea, totalLength } from '../../src/core/outline';
import type { Id } from '../../src/core/types';
import { answerDialog, currentDialog } from '../../src/ui/dialog';
import { FakeDesktop } from './fakeDesktop';

const NO: Mods = { shift: false, ctrl: false, alt: false };
let ed: Editor;
beforeEach(() => {
    ed = new Editor();
    ed.view.setSize(1000, 800);
    ed.view.scale = 2;
    ed.view.cx = ed.view.cy = 0;
    ed.solve.auto = { coincident: false, on: false, mid: false, hv: false };
});
const cmd = (...l: string[]): void => { for (const x of l) ed.submit(x); };
function move(x: number, y: number): void {
    const s = ed.view.toScreen({ x, y });
    ed.pointerMove(s.x, s.y, NO);
}
function click(x: number, y: number): void {
    const s = ed.view.toScreen({ x, y });
    move(x, y);
    ed.pointerDown(s.x, s.y, 0, NO);
    ed.pointerUp(s.x, s.y, 0, NO);
}
const all = (): Id[] => [...ed.drawing.entities()].map((e) => e.id);
const last = (): string => ed.messages.at(-1)?.text ?? '';

describe('names of the selection', () => {
    it('one object by type and number, several by kinds, a constraint with its objects', () => {
        cmd('li', '0,0', '50,0', '', '', 'li', '0,10', '50,10', '', '', 'ci', '100,0', '10');
        ed.escape();
        const [a = 0, b = 0, c = 0] = all();
        ed.setSelection([a]);
        expect(ed.selectionInfo().name).toBe('Line ' + a);
        ed.setSelection([a, b, c]);
        expect(ed.selectionInfo().name).toBe('2 lines, 1 circle');
        const k = ed.drawing.transact('p', (tx) => tx.addConstraint({ type: 'par', l1: a, l2: b }));
        ed.setSelection([]);
        ed.selectedConstraints = new Set([k]);
        expect(ed.selectionInfo()).toMatchObject({ count: 0, name: 'Parallel: line ' + a + ', line ' + b, length: null });
    });

    it('the length counts every kind of curve; the area of pieces that close', () => {
        cmd('li', '0,0', '100,0', '', '');
        cmd('ar', '50,0', '100,0', '0,0'); // Half circle on the line
        ed.escape();
        ed.selectAll();
        const i = ed.selectionInfo();
        expect(i.length).toBeCloseTo(100 + Math.PI * 50, 6);
        expect(i.area).toBeCloseTo(Math.PI * 1250, 6);
        const f = getProperties(ed.drawing, ed.selection);
        expect(f.find((x) => x.key === 'sumarea')?.value).toBe('3926.991');
        cmd('ci', '300,0', '20');
        ed.escape();
        ed.selectAll();
        expect(ed.selectionInfo().area).toBeNull(); // Two outlines
    });
});

describe('areas', () => {
    it('rectangle of four lines in any order and direction; open or branching: none', () => {
        cmd('li', '0,0', '40,0', '', '', 'li', '40,30', '40,0', '', '', 'li', '0,30', '40,30', '', '', 'li', '0,30', '0,0', '', '');
        const d = ed.drawing, ids = all();
        expect(outlineArea(d, ids)).toBeCloseTo(1200, 9);
        expect(outlineArea(d, [...ids].reverse())).toBeCloseTo(1200, 9);
        expect(totalLength(d, ids)).toBeCloseTo(140, 9);
        expect(outlineArea(d, ids.slice(0, 3))).toBeNull();
        cmd('li', '0,0', '40,30', '', '');
        expect(outlineArea(d, all())).toBeNull();
    });

    it('circle and ellipse have an area in Properties', () => {
        cmd('ci', '0,0', '10');
        ed.escape();
        const [c = 0] = all();
        const f = getProperties(ed.drawing, new Set([c]));
        expect(f.find((x) => x.key === 'area')).toMatchObject({ value: '314.159', readonly: true });
        expect(f.find((x) => x.key === 'length')?.value).toBe('62.832');
    });
});

describe('Measure', () => {
    beforeEach(() => {
        cmd('li', '0,0', '100,0', '', '', 'li', '20,30', '160,30', '', '', 'ci', '50,-60', '10', '');
        ed.escape();
        ed.setSelection([]);
        ed.view.scale = 2;
        ed.runCommand('measure');
    });

    it('one object at once, the second gives the distance; it stays on and adds nothing', () => {
        const [a = 0, b = 0, c = 0] = all(), seq = ed.drawing.seq;
        click(70, -60 + 0); // Nothing there
        click(60, -60);
        expect(last()).toBe('Measure: Circle ' + c + ', Radius: 10, Diameter: 20, Circumference: 62.832, Area: 314.159');
        click(70, 0);
        expect(last()).toBe('Measure: Circle ' + c + ' - line ' + a + ', Distance: 50, dX: 0, dY: 50');
        move(70, 0);
        expect(ed.readoutLines()[1]).toBe('Distance: 50'); // Also at the cursor
        click(70, 0);
        click(130, 30); // Parallel lines: across
        expect(last()).toContain('Line ' + a + ' - line ' + b + ', Distance: 30');
        expect(ed.tool?.id).toBe('measure');
        expect(ed.drawing.seq).toBe(seq);
        ed.escape();
        ed.escape();
        expect(ed.tool).toBeNull();
    });

    it('two points, and the angle between lines that are not parallel', () => {
        click(0, 0);
        click(20, 30);
        expect(last()).toContain('Distance: 36.056, dX: 20, dY: 30, Angle: 56.31\u00B0');
        ed.escape();
        ed.escape();
        cmd('li', '0,0', '-60,60', '', '');
        ed.escape();
        ed.runCommand('measure');
        click(50, 0);
        click(-30, 30);
        expect(last()).toContain('Angle: 45\u00B0, Other angle: 135\u00B0');
    });

    it('a line of a closed outline gives the area of the outline', () => {
        ed.escape();
        ed.escape();
        cmd('re', '-100,-100', '-60,-70');
        ed.escape();
        ed.runCommand('measure');
        click(-80, -100);
        expect(last()).toContain('Outline length: 140, Outline area: 1200');
    });
});

describe('yellow cross', () => {
    it('while a tool asks for a reference point', () => {
        cmd('li', '0,0', '50,0', '', '');
        ed.escape();
        expect(ed.cursorKind()).not.toBe('ref');
        ed.selectAll();
        const store = new MemoryStore();
        new Actions(ed, new FakeDesktop(), new Autosaver(store, () => ({ drawing: ed.rootDrawing, name: ed.fileName })), store);
        ed.runCommand('cp');
        expect(ed.tool?.prompt).toMatch(/reference point/i);
        expect(ed.cursorKind()).toBe('ref');
        ed.escape();
        ed.runCommand('py');
        expect(ed.cursorKind()).toBe('draw');
    });
});

describe('layer dialog', () => {
    it('sets everything of a layer, also snappable; a bad name opens it again', async () => {
        const id = ed.addLayer();
        const done = layerDialog(ed, id);
        const spec = currentDialog();
        expect(spec?.fields?.map((f) => f.key)).toEqual(['name', 'parent', 'color', 'lineweight', 'linetype', 'export', 'snap', 'frozen', 'construction',
            'dims', 'cons']);
        const v = Object.fromEntries((spec?.fields ?? []).map((f) => [f.key, f.value]));
        answerDialog('ok', '', { ...v, name: '0' }); // Taken
        await new Promise((r) => setTimeout(r));
        expect(ed.drawing.layer(id)?.name).not.toBe('0');
        answerDialog('ok', '', { ...v, name: 'Cut', linetype: 'DASHED', snap: 'no', export: 'no' });
        await done;
        expect(ed.drawing.layer(id)).toMatchObject({ name: 'Cut', linetype: 'DASHED', snap: false, export: false, frozen: false });
    });
});

describe('axes preference', () => {
    it('a new drawing follows the application preference; the drawing setting wins after', () => {
        const store = new MemoryStore();
        const actions = new Actions(ed, new FakeDesktop(), new Autosaver(store, () => ({ drawing: ed.rootDrawing, name: ed.fileName })), store);
        expect(actions.emptyDrawing().settings.axes).toBeUndefined();
        ed.setPrefs({ ...ed.prefs, axes: false });
        expect(actions.emptyDrawing().settings.axes).toBe(false);
    });
});

describe('fonts of the computer', () => {
    afterEach(() => {
        setKnownFonts([]);
        onFontChosen(null);
    });

    it('are in the font list by name; choosing one loads it and the drawing remembers its file', async () => {
        const b = readFileSync('assets/fonts/liberation/LiberationSerif-Regular.ttf');
        const file = b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength);
        setKnownFonts([{ name: 'Office Pro Bold', path: 'C:\\Windows\\Fonts\\offb.ttf', source: 'file' }]);
        const asked: string[] = [];
        onFontChosen((f) => { asked.push(f.name); });
        expect(fontList()).toContain('Office Pro Bold');
        ed.runCommand('te');
        expect(ed.tool?.setOption('font', 'Office Pro Bold')).toBeNull();
        ed.tool?.setOption('text', 'Hi');
        cmd('10,10');
        expect(asked).toEqual(['Office Pro Bold']);
        expect(ed.drawing.settings.fonts).toEqual([{ name: 'Office Pro Bold', kind: 'outline', source: 'file', path: 'C:\\Windows\\Fonts\\offb.ttf' }]);
        expect(getFont('Office Pro Bold')).toBeUndefined(); // Shown with the fallback until it is read
        registerFont(await loadFontFile('offb.ttf', file, 'Office Pro Bold'));
        expect(getFont('Office Pro Bold')?.kind).toBe('outline');
        expect(knownFont('Office Pro Bold')).toBeDefined();
        expect(ed.tool?.setOption('font', 'No such font')).toMatch(/not loaded/);
        ed.tool?.setOption('font', 'Liberation Sans');
    });
});

describe('snappable layer', () => {
    it('the objects of a layer that is not snappable are seen but not snapped to', () => {
        cmd('li', '0,0', '50,0', '', '');
        ed.escape();
        ed.setSnapMode('auto');
        ed.gridOn = false;
        ed.runCommand('po');
        move(50.5, 0.5);
        expect(ed.snapped?.type).toBe('end');
        ed.updateLayer(ed.drawing.layer0().id, { snap: false });
        move(51, 0.5);
        expect(ed.snapped?.type).not.toBe('end');
        expect(ed.isVisible(all()[0] ?? 0)).toBe(true);
    });
});
