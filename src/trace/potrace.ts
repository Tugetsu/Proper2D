// Bitmap tracing: a TypeScript port of Potrace 1.16 by Peter Selinger (GPL-2.0-or-later,
// https://potrace.sourceforge.net; owner decision 2026-12-13). Same algorithm as the C
// original: decompose the bitmap into boundary paths, find the optimal polygon, adjust
// its vertices, smooth the corners into Bezier curves and join curves within the
// optimization tolerance. Coordinates are pixels, y down (row 0 at the top), so a path
// point (x, y) is a pixel corner. No DOM.

export interface TraceParams {
    turdsize: number; // Paths enclosing this area (px) or less are dropped (speckles)
    turnpolicy: 'black' | 'white' | 'left' | 'right' | 'minority' | 'majority';
    alphamax: number; // Corner threshold: 0 = only corners, 1.3334 = no corners
    optcurve: boolean; // Join curve segments
    opttolerance: number; // Allowed error when joining (px)
}

export const DEFAULT_TRACE: Readonly<TraceParams> = {
    turdsize: 2, turnpolicy: 'minority', alphamax: 1, optcurve: true, opttolerance: 0.2,
};

export interface XY {
    x: number;
    y: number;
}

// One closed traced curve: segments from the end of the last one. A corner segment is two
// lines (to the corner, then to the end); a curve segment a cubic Bezier.
export type TraceSeg = { k: 'corner'; c: XY; e: XY } | { k: 'curve'; c1: XY; c2: XY; e: XY };
export interface TracePath {
    sign: 1 | -1; // 1: outline of black area, -1: hole
    area: number; // Enclosed pixels
    segs: TraceSeg[];
}

// Bilevel bitmap: 1 = black (traced), 0 = white.
export class Bitmap {
    readonly data: Uint8Array;
    constructor(readonly w: number, readonly h: number, data?: Uint8Array) {
        this.data = data ?? new Uint8Array(w * h);
    }
    at(x: number, y: number): boolean {
        return x >= 0 && x < this.w && y >= 0 && y < this.h && this.data[this.w * y + x] === 1;
    }
    flip(x: number, y: number): void {
        if (x >= 0 && x < this.w && y >= 0 && y < this.h) {
            const i = this.w * y + x;
            this.data[i] = (this.data[i] ?? 0) ^ 1;
        }
    }
    copy(): Bitmap { return new Bitmap(this.w, this.h, this.data.slice()); }
}

interface Sum {
    x: number;
    y: number;
    xy: number;
    x2: number;
    y2: number;
}

interface Curve {
    n: number;
    tag: ('corner' | 'curve')[];
    c: XY[]; // 3 per segment
    vertex: XY[];
    alpha: number[];
    alpha0: number[];
    beta: number[];
}

interface Path {
    area: number;
    len: number;
    pt: XY[];
    sign: 1 | -1;
    minX: number;
    maxX: number;
    minY: number;
    maxY: number;
    x0: number;
    y0: number;
    sums: Sum[];
    lon: number[];
    m: number;
    po: number[];
    curve: Curve;
}

const newCurve = (n: number): Curve => ({
    n, tag: new Array<'corner' | 'curve'>(n).fill('curve'), c: new Array<XY>(3 * n), vertex: new Array<XY>(n),
    alpha: new Array<number>(n).fill(0), alpha0: new Array<number>(n).fill(0), beta: new Array<number>(n).fill(0),
});

// ---- small helpers ----

