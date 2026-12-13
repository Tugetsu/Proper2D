// SVG path data ("d" attribute) to contours of line and cubic parts (SVG fonts,
// OpenType-SVG glyphs, later SVG import). Quadratic curves become exact cubics, arcs are
// approximated by cubics (at most 90 degrees each). No DOM.

import type { Cubic } from './curve';
import type { Pt } from './types';

export type ContourPart = { k: 'seg'; a: Pt; b: Pt } | Cubic;

export interface Contour {
    parts: ContourPart[];
    closed: boolean; // Ended with Z (a closing segment is included when needed)
}

const NUM = /[-+]?(?:\d+\.?\d*|\.\d+)(?:[eE][-+]?\d+)?/y;

// Tokens: command letters and numbers (arc flags may be written without separators).
function tokens(d: string): (string | number)[] {
    const out: (string | number)[] = [];
    let i = 0;
    let lastCmd = '';
    let argIdx = 0;
    while (i < d.length) {
        const ch = d[i] ?? '';
        if (/[\s,]/.test(ch)) {
            i++;
            continue;
        }
        if (/[MmLlHhVvCcSsQqTtAaZz]/.test(ch)) {
            out.push(ch);
            lastCmd = ch;
            argIdx = 0;
            i++;
            continue;
        }
        // Arc flags (4th and 5th argument of each 7) are single digits.
        if ((lastCmd === 'A' || lastCmd === 'a') && (argIdx % 7 === 3 || argIdx % 7 === 4) && (ch === '0' || ch === '1')) {
            out.push(Number(ch));
            argIdx++;
            i++;
            continue;
        }
        NUM.lastIndex = i;
        const m = NUM.exec(d);
        if (!m) throw new Error('Bad path data near "' + d.slice(i, i + 10) + '"');
        out.push(Number(m[0]));
        argIdx++;
        i = NUM.lastIndex;
    }
    return out;
}

const ARGS: Readonly<Record<string, number>> = { m: 2, l: 2, h: 1, v: 1, c: 6, s: 4, q: 4, t: 2, a: 7, z: 0 };

// Cubic pieces of an SVG elliptical arc (endpoint parametrization, SVG spec F.6.5).
function arcCubics(p0: Pt, rx0: number, ry0: number, phiDeg: number, large: boolean, sweep: boolean, p1: Pt): Cubic[] {
    if (p0.x === p1.x && p0.y === p1.y) return [];
    let rx = Math.abs(rx0), ry = Math.abs(ry0);
    if (rx === 0 || ry === 0) return [{ k: 'cubic', p0, p1: lerp(p0, p1, 1 / 3), p2: lerp(p0, p1, 2 / 3), p3: p1 }];
    const phi = phiDeg * Math.PI / 180, cp = Math.cos(phi), sp = Math.sin(phi);
    const dx = (p0.x - p1.x) / 2, dy = (p0.y - p1.y) / 2;
    const x1 = cp * dx + sp * dy, y1 = -sp * dx + cp * dy;
    const lam = (x1 * x1) / (rx * rx) + (y1 * y1) / (ry * ry);
    if (lam > 1) {
        rx *= Math.sqrt(lam);
        ry *= Math.sqrt(lam);
    }
    const num = rx * rx * ry * ry - rx * rx * y1 * y1 - ry * ry * x1 * x1;
    const den = rx * rx * y1 * y1 + ry * ry * x1 * x1;
    let k = Math.sqrt(Math.max(0, num / den));
    if (large === sweep) k = -k;
    const cx1 = k * rx * y1 / ry, cy1 = -k * ry * x1 / rx;
    const cx = cp * cx1 - sp * cy1 + (p0.x + p1.x) / 2, cy = sp * cx1 + cp * cy1 + (p0.y + p1.y) / 2;
    const ang = (ux: number, uy: number, vx: number, vy: number): number => Math.atan2(ux * vy - uy * vx, ux * vx + uy * vy);
    const t1 = ang(1, 0, (x1 - cx1) / rx, (y1 - cy1) / ry);
    let dt = ang((x1 - cx1) / rx, (y1 - cy1) / ry, (-x1 - cx1) / rx, (-y1 - cy1) / ry);
    if (!sweep && dt > 0) dt -= 2 * Math.PI;
    if (sweep && dt < 0) dt += 2 * Math.PI;
    const n = Math.max(1, Math.ceil(Math.abs(dt) / (Math.PI / 2)));
    const h = dt / n;
    const alpha = 4 / 3 * Math.tan(h / 4);
    const at = (t: number): Pt => ({ x: cx + rx * Math.cos(t) * cp - ry * Math.sin(t) * sp, y: cy + rx * Math.cos(t) * sp + ry * Math.sin(t) * cp });
    const der = (t: number): Pt => ({ x: -rx * Math.sin(t) * cp - ry * Math.cos(t) * sp, y: -rx * Math.sin(t) * sp + ry * Math.cos(t) * cp });
    const out: Cubic[] = [];
    let prev = p0;
    for (let i = 0; i < n; i++) {
        const a = t1 + h * i, b = a + h;
        const da = der(a), db = der(b);
        const end = i === n - 1 ? p1 : at(b);
        out.push({ k: 'cubic', p0: prev, p1: { x: prev.x + alpha * da.x, y: prev.y + alpha * da.y },
            p2: { x: end.x - alpha * db.x, y: end.y - alpha * db.y }, p3: end });
        prev = end;
    }
    return out;
}

