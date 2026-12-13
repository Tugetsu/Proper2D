import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { Drawing } from '../../src/core/drawing';
import { arcGeom, P } from '../../src/core/entities';
import type { ArcEnt, CircleEnt, Entity, LineEnt, PointEnt } from '../../src/core/types';
import { importDxf, parseDxf } from '../../src/io/dxf/reader';
import { writeDxfR12 } from '../../src/io/dxf/writer';
import { addArc, addCircle, addLine, addPointEntity } from '../../src/tools/create';

const tmp = mkdtempSync(join(tmpdir(), 'p2d-dxf-'));
afterAll(() => { rmSync(tmp, { recursive: true, force: true }); });

// Run a Python snippet with ezdxf; returns parsed JSON printed by the snippet.
function py(code: string, ...args: string[]): unknown {
    const r = spawnSync('python', ['-P', '-c', code, ...args], { encoding: 'utf8' });
    if (r.status !== 0) throw new Error('python failed: ' + r.stderr);
    return JSON.parse(r.stdout);
}

function sample(): Drawing {
    const d = new Drawing();
    d.transact('setup', (tx) => {
        const cut = tx.addLayer({ name: 'Cut', parent: null, color: '#ff0000', linetype: 'DASHED', lineweight: 0.25,
            visible: true, frozen: false, locked: false, export: true, construction: false });
        const help = tx.addLayer({ name: 'Help', parent: null, color: '#00ff00', linetype: 'CONTINUOUS',
            lineweight: 0.25, visible: true, frozen: false, locked: false, export: false, construction: false });
        const l = addLine(tx, { x: 0, y: 0 }, { x: 100, y: 50 });
        tx.updateEntity(l, { layer: cut });
        const c = addCircle(tx, { x: 10, y: 20 }, 5);
        tx.updateEntity(c, { color: 5, linetype: 'CENTER' });
        addArc(tx, { x: -10, y: -10 }, 8, Math.PI / 6, Math.PI);
        addPointEntity(tx, { x: 3.25, y: -4.5 });
        const hidden = addLine(tx, { x: 0, y: 0 }, { x: 1, y: 1 });
        tx.updateEntity(hidden, { layer: help });
        const cons = addLine(tx, { x: 0, y: 0 }, { x: 2, y: 2 });
        tx.updateEntity(cons, { construction: true });
    });
    return d;
}

const byType = (d: Drawing, t: Entity['type']): Readonly<Entity>[] => [...d.entities()].filter((e) => e.type === t);

describe('DXF R12 export', () => {
    it('writes AC1009 with layers, linetypes and the exported entities only', () => {
        const r = writeDxfR12(sample());
        expect(r.entities).toBe(4);
        expect(r.skipped).toBe(2);
        expect(r.text).toContain('AC1009');
        expect(r.text.endsWith('  0\nEOF\n')).toBe(true);
        expect(/[^\x20-\x7e\n]/.test(r.text)).toBe(false);
    });

    it('ezdxf reads it back without audit errors and sees the same geometry', () => {
        const file = join(tmp, 'out.dxf');
        writeFileSync(file, writeDxfR12(sample()).text);
        const res = py(`
import ezdxf, json, sys
doc = ezdxf.readfile(sys.argv[1])
aud = doc.audit()
msp = doc.modelspace()
ents = []
for e in msp:
    d = {'t': e.dxftype(), 'layer': e.dxf.layer, 'color': e.dxf.get('color', 256), 'lt': e.dxf.get('linetype', 'BYLAYER')}
    if d['t'] == 'LINE': d.update(a=list(e.dxf.start)[:2], b=list(e.dxf.end)[:2])
    if d['t'] in ('CIRCLE', 'ARC'): d.update(c=list(e.dxf.center)[:2], r=e.dxf.radius)
    if d['t'] == 'ARC': d.update(a0=e.dxf.start_angle, a1=e.dxf.end_angle)
    if d['t'] == 'POINT': d.update(p=list(e.dxf.location)[:2])
    ents.append(d)
layers = {l.dxf.name: [l.dxf.color, l.dxf.linetype] for l in doc.layers}
print(json.dumps({'ver': doc.dxfversion, 'errors': len(aud.errors), 'ents': ents, 'layers': layers,
    'ltypes': sorted(l.dxf.name for l in doc.linetypes)}))
`, file) as {
            ver: string; errors: number; layers: Record<string, [number, string]>; ltypes: string[];
            ents: { t: string; layer: string; color: number; lt: string; a?: number[]; b?: number[]; c?: number[];
                r?: number; a0?: number; a1?: number; p?: number[] }[];
        };
        expect(res.ver).toBe('AC1009');
        expect(res.errors).toBe(0);
        expect(res.layers.Cut).toEqual([1, 'DASHED']);
        expect(res.layers['0']).toEqual([7, 'CONTINUOUS']);
        expect(res.ltypes).toEqual(expect.arrayContaining(['CENTER', 'CONTINUOUS', 'DASHED']));
        expect(res.ents.map((e) => e.t)).toEqual(['LINE', 'CIRCLE', 'ARC', 'POINT']);
        const [line, circle, arc, point] = res.ents;
        expect(line).toMatchObject({ layer: 'Cut', a: [0, 0], b: [100, 50] });
        expect(circle).toMatchObject({ layer: '0', color: 5, lt: 'CENTER', c: [10, 20], r: 5 });
        expect(arc?.r).toBeCloseTo(8, 9);
        expect(arc?.a0).toBeCloseTo(30, 9);
        expect(arc?.a1).toBeCloseTo(180, 9);
        expect(point?.p).toEqual([3.25, -4.5]);
    });
});

