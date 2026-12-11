// pCAD - 2D parametric constraint CAD for laser / CNC parts.
// Application state, tools, input handling and UI panels.

import * as M from './model.js';
import { ORIGIN, DIM_TYPES } from './model.js';
import { evalParams, evalExpr, fmt, NAME_RE, isReservedName, isPlainNumber } from './expr.js';
import { initSolver, solveDoc, solveDrag } from './solver.js';
import { View, render, dimAnchor, dimLabelPos, footOnLine } from './render.js';
import { exportDxf, importDxf } from './dxf.js';
import { makeZip } from './zip.js';

const DEG = Math.PI / 180;
const SNAP_PX = 9;
const PICK_PX = 6;
const AUTO_HV_DEG = 3;
const STORAGE_KEY = 'pcad.autosave.v1';

// ---------------------------------------------------------------------------
// State

const S = {
    doc: M.newDoc(),
    values: new Map(),
    paramErrors: new Map(),
    solve: { ok: true, dof: 0, conflicting: [], redundant: [], error: null },
    view: new View(),
    tool: 'select',
    ts: {}, // tool state
    sel: [], // ordered selection keys: 'p:id', 'e:id', 'c:id'
    hover: null,
    mouse: { sx: 0, sy: 0, wx: 0, wy: 0, inside: false },
    snap: null,
    drag: null,
    box: null,
    pan: null,
    undo: [],
    redo: [],
    hits: [],
    bad: new Set(),
    opts: { gridSnap: true, autoHV: true, showCons: true },
    fileName: 'part',
};

const canvas = document.getElementById('cv');
const ctx = canvas.getContext('2d');
const $ = (id) => document.getElementById(id);

// ---------------------------------------------------------------------------
// Messages / status

let msgTimer = null;
function message(text, kind = 'info') {
    const el = $('msg');
    el.textContent = text;
    el.className = 'msg ' + kind;
    clearTimeout(msgTimer);
    msgTimer = setTimeout(() => {
        el.textContent = '';
        el.className = 'msg';
    }, kind === 'error' ? 8000 : 4000);
}

function updateStatus() {
    const s = S.solve;
    const el = $('dof');
    if (!s.ok) {
        el.textContent = 'Solver: ' + (s.error || 'failed');
        el.className = 'dof bad';
    } else if (s.dof === 0) {
        el.textContent = 'Fully constrained';
        el.className = 'dof full';
    } else {
        el.textContent = 'DOF ' + s.dof;
        el.className = 'dof';
    }
    if (s.ok && s.redundant.length) {
        el.textContent += '  | redundant: ' + s.redundant.join(', ');
    }
    $('coords').textContent = fmt(S.mouse.wx) + ', ' + fmt(S.mouse.wy);
    $('toolname').textContent = TOOL_NAMES[S.tool] + (toolHint() ? ': ' + toolHint() : '');
    for (const b of document.querySelectorAll('[data-tool]')) {
        b.classList.toggle('active', b.dataset.tool === S.tool);
    }
    $('optGrid').checked = S.opts.gridSnap;
    $('optHV').checked = S.opts.autoHV;
    $('optCons').checked = S.opts.showCons;
}

const TOOL_NAMES = {
    select: 'Select', line: 'Line', rect: 'Rectangle', circle: 'Circle', arc: 'Arc', point: 'Point',
};

function toolHint() {
    const t = S.ts;
    switch (S.tool) {
        case 'select': return '';
        case 'line': return t.start ? 'next point (Esc ends chain)' : 'first point';
        case 'rect': return t.c1 ? 'opposite corner' : 'first corner';
        case 'circle': return t.c ? 'radius point' : 'center';
        case 'arc': return !t.c ? 'center' : !t.s ? 'start point' : 'end point (CCW)';
        case 'point': return 'position';
    }
    return '';
}

// ---------------------------------------------------------------------------
// Recompute / commit / undo

function recompute() {
    const r = evalParams(S.doc.params);
    S.values = r.values;
    S.paramErrors = r.errors;
    S.solve = solveDoc(S.doc, S.values);
    return S.solve;
}

// Apply a document change with solve. fn(doc) may return an error string.
// opts.allowFail: keep the change even if the solve fails (used for deletes).
function commit(label, fn, opts = {}) {
    const before = JSON.stringify(S.doc);
    const prevRedundant = S.solve.redundant.length;
    let err = null;
    try {
        err = fn(S.doc) || null;
    } catch (e) {
        err = e.message;
    }
    if (err) {
        S.doc = JSON.parse(before);
        recompute();
        message(label + ': ' + err, 'error');
        redraw();
        return false;
    }
    const r = recompute();
    const newRedundant = r.ok && r.redundant.length > prevRedundant;
    if ((!r.ok || newRedundant) && !opts.allowFail) {
        const why = !r.ok ? r.error : 'redundant constraint (' + r.redundant.join(', ') + ')';
        S.bad = new Set(!r.ok ? r.conflicting : r.redundant);
        S.doc = JSON.parse(before);
        recompute();
        message(label + ' rejected: ' + why, 'error');
        setTimeout(() => {
            S.bad = new Set();
            redraw();
        }, 3000);
        redraw();
        refreshPanels();
        return false;
    }
    S.undo.push(before);
    if (S.undo.length > 300) S.undo.shift();
    S.redo = [];
    S.bad = new Set();
    autosave();
    refreshPanels();
    redraw();
    return true;
}

function undo() {
    if (!S.undo.length) return;
    S.redo.push(JSON.stringify(S.doc));
    S.doc = JSON.parse(S.undo.pop());
    afterLoad();
}

function redo() {
    if (!S.redo.length) return;
    S.undo.push(JSON.stringify(S.doc));
    S.doc = JSON.parse(S.redo.pop());
    afterLoad();
}

function afterLoad() {
    S.sel = S.sel.filter(exists);
    recompute();
    autosave();
    refreshPanels();
    redraw();
}

function exists(key) {
    const [k, id] = key.split(':');
    if (k === 'p') return !!S.doc.points[id];
    if (k === 'e') return !!S.doc.ents[id];
    if (k === 'c') return !!S.doc.cons[id];
    return false;
}

function autosave() {
    try {
        localStorage.setItem(STORAGE_KEY, JSON.stringify({ doc: S.doc, name: S.fileName }));
    } catch (e) {
        // Storage not available; ignore.
    }
}

// ---------------------------------------------------------------------------
// Rendering

let redrawPending = false;
function redraw() {
    if (redrawPending) return;
    redrawPending = true;
    requestAnimationFrame(() => {
        redrawPending = false;
        draw();
    });
}

function draw() {
    const warn = new Set(S.solve.redundant);
    const bad = new Set([...S.bad, ...S.solve.conflicting]);
    S.hits = render(ctx, {
        doc: S.doc,
        values: S.values,
        view: S.view,
        sel: new Set(S.sel),
        hover: S.hover,
        bad,
        warn,
        full: S.solve.ok && S.solve.dof === 0,
        preview: toolPreview(),
        snap: S.tool !== 'select' && S.mouse.inside ? S.snap : null,
        box: S.box,
        showCons: S.opts.showCons,
        evalFn: evalExpr,
    });
    updateStatus();
}

function resize() {
    const r = canvas.parentElement.getBoundingClientRect();
    const dpr = window.devicePixelRatio || 1;
    canvas.width = Math.round(r.width * dpr);
    canvas.height = Math.round(r.height * dpr);
    canvas.style.width = r.width + 'px';
    canvas.style.height = r.height + 'px';
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    S.view.w = r.width;
    S.view.h = r.height;
    redraw();
}

