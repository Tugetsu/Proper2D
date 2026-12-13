// Phase 9 SVG: export 1:1 in mm (layers as groups, stroke colors, no fill) checked by
// Python's XML parser and by importing it back; import of paths (all commands), shapes,
// transforms, groups, use and styles, with units from width / height and viewBox.

import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { curveAt } from '../../src/core/curve';
import { Drawing } from '../../src/core/drawing';
import { addEllipse } from '../../src/core/ellipse';
import { entityShape } from '../../src/core/entities';
import { BUNDLED_FONTS, loadFontFile, registerFont } from '../../src/core/fonts';
import { distToShape, partEnd, partStart, shapeParts, type Shape } from '../../src/core/geom';
import { interpolate } from '../../src/core/nurbs';
import { addSpline } from '../../src/core/spline';
import type { CircleEnt, Entity, PolylineEnt, Pt } from '../../src/core/types';
import { exportGeometry } from '../../src/io/exportGeom';
import { cssColor, importSvg, parsePath, parseSvg, parseTransform } from '../../src/io/svg/reader';
import { writeSvg } from '../../src/io/svg/writer';
import { parseXml } from '../../src/io/svg/xml';
import { addArc, addCircle, addLine, addPolyline } from '../../src/tools/create';

const tmp = mkdtempSync(join(tmpdir(), 'p2d-svg9-'));
afterAll(() => { rmSync(tmp, { recursive: true, force: true }); });
beforeAll(async () => {
    for (const b of BUNDLED_FONTS) {
        const buf = readFileSync('assets/fonts/' + b.file);
        registerFont(await loadFontFile(b.file, buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength), b.name));
    }
});

// Points along a shape (ends, and 16 steps of every part).
function samples(s: Shape): Pt[] {
    const out: Pt[] = [];
    for (const q of shapeParts(s)) {
        if (q.k === 'seg') {
            for (let i = 0; i <= 16; i++) out.push({ x: q.a.x + (q.b.x - q.a.x) * i / 16, y: q.a.y + (q.b.y - q.a.y) * i / 16 });
        } else if (q.k === 'arc') {
            for (let i = 0; i <= 16; i++) {
                const a = q.a0 + q.sweep * i / 16;
                out.push({ x: q.c.x + q.r * Math.cos(a), y: q.c.y + q.r * Math.sin(a) });
            }
        } else if (q.k === 'circle') {
            for (let i = 0; i < 16; i++) out.push({ x: q.c.x + q.r * Math.cos(i * Math.PI / 8), y: q.c.y + q.r * Math.sin(i * Math.PI / 8) });
        } else if (q.k === 'ell' || q.k === 'cubic') {
            const [t0, t1] = q.k === 'ell' ? [q.t0, q.t0 + q.sweep] : [0, 1];
            for (let i = 0; i <= 16; i++) out.push(curveAt(q, t0 + (t1 - t0) * i / 16));
        } else if (q.k === 'point') out.push(q.p);
    }
    return out;
}

// Largest distance of the points of `from` (shifted) from the shapes of `to`.
function offBy(from: readonly Shape[], to: readonly Shape[], shift: Pt = { x: 0, y: 0 }): number {
    let worst = 0;
    for (const s of from) {
        for (const p of samples(s)) {
            const q = { x: p.x + shift.x, y: p.y + shift.y };
            worst = Math.max(worst, Math.min(...to.map((t) => distToShape(q, t))));
        }
    }
    return worst;
}

const shapes = (d: Drawing): Shape[] => [...d.entities()].map((e) => entityShape(d, e));

function sample(): Drawing {
    const d = new Drawing();
    d.transact('s', (tx) => {
        const cut = tx.addLayer({ ...structuredClone(d.layer0()), name: 'Cut & 1', color: '#ff0000', lineweight: 0.3 });
        addLine(tx, { x: 0, y: 0 }, { x: 40, y: 0 });
        tx.updateEntity(addCircle(tx, { x: 10, y: 10 }, 5), { layer: cut });
        addArc(tx, { x: 30, y: 10 }, 4, 0.2, 4);
        addPolyline(tx, [{ x: 0, y: 20 }, { x: 20, y: 20 }, { x: 20, y: 30 }, { x: 0, y: 30 }], [0, 0.6, 0, -0.4], true);
        addEllipse(tx, { c: { x: 50, y: 10 }, a: 8, b: 3, rot: 0.3 });
        addEllipse(tx, { c: { x: 50, y: 30 }, a: 6, b: 4, rot: -0.5, t0: 0.4, t1: 5 });
        addSpline(tx, interpolate([{ x: 0, y: 40 }, { x: 10, y: 48 }, { x: 20, y: 41 }, { x: 30, y: 46 }]), null);
        const c = addLine(tx, { x: 0, y: 60 }, { x: 10, y: 60 });
        tx.updateEntity(c, { construction: true });
    });
    return d;
}