const at = <T>(a: readonly T[], i: number): T => a[i] as T; // Index known to be in range
const mod = (a: number, n: number): number => (a >= n ? a % n : a >= 0 ? a : n - 1 - ((-1 - a) % n));
const sign = (x: number): number => (x > 0 ? 1 : x < 0 ? -1 : 0);
const xprod = (p1: XY, p2: XY): number => p1.x * p2.y - p1.y * p2.x;
const cyclic = (a: number, b: number, c: number): boolean => (a <= c ? a <= b && b < c : a <= b || b < c);
const interval = (l: number, a: XY, b: XY): XY => ({ x: a.x + l * (b.x - a.x), y: a.y + l * (b.y - a.y) });
const dpara = (p0: XY, p1: XY, p2: XY): number => (p1.x - p0.x) * (p2.y - p0.y) - (p2.x - p0.x) * (p1.y - p0.y);
const ddenom = (p0: XY, p2: XY): number => {
    const rx = -sign(p2.y - p0.y), ry = sign(p2.x - p0.x);
    return ry * (p2.x - p0.x) - rx * (p2.y - p0.y);
};
const cprod = (p0: XY, p1: XY, p2: XY, p3: XY): number => (p1.x - p0.x) * (p3.y - p2.y) - (p3.x - p2.x) * (p1.y - p0.y);
const iprod = (p0: XY, p1: XY, p2: XY): number => (p1.x - p0.x) * (p2.x - p0.x) + (p1.y - p0.y) * (p2.y - p0.y);
const iprod1 = (p0: XY, p1: XY, p2: XY, p3: XY): number => (p1.x - p0.x) * (p3.x - p2.x) + (p1.y - p0.y) * (p3.y - p2.y);
const ddist = (p: XY, q: XY): number => Math.hypot(p.x - q.x, p.y - q.y);

function bezier(t: number, p0: XY, p1: XY, p2: XY, p3: XY): XY {
    const s = 1 - t;
    return {
        x: s * s * s * p0.x + 3 * (s * s * t) * p1.x + 3 * (t * t * s) * p2.x + t * t * t * p3.x,
        y: s * s * s * p0.y + 3 * (s * s * t) * p1.y + 3 * (t * t * s) * p2.y + t * t * t * p3.y,
    };
}

// Parameter where the Bezier's tangent is parallel to q0q1, or -1.
function tangent(p0: XY, p1: XY, p2: XY, p3: XY, q0: XY, q1: XY): number {
    const A = cprod(p0, p1, q0, q1), B = cprod(p1, p2, q0, q1), C = cprod(p2, p3, q0, q1);
    const a = A - 2 * B + C, b = -2 * A + 2 * B, c = A;
    const d = b * b - 4 * a * c;
    if (a === 0 || d < 0) return -1;
    const s = Math.sqrt(d);
    const r1 = (-b + s) / (2 * a), r2 = (-b - s) / (2 * a);
    if (r1 >= 0 && r1 <= 1) return r1;
    if (r2 >= 0 && r2 <= 1) return r2;
    return -1;
}

// ---- stage 1: paths ----

function majority(bm: Bitmap, x: number, y: number): boolean {
    for (let i = 2; i < 5; i++) {
        let ct = 0;
        for (let a = -i + 1; a <= i - 1; a++) {
            ct += bm.at(x + a, y + i - 1) ? 1 : -1;
            ct += bm.at(x + i - 1, y + a - 1) ? 1 : -1;
            ct += bm.at(x + a - 1, y - i) ? 1 : -1;
            ct += bm.at(x - i, y + a) ? 1 : -1;
        }
        if (ct > 0) return true;
        if (ct < 0) return false;
    }
    return false;
}

function findPath(bm: Bitmap, bm1: Bitmap, x0: number, y0: number, policy: TraceParams['turnpolicy']): Path {
    const pt: XY[] = [];
    let x = x0, y = y0, dirx = 0, diry = 1, area = 0;
    const sgn: 1 | -1 = bm.at(x0, y0) ? 1 : -1;
    let minX = x0, maxX = x0, minY = y0, maxY = y0;
    for (;;) {
        pt.push({ x, y });
        if (x > maxX) maxX = x;
        if (x < minX) minX = x;
        if (y > maxY) maxY = y;
        if (y < minY) minY = y;
        x += dirx;
        y += diry;
        area -= x * diry;
        if (x === x0 && y === y0) break;
        const l = bm1.at(x + (dirx + diry - 1) / 2, y + (diry - dirx - 1) / 2);
        const r = bm1.at(x + (dirx - diry - 1) / 2, y + (diry + dirx - 1) / 2);
        let tmp: number;
        if (r && !l) {
            if (policy === 'right' || (policy === 'black' && sgn === 1) || (policy === 'white' && sgn === -1)
                || (policy === 'majority' && majority(bm1, x, y)) || (policy === 'minority' && !majority(bm1, x, y))) {
                tmp = dirx; // Right turn
                dirx = -diry;
                diry = tmp;
            } else {
                tmp = dirx; // Left turn
                dirx = diry;
                diry = -tmp;
            }
        } else if (r) {
            tmp = dirx;
            dirx = -diry;
            diry = tmp;
        } else if (!l) {
            tmp = dirx;
            dirx = diry;
            diry = -tmp;
        }
    }
    return {
        area, len: pt.length, pt, sign: sgn, minX, maxX, minY, maxY, x0: 0, y0: 0, sums: [], lon: [], m: 0, po: [],
        curve: newCurve(0),
    };
}