function fitView() {
    let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
    const add = (x, y) => {
        x0 = Math.min(x0, x);
        y0 = Math.min(y0, y);
        x1 = Math.max(x1, x);
        y1 = Math.max(y1, y);
    };
    for (const p of Object.values(S.doc.points)) add(p.x, p.y);
    for (const e of Object.values(S.doc.ents)) {
        if (e.type === 'circle') {
            const c = S.doc.points[e.c];
            add(c.x - e.r, c.y - e.r);
            add(c.x + e.r, c.y + e.r);
        }
    }
    if (x1 - x0 < 1e-6 && y1 - y0 < 1e-6) {
        x0 -= 50;
        x1 += 50;
        y0 -= 50;
        y1 += 50;
    }
    S.view.cx = (x0 + x1) / 2;
    S.view.cy = (y0 + y1) / 2;
    S.view.scale = Math.min(S.view.w / ((x1 - x0) * 1.2 || 1), S.view.h / ((y1 - y0) * 1.2 || 1));
    redraw();
}

// ---------------------------------------------------------------------------
// Picking and snapping

function distToSeg(px, py, x1, y1, x2, y2) {
    const dx = x2 - x1, dy = y2 - y1;
    const L2 = dx * dx + dy * dy;
    let t = L2 > 0 ? ((px - x1) * dx + (py - y1) * dy) / L2 : 0;
    t = Math.max(0, Math.min(1, t));
    return [Math.hypot(px - (x1 + t * dx), py - (y1 + t * dy)), x1 + t * dx, y1 + t * dy];
}

function angleIn(a, a0, a1) {
    let t = a;
    while (t < a0) t += 2 * Math.PI;
    while (t > a0 + 2 * Math.PI) t -= 2 * Math.PI;
    return t <= a1;
}

// Nearest point on entity (world). Returns [dist, x, y] in world units.
function nearestOnEnt(e, wx, wy) {
    const d = S.doc;
    if (e.type === 'line') {
        const g = M.lineGeom(d, e);
        return distToSeg(wx, wy, g.x1, g.y1, g.x2, g.y2);
    }
    if (e.type === 'circle') {
        const c = d.points[e.c];
        const L = Math.hypot(wx - c.x, wy - c.y) || 1e-12;
        return [Math.abs(L - e.r), c.x + (wx - c.x) * e.r / L, c.y + (wy - c.y) * e.r / L];
    }
    if (e.type === 'arc') {
        const g = M.arcGeom(d, e);
        const L = Math.hypot(wx - g.cx, wy - g.cy) || 1e-12;
        const a = Math.atan2(wy - g.cy, wx - g.cx);
        if (angleIn(a, g.a0, g.a1)) {
            return [Math.abs(L - g.r), g.cx + (wx - g.cx) * g.r / L, g.cy + (wy - g.cy) * g.r / L];
        }
        const s = d.points[e.s], en = d.points[e.e];
        const ds = Math.hypot(wx - s.x, wy - s.y), de = Math.hypot(wx - en.x, wy - en.y);
        return ds < de ? [ds, s.x, s.y] : [de, en.x, en.y];
    }
    return [Infinity, 0, 0];
}

// Hit test at screen position. Returns key or null.
function pick(sx, sy) {
    for (let i = S.hits.length - 1; i >= 0; i--) {
        const h = S.hits[i];
        if (sx >= h.x0 && sx <= h.x1 && sy >= h.y0 && sy <= h.y1) return h.key;
    }
    const [wx, wy] = S.view.toWorld(sx, sy);
    const tol = PICK_PX / S.view.scale;
    let best = null, bd = Infinity;
    for (const p of Object.values(S.doc.points)) {
        const dd = Math.hypot(p.x - wx, p.y - wy);
        if (dd < tol * 1.3 && dd < bd) {
            bd = dd;
            best = 'p:' + p.id;
        }
    }
    if (best) return best;
    for (const e of Object.values(S.doc.ents)) {
        if (e.type === 'point') continue;
        const [dd] = nearestOnEnt(e, wx, wy);
        if (dd < tol && dd < bd) {
            bd = dd;
            best = 'e:' + e.id;
        }
    }
    return best;
}

// Snap for drawing tools. exclude: Set of point ids not to snap to.
function snapAt(sx, sy, exclude = new Set()) {
    const [wx, wy] = S.view.toWorld(sx, sy);
    const tol = SNAP_PX / S.view.scale;
    let best = null, bd = tol;
    for (const p of Object.values(S.doc.points)) {
        if (exclude.has(p.id)) continue;
        const dd = Math.hypot(p.x - wx, p.y - wy);
        if (dd < bd) {
            bd = dd;
            best = { kind: 'pt', pid: p.id, x: p.x, y: p.y };
        }
    }
    if (best) return best;
    for (const e of Object.values(S.doc.ents)) {
        if (e.type !== 'line') continue;
        const g = M.lineGeom(S.doc, e);
        const mx = (g.x1 + g.x2) / 2, my = (g.y1 + g.y2) / 2;
        const dd = Math.hypot(mx - wx, my - wy);
        if (dd < bd) {
            bd = dd;
            best = { kind: 'mid', eid: e.id, x: mx, y: my };
        }
    }
    if (best) return best;
    bd = tol * 0.8;
    for (const e of Object.values(S.doc.ents)) {
        if (e.type === 'point') continue;
        const [dd, x, y] = nearestOnEnt(e, wx, wy);
        if (dd < bd) {
            bd = dd;
            best = { kind: 'on', eid: e.id, x, y };
        }
    }
    if (best) return best;
    if (S.opts.gridSnap) {
        const g = S.view.gridStep();
        return { kind: 'grid', x: Math.round(wx / g) * g, y: Math.round(wy / g) * g };
    }
    return { kind: 'free', x: wx, y: wy };
}

// ---------------------------------------------------------------------------
// Drawing helpers (used inside commit callbacks)

// Resolve a snap to a point id in doc, adding constraints for on/mid snaps.
function pointFromSnap(doc, sn) {
    if (sn.kind === 'pt' && doc.points[sn.pid]) return sn.pid;
    const id = M.addPoint(doc, sn.x, sn.y);
    if (sn.kind === 'on' && doc.ents[sn.eid]) M.addCon(doc, { type: 'on', p: id, e: sn.eid });
    if (sn.kind === 'mid' && doc.ents[sn.eid]) M.addCon(doc, { type: 'mid', p: id, l: sn.eid });
    return id;
}

function autoHV(start, sn) {
    // Returns {x, y, hv: 'hor'|'ver'|null} adjusted end position.
    if (!S.opts.autoHV || sn.kind === 'pt' || sn.kind === 'mid') return { x: sn.x, y: sn.y, hv: null };
    const dx = sn.x - start.x, dy = sn.y - start.y;
    const L = Math.hypot(dx, dy);
    if (L < 1e-9) return { x: sn.x, y: sn.y, hv: null };
    const a = Math.abs(Math.atan2(dy, dx)) / DEG;
    if (a < AUTO_HV_DEG || a > 180 - AUTO_HV_DEG) return { x: sn.x, y: start.y, hv: 'hor' };
    if (Math.abs(a - 90) < AUTO_HV_DEG) return { x: start.x, y: sn.y, hv: 'ver' };
    return { x: sn.x, y: sn.y, hv: null };
}

// ---------------------------------------------------------------------------
// Tools

function setTool(t) {
    S.tool = t;
    S.ts = {};
    S.drag = null;
    S.box = null;
    if (t !== 'select') S.sel = [];
    redraw();
}

function cancel() {
    if (S.tool === 'line' && S.ts.start) {
        S.ts = {};
    } else if (S.tool !== 'select') {
        if (Object.keys(S.ts).length) S.ts = {};
        else setTool('select');
    } else {
        S.sel = [];
        refreshPanels();
    }
    closeEditor();
    redraw();
}

