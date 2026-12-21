// .p2d reader: parse, check format and version, migrate, validate, build a Drawing.
// Every error is a P2dError with a readable message.

import { Drawing, type DrawingData } from '../../core/drawing';
import { isHexColor } from '../../core/colors';
import { linetypeDef } from '../../core/linetypes';
import {
    CONSTRAINT_ENTITY_KEYS, CONSTRAINT_POINT_KEYS, DIM_TYPES, type Constraint, type ConstraintType,
} from '../../core/constraints';
import type {
    Color, Entity, FontRef, Group, LayerState, ImageRec, Layer, Lineweight, Param, Part, PartContent, PolySeg, Pt, SolverPoint, SplineEnt,
} from '../../core/types';
import { isAxis, ORIGIN_PT } from '../../core/types';
import { contentData } from '../../core/parts';
import { checkNurbs } from '../../core/nurbs';
import { migrate, type RawFile } from './migrations';
import { P2D_FORMAT, P2D_VERSION, type PartMeta } from './writer';

export class P2dError extends Error {
    constructor(msg: string) {
        super(msg);
        this.name = 'P2dError';
    }
}

type Obj = Record<string, unknown>;

const isObj = (v: unknown): v is Obj => typeof v === 'object' && v !== null && !Array.isArray(v);

function fail(where: string, msg: string): never {
    throw new P2dError(where + ': ' + msg);
}

function num(o: Obj, k: string, where: string): number {
    const v = o[k];
    if (typeof v !== 'number' || !Number.isFinite(v)) fail(where, `"${k}" must be a number`);
    return v;
}

function id(o: Obj, k: string, where: string): number {
    const v = num(o, k, where);
    if (!Number.isInteger(v) || v <= 0) fail(where, `"${k}" must be a positive integer id`);
    return v;
}

function str(o: Obj, k: string, where: string): string {
    const v = o[k];
    if (typeof v !== 'string') fail(where, `"${k}" must be a string`);
    return v;
}

function bool(o: Obj, k: string, where: string): boolean {
    const v = o[k];
    if (typeof v !== 'boolean') fail(where, `"${k}" must be true or false`);
    return v;
}

function arr(o: Obj, k: string, where: string): Obj[] {
    const v = o[k];
    if (!Array.isArray(v)) fail(where, `"${k}" must be an array`);
    return v.map((x, i) => {
        if (!isObj(x)) fail(`${k}[${i}]`, 'must be an object');
        return x;
    });
}

function onlyKeys(o: Obj, allowed: readonly string[], where: string): void {
    for (const k of Object.keys(o)) if (!allowed.includes(k)) fail(where, `unknown key "${k}"`);
}

function linetype(v: string, where: string, allowByLayer: boolean): string {
    if (allowByLayer && v === 'bylayer') return v;
    const d = linetypeDef(v);
    if (!d) fail(where, `unknown linetype "${v}"`);
    return d.name;
}

function color(v: unknown, where: string): Color {
    if (v === 'bylayer') return v;
    if (typeof v === 'string' && isHexColor(v)) return v;
    if (typeof v === 'number' && Number.isInteger(v) && v >= 1 && v <= 255) return v;
    fail(where, '"color" must be "bylayer", "#rrggbb" or an ACI index 1..255');
}

function lineweight(v: unknown, where: string): Lineweight {
    if (v === 'bylayer') return v;
    if (typeof v === 'number' && Number.isFinite(v) && v >= 0) return v;
    fail(where, '"lineweight" must be "bylayer" or a width in mm >= 0');
}

const LAYER_KEYS = ['id', 'name', 'parent', 'color', 'linetype', 'lineweight', 'visible', 'frozen', 'locked', 'export',
    'construction', 'snap', 'dims', 'cons'];
