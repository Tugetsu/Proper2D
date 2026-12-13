// Phase 8 core: part definitions, instances (placement, overrides, solve cache, rigid
// transforms, constraints on base / direction points), explode, nesting, cycles, layer "0".

import { beforeAll, describe, expect, it } from 'vitest';
import { Editor } from '../../src/app/editor';
import { Drawing, type Tx } from '../../src/core/drawing';
import { distToShape, shapeBox } from '../../src/core/geom';
import {
    addInstance, contentFromSelection, evalPart, explodeInstance, instanceEval, instanceItems, instanceMatrix, overrideValues,
    usedParts,
} from '../../src/core/parts';
import { apply, applyTransform, mirror, planTransform, rotate, scale } from '../../src/core/transform';
import type { Id, PartRefEnt, Pt } from '../../src/core/types';
import { loadPlaneGcs } from '../../src/solver/planegcs';
import { Solver } from '../../src/solver/system';

let solver: Solver;
beforeAll(async () => { solver = new Solver(await loadPlaneGcs()); });

function editor(): Editor {
    const ed = new Editor();
    ed.setSolver(solver);
    return ed;
}

const close = (a: Pt, b: Pt, eps = 1e-6): boolean => Math.hypot(a.x - b.x, a.y - b.y) < eps;

// A w x 10 rectangle at (10, 20) built from 4 lines with H/V constraints and a driving
// width w (parameter) and height 10.
function rect(tx: Tx): { lines: Id[]; corner: Id[] } {
    const c = [[10, 20], [40, 20], [40, 30], [10, 30]].map(([x = 0, y = 0]) => tx.addPoint(x, y));
    const lines = c.map((p, i) => tx.addEntity({ type: 'line', p1: p, p2: c[(i + 1) % 4] ?? p }));
    lines.forEach((l, i) => tx.addConstraint({ type: i % 2 ? 'ver' : 'hor', l }));
    tx.addConstraint({ type: 'hdist', a: c[0] ?? 0, b: c[1] ?? 0, expr: 'w', driving: true, label: [0, -5] });
    tx.addConstraint({ type: 'vdist', a: c[1] ?? 0, b: c[2] ?? 0, expr: '10', driving: true, label: [5, 0] });
    return { lines, corner: c };
}

// Drawing with a "Plate" part made from the rectangle (base at its lower left corner),
// w exposed (default 30), and the rectangle replaced by nothing.
function withPart(ed: Editor): { part: Id } {
    const d = ed.drawing;
    let part = 0;
    d.transact('Params', (tx) => { tx.setParams([{ name: 'w', expr: '30' }]); });
    d.transact('Rect', (tx) => {
        const r = rect(tx);
        tx.addConstraint({ type: 'fix', p: r.corner[0] ?? 0 }); // Anchored at the base point: it grows to +x
    });
    const ids = [...d.entityIds()];
    const { content, linking } = contentFromSelection(d, ids, { x: 10, y: 20 });
    expect(linking).toEqual([]);
    d.transact('Part', (tx) => {
        part = tx.addPart({ name: 'Plate', description: '', category: 'Test', tags: [], exposed: ['w'], content, source: null });
        tx.removeEntities(ids);
    });
    return { part };
}

const inst = (d: Drawing, id: Id): Readonly<PartRefEnt> => {
    const e = d.entity(id);
    if (e?.type !== 'partRef') throw new Error('not an instance');
    return e;
};

