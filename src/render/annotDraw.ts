// Drawing of dimensions (extension lines, dimension lines, arrows, labels) and of
// constraint glyphs, laid out by annot.ts.

import type { Editor } from '../app/editor';
import { curveRadius, dimAnchor, edgeSpan, isDim, type DimConstraint } from '../core/constraints';
import type { Drawing } from '../core/drawing';
import { projectOnLine } from '../core/geom';
import { isAxis, type Id, type Pt } from '../core/types';
import { ANNOT_FONT, DIM_FONT, dimLabelPos, type Annot } from './annot';
import type { View } from './view';

export const ANNOT_COLORS = {
    dim: '#7cc4ff',
    reference: '#9aa4b0',
    glyph: '#8fd18f',
    glyphBg: 'rgba(20,32,20,0.9)',
    labelBg: 'rgba(0,0,0,0.75)',
    selected: '#ffb000',
    hover: '#ffffff',
    bad: '#ff4b4b',
    redundant: '#ffa040',
} as const;

const DISABLED_ALPHA = 0.35; // Disabled constraints are drawn faint

// The part of a 2D canvas context dimension geometry uses (also met by the PDF writer's pen).
export interface DimPen {
    beginPath(): void;
    moveTo(x: number, y: number): void;
    lineTo(x: number, y: number): void;
    closePath(): void;
    arc(x: number, y: number, r: number, a0: number, a1: number): void;
    stroke(): void;
    fill(): void;
    setLineDash(d: number[]): void;
}

function arrow(ctx: DimPen, x: number, y: number, dx: number, dy: number): void {
    const L = 8, W = 3;
    ctx.beginPath();
    ctx.moveTo(x, y);
    ctx.lineTo(x - dx * L - dy * W, y - dy * L + dx * W);
    ctx.lineTo(x - dx * L + dy * W, y - dy * L - dx * W);
    ctx.closePath();
    ctx.fill();
}

function dimLine(ctx: DimPen, a: Pt, b: Pt): void {
    const L = Math.hypot(b.x - a.x, b.y - a.y) || 1;
    const ux = (b.x - a.x) / L, uy = (b.y - a.y) / L;
    ctx.beginPath();
    ctx.moveTo(a.x, a.y);
    ctx.lineTo(b.x, b.y);
    ctx.stroke();
    arrow(ctx, a.x, a.y, -ux, -uy);
    arrow(ctx, b.x, b.y, ux, uy);
}

function seg(ctx: DimPen, a: Pt, b: Pt): void {
    ctx.beginPath();
    ctx.moveTo(a.x, a.y);
    ctx.lineTo(b.x, b.y);
    ctx.stroke();
}

function pt(d: Drawing, id: Id): Pt {
    const p = d.point(id);
    if (!p) throw new Error('No point ' + id);
    return p;
}

function lineEnds(d: Drawing, id: Id): [Pt, Pt] {
    const e = d.geo(id);
    if (e?.type !== 'line') throw new Error('No line ' + id);
    return [pt(d, e.p1), pt(d, e.p2)];
}

// Dimension along the line from a to b, beside it at the label.
function aligned(ctx: DimPen, S: (p: Pt) => Pt, a: Pt, b: Pt, lab: Pt): void {
    const L = Math.hypot(b.x - a.x, b.y - a.y) || 1;
    const nx = -(b.y - a.y) / L, ny = (b.x - a.x) / L;
    const o = (lab.x - (a.x + b.x) / 2) * nx + (lab.y - (a.y + b.y) / 2) * ny;
    const d1 = { x: a.x + nx * o, y: a.y + ny * o }, d2 = { x: b.x + nx * o, y: b.y + ny * o };
    seg(ctx, S(a), S(d1));
    seg(ctx, S(b), S(d2));
    dimLine(ctx, S(d1), S(d2));
}

// Horizontal or vertical dimension from a to b with its line at the label.
function straight(ctx: DimPen, S: (p: Pt) => Pt, a: Pt, b: Pt, lab: Pt, type: 'hdist' | 'vdist'): void {
    const at = (p: Pt): Pt => (type === 'hdist' ? { x: p.x, y: lab.y } : { x: lab.x, y: p.y });
    seg(ctx, S(a), S(at(a)));
    seg(ctx, S(b), S(at(b)));
    dimLine(ctx, S(at(a)), S(at(b)));
}

