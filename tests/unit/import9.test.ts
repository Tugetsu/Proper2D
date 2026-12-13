// Phase 9 DXF import: blocks as parts and INSERTs as instances (nested, mirrored,
// MINSERT), non-uniform INSERTs exploded, option "explode all blocks", HATCH boundaries
// (option), SOLID outlines, lineweights, linetypes matched by pattern, paper space
// reported, layer name clash merged or renamed (owner 2026-12-13). Geometry is checked
// against ezdxf's own expansion of the same file.

import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { curveLength } from '../../src/core/curve';
import { Drawing } from '../../src/core/drawing';
import { entityShape } from '../../src/core/entities';
import { distToShape, partLength, type Shape } from '../../src/core/geom';
import { explodedCopy, instanceAngle } from '../../src/core/parts';
import type { Entity, PartRefEnt, PolylineEnt } from '../../src/core/types';
import { importDxf, parseDxf, type DxfData } from '../../src/io/dxf/reader';

const tmp = mkdtempSync(join(tmpdir(), 'p2d-imp9-'));
afterAll(() => { rmSync(tmp, { recursive: true, force: true }); });

function py(code: string, ...args: string[]): unknown {
    const r = spawnSync('python', ['-P', '-c', code, ...args], { encoding: 'utf8', maxBuffer: 1 << 28 });
    if (r.status !== 0) throw new Error('python failed: ' + r.stderr);
    return JSON.parse(r.stdout);
}

const GEN = `
import ezdxf, sys, json
from ezdxf import path as ezpath
from ezdxf.math import Matrix44
doc = ezdxf.new('R2018', setup=True)
doc.header['$INSUNITS'] = 4
doc.layers.add('Holes', color=3, lineweight=50)
doc.layers.add('Parts', color=5)
inner = doc.blocks.new('Inner', base_point=(1, 0))
inner.add_circle((2, 0), 0.5)
inner.add_line((1, 0), (3, 1), dxfattribs={'layer': 'Holes', 'color': 0})
outer = doc.blocks.new('Outer')
outer.add_lwpolyline([(0, 0, 0), (4, 0, 0.5), (4, 2, 0), (0, 2, 0)], format='xyb', close=True)
outer.add_blockref('Inner', (1, 1), dxfattribs={'rotation': 30, 'xscale': 0.5, 'yscale': 0.5})
outer.add_arc((2, 1), 1, 10, 120)
outer.add_ellipse((0, 0), (2, 0.5), 0.4, 0.3, 2.5)
doc.blocks.new('Unused').add_line((0, 0), (1, 1))
msp = doc.modelspace()
msp.add_blockref('Outer', (10, 10), dxfattribs={'layer': 'Parts', 'rotation': 15, 'xscale': 2, 'yscale': 2, 'color': 1})
msp.add_blockref('Outer', (30, 10), dxfattribs={'layer': 'Parts', 'xscale': -1, 'yscale': 1, 'rotation': 40})
msp.add_blockref('Outer', (50, 10), dxfattribs={'layer': 'Parts', 'xscale': 2, 'yscale': 1, 'rotation': 20})
m = msp.add_blockref('Inner', (0, 40), dxfattribs={'layer': 'Holes'})
m.grid(size=(2, 3), spacing=(4, 5))
msp.add_solid([(0, -10), (4, -10), (0, -6), (4, -6)])
h = msp.add_hatch()
h.paths.add_polyline_path([(10, -10, 0), (14, -10, 0.4), (14, -6, 0), (10, -6, 0)], is_closed=True)
ep = h.paths.add_edge_path()
ep.add_line((20, -10), (24, -10))
ep.add_arc((24, -8), 2, -90, 90, ccw=True)
ep.add_line((24, -6), (20, -6))
ep.add_arc((20, -8), 2, 90, -90, ccw=False)
msp.add_line((0, 0), (1, 0), dxfattribs={'linetype': 'CENTER2', 'lineweight': 35})
doc.layout('Layout1').add_line((0, 0), (1, 1))
doc.saveas(sys.argv[1])

# Blocks expanded with exact matrices (ezdxf's virtual entities approximate nested
# INSERTs under a non-uniform scale).
def pts_of(e, m, out):
    t = e.dxftype()
    if t == 'INSERT':
        ins = list(e.multi_insert()) if e.mcount > 1 else [e]
        for i in ins:
            mi = i.matrix44() @ m
            for v in doc.blocks[i.dxf.name]:
                pts_of(v, mi, out)
    elif t != 'HATCH':
        out.append([[v.x, v.y] for v in ezpath.make_path(e).transform(m).flattening(0.002)])
geo = []
for e in msp:
    pts_of(e, Matrix44(), geo)
hatch = [[[v.x, v.y] for v in p.flattening(0.002)] for p in ezpath.from_hatch(h)]
print(json.dumps({'geo': geo, 'hatch': hatch}))
`;

