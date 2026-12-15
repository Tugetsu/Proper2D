// Drawing of dimensions (extension lines, dimension lines, arrows, labels) and of
// constraint glyphs, laid out by annot.ts.

import type { Editor } from '../app/editor';
import { curveRadius, dimAnchor, isDim, type DimConstraint } from '../core/constraints';
import type { Drawing } from '../core/drawing';
import { projectOnLine } from '../core/geom';
import type { Id, Pt } from '../core/types';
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

// Geometry of one dimension (label drawn separately), in screen units of the view.
export function drawDimGeometry(ctx: DimPen, d: Drawing, v: Pick<View, 'toScreen'>, c: Readonly<DimConstraint>): void {
    const S = (p: Pt): Pt => v.toScreen(p);
    const lab = dimLabelPos(d, c);
    const sl = S(lab);
    switch (c.type) {
        case 'dist': {
            const a = pt(d, c.a), b = pt(d, c.b);
            const L = Math.hypot(b.x - a.x, b.y - a.y) || 1;
            const nx = -(b.y - a.y) / L, ny = (b.x - a.x) / L;
            const o = (lab.x - (a.x + b.x) / 2) * nx + (lab.y - (a.y + b.y) / 2) * ny;
            const d1 = { x: a.x + nx * o, y: a.y + ny * o }, d2 = { x: b.x + nx * o, y: b.y + ny * o };
            seg(ctx, S(a), S(d1));
            seg(ctx, S(b), S(d2));
            dimLine(ctx, S(d1), S(d2));
            return;
        }
        case 'hdist':
        case 'vdist': {
            const a = pt(d, c.a), b = pt(d, c.b);
            const d1 = c.type === 'hdist' ? { x: a.x, y: lab.y } : { x: lab.x, y: a.y };
            const d2 = c.type === 'hdist' ? { x: b.x, y: lab.y } : { x: lab.x, y: b.y };
            seg(ctx, S(a), S(d1));
            seg(ctx, S(b), S(d2));
            dimLine(ctx, S(d1), S(d2));
            return;
        }
        case 'pldist':
        case 'lldist': {
            const [la, lb] = lineEnds(d, c.type === 'pldist' ? c.l : c.l1);
            const p = c.type === 'pldist' ? pt(d, c.p) : lineEnds(d, c.l2)[0];
            const f = projectOnLine(p, la, lb).p;
            dimLine(ctx, S(p), S(f));
            ctx.setLineDash([2, 3]);
            seg(ctx, S({ x: (p.x + f.x) / 2, y: (p.y + f.y) / 2 }), sl);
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
            const i = S(dimAnchor(d, c));
            ctx.setLineDash([2, 3]);
            seg(ctx, i, sl);
            ctx.setLineDash([]);
            ctx.beginPath();
            ctx.arc(i.x, i.y, 3, 0, 2 * Math.PI);
            ctx.fill();
            return;
        }
    }
}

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
