// Print preview on the canvas (Phase 17): the sheets as paper, their printable areas, the drawing
// as it will be printed (colors by the color mode, line weights in mm on paper) and, on several
// sheets, the overlaps with their marks and the sheet names. What lies outside the sheets is shown
// faint: it is not printed.

import { isDim } from '../core/constraints';
import type { Pt } from '../core/types';
import type { PrintPreview } from '../app/printCmds';
import { marginOf, overlapMarks, overlapOf } from '../io/print/layout';
import { printColor } from '../io/print/pages';
import { dimLabelPos, dimText, layerShowsDim } from './annot';
import { drawDimGeometry } from './annotDraw';
import { evalParams } from '../core/params';
import type { Drawing } from '../core/drawing';
import { tracePath } from './renderer';
import type { View } from './view';

export const PREVIEW_COLORS = {
    desk: '#6b6b6b',
    paper: '#ffffff',
    shadow: 'rgba(0, 0, 0, 0.35)',
    area: '#8080ff', // Printable area, as QCAD shows it
    marks: '#808080',
    name: 'rgba(0, 0, 160, 0.18)',
};
const OUTSIDE_ALPHA = 0.25;
const MIN_LINE_PX = 0.6;

export function drawPrintPreview(ctx: CanvasRenderingContext2D, v: View, d: Drawing, p: PrintPreview): void {
    const s = p.setup, l = p.layout(), m = marginOf(s), ov = overlapOf(s);
    const S = (q: Pt): Pt => v.toScreen(p.toDrawing(q)); // Poster mm to screen
    const k = v.scale / s.scale; // Screen px per paper mm
    ctx.fillStyle = PREVIEW_COLORS.desk;
    ctx.fillRect(0, 0, v.width, v.height);
    const rect = (x0: number, y0: number, w: number, h: number): [number, number, number, number] => {
        const a = S({ x: x0, y: y0 + h });
        return [a.x, a.y, w * k, h * k];
    };
    // Paper, back to front so that the overlaps show the sheet edges
    for (const sh of l.sheets) {
        const r = rect(sh.x0 - m, sh.y0 - m, l.paper[0], l.paper[1]);
        ctx.fillStyle = PREVIEW_COLORS.shadow;
        ctx.fillRect(r[0] + 4, r[1] + 4, r[2], r[3]);
    }
    for (const sh of l.sheets) {
        const r = rect(sh.x0 - m, sh.y0 - m, l.paper[0], l.paper[1]);
        ctx.fillStyle = PREVIEW_COLORS.paper;
        ctx.fillRect(...r);
        ctx.strokeStyle = PREVIEW_COLORS.marks;
        ctx.lineWidth = 1;
        ctx.strokeRect(...r);
    }
    // The drawing: faint everywhere, in full inside the printable areas
    const draw = (): void => {
        for (const it of p.geom.items) {
            ctx.strokeStyle = printColor(it.color, s.color);
            ctx.lineWidth = Math.max(MIN_LINE_PX, Math.max(it.width, 0.05) * k);
            ctx.beginPath();
            tracePath(ctx, v, it.shape);
            ctx.stroke();
        }
    };
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    ctx.globalAlpha = OUTSIDE_ALPHA;
    draw();
    ctx.globalAlpha = 1;
    ctx.save();
    ctx.beginPath();
    for (const sh of l.sheets) ctx.rect(...rect(sh.x0, sh.y0, l.area[0], l.area[1]));
    ctx.clip();
    draw();
    if (s.dims) drawDims(ctx, v, d);
    ctx.restore();
    // Printable areas, overlap marks, sheet names
    ctx.strokeStyle = PREVIEW_COLORS.area;
    ctx.lineWidth = 1;
    for (const sh of l.sheets) ctx.strokeRect(...rect(sh.x0, sh.y0, l.area[0], l.area[1]));
    if (l.sheets.length > 1) {
        if (s.marks) {
            const mk = overlapMarks(l, ov);
            ctx.strokeStyle = PREVIEW_COLORS.marks;
            ctx.setLineDash([6, 4]);
            ctx.beginPath();
            for (const [a, b] of mk.cuts) {
                const A = S(a), B = S(b);
                ctx.moveTo(A.x, A.y);
                ctx.lineTo(B.x, B.y);
            }
            ctx.stroke();
            ctx.setLineDash([]);
            ctx.beginPath();
            for (const c of mk.crosses) {
                const C = S(c), r = 4 * k;
                ctx.moveTo(C.x - r, C.y);
                ctx.lineTo(C.x + r, C.y);
                ctx.moveTo(C.x, C.y - r);
                ctx.lineTo(C.x, C.y + r);
            }
            ctx.stroke();
        }
        ctx.fillStyle = PREVIEW_COLORS.name;
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.font = 'bold ' + String(Math.round(Math.min(l.area[0], l.area[1]) * k * 0.3)) + 'px sans-serif';
        for (const sh of l.sheets) {
            const c = S({ x: sh.x0 + l.area[0] / 2, y: sh.y0 + l.area[1] / 2 });
            ctx.fillText(sh.name, c.x, c.y);
        }
    }
}

function drawDims(ctx: CanvasRenderingContext2D, v: View, d: Drawing): void {
    const values = evalParams(d.params).values, shown = layerShowsDim(d);
    ctx.strokeStyle = '#000000';
    ctx.fillStyle = '#000000';
    ctx.lineWidth = 1;
    ctx.font = '12px sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    for (const c of d.constraints()) {
        if (!isDim(c) || c.disabled || !shown(c)) continue;
        try {
            drawDimGeometry(ctx, d, v, c);
        } catch {
            continue;
        }
        const lp = v.toScreen(dimLabelPos(d, c)), t = dimText(d, c, values, d.settings.precision);
        const w = ctx.measureText(t).width;
        ctx.fillStyle = '#ffffff';
        ctx.fillRect(lp.x - w / 2 - 2, lp.y - 8, w + 4, 16);
        ctx.fillStyle = '#000000';
        ctx.fillText(t, lp.x, lp.y);
    }
}
