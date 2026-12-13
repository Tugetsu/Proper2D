// DXF ASCII reader: LINE, ARC, CIRCLE, POINT, LWPOLYLINE and 2D POLYLINE (with bulges,
// Phase 5), ELLIPSE, SPLINE, TEXT and MTEXT (Phase 7) in the ENTITIES section, STYLE
// table (text fonts),
// LAYER table (name, color, linetype, on/off, frozen, locked), $INSUNITS. Other entity
// types are counted and reported. Import never creates constraints (SPEC 13). No DOM.

import { aciToHex } from '../../core/colors';
import type { Drawing } from '../../core/drawing';
import { linetypeDef } from '../../core/linetypes';
import { addArc, addCircle, addLine, addPointEntity, addPolyline } from '../../tools/create';
import type { Tx } from '../../core/drawing';
import { addEllipse } from '../../core/ellipse';
import { FALLBACK_FONT } from '../../core/fonts';
import { checkNurbs, clamp, interpolate } from '../../core/nurbs';
import { addSpline } from '../../core/spline';
import type { Color, Id, Pt, TextHAlign, TextVAlign } from '../../core/types';
import { INSUNITS_MM } from './common';

export class DxfError extends Error {
    constructor(msg: string) {
        super(msg);
        this.name = 'DxfError';
    }
}

export interface DxfLayer {
    name: string;
    color: string; // #rrggbb
    linetype: string;
    visible: boolean;
    frozen: boolean;
    locked: boolean;
}

interface Attrs {
    layer: string;
    color: Color; // 'bylayer' | ACI | #rrggbb
    linetype: string; // 'bylayer' or known name
    ltscale: number; // Entity linetype scale (group 48), 1 when absent
}

export type DxfEntity =
    | (Attrs & { type: 'line'; a: Pt; b: Pt })
    | (Attrs & { type: 'circle'; c: Pt; r: number })
    | (Attrs & { type: 'arc'; c: Pt; r: number; a0: number; a1: number }) // Degrees, CCW
    | (Attrs & { type: 'point'; p: Pt })
    | (Attrs & { type: 'poly'; pts: Pt[]; bulges: number[]; closed: boolean }) // bulges[i]: segment from pts[i]
    | (Attrs & { type: 'ellipse'; c: Pt; major: Pt; ratio: number; t0: number; t1: number }) // major: relative; radians
    | (Attrs & { type: 'spline'; degree: number; knots: number[]; weights: number[]; ctrl: Pt[]; fit: Pt[] })
    | (Attrs & { type: 'text'; text: string; at: Pt; height: number; angle: number; style: string; halign: TextHAlign;
        valign: TextVAlign; lineSpacing: number }); // angle: radians

export interface DxfData {
    insunits: number | null; // null = not in file
    ltscale: number; // $LTSCALE (1 when absent)
    unitMm: number | null; // mm per unit, null = unknown (ask)
    layers: DxfLayer[];
    styles: Map<string, string>; // Text style name (upper case) -> font file
    entities: DxfEntity[];
    unsupported: Map<string, number>; // Entity type -> count
    warnings: string[];
}

type Pair = [number, string];

function pairs(text: string): Pair[] {
    const lines = text.split(/\r?\n/);
    const out: Pair[] = [];
    for (let i = 0; i + 1 < lines.length; i += 2) {
        const code = parseInt((lines[i] ?? '').trim(), 10);
        if (Number.isNaN(code)) throw new DxfError('Bad group code at line ' + (i + 1));
        out.push([code, (lines[i + 1] ?? '').trim()]);
    }
    return out;
}

