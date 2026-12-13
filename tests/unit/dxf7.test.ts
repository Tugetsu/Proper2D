// Phase 7 DXF: import of ELLIPSE, SPLINE, TEXT, MTEXT (files written by ezdxf); R12
// export of TEXT (or texts as curves) checked with ezdxf. Ellipses, splines and Bezier
// polylines were skipped in R12 until Phase 9; now R12 writes them as polylines (SPEC 14).

import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { Drawing } from '../../src/core/drawing';
import { addEllipse } from '../../src/core/ellipse';
import { entityShape } from '../../src/core/entities';
import { BUNDLED_FONTS, loadFontFile, registerFont } from '../../src/core/fonts';
import { distToShape } from '../../src/core/geom';
import { interpolate } from '../../src/core/nurbs';
import { addSpline } from '../../src/core/spline';
import { textLayout } from '../../src/core/text';
import type { Entity, Pt, TextEnt } from '../../src/core/types';
import { fontForStyle, importDxf, mtextPlain, parseDxf } from '../../src/io/dxf/reader';
import { textPolylines, writeDxfR12 } from '../../src/io/dxf/writer';

const tmp = mkdtempSync(join(tmpdir(), 'p2d-dxf7-'));
afterAll(() => { rmSync(tmp, { recursive: true, force: true }); });
beforeAll(async () => {
    for (const b of BUNDLED_FONTS) {
        const buf = readFileSync('assets/fonts/' + b.file);
        registerFont(await loadFontFile(b.file, buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength), b.name));
    }
});

function py(code: string, ...args: string[]): unknown {
    const r = spawnSync('python', ['-P', '-c', code, ...args], { encoding: 'utf8' });
    if (r.status !== 0) throw new Error('python failed: ' + r.stderr);
    return JSON.parse(r.stdout);
}

const byType = (d: Drawing, t: Entity['type']): Readonly<Entity>[] => [...d.entities()].filter((e) => e.type === t);

// Largest distance of points (ezdxf flattening) from an entity.
function maxDist(d: Drawing, e: Readonly<Entity>, pts: readonly number[][]): number {
    const s = entityShape(d, e);
    return Math.max(...pts.map(([x = 0, y = 0]) => distToShape({ x, y }, s)));
}

