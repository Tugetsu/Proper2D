// Parts and instances (SPEC 11): part content from a selection, evaluation of a part with
// parameter overrides (solved once per distinct set of values and cached), instance
// geometry in drawing coordinates, explode, and part management helpers. No DOM.

import {
    CONSTRAINT_ENTITY_KEYS, CONSTRAINT_POINT_KEYS, constraintEntityRefs, constraintPointRefs, convertDimExpr, isDim,
    type Constraint,
    type NewConstraint,
} from './constraints';
import { Drawing, entityTemplate, LAYER0_NAME, type DrawingData, type Tx, type NewSeg } from './drawing';
import { entityShape, P } from './entities';
import { evalExpr, varsOf } from './expr';
import { boxUnion, distToShape, shapeBox, type Box, type Shape } from './geom';
import { mapSmartExprs, smartExprs, textInfoVersion } from './smartText';
import { insideTextBox, textLayout } from './text';
import { evalParams, renameInExpr } from './params';
import { arcCubics,
    apply, applyTransform, compose, invert, planTransform, rotate, scale, transformShape, translate, type Affine,
} from './transform';
import { TRANSFORM_EPS } from './tolerance';
import {
    entityPointIds, type Entity, type Group, type Id, type Layer, type Param, type Part, type PartContent,
    type PartRefEnt, type Pt,
} from './types';

// Deepest nesting of instances drawn (cycles are refused; this only guards bad files).
export const MAX_NESTING = 16;

// ---- instance placement ----

// Part coordinates -> holder coordinates: distortion (if any), mirror (part Y axis
// flipped), uniform scale, rotation to the direction point, translation to the base point.
export function instanceMatrix(holder: Drawing, e: Readonly<PartRefEnt>): Affine {
    const m = instancePlacement(holder, e);
    return e.distort ? compose(m, { a: 1, b: 0, c: e.distort[0], d: e.distort[1], e: 0, f: 0 }) : m;
}

// The same without the distortion: the part keeps its proportions.
export function instancePlacement(holder: Drawing, e: Readonly<PartRefEnt>): Affine {
    const b = P(holder, e.b), dp = P(holder, e.d);
    const ang = Math.atan2(dp.y - b.y, dp.x - b.x);
    let m = scale(e.scale, e.mirror ? -e.scale : e.scale);
    m = compose(rotate(ang), m);
    return compose(translate(b.x, b.y), m);
}

export function instanceAngle(holder: Drawing, e: Readonly<PartRefEnt>): number {
    const b = P(holder, e.b), dp = P(holder, e.d);
    return Math.atan2(dp.y - b.y, dp.x - b.x);
}

// New instance at `at` (base and direction points are added).
export function addInstance(tx: Tx, part: Id, at: Pt, opts: { angle?: number; scale?: number; mirror?: boolean;
    overrides?: Record<string, string>; layer?: Id } = {}): Id {
    const ang = opts.angle ?? 0;
    const b = tx.addPoint(at.x, at.y);
    const d = tx.addPoint(at.x + Math.cos(ang), at.y + Math.sin(ang));
    return tx.addEntity({
        type: 'partRef', part, b, d, scale: opts.scale ?? 1, mirror: opts.mirror ?? false, overrides: { ...opts.overrides ?? {} },
        ...(opts.layer !== undefined ? { layer: opts.layer } : {}),
    });
}

// ---- evaluation ----

// Solves a part drawing with parameter values; returns solved point positions and sizes
// (radius of circles, ratio of ellipses). The app registers the PlaneGCS solver here.
export type PartSolve = (d: Drawing, values: ReadonlyMap<string, number>) =>
    { ok: boolean; error: string | null; points: ReadonlyMap<Id, Pt>; sizes: ReadonlyMap<Id, number> };

let solveFn: PartSolve | null = null;
let solverVersion = 0;

export function setPartSolver(fn: PartSolve | null): void {
    solveFn = fn;
    solverVersion++;
}

export interface PartEval {
    drawing: Drawing; // Part content with the solved geometry for these values
    ok: boolean; // False: the overrides could not be solved; the default geometry is shown
    error: string | null;
}

const evalCache = new WeakMap<Readonly<Part>, Map<string, PartEval>>();