export function parseDxf(text: string): DxfData {
    if (text.startsWith('AutoCAD Binary DXF')) throw new DxfError('Binary DXF is not supported yet');
    const ps = pairs(text);
    const data: DxfData = { insunits: null, ltscale: 1, unitMm: null, layers: [], styles: new Map(), entities: [],
        unsupported: new Map(), warnings: [] };
    let i = 0;
    const at = (k: number): Pair | undefined => ps[k];
    let section = '';
    while (i < ps.length) {
        const p = at(i);
        if (!p) break;
        const [code, val] = p;
        if (code === 0 && val === 'SECTION') {
            section = at(i + 1)?.[1] ?? '';
            i += 2;
            continue;
        }
        if (code === 0 && val === 'ENDSEC') {
            section = '';
            i++;
            continue;
        }
        if (code === 0 && val === 'EOF') break;
        if (section === 'HEADER' && code === 9 && val === '$LTSCALE') {
            const v = parseFloat(at(i + 1)?.[1] ?? '');
            if (v > 0) data.ltscale = v;
            i += 2;
            continue;
        }
        if (section === 'HEADER' && code === 9 && val === '$INSUNITS') {
            const v = parseInt(at(i + 1)?.[1] ?? '', 10);
            data.insunits = Number.isNaN(v) ? null : v;
            i += 2;
            continue;
        }
        if (section === 'TABLES' && code === 0 && val === 'LAYER') {
            const end = nextZero(ps, i + 1);
            data.layers.push(readLayer(ps.slice(i + 1, end)));
            i = end;
            continue;
        }
        if (section === 'TABLES' && code === 0 && val === 'STYLE') {
            const end = nextZero(ps, i + 1);
            let name = '', file = '';
            for (const [c, v] of ps.slice(i + 1, end)) {
                if (c === 2) name = v;
                else if (c === 3) file = v;
            }
            if (name) data.styles.set(name.toUpperCase(), file);
            i = end;
            continue;
        }
        if (section === 'ENTITIES' && code === 0 && val === 'POLYLINE') {
            i = readPolyline(ps, i, data);
            continue;
        }
        if (section === 'ENTITIES' && code === 0) {
            const end = nextZero(ps, i + 1);
            readEntity(val, ps.slice(i + 1, end), data);
            i = end;
            continue;
        }
        i++;
    }
    if (data.insunits !== null && data.insunits !== 0) {
        const mm = INSUNITS_MM[data.insunits];
        if (mm === undefined) data.warnings.push('Unknown $INSUNITS ' + data.insunits); else data.unitMm = mm;
    }
    return data;
}

function nextZero(ps: Pair[], from: number): number {
    let k = from;
    while (k < ps.length && ps[k]?.[0] !== 0) k++;
    return k;
}

function num(v: string | undefined): number {
    const n = parseFloat(v ?? '');
    return Number.isFinite(n) ? n : 0;
}

function readLayer(body: Pair[]): DxfLayer {
    let name = '0', aci = 7, lt = 'CONTINUOUS', flags = 0;
    let rgb: string | null = null;
    for (const [c, v] of body) {
        if (c === 2) name = v;
        else if (c === 62) aci = parseInt(v, 10);
        else if (c === 6) lt = v;
        else if (c === 70) flags = parseInt(v, 10);
        else if (c === 420) rgb = '#' + (parseInt(v, 10) & 0xffffff).toString(16).padStart(6, '0');
    }
    const known = linetypeDef(lt);
    return {
        name, color: rgb ?? aciToHex(Math.abs(aci) || 7), linetype: known ? known.name : 'CONTINUOUS',
        visible: aci >= 0, frozen: (flags & 1) !== 0, locked: (flags & 4) !== 0,
    };
}

function readAttrs(body: Pair[], data: DxfData): Attrs {
    let layer = '0', color: Color = 'bylayer', linetype = 'bylayer', ltscale = 1;
    for (const [c, v] of body) {
        if (c === 8) layer = v;
        else if (c === 48) {
            const k = parseFloat(v);
            if (k > 0) ltscale = k;
        }
        else if (c === 62) {
            const n = parseInt(v, 10);
            if (n >= 1 && n <= 255) color = n;
        } else if (c === 420) {
            color = '#' + (parseInt(v, 10) & 0xffffff).toString(16).padStart(6, '0');
        } else if (c === 6) {
            const u = v.toUpperCase();
            if (u === 'BYLAYER' || u === 'BYBLOCK') linetype = 'bylayer';
            else {
                const d = linetypeDef(u);
                if (d) linetype = d.name;
                else data.warnings.push('Unknown linetype "' + v + '" read as ByLayer');
            }
        }
    }
    return { layer, color, linetype, ltscale };
}

// Extrusion (0,0,-1) mirrors the OCS X axis: x and the bulge sign flip.
function polyEntity(attrs: Attrs, pts: Pt[], bulges: number[], closed: boolean, flip: boolean): DxfEntity {
    return {
        ...attrs, type: 'poly', closed, pts: flip ? pts.map((p) => ({ x: -p.x, y: p.y })) : pts,
        bulges: flip ? bulges.map((b) => -b) : bulges,
    };
}