function toolPreview() {
    const t = S.ts;
    const sn = S.snap;
    if (!sn || !S.mouse.inside) return [];
    switch (S.tool) {
        case 'line':
            if (t.start) {
                const e = autoHV(t.start, sn);
                const L = Math.hypot(e.x - t.start.x, e.y - t.start.y);
                const a = Math.atan2(e.y - t.start.y, e.x - t.start.x) / DEG;
                return [
                    { t: 'line', x1: t.start.x, y1: t.start.y, x2: e.x, y2: e.y },
                    { t: 'text', x: e.x, y: e.y, s: fmt(L) + ' < ' + fmt(a) + (e.hv ? ' ' + e.hv.toUpperCase() : '') },
                ];
            }
            break;
        case 'rect':
            if (t.c1) {
                const a = t.c1, b = sn;
                return [
                    { t: 'line', x1: a.x, y1: a.y, x2: b.x, y2: a.y },
                    { t: 'line', x1: b.x, y1: a.y, x2: b.x, y2: b.y },
                    { t: 'line', x1: b.x, y1: b.y, x2: a.x, y2: b.y },
                    { t: 'line', x1: a.x, y1: b.y, x2: a.x, y2: a.y },
                    { t: 'text', x: b.x, y: b.y, s: fmt(Math.abs(b.x - a.x)) + ' x ' + fmt(Math.abs(b.y - a.y)) },
                ];
            }
            break;
        case 'circle':
            if (t.c) {
                const r = Math.hypot(sn.x - t.c.x, sn.y - t.c.y);
                return [{ t: 'circle', cx: t.c.x, cy: t.c.y, r }, { t: 'text', x: sn.x, y: sn.y, s: '\u00D8' + fmt(2 * r) }];
            }
            break;
        case 'arc':
            if (t.c && !t.s) {
                const r = Math.hypot(sn.x - t.c.x, sn.y - t.c.y);
                return [{ t: 'line', x1: t.c.x, y1: t.c.y, x2: sn.x, y2: sn.y }, { t: 'text', x: sn.x, y: sn.y, s: 'R' + fmt(r) }];
            }
            if (t.c && t.s) {
                const g = arcPreview();
                return [{ t: 'arc', cx: t.c.x, cy: t.c.y, r: g.r, a0: g.a0, a1: g.a1 }, { t: 'text', x: sn.x, y: sn.y, s: fmt(g.sweep / DEG) + '\u00B0' }];
            }
            break;
    }
    return [];
}

// Arc tool: track the swept angle from start so the direction follows the mouse.
function arcTrack() {
    const t = S.ts;
    const a = Math.atan2(S.snap.y - t.c.y, S.snap.x - t.c.x);
    let d = a - t.lastA;
    while (d > Math.PI) d -= 2 * Math.PI;
    while (d < -Math.PI) d += 2 * Math.PI;
    t.sweep += d;
    t.lastA = a;
}

function arcPreview() {
    const t = S.ts;
    const r = Math.hypot(t.s.x - t.c.x, t.s.y - t.c.y);
    const as = Math.atan2(t.s.y - t.c.y, t.s.x - t.c.x);
    let sweep = t.sweep;
    if (Math.abs(sweep) < 1e-6) sweep = 1e-6;
    sweep = Math.max(-2 * Math.PI + 1e-3, Math.min(2 * Math.PI - 1e-3, sweep));
    const ae = as + sweep;
    return sweep > 0 ? { r, a0: as, a1: ae, sweep } : { r, a0: ae, a1: as, sweep };
}

// Feed a point (from click or command line) to the active drawing tool.
function toolPoint(sn) {
    const t = S.ts;
    switch (S.tool) {
        case 'point':
            commit('Point', (d) => {
                const p = pointFromSnap(d, sn);
                M.addEnt(d, { type: 'point', p });
            });
            break;
        case 'line': {
            if (!t.start) {
                S.ts = { start: sn };
                break;
            }
            const e = autoHV(t.start, sn);
            if (Math.hypot(e.x - t.start.x, e.y - t.start.y) < 1e-9) {
                message('Zero-length line ignored', 'error');
                break;
            }
            if (sn.kind === 'pt' && t.start.kind === 'pt' && sn.pid === t.start.pid) break;
            const endSnap = { ...sn, x: e.x, y: e.y };
            let endId = null;
            const ok = commit('Line', (d) => {
                const p1 = pointFromSnap(d, t.start);
                const p2 = pointFromSnap(d, endSnap);
                if (p1 === p2) return 'Zero-length line';
                const l = M.addEnt(d, { type: 'line', p1, p2, cons: false });
                if (e.hv) M.addCon(d, { type: e.hv, l });
                endId = p2;
            });
            if (ok) {
                const p = S.doc.points[endId];
                if (sn.kind === 'pt' && sn.pid !== undefined) {
                    // Closed onto an existing point: end the chain.
                    S.ts = {};
                } else {
                    S.ts = { start: { kind: 'pt', pid: endId, x: p.x, y: p.y } };
                }
            }
            break;
        }
        case 'rect': {
            if (!t.c1) {
                S.ts = { c1: sn };
                break;
            }
            const a = t.c1, b = sn;
            if (Math.abs(b.x - a.x) < 1e-9 || Math.abs(b.y - a.y) < 1e-9) {
                message('Degenerate rectangle ignored', 'error');
                break;
            }
            commit('Rectangle', (d) => {
                const p1 = pointFromSnap(d, a);
                const p3 = pointFromSnap(d, b);
                const p2 = M.addPoint(d, b.x, a.y);
                const p4 = M.addPoint(d, a.x, b.y);
                const l1 = M.addEnt(d, { type: 'line', p1, p2, cons: false });
                const l2 = M.addEnt(d, { type: 'line', p1: p2, p2: p3, cons: false });
                const l3 = M.addEnt(d, { type: 'line', p1: p3, p2: p4, cons: false });
                const l4 = M.addEnt(d, { type: 'line', p1: p4, p2: p1, cons: false });
                M.addCon(d, { type: 'hor', l: l1 });
                M.addCon(d, { type: 'hor', l: l3 });
                M.addCon(d, { type: 'ver', l: l2 });
                M.addCon(d, { type: 'ver', l: l4 });
            });
            S.ts = {};
            break;
        }
        case 'circle': {
            if (!t.c) {
                S.ts = { c: sn };
                break;
            }
            const r = Math.hypot(sn.x - t.c.x, sn.y - t.c.y);
            if (r < 1e-9) break;
            commit('Circle', (d) => {
                const c = pointFromSnap(d, t.c);
                const e = M.addEnt(d, { type: 'circle', c, r, cons: false });
                if (sn.kind === 'pt' && d.points[sn.pid]) M.addCon(d, { type: 'on', p: sn.pid, e });
            });
            S.ts = {};
            break;
        }
        case 'arc': {
            if (!t.c) {
                S.ts = { c: sn };
                break;
            }
            if (!t.s) {
                if (Math.hypot(sn.x - t.c.x, sn.y - t.c.y) < 1e-9) break;
                t.s = sn;
                t.sweep = 0;
                t.lastA = Math.atan2(sn.y - t.c.y, sn.x - t.c.x);
                break;
            }
            arcTrack();
            const g = arcPreview();
            if (Math.abs(g.sweep) < 1e-4) break;
            const as = Math.atan2(t.s.y - t.c.y, t.s.x - t.c.x) + g.sweep;
            // End point: snapped point, or projection on the radius.
            const endSnap = sn.kind === 'pt' ? sn : { kind: 'free', x: t.c.x + g.r * Math.cos(as), y: t.c.y + g.r * Math.sin(as) };
            commit('Arc', (d) => {
                const c = pointFromSnap(d, t.c);
                const ps = pointFromSnap(d, t.s);
                const pe = pointFromSnap(d, endSnap);
                if (ps === pe || c === ps || c === pe) return 'Degenerate arc';
                if (g.sweep > 0) M.addEnt(d, { type: 'arc', c, s: ps, e: pe, cons: false });
                else M.addEnt(d, { type: 'arc', c, s: pe, e: ps, cons: false });
            });
            S.ts = {};
            break;
        }
    }
    redraw();
}

// ---------------------------------------------------------------------------
// Selection helpers

function selParts() {
    const pts = [], lines = [], curves = [], ents = [], cons = [];
    for (const k of S.sel) {
        const [t, id] = k.split(':');
        if (t === 'p') pts.push(id);
        else if (t === 'c') cons.push(id);
        else if (t === 'e') {
            const e = S.doc.ents[id];
            if (!e) continue;
            if (e.type === 'point') {
                pts.push(e.p);
                continue;
            }
            ents.push(id);
            if (e.type === 'line') lines.push(id);
            else curves.push(id);
        }
    }
    return { pts, lines, curves, ents, cons };
}

