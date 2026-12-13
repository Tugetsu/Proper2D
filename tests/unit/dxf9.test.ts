// Phase 9 DXF export (SPEC 14): R2000 (default) with LWPOLYLINE, ELLIPSE, SPLINE, true
// color and lineweights; R12 option with curves as polylines; options selection only,
// all layers, curves to polylines within a tolerance, part instances as BLOCK / INSERT.
// Every file is read back by ezdxf (audit without errors) and its geometry compared with
// the drawing's.

import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { Drawing } from '../../src/core/drawing';
import { addEllipse } from '../../src/core/ellipse';
import { entityShape } from '../../src/core/entities';
import { BUNDLED_FONTS, loadFontFile, registerFont } from '../../src/core/fonts';
import { distToShape, type Shape } from '../../src/core/geom';
import { interpolate } from '../../src/core/nurbs';
import { addInstance, contentFromSelection, explodedCopy, setPartSolver } from '../../src/core/parts';
import { addSpline } from '../../src/core/spline';
import type { Entity, Id } from '../../src/core/types';
import { importDxf, parseDxf } from '../../src/io/dxf/reader';
import { writeDxf, type DxfExportOptions } from '../../src/io/dxf/writer';
import { partSolver } from '../../src/solver/partSolve';
import { loadPlaneGcs } from '../../src/solver/planegcs';
import { Solver } from '../../src/solver/system';
import { addArc, addCircle, addLine, addPointEntity, addPolyline } from '../../src/tools/create';

const tmp = mkdtempSync(join(tmpdir(), 'p2d-dxf9-'));
afterAll(() => { rmSync(tmp, { recursive: true, force: true }); });
beforeAll(async () => {
    for (const b of BUNDLED_FONTS) {
        const buf = readFileSync('assets/fonts/' + b.file);
        registerFont(await loadFontFile(b.file, buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength), b.name));
    }
    setPartSolver(partSolver(new Solver(await loadPlaneGcs())));
});
afterAll(() => { setPartSolver(null); });

// ezdxf reads the file: version, audit errors, model space entity types and attributes,
// block names, and every curve flattened (INSERTs expanded with exact matrices).
const EZ = `
import ezdxf, sys, json
from ezdxf import path as ezpath
from ezdxf.math import Matrix44
doc = ezdxf.readfile(sys.argv[1])
aud = doc.audit()
def pts_of(e, m, out):
    t = e.dxftype()
    if t == 'INSERT':
        mi = e.matrix44() @ m
        for v in doc.blocks[e.dxf.name]:
            pts_of(v, mi, out)
    elif t in ('TEXT', 'POINT'):
        return
    else:
        out.append([[v.x, v.y] for v in m.transform_vertices(flat(e))])
# Points exactly on the curves (ezdxf paths would approximate arcs by Bezier pieces).
def flat(e):
    t = e.dxftype()
    if t == 'LINE':
        return [e.dxf.start, e.dxf.end]
    if t in ('CIRCLE', 'ARC', 'ELLIPSE', 'SPLINE'):
        return list(e.flattening(0.001))
    if t in ('LWPOLYLINE', 'POLYLINE'):
        pts = []
        for v in e.virtual_entities():
            pts += flat(v)
        return pts
    return list(ezpath.make_path(e).flattening(0.001))
geo = []
ents = []
for e in doc.modelspace():
    pts_of(e, Matrix44(), geo)
    r = {'t': e.dxftype(), 'layer': e.dxf.layer, 'color': e.dxf.get('color', 256), 'lw': e.dxf.get('lineweight', -1),
         'tc': e.dxf.get('true_color', None)}
    if r['t'] == 'INSERT':
        r.update(name=e.dxf.name, sx=e.dxf.xscale, sy=e.dxf.yscale, rot=e.dxf.rotation)
    ents.append(r)
blocks = sorted(b.name for b in doc.blocks if not b.name.startswith('*'))
layers = {l.dxf.name: {'color': l.dxf.color, 'tc': l.dxf.get('true_color', None), 'lw': l.dxf.lineweight,
          'lt': l.dxf.linetype} for l in doc.layers}
print(json.dumps({'ver': doc.dxfversion, 'errors': len(aud.errors), 'fixes': len(aud.fixes), 'ents': ents,
    'geo': geo, 'blocks': blocks, 'layers': layers}))
`;

interface EzEnt { t: string; layer: string; color: number; lw: number; tc: number | null; name?: string; sx?: number;
    sy?: number; rot?: number }