// Inverts the inside of a path in bm1 (so the next search finds the next boundary).
function xorPath(bm1: Bitmap, p: Path): void {
    let y1 = at(p.pt, 0).y;
    for (let i = 1; i < p.len; i++) {
        const { x, y } = at(p.pt, i);
        if (y !== y1) {
            const minY = y1 < y ? y1 : y;
            for (let j = x; j < p.maxX; j++) bm1.flip(j, minY);
            y1 = y;
        }
    }
}

function pathList(bm: Bitmap, o: Readonly<TraceParams>, cancelled: () => boolean): Path[] {
    const bm1 = bm.copy();
    const out: Path[] = [];
    let i = 0;
    const n = bm1.w * bm1.h;
    for (;;) {
        while (i < n && bm1.data[i] !== 1) i++;
        if (i >= n) break;
        const x = i % bm1.w, y = Math.floor(i / bm1.w);
        const p = findPath(bm, bm1, x, y, o.turnpolicy);
        xorPath(bm1, p);
        if (p.area > o.turdsize) out.push(p);
        if ((out.length & 255) === 0 && cancelled()) break;
    }
    return out;
}

// ---- stage 2: optimal polygon ----

function calcSums(p: Path): void {
    p.x0 = at(p.pt, 0).x;
    p.y0 = at(p.pt, 0).y;
    const s: Sum[] = [{ x: 0, y: 0, xy: 0, x2: 0, y2: 0 }];
    for (let i = 0; i < p.len; i++) {
        const x = at(p.pt, i).x - p.x0, y = at(p.pt, i).y - p.y0, q = at(s, i);
        s.push({ x: q.x + x, y: q.y + y, xy: q.xy + x * y, x2: q.x2 + x * x, y2: q.y2 + y * y });
    }
    p.sums = s;
}

function calcLon(p: Path): void {
    const n = p.len, pt = p.pt;
    const pivk = new Array<number>(n), nc = new Array<number>(n), ct = [0, 0, 0, 0];
    p.lon = new Array<number>(n);
    const constraint: XY[] = [{ x: 0, y: 0 }, { x: 0, y: 0 }];
    const cur: XY = { x: 0, y: 0 }, off: XY = { x: 0, y: 0 }, dk: XY = { x: 0, y: 0 };
    let k = 0;
    for (let i = n - 1; i >= 0; i--) {
        if (at(pt, i).x !== at(pt, k).x && at(pt, i).y !== at(pt, k).y) k = i + 1;
        nc[i] = k;
    }
    const c0 = at(constraint, 0), c1 = at(constraint, 1);
    for (let i = n - 1; i >= 0; i--) {
        ct[0] = ct[1] = ct[2] = ct[3] = 0;
        let dir = (3 + 3 * (at(pt, mod(i + 1, n)).x - at(pt, i).x) + (at(pt, mod(i + 1, n)).y - at(pt, i).y)) / 2;
        ct[dir] = at(ct, dir) + 1;
        c0.x = c0.y = c1.x = c1.y = 0;
        k = at(nc, i);
        let k1 = i, found = false;
        for (;;) {
            dir = (3 + 3 * sign(at(pt, k).x - at(pt, k1).x) + sign(at(pt, k).y - at(pt, k1).y)) / 2;
            ct[dir] = at(ct, dir) + 1;
            if (ct[0] && ct[1] && ct[2] && ct[3]) {
                pivk[i] = k1;
                found = true;
                break;
            }
            cur.x = at(pt, k).x - at(pt, i).x;
            cur.y = at(pt, k).y - at(pt, i).y;
            if (xprod(c0, cur) < 0 || xprod(c1, cur) > 0) break;
            if (Math.abs(cur.x) > 1 || Math.abs(cur.y) > 1) {
                off.x = cur.x + (cur.y >= 0 && (cur.y > 0 || cur.x < 0) ? 1 : -1);
                off.y = cur.y + (cur.x <= 0 && (cur.x < 0 || cur.y < 0) ? 1 : -1);
                if (xprod(c0, off) >= 0) {
                    c0.x = off.x;
                    c0.y = off.y;
                }
                off.x = cur.x + (cur.y <= 0 && (cur.y < 0 || cur.x < 0) ? 1 : -1);
                off.y = cur.y + (cur.x >= 0 && (cur.x > 0 || cur.y < 0) ? 1 : -1);
                if (xprod(c1, off) <= 0) {
                    c1.x = off.x;
                    c1.y = off.y;
                }
            }
            k1 = k;
            k = at(nc, k1);
            if (!cyclic(k, i, k1)) break;
        }
        if (!found) {
            dk.x = sign(at(pt, k).x - at(pt, k1).x);
            dk.y = sign(at(pt, k).y - at(pt, k1).y);
            cur.x = at(pt, k1).x - at(pt, i).x;
            cur.y = at(pt, k1).y - at(pt, i).y;
            const a = xprod(c0, cur), b = xprod(c0, dk), c = xprod(c1, cur), d = xprod(c1, dk);
            let j = 10000000;
            if (b < 0) j = Math.floor(a / -b);
            if (d > 0) j = Math.min(j, Math.floor(-c / d));
            pivk[i] = mod(k1 + j, n);
        }
    }
    let j = at(pivk, n - 1);
    p.lon[n - 1] = j;
    for (let i = n - 2; i >= 0; i--) {
        if (cyclic(i + 1, at(pivk, i), j)) j = at(pivk, i);
        p.lon[i] = j;
    }
    for (let i = n - 1; cyclic(mod(i + 1, n), j, at(p.lon, i)); i--) p.lon[i] = j;
}

