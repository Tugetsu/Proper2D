// PDF export (SPEC 14): one vector page, scale 1:1 or fit to page, page size and
// orientation, margins, line weights from layers / entities (true mm on paper at any
// scale), optional dimensions (geometry and value labels in Helvetica). Arcs and
// ellipses become cubic Beziers (PDF has no arcs). The drawing is clipped to the area
// inside the margins. Optional images (Phase 10): image XObjects prepared by the app
// (pixels compressed, or JPEG bytes as they are) drawn under the vector geometry. Own
// writer, no dependency. No DOM.

import { isDim } from '../../core/constraints';
import { ellToCubics } from '../../core/curve';
import type { Drawing } from '../../core/drawing';
import type { ParamValues } from '../../core/expr';
import type { Shape } from '../../core/geom';
import type { Pt } from '../../core/types';
import { dimText, dimLabelPos, layerShowsDim } from '../../render/annot';
import { drawDimGeometry, type DimPen } from '../../render/annotDraw';
import type { ExportGeom } from '../exportGeom';

export const PAGE_SIZES: Readonly<Record<string, [number, number]>> = {
    A4: [210, 297], A3: [297, 420], A2: [420, 594], A1: [594, 841], A0: [841, 1189], A5: [148, 210],
    Letter: [215.9, 279.4], Legal: [215.9, 355.6], Tabloid: [279.4, 431.8],
};

export interface PdfOptions {
    page?: string | [number, number]; // A name of PAGE_SIZES or width and height in mm (portrait); default A4
    orientation?: 'portrait' | 'landscape' | 'auto'; // auto: the one the drawing fits best
    margin?: number; // mm, default 10
    fit?: boolean; // Fit to the page (default); false: 1:1
    dims?: { d: Drawing; values: ParamValues; precision: number } | null; // Draw the dimensions of d
    title?: string;
    images?: PdfImage[]; // Drawn first, in this order
}

// An image ready for the PDF: 8-bit RGB pixels (FlateDecode: zlib-compressed; DCTDecode:
// JPEG bytes), an optional 8-bit alpha mask (zlib-compressed), and its frame in drawing
// mm (lower left corner o, edge vectors ax and ay).
export interface PdfImage {
    w: number;
    h: number;
    filter: 'FlateDecode' | 'DCTDecode';
    data: Uint8Array;
    alpha: Uint8Array | null;
    o: Pt;
    ax: Pt;
    ay: Pt;
}

export interface PdfResult {
    bytes: Uint8Array;
    scale: number; // Paper mm per drawing mm
    fits: boolean; // At 1:1, everything is inside the margins
    page: [number, number]; // mm, as used (after orientation)
    dims: number;
}

const PT = 72 / 25.4; // pt per mm
const STEP = Math.PI / 4; // Arcs as cubics of at most 45 degrees (error 4e-6 of the radius)

const num = (v: number, dp = 4): string => {
    let s = v.toFixed(dp);
    if (s.includes('.')) s = s.replace(/0+$/, '').replace(/\.$/, '');
    return s === '-0' ? '0' : s;
};

function rgb(hex: string): string {
    const v = parseInt(hex.slice(1), 16);
    return [(v >> 16) & 255, (v >> 8) & 255, v & 255].map((c) => num(c / 255)).join(' ');
}

// WinAnsi string literal (characters outside are written as ?).
function pdfString(s: string): string {
    let out = '(';
    for (const ch of s) {
        const c = ch.codePointAt(0) ?? 63;
        if (ch === '(' || ch === ')' || ch === '\\') out += '\\' + ch;
        else if (c >= 32 && c < 127) out += ch;
        else if (c >= 160 && c <= 255) out += '\\' + c.toString(8);
        else out += '?';
    }
    return out + ')';
}

// Path operators of a shape (user space = drawing mm).
function shapeOps(s: Shape, out: string[]): void {
    const P = (p: Pt): string => num(p.x) + ' ' + num(p.y);
    const cubics = (c: { p1: Pt; p2: Pt; p3: Pt }[]): void => {
        for (const q of c) out.push(P(q.p1) + ' ' + P(q.p2) + ' ' + P(q.p3) + ' c');
    };
    const circ = (c: Pt, r: number, a0: number, sweep: number, move: boolean): void => {
        const cs = ellToCubics({ k: 'ell', c, a: r, b: r, rot: 0, t0: 0, sweep: 2 * Math.PI }, a0, sweep, STEP);
        if (move && cs[0]) out.push(P(cs[0].p0) + ' m');
        cubics(cs);
    };
    switch (s.k) {
        case 'point': return;
        case 'seg': out.push(P(s.a) + ' m', P(s.b) + ' l'); return;
        case 'circle': circ(s.c, s.r, 0, 2 * Math.PI, true); out.push('h'); return;
        case 'arc': circ(s.c, s.r, s.a0, s.sweep, true); return;
        case 'ell': {
            const cs = ellToCubics(s, s.t0, s.sweep, STEP);
            if (cs[0]) out.push(P(cs[0].p0) + ' m');
            cubics(cs);
            if (s.sweep >= 2 * Math.PI - 1e-12) out.push('h');
            return;
        }
        case 'cubic': out.push(P(s.p0) + ' m'); cubics([s]); return;
        case 'path': {
            let first = true;
            for (const p of s.parts) {
                if (p.k === 'seg') {
                    if (first) out.push(P(p.a) + ' m');
                    out.push(P(p.b) + ' l');
                } else if (p.k === 'cubic') {
                    if (first) out.push(P(p.p0) + ' m');
                    cubics([p]);
                } else {
                    const a = p.rev ? p.a0 + p.sweep : p.a0;
                    circ(p.c, p.r, a, p.rev ? -p.sweep : p.sweep, first);
                }
                first = false;
            }
            if (s.closed) out.push('h');
        }
    }
}

