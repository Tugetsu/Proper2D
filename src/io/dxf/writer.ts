// DXF R12 (AC1009) ASCII writer: LINE, ARC, CIRCLE, POINT, 2D POLYLINE with bulges
// (Phase 5); TEXT with a STYLE per font, or texts as polylines (Phase 7); layers with ACI
// color and linetype; LTYPE table. R12 has no ELLIPSE / SPLINE: ellipses, splines and
// polylines with Bezier segments are skipped and reported until the R2000 writer
// (Phase 9; DECISIONS 2026-12-13). Exported: entities on visible, unfrozen, exportable,
// non-construction layers that are not construction entities themselves (SPEC 14).

import type { Drawing } from '../../core/drawing';
import { arcGeom, P } from '../../core/entities';
import { hexToAci, nearestAci } from '../../core/colors';
import { linetypeDef } from '../../core/linetypes';
import { partBulge, polyParts } from '../../core/poly';
import type { Cubic } from '../../core/curve';
import { distToShape } from '../../core/geom';
import { explodedCopy } from '../../core/parts';
import { textLayout } from '../../core/text';
import type { Entity, Id, Layer, Pt, TextEnt } from '../../core/types';
import { dxfName, dxfNum } from './common';

export interface DxfExportResult {
    text: string;
    entities: number;
    skipped: number; // Entities not exported (construction, hidden or non-exportable layer)
    unsupported: Map<string, number>; // Exportable entities R12 cannot hold, by kind
}

export interface DxfExportOptions {
    textAsCurves?: boolean; // Texts as polylines (glyph curves flattened to lines)
}

// Chord tolerance for flattening glyph curves (mm).
const FLATTEN_TOL = 0.01;

function flattenCubic(q: Cubic, out: Pt[]): void {
    // Subdivide until the control points are within the tolerance of the chord.
    const flat = (c: Cubic): boolean => {
        const d1 = distToShape(c.p1, { k: 'seg', a: c.p0, b: c.p3 }), d2 = distToShape(c.p2, { k: 'seg', a: c.p0, b: c.p3 });
        return Math.max(d1, d2) <= FLATTEN_TOL;
    };
    const rec = (c: Cubic, depth: number): void => {
        if (depth > 16 || flat(c)) {
            out.push(c.p3);
            return;
        }
        const m = (a: Pt, b: Pt): Pt => ({ x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 });
        const a = m(c.p0, c.p1), b = m(c.p1, c.p2), cc = m(c.p2, c.p3), ab = m(a, b), bc = m(b, cc), mid = m(ab, bc);
        rec({ k: 'cubic', p0: c.p0, p1: a, p2: ab, p3: mid }, depth + 1);
        rec({ k: 'cubic', p0: mid, p1: bc, p2: cc, p3: c.p3 }, depth + 1);
    };
    rec(q, 0);
}

// Glyph paths of a text as point lists (closed: last point back at the first, not repeated).
export function textPolylines(d: Drawing, e: Readonly<TextEnt>): { pts: Pt[]; closed: boolean }[] {
    return textLayout(d, e).paths.map((g) => {
        const first = g.parts[0];
        const pts: Pt[] = first ? [first.k === 'seg' ? first.a : first.p0] : [];
        for (const q of g.parts) if (q.k === 'seg') pts.push(q.b); else flattenCubic(q, pts);
        const a = pts[0], b = pts[pts.length - 1];
        const closed = g.closed && !!a && !!b && Math.hypot(a.x - b.x, a.y - b.y) < 1e-9 && pts.length > 2;
        if (closed) pts.pop();
        return { pts, closed };
    }).filter((p) => p.pts.length >= 2);
}

// Bundled Hershey fonts back to their SHX names (the reader maps them the other way).
const HERSHEY_SHX: Readonly<Record<string, string>> = {
    'Hershey Roman Simplex': 'romans.shx', 'Hershey Roman Duplex': 'romand.shx', 'Hershey Roman Triplex': 'romant.shx',
    'Hershey Script Simplex': 'scripts.shx', 'Hershey Script Complex': 'scriptc.shx', 'Hershey Italic': 'italic.shx',
    'Hershey Gothic English': 'gothice.shx', 'Hershey Gothic German': 'gothicg.shx', 'Hershey Gothic Italian': 'gothici.shx',
    'Hershey Greek Simplex': 'greeks.shx', 'Hershey Greek': 'greekc.shx', 'Hershey Cyrillic': 'cyrillic.shx',
};

export function styleFontFile(font: string, kind: 'outline' | 'single'): string {
    return HERSHEY_SHX[font] ?? font + (kind === 'single' ? '.shx' : '.ttf');
}

