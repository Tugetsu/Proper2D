// DXF ASCII reader (SPEC 13): POINT, LINE, ARC, CIRCLE, ELLIPSE, LWPOLYLINE, 2D POLYLINE
// (bulges), SPLINE, TEXT, MTEXT, INSERT / MINSERT, HATCH (boundaries), SOLID / TRACE
// (outline) in the ENTITIES section and in the BLOCKS section; LAYER (color, true color,
// linetype, lineweight, on/off, frozen, locked), LTYPE and STYLE tables; $INSUNITS,
// $LTSCALE. Other entity types and paper space entities are counted and reported. The
// result is the intermediate model also used for DWG (converted to DXF by LibreDWG).
// Import never creates constraints (SPEC 13); turning the model into drawing records is
// in import.ts. No DOM.

import { aciToHex } from '../../core/colors';
import { linetypeDef, LINETYPES } from '../../core/linetypes';
import type { Color, Lineweight, Pt, TextHAlign, TextVAlign } from '../../core/types';
import { INSUNITS_MM } from './common';

export { fontForStyle, importDxf, reportText, type ImportOptions, type ImportReport } from './import';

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
    lineweight: number; // mm
    visible: boolean;
    frozen: boolean;
    locked: boolean;
}

export interface DxfAttrs {
    layer: string;
    color: Color; // 'bylayer' | 'byblock' | ACI | #rrggbb
    linetype: string; // 'bylayer' or known name
    lineweight: Lineweight; // 'bylayer' or mm
    ltscale: number; // Entity linetype scale (group 48) times the factor of a matched custom linetype
}

export type DxfEntity =
    | (DxfAttrs & { type: 'line'; a: Pt; b: Pt })
    | (DxfAttrs & { type: 'circle'; c: Pt; r: number })
    | (DxfAttrs & { type: 'arc'; c: Pt; r: number; a0: number; a1: number }) // Degrees, CCW
    | (DxfAttrs & { type: 'point'; p: Pt })
    | (DxfAttrs & { type: 'poly'; pts: Pt[]; bulges: number[]; closed: boolean }) // bulges[i]: segment from pts[i]
    | (DxfAttrs & { type: 'ellipse'; c: Pt; major: Pt; ratio: number; t0: number; t1: number }) // major: relative; radians
    | (DxfAttrs & { type: 'spline'; degree: number; knots: number[]; weights: number[]; ctrl: Pt[]; fit: Pt[] })
    | (DxfAttrs & { type: 'text'; text: string; at: Pt; height: number; angle: number; style: string; halign: TextHAlign;
        valign: TextVAlign; lineSpacing: number }) // angle: radians
    | DxfInsert
    | (DxfAttrs & { type: 'hatch'; loops: DxfEntity[] }); // Boundary paths

// INSERT / MINSERT: block placed at `at` (rotation in degrees, scales may be negative);
// MINSERT repeats it cols x rows times with the spacings along the rotated block axes.
export interface DxfInsert extends DxfAttrs {
    type: 'insert';
    block: string;
    at: Pt;
    sx: number;
    sy: number;
    rot: number;
    cols: number;
    rows: number;
    colSp: number;
    rowSp: number;
}

export interface DxfBlock {
    name: string;
    base: Pt;
    entities: DxfEntity[];
}

