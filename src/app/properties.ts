// Property editor model (SPEC 3): fields of the selection and how edits are applied.
// No DOM. Multi-selection shows common fields; differing values have value null
// ("*varies*"). Geometry fields appear when all selected entities have the same type.

import type { Drawing, Tx } from '../core/drawing';
import { arcGeom, ellShape, lineAngle, P, splineNurbs } from '../core/entities';
import { curveLength } from '../core/curve';
import { ellSpecOf, setEllipse } from '../core/ellipse';
import { nurbsLength } from '../core/nurbs';
import { validFit } from '../core/spline';
import { chooseFont, fontList } from '../core/fonts';
import { textFont } from '../core/text';
import { keepFont, textFromField, textToField } from '../tools/text';
import { add, dist, polar } from '../core/geom';
import { aciToHex, isHexColor } from '../core/colors';
import { LINETYPE_NAMES, LINEWEIGHTS } from '../core/linetypes';
import { MIN_LENGTH } from '../core/tolerance';
import type { Entity, EntityType, Id, ImageEnt, PartRefEnt, PolylineEnt } from '../core/types';
import { frameVectors, imageFrame } from '../core/image';
import { isActive, isDim } from '../core/constraints';
import { evalExpr, isPlainNumber } from '../core/expr';
import { evalParams } from '../core/params';
import { instanceAngle, instanceEval, overrideValues } from '../core/parts';
import { partLength } from '../core/geom';
import { polyArea, polyLength, segPart } from '../core/poly';
import { entityName, selectionName } from '../core/names';
import { outlineArea, totalLength } from '../core/outline';
import { setClosed } from '../core/polyedit';
import { fmtDegPlain, fmtNum } from './format';
import { unitScale } from '../core/units';

export interface PropField {
    key: string;
    label: string;
    kind: 'text' | 'choice' | 'bool';
    value: string | boolean | null; // null = values differ
    choices?: { id: string; label: string }[];
    readonly?: boolean;
    expr?: boolean; // Takes an expression (suggestions while typing)
    smart?: boolean; // A text that takes smart texts (suggestions after =)
}

const DEG = Math.PI / 180;

const GEO_FIELDS: Record<EntityType, { key: string; label: string; readonly?: boolean; choice?: boolean }[]> = {
    polyline: [{ key: 'vertices', label: 'Vertices', readonly: true }, { key: 'closed', label: 'Closed' },
        { key: 'length', label: 'Total length', readonly: true }, { key: 'area', label: 'Area', readonly: true }],
    point: [{ key: 'x', label: 'X' }, { key: 'y', label: 'Y' }],
    line: [{ key: 'x1', label: 'Start X' }, { key: 'y1', label: 'Start Y' }, { key: 'x2', label: 'End X' },
        { key: 'y2', label: 'End Y' }, { key: 'length', label: 'Length' }, { key: 'angle', label: 'Angle' }],
    arc: [{ key: 'cx', label: 'Center X' }, { key: 'cy', label: 'Center Y' }, { key: 'radius', label: 'Radius' },
        { key: 'a0', label: 'Start angle' }, { key: 'a1', label: 'End angle' }, { key: 'sweep', label: 'Sweep' },
        { key: 'arclength', label: 'Length', readonly: true }],
    circle: [{ key: 'cx', label: 'Center X' }, { key: 'cy', label: 'Center Y' }, { key: 'radius', label: 'Radius' },
        { key: 'diameter', label: 'Diameter' }, { key: 'length', label: 'Circumference', readonly: true },
        { key: 'area', label: 'Area', readonly: true }],
    ellipse: [{ key: 'cx', label: 'Center X' }, { key: 'cy', label: 'Center Y' }, { key: 'ra', label: 'Major radius' },
        { key: 'rb', label: 'Minor radius' }, { key: 'rot', label: 'Rotation' },
        { key: 'arclength', label: 'Length', readonly: true }, { key: 'area', label: 'Area', readonly: true }],
    ellipseArc: [{ key: 'cx', label: 'Center X' }, { key: 'cy', label: 'Center Y' }, { key: 'ra', label: 'Major radius' },
        { key: 'rb', label: 'Minor radius' }, { key: 'rot', label: 'Rotation' }, { key: 't0', label: 'Start parameter' },
        { key: 't1', label: 'End parameter' }, { key: 'arclength', label: 'Length', readonly: true }],
    spline: [{ key: 'degree', label: 'Degree', readonly: true }, { key: 'poles', label: 'Control points', readonly: true },
        { key: 'fit', label: 'Fit points', readonly: true }, { key: 'length', label: 'Length', readonly: true }],
    text: [{ key: 'x', label: 'Insert X' }, { key: 'y', label: 'Insert Y' }, { key: 'text', label: 'Text' },
        { key: 'font', label: 'Font', choice: true }, { key: 'fontStatus', label: 'Font status', readonly: true },
        { key: 'height', label: 'Height' }, { key: 'angle', label: 'Angle' }, { key: 'spacing', label: 'Letter spacing' },
        { key: 'lineSpacing', label: 'Line spacing' }, { key: 'halign', label: 'Horizontal align', choice: true },
        { key: 'valign', label: 'Vertical align', choice: true }],
    partRef: [{ key: 'part', label: 'Part', choice: true }, { key: 'x', label: 'Base X' }, { key: 'y', label: 'Base Y' },
        { key: 'angle', label: 'Angle' }, { key: 'scale', label: 'Scale' }, { key: 'mirror', label: 'Mirrored' },
        { key: 'stretch', label: 'Height factor' }, { key: 'skew', label: 'Skew' }, { key: 'status', label: 'Status', readonly: true }],
    image: [{ key: 'x', label: 'Origin X' }, { key: 'y', label: 'Origin Y' }, { key: 'width', label: 'Width' },
        { key: 'height', label: 'Height' }, { key: 'angle', label: 'Angle' }, { key: 'opacity', label: 'Opacity %' },
        { key: 'brightness', label: 'Brightness' }, { key: 'contrast', label: 'Contrast' }, { key: 'invert', label: 'Invert' },
        { key: 'source', label: 'Source', readonly: true }],
};

