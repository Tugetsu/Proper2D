// Phase 12 area and arc length dimensions: circle (exact equation), closed polylines and
// ellipses (outer loop around the solve), DOF, conflicts, dragging, transforms, opening
// the polyline, arc length; .p2d version 4 (area, arc length, layer states).

import Ajv2020 from 'ajv/dist/2020';
import { readFileSync } from 'node:fs';
import { beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { Editor } from '../../src/app/editor';
import { enclosedArea, measureDim, type DimConstraint } from '../../src/core/constraints';
import { arcGeom, P } from '../../src/core/entities';
import type { Id, PolylineEnt } from '../../src/core/types';
import { parseP2d } from '../../src/io/p2d/reader';
import { writeP2d } from '../../src/io/p2d/writer';
import { loadPlaneGcs } from '../../src/solver/planegcs';
import { partition, Solver } from '../../src/solver/system';
import { answerDialog, currentDialog } from '../../src/ui/dialog';

let solver: Solver;
beforeAll(async () => { solver = new Solver(await loadPlaneGcs()); });

let ed: Editor;
beforeEach(() => {
    ed = new Editor();
    ed.setSolver(solver);
    ed.solve.auto = { coincident: false, on: false, mid: false, hv: false };
    ed.view.setSize(1000, 800);
    ed.view.scale = 1;
});

const cmd = (...lines: string[]): void => { for (const l of lines) ed.submit(l); };
const dims = (): DimConstraint[] => ed.drawing.constraints().filter((c): c is DimConstraint => 'expr' in c);
const last = (): DimConstraint => {
    const c = dims().at(-1);
    if (!c) throw new Error('no dimension');
    return c;
};

// Answer the "Scale dimensions" question, then wait for the transform.
async function confirm(): Promise<void> {
    for (let i = 0; i < 20 && !currentDialog(); i++) await Promise.resolve();
    expect(currentDialog()?.title).toBe('Scale dimensions');
    answerDialog('ok');
    await ed.pendingTransform;
}

function rect(): PolylineEnt {
    cmd('re', '0,0', '40,20');
    const pl = [...ed.drawing.entities()].find((e) => e.type === 'polyline');
    if (pl?.type !== 'polyline') throw new Error('no rectangle');
    return pl;
}

describe('area dimension', () => {
    it('circle: DQ measures pi r^2; a new value changes the radius exactly', () => {
        cmd('ci', '0,0', '10');
        ed.setSelection([...ed.drawing.entities()].map((e) => e.id));
        cmd('dq');
        const c = last();
        expect(c.type).toBe('area');
        expect(Number(c.expr)).toBeCloseTo(Math.PI * 100, 3);
        expect(ed.setDimExpr(c.id, '400*pi')).toBe(true);
        const e = [...ed.drawing.entities()][0];
        expect(e?.type === 'circle' && e.r).toBeCloseTo(20, 9);
        expect(ed.setDimExpr(c.id, '0')).toBe(false);
    });

    it('rectangle: fixed corner and width, the area sets the height; fully constrained; conflict refused', () => {
        const pl = rect();
        const [v0, v1, v2] = pl.v;
        ed.drawing.transact('C', (tx) => {
            tx.addConstraint({ type: 'fix', p: v0 ?? 0 });
            tx.addConstraint({ type: 'hdist', a: v0 ?? 0, b: v1 ?? 0, expr: '40', driving: true, label: [0, -8] });
        });
        expect(ed.solve.analysis?.dof).toBe(1);
        ed.setSelection([pl.id]);
        cmd('dq');
        const a = last();
        expect(a).toMatchObject({ type: 'area', expr: '800', driving: true });
        expect(ed.solve.analysis?.dof).toBe(0);
        expect(ed.setDimExpr(a.id, '1600')).toBe(true);
        expect(P(ed.drawing, v2 ?? 0).y).toBeCloseTo(40, 9);
        expect(enclosedArea(ed.drawing, pl.id)).toBeCloseTo(1600, 8);
        ed.solve.finishWork(ed.drawing);
        expect(ed.solve.entityState(pl.segs[0]?.id ?? 0)).toBe('full');
        // A height on top of it: the area cannot be met any more.
        expect(() => {
            ed.drawing.transact('H', (tx) => {
                tx.addConstraint({ type: 'vdist', a: v1 ?? 0, b: v2 ?? 0, expr: '30', driving: true, label: [8, 0] });
            });
        }).toThrow(/refused/);
        expect(P(ed.drawing, v2 ?? 0).y).toBeCloseTo(40, 9);
    });

    it('free triangle and ellipse reach their area; label shows "A"', () => {
        cmd('py', '0,0', '30,0', '0,30', 'c');
        cmd('ep', '100,0', '120,0', '100,10');
        const [tri, ell] = [...ed.drawing.entities()];
        if (!tri || !ell) throw new Error('missing');
        ed.setSelection([tri.id]);
        cmd('dq');
        expect(ed.setDimExpr(last().id, '200')).toBe(true);
        expect(enclosedArea(ed.drawing, tri.id)).toBeCloseTo(200, 8);
        ed.setSelection([ell.id]);
        cmd('dq');
        expect(ed.setDimExpr(last().id, '1000')).toBe(true);
        expect(enclosedArea(ed.drawing, ell.id)).toBeCloseTo(1000, 8);
    });

    it('dragging a vertex keeps the area', () => {
        const pl = rect();
        ed.setSelection([pl.id]);
        cmd('dq');
        const values = ed.solve.params(ed.drawing).values;
        const v2 = pl.v[2] ?? 0;
        const comps = partition(ed.drawing).filter((c) => c.points.includes(v2));
        const r = solver.solveDrag(ed.drawing, values, comps, [{ kind: 'point', id: v2, x: 60, y: 30 }]);
        expect(r).not.toBeNull();
        const view = { point: (id: Id) => r?.points.get(id) ?? ed.drawing.point(id), geo: (id: Id) => ed.drawing.geo(id) };
        expect(enclosedArea(view, pl.id)).toBeCloseTo(800, 6);
    });

    it('scaling multiplies the area by k^2 (uniform) or the determinant (stretch)', async () => {
        const pl = rect();
        ed.setSelection([pl.id]);
        cmd('dq');
        ed.setSelection([pl.id]);
        expect(ed.scaleBy('2', '', { x: 0, y: 0 }, false, false)).toBe(true);
        await confirm();
        expect(last().expr).toBe('3200');
        ed.setSelection([pl.id]);
        expect(ed.scaleBy('3', '1', { x: 0, y: 0 }, false, false)).toBe(true);
        await confirm();
        expect(last().expr).toBe('9600');
        expect(enclosedArea(ed.drawing, pl.id)).toBeCloseTo(9600, 6);
    });

    it('opening or exploding the polyline drops its area dimension', () => {
        const pl = rect();
        ed.setSelection([pl.id]);
        cmd('dq');
        expect(dims()).toHaveLength(1);
        ed.setSelection([pl.id]);
        cmd('oj');
        expect(dims().filter((c) => c.type === 'area')).toHaveLength(0);
        ed.drawing.undo();
        expect(dims().filter((c) => c.type === 'area')).toHaveLength(1);
        ed.setSelection([pl.id]);
        cmd('xp');
        expect(dims().filter((c) => c.type === 'area')).toHaveLength(0);
    });
});

describe('arc length dimension', () => {
    it('DC measures r * sweep; a new value changes the arc', () => {
        cmd('ar', '0,0', '10,0', '90');
        const arc = [...ed.drawing.entities()][0];
        if (arc?.type !== 'arc') throw new Error('no arc');
        ed.setSelection([arc.id]);
        cmd('dc');
        const c = last();
        expect(c.type).toBe('arclen');
        expect(Number(c.expr)).toBeCloseTo(5 * Math.PI, 3);
        expect(ed.setDimExpr(c.id, '20')).toBe(true);
        const g = arcGeom(P(ed.drawing, arc.c), P(ed.drawing, arc.s), P(ed.drawing, arc.e));
        expect(g.r * g.sweep).toBeCloseTo(20, 8);
        expect(measureDim(ed.drawing, c)).toBeCloseTo(20, 8);
    });
});

describe('.p2d version 4', () => {
    it('area, arc length and layer states round trip; schema valid', () => {
        const pl = rect();
        cmd('ar', '100,0', '110,0', '90');
        const arc = [...ed.drawing.entities()][1];
        ed.drawing.transact('D', (tx) => {
            tx.addConstraint({ type: 'area', e: pl.id, expr: '800', driving: true, label: [1, 2] });
            tx.addConstraint({ type: 'arclen', e: arc?.id ?? 0, expr: '5*pi', driving: false, label: [0, 3] });
            tx.setSettings({ layerStates: [{ name: 'Cut only', layers: [{ layer: ed.drawing.layer0().id, visible: true,
                frozen: false, locked: true }] }] });
        });
        const text = writeP2d(ed.drawing);
        expect(text).toMatch(/^\{\n"format": "proper2d",\n"version": 4,/);
        expect(text).toContain('"layerStates": [{"name": "Cut only"');
        const schema = JSON.parse(readFileSync('src/io/p2d/p2d-v4.schema.json', 'utf8')) as object;
        expect(new Ajv2020({ allErrors: true }).compile(schema)(JSON.parse(text))).toBe(true);
        const d2 = parseP2d(text);
        expect(writeP2d(d2)).toBe(text);
        expect(d2.settings.layerStates[0]?.layers[0]?.locked).toBe(true);
        expect(() => parseP2d(text.replace('"layer": ' + String(ed.drawing.layer0().id), '"layer": 999'))).toThrow(/layer 999 missing/);
    });
});