function setSel(keys) {
    S.sel = keys;
    refreshPanels();
    redraw();
}

// ---------------------------------------------------------------------------
// Constraint commands

function addConstraintCmd(kind) {
    const s = selParts();
    const d = S.doc;
    const typeOf = (id) => d.ents[id].type;
    const label = CON_NAMES[kind] || kind;

    const fail = (m) => message(label + ': ' + m, 'error');

    switch (kind) {
        case 'coin': {
            if (s.pts.length === 2 && s.ents.length === 0) {
                commit(label, (doc) => M.mergePoints(doc, s.pts[0], s.pts[1]));
            } else if (s.pts.length === 1 && s.ents.length === 1) {
                commit(label, (doc) => {
                    M.addCon(doc, { type: 'on', p: s.pts[0], e: s.ents[0] });
                });
            } else fail('select 2 points, or 1 point and 1 line/circle/arc');
            break;
        }
        case 'hor':
        case 'ver': {
            if (s.lines.length >= 1 && s.pts.length === 0) {
                commit(label, (doc) => {
                    for (const l of s.lines) M.addCon(doc, { type: kind, l });
                });
            } else if (s.pts.length === 2 && s.ents.length === 0) {
                commit(label, (doc) => {
                    M.addCon(doc, { type: kind, a: s.pts[0], b: s.pts[1] });
                });
            } else fail('select lines, or 2 points');
            break;
        }
        case 'par':
        case 'perp': {
            if (s.lines.length >= 2 && s.pts.length === 0 && s.curves.length === 0) {
                if (kind === 'perp' && s.lines.length !== 2) return fail('select exactly 2 lines');
                commit(label, (doc) => {
                    for (let i = 1; i < s.lines.length; i++) M.addCon(doc, { type: kind, l1: s.lines[0], l2: s.lines[i] });
                });
            } else fail('select 2 or more lines');
            break;
        }
        case 'eq': {
            const lineSet = s.lines.length >= 2 && s.curves.length === 0;
            const curveSet = s.curves.length >= 2 && s.lines.length === 0;
            if ((lineSet || curveSet) && s.pts.length === 0) {
                const list = lineSet ? s.lines : s.curves;
                commit(label, (doc) => {
                    for (let i = 1; i < list.length; i++) M.addCon(doc, { type: 'eq', e1: list[0], e2: list[i] });
                });
            } else fail('select 2 or more lines, or 2 or more circles/arcs');
            break;
        }
        case 'tan': {
            if (s.ents.length === 2 && s.pts.length === 0 && !(typeOf(s.ents[0]) === 'line' && typeOf(s.ents[1]) === 'line')) {
                commit(label, (doc) => {
                    M.addCon(doc, { type: 'tan', e1: s.ents[0], e2: s.ents[1] });
                });
            } else fail('select 2 entities (line/circle/arc, not 2 lines)');
            break;
        }
        case 'mid': {
            if (s.pts.length === 1 && s.lines.length === 1 && s.curves.length === 0) {
                commit(label, (doc) => {
                    M.addCon(doc, { type: 'mid', p: s.pts[0], l: s.lines[0] });
                });
            } else fail('select 1 point and 1 line');
            break;
        }
        case 'sym': {
            if (s.pts.length === 2 && s.lines.length === 1 && s.curves.length === 0) {
                commit(label, (doc) => {
                    M.addCon(doc, { type: 'sym', a: s.pts[0], b: s.pts[1], l: s.lines[0] });
                });
            } else if (s.pts.length === 3 && s.ents.length === 0) {
                commit(label, (doc) => {
                    M.addCon(doc, { type: 'sym', a: s.pts[0], b: s.pts[1], p: s.pts[2] });
                });
            } else fail('select 2 points + symmetry line, or 3 points (last = center)');
            break;
        }
        case 'lock': {
            const pts = s.pts.filter((p) => p !== ORIGIN);
            if (pts.length >= 1 && s.ents.length === 0) {
                commit(label, (doc) => {
                    for (const p of pts) {
                        const q = doc.points[p];
                        M.addCon(doc, { type: 'lock', p, ex: fmt(q.x), ey: fmt(q.y) });
                    }
                });
            } else fail('select points');
            break;
        }
        case 'dim':
        case 'hdist':
        case 'vdist':
        case 'rad':
        case 'dia':
            addDimension(kind, s);
            break;
    }
}

const CON_NAMES = {
    coin: 'Coincident', hor: 'Horizontal', ver: 'Vertical', par: 'Parallel', perp: 'Perpendicular',
    eq: 'Equal', tan: 'Tangent', mid: 'Midpoint', sym: 'Symmetric', lock: 'Fix', dim: 'Dimension',
    hdist: 'Horizontal distance', vdist: 'Vertical distance', rad: 'Radius', dia: 'Diameter',
};

// Create a dimension from the selection with its current measured value, then open the editor.
function addDimension(kind, s) {
    const d = S.doc;
    const P = (id) => d.points[id];
    let con = null;
    const lab0 = 28 / S.view.scale;

    const twoPts = () => {
        if (s.pts.length === 2 && s.ents.length === 0) return [s.pts[0], s.pts[1]];
        if (s.lines.length === 1 && s.pts.length === 0 && s.curves.length === 0) {
            const l = d.ents[s.lines[0]];
            return [l.p1, l.p2];
        }
        return null;
    };

    if (kind === 'hdist' || kind === 'vdist') {
        const pp = twoPts();
        if (!pp) return message('Select 2 points or 1 line', 'error');
        let [a, b] = pp;
        const ax = kind === 'hdist' ? 'x' : 'y';
        if (P(b)[ax] < P(a)[ax]) [a, b] = [b, a];
        const v = P(b)[ax] - P(a)[ax];
        con = { type: kind, a, b, expr: fmt(v), lab: kind === 'hdist' ? { x: 0, y: lab0 } : { x: lab0, y: 0 } };
    } else if (kind === 'rad' || kind === 'dia' || (kind === 'dim' && s.curves.length === 1 && s.ents.length === 1 && s.pts.length === 0)) {
        if (s.curves.length !== 1 || s.ents.length !== 1) return message('Select 1 circle or arc', 'error');
        const e = d.ents[s.curves[0]];
        const r = e.type === 'circle' ? e.r : M.arcGeom(d, e).r;
        let k = kind;
        if (k === 'dim') k = e.type === 'circle' ? 'dia' : 'rad';
        const off = r + lab0;
        con = { type: k, e: e.id, expr: fmt(k === 'dia' ? 2 * r : r), lab: { x: off * 0.7071, y: off * 0.7071 } };
    } else if (kind === 'dim') {
        if (s.lines.length === 2 && s.ents.length === 2 && s.pts.length === 0) {
            const a = M.lineAngle(d, d.ents[s.lines[0]], d.ents[s.lines[1]]);
            con = { type: 'ang', l1: s.lines[0], l2: s.lines[1], sgn: a >= 0 ? 1 : -1, expr: fmt(Math.abs(a) / DEG), lab: { x: lab0, y: lab0 } };
        } else if (s.pts.length === 1 && s.lines.length === 1 && s.ents.length === 1) {
            const f = footOnLine(d, s.pts[0], s.lines[0]);
            const p = P(s.pts[0]);
            const v = Math.hypot(p.x - f[0], p.y - f[1]);
            if (v < 1e-9) return message('Point is on the line; distance would be 0', 'error');
            con = { type: 'pldist', p: s.pts[0], l: s.lines[0], expr: fmt(v), lab: { x: lab0 * 0.5, y: lab0 * 0.5 } };
        } else {
            const pp = twoPts();
            if (!pp) return message('Dimension: select a line, 2 points, point + line, 2 lines, or a circle/arc', 'error');
            const [a, b] = pp;
            const v = Math.hypot(P(b).x - P(a).x, P(b).y - P(a).y);
            if (v < 1e-9) return message('Points coincide', 'error');
            const nx = -(P(b).y - P(a).y) / v, ny = (P(b).x - P(a).x) / v;
            con = { type: 'dist', a, b, expr: fmt(v), lab: { x: nx * lab0, y: ny * lab0 } };
        }
    }
    if (!con) return;
    let newId = null;
    const ok = commit(CON_NAMES[kind] || 'Dimension', (doc) => {
        newId = M.addCon(doc, con);
    });
    if (ok) {
        setSel(['c:' + newId]);
        openDimEditor(newId);
    }
}