type Poly = number[][];
let ref: { geo: Poly[]; hatch: Poly[] };
let data: DxfData;
beforeAll(() => {
    const file = join(tmp, 'blocks.dxf');
    ref = py(GEN, file) as typeof ref;
    data = parseDxf(readFileSync(file, 'utf8'));
});

function shapeLength(s: Shape): number {
    switch (s.k) {
        case 'point': return 0;
        case 'seg': return Math.hypot(s.b.x - s.a.x, s.b.y - s.a.y);
        case 'arc': return s.r * s.sweep;
        case 'circle': return 2 * Math.PI * s.r;
        case 'path': return s.parts.reduce((t, p) => t + partLength(p), 0);
        default: return curveLength(s);
    }
}

const polyLength = (p: Poly): number => p.reduce((t, q, i) => {
    const a = p[i - 1];
    return a ? t + Math.hypot((q[0] ?? 0) - (a[0] ?? 0), (q[1] ?? 0) - (a[1] ?? 0)) : t;
}, 0);

// Every reference point lies on the imported geometry, and the lengths agree.
function sameGeometry(d: Drawing, polys: readonly Poly[], filter: (e: Readonly<Entity>) => boolean = () => true, unit = 1): void {
    const x = explodedCopy(d);
    const shapes = [...x.entities()].filter(filter).map((e) => entityShape(x, e)).filter((s) => s.k !== 'point');
    let worst = 0;
    for (const p of polys) {
        for (const [px = 0, py = 0] of p) {
            let best = Infinity;
            for (const s of shapes) best = Math.min(best, distToShape({ x: px, y: py }, s));
            worst = Math.max(worst, best);
        }
    }
    expect(worst).toBeLessThan(1e-3 * unit); // ezdxf paths approximate arcs by cubic Bezier pieces
    const ours = shapes.reduce((t, s) => t + shapeLength(s), 0);
    const theirs = polys.reduce((t, p) => t + polyLength(p), 0);
    expect(Math.abs(ours - theirs) / theirs).toBeLessThan(1e-4);
}

const refs = (d: Drawing): PartRefEnt[] => [...d.entities()].filter((e): e is PartRefEnt => e.type === 'partRef');