describe('SVG export (Phase 9)', () => {
    it('1:1 mm, layers as groups with ids, stroke colors (white as black), no fill; valid XML', () => {
        const d = sample();
        const g = exportGeometry(d);
        expect(g.skipped).toBe(1); // The construction line
        const svg = writeSvg(g);
        const file = join(tmp, 'out.svg');
        writeFileSync(file, svg);
        const py = spawnSync('python', ['-P', '-c', `
import sys, json, xml.etree.ElementTree as ET
r = ET.parse(sys.argv[1]).getroot()
ns = '{http://www.w3.org/2000/svg}'
gs = [{'id': g.get('id'), 'label': g.get('{http://www.inkscape.org/namespaces/inkscape}label'), 'fill': g.get('fill'),
       'n': len(list(g)), 'strokes': sorted(set(c.get('stroke') for c in g)), 'widths': sorted(set(c.get('stroke-width') for c in g))}
      for g in r.findall(ns + 'g')]
print(json.dumps({'w': r.get('width'), 'h': r.get('height'), 'vb': r.get('viewBox'), 'g': gs}))
`, file], { encoding: 'utf8' });
        if (py.status !== 0) throw new Error(py.stderr);
        const res = JSON.parse(py.stdout) as { w: string; h: string; vb: string; g: { id: string; label: string; fill: string; n: number;
            strokes: string[]; widths: string[] }[] };
        const b = g.box ?? { minX: 0, minY: 0, maxX: 0, maxY: 0 };
        const m = 0.15; // Half the widest line (0.3 mm)
        expect(parseFloat(res.w)).toBeCloseTo(b.maxX - b.minX + 2 * m, 5);
        expect(res.w.endsWith('mm') && res.h.endsWith('mm')).toBe(true);
        const vb = res.vb.split(' ').map(Number);
        expect(vb[0]).toBeCloseTo(b.minX - m, 5);
        expect(vb[1]).toBeCloseTo(-b.maxY - m, 5); // Y turned over
        expect(res.g.map((x) => [x.id, x.label, x.fill])).toEqual([['L_0', '0', 'none'], ['Cut___1', 'Cut & 1', 'none']]);
        expect(res.g[0]?.strokes).toEqual(['#000000']); // Layer 0 is white: drawn black on paper
        expect(res.g[1]).toMatchObject({ n: 1, strokes: ['#ff0000'], widths: ['0.3'] });
        expect(/[^\x20-\x7e\n]/.test(svg)).toBe(false);
    });

    it('imports back to the same geometry (arcs and circles exact)', () => {
        const d = sample();
        const g = exportGeometry(d);
        const doc = parseSvg(writeSvg(g));
        expect(doc.absolute).toBe(true);
        const d2 = new Drawing();
        importSvg(d2, doc, 1);
        // The view box's bottom left (box minimum less the margin) comes in at 0,0.
        const b = g.box ?? { minX: 0, minY: 0, maxX: 0, maxY: 0 };
        const shift = { x: -(b.minX - 0.15), y: -(b.minY - 0.15) };
        const orig = g.items.map((i) => i.shape), back = shapes(d2);
        expect(offBy(orig, back, shift)).toBeLessThan(1e-3); // Ellipse arcs come back as cubic pieces
        expect(offBy(back, orig, { x: -shift.x, y: -shift.y })).toBeLessThan(1e-3);
        const circles = [...d2.entities()].filter((e) => e.type === 'circle') as CircleEnt[];
        expect(circles.map((c) => c.r)).toEqual([5]);
        const poly = [...d2.entities()].find((e) => e.type === 'polyline' && e.closed && e.segs.some((s) => s.k === 'arc'));
        expect(poly?.type === 'polyline' ? poly.segs.map((s) => s.k) : null).toEqual(['line', 'arc', 'line', 'arc']);
    });
});

