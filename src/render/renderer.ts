// Canvas 2D renderer. Reads the editor state; owns no state.

import { effectiveLayer } from '../core/layers';
import type { FoundKind } from '../core/autoconstrain';
import type { Editor } from '../app/editor';
import { HANDLE_PX, handleOffset, isCorner } from '../app/transformBox';
import { constraintEntityRefs, constraintPointRefs } from '../core/constraints';
import { PickTool } from '../tools/pick';
import { dimText } from './annot';
import { drawAnnots, drawGhost, drawTag } from './annotDraw';
import { effectiveColor, effectiveLinetype, effectiveLineweight, entityBox, entityShape, isConstruction, P } from '../core/entities';
import { constructionColor } from '../core/colors';
import { shownText } from '../core/smartText';
import { textLayout } from '../core/text';
import { curveAt, curveDeriv, curveStart, type Cubic } from '../core/curve';
import { partStart, type PathPart, type Shape } from '../core/geom';
import type { ArcGuide } from '../tools/tool';
import { linetypeDef } from '../core/linetypes';
import { shapeSamples } from '../core/measure';
import { AXIS_X, AXIS_Y, entityPointIds, segView, type Id, type Pt } from '../core/types';
import type { SnapType } from '../snap/snap';
import { GRID_MIN_PX, gridSpacing } from './grid';
import { View as ViewCls, type View } from './view';
import type { Drawing } from '../core/drawing';
import { instanceBox, instanceItems, instancePlacement, type InstItem } from '../core/parts';
import { compose, invert, type Affine } from '../core/transform';
import type { Entity, ImageEnt, Layer, PartRefEnt } from '../core/types';
import { imageCorners } from '../core/image';
import { unitScale } from '../core/units';
import { drawingIndex } from '../core/spatial';
import { imageSource } from './imageCache';
import { drawPrintPreview } from './printPreview';

export const COLORS = {
    openEnd: '#ff9a3c',
    lock: '#ffd24a',
    lockBack: 'rgba(20, 20, 20, 0.85)',
    background: '#000000',
    editing: '#000c30', // Canvas while a group or a part is edited from inside (owner 2026-12-15)
    gridMinor: '#1c1c1c',
    gridMajor: '#343434',
    axisX: '#a03030',
    axisY: '#30a030',
    axisOrigin: '#c0c0c0',
    selected: '#ff5050',
    selectHalo: 'rgba(61,123,217,0.55)',
    node: '#3d7bd9',
    nodeFill: '#0b1a33',
    nodeSelected: '#ffb000',
    hover: '#ffffff',
    preview: '#e0e080',
    snap: '#ffcc00',
    relZero: '#ff4040',
    windowBox: '#4080ff',
    crossingBox: '#40c040',
    full: '#5fd35f', // Fully constrained (SPEC 7.3)
    conflict: '#ff4b4b',
    redundant: '#ffa040',
    pick: 'rgba(255,176,0,0.6)', // Picked by a constraint tool
    overlay: '#40d0ff', // Direction / start point / order overlays
    selBox: '#3d7bd9', // Selection box and its handles (SPEC 6)
    selBoxFill: '#0b1a33',
};

// Change canvas colors (application preferences, Phase 13).
export function applyTheme(t: Partial<Record<keyof typeof COLORS, string>>): void {
    Object.assign(COLORS, t);
    const m = /^#([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})$/i.exec(COLORS.background);
    lightPaper = m !== null && (0.299 * parseInt(m[1] ?? '0', 16) + 0.587 * parseInt(m[2] ?? '0', 16)
        + 0.114 * parseInt(m[3] ?? '0', 16)) / 255 > 0.5;
}

// On a light background white (ACI 7) entities are drawn black, as CAD programs do.
let lightPaper = false;
const EDITING_LIGHT = '#dce6ff';
function screenColor(...a: Parameters<typeof effectiveColor>): string {
    const c = effectiveColor(...a);
    return lightPaper && c.toLowerCase() === '#ffffff' ? '#000000' : c;
}

const CONSTRUCTION_DASH = [6, 4];
const consColor = (...a: Parameters<typeof effectiveColor>): string => constructionColor(screenColor(...a), lightPaper);
const MIN_DASH_PX = 3; // Shortest dash / gap on screen: a zoomed-out pattern grows to this (never solid)

// Path of a shape in screen space (also used by the PNG export).
export function tracePath(ctx: CanvasRenderingContext2D, v: Pick<View, 'toScreen' | 'scale'>, s: Shape): void {
    switch (s.k) {
        case 'point': {
            const p = v.toScreen(s.p);
            ctx.moveTo(p.x - 4, p.y);
            ctx.lineTo(p.x + 4, p.y);
            ctx.moveTo(p.x, p.y - 4);
            ctx.lineTo(p.x, p.y + 4);
            break;
        }
        case 'seg': {
            const a = v.toScreen(s.a), b = v.toScreen(s.b);
            ctx.moveTo(a.x, a.y);
            ctx.lineTo(b.x, b.y);
            break;
        }
        case 'circle': {
            const c = v.toScreen(s.c);
            const r = s.r * v.scale;
            ctx.moveTo(c.x + r, c.y);
            ctx.arc(c.x, c.y, r, 0, 2 * Math.PI);
            break;
        }
        case 'arc': {
            const c = v.toScreen(s.c);
            const r = s.r * v.scale;
            // Screen Y is flipped: world CCW is screen CW, so negate angles and draw counterclockwise.
            ctx.moveTo(c.x + r * Math.cos(-s.a0), c.y + r * Math.sin(-s.a0));
            ctx.arc(c.x, c.y, r, -s.a0, -(s.a0 + s.sweep), true);
            break;
        }
        case 'ell': {
            // Canvas ellipse with rotation -rot and angles -t (screen Y is flipped).
            const c = v.toScreen(s.c);
            const st = v.toScreen(curveStart(s));
            ctx.moveTo(st.x, st.y);
            ctx.ellipse(c.x, c.y, s.a * v.scale, s.b * v.scale, -s.rot, -s.t0, -(s.t0 + s.sweep), true);
            break;
        }
        case 'cubic': {
            const a = v.toScreen(s.p0);
            ctx.moveTo(a.x, a.y);
            traceCubic(ctx, v, s);
            break;
        }
        case 'path': {
            // One continuous path, so dash patterns run on across the vertices.
            s.parts.forEach((q, i) => {
                if (i === 0) {
                    const st = v.toScreen(partStart(q));
                    ctx.moveTo(st.x, st.y);
                }
                if (q.k === 'seg') {
                    const b = v.toScreen(q.b);
                    ctx.lineTo(b.x, b.y);
                    return;
                }
                if (q.k === 'cubic') {
                    traceCubic(ctx, v, q);
                    return;
                }
                const c = v.toScreen(q.c);
                const r = q.r * v.scale;
                if (q.rev) ctx.arc(c.x, c.y, r, -(q.a0 + q.sweep), -q.a0, false);
                else ctx.arc(c.x, c.y, r, -q.a0, -(q.a0 + q.sweep), true);
            });
            if (s.closed) ctx.closePath();
            break;
        }
    }
}

