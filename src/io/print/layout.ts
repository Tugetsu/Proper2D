// Print layout (Phase 17, owner 2026-12-20): paper, scale, the drawing's place on the paper and,
// when the drawing is bigger than one sheet, the sheets it is printed on (as BigPrint does: the
// sheets overlap, and the overlap carries alignment marks). No DOM.
//
// Poster space: paper mm, X right, Y up; (0, 0) is the lower left corner of the printable area of
// the lower left sheet. The drawing point p lies at offset + scale * p.

import type { Box } from '../../core/geom';
import type { Pt } from '../../core/types';
import { PAGE_SIZES } from '../pdf/writer';

export type ColorMode = 'color' | 'gray' | 'black';

export interface PrintSetup {
    page: string; // A name of PAGE_SIZES
    landscape: boolean;
    scale: number; // Paper mm per drawing mm
    offset: Pt; // Poster mm of the drawing's origin
    margin: number; // mm on every side of a sheet that is not printed on
    overlap: number; // mm that neighbour sheets share
    marks: boolean; // Alignment marks, cut lines and sheet names (several sheets)
    color: ColorMode;
    dims: boolean; // Print the dimensions
}

export interface Sheet {
    col: number; // From the left
    row: number; // From the bottom
    name: string; // Row letter from the top, column number from the left: A1 is the top left sheet
    x0: number; // Poster mm of the lower left corner of its printable area
    y0: number;
}

export interface PrintLayout {
    paper: [number, number]; // Sheet width and height, mm, as turned
    area: [number, number]; // Printable width and height of a sheet
    step: [number, number]; // Poster mm from one sheet to the next (area minus overlap)
    cols: number;
    rows: number;
    sheets: Sheet[]; // In reading order: top row first, left to right
    cut: boolean; // The drawing reaches outside the sheets (left of or below the first one)
}

// The narrowest printable area and the widest overlap that still leave room to go on.
const MIN_AREA = 20, MIN_STEP = 10;

export function defaultSetup(): PrintSetup {
    return { page: 'A4', landscape: false, scale: 1, offset: { x: 0, y: 0 }, margin: 10, overlap: 15, marks: true,
        color: 'color', dims: false };
}

export function paperSize(s: Readonly<PrintSetup>): [number, number] {
    const [a, b] = PAGE_SIZES[s.page] ?? PAGE_SIZES['A4'] ?? [210, 297];
    return s.landscape ? [Math.max(a, b), Math.min(a, b)] : [Math.min(a, b), Math.max(a, b)];
}

// Margin, overlap and the printable area, kept in a usable range.
function measures(s: Readonly<PrintSetup>): { paper: [number, number]; area: [number, number]; step: [number, number]; ov: number } {
    const paper = paperSize(s);
    const m = Math.min(Math.max(0, s.margin), (Math.min(...paper) - MIN_AREA) / 2);
    const area: [number, number] = [paper[0] - 2 * m, paper[1] - 2 * m];
    const ov = Math.min(Math.max(0, s.overlap), Math.min(...area) - MIN_STEP);
    return { paper, area, step: [area[0] - ov, area[1] - ov], ov };
}

export function marginOf(s: Readonly<PrintSetup>): number {
    const m = measures(s);
    return (m.paper[0] - m.area[0]) / 2;
}

export function overlapOf(s: Readonly<PrintSetup>): number { return measures(s).ov; }

// Sheets needed for a length on paper (at least one).
const count = (len: number, area: number, step: number): number => Math.max(1, Math.ceil((len - area) / step - 1e-9) + 1);

// Row letters: A ... Z, AA, AB ...
export function rowName(i: number): string {
    let s = '';
    for (let n = i + 1; n > 0; n = Math.floor((n - 1) / 26)) s = String.fromCharCode(65 + ((n - 1) % 26)) + s;
    return s;
}

// The sheets that cover the drawing's box (null box: one sheet).
export function printLayout(s: Readonly<PrintSetup>, box: Box | null): PrintLayout {
    const { paper, area, step } = measures(s);
    let cols = 1, rows = 1, cut = false;
    if (box) {
        const x1 = s.offset.x + s.scale * box.maxX, y1 = s.offset.y + s.scale * box.maxY;
        cols = count(x1, area[0], step[0]);
        rows = count(y1, area[1], step[1]);
        cut = s.offset.x + s.scale * box.minX < -1e-6 || s.offset.y + s.scale * box.minY < -1e-6;
    }
    const sheets: Sheet[] = [];
    for (let r = rows - 1; r >= 0; r--) {
        for (let c = 0; c < cols; c++) {
            sheets.push({ col: c, row: r, name: rowName(rows - 1 - r) + String(c + 1), x0: c * step[0], y0: r * step[1] });
        }
    }
    return { paper, area, step, cols, rows, sheets, cut };
}

