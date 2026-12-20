// Printed pages (Phase 17): one SVG per sheet at true size (width and height in mm), the drawing
// clipped to the printable area, line weights in mm on paper, colors by the color mode, and on
// several sheets the alignment marks and sheet names of the overlaps. No DOM: the app puts the
// pages in the document and opens the print dialog.

import { isDim } from '../../core/constraints';
import type { Drawing } from '../../core/drawing';
import type { ParamValues } from '../../core/expr';
import type { Pt } from '../../core/types';
import { dimLabelPos, dimText, layerShowsDim } from '../../render/annot';
import { drawDimGeometry, type DimPen } from '../../render/annotDraw';
import type { ExportGeom } from '../exportGeom';
import { shapeElement, xmlEscape } from '../svg/writer';
import { marginOf, overlapMarks, overlapOf, printLayout, type ColorMode, type PrintLayout, type PrintSetup, type Sheet } from './layout';

const num = (v: number): string => {
    let s = v.toFixed(5);
    if (s.includes('.')) s = s.replace(/0+$/, '').replace(/\.$/, '');
    return s === '-0' ? '0' : s;
};

// The thinnest printed line, mm (lineweight 0). Width 0 would not be printed at all.
const HAIRLINE = 0.05;
// Marks: color, line width (mm), cross arm and circle radius (mm), label size (mm).
const MARK_COLOR = '#808080', MARK_W = 0.15, CROSS = 4, RING = 1.5, LABEL = 3;
const PT = 25.4 / 72; // mm per pt: dimensions are drawn in pt, as in the PDF export
const DIM_LABEL_PT = 8, CHAR_EM = 0.556;

// A color as the color mode prints it.
export function printColor(hex: string, mode: ColorMode): string {
    if (mode === 'color') return hex;
    if (mode === 'black') return '#000000';
    const v = parseInt(hex.slice(1), 16);
    const y = Math.round(0.299 * ((v >> 16) & 255) + 0.587 * ((v >> 8) & 255) + 0.114 * (v & 255));
    const h = y.toString(16).padStart(2, '0');
    return '#' + h + h + h;
}

// Dimension geometry as SVG path data, in pt with Y down.
class SvgPen implements DimPen {
    private d = '';
    constructor(private readonly out: string[]) {}
    beginPath(): void { this.d = ''; }
    moveTo(x: number, y: number): void { this.d += 'M' + num(x) + ' ' + num(y); }
    lineTo(x: number, y: number): void { this.d += 'L' + num(x) + ' ' + num(y); }
    closePath(): void { this.d += 'Z'; }
    arc(x: number, y: number, r: number): void {
        // Only full dots are drawn (angle dimension anchors).
        this.d += 'M' + num(x + r) + ' ' + num(y) + 'A' + num(r) + ' ' + num(r) + ' 0 1 0 ' + num(x - r) + ' ' + num(y)
            + 'A' + num(r) + ' ' + num(r) + ' 0 1 0 ' + num(x + r) + ' ' + num(y) + 'Z';
    }
    private dash = '';
    stroke(): void {
        if (this.d) this.out.push('<path d="' + this.d + '" fill="none" stroke="#000000" stroke-width="0.5"' + this.dash + '/>');
        this.d = '';
    }
    fill(): void {
        if (this.d) this.out.push('<path d="' + this.d + '" fill="#000000" stroke="none"/>');
        this.d = '';
    }
    setLineDash(d: number[]): void { this.dash = d.length ? ' stroke-dasharray="' + d.map(num).join(' ') + '"' : ''; }
}

export interface PrintDims {
    d: Drawing;
    values: ParamValues;
    precision: number;
}

export interface PrintPages {
    layout: PrintLayout;
    pages: string[]; // SVG documents, one per sheet, in the order of layout.sheets
    css: string; // Page size for the print document
}