// Override rows of a single selected instance: one per exposed parameter (empty = default).
function overrideFields(d: Drawing, e: Readonly<PartRefEnt>): PropField[] {
    const part = d.part(e.part);
    if (!part) return [];
    const defaults = evalParams(part.content.params).values;
    return part.exposed.map((name) => ({
        key: 'ov:' + name, kind: 'text' as const, expr: true, value: e.overrides[name] ?? '',
        label: name + ' (default ' + fmtNum(defaults.get(name) ?? NaN, d.settings.precision) + ')',
    }));
}


function choicesOf(key: string, d: Drawing): { id: string; label: string }[] {
    if (key === 'halign') return [{ id: 'left', label: 'Left' }, { id: 'center', label: 'Center' }, { id: 'right', label: 'Right' }];
    if (key === 'valign') return [{ id: 'baseline', label: 'Baseline' }, { id: 'middle', label: 'Middle' }, { id: 'top', label: 'Top' }];
    if (key === 'part') return d.parts().map((p) => ({ id: String(p.id), label: p.name }));
    const used: string[] = [];
    for (const e of d.entities()) if (e.type === 'text') used.push(e.font);
    return fontList(used).map((n) => ({ id: n, label: n }));
}

// Fields that hold a length: shown and typed in the drawing's display unit (Phase 13).
const LENGTH_KEYS = new Set(['x', 'y', 'x1', 'y1', 'x2', 'y2', 'length', 'cx', 'cy', 'radius', 'diameter', 'ra', 'rb',
    'height', 'spacing', 'width']);
const isLengthKey = (key: string): boolean => LENGTH_KEYS.has(key) || /^v\d+[xy]$/.test(key);