describe('SVG import (Phase 9)', () => {
    it('units: mm from width / height and the view box; px documents ask', () => {
        const doc = parseSvg('<svg xmlns="http://www.w3.org/2000/svg" width="100mm" height="50mm" viewBox="0 0 200 100">'
            + '<line x1="0" y1="0" x2="200" y2="0" stroke="red"/></svg>');
        expect(doc.absolute).toBe(true);
        const d = new Drawing();
        const { report } = importSvg(d, doc, 1);
        expect(report.entities).toBe(1);
        const l = [...d.entities()][0];
        const s = l ? entityShape(d, l) : null;
        expect(s).toMatchObject({ k: 'seg', a: { x: 0, y: 50 }, b: { x: 100, y: 50 } }); // Top edge, Y up
        expect(l?.color).toBe('#ff0000');
        const px = parseSvg('<svg xmlns="http://www.w3.org/2000/svg" width="96" height="96"><line x1="0" y1="96" x2="96" y2="96"/></svg>');
        expect(px.absolute).toBe(false);
        const d2 = new Drawing();
        importSvg(d2, px, 25.4 / 96); // 96 dpi
        const l2 = [...d2.entities()][0];
        expect(l2 ? entityShape(d2, l2) : null).toMatchObject({ k: 'seg', a: { x: 0, y: 0 }, b: { x: 25.4, y: 0 } });
        const inch = parseSvg('<svg xmlns="http://www.w3.org/2000/svg" width="2in" height="1in" viewBox="0 0 2 1"><path d="M0 1h2"/></svg>');
        const d3 = new Drawing();
        importSvg(d3, inch, 1);
        const l3 = [...d3.entities()][0];
        expect(l3 ? entityShape(d3, l3) : null).toMatchObject({ k: 'seg', b: { x: 50.8, y: 0 } });
    });

    it('path data: every command, relative forms, arc flags without separators', () => {
        const subs = parsePath('M10 10 h20 v20 H10 z m40 0 l5 5 L60 10 c1 1 2 2 3 3 s4 4 5 5 q1 1 2 2 t2 2 '
            + 'Q70 30 72 32 T76 36 a5 5 0 0110 0 A5 5 0 1 1 100 50 Z');
        expect(subs).toHaveLength(2);
        expect(subs[0]).toMatchObject({ start: { x: 10, y: 10 }, closed: true });
        expect(subs[0]?.segs.map((s) => s.to)).toEqual([{ x: 30, y: 10 }, { x: 30, y: 30 }, { x: 10, y: 30 }]);
        const b = subs[1];
        expect(b?.start).toEqual({ x: 50, y: 10 }); // m after z is relative to the subpath start
        expect(b?.segs.map((s) => s.k)).toEqual(['line', 'line', 'cubic', 'cubic', 'cubic', 'cubic', 'cubic', 'cubic', 'arc', 'arc']);
        const s2 = b?.segs[3];
        // S reflects the previous second control point about the current point.
        expect(s2?.k === 'cubic' ? s2.c1 : null).toEqual({ x: 64, y: 14 }); // (62,12) about (63,13)
        const arc = b?.segs[8];
        expect(arc).toMatchObject({ k: 'arc', rx: 5, large: false, sweep: true });
        expect(() => parsePath('L10')).toThrow();
    });

    it('arcs: circular arcs stay arc segments, the direction follows the Y flip', () => {
        // Half circle from (0,0) to (20,0), sweep 1 (positive angles, clockwise on screen with Y down):
        // through SVG (10,-10).
        const doc = parseSvg('<svg xmlns="http://www.w3.org/2000/svg" width="20mm" height="20mm" viewBox="0 -10 20 20">'
            + '<path d="M0 0 A10 10 0 0 1 20 0"/></svg>');
        const d = new Drawing();
        importSvg(d, doc, 1);
        const p = [...d.entities()][0] as PolylineEnt;
        expect(p.segs.map((s) => s.k)).toEqual(['arc']);
        const s = entityShape(d, p);
        // View box y -10..10 maps to 20..0 mm: SVG (10,-10) is (10,20) in mm, the ends at y = 10.
        expect(distToShape({ x: 10, y: 20 }, s)).toBeLessThan(1e-9);
        const part = s.k === 'path' ? s.parts[0] : null;
        const p0 = part ? partStart(part) : { x: NaN, y: NaN }, p1 = part ? partEnd(part) : { x: NaN, y: NaN };
        expect([p0.x, p0.y, p1.x, p1.y].map((v) => Math.round(v * 1e9) / 1e9)).toEqual([0, 10, 20, 10]);
    });

    it('shapes, transforms, groups, use, styles; text and images reported', () => {
        const svg = `<?xml version="1.0"?>
<!DOCTYPE svg PUBLIC "-//W3C//DTD SVG 1.1//EN" "http://www.w3.org/Graphics/SVG/1.1/DTD/svg11.dtd">
<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink"
     xmlns:inkscape="http://www.inkscape.org/namespaces/inkscape" width="200mm" height="200mm" viewBox="0 0 200 200">
  <style>.cut, .x { stroke: #00ff00; fill: none } /* comment */ .red{fill:red}</style>
  <defs><circle id="dot" r="2"/><symbol id="sym"><rect width="4" height="2"/></symbol></defs>
  <g inkscape:label="Outer" transform="translate(10 10)">
    <rect class="cut" x="0" y="0" width="20" height="10" rx="2"/>
    <g id="inner" transform="rotate(90 50 50)">
      <circle cx="50" cy="50" r="5" class="red" stroke="none"/>
      <line x1="0" y1="0" x2="10" y2="0" style="stroke:rgb(0,0,255)"/>
    </g>
  </g>
  <ellipse cx="100" cy="100" rx="10" ry="5" transform="skewX(10)"/>
  <circle cx="150" cy="150" r="5" transform="scale(2 1)"/>
  <polygon points="0,190 10,190 5,180"/>
  <polyline points="20 190 30 190 30 180"/>
  <use xlink:href="#dot" x="5" y="5"/>
  <use href="#sym" x="40" y="40"/>
  <rect x="0" y="0" width="5" height="5" display="none"/>
  <g style="display:none"><line x1="0" y1="0" x2="1" y2="1"/></g>
  <text x="0" y="0">Hi</text>
  <image href="a.png" width="1" height="1"/>
</svg>`;
        const d = new Drawing();
        const { report, ids } = importSvg(d, parseSvg(svg), 1);
        expect(Object.fromEntries(report.unsupported)).toEqual({ text: 1, image: 1 });
        const ents = [...d.entities()] as Entity[];
        expect(ents.map((e) => e.type)).toEqual(['polyline', 'circle', 'line', 'ellipse', 'ellipse', 'polyline', 'polyline',
            'circle', 'polyline']);
        expect(report.groups).toBe(2);
        const outer = d.groups().find((g) => g.name === 'Outer');
        const inner = d.groups().find((g) => g.name === 'inner');
        expect(inner?.members).toHaveLength(2);
        expect(outer?.members).toContain(inner?.id);
        expect(ids).toContain(outer?.id);
        const [rect, circle, line] = ents;
        expect(rect?.color).toBe('#00ff00');
        expect(rect?.type === 'polyline' ? rect.segs.map((s) => s.k) : null).toEqual(['line', 'arc', 'line', 'arc', 'line', 'arc',
            'line', 'arc']);
        expect(circle?.color).toBe('#ff0000'); // Stroke none, fill red
        expect(line?.color).toBe('#0000ff');
        // Rotated 90 degrees about (50,50), moved by (10,10): SVG (60,60); Y up in a 200 mm page.
        const c = circle as CircleEnt;
        expect(d.point(c.c)).toMatchObject({ x: 60, y: 140 });
        const scaled = ents[4];
        expect(scaled?.type).toBe('ellipse'); // circle under scale(2 1)
        const sym = ents[8];
        expect(sym ? entityShape(d, sym) : null).toMatchObject({ k: 'path', closed: true });
    });

    it('colors, transforms and XML details', () => {
        expect(cssColor('#abc')).toBe('#aabbcc');
        expect(cssColor('rgb(100%, 0%, 50%)')).toBe('#ff0080');
        expect(cssColor('url(#g)')).toBe('none');
        expect(cssColor('Black')).toBe('#000000');
        const m = parseTransform('translate(10,0) scale(2)');
        expect([m.a, m.d, m.e]).toEqual([2, 2, 10]);
        const x = parseXml('<a b="1 &amp; 2"><![CDATA[<x>]]><!-- c --><c/>&#65;</a>');
        expect(x.attrs.get('b')).toBe('1 & 2');
        expect(x.text).toBe('<x>A');
        expect(x.children.map((c) => c.name)).toEqual(['c']);
        expect(() => parseXml('<a><b></a>')).toThrow();
        expect(() => parseSvg('<html/>')).toThrow('Not an SVG');
    });
});