function penalty3(p: Path, i: number, j0: number): number {
    const n = p.len, pt = p.pt, s = p.sums;
    let j = j0, r = 0;
    if (j >= n) {
        j -= n;
        r = 1;
    }
    const sj = at(s, j + 1), si = at(s, i), sn = at(s, n);
    const x = sj.x - si.x + r * sn.x, y = sj.y - si.y + r * sn.y;
    const x2 = sj.x2 - si.x2 + r * sn.x2, xy = sj.xy - si.xy + r * sn.xy, y2 = sj.y2 - si.y2 + r * sn.y2;
    const k = j + 1 - i + r * n;
    const px = (at(pt, i).x + at(pt, j).x) / 2 - at(pt, 0).x, py = (at(pt, i).y + at(pt, j).y) / 2 - at(pt, 0).y;
    const ey = at(pt, j).x - at(pt, i).x, ex = -(at(pt, j).y - at(pt, i).y);
    const a = (x2 - 2 * x * px) / k + px * px, b = (xy - x * py - y * px) / k + px * py, c = (y2 - 2 * y * py) / k + py * py;
    return Math.sqrt(Math.max(0, ex * ex * a + 2 * ex * ey * b + ey * ey * c));
}

function bestPolygon(p: Path): void {
    const n = p.len;
    const pen = new Array<number>(n + 1).fill(0), prev = new Array<number>(n + 1).fill(0);
    const clip0 = new Array<number>(n).fill(0), clip1 = new Array<number>(n + 1).fill(0);
    const seg0 = new Array<number>(n + 1).fill(0), seg1 = new Array<number>(n + 1).fill(0);
    for (let i = 0; i < n; i++) {
        let c = mod(at(p.lon, mod(i - 1, n)) - 1, n);
        if (c === i) c = mod(i + 1, n);
        clip0[i] = c < i ? n : c;
    }
    let j = 1;
    for (let i = 0; i < n; i++) {
        while (j <= at(clip0, i)) {
            clip1[j] = i;
            j++;
        }
    }
    let i = 0;
    for (j = 0; i < n; j++) {
        seg0[j] = i;
        i = at(clip0, i);
    }
    seg0[j] = n;
    const m = j;
    i = n;
    for (j = m; j > 0; j--) {
        seg1[j] = i;
        i = at(clip1, i);
    }
    seg1[0] = 0;
    pen[0] = 0;
    for (j = 1; j <= m; j++) {
        for (i = at(seg1, j); i <= at(seg0, j); i++) {
            let best = -1;
            for (let k = at(seg0, j - 1); k >= at(clip1, i); k--) {
                const thispen = penalty3(p, k, i) + at(pen, k);
                if (best < 0 || thispen < best) {
                    prev[i] = k;
                    best = thispen;
                }
            }
            pen[i] = best;
        }
    }
    p.m = m;
    p.po = new Array<number>(m);
    for (i = n, j = m - 1; i > 0; j--) {
        i = at(prev, i);
        p.po[j] = i;
    }
}