function traceCubic(ctx: CanvasRenderingContext2D, v: Pick<View, 'toScreen'>, q: Cubic): void {
    const b = v.toScreen(q.p1), c = v.toScreen(q.p2), d = v.toScreen(q.p3);
    ctx.bezierCurveTo(b.x, b.y, c.x, c.y, d.x, d.y);
}

// Canvas dash list for a linetype; `scale` is px per pattern mm (view scale x drawing
// and entity linetype scale). Zoomed out, the pattern keeps its shortest dash or gap at
// MIN_DASH_PX instead of turning solid (owner decision 2026-12-13).
export function dashFor(linetype: string, scale: number): number[] {
    const def = linetypeDef(linetype);
    if (!def || def.pattern.length === 0) return [];
    const parts = def.pattern.filter((x) => x !== 0).map((x) => Math.abs(x));
    const f = Math.max(scale, MIN_DASH_PX / Math.min(...parts));
    return def.pattern.map((x) => (x === 0 ? 1 : Math.abs(x) * f));
}

function drawGrid(ctx: CanvasRenderingContext2D, ed: Editor): void {
    let v = ed.view;
    if (ed.screenXf) {
        // Turned screen (part edited in place): a square view around the screen center
        // that covers the whole turned screen.
        const s = Math.hypot(v.width, v.height);
        const big = new ViewCls();
        big.setSize(s, s);
        big.scale = v.scale;
        big.cx = v.cx;
        big.cy = v.cy;
        ctx.save();
        ctx.translate((v.width - s) / 2, (v.height - s) / 2);
        v = big;
    }
    const g = gridSpacing(v.scale, GRID_MIN_PX, ed.drawing.settings.grid, unitScale(ed.drawing.settings.unit));
    const b = v.visibleBox();
    const lines = (step: number, color: string): void => {
        if (step * v.scale < GRID_MIN_PX * 0.99) return;
        ctx.strokeStyle = color;
        ctx.beginPath();
        for (let x = Math.ceil(b.minX / step) * step; x <= b.maxX; x += step) {
            const s = v.toScreen({ x, y: 0 }).x;
            ctx.moveTo(Math.round(s) + 0.5, 0);
            ctx.lineTo(Math.round(s) + 0.5, v.height);
        }
        for (let y = Math.ceil(b.minY / step) * step; y <= b.maxY; y += step) {
            const s = v.toScreen({ x: 0, y }).y;
            ctx.moveTo(0, Math.round(s) + 0.5);
            ctx.lineTo(v.width, Math.round(s) + 0.5);
        }
        ctx.stroke();
    };
    ctx.lineWidth = 1;
    ctx.setLineDash([]);
    lines(g.minor, COLORS.gridMinor);
    lines(g.major, COLORS.gridMajor);
    if (ed.screenXf) ctx.restore();
}

const NODE_HALF = 4; // Whole pixels: with the +0.5 center the outline is crisp

// Path parts of an entity in its direction (line: p1 to p2, arc: CCW, polyline: its order).
function directedParts(s: Shape): PathPart[] {
    if (s.k === 'path') return s.parts;
    if (s.k === 'seg') return [s];
    if (s.k === 'arc') return [{ ...s, rev: false }];
    if (s.k === 'cubic') return [s];
    return [];
}

const ARROW_PX = 6;

// Overlays (VD direction arrows at segment middles, VS start point, VO draw order).
function drawOverlays(ctx: CanvasRenderingContext2D, ed: Editor): void {
    const o = ed.overlays;
    if (!o.dir && !o.start && !o.order) return;
    const v = ed.view, d = ed.drawing;
    ctx.setLineDash([]);
    ctx.lineWidth = 1;
    ctx.strokeStyle = COLORS.overlay;
    ctx.fillStyle = COLORS.overlay;
    ctx.font = '11px sans-serif';
    let n = 0;
    for (const e of d.entities()) {
        n++;
        if (!ed.isVisible(e.id)) continue;
        const parts = directedParts(entityShape(d, e));
        const first = parts[0];
        if (o.dir) {
            for (const q of parts) {
                // Middle point and direction there.
                let m: Pt, ang: number;
                if (q.k === 'seg') {
                    m = { x: (q.a.x + q.b.x) / 2, y: (q.a.y + q.b.y) / 2 };
                    ang = Math.atan2(q.b.y - q.a.y, q.b.x - q.a.x);
                } else if (q.k === 'cubic') {
                    m = curveAt(q, 0.5);
                    const dv = curveDeriv(q, 0.5);
                    ang = Math.atan2(dv.y, dv.x);
                } else {
                    const am = q.a0 + q.sweep / 2;
                    m = { x: q.c.x + q.r * Math.cos(am), y: q.c.y + q.r * Math.sin(am) };
                    ang = am + (q.rev ? -Math.PI / 2 : Math.PI / 2);
                }
                const sm = v.toScreen(m);
                const sa = -ang; // Screen Y is flipped
                ctx.beginPath();
                ctx.moveTo(sm.x + ARROW_PX * Math.cos(sa), sm.y + ARROW_PX * Math.sin(sa));
                ctx.lineTo(sm.x + ARROW_PX * Math.cos(sa + 2.5), sm.y + ARROW_PX * Math.sin(sa + 2.5));
                ctx.lineTo(sm.x + ARROW_PX * Math.cos(sa - 2.5), sm.y + ARROW_PX * Math.sin(sa - 2.5));
                ctx.closePath();
                ctx.fill();
            }
        }
        if (!first) continue;
        const sp = v.toScreen(partStart(first));
        if (o.start) {
            ctx.beginPath();
            ctx.arc(sp.x, sp.y, 5, 0, 2 * Math.PI);
            ctx.stroke();
        }
        if (o.order) ctx.fillText(String(n), sp.x + 6, sp.y - 6);
    }
}

function drawNodes(ctx: CanvasRenderingContext2D, v: View, pts: Pt[], hover: Pt | null): void {
    ctx.setLineDash([]);
    ctx.lineWidth = 1;
    for (const p of pts) {
        const s = v.toScreen(p);
        const x = Math.round(s.x) + 0.5, y = Math.round(s.y) + 0.5;
        const big = hover !== null && Math.abs(hover.x - p.x) < 1e-12 && Math.abs(hover.y - p.y) < 1e-12;
        const h = big ? NODE_HALF + 2 : NODE_HALF;
        ctx.fillStyle = big ? COLORS.node : COLORS.nodeFill;
        ctx.strokeStyle = COLORS.node;
        ctx.fillRect(x - h, y - h, 2 * h, 2 * h);
        ctx.strokeRect(x - h, y - h, 2 * h, 2 * h);
    }
}

