// DXF ASCII reader: LINE, ARC, CIRCLE, POINT, LWPOLYLINE and 2D POLYLINE (with bulges,
// Phase 5) in the ENTITIES section,
// LAYER table (name, color, linetype, on/off, frozen, locked), $INSUNITS. Other entity
// types are counted and reported. Import never creates constraints (SPEC 13). No DOM.

import { aciToHex } from '../../core/colors';
import type { Drawing } from '../../core/drawing';
import { linetypeDef } from '../../core/linetypes';
import { addArc, addCircle, addLine, addPointEntity, addPolyline } from '../../tools/create';
import type { Color, Id, Pt } from '../../core/types';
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
    | (Attrs & { type: 'poly'; pts: Pt[]; bulges: number[]; closed: boolean }); // bulges[i]: segment from pts[i]

export interface DxfData {
    insunits: number | null; // null = not in file
    ltscale: number; // $LTSCALE (1 when absent)
    unitMm: number | null; // mm per unit, null = unknown (ask)
    layers: DxfLayer[];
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
    const data: DxfData = { insunits: null, ltscale: 1, unitMm: null, layers: [], entities: [], unsupported: new Map(),
        warnings: [] };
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

export function reportText(r: ImportReport): string {
    let s = 'Imported ' + r.entities + ' entities';
    if (r.layersAdded) s += ', ' + r.layersAdded + ' new layers';
    if (r.skipped) s += ', skipped ' + r.skipped + ' invalid';
    if (r.unsupported.size) {
        s += '; not supported: ' + [...r.unsupported].map(([t, n]) => t + ' x' + n).join(', ');
    }
    return s;
}