// ---- stage 3: vertex adjustment ----

function pointSlope(p: Path, i0: number, j0: number): { ctr: XY; dir: XY } {
    const n = p.len, s = p.sums;
    let i = i0, j = j0, r = 0;
    while (j >= n) {
        j -= n;
        r += 1;
    }
    while (i >= n) {
        i -= n;
        r -= 1;
    }
    while (j < 0) {
        j += n;
        r -= 1;
    }
    while (i < 0) {
        i += n;
        r += 1;
    }
    const sj = at(s, j + 1), si = at(s, i), sn = at(s, n);
    const x = sj.x - si.x + r * sn.x, y = sj.y - si.y + r * sn.y;
    const x2 = sj.x2 - si.x2 + r * sn.x2, xy = sj.xy - si.xy + r * sn.xy, y2 = sj.y2 - si.y2 + r * sn.y2;
    const k = j + 1 - i + r * n;
    const ctr = { x: x / k, y: y / k };
    let a = (x2 - x * x / k) / k;
    const b = (xy - x * y / k) / k;
    let c = (y2 - y * y / k) / k;
    const lambda2 = (a + c + Math.sqrt((a - c) * (a - c) + 4 * b * b)) / 2;
    a -= lambda2;
    c -= lambda2;
    let l: number;
    const dir = { x: 0, y: 0 };
    if (Math.abs(a) >= Math.abs(c)) {
        l = Math.sqrt(a * a + b * b);
        if (l !== 0) {
            dir.x = -b / l;
            dir.y = a / l;
        }
    } else {
        l = Math.sqrt(c * c + b * b);
        if (l !== 0) {
            dir.x = -c / l;
            dir.y = b / l;
        }
    }
    return { ctr, dir };
}

type Quad = Float64Array; // 3 x 3, row major

function quadform(Q: Quad, w: XY): number {
    const v = [w.x, w.y, 1];
    let sum = 0;
    for (let i = 0; i < 3; i++) for (let j = 0; j < 3; j++) sum += at(v, i) * (Q[i * 3 + j] ?? 0) * at(v, j);
    return sum;
}