// Part content as drawing data (for a Drawing of its own).
export function contentData(c: Readonly<PartContent>): DrawingData {
    const l0 = c.layers.find((l) => l.name === LAYER0_NAME) ?? c.layers[0];
    return {
        settings: { precision: 3, anglePrecision: 3, unit: 'mm', grid: 0, currentLayer: l0?.id ?? 0, ltscale: 1, fonts: [], layerStates: [] },
        layers: structuredClone(c.layers), params: structuredClone(c.params), points: structuredClone(c.points),
        entities: structuredClone(c.entities), constraints: structuredClone(c.constraints), groups: structuredClone(c.groups),
    };
}

// Values of the exposed parameters of an instance: its overrides evaluated with the
// holder's parameters; parameters without an override (or with a bad one) keep the
// default. Also returns override errors.
export function overrideValues(holder: Drawing, e: Readonly<PartRefEnt>): { values: Map<string, number>; errors: string[] } {
    const part = holder.part(e.part);
    const values = new Map<string, number>();
    const errors: string[] = [];
    if (!part) return { values, errors };
    const scope = evalParams(holder.params).values;
    for (const name of part.exposed) {
        const src = e.overrides[name];
        if (src === undefined || src.trim() === '') continue;
        try {
            values.set(name, evalExpr(src, scope));
        } catch (err) {
            errors.push(name + ': ' + (err instanceof Error ? err.message : String(err)));
        }
    }
    return { values, errors };
}

// The part evaluated with these exposed parameter values (missing = default). Cached
// per part record and distinct values: instances with the same values share it.
export function evalPart(root: Drawing, partId: Id, values: ReadonlyMap<string, number> = new Map()): PartEval {
    const part = root.part(partId);
    if (!part) throw new Error('No part ' + partId);
    const defaults = evalParams(part.content.params).values;
    const diff = [...values].filter(([k, v]) => part.exposed.includes(k) && defaults.get(k) !== v).sort((a, b) =>
        (a[0] < b[0] ? -1 : 1));
    const key = diff.length ? solverVersion + ':' + JSON.stringify(diff) : '';
    let m = evalCache.get(part);
    if (!m) {
        m = new Map();
        evalCache.set(part, m);
    }
    const hit = m.get(key);
    if (hit) return hit;
    const data = contentData(part.content);
    const base = (): Drawing => new Drawing(data, { partsFrom: root });
    let out: PartEval;
    if (!diff.length) {
        out = { drawing: base(), ok: true, error: null };
    } else {
        const over = new Map(diff);
        const params = data.params.map((p) => (over.has(p.name) ? { name: p.name, expr: fmtNum(over.get(p.name) ?? 0) } : p));
        const d = new Drawing({ ...data, params }, { partsFrom: root });
        if (!solveFn) {
            out = { drawing: base(), ok: false, error: 'The solver is not loaded' };
        } else {
            const r = solveFn(d, evalParams(params).values);
            if (!r.ok) {
                out = { drawing: base(), ok: false, error: r.error ?? 'The parameters cannot be solved' };
            } else {
                const solved = d.toData();
                for (const p of solved.points) {
                    const q = r.points.get(p.id);
                    if (q) {
                        p.x = q.x;
                        p.y = q.y;
                    }
                }
                solved.entities = solved.entities.map((e) => {
                    const v = r.sizes.get(e.id);
                    if (v === undefined) return e;
                    if (e.type === 'circle') return { ...e, r: v };
                    if (e.type === 'ellipse' || e.type === 'ellipseArc') return { ...e, ratio: v };
                    return e;
                });
                out = { drawing: new Drawing(solved, { partsFrom: root }), ok: true, error: null };
            }
        }
    }
    m.set(key, out);
    return out;
}

const fmtNum = (v: number): string => String(Number(v.toPrecision(15)));

// Evaluated part of an instance (its overrides applied).
export function instanceEval(holder: Drawing, e: Readonly<PartRefEnt>): PartEval {
    return evalPart(holder, e.part, overrideValues(holder, e).values);
}

// ---- instance geometry ----

// One drawn element of an instance: a part entity (never an instance: nested instances
// are expanded) in the evaluated part drawing `src`, placed by `m` (part -> drawing),
// with the layer it takes in the drawing (layer "0" takes the instance's layer).
export interface InstItem {
    ent: Readonly<Entity>;
    src: Drawing;
    m: Affine;
    layer: Readonly<Layer> | undefined;
    shape: Shape; // In drawing coordinates
}