describe('DXF import (Phase 7)', () => {
    it('ELLIPSE, SPLINE (control, fit, closed periodic), TEXT and MTEXT from an ezdxf file', () => {
        const file = join(tmp, 'curves.dxf');
        const ref = py(`
import ezdxf, sys, json, math
doc = ezdxf.new('R2018')
doc.header['$INSUNITS'] = 4
doc.styles.add('PLOT', font='romans.shx')
doc.styles.add('SANS', font='arial.ttf')
msp = doc.modelspace()
out = {}
e1 = msp.add_ellipse((10, 5), major_axis=(8, 6), ratio=0.4)
e2 = msp.add_ellipse((40, 0), major_axis=(0, 5), ratio=0.5, start_param=0.3, end_param=2.5)
e3 = msp.add_ellipse((60, 0), major_axis=(5, 0), ratio=0.5, start_param=0.3, end_param=2.5, dxfattribs={'extrusion': (0, 0, -1)})
s1 = msp.add_open_spline([(0, 20), (10, 30), (20, 15), (30, 25), (40, 20)], degree=3)
s2 = msp.add_spline(fit_points=[(0, 40), (10, 45), (20, 38), (30, 44)])
s3 = msp.add_spline()
s3.set_closed([(50, 20, 0), (60, 30, 0), (70, 20, 0), (60, 10, 0)], degree=3)
s4 = msp.add_rational_spline([(0, 60), (10, 70), (20, 60)], weights=[1, 2, 1], degree=2)
for k, e in [('e1', e1), ('e2', e2), ('e3', e3), ('s1', s1), ('s2', s2), ('s3', s3), ('s4', s4)]:
    out[k] = [list(p)[:2] for p in e.flattening(0.001)]
# flattening() runs an unclamped (periodic) spline over all knots; its curve is the
# domain [knots[p], knots[-p-1]]: evaluate there.
bs = s3.construction_tool()
kn = list(s3.knots)
out['s3'] = [list(bs.point(kn[3] + (kn[-4] - kn[3]) * i / 200))[:2] for i in range(201)]
t = msp.add_text('Plot %%d', height=3.5, rotation=30, dxfattribs={'style': 'PLOT'})
t.set_placement((5, -10), align=ezdxf.enums.TextEntityAlignment.MIDDLE_CENTER)
msp.add_text('left', height=2, dxfattribs={'style': 'SANS', 'insert': (1, 2)})
m = msp.add_mtext('{\\\\fArial|b1;Line one}\\\\PLine \\\\Ltwo\\\\l', dxfattribs={'char_height': 4, 'style': 'SANS',
    'insert': (100, 50), 'attachment_point': 3})
doc.saveas(sys.argv[1])
print(json.dumps(out))
`, file) as Record<string, number[][]>;
        const data = parseDxf(readFileSync(file, 'utf8'));
        expect(Object.fromEntries(data.unsupported)).toEqual({});
        const d = new Drawing();
        const { report } = importDxf(d, data, 1);
        expect(report.skipped).toBe(0);
        const full = byType(d, 'ellipse'), arcs = byType(d, 'ellipseArc'), splines = byType(d, 'spline');
        expect(full).toHaveLength(1);
        expect(arcs).toHaveLength(2);
        expect(splines).toHaveLength(4);
        const [f0] = full;
        if (!f0) throw new Error('no ellipse');
        expect(maxDist(d, f0, ref['e1'] ?? [])).toBeLessThan(1e-9);
        arcs.forEach((a, i) => {
            const pts = ref[i === 0 ? 'e2' : 'e3'] ?? [];
            expect(maxDist(d, a, pts)).toBeLessThan(1e-9);
            // Ends match too (not just points on the full ellipse).
            const s = entityShape(d, a);
            const [x0 = 0, y0 = 0] = pts[0] ?? [], [x1 = 0, y1 = 0] = pts[pts.length - 1] ?? [];
            const ends = [{ x: x0, y: y0 }, { x: x1, y: y1 }];
            if (s.k !== 'ell') throw new Error('not ell');
            const a0 = { x: s.c.x + s.a * Math.cos(s.t0) * Math.cos(s.rot) - s.b * Math.sin(s.t0) * Math.sin(s.rot),
                y: s.c.y + s.a * Math.cos(s.t0) * Math.sin(s.rot) + s.b * Math.sin(s.t0) * Math.cos(s.rot) };
            expect(Math.min(...ends.map((p) => Math.hypot(p.x - a0.x, p.y - a0.y)))).toBeLessThan(1e-9);
        });
        // Control point splines: the same curve as ezdxf's.
        [['s1', 0], ['s3', 2], ['s4', 3]].forEach(([k, i]) => {
            const sp = splines[i as number];
            if (!sp) throw new Error('no spline ' + String(k));
            expect(maxDist(d, sp, ref[k as string] ?? []), String(k)).toBeLessThan(2e-3);
        });
        // Fit points only: our interpolation passes through them (between them each program
        // has its own end conditions; DECISIONS 2026-12-13).
        const s2 = splines[1];
        if (s2?.type !== 'spline') throw new Error('no fit spline');
        expect(s2.fit).toHaveLength(4);
        expect(maxDist(d, s2, [[0, 40], [10, 45], [20, 38], [30, 44]])).toBeLessThan(1e-9);
        const texts = byType(d, 'text') as TextEnt[];
        expect(texts.map((t) => [t.text, t.font, t.fontKind, t.halign, t.valign])).toEqual([
            ['Plot \u00b0', 'Hershey Roman Simplex', 'single', 'center', 'middle'],
            ['left', 'arial', 'outline', 'left', 'baseline'],
            ['Line one\nLine two', 'arial', 'outline', 'right', 'top'],
        ]);
        const [t0, t1, t2] = texts;
        expect(t0?.height).toBe(3.5);
        expect(t0?.angle).toBeCloseTo(Math.PI / 6, 12);
        expect(d.point(t0?.p ?? 0)).toMatchObject({ x: 5, y: -10 });
        expect(d.point(t1?.p ?? 0)).toMatchObject({ x: 1, y: 2 });
        expect(t2?.height).toBe(4);
        // A font that is not loaded (arial) is drawn with the fallback and flagged.
        if (t1) expect(textLayout(d, t1).missing).toBe(true);
    });

    it('MTEXT codes and SHX style mapping', () => {
        expect(mtextPlain('{\\fArial|b1|i0;Bold}\\PA\\~B \\S1^2; 50%%d \\U+00E9 \\\\ \\{x\\}')).toBe(
            'Bold\nA B 1/2 50\u00b0 \u00e9 \\ {x}');
        expect(fontForStyle('txt')).toEqual({ font: 'Hershey Roman Simplex', fontKind: 'single' });
        expect(fontForStyle('C:\\fonts\\ROMAND.SHX')).toEqual({ font: 'Hershey Roman Duplex', fontKind: 'single' });
        expect(fontForStyle('isocp.shx')).toEqual({ font: 'isocp', fontKind: 'single' });
        expect(fontForStyle('DejaVu Sans.ttf')).toEqual({ font: 'DejaVu Sans', fontKind: 'outline' });
    });
});