// The X and Y axes as infinite construction lines through the origin.
function drawAxes(ctx: CanvasRenderingContext2D, ed: Editor, picked: ReadonlySet<number>): void {
    const v = ed.view;
    // Pixel centers: crisp 1 px axes, as the grid lines.
    const s = v.toScreen({ x: 0, y: 0 });
    const o = { x: Math.round(s.x) + 0.5, y: Math.round(s.y) + 0.5 };
    const R = 2 * Math.hypot(v.width, v.height); // Also covers a turned view (part editing)
    const line = (id: number, color: string, x0: number, y0: number, x1: number, y1: number): void => {
        ctx.beginPath();
        ctx.moveTo(x0, y0);
        ctx.lineTo(x1, y1);
        if (picked.has(id)) {
            ctx.strokeStyle = COLORS.pick;
            ctx.lineWidth = 5;
            ctx.setLineDash([]);
            ctx.stroke();
        }
        ctx.strokeStyle = ed.hover === id ? COLORS.hover : color;
        ctx.lineWidth = ed.hover === id ? 2 : 1;
        ctx.setLineDash(CONSTRUCTION_DASH);
        ctx.stroke();
        ctx.setLineDash([]);
    };
    if (o.y >= -R && o.y <= R) line(AXIS_X, COLORS.axisX, -R, o.y, R, o.y);
    if (o.x >= -R && o.x <= R) line(AXIS_Y, COLORS.axisY, o.x, -R, o.x, R);
    ctx.lineWidth = 1;
    ctx.strokeStyle = COLORS.axisOrigin;
    ctx.beginPath();
    ctx.arc(o.x, o.y, 3.5, 0, 2 * Math.PI);
    ctx.stroke();
}

function drawSnapMarker(ctx: CanvasRenderingContext2D, p: Pt, type: SnapType): void {
    const r = 5;
    ctx.strokeStyle = COLORS.snap;
    ctx.lineWidth = 1.5;
    ctx.setLineDash([]);
    ctx.beginPath();
    switch (type) {
        case 'origin':
        case 'end': ctx.rect(p.x - r, p.y - r, 2 * r, 2 * r); break;
        case 'middle':
            ctx.moveTo(p.x, p.y - r);
            ctx.lineTo(p.x + r, p.y + r);
            ctx.lineTo(p.x - r, p.y + r);
            ctx.closePath();
            break;
        case 'center': ctx.arc(p.x, p.y, r, 0, 2 * Math.PI); break;
        case 'intersection':
            ctx.moveTo(p.x - r, p.y - r);
            ctx.lineTo(p.x + r, p.y + r);
            ctx.moveTo(p.x + r, p.y - r);
            ctx.lineTo(p.x - r, p.y + r);
            break;
        case 'perpendicular':
            ctx.moveTo(p.x - r, p.y - r);
            ctx.lineTo(p.x - r, p.y + r);
            ctx.lineTo(p.x + r, p.y + r);
            ctx.moveTo(p.x - r, p.y);
            ctx.lineTo(p.x, p.y);
            ctx.lineTo(p.x, p.y + r);
            break;
        case 'tangential':
            ctx.arc(p.x, p.y, r, 0, 2 * Math.PI);
            ctx.moveTo(p.x - r - 3, p.y - r);
            ctx.lineTo(p.x + r + 3, p.y - r);
            break;
        case 'bisector':
            ctx.moveTo(p.x + r, p.y + r);
            ctx.lineTo(p.x - r, p.y + r);
            ctx.lineTo(p.x - r, p.y - r);
            ctx.moveTo(p.x - r, p.y + r);
            ctx.lineTo(p.x + r, p.y - r);
            break;
        case 'on':
            ctx.moveTo(p.x - r, p.y + r);
            ctx.lineTo(p.x + r, p.y - r);
            ctx.moveTo(p.x - r, p.y - r / 2);
            ctx.lineTo(p.x - r / 2, p.y - r);
            break;
        case 'grid':
            ctx.moveTo(p.x - r, p.y);
            ctx.lineTo(p.x + r, p.y);
            ctx.moveTo(p.x, p.y - r);
            ctx.lineTo(p.x, p.y + r);
            break;
        case 'free': break;
    }
    ctx.stroke();
}

// ---- part instances ----

// Paths of part entities in part coordinates with Y negated (the canvas transform puts
// them on screen), cached per evaluated part drawing: every instance of the same part
// and values reuses them.
const LOCAL_VIEW = { toScreen: (p: Pt): Pt => ({ x: p.x, y: -p.y }), scale: 1 } as unknown as View;
const pathCache = new WeakMap<Drawing, Map<number, { path: Path2D; fill: boolean; none: boolean; text: string }>>();

function localPath(src: Drawing, e: Readonly<Entity>): { path: Path2D; fill: boolean; none: boolean } {
    let m = pathCache.get(src);
    if (!m) {
        m = new Map();
        pathCache.set(src, m);
    }
    const text = e.type === 'text' ? shownText(src, e.text) : ''; // Smart texts change without the drawing
    const hit = m.get(e.id);
    if (hit && hit.text === text) return hit;
    const path = new Path2D();
    let fill = false, none = false;
    const ctx = path as unknown as CanvasRenderingContext2D; // Path2D has the same path methods
    if (e.type === 'text') {
        const lay = textLayout(src, e);
        for (const g of lay.paths) tracePath(ctx, LOCAL_VIEW, { k: 'path', parts: g.parts, closed: g.closed });
        if (lay.paths.length === 0) {
            tracePath(ctx, LOCAL_VIEW, entityShape(src, e));
            none = true;
        }
        fill = lay.kind === 'outline' && lay.paths.length > 0;
    } else {
        tracePath(ctx, LOCAL_VIEW, entityShape(src, e));
    }
    const out = { path, fill, none, text };
    m.set(e.id, out);
    return out;
}

// Canvas matrix: part coordinates (Y negated) -> device pixels.
function itemMatrix(v: View, m: Readonly<Affine>, dpr: number): DOMMatrix2DInit {
    const s = v.scale;
    // Path point (u, w) is part point (u, -w); world = m(part point); the view maps world x
    // to (x - cx) s + width / 2 and world y to (cy - y) s + height / 2.
    const a = s * m.a, b = -s * m.b, c = -s * m.c, d = s * m.d;
    const e = (m.e - v.cx) * s + v.width / 2, f = (v.cy - m.f) * s + v.height / 2;
    return { a: dpr * a, b: dpr * b, c: dpr * c, d: dpr * d, e: dpr * e, f: dpr * f };
}

const itemScale = (m: Readonly<Affine>): number => Math.sqrt(Math.abs(m.a * m.d - m.b * m.c)) || 1;

// Device matrix of the editor's screen: device pixels, turned while a part is edited in
// place (Editor.screenXf).
function baseMatrix(ed: Editor, dpr: number): DOMMatrix {
    const t = ed.screenXf;
    if (!t) return new DOMMatrix([dpr, 0, 0, dpr, 0, 0]);
    const cx = ed.view.width / 2, cy = ed.view.height / 2;
    const { a, b, c, d } = t.lin;
    return new DOMMatrix([dpr * a, dpr * b, dpr * c, dpr * d, dpr * (cx - a * cx - c * cy), dpr * (cy - b * cx - d * cy)]);
}