// ---------------------------------------------------------------------------
// Inline dimension editor

let editor = null;
function openDimEditor(cid) {
    closeEditor();
    const c = S.doc.cons[cid];
    if (!c || !DIM_TYPES.has(c.type)) return;
    const [lx, ly] = dimLabelPos(S.doc, c);
    const [sx, sy] = S.view.toScreen(lx, ly);
    const inp = document.createElement('input');
    inp.className = 'dimedit';
    inp.value = c.expr;
    inp.style.left = Math.round(sx - 60) + 'px';
    inp.style.top = Math.round(sy - 12) + 'px';
    canvas.parentElement.appendChild(inp);
    inp.focus();
    inp.select();
    editor = { inp, cid };
    inp.addEventListener('keydown', (ev) => {
        ev.stopPropagation();
        if (ev.key === 'Enter') {
            const v = inp.value.trim();
            closeEditor();
            setConExpr(cid, 'expr', v);
        } else if (ev.key === 'Escape') {
            closeEditor();
        }
    });
    inp.addEventListener('blur', () => setTimeout(closeEditor, 0));
}

function closeEditor() {
    if (!editor) return;
    const e = editor;
    editor = null;
    e.inp.remove();
    canvas.focus();
}

function setConExpr(cid, field, v) {
    const c = S.doc.cons[cid];
    if (!c || c[field] === v) return;
    try {
        evalExpr(v, S.values);
    } catch (e) {
        message('Invalid value: ' + e.message, 'error');
        refreshPanels();
        return;
    }
    if (c.type !== 'ang' && c.type !== 'hdist' && c.type !== 'vdist' && field === 'expr' && evalExpr(v, S.values) <= 0) {
        message('Value must be positive', 'error');
        refreshPanels();
        return;
    }
    commit('Edit value', (doc) => {
        doc.cons[cid][field] = v;
    });
}

// ---------------------------------------------------------------------------
// Delete / construction

function deleteSelection() {
    const s = selParts();
    if (!S.sel.length) return;
    const pointEntIds = S.sel.filter((k) => k.startsWith('e:')).map((k) => k.slice(2));
    commit('Delete', (d) => {
        for (const c of s.cons) delete d.cons[c];
        const ents = new Set(pointEntIds);
        for (const p of s.pts) {
            if (p === ORIGIN) continue;
            for (const e of M.entsUsingPoint(d, p)) ents.add(e.id);
        }
        M.deleteEnts(d, [...ents]);
    }, { allowFail: true });
    S.sel = [];
    refreshPanels();
    redraw();
}

function toggleConstruction() {
    const s = selParts();
    if (!s.ents.length) return message('Select lines/circles/arcs', 'error');
    commit('Construction', (d) => {
        const on = !s.ents.every((id) => d.ents[id].cons);
        for (const id of s.ents) d.ents[id].cons = on;
    });
}

// ---------------------------------------------------------------------------
// Mouse

function evPos(ev) {
    const r = canvas.getBoundingClientRect();
    return [ev.clientX - r.left, ev.clientY - r.top];
}

canvas.addEventListener('contextmenu', (ev) => ev.preventDefault());

canvas.addEventListener('mousedown', (ev) => {
    canvas.focus();
    closeEditor();
    const [sx, sy] = evPos(ev);
    if (ev.button === 1 || (ev.button === 0 && ev.altKey)) {
        S.pan = { sx, sy, cx: S.view.cx, cy: S.view.cy };
        ev.preventDefault();
        return;
    }
    if (ev.button === 2) {
        cancel();
        return;
    }
    if (ev.button !== 0) return;
    if (S.tool !== 'select') {
        const excl = new Set();
        S.snap = snapAt(sx, sy, excl);
        if (S.tool === 'arc' && S.ts.s) arcTrack();
        toolPoint(S.snap);
        return;
    }
    const key = pick(sx, sy);
    const [wx, wy] = S.view.toWorld(sx, sy);
    S.drag = { key, sx, sy, wx, wy, moved: false, add: ev.shiftKey || ev.ctrlKey, before: null };
});

window.addEventListener('mousemove', (ev) => {
    const [sx, sy] = evPos(ev);
    const [wx, wy] = S.view.toWorld(sx, sy);
    S.mouse = { sx, sy, wx, wy, inside: sx >= 0 && sy >= 0 && sx <= S.view.w && sy <= S.view.h };
    if (S.pan) {
        S.view.cx = S.pan.cx - (sx - S.pan.sx) / S.view.scale;
        S.view.cy = S.pan.cy + (sy - S.pan.sy) / S.view.scale;
        redraw();
        return;
    }
    if (S.tool !== 'select') {
        const excl = new Set();
        S.snap = snapAt(sx, sy, excl);
        if (S.tool === 'arc' && S.ts.s) arcTrack();
        redraw();
        return;
    }
    const dr = S.drag;
    if (dr) {
        if (!dr.moved && Math.hypot(sx - dr.sx, sy - dr.sy) < 4) return;
        if (!dr.moved) {
            dr.moved = true;
            dr.before = JSON.stringify(S.doc);
            if (dr.key && !S.sel.includes(dr.key) && !dr.add) setSel([dr.key]);
        }
        dragMove(dr, sx, sy, wx, wy);
        redraw();
        return;
    }
    const h = S.mouse.inside ? pick(sx, sy) : null;
    if (h !== S.hover) {
        S.hover = h;
        redraw();
    } else updateStatus();
});

function dragMove(dr, sx, sy, wx, wy) {
    const d = S.doc;
    if (!dr.key) {
        S.box = { x0: dr.sx, y0: dr.sy, x1: sx, y1: sy };
        return;
    }
    const [t, id] = dr.key.split(':');
    if (t === 'c') {
        const c = d.cons[id];
        if (c && DIM_TYPES.has(c.type)) {
            const [ax, ay] = dimAnchor(d, c);
            c.lab = { x: wx - ax, y: wy - ay };
        }
        return;
    }
    const temps = [];
    if (t === 'p') {
        if (id === ORIGIN) return;
        temps.push({ type: 'coordinate_x', p_id: 'p' + id, x: wx });
        temps.push({ type: 'coordinate_y', p_id: 'p' + id, y: wy });
    } else if (t === 'e') {
        const e = d.ents[id];
        if (!e) return;
        const before = JSON.parse(dr.before);
        const dx = wx - dr.wx, dy = wy - dr.wy;
        if (e.type === 'line' || e.type === 'point') {
            for (const pid of M.entPoints(e)) {
                const p0 = before.points[pid];
                temps.push({ type: 'coordinate_x', p_id: 'p' + pid, x: p0.x + dx });
                temps.push({ type: 'coordinate_y', p_id: 'p' + pid, y: p0.y + dy });
            }
        } else if (e.type === 'circle') {
            const c = d.points[e.c];
            temps.push({ type: 'circle_radius', c_id: 'e' + id, radius: Math.hypot(wx - c.x, wy - c.y) });
        } else if (e.type === 'arc') {
            const c = d.points[e.c];
            temps.push({ type: 'arc_radius', a_id: 'e' + id, radius: Math.hypot(wx - c.x, wy - c.y) });
        }
    }
    if (temps.length) solveDrag(d, S.values, temps);
}