export interface DxfData {
    insunits: number | null; // null = not in file
    ltscale: number; // $LTSCALE (1 when absent)
    unitMm: number | null; // mm per unit, null = unknown (ask)
    layers: DxfLayer[];
    styles: Map<string, string>; // Text style name (upper case) -> font file
    ltypes: Map<string, number[]>; // LTYPE name (upper case) -> pattern in drawing units
    blocks: Map<string, DxfBlock>; // By name (upper case)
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

function count(data: DxfData, kind: string): void {
    data.unsupported.set(kind, (data.unsupported.get(kind) ?? 0) + 1);
}

// Records that close or belong to another record (not counted on their own).
const TRAILING = new Set(['SEQEND', 'VERTEX', 'ENDBLK']);

export function parseDxf(text: string): DxfData {
    if (text.startsWith('AutoCAD Binary DXF')) throw new DxfError('Binary DXF is not supported yet');
    const ps = pairs(text);
    const data: DxfData = { insunits: null, ltscale: 1, unitMm: null, layers: [], styles: new Map(), ltypes: new Map(),
        blocks: new Map(), entities: [], unsupported: new Map(), warnings: [] };
    // Linetype patterns first: layers and entities refer to them by name.
    readLtypes(ps, data);
    let i = 0;
    const at = (k: number): Pair | undefined => ps[k];
    let section = '';
    let block: DxfBlock | null = null;
    let inBlock = false; // Between BLOCK and ENDBLK (block null: model / paper space block, skipped)
    let paperBlock = false;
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
            data.layers.push(readLayer(ps.slice(i + 1, end), data));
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
        if (section === 'BLOCKS' && code === 0 && val === 'BLOCK') {
            const end = nextZero(ps, i + 1);
            let name = '', x = 0, y = 0;
            for (const [c, v] of ps.slice(i + 1, end)) {
                if (c === 2 && !name) name = v;
                else if (c === 10) x = num(v);
                else if (c === 20) y = num(v);
            }
            const u = name.toUpperCase();
            inBlock = true;
            paperBlock = u.startsWith('*PAPER_SPACE');
            block = u.startsWith('*MODEL_SPACE') || u.startsWith('*PAPER_SPACE') ? null : { name, base: { x, y }, entities: [] };
            if (block) data.blocks.set(u, block);
            i = end;
            continue;
        }
        if (section === 'BLOCKS' && code === 0 && val === 'ENDBLK') {
            block = null;
            inBlock = false;
            i = nextZero(ps, i + 1);
            continue;
        }
        if ((section === 'ENTITIES' || (section === 'BLOCKS' && inBlock)) && code === 0) {
            if (section === 'BLOCKS' && !block) {
                if (paperBlock && !TRAILING.has(val)) count(data, 'paper space entities');
                i = nextZero(ps, i + 1);
                continue;
            }
            const sink = block ? block.entities : data.entities;
            if (val === 'POLYLINE') {
                i = readPolyline(ps, i, data, sink);
                continue;
            }
            const end = nextZero(ps, i + 1);
            readEntity(val, ps.slice(i + 1, end), data, sink);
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

// LTYPE table: pattern elements (group 49) per name.
function readLtypes(ps: Pair[], data: DxfData): void {
    let inTables = false;
    for (let i = 0; i < ps.length; i++) {
        const [c, v] = ps[i] ?? [-1, ''];
        if (c === 0 && v === 'SECTION') inTables = ps[i + 1]?.[1] === 'TABLES';
        if (!inTables || c !== 0 || v !== 'LTYPE') continue;
        const end = nextZero(ps, i + 1);
        let name = '';
        const pat: number[] = [];
        for (const [cc, vv] of ps.slice(i + 1, end)) {
            if (cc === 2) name = vv;
            else if (cc === 49) pat.push(num(vv));
        }
        if (name) data.ltypes.set(name.toUpperCase(), pat);
        i = end - 1;
    }
}

// A linetype name of the file as a known linetype and the scale of its dashes: by name,
// else a known linetype whose pattern the file's pattern is a multiple of (CENTER2 =
// CENTER x 0.5). The base is the file's own pattern of the known name when it has one
// (known names are read by name, with their dash lengths), else ours; 1 % tolerance for
// rounded patterns.
function matchLinetype(name: string, data: DxfData): { name: string; k: number } | null {
    const d = linetypeDef(name);
    if (d) return { name: d.name, k: 1 };
    const pat = data.ltypes.get(name.toUpperCase());
    if (!pat) return null;
    if (pat.length === 0) return { name: 'CONTINUOUS', k: 1 };
    for (const lt of LINETYPES) {
        const base = data.ltypes.get(lt.name) ?? lt.pattern;
        if (base.length !== pat.length || base.length === 0) continue;
        const j = base.findIndex((v) => v !== 0);
        const ref = base[j] ?? 0, got = pat[j] ?? 0;
        if (ref === 0) continue;
        const k = got / ref;
        const len = base.reduce((t, v) => t + Math.abs(v), 0) * k;
        if (k > 0 && base.every((v, m) => Math.abs((pat[m] ?? 0) - v * k) <= 0.01 * len)) return { name: lt.name, k };
    }
    return null;
}

// Group 370: hundredths of a mm; negative = ByLayer / ByBlock / default.
function lineweightMm(v: string): number | null {
    const n = parseInt(v, 10);
    return Number.isNaN(n) || n < 0 ? null : n / 100;
}

function readLayer(body: Pair[], data: DxfData): DxfLayer {
    let name = '0', aci = 7, lt = 'CONTINUOUS', flags = 0, lw = 0.25;
    let rgb: string | null = null;
    for (const [c, v] of body) {
        if (c === 2) name = v;
        else if (c === 62) aci = parseInt(v, 10);
        else if (c === 6) lt = v;
        else if (c === 70) flags = parseInt(v, 10);
        else if (c === 370) lw = lineweightMm(v) ?? 0.25;
        else if (c === 420) rgb = '#' + (parseInt(v, 10) & 0xffffff).toString(16).padStart(6, '0');
    }
    const known = matchLinetype(lt, data);
    if (!known) data.warnings.push('Unknown linetype "' + lt + '" of layer ' + name + ' read as CONTINUOUS');
    return {
        name, color: rgb ?? aciToHex(Math.abs(aci) || 7), linetype: known ? known.name : 'CONTINUOUS', lineweight: lw,
        visible: aci >= 0, frozen: (flags & 1) !== 0, locked: (flags & 4) !== 0,
    };
}

function readAttrs(body: Pair[], data: DxfData): DxfAttrs {
    let layer = '0', linetype = 'bylayer', ltscale = 1, k = 1;
    let color: Color = 'bylayer';
    let lineweight: Lineweight = 'bylayer';
    for (const [c, v] of body) {
        if (c === 8) layer = v;
        else if (c === 48) {
            const s = parseFloat(v);
            if (s > 0) ltscale = s;
        } else if (c === 62) {
            const n = parseInt(v, 10);
            if (n >= 1 && n <= 255) color = n;
            else if (n === 0) color = 'byblock';
        } else if (c === 420) {
            color = '#' + (parseInt(v, 10) & 0xffffff).toString(16).padStart(6, '0');
        } else if (c === 370) {
            lineweight = lineweightMm(v) ?? 'bylayer';
        } else if (c === 6) {
            const u = v.toUpperCase();
            if (u === 'BYLAYER' || u === 'BYBLOCK') linetype = 'bylayer';
            else {
                const d = matchLinetype(u, data);
                if (d) {
                    linetype = d.name;
                    k = d.k;
                } else data.warnings.push('Unknown linetype "' + v + '" read as ByLayer');
            }
        }
    }
    return { layer, color, linetype, lineweight, ltscale: ltscale * k };
}

// Paper space entities (group 67 = 1) are not imported.
function paperSpace(body: Pair[]): boolean {
    return body.some(([c, v]) => c === 67 && parseInt(v, 10) === 1);
}

// Extrusion (0,0,-1) mirrors the OCS X axis: x and the bulge sign flip.
function polyEntity(attrs: DxfAttrs, pts: Pt[], bulges: number[], closed: boolean, flip: boolean): DxfEntity {
    return {
        ...attrs, type: 'poly', closed, pts: flip ? pts.map((p) => ({ x: -p.x, y: p.y })) : pts,
        bulges: flip ? bulges.map((b) => -b) : bulges,
    };
}

// LWPOLYLINE: vertices are 10/20 pairs, each optionally followed by a 42 bulge.
function readLwPolyline(body: Pair[], attrs: DxfAttrs, sink: DxfEntity[]): void {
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
    sink.push(polyEntity(attrs, pts, bulges, (flags & 1) !== 0, flip));
}

// POLYLINE ... VERTEX ... SEQEND. 3D polylines and meshes are reported as unsupported.
// Returns the index after SEQEND.
function readPolyline(ps: Pair[], start: number, data: DxfData, sink: DxfEntity[]): number {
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
    if (paperSpace(head)) {
        count(data, 'paper space entities');
        return end;
    }
    if ((flags & (8 | 16 | 64)) !== 0) {
        count(data, (flags & 8) !== 0 ? 'POLYLINE (3D)' : 'POLYLINE (mesh)');
        return end;
    }
    sink.push(polyEntity(attrs, pts, bulges, (flags & 1) !== 0, flip));
    return end;
}

function readEntity(type: string, body: Pair[], data: DxfData, sink: DxfEntity[]): void {
    if (TRAILING.has(type)) return;
    if (paperSpace(body)) {
        count(data, 'paper space entities');
        return;
    }
    const g = new Map<number, string>();
    for (const [c, v] of body) if (!g.has(c)) g.set(c, v);
    const attrs = readAttrs(body, data);
    const n = (c: number): number => num(g.get(c));
    // Extrusion (0,0,-1): OCS X axis is mirrored (arcs, circles).
    const flip = n(230) < 0;
    switch (type) {
        case 'LWPOLYLINE':
            readLwPolyline(body, attrs, sink);
            return;
        case 'LINE':
            sink.push({ ...attrs, type: 'line', a: { x: n(10), y: n(20) }, b: { x: n(11), y: n(21) } });
            return;
        case 'POINT':
            sink.push({ ...attrs, type: 'point', p: { x: n(10), y: n(20) } });
            return;
        case 'CIRCLE':
            sink.push({ ...attrs, type: 'circle', c: { x: flip ? -n(10) : n(10), y: n(20) }, r: n(40) });
            return;
        case 'ELLIPSE': {
            const ratio = n(40);
            // Center and major axis are WCS; with extrusion (0,0,-1) the minor axis points the
            // other way, so the parameter runs clockwise: t -> -t.
            const c = { x: n(10), y: n(20) }, major = { x: n(11), y: n(21) };
            let t0 = g.has(41) ? n(41) : 0, t1 = g.has(42) ? n(42) : 2 * Math.PI;
            if (flip) [t0, t1] = [-t1, -t0];
            sink.push({ ...attrs, type: 'ellipse', c, major, ratio, t0, t1 });
            return;
        }
        case 'SPLINE':
            sink.push(readSpline(body, attrs));
            return;
        case 'TEXT':
            readText(g, attrs, data, sink);
            return;
        case 'MTEXT':
            readMText(body, g, attrs, sink);
            return;
        case 'ARC': {
            const a0 = n(50), a1 = n(51);
            sink.push(flip
                ? { ...attrs, type: 'arc', c: { x: -n(10), y: n(20) }, r: n(40), a0: 180 - a1, a1: 180 - a0 }
                : { ...attrs, type: 'arc', c: { x: n(10), y: n(20) }, r: n(40), a0, a1 });
            return;
        }
        case 'INSERT': {
            const x = n(10), y = n(20);
            const sx = g.has(41) ? n(41) : 1, sy = g.has(42) ? n(42) : 1, rot = n(50);
            const cols = Math.max(1, parseInt(g.get(70) ?? '1', 10) || 1), rows = Math.max(1, parseInt(g.get(71) ?? '1', 10) || 1);
            // Extrusion (0,0,-1) mirrors the OCS X axis: the insert point x, the rotation and
            // the X scale change sign.
            sink.push({ ...attrs, type: 'insert', block: g.get(2) ?? '', at: { x: flip ? -x : x, y }, sx: flip ? -sx : sx, sy,
                rot: flip ? -rot : rot, cols, rows, colSp: n(44), rowSp: n(45) });
            return;
        }
        case 'HATCH':
            sink.push({ ...attrs, type: 'hatch', loops: readHatchLoops(body, attrs, flip) });
            return;
        case 'SOLID':
        case 'TRACE': {
            // Corners in the order 1 2 4 3; a triangle repeats corner 3 as corner 4.
            const [p1, p2, p3, p4] = [10, 11, 12, 13].map((k) => ({ x: flip ? -n(k) : n(k), y: n(k + 10) })) as [Pt, Pt, Pt, Pt];
            const pts = Math.hypot(p3.x - p4.x, p3.y - p4.y) < 1e-12 ? [p1, p2, p3] : [p1, p2, p4, p3];
            sink.push({ ...attrs, type: 'poly', pts, bulges: pts.map(() => 0), closed: true });
            return;
        }
        default:
            count(data, type);
    }
}

function readSpline(body: Pair[], attrs: DxfAttrs): DxfEntity {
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
    return { ...attrs, type: 'spline', degree, knots, weights, ctrl, fit };
}

// HATCH boundary paths (the pattern lines and seed points after them are ignored). A
// polyline path, or an edge path of lines and circular arcs that join up, becomes one
// closed polyline; elliptic arc and spline edges come as entities of their own (and the
// lines and arcs of such a path as single segments).
function readHatchLoops(body: Pair[], attrs: DxfAttrs, flip: boolean): DxfEntity[] {
    const out: DxfEntity[] = [];
    let k = body.findIndex(([c]) => c === 91);
    if (k < 0) return out;
    const nPaths = parseInt(body[k]?.[1] ?? '0', 10);
    k++;
    const nextCode = (): number | undefined => body[k]?.[0];
    const take = (code: number): number => {
        // Next value of `code` (other codes in between, such as 330 handles, are skipped).
        while (k < body.length && body[k]?.[0] !== code) k++;
        const v = num(body[k]?.[1]);
        k++;
        return v;
    };
    const deg = Math.PI / 180;
    for (let p = 0; p < nPaths && k < body.length; p++) {
        const type = take(92);
        if ((type & 2) !== 0) {
            const hasBulge = take(72) !== 0;
            take(73); // Closed flag: a boundary is always closed
            const n = take(93);
            const pts: Pt[] = [], bulges: number[] = [];
            for (let i = 0; i < n; i++) {
                pts.push({ x: take(10), y: take(20) });
                bulges.push(hasBulge && nextCode() === 42 ? take(42) : 0);
            }
            out.push(polyEntity(attrs, pts, bulges, true, flip));
            continue;
        }
        const n = take(93);
        const segs: { a: Pt; b: Pt; bulge: number }[] = [];
        const extra: DxfEntity[] = [];
        for (let i = 0; i < n; i++) {
            const et = take(72);
            if (et === 1) {
                const a = { x: take(10), y: take(20) }, b = { x: take(11), y: take(21) };
                segs.push({ a, b, bulge: 0 });
            } else if (et === 2) {
                const c = { x: take(10), y: take(20) }, r = take(40);
                let a0 = take(50), a1 = take(51);
                const ccw = take(73) !== 0;
                // A clockwise edge stores mirrored angles.
                if (!ccw) [a0, a1] = [-a0, -a1];
                let sweep = ccw ? a1 - a0 : a0 - a1; // Degrees along the run
                while (sweep <= 0) sweep += 360;
                const a = { x: c.x + r * Math.cos(a0 * deg), y: c.y + r * Math.sin(a0 * deg) };
                const b = { x: c.x + r * Math.cos(a1 * deg), y: c.y + r * Math.sin(a1 * deg) };
                segs.push({ a, b, bulge: Math.tan(sweep * deg / 4) * (ccw ? 1 : -1) });
            } else if (et === 3) {
                const c = { x: take(10), y: take(20) }, major = { x: take(11), y: take(21) };
                const ratio = take(40);
                let t0 = take(50) * deg, t1 = take(51) * deg;
                if (take(73) === 0) [t0, t1] = [-t1, -t0];
                extra.push(flip
                    ? { ...attrs, type: 'ellipse', c: { x: -c.x, y: c.y }, major: { x: -major.x, y: major.y }, ratio, t0: -t1, t1: -t0 }
                    : { ...attrs, type: 'ellipse', c, major, ratio, t0, t1 });
            } else if (et === 4) {
                const degree = take(94);
                const rational = take(73) !== 0;
                take(74);
                const nk = take(95), nc = take(96);
                const knots: number[] = [], ctrl: Pt[] = [], weights: number[] = [];
                for (let j = 0; j < nk; j++) knots.push(take(40));
                for (let j = 0; j < nc; j++) {
                    const x = take(10);
                    ctrl.push({ x: flip ? -x : x, y: take(20) });
                    if (rational) weights.push(take(42));
                }
                const nf = nextCode() === 97 ? take(97) : 0;
                const fit: Pt[] = [];
                for (let j = 0; j < nf; j++) {
                    const x = take(11);
                    fit.push({ x: flip ? -x : x, y: take(21) });
                }
                extra.push({ ...attrs, type: 'spline', degree, knots, weights, ctrl, fit });
            }
        }
        const loop = extra.length === 0 ? chainEdges(segs) : null;
        if (loop) out.push(polyEntity(attrs, loop.map((s) => s.a), loop.map((s) => s.bulge), true, flip));
        else for (const s of segs) out.push(polyEntity(attrs, [s.a, s.b], [s.bulge, 0], false, flip));
        out.push(...extra);
    }
    return out;
}

// Edges of a boundary path joined head to tail into one loop (an edge may run either
// way: a reversed edge swaps its ends and its bulge sign), else null.
function chainEdges(segs: readonly { a: Pt; b: Pt; bulge: number }[]): { a: Pt; b: Pt; bulge: number }[] | null {
    const first = segs[0];
    if (!first || segs.length < 2) return null;
    const near = (p: Pt, q: Pt): boolean => Math.hypot(p.x - q.x, p.y - q.y) <= 1e-6 * Math.max(1, Math.abs(p.x), Math.abs(p.y));
    const out = [first];
    for (const s of segs.slice(1)) {
        const end = out[out.length - 1]?.b ?? first.b;
        if (near(s.a, end)) out.push(s);
        else if (near(s.b, end)) out.push({ a: s.b, b: s.a, bulge: -s.bulge });
        else if (out.length === 1 && (near(s.a, first.a) || near(s.b, first.a))) {
            // The first edge runs the other way.
            out[0] = { a: first.b, b: first.a, bulge: -first.bulge };
            out.push(near(s.a, first.a) ? s : { a: s.b, b: s.a, bulge: -s.bulge });
        } else return null;
    }
    const last = out[out.length - 1];
    return last && near(last.b, out[0]?.a ?? last.b) ? out : null;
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

function readText(g: Map<number, string>, attrs: DxfAttrs, data: DxfData, sink: DxfEntity[]): void {
    const n = (c: number): number => num(g.get(c));
    const h = parseInt(g.get(72) ?? '0', 10), v = parseInt(g.get(73) ?? '0', 10);
    if (h === 3 || h === 5) data.warnings.push('TEXT "aligned" / "fit" imported as left aligned');
    const halign: TextHAlign = h === 1 || h === 4 ? 'center' : h === 2 ? 'right' : 'left';
    const valign: TextVAlign = h === 4 || v === 2 ? 'middle' : v === 3 ? 'top' : 'baseline';
    const second = (h !== 0 && h !== 3 && h !== 5) || v !== 0;
    const text = textCodes(g.get(1) ?? '');
    if (text.trim() === '') return;
    sink.push({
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

function readMText(body: Pair[], g: Map<number, string>, attrs: DxfAttrs, sink: DxfEntity[]): void {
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
    sink.push({
        ...attrs, type: 'text', text, at, height, angle, style: g.get(7) ?? 'STANDARD',
        halign: col === 1 ? 'center' : col === 2 ? 'right' : 'left', valign: row === 0 ? 'top' : row === 1 ? 'middle' : 'baseline',
        lineSpacing,
    });
}
