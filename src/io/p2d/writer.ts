// Canonical .p2d writer (SPEC 15): fixed key order, one record per line in arrays,
// numbers rounded to 1e-9 without trailing zeros, ASCII only, LF line endings.

import type { Drawing } from '../../core/drawing';
import type { Group, ImageRec, Param, Part, SolverPoint } from '../../core/types';
import { FILE_DECIMALS } from '../../core/tolerance';
import { CONSTRAINT_ENTITY_KEYS, CONSTRAINT_POINT_KEYS, isDim, type Constraint } from '../../core/constraints';
import { DEFAULT_ATTRS, ENTITY_POINT_KEYS, type Entity, type Layer } from '../../core/types';

export const P2D_FORMAT = 'proper2d';
// Version 2 (Phase 8): part definitions and part instances (partRef).
// Version 3 (Phase 10): bitmaps (images table and image entities).
// Version 6 (Phase 15): partRef "distort" (optional).
// Version 7 (Phase 16): constraints on the axes and the origin (reserved ids -1 .. -5), bisector,
// equal ellipses, nextId, layer "snap" and settings "axes" (all optional).
// Version 8 (Phase 19): dimensions to circle edges (pcdist, lcdist, ccdist), minor radius
// (minr), layer "dims" and "cons" (optional).
// Version 9 (2026-12-21): smart texts (=.date ...) and "saved" (optional).
export const P2D_VERSION = 9;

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
        ...(l.snap === false ? { snap: false } : {}), ...(l.dims === false ? { dims: false } : {}), ...(l.cons === false ? { cons: false } : {}),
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
    if (e.type === 'partRef') {
        r['part'] = e.part;
        r['scale'] = e.scale;
        r['mirror'] = e.mirror;
        if (e.distort && (fmtNumber(e.distort[0]) !== '0' || fmtNumber(e.distort[1]) !== '1')) r['distort'] = [...e.distort];
        r['overrides'] = Object.fromEntries(Object.keys(e.overrides).sort().map((k) => [k, e.overrides[k] ?? '']));
    }
    if (e.type === 'image') {
        r['image'] = e.image;
        r['ax'] = [e.ax.x, e.ax.y];
        r['ay'] = [e.ay.x, e.ay.y];
        r['opacity'] = e.opacity;
        r['brightness'] = e.brightness;
        r['contrast'] = e.contrast;
        r['invert'] = e.invert;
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

// Key order: id, type, point refs, entity refs, then (dimensions) sgn, at, at1,
// at2, dir, expr, driving, label.
function constraintRec(c: Readonly<Constraint>): Val {
    const r: Record<string, Val> = { id: c.id, type: c.type };
    const f = c as unknown as Record<string, number>; // Ref keys are numeric ids by type definition
    for (const k of [...CONSTRAINT_POINT_KEYS[c.type], ...CONSTRAINT_ENTITY_KEYS[c.type]]) r[k] = f[k] ?? null;
    if (isDim(c)) {
        if (c.type === 'ang') r['sgn'] = c.sgn;
        if (c.type === 'pcdist' || c.type === 'lcdist') r['at'] = c.at;
        if (c.type === 'ccdist') {
            r['at1'] = c.at1;
            r['at2'] = c.at2;
        }
        if (c.type === 'pcdist' || c.type === 'ccdist') r['dir'] = c.dir;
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

// The drawing body (layers ... groups): a drawing's or a part definition's content.
function bodyBlocks(b: { layers: readonly Readonly<Layer>[]; params: readonly Readonly<Param>[];
    points: readonly Readonly<SolverPoint>[]; entities: readonly Readonly<Entity>[]; constraints: readonly Readonly<Constraint>[];
    groups: readonly Readonly<Group>[]; }): string[] {
    return [
        arrayBlock('layers', [...b.layers].sort((x, y) => x.id - y.id).map(layerRec)),
        arrayBlock('params', b.params.map((p) => ({ name: p.name, expr: p.expr }))),
        arrayBlock('points', [...b.points].sort((x, y) => x.id - y.id).map((p) => ({ id: p.id, x: p.x, y: p.y }))),
        arrayBlock('entities', b.entities.map(entityRec)),
        arrayBlock('constraints', [...b.constraints].sort((x, y) => x.id - y.id).map(constraintRec)),
        arrayBlock('groups', [...b.groups].sort((x, y) => x.id - y.id).map((g) => ({ id: g.id, name: g.name, members: [...g.members],
            ...(g.closed ? { closed: true, rot: g.rot ?? 0 } : {}) }))),
    ];
}

// A part definition: its fields on the first line, then its content block by block (so
// a part's geometry is diff-friendly like the drawing's own).
function partBlock(p: Readonly<Part>): string {
    const head = fmtInline({
        id: p.id, name: p.name, description: p.description, category: p.category, tags: [...p.tags], exposed: [...p.exposed],
        source: p.source ? { library: p.source.library, path: p.source.path, hash: p.source.hash } : null,
    });
    return head.slice(0, -1) + ', ' + fmtString('content') + ': {\n' + bodyBlocks(p.content).join(',\n') + '\n}}';
}

// Metadata of a library part file (SPEC 11.3): the file's drawing is the part.
export interface PartMeta {
    name: string;
    description: string;
    category: string;
    tags: string[];
    exposed: string[];
}

// One line per image (SPEC 15); data is the base64 of the stored PNG or JPEG bytes, null
// for a linked image.
function imageRec(m: Readonly<ImageRec>): Val {
    return { id: m.id, name: m.name, mime: m.mime, w: m.w, h: m.h, data: m.data, path: m.path };
}

// Time of a save in the file: UTC, whole seconds.
const savedText = (ms: number): string => new Date(ms).toISOString().slice(0, 19) + 'Z';

export function writeP2d(d: Drawing, meta?: PartMeta): string {
    const s = d.settings;
    const parts = d.parts();
    const blocks = [
        fmtString('format') + ': ' + fmtString(P2D_FORMAT),
        fmtString('version') + ': ' + String(P2D_VERSION),
        fmtString('units') + ': ' + fmtString('mm'),
        ...(meta ? [fmtString('part') + ': ' + fmtInline({ name: meta.name, description: meta.description,
            category: meta.category, tags: [...meta.tags], exposed: [...meta.exposed] })] : []),
        ...(d.savedAt !== null ? [fmtString('saved') + ': ' + fmtString(savedText(d.savedAt))] : []),
        fmtString('settings') + ': ' + fmtInline({ precision: s.precision, anglePrecision: s.anglePrecision, unit: s.unit, grid: s.grid, currentLayer: s.currentLayer,
            ltscale: s.ltscale, ...(s.axes === false ? { axes: false } : {}), ...(s.fonts.length ? { fonts: s.fonts.map((f) => ({ ...f })) } : {}),
            ...(s.layerStates.length ? { layerStates: s.layerStates.map((x) => ({ name: x.name, layers: x.layers.map((l) => ({
                layer: l.layer, visible: l.visible, frozen: l.frozen, locked: l.locked })) })) } : {}) }),
        ...(d.nextIdNeeded ? [fmtString('nextId') + ': ' + String(d.nextId)] : []),
        ...bodyBlocks({ layers: [...d.layers.values()], params: d.params, points: [...d.points.values()],
            entities: [...d.entities()], constraints: d.constraints(), groups: d.groups() }),
        parts.length ? fmtString('parts') + ': [\n' + parts.map(partBlock).join(',\n') + '\n]' : arrayBlock('parts', []),
        arrayBlock('images', d.usedImages().map(imageRec)),
    ];
    return '{\n' + blocks.join(',\n') + '\n}\n';
}
