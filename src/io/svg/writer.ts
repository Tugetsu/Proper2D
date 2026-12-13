// SVG export (SPEC 14): 1:1 in mm (width / height in mm, viewBox in mm), one group per
// layer with the layer name as id (and as an Inkscape layer), colors as stroke, no fill,
// lineweight as stroke width. Arcs, circles and ellipses stay exact (SVG arcs); splines
// and Bezier segments are cubic curves. Y is turned to SVG's Y down. No DOM.

import { ellPoint } from '../../core/entities';
import type { Ell } from '../../core/curve';
import { partStart, type PathPart, type Shape } from '../../core/geom';
import type { Pt } from '../../core/types';
import type { ExportGeom } from '../exportGeom';

const num = (v: number): string => {
    let s = v.toFixed(6);
    if (s.includes('.')) s = s.replace(/0+$/, '').replace(/\.$/, '');
    return s === '-0' ? '0' : s;
};
const xy = (p: Pt): string => num(p.x) + ' ' + num(-p.y);

export function xmlEscape(s: string): string {
    return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

// XML id of a layer name (letters, digits, - _ . only; must not start with a digit).
export function layerId(name: string, used: Set<string>): string {
    let s = name.replace(/[^A-Za-z0-9_.-]/g, '_');
    if (!/^[A-Za-z_]/.test(s)) s = 'L_' + s;
    let id = s;
    for (let i = 2; used.has(id); i++) id = s + '_' + i;
    used.add(id);
    return id;
}

// Arc command to the end of a circular arc run from angle a by sweep (signed, radians).
function arcTo(c: Pt, r: number, a: number, sweep: number): string {
    // Y is turned over: a CCW run (positive sweep) has SVG sweep-flag 0.
    const end = { x: c.x + r * Math.cos(a + sweep), y: c.y + r * Math.sin(a + sweep) };
    return 'A' + num(r) + ' ' + num(r) + ' 0 ' + (Math.abs(sweep) > Math.PI ? 1 : 0) + ' ' + (sweep > 0 ? 0 : 1) + ' ' + xy(end);
}

function ellTo(s: Ell, t0: number, sweep: number): string {
    const end = ellPoint(s, t0 + sweep);
    return 'A' + num(s.a) + ' ' + num(s.b) + ' ' + num(-s.rot * 180 / Math.PI) + ' ' + (Math.abs(sweep) > Math.PI ? 1 : 0)
        + ' ' + (sweep > 0 ? 0 : 1) + ' ' + xy(end);
}

function partData(p: PathPart): string {
    if (p.k === 'seg') return 'L' + xy(p.b);
    if (p.k === 'cubic') return 'C' + xy(p.p1) + ' ' + xy(p.p2) + ' ' + xy(p.p3);
    // A reversed arc part runs from its end back to its start (clockwise).
    return p.rev ? arcTo(p.c, p.r, p.a0 + p.sweep, -p.sweep) : arcTo(p.c, p.r, p.a0, p.sweep);
}

// SVG element of one shape (without its style attributes).
export function shapeElement(s: Shape): string {
    switch (s.k) {
        case 'point': return '';
        case 'seg': return '<path d="M' + xy(s.a) + 'L' + xy(s.b) + '"';
        case 'circle': return '<circle cx="' + num(s.c.x) + '" cy="' + num(-s.c.y) + '" r="' + num(s.r) + '"';
        case 'arc': {
            const a = { x: s.c.x + s.r * Math.cos(s.a0), y: s.c.y + s.r * Math.sin(s.a0) };
            if (s.sweep >= 2 * Math.PI - 1e-12) return shapeElement({ k: 'circle', c: s.c, r: s.r });
            return '<path d="M' + xy(a) + arcTo(s.c, s.r, s.a0, s.sweep) + '"';
        }
        case 'ell': {
            if (s.sweep >= 2 * Math.PI - 1e-12) {
                return '<ellipse cx="' + num(s.c.x) + '" cy="' + num(-s.c.y) + '" rx="' + num(s.a) + '" ry="' + num(s.b)
                    + '" transform="rotate(' + num(-s.rot * 180 / Math.PI) + ' ' + num(s.c.x) + ' ' + num(-s.c.y) + ')"';
            }
            // An SVG arc command spans less than a full turn: split long arcs in two.
            const n = s.sweep > Math.PI ? 2 : 1;
            let d = 'M' + xy(ellPoint(s, s.t0));
            for (let i = 0; i < n; i++) d += ellTo(s, s.t0 + (s.sweep * i) / n, s.sweep / n);
            return '<path d="' + d + '"';
        }
        case 'cubic': return '<path d="M' + xy(s.p0) + 'C' + xy(s.p1) + ' ' + xy(s.p2) + ' ' + xy(s.p3) + '"';
        case 'path': {
            const first = s.parts[0];
            if (!first) return '';
            let d = 'M' + xy(partStart(first));
            for (const p of s.parts) {
                // A full circle as one part (a closed polyline of one arc) splits in two.
                if (p.k === 'arc' && p.sweep >= 2 * Math.PI - 1e-12) {
                    d += partData({ ...p, sweep: Math.PI }) + partData({ ...p, a0: p.a0 + Math.PI, sweep: Math.PI });
                } else d += partData(p);
            }
            if (s.closed) d += 'Z';
            return '<path d="' + d + '"';
        }
    }
}

export function writeSvg(g: ExportGeom, title = 'Proper2D drawing'): string {
    const b = g.box ?? { minX: 0, minY: 0, maxX: 0, maxY: 0 };
    // A margin of half the widest line keeps strokes inside the view box.
    const m = Math.max(0, ...g.items.map((i) => i.width)) / 2;
    const w = b.maxX - b.minX + 2 * m, h = b.maxY - b.minY + 2 * m;
    const out: string[] = [];
    out.push('<?xml version="1.0" encoding="UTF-8"?>');
    out.push('<svg xmlns="http://www.w3.org/2000/svg" xmlns:inkscape="http://www.inkscape.org/namespaces/inkscape" '
        + 'version="1.1" width="' + num(w) + 'mm" height="' + num(h) + 'mm" viewBox="' + num(b.minX - m) + ' '
        + num(-b.maxY - m) + ' ' + num(w) + ' ' + num(h) + '">');
    out.push('<title>' + xmlEscape(title) + '</title>');
    const used = new Set<string>();
    for (const layer of g.layers) {
        const id = layerId(layer, used);
        out.push('<g id="' + id + '" inkscape:groupmode="layer" inkscape:label="' + xmlEscape(layer) + '" fill="none" '
            + 'stroke-linecap="round" stroke-linejoin="round">');
        for (const it of g.items) {
            if (it.layer !== layer) continue;
            const el = shapeElement(it.shape);
            if (!el) continue;
            // Lineweight 0 (thinnest) as a hairline of 0.01 mm: width 0 would not be drawn.
            out.push(el + ' stroke="' + it.color + '" stroke-width="' + num(Math.max(it.width, 0.01)) + '"/>');
        }
        out.push('</g>');
    }
    out.push('</svg>');
    return out.join('\n') + '\n';
}