// Pen of dimension geometry in page pt (Y down from the page top, as the View gives).
class PdfPen implements DimPen {
    constructor(private out: string[], private H: number) {}
    private y(v: number): number { return this.H - v; }
    beginPath(): void { /* Paths start with moveTo */ }
    moveTo(x: number, y: number): void { this.out.push(num(x) + ' ' + num(this.y(y)) + ' m'); }
    lineTo(x: number, y: number): void { this.out.push(num(x) + ' ' + num(this.y(y)) + ' l'); }
    closePath(): void { this.out.push('h'); }
    arc(x: number, y: number, r: number): void {
        // Only full dots are drawn (angle dimension anchors).
        const cs = ellToCubics({ k: 'ell', c: { x, y: this.y(y) }, a: r, b: r, rot: 0, t0: 0, sweep: 2 * Math.PI }, 0, 2 * Math.PI);
        if (cs[0]) this.out.push(num(cs[0].p0.x) + ' ' + num(cs[0].p0.y) + ' m');
        for (const q of cs) this.out.push([q.p1, q.p2, q.p3].map((p) => num(p.x) + ' ' + num(p.y)).join(' ') + ' c');
    }
    stroke(): void { this.out.push('S'); }
    fill(): void { this.out.push('f'); }
    setLineDash(d: number[]): void { this.out.push('[' + d.map(num).join(' ') + '] 0 d'); }
}

// Helvetica widths are about 0.55 em on average for digits and signs.
const LABEL_PT = 8, CHAR_EM = 0.556;

export function writePdf(g: ExportGeom, o: PdfOptions = {}): PdfResult {
    const base = typeof o.page === 'string' ? PAGE_SIZES[o.page] ?? PAGE_SIZES['A4'] : o.page ?? PAGE_SIZES['A4'];
    const [pw0, ph0] = base ?? [210, 297];
    const b = g.box ?? { minX: 0, minY: 0, maxX: 0, maxY: 0 };
    const bw = b.maxX - b.minX, bh = b.maxY - b.minY;
    let land = o.orientation === 'landscape';
    if (o.orientation === 'auto' || o.orientation === undefined) land = bw > bh;
    const [PW, PH] = land ? [Math.max(pw0, ph0), Math.min(pw0, ph0)] : [Math.min(pw0, ph0), Math.max(pw0, ph0)];
    const m = Math.max(0, o.margin ?? 10);
    const aw = Math.max(1, PW - 2 * m), ah = Math.max(1, PH - 2 * m);
    const fit = o.fit ?? true;
    const s = fit ? (bw > 0 || bh > 0 ? Math.min(bw > 0 ? aw / bw : Infinity, bh > 0 ? ah / bh : Infinity) : 1) : 1;
    // Center the drawing in the area inside the margins (page mm).
    const ox = m + aw / 2 - s * (b.minX + bw / 2), oy = m + ah / 2 - s * (b.minY + bh / 2);
    const fits = fit || (bw <= aw + 1e-9 && bh <= ah + 1e-9);
    const k = PT * s; // pt per drawing mm
    const ops: string[] = [];
    // Clip to the area inside the margins.
    ops.push('q', num(m * PT) + ' ' + num(m * PT) + ' ' + num(aw * PT) + ' ' + num(ah * PT) + ' re W n');
    ops.push('1 J 1 j'); // Round caps and joins
    ops.push('q ' + num(k, 9) + ' 0 0 ' + num(k, 9) + ' ' + num(ox * PT, 6) + ' ' + num(oy * PT, 6) + ' cm');
    // Images: the unit square of image space onto the frame.
    (o.images ?? []).forEach((im, i) => {
        ops.push('q ' + [im.ax.x, im.ax.y, im.ay.x, im.ay.y, im.o.x, im.o.y].map((v) => num(v, 9)).join(' ') + ' cm /Im' + (i + 1)
            + ' Do Q');
    });
    let color = '', width = -1;
    for (const it of g.items) {
        if (it.color !== color) {
            color = it.color;
            ops.push(rgb(color) + ' RG');
        }
        const w = it.width / s; // Lineweight in mm on paper
        if (w !== width) {
            width = w;
            ops.push(num(w, 6) + ' w');
        }
        const n = ops.length;
        shapeOps(it.shape, ops);
        if (ops.length > n) ops.push('S');
    }
    ops.push('Q');
    let dims = 0;
    if (o.dims) {
        const d = o.dims.d;
        const H = PH * PT;
        // View in page pt, Y down: world mm -> pt.
        const view = { toScreen: (p: Pt): Pt => ({ x: (ox + s * p.x) * PT, y: H - (oy + s * p.y) * PT }) };
        const pen = new PdfPen(ops, H);
        ops.push('0 0 0 RG 0 0 0 rg 0.5 w');
        const labels: string[] = [], shown = layerShowsDim(d);
        for (const c of d.constraints()) {
            if (!isDim(c) || c.disabled || !shown(c)) continue;
            const dc = c;
            try {
                drawDimGeometry(pen, d, view, dc);
            } catch {
                continue; // A dimension of geometry that is not there
            }
            dims++;
            const txt = dimText(d, dc, o.dims.values, o.dims.precision);
            const lp = view.toScreen(dimLabelPos(d, dc));
            const w = txt.length * CHAR_EM * LABEL_PT;
            const x = lp.x - w / 2, y = H - lp.y - LABEL_PT * 0.35;
            // White box behind the label, then the text.
            labels.push('1 1 1 rg ' + num(x - 1.5) + ' ' + num(y - 2) + ' ' + num(w + 3) + ' ' + num(LABEL_PT + 2) + ' re f');
            labels.push('0 0 0 rg BT /F1 ' + LABEL_PT + ' Tf ' + num(x) + ' ' + num(y) + ' Td ' + pdfString(txt) + ' Tj ET');
        }
        ops.push('[] 0 d', ...labels);
    }
    ops.push('Q');
    return { bytes: pdfFile(ops.join('\n'), PW * PT, PH * PT, o.title ?? 'Proper2D drawing', o.images ?? []), scale: s, fits,
        page: [PW, PH], dims };
}

