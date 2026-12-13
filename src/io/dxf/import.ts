// DXF / DWG intermediate model (reader.ts) into drawing records, in one transaction
// (SPEC 13). Block definitions used by the drawing become drawing parts and INSERTs
// become part instances (nested too; unused named blocks become parts as well); an INSERT with non-uniform scale, a block that
// refers to itself, or the option "explode all blocks" puts the block's geometry in
// place instead. Layers whose name is taken are merged or renamed (owner 2026-12-13).
// Import never creates constraints. No DOM.

import { affineEll, type Ell } from '../../core/curve';
import { Drawing, type Tx } from '../../core/drawing';
import { addEllipse } from '../../core/ellipse';
import { FALLBACK_FONT } from '../../core/fonts';
import { checkNurbs, clamp, interpolate } from '../../core/nurbs';
import { addInstance, contentOfDrawing, uniquePartName } from '../../core/parts';
import { addSpline } from '../../core/spline';
import { apply, applyVec, compose, det, rotate, scale as scaleM, translate, type Affine } from '../../core/transform';
import type { Color, Id, Layer, Pt } from '../../core/types';
import { addArc, addCircle, addLine, addPointEntity, addPolyline } from '../../tools/create';
import type { DxfAttrs, DxfData, DxfEntity, DxfInsert } from './reader';

export interface ImportOptions {
    layers?: 'merge' | 'rename'; // A layer name the drawing has already (default merge)
    blocks?: 'parts' | 'explode'; // Default parts
    hatch?: boolean; // Import HATCH boundaries (default false: they usually repeat the outlines)
}