describe('part definition from a selection', () => {
    it('takes geometry (base point at the origin), inner constraints, used parameters and layers', () => {
        const ed = editor();
        const d = ed.drawing;
        d.transact('Params', (tx) => { tx.setParams([{ name: 'w', expr: '30' }, { name: 'other', expr: '1' }]); });
        let outside = 0;
        d.transact('Rect', (tx) => {
            const r = rect(tx);
            const p = tx.addPoint(100, 100);
            outside = tx.addEntity({ type: 'point', p });
            tx.addConstraint({ type: 'dist', a: r.corner[0] ?? 0, b: p, expr: '50', driving: false, label: [0, 0] });
        });
        const ids = [...d.entityIds()].filter((id) => id !== outside);
        const { content, linking } = contentFromSelection(d, ids, { x: 10, y: 20 });
        expect(linking).toHaveLength(1);
        expect(content.entities).toHaveLength(4);
        expect(content.constraints.map((c) => c.type).sort()).toEqual(['hdist', 'hor', 'hor', 'vdist', 'ver', 'ver']);
        expect(content.params).toEqual([{ name: 'w', expr: '30' }]);
        expect(content.layers.map((l) => l.name)).toEqual(['0']);
        expect(content.points.map((p) => [p.x, p.y])).toEqual([[0, 0], [30, 0], [30, 10], [0, 10]]);
    });

    it('part records are undoable; names must be unique; a used part cannot be removed', () => {
        const ed = editor();
        const d = ed.drawing;
        const { part } = withPart(ed);
        expect(d.part(part)?.name).toBe('Plate');
        expect(() => { d.transact('Dup', (tx) => {
            tx.addPart({ name: 'Plate', description: '', category: '', tags: [], exposed: [], content: d.part(part)?.content
                ?? never(), source: null });
        }); }).toThrow(/Duplicate part name/);
        d.transact('Insert', (tx) => { addInstance(tx, part, { x: 0, y: 0 }); });
        expect(() => { d.transact('Del', (tx) => { tx.removePart(part); }); }).toThrow(/in use/);
        d.undo();
        d.undo();
        expect(d.part(part)).toBeUndefined();
        d.redo();
        expect(d.part(part)?.name).toBe('Plate');
    });
});

function never(): never { throw new Error('missing'); }

