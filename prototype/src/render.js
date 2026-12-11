// Canvas rendering. World coordinates are mm with Y up.

import { arcGeom, lineGeom, DIM_TYPES } from './model.js';
import { fmt, isPlainNumber } from './expr.js';

export const COL = {
    bg: '#1b1d21',
    gridMinor: '#24272c',
    gridMajor: '#2e3238',
    axis: '#46505e',
    geom: '#e6e6e6',
    geomFull: '#7ee787',
    constr: '#5b8fe0',
    sel: '#ffb000',
    hover: '#fff27a',
    bad: '#ff4b4b',
    point: '#9aa4b0',
    glyph: '#8fd18f',
    glyphBg: '#1f2a1f',
    dim: '#7cc4ff',
    preview: '#c0c0c0',
    snap: '#ff7ad9',
};

export class View {
    constructor() {
        this.cx = 0; // world point at canvas center
        this.cy = 0;
        this.scale = 4; // px per mm
        this.w = 800;
        this.h = 600;
    }
    toScreen(x, y) {
        return [(x - this.cx) * this.scale + this.w / 2, this.h / 2 - (y - this.cy) * this.scale];
    }
    toWorld(sx, sy) {
        return [(sx - this.w / 2) / this.scale + this.cx, (this.h / 2 - sy) / this.scale + this.cy];
    }
    zoomAt(sx, sy, f) {
        const [wx, wy] = this.toWorld(sx, sy);
        this.scale = Math.min(1e5, Math.max(1e-3, this.scale * f));
        const [wx2, wy2] = this.toWorld(sx, sy);
        this.cx += wx - wx2;
        this.cy += wy - wy2;
    }
    // Minor grid step in mm: 1, 2, 5 x 10^n with at least 12 px spacing.
    gridStep() {
        const target = 12 / this.scale;
        const e = Math.pow(10, Math.floor(Math.log10(target)));
        for (const m of [1, 2, 5, 10]) {
            if (m * e >= target) return m * e;
        }
        return 10 * e;
    }
}

// Anchor (world) for a dimension label before the user offset is applied.
export function dimAnchor(doc, c) {
    const P = (id) => doc.points[id];
    switch (c.type) {
        case 'dist':
        case 'hdist':
        case 'vdist': {
            const a = P(c.a), b = P(c.b);
            return [(a.x + b.x) / 2, (a.y + b.y) / 2];
        }
        case 'pldist': {
            const p = P(c.p);
            const f = footOnLine(doc, c.p, c.l);
            return [(p.x + f[0]) / 2, (p.y + f[1]) / 2];
        }
        case 'rad':
        case 'dia': {
            const e = doc.ents[c.e];
            const ctr = P(e.c);
            return [ctr.x, ctr.y];
        }
        case 'ang': {
            const i = lineIntersection(doc, c.l1, c.l2);
            return i;
        }
    }
    return [0, 0];
}

export function footOnLine(doc, pid, lid) {
    const p = doc.points[pid];
    const g = lineGeom(doc, doc.ents[lid]);
    const dx = g.x2 - g.x1, dy = g.y2 - g.y1;
    const L2 = dx * dx + dy * dy || 1e-12;
    const t = ((p.x - g.x1) * dx + (p.y - g.y1) * dy) / L2;
    return [g.x1 + t * dx, g.y1 + t * dy];
}

export function lineIntersection(doc, l1, l2) {
    const a = lineGeom(doc, doc.ents[l1]);
    const b = lineGeom(doc, doc.ents[l2]);
    const d1x = a.x2 - a.x1, d1y = a.y2 - a.y1;
    const d2x = b.x2 - b.x1, d2y = b.y2 - b.y1;
    const den = d1x * d2y - d1y * d2x;
    if (Math.abs(den) < 1e-12) {
        return [(a.x1 + a.x2 + b.x1 + b.x2) / 4, (a.y1 + a.y2 + b.y1 + b.y2) / 4];
    }
    const t = ((b.x1 - a.x1) * d2y - (b.y1 - a.y1) * d2x) / den;
    return [a.x1 + t * d1x, a.y1 + t * d1y];
}