const ATTR_KEYS = ['color', 'linetype', 'lineweight', 'ltscale', 'construction', 'locked'];
const GEO_KEYS: Record<string, readonly string[]> = {
    point: ['p'], line: ['p1', 'p2'], arc: ['c', 's', 'e'], circle: ['c', 'r'], polyline: ['v', 'segs', 'closed'],
    ellipse: ['c', 'm', 'ratio'], ellipseArc: ['c', 'm', 'ratio', 's', 'e'], spline: ['degree', 'poles', 'knots', 'weights', 'fit'],
    text: ['p', 'text', 'font', 'fontKind', 'height', 'angle', 'spacing', 'lineSpacing', 'halign', 'valign'],
    partRef: ['b', 'd', 'part', 'scale', 'mirror', 'distort', 'overrides'],
    image: ['p', 'image', 'ax', 'ay', 'opacity', 'brightness', 'contrast', 'invert'],
};

function oneOf<T extends string>(o: Obj, k: string, where: string, allowed: readonly T[]): T {
    const v = str(o, k, where);
    if (!(allowed as readonly string[]).includes(v)) fail(where, `"${k}" must be one of ${allowed.join(', ')}`);
    return v as T;
}

function readLayerState(o: Obj, where: string): LayerState {
    onlyKeys(o, ['name', 'layers'], where);
    const name = str(o, 'name', where);
    if (name.trim() === '') fail(where, '"name" must not be empty');
    const layers = arr(o, 'layers', where).map((x, i) => {
        const w = where + '.layers[' + i + ']';
        onlyKeys(x, ['layer', 'visible', 'frozen', 'locked'], w);
        return { layer: id(x, 'layer', w), visible: bool(x, 'visible', w), frozen: bool(x, 'frozen', w), locked: bool(x, 'locked', w) };
    });
    return { name, layers };
}

function readFontRef(o: Obj, where: string): FontRef {
    onlyKeys(o, ['name', 'kind', 'source', 'path'], where);
    const name = str(o, 'name', where);
    if (name.trim() === '') fail(where, '"name" must not be empty');
    return { name, kind: oneOf(o, 'kind', where, ['outline', 'single']), source: oneOf(o, 'source', where, ['file', 'system']),
        path: str(o, 'path', where) };
}

function readSegs(o: Obj, where: string): PolySeg[] {
    return arr(o, 'segs', where).map((g, i) => {
        const w = where + '.segs[' + i + ']';
        const k = str(g, 'k', w);
        if (k === 'line') {
            onlyKeys(g, ['id', 'k'], w);
            return { id: id(g, 'id', w), k: 'line' };
        }
        if (k === 'cubic') {
            onlyKeys(g, ['id', 'k', 'h1', 'h2'], w);
            return { id: id(g, 'id', w), k: 'cubic', h1: id(g, 'h1', w), h2: id(g, 'h2', w) };
        }
        if (k !== 'arc') fail(w, '"k" must be "line", "arc" or "cubic"');
        onlyKeys(g, ['id', 'k', 'c', 'ccw'], w);
        return { id: id(g, 'id', w), k: 'arc', c: id(g, 'c', w), ccw: bool(g, 'ccw', w) };
    });
}

function positive(o: Obj, k: string, where: string): number {
    const v = num(o, k, where);
    if (!(v > 0)) fail(where, `"${k}" must be > 0`);
    return v;
}

function idList(o: Obj, k: string, where: string): number[] {
    const v = o[k];
    if (!Array.isArray(v)) fail(where, `"${k}" must be an array of point ids`);
    return v.map((x) => {
        if (typeof x !== 'number' || !Number.isInteger(x) || x <= 0) fail(where, `"${k}" must hold positive integer ids`);
        return x;
    });
}

function readLayer(o: Obj, where: string): Layer {
    onlyKeys(o, LAYER_KEYS, where);
    const parent = o['parent'];
    if (parent !== null && !(typeof parent === 'number' && Number.isInteger(parent) && parent > 0)) {
        fail(where, '"parent" must be null or a layer id');
    }
    const c = str(o, 'color', where);
    if (!isHexColor(c)) fail(where, '"color" must be "#rrggbb"');
    const lw = num(o, 'lineweight', where);
    if (lw < 0) fail(where, '"lineweight" must be >= 0');
    const name = str(o, 'name', where);
    if (name.trim() === '') fail(where, '"name" must not be empty');
    return {
        id: id(o, 'id', where), name, parent, color: c,
        linetype: linetype(str(o, 'linetype', where), where, false), lineweight: lw,
        visible: bool(o, 'visible', where), frozen: bool(o, 'frozen', where), locked: bool(o, 'locked', where),
        export: bool(o, 'export', where), construction: bool(o, 'construction', where),
        ...('snap' in o && !bool(o, 'snap', where) ? { snap: false } : {}),
        ...('dims' in o && !bool(o, 'dims', where) ? { dims: false } : {}),
        ...('cons' in o && !bool(o, 'cons', where) ? { cons: false } : {}),
    };
}

