// Phase 12 layer tools: sublayers (inherited hidden / frozen / locked / export), set
// parent, show only / show all / hide all, freeze / thaw all, lock / unlock all, duplicate,
// purge, layer from selection, move to current, activate layer of entity, select /
// deselect layer entities, layer states (saved in the drawing).

import { beforeEach, describe, expect, it } from 'vitest';
import { Editor, type Mods } from '../../src/app/editor';
import { Drawing } from '../../src/core/drawing';
import { effectiveLayer, layerTree } from '../../src/core/layers';
import type { Id } from '../../src/core/types';
import { exportGeometry } from '../../src/io/exportGeom';
import { parseP2d } from '../../src/io/p2d/reader';
import { writeP2d } from '../../src/io/p2d/writer';
import { answerDialog, currentDialog } from '../../src/ui/dialog';

const NO: Mods = { shift: false, ctrl: false, alt: false };
let ed: Editor;
beforeEach(() => {
    ed = new Editor();
    ed.view.setSize(1000, 800);
    ed.view.scale = 1;
    ed.view.cx = 0;
    ed.view.cy = 0;
    ed.solve.auto = { coincident: false, on: false, mid: false, hv: false };
});
const cmd = (...lines: string[]): void => { for (const l of lines) ed.submit(l); };
function click(x: number, y: number): void {
    const s = ed.view.toScreen({ x, y });
    ed.pointerMove(s.x, s.y);
    ed.pointerDown(s.x, s.y, 0, NO);
    ed.pointerUp(s.x, s.y, 0, NO);
}
const d = (): Drawing => ed.drawing;
const cur = (): string => d().layer(d().settings.currentLayer)?.name ?? '';
const byName = (n: string): Id => d().layerByName(n)?.id ?? -1;
const last = (): string => ed.messages.at(-1)?.text ?? '';
const ids = (): Id[] => [...d().entities()].map((e) => e.id);

// Layers A, A sub (child of A) with one line each, B with a circle.
function setup(): { la: Id; ls: Id; c: Id } {
    const a = ed.addLayer('A');
    ed.setCurrentLayer(a);
    cmd('li', '0,0', '10,0', '', '');
    cmd('yu');
    cmd('li', '0,10', '10,10', '', '');
    const b = ed.addLayer('B');
    ed.setCurrentLayer(b);
    cmd('ci', '50,0', '5');
    const [la, ls, c] = ids();
    return { la: la ?? 0, ls: ls ?? 0, c: c ?? 0 };
}

describe('sublayers', () => {
    it('YU adds a sublayer of the current layer; hidden / frozen / locked / export are inherited', () => {
        const { la, ls } = setup();
        const a = byName('A'), sub = byName('A sub');
        expect(d().layer(sub)?.parent).toBe(a);
        expect(d().entity(ls)?.layer).toBe(sub);
        expect(layerTree(d()).map((x) => x.l.name + ':' + x.depth)).toEqual(['0:0', 'A:0', 'A sub:1', 'B:0']);
        ed.updateLayer(a, { visible: false });
        expect(ed.isVisible(la)).toBe(false);
        expect(ed.isVisible(ls)).toBe(false); // Inherited
        expect(d().layer(sub)?.visible).toBe(true); // Its own flag stays
        ed.updateLayer(a, { visible: true, locked: true });
        expect(ed.isVisible(ls)).toBe(true);
        expect(ed.isSelectable(ls)).toBe(false);
        ed.updateLayer(a, { locked: false, frozen: true });
        expect(ed.isVisible(ls)).toBe(false);
        ed.updateLayer(a, { frozen: false, export: false });
        expect(effectiveLayer(d(), d().layer(sub))?.export).toBe(false);
        const g = exportGeometry(d(), {});
        expect(g.entities).toBe(1); // Only the circle on B
    });

    it('YX sets the parent; a cycle is refused; deleting a parent moves its sublayers up', async () => {
        setup();
        const a = byName('A'), sub = byName('A sub'), b = byName('B');
        ed.setCurrentLayer(a);
        cmd('yx');
        await Promise.resolve();
        const opts = currentDialog()?.fields?.[0]?.options?.map((o) => o.label);
        expect(opts).toEqual(['(none: top level)', '0', 'B']); // Not A, not A sub
        answerDialog('ok', undefined, { parent: String(b) });
        await Promise.resolve();
        expect(d().layer(a)?.parent).toBe(b);
        expect(last()).toBe('Layer is now "B / A"');
        expect(ed.layerCmds.setParent(b, sub)).toBe(false);
        expect(last()).toBe('A layer cannot be put under itself or one of its sublayers');
        ed.deleteLayer(a, 'move');
        expect(d().layer(sub)?.parent).toBe(b);
        ed.drawing.undo();
        expect(d().layer(sub)?.parent).toBe(a);
    });
});