function geoValue(d: Drawing, e: Readonly<Entity>, key: string, prec: number): string {
    const k = unitScale(d.settings.unit);
    const L = (v: number): string => fmtNum(v / k, prec);
    const aprec = d.settings.anglePrecision;
    switch (e.type) {
        case 'point': {
            const p = P(d, e.p);
            return key === 'x' ? L(p.x) : L(p.y);
        }
        case 'line': {
            const a = P(d, e.p1), b = P(d, e.p2);
            switch (key) {
                case 'x1': return L(a.x);
                case 'y1': return L(a.y);
                case 'x2': return L(b.x);
                case 'y2': return L(b.y);
                case 'length': return L(dist(a, b));
                default: return fmtDegPlain(lineAngle(a, b), aprec);
            }
        }
        case 'arc': {
            const g = arcGeom(P(d, e.c), P(d, e.s), P(d, e.e));
            switch (key) {
                case 'cx': return L(g.c.x);
                case 'cy': return L(g.c.y);
                case 'radius': return L(g.r);
                case 'a0': return fmtDegPlain(norm(g.a0), aprec);
                case 'a1': return fmtDegPlain(norm(g.a1), aprec);
                case 'sweep': return fmtDegPlain(g.sweep, aprec);
                default: return L(g.r * g.sweep);
            }
        }
        case 'circle': {
            const c = P(d, e.c);
            switch (key) {
                case 'cx': return L(c.x);
                case 'cy': return L(c.y);
                case 'radius': return L(e.r);
                case 'length': return L(2 * Math.PI * e.r);
                case 'area': return fmtNum(Math.PI * e.r * e.r / (k * k), prec);
                default: return L(2 * e.r);
            }
        }
        case 'ellipse':
        case 'ellipseArc': {
            const g = ellShape(d, e);
            switch (key) {
                case 'cx': return L(g.c.x);
                case 'cy': return L(g.c.y);
                case 'ra': return L(g.a);
                case 'rb': return L(g.b);
                case 'rot': return fmtDegPlain(norm(g.rot), aprec);
                case 't0': return fmtDegPlain(norm(g.t0), aprec);
                case 't1': return fmtDegPlain(norm(g.t0 + g.sweep), aprec);
                case 'area': return fmtNum(Math.PI * g.a * g.b / (k * k), prec);
                default: return L(curveLength(g));
            }
        }
        case 'text': {
            const p = P(d, e.p);
            switch (key) {
                case 'x': return L(p.x);
                case 'y': return L(p.y);
                case 'text': return textToField(e.text);
                case 'font': return e.font;
                case 'fontStatus': {
                    const f = textFont(e);
                    return f.missing ? 'Missing - shown with ' + (f.font?.name ?? 'no font') : 'Loaded';
                }
                case 'height': return L(e.height);
                case 'angle': return fmtDegPlain(e.angle, aprec);
                case 'spacing': return L(e.spacing);
                case 'lineSpacing': return fmtNum(e.lineSpacing, prec);
                case 'halign': return e.halign;
                default: return e.valign;
            }
        }
        case 'partRef': {
            const b = P(d, e.b);
            switch (key) {
                case 'part': return String(e.part);
                case 'x': return L(b.x);
                case 'y': return L(b.y);
                case 'angle': return fmtDegPlain(norm(instanceAngle(d, e)), aprec);
                case 'scale': return fmtNum(e.scale, prec);
                case 'mirror': return e.mirror ? 'true' : 'false';
                case 'stretch': return fmtNum(e.distort?.[1] ?? 1, prec);
                case 'skew': return fmtDegPlain(Math.atan(e.distort?.[0] ?? 0), aprec);
                default: {
                    const ov = overrideValues(d, e);
                    const ev = instanceEval(d, e);
                    return ov.errors.length ? 'Override error: ' + ov.errors.join('; ')
                        : ev.ok ? 'OK' : 'Default geometry shown: ' + (ev.error ?? 'cannot be solved');
                }
            }
        }
        case 'image': {
            const p = P(d, e.p), f = imageFrame(e);
            switch (key) {
                case 'x': return L(p.x);
                case 'y': return L(p.y);
                case 'width': return L(f.w);
                case 'height': return L(f.h);
                case 'angle': return fmtDegPlain(norm(f.angle), aprec);
                case 'opacity': return fmtNum(e.opacity * 100, 0);
                case 'brightness': return fmtNum(e.brightness, 0);
                case 'contrast': return fmtNum(e.contrast, 0);
                case 'invert': return e.invert ? 'true' : 'false';
                default: {
                    const r = d.image(e.image);
                    return r ? r.name + ', ' + r.w + ' x ' + r.h + ' px, ' + (r.data === null ? 'linked' : 'embedded') : '?';
                }
            }
        }
        case 'spline':
            switch (key) {
                case 'degree': return String(e.degree);
                case 'poles': return String(e.poles.length);
                case 'fit': return String(validFit(d, e)?.length ?? '-');
                default: return L(nurbsLength(splineNurbs(d, e)));
            }
        case 'polyline': {
            const m = /^v(\d+)([xy])$/.exec(key);
            if (m) {
                const p = P(d, e.v[Number(m[1]) - 1] ?? 0);
                return L(m[2] === 'x' ? p.x : p.y);
            }
            const sm = /^s(\d+)$/.exec(key);
            if (sm) {
                const i = Number(sm[1]) - 1;
                const part = segPart(d, e, i);
                return (part.k === 'seg' ? 'Line ' : part.k === 'cubic' ? 'Bezier ' : 'Arc R' + L(part.r) + ' ') + L(partLength(part));
            }
            switch (key) {
                case 'vertices': return String(e.v.length);
                case 'closed': return e.closed ? 'true' : 'false';
                case 'length': return L(polyLength(d, e));
                default: {
                    const a = polyArea(d, e);
                    return a === null ? '-' : fmtNum(a / (k * k), prec);
                }
            }
        }
    }
}