// LWPOLYLINE: vertices are 10/20 pairs, each optionally followed by a 42 bulge.
function readLwPolyline(body: Pair[], attrs: Attrs, data: DxfData): void {
    const pts: Pt[] = [];
    const bulges: number[] = [];
    let flags = 0, flip = false;
    for (const [c, v] of body) {
        if (c === 70) flags = parseInt(v, 10);
        else if (c === 230) flip = num(v) < 0;
        else if (c === 10) {
            pts.push({ x: num(v), y: 0 });
            bulges.push(0);
        } else if (c === 20 && pts.length) {
            const p = pts[pts.length - 1];
            if (p) p.y = num(v);
        } else if (c === 42 && bulges.length) {
            bulges[bulges.length - 1] = num(v);
        }
    }
    data.entities.push(polyEntity(attrs, pts, bulges, (flags & 1) !== 0, flip));
}

// POLYLINE ... VERTEX ... SEQEND. 3D polylines and meshes are reported as unsupported.
// Returns the index after SEQEND.
function readPolyline(ps: Pair[], start: number, data: DxfData): number {
    let end = nextZero(ps, start + 1);
    const head = ps.slice(start + 1, end);
    const attrs = readAttrs(head, data);
    let flags = 0, flip = false;
    for (const [c, v] of head) {
        if (c === 70) flags = parseInt(v, 10);
        else if (c === 230) flip = num(v) < 0;
    }
    const pts: Pt[] = [];
    const bulges: number[] = [];
    while (end < ps.length && ps[end]?.[1] === 'VERTEX') {
        const next = nextZero(ps, end + 1);
        let x = 0, y = 0, b = 0, vf = 0;
        for (const [c, v] of ps.slice(end + 1, next)) {
            if (c === 10) x = num(v);
            else if (c === 20) y = num(v);
            else if (c === 42) b = num(v);
            else if (c === 70) vf = parseInt(v, 10);
        }
        if ((vf & 16) === 0) { // 16: spline frame control point (not on the curve)
            pts.push({ x, y });
            bulges.push(b);
        }
        end = next;
    }
    if (ps[end]?.[1] === 'SEQEND') end = nextZero(ps, end + 1);
    if ((flags & (8 | 16 | 64)) !== 0) {
        const kind = (flags & 8) !== 0 ? 'POLYLINE (3D)' : 'POLYLINE (mesh)';
        data.unsupported.set(kind, (data.unsupported.get(kind) ?? 0) + 1);
        return end;
    }
    data.entities.push(polyEntity(attrs, pts, bulges, (flags & 1) !== 0, flip));
    return end;
}

function readEntity(type: string, body: Pair[], data: DxfData): void {
    const g = new Map<number, string>();
    for (const [c, v] of body) if (!g.has(c)) g.set(c, v);
    const attrs = readAttrs(body, data);
    const n = (c: number): number => num(g.get(c));
    // Extrusion (0,0,-1): OCS X axis is mirrored (arcs, circles).
    const flip = n(230) < 0;
    switch (type) {
        case 'LWPOLYLINE':
            readLwPolyline(body, attrs, data);
            return;
        case 'LINE':
            data.entities.push({ ...attrs, type: 'line', a: { x: n(10), y: n(20) }, b: { x: n(11), y: n(21) } });
            return;
        case 'POINT':
            data.entities.push({ ...attrs, type: 'point', p: { x: n(10), y: n(20) } });
            return;
        case 'CIRCLE':
            data.entities.push({ ...attrs, type: 'circle', c: { x: flip ? -n(10) : n(10), y: n(20) }, r: n(40) });
            return;
        case 'ELLIPSE': {
            const ratio = n(40);
            // Center and major axis are WCS; with extrusion (0,0,-1) the minor axis points the
            // other way, so the parameter runs clockwise: t -> -t.
            const c = { x: n(10), y: n(20) }, major = { x: n(11), y: n(21) };
            let t0 = g.has(41) ? n(41) : 0, t1 = g.has(42) ? n(42) : 2 * Math.PI;
            if (flip) [t0, t1] = [-t1, -t0];
            data.entities.push({ ...attrs, type: 'ellipse', c, major, ratio, t0, t1 });
            return;
        }
        case 'SPLINE':
            readSpline(body, attrs, data);
            return;
        case 'TEXT':
            readText(g, attrs, data);
            return;
        case 'MTEXT':
            readMText(body, g, attrs, data);
            return;
        case 'ARC': {
            const a0 = n(50), a1 = n(51);
            data.entities.push(flip
                ? { ...attrs, type: 'arc', c: { x: -n(10), y: n(20) }, r: n(40), a0: 180 - a1, a1: 180 - a0 }
                : { ...attrs, type: 'arc', c: { x: n(10), y: n(20) }, r: n(40), a0, a1 });
            return;
        }
        default:
            data.unsupported.set(type, (data.unsupported.get(type) ?? 0) + 1);
    }
}

