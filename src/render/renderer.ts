// Canvas 2D renderer. Reads the editor state; owns no state.

import type { Editor } from '../app/editor';
import { effectiveColor, effectiveLinetype, effectiveLineweight, entityShape, isConstruction, P } from '../core/entities';
import type { Shape } from '../core/geom';
import { linetypeDef, patternLength } from '../core/linetypes';
import { entityPointIds, type Pt } from '../core/types';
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
    hover: '#ffffff',
    preview: '#e0e080',
    snap: '#ffcc00',
    relZero: '#ff4040',
    windowBox: '#4080ff',
    crossingBox: '#40c040',
} as const;

const CONSTRUCTION_DASH = [6, 4];
const MIN_DASH_PX = 2; // Patterns shorter than this on screen are drawn solid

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
    }
}

function dashFor(linetype: string, scale: number): number[] {
    const def = linetypeDef(linetype);
    if (!def || def.pattern.length === 0) return [];
    if (patternLength(def.pattern) * scale < MIN_DASH_PX * def.pattern.length) return [];
    return def.pattern.map((x) => (x === 0 ? 1 : Math.abs(x) * scale));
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

export function render(ctx: CanvasRenderingContext2D, ed: Editor, dpr: number): void {
    const v = ed.view;
    const d = ed.drawing;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.fillStyle = COLORS.background;
    ctx.fillRect(0, 0, v.width, v.height);
    if (ed.gridOn) drawGrid(ctx, ed);
    drawOrigin(ctx, v);

    // Selected entities: a halo underneath, then the entity in its own style (so layer
    // color, linetype and lineweight stay visible), then its nodes.
    const nodes: Pt[] = [];
    for (const e of d.entities()) {
        if (!ed.isVisible(e.id)) continue;
        const layer = d.layer(e.layer);
        const s = entityShape(d, e);
        const sel = ed.selection.has(e.id);
        const hov = ed.hover === e.id;
        const w = Math.max(1, effectiveLineweight(e, layer) * v.scale);
        if (sel) {
            ctx.beginPath();
            tracePath(ctx, v, s);
            ctx.strokeStyle = COLORS.selectHalo;
            ctx.lineWidth = w + 5;
            ctx.setLineDash([]);
            ctx.stroke();
            for (const pid of entityPointIds(e)) nodes.push(P(d, pid));
        }
        ctx.beginPath();
        tracePath(ctx, v, s);
        ctx.strokeStyle = effectiveColor(e, layer);
        ctx.lineWidth = hov ? w + 1.5 : w;
        ctx.setLineDash(isConstruction(e, layer) ? CONSTRUCTION_DASH : dashFor(effectiveLinetype(e, layer), v.scale));
        ctx.stroke();
    }
    drawNodes(ctx, v, nodes, ed.hoverNode);

    const tool = ed.tool;
    if (tool) {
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