const lerp = (a: Pt, b: Pt, t: number): Pt => ({ x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t });

// Contours of a path. `map` transforms every point (e.g. font units to y-up).
export function parsePathData(d: string, map: (p: Pt) => Pt = (p) => p): Contour[] {
    const tk = tokens(d);
    const out: Contour[] = [];
    let cur: Contour | null = null;
    let pos: Pt = { x: 0, y: 0 }, start: Pt = { x: 0, y: 0 };
    let lastC: Pt | null = null, lastQ: Pt | null = null; // Reflected control points (S, T)
    let i = 0;
    let cmd = '';
    const num = (): number => {
        const v = tk[i++];
        if (typeof v !== 'number') throw new Error('Bad path data: number expected');
        return v;
    };
    const seg = (b: Pt): void => {
        if (!cur) throw new Error('Bad path data: no current point');
        if (b.x !== pos.x || b.y !== pos.y) cur.parts.push({ k: 'seg', a: map(pos), b: map(b) });
    };
    const cub = (c1: Pt, c2: Pt, b: Pt): void => {
        if (!cur) throw new Error('Bad path data: no current point');
        cur.parts.push({ k: 'cubic', p0: map(pos), p1: map(c1), p2: map(c2), p3: map(b) });
    };
    while (i < tk.length) {
        const t = tk[i];
        if (typeof t === 'string') {
            cmd = t;
            i++;
        } else if (cmd === '') {
            throw new Error('Bad path data: command expected');
        } else if (cmd === 'M') cmd = 'L';
        else if (cmd === 'm') cmd = 'l';
        const rel = cmd === cmd.toLowerCase();
        const c = cmd.toLowerCase();
        const P = (x: number, y: number): Pt => (rel ? { x: pos.x + x, y: pos.y + y } : { x, y });
        if (c === 'z') {
            if (cur) {
                seg(start);
                cur.closed = true;
            }
            pos = start;
            cur = null;
            lastC = lastQ = null;
            continue;
        }
        if ((ARGS[c] ?? 0) > 0 && typeof tk[i] !== 'number') throw new Error('Bad path data: numbers expected after ' + cmd);
        switch (c) {
            case 'm': {
                const p = P(num(), num());
                cur = { parts: [], closed: false };
                out.push(cur);
                pos = start = p;
                lastC = lastQ = null;
                break;
            }
            case 'l': {
                const p = P(num(), num());
                seg(p);
                pos = p;
                lastC = lastQ = null;
                break;
            }
            case 'h': {
                const x = num();
                const p = { x: rel ? pos.x + x : x, y: pos.y };
                seg(p);
                pos = p;
                lastC = lastQ = null;
                break;
            }
            case 'v': {
                const y = num();
                const p = { x: pos.x, y: rel ? pos.y + y : y };
                seg(p);
                pos = p;
                lastC = lastQ = null;
                break;
            }
            case 'c': {
                const c1 = P(num(), num()), c2 = P(num(), num()), b = P(num(), num());
                cub(c1, c2, b);
                pos = b;
                lastC = c2;
                lastQ = null;
                break;
            }
            case 's': {
                const c1 = lastC ? { x: 2 * pos.x - lastC.x, y: 2 * pos.y - lastC.y } : pos;
                const c2 = P(num(), num()), b = P(num(), num());
                cub(c1, c2, b);
                pos = b;
                lastC = c2;
                lastQ = null;
                break;
            }
            case 'q':
            case 't': {
                const q: Pt = c === 'q' ? P(num(), num()) : lastQ ? { x: 2 * pos.x - lastQ.x, y: 2 * pos.y - lastQ.y } : pos;
                const b = P(num(), num());
                cub(lerp(pos, q, 2 / 3), lerp(b, q, 2 / 3), b);
                pos = b;
                lastQ = q;
                lastC = null;
                break;
            }
            case 'a': {
                const rx = num(), ry = num(), rot = num(), large = num() !== 0, sw = num() !== 0;
                const b = P(num(), num());
                if (!cur) throw new Error('Bad path data: no current point');
                for (const k of arcCubics(pos, rx, ry, rot, large, sw, b)) {
                    cur.parts.push({ k: 'cubic', p0: map(k.p0), p1: map(k.p1), p2: map(k.p2), p3: map(k.p3) });
                }
                pos = b;
                lastC = lastQ = null;
                break;
            }
            default: throw new Error('Bad path data: unknown command ' + cmd);
        }
    }
    return out.filter((k) => k.parts.length > 0);
}