function adjustVertices(p: Path): void {
    const m = p.m, po = p.po, n = p.len, pt = p.pt, x0 = p.x0, y0 = p.y0;
    const ctr: XY[] = [], dir: XY[] = [], q: Quad[] = [];
    p.curve = newCurve(m);
    for (let i = 0; i < m; i++) {
        let j = at(po, mod(i + 1, m));
        j = mod(j - at(po, i), n) + at(po, i);
        const r = pointSlope(p, at(po, i), j);
        ctr.push(r.ctr);
        dir.push(r.dir);
    }
    for (let i = 0; i < m; i++) {
        const Qi = new Float64Array(9);
        const di = at(dir, i), ci = at(ctr, i);
        const d = di.x * di.x + di.y * di.y;
        if (d !== 0) {
            const v = [di.y, -di.x, 0];
            v[2] = -at(v, 1) * ci.y - at(v, 0) * ci.x;
            for (let l = 0; l < 3; l++) for (let k = 0; k < 3; k++) Qi[l * 3 + k] = at(v, l) * at(v, k) / d;
        }
        q.push(Qi);
    }
    for (let i = 0; i < m; i++) {
        const Q = new Float64Array(9);
        const s = { x: at(pt, at(po, i)).x - x0, y: at(pt, at(po, i)).y - y0 };
        const qa = at(q, mod(i - 1, m)), qb = at(q, i);
        for (let l = 0; l < 9; l++) Q[l] = (qa[l] ?? 0) + (qb[l] ?? 0);
        const Qa = (r: number, c: number): number => Q[r * 3 + c] ?? 0;
        const w = { x: 0, y: 0 };
        for (;;) {
            const det = Qa(0, 0) * Qa(1, 1) - Qa(0, 1) * Qa(1, 0);
            if (det !== 0) {
                w.x = (-Qa(0, 2) * Qa(1, 1) + Qa(1, 2) * Qa(0, 1)) / det;
                w.y = (Qa(0, 2) * Qa(1, 0) - Qa(1, 2) * Qa(0, 0)) / det;
                break;
            }
            // Degenerate (parallel lines): add a constraint through s.
            let v0: number, v1: number;
            if (Qa(0, 0) > Qa(1, 1)) {
                v0 = -Qa(0, 1);
                v1 = Qa(0, 0);
            } else if (Qa(1, 1)) {
                v0 = -Qa(1, 1);
                v1 = Qa(1, 0);
            } else {
                v0 = 1;
                v1 = 0;
            }
            const d = v0 * v0 + v1 * v1;
            const v = [v0, v1, -v1 * s.y - v0 * s.x];
            for (let l = 0; l < 3; l++) for (let k = 0; k < 3; k++) Q[l * 3 + k] = Qa(l, k) + at(v, l) * at(v, k) / d;
        }
        let dx = Math.abs(w.x - s.x), dy = Math.abs(w.y - s.y);
        if (dx <= 0.5 && dy <= 0.5) {
            p.curve.vertex[i] = { x: w.x + x0, y: w.y + y0 };
            continue;
        }
        // The minimum is outside the unit square around s: best point on its edges.
        let min = quadform(Q, s), xmin = s.x, ymin = s.y;
        if (Qa(0, 0) !== 0) {
            for (let z = 0; z < 2; z++) {
                w.y = s.y - 0.5 + z;
                w.x = -(Qa(0, 1) * w.y + Qa(0, 2)) / Qa(0, 0);
                dx = Math.abs(w.x - s.x);
                const cand = quadform(Q, w);
                if (dx <= 0.5 && cand < min) {
                    min = cand;
                    xmin = w.x;
                    ymin = w.y;
                }
            }
        }
        if (Qa(1, 1) !== 0) {
            for (let z = 0; z < 2; z++) {
                w.x = s.x - 0.5 + z;
                w.y = -(Qa(1, 0) * w.x + Qa(1, 2)) / Qa(1, 1);
                dy = Math.abs(w.y - s.y);
                const cand = quadform(Q, w);
                if (dy <= 0.5 && cand < min) {
                    min = cand;
                    xmin = w.x;
                    ymin = w.y;
                }
            }
        }
        for (let l = 0; l < 2; l++) {
            for (let k = 0; k < 2; k++) {
                w.x = s.x - 0.5 + l;
                w.y = s.y - 0.5 + k;
                const cand = quadform(Q, w);
                if (cand < min) {
                    min = cand;
                    xmin = w.x;
                    ymin = w.y;
                }
            }
        }
        p.curve.vertex[i] = { x: xmin + x0, y: ymin + y0 };
    }
}

function reverse(c: Curve): void {
    const v = c.vertex;
    for (let i = 0, j = c.n - 1; i < j; i++, j--) {
        const t = at(v, i);
        v[i] = at(v, j);
        v[j] = t;
    }
}

// ---- stage 4: smoothing ----

function smooth(c: Curve, alphamax: number): void {
    const m = c.n;
    for (let i = 0; i < m; i++) {
        const j = mod(i + 1, m), k = mod(i + 2, m);
        const vi = at(c.vertex, i), vj = at(c.vertex, j), vk = at(c.vertex, k);
        const p4 = interval(0.5, vk, vj);
        const denom = ddenom(vi, vk);
        let alpha: number;
        if (denom !== 0) {
            const dd = Math.abs(dpara(vi, vj, vk) / denom);
            alpha = (dd > 1 ? 1 - 1 / dd : 0) / 0.75;
        } else {
            alpha = 4 / 3;
        }
        c.alpha0[j] = alpha;
        if (alpha >= alphamax) {
            c.tag[j] = 'corner';
            c.c[3 * j + 1] = vj;
            c.c[3 * j + 2] = p4;
        } else {
            alpha = Math.min(1, Math.max(0.55, alpha));
            c.tag[j] = 'curve';
            c.c[3 * j] = interval(0.5 + 0.5 * alpha, vi, vj);
            c.c[3 * j + 1] = interval(0.5 + 0.5 * alpha, vk, vj);
            c.c[3 * j + 2] = p4;
        }
        c.alpha[j] = alpha;
        c.beta[j] = 0.5;
    }
}

// ---- stage 5: curve optimization ----

interface Opti {
    pen: number;
    c: [XY, XY];
    t: number;
    s: number;
    alpha: number;
}