const latin1 = (s: string): Uint8Array => {
    const b = new Uint8Array(s.length);
    for (let i = 0; i < s.length; i++) b[i] = s.charCodeAt(i) & 255;
    return b;
};

// A PDF object: dictionary text, and stream bytes for a stream object.
interface PdfObj {
    dict: string;
    stream?: Uint8Array;
}

export function pdfFile(content: string, w: number, h: number, title: string, images: readonly PdfImage[] = []): Uint8Array {
    // Objects 1..5 are fixed; then each image (and its mask); the info dictionary is last.
    const objs: PdfObj[] = [
        { dict: '<< /Type /Catalog /Pages 2 0 R >>' },
        { dict: '<< /Type /Pages /Kids [3 0 R] /Count 1 >>' },
        { dict: '' }, // Page, below (needs the image object numbers)
        { dict: '<< /Length ' + content.length + ' >>', stream: latin1(content) },
        { dict: '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>' },
    ];
    const xo: string[] = [];
    images.forEach((im, i) => {
        let mask = '';
        if (im.alpha) {
            objs.push({ dict: '<< /Type /XObject /Subtype /Image /Width ' + im.w + ' /Height ' + im.h
                + ' /ColorSpace /DeviceGray /BitsPerComponent 8 /Filter /FlateDecode /Length ' + im.alpha.length + ' >>',
            stream: im.alpha });
            mask = ' /SMask ' + objs.length + ' 0 R';
        }
        objs.push({ dict: '<< /Type /XObject /Subtype /Image /Width ' + im.w + ' /Height ' + im.h
            + ' /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /' + im.filter + mask + ' /Length ' + im.data.length + ' >>',
        stream: im.data });
        xo.push('/Im' + (i + 1) + ' ' + objs.length + ' 0 R');
    });
    objs[2] = { dict: '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ' + num(w) + ' ' + num(h) + '] /Contents 4 0 R '
        + '/Resources << /Font << /F1 5 0 R >>' + (xo.length ? ' /XObject << ' + xo.join(' ') + ' >>' : '') + ' >> >>' };
    objs.push({ dict: '<< /Title ' + pdfString(title) + ' /Producer (Proper2D) >>' });
    const parts: Uint8Array[] = [latin1('%PDF-1.4\n%\xe2\xe3\xcf\xd3\n')];
    let size = parts[0]?.length ?? 0;
    const add = (b: Uint8Array): void => {
        parts.push(b);
        size += b.length;
    };
    const offs: number[] = [];
    objs.forEach((o, i) => {
        offs.push(size);
        add(latin1((i + 1) + ' 0 obj\n' + o.dict + (o.stream ? '\nstream\n' : '')));
        if (o.stream) {
            add(o.stream);
            add(latin1('\nendstream'));
        }
        add(latin1('\nendobj\n'));
    });
    const xref = size;
    let tail = 'xref\n0 ' + (objs.length + 1) + '\n0000000000 65535 f \n';
    for (const off of offs) tail += String(off).padStart(10, '0') + ' 00000 n \n';
    tail += 'trailer\n<< /Size ' + (objs.length + 1) + ' /Root 1 0 R /Info ' + objs.length + ' 0 R >>\nstartxref\n' + xref + '\n%%EOF\n';
    add(latin1(tail));
    const bytes = new Uint8Array(size);
    let at = 0;
    for (const p of parts) {
        bytes.set(p, at);
        at += p.length;
    }
    return bytes;
}