const itemCache = new WeakMap<Readonly<PartRefEnt>, { key: string; items: InstItem[] }>();

// The instance's elements in the coordinates of the drawing that holds it. `root` is the
// drawing whose layers are used (the top drawing).
export function instanceItems(holder: Drawing, e: Readonly<PartRefEnt>, root: Drawing = holder): InstItem[] {
    const m0 = instanceMatrix(holder, e);
    const ev = instanceEval(holder, e);
    const key = [m0.a, m0.b, m0.c, m0.d, m0.e, m0.f, holder.part(e.part)?.id, holder.layer(e.layer)?.name,
        JSON.stringify(e.overrides), holder.params.length ? JSON.stringify(holder.params) : '', textInfoVersion()].join(',');
    const c = itemCache.get(e);
    if (c && c.key === key && c.items.length && c.items[0]?.src === ev.drawing) return c.items;
    const items: InstItem[] = [];
    expand(ev.drawing, m0, root.layerByName(holder.layer(e.layer)?.name ?? LAYER0_NAME) ?? root.layer(e.layer), root, items, 0);
    itemCache.set(e, { key, items });
    return items;
}

function expand(src: Drawing, m: Affine, inherit: Readonly<Layer> | undefined, root: Drawing, out: InstItem[], depth: number): void {
    if (depth > MAX_NESTING) return;
    for (const x of src.entities()) {
        const lname = src.layer(x.layer)?.name ?? LAYER0_NAME;
        const layer = lname === LAYER0_NAME ? inherit : root.layerByName(lname) ?? inherit;
        if (x.type === 'partRef') {
            if (!src.part(x.part)) continue;
            const ev = instanceEval(src, x);
            expand(ev.drawing, compose(m, instanceMatrix(src, x)), layer, root, out, depth + 1);
            continue;
        }
        out.push({ ent: x, src, m, layer, shape: transformShape(entityShape(src, x), m) });
    }
}

// Bounding box of an instance (drawing coordinates); a part without geometry gives the
// base point.
const boxCache = new WeakMap<InstItem[], Box>();

export function instanceBox(holder: Drawing, e: Readonly<PartRefEnt>): Box {
    const items = instanceItems(holder, e);
    const b = P(holder, e.b);
    if (!items.length) return { minX: b.x, minY: b.y, maxX: b.x, maxY: b.y };
    let box = boxCache.get(items);
    if (!box) {
        box = items.map((it) => shapeBox(it.shape)).reduce(boxUnion);
        boxCache.set(items, box);
    }
    return box;
}

// Distance from p to an instance's geometry (a text inside its box: 0); Infinity when p
// is farther than `range` from the instance's box.
export function instanceDist(holder: Drawing, e: Readonly<PartRefEnt>, p: Pt, range: number): number {
    const b = instanceBox(holder, e);
    if (p.x < b.minX - range || p.x > b.maxX + range || p.y < b.minY - range || p.y > b.maxY + range) return Infinity;
    let best = Infinity;
    for (const it of instanceItems(holder, e)) {
        const dd = it.ent.type === 'text' && insideTextBox(apply(invert(it.m), p), textLayout(it.src, it.ent).box) ? 0
            : distToShape(p, it.shape);
        if (dd < best) best = dd;
    }
    return best;
}

// An instance is picked, boxed and selected by its box outline (its geometry is drawn
// from the part), like a text.
export function instanceShape(holder: Drawing, e: Readonly<PartRefEnt>): Shape {
    const b = instanceBox(holder, e);
    const c = [{ x: b.minX, y: b.minY }, { x: b.maxX, y: b.minY }, { x: b.maxX, y: b.maxY }, { x: b.minX, y: b.maxY }];
    return { k: 'path', parts: c.map((a, i) => ({ k: 'seg' as const, a, b: c[(i + 1) % 4] ?? a })), closed: true };
}

// ---- part from a selection ----

export interface ContentResult {
    content: PartContent;
    linking: Id[]; // Constraints between the selection and the rest (not taken into the part)
}

