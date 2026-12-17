// Layout of constraint annotations on screen: glyphs of geometric constraints next to
// their geometry and labels of dimensions. Shared by the renderer (drawing) and the
// editor (hit testing), so what is clickable is what is drawn. No DOM: text widths use
// a fixed per-character estimate of the monospace annotation font.

import { layerAncestors } from '../core/layers';
import { arcGeom, entityShape } from '../core/entities';
import { curveAt, type Cubic } from '../core/curve';
import { isAngleDim,
    constraintEntityRefs, constraintPointRefs, dimAnchor, isDim, measureDimShown, type Constraint, type DimConstraint,
} from '../core/constraints';
import type { Drawing } from '../core/drawing';
import { evalExpr, isPlainNumber, type ParamValues } from '../core/expr';
import { entityPointIds, isReserved, segView, type Id, type Pt } from '../core/types';
import type { View } from './view';

export const ANNOT_FONT = '11px ui-monospace, Consolas, monospace';
export const DIM_FONT = '12px ui-monospace, Consolas, monospace';
const GLYPH_CHAR_PX = 6.7;
const DIM_CHAR_PX = 7.3;
const GLYPH_H = 14;
const DIM_H = 17;
const GLYPH_STEP_PX = 18; // Spacing of several glyphs on one entity
const GLYPH_OFF_PX = 12; // Distance of a glyph from its geometry

export interface Annot {
    id: Id; // Constraint id
    dim: boolean;
    text: string;
    c: Pt; // Box center, screen px
    w: number;
    h: number;
}

export const GLYPH_TEXT: Readonly<Record<string, string>> = {
    hor: 'H', ver: 'V', horp: 'H', verp: 'V', par: '//', perp: '\u22a5', tan: 'T', smooth: 'T', bis: '1/2', eq: '=', on: 'o', mid: 'M',
    sym: 'S', symp: 'S', fix: 'F', fixent: 'F',
};

function fmt(v: number, prec: number): string {
    let s = v.toFixed(prec);
    if (/^-0\.?0*$/.test(s)) s = s.slice(1);
    return s;
}

// Dimension label text: the value only, also for a formula (owner decision 2026-12-12:
// 10 / 3 shows 3.333; the editor shows the formula); a reference dimension is shown in
// parentheses (it only measures).
export function dimText(d: Drawing, c: Readonly<DimConstraint>, values: ParamValues, prec: number): string {
    const unit = isAngleDim(c) ? '\u00b0' : '';
    // Area: "A" and the value in mm^2; arc length: the arc sign (ISO 129).
    const prefix = c.type === 'rad' || c.type === 'minr' ? 'R' : c.type === 'dia' ? '\u00d8' : c.type === 'area' ? 'A ' : c.type === 'arclen' ? '\u2322' : '';
    if (!c.driving) return '(' + prefix + fmt(Math.abs(measureDimShown(d, c)), prec) + unit + ')';
    if (isPlainNumber(c.expr)) return prefix + fmt(Number(c.expr), prec) + unit;
    let v = '?';
    try {
        v = fmt(evalExpr(c.expr, values), prec);
    } catch { /* Shown as ? */ }
    return prefix + v + unit;
}

// World position of a dimension label (anchor + offset).
export function dimLabelPos(d: Drawing, c: Readonly<DimConstraint>): Pt {
    const a = dimAnchor(d, c);
    return { x: a.x + c.label[0], y: a.y + c.label[1] };
}