function readSpline(body: Pair[], attrs: Attrs, data: DxfData): void {
    let degree = 3;
    const knots: number[] = [], weights: number[] = [], ctrl: Pt[] = [], fit: Pt[] = [];
    for (const [c, v] of body) {
        if (c === 71) degree = parseInt(v, 10);
        else if (c === 40) knots.push(num(v));
        else if (c === 41) weights.push(num(v));
        else if (c === 10) ctrl.push({ x: num(v), y: 0 });
        else if (c === 20) { const p = ctrl[ctrl.length - 1]; if (p) p.y = num(v); }
        else if (c === 11) fit.push({ x: num(v), y: 0 });
        else if (c === 21) { const p = fit[fit.length - 1]; if (p) p.y = num(v); }
    }
    data.entities.push({ ...attrs, type: 'spline', degree, knots, weights, ctrl, fit });
}

// DXF special characters in TEXT (%%d degree, %%p plus-minus, %%c diameter, %%%).
function textCodes(s: string): string {
    // \U+XXXX characters first, then the %% codes.
    const u = s.replace(/\\U\+([0-9a-fA-F]{4})/g, (_, h: string) => String.fromCharCode(parseInt(h, 16)));
    return u.replace(/%%([dDpPcC%uUoO])/g, (_, c: string) => {
        switch (c.toLowerCase()) {
            case 'd': return '\u00b0';
            case 'p': return '\u00b1';
            case 'c': return '\u00d8';
            case '%': return '%';
            default: return ''; // Underline / overline toggles
        }
    });
}

function readText(g: Map<number, string>, attrs: Attrs, data: DxfData): void {
    const n = (c: number): number => num(g.get(c));
    const h = parseInt(g.get(72) ?? '0', 10), v = parseInt(g.get(73) ?? '0', 10);
    if (h === 3 || h === 5) data.warnings.push('TEXT "aligned" / "fit" imported as left aligned');
    const halign: TextHAlign = h === 1 || h === 4 ? 'center' : h === 2 ? 'right' : 'left';
    const valign: TextVAlign = h === 4 || v === 2 ? 'middle' : v === 3 ? 'top' : 'baseline';
    const second = (h !== 0 && h !== 3 && h !== 5) || v !== 0;
    const text = textCodes(g.get(1) ?? '');
    if (text.trim() === '') return;
    data.entities.push({
        ...attrs, type: 'text', text, at: second ? { x: n(11), y: n(21) } : { x: n(10), y: n(20) }, height: n(40),
        angle: n(50) * Math.PI / 180, style: g.get(7) ?? 'STANDARD', halign, valign, lineSpacing: 1,
    });
}