describe('instances', () => {
    it('placement: base, rotation by the direction point, uniform scale, mirror (part Y flipped first)', () => {
        const ed = editor();
        const d = ed.drawing;
        const { part } = withPart(ed);
        let id = 0;
        d.transact('Insert', (tx) => { id = addInstance(tx, part, { x: 100, y: 50 }, { angle: Math.PI / 2, scale: 2, mirror: true }); });
        const e = inst(d, id);
        expect(Math.hypot(d.point(e.d)?.x ?? 0 - 100, (d.point(e.d)?.y ?? 0) - 50)).toBeGreaterThan(0);
        const m = instanceMatrix(d, e);
        // Part point (30, 10): mirror -> (30, -10), scale 2 -> (60, -20), rotate 90 -> (20, 60), + base.
        expect(close(apply(m, { x: 30, y: 10 }), { x: 120, y: 110 })).toBe(true);
        const items = instanceItems(d, e);
        expect(items).toHaveLength(4);
        const b = items.map((it) => shapeBox(it.shape)).reduce((a, x) => ({
            minX: Math.min(a.minX, x.minX), minY: Math.min(a.minY, x.minY), maxX: Math.max(a.maxX, x.maxX), maxY: Math.max(a.maxY, x.maxY),
        }));
        expect(b.minX).toBeCloseTo(100, 9);
        expect(b.maxX).toBeCloseTo(120, 9);
        expect(b.minY).toBeCloseTo(50, 9);
        expect(b.maxY).toBeCloseTo(110, 9);
    });

    it('overrides: solved once per distinct value set and shared; bad values keep the default and report', () => {
        const ed = editor();
        const d = ed.drawing;
        const { part } = withPart(ed);
        const ids: Id[] = [];
        d.transact('Insert', (tx) => {
            ids.push(addInstance(tx, part, { x: 0, y: 0 }, { overrides: { w: '50' } }));
            ids.push(addInstance(tx, part, { x: 0, y: 100 }, { overrides: { w: '25*2' } }));
            ids.push(addInstance(tx, part, { x: 0, y: 200 }));
            ids.push(addInstance(tx, part, { x: 0, y: 300 }, { overrides: { w: '-5' } }));
        });
        const [a, b, c, bad] = ids.map((id) => inst(d, id));
        if (!a || !b || !c || !bad) throw new Error('instances');
        const ea = instanceEval(d, a), eb = instanceEval(d, b), ec = instanceEval(d, c);
        expect(ea).toBe(eb); // Same values (50): one solve, shared
        expect(ea).not.toBe(ec);
        expect(ea.ok).toBe(true);
        const xs = [...ea.drawing.points.values()].map((p) => p.x);
        expect(Math.max(...xs)).toBeCloseTo(50, 6);
        expect(Math.max(...[...ec.drawing.points.values()].map((p) => p.x))).toBeCloseTo(30, 9);
        // Width -5 flips the rectangle; a value the solver can reach is fine, so check an
        // impossible one through the evaluation directly: unknown parameter in an override.
        expect(overrideValues(d, { ...a, overrides: { w: 'nope' } }).errors[0]).toMatch(/Unknown parameter/);
        // Overrides may use the drawing's parameters.
        d.transact('W2', (tx) => { tx.setParams([...d.params, { name: 'big', expr: '70' }]); });
        d.transact('Ov', (tx) => { tx.updateEntity(a.id, { overrides: { w: 'big' } }); });
        expect(Math.max(...[...instanceEval(d, inst(d, a.id)).drawing.points.values()].map((p) => p.x))).toBeCloseTo(70, 6);
        // Same values from another drawing parameter set: still one cache entry per values.
        expect(evalPart(d, part, new Map([['w', 70]]))).toBe(instanceEval(d, inst(d, a.id)));
    });

    it('move / rotate / scale / mirror keep the instance rigid (direction point 1 mm from the base)', () => {
        const ed = editor();
        const d = ed.drawing;
        const { part } = withPart(ed);
        let id = 0;
        d.transact('Insert', (tx) => { id = addInstance(tx, part, { x: 10, y: 0 }); });
        const run = (m: Parameters<typeof applyTransform>[1]): void => {
            d.transact('T', (tx) => {
                applyTransform(tx, m, planTransform(d, [id], m), { scaleDims: true, drop: true, dropLinking: false });
            });
        };
        const corner = (): Pt => apply(instanceMatrix(d, inst(d, id)), { x: 30, y: 10 });
        run(rotate(Math.PI / 2));
        expect(close(corner(), { x: -10, y: 40 })).toBe(true);
        run(scale(3));
        expect(inst(d, id).scale).toBeCloseTo(3, 12);
        expect(close(corner(), { x: -30, y: 120 })).toBe(true);
        run(mirror({ x: 0, y: 0 }, { x: 0, y: 1 })); // Across the Y axis
        expect(inst(d, id).mirror).toBe(true);
        expect(close(corner(), { x: 30, y: 120 })).toBe(true);
        const e = inst(d, id), b = d.point(e.b), q = d.point(e.d);
        expect(Math.hypot((q?.x ?? 0) - (b?.x ?? 0), (q?.y ?? 0) - (b?.y ?? 0))).toBeCloseTo(1, 12);
    });

    it('constraints attach to the base and direction points; an instance has 3 DOF', () => {
        const ed = editor();
        const d = ed.drawing;
        const { part } = withPart(ed);
        let id = 0;
        d.transact('Insert', (tx) => { id = addInstance(tx, part, { x: 10, y: 5 }, { angle: 0.3 }); });
        const e = inst(d, id);
        d.transact('Fix', (tx) => {
            const o = tx.addPoint(0, 0);
            tx.addEntity({ type: 'point', p: o });
            tx.addConstraint({ type: 'fix', p: o });
            tx.addConstraint({ type: 'hdist', a: o, b: e.b, expr: '20', driving: true, label: [0, 0] });
        });
        expect(d.point(e.b)?.x).toBeCloseTo(20, 9);
        expect(ed.solve.analysis?.dof).toBe(2); // y and rotation left
        d.transact('Rot', (tx) => { tx.addConstraint({ type: 'horp', a: e.b, b: e.d }); });
        const b = d.point(e.b), q = d.point(e.d);
        expect(Math.hypot((q?.x ?? 0) - (b?.x ?? 0), (q?.y ?? 0) - (b?.y ?? 0))).toBeCloseTo(1, 9);
        expect(Math.abs((q?.y ?? 0) - (b?.y ?? 0))).toBeLessThan(1e-9);
        expect(ed.solve.analysis?.dof).toBe(1);
    });
});

