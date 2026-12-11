// DXF export (R12 ASCII, LINE / CIRCLE / ARC) and import (LINE, CIRCLE, ARC,
// LWPOLYLINE, POLYLINE/VERTEX with bulges). Units are assumed to be mm.

import { arcGeom, addPoint, addEnt } from './model.js';

const RAD2DEG = 180 / Math.PI;

function n(v) {
    // Fixed notation, enough digits for 1 nm resolution in mm.
    let s = v.toFixed(6);
    if (s === '-0.000000') s = '0.000000';
    return s;
}

export function exportDxf(doc) {
    const out = [];
    const g = (code, val) => {
        out.push(String(code));
        out.push(String(val));
    };
    g(0, 'SECTION');
    g(2, 'HEADER');
    g(9, '$ACADVER');
    g(1, 'AC1009');
    g(9, '$INSUNITS');
    g(70, 4); // mm (ignored by strict R12 readers, used by most others)
    g(0, 'ENDSEC');
    g(0, 'SECTION');
    g(2, 'TABLES');
    g(0, 'TABLE');
    g(2, 'LAYER');
    g(70, 1);
    g(0, 'LAYER');
    g(2, '0');
    g(70, 0);
    g(62, 7);
    g(6, 'CONTINUOUS');
    g(0, 'ENDTAB');
    g(0, 'ENDSEC');
    g(0, 'SECTION');
    g(2, 'ENTITIES');
    for (const e of Object.values(doc.ents)) {
        if (e.cons) continue;
        if (e.type === 'line') {
            const a = doc.points[e.p1], b = doc.points[e.p2];
            g(0, 'LINE');
            g(8, '0');
            g(10, n(a.x));
            g(20, n(a.y));
            g(30, n(0));
            g(11, n(b.x));
            g(21, n(b.y));
            g(31, n(0));
        } else if (e.type === 'circle') {
            const c = doc.points[e.c];
            g(0, 'CIRCLE');
            g(8, '0');
            g(10, n(c.x));
            g(20, n(c.y));
            g(30, n(0));
            g(40, n(e.r));
        } else if (e.type === 'arc') {
            const a = arcGeom(doc, e);
            let s = a.a0 * RAD2DEG, t = a.a1 * RAD2DEG;
            s = ((s % 360) + 360) % 360;
            t = ((t % 360) + 360) % 360;
            g(0, 'ARC');
            g(8, '0');
            g(10, n(a.cx));
            g(20, n(a.cy));
            g(30, n(0));
            g(40, n(a.r));
            g(50, n(s));
            g(51, n(t));
        }
    }
    g(0, 'ENDSEC');
    g(0, 'EOF');
    return out.join('\r\n') + '\r\n';
}

// ---- Import ----

function readPairs(text) {
    const lines = text.split(/\r?\n/);
    const pairs = [];
    for (let i = 0; i + 1 < lines.length; i += 2) {
        const code = parseInt(lines[i].trim(), 10);
        if (Number.isNaN(code)) throw new Error('Bad DXF group code at line ' + (i + 1));
        pairs.push([code, lines[i + 1].trim()]);
    }
    return pairs;
}

// Split the ENTITIES section into [{type, pairs}].
function entities(pairs) {
    const ents = [];
    let i = 0;
    while (i < pairs.length) {
        if (pairs[i][0] === 0 && pairs[i][1] === 'SECTION' && pairs[i + 1] && pairs[i + 1][1] === 'ENTITIES') {
            i += 2;
            let cur = null;
            while (i < pairs.length && !(pairs[i][0] === 0 && pairs[i][1] === 'ENDSEC')) {
                if (pairs[i][0] === 0) {
                    cur = { type: pairs[i][1], pairs: [] };
                    ents.push(cur);
                } else if (cur) {
                    cur.pairs.push(pairs[i]);
                }
                i++;
            }
            break;
        }
        i++;
    }
    return ents;
}

const num = (pairs, code, def = 0) => {
    const p = pairs.find((q) => q[0] === code);
    return p ? parseFloat(p[1]) : def;
};

