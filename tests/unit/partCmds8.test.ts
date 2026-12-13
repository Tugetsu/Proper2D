// Phase 8 editor level: part commands (BC create, BI insert, BE / double-click edit in
// place and in own view, BR properties, BD duplicate, BX delete, BU purge, XP explode),
// the in-place screen map and the context menu.

import { beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { Editor, type Mods } from '../../src/app/editor';
import { instancesOf, instanceMatrix } from '../../src/core/parts';
import { apply } from '../../src/core/transform';
import type { Id, PartRefEnt, Pt } from '../../src/core/types';
import { loadPlaneGcs } from '../../src/solver/planegcs';
import { Solver } from '../../src/solver/system';
import { answerDialog, currentDialog } from '../../src/ui/dialog';
import { snap, type SnapMode } from '../../src/snap/snap';

const NO: Mods = { shift: false, ctrl: false, alt: false };

let solver: Solver;
beforeAll(async () => { solver = new Solver(await loadPlaneGcs()); });

let ed: Editor;
beforeEach(() => {
    ed = new Editor();
    ed.setSolver(solver);
    ed.solve.auto = { coincident: false, on: false, mid: false, hv: false };
    ed.snapMode = 'free';
    ed.view.setSize(1000, 800);
    ed.view.scale = 1;
    ed.view.cx = 0;
    ed.view.cy = 0;
});

const flush = async (): Promise<void> => { for (let i = 0; i < 5; i++) await new Promise((r) => setTimeout(r, 0)); };
const errors = (): string[] => ed.messages.filter((m) => m.level === 'error').map((m) => m.text);
const scr = (x: number, y: number): Pt => ed.view.toScreen({ x, y });
function click(x: number, y: number): void {
    const s = scr(x, y);
    ed.pointerMove(s.x, s.y, NO);
    ed.pointerDown(s.x, s.y, 0, NO);
    ed.pointerUp(s.x, s.y, 0, NO);
}
const close = (a: Pt, b: Pt, eps = 1e-6): boolean => Math.hypot(a.x - b.x, a.y - b.y) < eps;

// A 30 x 10 rectangle with its lower left corner at (10, 20).
function rect(): Id[] {
    return ed.drawing.transact('rect', (tx) => {
        const c = [[10, 20], [40, 20], [40, 30], [10, 30]].map(([x = 0, y = 0]) => tx.addPoint(x, y));
        return c.map((p, i) => tx.addEntity({ type: 'line', p1: p, p2: c[(i + 1) % 4] ?? p }));
    });
}

// BC through the dialog: select, pick the base point, name it.
async function createPart(name: string, keep: 'instance' | 'leave', category = 'Fasteners / Bolts'): Promise<Id> {
    const ids = rect();
    ed.setSelection(ids);
    ed.submit('bc');
    click(10, 20);
    expect(currentDialog()?.title).toBe('Create part');
    answerDialog('ok', undefined, { name, category, keep });
    await flush();
    const p = ed.drawing.parts().find((q) => q.name === name);
    expect(p).toBeDefined();
    return p?.id ?? 0;
}

const inst = (id: Id): Readonly<PartRefEnt> => {
    const e = ed.drawing.entity(id);
    if (e?.type !== 'partRef') throw new Error('not an instance');
    return e;
};

describe('BC create part from selection', () => {
    it('makes the part and replaces the selection with an instance at the base point', async () => {
        const part = await createPart('Plate', 'instance');
        const p = ed.drawing.part(part);
        expect(p?.category).toBe('Fasteners/Bolts');
        expect(p?.content.entities).toHaveLength(4);
        expect([...ed.drawing.entities()].map((e) => e.type)).toEqual(['partRef']);
        const [iid] = instancesOf(ed.drawing, part);
        expect([...ed.selection]).toEqual([iid]);
        expect(close(apply(instanceMatrix(ed.drawing, inst(iid ?? 0)), { x: 30, y: 10 }), { x: 40, y: 30 })).toBe(true);
        // One undo step takes it all back.
        ed.drawing.undo();
        expect(ed.drawing.parts()).toHaveLength(0);
        expect([...ed.drawing.entities()].filter((e) => e.type === 'line')).toHaveLength(4);
    });

    it('can leave the selection unchanged and refuses a used name', async () => {
        await createPart('Plate', 'leave');
        expect([...ed.drawing.entities()].filter((e) => e.type === 'line')).toHaveLength(4);
        ed.setSelection([...ed.drawing.entityIds()]);
        ed.submit('bc');
        click(0, 0);
        answerDialog('ok', undefined, { name: 'Plate', category: '', keep: 'leave' });
        await flush();
        expect(ed.drawing.parts()).toHaveLength(1);
        expect(errors().join()).toMatch(/Plate/);
    });

    it('needs a selection', () => {
        ed.submit('bc');
        expect(errors().join()).toMatch(/Select/);
        expect(ed.tool).toBeNull();
    });
});

describe('BI insert', () => {
    it('places instances at the clicked points with angle, scale and mirror', async () => {
        const part = await createPart('Plate', 'leave');
        ed.submit('bi');
        answerDialog('ok', String(part), { angle: '90', scale: '2', mirror: 'yes' });
        await flush();
        expect(ed.tool?.id).toBe('bi');
        ed.pointerMove(scr(100, 0).x, scr(100, 0).y, NO);
        expect(ed.tool?.preview().length).toBe(4);
        click(100, 0);
        click(200, 0);
        const ids = instancesOf(ed.drawing, part);
        expect(ids).toHaveLength(2);
        const e = inst(ids[0] ?? 0);
        expect(e.scale).toBeCloseTo(2);
        expect(e.mirror).toBe(true);
        // Part (30, 0) -> scaled 60, mirrored in part Y (no effect on y = 0), turned 90 deg.
        expect(close(apply(instanceMatrix(ed.drawing, e), { x: 30, y: 0 }), { x: 100, y: 60 })).toBe(true);
        expect(close(apply(instanceMatrix(ed.drawing, e), { x: 0, y: 10 }), { x: 120, y: 0 })).toBe(true);
        ed.escape();
        expect(ed.tool).toBeNull();
    });

    it('takes the options from the command line and rejects a bad scale', async () => {
        const part = await createPart('Plate', 'leave');
        void ed.partCmds.insertDialog(part);
        answerDialog('ok', String(part), { angle: '0', scale: '1', mirror: 'no' });
        await flush();
        expect(ed.tool?.setOption('scale', '0')).toMatch(/greater than zero/);
        expect(ed.tool?.setOption('angle', '45')).toBeNull();
        click(0, 0);
        const [id] = instancesOf(ed.drawing, part);
        const m = instanceMatrix(ed.drawing, inst(id ?? 0));
        expect(Math.atan2(m.b, m.a)).toBeCloseTo(Math.PI / 4);
    });
});

describe('editing a part', () => {
    it('double-click edits in place in the instance frame; clicks map through the screen turn', async () => {
        const part = await createPart('Plate', 'leave');
        const [line0] = [...ed.drawing.entityIds()];
        ed.setSelection([line0 ?? 0]);
        ed.submit('er');
        ed.drawing.transact('inst', (tx) => {
            tx.addEntity({ type: 'partRef', part, b: tx.addPoint(100, 100), d: tx.addPoint(100, 101), scale: 2,
                mirror: false, overrides: {} });
        });
        const root = ed.drawing;
        // The instance is turned 90 degrees: part (15, 0) (middle of the bottom edge) is at
        // world (100, 130).
        const s = scr(100, 130);
        ed.doubleClick(s.x, s.y, NO);
        expect(ed.partCmds.edit?.mode).toBe('place');
        expect(ed.drawing).not.toBe(root);
        expect(ed.drawing.editingPart).toBe(part);
        expect(ed.screenXf).not.toBeNull();
        // The same screen point is now on the part's own bottom edge.
        ed.pointerMove(s.x, s.y, NO);
        expect(ed.cursorWorld && close(ed.cursorWorld, { x: 15, y: 0 }, 1e-6)).toBe(true);
        expect(ed.hover).not.toBeNull();
        expect(ed.toReal(ed.toVirtual(s.x, s.y))).toEqual(expect.objectContaining({ x: expect.closeTo(s.x, 6) as number }));
        // Change the part: delete the hovered edge, then finish (Esc with nothing selected).
        ed.setSelection([ed.hover ?? 0]);
        ed.submit('er');
        ed.escape();
        expect(ed.partCmds.edit).toBeNull();
        expect(ed.drawing).toBe(root);
        expect(ed.screenXf).toBeNull();
        expect(ed.view.scale).toBeCloseTo(1);
        expect(ed.drawing.part(part)?.content.entities).toHaveLength(3);
        // Both instances follow; one undo restores the part.
        expect(ed.drawing.undoLabel).toBe('Edit part Plate');
        ed.drawing.undo();
        expect(ed.drawing.part(part)?.content.entities).toHaveLength(4);
        expect(errors()).toEqual([]);
    });

    it('edits in its own view from the context menu and does not record an unchanged edit', async () => {
        const part = await createPart('Plate', 'instance');
        const items = ed.contextItems().map((i) => i.cmd);
        expect(items).toEqual(expect.arrayContaining(['be', 'partown', 'xp', 'br']));
        const undoBefore = ed.drawing.undoLabel;
        ed.submit('partown');
        await flush();
        expect(ed.partCmds.edit?.mode).toBe('own');
        expect(ed.screenXf).toBeNull();
        expect(ed.contextItems().map((i) => i.cmd)).toContain('partfinish');
        expect(ed.rootDrawing).not.toBe(ed.drawing);
        ed.submit('partfinish');
        expect(ed.partCmds.edit).toBeNull();
        expect(ed.drawing.undoLabel).toBe(undoBefore);
        expect(ed.drawing.part(part)?.content.entities).toHaveLength(4);
    });

    it('a part cannot contain itself while it is edited', async () => {
        const part = await createPart('Plate', 'instance');
        ed.submit('partown');
        await flush();
        expect(() => { ed.drawing.transact('self', (tx) => {
            tx.addEntity({ type: 'partRef', part, b: tx.addPoint(0, 0), d: tx.addPoint(1, 0), scale: 1, mirror: false,
                overrides: {} });
        }); }).toThrow();
        ed.partCmds.finish();
    });
});

describe('part management', () => {
    it('BR sets properties; exposing parameters is checked', async () => {
        const part = await createPart('Plate', 'instance');
        expect(ed.partCmds.setProperties(part, { name: 'Base plate', description: 'd', category: 'A', tags: ['x'],
            exposed: ['nope'] })).toBe(false);
        expect(errors().join()).toMatch(/nope/);
        expect(ed.partCmds.setProperties(part, { name: 'Base plate', description: 'd', category: 'A', tags: ['x'],
            exposed: [] })).toBe(true);
        expect(ed.drawing.part(part)?.name).toBe('Base plate');
    });

    it('BD duplicates, BX deletes (explode or delete instances), BU purges unused parts', async () => {
        const part = await createPart('Plate', 'instance');
        void ed.partCmds.duplicate();
        answerDialog('ok', String(part));
        await flush();
        expect(ed.drawing.parts().map((p) => p.name)).toEqual(['Plate', 'Plate copy']);
        expect(ed.partCmds.purge()).toBe(1);
        expect(ed.drawing.parts().map((p) => p.name)).toEqual(['Plate']);
        expect(ed.partCmds.purge()).toBe(0);
        // Delete, exploding the instance: its lines come back.
        void ed.partCmds.deleteDialog();
        answerDialog('ok', String(part));
        await flush();
        expect(currentDialog()?.text).toMatch(/1 instance/);
        answerDialog('explode');
        await flush();
        expect(ed.drawing.parts()).toHaveLength(0);
        expect([...ed.drawing.entities()].map((e) => e.type)).toEqual(['line', 'line', 'line', 'line']);
        ed.drawing.undo();
        expect(ed.drawing.parts()).toHaveLength(1);
        expect(ed.partCmds.deletePart(part, 'delete')).toBe(true);
        expect([...ed.drawing.entities()]).toHaveLength(0);
    });

    it('XP explodes the selected instance into its geometry', async () => {
        await createPart('Plate', 'instance');
        ed.submit('xp');
        expect([...ed.drawing.entities()].map((e) => e.type)).toEqual(['line', 'line', 'line', 'line']);
        expect(ed.selection.size).toBe(4);
        expect(errors()).toEqual([]);
    });
});

describe('snaps on instance geometry', () => {
    it('end, middle, center, intersection and the base point of a turned instance', async () => {
        await createPart('Plate', 'leave');
        const part = ed.drawing.parts()[0]?.id ?? 0;
        ed.setSelection([...ed.drawing.entityIds()]);
        ed.submit('er');
        // Plate: a 30 x 10 rectangle; an instance at (100, 0), scale 2, turned 90 degrees.
        ed.drawing.transact('inst', (tx) => {
            tx.addEntity({ type: 'partRef', part, b: tx.addPoint(100, 0), d: tx.addPoint(100, 1), scale: 2, mirror: false,
                overrides: {} });
            // A line crossing the instance's bottom edge (part y = 0 is world x = 100).
            tx.addEntity({ type: 'line', p1: tx.addPoint(90, 30), p2: tx.addPoint(110, 30) });
        });
        const at = (mode: SnapMode, x: number, y: number): { x: number; y: number } => snap({
            drawing: ed.drawing, cursor: { x, y }, mode, radius: 2, gridSpacing: 10, base: null, snappable: () => true,
        }).p;
        // Part corner (30, 10) -> scaled (60, 20) -> turned 90 deg: (-20, 60) + (100, 0).
        expect(at('end', 80.5, 59.5)).toEqual({ x: expect.closeTo(80, 9) as number, y: expect.closeTo(60, 9) as number });
        // Middle of the bottom edge: part (15, 0) -> world (100, 30).
        expect(at('middle', 100.4, 31)).toEqual({ x: expect.closeTo(100, 9) as number, y: expect.closeTo(30, 9) as number });
        expect(at('intersection', 100.5, 29.5)).toEqual({ x: expect.closeTo(100, 9) as number, y: expect.closeTo(30, 9) as number });
        // The base point (insertion point).
        expect(at('end', 100.5, 0.5)).toEqual({ x: expect.closeTo(100, 9) as number, y: expect.closeTo(0, 9) as number });
        expect(at('auto', 80.3, 59.8)).toEqual({ x: expect.closeTo(80, 9) as number, y: expect.closeTo(60, 9) as number });
    });

    it('BC can save the new part to a library', async () => {
        const { LibraryCommands } = await import('../../src/app/libCmds');
        const { MemoryLibrary } = await import('../../src/app/library');
        const lib = new MemoryLibrary('Shop');
        const lc = new LibraryCommands(ed, { libraries: () => Promise.resolve([lib]) } as never);
        lc.register((id, label, run) => { ed.commands.set(id, { id, label, run }); });
        await lc.init();
        const ids = rect();
        ed.setSelection(ids);
        ed.submit('bc');
        click(10, 20);
        expect(currentDialog()?.fields?.map((f) => f.key)).toEqual(['name', 'category', 'keep', 'library']);
        answerDialog('ok', undefined, { name: 'Plate', category: 'Plates', keep: 'instance', library: lib.id });
        await flush();
        expect([...lib.files.keys()]).toEqual(['Plates/Plate.p2d']);
        expect(ed.drawing.parts()[0]?.source?.path).toBe('Plates/Plate.p2d');
        expect(lc.manager.entries.map((e) => e.path)).toEqual(['Plates/Plate.p2d']);
    });
});