// The items of an instance merged into one path per drawing style (layer, color,
// linetype, lineweight, fill, item scale) in the instance's part coordinates (Y negated):
// one transform and one stroke per style instead of one per entity. Cached per items list
// (a changed or moved instance gets a new list).
interface InstGroup {
    path: Path2D;
    ent: Readonly<Entity>; // An entity of the group (its style)
    layer: Readonly<Layer> | undefined;
    k: number; // Scale of the items inside the instance (nested instances)
    fill: boolean;
    none: boolean;
}
const groupCache = new WeakMap<readonly InstItem[], InstGroup[]>();

function instGroups(d: Drawing, e: Readonly<PartRefEnt>, items: readonly InstItem[]): InstGroup[] {
    const hit = groupCache.get(items);
    if (hit) return hit;
    // Distortion stays in the paths, so line widths are even.
    const inv = invert(instancePlacement(d, e));
    const map = new Map<string, InstGroup>();
    for (const it of items) {
        const lp = localPath(it.src, it.ent);
        const rel = compose(inv, it.m);
        const k = itemScale(rel);
        const x = it.ent;
        const key = [it.layer?.id ?? -1, x.color, x.linetype, x.lineweight, x.ltscale, x.construction ? 1 : 0, k.toFixed(9),
            lp.fill ? 1 : 0, lp.none ? 1 : 0].join('|');
        let g = map.get(key);
        if (!g) {
            g = { path: new Path2D(), ent: x, layer: it.layer, k, fill: lp.fill, none: lp.none };
            map.set(key, g);
        }
        // Item path (Y negated) -> instance part coordinates (Y negated): F rel F, F = diag(1, -1).
        g.path.addPath(lp.path, new DOMMatrix([rel.a, -rel.b, -rel.c, rel.d, rel.e, -rel.f]));
    }
    const out = [...map.values()];
    groupCache.set(items, out);
    return out;
}

// Round ends and corners as in the PNG and SVG exports (Phase 16). Thin lines go without:
// nothing of it would show, and it costs a quarter of the frame rate.
const ROUND_FROM_PX = 2;
let roundNow = false;
function setWidth(ctx: CanvasRenderingContext2D, px: number, scale = 1): void {
    ctx.lineWidth = px / scale;
    const round = px > ROUND_FROM_PX;
    if (round === roundNow) return; // Setting them for each of 20 000 lines takes time too
    roundNow = round;
    ctx.lineCap = round ? 'round' : 'butt';
    ctx.lineJoin = round ? 'round' : 'miter';
}

function drawInstance(ctx: CanvasRenderingContext2D, d: Drawing, v: View, base: DOMMatrix, e: Readonly<PartRefEnt>,
    style: { halo: string | null; haloW: number; hover: boolean; state: string | null }): void {
    const items: InstItem[] = instanceItems(d, e);
    if (!items.length) return;
    // Outside the view: nothing to draw.
    const box = instanceBox(d, e);
    const a = v.toWorld({ x: 0, y: 0 }), b = v.toWorld({ x: v.width, y: v.height });
    if (box.minX > Math.max(a.x, b.x) || box.maxX < Math.min(a.x, b.x) || box.minY > Math.max(a.y, b.y)
        || box.maxY < Math.min(a.y, b.y)) return;
    const m0 = instancePlacement(d, e);
    const im = itemMatrix(v, m0, 1);
    ctx.setTransform(base);
    ctx.transform(im.a ?? 1, im.b ?? 0, im.c ?? 0, im.d ?? 1, im.e ?? 0, im.f ?? 0);
    const k0 = itemScale(m0) * v.scale; // px per part mm
    const instLayer = d.layer(e.layer);
    for (const g of instGroups(d, e, items)) {
        const layer = effectiveLayer(d, g.layer);
        if (layer && (!layer.visible || layer.frozen)) continue;
        const k = k0 * g.k; // px per item mm
        // Layer "0" items with ByLayer attributes follow the instance's own color / linetype.
        const own = g.ent.color === 'bylayer' && layer?.id === instLayer?.id && e.color !== 'bylayer';
        const cons = isConstruction(g.ent, layer);
        const col = style.state ?? (cons ? consColor(own ? e : g.ent, layer) : screenColor(own ? e : g.ent, layer));
        const w = cons ? 1 : Math.max(1, effectiveLineweight(g.ent, layer) * v.scale);
        if (style.halo) {
            ctx.strokeStyle = style.halo;
            setWidth(ctx, w + style.haloW, k0);
            ctx.setLineDash([]);
            ctx.stroke(g.path);
        }
        setWidth(ctx, style.hover ? w + 1.5 : w, k0);
        const dash = g.none || cons ? CONSTRUCTION_DASH
            : dashFor(effectiveLinetype(g.ent, layer), k * d.settings.ltscale * g.ent.ltscale);
        ctx.setLineDash(dash.map((x) => x / k0));
        if (g.fill) {
            ctx.fillStyle = col;
            ctx.fill(g.path, 'nonzero');
        } else {
            ctx.strokeStyle = col;
            ctx.stroke(g.path);
        }
    }
    ctx.setTransform(base);
}


// The drawing that holds the part being edited in place, dimmed, in its own view.
function drawBackdrop(ctx: CanvasRenderingContext2D, ed: Editor, dpr: number): void {
    const s = ed.partCmds.edit;
    if (s?.mode !== 'place') return;
    const m = s.m, v = ed.view;
    const k = Math.sqrt(Math.abs(m.a * m.d - m.b * m.c));
    const rv = new ViewCls();
    rv.setSize(v.width, v.height);
    rv.scale = v.scale / k;
    rv.cx = m.a * v.cx + m.c * v.cy + m.e;
    rv.cy = m.b * v.cx + m.d * v.cy + m.f;
    const base = new DOMMatrix([dpr, 0, 0, dpr, 0, 0]);
    ctx.setTransform(base);
    ctx.globalAlpha = DIMMED_ALPHA;
    const d = s.root;
    for (const e of d.entities()) {
        const layer = effectiveLayer(d, d.layer(e.layer));
        if (layer && (!layer.visible || layer.frozen)) continue;
        if (e.type === 'partRef') {
            // The instance being edited is drawn from the edited content instead.
            if (e.id !== s.inst) drawInstance(ctx, d, rv, base, e, { halo: null, haloW: 0, hover: false, state: null });
            continue;
        }
        ctx.beginPath();
        if (e.type === 'text') {
            for (const g of textLayout(d, e).paths) tracePath(ctx, rv, { k: 'path', parts: g.parts, closed: g.closed });
        } else tracePath(ctx, rv, entityShape(d, e));
        ctx.strokeStyle = screenColor(e, layer);
        ctx.lineWidth = 1;
        ctx.setLineDash([]);
        ctx.stroke();
    }
    setWidth(ctx, 1);
    ctx.globalAlpha = 1;
}

const DIMMED_ALPHA = 0.3;

// Canvas matrix of an image: the unit square (0, 0) top left .. (1, 1) bottom right of the
// picture -> screen pixels.
export function imageMatrix(v: Pick<View, 'scale' | 'cx' | 'cy' | 'width' | 'height'>, p: Pt, e: Readonly<ImageEnt>): DOMMatrix {
    const s = v.scale, top = { x: p.x + e.ay.x, y: p.y + e.ay.y };
    return new DOMMatrix([s * e.ax.x, -s * e.ax.y, -s * e.ay.x, s * e.ay.y, (top.x - v.cx) * s + v.width / 2,
        (v.cy - top.y) * s + v.height / 2]);
}

