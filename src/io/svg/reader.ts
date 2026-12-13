// SVG import (SPEC 13): path (all commands), rect (rounded corners too), circle, ellipse,
// line, polyline, polygon and use; transforms; groups become groups; viewBox, width and
// height to mm (absolute units from the file, else px at a DPI the user picks). Circular
// arcs stay arcs (polyline arc segments, circles); elliptic arcs become ellipses where they
// are a whole element, else cubic Bezier segments. Entities take the stroke color (else
// the fill color). Text, images and other elements are counted and reported. Import never
// creates constraints. No DOM.

import { affineEll, ellToCubics, type Ell } from '../../core/curve';
import type { Drawing, NewSeg, Tx } from '../../core/drawing';
import { addEllipse } from '../../core/ellipse';
import { MIN_LENGTH } from '../../core/tolerance';
import { apply, compose, det, rotate, scale, skew, translate, type Affine, IDENTITY } from '../../core/transform';
import type { Color, Id, Pt } from '../../core/types';
import { localName, parseXml, XmlError, type XmlElement } from './xml';

export class SvgError extends Error {
    constructor(msg: string) {
        super(msg);
        this.name = 'SvgError';
    }
}

export interface SvgDoc {
    root: XmlElement;
    // User units to "out" units: mm when the file gives absolute units, else px.
    base: Affine; // Includes Y up: the view box's bottom left at 0,0
    absolute: boolean; // Out units are mm; else px (the caller picks mm per px)
}

export interface SvgReport {
    entities: number;
    groups: number;
    unsupported: Map<string, number>;
    warnings: string[];
}

const UNIT_MM: Readonly<Record<string, number>> = { mm: 1, cm: 10, in: 25.4, pt: 25.4 / 72, pc: 25.4 / 6, q: 0.25 };

// A length attribute: value and unit ('' or px = px; % is not supported).
function length(s: string | undefined): { v: number; unit: string } | null {
    if (s === undefined) return null;
    const m = /^\s*([-+]?(?:\d+\.?\d*|\.\d+)(?:[eE][-+]?\d+)?)\s*([a-zA-Z%]*)\s*$/.exec(s);
    if (!m) return null;
    return { v: parseFloat(m[1] ?? '0'), unit: (m[2] ?? '').toLowerCase() };
}

const nums = (s: string | undefined): number[] =>
    (s ?? '').match(/[-+]?(?:\d+\.?\d*|\.\d+)(?:[eE][-+]?\d+)?/g)?.map(Number) ?? [];

export function parseSvg(text: string): SvgDoc {
    let root: XmlElement;
    try {
        root = parseXml(text);
    } catch (e) {
        throw new SvgError(e instanceof XmlError ? e.message : String(e));
    }
    if (localName(root.name) !== 'svg') throw new SvgError('Not an SVG file');
    const vb = nums(root.attrs.get('viewBox'));
    const w = length(root.attrs.get('width')), h = length(root.attrs.get('height'));
    const absolute = !!w && !!h && w.unit in UNIT_MM && h.unit in UNIT_MM;
    // Width and height in out units (mm when absolute, else px).
    const outW = w && w.unit !== '%' ? w.v * (absolute ? UNIT_MM[w.unit] ?? 1 : 1) : null;
    const outH = h && h.unit !== '%' ? h.v * (absolute ? UNIT_MM[h.unit] ?? 1 : 1) : null;
    let vx = 0, vy = 0, vw = outW ?? 0, vh = outH ?? 0;
    if (vb.length === 4 && (vb[2] ?? 0) > 0 && (vb[3] ?? 0) > 0) [vx = 0, vy = 0, vw = 0, vh = 0] = vb;
    // preserveAspectRatio xMidYMid meet: one scale, the view box centered.
    const sx = outW !== null && vw > 0 ? outW / vw : 1, sy = outH !== null && vh > 0 ? outH / vh : sx;
    const s = Math.min(sx, sy);
    const W = outW ?? vw * s, H = outH ?? vh * s;
    const ox = (W - vw * s) / 2, oy = (H - vh * s) / 2;
    // out = (user - v) * s + offset, then Y up with the bottom edge at 0.
    const toOut = compose(translate(ox, oy), compose(scale(s), translate(-vx, -vy)));
    const base = compose(compose(translate(0, H), scale(1, -1)), toOut);
    return { root, base, absolute };
}