function readEntity(o: Obj, where: string): Entity {
    const type = str(o, 'type', where);
    const geo = GEO_KEYS[type];
    if (!geo) fail(where, `unknown entity type "${type}"`);
    onlyKeys(o, ['id', 'type', 'layer', ...geo, ...ATTR_KEYS], where);
    const attrs = {
        id: id(o, 'id', where),
        layer: id(o, 'layer', where),
        color: 'color' in o ? color(o['color'], where) : 'bylayer',
        linetype: 'linetype' in o ? linetype(str(o, 'linetype', where), where, true) : 'bylayer',
        lineweight: 'lineweight' in o ? lineweight(o['lineweight'], where) : 'bylayer' as Lineweight,
        ltscale: 'ltscale' in o ? positive(o, 'ltscale', where) : 1,
        construction: 'construction' in o ? bool(o, 'construction', where) : false,
        locked: 'locked' in o ? bool(o, 'locked', where) : false,
    };
    switch (type) {
        case 'point': return { ...attrs, type, p: id(o, 'p', where) };
        case 'line': return { ...attrs, type, p1: id(o, 'p1', where), p2: id(o, 'p2', where) };
        case 'arc': return { ...attrs, type, c: id(o, 'c', where), s: id(o, 's', where), e: id(o, 'e', where) };
        case 'polyline':
            return { ...attrs, type, v: idList(o, 'v', where), segs: readSegs(o, where), closed: bool(o, 'closed', where) };
        case 'ellipse':
        case 'ellipseArc': {
            const ratio = num(o, 'ratio', where);
            if (!(ratio > 0 && ratio <= 1)) fail(where, '"ratio" must be in (0, 1]');
            const base = { ...attrs, c: id(o, 'c', where), m: id(o, 'm', where), ratio };
            if (type === 'ellipse') return { ...base, type };
            return { ...base, type, s: id(o, 's', where), e: id(o, 'e', where) };
        }
        case 'spline': return readSpline(o, where, attrs);
        case 'partRef': {
            const ov = o['overrides'];
            if (!isObj(ov) || !Object.values(ov).every((x) => typeof x === 'string' && x.trim() !== '')) {
                fail(where, '"overrides" must be an object of non-empty expression strings');
            }
            const ds = o['distort'];
            if (ds !== undefined && !(Array.isArray(ds) && ds.length === 2 && ds.every((x) => typeof x === 'number' && Number.isFinite(x))
                && (ds[1] as number) > 0)) fail(where, '"distort" must be [shear, height factor > 0]');
            return {
                ...(ds !== undefined ? { distort: ds as [number, number] } : {}),
                ...attrs, type, b: id(o, 'b', where), d: id(o, 'd', where), part: id(o, 'part', where),
                scale: positive(o, 'scale', where), mirror: bool(o, 'mirror', where), overrides: { ...ov as Record<string, string> },
            };
        }
        case 'image': {
            const vec = (k: string): Pt => {
                const v = o[k];
                if (!Array.isArray(v) || v.length !== 2 || !v.every((x) => typeof x === 'number' && Number.isFinite(x))) {
                    fail(where, `"${k}" must be [x, y]`);
                }
                return { x: v[0] as number, y: v[1] as number };
            };
            const opacity = num(o, 'opacity', where), brightness = num(o, 'brightness', where), contrast = num(o, 'contrast', where);
            if (!(opacity >= 0 && opacity <= 1)) fail(where, '"opacity" must be 0..1');
            if (Math.abs(brightness) > 100 || Math.abs(contrast) > 100) fail(where, '"brightness" and "contrast" must be -100..100');
            return { ...attrs, type, p: id(o, 'p', where), image: id(o, 'image', where), ax: vec('ax'), ay: vec('ay'), opacity,
                brightness, contrast, invert: bool(o, 'invert', where) };
        }
        case 'text': {
            const text = str(o, 'text', where);
            if (text.trim() === '') fail(where, '"text" must not be empty');
            const font = str(o, 'font', where);
            if (font.trim() === '') fail(where, '"font" must not be empty');
            return {
                ...attrs, type, p: id(o, 'p', where), text, font, fontKind: oneOf(o, 'fontKind', where, ['outline', 'single']),
                height: positive(o, 'height', where), angle: num(o, 'angle', where), spacing: num(o, 'spacing', where),
                lineSpacing: positive(o, 'lineSpacing', where), halign: oneOf(o, 'halign', where, ['left', 'center', 'right']),
                valign: oneOf(o, 'valign', where, ['baseline', 'middle', 'top']),
            };
        }
        default: {
            const r = num(o, 'r', where);
            if (!(r > 0)) fail(where, '"r" must be > 0');
            return { ...attrs, type: 'circle', c: id(o, 'c', where), r };
        }
    }
}