function sample(): Drawing {
    const d = new Drawing();
    d.transact('s', (tx) => {
        tx.addEntity({ type: 'text', p: tx.addPoint(10, 20), text: 'Two lines\n\u00d8 5 100%%', font: 'Hershey Roman Simplex',
            fontKind: 'single', height: 5, angle: Math.PI / 6, spacing: 0, lineSpacing: 1, halign: 'center', valign: 'middle' });
        tx.addEntity({ type: 'text', p: tx.addPoint(0, -20), text: 'Outline', font: 'Liberation Sans', fontKind: 'outline',
            height: 8, angle: 0, spacing: 0, lineSpacing: 1, halign: 'left', valign: 'baseline' });
        addEllipse(tx, { c: { x: 0, y: 0 }, a: 5, b: 2, rot: 0 });
        addSpline(tx, interpolate([{ x: 0, y: 0 }, { x: 5, y: 5 }, { x: 10, y: 0 }]), null);
        const v = [tx.addPoint(0, 50), tx.addPoint(10, 50)];
        tx.addEntity({ type: 'polyline', v, closed: false, segs: [{ k: 'cubic', h1: tx.addPoint(3, 55), h2: tx.addPoint(7, 55) }] });
    });
    return d;
}

const EZ_READ = `
import ezdxf, sys, json
doc = ezdxf.readfile(sys.argv[1])
aud = doc.audit()
ents = []
for e in doc.modelspace():
    r = {'t': e.dxftype()}
    if r['t'] == 'TEXT':
        st = doc.styles.get(e.dxf.style)
        r.update(text=e.dxf.text, h=e.dxf.height, rot=e.dxf.get('rotation', 0), style=st.dxf.font,
            ins=list(e.dxf.align_point if e.dxf.get('halign', 0) else e.dxf.insert)[:2], halign=e.dxf.get('halign', 0),
            plain=e.plain_text())
    if r['t'] == 'POLYLINE':
        r.update(closed=e.is_closed, pts=[list(v.dxf.location)[:2] for v in e.vertices])
    ents.append(r)
print(json.dumps({'ver': doc.dxfversion, 'errors': len(aud.errors), 'ents': ents}))
`;

interface EzEnt { t: string; text?: string; h?: number; rot?: number; style?: string; ins?: number[]; halign?: number;
    plain?: string; closed?: boolean; pts?: number[][] }