// ---- styles ----

interface Style {
    stroke: string | null; // #rrggbb, 'none' or null (unset)
    fill: string | null;
    hidden: boolean;
}

const NAMED: Readonly<Record<string, string>> = {
    black: '#000000', white: '#ffffff', red: '#ff0000', green: '#008000', lime: '#00ff00', blue: '#0000ff',
    yellow: '#ffff00', cyan: '#00ffff', aqua: '#00ffff', magenta: '#ff00ff', fuchsia: '#ff00ff', gray: '#808080',
    grey: '#808080', silver: '#c0c0c0', maroon: '#800000', olive: '#808000', navy: '#000080', purple: '#800080',
    teal: '#008080', orange: '#ffa500',
};

export function cssColor(v: string): string | null {
    const s = v.trim().toLowerCase();
    if (s === 'none' || s === 'transparent' || s.startsWith('url(')) return 'none';
    if (/^#[0-9a-f]{6}$/.test(s)) return s;
    if (/^#[0-9a-f]{3}$/.test(s)) return '#' + s.slice(1).replace(/./g, (c) => c + c);
    const m = /^rgba?\(\s*([\d.]+)(%?)\s*[, ]\s*([\d.]+)(%?)\s*[, ]\s*([\d.]+)(%?)/.exec(s);
    if (m) {
        const ch = (n: string | undefined, pc: string | undefined): string =>
            Math.max(0, Math.min(255, Math.round((pc ? parseFloat(n ?? '0') * 255 / 100 : parseFloat(n ?? '0'))))).toString(16).padStart(2, '0');
        return '#' + ch(m[1], m[2]) + ch(m[3], m[4]) + ch(m[5], m[6]);
    }
    return NAMED[s] ?? null;
}

function declarations(s: string): Map<string, string> {
    const out = new Map<string, string>();
    for (const part of s.split(';')) {
        const k = part.indexOf(':');
        if (k > 0) out.set(part.slice(0, k).trim().toLowerCase(), part.slice(k + 1).trim());
    }
    return out;
}

// Class rules of <style> elements (selectors ".a" and ".a, .b"; others ignored).
function classRules(root: XmlElement): Map<string, Map<string, string>> {
    const rules = new Map<string, Map<string, string>>();
    const walk = (el: XmlElement): void => {
        if (localName(el.name) === 'style') {
            const css = el.text.replace(/\/\*[\s\S]*?\*\//g, '');
            for (const m of css.matchAll(/([^{}]+)\{([^}]*)\}/g)) {
                const decl = declarations(m[2] ?? '');
                for (const sel of (m[1] ?? '').split(',')) {
                    const c = /^\s*\.([\w-]+)\s*$/.exec(sel);
                    if (!c?.[1]) continue;
                    const have = rules.get(c[1]) ?? new Map<string, string>();
                    for (const [k, v] of decl) have.set(k, v);
                    rules.set(c[1], have);
                }
            }
        }
        for (const c of el.children) walk(c);
    };
    walk(root);
    return rules;
}

function styleOf(el: XmlElement, parent: Style, rules: Map<string, Map<string, string>>): Style {
    const props = new Map<string, string>();
    for (const k of ['stroke', 'fill', 'display', 'visibility']) {
        const v = el.attrs.get(k);
        if (v !== undefined) props.set(k, v);
    }
    for (const c of (el.attrs.get('class') ?? '').split(/\s+/)) for (const [k, v] of rules.get(c) ?? []) props.set(k, v);
    for (const [k, v] of declarations(el.attrs.get('style') ?? '')) props.set(k, v);
    const st = props.get('stroke'), fi = props.get('fill');
    return {
        stroke: st !== undefined ? cssColor(st) ?? parent.stroke : parent.stroke,
        fill: fi !== undefined ? cssColor(fi) ?? parent.fill : parent.fill,
        hidden: parent.hidden || props.get('display') === 'none' || props.get('visibility') === 'hidden',
    };
}

// ---- transforms ----

export function parseTransform(s: string | undefined): Affine {
    let m: Affine = IDENTITY;
    if (!s) return m;
    for (const t of s.matchAll(/(matrix|translate|scale|rotate|skewX|skewY)\s*\(([^)]*)\)/g)) {
        const a = nums(t[2]);
        const n = (i: number, def = 0): number => a[i] ?? def;
        let f: Affine;
        switch (t[1]) {
            case 'matrix': f = { a: n(0, 1), b: n(1), c: n(2), d: n(3, 1), e: n(4), f: n(5) }; break;
            case 'translate': f = translate(n(0), n(1)); break;
            case 'scale': f = scale(n(0, 1), a.length > 1 ? n(1) : n(0, 1)); break;
            case 'rotate': f = rotate(n(0) * Math.PI / 180, { x: n(1), y: n(2) }); break;
            case 'skewX': f = skew(Math.tan(n(0) * Math.PI / 180), 0); break;
            default: f = skew(0, Math.tan(n(0) * Math.PI / 180)); break;
        }
        m = compose(m, f); // The list applies right to left
    }
    return m;
}

// ---- path data ----

type Seg =
    | { k: 'line'; to: Pt }
    | { k: 'cubic'; c1: Pt; c2: Pt; to: Pt }
    | { k: 'arc'; rx: number; ry: number; phi: number; large: boolean; sweep: boolean; to: Pt };

interface Sub {
    start: Pt;
    segs: Seg[];
    closed: boolean;
}

function pathTokens(d: string): (string | number)[] {
    const out: (string | number)[] = [];
    const re = /([MmLlHhVvCcSsQqTtAaZz])|([-+]?(?:\d+\.?\d*|\.\d+)(?:[eE][-+]?\d+)?)/g;
    let cmd = '', arg = 0;
    let m: RegExpExecArray | null;
    let i = 0;
    while (i < d.length) {
        // Arc flags may be written without separators ("a10 10 0 1015 5").
        if ((cmd === 'a' || cmd === 'A') && (arg % 7 === 3 || arg % 7 === 4)) {
            while (i < d.length && /[\s,]/.test(d[i] ?? '')) i++;
            const ch = d[i];
            if (ch === '0' || ch === '1') {
                out.push(ch === '1' ? 1 : 0);
                i++;
                arg++;
                continue;
            }
        }
        re.lastIndex = i;
        m = re.exec(d);
        if (!m) break;
        i = re.lastIndex;
        if (m[1]) {
            cmd = m[1];
            arg = 0;
            out.push(m[1]);
        } else {
            out.push(parseFloat(m[2] ?? '0'));
            arg++;
        }
    }
    return out;
}

export function parsePath(d: string): Sub[] {
    const t = pathTokens(d);
    const subs: Sub[] = [];
    let k = 0, cmd = '';
    let cur: Pt = { x: 0, y: 0 }, start: Pt = { x: 0, y: 0 };
    let sub: Sub | null = null;
    let lastC: Pt | null = null, lastQ: Pt | null = null; // Reflection points of S and T
    const num = (): number => {
        const v = t[k++];
        if (typeof v !== 'number') throw new SvgError('Bad path data');
        return v;
    };
    const push = (s: Seg): void => {
        if (!sub) {
            sub = { start: cur, segs: [], closed: false };
            subs.push(sub);
        }
        sub.segs.push(s);
        cur = s.to;
    };
    while (k < t.length) {
        const tok = t[k];
        if (typeof tok === 'string') {
            cmd = tok;
            k++;
        } else if (cmd === '' || cmd === 'z' || cmd === 'Z') throw new SvgError('Bad path data');
        const rel = cmd === cmd.toLowerCase();
        const P = (x: number, y: number): Pt => (rel ? { x: cur.x + x, y: cur.y + y } : { x, y });
        const C = cmd.toUpperCase();
        let c: Pt | null = null, q: Pt | null = null;
        switch (C) {
            case 'M': {
                cur = P(num(), num());
                start = cur;
                sub = { start: cur, segs: [], closed: false };
                subs.push(sub);
                cmd = rel ? 'l' : 'L'; // Further pairs are lines
                break;
            }
            case 'L': push({ k: 'line', to: P(num(), num()) }); break;
            case 'H': { const x = num(); push({ k: 'line', to: { x: rel ? cur.x + x : x, y: cur.y } }); break; }
            case 'V': { const y = num(); push({ k: 'line', to: { x: cur.x, y: rel ? cur.y + y : y } }); break; }
            case 'C': {
                const c1 = P(num(), num()), c2 = P(num(), num()), to = P(num(), num());
                push({ k: 'cubic', c1, c2, to });
                c = c2;
                break;
            }
            case 'S': {
                const c1 = lastC ? { x: 2 * cur.x - lastC.x, y: 2 * cur.y - lastC.y } : cur;
                const c2 = P(num(), num()), to = P(num(), num());
                push({ k: 'cubic', c1, c2, to });
                c = c2;
                break;
            }
            case 'Q':
            case 'T': {
                const qc: Pt = C === 'Q' ? P(num(), num()) : lastQ ? { x: 2 * cur.x - lastQ.x, y: 2 * cur.y - lastQ.y } : cur;
                const from = cur, to = P(num(), num());
                push({ k: 'cubic', c1: { x: from.x + 2 / 3 * (qc.x - from.x), y: from.y + 2 / 3 * (qc.y - from.y) },
                    c2: { x: to.x + 2 / 3 * (qc.x - to.x), y: to.y + 2 / 3 * (qc.y - to.y) }, to });
                q = qc;
                break;
            }
            case 'A': {
                const rx = num(), ry = num(), phi = num(), large = num() !== 0, sw = num() !== 0;
                push({ k: 'arc', rx: Math.abs(rx), ry: Math.abs(ry), phi: phi * Math.PI / 180, large, sweep: sw, to: P(num(), num()) });
                break;
            }
            case 'Z': {
                if (sub) {
                    (sub).closed = true;
                    cur = start;
                }
                sub = null;
                break;
            }
            default: throw new SvgError('Bad path command ' + cmd);
        }
        lastC = c;
        lastQ = q;
    }
    return subs.filter((s) => s.segs.length > 0);
}

// SVG endpoint arc to an ellipse arc in center form (SVG 1.1 F.6.5): the CCW arc from t0
// by |sweep|, run backwards when sweep < 0.
function arcCenter(from: Pt, s: Extract<Seg, { k: 'arc' }>): { ell: Ell; sweep: number } | null {
    let rx = s.rx, ry = s.ry;
    if (rx === 0 || ry === 0) return null;
    const cs = Math.cos(s.phi), sn = Math.sin(s.phi);
    const dx = (from.x - s.to.x) / 2, dy = (from.y - s.to.y) / 2;
    const x1 = cs * dx + sn * dy, y1 = -sn * dx + cs * dy;
    const lam = (x1 * x1) / (rx * rx) + (y1 * y1) / (ry * ry);
    if (lam > 1) {
        rx *= Math.sqrt(lam);
        ry *= Math.sqrt(lam);
    }
    const num = rx * rx * ry * ry - rx * rx * y1 * y1 - ry * ry * x1 * x1;
    const den = rx * rx * y1 * y1 + ry * ry * x1 * x1;
    const coef = (s.large !== s.sweep ? 1 : -1) * Math.sqrt(Math.max(0, num / den));
    const cx1 = coef * rx * y1 / ry, cy1 = -coef * ry * x1 / rx;
    const c = { x: cs * cx1 - sn * cy1 + (from.x + s.to.x) / 2, y: sn * cx1 + cs * cy1 + (from.y + s.to.y) / 2 };
    const ang = (ux: number, uy: number, vx: number, vy: number): number => Math.atan2(ux * vy - uy * vx, ux * vx + uy * vy);
    const t1 = ang(1, 0, (x1 - cx1) / rx, (y1 - cy1) / ry);
    let dt = ang((x1 - cx1) / rx, (y1 - cy1) / ry, (-x1 - cx1) / rx, (-y1 - cy1) / ry);
    if (!s.sweep && dt > 0) dt -= 2 * Math.PI;
    else if (s.sweep && dt < 0) dt += 2 * Math.PI;
    const t0 = dt >= 0 ? t1 : t1 + dt;
    return { ell: { k: 'ell', c, a: rx, b: ry, rot: s.phi, t0, sweep: Math.abs(dt) }, sweep: dt };
}

// ---- import ----

interface Ctx {
    tx: Tx;
    layer: Id;
    rules: Map<string, Map<string, string>>;
    ids: Map<string, XmlElement>;
    report: SvgReport;
    depth: number;
}

const dist = (a: Pt, b: Pt): number => Math.hypot(a.x - b.x, a.y - b.y);

// One subpath as a polyline (a single open line segment as a line). Returns the entity
// id, or null when nothing is left after zero-length segments are dropped.
function addSub(tx: Tx, sub: Sub, M: Affine): Id | null {
    const T = (p: Pt): Pt => apply(M, p);
    const pts: Pt[] = [T(sub.start)];
    const segs: ({ k: 'line' } | { k: 'arc'; c: Pt; ccw: boolean } | { k: 'cubic'; h1: Pt; h2: Pt })[] = [];
    let from = sub.start;
    const add = (seg: (typeof segs)[number], to: Pt): void => {
        const last = pts[pts.length - 1];
        if (last && dist(last, to) < MIN_LENGTH && seg.k !== 'cubic') return;
        if (last && seg.k === 'cubic' && dist(last, to) < MIN_LENGTH && dist(last, seg.h1) < MIN_LENGTH
            && dist(last, seg.h2) < MIN_LENGTH) return;
        segs.push(seg);
        pts.push(to);
    };
    for (const s of sub.segs) {
        if (s.k === 'line') add({ k: 'line' }, T(s.to));
        else if (s.k === 'cubic') add({ k: 'cubic', h1: T(s.c1), h2: T(s.c2) }, T(s.to));
        else {
            const ac = arcCenter(from, s);
            if (!ac) add({ k: 'line' }, T(s.to));
            else {
                const g = affineEll(ac.ell, T);
                if (Math.abs(g.a - g.b) <= 1e-9 * g.a) {
                    // A circular arc in the drawing: an arc segment (direction after the map).
                    add({ k: 'arc', c: g.c, ccw: (ac.sweep > 0) !== (det(M) < 0) }, T(s.to));
                } else {
                    const t0 = ac.sweep >= 0 ? ac.ell.t0 : ac.ell.t0 + ac.ell.sweep;
                    for (const q of ellToCubics(ac.ell, t0, ac.sweep)) add({ k: 'cubic', h1: T(q.p1), h2: T(q.p2) }, T(q.p3));
                }
            }
        }
        from = s.to;
    }
    let closed = sub.closed;
    const first = pts[0], last = pts[pts.length - 1];
    if (first && last && pts.length > 2 && dist(first, last) < MIN_LENGTH) {
        pts.pop(); // The last segment ends at the first vertex
        closed = true;
    } else if (closed && segs.length >= 1) {
        segs.push({ k: 'line' }); // Z draws the closing line
    }
    if (pts.length < 2 || segs.length === 0) return null;
    if (!closed && segs.length === 1 && segs[0]?.k === 'line' && first && last) {
        return tx.addEntity({ type: 'line', p1: tx.addPoint(first.x, first.y), p2: tx.addPoint(last.x, last.y) });
    }
    const v = pts.map((p) => tx.addPoint(p.x, p.y));
    const ns: NewSeg[] = segs.map((s) => {
        if (s.k === 'line') return { k: 'line' };
        if (s.k === 'arc') return { k: 'arc', c: tx.addPoint(s.c.x, s.c.y), ccw: s.ccw };
        return { k: 'cubic', h1: tx.addPoint(s.h1.x, s.h1.y), h2: tx.addPoint(s.h2.x, s.h2.y) };
    });
    return tx.addEntity({ type: 'polyline', v, segs: ns, closed });
}

function count(r: SvgReport, k: string): void {
    r.unsupported.set(k, (r.unsupported.get(k) ?? 0) + 1);
}

const SKIP = new Set(['defs', 'symbol', 'clipPath', 'mask', 'marker', 'pattern', 'linearGradient', 'radialGradient',
    'style', 'title', 'desc', 'metadata', 'filter', 'script', 'namedview', 'sodipodi:namedview']);

// Elements of el (transformed by M), styles inherited from st. Returns the ids of the
// entities and groups made directly at this level.
function walk(el: XmlElement, M: Affine, st: Style, ctx: Ctx): Id[] {
    const name = localName(el.name);
    if (SKIP.has(name) || SKIP.has(el.name)) return [];
    const style = styleOf(el, st, ctx.rules);
    if (style.hidden) return [];
    const m = compose(M, parseTransform(el.attrs.get('transform')));
    const color: Color = style.stroke && style.stroke !== 'none' ? style.stroke
        : style.fill && style.fill !== 'none' ? style.fill : 'bylayer';
    const tx = ctx.tx;
    const out: Id[] = [];
    const done = (id: Id | null): void => {
        if (id === null) return;
        tx.updateEntity(id, { layer: ctx.layer, color });
        out.push(id);
        ctx.report.entities++;
    };
    const n = (k: string): number => parseFloat(el.attrs.get(k) ?? '0') || 0;
    try {
        switch (name) {
            case 'svg':
            case 'g':
            case 'a':
            case 'switch': {
                const inner = name === 'svg' && ctx.depth > 0 ? compose(m, translate(n('x'), n('y'))) : m;
                const members: Id[] = [];
                ctx.depth++;
                for (const c of el.children) members.push(...walk(c, inner, style, ctx));
                ctx.depth--;
                if (name === 'svg' && ctx.depth === 0) return members; // The document itself is no group
                if (!members.length) return [];
                const label = el.attrs.get('inkscape:label') ?? el.attrs.get('id') ?? 'Group';
                out.push(tx.addGroup(label, members));
                ctx.report.groups++;
                return out;
            }
            case 'use': {
                const href = (el.attrs.get('href') ?? el.attrs.get('xlink:href') ?? '').replace(/^#/, '');
                const target = ctx.ids.get(href);
                if (!target || ctx.depth > 32) {
                    count(ctx.report, 'use (target missing)');
                    return [];
                }
                ctx.depth++;
                const tName = localName(target.name);
                const inner = compose(m, translate(n('x'), n('y')));
                // A symbol is drawn like a group.
                const ids = tName === 'symbol'
                    ? target.children.flatMap((c) => walk(c, inner, style, ctx))
                    : walk(target, inner, style, ctx);
                ctx.depth--;
                return ids;
            }
            case 'path':
                for (const sub of parsePath(el.attrs.get('d') ?? '')) done(addSub(tx, sub, m));
                return out;
            case 'line':
                done(addSub(tx, { start: { x: n('x1'), y: n('y1') }, segs: [{ k: 'line', to: { x: n('x2'), y: n('y2') } }],
                    closed: false }, m));
                return out;
            case 'polyline':
            case 'polygon': {
                const v = nums(el.attrs.get('points'));
                const pts: Pt[] = [];
                for (let i = 0; i + 1 < v.length; i += 2) pts.push({ x: v[i] ?? 0, y: v[i + 1] ?? 0 });
                const [p0, ...rest] = pts;
                if (p0 && rest.length) {
                    done(addSub(tx, { start: p0, segs: rest.map((to) => ({ k: 'line' as const, to })), closed: name === 'polygon' }, m));
                }
                return out;
            }
            case 'rect': {
                const x = n('x'), y = n('y'), w = n('width'), h = n('height');
                if (w <= 0 || h <= 0) return out;
                let rx = el.attrs.has('rx') ? n('rx') : n('ry'), ry = el.attrs.has('ry') ? n('ry') : n('rx');
                rx = Math.min(Math.max(rx, 0), w / 2);
                ry = Math.min(Math.max(ry, 0), h / 2);
                const arc = (to: Pt): Seg => ({ k: 'arc', rx, ry, phi: 0, large: false, sweep: true, to });
                const segs: Seg[] = rx > 0 && ry > 0
                    ? [{ k: 'line', to: { x: x + w - rx, y } }, arc({ x: x + w, y: y + ry }), { k: 'line', to: { x: x + w, y: y + h - ry } },
                        arc({ x: x + w - rx, y: y + h }), { k: 'line', to: { x: x + rx, y: y + h } }, arc({ x, y: y + h - ry }),
                        { k: 'line', to: { x, y: y + ry } }, arc({ x: x + rx, y })]
                    : [{ k: 'line', to: { x: x + w, y } }, { k: 'line', to: { x: x + w, y: y + h } }, { k: 'line', to: { x, y: y + h } },
                        { k: 'line', to: { x, y } }];
                done(addSub(tx, { start: { x: x + rx, y }, segs, closed: true }, m));
                return out;
            }
            case 'circle':
            case 'ellipse': {
                const cx = n('cx'), cy = n('cy');
                const rx = name === 'circle' ? n('r') : n('rx'), ry = name === 'circle' ? n('r') : n('ry');
                if (rx <= 0 || ry <= 0) return out;
                const g = affineEll({ k: 'ell', c: { x: cx, y: cy }, a: rx, b: ry, rot: 0, t0: 0, sweep: 2 * Math.PI }, (p) => apply(m, p));
                if (Math.abs(g.a - g.b) <= 1e-9 * g.a) {
                    done(tx.addEntity({ type: 'circle', c: tx.addPoint(g.c.x, g.c.y), r: g.a }));
                } else done(addEllipse(tx, { c: g.c, a: g.a, b: g.b, rot: g.rot }));
                return out;
            }
            case 'text':
            case 'image':
            case 'foreignObject':
                count(ctx.report, name);
                return out;
            default:
                if (el.children.length) {
                    // Unknown containers: their children may still be drawing elements.
                    for (const c of el.children) out.push(...walk(c, m, style, ctx));
                } else if (!name.includes(':')) count(ctx.report, name);
                return out;
        }
    } catch (e) {
        if (e instanceof SvgError) {
            ctx.report.warnings.push(name + ': ' + e.message);
            return out;
        }
        throw e;
    }
}

// Import into the drawing in one transaction, on `layer` (default: the current layer).
// mmPerUnit: mm per out unit of the document (1 when it has absolute units).
export function importSvg(d: Drawing, doc: SvgDoc, mmPerUnit: number, layer?: Id): { report: SvgReport; ids: Id[] } {
    const report: SvgReport = { entities: 0, groups: 0, unsupported: new Map(), warnings: [] };
    const ids = new Map<string, XmlElement>();
    const index = (el: XmlElement): void => {
        const id = el.attrs.get('id');
        if (id) ids.set(id, el);
        for (const c of el.children) index(c);
    };
    index(doc.root);
    const top: Id[] = [];
    d.transact('Import SVG', (tx) => {
        const ctx: Ctx = { tx, layer: layer ?? d.settings.currentLayer, rules: classRules(doc.root), ids, report, depth: 0 };
        const M = compose(scale(mmPerUnit), doc.base);
        top.push(...walk(doc.root, M, { stroke: null, fill: '#000000', hidden: false }, ctx));
    });
    return { report, ids: top };
}

export function svgReportText(r: SvgReport): string {
    let s = 'Imported ' + r.entities + ' entities';
    if (r.groups) s += ' in ' + r.groups + ' groups';
    if (r.unsupported.size) s += '; not supported: ' + [...r.unsupported].map(([t, n]) => t + ' x' + n).join(', ');
    return s;
}