// Geometry of one dimension (label drawn separately), in screen units of the view.
export function drawDimGeometry(ctx: DimPen, d: Drawing, v: Pick<View, 'toScreen'>, c: Readonly<DimConstraint>): void {
    const S = (p: Pt): Pt => v.toScreen(p);
    const lab = dimLabelPos(d, c);
    const sl = S(lab);
    switch (c.type) {
        case 'pcdist':
        case 'ccdist': {
            const s = edgeSpan(d, c);
            if (c.dir === 'near') aligned(ctx, S, s.a, s.b, lab);
            else straight(ctx, S, s.a, s.b, lab, c.dir === 'hor' ? 'hdist' : 'vdist');
            return;
        }
        case 'dist': aligned(ctx, S, pt(d, c.a), pt(d, c.b), lab); return;
        case 'hdist':
        case 'vdist': {
            straight(ctx, S, pt(d, c.a), pt(d, c.b), lab, c.type);
            return;
        }
        case 'lcdist':
        case 'pldist':
        case 'lldist': {
            // The dimension line goes through the label, so it can be dragged along the
            // measured line; dashed lines go from its arrows to objects that do not reach
            // that far.
            const l1 = c.type === 'lldist' ? c.l1 : c.l;
            const [la, lb] = lineEnds(d, l1);
            const other = c.type === 'pldist' ? [pt(d, c.p)] : c.type === 'lcdist' ? [edgeSpan(d, c).b] : lineEnds(d, c.l2);
            const p = other[0] as Pt, f = projectOnLine(p, la, lb).p;
            const L = Math.hypot(lb.x - la.x, lb.y - la.y) || 1, u = { x: (lb.x - la.x) / L, y: (lb.y - la.y) / L };
            const s = (lab.x - f.x) * u.x + (lab.y - f.y) * u.y;
            const q = { x: p.x + u.x * s, y: p.y + u.y * s }, g = { x: f.x + u.x * s, y: f.y + u.y * s };
            dimLine(ctx, S(q), S(g));
            // A label moved past an arrow: the line goes on to it.
            const mid = { x: (q.x + g.x) / 2, y: (q.y + g.y) / 2 };
            if (Math.hypot(lab.x - mid.x, lab.y - mid.y) > Math.hypot(q.x - g.x, q.y - g.y) / 2) {
                seg(ctx, S(Math.hypot(lab.x - q.x, lab.y - q.y) < Math.hypot(lab.x - g.x, lab.y - g.y) ? q : g), sl);
            }
            ctx.setLineDash([2, 3]);
            if (!isAxis(l1)) reach(ctx, S, g, u, [la, lb]);
            reach(ctx, S, q, u, other);
            ctx.setLineDash([]);
            return;
        }
        case 'rad':
        case 'dia': {
            const e = d.geo(c.e);
            if (!e || (e.type !== 'circle' && e.type !== 'arc')) return;
            const ctr = pt(d, e.c);
            const r = curveRadius(d, c.e);
            let dx = lab.x - ctr.x, dy = lab.y - ctr.y;
            const L = Math.hypot(dx, dy);
            if (L < 1e-12) {
                dx = Math.SQRT1_2;
                dy = Math.SQRT1_2;
            } else {
                dx /= L;
                dy /= L;
            }
            const edge = S({ x: ctr.x + dx * r, y: ctr.y + dy * r });
            const from = c.type === 'dia' ? S({ x: ctr.x - dx * r, y: ctr.y - dy * r }) : S(ctr);
            seg(ctx, from, edge);
            seg(ctx, edge, sl);
            const sL = Math.hypot(edge.x - from.x, edge.y - from.y) || 1;
            arrow(ctx, edge.x, edge.y, (edge.x - from.x) / sL, (edge.y - from.y) / sL);
            if (c.type === 'dia') arrow(ctx, from.x, from.y, -(edge.x - from.x) / sL, -(edge.y - from.y) / sL);
            return;
        }
        case 'minr': {
            const e = d.geo(c.e);
            if (e?.type !== 'ellipse' && e?.type !== 'ellipseArc') return;
            // Along the minor axis, on the side of the label.
            const o = pt(d, e.c), m = pt(d, e.m), n = { x: -(m.y - o.y) * e.ratio, y: (m.x - o.x) * e.ratio };
            const k = (lab.x - o.x) * n.x + (lab.y - o.y) * n.y < 0 ? -1 : 1, i = S(o), t = S({ x: o.x + k * n.x, y: o.y + k * n.y });
            const L = Math.hypot(t.x - i.x, t.y - i.y) || 1;
            seg(ctx, i, t);
            seg(ctx, t, sl);
            arrow(ctx, t.x, t.y, (t.x - i.x) / L, (t.y - i.y) / L);
            return;
        }
        case 'area':
        case 'arclen': {
            // Leader from the shape's middle (area) or the arc's middle to the label.
            const i = S(dimAnchor(d, c));
            ctx.setLineDash([2, 3]);
            seg(ctx, i, sl);
            ctx.setLineDash([]);
            ctx.beginPath();
            ctx.arc(i.x, i.y, 2.5, 0, 2 * Math.PI);
            ctx.fill();
            return;
        }
        case 'angx': {
            // The X axis (dashed) from the line's start and the arc up to the line, through
            // the label.
            const [a, b] = lineEnds(d, c.l);
            const i = S(a), e = S(b), r = Math.max(8, Math.hypot(sl.x - i.x, sl.y - i.y));
            const to = Math.atan2(e.y - i.y, e.x - i.x);
            ctx.setLineDash([2, 3]);
            seg(ctx, i, { x: i.x + r + 12, y: i.y });
            ctx.setLineDash([]);
            ctx.beginPath();
            ctx.arc(i.x, i.y, r, to, 0); // Screen Y is flipped: CCW in the drawing
            ctx.stroke();
            arrow(ctx, i.x + r * Math.cos(to), i.y + r * Math.sin(to), Math.sin(to), -Math.cos(to));
            return;
        }
        case 'ang': {
            angleArc(ctx, d, S, c, lab);
            return;
        }
    }
}