describe('DXF R12 export (Phase 7)', () => {
    it('TEXT per line with a STYLE per font; ellipse, spline and Bezier polyline as polylines (Phase 9)', () => {
        const d = sample();
        const r = writeDxfR12(d);
        expect(Object.fromEntries(r.unsupported)).toEqual({});
        expect(r.entities).toBe(5);
        expect(/[^\x20-\x7e\n]/.test(r.text)).toBe(false);
        const file = join(tmp, 'text.dxf');
        writeFileSync(file, r.text);
        const res = py(EZ_READ, file) as { ver: string; errors: number; ents: EzEnt[] };
        expect(res.ver).toBe('AC1009');
        expect(res.errors).toBe(0);
        expect(res.ents.map((e) => e.t)).toEqual(['TEXT', 'TEXT', 'TEXT', 'POLYLINE', 'POLYLINE', 'POLYLINE']);
        expect(res.ents.slice(3).map((e) => e.closed)).toEqual([true, false, false]); // Ellipse, spline, Bezier
        const [a, b, c] = res.ents;
        const t0 = byType(d, 'text')[0];
        if (t0?.type !== 'text') throw new Error('no text');
        const base = textLayout(d, t0).baselines;
        expect(a).toMatchObject({ text: 'Two lines', h: 5, style: 'romans.shx', halign: 1 });
        expect(a?.rot).toBeCloseTo(30, 9);
        expect(a?.ins?.[0]).toBeCloseTo(base[0]?.x ?? 0, 6);
        expect(a?.ins?.[1]).toBeCloseTo(base[0]?.y ?? 0, 6);
        expect(b?.text).toBe('\\U+00D8 5 100%%%%%%');
        expect(b?.ins?.[1]).toBeCloseTo(base[1]?.y ?? 0, 6);
        expect(c).toMatchObject({ text: 'Outline', h: 8, style: 'Liberation Sans.ttf', halign: 0, ins: [0, -20] });
        // Import of our own export gives the same texts.
        const d2 = new Drawing();
        importDxf(d2, parseDxf(r.text), 1);
        const back = byType(d2, 'text') as TextEnt[];
        expect(back.map((t) => [t.text, t.font, t.height])).toEqual([['Two lines', 'Hershey Roman Simplex', 5],
            ['\u00d8 5 100%%', 'Hershey Roman Simplex', 5], ['Outline', 'Liberation Sans', 8]]);
        expect(back[0]?.angle).toBeCloseTo(Math.PI / 6, 9);
    });

    it('texts as curves: one 2D POLYLINE per glyph path, closed for outline fonts, flattened within 0.01 mm', () => {
        const d = sample();
        const r = writeDxfR12(d, { textAsCurves: true });
        const file = join(tmp, 'curves.dxf');
        writeFileSync(file, r.text);
        const res = py(EZ_READ, file) as { errors: number; ents: EzEnt[] };
        expect(res.errors).toBe(0);
        expect(res.ents.every((e) => e.t === 'POLYLINE')).toBe(true);
        const [t0, t1] = byType(d, 'text') as TextEnt[];
        if (!t0 || !t1) throw new Error('no texts');
        const n0 = textPolylines(d, t0).length, n1 = textPolylines(d, t1).length;
        expect(res.ents).toHaveLength(n0 + n1 + 3); // + ellipse, spline, Bezier polyline
        // Closed flags as in the layout (Hershey strokes are open except loops like 'o').
        const flags = [...textPolylines(d, t0), ...textPolylines(d, t1)].map((p) => p.closed);
        expect(res.ents.slice(0, n0 + n1).map((e) => e.closed)).toEqual(flags);
        expect(flags.slice(0, n0).some((c) => !c)).toBe(true);
        const outline = res.ents.slice(n0, n0 + n1);
        expect(outline.every((e) => e.closed)).toBe(true);
        // Every vertex lies on the glyph outline; chord midpoints within the tolerance.
        const paths = textLayout(d, t1).paths.map((g) => ({ k: 'path' as const, parts: g.parts, closed: g.closed }));
        const off = (p: Pt): number => Math.min(...paths.map((s) => distToShape(p, s)));
        let worst = 0;
        for (const e of outline) {
            const pts = (e.pts ?? []).map(([x = 0, y = 0]) => ({ x, y }));
            pts.forEach((p, i) => {
                const q = pts[(i + 1) % pts.length] ?? p;
                worst = Math.max(worst, off(p), off({ x: (p.x + q.x) / 2, y: (p.y + q.y) / 2 }));
            });
        }
        expect(worst).toBeLessThan(0.0105);
    });
});