// Content of a new part from these entities, with `base` as the part origin. Constraints
// among the selected geometry and the parameters they use come along; layers are copied
// by name (layer "0" always exists in a part).
export function contentFromSelection(d: Drawing, ids: Iterable<Id>, base: Pt): ContentResult {
    const ents: Entity[] = [];
    const sel = new Set<Id>();
    for (const id of ids) {
        const e = d.entity(id);
        if (e && !sel.has(id)) {
            sel.add(id);
            ents.push(structuredClone(e));
        }
    }
    const order = d.entityIds();
    ents.sort((a, b) => order.indexOf(a.id) - order.indexOf(b.id));
    const pts = new Set<Id>();
    const refs = new Set<Id>(sel);
    for (const e of ents) {
        for (const p of entityPointIds(e)) pts.add(p);
        if (e.type === 'polyline') for (const g of e.segs) refs.add(g.id);
    }
    const constraints: Constraint[] = [];
    const linking: Id[] = [];
    for (const c of d.constraints()) {
        const cp = constraintPointRefs(c), ce = constraintEntityRefs(c);
        const inside = cp.every((p) => pts.has(p)) && ce.every((x) => refs.has(x));
        if (inside) {
            // Part content is mm: dimension values of an inch drawing are converted.
            const cc = structuredClone(c);
            if (isDim(cc)) cc.expr = convertDimExpr(cc, cc.expr, d.settings.unit, 'mm');
            constraints.push(cc);
            continue;
        }
        const touches = cp.some((p) => pts.has(p)) || ce.some((x) => refs.has(x))
            || ce.some((x) => { const g = d.geo(x); return g ? entityPointIds(g).some((p) => pts.has(p)) : false; });
        if (touches) linking.push(c.id);
    }
    // Parameters the dimensions and smart texts use, and the ones those use.
    const need = new Set<string>();
    const want = (src: string): void => {
        let vars: Set<string>;
        try {
            vars = varsOf(src);
        } catch {
            return;
        }
        for (const v of vars) {
            if (need.has(v)) continue;
            const p = d.params.find((q) => q.name === v);
            if (!p) continue;
            need.add(v);
            want(p.expr);
        }
    };
    for (const c of constraints) if (isDim(c)) want(c.expr);
    for (const e of ents) if (e.type === 'text') for (const s of smartExprs(e.text)) want(s);
    const params: Param[] = d.params.filter((p) => need.has(p.name)).map((p) => ({ ...p }));
    const layerIds = new Set<Id>([d.layer0().id, ...ents.map((e) => e.layer)]);
    const layers: Layer[] = [...layerIds].map((id) => structuredClone(d.layer(id)) as Layer).filter(Boolean)
        .map((l) => ({ ...l, parent: null }));
    const points = [...pts].sort((a, b) => a - b).map((id) => {
        const p = P(d, id);
        return { id, x: p.x - base.x, y: p.y - base.y };
    });
    const groups: Group[] = d.groups().filter((g) => d.groupEntities(g.id).every((x) => sel.has(x)))
        .map((g) => structuredClone(g) as Group);
    for (const e of ents) if (e.type === 'text' || e.type === 'spline') shiftExtra(e, base);
    return { content: { layers, params, points, entities: ents, constraints, groups }, linking };
}

// Plain coordinates stored in entities (spline fit points) move with the points.
function shiftExtra(e: Entity, base: Pt): void {
    if (e.type === 'spline' && e.fit) e.fit = e.fit.map((p) => ({ x: p.x - base.x, y: p.y - base.y }));
}

// Part content of a drawing (a part being edited in a drawing of its own).
export function contentOfDrawing(d: Drawing): PartContent {
    const data = d.toData();
    return {
        layers: data.layers, params: data.params, points: data.points, entities: data.entities,
        constraints: data.constraints.map((c) => (isDim(c) ? { ...c, expr: convertDimExpr(c, c.expr, d.settings.unit, 'mm') } : c)),
        groups: data.groups ?? [],
    };
}

// ---- explode ----

export interface ExplodeResult {
    entities: Id[];
    params: string[]; // Names of the parameters added to the drawing
    dropped: number; // Constraints the placement could not keep (disabled) or that were removed
}