// Size of the sheets' printable areas together (poster mm).
function gridSize(l: Readonly<PrintLayout>): [number, number] {
    return [l.step[0] * (l.cols - 1) + l.area[0], l.step[1] * (l.rows - 1) + l.area[1]];
}

// The drawing in the middle of the sheets it needs at its scale.
export function centered(s: Readonly<PrintSetup>, box: Box | null): PrintSetup {
    if (!box) return { ...s, offset: { x: 0, y: 0 } };
    const w = s.scale * (box.maxX - box.minX), h = s.scale * (box.maxY - box.minY);
    const { area, step } = measures(s);
    const l = { ...printLayout({ ...s, offset: { x: 0, y: 0 } }, null), cols: count(w, area[0], step[0]), rows: count(h, area[1], step[1]) };
    const [gw, gh] = gridSize(l);
    return { ...s, offset: { x: (gw - w) / 2 - s.scale * box.minX, y: (gh - h) / 2 - s.scale * box.minY } };
}

// The scale that fits the drawing on one sheet, centered.
export function fitted(s: Readonly<PrintSetup>, box: Box | null): PrintSetup {
    if (!box) return centered(s, box);
    const { area } = measures(s);
    const bw = box.maxX - box.minX, bh = box.maxY - box.minY;
    const k = Math.min(bw > 0 ? area[0] / bw : Infinity, bh > 0 ? area[1] / bh : Infinity);
    return centered({ ...s, scale: Number.isFinite(k) && k > 0 ? k : 1 }, box);
}

// Scale as text: 1:1, 1:2.5, 2:1.
export function scaleText(k: number): string {
    const r = (v: number): string => String(Math.round(v * 1000) / 1000);
    return k >= 1 ? r(k) + ':1' : '1:' + r(1 / k);
}

// A typed scale: "1:2", "2:1", "0.5" (paper per drawing). Null when it is not one.
export function parseScale(src: string): number | null {
    const t = src.trim();
    const m = /^(\d+(?:\.\d+)?)\s*:\s*(\d+(?:\.\d+)?)$/.exec(t);
    const v = m ? Number(m[1]) / Number(m[2]) : /^\d+(?:\.\d+)?$/.test(t) ? Number(t) : NaN;
    return Number.isFinite(v) && v > 0 ? v : null;
}

export const SCALES: readonly number[] = [10, 5, 2, 1, 1 / 2, 1 / 2.5, 1 / 5, 1 / 10, 1 / 20, 1 / 50, 1 / 100];

// Alignment marks of the overlaps between sheets, in poster mm.
export interface Marks {
    cuts: [Pt, Pt][]; // Cut lines along the middle of each overlap
    crosses: Pt[]; // Alignment crosses on the cut lines
}

// Distance between alignment crosses along a cut line, mm.
const CROSS_STEP = 40;

export function overlapMarks(l: Readonly<PrintLayout>, ov: number): Marks {
    const [gw, gh] = gridSize(l);
    const cuts: [Pt, Pt][] = [], crosses: Pt[] = [];
    const along = (len: number): number[] => {
        const n = Math.max(2, Math.round(len / CROSS_STEP) + 1), out: number[] = [];
        for (let i = 0; i < n; i++) out.push(ov + (len - 2 * ov) * (n === 1 ? 0.5 : i / (n - 1)));
        return out;
    };
    for (let c = 1; c < l.cols; c++) {
        const x = c * l.step[0] + ov / 2;
        cuts.push([{ x, y: 0 }, { x, y: gh }]);
        for (const y of along(gh)) crosses.push({ x, y });
    }
    for (let r = 1; r < l.rows; r++) {
        const y = r * l.step[1] + ov / 2;
        cuts.push([{ x: 0, y }, { x: gw, y }]);
        for (const x of along(gw)) crosses.push({ x, y });
    }
    return { cuts, crosses };
}
