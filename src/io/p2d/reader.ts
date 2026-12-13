// .p2d reader: parse, check format and version, migrate, validate, build a Drawing.
// Every error is a P2dError with a readable message.

import { Drawing, type DrawingData } from '../../core/drawing';
import { isHexColor } from '../../core/colors';
import { linetypeDef } from '../../core/linetypes';
import {
    CONSTRAINT_ENTITY_KEYS, CONSTRAINT_POINT_KEYS, DIM_TYPES, type Constraint, type ConstraintType,
} from '../../core/constraints';
import type {
    Color, Entity, FontRef, Group, Layer, Lineweight, Param, PolySeg, Pt, SolverPoint, SplineEnt,
} from '../../core/types';
import { checkNurbs } from '../../core/nurbs';
import { migrate, type RawFile } from './migrations';
import { P2D_FORMAT, P2D_VERSION } from './writer';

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
    'construction'];
const ATTR_KEYS = ['color', 'linetype', 'lineweight', 'ltscale', 'construction', 'locked'];
const GEO_KEYS: Record<string, readonly string[]> = {
    point: ['p'], line: ['p1', 'p2'], arc: ['c', 's', 'e'], circle: ['c', 'r'], polyline: ['v', 'segs', 'closed'],
    ellipse: ['c', 'm', 'ratio'], ellipseArc: ['c', 'm', 'ratio', 's', 'e'], spline: ['degree', 'poles', 'knots', 'weights', 'fit'],
    text: ['p', 'text', 'font', 'fontKind', 'height', 'angle', 'spacing', 'lineSpacing', 'halign', 'valign'],
};

function oneOf<T extends string>(o: Obj, k: string, where: string, allowed: readonly T[]): T {
    const v = str(o, k, where);
    if (!(allowed as readonly string[]).includes(v)) fail(where, `"${k}" must be one of ${allowed.join(', ')}`);
    return v as T;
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
    const extra = t === 'ang' ? ['sgn'] : [];
    onlyKeys(o, ['id', 'type', ...refs, ...extra, ...(dim ? ['expr', 'driving', 'label'] : []), 'disabled'], where);
    const c: Record<string, unknown> = { id: id(o, 'id', where), type: t };
    for (const k of refs) c[k] = id(o, k, where);
    if (t === 'ang') {
        const sgn = o['sgn'];
        if (sgn !== 1 && sgn !== -1) fail(where, '"sgn" must be 1 or -1');
        c['sgn'] = sgn;
    }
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
    return new Drawing(validate(f));
}

export function validate(f: RawFile): DrawingData {
    onlyKeys(f, ['format', 'version', 'units', 'settings', 'layers', 'params', 'points', 'entities', 'constraints',
        'groups', 'parts', 'images'], 'file');
    if (f['units'] !== 'mm') fail('file', '"units" must be "mm"');
    const so = f['settings'];
    if (!isObj(so)) fail('file', '"settings" must be an object');
    onlyKeys(so, ['precision', 'grid', 'currentLayer', 'ltscale', 'fonts'], 'settings');
    const precision = num(so, 'precision', 'settings');
    if (!Number.isInteger(precision) || precision < 0 || precision > 9) fail('settings', '"precision" must be 0..9');
    const grid = num(so, 'grid', 'settings');
    if (grid < 0) fail('settings', '"grid" must be >= 0');
    const ltscale = 'ltscale' in so ? positive(so, 'ltscale', 'settings') : 1;
    const fonts = 'fonts' in so ? arr(so, 'fonts', 'settings').map((o, i) => readFontRef(o, `settings.fonts[${i}]`)) : [];
    const settings = { precision, grid, currentLayer: id(so, 'currentLayer', 'settings'), ltscale, fonts };

    const layers = arr(f, 'layers', 'file').map((o, i) => readLayer(o, `layers[${i}]`));
    const params: Param[] = arr(f, 'params', 'file').map((o, i) => {
        const w = `params[${i}]`;
        onlyKeys(o, ['name', 'expr'], w);
        return { name: str(o, 'name', w), expr: str(o, 'expr', w) };
    });
    const points: SolverPoint[] = arr(f, 'points', 'file').map((o, i) => {
        const w = `points[${i}]`;
        onlyKeys(o, ['id', 'x', 'y'], w);
        return { id: id(o, 'id', w), x: num(o, 'x', w), y: num(o, 'y', w) };
    });
    const entities = arr(f, 'entities', 'file').map((o, i) => readEntity(o, `entities[${i}]`));
    const constraints = arr(f, 'constraints', 'file').map((o, i) => readConstraint(o, `constraints[${i}]`));
    const groups: Group[] = arr(f, 'groups', 'file').map((o, i) => {
        const w = `groups[${i}]`;
        onlyKeys(o, ['id', 'name', 'members'], w);
        const ms = o['members'];
        if (!Array.isArray(ms) || ms.length === 0) fail(w, '"members" must be a non-empty array of ids');
        const members = ms.map((m) => {
            if (typeof m !== 'number' || !Number.isInteger(m) || m < 1) fail(w, '"members" must hold ids');
            return m;
        });
        return { id: id(o, 'id', w), name: str(o, 'name', w), members };
    });
    for (const k of ['parts', 'images']) {
        if (arr(f, k, 'file').length > 0) fail('file', `"${k}" is not supported in this version yet`);
    }
    const seen = new Set<number>();
    for (const r of [...layers, ...points, ...entities, ...constraints, ...groups]) {
        if (seen.has(r.id)) fail('file', `duplicate id ${r.id}`);
        seen.add(r.id);
    }
    const data = { settings, layers, params, points, entities, constraints, groups };
    try {
        new Drawing(data); // Integrity check (references, layer 0, names)
    } catch (e) {
        fail('file', e instanceof Error ? e.message : String(e));
    }
    return data;
}