// Vertex and segment rows of a single selected polyline (up to this many vertices).
export const POLY_FIELD_LIMIT = 200;

function polyFields(e: Readonly<PolylineEnt>): { key: string; label: string; readonly?: boolean; choice?: boolean }[] {
    if (e.v.length > POLY_FIELD_LIMIT) return [];
    const out: { key: string; label: string; readonly?: boolean }[] = [];
    e.v.forEach((_, i) => {
        out.push({ key: 'v' + (i + 1) + 'x', label: 'Vertex ' + (i + 1) + ' X' },
            { key: 'v' + (i + 1) + 'y', label: 'Vertex ' + (i + 1) + ' Y' });
        if (i < e.segs.length) out.push({ key: 's' + (i + 1), label: 'Segment ' + (i + 1), readonly: true });
    });
    return out;
}

const norm = (a: number): number => ((a % (2 * Math.PI)) + 2 * Math.PI) % (2 * Math.PI);

// An ACI number (DXF) and the same color as #rrggbb read the same.
export function colorText(c: string | number): string {
    return typeof c === 'number' ? aciToHex(c) : c;
}

function common<T>(vals: T[]): T | null {
    const f = vals[0];
    if (f === undefined) return null;
    return vals.every((v) => v === f) ? f : null;
}

export function getProperties(d: Drawing, ids: ReadonlySet<Id>): PropField[] {
    const ents = [...ids].map((id) => d.entity(id)).filter((e): e is Readonly<Entity> => e !== undefined);
    if (ents.length === 0) return [];
    const prec = d.settings.precision;
    const types = new Set(ents.map((e) => e.type));
    const fields: PropField[] = [];
    fields.push({ key: 'type', label: 'Type', kind: 'text', readonly: true,
        value: selectionName(d, ents.map((e) => e.id)) }); // With its number: "Line 59"
    fields.push({ key: 'layer', label: 'Layer', kind: 'choice', value: common(ents.map((e) => String(e.layer))),
        choices: [...d.layers.values()].map((l) => ({ id: String(l.id), label: l.name })) });
    fields.push({ key: 'color', label: 'Color', kind: 'text', value: common(ents.map((e) => colorText(e.color))) });
    fields.push({ key: 'linetype', label: 'Linetype', kind: 'choice', value: common(ents.map((e) => e.linetype)),
        choices: [{ id: 'bylayer', label: 'ByLayer' }, ...LINETYPE_NAMES.map((n) => ({ id: n, label: n }))] });
    fields.push({ key: 'lineweight', label: 'Lineweight', kind: 'choice',
        value: common(ents.map((e) => String(e.lineweight))),
        choices: [{ id: 'bylayer', label: 'ByLayer' }, ...LINEWEIGHTS.map((w) => ({ id: String(w), label: String(w) }))] });
    fields.push({ key: 'ltscale', label: 'Linetype scale', kind: 'text', expr: true, value: common(ents.map((e) => String(e.ltscale))) });
    fields.push({ key: 'construction', label: 'Construction', kind: 'bool',
        value: common(ents.map((e) => e.construction)) });
    fields.push({ key: 'locked', label: 'Locked', kind: 'bool', value: common(ents.map((e) => e.locked)) });
    if (types.size === 1) {
        const t = ents[0]?.type ?? 'line';
        const first = ents[0];
        const extra = ents.length === 1 && first?.type === 'polyline' ? polyFields(first) : [];
        for (const f of [...GEO_FIELDS[t], ...extra]) {
            if (f.key === 'mirror') {
                fields.push({ key: 'mirror', label: f.label, kind: 'bool',
                    value: common(ents.map((e) => e.type === 'partRef' && e.mirror)) });
                continue;
            }
            if (f.key === 'invert') {
                fields.push({ key: 'invert', label: f.label, kind: 'bool', value: common(ents.map((e) => e.type === 'image' && e.invert)) });
                continue;
            }
            if (f.key === 'closed') {
                fields.push({ key: 'closed', label: f.label, kind: 'bool',
                    value: common(ents.map((e) => e.type === 'polyline' && e.closed)) });
                continue;
            }
            if (f.choice) {
                fields.push({ key: f.key, label: f.label, kind: 'choice', choices: choicesOf(f.key, d),
                    value: common(ents.map((e) => geoValue(d, e, f.key, prec))) });
                continue;
            }
            fields.push({ key: f.key, label: f.label, kind: 'text', readonly: f.readonly ?? false, expr: !f.readonly && f.key !== 'text',
                ...(f.key === 'text' ? { smart: true } : {}),
                value: common(ents.map((e) => geoValue(d, e, f.key, prec))) });
        }
        if (ents.length === 1 && first?.type === 'partRef') fields.push(...overrideFields(d, first));
    }
    // Several objects: their total length, and the area when together they close.
    const total = ents.length > 1 ? totalLength(d, ents.map((e) => e.id)) : null;
    if (total !== null) {
        const k = unitScale(d.settings.unit), area = outlineArea(d, ents.map((e) => e.id));
        fields.push({ key: 'sum', label: 'Total length', kind: 'text', readonly: true, value: fmtNum(total / k, prec) });
        if (area !== null) fields.push({ key: 'sumarea', label: 'Enclosed area', kind: 'text', readonly: true, value: fmtNum(area / (k * k), prec) });
    }
    return fields;
}