// Dashed line from the arrow at `at` to the object it measures (its points, on a line in
// direction u), when the arrow is beside it.
function reach(ctx: DimPen, S: (p: Pt) => Pt, at: Pt, u: Pt, pts: readonly Pt[]): void {
    const t = (p: Pt): number => (p.x - at.x) * u.x + (p.y - at.y) * u.y;
    const near = pts.reduce((a, b) => (Math.abs(t(b)) < Math.abs(t(a)) ? b : a));
    if (pts.length > 1 && pts.some((p) => t(p) <= 0) && pts.some((p) => t(p) >= 0)) return; // On the object
    seg(ctx, S(near), S(at));
}

// Angle between two lines: an arc with arrows from one to the other through the label, in
// the angle or the one opposite to it (the same value), and dashed lines from lines that do
// not reach the arc. A label outside both: the arc goes on to it.
function angleArc(ctx: DimPen, d: Drawing, S: (p: Pt) => Pt, c: Readonly<DimConstraint & { type: 'ang' }>, lab: Pt): void {
    const A = lineEnds(d, c.l1), B = lineEnds(d, c.l2), x = dimAnchor(d, c);
    const dir = (l: [Pt, Pt]): number => Math.atan2(l[1].y - l[0].y, l[1].x - l[0].x);
    const wrap = (a: number): number => ((a % TAU) + TAU) % TAU;
    const a1 = dir(A), a2 = dir(B), r = Math.hypot(lab.x - x.x, lab.y - x.y);
    const val = wrap(c.sgn * (a2 - a1)); // Turned from l1 to l2, the way of the dimension
    if (r < 1e-12 || Math.min(wrap(a2 - a1), wrap(a1 - a2)) < 1e-9) return;
    // From `lo` counterclockwise by `sw`; the opposite angle when the label is nearer to it.
    const lo0 = c.sgn === 1 ? a1 : a2, sw = val, la = Math.atan2(lab.y - x.y, lab.x - x.x);
    const off = (lo: number): number => Math.abs(Math.atan2(Math.sin(la - lo - sw / 2), Math.cos(la - lo - sw / 2)));
    const lo = off(lo0 + Math.PI) < off(lo0) ? lo0 + Math.PI : lo0;
    const at = (a: number): Pt => ({ x: x.x + r * Math.cos(a), y: x.y + r * Math.sin(a) });
    const sx = S(x), R = Math.hypot(S(at(lo)).x - sx.x, S(at(lo)).y - sx.y);
    const arc = (from: number, to: number): void => { // Counterclockwise in the drawing (screen Y is flipped)
        ctx.beginPath();
        ctx.arc(sx.x, sx.y, R, -to, -from);
        ctx.stroke();
    };
    const t = wrap(la - lo);
    if (t <= sw) arc(lo, lo + sw);
    else if (t - sw < TAU - t) arc(lo, lo + t);
    else arc(lo - (TAU - t), lo + sw);
    const head = (a: number, ccw: boolean): void => {
        const p = S(at(a));
        arrow(ctx, p.x, p.y, ccw ? -Math.sin(a) : Math.sin(a), ccw ? -Math.cos(a) : Math.cos(a));
    };
    head(lo, false);
    head(lo + sw, true);
    ctx.setLineDash([2, 3]);
    for (const [l, id, a] of [[A, c.l1, c.sgn === 1 ? lo : lo + sw], [B, c.l2, c.sgn === 1 ? lo + sw : lo]] as const) {
        if (isAxis(id)) continue;
        const u = { x: Math.cos(a), y: Math.sin(a) }, end = at(a);
        reach(ctx, S, end, u, l.filter((p) => (p.x - x.x) * u.x + (p.y - x.y) * u.y > 1e-9).length ? l : [x]);
    }
    ctx.setLineDash([]);
}