function numList(o: Obj, k: string, where: string): number[] {
    const v = o[k];
    if (!Array.isArray(v) || !v.every((x) => typeof x === 'number' && Number.isFinite(x))) fail(where, `"${k}" must be an array of numbers`);
    return v as number[];
}

function readSpline(o: Obj, where: string, attrs: Omit<SplineEnt, 'type' | 'degree' | 'poles' | 'knots' | 'weights' | 'fit'>): SplineEnt {
    const degree = num(o, 'degree', where);
    const poles = idList(o, 'poles', where);
    const knots = numList(o, 'knots', where), weights = numList(o, 'weights', where);
    const f = o['fit'];
    let fit: Pt[] | null = null;
    if (f !== null) {
        if (!Array.isArray(f) || f.length < 2 || !f.every((q) => Array.isArray(q) && q.length === 2
            && q.every((x) => typeof x === 'number' && Number.isFinite(x)))) fail(where, '"fit" must be null or [[x, y], ...]');
        fit = (f as number[][]).map((q) => ({ x: q[0] ?? 0, y: q[1] ?? 0 }));
    }
    const err = checkNurbs({ degree, poles: poles.map(() => ({ x: 0, y: 0 })), knots, weights });
    if (err) fail(where, 'spline: ' + err);
    const clamped = knots.slice(0, degree + 1).every((k) => k === knots[0])
        && knots.slice(-(degree + 1)).every((k) => k === knots[knots.length - 1]);
    if (!clamped) fail(where, 'spline: knots must be clamped (first and last degree + 1 knots equal)');
    return { ...attrs, type: 'spline', degree, poles, knots, weights, fit };
}