window.addEventListener('mouseup', (ev) => {
    if (S.pan) {
        S.pan = null;
        return;
    }
    const dr = S.drag;
    S.drag = null;
    if (!dr) return;
    if (!dr.moved) {
        // Click.
        if (!dr.key) {
            if (!dr.add) setSel([]);
        } else if (dr.add) {
            setSel(S.sel.includes(dr.key) ? S.sel.filter((k) => k !== dr.key) : [...S.sel, dr.key]);
        } else {
            setSel([dr.key]);
        }
        return;
    }
    if (!dr.key) {
        // Box selection: everything fully inside.
        const b = S.box;
        S.box = null;
        const [x0, y0] = S.view.toWorld(Math.min(b.x0, b.x1), Math.max(b.y0, b.y1));
        const [x1, y1] = S.view.toWorld(Math.max(b.x0, b.x1), Math.min(b.y0, b.y1));
        const inside = (p) => p.x >= x0 && p.x <= x1 && p.y >= y0 && p.y <= y1;
        const keys = dr.add ? [...S.sel] : [];
        for (const e of Object.values(S.doc.ents)) {
            const pts = M.entPoints(e).map((p) => S.doc.points[p]);
            let ok = pts.every(inside);
            if (ok && e.type === 'circle') {
                const c = pts[0];
                ok = c.x - e.r >= x0 && c.x + e.r <= x1 && c.y - e.r >= y0 && c.y + e.r <= y1;
            }
            if (ok && !keys.includes('e:' + e.id)) keys.push('e:' + e.id);
        }
        setSel(keys);
        return;
    }
    // End of a drag: validate with a full solve.
    const after = JSON.stringify(S.doc);
    const before = dr.before;
    S.doc = JSON.parse(before);
    recompute();
    commit('Drag', (d) => {
        const a = JSON.parse(after);
        d.points = a.points;
        d.ents = a.ents;
        d.cons = a.cons;
    });
});

canvas.addEventListener('dblclick', (ev) => {
    const [sx, sy] = evPos(ev);
    const key = pick(sx, sy);
    if (key && key.startsWith('c:')) {
        const c = S.doc.cons[key.slice(2)];
        if (c && DIM_TYPES.has(c.type)) openDimEditor(c.id);
    }
});

canvas.addEventListener('wheel', (ev) => {
    ev.preventDefault();
    const [sx, sy] = evPos(ev);
    S.view.zoomAt(sx, sy, Math.pow(1.0015, -ev.deltaY));
    redraw();
}, { passive: false });

canvas.addEventListener('mouseleave', () => {
    S.mouse.inside = false;
    redraw();
});

// ---------------------------------------------------------------------------
// Keyboard

const KEYMAP = {
    l: () => setTool('line'),
    r: () => setTool('rect'),
    c: () => setTool('circle'),
    a: () => setTool('arc'),
    p: () => setTool('point'),
    d: () => addConstraintCmd('dim'),
    h: () => addConstraintCmd('hor'),
    v: () => addConstraintCmd('ver'),
    f: () => fitView(),
};

window.addEventListener('keydown', (ev) => {
    const tag = (ev.target.tagName || '').toLowerCase();
    if (tag === 'input' || tag === 'textarea' || tag === 'select') return;
    const k = ev.key;
    if ((ev.ctrlKey || ev.metaKey) && !ev.altKey) {
        const kl = k.toLowerCase();
        if (kl === 'z' && !ev.shiftKey) {
            undo();
            ev.preventDefault();
        } else if (kl === 'y' || (kl === 'z' && ev.shiftKey)) {
            redo();
            ev.preventDefault();
        } else if (kl === 's') {
            saveJson();
            ev.preventDefault();
        } else if (kl === 'a') {
            setSel(Object.keys(S.doc.ents).map((id) => 'e:' + id));
            ev.preventDefault();
        }
        return;
    }
    if (k === 'Escape') {
        cancel();
        return;
    }
    if (k === 'Delete' || k === 'Backspace') {
        deleteSelection();
        ev.preventDefault();
        return;
    }
    if (k === 'Enter' && S.tool === 'line') {
        S.ts = {};
        redraw();
        return;
    }
    // Coordinate entry starts the command line.
    if (/^[0-9@.\-]$/.test(k)) {
        const cl = $('cmd');
        cl.focus();
        cl.value = k;
        ev.preventDefault();
        return;
    }
    const f = KEYMAP[k.toLowerCase()];
    if (f && !ev.altKey) {
        f();
        ev.preventDefault();
    }
});

// ---------------------------------------------------------------------------
// Command line

const CMDS = {
    li: () => setTool('line'), line: () => setTool('line'),
    re: () => setTool('rect'), rect: () => setTool('rect'),
    ci: () => setTool('circle'), circle: () => setTool('circle'),
    ar: () => setTool('arc'), arc: () => setTool('arc'),
    po: () => setTool('point'), point: () => setTool('point'),
    sel: () => setTool('select'),
    co: () => addConstraintCmd('coin'), ho: () => addConstraintCmd('hor'), ve: () => addConstraintCmd('ver'),
    pa: () => addConstraintCmd('par'), pe: () => addConstraintCmd('perp'), eq: () => addConstraintCmd('eq'),
    ta: () => addConstraintCmd('tan'), mi: () => addConstraintCmd('mid'), sy: () => addConstraintCmd('sym'),
    fx: () => addConstraintCmd('lock'), fix: () => addConstraintCmd('lock'),
    di: () => addConstraintCmd('dim'), dim: () => addConstraintCmd('dim'),
    dh: () => addConstraintCmd('hdist'), dv: () => addConstraintCmd('vdist'),
    ra: () => addConstraintCmd('rad'), dd: () => addConstraintCmd('dia'),
    cn: () => toggleConstruction(), del: () => deleteSelection(),
    u: () => undo(), undo: () => undo(), redo: () => redo(),
    fit: () => fitView(), new: () => newDocCmd(),
};

const history = [];
let histPos = 0;

function parseCoord(s) {
    // "x,y" absolute, "@dx,dy" relative, "@len<ang" polar relative, "len<ang" polar absolute.
    const m1 = /^(@?)\s*([^,<]+)\s*,\s*([^,<]+)$/.exec(s);
    const m2 = /^(@?)\s*([^,<]+)\s*<\s*([^,<]+)$/.exec(s);
    const ev = (t) => evalExpr(t, S.values);
    let base = { x: 0, y: 0 };
    const last = lastToolPoint();
    if (m1) {
        if (m1[1]) {
            if (!last) throw new Error('No previous point for relative input');
            base = last;
        }
        return { x: base.x + ev(m1[2]), y: base.y + ev(m1[3]) };
    }
    if (m2) {
        if (m2[1]) {
            if (!last) throw new Error('No previous point for relative input');
            base = last;
        }
        const L = ev(m2[2]), a = ev(m2[3]) * DEG;
        return { x: base.x + L * Math.cos(a), y: base.y + L * Math.sin(a) };
    }
    return null;
}

function lastToolPoint() {
    const t = S.ts;
    if (S.tool === 'line' && t.start) return t.start;
    if (S.tool === 'rect' && t.c1) return t.c1;
    if (S.tool === 'circle' && t.c) return t.c;
    if (S.tool === 'arc') return t.s || t.c || null;
    return null;
}

// Snap a typed coordinate onto an existing point when it lands exactly on one.
function coordSnap(x, y) {
    for (const p of Object.values(S.doc.points)) {
        if (Math.abs(p.x - x) < 1e-9 && Math.abs(p.y - y) < 1e-9) return { kind: 'pt', pid: p.id, x, y };
    }
    return { kind: 'typed', x, y };
}