// Replace an instance with a copy of its part's geometry, constraints and parameters
// (renamed to stay unique) placed like the instance (SPEC 11.2). Nested instances stay
// instances. The instance's own constraints (on its base and direction points) go.
export function explodeInstance(tx: Tx, id: Id): ExplodeResult {
    const d = tx.drawing;
    const e = d.entity(id);
    if (e?.type !== 'partRef') throw new Error('Entity ' + id + ' is not a part instance');
    const part = d.part(e.part);
    if (!part) throw new Error('No part ' + e.part);
    const ev = instanceEval(d, e);
    const src = ev.drawing;
    // Parameters: renamed to be unique in the drawing; overridden ones take the override
    // expression (it is written with the drawing's parameters).
    const names = new Set(d.params.map((p) => p.name));
    const rename = new Map<string, string>();
    for (const p of part.content.params) {
        let n = p.name;
        for (let i = 2; names.has(n); i++) n = p.name + '_' + i;
        names.add(n);
        rename.set(p.name, n);
    }
    const re = (src0: string): string => {
        let s = src0;
        // Two steps through placeholders so that a -> b, b -> a renames do not collide.
        const tmp = [...rename.keys()].map((k, i) => [k, '__p2d_tmp' + i] as const);
        for (const [k, t] of tmp) s = renameInExpr(s, k, t);
        tmp.forEach(([k, t]) => { s = renameInExpr(s, t, rename.get(k) ?? k); });
        return s;
    };
    const newParams: Param[] = part.content.params.map((p) => {
        const ov = e.overrides[p.name];
        const expr = part.exposed.includes(p.name) && ov !== undefined && ov.trim() !== '' ? ov : re(p.expr);
        return { name: rename.get(p.name) ?? p.name, expr };
    });
    if (newParams.length) tx.setParams([...d.params, ...newParams]);
    // Layers by name; layer "0" takes the instance's layer.
    const layerMap = new Map<Id, Id>();
    for (const l of src.layers.values()) {
        if (l.name === LAYER0_NAME) {
            layerMap.set(l.id, e.layer);
            continue;
        }
        const have = d.layerByName(l.name);
        layerMap.set(l.id, have ? have.id : tx.addLayer({ ...structuredClone<Layer>(l), parent: null }));
    }
    // Points, entities (segment ids follow), constraints, groups.
    const ptMap = new Map<Id, Id>();
    for (const p of src.points.values()) ptMap.set(p.id, tx.addPoint(p.x, p.y));
    const entMap = new Map<Id, Id>();
    const added: Id[] = [];
    for (const x of src.entities()) {
        const t = entityTemplate(x);
        const nt = remapPts(t as Entity, ptMap) as unknown as Record<string, unknown>;
        nt['layer'] = layerMap.get(x.layer) ?? e.layer;
        if (x.type === 'text') nt['text'] = mapSmartExprs(x.text, re);
        // Segments of the remapped template (arc centers and handles mapped), without the old ids.
        if (x.type === 'polyline') {
            nt['segs'] = (nt['segs'] as Record<string, unknown>[]).map((g) => { const c = { ...g }; delete c['id']; return c; });
        }
        const nid = tx.addEntity(nt as never);
        entMap.set(x.id, nid);
        added.push(nid);
        const ne = d.entity(nid);
        if (x.type === 'polyline' && ne?.type === 'polyline') x.segs.forEach((g, i) => entMap.set(g.id, ne.segs[i]?.id ?? 0));
    }
    const conIds: Id[] = [];
    for (const c of src.constraints()) {
        const o = structuredClone(c) as unknown as Record<string, unknown>;
        delete o['id'];
        for (const k of CONSTRAINT_POINT_KEYS[c.type]) o[k] = ptMap.get(o[k] as Id) ?? o[k];
        for (const k of CONSTRAINT_ENTITY_KEYS[c.type]) o[k] = entMap.get(o[k] as Id) ?? o[k];
        if (isDim(c)) o['expr'] = convertDimExpr(c, re(c.expr), 'mm', d.settings.unit);
        conIds.push(tx.addConstraint(o as unknown as NewConstraint));
    }
    for (const g of src.groups()) {
        // Nested groups refer to groups created before them (ids grow), so map in order.
        const members = g.members.map((mid) => entMap.get(mid) ?? mid).filter((mid) => d.entity(mid) || d.group(mid));
        if (!members.length) continue;
        const gid = tx.addGroup(g.name, members);
        if (g.closed) tx.updateGroup(gid, { closed: true, rot: g.rot ?? 0 });
        entMap.set(g.id, gid);
    }
    // Place like the instance; dimensions scale with it (an expression x k).
    const m = instanceMatrix(d, e);
    if (e.distort) prepareDistort(tx, added);
    const plan = planTransform(d, added, m, { scaleExprs: true });
    plan.linking = [];
    const off = applyTransform(tx, m, plan, { scaleDims: true, drop: true, dropLinking: false });
    const before = d.constraintCount;
    tx.removeEntities([id]);
    const removed = before - d.constraintCount;
    return { entities: added, params: newParams.map((p) => p.name), dropped: off.length + plan.removed.length + removed };
}