export function dimLabelPos(doc, c) {
    const [ax, ay] = dimAnchor(doc, c);
    const lab = c.lab || { x: 0, y: 0 };
    return [ax + lab.x, ay + lab.y];
}

export function dimText(c, values, evalFn) {
    let v;
    try {
        v = evalFn(c.expr, values);
    } catch (e) {
        return '?? ' + c.expr;
    }
    let s;
    if (c.type === 'rad') s = 'R' + fmt(v);
    else if (c.type === 'dia') s = '\u00D8' + fmt(v);
    else if (c.type === 'ang') s = fmt(v) + '\u00B0';
    else s = fmt(v);
    if (!isPlainNumber(c.expr)) s += '  (' + c.expr + ')';
    return s;
}

const GLYPH = {
    hor: 'H', ver: 'V', par: '//', perp: '_|_', eq: '=', tan: 'T', on: 'o', mid: 'M', sym: 'S', lock: 'fix',
};

// st: {doc, values, view, sel:Set, hover, bad:Set(conIds), warn:Set(conIds), full:boolean,
//      preview:[], snap, box, showCons, evalFn}
// Returns hit boxes for constraint glyphs/labels [{key, x0, y0, x1, y1}] in screen px.
export function render(ctx, st) {
    const { doc, view } = st;
    const hits = [];
    ctx.save();
    ctx.fillStyle = COL.bg;
    ctx.fillRect(0, 0, view.w, view.h);
    drawGrid(ctx, view);

    const S = (x, y) => view.toScreen(x, y);
    const isSel = (k) => st.sel.has(k);
    const entColor = (e) => {
        const k = 'e:' + e.id;
        if (isSel(k)) return COL.sel;
        if (st.hover === k) return COL.hover;
        if (e.cons) return COL.constr;
        return st.full ? COL.geomFull : COL.geom;
    };

    // Entities.
    for (const e of Object.values(doc.ents)) {
        if (e.type === 'point') continue;
        ctx.strokeStyle = entColor(e);
        ctx.lineWidth = isSel('e:' + e.id) || st.hover === 'e:' + e.id ? 2 : 1.25;
        ctx.setLineDash(e.cons ? [6, 4] : []);
        ctx.beginPath();
        if (e.type === 'line') {
            const g = lineGeom(doc, e);
            const [x1, y1] = S(g.x1, g.y1);
            const [x2, y2] = S(g.x2, g.y2);
            ctx.moveTo(x1, y1);
            ctx.lineTo(x2, y2);
        } else if (e.type === 'circle') {
            const c = doc.points[e.c];
            const [x, y] = S(c.x, c.y);
            ctx.arc(x, y, Math.max(0.5, e.r * view.scale), 0, 2 * Math.PI);
        } else if (e.type === 'arc') {
            const g = arcGeom(doc, e);
            const [x, y] = S(g.cx, g.cy);
            // Screen Y is flipped: world CCW becomes screen CW.
            ctx.arc(x, y, Math.max(0.5, g.r * view.scale), -g.a0, -g.a1, true);
        }
        ctx.stroke();
    }
    ctx.setLineDash([]);

    // Points (endpoints, centers, standalone).
    for (const p of Object.values(doc.points)) {
        const [x, y] = S(p.x, p.y);
        const k = 'p:' + p.id;
        if (p.id === '0') {
            ctx.strokeStyle = isSel(k) ? COL.sel : st.hover === k ? COL.hover : '#ff6060';
            ctx.lineWidth = 1.5;
            ctx.beginPath();
            ctx.moveTo(x - 6, y);
            ctx.lineTo(x + 6, y);
            ctx.moveTo(x, y - 6);
            ctx.lineTo(x, y + 6);
            ctx.stroke();
            continue;
        }
        const sz = isSel(k) || st.hover === k ? 3.5 : 2;
        ctx.fillStyle = isSel(k) ? COL.sel : st.hover === k ? COL.hover : COL.point;
        ctx.fillRect(x - sz, y - sz, 2 * sz, 2 * sz);
    }

    // Constraint glyphs and dimensions.
    if (st.showCons) {
        const perEnt = new Map();
        const perPt = new Map();
        const slot = (map, key) => {
            const n = map.get(key) || 0;
            map.set(key, n + 1);
            return n;
        };
        ctx.font = '11px ui-monospace, Consolas, monospace';
        ctx.textBaseline = 'middle';
        for (const c of Object.values(doc.cons)) {
            const k = 'c:' + c.id;
            const bad = st.bad.has(c.id);
            const warn = st.warn.has(c.id);
            const sel = isSel(k);
            const hov = st.hover === k;
            if (DIM_TYPES.has(c.type)) {
                const box = drawDim(ctx, st, c, sel ? COL.sel : hov ? COL.hover : bad ? COL.bad : warn ? '#ffa040' : COL.dim);
                if (box) hits.push({ key: k, ...box });
                continue;
            }
            // Glyph anchor.
            let ax, ay;
            let n;
            if (c.type === 'lock' || c.type === 'on' || c.type === 'mid' ||
                ((c.type === 'hor' || c.type === 'ver') && c.l === undefined)) {
                const pid = c.p !== undefined ? c.p : c.a;
                const p = doc.points[pid];
                [ax, ay] = S(p.x, p.y);
                n = slot(perPt, pid);
                ax += 8;
                ay += 10 + n * 14;
            } else {
                const eids = [c.l, c.l1, c.l2, c.e1, c.e2, c.e].filter((x) => x !== undefined);
                const eid = c.type === 'sym' ? null : eids[0];
                if (c.type === 'sym') {
                    const a = doc.points[c.a], b = doc.points[c.b];
                    [ax, ay] = S((a.x + b.x) / 2, (a.y + b.y) / 2);
                    ax += 8;
                } else {
                    // Draw a glyph on each referenced entity.
                    for (let i = 1; i < eids.length; i++) {
                        const pos = entGlyphPos(doc, view, eids[i], slot(perEnt, eids[i]));
                        const b2 = drawGlyph(ctx, pos[0], pos[1], GLYPH[c.type] + c.id, sel, hov, bad, warn);
                        hits.push({ key: k, ...b2 });
                    }
                    [ax, ay] = entGlyphPos(doc, view, eid, slot(perEnt, eid));
                }
            }
            const label = GLYPH[c.type] + (['hor', 'ver', 'lock'].includes(c.type) ? '' : c.id);
            const b = drawGlyph(ctx, ax, ay, label, sel, hov, bad, warn);
            hits.push({ key: k, ...b });
        }
    }

    // Tool preview.
    ctx.strokeStyle = COL.preview;
    ctx.lineWidth = 1;
    ctx.setLineDash([4, 3]);
    for (const pr of st.preview || []) {
        ctx.beginPath();
        if (pr.t === 'line') {
            const [x1, y1] = S(pr.x1, pr.y1);
            const [x2, y2] = S(pr.x2, pr.y2);
            ctx.moveTo(x1, y1);
            ctx.lineTo(x2, y2);
        } else if (pr.t === 'circle') {
            const [x, y] = S(pr.cx, pr.cy);
            ctx.arc(x, y, Math.max(0.5, pr.r * view.scale), 0, 2 * Math.PI);
        } else if (pr.t === 'arc') {
            const [x, y] = S(pr.cx, pr.cy);
            ctx.arc(x, y, Math.max(0.5, pr.r * view.scale), -pr.a0, -pr.a1, true);
        } else if (pr.t === 'text') {
            const [x, y] = S(pr.x, pr.y);
            ctx.setLineDash([]);
            ctx.fillStyle = COL.preview;
            ctx.fillText(pr.s, x + 12, y - 12);
        }
        ctx.stroke();
    }
    ctx.setLineDash([]);

    // Selection box.
    if (st.box) {
        const { x0, y0, x1, y1 } = st.box;
        ctx.strokeStyle = '#7aa7ff';
        ctx.fillStyle = 'rgba(122,167,255,0.08)';
        ctx.lineWidth = 1;
        ctx.fillRect(Math.min(x0, x1), Math.min(y0, y1), Math.abs(x1 - x0), Math.abs(y1 - y0));
        ctx.strokeRect(Math.min(x0, x1), Math.min(y0, y1), Math.abs(x1 - x0), Math.abs(y1 - y0));
    }

    // Snap marker.
    if (st.snap && st.snap.kind !== 'free') {
        const [x, y] = S(st.snap.x, st.snap.y);
        ctx.strokeStyle = COL.snap;
        ctx.lineWidth = 1.5;
        ctx.beginPath();
        if (st.snap.kind === 'pt') ctx.rect(x - 6, y - 6, 12, 12);
        else if (st.snap.kind === 'mid') {
            ctx.moveTo(x - 7, y + 6);
            ctx.lineTo(x, y - 6);
            ctx.lineTo(x + 7, y + 6);
            ctx.closePath();
        } else if (st.snap.kind === 'on') {
            ctx.moveTo(x - 5, y - 5);
            ctx.lineTo(x + 5, y + 5);
            ctx.moveTo(x + 5, y - 5);
            ctx.lineTo(x - 5, y + 5);
        } else if (st.snap.kind === 'grid') {
            ctx.moveTo(x - 4, y);
            ctx.lineTo(x + 4, y);
            ctx.moveTo(x, y - 4);
            ctx.lineTo(x, y + 4);
        }
        ctx.stroke();
    }
    ctx.restore();
    return hits;
}