describe('all-layer tools', () => {
    it('YO, YS, YH visibility; YZ / YW freeze; YK / YN lock keep the current layer usable', () => {
        setup();
        const a = byName('A'), sub = byName('A sub'), b = byName('B'), l0 = byName('0');
        ed.setCurrentLayer(sub);
        cmd('yo');
        expect([...d().layers.values()].filter((l) => l.visible).map((l) => l.id).sort()).toEqual([a, sub].sort());
        expect(last()).toBe('Show only current layer: 2 layers changed');
        cmd('ys');
        expect([...d().layers.values()].every((l) => l.visible)).toBe(true);
        cmd('yh');
        expect([...d().layers.values()].some((l) => l.visible)).toBe(false);
        d().undo();
        cmd('yz');
        expect([b, l0].every((id) => d().layer(id)?.frozen)).toBe(true);
        expect([a, sub].some((id) => d().layer(id)?.frozen)).toBe(false);
        cmd('yw');
        expect([...d().layers.values()].some((l) => l.frozen)).toBe(false);
        cmd('yk');
        expect(d().layer(b)?.locked).toBe(true);
        expect(d().layer(a)?.locked).toBe(false);
        cmd('yn');
        expect([...d().layers.values()].some((l) => l.locked)).toBe(false);
    });
});

describe('layer tools', () => {
    it('YY duplicates the current layer with its entities', () => {
        const { c } = setup();
        cmd('yy');
        expect(cur()).toBe('B copy');
        const copies = ids().filter((id) => d().entity(id)?.layer === byName('B copy'));
        expect(copies).toHaveLength(1);
        expect(copies[0]).not.toBe(c);
        expect(d().entity(copies[0] ?? 0)?.type).toBe('circle');
    });

    it('YP purges layers without entities; parents of used sublayers, layer 0 and the current one stay', () => {
        setup();
        ed.addLayer('Empty');
        const e2 = ed.addLayer('Empty parent');
        const kid = ed.addLayer('Kid');
        ed.updateLayer(kid, { parent: e2 });
        ed.setCurrentLayer(byName('A sub'));
        // A has its own line; move it to A sub so that A is used only through its sublayer.
        ed.setSelection([ids()[0] ?? 0]);
        cmd('yj');
        expect(last()).toBe('1 entity moved to layer "A sub"');
        ed.setCurrentLayer(byName('B'));
        cmd('yp');
        expect(last()).toBe('Purge: 3 unused layers removed');
        expect([...d().layers.values()].map((l) => l.name).sort()).toEqual(['0', 'A', 'A sub', 'B']);
    });

    it('YT makes a layer from the selection; YB activates the layer of an entity; YC / YD', async () => {
        const { la, ls, c } = setup();
        ed.setSelection([la, c]);
        cmd('yt');
        await Promise.resolve();
        answerDialog('ok', undefined, { name: 'Cut' });
        await Promise.resolve();
        expect(cur()).toBe('Cut');
        expect([la, c].map((id) => d().entity(id)?.layer)).toEqual([byName('Cut'), byName('Cut')]);
        ed.setSelection([]);
        cmd('yb');
        click(5, 10);
        expect(cur()).toBe('A sub');
        ed.setSelection([c]);
        cmd('yb');
        expect(cur()).toBe('Cut');
        ed.setSelection([ls]);
        cmd('yc');
        expect([...ed.selection].sort()).toEqual([ls, la, c].sort());
        cmd('yd');
        expect([...ed.selection]).toEqual([ls]);
    });

    it('YM layer states: save, restore, delete; saved in the file', async () => {
        setup();
        const a = byName('A');
        cmd('ym');
        await Promise.resolve();
        answerDialog('save', undefined, { state: '#new#', name: 'All on' });
        await Promise.resolve();
        expect(d().settings.layerStates.map((s) => s.name)).toEqual(['All on']);
        cmd('yh');
        const back = parseP2d(writeP2d(d())); // Round trip keeps the state
        expect(back.settings.layerStates).toEqual(d().settings.layerStates);
        cmd('ym');
        await Promise.resolve();
        expect(currentDialog()?.fields?.[0]?.value).toBe('All on');
        answerDialog('restore', undefined, { state: 'All on', name: '' });
        await Promise.resolve();
        expect(d().layer(a)?.visible).toBe(true);
        expect(last()).toBe('Layer state "All on" restored');
        ed.layerCmds.deleteState('All on');
        expect(d().settings.layerStates).toEqual([]);
    });
});