function readConstraint(o: Obj, where: string): Constraint {
    const type = str(o, 'type', where);
    if (!Object.prototype.hasOwnProperty.call(CONSTRAINT_POINT_KEYS, type)) fail(where, `unknown constraint type "${type}"`);
    const t = type as ConstraintType;
    const refs = [...CONSTRAINT_POINT_KEYS[t], ...CONSTRAINT_ENTITY_KEYS[t]];
    const dim = DIM_TYPES.has(t);
    const extra = t === 'ang' ? ['sgn'] : t === 'pcdist' ? ['at', 'dir'] : t === 'lcdist' ? ['at'] : t === 'ccdist' ? ['at1', 'at2', 'dir'] : [];
    onlyKeys(o, ['id', 'type', ...refs, ...extra, ...(dim ? ['expr', 'driving', 'label'] : []), 'disabled'], where);
    const c: Record<string, unknown> = { id: id(o, 'id', where), type: t };
    // Points and lines may be the origin and the axes (reserved negative ids).
    const points = CONSTRAINT_POINT_KEYS[t];
    for (const k of refs) {
        const v = o[k];
        const reserved = points.includes(k) ? v === ORIGIN_PT : typeof v === 'number' && isAxis(v);
        c[k] = reserved ? v : id(o, k, where);
    }
    if (t === 'ang') {
        const sgn = o['sgn'];
        if (sgn !== 1 && sgn !== -1) fail(where, '"sgn" must be 1 or -1');
        c['sgn'] = sgn;
    }
    for (const k of ['at', 'at1', 'at2']) if (extra.includes(k)) c[k] = oneOf(o, k, where, k === 'at' ? ['in', 'out'] : ['in', 'out', 'center', 'mid']);
    if (extra.includes('dir')) c['dir'] = oneOf(o, 'dir', where, ['near', 'hor', 'ver']);
    if (dim) {
        const expr = str(o, 'expr', where);
        if (expr.trim() === '') fail(where, '"expr" must not be empty');
        c['expr'] = expr;
        c['driving'] = bool(o, 'driving', where);
        const lab = o['label'];
        if (!Array.isArray(lab) || lab.length !== 2 || !lab.every((v) => typeof v === 'number' && Number.isFinite(v))) {
            fail(where, '"label" must be [dx, dy]');
        }
        c['label'] = [lab[0], lab[1]];
    }
    if (o['disabled'] !== undefined) {
        if (o['disabled'] !== true) fail(where, '"disabled" must be true when present');
        c['disabled'] = true;
    }
    return c as unknown as Constraint; // Keys checked against the per-type tables above
}

export function parseP2d(text: string): Drawing {
    return parseP2dFile(text).drawing;
}

// A .p2d file with its part metadata (a library part file) when it has one.
export function parseP2dFile(text: string): { drawing: Drawing; part: PartMeta | null } {
    let raw: unknown;
    try {
        raw = JSON.parse(text);
    } catch (e) {
        throw new P2dError('Not a valid .p2d file (JSON error: ' + (e instanceof Error ? e.message : String(e)) + ')');
    }
    if (!isObj(raw)) throw new P2dError('Not a valid .p2d file (top level is not an object)');
    if (raw['format'] !== P2D_FORMAT) throw new P2dError('Not a Proper2D file (format is not "proper2d")');
    const version = raw['version'];
    if (typeof version !== 'number' || !Number.isInteger(version) || version < 1) {
        throw new P2dError('Invalid file version');
    }
    if (version > P2D_VERSION) {
        throw new P2dError(`File version ${version} is newer than this program supports (${P2D_VERSION}). ` +
            'Please update Proper2D.');
    }
    let f: RawFile = raw;
    if (version < P2D_VERSION) {
        try {
            f = migrate(raw, version, P2D_VERSION);
        } catch (e) {
            throw new P2dError('Cannot migrate file: ' + (e instanceof Error ? e.message : String(e)));
        }
    }
    const data = validate(f);
    return { drawing: new Drawing(data), part: readMeta(f) };
}

function strList(o: Obj, k: string, where: string): string[] {
    const v = o[k];
    if (!Array.isArray(v) || !v.every((x) => typeof x === 'string')) fail(where, `"${k}" must be an array of strings`);
    return v;
}

function readMeta(f: RawFile): PartMeta | null {
    const m = f['part'];
    if (m === undefined) return null;
    if (!isObj(m)) fail('file', '"part" must be an object');
    onlyKeys(m, ['name', 'description', 'category', 'tags', 'exposed'], 'part');
    const name = str(m, 'name', 'part');
    if (name.trim() === '') fail('part', '"name" must not be empty');
    const meta = { name, description: str(m, 'description', 'part'), category: str(m, 'category', 'part'),
        tags: strList(m, 'tags', 'part'), exposed: strList(m, 'exposed', 'part') };
    const params = arr(f, 'params', 'file');
    for (const x of meta.exposed) if (!params.some((p) => p['name'] === x)) fail('part', `exposed parameter "${x}" does not exist`);
    return meta;
}

