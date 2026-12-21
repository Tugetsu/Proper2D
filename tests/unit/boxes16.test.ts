// Phase 16: no command line. Typed points, tool options and new parameters go in boxes next
// to the cursor; T opens the letters of the active tool; a number selects an object.

import { beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { Editor, type Mods } from '../../src/app/editor';
import { KEY_TREE } from '../../src/app/keytree';
import { lettersFor, toolKeys } from '../../src/app/toolkeys';
import { readValue, suggest } from '../../src/app/valueText';
import { P } from '../../src/core/entities';
import { DEFAULT_ATTRS, type Entity, type Id } from '../../src/core/types';
import { loadPlaneGcs } from '../../src/solver/planegcs';
import { Solver } from '../../src/solver/system';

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
function move(x: number, y: number): void {
    const s = ed.view.toScreen({ x, y });
    ed.pointerMove(s.x, s.y, NO);
}
function click(x: number, y: number): void {
    const s = ed.view.toScreen({ x, y });
    ed.pointerMove(s.x, s.y, NO);
    ed.pointerDown(s.x, s.y, 0, NO);
    ed.pointerUp(s.x, s.y, 0, NO);
}
const keys = (t: string): void => { for (const c of t) ed.typeOnCanvas(c); };
const ents = (): Entity[] => [...ed.drawing.entities()] as Entity[];
const last = (): string => ed.messages.at(-1)?.text ?? '';
const boxes = (): string[] => ed.drawInputs().map((f) => f.key);
const verts = (): string[] => {
    const e = ents().at(-1);
    return e?.type === 'polyline' ? e.v.map((v) => P(ed.drawing, v)).map((p) => +p.x.toFixed(6) + ',' + +p.y.toFixed(6)) : [];
};
// Type in the boxes as the keyboard does: the digit on the canvas, the rest in the box.
function typePoint(x: string, y: string, first = '1'): void {
    ed.typeOnCanvas(first);
    ed.pendingText = null;
    ed.setInput('x', x);
    ed.setInput('y', y);
    ed.inputEnter();
}

describe('typed points', () => {
    it('a digit opens X and Y at the first point; Enter gives the point; the boxes close', () => {
        ed.runCommand('py');
        move(3, 4);
        expect(boxes()).toEqual([]);
        keys('1');
        expect(ed.pendingText).toBe('1');
        keys('0'); // Typed before the box is drawn
        expect(ed.pendingText).toBe('10');
        expect(boxes()).toEqual(['x', 'y']);
        ed.pendingText = null;
        ed.setInput('x', '10');
        ed.setInput('y', '-20');
        expect(ed.snapped?.p).toEqual({ x: 10, y: -20 });
        ed.inputEnter();
        expect(ed.xy).toBeNull();
        expect(boxes()).toEqual(['length', 'angle']);
        ed.setInput('length', '50,30'); // A whole point in one box
        ed.inputEnter();
        ed.setInput('length', '@10,0');
        ed.inputEnter();
        ed.setInput('length', '@10<90');
        ed.inputEnter();
        ed.enter();
        expect(verts()).toEqual(['10,-20', '50,30', '60,30', '60,40']);
    });

    it('@ opens them from the last point; one empty box follows the cursor; Esc closes them', () => {
        ed.runCommand('c3');
        typePoint('0', '0');
        move(40, 7);
        typePoint('10', '10', '@');
        expect(ed.relZero).toEqual({ x: 10, y: 10 });
        move(40, 7);
        keys('2');
        ed.pendingText = null;
        ed.setInput('x', '20');
        expect(ed.snapped?.p.x).toBe(20);
        expect(ed.snapped?.p.y).toBeCloseTo(7, 6);
        ed.escape();
        expect(ed.xy).toBeNull();
        expect(ed.tool?.id).toBe('c3'); // Esc closed the boxes only
        typePoint('20', '0');
        expect(ents()[0]).toMatchObject({ type: 'circle', r: 10 });
    });

    it('typed lengths are in the display unit', () => {
        ed.drawing.transact('u', (tx) => { tx.setSettings({ unit: 'in' }); });
        ed.runCommand('po');
        typePoint('2', '3');
        const e = ents()[0];
        const p = e?.type === 'point' ? P(ed.drawing, e.p) : null;
        expect(p?.x).toBeCloseTo(50.8, 9);
        expect(p?.y).toBeCloseTo(76.2, 9);
    });

    it('a digit with nothing to take it says so', () => {
        ed.runCommand('kh');
        keys('5');
        expect(ed.pendingText).toBeNull();
        expect(last()).toBe('No value is asked for here');
    });
});

describe('NAME=value in a value box', () => {
    const length = (text: string): void => {
        ed.runCommand('py');
        click(0, 0);
        move(20, 0);
        ed.setInput('length', text);
    };
    it('adds the parameter and uses it: the line gets the dimension L1', () => {
        length('L1=10');
        expect(ed.inputLocked.get('length')).toBe(10);
        expect(ed.drawing.params).toEqual([]); // Only on Enter
        ed.inputEnter();
        expect(ed.drawing.params).toEqual([{ name: 'L1', expr: '10' }]);
        ed.enter();
        expect(ed.drawing.constraints().filter((c) => c.type === 'dist')).toMatchObject([{ expr: 'L1' }]);
        expect(verts()).toEqual(['0,0', '10,0']);
        ed.exitTool();
        ed.setParam('L1', '25');
        const [a, b] = verts().map((t) => Number(t.split(',')[0])); // Its place is free
        expect((b ?? 0) - (a ?? 0)).toBeCloseTo(25, 5);
    });

    it('a name in use is refused: red text, the reason on Enter, nothing changes', () => {
        ed.setParam('L1', '10');
        length('L1=30');
        expect(ed.inputLocked.has('length')).toBe(false);
        expect(ed.valueProblem('L1=30')).toMatch(/in use/);
        ed.inputEnter();
        expect(last()).toMatch(/L1 is in use already.*Parameters panel/);
        expect(ed.drawing.params).toEqual([{ name: 'L1', expr: '10' }]);
        expect(ents()).toEqual([]);
        expect(ed.inputTexts.get('length')).toBe('L1=30'); // Can be corrected
    });

    it('also by a click, in an option box and in a dimension', () => {
        length('a=15');
        click(20, 0);
        expect(ed.drawing.params).toEqual([{ name: 'a', expr: '15' }]);
        ed.enter();
        ed.exitTool();
        ed.runCommand('cr');
        expect(ed.setBoxOption('r', 'rr=a/3')).toBeNull();
        expect(ed.drawing.params.length).toBe(1);
        expect(ed.setBoxOption('r', 'rr=a/3', true)).toBeNull();
        expect(ed.boxOptions()).toMatchObject([{ key: 'r', value: 'rr' }]);
        expect(ed.setBoxOption('r', 'a=4', true)).toMatch(/in use/);
        const dim = ed.drawing.constraints().find((c) => c.type === 'dist');
        expect(ed.setDimExpr(dim?.id ?? 0, 'b=a+5')).toBe(true);
        expect(ed.drawing.constraint(dim?.id ?? 0)).toMatchObject({ expr: 'b' });
        expect(ed.setDimExpr(dim?.id ?? 0, 'a=1')).toBe(false);
    });

    it('reserved and bad names are refused', () => {
        expect(readValue('pi=3', []).problem).toMatch(/function or constant/);
        expect(readValue('x = 3 ', []).problem).toBeNull();
        expect(readValue('x = 3 ', [])).toMatchObject({ name: 'x', expr: '3' });
        expect(readValue('a == 3', []).name).toBeNull();
    });
});

describe('suggestions', () => {
    const params = [{ name: 'sideLeft', expr: '1' }, { name: 'w', expr: '1' }, { name: 'width', expr: '1' }];
    const names = (t: string, at = t.length): string[] => suggest(t, at, params).list.map((s) => s.name);
    it('parameters first, then functions and constants, from the start of the name', () => {
        expect(names('s')).toEqual(['sideLeft', 'sin', 'sqrt'].filter((n) => names('s').includes(n)));
        expect(names('s')[0]).toBe('sideLeft');
        expect(names('s')).toContain('sqrt');
        expect(names('2*SQ')).toEqual(['sqrt']);
        expect(names('p')).toContain('pi');
        expect(names('w')).toEqual(['w', 'width']);
    });
    it('nothing for a number, a finished name or an empty place; the caret counts', () => {
        expect(names('2e')).toEqual([]);
        expect(names('')).toEqual([]);
        expect(names('width')).toEqual([]);
        expect(names('wi+2', 2)).toEqual(['width']);
        expect(suggest('wi+2', 1, params)).toMatchObject({ from: 0, to: 2 });
    });
});

describe('letters and boxes of the active tool', () => {
    it('T is free in the key tree, and opens what the polyline can do', () => {
        expect(KEY_TREE.items.some((n) => n.key === 'T')).toBe(false);
        keys('t');
        expect(last()).toMatch(/^No T in the key tree/);
        ed.runCommand('py');
        click(0, 0);
        click(30, 0);
        click(30, 20);
        keys('t');
        expect(ed.keyPanel()).toMatchObject({ title: 'Line', path: 'T' });
        expect(ed.keyPanel()?.entries.map((e) => e.label)).toEqual(['Next segment', 'Constraints: off']);
        while (ed.keyTreeBack());
        expect(ed.keyPanel()).toBeNull();
        expect(ed.stepBack()).toBe(true); // Backspace: the last segment (owner 2026-12-21)
        click(30, 40);
        click(0, 0);
        expect(ents()[0]).toMatchObject({ type: 'polyline', closed: true });
    });

    it('every tool has different letters on each level', () => {
        for (const c of ed.commands.values()) {
            if (['te', 'mt'].includes(c.id) || c.id.startsWith('export') || c.id.startsWith('import')) continue;
            ed.exitTool();
            try { c.run(); } catch { continue; }
            const own = toolKeys(ed.tool);
            if (!own) continue;
            const level = (n: typeof own): void => {
                expect(new Set(n.items.map((i) => i.key)).size, c.id).toBe(n.items.length);
                for (const i of n.items) if ('items' in i) level(i);
            };
            level(own);
        }
        expect(lettersFor(['Line', 'Left', 'L', 'L'])).toEqual(['L', 'E', '1', '2']);
    });

    it('the letter of a two-way choice takes the other value', () => {
        ed.runCommand('re');
        const cons = (): string | undefined => ed.cardOptions().find((o) => o.key === 'cons')?.value;
        const before = cons(), k = toolKeys(ed.tool)?.items[0]?.key ?? '';
        keys('t' + k);
        expect(cons()).not.toBe(before);
        keys('t' + k);
        expect(cons()).toBe(before);
    });

    it('the corners of a polygon and a star are in a box', () => {
        ed.runCommand('pg1');
        expect(ed.boxOptions().map((o) => o.label)).toEqual(['Corners']);
        expect(ed.setBoxOption('n', '8')).toBeNull();
        click(0, 0);
        click(20, 0);
        const e = ents().find((x) => x.type === 'polyline');
        expect(e?.type === 'polyline' ? e.v.length : 0).toBe(8);
        expect(ed.setBoxOption('n', '2')).toMatch(/whole number/);
        ed.setBoxOption('n', '6');
        ed.runCommand('pt');
        expect(ed.boxOptions().map((o) => o.key)).toContain('n');
    });

    it('a tool with a dialog has no card and no option boxes', () => {
        ed.drawing.transact('l', (tx) => { tx.addEntity({ type: 'circle', c: tx.addPoint(0, 0), r: 5, layer: ed.drawing.layer0().id, ...DEFAULT_ATTRS }); });
        ed.selectAll();
        ed.runCommand('ro');
        expect(ed.tool?.dialog()).not.toBeNull();
        expect([...ed.boxOptions(), ...ed.cardOptions()]).toEqual([]);
        ed.runCommand('te');
        expect([...ed.boxOptions(), ...ed.cardOptions()]).toEqual([]);
        keys('5');
        expect(ed.xy).toBeNull(); // The text comes first
    });
});

describe('boxes of the arc and the ellipse', () => {
    it('ellipse: both radii and the angle typed', () => {
        ed.runCommand('ep');
        typePoint('0', '0');
        move(20, 1);
        ed.setInput('length', '30');
        ed.setInput('angle', '0');
        ed.inputEnter();
        expect(boxes()).toEqual(['radius2']);
        move(3, -8);
        ed.setInput('radius2', '12');
        ed.inputEnter();
        const e = ents().at(-1);
        expect(e).toMatchObject({ type: 'ellipse' });
        expect(e?.type === 'ellipse' ? e.ratio : 0).toBeCloseTo(0.4, 9);
        expect(e?.type === 'ellipse' ? P(ed.drawing, e.m) : null).toMatchObject({ x: 30, y: 0 });
    });
});

describe('the number of an object, typed on the canvas', () => {
    const line = (): { id: Id; seg: Id; pt: Id } => {
        const id = ed.drawing.transact('l', (tx) => tx.addEntity({ type: 'polyline', v: [tx.addPoint(100, 100), tx.addPoint(140, 100)], segs: [{ k: 'line' }],
            closed: false, layer: ed.drawing.layer0().id, ...DEFAULT_ATTRS }));
        const e = ed.drawing.entity(id);
        return e?.type === 'polyline' ? { id, seg: e.segs[0]?.id ?? 0, pt: e.v[0] ?? 0 } : { id, seg: 0, pt: 0 };
    };
    it('opens the box only without a tool; selects the object and zooms to it', () => {
        const l = line();
        keys('1');
        expect(ed.numberBox).toBe(true);
        for (const n of [l.id, l.seg, l.pt]) {
            ed.setSelection([]);
            ed.view.cx = 0;
            expect(ed.goToNumber(String(n))).toBe(true);
            expect([...ed.selection]).toEqual([l.id]);
            expect(ed.view.cx).toBeCloseTo(120, 6);
        }
    });
    it('a constraint is selected too; an unknown number and a locked object say so', () => {
        const l = line();
        const c = ed.drawing.transact('c', (tx) => tx.addConstraint({ type: 'hor', l: l.seg }));
        expect(ed.goToNumber(String(c))).toBe(true);
        expect([...ed.selectedConstraints]).toEqual([c]);
        expect(ed.goToNumber('99999')).toBe(false);
        expect(last()).toBe('No object has the number 99999');
        ed.setLocked([l.id], true);
        expect(ed.goToNumber(String(l.id))).toBe(false);
        expect(last()).toMatch(/locked/);
    });
});