// Screen point next to an entity for its n-th glyph.
function glyphPos(d: Drawing, v: View, eid: Id, n: number): Pt | null {
    const g = d.geo(eid);
    const e = g?.type === 'polyline' ? segView(g, 0) : g; // Whole polyline (fix entity): at its first segment
    if (!e) return null;
    const P = (id: Id): Pt | undefined => d.point(id);
    if (e.type === 'line') {
        const a = P(e.p1), b = P(e.p2);
        if (!a || !b) return null;
        const s1 = v.toScreen(a), s2 = v.toScreen(b);
        const L = Math.hypot(s2.x - s1.x, s2.y - s1.y) || 1;
        const ux = (s2.x - s1.x) / L, uy = (s2.y - s1.y) / L;
        let nx = uy, ny = -ux; // Normal towards screen up/left
        if (ny > 0 || (ny === 0 && nx > 0)) {
            nx = -nx;
            ny = -ny;
        }
        const k = n; // First glyph at the middle, next ones along the line
        return { x: (s1.x + s2.x) / 2 + ux * k * GLYPH_STEP_PX + nx * GLYPH_OFF_PX, y: (s1.y + s2.y) / 2 + uy * k * GLYPH_STEP_PX + ny * GLYPH_OFF_PX };
    }
    if (e.type === 'point' || e.type === 'text' || e.type === 'partRef' || e.type === 'image') {
        const p = P(e.type === 'partRef' ? e.b : e.p);
        if (!p) return null;
        const s = v.toScreen(p);
        return { x: s.x + GLYPH_OFF_PX + n * GLYPH_STEP_PX, y: s.y - GLYPH_OFF_PX };
    }
    if (e.type === 'ellipse' || e.type === 'ellipseArc' || e.type === 'spline') {
        // At the middle of the curve (an ellipse: at 45 degrees).
        const sh = entityShape(d, e);
        const parts = sh.k === 'path' ? sh.parts : [];
        const q = sh.k === 'ell' ? curveAt(sh, sh.t0 + (sh.sweep >= 2 * Math.PI - 1e-9 ? Math.PI / 4 : sh.sweep / 2))
            : parts.length ? curveAt(parts[Math.floor(parts.length / 2)] as Cubic, parts.length % 2 ? 0.5 : 0) : null;
        if (!q) return null;
        const s = v.toScreen(q);
        return { x: s.x + GLYPH_OFF_PX + n * GLYPH_STEP_PX, y: s.y - GLYPH_OFF_PX };
    }
    const c = P(e.c);
    if (!c) return null;
    let r: number, ang = Math.PI / 4;
    if (e.type === 'circle') r = e.r;
    else {
        const s = P(e.s), en = P(e.e);
        if (!s || !en) return null;
        const g = arcGeom(c, s, en);
        r = g.r;
        ang = g.a0 + g.sweep / 2;
    }
    const s = v.toScreen({ x: c.x + r * Math.cos(ang), y: c.y + r * Math.sin(ang) });
    return { x: s.x + GLYPH_OFF_PX + n * GLYPH_STEP_PX, y: s.y - GLYPH_OFF_PX };
}

function pointGlyphPos(d: Drawing, v: View, pid: Id, n: number): Pt | null {
    const p = d.point(pid);
    if (!p) return null;
    const s = v.toScreen(p);
    return { x: s.x + GLYPH_OFF_PX + n * GLYPH_STEP_PX, y: s.y + GLYPH_OFF_PX };
}

// Entities using each point (glyphs on points need a visible owner), kept per drawing
// state: the hover asks for the annotations on every mouse move (SPEC 17).
const ownerCache = new WeakMap<Drawing, { rev: number; owners: Map<Id, Id[]> }>();
function pointOwners(d: Drawing): Map<Id, Id[]> {
    const hit = ownerCache.get(d);
    if (hit && hit.rev === d.changeRev) return hit.owners;
    const owners = new Map<Id, Id[]>();
    for (const e of d.entities()) {
        for (const p of entityPointIds(e)) {
            const l = owners.get(p);
            if (l) l.push(e.id); else owners.set(p, [e.id]);
        }
    }
    ownerCache.set(d, { rev: d.changeRev, owners });
    return owners;
}

// Does `ok` hold for the objects of a constraint? For a point one of the objects that use it
// is enough. The axes do not hide anything.
function onObjects(d: Drawing, owners: ReadonlyMap<Id, Id[]>, c: Readonly<Constraint>, ok: (e: Id) => boolean): boolean {
    const ents = constraintEntityRefs(c).filter((e) => !isReserved(e));
    if (ents.length) return ents.every((e) => ok(d.ownerOf(e)));
    return constraintPointRefs(c).filter((p) => !isReserved(p)).every((p) => (owners.get(p) ?? []).some(ok));
}

