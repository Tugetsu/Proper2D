// Canvas 2D renderer. Reads the editor state; owns no state.

import type { Editor } from '../app/editor';
import { HANDLE_PX, handleOffset, isCorner } from '../app/transformBox';
import { constraintEntityRefs, constraintPointRefs } from '../core/constraints';
import { PickTool } from '../tools/pick';
import { drawAnnots } from './annotDraw';
import { effectiveColor, effectiveLinetype, effectiveLineweight, entityShape, isConstruction, P } from '../core/entities';
import { textLayout } from '../core/text';
import { curveAt, curveDeriv, curveStart, type Cubic } from '../core/curve';
import { partStart, type PathPart, type Shape } from '../core/geom';
import { linetypeDef } from '../core/linetypes';
import { entityPointIds, segView, type Pt } from '../core/types';
import type { SnapType } from '../snap/snap';
import { GRID_MIN_PX, gridSpacing } from './grid';
import type { View } from './view';

export const COLORS = {
    background: '#000000',
    gridMinor: '#1c1c1c',
    gridMajor: '#343434',
    axisX: '#a03030',
    axisY: '#30a030',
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
} as const;

const CONSTRUCTION_DASH = [6, 4];
const MIN_DASH_PX = 3; // Shortest dash / gap on screen: a zoomed-out pattern grows to this (never solid)

function tracePath(ctx: CanvasRenderingContext2D, v: View, s: Shape): void {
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

function traceCubic(ctx: CanvasRenderingContext2D, v: View, q: Cubic): void {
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
    const v = ed.view;
    const g = gridSpacing(v.scale, GRID_MIN_PX, ed.drawing.settings.grid);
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

function drawOrigin(ctx: CanvasRenderingContext2D, v: View): void {
    // Pixel centers: crisp 1 px axes, as the grid lines.
    const s = v.toScreen({ x: 0, y: 0 });
    const o = { x: Math.round(s.x) + 0.5, y: Math.round(s.y) + 0.5 };
    ctx.lineWidth = 1;
    ctx.setLineDash([]);
    ctx.strokeStyle = COLORS.axisX;
    ctx.beginPath();
    ctx.moveTo(o.x, o.y);
    ctx.lineTo(o.x + 20, o.y);
    ctx.stroke();
    ctx.strokeStyle = COLORS.axisY;
    ctx.beginPath();
    ctx.moveTo(o.x, o.y);
    ctx.lineTo(o.x, o.y - 20);
    ctx.stroke();
}

function drawSnapMarker(ctx: CanvasRenderingContext2D, p: Pt, type: SnapType): void {
    const r = 5;
    ctx.strokeStyle = COLORS.snap;
    ctx.lineWidth = 1.5;
    ctx.setLineDash([]);
    ctx.beginPath();
    switch (type) {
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

const DIMMED_ALPHA = 0.3;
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
            ctx.arc(x, y, r, 0, 2 * Math.PI); // Rotate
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
    ctx.fillStyle = COLORS.background;
    ctx.fillRect(0, 0, v.width, v.height);
    if (ed.gridOn) drawGrid(ctx, ed);
    drawOrigin(ctx, v);

    // Selected entities: a halo underneath, then the entity in its own style (so layer
    // color, linetype and lineweight stay visible), then its nodes.
    const nodes: Pt[] = [];
    const handles: [Pt, Pt][] = []; // Control polygon / Bezier handle lines of selected curves
    for (const e of d.entities()) {
        if (!ed.isVisible(e.id)) continue;
        const layer = d.layer(e.layer);
        const s = entityShape(d, e);
        const sel = ed.selection.has(e.id);
        const hov = ed.hover === e.id;
        ctx.globalAlpha = ed.isDimmed(e.id) ? DIMMED_ALPHA : 1; // Outside the group being edited
        const w = Math.max(1, effectiveLineweight(e, layer) * v.scale);
        // Picked polyline segments (constraint tools) get the halo on that segment only.
        const pickedParts = e.type === 'polyline' && s.k === 'path'
            ? s.parts.filter((_, i) => pickedEnts.has(e.segs[i]?.id ?? 0)) : [];
        if (pickedEnts.has(e.id) || pickedParts.length) {
            ctx.beginPath();
            if (pickedParts.length) for (const q of pickedParts) tracePath(ctx, v, q); else tracePath(ctx, v, s);
            ctx.strokeStyle = COLORS.pick;
            ctx.lineWidth = w + 5;
            ctx.setLineDash([]);
            ctx.stroke();
        }
        if (sel) {
            ctx.beginPath();
            tracePath(ctx, v, s);
            ctx.strokeStyle = COLORS.selectHalo;
            ctx.lineWidth = w + 5;
            ctx.setLineDash([]);
            ctx.stroke();
            for (const pid of entityPointIds(e)) nodes.push(P(d, pid));
            if (e.type === 'spline') for (let i = 0; i + 1 < e.poles.length; i++) handles.push([P(d, e.poles[i] ?? 0), P(d, e.poles[i + 1] ?? 0)]);
            if (e.type === 'polyline') {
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
                : state === 'full' ? COLORS.full : effectiveColor(e, layer);
        };
        ctx.lineWidth = hov ? w + 1.5 : w;
        ctx.setLineDash(isConstruction(e, layer) ? CONSTRUCTION_DASH : dashFor(effectiveLinetype(e, layer),
            v.scale * d.settings.ltscale * e.ltscale));
        // A polyline's segments are solved (and colored) one by one.
        const segColors = e.type === 'polyline' && s.k === 'path'
            ? e.segs.map((_, i) => { const sv = segView(e, i); return colorOf(sv.id, entityPointIds(sv)); }) : null;
        if (segColors && s.k === 'path' && segColors.some((c) => c !== segColors[0])) {
            s.parts.forEach((q, i) => {
                ctx.beginPath();
                tracePath(ctx, v, q);
                ctx.strokeStyle = segColors[i] ?? effectiveColor(e, layer);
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
    if (tool && !(tool instanceof PickTool)) {
        ctx.strokeStyle = COLORS.preview;
        ctx.lineWidth = 1;
        ctx.setLineDash([]);
        ctx.beginPath();
        for (const s of tool.preview()) tracePath(ctx, v, s);
        ctx.stroke();
        const z = v.toScreen(ed.relZero);
        ctx.strokeStyle = COLORS.relZero;
        ctx.beginPath();
        ctx.arc(z.x, z.y, 4, 0, 2 * Math.PI);
        ctx.moveTo(z.x - 7, z.y);
        ctx.lineTo(z.x + 7, z.y);
        ctx.moveTo(z.x, z.y - 7);
        ctx.lineTo(z.x, z.y + 7);
        ctx.stroke();
        if (ed.snapped) drawSnapMarker(ctx, v.toScreen(ed.snapped.p), ed.snapped.type);
    }

    drawSelectionBox(ctx, ed);

    if (ed.boxDrag) {
        const a = ed.boxDrag.startScreen, b = ed.boxDrag.endScreen;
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