// TEXT string: every % as %%% (a %%d in the text stays literal), characters outside
// ASCII as \U+XXXX.
function dxfText(s: string): string {
    let out = '';
    for (const ch of s.replace(/%/g, '%%%')) {
        const c = ch.codePointAt(0) ?? 32;
        out += c >= 32 && c < 127 ? ch : c <= 0xffff ? '\\U+' + c.toString(16).toUpperCase().padStart(4, '0') : '?';
    }
    return out;
}

// Kind name of an exportable entity R12 cannot hold, else null.
function r12Unsupported(e: Readonly<Entity>): string | null {
    if (e.type === 'ellipse' || e.type === 'ellipseArc') return 'ellipse';
    if (e.type === 'spline') return 'spline';
    if (e.type === 'polyline' && e.segs.some((g) => g.k === 'cubic')) return 'polyline with Bezier segments';
    return null;
}

function layerAci(l: Readonly<Layer>): number {
    return hexToAci(l.color) ?? nearestAci(l.color);
}

function isExported(e: Readonly<Entity>, l: Readonly<Layer> | undefined): boolean {
    return !!l && !e.construction && l.visible && !l.frozen && l.export && !l.construction;
}

const deg = (r: number): number => (r * 180) / Math.PI;

export function writeDxfR12(src: Drawing, opts: DxfExportOptions = {}): DxfExportResult {
    const d = explodedCopy(src); // Part instances go out as their geometry
    const out: string[] = [];
    const g = (code: number, v: string | number): void => {
        out.push(String(code).padStart(3, ' '), typeof v === 'number' ? dxfNum(v) : v);
    };

    // Unique DXF layer names.
    const names = new Map<Id, string>();
    const used = new Set<string>();
    for (const l of [...d.layers.values()].sort((a, b) => a.id - b.id)) {
        let n = dxfName(l.name);
        for (let i = 2; used.has(n.toUpperCase()); i++) n = dxfName(l.name) + '_' + i;
        used.add(n.toUpperCase());
        names.set(l.id, n);
    }

    const exported: Readonly<Entity>[] = [];
    let skipped = 0;
    const unsupported = new Map<string, number>();
    for (const e of d.entities()) {
        if (!isExported(e, d.layer(e.layer))) {
            skipped++;
            continue;
        }
        const u = r12Unsupported(e);
        if (u) unsupported.set(u, (unsupported.get(u) ?? 0) + 1); else exported.push(e);
    }

    // Text styles: one per font (STANDARD first).
    const styles = new Map<string, { name: string; file: string }>([['', { name: 'STANDARD', file: 'txt' }]]);
    if (!opts.textAsCurves) {
        for (const e of exported) {
            if (e.type !== 'text' || styles.has(e.font)) continue;
            let n = dxfName(e.font);
            const taken = new Set([...styles.values()].map((v) => v.name.toUpperCase()));
            for (let i = 2; taken.has(n.toUpperCase()); i++) n = dxfName(e.font) + '_' + i;
            styles.set(e.font, { name: n, file: styleFontFile(e.font, e.fontKind) });
        }
    }

    const linetypes = new Set<string>(['CONTINUOUS']);
    for (const l of d.layers.values()) linetypes.add(l.linetype);
    for (const e of exported) if (e.linetype !== 'bylayer') linetypes.add(e.linetype);

    g(0, 'SECTION');
    g(2, 'HEADER');
    g(9, '$ACADVER');
    g(1, 'AC1009');
    g(9, '$INSUNITS');
    g(70, '4');
    g(9, '$MEASUREMENT');
    g(70, '1');
    g(9, '$LTSCALE');
    g(40, d.settings.ltscale);
    g(0, 'ENDSEC');

    g(0, 'SECTION');
    g(2, 'TABLES');
    g(0, 'TABLE');
    g(2, 'LTYPE');
    g(70, String(linetypes.size));
    for (const name of linetypes) {
        const def = linetypeDef(name);
        const pat = def?.pattern ?? [];
        g(0, 'LTYPE');
        g(2, name);
        g(70, '0');
        g(3, def?.description ?? '');
        g(72, '65');
        g(73, String(pat.length));
        g(40, pat.reduce((s, v) => s + Math.abs(v), 0));
        for (const v of pat) g(49, v);
    }
    g(0, 'ENDTAB');
    g(0, 'TABLE');
    g(2, 'LAYER');
    g(70, String(d.layers.size));
    for (const l of [...d.layers.values()].sort((a, b) => a.id - b.id)) {
        g(0, 'LAYER');
        g(2, names.get(l.id) ?? '0');
        g(70, String((l.frozen ? 1 : 0) | (l.locked ? 4 : 0)));
        g(62, String(l.visible ? layerAci(l) : -layerAci(l))); // Negative color = layer off
        g(6, l.linetype);
    }
    g(0, 'ENDTAB');
    g(0, 'TABLE');
    g(2, 'STYLE');
    g(70, String(styles.size));
    for (const st of styles.values()) {
        g(0, 'STYLE');
        g(2, st.name);
        g(70, '0');
        g(40, 0);
        g(41, 1);
        g(50, 0);
        g(71, '0');
        g(42, 2.5);
        g(3, st.file);
        g(4, '');
    }
    g(0, 'ENDTAB');
    g(0, 'ENDSEC');

    g(0, 'SECTION');
    g(2, 'ENTITIES');
    let written = 0;
    const poly2d = (e: Readonly<Entity>, pts: readonly Pt[], closed: boolean, bulge?: (i: number) => number): void => {
        g(0, 'POLYLINE');
        g(8, names.get(e.layer) ?? '0');
        if (e.linetype !== 'bylayer') g(6, e.linetype);
        if (e.ltscale !== 1) g(48, e.ltscale);
        if (e.color !== 'bylayer') g(62, String(typeof e.color === 'number' ? e.color : hexToAci(e.color) ?? nearestAci(e.color)));
        g(66, '1');
        g(10, 0); g(20, 0); g(30, 0);
        g(70, closed ? '1' : '0');
        pts.forEach((p, i) => {
            g(0, 'VERTEX');
            g(8, names.get(e.layer) ?? '0');
            g(10, p.x); g(20, p.y); g(30, 0);
            const b = bulge?.(i) ?? 0;
            if (b !== 0) g(42, b);
        });
        g(0, 'SEQEND');
        g(8, names.get(e.layer) ?? '0');
    };
    for (const e of exported) {
        const common = (type: string): void => {
            g(0, type);
            g(8, names.get(e.layer) ?? '0');
            if (e.linetype !== 'bylayer') g(6, e.linetype);
            if (e.ltscale !== 1) g(48, e.ltscale);
            if (e.color !== 'bylayer') {
                g(62, String(typeof e.color === 'number' ? e.color : hexToAci(e.color) ?? nearestAci(e.color)));
            }
        };
        written++;
        switch (e.type) {
            case 'text': {
                if (opts.textAsCurves) {
                    for (const pl of textPolylines(d, e)) poly2d(e, pl.pts, pl.closed);
                    break;
                }
                const lay = textLayout(d, e);
                const h = e.halign === 'left' ? 0 : e.halign === 'center' ? 1 : 2;
                e.text.split('\n').forEach((line, i) => {
                    const at = lay.baselines[i];
                    if (!at || line.trim() === '') return;
                    common('TEXT');
                    g(10, at.x); g(20, at.y); g(30, 0);
                    g(40, e.height);
                    g(1, dxfText(line));
                    if (e.angle !== 0) g(50, normDeg(deg(e.angle)));
                    g(7, styles.get(e.font)?.name ?? 'STANDARD');
                    if (h !== 0) {
                        g(72, String(h));
                        g(11, at.x); g(21, at.y); g(31, 0);
                    }
                });
                break;
            }
            case 'ellipse':
            case 'ellipseArc':
            case 'spline':
                break; // Not reached: filtered as unsupported in R12
            case 'line': {
                const a = P(d, e.p1), b = P(d, e.p2);
                common('LINE');
                g(10, a.x); g(20, a.y); g(30, 0);
                g(11, b.x); g(21, b.y); g(31, 0);
                break;
            }
            case 'circle': {
                const c = P(d, e.c);
                common('CIRCLE');
                g(10, c.x); g(20, c.y); g(30, 0);
                g(40, e.r);
                break;
            }
            case 'arc': {
                const ag = arcGeom(P(d, e.c), P(d, e.s), P(d, e.e));
                common('ARC');
                g(10, ag.c.x); g(20, ag.c.y); g(30, 0);
                g(40, ag.r);
                g(50, normDeg(deg(ag.a0)));
                g(51, normDeg(deg(ag.a1)));
                break;
            }
            case 'point': {
                const p = P(d, e.p);
                common('POINT');
                g(10, p.x); g(20, p.y); g(30, 0);
                break;
            }
            case 'polyline': {
                // R12 has no LWPOLYLINE: a 2D POLYLINE with VERTEX records and SEQEND.
                const parts = polyParts(d, e);
                poly2d(e, e.v.map((pid) => P(d, pid)), e.closed, (i) => {
                    const part = parts[i];
                    return part && part.k === 'arc' ? partBulge(part) : 0;
                });
                break;
            }
        }
    }
    g(0, 'ENDSEC');
    g(0, 'EOF');
    return { text: out.join('\n') + '\n', entities: written, skipped, unsupported };
}

function normDeg(a: number): number {
    const r = ((a % 360) + 360) % 360;
    return Number(r.toFixed(9)) === 360 ? 0 : r;
}