function drawGrid(ctx, view) {
    const step = view.gridStep();
    const [wx0, wy0] = view.toWorld(0, view.h);
    const [wx1, wy1] = view.toWorld(view.w, 0);
    const major = step * 10;
    const lines = (st, col) => {
        ctx.strokeStyle = col;
        ctx.lineWidth = 1;
        ctx.beginPath();
        for (let x = Math.ceil(wx0 / st) * st; x <= wx1; x += st) {
            const sx = Math.round(view.toScreen(x, 0)[0]) + 0.5;
            ctx.moveTo(sx, 0);
            ctx.lineTo(sx, view.h);
        }
        for (let y = Math.ceil(wy0 / st) * st; y <= wy1; y += st) {
            const sy = Math.round(view.toScreen(0, y)[1]) + 0.5;
            ctx.moveTo(0, sy);
            ctx.lineTo(view.w, sy);
        }
        ctx.stroke();
    };
    lines(step, COL.gridMinor);
    lines(major, COL.gridMajor);
    const [ox, oy] = view.toScreen(0, 0);
    ctx.strokeStyle = COL.axis;
    ctx.beginPath();
    ctx.moveTo(Math.round(ox) + 0.5, 0);
    ctx.lineTo(Math.round(ox) + 0.5, view.h);
    ctx.moveTo(0, Math.round(oy) + 0.5);
    ctx.lineTo(view.w, Math.round(oy) + 0.5);
    ctx.stroke();
}

