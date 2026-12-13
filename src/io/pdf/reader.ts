// PDF import (SPEC 13, optional): vector paths of one page from the pdf.js operator list
// (moveTo, lineTo, curveTo, rectangle, closePath with the transformation matrix, forms
// included), points to mm (1 pt = 25.4/72 mm). Stroked and filled paths become
// polylines (line and cubic segments) with the stroke (else fill) color; clip paths
// are not geometry. Text and images are skipped and counted. Import never creates
// constraints. pdf.js itself is loaded by the caller (on demand). No DOM.

import type { Drawing, NewSeg } from '../../core/drawing';
import { MIN_LENGTH } from '../../core/tolerance';
import { apply, compose, IDENTITY, scale, type Affine } from '../../core/transform';
import type { Id, Pt } from '../../core/types';

// The operator list of one page, as pdf.js PDFPageProxy.getOperatorList() gives it.
export interface PdfOps {
    fnArray: number[];
    argsArray: unknown[];
}

// Operator codes used (pdf.js OPS; the caller passes the library's table).
export type PdfOpCodes = Readonly<Record<string, number>>;

export interface PdfReport {
    entities: number;
    skipped: Map<string, number>; // 'text', 'image', ...
}

// pdf.js path drawing codes inside constructPath data (DrawOPS).
const D_MOVE = 0, D_LINE = 1, D_CURVE = 2, D_QUAD = 3, D_CLOSE = 4;

const MM = 25.4 / 72;