// MTEXT formatting codes removed; \P is a line break (SPEC 4.2 text has no inline formats).
export function mtextPlain(s: string): string {
    let out = '';
    for (let i = 0; i < s.length; i++) {
        const ch = s[i] ?? '';
        if (ch === '{' || ch === '}') continue;
        if (ch !== '\\') {
            out += ch;
            continue;
        }
        const c = s[i + 1] ?? '';
        i++;
        if (c === 'P') out += '\n';
        else if (c === '~') out += ' ';
        else if (c === '\\' || c === '{' || c === '}') out += c;
        else if ('LlOoKk'.includes(c)) { /* Underline / overline / strike toggles */ }
        else if (c === 'U' && s[i + 1] === '+' && /^[0-9a-fA-F]{4}$/.test(s.slice(i + 2, i + 6))) {
            out += String.fromCharCode(parseInt(s.slice(i + 2, i + 6), 16));
            i += 5;
        }
        else if (c === 'S') {
            // Stacked fraction \Sa^b; -> a/b
            const end = s.indexOf(';', i);
            out += s.slice(i + 1, end < 0 ? undefined : end).replace(/[#^]/, '/');
            i = end < 0 ? s.length : end;
        } else {
            // \f...; \H...; \C...; \A...; \Q...; \T...; \W...: skip to the semicolon
            const end = s.indexOf(';', i);
            i = end < 0 ? s.length : end;
        }
    }
    return textCodes(out);
}

function readMText(body: Pair[], g: Map<number, string>, attrs: Attrs, data: DxfData): void {
    const n = (c: number): number => num(g.get(c));
    let raw = '';
    for (const [c, v] of body) if (c === 3) raw += v;
    raw += g.get(1) ?? '';
    const text = mtextPlain(raw);
    if (text.trim() === '') return;
    const att = parseInt(g.get(71) ?? '1', 10);
    const col = (att - 1) % 3, row = Math.floor((att - 1) / 3);
    const angle = g.has(11) ? Math.atan2(n(21), n(11)) : n(50) * Math.PI / 180;
    const height = n(40);
    const lineSpacing = g.has(44) && n(44) > 0 ? n(44) : 1;
    let at = { x: n(10), y: n(20) };
    const lines = text.split('\n').length;
    if (row === 2 && lines > 1) {
        // Bottom attachment: the first baseline is (lines - 1) line steps above (5/3 of the height each).
        const up = (lines - 1) * height * 5 / 3 * lineSpacing;
        at = { x: at.x - up * Math.sin(angle), y: at.y + up * Math.cos(angle) };
    }
    data.entities.push({
        ...attrs, type: 'text', text, at, height, angle, style: g.get(7) ?? 'STANDARD',
        halign: col === 1 ? 'center' : col === 2 ? 'right' : 'left', valign: row === 0 ? 'top' : row === 1 ? 'middle' : 'baseline',
        lineSpacing,
    });
}

// SHX fonts that have a Hershey counterpart in the bundled set.
const SHX_HERSHEY: Readonly<Record<string, string>> = {
    txt: 'Hershey Roman Simplex', simplex: 'Hershey Roman Simplex', romans: 'Hershey Roman Simplex',
    romand: 'Hershey Roman Duplex', romant: 'Hershey Roman Triplex', romanc: 'Hershey Roman Duplex',
    scripts: 'Hershey Script Simplex', scriptc: 'Hershey Script Complex', italic: 'Hershey Italic',
    italicc: 'Hershey Italic', gothice: 'Hershey Gothic English', gothicg: 'Hershey Gothic German',
    gothici: 'Hershey Gothic Italian', greeks: 'Hershey Greek Simplex', greekc: 'Hershey Greek',
    cyrillic: 'Hershey Cyrillic',
};

// Font of a DXF text style (DECISIONS 2026-12-13).
export function fontForStyle(file: string): { font: string; fontKind: 'outline' | 'single' } {
    const base = file.replace(/^.*[\\/]/, '');
    const m = /^(.*?)(\.([a-z0-9]+))?$/i.exec(base);
    const stem = (m?.[1] ?? base).trim(), ext = (m?.[3] ?? '').toLowerCase();
    if (stem === '') return { font: FALLBACK_FONT.single, fontKind: 'single' };
    if (ext === 'shx' || ext === '') {
        const h = SHX_HERSHEY[stem.toLowerCase()];
        if (h) return { font: h, fontKind: 'single' };
        if (ext === 'shx') return { font: stem, fontKind: 'single' };
    }
    return { font: stem, fontKind: 'outline' };
}

export interface ImportReport {
    entities: number;
    layersAdded: number;
    skipped: number; // Invalid geometry (zero length / radius)
    unsupported: Map<string, number>;
    warnings: string[];
}

// Merge DXF data into the drawing in one transaction. scale = mm per DXF unit.
export function importDxf(d: Drawing, data: DxfData, scale: number): { report: ImportReport; ids: Id[] } {
    const report: ImportReport = { entities: 0, layersAdded: 0, skipped: 0, unsupported: data.unsupported,
        warnings: [...data.warnings] };
    const ids: Id[] = [];
    d.transact('Import DXF', (tx) => {
        const layerIds = new Map<string, Id>();
        for (const l of data.layers) {
            const ex = d.layerByName(l.name);
            if (ex) {
                layerIds.set(l.name, ex.id);
                continue;
            }
            layerIds.set(l.name, tx.addLayer({ name: l.name, parent: null, color: l.color, linetype: l.linetype,
                lineweight: 0.25, visible: l.visible, frozen: l.frozen, locked: l.locked, export: true,
                construction: false }));
            report.layersAdded++;
        }
        const layerFor = (name: string): Id => {
            const known = layerIds.get(name) ?? d.layerByName(name)?.id;
            if (known !== undefined) return known;
            const id = tx.addLayer({ name, parent: null, color: '#ffffff', linetype: 'CONTINUOUS', lineweight: 0.25,
                visible: true, frozen: false, locked: false, export: true, construction: false });
            layerIds.set(name, id);
            report.layersAdded++;
            return id;
        };
        const S = (p: Pt): Pt => ({ x: p.x * scale, y: p.y * scale });
        const deg = Math.PI / 180;
        for (const e of data.entities) {
            let id: Id;
            try {
                switch (e.type) {
                    case 'line': id = addLine(tx, S(e.a), S(e.b)); break;
                    case 'circle': id = addCircle(tx, S(e.c), e.r * scale); break;
                    case 'arc': id = addArc(tx, S(e.c), e.r * scale, e.a0 * deg, e.a1 * deg); break;
                    case 'point': id = addPointEntity(tx, S(e.p)); break;
                    case 'poly': id = addPolyline(tx, e.pts.map(S), e.bulges, e.closed); break;
                    case 'ellipse': {
                        const a = Math.hypot(e.major.x, e.major.y) * scale;
                        const full = Math.abs(e.t1 - e.t0 - 2 * Math.PI) < 1e-9 || Math.abs(e.t1 - e.t0) < 1e-12;
                        id = addEllipse(tx, { c: S(e.c), a, b: a * e.ratio, rot: Math.atan2(e.major.y, e.major.x),
                            ...(full ? {} : { t0: e.t0, t1: e.t1 }) });
                        break;
                    }
                    case 'spline': id = importSpline(tx, e, S); break;
                    case 'text': {
                        const style = data.styles.get(e.style.toUpperCase()) ?? '';
                        const at = S(e.at);
                        if (!(e.height > 0)) throw new Error('bad height');
                        id = tx.addEntity({ type: 'text', p: tx.addPoint(at.x, at.y), text: e.text, ...fontForStyle(style),
                            height: e.height * scale, angle: e.angle, spacing: 0, lineSpacing: e.lineSpacing,
                            halign: e.halign, valign: e.valign });
                        break;
                    }
                }
            } catch {
                report.skipped++;
                continue;
            }
            // The file's $LTSCALE times the entity's scale, relative to this drawing's scale:
            // the dashes look as they did in the file.
            const lts = e.ltscale * data.ltscale / d.settings.ltscale;
            tx.updateEntity(id, { layer: layerFor(e.layer), color: e.color, linetype: e.linetype, ltscale: lts });
            ids.push(id);
            report.entities++;
        }
    });
    return { report, ids };
}

// SPLINE: control points (clamped by knot insertion when the file's knots are not), else
// interpolated through the fit points. Fit points are kept when control points exist.
function importSpline(tx: Tx, e: Extract<DxfEntity, { type: 'spline' }>, S: (p: Pt) => Pt): Id {
    const fit = e.fit.map(S);
    if (e.ctrl.length >= 2) {
        const weights = e.weights.length === e.ctrl.length ? e.weights : e.ctrl.map(() => 1);
        let nb = { degree: e.degree, poles: e.ctrl.map(S), knots: e.knots, weights };
        const err = checkNurbs(nb);
        if (err) throw new Error(err);
        nb = clamp(nb);
        return addSpline(tx, nb, fit.length >= 2 ? fit : null);
    }
    if (fit.length >= 2) return addSpline(tx, interpolate(fit), fit);
    throw new Error('Spline without points');
}

export function reportText(r: ImportReport): string {
    let s = 'Imported ' + r.entities + ' entities';
    if (r.layersAdded) s += ', ' + r.layersAdded + ' new layers';
    if (r.skipped) s += ', skipped ' + r.skipped + ' invalid';
    if (r.unsupported.size) {
        s += '; not supported: ' + [...r.unsupported].map(([t, n]) => t + ' x' + n).join(', ');
    }
    return s;
}