function parseColor(raw: string): string | number {
    const s = raw.trim().toLowerCase();
    if (s === 'bylayer') return s;
    if (isHexColor(s)) return s;
    if (/^[0-9]+$/.test(s)) {
        const n = parseInt(s, 10);
        if (n >= 1 && n <= 255) return n;
    }
    throw new Error('Color must be ByLayer, #rrggbb or an ACI number 1..255');
}

// Apply an edit to all selected entities in one transaction. Throws on invalid input
// (nothing changes then).
export function applyProperty(d: Drawing, ids: ReadonlySet<Id>, key: string, raw: string | boolean,
    evalNum: (s: string) => number): void {
    const list = [...ids];
    const label = 'Edit ' + key;
    const k = isLengthKey(key) ? unitScale(d.settings.unit) : 1;
    const len = (src: string): number => evalNum(src) * k;
    // A typed polyline vertex position is held while the solver moves what depends on it.
    const vm = /^v(\d+)[xy]$/.exec(key);
    const pin: Id[] = [];
    if (vm) {
        for (const id of list) {
            const e = d.entity(id);
            const p = e?.type === 'polyline' ? e.v[Number(vm[1]) - 1] : undefined;
            if (p !== undefined) pin.push(p);
        }
    }
    d.transact(label, (tx) => {
        for (const id of list) {
            const e = d.entity(id);
            if (!e) continue;
            if (e.locked && key !== 'locked') throw new Error(entityName(d, id) + ' is locked');
            applyOne(tx, d, e, key, raw, len);
        }
    }, pin.length ? { pin } : {});
}

// A size that a driving dimension holds is changed in the dimension (Phase 19: objects drawn
// with typed sizes have them). Returns false when the field has none.
function editDimension(tx: Tx, d: Drawing, e: Readonly<Entity>, key: string, src: string, evalNum: (s: string) => number): boolean {
    const times = (k: number): string => (k === 1 ? src : isPlainNumber(src) ? String(Number(src) * k) : '(' + src + ')*' + k);
    for (const c of d.constraints()) {
        if (!isDim(c) || !c.driving || !isActive(c)) continue;
        let expr: string | null = null;
        if ((c.type === 'rad' || c.type === 'dia') && c.e === e.id) {
            if (key === 'radius') expr = times(c.type === 'rad' ? 1 : 2);
            else if (key === 'diameter') expr = times(c.type === 'dia' ? 1 : 0.5);
        } else if (c.type === 'dist' && e.type === 'line' && key === 'length' && [c.a, c.b].includes(e.p1) && [c.a, c.b].includes(e.p2)) expr = src;
        else if (c.type === 'angx' && c.l === e.id && key === 'angle') expr = src;
        else if (c.type === 'minr' && c.e === e.id && key === 'rb') expr = src;
        else if (c.type === 'dist' && (e.type === 'ellipse' || e.type === 'ellipseArc') && key === 'ra'
            && [c.a, c.b].includes(e.c) && [c.a, c.b].includes(e.m)) expr = src;
        if (expr === null) continue;
        if (!Number.isFinite(evalNum(src))) throw new Error('Not a number');
        tx.updateConstraint(c.id, { expr });
        return true;
    }
    return false;
}