// A distorted copy: closed groups open (they are rigid) and polyline arcs become cubic
// curves, so every shape can take the map.
function prepareDistort(tx: Tx, ids: readonly Id[]): void {
    const d = tx.drawing;
    const set = new Set(ids);
    for (const g of d.groups()) if (g.closed && d.groupEntities(g.id).some((id) => set.has(id))) tx.updateGroup(g.id, { closed: false });
    for (const id of ids) {
        const e = d.entity(id);
        if (e?.type !== 'polyline' || !e.segs.some((g) => g.k === 'arc')) continue;
        const s = entityShape(d, e);
        if (s.k !== 'path') continue;
        const v: Id[] = [e.v[0] ?? 0];
        const segs: NewSeg[] = [];
        const parts = s.parts.flatMap((p) => (p.k === 'arc' ? arcCubics(p) : [p]));
        parts.forEach((p, i) => {
            const end = p.k === 'seg' ? p.b : p.p3;
            if (!(e.closed && i === parts.length - 1)) v.push(tx.addPoint(end.x, end.y));
            segs.push(p.k === 'cubic' ? { k: 'cubic', h1: tx.addPoint(p.p1.x, p.p1.y), h2: tx.addPoint(p.p2.x, p.p2.y) } : { k: 'line' });
        });
        tx.updateEntity(id, { v, segs });
    }
}

function remapPts(e: Entity, map: ReadonlyMap<Id, Id>): Entity {
    const out = structuredClone(e);
    const m = (id: Id): Id => map.get(id) ?? id;
    switch (out.type) {
        case 'point': out.p = m(out.p); break;
        case 'line': out.p1 = m(out.p1); out.p2 = m(out.p2); break;
        case 'arc': out.c = m(out.c); out.s = m(out.s); out.e = m(out.e); break;
        case 'circle': out.c = m(out.c); break;
        case 'polyline':
            out.v = out.v.map(m);
            out.segs = out.segs.map((g) => (g.k === 'arc' ? { ...g, c: m(g.c) } : g.k === 'cubic' ? { ...g, h1: m(g.h1), h2: m(g.h2) } : g));
            break;
        case 'ellipse': out.c = m(out.c); out.m = m(out.m); break;
        case 'ellipseArc': out.c = m(out.c); out.m = m(out.m); out.s = m(out.s); out.e = m(out.e); break;
        case 'spline': out.poles = out.poles.map(m); break;
        case 'text': out.p = m(out.p); break;
        case 'partRef': out.b = m(out.b); out.d = m(out.d); break;
        case 'image': out.p = m(out.p); break;
    }
    return out;
}

// ---- management ----

// Instances of a part in the drawing (not inside other parts).
export function instancesOf(d: Drawing, part: Id): Id[] {
    return [...d.entities()].filter((e) => e.type === 'partRef' && e.part === part).map((e) => e.id);
}

// Parts used by the drawing (instances, also nested ones).
export function usedParts(d: Drawing): Set<Id> {
    const out = new Set<Id>();
    for (const e of d.entities()) {
        if (e.type !== 'partRef' || out.has(e.part)) continue;
        out.add(e.part);
        for (const x of d.partDeps(e.part)) out.add(x);
    }
    return out;
}

// A part name not used yet: base, base 2, base 3 ...
export function uniquePartName(d: Drawing, base: string): string {
    const used = new Set(d.parts().map((p) => p.name));
    if (!used.has(base)) return base;
    for (let i = 2; ; i++) if (!used.has(base + ' ' + i)) return base + ' ' + i;
}