// A bitmap with its opacity and adjustments; its frame only when selected, hovered, or
// while the picture is loading or missing (then dashed, with a cross).
function drawImageEnt(ctx: CanvasRenderingContext2D, d: Drawing, v: View, base: DOMMatrix, e: Readonly<ImageEnt>,
    o: { halo: string | null; hover: boolean; color: string }): void {
    const rec = d.image(e.image);
    const src = rec ? imageSource(rec, e) : 'missing';
    const c = imageCorners(d, e);
    if (typeof src !== 'string') {
        const alpha = ctx.globalAlpha;
        ctx.setTransform(base.multiply(imageMatrix(v, c[0], e)));
        ctx.globalAlpha = alpha * e.opacity;
        ctx.imageSmoothingEnabled = v.scale * Math.hypot(e.ax.x, e.ax.y) < src.width; // Pixels stay sharp when zoomed in
        ctx.drawImage(src, 0, 0, 1, 1);
        ctx.imageSmoothingEnabled = true;
        ctx.globalAlpha = alpha;
        ctx.setTransform(base);
    }
    const frame = (): void => {
        ctx.beginPath();
        tracePath(ctx, v, { k: 'path', parts: c.map((a, i) => ({ k: 'seg' as const, a, b: c[(i + 1) % 4] ?? a })), closed: true });
    };
    if (o.halo) {
        frame();
        ctx.strokeStyle = o.halo;
        ctx.lineWidth = 5;
        ctx.setLineDash([]);
        ctx.stroke();
    }
    if (typeof src === 'string' || o.halo || o.hover) {
        frame();
        if (typeof src === 'string') {
            const s0 = v.toScreen(c[0]), s1 = v.toScreen(c[1]), s2 = v.toScreen(c[2]), s3 = v.toScreen(c[3]);
            ctx.moveTo(s0.x, s0.y);
            ctx.lineTo(s2.x, s2.y);
            ctx.moveTo(s1.x, s1.y);
            ctx.lineTo(s3.x, s3.y);
        }
        ctx.strokeStyle = o.color;
        ctx.lineWidth = o.hover ? 2 : 1;
        ctx.setLineDash(typeof src === 'string' ? CONSTRUCTION_DASH : []);
        ctx.stroke();
        if (src === 'missing') {
            const m = v.toScreen({ x: (c[0].x + c[2].x) / 2, y: (c[0].y + c[2].y) / 2 });
            ctx.fillStyle = o.color;
            ctx.font = '12px sans-serif';
            ctx.textAlign = 'center';
            ctx.fillText('Image missing: ' + (rec?.path ?? rec?.name ?? '?'), m.x, m.y - 6);
            ctx.textAlign = 'start';
        }
    }
}
const SEL_BOX_PAD_PX = 4;

// Selection box (dashed), its 8 handles (squares: scale; rotate mode: circles at the
// corners, diamonds at the sides, and the rotation center) and a handle-drag preview.
function drawSelectionBox(ctx: CanvasRenderingContext2D, ed: Editor): void {
    const v = ed.view;
    const pv = ed.xdragShapes();
    if (pv.length) {
        ctx.strokeStyle = COLORS.preview;
        ctx.lineWidth = 1;
        ctx.setLineDash([]);
        ctx.beginPath();
        for (const s of pv) tracePath(ctx, v, s);
        ctx.stroke();
    }
    const bv = ed.boxView();
    if (!bv) return;
    const a = v.toScreen({ x: bv.box.minX, y: bv.box.maxY }), b = v.toScreen({ x: bv.box.maxX, y: bv.box.minY });
    ctx.strokeStyle = COLORS.selBox;
    ctx.lineWidth = 1;
    ctx.setLineDash([4, 3]);
    // Drawn a few pixels outside, so it never covers the geometry (a flat box lies on its line).
    const pad = SEL_BOX_PAD_PX;
    ctx.strokeRect(Math.round(a.x) - pad + 0.5, Math.round(a.y) - pad + 0.5, Math.round(b.x - a.x) + 2 * pad,
        Math.round(b.y - a.y) + 2 * pad);
    ctx.setLineDash([]);
    const r = HANDLE_PX;
    for (const h of bv.handles) {
        const sp = v.toScreen(h.p);
        const [ox, oy] = handleOffset(h.id);
        const x = Math.round(sp.x + ox) + 0.5, y = Math.round(sp.y + oy) + 0.5;
        ctx.fillStyle = COLORS.selBoxFill;
        ctx.strokeStyle = COLORS.selBox;
        ctx.beginPath();
        if (h.id === 'center') {
            ctx.arc(x, y, r, 0, 2 * Math.PI);
            ctx.moveTo(x - r - 4, y);
            ctx.lineTo(x + r + 4, y);
            ctx.moveTo(x, y - r - 4);
            ctx.lineTo(x, y + r + 4);
        } else if (bv.mode === 'scale') {
            ctx.rect(x - r, y - r, 2 * r, 2 * r);
        } else if (isCorner(h.id)) {
            // Rotate: a round handle with an arc arrow around the corner (owner 2026-12-13).
            ctx.arc(x, y, r, 0, 2 * Math.PI);
            ctx.fill();
            ctx.stroke();
            drawRotateArrow(ctx, x, y, ox, oy);
            continue;
        } else {
            ctx.moveTo(x, y - r - 1); // Skew
            ctx.lineTo(x + r + 1, y);
            ctx.lineTo(x, y + r + 1);
            ctx.lineTo(x - r - 1, y);
            ctx.closePath();
        }
        ctx.fill();
        ctx.stroke();
    }
}

const CULL_MARGIN_PX = 40;