// Penalty of joining segments i+1..j into one curve; null when not possible.
function optiPenalty(c: Curve, i: number, j: number, tol: number, convc: readonly number[], areac: readonly number[]): Opti | null {
    const m = c.n, vertex = c.vertex;
    if (i === j) return null;
    const i1 = mod(i + 1, m);
    let k1 = mod(i + 1, m);
    const conv = at(convc, k1);
    if (conv === 0) return null;
    const d = ddist(at(vertex, i), at(vertex, i1));
    for (let k = k1; k !== j; k = k1) {
        k1 = mod(k + 1, m);
        const k2 = mod(k + 2, m);
        if (at(convc, k1) !== conv) return null;
        if (sign(cprod(at(vertex, i), at(vertex, i1), at(vertex, k1), at(vertex, k2))) !== conv) return null;
        if (iprod1(at(vertex, i), at(vertex, i1), at(vertex, k1), at(vertex, k2))
            < d * ddist(at(vertex, k1), at(vertex, k2)) * -0.999847695156) return null;
    }
    const p0 = at(c.c, mod(i, m) * 3 + 2), p1 = at(vertex, mod(i + 1, m)), p2 = at(vertex, mod(j, m)), p3 = at(c.c, mod(j, m) * 3 + 2);
    let area = at(areac, j) - at(areac, i);
    area -= dpara(at(vertex, 0), at(c.c, i * 3 + 2), at(c.c, j * 3 + 2)) / 2;
    if (i >= j) area += at(areac, m);
    const A1 = dpara(p0, p1, p2), A2 = dpara(p0, p1, p3), A3 = dpara(p0, p2, p3);
    const A4 = A1 + A3 - A2;
    if (A2 === A1) return null;
    let t = A3 / (A3 - A4);
    const s = A2 / (A2 - A1);
    const A = A2 * t / 2;
    if (A === 0) return null;
    const R = area / A;
    const alpha = 2 - Math.sqrt(4 - R / 0.3);
    const q1 = interval(t * alpha, p0, p1), q2 = interval(s * alpha, p3, p2);
    const res: Opti = { pen: 0, c: [q1, q2], t, s, alpha };
    for (let k = mod(i + 1, m); k !== j; k = k1) {
        k1 = mod(k + 1, m);
        t = tangent(p0, q1, q2, p3, at(vertex, k), at(vertex, k1));
        if (t < -0.5) return null;
        const pt = bezier(t, p0, q1, q2, p3);
        const dd = ddist(at(vertex, k), at(vertex, k1));
        if (dd === 0) return null;
        const d1 = dpara(at(vertex, k), at(vertex, k1), pt) / dd;
        if (Math.abs(d1) > tol) return null;
        if (iprod(at(vertex, k), at(vertex, k1), pt) < 0 || iprod(at(vertex, k1), at(vertex, k), pt) < 0) return null;
        res.pen += d1 * d1;
    }
    for (let k = i; k !== j; k = k1) {
        k1 = mod(k + 1, m);
        const a = at(c.c, k * 3 + 2), b = at(c.c, k1 * 3 + 2);
        t = tangent(p0, q1, q2, p3, a, b);
        if (t < -0.5) return null;
        const pt = bezier(t, p0, q1, q2, p3);
        const dd = ddist(a, b);
        if (dd === 0) return null;
        let d1 = dpara(a, b, pt) / dd;
        let d2 = dpara(a, b, at(vertex, k1)) / dd * 0.75 * at(c.alpha, k1);
        if (d2 < 0) {
            d1 = -d1;
            d2 = -d2;
        }
        if (d1 < d2 - tol) return null;
        if (d1 < d2) res.pen += (d1 - d2) * (d1 - d2);
    }
    return res;
}