function entGlyphPos(doc, view, eid, n) {
    const e = doc.ents[eid];
    if (!e) return [0, 0];
    if (e.type === 'line') {
        const g = lineGeom(doc, e);
        const [x1, y1] = view.toScreen(g.x1, g.y1);
        const [x2, y2] = view.toScreen(g.x2, g.y2);
        const L = Math.hypot(x2 - x1, y2 - y1) || 1;
        const ux = (x2 - x1) / L, uy = (y2 - y1) / L;
        // Normal pointing "up/left" on screen.
        let nx = uy, ny = -ux;
        if (ny > 0 || (ny === 0 && nx > 0)) {
            nx = -nx;
            ny = -ny;
        }
        const mx = (x1 + x2) / 2 + ux * n * 26;
        const my = (y1 + y2) / 2 + uy * n * 26;
        return [mx + nx * 12 - 6, my + ny * 12];
    }
    const c = doc.points[e.c];
    const r = e.type === 'circle' ? e.r : arcGeom(doc, e).r;
    const ang = e.type === 'arc' ? (arcGeom(doc, e).a0 + arcGeom(doc, e).a1) / 2 : Math.PI / 4;
    const [x, y] = view.toScreen(c.x + r * Math.cos(ang), c.y + r * Math.sin(ang));
    return [x + 6, y - 8 + n * 14];
}

