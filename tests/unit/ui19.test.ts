// Phase 19: symbols in every menu row, Modify > Pattern, the eyes of a layer for dimensions and
// constraint symbols, panels as tabs, the color of construction lines.

import { beforeEach, describe, expect, it } from 'vitest';
import { Editor } from '../../src/app/editor';
import { keyLeaves, KEY_TREE, isGroup, type KeyNode } from '../../src/app/keytree';
import { layerDialog } from '../../src/app/layerDialog';
import { keepLayout, LAYOUT_KEY, loadLayout, type KeyValueStore } from '../../src/app/layoutStore';
import { constructionColor } from '../../src/core/colors';
import type { Id } from '../../src/core/types';
import { parseP2d } from '../../src/io/p2d/reader';
import { writeP2d } from '../../src/io/p2d/writer';
import { layerShowsDim } from '../../src/render/annot';
import { addLine } from '../../src/tools/create';
import { answerDialog, currentDialog } from '../../src/ui/dialog';
import { commandIcon, nodeIcon } from '../../src/ui/icons';
import { MENUS } from '../../src/ui/menus';
import { CATEGORIES } from '../../src/ui/palette';

let ed: Editor;
beforeEach(() => { ed = new Editor(); });

describe('symbols', () => {
    it('every command and every group of the key tree has one', () => {
        const missing: string[] = [];
        const walk = (n: KeyNode, path: string[]): void => {
            if (nodeIcon(path) === null) missing.push(path.join(' '));
            if (isGroup(n)) for (const c of n.items) walk(c, [...path, c.key]);
        };
        for (const n of KEY_TREE.items) walk(n, [n.key]);
        expect(missing).toEqual([]);
    });

    it('every row of the menu bar and of the selection part of the right-click menu has one', () => {
        const ids = MENUS.flatMap((m) => m.items).flatMap((i) => (i === 'sep' || !i.cmd ? [] : [i.cmd]));
        expect([...ids, 'de', 'kd', 'dz', 'kk', 'er', 'be', 'partown', 'xp', 'br', 'partfinish', 'cp', 'cut', 'tc', 'lock', 'zs', 'tn', 'ps']
            .filter((c) => commandIcon(c) === null)).toEqual([]);
    });

    it('the groups have the symbols of the tools pane', () => {
        for (const c of CATEGORIES) {
            for (const g of c.groups) expect(g.icon).toBe(nodeIcon(g.keys.split(' ')));
        }
        expect(nodeIcon(['D', 'C'])).toBe('cat-circle');
        expect(nodeIcon(['D', 'C', 'C'])).toBe('ci');
    });
});

it('Modify > Pattern has the two arrays; Duplicate is in Edit only', () => {
    const of = (cmd: string): string[] => keyLeaves().filter((l) => l.leaf.cmd === cmd).map((l) => l.path.join(' '));
    expect([of('ay'), of('ac'), of('duplicate')]).toEqual([['M C G'], ['M C C'], ['E D']]);
    const menu = (cmd: string): string[] => MENUS.filter((m) => m.items.some((i) => i !== 'sep' && i.cmd === cmd)).map((m) => m.label);
    expect([menu('ay'), menu('ac'), menu('duplicate')]).toEqual([['Modify'], ['Modify'], ['Edit']]);
});

describe('the eyes of a layer', () => {
    let l1: Id, l2: Id, a: Id, b: Id;
    const shown = (): string[] => ed.annots().map((x) => (x.dim ? 'dim ' : 'cons ') + x.text);
    beforeEach(() => {
        ed.view.setSize(800, 600);
        ed.drawing.transact('x', (tx) => {
            const like = { ...tx.drawing.layer0(), id: undefined };
            l1 = tx.addLayer({ ...like, name: 'A' });
            l2 = tx.addLayer({ ...like, name: 'B' });
            a = addLine(tx, { x: 0, y: 0 }, { x: 10, y: 0 });
            b = addLine(tx, { x: 0, y: 5 }, { x: 12, y: 5 });
            tx.updateEntity(a, { layer: l1 });
            tx.updateEntity(b, { layer: l2 });
            const dim = (id: Id): void => {
                const e = tx.drawing.entity(id);
                if (e?.type === 'line') tx.addConstraint({ type: 'dist', a: e.p1, b: e.p2, expr: id === a ? '10' : '12', driving: true, label: [0, 3] });
            };
            dim(a);
            dim(b);
            tx.addConstraint({ type: 'hor', l: a });
            tx.addConstraint({ type: 'hor', l: b });
        });
    });

    it('hide the dimensions or the constraint symbols of the objects of that layer only', () => {
        expect(shown().sort()).toEqual(['cons H', 'cons H', 'dim 10.000', 'dim 12.000']);
        ed.updateLayer(l1, { dims: false });
        expect(shown().sort()).toEqual(['cons H', 'cons H', 'dim 12.000']);
        ed.updateLayer(l2, { cons: false });
        expect(shown().sort()).toEqual(['cons H', 'dim 12.000']);
        expect(ed.drawing.constraintCount).toBe(4); // They still hold
        ed.drawing.undo();
        ed.drawing.undo();
        expect(shown()).toHaveLength(4);
    });

    it('one between two layers needs both; a sublayer follows its parent; a selected one is shown', () => {
        const id = ed.drawing.transact('p', (tx) => tx.addConstraint({ type: 'lldist', l1: a, l2: b, expr: '5', driving: true, label: [1, 1] }));
        expect(shown()).toContain('dim 5.000');
        ed.updateLayer(l2, { dims: false });
        expect(shown()).not.toContain('dim 5.000');
        ed.selectConstraints([id]);
        expect(shown()).toContain('dim 5.000');
        ed.selectConstraints([]);
        ed.updateLayer(l2, { dims: true });
        ed.updateLayer(l2, { parent: l1 });
        ed.updateLayer(l1, { dims: false });
        expect(shown().filter((t) => t.startsWith('dim'))).toEqual([]);
        expect(ed.drawing.constraints().filter((c) => 'expr' in c && layerShowsDim(ed.drawing)(c))).toEqual([]); // PDF
    });

    it('are in the layer dialog and in the file', async () => {
        const done = layerDialog(ed, l1);
        expect(currentDialog()?.fields?.slice(-2).map((f) => f.label + ' ' + f.value)).toEqual(['Dimensions shown yes', 'Constraints shown yes']);
        answerDialog('ok', undefined, { dims: 'no', cons: 'no' });
        await done;
        expect(ed.drawing.layer(l1)).toMatchObject({ dims: false, cons: false });
        const back = parseP2d(writeP2d(ed.drawing));
        expect(back.layer(l1)).toMatchObject({ dims: false, cons: false });
        expect(back.layer(l2)?.dims).toBeUndefined();
    });
});