const TAU = 2 * Math.PI;

function labelBox(ctx: CanvasRenderingContext2D, a: Annot, fg: string, bg: string, border: string | null): void {
    const x0 = a.c.x - a.w / 2, y0 = a.c.y - a.h / 2;
    ctx.fillStyle = bg;
    ctx.fillRect(x0, y0, a.w, a.h);
    if (border) {
        ctx.strokeStyle = border;
        ctx.lineWidth = 1;
        ctx.strokeRect(Math.round(x0) + 0.5, Math.round(y0) + 0.5, Math.round(a.w) - 1, Math.round(a.h) - 1);
    }
    ctx.fillStyle = fg;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(a.text, a.c.x, a.c.y + 0.5);
}

// A dimension not added yet, at the cursor (Smart dimension), and the length of the line that
// Measure shows.
export function drawGhost(ctx: CanvasRenderingContext2D, ed: Editor, c: Readonly<DimConstraint>, text: string): void {
    const s = ed.view.toScreen(dimLabelPos(ed.drawing, c));
    ctx.save();
    ctx.lineWidth = 1;
    ctx.setLineDash([]);
    ctx.strokeStyle = ctx.fillStyle = ANNOT_COLORS.dim;
    drawDimGeometry(ctx, ed.drawing, ed.view, c);
    drawTag(ctx, s, text);
    ctx.restore();
}

// A value on the canvas in the look of a dimension label, centered at s (screen).
export function drawTag(ctx: CanvasRenderingContext2D, s: Pt, text: string): void {
    ctx.font = DIM_FONT;
    labelBox(ctx, { id: 0, dim: true, text, c: s, w: ctx.measureText(text).width + 8, h: 17 }, ANNOT_COLORS.dim, ANNOT_COLORS.labelBg, null);
}

export function drawAnnots(ctx: CanvasRenderingContext2D, ed: Editor, annots: readonly Annot[], now: number): void {
    const d = ed.drawing, v = ed.view;
    const flash = ed.solve.flashing(now);
    const a = ed.solve.analysis;
    const color = (id: Id, base: string): string => {
        if (flash.has(id) || a?.conflicting.has(id)) return ANNOT_COLORS.bad;
        if (ed.selectedConstraints.has(id)) return ANNOT_COLORS.selected;
        if (ed.hoverAnnot === id) return ANNOT_COLORS.hover;
        if (a?.redundant.has(id)) return ANNOT_COLORS.redundant;
        return base;
    };
    ctx.save();
    ctx.lineWidth = 1;
    ctx.setLineDash([]);
    const dim = (id: Id): void => { ctx.globalAlpha = d.constraint(id)?.disabled ? DISABLED_ALPHA : 1; };
    // Dimension geometry first, labels on top.
    const drawn = new Set<Id>();
    for (const an of annots) {
        if (!an.dim || drawn.has(an.id)) continue;
        drawn.add(an.id);
        const c = d.constraint(an.id);
        if (!c || !isDim(c)) continue;
        const col = color(c.id, c.driving ? ANNOT_COLORS.dim : ANNOT_COLORS.reference);
        ctx.strokeStyle = col;
        ctx.fillStyle = col;
        dim(c.id);
        try {
            drawDimGeometry(ctx, d, v, c);
        } catch { /* Geometry missing while editing: skip */ }
    }
    for (const an of annots) {
        const c = d.constraint(an.id);
        if (!c) continue;
        dim(c.id);
        if (an.dim) {
            ctx.font = DIM_FONT;
            const col = color(c.id, isDim(c) && c.driving ? ANNOT_COLORS.dim : ANNOT_COLORS.reference);
            labelBox(ctx, an, col, ANNOT_COLORS.labelBg, ed.selectedConstraints.has(c.id) || ed.hoverAnnot === c.id ? col : null);
        } else {
            ctx.font = ANNOT_FONT;
            const col = color(c.id, ANNOT_COLORS.glyph);
            labelBox(ctx, an, col, ANNOT_COLORS.glyphBg, col);
        }
    }
    ctx.restore();
}