function drawGlyph(ctx, x, y, text, sel, hov, bad, warn) {
    const w = ctx.measureText(text).width + 6;
    const h = 13;
    ctx.fillStyle = COL.glyphBg;
    ctx.fillRect(x, y - h / 2, w, h);
    ctx.strokeStyle = sel ? COL.sel : hov ? COL.hover : bad ? COL.bad : warn ? '#ffa040' : '#3c5a3c';
    ctx.lineWidth = 1;
    ctx.strokeRect(x + 0.5, y - h / 2 + 0.5, w - 1, h - 1);
    ctx.fillStyle = sel ? COL.sel : hov ? COL.hover : bad ? COL.bad : COL.glyph;
    ctx.fillText(text, x + 3, y + 0.5);
    return { x0: x, y0: y - h / 2, x1: x + w, y1: y + h / 2 };
}

function arrow(ctx, x, y, dx, dy) {
    // Arrow head at (x, y) pointing along (dx, dy) (screen units, normalized).
    const L = 8, W = 3;
    ctx.beginPath();
    ctx.moveTo(x, y);
    ctx.lineTo(x - dx * L - dy * W, y - dy * L + dx * W);
    ctx.lineTo(x - dx * L + dy * W, y - dy * L - dx * W);
    ctx.closePath();
    ctx.fill();
}

function dimLine(ctx, ax, ay, bx, by) {
    const L = Math.hypot(bx - ax, by - ay) || 1;
    const ux = (bx - ax) / L, uy = (by - ay) / L;
    ctx.beginPath();
    ctx.moveTo(ax, ay);
    ctx.lineTo(bx, by);
    ctx.stroke();
    arrow(ctx, ax, ay, -ux, -uy);
    arrow(ctx, bx, by, ux, uy);
}

