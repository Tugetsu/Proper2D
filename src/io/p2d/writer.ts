// Canonical .p2d writer (SPEC 15): fixed key order, one record per line in arrays,
// numbers rounded to 1e-9 without trailing zeros, ASCII only, LF line endings.

import type { Drawing } from '../../core/drawing';
import { FILE_DECIMALS } from '../../core/tolerance';
import { CONSTRAINT_ENTITY_KEYS, CONSTRAINT_POINT_KEYS, isDim, type Constraint } from '../../core/constraints';
import { DEFAULT_ATTRS, ENTITY_POINT_KEYS, type Entity, type Layer } from '../../core/types';

export const P2D_FORMAT = 'proper2d';
export const P2D_VERSION = 1;

type Val = string | number | boolean | null | readonly Val[] | { readonly [k: string]: Val };

export function fmtNumber(v: number): string {
    if (!Number.isFinite(v)) throw new Error('Cannot write non-finite number ' + String(v));
    let r = Number(v.toFixed(FILE_DECIMALS));
    if (Object.is(r, -0)) r = 0;
    return JSON.stringify(r);
}

// JSON string with every non-ASCII character escaped as \uXXXX.
export function fmtString(s: string): string {
    return JSON.stringify(s).replace(/[\u007f-\uffff]/g, (c) => '\\u' + c.charCodeAt(0).toString(16).padStart(4, '0'));
}

// Inline JSON with ", " and ": " separators; keys in insertion order.
export function fmtInline(v: Val): string {
    if (v === null) return 'null';
    if (typeof v === 'number') return fmtNumber(v);
    if (typeof v === 'boolean') return v ? 'true' : 'false';
    if (typeof v === 'string') return fmtString(v);
    if (Array.isArray(v)) return '[' + (v as readonly Val[]).map(fmtInline).join(', ') + ']';
    const o = v as { readonly [k: string]: Val };
    return '{' + Object.keys(o).map((k) => fmtString(k) + ': ' + fmtInline(o[k] ?? null)).join(', ') + '}';
}

function layerRec(l: Readonly<Layer>): Val {
    return {
        id: l.id, name: l.name, parent: l.parent, color: l.color, linetype: l.linetype, lineweight: l.lineweight,
        visible: l.visible, frozen: l.frozen, locked: l.locked, export: l.export, construction: l.construction,
    };
}

function entityRec(e: Readonly<Entity>): Val {
    const r: Record<string, Val> = { id: e.id, type: e.type, layer: e.layer };
    const geo = e as unknown as Record<string, number>; // Point keys are numeric ids by type definition
    for (const k of ENTITY_POINT_KEYS[e.type]) r[k] = geo[k] ?? null;
    if (e.type === 'circle') r['r'] = e.r;
    if (e.type === 'ellipse' || e.type === 'ellipseArc') r['ratio'] = e.ratio;
    if (e.type === 'spline') {
        r['degree'] = e.degree;
        r['poles'] = [...e.poles];
        r['knots'] = [...e.knots];
        r['weights'] = [...e.weights];
        r['fit'] = e.fit ? e.fit.map((p): Val => [p.x, p.y]) : null;
    }
    if (e.type === 'text') {
        r['text'] = e.text;
        r['font'] = e.font;
        r['fontKind'] = e.fontKind;
        r['height'] = e.height;
        r['angle'] = e.angle;
        r['spacing'] = e.spacing;
        r['lineSpacing'] = e.lineSpacing;
        r['halign'] = e.halign;
        r['valign'] = e.valign;
    }
    if (e.type === 'polyline') {
        r['v'] = [...e.v];
        r['segs'] = e.segs.map((g): Val => (g.k === 'line' ? { id: g.id, k: 'line' }
            : g.k === 'arc' ? { id: g.id, k: 'arc', c: g.c, ccw: g.ccw } : { id: g.id, k: 'cubic', h1: g.h1, h2: g.h2 }));
        r['closed'] = e.closed;
    }
    // Attributes only when not default (diff-friendly, matches the SPEC example).
    if (e.color !== DEFAULT_ATTRS.color) r['color'] = e.color;
    if (e.linetype !== DEFAULT_ATTRS.linetype) r['linetype'] = e.linetype;
    if (e.lineweight !== DEFAULT_ATTRS.lineweight) r['lineweight'] = e.lineweight;
    if (e.ltscale !== DEFAULT_ATTRS.ltscale) r['ltscale'] = e.ltscale;
    if (e.construction) r['construction'] = true;
    if (e.locked) r['locked'] = true;
    return r;
}

// Key order: id, type, point refs, entity refs, then (dimensions) sgn, expr, driving, label.
function constraintRec(c: Readonly<Constraint>): Val {
    const r: Record<string, Val> = { id: c.id, type: c.type };
    const f = c as unknown as Record<string, number>; // Ref keys are numeric ids by type definition
    for (const k of [...CONSTRAINT_POINT_KEYS[c.type], ...CONSTRAINT_ENTITY_KEYS[c.type]]) r[k] = f[k] ?? null;
    if (isDim(c)) {
        if (c.type === 'ang') r['sgn'] = c.sgn;
        r['expr'] = c.expr;
        r['driving'] = c.driving;
        r['label'] = [c.label[0], c.label[1]];
    }
    if (c.disabled) r['disabled'] = true;
    return r;
}

function arrayBlock(key: string, recs: readonly Val[]): string {
    if (recs.length === 0) return fmtString(key) + ': []';
    return fmtString(key) + ': [\n' + recs.map(fmtInline).join(',\n') + '\n]';
}

export function writeP2d(d: Drawing): string {
    const s = d.settings;
    const parts = [
        fmtString('format') + ': ' + fmtString(P2D_FORMAT),
        fmtString('version') + ': ' + String(P2D_VERSION),
        fmtString('units') + ': ' + fmtString('mm'),
        fmtString('settings') + ': ' + fmtInline({ precision: s.precision, grid: s.grid, currentLayer: s.currentLayer,
            ltscale: s.ltscale, ...(s.fonts.length ? { fonts: s.fonts.map((f) => ({ ...f })) } : {}) }),
        arrayBlock('layers', [...d.layers.values()].sort((a, b) => a.id - b.id).map(layerRec)),
        arrayBlock('params', d.params.map((p) => ({ name: p.name, expr: p.expr }))),
        arrayBlock('points', [...d.points.values()].sort((a, b) => a.id - b.id).map((p) => ({ id: p.id, x: p.x, y: p.y }))),
        arrayBlock('entities', [...d.entities()].map(entityRec)),
        arrayBlock('constraints', d.constraints().map(constraintRec)),
        arrayBlock('groups', d.groups().map((g) => ({ id: g.id, name: g.name, members: [...g.members] }))),
        arrayBlock('parts', []),
        arrayBlock('images', []),
    ];
    return '{\n' + parts.join(',\n') + '\n}\n';
}