describe('DXF import of blocks (Phase 9)', () => {
    it('reads blocks, inserts, solids, lineweights, linetypes and counts paper space', () => {
        // ezdxf adds its arrow blocks (_ARCHTICK, ...) to every new file.
        expect([...data.blocks.keys()].filter((k) => !k.startsWith('_')).sort()).toEqual(['INNER', 'OUTER', 'UNUSED']);
        expect(data.blocks.get('INNER')?.base).toEqual({ x: 1, y: 0 });
        expect(data.unsupported.get('paper space entities')).toBe(1);
        expect(data.layers.find((l) => l.name === 'Holes')?.lineweight).toBe(0.5);
        const line = data.entities.find((e) => e.type === 'line');
        expect(line?.linetype).toBe('CENTER');
        expect(line?.ltscale).toBeCloseTo(0.5, 2); // CENTER2 = CENTER at half size
        expect(line?.lineweight).toBe(0.35);
        const mi = data.entities.find((e) => e.type === 'insert' && e.block === 'Inner');
        expect(mi && mi.type === 'insert' ? [mi.cols, mi.rows, mi.colSp, mi.rowSp] : null).toEqual([3, 2, 5, 4]);
    });

    it('blocks become parts, INSERTs instances; non-uniform scale is exploded; geometry as ezdxf', () => {
        const d = new Drawing();
        const { report } = importDxf(d, data, 1);
        // The unused named block comes in as a part too; ezdxf's arrowhead blocks (_ARCHTICK, ...) do not.
        expect(d.parts().map((p) => p.name).sort()).toEqual(['Inner', 'Outer', 'Unused']);
        expect(report.parts).toBe(3);
        const outer = d.parts().find((p) => p.name === 'Outer');
        expect(outer?.content.entities.filter((e) => e.type === 'partRef')).toHaveLength(1); // Nested Inner
        const rs = refs(d);
        expect(rs).toHaveLength(2 + 6); // Two uniform Outer inserts, MINSERT 3 x 2 of Inner
        expect(report.exploded).toBe(2); // The non-uniform Outer and the Inner in it
        const mirrored = rs.find((r) => r.mirror);
        expect(mirrored?.part).toBe(outer?.id);
        expect(Math.cos(instanceAngle(d, mirrored as PartRefEnt))).toBeCloseTo(Math.cos((40 + 180) * Math.PI / 180), 9);
        const big = rs.find((r) => r.scale === 2);
        expect(big?.color).toBe(1);
        expect(d.layer(big?.layer ?? 0)?.name).toBe('Parts');
        expect(report.warnings).toContain('ByBlock colors inside blocks read as ByLayer');
        expect(report.unsupported.get('HATCH (boundaries not imported)')).toBe(1);
        // SOLID outline: corners 1 2 4 3.
        const solid = [...d.entities()].find((e) => e.type === 'polyline' && e.closed && e.v.length === 4) as PolylineEnt;
        expect(solid.v.map((id) => d.point(id))).toMatchObject([{ x: 0, y: -10 }, { x: 4, y: -10 }, { x: 4, y: -6 },
            { x: 0, y: -6 }]);
        sameGeometry(d, ref.geo);
    });

    it('explode all blocks: no parts, the same geometry; layer 0 entities take the insert layer', () => {
        const d = new Drawing();
        const { report } = importDxf(d, data, 1, { blocks: 'explode' });
        expect(d.parts()).toHaveLength(0);
        expect(refs(d)).toHaveLength(0);
        expect(report.exploded).toBe(3 + 3 + 6); // Outer x3 (each with its Inner), the MINSERT cells
        sameGeometry(d, ref.geo);
        const holes = d.layerByName('Holes')?.id;
        // Circles of the Inner MINSERT (layer 0 in the block, insert on Holes).
        const circles = [...d.entities()].filter((e) => e.type === 'circle');
        expect(circles.filter((c) => c.layer === holes)).toHaveLength(6);
    });

    it('HATCH boundaries as closed polylines when asked (bulges, clockwise arc edges)', () => {
        const d = new Drawing();
        importDxf(d, data, 1, { hatch: true, blocks: 'explode' });
        // The hatch is below y = -5 (the closed polylines of the blocks are above).
        const loops = [...d.entities()].filter((e) => e.type === 'polyline' && e.closed && e.segs.some((g) => g.k === 'arc')
            && (d.point(e.v[0] ?? 0)?.y ?? 0) < -5);
        expect(loops).toHaveLength(2);
        sameGeometry(d, ref.hatch, (e) => loops.includes(e));
    });

    it('layer name clash: merge (default) or rename', () => {
        const d = new Drawing();
        d.transact('setup', (tx) => {
            tx.addLayer({ name: 'Holes', parent: null, color: '#ff00ff', linetype: 'CONTINUOUS', lineweight: 0.1,
                visible: true, frozen: false, locked: false, export: true, construction: false });
        });
        importDxf(d, data, 1);
        expect(d.layerByName('Holes')?.color).toBe('#ff00ff'); // Drawing's settings stay
        expect(d.layerByName('Holes (2)')).toBeUndefined();
        const d2 = new Drawing();
        d2.transact('setup', (tx) => {
            tx.addLayer({ name: 'Holes', parent: null, color: '#ff00ff', linetype: 'CONTINUOUS', lineweight: 0.1,
                visible: true, frozen: false, locked: false, export: true, construction: false });
        });
        const { report } = importDxf(d2, data, 1, { layers: 'rename' });
        expect(report.layersRenamed).toBe(1);
        const renamed = d2.layerByName('Holes (2)');
        expect(renamed?.color).toBe('#00ff00');
        expect(renamed?.lineweight).toBe(0.5);
        const lines = [...d2.entities()].filter((e) => e.type === 'partRef' && e.layer === renamed?.id);
        expect(lines).toHaveLength(6); // The MINSERT cells
        expect(d2.layerByName('0')).toBeDefined();
    });

    it('unit scale applies to parts and instance positions', () => {
        const d = new Drawing();
        importDxf(d, data, 25.4);
        const scaled = (ref.geo).map((p) => p.map(([x = 0, y = 0]) => [x * 25.4, y * 25.4]));
        sameGeometry(d, scaled, () => true, 25.4);
    });
});