function drawDim(ctx, st, c, col) {
    const { doc, view } = st;
    const S = (x, y) => view.toScreen(x, y);
    ctx.strokeStyle = col;
    ctx.fillStyle = col;
    ctx.lineWidth = 1;
    const [lx, ly] = dimLabelPos(doc, c);
    const [slx, sly] = S(lx, ly);
    const P = (id) => doc.points[id];

    if (c.type === 'dist') {
        const a = P(c.a), b = P(c.b);
        const L = Math.hypot(b.x - a.x, b.y - a.y) || 1e-9;
        const nx = -(b.y - a.y) / L, ny = (b.x - a.x) / L;
        const o = (lx - (a.x + b.x) / 2) * nx + (ly - (a.y + b.y) / 2) * ny;
        const [s1x, s1y] = S(a.x, a.y), [s2x, s2y] = S(b.x, b.y);
        const [d1x, d1y] = S(a.x + nx * o, a.y + ny * o), [d2x, d2y] = S(b.x + nx * o, b.y + ny * o);
        ctx.beginPath();
        ctx.moveTo(s1x, s1y);
        ctx.lineTo(d1x, d1y);
        ctx.moveTo(s2x, s2y);
        ctx.lineTo(d2x, d2y);
        ctx.stroke();
        dimLine(ctx, d1x, d1y, d2x, d2y);
    } else if (c.type === 'hdist' || c.type === 'vdist') {
        const a = P(c.a), b = P(c.b);
        let d1, d2;
        if (c.type === 'hdist') {
            d1 = [a.x, ly];
            d2 = [b.x, ly];
        } else {
            d1 = [lx, a.y];
            d2 = [lx, b.y];
        }
        const [s1x, s1y] = S(a.x, a.y), [s2x, s2y] = S(b.x, b.y);
        const [d1x, d1y] = S(...d1), [d2x, d2y] = S(...d2);
        ctx.beginPath();
        ctx.moveTo(s1x, s1y);
        ctx.lineTo(d1x, d1y);
        ctx.moveTo(s2x, s2y);
        ctx.lineTo(d2x, d2y);
        ctx.stroke();
        dimLine(ctx, d1x, d1y, d2x, d2y);
    } else if (c.type === 'pldist') {
        const p = P(c.p);
        const f = footOnLine(doc, c.p, c.l);
        const [px, py] = S(p.x, p.y), [fx, fy] = S(f[0], f[1]);
        dimLine(ctx, px, py, fx, fy);
        ctx.setLineDash([2, 3]);
        ctx.beginPath();
        ctx.moveTo((px + fx) / 2, (py + fy) / 2);
        ctx.lineTo(slx, sly);
        ctx.stroke();
        ctx.setLineDash([]);
    } else if (c.type === 'rad' || c.type === 'dia') {
        const e = doc.ents[c.e];
        const ctr = P(e.c);
        const r = e.type === 'circle' ? e.r : arcGeom(doc, e).r;
        let dx = lx - ctr.x, dy = ly - ctr.y;
        let L = Math.hypot(dx, dy);
        if (L < 1e-9) {
            dx = 1;
            dy = 1;
            L = Math.SQRT2;
        }
        dx /= L;
        dy /= L;
        const [cx, cy] = S(ctr.x, ctr.y);
        const [ex, ey] = S(ctr.x + dx * r, ctr.y + dy * r);
        const [ox, oy] = c.type === 'dia' ? S(ctr.x - dx * r, ctr.y - dy * r) : [cx, cy];
        ctx.beginPath();
        ctx.moveTo(ox, oy);
        ctx.lineTo(ex, ey);
        ctx.lineTo(slx, sly);
        ctx.stroke();
        const sl = Math.hypot(ex - ox, ey - oy) || 1;
        arrow(ctx, ex, ey, (ex - ox) / sl, (ey - oy) / sl);
        if (c.type === 'dia') arrow(ctx, ox, oy, -(ex - ox) / sl, -(ey - oy) / sl);
    } else if (c.type === 'ang') {
        const [ix, iy] = dimAnchor(doc, c);
        const [sx, sy] = S(ix, iy);
        ctx.setLineDash([2, 3]);
        ctx.beginPath();
        ctx.moveTo(sx, sy);
        ctx.lineTo(slx, sly);
        ctx.stroke();
        ctx.setLineDash([]);
        ctx.beginPath();
        ctx.arc(sx, sy, 3, 0, 2 * Math.PI);
        ctx.fill();
    }

    // Label.
    const text = dimText(c, st.values, st.evalFn);
    ctx.font = '12px ui-monospace, Consolas, monospace';
    const w = ctx.measureText(text).width + 8;
    const h = 16;
    const x0 = slx - w / 2, y0 = sly - h / 2;
    ctx.fillStyle = 'rgba(27,29,33,0.85)';
    ctx.fillRect(x0, y0, w, h);
    ctx.fillStyle = col;
    ctx.fillText(text, x0 + 4, sly + 0.5);
    ctx.font = '11px ui-monospace, Consolas, monospace';
    return { x0, y0, x1: x0 + w, y1: y0 + h };
}
