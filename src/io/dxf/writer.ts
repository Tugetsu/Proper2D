// DXF ASCII writer (SPEC 14). R2000 (AC1015, default): handles, subclass markers,
// LWPOLYLINE, ELLIPSE, SPLINE, true color and lineweights. R12 (AC1009, option): 2D
// POLYLINE with VERTEX records; ellipses, splines and Bezier segments as polylines within
// a tolerance. Both: LINE, ARC, CIRCLE, POINT, TEXT with a STYLE per font (or texts as
// polylines), layers with color and linetype, LTYPE table; part instances exploded
// (default) or as BLOCK / INSERT (one block per part and set of parameter values).
// Exported: entities on visible, unfrozen, non-construction layers that are exportable
// (unless all layers are asked for) and are not construction entities themselves;
// optionally the selection only. No DOM.

import { effectiveLayer } from '../../core/layers';
import { hexToAci, nearestAci } from '../../core/colors';
import { flatten, type Cubic, type Ell } from '../../core/curve';
import { Drawing } from '../../core/drawing';
import { arcGeom, ellShape, P, splineNurbs } from '../../core/entities';
import { distToShape } from '../../core/geom';
import { LINEWEIGHTS, linetypeDef } from '../../core/linetypes';
import { isRational, toCubics } from '../../core/nurbs';
import { explodedCopy, instanceAngle, instanceEval, isSkewed, overrideValues } from '../../core/parts';
import { partBulge, polyParts } from '../../core/poly';
import { textLayout } from '../../core/text';
import type { Entity, Id, Layer, PartRefEnt, PolylineEnt, Pt, TextEnt } from '../../core/types';
import { selectionCopy } from '../exportGeom';
import { dxfName, dxfNum } from './common';

export interface DxfExportResult {
    text: string;
    entities: number; // Entities of the drawing written (an instance as INSERT counts as one)
    skipped: number; // Entities not exported (construction, hidden or non-exportable layer)
    unsupported: Map<string, number>; // Exportable entities the file cannot hold, by kind (none at present)
    blocks: number; // BLOCK definitions written
}

export interface DxfExportOptions {
    version?: 'R2000' | 'R12'; // Default R2000
    textAsCurves?: boolean; // Texts as polylines (glyph curves flattened)
    selection?: Iterable<Id> | null; // Only these entities of the drawing
    allLayers?: boolean; // Layers not marked exportable too (hidden and construction layers never)
    curveTol?: number | null; // Splines, ellipses and Bezier segments as polylines within this tolerance (mm)
    blocks?: boolean; // Part instances as BLOCK / INSERT instead of exploded geometry
}

// Tolerance for flattening glyph curves, and curves in R12 when none is given (mm).
export const FLATTEN_TOL = 0.01;

function flattenCubic(q: Cubic, out: Pt[], tol: number): void {
    // Subdivide until the control points are within the tolerance of the chord.
    const flat = (c: Cubic): boolean => {
        const d1 = distToShape(c.p1, { k: 'seg', a: c.p0, b: c.p3 }), d2 = distToShape(c.p2, { k: 'seg', a: c.p0, b: c.p3 });
        return Math.max(d1, d2) <= tol;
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
        for (const q of g.parts) if (q.k === 'seg') pts.push(q.b); else flattenCubic(q, pts, FLATTEN_TOL);
        return closeUp(pts, g.closed);
    }).filter((p) => p.pts.length >= 2);
}

