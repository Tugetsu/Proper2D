// Phase 12 select tools: polygon TP, contour TC, intersected TX, layer TL, color TF, same
// type TY, store TS / use TU.

import { beforeEach, describe, expect, it } from 'vitest';
import { Editor, type Mods } from '../../src/app/editor';
import type { Id } from '../../src/core/types';

const NO: Mods = { shift: false, ctrl: false, alt: false };
let ed: Editor;
let L: Id[]; // l1 (0,0)-(100,0), l2 (100,0)-(100,50) joined to l1, circle (50,25) r10, red line far away
beforeEach(() => {
    ed = new Editor();
    ed.view.setSize(1000, 800);
    ed.view.scale = 1;
    ed.view.cx = 0;
    ed.view.cy = 0;
    ed.solve.auto = { coincident: true, on: false, mid: false, hv: false };
    cmd('li', '0,0', '100,0', '100,50', '', '');
    cmd('ci', '50,25', '10');
    cmd('li', '300,0', '300,50', '', '');
    L = [...ed.drawing.entities()].map((e) => e.id);
    ed.drawing.transact('Color', (tx) => { tx.updateEntity(L[3] ?? 0, { color: '#ff0000' }); });
    ed.setSelection([]);
});
function cmd(...lines: string[]): void { for (const l of lines) ed.submit(l); }
function click(x: number, y: number): void {
    const s = ed.view.toScreen({ x, y });
    ed.pointerMove(s.x, s.y);
    ed.pointerDown(s.x, s.y, 0, NO);
    ed.pointerUp(s.x, s.y, 0, NO);
}
const sel = (): Id[] => [...ed.selection].sort((a, b) => a - b);
const at = (...i: number[]): Id[] => i.map((k) => L[k] ?? 0).sort((a, b) => a - b);

describe('select tools', () => {
    it('TP: entities fully inside the polygon (Enter selects); crossing ones are not', () => {
        cmd('tp', '-10,-10', '110,-10', '110,60', '-10,60');
        ed.enter();
        expect(sel()).toEqual(at(0, 1, 2));
        ed.escape();
        ed.setSelection([]);
        cmd('tp', '30,-5', '70,-5', '50,30'); // Triangle crossing the circle and l1
        ed.enter();
        expect(sel()).toEqual([]);
    });

    it('TC: click an entity, its contour is selected; with a selection it extends it', () => {
        cmd('tc');
        click(50, 0);
        expect(sel()).toEqual(at(0, 1));
        ed.setSelection([L[1] ?? 0]);
        cmd('tc');
        expect(sel()).toEqual(at(0, 1));
    });

    it('TX: entities crossed by the line', () => {
        cmd('tx', '50,-20', '50,30');
        expect(sel()).toEqual(at(0, 2));
        expect(ed.messages.at(-1)?.text).toBe('Select intersected entities: 2 more selected (2 in all)');
    });

    it('TL, TF, TY: by the clicked entity, or by the selection', () => {
        ed.drawing.transact('Layer', (tx) => {
            const l = tx.addLayer({ name: 'B', color: '#00ff00', linetype: 'CONTINUOUS', lineweight: -1, visible: true,
                frozen: false, locked: false, parent: null, export: true, construction: false });
            tx.updateEntity(L[2] ?? 0, { layer: l });
            tx.updateEntity(L[3] ?? 0, { layer: l });
        });
        cmd('tl');
        click(50, 15);
        expect(sel()).toEqual(at(2, 3));
        ed.setSelection([L[3] ?? 0]);
        cmd('tf');
        expect(sel()).toEqual(at(3));
        ed.setSelection([]);
        cmd('ty');
        click(300, 20);
        expect(sel()).toEqual(at(0, 1, 3));
    });

    it('TS / TU store and restore the selection; deleted entities are left out', () => {
        ed.setSelection(at(0, 2));
        cmd('ts');
        ed.setSelection([]);
        ed.drawing.transact('Del', (tx) => { tx.removeEntities([L[2] ?? 0]); });
        cmd('tu');
        expect(sel()).toEqual(at(0));
        expect(ed.messages.at(-1)?.text).toBe('Stored selection: 1 of 2 objects selected');
    });
});