function applyOne(tx: Tx, d: Drawing, e: Readonly<Entity>, key: string, raw: string | boolean,
    evalNum: (s: string) => number): void {
    const str = typeof raw === 'string' ? raw : String(raw);
    switch (key) {
        case 'layer': {
            const l = parseInt(str, 10);
            if (!d.layer(l)) throw new Error('No such layer');
            tx.updateEntity(e.id, { layer: l });
            return;
        }
        case 'color': tx.updateEntity(e.id, { color: parseColor(str) }); return;
        case 'locked': tx.updateEntity(e.id, { locked: str === 'true' }); return;
        case 'linetype':
            if (str !== 'bylayer' && !LINETYPE_NAMES.includes(str)) throw new Error('Unknown linetype');
            tx.updateEntity(e.id, { linetype: str });
            return;
        case 'lineweight': {
            if (str === 'bylayer') {
                tx.updateEntity(e.id, { lineweight: 'bylayer' });
                return;
            }
            const w = evalNum(str);
            if (!(w >= 0)) throw new Error('Lineweight must be >= 0');
            tx.updateEntity(e.id, { lineweight: w });
            return;
        }
        case 'ltscale': {
            const k = evalNum(str);
            if (!(k > 0)) throw new Error('Linetype scale must be greater than zero');
            tx.updateEntity(e.id, { ltscale: k });
            return;
        }
        case 'construction': tx.updateEntity(e.id, { construction: raw === true || str === 'true' }); return;
        case 'closed':
            if (e.type !== 'polyline') break;
            setClosed(tx, e.id, raw === true || str === 'true');
            return;
        default: break;
    }
    if (e.type === 'image') {
        applyImage(tx, d, e, key, raw, evalNum);
        return;
    }
    if (e.type === 'partRef') {
        applyInstance(tx, d, e, key, str, raw, evalNum);
        return;
    }
    if (e.type === 'text') {
        switch (key) {
            case 'text':
                if (textFromField(str).trim() === '') throw new Error('Text must not be empty');
                tx.updateEntity(e.id, { text: textFromField(str) });
                return;
            case 'font': {
                const f = chooseFont(str);
                tx.updateEntity(e.id, f ? { font: f.name, fontKind: f.kind } : { font: str });
                if (f) keepFont(tx, { font: f.name, fontKind: f.kind });
                return;
            }
            case 'halign':
                if (str !== 'left' && str !== 'center' && str !== 'right') throw new Error('Align must be left, center or right');
                tx.updateEntity(e.id, { halign: str });
                return;
            case 'valign':
                if (str !== 'baseline' && str !== 'middle' && str !== 'top') throw new Error('Align must be baseline, middle or top');
                tx.updateEntity(e.id, { valign: str });
                return;
            default: break;
        }
    }
    if (editDimension(tx, d, e, key, str, evalNum)) return;
    const v = evalNum(str);
    const mv = (pid: number, x: number, y: number): void => { tx.movePoint(pid, x, y); };
    switch (e.type) {
        case 'point': {
            const p = P(d, e.p);
            if (key === 'x') mv(e.p, v, p.y);
            else if (key === 'y') mv(e.p, p.x, v);
            else throw new Error('Unknown field ' + key);
            return;
        }
        case 'line': {
            const a = P(d, e.p1), b = P(d, e.p2);
            switch (key) {
                case 'x1': mv(e.p1, v, a.y); return;
                case 'y1': mv(e.p1, a.x, v); return;
                case 'x2': mv(e.p2, v, b.y); return;
                case 'y2': mv(e.p2, b.x, v); return;
                case 'length': {
                    if (!(v >= MIN_LENGTH)) throw new Error('Length must be greater than zero');
                    const q = polar(a, v, lineAngle(a, b));
                    mv(e.p2, q.x, q.y);
                    return;
                }
                case 'angle': {
                    const q = polar(a, dist(a, b), v * DEG);
                    mv(e.p2, q.x, q.y);
                    return;
                }
            }
            break;
        }
        case 'arc': {
            const c = P(d, e.c), g = arcGeom(c, P(d, e.s), P(d, e.e));
            const setArc = (cc: { x: number; y: number }, r: number, a0: number, a1: number): void => {
                if (!(r >= MIN_LENGTH)) throw new Error('Radius must be greater than zero');
                const s = polar(cc, r, a0), en = polar(cc, r, a1);
                mv(e.c, cc.x, cc.y);
                mv(e.s, s.x, s.y);
                mv(e.e, en.x, en.y);
            };
            switch (key) {
                case 'cx': setArc(add(c, { x: v - c.x, y: 0 }), g.r, g.a0, g.a1); return;
                case 'cy': setArc(add(c, { x: 0, y: v - c.y }), g.r, g.a0, g.a1); return;
                case 'radius': setArc(c, v, g.a0, g.a1); return;
                case 'a0': setArc(c, g.r, v * DEG, g.a1); return;
                case 'a1': setArc(c, g.r, g.a0, v * DEG); return;
                case 'sweep':
                    if (!(v > 0 && v <= 360)) throw new Error('Sweep must be in (0, 360]');
                    if (v === 360) throw new Error('A 360 degree arc is a circle');
                    setArc(c, g.r, g.a0, g.a0 + v * DEG);
                    return;
            }
            break;
        }
        case 'polyline': {
            const m = /^v(\d+)([xy])$/.exec(key);
            const pid = m ? e.v[Number(m[1]) - 1] : undefined;
            if (!m || pid === undefined) break;
            const p = P(d, pid);
            if (m[2] === 'x') mv(pid, v, p.y); else mv(pid, p.x, v);
            return; // Arc segments next to it follow through the solver (the vertex is pinned)
        }
        case 'ellipse':
        case 'ellipseArc': {
            const s = ellSpecOf(tx, e);
            switch (key) {
                case 'cx': setEllipse(tx, e, { ...s, c: { x: v, y: s.c.y } }); return;
                case 'cy': setEllipse(tx, e, { ...s, c: { x: s.c.x, y: v } }); return;
                case 'ra': setEllipse(tx, e, { ...s, a: v }); return;
                case 'rb': setEllipse(tx, e, { ...s, b: v }); return;
                case 'rot': setEllipse(tx, e, { ...s, rot: v * DEG }); return;
                case 't0': if (e.type === 'ellipseArc') setEllipse(tx, e, { ...s, t0: v * DEG }); return;
                case 't1': if (e.type === 'ellipseArc') setEllipse(tx, e, { ...s, t1: v * DEG }); return;
            }
            break;
        }
        case 'spline': break;
        case 'text': {
            const p = P(d, e.p);
            switch (key) {
                case 'x': mv(e.p, v, p.y); return;
                case 'y': mv(e.p, p.x, v); return;
                case 'height':
                    if (!(v >= MIN_LENGTH)) throw new Error('Height must be greater than zero');
                    tx.updateEntity(e.id, { height: v });
                    return;
                case 'angle': tx.updateEntity(e.id, { angle: v * DEG }); return;
                case 'spacing': tx.updateEntity(e.id, { spacing: v }); return;
                case 'lineSpacing':
                    if (!(v > 0)) throw new Error('Line spacing must be greater than zero');
                    tx.updateEntity(e.id, { lineSpacing: v });
                    return;
            }
            break;
        }
        case 'circle': {
            const c = P(d, e.c);
            switch (key) {
                case 'cx': mv(e.c, v, c.y); return;
                case 'cy': mv(e.c, c.x, v); return;
                case 'radius':
                case 'diameter': {
                    const r = key === 'radius' ? v : v / 2;
                    if (!(r >= MIN_LENGTH)) throw new Error('Radius must be greater than zero');
                    tx.updateEntity(e.id, { r });
                    return;
                }
            }
            break;
        }
    }
    throw new Error('Field ' + key + ' cannot be edited');
}