function colorOf(args: unknown): string | null {
    const a = Array.isArray(args) ? (args as unknown[]) : [];
    const v = a[0];
    if (typeof v === 'string' && /^#[0-9a-fA-F]{6}$/.test(v)) return v.toLowerCase();
    if (a.length >= 3 && a.slice(0, 3).every((x) => typeof x === 'number')) {
        const n = a.slice(0, 3) as number[];
        const k = n.some((x) => x > 1) ? 1 : 255;
        return '#' + n.map((x) => Math.max(0, Math.min(255, Math.round(x * k))).toString(16).padStart(2, '0')).join('');
    }
    return null;
}

interface Sub {
    pts: Pt[];
    segs: ({ k: 'line' } | { k: 'cubic'; h1: Pt; h2: Pt })[];
    closed: boolean;
}

// Subpaths of constructPath data, mapped to the drawing (mm).
function subpaths(data: ArrayLike<number>, M: Affine): Sub[] {
    const out: Sub[] = [];
    let cur: Sub | null = null;
    let last: Pt = { x: 0, y: 0 }, start: Pt = { x: 0, y: 0 };
    const T = (x: number, y: number): Pt => apply(M, { x, y });
    const begin = (p: Pt): Sub => {
        const s: Sub = { pts: [p], segs: [], closed: false };
        out.push(s);
        return s;
    };
    const lineTo = (p: Pt): void => {
        const s: Sub = cur ?? begin(last);
        cur = s;
        const q = s.pts[s.pts.length - 1];
        if (q && Math.hypot(p.x - q.x, p.y - q.y) < MIN_LENGTH) return;
        s.segs.push({ k: 'line' });
        s.pts.push(p);
    };
    for (let i = 0; i < data.length;) {
        const op = data[i++];
        const n = (): number => data[i++] ?? 0;
        if (op === D_MOVE) {
            last = start = T(n(), n());
            cur = begin(last);
        } else if (op === D_LINE) {
            last = T(n(), n());
            lineTo(last);
        } else if (op === D_CURVE || op === D_QUAD) {
            const from = last;
            let h1: Pt, h2: Pt;
            if (op === D_CURVE) {
                h1 = T(n(), n());
                h2 = T(n(), n());
                last = T(n(), n());
            } else {
                const q = T(n(), n());
                last = T(n(), n());
                h1 = { x: from.x + 2 / 3 * (q.x - from.x), y: from.y + 2 / 3 * (q.y - from.y) };
                h2 = { x: last.x + 2 / 3 * (q.x - last.x), y: last.y + 2 / 3 * (q.y - last.y) };
            }
            const s: Sub = cur ?? begin(from);
            cur = s;
            s.segs.push({ k: 'cubic', h1, h2 });
            s.pts.push(last);
        } else if (op === D_CLOSE) {
            if (cur) cur.closed = true;
            last = start;
            cur = null;
        } else break; // Unknown code: the rest cannot be read
    }
    return out;
}

// Import page operators into the drawing in one transaction, on `layer` (default: the
// current layer). The page's bottom left comes in at 0,0.
export function importPdfOps(d: Drawing, ops: PdfOps, OPS: PdfOpCodes, layer?: Id): { report: PdfReport; ids: Id[] } {
    const report: PdfReport = { entities: 0, skipped: new Map() };
    const skip = (k: string): void => { report.skipped.set(k, (report.skipped.get(k) ?? 0) + 1); };
    const code = (name: string): number => OPS[name] ?? -1;
    const DRAW = new Set(['stroke', 'closeStroke', 'fill', 'eoFill', 'fillStroke', 'eoFillStroke', 'closeFillStroke',
        'closeEOFillStroke'].map(code));
    const STROKED = new Set(['stroke', 'closeStroke', 'fillStroke', 'eoFillStroke', 'closeFillStroke', 'closeEOFillStroke'].map(code));
    // Fills close their subpaths implicitly.
    const CLOSING = new Set(['closeStroke', 'fill', 'eoFill', 'fillStroke', 'eoFillStroke', 'closeFillStroke', 'closeEOFillStroke']
        .map(code));
    const IMAGES = new Set(['paintImageXObject', 'paintInlineImageXObject', 'paintInlineImageXObjectGroup', 'paintImageMaskXObject',
        'paintImageMaskXObjectGroup', 'paintImageXObjectRepeat', 'paintImageMaskXObjectRepeat', 'paintSolidColorImageMask'].map(code));
    const TEXT = new Set(['showText', 'showSpacedText', 'nextLineShowText', 'nextLineSetSpacingShowText'].map(code));
    let ctm: Affine = IDENTITY;
    let stroke = '#000000', fill = '#000000';
    const stack: { ctm: Affine; stroke: string; fill: string }[] = [];
    const ids: Id[] = [];
    d.transact('Import PDF', (tx) => {
        const lay = layer ?? d.settings.currentLayer;
        const add = (s: Sub, color: string, close: boolean): void => {
            const pts = s.pts.slice(), segs = s.segs.slice();
            let closed = s.closed || close;
            const f = pts[0], l = pts[pts.length - 1];
            if (f && l && pts.length > 2 && Math.hypot(f.x - l.x, f.y - l.y) < MIN_LENGTH) {
                pts.pop();
                closed = true;
            } else if (closed && segs.length) segs.push({ k: 'line' });
            if (!segs.length || pts.length < 2) return;
            let id: Id;
            if (!closed && segs.length === 1 && segs[0]?.k === 'line' && f && l) {
                id = tx.addEntity({ type: 'line', p1: tx.addPoint(f.x, f.y), p2: tx.addPoint(l.x, l.y) });
            } else {
                const v = pts.map((p) => tx.addPoint(p.x, p.y));
                const ns: NewSeg[] = segs.map((g) => (g.k === 'line' ? { k: 'line' }
                    : { k: 'cubic', h1: tx.addPoint(g.h1.x, g.h1.y), h2: tx.addPoint(g.h2.x, g.h2.y) }));
                id = tx.addEntity({ type: 'polyline', v, segs: ns, closed });
            }
            tx.updateEntity(id, { layer: lay, color });
            ids.push(id);
            report.entities++;
        };
        for (let i = 0; i < ops.fnArray.length; i++) {
            const fn = ops.fnArray[i];
            const args = ops.argsArray[i] as unknown[] | null;
            if (fn === code('save')) stack.push({ ctm, stroke, fill });
            else if (fn === code('restore')) {
                const s = stack.pop();
                if (s) ({ ctm, stroke, fill } = s);
            } else if (fn === code('transform') && args) {
                const [a = 1, b = 0, c = 0, dd = 1, e = 0, f = 0] = args as number[];
                ctm = compose(ctm, { a, b, c, d: dd, e, f });
            } else if (fn === code('paintFormXObjectBegin')) {
                stack.push({ ctm, stroke, fill });
                const a0: unknown = args ? args[0] : null;
                const m = Array.isArray(a0) || ArrayBuffer.isView(a0) ? (a0 as ArrayLike<number>) : null;
                if (m && m.length >= 6) ctm = compose(ctm, { a: m[0] ?? 1, b: m[1] ?? 0, c: m[2] ?? 0, d: m[3] ?? 1, e: m[4] ?? 0, f: m[5] ?? 0 });
            } else if (fn === code('paintFormXObjectEnd')) {
                const s = stack.pop();
                if (s) ({ ctm, stroke, fill } = s);
            } else if (fn === code('setStrokeRGBColor')) stroke = colorOf(args) ?? stroke;
            else if (fn === code('setFillRGBColor')) fill = colorOf(args) ?? fill;
            else if (fn === code('constructPath') && args) {
                const op = args[0] as number;
                if (!DRAW.has(op)) continue; // endPath: clip or nothing drawn
                const raw = (args[1] as unknown[] | undefined)?.[0];
                if (!raw || typeof raw !== 'object') continue;
                const M = compose(scale(MM), ctm);
                const color = STROKED.has(op) ? stroke : fill;
                for (const s of subpaths(raw as ArrayLike<number>, M)) add(s, color, CLOSING.has(op));
            } else if (fn !== undefined && TEXT.has(fn)) skip('text');
            else if (fn !== undefined && IMAGES.has(fn)) skip('image');
            else if (fn === code('shadingFill')) skip('shading');
        }
    });
    return { report, ids };
}

export function pdfReportText(r: PdfReport): string {
    let s = 'Imported ' + r.entities + ' paths';
    if (r.skipped.size) s += '; skipped: ' + [...r.skipped].map(([k, n]) => k + ' x' + n).join(', ');
    return s;
}

// The part of the pdf.js module used here (passed in, so it loads on demand).
export interface PdfJs {
    OPS: PdfOpCodes;
    getDocument(src: { data: Uint8Array; isEvalSupported?: boolean }): { promise: Promise<PdfDocProxy>; destroy(): Promise<void> };
}

interface PdfDocProxy {
    numPages: number;
    getPage(n: number): Promise<{ getOperatorList(): Promise<PdfOps> }>;
}

// Operators of page `page` (1-based) and the page count.
export async function loadPdfPage(pdfjs: PdfJs, bytes: Uint8Array, page = 1): Promise<{ ops: PdfOps; pages: number }> {
    const task = pdfjs.getDocument({ data: bytes, isEvalSupported: false });
    try {
        const doc = await task.promise;
        const n = Math.min(Math.max(1, page), doc.numPages);
        const p = await doc.getPage(n);
        return { ops: await p.getOperatorList(), pages: doc.numPages };
    } finally {
        await task.destroy();
    }
}