interface EzOut { ver: string; errors: number; fixes: number; ents: EzEnt[]; geo: number[][][]; blocks: string[];
    layers: Record<string, { color: number; tc: number | null; lw: number; lt: string }> }

function ez(d: Drawing, opts: DxfExportOptions = {}, name = 'out.dxf'): { out: EzOut; text: string; entities: number;
    skipped: number; blocks: number } {
    const r = writeDxf(d, opts);
    const file = join(tmp, name);
    writeFileSync(file, r.text);
    const p = spawnSync('python', ['-P', '-c', EZ, file], { encoding: 'utf8', maxBuffer: 1 << 28 });
    if (p.status !== 0) throw new Error('python failed: ' + p.stderr);
    return { out: JSON.parse(p.stdout) as EzOut, text: r.text, entities: r.entities, skipped: r.skipped, blocks: r.blocks };
}

// Largest distance of ezdxf's points from the drawing's exported geometry.
function worstOff(d: Drawing, geo: readonly number[][][], keep: (e: Readonly<Entity>) => boolean = () => true): number {
    const x = explodedCopy(d);
    const shapes: Shape[] = [...x.entities()].filter((e) => e.type !== 'text' && e.type !== 'point' && keep(e))
        .map((e) => entityShape(x, e));
    let worst = 0;
    for (const p of geo) {
        for (const [px = 0, py = 0] of p) {
            let best = Infinity;
            for (const s of shapes) best = Math.min(best, distToShape({ x: px, y: py }, s));
            worst = Math.max(worst, best);
        }
    }
    return worst;
}

const layer = (d: Drawing, name: string, patch: Record<string, unknown> = {}): Id => {
    let id = 0;
    d.transact('layer', (tx) => { id = tx.addLayer({ ...structuredClone(d.layer0()), name, ...patch }); });
    return id;
};

// Drawing with every entity kind on a few layers.
function sample(): { d: Drawing; ids: Record<string, Id> } {
    const d = new Drawing();
    const cut = layer(d, 'Cut', { color: '#ff0000', lineweight: 0.5, linetype: 'DASHED' });
    const engrave = layer(d, 'Engrave', { color: '#123456' });
    const noexp = layer(d, 'Notes', { export: false });
    const hidden = layer(d, 'Hidden', { visible: false });
    const ids: Record<string, Id> = {};
    d.transact('s', (tx) => {
        ids['line'] = addLine(tx, { x: 0, y: 0 }, { x: 10, y: 0 });
        ids['circle'] = addCircle(tx, { x: 20, y: 0 }, 3);
        ids['arc'] = addArc(tx, { x: 30, y: 0 }, 4, 0.3, 2.5);
        ids['poly'] = addPolyline(tx, [{ x: 0, y: 10 }, { x: 10, y: 10 }, { x: 10, y: 20 }, { x: 0, y: 20 }], [0, 0.5, 0, -0.3], true);
        ids['ell'] = addEllipse(tx, { c: { x: 50, y: 0 }, a: 6, b: 2, rot: 0.4 });
        ids['ellArc'] = addEllipse(tx, { c: { x: 70, y: 0 }, a: 5, b: 3, rot: -0.2, t0: 0.5, t1: 4 });
        ids['spline'] = addSpline(tx, interpolate([{ x: 0, y: 30 }, { x: 5, y: 36 }, { x: 10, y: 31 }, { x: 15, y: 35 }]), null);
        const v = [tx.addPoint(20, 30), tx.addPoint(30, 30), tx.addPoint(40, 35)];
        ids['bezier'] = tx.addEntity({ type: 'polyline', v, closed: false, segs: [{ k: 'cubic', h1: tx.addPoint(23, 36),
            h2: tx.addPoint(27, 36) }, { k: 'line' }] });
        ids['point'] = addPointEntity(tx, { x: 5, y: 5 });
        ids['text'] = tx.addEntity({ type: 'text', p: tx.addPoint(0, 50), text: 'Hi', font: 'Hershey Roman Simplex',
            fontKind: 'single', height: 5, angle: 0, spacing: 0, lineSpacing: 1, halign: 'left', valign: 'baseline' });
        ids['note'] = addLine(tx, { x: 0, y: 60 }, { x: 5, y: 60 });
        ids['hid'] = addLine(tx, { x: 0, y: 70 }, { x: 5, y: 70 });
        ids['cons'] = addLine(tx, { x: 0, y: 80 }, { x: 5, y: 80 });
        tx.updateEntity(ids['line'], { layer: cut, lineweight: 0.35 });
        tx.updateEntity(ids['circle'], { layer: engrave, color: '#00aa11' });
        tx.updateEntity(ids['arc'], { color: 3 });
        tx.updateEntity(ids['note'], { layer: noexp });
        tx.updateEntity(ids['hid'], { layer: hidden });
        tx.updateEntity(ids['cons'], { construction: true });
    });
    return { d, ids };
}