// The eyes of the layers for dimensions and for constraint symbols (Phase 19).
function layersShow(d: Drawing): (entity: Id, dim: boolean) => boolean {
    if (![...d.layers.values()].some((l) => l.dims === false || l.cons === false)) return () => true;
    const flags = new Map([...d.layers.values()].map((l) => {
        const all = [l, ...layerAncestors(d, l)];
        return [l.id, { dims: all.every((x) => x.dims !== false), cons: all.every((x) => x.cons !== false) }];
    }));
    return (id, dim) => {
        const f = flags.get(d.entity(id)?.layer ?? 0);
        return !f || (dim ? f.dims : f.cons);
    };
}

// Is the dimension shown by the layers of its objects (PDF export)?
export function layerShowsDim(d: Drawing): (c: Readonly<DimConstraint>) => boolean {
    const shows = layersShow(d), owners = pointOwners(d);
    return (c) => onObjects(d, owners, c, (e) => shows(e, true));
}

export interface AnnotOptions {
    values: ParamValues;
    precision: number;
    visible: (entity: Id) => boolean;
    glyphs: boolean; // Show geometric constraint glyphs
    hidden?: ReadonlySet<Id>; // Inner constraints of closed groups (not shown)
    always?: ReadonlySet<Id>; // Selected ones are shown also when their layer does not show them
}

export function layoutAnnots(d: Drawing, v: View, o: AnnotOptions): Annot[] {
    const out: Annot[] = [];
    const perEntity = new Map<Id, number>();
    const perPoint = new Map<Id, number>();
    const next = (m: Map<Id, number>, id: Id): number => {
        const n = m.get(id) ?? 0;
        m.set(id, n + 1);
        return n;
    };
    if (d.constraintCount === 0) return out;
    const owners = pointOwners(d);
    const shows = layersShow(d);
    const visibleC = (c: Readonly<Constraint>): boolean => {
        const dim = isDim(c), all = o.always?.has(c.id) === true;
        return onObjects(d, owners, c, (e) => o.visible(e) && (all || shows(e, dim)));
    };
    for (const c of d.constraints()) {
        if (o.hidden?.has(c.id) || !visibleC(c)) continue;
        if (isDim(c)) {
            let text: string;
            let pos: Pt;
            try {
                text = dimText(d, c, o.values, o.precision);
                pos = v.toScreen(dimLabelPos(d, c));
            } catch {
                continue;
            }
            out.push({ id: c.id, dim: true, text, c: pos, w: text.length * DIM_CHAR_PX + 8, h: DIM_H });
            continue;
        }
        if (!o.glyphs) continue;
        const text = GLYPH_TEXT[c.type] ?? '?';
        const ents = constraintEntityRefs(c);
        const w = text.length * GLYPH_CHAR_PX + 6;
        // Glyph on each referenced entity (both lines of a parallel, ...), else on points.
        const targets: Pt[] = [];
        if (c.type === 'on' || c.type === 'mid') {
            const p = pointGlyphPos(d, v, constraintPointRefs(c)[0] ?? 0, next(perPoint, constraintPointRefs(c)[0] ?? 0));
            if (p) targets.push(p);
        } else if (ents.length) {
            for (const e of ents) {
                if (isReserved(e)) continue;
                const p = glyphPos(d, v, e, next(perEntity, e));
                if (p) targets.push(p);
            }
        } else {
            const pid = constraintPointRefs(c)[c.type === 'symp' ? 2 : 0] ?? 0;
            const p = pointGlyphPos(d, v, pid, next(perPoint, pid));
            if (p) targets.push(p);
        }
        for (const p of targets) out.push({ id: c.id, dim: false, text, c: p, w, h: GLYPH_H });
    }
    return out;
}

// Annotation under a screen point (dimension labels win over glyphs).
export function annotAt(list: readonly Annot[], s: Pt): Annot | null {
    let best: Annot | null = null;
    for (const a of list) {
        if (Math.abs(s.x - a.c.x) <= a.w / 2 + 1 && Math.abs(s.y - a.c.y) <= a.h / 2 + 1) {
            if (!best || (a.dim && !best.dim)) best = a;
        }
    }
    return best;
}