describe('panels', () => {
    const view = (e = ed): string => e.panelPlaces.map((p) => p.filter((x) => e.docks[x]).map((x) => (e.frontPanel(p) === x ? '*' : '') + x).join('+'))
        .filter((s) => s).join(' ');

    it('a panel becomes a tab of another, or gets a place above or below it', () => {
        expect(view()).toBe('*layers *groups *props *constraints *params'); // The library is hidden at first
        ed.placePanel('params', 'constraints', 'tab');
        expect(view()).toBe('*layers *groups *props constraints+*params');
        ed.showPanel('constraints');
        expect(view()).toBe('*layers *groups *props *constraints+params');
        ed.placePanel('layers', 'constraints', 'tab');
        ed.placePanel('constraints', 'groups', 'above');
        expect(view()).toBe('*constraints *groups *props params+*layers');
        ed.placePanel('params', 'layers', 'below'); // Out of the tabs
        expect(view()).toBe('*constraints *groups *props *layers *params');
        ed.placePanel('groups', 'props', 'tab');
        ed.placePanel('groups', 'groups', 'above'); // Dropped on the edge of its own place
        expect(view()).toBe('*constraints *groups *props *layers *params');
        ed.placePanel('groups', null, 'below');
        expect(view()).toBe('*constraints *props *layers *params *groups');
    });

    it('a command shows a panel that is hidden or behind another tab, else hides it', () => {
        ed.placePanel('library', 'layers', 'tab');
        expect(view()).toContain('*layers ');
        ed.togglePanel('library');
        expect(view()).toContain('layers+*library');
        ed.runCommand('gy');
        expect(view()).toContain('*layers+library');
        ed.runCommand('gy');
        expect(view()).toContain('*library ');
        expect(ed.docks.layers).toBe(false);
        ed.rightDockMin = true;
        ed.togglePanel('library');
        expect([ed.rightDockMin, ed.docks.library]).toEqual([false, true]);
    });

    it('tabs are remembered; a broken layout does no harm', () => {
        const mem = new Map<string, string>();
        const store: KeyValueStore = { getItem: (k) => mem.get(k) ?? null, setItem: (k, v) => { mem.set(k, v); } };
        keepLayout(ed, store);
        ed.showPanel('library');
        ed.placePanel('library', 'props', 'tab');
        ed.placePanel('groups', 'props', 'tab');
        const b = new Editor();
        loadLayout(b, store);
        expect(view(b)).toBe('*layers props+library+*groups *constraints *params');
        mem.set(LAYOUT_KEY, JSON.stringify({ places: [['props', 'props', 'nope'], 7, ['layers', 'props']], front: ['x'] }));
        const c = new Editor();
        loadLayout(c, store);
        expect(c.panelPlaces).toEqual([['props'], ['layers'], ['groups'], ['constraints'], ['params'], ['library']]);
    });
});

describe('the color of construction lines', () => {
    const luma = (hex: string): number => {
        const v = parseInt(hex.slice(1), 16);
        return 0.299 * (v >> 16 & 255) + 0.587 * (v >> 8 & 255) + 0.114 * (v & 255);
    };
    it('is a darker shade of the same color; white becomes grey', () => {
        const blue = constructionColor('#4080ff', false);
        expect(luma(blue)).toBeLessThan(luma('#4080ff'));
        const [r, g, b] = [1, 3, 5].map((i) => parseInt(blue.slice(i, i + 2), 16));
        expect((b ?? 0) > (g ?? 0) && (g ?? 0) > (r ?? 0)).toBe(true);
        const white = constructionColor('#ffffff', false);
        expect(white).toMatch(/^#(..)\1\1$/);
        expect(luma(white)).toBeLessThan(200);
    });
    it('a color that is dark already is still seen on the dark canvas', () => {
        for (const c of ['#000080', '#202020', '#000000', '#400000']) expect(luma(constructionColor(c, false))).toBeGreaterThan(50);
    });
});