describe('DXF R2000 export (Phase 9)', () => {
    it('R2000 by default: ezdxf audit clean; native LWPOLYLINE, ELLIPSE, SPLINE; same geometry', () => {
        const { d } = sample();
        const r = ez(d);
        expect(r.out.ver).toBe('AC1015');
        expect(r.out.errors).toBe(0);
        expect(r.skipped).toBe(3); // Non-exportable layer, hidden layer, construction entity
        const types = r.out.ents.map((e) => e.t);
        expect(types).toEqual(['LINE', 'CIRCLE', 'ARC', 'LWPOLYLINE', 'ELLIPSE', 'ELLIPSE', 'SPLINE', 'SPLINE', 'LWPOLYLINE',
            'POINT', 'TEXT']);
        expect(worstOff(d, r.out.geo, (e) => e.layer !== d.layerByName('Notes')?.id && !e.construction
            && e.layer !== d.layerByName('Hidden')?.id)).toBeLessThan(1e-6);
        // Attributes: layer, true color, ACI, lineweight.
        const [line, circle, arc] = r.out.ents;
        expect(line).toMatchObject({ layer: 'Cut', lw: 35 });
        expect(circle).toMatchObject({ layer: 'Engrave', tc: 0x00aa11 });
        expect(arc?.color).toBe(3);
        expect(r.out.layers['Cut']).toMatchObject({ color: 1, lw: 50, lt: 'DASHED' });
        expect(r.out.layers['Engrave']?.tc).toBe(0x123456);
        expect(/[^\x20-\x7e\n]/.test(r.text)).toBe(false);
    });

    it('options: all layers, selection only, curves as polylines within the tolerance', () => {
        const { d, ids } = sample();
        const all = ez(d, { allLayers: true });
        expect(all.skipped).toBe(2); // Hidden layer and construction entity still out
        expect(all.out.ents.some((e) => e.layer === 'Notes')).toBe(true);
        const sel = ez(d, { selection: [ids['circle'] ?? 0, ids['spline'] ?? 0] });
        expect(sel.out.ents.map((e) => e.t)).toEqual(['CIRCLE', 'SPLINE']);
        const tol = 0.05;
        const flat = ez(d, { curveTol: tol });
        expect(flat.out.errors).toBe(0);
        expect(flat.out.ents.map((e) => e.t).filter((t) => t === 'SPLINE' || t === 'ELLIPSE')).toEqual([]);
        // Vertices on the curves; chords within the tolerance (ezdxf points of the chords).
        expect(worstOff(d, flat.out.geo, (e) => e.layer !== d.layerByName('Notes')?.id && !e.construction
            && e.layer !== d.layerByName('Hidden')?.id)).toBeLessThan(tol * 1.05);
    });

    it('R12 option: no ELLIPSE / SPLINE / LWPOLYLINE; ezdxf audit clean; same geometry within 0.01 mm', () => {
        const { d } = sample();
        const r = ez(d, { version: 'R12' });
        expect(r.out.ver).toBe('AC1009');
        expect(r.out.errors).toBe(0);
        expect(r.out.ents.map((e) => e.t)).toEqual(['LINE', 'CIRCLE', 'ARC', 'POLYLINE', 'POLYLINE', 'POLYLINE', 'POLYLINE',
            'POLYLINE', 'POINT', 'TEXT']);
        expect(worstOff(d, r.out.geo, (e) => e.layer !== d.layerByName('Notes')?.id && !e.construction
            && e.layer !== d.layerByName('Hidden')?.id)).toBeLessThan(0.0105);
    });

    it('round trip: our R2000 file imports back to the same geometry', () => {
        const { d } = sample();
        const text = writeDxf(d).text;
        const d2 = new Drawing();
        const { report } = importDxf(d2, parseDxf(text), 1);
        expect(report.skipped).toBe(0);
        expect(report.unsupported.size).toBe(0);
        const types = [...d2.entities()].map((e) => e.type);
        expect(types).toEqual(['line', 'circle', 'arc', 'polyline', 'ellipse', 'ellipseArc', 'spline', 'spline', 'polyline',
            'point', 'text']);
        // Every exported shape of d lies on d2's geometry.
        const shapes2 = [...d2.entities()].filter((e) => e.type !== 'text' && e.type !== 'point').map((e) => entityShape(d2, e));
        for (const id of ['line', 'circle', 'arc', 'poly', 'ell', 'ellArc', 'spline']) {
            const e = [...d.entities()].find((x) => x.id === sample().ids[id]) ?? null;
            if (!e) continue;
            const s = entityShape(d, e);
            const probe = s.k === 'circle' ? { x: s.c.x + s.r, y: s.c.y } : s.k === 'seg' ? s.a : null;
            if (probe) expect(Math.min(...shapes2.map((q) => distToShape(probe, q)))).toBeLessThan(1e-9);
        }
    });
});