function runCommand(raw) {
    const s = raw.trim();
    if (!s) return;
    history.push(s);
    histPos = history.length;
    // Parameter assignment: name = expr
    const pm = /^([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.+)$/.exec(s);
    if (pm) {
        setParam(pm[1], pm[2].trim());
        return;
    }
    const lc = s.toLowerCase();
    if (CMDS[lc]) {
        CMDS[lc]();
        return;
    }
    if (S.tool !== 'select') {
        try {
            let c = parseCoord(s);
            if (!c && S.tool === 'line' && S.ts.start) {
                // Plain length along the current mouse direction.
                const L = evalExpr(s, S.values);
                const st = S.ts.start;
                let dx = S.mouse.wx - st.x, dy = S.mouse.wy - st.y;
                const n = Math.hypot(dx, dy) || 1;
                dx /= n;
                dy /= n;
                c = { x: st.x + L * dx, y: st.y + L * dy };
            } else if (!c && S.tool === 'circle' && S.ts.c) {
                const D = evalExpr(s, S.values);
                c = { x: S.ts.c.x + D / 2, y: S.ts.c.y };
            }
            if (!c) throw new Error('Expected a coordinate: x,y  @dx,dy  @len<angle');
            const sn = coordSnap(c.x, c.y);
            S.snap = sn;
            if (S.tool === 'arc' && S.ts.s) {
                arcTrack();
            }
            toolPoint(sn);
        } catch (e) {
            message(e.message, 'error');
        }
        return;
    }
    message('Unknown command "' + s + '"', 'error');
}

const cmdEl = $('cmd');
cmdEl.addEventListener('keydown', (ev) => {
    if (ev.key === 'Enter') {
        const v = cmdEl.value;
        cmdEl.value = '';
        runCommand(v);
        if (S.tool === 'select') canvas.focus();
    } else if (ev.key === 'Escape') {
        cmdEl.value = '';
        canvas.focus();
        cancel();
    } else if (ev.key === 'ArrowUp') {
        if (histPos > 0) cmdEl.value = history[--histPos];
        ev.preventDefault();
    } else if (ev.key === 'ArrowDown') {
        if (histPos < history.length - 1) cmdEl.value = history[++histPos];
        else {
            histPos = history.length;
            cmdEl.value = '';
        }
        ev.preventDefault();
    }
});

// ---------------------------------------------------------------------------
// Parameters panel

function setParam(name, expr) {
    if (!NAME_RE.test(name) || isReservedName(name)) return message('Invalid parameter name "' + name + '"', 'error');
    commit('Parameter ' + name, (d) => {
        const p = d.params.find((q) => q.name === name);
        if (p) p.expr = expr;
        else d.params.push({ name, expr });
        const r = evalParams(d.params);
        if (r.errors.has(name)) return r.errors.get(name);
        return null;
    });
}

function renameParam(oldName, newName) {
    if (oldName === newName) return;
    if (!NAME_RE.test(newName) || isReservedName(newName)) {
        message('Invalid parameter name "' + newName + '"', 'error');
        refreshPanels();
        return;
    }
    if (S.doc.params.some((p) => p.name === newName)) {
        message('Parameter "' + newName + '" already exists', 'error');
        refreshPanels();
        return;
    }
    const re = new RegExp('\\b' + oldName + '\\b', 'g');
    commit('Rename parameter', (d) => {
        for (const p of d.params) {
            if (p.name === oldName) p.name = newName;
            p.expr = p.expr.replace(re, newName);
        }
        for (const c of Object.values(d.cons)) {
            for (const f of ['expr', 'ex', 'ey']) {
                if (typeof c[f] === 'string') c[f] = c[f].replace(re, newName);
            }
        }
    });
}

function deleteParam(name) {
    commit('Delete parameter', (d) => {
        d.params = d.params.filter((p) => p.name !== name);
    });
}

function refreshParams() {
    const tb = $('params');
    tb.innerHTML = '';
    for (const p of S.doc.params) {
        const tr = document.createElement('tr');
        const err = S.paramErrors.get(p.name);
        const val = S.values.has(p.name) ? fmt(S.values.get(p.name)) : '';
        tr.innerHTML = '<td><input class="pn"></td><td><input class="pe"></td><td class="pv"></td><td><button class="x" title="Delete">x</button></td>';
        const [n, e] = tr.querySelectorAll('input');
        n.value = p.name;
        e.value = p.expr;
        const pv = tr.querySelector('.pv');
        pv.textContent = err ? 'ERR' : val;
        if (err) {
            pv.title = err;
            pv.className = 'pv err';
        }
        n.addEventListener('change', () => renameParam(p.name, n.value.trim()));
        e.addEventListener('change', () => setParam(p.name, e.value.trim()));
        for (const inp of [n, e]) {
            inp.addEventListener('keydown', (ev) => {
                if (ev.key === 'Enter') inp.blur();
            });
        }
        tr.querySelector('button').addEventListener('click', () => deleteParam(p.name));
        tb.appendChild(tr);
    }
}

$('addParam').addEventListener('click', () => {
    let i = 1;
    while (S.doc.params.some((p) => p.name === 'p' + i)) i++;
    setParam('p' + i, '10');
});

// ---------------------------------------------------------------------------
// Constraints panel

function conDesc(c) {
    const r = [];
    for (const k of M.POINT_KEYS) if (c[k] !== undefined) r.push('P' + c[k]);
    for (const k of M.ENT_KEYS) if (c[k] !== undefined) r.push(entLabel(c[k]));
    return r.join(' ');
}

function entLabel(id) {
    const e = S.doc.ents[id];
    if (!e) return '?' + id;
    return { line: 'L', circle: 'C', arc: 'A', point: 'Pt' }[e.type] + id;
}

const CON_LABEL = {
    hor: 'Horizontal', ver: 'Vertical', par: 'Parallel', perp: 'Perpendicular', eq: 'Equal',
    tan: 'Tangent', on: 'On object', mid: 'Midpoint', sym: 'Symmetric', lock: 'Fix',
    dist: 'Distance', hdist: 'Horiz. dist', vdist: 'Vert. dist', pldist: 'Point-line',
    rad: 'Radius', dia: 'Diameter', ang: 'Angle',
};

function refreshCons() {
    const list = $('cons');
    list.innerHTML = '';
    const bad = new Set([...S.bad, ...S.solve.conflicting]);
    const warn = new Set(S.solve.redundant);
    const selSet = new Set(S.sel);
    for (const c of Object.values(S.doc.cons)) {
        const row = document.createElement('div');
        row.className = 'crow' + (selSet.has('c:' + c.id) ? ' sel' : '') + (bad.has(c.id) ? ' bad' : warn.has(c.id) ? ' warn' : '');
        const name = document.createElement('span');
        name.className = 'cname';
        name.textContent = '#' + c.id + ' ' + CON_LABEL[c.type] + ' ' + conDesc(c);
        row.appendChild(name);
        const fields = c.type === 'lock' ? ['ex', 'ey'] : DIM_TYPES.has(c.type) ? ['expr'] : [];
        for (const f of fields) {
            const inp = document.createElement('input');
            inp.className = 'cexpr';
            inp.value = c[f];
            inp.title = f === 'ex' ? 'X' : f === 'ey' ? 'Y' : 'Value';
            inp.addEventListener('change', () => setConExpr(c.id, f, inp.value.trim()));
            inp.addEventListener('keydown', (ev) => {
                if (ev.key === 'Enter') inp.blur();
            });
            row.appendChild(inp);
        }
        const del = document.createElement('button');
        del.className = 'x';
        del.textContent = 'x';
        del.title = 'Delete constraint';
        del.addEventListener('click', (ev) => {
            ev.stopPropagation();
            commit('Delete constraint', (d) => {
                delete d.cons[c.id];
            }, { allowFail: true });
        });
        row.appendChild(del);
        name.addEventListener('click', (ev) => {
            const k = 'c:' + c.id;
            if (ev.shiftKey || ev.ctrlKey) setSel(S.sel.includes(k) ? S.sel.filter((q) => q !== k) : [...S.sel, k]);
            else setSel([k]);
        });
        row.addEventListener('mouseenter', () => {
            S.hover = 'c:' + c.id;
            redraw();
        });
        row.addEventListener('mouseleave', () => {
            S.hover = null;
            redraw();
        });
        list.appendChild(row);
    }
    $('conCount').textContent = String(Object.keys(S.doc.cons).length);
}

function refreshSelInfo() {
    const el = $('selinfo');
    const s = selParts();
    if (!S.sel.length) {
        el.textContent = 'Nothing selected';
        return;
    }
    const parts = [];
    if (s.pts.length) parts.push(s.pts.length + ' point(s)');
    if (s.lines.length) parts.push(s.lines.length + ' line(s)');
    if (s.curves.length) parts.push(s.curves.length + ' circle/arc');
    if (s.cons.length) parts.push(s.cons.length + ' constraint(s)');
    let info = parts.join(', ');
    if (S.sel.length === 1) {
        const [t, id] = S.sel[0].split(':');
        if (t === 'p') {
            const p = S.doc.points[id];
            info += ' | P' + id + ' = ' + fmt(p.x) + ', ' + fmt(p.y);
        } else if (t === 'e') {
            const e = S.doc.ents[id];
            if (e.type === 'line') {
                const g = M.lineGeom(S.doc, e);
                info += ' | L' + id + ' length ' + fmt(Math.hypot(g.x2 - g.x1, g.y2 - g.y1)) +
                    ' angle ' + fmt(Math.atan2(g.y2 - g.y1, g.x2 - g.x1) / DEG);
            } else if (e.type === 'circle') {
                info += ' | C' + id + ' \u00D8' + fmt(2 * e.r);
            } else if (e.type === 'arc') {
                const g = M.arcGeom(S.doc, e);
                info += ' | A' + id + ' R' + fmt(g.r) + ' sweep ' + fmt((g.a1 - g.a0) / DEG);
            }
        }
    }
    el.textContent = info;
}

function refreshPanels() {
    refreshParams();
    refreshCons();
    refreshSelInfo();
    updateStatus();
}

// ---------------------------------------------------------------------------
// Files

// Save a file. Inside a claude.ai artifact the page cannot start downloads itself,
// so the platform "downloads" capability is used; .dxf is not on its extension
// allowlist, so DXF is delivered there inside a .zip. Standalone, a normal
// browser download is used.
let hostDownloads; // undefined = not checked yet, null = not available
async function getHostDownloads() {
    if (hostDownloads !== undefined) return hostDownloads;
    hostDownloads = null;
    try {
        if (window.claude && typeof window.claude.use === 'function') {
            hostDownloads = await window.claude.use('downloads');
        }
    } catch (e) {
        hostDownloads = null;
    }
    return hostDownloads;
}

function browserDownload(name, data, mime) {
    const blob = new Blob([data], { type: mime });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = name;
    document.body.appendChild(a);
    a.click();
    setTimeout(() => {
        URL.revokeObjectURL(a.href);
        a.remove();
    }, 1000);
}

async function download(name, text, mime) {
    const host = window.claude ? await getHostDownloads() : null;
    if (!host) {
        browserDownload(name, text, mime);
        return;
    }
    let fname = name;
    let data = text;
    if (/\.dxf$/i.test(name)) {
        fname = name.replace(/\.dxf$/i, '.zip');
        data = makeZip([{ name, data: text }]);
    }
    try {
        await host.save({ filename: fname, data });
        if (fname !== name) message('Saved ' + fname + ' (contains ' + name + ')');
    } catch (e) {
        const code = e && e.code;
        if (code === 'declined') message('Save cancelled');
        else message('Save failed: ' + ((e && e.message) || code || e), 'error');
    }
}

function saveJson() {
    download(S.fileName + '.pcad.json', JSON.stringify(S.doc, null, 1), 'application/json');
}

function exportDxfCmd() {
    if (!S.solve.ok) message('Warning: sketch is not solved; exporting current geometry', 'error');
    download(S.fileName + '.dxf', exportDxf(S.doc), 'application/dxf');
}

function newDocCmd() {
    S.undo.push(JSON.stringify(S.doc));
    S.doc = M.newDoc();
    S.fileName = 'part';
    S.sel = [];
    afterLoad();
    message('New drawing (Undo restores the previous one)');
}

function pickFile(accept, cb) {
    const inp = document.createElement('input');
    inp.type = 'file';
    inp.accept = accept;
    inp.addEventListener('change', () => {
        const f = inp.files[0];
        if (!f) return;
        const rd = new FileReader();
        rd.onload = () => cb(f.name, String(rd.result));
        rd.readAsText(f);
    });
    inp.click();
}

function openJson() {
    pickFile('.json,.pcad', (name, text) => {
        try {
            const d = M.validateDoc(JSON.parse(text));
            S.undo.push(JSON.stringify(S.doc));
            S.doc = d;
            S.fileName = name.replace(/\.pcad\.json$|\.json$/i, '');
            S.sel = [];
            afterLoad();
            fitView();
            message('Opened ' + name);
        } catch (e) {
            message('Open failed: ' + e.message, 'error');
        }
    });
}

function importDxfCmd() {
    pickFile('.dxf', (name, text) => {
        let res = null;
        const ok = commit('Import DXF', (d) => {
            res = importDxf(d, text);
            if (!res.count) return 'no supported entities found';
        });
        if (ok) {
            const sk = Object.entries(res.skipped).map(([k, n]) => k + ' x' + n).join(', ');
            message('Imported ' + res.count + ' entities' + (sk ? '; skipped: ' + sk : ''));
            if (S.fileName === 'part') S.fileName = name.replace(/\.dxf$/i, '');
            fitView();
        }
    });
}

// ---------------------------------------------------------------------------
// Toolbar wiring

function wire() {
    for (const b of document.querySelectorAll('[data-tool]')) {
        b.addEventListener('click', () => setTool(b.dataset.tool));
    }
    for (const b of document.querySelectorAll('[data-con]')) {
        b.addEventListener('click', () => addConstraintCmd(b.dataset.con));
    }
    $('bNew').addEventListener('click', newDocCmd);
    $('bOpen').addEventListener('click', openJson);
    $('bSave').addEventListener('click', saveJson);
    $('bImport').addEventListener('click', importDxfCmd);
    $('bExport').addEventListener('click', exportDxfCmd);
    $('bUndo').addEventListener('click', undo);
    $('bRedo').addEventListener('click', redo);
    $('bDel').addEventListener('click', deleteSelection);
    $('bCons').addEventListener('click', toggleConstruction);
    $('bFit').addEventListener('click', fitView);
    $('optGrid').addEventListener('change', (e) => {
        S.opts.gridSnap = e.target.checked;
    });
    $('optHV').addEventListener('change', (e) => {
        S.opts.autoHV = e.target.checked;
    });
    $('optCons').addEventListener('change', (e) => {
        S.opts.showCons = e.target.checked;
        redraw();
    });
    window.addEventListener('resize', resize);
}

// ---------------------------------------------------------------------------
// Start

async function start() {
    let wasm = null;
    const el = document.getElementById('planegcs-wasm');
    if (el) {
        const bin = atob(el.textContent.trim());
        wasm = new Uint8Array(bin.length);
        for (let i = 0; i < bin.length; i++) wasm[i] = bin.charCodeAt(i);
    }
    await initSolver(wasm);
    wire();
    resize();
    let restored = false;
    try {
        const raw = localStorage.getItem(STORAGE_KEY);
        if (raw) {
            const o = JSON.parse(raw);
            S.doc = M.validateDoc(o.doc);
            S.fileName = o.name || 'part';
            restored = Object.keys(S.doc.ents).length > 0;
        }
    } catch (e) {
        S.doc = M.newDoc();
    }
    recompute();
    refreshPanels();
    if (restored) fitView();
    else {
        S.view.cx = 50;
        S.view.cy = 30;
        S.view.scale = Math.min(S.view.w, S.view.h) / 160;
    }
    redraw();
    canvas.focus();
    $('loading').remove();
}

// Test hook.
window.pcad = { S, commit, addConstraintCmd, setParam, setTool, toolPoint, runCommand, exportDxf: () => exportDxf(S.doc), recompute, setSel, undo, redo, fitView };

start().catch((e) => {
    $('loading').textContent = 'Failed to start: ' + e.message;
    console.error(e);
});