export function render(ctx: CanvasRenderingContext2D, ed: Editor, dpr: number, now = Date.now()): void {
    const v = ed.view;
    const d = ed.drawing;
    // Entities of flashing (refused) constraints are drawn red for a moment.
    const flashEnts = new Set<number>();
    const flashPts = new Set<number>();
    for (const cid of ed.solve.flashing(now)) {
        const c = d.constraint(cid);
        if (!c) continue;
        for (const e of constraintEntityRefs(c)) flashEnts.add(e);
        for (const p of constraintPointRefs(c)) flashPts.add(p);
    }
    const picked = ed.tool instanceof PickTool ? ed.tool.pickedIds() : { entities: [], points: [] };
    const pickedEnts = new Set(picked.entities);
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.fillStyle = ed.editGroup !== null || ed.partCmds.edit ? (lightPaper ? EDITING_LIGHT : COLORS.editing) : COLORS.background;
    ctx.fillRect(0, 0, v.width, v.height);
    if (ed.print) { // Print preview (Phase 17): the sheets and the drawing as printed, nothing else
        ctx.setTransform(baseMatrix(ed, dpr));
        drawPrintPreview(ctx, v, d, ed.print);
        return;
    }
    drawBackdrop(ctx, ed, dpr);
    const base = baseMatrix(ed, dpr);
    ctx.setTransform(base);
    if (ed.gridOn) drawGrid(ctx, ed);
    if (ed.axesOn) drawAxes(ctx, ed, pickedEnts);

    // Selected entities: a halo underneath, then the entity in its own style (so layer
    // color, linetype and lineweight stay visible), then its nodes.
    const nodes: Pt[] = [];
    const nodesOn = ed.nodesOn; // Double-clicked: vertices to drag
    const handles: [Pt, Pt][] = []; // Control polygon / Bezier handle lines of selected curves
    // Only entities in view (spatial index, SPEC 17), in draw order; the margin covers
    // halos and wide lines.
    const vb = v.visibleBox(), mg = v.px(CULL_MARGIN_PX);
    const inView = drawingIndex(d, 'entities').query({ minX: vb.minX - mg, minY: vb.minY - mg, maxX: vb.maxX + mg, maxY: vb.maxY + mg });
    for (const id of inView) {
        const e = ed.previewEnt?.id === id ? ed.previewEnt : d.entity(id); // Text dialog: as it will be
        if (!e || !ed.isVisible(e.id)) continue;
        const layer = d.layer(e.layer);
        const sel = ed.selection.has(e.id);
        const hov = ed.hover === e.id;
        ctx.globalAlpha = ed.isDimmed(e.id) ? DIMMED_ALPHA : 1; // Outside the group being edited
        if (e.type === 'partRef') {
            const st = ed.stateColors ? ed.solve.entityState(e.id) : 'free';
            const flashing = flashEnts.has(e.id) || entityPointIds(e).some((p) => flashPts.has(p));
            drawInstance(ctx, d, v, base, e, {
                halo: pickedEnts.has(e.id) ? COLORS.pick : sel ? COLORS.selectHalo : null, haloW: 5, hover: hov,
                state: flashing || st === 'conflict' ? COLORS.conflict : st === 'redundant' ? COLORS.redundant
                    : st === 'full' ? COLORS.full : null,
            });
            if (sel) nodes.push(P(d, e.b));
            continue;
        }
        if (e.type === 'image') {
            drawImageEnt(ctx, d, v, base, e, {
                halo: pickedEnts.has(e.id) ? COLORS.pick : sel ? COLORS.selectHalo : null, hover: hov,
                color: screenColor(e, layer),
            });
            if (sel && nodesOn) nodes.push(P(d, e.p));
            continue;
        }
        const s = entityShape(d, e);
        const cons = isConstruction(e, layer); // One pixel wide, a darker shade
        const w = cons ? 1 : Math.max(1, effectiveLineweight(e, layer) * v.scale);
        // Picked polyline segments (constraint tools) get the halo on that segment only.
        const pickedParts = e.type === 'polyline' && s.k === 'path'
            ? s.parts.filter((_, i) => pickedEnts.has(e.segs[i]?.id ?? 0)) : [];
        if (pickedEnts.has(e.id) || pickedParts.length) {
            ctx.beginPath();
            if (pickedParts.length) for (const q of pickedParts) tracePath(ctx, v, q); else tracePath(ctx, v, s);
            ctx.strokeStyle = COLORS.pick;
            setWidth(ctx, w + 5);
            ctx.setLineDash([]);
            ctx.stroke();
        }
        if (sel) {
            ctx.beginPath();
            tracePath(ctx, v, s);
            ctx.strokeStyle = COLORS.selectHalo;
            setWidth(ctx, w + 5);
            ctx.setLineDash([]);
            ctx.stroke();
            if (nodesOn) for (const pid of entityPointIds(e)) nodes.push(P(d, pid));
            if (nodesOn && e.type === 'spline') for (let i = 0; i + 1 < e.poles.length; i++) handles.push([P(d, e.poles[i] ?? 0), P(d, e.poles[i + 1] ?? 0)]);
            if (nodesOn && e.type === 'polyline') {
                e.segs.forEach((g, i) => {
                    if (g.k !== 'cubic') return;
                    const a = e.v[i] ?? 0, b = e.v[(i + 1) % e.v.length] ?? 0;
                    handles.push([P(d, a), P(d, g.h1)], [P(d, b), P(d, g.h2)]);
                });
            }
        }
        const colorOf = (id: number, pts: readonly number[]): string => {
            const state = ed.stateColors ? ed.solve.entityState(id) : 'free';
            const flashing = flashEnts.has(id) || pts.some((p) => flashPts.has(p));
            return flashing || state === 'conflict' ? COLORS.conflict : state === 'redundant' ? COLORS.redundant
                : state === 'full' ? (cons ? constructionColor(COLORS.full, lightPaper) : COLORS.full)
                    : cons ? consColor(e, layer) : screenColor(e, layer);
        };
        setWidth(ctx, hov ? w + 1.5 : w);
        ctx.setLineDash(cons ? CONSTRUCTION_DASH : dashFor(effectiveLinetype(e, layer),
            v.scale * d.settings.ltscale * e.ltscale));
        // A polyline's segments are solved (and colored) one by one.
        const segColors = e.type === 'polyline' && s.k === 'path'
            ? e.segs.map((_, i) => { const sv = segView(e, i); return colorOf(sv.id, entityPointIds(sv)); }) : null;
        if (segColors && s.k === 'path' && segColors.some((c) => c !== segColors[0])) {
            s.parts.forEach((q, i) => {
                ctx.beginPath();
                tracePath(ctx, v, q);
                ctx.strokeStyle = segColors[i] ?? screenColor(e, layer);
                ctx.stroke();
            });
        } else if (e.type === 'text') {
            // Glyphs: outline fonts filled, single-line fonts stroked; no font at all: the box.
            const lay = textLayout(d, e);
            const col = colorOf(e.id, entityPointIds(e));
            ctx.beginPath();
            for (const g of lay.paths) tracePath(ctx, v, { k: 'path', parts: g.parts, closed: g.closed });
            if (lay.paths.length === 0) tracePath(ctx, v, s);
            ctx.setLineDash(lay.paths.length === 0 ? CONSTRUCTION_DASH : []);
            if (lay.kind === 'outline' && lay.paths.length) {
                ctx.fillStyle = col;
                ctx.fill('nonzero');
                if (hov) {
                    ctx.strokeStyle = col;
                    ctx.lineWidth = 1;
                    ctx.stroke();
                }
            } else {
                ctx.strokeStyle = col;
                ctx.stroke();
            }
        } else {
            ctx.beginPath();
            tracePath(ctx, v, s);
            ctx.strokeStyle = segColors?.[0] ?? colorOf(e.id, entityPointIds(e));
            ctx.stroke();
        }
    }
    ctx.globalAlpha = 1;
    setWidth(ctx, 1); // Square ends for everything else
    drawLocks(ctx, ed, inView);
    for (const pid of picked.points) {
        const p = d.point(pid);
        if (p) nodes.push(p);
    }
    if (handles.length) {
        ctx.beginPath();
        for (const [a, b] of handles) {
            const sa = v.toScreen(a), sb = v.toScreen(b);
            ctx.moveTo(sa.x, sa.y);
            ctx.lineTo(sb.x, sb.y);
        }
        ctx.strokeStyle = COLORS.node;
        ctx.lineWidth = 1;
        ctx.setLineDash([4, 3]);
        ctx.stroke();
        ctx.setLineDash([]);
    }
    drawNodes(ctx, v, nodes, ed.hoverNode);
    // Selected nodes: filled in the selection color.
    for (const pid of ed.selectedPoints) {
        const p = d.point(pid);
        if (!p) continue;
        const sp = v.toScreen(p);
        const x = Math.round(sp.x) + 0.5, y = Math.round(sp.y) + 0.5, h = NODE_HALF + 1;
        ctx.fillStyle = COLORS.nodeSelected;
        ctx.strokeStyle = COLORS.hover;
        ctx.lineWidth = 1;
        ctx.setLineDash([]);
        ctx.fillRect(x - h, y - h, 2 * h, 2 * h);
        ctx.strokeRect(x - h, y - h, 2 * h, 2 * h);
    }
    drawOverlays(ctx, ed);
    drawAnnots(ctx, ed, ed.annots(), now);

    const tool = ed.tool;
    if (tool instanceof PickTool && ed.hoverNode) drawNodes(ctx, v, [ed.hoverNode], ed.hoverNode);
    if (tool instanceof PickTool) { // Measure: the line between the nearest points
        ctx.strokeStyle = COLORS.preview;
        ctx.lineWidth = 1;
        ctx.setLineDash([6, 4]);
        ctx.beginPath();
        for (const s of tool.dashed()) tracePath(ctx, v, s);
        ctx.stroke();
        ctx.setLineDash([]);
        for (const t of tool.tags()) drawTag(ctx, v.toScreen(t.p), t.text);
        const g = tool.ghost();
        if (g) drawGhost(ctx, ed, g, dimText(d, g, ed.paramValues(), d.settings.precision));
    }
    if (tool && !(tool instanceof PickTool)) {
        ctx.strokeStyle = COLORS.preview;
        ctx.lineWidth = 1;
        ctx.setLineDash([]);
        ctx.beginPath();
        for (const s of tool.preview()) tracePath(ctx, v, s);
        ctx.stroke();
        ctx.setLineDash([6, 4]);
        ctx.beginPath();
        for (const s of tool.dashed()) tracePath(ctx, v, s);
        ctx.stroke();
        ctx.setLineDash([]);
        ctx.strokeStyle = COLORS.conflict;
        ctx.lineWidth = 4;
        ctx.beginPath();
        for (const s of tool.marked()) tracePath(ctx, v, s);
        ctx.stroke();
        ctx.lineWidth = 1;
        ctx.strokeStyle = COLORS.preview;
        drawCornerRays(ctx, ed);
        drawSegmentGuide(ctx, ed);
        const z = v.toScreen(ed.relZero);
        ctx.strokeStyle = COLORS.relZero;
        ctx.beginPath();
        ctx.arc(z.x, z.y, 4, 0, 2 * Math.PI);
        ctx.moveTo(z.x - 7, z.y);
        ctx.lineTo(z.x + 7, z.y);
        ctx.moveTo(z.x, z.y - 7);
        ctx.lineTo(z.x, z.y + 7);
        ctx.stroke();
        ctx.fillStyle = COLORS.openEnd; // Free ends near the cursor (Phase 16)
        for (const e of ed.openEnds()) {
            const p = v.toScreen(e.p);
            ctx.beginPath();
            ctx.arc(p.x, p.y, 4, 0, 2 * Math.PI);
            ctx.fill();
        }
        if (ed.snapped) drawSnapMarker(ctx, v.toScreen(ed.snapped.p), ed.snapped.type);
    }

    drawSelectionBox(ctx, ed);
    if (ed.autoPreview) drawFoundMarks(ctx, v, ed.autoPreview);
    if (ed.fitPreview) {
        ctx.strokeStyle = COLORS.preview;
        ctx.lineWidth = 2;
        ctx.setLineDash([]);
        ctx.beginPath();
        for (const s of ed.fitPreview) tracePath(ctx, v, s);
        ctx.stroke();
        ctx.lineWidth = 1;
    }

    if (ed.boxDrag) {
        const a = v.toScreen(ed.boxDrag.startWorld), b = ed.boxDrag.endScreen;
        const crossing = b.x < a.x;
        ctx.strokeStyle = crossing ? COLORS.crossingBox : COLORS.windowBox;
        ctx.fillStyle = crossing ? 'rgba(64,192,64,0.12)' : 'rgba(64,128,255,0.12)';
        ctx.lineWidth = 1;
        ctx.setLineDash(crossing ? [4, 3] : []);
        ctx.beginPath();
        ctx.rect(Math.min(a.x, b.x), Math.min(a.y, b.y), Math.abs(b.x - a.x), Math.abs(b.y - a.y));
        ctx.fill();
        ctx.stroke();
    }
}