function applyInstance(tx: Tx, d: Drawing, e: Readonly<PartRefEnt>, key: string, str: string, raw: string | boolean,
    evalNum: (s: string) => number): void {
    if (key.startsWith('ov:')) {
        const name = key.slice(3);
        const part = d.part(e.part);
        if (!part?.exposed.includes(name)) throw new Error('No parameter ' + name + ' to override');
        const overrides = Object.fromEntries(Object.entries(e.overrides).filter(([k]) => k !== name));
        if (str.trim() !== '') {
            evalExpr(str, evalParams(d.params).values); // Throws a readable error
            overrides[name] = str.trim();
        }
        tx.updateEntity(e.id, { overrides });
        const after = tx.drawing.entity(e.id);
        if (after?.type === 'partRef') {
            const ev = instanceEval(tx.drawing, after);
            if (!ev.ok) throw new Error('Part "' + part.name + '": ' + (ev.error ?? 'these values cannot be solved'));
        }
        return;
    }
    if (key === 'part') {
        const pid = parseInt(str, 10);
        if (!d.part(pid)) throw new Error('No such part');
        const keep = d.part(pid)?.exposed ?? [];
        tx.updateEntity(e.id, { part: pid, overrides: Object.fromEntries(Object.entries(e.overrides).filter(([k]) => keep.includes(k))) });
        return;
    }
    if (key === 'mirror') {
        tx.updateEntity(e.id, { mirror: raw === true || str === 'true' });
        return;
    }
    const v = evalNum(str);
    const b = P(d, e.b), ang = instanceAngle(d, e);
    const place = (x: number, y: number, a: number): void => {
        tx.movePoint(e.b, x, y);
        tx.movePoint(e.d, x + Math.cos(a), y + Math.sin(a));
    };
    switch (key) {
        case 'x': place(v, b.y, ang); return;
        case 'y': place(b.x, v, ang); return;
        case 'angle': place(b.x, b.y, v * DEG); return;
        case 'scale':
            if (!(v > 0)) throw new Error('Scale must be greater than zero');
            tx.updateEntity(e.id, { scale: v });
            return;
        case 'stretch':
            if (!(v > 0)) throw new Error('Height factor must be greater than zero');
            tx.updateEntity(e.id, { distort: [e.distort?.[0] ?? 0, v] });
            return;
        case 'skew':
            if (!(Math.abs(v) < 89)) throw new Error('Skew must be between -89 and 89 degrees');
            tx.updateEntity(e.id, { distort: [Math.tan(v * DEG), e.distort?.[1] ?? 1] });
            return;
    }
    throw new Error('Field ' + key + ' cannot be edited');
}