function optiCurve(p: Path, tol: number): void {
    const c = p.curve, m = c.n, vert = c.vertex;
    const pt = new Array<number>(m + 1).fill(0), pen = new Array<number>(m + 1).fill(0), len = new Array<number>(m + 1).fill(0);
    const opt = new Array<Opti | null>(m + 1).fill(null);
    const convc = new Array<number>(m).fill(0), areac = new Array<number>(m + 1).fill(0);
    for (let i = 0; i < m; i++) {
        convc[i] = c.tag[i] === 'curve' ? sign(dpara(at(vert, mod(i - 1, m)), at(vert, i), at(vert, mod(i + 1, m)))) : 0;
    }
    let area = 0;
    const p0 = at(vert, 0);
    for (let i = 0; i < m; i++) {
        const i1 = mod(i + 1, m);
        if (c.tag[i1] === 'curve') {
            const alpha = at(c.alpha, i1);
            area += 0.3 * alpha * (4 - alpha) * dpara(at(c.c, i * 3 + 2), at(vert, i1), at(c.c, i1 * 3 + 2)) / 2;
            area += dpara(p0, at(c.c, i * 3 + 2), at(c.c, i1 * 3 + 2)) / 2;
        }
        areac[i + 1] = area;
    }
    pt[0] = -1;
    for (let j = 1; j <= m; j++) {
        pt[j] = j - 1;
        pen[j] = at(pen, j - 1);
        len[j] = at(len, j - 1) + 1;
        for (let i = j - 2; i >= 0; i--) {
            const o = optiPenalty(c, i, mod(j, m), tol, convc, areac);
            if (!o) break;
            if (at(len, j) > at(len, i) + 1 || (at(len, j) === at(len, i) + 1 && at(pen, j) > at(pen, i) + o.pen)) {
                pt[j] = i;
                pen[j] = at(pen, i) + o.pen;
                len[j] = at(len, i) + 1;
                opt[j] = o;
            }
        }
    }
    const om = at(len, m);
    const oc = newCurve(om);
    const s = new Array<number>(om).fill(1), t = new Array<number>(om).fill(1);
    let j = m;
    for (let i = om - 1; i >= 0; i--) {
        const jm = mod(j, m);
        const o = opt[j];
        if (at(pt, j) === j - 1 || !o) {
            oc.tag[i] = at(c.tag, jm);
            oc.c[i * 3] = at(c.c, jm * 3);
            oc.c[i * 3 + 1] = at(c.c, jm * 3 + 1);
            oc.c[i * 3 + 2] = at(c.c, jm * 3 + 2);
            oc.vertex[i] = at(vert, jm);
            oc.alpha[i] = at(c.alpha, jm);
            oc.alpha0[i] = at(c.alpha0, jm);
            oc.beta[i] = at(c.beta, jm);
        } else {
            oc.tag[i] = 'curve';
            oc.c[i * 3] = o.c[0];
            oc.c[i * 3 + 1] = o.c[1];
            oc.c[i * 3 + 2] = at(c.c, jm * 3 + 2);
            oc.vertex[i] = interval(o.s, at(c.c, jm * 3 + 2), at(vert, jm));
            oc.alpha[i] = o.alpha;
            oc.alpha0[i] = o.alpha;
            s[i] = o.s;
            t[i] = o.t;
        }
        j = at(pt, j);
    }
    for (let i = 0; i < om; i++) oc.beta[i] = at(s, i) / (at(s, i) + at(t, mod(i + 1, om)));
    p.curve = oc;
}

// ---- driver ----

export class TraceCancelled extends Error {
    constructor() {
        super('Trace cancelled');
        this.name = 'TraceCancelled';
    }
}

// Traces a bitmap into closed curves (outlines and holes).
export function traceBitmap(bm: Bitmap, params: Partial<TraceParams> = {}, cancelled: () => boolean = () => false): TracePath[] {
    const o = { ...DEFAULT_TRACE, ...params };
    const alphamax = Math.max(0, Math.min(4 / 3, o.alphamax));
    const out: TracePath[] = [];
    for (const p of pathList(bm, o, cancelled)) {
        if (cancelled()) throw new TraceCancelled();
        calcSums(p);
        calcLon(p);
        bestPolygon(p);
        adjustVertices(p);
        if (p.sign === -1) reverse(p.curve);
        smooth(p.curve, alphamax);
        if (o.optcurve && o.opttolerance > 0) optiCurve(p, o.opttolerance);
        const c = p.curve;
        const segs: TraceSeg[] = [];
        for (let i = 0; i < c.n; i++) {
            const e = at(c.c, i * 3 + 2);
            if (c.tag[i] === 'corner') segs.push({ k: 'corner', c: at(c.c, i * 3 + 1), e });
            else segs.push({ k: 'curve', c1: at(c.c, i * 3), c2: at(c.c, i * 3 + 1), e });
        }
        if (segs.length) out.push({ sign: p.sign, area: p.area, segs });
    }
    if (cancelled()) throw new TraceCancelled();
    return out;
}