function closeUp(pts: Pt[], closed: boolean): { pts: Pt[]; closed: boolean } {
    const a = pts[0], b = pts[pts.length - 1];
    const c = closed && !!a && !!b && Math.hypot(a.x - b.x, a.y - b.y) < 1e-9 && pts.length > 2;
    if (c) pts.pop();
    return { pts, closed: c };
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

const deg = (r: number): number => (r * 180) / Math.PI;

function normDeg(a: number): number {
    const r = ((a % 360) + 360) % 360;
    return Number(r.toFixed(9)) === 360 ? 0 : r;
}

// Lineweight in mm as a DXF lineweight (hundredths of a mm, nearest standard value).
function dxfLineweight(mm: number): number {
    let best = 0;
    for (const v of LINEWEIGHTS) if (Math.abs(v - mm) < Math.abs(best - mm)) best = v;
    return Math.round(best * 100);
}

function colorAci(c: string | number): number {
    return typeof c === 'number' ? c : hexToAci(c) ?? nearestAci(c);
}

interface Block {
    name: string;
    handle: string; // BLOCK_RECORD handle (R2000)
    src: Drawing; // Evaluated part content
}

export function writeDxf(src: Drawing, opts: DxfExportOptions = {}): DxfExportResult {
    const r2000 = (opts.version ?? 'R2000') === 'R2000';
    const tol = opts.curveTol ?? (r2000 ? null : FLATTEN_TOL); // R12 has no curves: always flattened
    const base = opts.selection ? selectionCopy(src, opts.selection) : src;
    const d = opts.blocks ? explodedCopy(base, isSkewed) : explodedCopy(base);
    const out: string[] = [];
    const g = (code: number, v: string | number): void => {
        out.push(String(code).padStart(3, ' '), typeof v === 'number' ? dxfNum(v) : v);
    };
    let nextHandle = 0x20;
    const handle = (): string => (nextHandle++).toString(16).toUpperCase();
    // Handle and owner of a record (R2000 only).
    const own = (owner: string, code = 5): string => {
        const h = handle();
        if (r2000) {
            g(code, h);
            g(330, owner);
        }
        return h;
    };
    const sub = (marker: string): void => { if (r2000) g(100, marker); };

    // Layers by name: the drawing's, then the ones only parts have.
    const layerList: Layer[] = [...d.layers.values()].sort((a, b) => a.id - b.id);
    const layerByName = new Map(layerList.map((l) => [l.name, l]));
    const isExported = (e: Readonly<Entity>, l: Readonly<Layer> | undefined): boolean => {
        const dl = effectiveLayer(d, l ? layerByName.get(l.name) ?? l : undefined);
        // DXF never holds images (SPEC 14).
        return !!dl && e.type !== 'image' && !e.construction && dl.visible && !dl.frozen && (dl.export || !!opts.allLayers) && !dl.construction;
    };

    // Blocks: one per part and set of parameter values, found through the instances.
    const blocks = new Map<string, Block>();
    const usedBlockNames = new Set<string>();
    const blockOf = (holder: Drawing, e: Readonly<PartRefEnt>): Block | null => {
        const part = holder.part(e.part);
        if (!part) return null;
        const values = overrideValues(holder, e).values;
        const key = e.part + ':' + JSON.stringify([...values].sort((a, b) => a[0].localeCompare(b[0])));
        const have = blocks.get(key);
        if (have) return have;
        let name = dxfName(part.name);
        for (let i = 2; usedBlockNames.has(name.toUpperCase()) || name.startsWith('*'); i++) name = dxfName(part.name) + '_' + i;
        usedBlockNames.add(name.toUpperCase());
        const ev = instanceEval(holder, e);
        const b: Block = { name, handle: '', src: ev.drawing };
        blocks.set(key, b);
        for (const l of ev.drawing.layers.values()) {
            if (!layerByName.has(l.name)) {
                layerByName.set(l.name, l);
                layerList.push(l);
            }
        }
        for (const x of ev.drawing.entities()) if (x.type === 'partRef') blockOf(ev.drawing, x);
        return b;
    };

    // Model space entities to write.
    const exported: Readonly<Entity>[] = [];
    let skipped = 0;
    for (const e of d.entities()) {
        if (!isExported(e, d.layer(e.layer))) {
            skipped++;
            continue;
        }
        if (e.type === 'partRef') blockOf(d, e);
        exported.push(e);
    }

    // Unique DXF layer names (by Proper2D name).
    const lname = new Map<string, string>();
    const used = new Set<string>();
    for (const l of layerList) {
        let n = l.name === '0' ? '0' : dxfName(l.name);
        for (let i = 2; used.has(n.toUpperCase()); i++) n = dxfName(l.name) + '_' + i;
        used.add(n.toUpperCase());
        lname.set(l.name, n);
    }

    // Text styles: one per font (STANDARD first).
    const styles = new Map<string, { name: string; file: string }>([['', { name: 'STANDARD', file: 'txt' }]]);
    const allEntities = (): Readonly<Entity>[] => [...exported, ...[...blocks.values()].flatMap((b) => [...b.src.entities()])];
    if (!opts.textAsCurves) {
        for (const e of allEntities()) {
            if (e.type !== 'text' || styles.has(e.font)) continue;
            let n = dxfName(e.font);
            const taken = new Set([...styles.values()].map((v) => v.name.toUpperCase()));
            for (let i = 2; taken.has(n.toUpperCase()); i++) n = dxfName(e.font) + '_' + i;
            styles.set(e.font, { name: n, file: styleFontFile(e.font, e.fontKind) });
        }
    }

    const linetypes = new Set<string>(['CONTINUOUS']);
    for (const l of layerList) linetypes.add(l.linetype);
    for (const e of allEntities()) if (e.linetype !== 'bylayer') linetypes.add(e.linetype);

    // ---- HEADER ----
    g(0, 'SECTION');
    g(2, 'HEADER');
    g(9, '$ACADVER');
    g(1, r2000 ? 'AC1015' : 'AC1009');
    if (r2000) {
        g(9, '$DWGCODEPAGE');
        g(3, 'ANSI_1252');
    }
    g(9, '$INSUNITS');
    g(70, '4');
    g(9, '$MEASUREMENT');
    g(70, '1');
    g(9, '$LTSCALE');
    g(40, d.settings.ltscale);
    const seedAt = out.length;
    if (r2000) {
        g(9, '$HANDSEED');
        g(5, 'FFFF'); // Replaced at the end
    }
    g(0, 'ENDSEC');
    if (r2000) {
        g(0, 'SECTION');
        g(2, 'CLASSES');
        g(0, 'ENDSEC');
    }

    // ---- TABLES ----
    g(0, 'SECTION');
    g(2, 'TABLES');
    const table = (name: string, n: number, body: (owner: string) => void, extra?: () => void): void => {
        g(0, 'TABLE');
        g(2, name);
        const h = own('0');
        sub('AcDbSymbolTable');
        g(70, String(n));
        extra?.();
        body(h);
        g(0, 'ENDTAB');
    };
    const record = (type: string, owner: string, marker: string, name: string, code = 5): string => {
        g(0, type);
        const h = own(owner, code);
        sub('AcDbSymbolTableRecord');
        sub(marker);
        g(2, name);
        g(70, '0');
        return h;
    };
    if (r2000) {
        table('VPORT', 1, (t) => {
            record('VPORT', t, 'AcDbViewportTableRecord', '*Active');
            g(10, 0); g(20, 0); g(11, 1); g(21, 1); g(12, 0); g(22, 0);
            g(40, 100); g(41, 1.5);
        });
    }
    const ltNames = r2000 ? ['ByBlock', 'ByLayer', ...linetypes] : [...linetypes];
    table('LTYPE', ltNames.length, (t) => {
        for (const name of ltNames) {
            const def = linetypeDef(name);
            const pat = def?.pattern ?? [];
            record('LTYPE', t, 'AcDbLinetypeTableRecord', name);
            g(3, def?.description ?? '');
            g(72, '65');
            g(73, String(pat.length));
            g(40, pat.reduce((s, v) => s + Math.abs(v), 0));
            for (const v of pat) {
                g(49, v);
                if (r2000) g(74, '0');
            }
        }
    });
    table('LAYER', layerList.length, (t) => {
        for (const l of layerList) {
            g(0, 'LAYER');
            own(t);
            sub('AcDbSymbolTableRecord');
            sub('AcDbLayerTableRecord');
            g(2, lname.get(l.name) ?? '0');
            g(70, String((l.frozen ? 1 : 0) | (l.locked ? 4 : 0)));
            const aci = colorAci(l.color);
            g(62, String(l.visible ? aci : -aci)); // Negative color = layer off
            if (r2000 && hexToAci(l.color) === null) g(420, String(parseInt(l.color.slice(1), 16)));
            g(6, l.linetype);
            if (r2000) {
                g(290, l.export ? '1' : '0'); // Plot flag
                g(370, String(dxfLineweight(l.lineweight)));
            }
        }
    });
    table('STYLE', styles.size, (t) => {
        for (const st of styles.values()) {
            record('STYLE', t, 'AcDbTextStyleTableRecord', st.name);
            g(40, 0);
            g(41, 1);
            g(50, 0);
            g(71, '0');
            g(42, 2.5);
            g(3, st.file);
            g(4, '');
        }
    });
    if (r2000) {
        table('VIEW', 0, () => { /* none */ });
        table('UCS', 0, () => { /* none */ });
        table('APPID', 1, (t) => { record('APPID', t, 'AcDbRegAppTableRecord', 'ACAD'); });
        table('DIMSTYLE', 1, (t) => { record('DIMSTYLE', t, 'AcDbDimStyleTableRecord', 'Standard', 105); },
            () => { g(100, 'AcDbDimStyleTable'); });
    }
    // Block records (R2000): model and paper space, then the parts.
    let msHandle = '0', psHandle = '0';
    if (r2000) {
        table('BLOCK_RECORD', 2 + blocks.size, (t) => {
            msHandle = record('BLOCK_RECORD', t, 'AcDbBlockTableRecord', '*Model_Space');
            psHandle = record('BLOCK_RECORD', t, 'AcDbBlockTableRecord', '*Paper_Space');
            for (const b of blocks.values()) b.handle = record('BLOCK_RECORD', t, 'AcDbBlockTableRecord', b.name);
        });
    }
    g(0, 'ENDSEC');

    // ---- entity records ----
    const blockName = (holder: Drawing, e: Readonly<PartRefEnt>): string => blockOf(holder, e)?.name ?? '';
    const writeEntities = (holder: Drawing, list: readonly Readonly<Entity>[], owner: string): number => {
        let written = 0;
        const layerOf = (e: Readonly<Entity>): string => lname.get(holder.layer(e.layer)?.name ?? '0') ?? '0';
        const common = (e: Readonly<Entity>, type: string, marker: string): void => {
            g(0, type);
            own(owner);
            sub('AcDbEntity');
            g(8, layerOf(e));
            if (e.linetype !== 'bylayer') g(6, e.linetype);
            if (e.ltscale !== 1) g(48, e.ltscale);
            if (e.color !== 'bylayer') {
                g(62, String(colorAci(e.color)));
                if (r2000 && typeof e.color === 'string' && hexToAci(e.color) === null) {
                    g(420, String(parseInt(e.color.slice(1), 16)));
                }
            }
            if (r2000 && e.lineweight !== 'bylayer') g(370, String(dxfLineweight(e.lineweight)));
            sub(marker);
        };
        // Polyline of points with bulges (LWPOLYLINE in R2000, POLYLINE / VERTEX in R12).
        const poly = (e: Readonly<Entity>, pts: readonly Pt[], closed: boolean, bulge?: (i: number) => number): void => {
            if (r2000) {
                common(e, 'LWPOLYLINE', 'AcDbPolyline');
                g(90, String(pts.length));
                g(70, closed ? '1' : '0');
                g(43, 0);
                pts.forEach((p, i) => {
                    g(10, p.x); g(20, p.y);
                    const b = bulge?.(i) ?? 0;
                    if (b !== 0) g(42, b);
                });
                return;
            }
            common(e, 'POLYLINE', 'AcDb2dPolyline');
            g(66, '1');
            g(10, 0); g(20, 0); g(30, 0);
            g(70, closed ? '1' : '0');
            pts.forEach((p, i) => {
                g(0, 'VERTEX');
                g(8, layerOf(e));
                g(10, p.x); g(20, p.y); g(30, 0);
                const b = bulge?.(i) ?? 0;
                if (b !== 0) g(42, b);
            });
            g(0, 'SEQEND');
            g(8, layerOf(e));
        };
        const spline = (e: Readonly<Entity>, degree: number, knots: readonly number[], weights: readonly number[],
            poles: readonly Pt[], closed: boolean): void => {
            common(e, 'SPLINE', 'AcDbSpline');
            g(210, 0); g(220, 0); g(230, 1);
            const rational = weights.some((w) => Math.abs(w - 1) > 1e-12);
            g(70, String(8 | (rational ? 4 : 0) | (closed ? 1 : 0)));
            g(71, String(degree));
            g(72, String(knots.length));
            g(73, String(poles.length));
            g(74, '0');
            g(42, 1e-10); g(43, 1e-10);
            for (const k of knots) g(40, k);
            if (rational) for (const w of weights) g(41, w);
            for (const p of poles) { g(10, p.x); g(20, p.y); g(30, 0); }
        };
        const ellipse = (e: Readonly<Entity>, s: Ell): void => {
            if (tol !== null) {
                const pts = flatten(s, tol).map((q) => q.p);
                const full = s.sweep >= 2 * Math.PI - 1e-12;
                const c = closeUp(pts, full);
                poly(e, c.pts, c.closed);
                return;
            }
            common(e, 'ELLIPSE', 'AcDbEllipse');
            g(10, s.c.x); g(20, s.c.y); g(30, 0);
            g(11, s.a * Math.cos(s.rot)); g(21, s.a * Math.sin(s.rot)); g(31, 0);
            g(210, 0); g(220, 0); g(230, 1);
            g(40, s.b / s.a);
            g(41, s.t0);
            g(42, s.t0 + s.sweep);
        };
        const polyline = (e: Readonly<PolylineEnt>): void => {
            const parts = polyParts(holder, e);
            const pts = e.v.map((pid) => P(holder, pid));
            if (!parts.some((q) => q.k === 'cubic')) {
                poly(e, pts, e.closed, (i) => { const q = parts[i]; return q ? partBulge(q) : 0; });
                return;
            }
            if (tol !== null) {
                // Bezier segments flattened into the same polyline; arcs stay bulges.
                const vs: Pt[] = [], bs: number[] = [];
                parts.forEach((q, i) => {
                    const a = pts[i];
                    if (!a) return;
                    vs.push(a);
                    if (q.k !== 'cubic') {
                        bs.push(partBulge(q));
                        return;
                    }
                    bs.push(0);
                    const mid: Pt[] = [];
                    flattenCubic(q, mid, tol);
                    mid.pop(); // The segment's end is the next vertex
                    for (const p of mid) { vs.push(p); bs.push(0); }
                });
                if (!e.closed) { const last = pts[pts.length - 1]; if (last) { vs.push(last); bs.push(0); } }
                poly(e, vs, e.closed, (i) => bs[i] ?? 0);
                return;
            }
            // R2000 without flattening: runs of lines and arcs as LWPOLYLINEs, each Bezier
            // segment as a SPLINE.
            let run: number[] = [];
            const flush = (): void => {
                if (!run.length) return;
                const first = run[0] ?? 0;
                const vs = [...run.map((i) => pts[i] ?? { x: 0, y: 0 }), pts[((run[run.length - 1] ?? 0) + 1) % pts.length] ?? { x: 0, y: 0 }];
                poly(e, vs, false, (k) => { const q = parts[first + k]; return k < run.length && q ? partBulge(q) : 0; });
                run = [];
            };
            parts.forEach((q, i) => {
                if (q.k !== 'cubic') {
                    run.push(i);
                    return;
                }
                flush();
                spline(e, 3, [0, 0, 0, 0, 1, 1, 1, 1], [1, 1, 1, 1], [q.p0, q.p1, q.p2, q.p3], false);
            });
            flush();
        };
        for (const e of list) {
            if (holder !== d && !isExported(e, holder.layer(e.layer))) continue;
            written++;
            switch (e.type) {
                case 'text': {
                    if (opts.textAsCurves) {
                        for (const pl of textPolylines(holder, e)) poly(e, pl.pts, pl.closed);
                        break;
                    }
                    const lay = textLayout(holder, e);
                    const h = e.halign === 'left' ? 0 : e.halign === 'center' ? 1 : 2;
                    e.text.split('\n').forEach((line, i) => {
                        const at = lay.baselines[i];
                        if (!at || line.trim() === '') return;
                        common(e, 'TEXT', 'AcDbText');
                        g(10, at.x); g(20, at.y); g(30, 0);
                        g(40, e.height);
                        g(1, dxfText(line));
                        if (e.angle !== 0) g(50, normDeg(deg(e.angle)));
                        g(7, styles.get(e.font)?.name ?? 'STANDARD');
                        if (h !== 0) {
                            g(72, String(h));
                            g(11, at.x); g(21, at.y); g(31, 0);
                        }
                        sub('AcDbText');
                    });
                    break;
                }
                case 'ellipse':
                case 'ellipseArc':
                    ellipse(e, ellShape(holder, e));
                    break;
                case 'spline': {
                    const nb = splineNurbs(holder, e);
                    if (tol !== null) {
                        const cs = toCubics(nb);
                        const first = cs[0];
                        if (!first) break;
                        const pts: Pt[] = [first.p0];
                        for (const q of cs) flattenCubic(q, pts, tol);
                        const c = closeUp(pts, true);
                        poly(e, c.pts, c.closed);
                        break;
                    }
                    const a = nb.poles[0], b = nb.poles[nb.poles.length - 1];
                    const closed = !!a && !!b && Math.hypot(a.x - b.x, a.y - b.y) < 1e-9;
                    spline(e, nb.degree, nb.knots, isRational(nb) ? nb.weights : nb.poles.map(() => 1), nb.poles, closed);
                    break;
                }
                case 'line': {
                    const a = P(holder, e.p1), b = P(holder, e.p2);
                    common(e, 'LINE', 'AcDbLine');
                    g(10, a.x); g(20, a.y); g(30, 0);
                    g(11, b.x); g(21, b.y); g(31, 0);
                    break;
                }
                case 'circle': {
                    const c = P(holder, e.c);
                    common(e, 'CIRCLE', 'AcDbCircle');
                    g(10, c.x); g(20, c.y); g(30, 0);
                    g(40, e.r);
                    break;
                }
                case 'arc': {
                    const ag = arcGeom(P(holder, e.c), P(holder, e.s), P(holder, e.e));
                    common(e, 'ARC', 'AcDbCircle');
                    g(10, ag.c.x); g(20, ag.c.y); g(30, 0);
                    g(40, ag.r);
                    sub('AcDbArc');
                    g(50, normDeg(deg(ag.a0)));
                    g(51, normDeg(deg(ag.a1)));
                    break;
                }
                case 'point': {
                    const p = P(holder, e.p);
                    common(e, 'POINT', 'AcDbPoint');
                    g(10, p.x); g(20, p.y); g(30, 0);
                    break;
                }
                case 'polyline':
                    polyline(e);
                    break;
                case 'partRef': {
                    // Only with the BLOCK option (otherwise instances are exploded first).
                    const b = P(holder, e.b);
                    common(e, 'INSERT', 'AcDbBlockReference');
                    g(2, blockName(holder, e));
                    g(10, b.x); g(20, b.y); g(30, 0);
                    g(41, e.scale);
                    g(42, (e.mirror ? -e.scale : e.scale) * (e.distort?.[1] ?? 1));
                    g(43, e.scale);
                    const a = normDeg(deg(instanceAngle(holder, e)));
                    if (a !== 0) g(50, a);
                    break;
                }
            }
        }
        return written;
    };

    // ---- BLOCKS ----
    g(0, 'SECTION');
    g(2, 'BLOCKS');
    const blockRecord = (name: string, owner: string, body: () => void, paper = false): void => {
        g(0, 'BLOCK');
        own(owner);
        sub('AcDbEntity');
        if (paper && r2000) g(67, '1');
        g(8, '0');
        sub('AcDbBlockBegin');
        g(2, name);
        g(70, '0');
        g(10, 0); g(20, 0); g(30, 0);
        g(3, name);
        g(1, '');
        body();
        g(0, 'ENDBLK');
        own(owner);
        sub('AcDbEntity');
        if (paper && r2000) g(67, '1');
        g(8, '0');
        sub('AcDbBlockEnd');
    };
    if (r2000) {
        blockRecord('*Model_Space', msHandle, () => { /* entities are in ENTITIES */ });
        blockRecord('*Paper_Space', psHandle, () => { /* empty */ }, true);
    }
    for (const b of blocks.values()) blockRecord(b.name, b.handle, () => { writeEntities(b.src, [...b.src.entities()], b.handle); });
    g(0, 'ENDSEC');

    // ---- ENTITIES ----
    g(0, 'SECTION');
    g(2, 'ENTITIES');
    const written = writeEntities(d, exported, msHandle);
    g(0, 'ENDSEC');

    // ---- OBJECTS (R2000): root dictionary with the group dictionary ----
    if (r2000) {
        g(0, 'SECTION');
        g(2, 'OBJECTS');
        const root = handle(), groups = handle();
        g(0, 'DICTIONARY'); g(5, root); g(330, '0'); g(100, 'AcDbDictionary'); g(281, '1');
        g(3, 'ACAD_GROUP'); g(350, groups);
        g(0, 'DICTIONARY'); g(5, groups); g(330, root); g(100, 'AcDbDictionary'); g(281, '1');
        g(0, 'ENDSEC');
        out[seedAt + 3] = (nextHandle).toString(16).toUpperCase();
    }
    g(0, 'EOF');
    return { text: out.join('\n') + '\n', entities: written, skipped, unsupported: new Map(), blocks: blocks.size };
}

// R12 writer of Phase 5 / 7 (kept for its callers): ellipses, splines and Bezier
// segments are now written as polylines within FLATTEN_TOL.
export function writeDxfR12(src: Drawing, opts: Omit<DxfExportOptions, 'version'> = {}): DxfExportResult {
    return writeDxf(src, { ...opts, version: 'R12' });
}