// Bulge segment p0->p1 -> arc {cx, cy, r, a0, a1} (CCW a0->a1) or null for straight.
function bulgeArc(p0, p1, b) {
    if (Math.abs(b) < 1e-12) return null;
    const th = 4 * Math.atan(b);
    const dx = p1.x - p0.x, dy = p1.y - p0.y;
    const c = Math.hypot(dx, dy);
    if (c < 1e-12) return null;
    const r = c / (2 * Math.sin(Math.abs(th) / 2));
    // Distance from chord midpoint to center (signed toward the left of p0->p1 for b>0).
    const h = r * Math.cos(th / 2);
    const mx = (p0.x + p1.x) / 2, my = (p0.y + p1.y) / 2;
    const nx = -dy / c, ny = dx / c;
    const sgn = b > 0 ? 1 : -1;
    const cx = mx + sgn * nx * h, cy = my + sgn * ny * h;
    return { cx, cy, r: Math.abs(r), ccw: b > 0 };
}

// Import into doc. Returns {count, skipped: {type: n}}.
export function importDxf(doc, text, tol = 1e-4) {
    const ents = entities(readPairs(text));
    const ptIndex = []; // [{x, y, id}]
    const skipped = {};
    let count = 0;

    const pt = (x, y) => {
        for (const q of ptIndex) {
            if (Math.abs(q.x - x) <= tol && Math.abs(q.y - y) <= tol) return q.id;
        }
        const id = addPoint(doc, x, y);
        ptIndex.push({ x, y, id });
        return id;
    };
    const freePt = (x, y) => addPoint(doc, x, y); // centers are not merged
    const addLine = (x1, y1, x2, y2) => {
        if (Math.hypot(x2 - x1, y2 - y1) < tol) return;
        addEnt(doc, { type: 'line', p1: pt(x1, y1), p2: pt(x2, y2), cons: false });
        count++;
    };
    const addArc = (cx, cy, r, sx, sy, ex, ey) => {
        addEnt(doc, { type: 'arc', c: freePt(cx, cy), s: pt(sx, sy), e: pt(ex, ey), cons: false });
        count++;
    };
    const poly = (verts, closed) => {
        const nv = verts.length;
        const segs = closed ? nv : nv - 1;
        for (let i = 0; i < segs; i++) {
            const a = verts[i], b = verts[(i + 1) % nv];
            const arc = bulgeArc(a, b, a.bulge || 0);
            if (!arc) addLine(a.x, a.y, b.x, b.y);
            else if (arc.ccw) addArc(arc.cx, arc.cy, arc.r, a.x, a.y, b.x, b.y);
            else addArc(arc.cx, arc.cy, arc.r, b.x, b.y, a.x, a.y);
        }
    };

    for (let i = 0; i < ents.length; i++) {
        const e = ents[i];
        const P = e.pairs;
        switch (e.type) {
            case 'LINE':
                addLine(num(P, 10), num(P, 20), num(P, 11), num(P, 21));
                break;
            case 'CIRCLE':
                addEnt(doc, { type: 'circle', c: freePt(num(P, 10), num(P, 20)), r: num(P, 40), cons: false });
                count++;
                break;
            case 'ARC': {
                const cx = num(P, 10), cy = num(P, 20), r = num(P, 40);
                const a0 = num(P, 50) / RAD2DEG, a1 = num(P, 51) / RAD2DEG;
                addArc(cx, cy, r, cx + r * Math.cos(a0), cy + r * Math.sin(a0), cx + r * Math.cos(a1), cy + r * Math.sin(a1));
                break;
            }
            case 'LWPOLYLINE': {
                const verts = [];
                for (const [code, val] of P) {
                    if (code === 10) verts.push({ x: parseFloat(val), y: 0, bulge: 0 });
                    else if (code === 20 && verts.length) verts[verts.length - 1].y = parseFloat(val);
                    else if (code === 42 && verts.length) verts[verts.length - 1].bulge = parseFloat(val);
                }
                poly(verts, (num(P, 70) & 1) === 1);
                break;
            }
            case 'POLYLINE': {
                const closed = (num(P, 70) & 1) === 1;
                const verts = [];
                let j = i + 1;
                while (j < ents.length && ents[j].type === 'VERTEX') {
                    const V = ents[j].pairs;
                    verts.push({ x: num(V, 10), y: num(V, 20), bulge: num(V, 42) });
                    j++;
                }
                poly(verts, closed);
                // Skip the VERTEX entities and the closing SEQEND.
                i = (j < ents.length && ents[j].type === 'SEQEND') ? j : j - 1;
                break;
            }
            default:
                skipped[e.type] = (skipped[e.type] || 0) + 1;
        }
    }
    return { count, skipped };
}