function applyImage(tx: Tx, d: Drawing, e: Readonly<ImageEnt>, key: string, raw: string | boolean,
    evalNum: (s: string) => number): void {
    const str = typeof raw === 'string' ? raw : String(raw);
    if (key === 'invert') {
        tx.updateEntity(e.id, { [key]: raw === true || str === 'true' });
        return;
    }
    const v = evalNum(str);
    const p = P(d, e.p), f = imageFrame(e);
    const frame = (w: number, h: number, a: number): void => {
        if (!(w >= MIN_LENGTH && h >= MIN_LENGTH)) throw new Error('Size must be greater than zero');
        tx.updateEntity(e.id, frameVectors(w, h, a, f.mirrored));
    };
    const pct = (lo: number, hi: number, what: string): number => {
        if (!(v >= lo && v <= hi)) throw new Error(what + ' must be ' + lo + '..' + hi);
        return v;
    };
    switch (key) {
        case 'x': tx.movePoint(e.p, v, p.y); return;
        case 'y': tx.movePoint(e.p, p.x, v); return;
        case 'width': frame(v, f.h * v / (f.w || 1), f.angle); return; // Aspect ratio kept
        case 'height': frame(f.w * v / (f.h || 1), v, f.angle); return;
        case 'angle': frame(f.w, f.h, v * DEG); return;
        case 'opacity': tx.updateEntity(e.id, { opacity: pct(0, 100, 'Opacity') / 100 }); return;
        case 'brightness': tx.updateEntity(e.id, { brightness: pct(-100, 100, 'Brightness') }); return;
        case 'contrast': tx.updateEntity(e.id, { contrast: pct(-100, 100, 'Contrast') }); return;
    }
    throw new Error('Field ' + key + ' cannot be edited');
}