// Readable problem with a part name, or null.
export function partNameProblem(d: Drawing, name: string, except?: Id): string | null {
    if (!name.trim()) return 'A part needs a name';
    if (/[\\/:*?"<>|]/.test(name)) return 'A part name cannot contain \\ / : * ? " < > |';
    const other = d.parts().find((p) => p.name === name && p.id !== except);
    return other ? 'A part named "' + name + '" exists' : null;
}

// Copy part definitions (with the parts they use) from another drawing into tx's
// drawing. Parts already there with the same name and content are reused; a different
// one with the same name is copied under a new name. Returns old id -> new id.
export function copyParts(tx: Tx, from: Drawing, ids: Iterable<Id>): Map<Id, Id> {
    const d = tx.drawing;
    const map = new Map<Id, Id>();
    const visit = (pid: Id): Id => {
        const done = map.get(pid);
        if (done !== undefined) return done;
        const p = from.part(pid);
        if (!p) throw new Error('No part ' + pid);
        const content = structuredClone<PartContent>(p.content);
        for (const x of content.entities) if (x.type === 'partRef') x.part = visit(x.part);
        const same = d.parts().find((q) => q.name === p.name);
        if (same && JSON.stringify(same.content) === JSON.stringify(content)) {
            map.set(pid, same.id);
            return same.id;
        }
        const nid = tx.addPart({
            name: same ? uniquePartName(d, p.name) : p.name, description: p.description, category: p.category,
            tags: [...p.tags], exposed: [...p.exposed], content, source: p.source ? { ...p.source } : null,
        });
        map.set(pid, nid);
        return nid;
    };
    for (const id of ids) visit(id);
    return map;
}

// Layers a part's content uses that the drawing lacks are created (by name).
export function ensurePartLayers(tx: Tx, part: Id): void {
    const d = tx.drawing;
    const seen = new Set<Id>();
    const walk = (pid: Id): void => {
        if (seen.has(pid)) return;
        seen.add(pid);
        const p = d.part(pid);
        if (!p) return;
        for (const l of p.content.layers) {
            if (l.name !== LAYER0_NAME && !d.layerByName(l.name)) tx.addLayer({ ...structuredClone<Layer>(l), parent: null });
        }
        for (const x of p.content.entities) if (x.type === 'partRef') walk(x.part);
    };
    walk(part);
}

// Points of an instance's part placed in drawing coordinates (for tests and snapping).
export function placePoint(holder: Drawing, e: Readonly<PartRefEnt>, p: Pt): Pt {
    return apply(instanceMatrix(holder, e), p);
}

// Matrix of an instance that is not in a drawing yet (insert preview).
export function placementMatrix(at: Pt, angle: number, k: number, mirrored: boolean): Affine {
    return compose(translate(at.x, at.y), compose(rotate(angle), scale(k, mirrored ? -k : k)));
}

// Shapes of a part placed at `at` (insert preview); nested instances included.
export function partPreview(d: Drawing, part: Id, m: Affine, values: ReadonlyMap<string, number> = new Map()): Shape[] {
    const out: InstItem[] = [];
    expand(evalPart(d, part, values).drawing, m, d.layer0(), d, out, 0);
    return out.map((it) => it.shape);
}

// An instance whose placement a DXF INSERT cannot hold: skewed, or with such a one inside.
export function isSkewed(holder: Drawing, e: Readonly<Entity>, depth = 0): boolean {
    if (e.type !== 'partRef') return false;
    if (e.distort && Math.abs(e.distort[0]) > TRANSFORM_EPS) return true;
    if (depth > MAX_NESTING || !holder.part(e.part)) return false;
    const src = instanceEval(holder, e).drawing;
    return [...src.entities()].some((x) => isSkewed(src, x, depth + 1));
}

// A copy of the drawing with every instance exploded, nested ones too (export to formats
// without parts), or only those `which` picks. The drawing itself is not changed.
export function explodedCopy(d: Drawing, which: (d: Drawing, e: Readonly<Entity>) => boolean = () => true): Drawing {
    if (![...d.entities()].some((e) => e.type === 'partRef' && which(d, e))) return d;
    const c = new Drawing(structuredClone(d.toData()));
    for (let depth = 0; depth <= MAX_NESTING; depth++) {
        const ids = [...c.entities()].filter((e) => e.type === 'partRef' && which(c, e)).map((e) => e.id);
        if (!ids.length) break;
        c.transact('Explode for export', (tx) => { for (const id of ids) explodeInstance(tx, id); });
    }
    return c;
}