// Layers ... groups of a drawing or of a part's content.
function readBody(f: Obj, w: string): Omit<PartContent, never> {
    const at = (s: string): string => (w ? w + '.' + s : s);
    const layers = arr(f, 'layers', w || 'file').map((o, i) => readLayer(o, at(`layers[${i}]`)));
    const params: Param[] = arr(f, 'params', w || 'file').map((o, i) => {
        const x = at(`params[${i}]`);
        onlyKeys(o, ['name', 'expr'], x);
        return { name: str(o, 'name', x), expr: str(o, 'expr', x) };
    });
    const points: SolverPoint[] = arr(f, 'points', w || 'file').map((o, i) => {
        const x = at(`points[${i}]`);
        onlyKeys(o, ['id', 'x', 'y'], x);
        return { id: id(o, 'id', x), x: num(o, 'x', x), y: num(o, 'y', x) };
    });
    const entities = arr(f, 'entities', w || 'file').map((o, i) => readEntity(o, at(`entities[${i}]`)));
    const constraints = arr(f, 'constraints', w || 'file').map((o, i) => readConstraint(o, at(`constraints[${i}]`)));
    const groups: Group[] = arr(f, 'groups', w || 'file').map((o, i) => {
        const x = at(`groups[${i}]`);
        onlyKeys(o, ['id', 'name', 'members', 'closed', 'rot'], x);
        const ms = o['members'];
        if (!Array.isArray(ms) || ms.length === 0) fail(x, '"members" must be a non-empty array of ids');
        const members = ms.map((m) => {
            if (typeof m !== 'number' || !Number.isInteger(m) || m < 1) fail(x, '"members" must hold ids');
            return m;
        });
        const g: Group = { id: id(o, 'id', x), name: str(o, 'name', x), members };
        if ('closed' in o) {
            if (o['closed'] !== true) fail(x, '"closed" must be true when present');
            g.closed = true;
            g.rot = 'rot' in o ? num(o, 'rot', x) : 0;
        } else if ('rot' in o) fail(x, '"rot" needs "closed"');
        return g;
    });
    const seen = new Set<number>();
    for (const r of [...layers, ...points, ...entities, ...constraints, ...groups]) {
        if (seen.has(r.id)) fail(w || 'file', `duplicate id ${r.id}`);
        seen.add(r.id);
    }
    return { layers, params, points, entities, constraints, groups };
}

const BODY_KEYS = ['layers', 'params', 'points', 'entities', 'constraints', 'groups'];

function readPart(o: Obj, where: string): Part {
    onlyKeys(o, ['id', 'name', 'description', 'category', 'tags', 'exposed', 'source', 'content'], where);
    const name = str(o, 'name', where);
    if (name.trim() === '') fail(where, '"name" must not be empty');
    const so = o['source'];
    let source: Part['source'] = null;
    if (so !== null) {
        if (!isObj(so)) fail(where, '"source" must be null or an object');
        onlyKeys(so, ['library', 'path', 'hash'], where + '.source');
        source = { library: str(so, 'library', where + '.source'), path: str(so, 'path', where + '.source'),
            hash: str(so, 'hash', where + '.source') };
    }
    const co = o['content'];
    if (!isObj(co)) fail(where, '"content" must be an object');
    onlyKeys(co, BODY_KEYS, where + '.content');
    return {
        id: id(o, 'id', where), name, description: str(o, 'description', where), category: str(o, 'category', where),
        tags: strList(o, 'tags', where), exposed: strList(o, 'exposed', where), source, content: readBody(co, where + '.content'),
    };
}

function readImage(o: Obj, where: string): ImageRec {
    onlyKeys(o, ['id', 'name', 'mime', 'w', 'h', 'data', 'path'], where);
    const w = num(o, 'w', where), h = num(o, 'h', where);
    if (!(Number.isInteger(w) && w > 0 && Number.isInteger(h) && h > 0)) fail(where, '"w" and "h" must be positive integers');
    const data = o['data'], path = o['path'];
    if (data !== null && (typeof data !== 'string' || !/^[A-Za-z0-9+/]*={0,2}$/.test(data) || data.length % 4 !== 0)) {
        fail(where, '"data" must be null or base64 text');
    }
    if (path !== null && typeof path !== 'string') fail(where, '"path" must be null or a string');
    if (data === null && (path === null || path === '')) fail(where, 'an image needs "data" or "path"');
    return { id: id(o, 'id', where), name: str(o, 'name', where), mime: oneOf(o, 'mime', where, ['image/png', 'image/jpeg']),
        w, h, data, path };
}