// A small padlock on each locked object: images, texts and instances at the top right
// corner of their box, curves at their middle. Not on objects too small to carry one.
function drawLocks(ctx: CanvasRenderingContext2D, ed: Editor, ids: readonly Id[]): void {
    const v = ed.view, d = ed.drawing;
    for (const id of ids) {
        const e = ed.previewEnt?.id === id ? ed.previewEnt : d.entity(id);
        if (!e?.locked || !ed.isVisible(id)) continue;
        const b = entityBox(d, e);
        if (Math.max(b.maxX - b.minX, b.maxY - b.minY) * v.scale < LOCK_MIN_PX) continue;
        let p: Pt;
        if (e.type === 'image' || e.type === 'text' || e.type === 'partRef') {
            const c = v.toScreen({ x: b.maxX, y: b.maxY });
            p = { x: c.x - 12, y: c.y + 12 };
        } else {
            const s = entityShape(d, e), part = s.k === 'path' ? s.parts[Math.floor(s.parts.length / 2)] : s;
            const m = part ? shapeSamples(part, 2)[1] : undefined;
            p = v.toScreen(m ?? { x: b.maxX, y: b.maxY });
        }
        ctx.setLineDash([]);
        ctx.fillStyle = COLORS.lockBack;
        ctx.beginPath();
        ctx.arc(p.x, p.y, 10, 0, 2 * Math.PI);
        ctx.fill();
        ctx.fillStyle = ctx.strokeStyle = COLORS.lock;
        ctx.lineWidth = 1.6;
        ctx.beginPath();
        ctx.arc(p.x, p.y - 1.5, 3, Math.PI, 2 * Math.PI);
        ctx.stroke();
        ctx.fillRect(p.x - 4.5, p.y - 1.5, 9, 6.5);
    }
}
const LOCK_MIN_PX = 24;

// Radius of the angle arc next to the segment being drawn (the value boxes use it too).
export const guideRadius = (len: number): number => Math.max(24, Math.min(GUIDE_R_PX, len * 0.6));
const GUIDE_R_PX = 56;
// Side of the segment for its length (screen, unit normal): away from the angle's arc.
export const guideNormal = (u: Pt, sweep: number): Pt => (sweep >= 0 ? { x: u.y, y: -u.x } : { x: -u.y, y: u.x });