export interface ImportReport {
    entities: number;
    layersAdded: number;
    layersRenamed: number;
    parts: number;
    instances: number;
    exploded: number; // INSERTs put in place as geometry
    skipped: number; // Invalid geometry (zero length / radius)
    unsupported: Map<string, number>;
    warnings: string[];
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

// Free layer name: "Cut (2)", "Cut (3)", ...
export function uniqueLayerName(d: Drawing, base: string, taken: ReadonlySet<string> = new Set()): string {
    const used = (n: string): boolean => !!d.layerByName(n) || taken.has(n);
    if (!used(base)) return base;
    for (let i = 2; ; i++) if (!used(base + ' (' + i + ')')) return base + ' (' + i + ')';
}

// A block name as a part name (no characters a part name cannot have; '*' of
// anonymous blocks dropped).
function partNameOf(block: string): string {
    const s = block.replace(/^\*+/, '').replace(/[\\/:*?"<>|]/g, '_').trim();
    return s === '' ? 'Block' : s;
}

// Similarity (rotation, uniform scale, maybe a mirror): columns orthogonal and of equal length.
function similar(m: Readonly<Affine>): boolean {
    const l1 = m.a * m.a + m.b * m.b, l2 = m.c * m.c + m.d * m.d;
    const tol = 1e-9 * Math.max(l1, l2);
    return Math.abs(l1 - l2) <= tol && Math.abs(m.a * m.c + m.b * m.d) <= tol;
}

// Direction angle of an angle (radians) after the linear part of m.
function mapAngle(m: Readonly<Affine>, a: number): number {
    const v = applyVec(m, { x: Math.cos(a), y: Math.sin(a) });
    return Math.atan2(v.y, v.x);
}

// Placement of one MINSERT cell in the file's coordinates (without the block base).
function insertMatrix(ins: Readonly<DxfInsert>, col: number, row: number): Affine {
    const r = rotate(ins.rot * Math.PI / 180);
    return compose(translate(ins.at.x, ins.at.y), compose(r, translate(col * ins.colSp, row * ins.rowSp)));
}

interface Ctx {
    tx: Tx;
    holder: Drawing; // Drawing that gets the entities (the drawing or a part's content)
    layerId: (fileLayer: string) => Id;
    layer: string | null; // Insert layer that entities on layer "0" take (exploded blocks)
    color: Color | null; // Insert color that ByBlock entities take
    stack: string[]; // Blocks being exploded or built (cycle check)
    out: Id[] | null; // Ids of the entities added at top level
}

export function importDxf(d: Drawing, data: DxfData, scale: number, opts: ImportOptions = {}): { report: ImportReport; ids: Id[] } {
    const report: ImportReport = { entities: 0, layersAdded: 0, layersRenamed: 0, parts: 0, instances: 0, exploded: 0,
        skipped: 0, unsupported: new Map(data.unsupported), warnings: [...data.warnings] };
    const ids: Id[] = [];
    const renameMode = opts.layers === 'rename';
    const explodeAll = opts.blocks === 'explode';
    const warnOnce = (w: string): void => { if (!report.warnings.includes(w)) report.warnings.push(w); };
    const count = (k: string): void => { report.unsupported.set(k, (report.unsupported.get(k) ?? 0) + 1); };
    d.transact('Import DXF', (tx) => {
        // File layer name (upper case) -> layer of the drawing.
        const layerIds = new Map<string, Id>();
        const fileLayers = new Map(data.layers.map((l) => [l.name.toUpperCase(), l]));
        const rootLayer = (name: string): Id => {
            const key = name.toUpperCase();
            const known = layerIds.get(key);
            if (known !== undefined) return known;
            const l = fileLayers.get(key);
            const ex = d.layerByName(name);
            let id: Id;
            if (ex && (!renameMode || ex.name === '0' || key === '0')) id = ex.id;
            else {
                const fresh = ex ? uniqueLayerName(d, name) : name;
                if (ex) report.layersRenamed++;
                id = tx.addLayer({ name: fresh, parent: null, color: l?.color ?? '#ffffff', linetype: l?.linetype ?? 'CONTINUOUS',
                    lineweight: l?.lineweight ?? 0.25, visible: l?.visible ?? true, frozen: l?.frozen ?? false,
                    locked: l?.locked ?? false, export: true, construction: false });
                report.layersAdded++;
            }
            layerIds.set(key, id);
            return id;
        };
        for (const l of data.layers) rootLayer(l.name);

        const lts = (e: DxfAttrs): number => e.ltscale * data.ltscale / d.settings.ltscale;
        const U = scaleM(scale);
        const parts = new Map<string, Id | null>(); // Block name (upper case) -> part (null: none)

        // Layer of a part's content: the drawing's layer of that name, copied in by name.
        const partLayerFn = (pd: Drawing, ptx: Tx) => (fileLayer: string): Id => {
            const target = d.layer(rootLayer(fileLayer));
            const name = target?.name ?? fileLayer;
            const ex = pd.layerByName(name);
            if (ex) return ex.id;
            const src: Omit<Layer, 'id'> = target ? { ...target } : { name, parent: null, color: '#ffffff',
                linetype: 'CONTINUOUS', lineweight: 0.25, visible: true, frozen: false, locked: false, export: true,
                construction: false };
            return ptx.addLayer({ ...src, name, parent: null });
        };

        // Part of a block (built on first use); null when the block is missing, empty or
        // part of a cycle (its INSERTs are then exploded or skipped).
        const partFor = (blockName: string, stack: string[]): Id | null => {
            const key = blockName.toUpperCase();
            if (parts.has(key)) return parts.get(key) ?? null;
            const blk = data.blocks.get(key);
            if (!blk) return null;
            if (stack.includes(key)) return null;
            parts.set(key, null);
            const pd = new Drawing(undefined, { partsFrom: d });
            const M = compose(U, translate(-blk.base.x, -blk.base.y));
            pd.transact('Block ' + blk.name, (ptx) => {
                const ctx: Ctx = { tx: ptx, holder: pd, layerId: partLayerFn(pd, ptx), layer: null, color: null,
                    stack: [...stack, key], out: null };
                for (const e of blk.entities) emit(e, M, ctx);
            });
            if (pd.entityCount === 0) return null;
            const id = tx.addPart({ name: uniquePartName(d, partNameOf(blk.name)), description: '', category: '', tags: [],
                exposed: [], content: contentOfDrawing(pd), source: null });
            parts.set(key, id);
            report.parts++;
            return id;
        };

        const setAttrs = (id: Id, e: DxfAttrs, ctx: Ctx): void => {
            const layerName = e.layer === '0' && ctx.layer !== null ? ctx.layer : e.layer;
            let color: Color = e.color;
            if (color === 'byblock') {
                if (ctx.color !== null) color = ctx.color;
                else {
                    if (ctx.holder !== d) warnOnce('ByBlock colors inside blocks read as ByLayer');
                    color = 'bylayer';
                }
            }
            ctx.tx.updateEntity(id, { layer: ctx.layerId(layerName), color, linetype: e.linetype, lineweight: e.lineweight,
                ltscale: lts(e) });
        };

        const add = (id: Id, e: DxfAttrs, ctx: Ctx): void => {
            setAttrs(id, e, ctx);
            if (ctx.out) {
                ctx.out.push(id);
                report.entities++;
            }
        };

        const tryAdd = (e: DxfAttrs, ctx: Ctx, make: () => Id | Id[]): void => {
            let made: Id | Id[];
            try {
                made = make();
            } catch {
                report.skipped++;
                return;
            }
            for (const id of Array.isArray(made) ? made : [made]) add(id, e, ctx);
        };

        // Insert: instances of the block's part, or its geometry in place.
        const emitInsert = (e: DxfInsert, M: Affine, ctx: Ctx): void => {
            const key = e.block.toUpperCase();
            if (!data.blocks.has(key)) {
                warnOnce('INSERT of a missing block "' + e.block + '" skipped');
                report.skipped++;
                return;
            }
            const uniform = Math.abs(Math.abs(e.sx) - Math.abs(e.sy)) <= 1e-9 * Math.max(Math.abs(e.sx), Math.abs(e.sy))
                && e.sx !== 0 && similar(M);
            const part = !explodeAll && uniform ? partFor(e.block, ctx.stack) : null;
            const blk = data.blocks.get(key);
            for (let r = 0; r < e.rows; r++) {
                for (let c = 0; c < e.cols; c++) {
                    const L = insertMatrix(e, c, r);
                    if (part !== null) {
                        const mirror = (e.sx < 0) !== (e.sy < 0);
                        const ang = (e.sx < 0 ? Math.PI : 0) + mapAngle(M, e.rot * Math.PI / 180);
                        const k = Math.abs(e.sx) * Math.sqrt(Math.abs(det(M))) / scale;
                        const at = apply(compose(M, L), { x: 0, y: 0 });
                        // A mirroring parent (no such parent here: M is the unit scale) would flip it again.
                        tryAdd(e, ctx, () => addInstance(ctx.tx, part, at, { angle: ang, scale: k, mirror: mirror !== det(M) < 0 }));
                        report.instances++;
                        continue;
                    }
                    if (!blk) continue;
                    if (ctx.stack.includes(key)) {
                        warnOnce('Block "' + e.block + '" contains itself: the inner INSERT is skipped');
                        report.skipped++;
                        continue;
                    }
                    report.exploded++;
                    const full = compose(M, compose(L, compose(scaleM(e.sx, e.sy), translate(-blk.base.x, -blk.base.y))));
                    const inner: Ctx = { ...ctx, layer: e.layer === '0' && ctx.layer !== null ? ctx.layer : e.layer,
                        color: e.color === 'byblock' ? ctx.color : e.color, stack: [...ctx.stack, key] };
                    for (const be of blk.entities) emit(be, full, inner);
                }
            }
        };

        // One entity under the map M (file coordinates -> mm of the holder).
        const emit = (e: DxfEntity, M: Affine, ctx: Ctx): void => {
            const tx2 = ctx.tx;
            const P = (p: Pt): Pt => apply(M, p);
            const sim = similar(M);
            const k = Math.sqrt(Math.abs(det(M)));
            const mirrored = det(M) < 0;
            const ellOf = (s: Ell): Id => {
                const g = affineEll(s, P);
                const full = s.sweep >= 2 * Math.PI - 1e-12;
                return addEllipse(tx2, { c: g.c, a: g.a, b: g.b, rot: g.rot, ...(full ? {} : { t0: g.t0, t1: g.t0 + g.sweep }) });
            };
            const deg = Math.PI / 180;
            switch (e.type) {
                case 'line': tryAdd(e, ctx, () => addLine(tx2, P(e.a), P(e.b))); return;
                case 'point': tryAdd(e, ctx, () => addPointEntity(tx2, P(e.p))); return;
                case 'circle':
                    tryAdd(e, ctx, () => (sim ? addCircle(tx2, P(e.c), e.r * k)
                        : ellOf({ k: 'ell', c: e.c, a: e.r, b: e.r, rot: 0, t0: 0, sweep: 2 * Math.PI })));
                    return;
                case 'arc':
                    tryAdd(e, ctx, () => {
                        if (!sim) {
                            let sweep = (e.a1 - e.a0) * deg;
                            while (sweep <= 0) sweep += 2 * Math.PI;
                            return ellOf({ k: 'ell', c: e.c, a: e.r, b: e.r, rot: 0, t0: e.a0 * deg, sweep });
                        }
                        const s = mapAngle(M, e.a0 * deg), t = mapAngle(M, e.a1 * deg);
                        return mirrored ? addArc(tx2, P(e.c), e.r * k, t, s) : addArc(tx2, P(e.c), e.r * k, s, t);
                    });
                    return;
                case 'poly': {
                    if (sim || e.bulges.every((b) => b === 0)) {
                        tryAdd(e, ctx, () => addPolyline(tx2, e.pts.map(P), e.bulges.map((b) => (mirrored ? -b : b)), e.closed));
                        return;
                    }
                    // Arc segments under a non-uniform scale: lines and elliptic arcs of their own.
                    const n = e.closed ? e.pts.length : e.pts.length - 1;
                    for (let i = 0; i < n; i++) {
                        const a = e.pts[i], b = e.pts[(i + 1) % e.pts.length], bu = e.bulges[i] ?? 0;
                        if (!a || !b) continue;
                        if (bu === 0) {
                            tryAdd(e, ctx, () => addLine(tx2, P(a), P(b)));
                            continue;
                        }
                        const sweep = 4 * Math.atan(bu); // Signed
                        const ch = Math.hypot(b.x - a.x, b.y - a.y);
                        const r = ch / (2 * Math.sin(Math.abs(sweep) / 2));
                        const mx = (a.x + b.x) / 2, my = (a.y + b.y) / 2;
                        const h = r * Math.cos(Math.abs(sweep) / 2) * Math.sign(sweep);
                        const c = { x: mx - h * (b.y - a.y) / ch, y: my + h * (b.x - a.x) / ch };
                        const from = sweep > 0 ? a : b;
                        const t0 = Math.atan2(from.y - c.y, from.x - c.x);
                        tryAdd(e, ctx, () => ellOf({ k: 'ell', c, a: r, b: r, rot: 0, t0, sweep: Math.abs(sweep) }));
                    }
                    return;
                }
                case 'ellipse': {
                    const a = Math.hypot(e.major.x, e.major.y);
                    let sweep = e.t1 - e.t0;
                    if (Math.abs(sweep) < 1e-12 || Math.abs(sweep - 2 * Math.PI) < 1e-9) sweep = 2 * Math.PI;
                    while (sweep <= 0) sweep += 2 * Math.PI;
                    tryAdd(e, ctx, () => ellOf({ k: 'ell', c: e.c, a, b: a * e.ratio, rot: Math.atan2(e.major.y, e.major.x),
                        t0: e.t0, sweep }));
                    return;
                }
                case 'spline': tryAdd(e, ctx, () => importSpline(tx2, e, P)); return;
                case 'text': {
                    const style = data.styles.get(e.style.toUpperCase()) ?? '';
                    const up = applyVec(M, { x: -Math.sin(e.angle), y: Math.cos(e.angle) });
                    if (mirrored) warnOnce('Mirrored texts imported readable (not mirrored)');
                    tryAdd(e, ctx, () => {
                        if (!(e.height > 0)) throw new Error('bad height');
                        const at = P(e.at);
                        return tx2.addEntity({ type: 'text', p: tx2.addPoint(at.x, at.y), text: e.text, ...fontForStyle(style),
                            height: e.height * Math.hypot(up.x, up.y), angle: mapAngle(M, e.angle), spacing: 0,
                            lineSpacing: e.lineSpacing, halign: e.halign, valign: e.valign });
                    });
                    return;
                }
                case 'hatch':
                    if (!opts.hatch) {
                        count('HATCH (boundaries not imported)');
                        return;
                    }
                    for (const l of e.loops) emit(l, M, ctx);
                    return;
                case 'insert':
                    emitInsert(e, M, ctx);
                    return;
            }
        };

        const root: Ctx = { tx, holder: d, layerId: rootLayer, layer: null, color: null, stack: [], out: ids };
        for (const e of data.entities) emit(e, U, root);
        // Named blocks the drawing does not use come in as parts too (a file of block
        // definitions is a part library); anonymous blocks (*) and the standard arrowhead
        // blocks (_ArchTick, _ClosedFilled, ...) only when used.
        if (!explodeAll) {
            for (const [key, blk] of data.blocks) {
                if (parts.has(key) || blk.name.startsWith('*') || blk.name.startsWith('_')) continue;
                partFor(blk.name, []);
            }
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
    if (r.parts) s += ', ' + r.parts + ' parts (' + r.instances + ' instances)';
    if (r.exploded) s += ', ' + r.exploded + ' blocks exploded';
    if (r.layersAdded) s += ', ' + r.layersAdded + ' new layers';
    if (r.layersRenamed) s += ' (' + r.layersRenamed + ' renamed)';
    if (r.skipped) s += ', skipped ' + r.skipped + ' invalid';
    if (r.unsupported.size) {
        s += '; not supported: ' + [...r.unsupported].map(([t, n]) => t + ' x' + n).join(', ');
    }
    return s;
}