function readSaved(s: string): number {
    const ms = /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\dZ$/.test(s) ? Date.parse(s) : NaN;
    if (!Number.isFinite(ms)) fail('file', '"saved" must be a time as 2026-12-21T08:30:00Z');
    return ms;
}

export function validate(f: RawFile): DrawingData {
    onlyKeys(f, ['format', 'version', 'units', 'part', 'saved', 'settings', 'nextId', ...BODY_KEYS, 'parts', 'images'], 'file');
    if (f['units'] !== 'mm') fail('file', '"units" must be "mm"');
    const so = f['settings'];
    if (!isObj(so)) fail('file', '"settings" must be an object');
    onlyKeys(so, ['precision', 'anglePrecision', 'unit', 'grid', 'currentLayer', 'ltscale', 'axes', 'fonts', 'layerStates'], 'settings');
    const precision = num(so, 'precision', 'settings');
    if (!Number.isInteger(precision) || precision < 0 || precision > 9) fail('settings', '"precision" must be 0..9');
    const anglePrecision = num(so, 'anglePrecision', 'settings');
    if (!Number.isInteger(anglePrecision) || anglePrecision < 0 || anglePrecision > 9) fail('settings', '"anglePrecision" must be 0..9');
    const unit = oneOf(so, 'unit', 'settings', ['mm', 'in']);
    const grid = num(so, 'grid', 'settings');
    if (grid < 0) fail('settings', '"grid" must be >= 0');
    const ltscale = 'ltscale' in so ? positive(so, 'ltscale', 'settings') : 1;
    const fonts = 'fonts' in so ? arr(so, 'fonts', 'settings').map((o, i) => readFontRef(o, `settings.fonts[${i}]`)) : [];
    const layerStates = 'layerStates' in so
        ? arr(so, 'layerStates', 'settings').map((o, i) => readLayerState(o, `settings.layerStates[${i}]`)) : [];
    if (new Set(layerStates.map((x) => x.name)).size !== layerStates.length) fail('settings', 'duplicate layer state name');
    const settings = { precision, anglePrecision, unit, grid, currentLayer: id(so, 'currentLayer', 'settings'), ltscale, fonts, layerStates,
        ...('axes' in so && !bool(so, 'axes', 'settings') ? { axes: false } : {}) };

    const body = readBody(f, '');
    const parts = arr(f, 'parts', 'file').map((o, i) => readPart(o, `parts[${i}]`));
    const images = arr(f, 'images', 'file').map((o, i) => readImage(o, `images[${i}]`));
    const seen = new Set<number>([...body.layers, ...body.points, ...body.entities, ...body.constraints, ...body.groups]
        .map((r) => r.id));
    for (const p of [...parts, ...images]) {
        if (seen.has(p.id)) fail('file', `duplicate id ${p.id}`);
        seen.add(p.id);
    }
    const savedAt = 'saved' in f ? readSaved(str(f, 'saved', 'file')) : null;
    const data = { settings, ...body, parts, images, ...('nextId' in f ? { nextId: id(f, 'nextId', 'file') } : {}),
        ...(savedAt !== null ? { savedAt } : {}) };
    let d: Drawing;
    try {
        d = new Drawing(data); // Integrity check (references, layer 0, names, part cycles)
    } catch (e) {
        fail('file', e instanceof Error ? e.message : String(e));
    }
    parts.forEach((p, i) => {
        // Each part's content is a drawing of its own: same checks (layer "0" needed).
        if (!p.content.layers.some((l) => l.name === '0')) fail(`parts[${i}]`, 'content needs layer "0"');
        try {
            new Drawing(contentData(p.content), { partsFrom: d, editingPart: p.id });
        } catch (e) {
            fail(`parts[${i}] "${p.name}"`, e instanceof Error ? e.message : String(e));
        }
    });
    return data;
}