// Lines of the overlap marks and sheet names on one sheet (page mm, Y down).
function sheetMarks(l: PrintLayout, sh: Sheet, ov: number, m: number, out: string[]): void {
    const [aw, ah] = l.area;
    const X = (x: number): number => m + x - sh.x0, Y = (y: number): number => m + ah - (y - sh.y0);
    const marks = overlapMarks(l, ov);
    const inside = (p: Pt): boolean => p.x >= sh.x0 - 1e-9 && p.x <= sh.x0 + aw + 1e-9 && p.y >= sh.y0 - 1e-9 && p.y <= sh.y0 + ah + 1e-9;
    const g: string[] = [];
    for (const [a, b] of marks.cuts) {
        g.push('<path d="M' + num(X(a.x)) + ' ' + num(Y(a.y)) + 'L' + num(X(b.x)) + ' ' + num(Y(b.y)) + '" stroke-dasharray="3 2"/>');
    }
    for (const c of marks.crosses) {
        if (!inside(c)) continue;
        const x = X(c.x), y = Y(c.y);
        g.push('<path d="M' + num(x - CROSS) + ' ' + num(y) + 'H' + num(x + CROSS) + 'M' + num(x) + ' ' + num(y - CROSS) + 'V' + num(y + CROSS) + '"/>',
            '<circle cx="' + num(x) + '" cy="' + num(y) + '" r="' + num(RING) + '"/>');
    }
    // This sheet's name in its lower left corner, the neighbours' names at its edges
    const byPos = new Map(l.sheets.map((s) => [s.col + ',' + s.row, s.name]));
    const txt: string[] = [];
    const text = (x: number, y: number, s: string, anchor: 'start' | 'middle' | 'end', turn = 0): void => {
        txt.push('<text x="' + num(x) + '" y="' + num(y) + '" text-anchor="' + anchor + '"'
            + (turn ? ' transform="rotate(' + turn + ' ' + num(x) + ' ' + num(y) + ')"' : '') + '>' + xmlEscape(s) + '</text>');
    };
    text(m + ov + 2, m + ah - ov - 2, sh.name + ' (' + String(l.sheets.indexOf(sh) + 1) + ' / ' + String(l.sheets.length) + ')', 'start');
    const near = (dc: number, dr: number): string | undefined => byPos.get(String(sh.col + dc) + ',' + String(sh.row + dr));
    const right = near(1, 0), left = near(-1, 0), up = near(0, 1), down = near(0, -1);
    if (right) text(m + aw - ov - 2, m + ah / 2, right + ' >', 'middle', 90);
    if (left) text(m + ov + 2, m + ah / 2, '< ' + left, 'middle', -90);
    if (up) text(m + aw / 2, m + ov + LABEL + 2, '^ ' + up, 'middle');
    if (down) text(m + aw / 2, m + ah - ov - 2, 'v ' + down, 'middle');
    out.push('<g fill="none" stroke="' + MARK_COLOR + '" stroke-width="' + num(MARK_W) + '">' + g.join('') + '</g>',
        '<g fill="' + MARK_COLOR + '" font-family="Arial, Helvetica, sans-serif" font-size="' + num(LABEL) + '">' + txt.join('') + '</g>');
}

export function printPages(g: ExportGeom, s: Readonly<PrintSetup>, dims: PrintDims | null = null): PrintPages {
    const l = printLayout(s, g.box);
    const [PW, PH] = l.paper, [aw, ah] = l.area;
    const m = marginOf(s), ov = overlapOf(s), k = s.scale;
    const pages = l.sheets.map((sh, i) => {
        const out: string[] = [];
        out.push('<svg xmlns="http://www.w3.org/2000/svg" version="1.1" width="' + num(PW) + 'mm" height="' + num(PH) + 'mm" viewBox="0 0 '
            + num(PW) + ' ' + num(PH) + '">');
        const clip = 'p' + String(i);
        out.push('<defs><clipPath id="' + clip + '"><rect x="' + num(m) + '" y="' + num(m) + '" width="' + num(aw) + '" height="'
            + num(ah) + '"/></clipPath></defs>');
        out.push('<g clip-path="url(#' + clip + ')">');
        // Drawing mm (shape elements have Y turned already) to page mm
        const tx = m - sh.x0 + s.offset.x, ty = m + ah + sh.y0 - s.offset.y;
        out.push('<g transform="matrix(' + [k, 0, 0, k, tx, ty].map(num).join(' ') + ')" fill="none" stroke-linecap="round" '
            + 'stroke-linejoin="round">');
        for (const it of g.items) {
            const el = shapeElement(it.shape);
            if (!el) continue;
            out.push(el + ' stroke="' + printColor(it.color, s.color) + '" stroke-width="' + num(Math.max(it.width, HAIRLINE) / k) + '"/>');
        }
        out.push('</g>');
        if (dims) {
            // Page pt, Y down
            const view = { toScreen: (p: Pt): Pt => ({ x: (tx + k * p.x) / PT, y: (ty - k * p.y) / PT }) };
            const parts: string[] = [], labels: string[] = [];
            const pen = new SvgPen(parts), shown = layerShowsDim(dims.d);
            for (const c of dims.d.constraints()) {
                if (!isDim(c) || c.disabled || !shown(c)) continue;
                try {
                    drawDimGeometry(pen, dims.d, view, c);
                } catch {
                    continue; // A dimension of geometry that is not there
                }
                const t = dimText(dims.d, c, dims.values, dims.precision), lp = view.toScreen(dimLabelPos(dims.d, c));
                const w = t.length * CHAR_EM * DIM_LABEL_PT;
                labels.push('<rect x="' + num(lp.x - w / 2 - 1.5) + '" y="' + num(lp.y - DIM_LABEL_PT * 0.65 - 1) + '" width="' + num(w + 3)
                    + '" height="' + num(DIM_LABEL_PT + 2) + '" fill="#ffffff"/>', '<text x="' + num(lp.x) + '" y="' + num(lp.y + DIM_LABEL_PT * 0.35)
                    + '" text-anchor="middle">' + xmlEscape(t) + '</text>');
            }
            out.push('<g transform="scale(' + num(PT) + ')" font-family="Arial, Helvetica, sans-serif" font-size="' + DIM_LABEL_PT + '">'
                + parts.join('') + labels.join('') + '</g>');
        }
        out.push('</g>');
        if (s.marks && l.sheets.length > 1) sheetMarks(l, sh, ov, m, out);
        out.push('</svg>');
        return out.join('\n');
    });
    const css = '@page { size: ' + num(PW) + 'mm ' + num(PH) + 'mm; margin: 0; }';
    return { layout: l, pages, css };
}