describe('DXF import', () => {
    it('round trip export -> import keeps geometry, layers and attributes', () => {
        const data = parseDxf(writeDxfR12(sample()).text);
        expect(data.insunits).toBe(4);
        expect(data.unitMm).toBe(1);
        const d = new Drawing();
        const { report } = importDxf(d, data, 1);
        expect(report.entities).toBe(4);
        const l = byType(d, 'line')[0] as LineEnt;
        expect(d.layer(l.layer)).toMatchObject({ name: 'Cut', color: '#ff0000', linetype: 'DASHED' });
        expect(P(d, l.p2)).toMatchObject({ x: 100, y: 50 });
        const c = byType(d, 'circle')[0] as CircleEnt;
        expect(c).toMatchObject({ r: 5, color: 5, linetype: 'CENTER' });
        const a = byType(d, 'arc')[0] as ArcEnt;
        const g = arcGeom(P(d, a.c), P(d, a.s), P(d, a.e));
        expect(g.a0).toBeCloseTo(Math.PI / 6, 9);
        expect(g.sweep).toBeCloseTo((5 * Math.PI) / 6, 9);
        expect(P(d, (byType(d, 'point')[0] as PointEnt).p)).toMatchObject({ x: 3.25, y: -4.5 });
        d.undo();
        expect(d.entityCount).toBe(0); // One undo step
    });

    it('imports a file written by ezdxf (R2018, inches, unsupported types reported)', () => {
        const file = join(tmp, 'ez.dxf');
        py(`
import ezdxf, sys, json
doc = ezdxf.new('R2018')
doc.header['$INSUNITS'] = 1
doc.layers.add('Holes', color=3)
doc.layers.add('Off', color=4).off()
msp = doc.modelspace()
msp.add_line((0, 0), (1, 0), dxfattribs={'layer': 'Holes'})
msp.add_circle((2, 2), 0.5, dxfattribs={'layer': 'Holes', 'true_color': 0x123456})
msp.add_arc((0, 0), 1, 90, 0, dxfattribs={'layer': 'Off'})
msp.add_arc((5, 0), 1, 0, 90, dxfattribs={'extrusion': (0, 0, -1)})
msp.add_point((1, 1))
msp.add_text('hi')
msp.add_lwpolyline([(0, 0), (1, 1)])
msp.add_hatch(color=2).paths.add_polyline_path([(0, 0), (1, 0), (1, 1)])
doc.saveas(sys.argv[1])
print(json.dumps(True))
`, file);
        const data = parseDxf(readFileSync(file, 'utf8'));
        expect(data.unitMm).toBe(25.4);
        expect(Object.fromEntries(data.unsupported)).toEqual({}); // LWPOLYLINE since Phase 5, TEXT since Phase 7, HATCH Phase 9
        const d = new Drawing();
        const { report } = importDxf(d, data, data.unitMm ?? 1);
        expect(report.entities).toBe(7);
        // HATCH boundaries are an import option (off by default).
        expect(Object.fromEntries(report.unsupported)).toEqual({ 'HATCH (boundaries not imported)': 1 });
        const holes = d.layerByName('Holes');
        expect(holes?.color).toBe('#00ff00');
        expect(d.layerByName('Off')?.visible).toBe(false);
        const l = byType(d, 'line')[0] as LineEnt;
        expect(P(d, l.p2).x).toBeCloseTo(25.4, 9);
        const c = byType(d, 'circle')[0] as CircleEnt;
        expect(c.r).toBeCloseTo(12.7, 9);
        expect(c.color).toBe('#123456');
        const arcs = byType(d, 'arc') as ArcEnt[];
        const g0 = arcGeom(P(d, arcs[0]?.c ?? 0), P(d, arcs[0]?.s ?? 0), P(d, arcs[0]?.e ?? 0));
        expect(g0.sweep).toBeCloseTo(1.5 * Math.PI, 9); // 90 -> 0 CCW is 270 deg
        // Extruded (0,0,-1): center x mirrored, arc spans 90..180 in WCS.
        const g1 = arcGeom(P(d, arcs[1]?.c ?? 0), P(d, arcs[1]?.s ?? 0), P(d, arcs[1]?.e ?? 0));
        expect(g1.c.x).toBeCloseTo(-5 * 25.4, 9);
        expect(g1.a0).toBeCloseTo(Math.PI / 2, 9);
        expect(g1.sweep).toBeCloseTo(Math.PI / 2, 9);
    });

    it('missing $INSUNITS means unknown unit (the UI asks; default mm)', () => {
        const data = parseDxf('  0\nSECTION\n  2\nENTITIES\n  0\nLINE\n  8\nA\n 10\n0\n 20\n0\n 11\n2\n 21\n0\n'
            + '  0\nENDSEC\n  0\nEOF\n');
        expect(data.unitMm).toBeNull();
        const d = new Drawing();
        importDxf(d, data, 10);
        const l = byType(d, 'line')[0] as LineEnt;
        expect(P(d, l.p2).x).toBe(20);
        expect(d.layerByName('A')).toBeDefined();
    });

    it('zero-length lines and binary DXF are handled', () => {
        const data = parseDxf('  0\nSECTION\n  2\nENTITIES\n  0\nLINE\n 10\n1\n 20\n1\n 11\n1\n 21\n1\n  0\nENDSEC\n  0\nEOF\n');
        const d = new Drawing();
        expect(importDxf(d, data, 1).report.skipped).toBe(1);
        expect(() => parseDxf('AutoCAD Binary DXF\r\n')).toThrow('Binary DXF');
    });
});
