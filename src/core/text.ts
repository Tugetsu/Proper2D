// Text layout (SPEC 4.2): glyph contours of a text entity in world coordinates, its box,
// and the missing-font fallback. No DOM.

import type { Drawing, NewSeg, Tx } from './drawing';
import { P } from './entities';
import { shownText } from './smartText';
import { FALLBACK_FONT, fontsVersion, getFont, type TextFont } from './fonts';
import type { Contour, ContourPart } from './svgpath';
import type { Id, Pt, TextEnt } from './types';

export interface TextLayout {
    paths: { parts: ContourPart[]; closed: boolean }[]; // World coordinates
    box: [Pt, Pt, Pt, Pt]; // Corners CCW from the bottom left (rotated with the text)
    font: TextFont | null; // Font used (the fallback when the text's font is missing)
    missing: boolean; // The text's own font is not loaded
    kind: 'outline' | 'single';
    lines: string[]; // As shown (smart texts as their values)
    baselines: Pt[]; // Per line: the alignment point on its baseline (start, middle or end by halign)
}

// Font used to draw a text: its own, else the fallback of its kind.
export function textFont(e: Readonly<Pick<TextEnt, 'font' | 'fontKind'>>): { font: TextFont | null; missing: boolean } {
    const own = getFont(e.font);
    if (own) return { font: own, missing: false };
    return { font: getFont(FALLBACK_FONT[e.fontKind]) ?? null, missing: true };
}

const cache = new WeakMap<Readonly<TextEnt>, { key: string; layout: TextLayout }>();

export function textLayout(d: Drawing, e: Readonly<TextEnt>): TextLayout {
    const ins = P(d, e.p), text = shownText(d, e.text);
    const key = ins.x + ',' + ins.y + ',' + fontsVersion() + ',' + text;
    const hit = cache.get(e);
    if (hit && hit.key === key) return hit.layout;
    const layout = layoutText(e, ins, text);
    cache.set(e, { key, layout });
    return layout;
}

// Inside the (rotated) text box.
export function insideTextBox(p: Pt, box: readonly Pt[]): boolean {
    let sign = 0;
    for (let i = 0; i < box.length; i++) {
        const a = box[i], b = box[(i + 1) % box.length];
        if (!a || !b) return false;
        const c = (b.x - a.x) * (p.y - a.y) - (b.y - a.y) * (p.x - a.x);
        if (c === 0) continue;
        if (sign === 0) sign = Math.sign(c);
        else if (Math.sign(c) !== sign) return false;
    }
    return true;
}

// Width estimate of a glyph (cap heights) when no font is loaded at all.
const NO_FONT_ADVANCE = 0.7;

// `text`: what the text shows (shownText).
export function layoutText(e: Readonly<TextEnt>, ins: Pt, text = e.text): TextLayout {
    const { font, missing } = textFont(e);
    const kind = font?.kind ?? e.fontKind;
    const h = e.height;
    const k = font ? h / font.capHeight : 1;
    const lineStep = (font ? font.lineHeight * k : h * 1.6) * e.lineSpacing;
    const lines = text.split('\n');
    // Local layout: x along the text, y up, first baseline at 0, before alignment.
    const local: { contours: Contour[]; dx: number; dy: number; li: number }[] = [];
    const widths: number[] = [];
    lines.forEach((line, li) => {
        let x = 0;
        const y = -li * lineStep;
        const chars = Array.from(line); // Code points
        chars.forEach((ch, ci) => {
            const g = font?.glyph(ch) ?? null;
            if (g) local.push({ contours: g.contours, dx: x, dy: y, li });
            x += (g ? g.advance * k : font ? h * 0.5 : h * NO_FONT_ADVANCE) + e.spacing;
            const nx = chars[ci + 1];
            if (font && nx !== undefined) x += font.kerning(ch, nx) * k;
        });
        if (chars.length) x -= e.spacing;
        widths.push(Math.max(0, x));
    });
    const lineShift = (w: number): number => (e.halign === 'left' ? 0 : e.halign === 'center' ? -w / 2 : -w);
    const lastBase = -(lines.length - 1) * lineStep;
    const oy = e.valign === 'baseline' ? 0 : e.valign === 'top' ? -h : -(h + lastBase) / 2;
    const cs = Math.cos(e.angle), sn = Math.sin(e.angle);
    const W = (x: number, y: number): Pt => ({ x: ins.x + x * cs - (y + oy) * sn, y: ins.y + x * sn + (y + oy) * cs });
    const paths: TextLayout['paths'] = [];
    for (const g of local) {
        const sx = lineShift(widths[g.li] ?? 0);
        const M = (p: Pt): Pt => W(sx + g.dx + p.x * k, g.dy + p.y * k);
        for (const c of g.contours) {
            paths.push({
                closed: c.closed,
                parts: c.parts.map((q): ContourPart => (q.k === 'seg'
                    ? { k: 'seg', a: M(q.a), b: M(q.b) }
                    : { k: 'cubic', p0: M(q.p0), p1: M(q.p1), p2: M(q.p2), p3: M(q.p3) })),
            });
        }
    }
    const maxW = Math.max(0, ...widths.map((w) => w + lineShift(w)));
    const minX = Math.min(0, ...widths.map((w) => lineShift(w)));
    const box: [Pt, Pt, Pt, Pt] = [W(minX, lastBase), W(maxW, lastBase), W(maxW, h), W(minX, h)];
    const baselines = lines.map((_, li) => W(0, -li * lineStep));
    return { paths, box, font, missing, kind, lines, baselines };
}

const samePt = (a: Pt, b: Pt): boolean => Math.abs(a.x - b.x) <= 1e-9 && Math.abs(a.y - b.y) <= 1e-9;

// Convert a text to polylines (SPEC 4.2): closed contours (outline fonts) become closed
// polylines, single-line strokes open ones; line and cubic segments. The text is removed.
// Returns the new polyline ids.
export function textToCurves(tx: Tx, id: Id): Id[] {
    const d = tx.drawing;
    const e = d.entity(id);
    if (e?.type !== 'text') throw new Error('Not a text');
    const lay = textLayout(d, e);
    if (!lay.font) throw new Error('No font loaded for ' + e.font);
    const attrs = {
        layer: e.layer, color: e.color, linetype: e.linetype, lineweight: e.lineweight, ltscale: e.ltscale,
        construction: e.construction,
    };
    const out: Id[] = [];
    for (const g of lay.paths) {
        const parts = g.parts.filter((q) => (q.k === 'seg' ? !samePt(q.a, q.b)
            : !(samePt(q.p0, q.p3) && samePt(q.p0, q.p1) && samePt(q.p0, q.p2))));
        const first = parts[0], last = parts[parts.length - 1];
        if (!first || !last) continue;
        const end = (q: ContourPart): Pt => (q.k === 'seg' ? q.b : q.p3);
        const start = (q: ContourPart): Pt => (q.k === 'seg' ? q.a : q.p0);
        const closed = samePt(end(last), start(first)) && parts.length > 1;
        const pts = parts.map(start);
        if (!closed) pts.push(end(last));
        const v = pts.map((p) => tx.addPoint(p.x, p.y));
        const segs: NewSeg[] = parts.map((q) => (q.k === 'cubic'
            ? { k: 'cubic', h1: tx.addPoint(q.p1.x, q.p1.y), h2: tx.addPoint(q.p2.x, q.p2.y) } : { k: 'line' }));
        out.push(tx.addEntity({ type: 'polyline', v, segs, closed, ...attrs }));
    }
    tx.removeEntities([id]);
    return out;
}