// Length and angle of the segment being drawn: a dimension line beside it, and an arc
// from the X axis (or from the previous segment going on) to it.
function drawSegmentGuide(ctx: CanvasRenderingContext2D, ed: Editor): void {
    const g = ed.drawGuide();
    if (g?.k === 'arc') drawArcGuide(ctx, ed, g);
    if (g?.k !== 'line') return;
    const v = ed.view, a = v.toScreen(g.a), b = v.toScreen(g.b);
    const L = Math.hypot(b.x - a.x, b.y - a.y);
    if (L < 8) return;
    const r = guideRadius(L), from = -g.from, to = -(g.from + g.sweep); // Screen Y is flipped
    const { x: nx, y: ny } = guideNormal({ x: (b.x - a.x) / L, y: (b.y - a.y) / L }, g.sweep), o = 10;
    ctx.strokeStyle = COLORS.overlay;
    ctx.lineWidth = 1;
    ctx.setLineDash([4, 3]);
    ctx.beginPath();
    ctx.moveTo(a.x, a.y);
    ctx.lineTo(a.x + (r + 16) * Math.cos(from), a.y + (r + 16) * Math.sin(from));
    ctx.stroke();
    ctx.setLineDash([]);
    ctx.beginPath();
    ctx.arc(a.x, a.y, r, from, to, true);
    ctx.stroke();
    ctx.beginPath(); // Dimension line of the length
    ctx.moveTo(a.x + nx * (o + 4), a.y + ny * (o + 4));
    ctx.lineTo(a.x, a.y);
    ctx.moveTo(b.x + nx * (o + 4), b.y + ny * (o + 4));
    ctx.lineTo(b.x, b.y);
    ctx.moveTo(a.x + nx * o, a.y + ny * o);
    ctx.lineTo(b.x + nx * o, b.y + ny * o);
    ctx.stroke();
    ctx.strokeStyle = COLORS.preview;
}

// An arc being drawn: its radius to the middle of the arc, lines from the center to both ends
// and the angle between them.
function drawArcGuide(ctx: CanvasRenderingContext2D, ed: Editor, g: ArcGuide): void {
    const v = ed.view, r = v.scale * g.r;
    if (r < 8 || r > GUIDE_R_MAX_PX) return; // Nearly straight: the center is far away
    const c = v.toScreen(g.c), to = (dir: number, d: number): [number, number] => [c.x + d * Math.cos(dir), c.y - d * Math.sin(dir)];
    const mid = g.from + g.sweep / 2;
    ctx.strokeStyle = COLORS.overlay;
    ctx.lineWidth = 1;
    ctx.setLineDash([4, 3]);
    ctx.beginPath();
    for (const dir of [g.from, g.from + g.sweep]) {
        ctx.moveTo(c.x, c.y);
        ctx.lineTo(...to(dir, r));
    }
    ctx.stroke();
    ctx.setLineDash([]);
    ctx.beginPath();
    ctx.arc(c.x, c.y, Math.min(guideRadius(r), r * 0.6), -g.from, -(g.from + g.sweep), g.sweep > 0);
    ctx.stroke();
    ctx.beginPath(); // Radius, with an arrow at the arc
    ctx.moveTo(c.x, c.y);
    const [tx, ty] = to(mid, r);
    ctx.lineTo(tx, ty);
    for (const s of [-1, 1]) {
        ctx.moveTo(tx, ty);
        ctx.lineTo(tx - 9 * Math.cos(mid + s * 0.35), ty + 9 * Math.sin(mid + s * 0.35));
    }
    ctx.moveTo(c.x - 4, c.y);
    ctx.lineTo(c.x + 4, c.y);
    ctx.moveTo(c.x, c.y - 4);
    ctx.lineTo(c.x, c.y + 4);
    ctx.stroke();
}
const GUIDE_R_MAX_PX = 20000;

// Bisectors where the line starts: a short dashed line each; the one snapped to goes on past
// the cursor.
function drawCornerRays(ctx: CanvasRenderingContext2D, ed: Editor): void {
    const c = ed.corner(), on = ed.onBisector();
    if (!c) return;
    const v = ed.view, a = v.toScreen(c.p), s = ed.snapped ? v.toScreen(ed.snapped.p) : a;
    ctx.strokeStyle = COLORS.snap;
    ctx.setLineDash([2, 5]);
    ctx.beginPath();
    for (const r of c.rays) {
        const len = 60 + (on && on.l1 === r.l1 && on.l2 === r.l2 ? Math.hypot(s.x - a.x, s.y - a.y) : 0);
        ctx.moveTo(a.x, a.y);
        ctx.lineTo(a.x + len * Math.cos(r.dir), a.y - len * Math.sin(r.dir));
    }
    ctx.stroke();
    ctx.setLineDash([]);
}

// Auto-constrain preview (Phase 12): a ring for merged points, a letter for the others.
const FOUND_TEXT: Readonly<Record<FoundKind, string>> = { coincident: '', hor: 'H', ver: 'V', tan: 'T', eq: '=' };
function drawFoundMarks(ctx: CanvasRenderingContext2D, v: View, marks: readonly { kind: FoundKind; at: Pt }[]): void {
    ctx.save();
    ctx.lineWidth = 1.5;
    ctx.strokeStyle = '#ff9a3c';
    ctx.fillStyle = '#ff9a3c';
    ctx.font = 'bold 11px sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    for (const m of marks) {
        const s = v.toScreen(m.at);
        if (m.kind === 'coincident') {
            ctx.beginPath();
            ctx.arc(s.x, s.y, 5, 0, 2 * Math.PI);
            ctx.stroke();
        } else ctx.fillText(FOUND_TEXT[m.kind], s.x, s.y - 9);
    }
    ctx.restore();
}

// Arc arrow outside a rotate corner handle at (x, y); (ox, oy) points away from the box.
function drawRotateArrow(ctx: CanvasRenderingContext2D, x: number, y: number, ox: number, oy: number): void {
    const R = HANDLE_PX + 5;
    const mid = Math.atan2(oy, ox); // Screen angle pointing out of the box
    const a0 = mid - Math.PI / 4, a1 = mid + Math.PI / 4;
    ctx.beginPath();
    ctx.arc(x, y, R, a0, a1);
    // Arrow heads at both ends, along the arc.
    for (const [a, dir] of [[a0, -1], [a1, 1]] as const) {
        const px = x + R * Math.cos(a), py = y + R * Math.sin(a);
        const tx = -Math.sin(a) * dir, ty = Math.cos(a) * dir; // Tangent, pointing along the arrow
        const nx = Math.cos(a), ny = Math.sin(a);
        ctx.moveTo(px + tx * 4, py + ty * 4);
        ctx.lineTo(px - tx * 1 + nx * 3, py - ty * 1 + ny * 3);
        ctx.moveTo(px + tx * 4, py + ty * 4);
        ctx.lineTo(px - tx * 1 - nx * 3, py - ty * 1 - ny * 3);
    }
    ctx.stroke();
}