describe('explode, nesting, layers', () => {
    it('explode: a plain copy placed like the instance, parameters renamed, overrides kept, dims scaled', () => {
        const ed = editor();
        const d = ed.drawing;
        const { part } = withPart(ed);
        let id = 0;
        d.transact('Insert', (tx) => { id = addInstance(tx, part, { x: 100, y: 0 }, { angle: Math.PI / 2, scale: 2, overrides: { w: '40' } }); });
        const items = instanceItems(d, inst(d, id)).map((it) => it.shape);
        let r: ReturnType<typeof explodeInstance> | null = null;
        d.transact('Explode', (tx) => { r = explodeInstance(tx, id); });
        const res = r as ReturnType<typeof explodeInstance> | null;
        if (!res) throw new Error('no result');
        expect(d.entity(id)).toBeUndefined();
        expect(res.entities).toHaveLength(4);
        expect(res.params).toEqual(['w_2']);
        expect(d.params.find((p) => p.name === 'w_2')?.expr).toBe('40');
        // Same geometry as the instance showed.
        for (const eid of res.entities) {
            const e = d.entity(eid);
            if (e?.type !== 'line') throw new Error('line');
            for (const pid of [e.p1, e.p2]) {
                const p = d.point(pid) ?? never();
                expect(Math.min(...items.map((s) => distToShape(p, s)))).toBeLessThan(1e-6);
            }
        }
        // Rotation by 90 degrees: H <-> V kept; the width dimension doubles as an expression.
        const types = d.constraints().filter((c) => !c.disabled).map((c) => c.type).sort();
        expect(types).toEqual(['fix', 'hdist', 'hor', 'hor', 'vdist', 'ver', 'ver']);
        const wdim = d.constraints().find((c) => c.type === 'vdist' && 'expr' in c && c.expr.includes('w_2'));
        expect(wdim && 'expr' in wdim ? wdim.expr : '').toBe('(w_2)*2');
        expect(res.dropped).toBe(0);
        expect(ed.solve.analysis?.ok).toBe(true);
    });

    it('nested parts are drawn through both placements; a part cannot contain itself', () => {
        const ed = editor();
        const d = ed.drawing;
        const { part } = withPart(ed);
        let outer = 0, id = 0;
        d.transact('Outer', (tx) => {
            const inner = addInstance(tx, part, { x: 5, y: 0 });
            const { content } = contentFromSelection(tx.drawing, [inner], { x: 0, y: 0 });
            outer = tx.addPart({ name: 'Two', description: '', category: '', tags: [], exposed: [], content, source: null });
            tx.removeEntities([inner]);
            id = addInstance(tx, outer, { x: 100, y: 0 }, { angle: Math.PI });
        });
        expect(usedParts(d)).toEqual(new Set([outer, part]));
        const items = instanceItems(d, inst(d, id));
        expect(items).toHaveLength(4);
        // Part point (0, 0) of Plate sits at (5, 0) in Two, then rotated 180 about (100, 0).
        const pts = items.flatMap((it) => (it.shape.k === 'seg' ? [it.shape.a, it.shape.b] : []));
        expect(pts.some((p) => close(p, { x: 95, y: 0 }))).toBe(true);
        expect(pts.some((p) => close(p, { x: 65, y: -10 }))).toBe(true);
        // Plate's content may not get an instance of Two (which contains Plate).
        const plate = d.part(part) ?? never();
        expect(() => { d.transact('Cycle', (tx) => {
            const c = structuredClone(plate.content);
            c.points.push({ id: 9001, x: 0, y: 0 }, { id: 9002, x: 1, y: 0 });
            c.entities.push({ id: 9003, type: 'partRef', part: outer, b: 9001, d: 9002, scale: 1, mirror: false, overrides: {},
                layer: c.layers[0]?.id ?? 0, color: 'bylayer', linetype: 'bylayer', lineweight: 'bylayer', ltscale: 1,
                construction: false, locked: false });
            tx.updatePart(part, { content: c });
        }); }).toThrow(/contains itself/);
        // A drawing editing Plate refuses an instance of Two as well.
        const edit = new Drawing(undefined, { partsFrom: d, editingPart: part });
        expect(() => { edit.transact('Insert', (tx) => { addInstance(tx, outer, { x: 0, y: 0 }); }); }).toThrow(/contain itself/);
    });

    it('layer "0" in a part takes the instance layer; other layers keep their own (by name)', () => {
        const ed = editor();
        const d = ed.drawing;
        let part = 0, id = 0, cut = 0, red = 0;
        d.transact('Setup', (tx) => {
            cut = tx.addLayer({ ...structuredClone(d.layer0()), name: 'Cut' });
            red = tx.addLayer({ ...structuredClone(d.layer0()), name: 'Red', color: '#ff0000' });
            const a = tx.addPoint(0, 0), b = tx.addPoint(10, 0), c = tx.addPoint(0, 5);
            const l0 = tx.addEntity({ type: 'line', p1: a, p2: b, layer: d.layer0().id });
            const l1 = tx.addEntity({ type: 'line', p1: a, p2: c, layer: cut });
            const { content } = contentFromSelection(tx.drawing, [l0, l1], { x: 0, y: 0 });
            part = tx.addPart({ name: 'L', description: '', category: '', tags: [], exposed: [], content, source: null });
            tx.removeEntities([l0, l1]);
            id = addInstance(tx, part, { x: 0, y: 0 }, { layer: red });
        });
        const items = instanceItems(d, inst(d, id));
        expect(items.map((it) => it.layer?.name)).toEqual(['Red', 'Cut']);
    });
});