describe('DXF export of part instances (Phase 9)', () => {
    // Part Hole (circle, exposed d), part Pair (two Holes, one with an override), and
    // instances: Pair mirrored, rotated and scaled; Hole with another override; Hole default.
    function parts(): Drawing {
        const d = new Drawing();
        d.transact('Setup', (tx) => {
            tx.setParams([{ name: 'd', expr: '3.2' }]);
            const cut = tx.addLayer({ ...structuredClone(d.layer0()), name: 'Cut', color: '#ff0000' });
            const c = tx.addPoint(5, 5);
            const circle = tx.addEntity({ type: 'circle', c, r: 1.6, layer: cut });
            const slot = addPolyline(tx, [{ x: 3, y: 2 }, { x: 7, y: 2 }], [0.4, 0], false);
            tx.addConstraint({ type: 'dia', e: circle, expr: 'd', driving: true, label: [2, 2] });
            const hole = tx.addPart({ name: 'Hole', description: '', category: '', tags: [], exposed: ['d'],
                content: contentFromSelection(tx.drawing, [circle, slot], { x: 5, y: 5 }).content, source: null });
            tx.removeEntities([circle, slot]);
            tx.setParams([]);
            const a = addInstance(tx, hole, { x: 0, y: 0 });
            const b = addInstance(tx, hole, { x: 10, y: 0 }, { overrides: { d: '5' } });
            const pair = tx.addPart({ name: 'Pair', description: '', category: '', tags: [], exposed: [],
                content: contentFromSelection(tx.drawing, [a, b], { x: 0, y: 0 }).content, source: null });
            tx.removeEntities([a, b]);
            addInstance(tx, pair, { x: 100, y: 50 }, { angle: 0.5, scale: 2, mirror: true });
            addInstance(tx, hole, { x: -20, y: 0 }, { overrides: { d: '6' } });
            addInstance(tx, hole, { x: -40, y: 0 });
            addInstance(tx, hole, { x: -60, y: 0 }, { angle: 1 });
        });
        return d;
    }

    it('exploded by default: no INSERT; the geometry of the instances', () => {
        const d = parts();
        const r = ez(d);
        expect(r.out.errors).toBe(0);
        expect(r.out.ents.some((e) => e.t === 'INSERT')).toBe(false);
        expect(r.out.blocks).toEqual([]);
        expect(worstOff(d, r.out.geo)).toBeLessThan(1e-6);
    });

    it('BLOCK / INSERT option: one block per part and parameter values; ezdxf expands to the same geometry', () => {
        const d = parts();
        const r = ez(d, { blocks: true });
        expect(r.out.errors).toBe(0);
        // Hole (default d, used by Pair and two instances), Hole d=5 (in Pair), Hole d=6, Pair.
        expect(r.out.blocks).toEqual(['Hole', 'Hole_2', 'Hole_3', 'Pair']);
        expect(r.blocks).toBe(4);
        const ins = r.out.ents.filter((e) => e.t === 'INSERT');
        expect(ins).toHaveLength(4);
        const pair = ins.find((e) => e.name === 'Pair');
        expect(pair).toMatchObject({ sx: 2, sy: -2 });
        expect(pair?.rot).toBeCloseTo(0.5 * 180 / Math.PI, 9);
        expect(worstOff(d, r.out.geo)).toBeLessThan(1e-6);
        // Our own importer reads the blocks back as parts with the same geometry.
        const d2 = new Drawing();
        const { report } = importDxf(d2, parseDxf(r.text), 1);
        expect(report.parts).toBe(4);
        expect(report.instances).toBeGreaterThanOrEqual(4);
        expect(worstOff(d2, r.out.geo)).toBeLessThan(1e-6);
    });

    it('BLOCK / INSERT in R12 too', () => {
        const d = parts();
        const r = ez(d, { blocks: true, version: 'R12' });
        expect(r.out.ver).toBe('AC1009');
        expect(r.out.errors).toBe(0);
        expect(r.out.blocks).toHaveLength(4);
        expect(worstOff(d, r.out.geo)).toBeLessThan(0.0105);
    });
});
