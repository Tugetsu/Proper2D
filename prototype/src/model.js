// Document model.
//
// doc = {
//   version, nextId,
//   points: { id: {id, x, y} },            // id "0" is the fixed origin
//   ents:   { id: line | circle | arc | point },
//   cons:   { id: constraint },
//   params: [ {name, expr} ],
// }
//
// Entities:
//   {id, type:'line',   p1, p2, cons}
//   {id, type:'circle', c, r, cons}
//   {id, type:'arc',    c, s, e, cons}     // CCW from s to e around c
//   {id, type:'point',  p}
// "cons" = construction geometry (not exported).
//
// Constraints. Point refs use keys a, b, p. Entity refs use l, l1, l2, e, e1, e2.
//   hor   {l} or {a, b}
//   ver   {l} or {a, b}
//   par   {l1, l2}
//   perp  {l1, l2}
//   eq    {e1, e2}          line/line, or circle/arc combos
//   tan   {e1, e2}          line/circle/arc combos (not line/line)
//   on    {p, e}            point on line/circle/arc
//   mid   {p, l}            point at midpoint of line
//   sym   {a, b, l} or {a, b, p}   symmetric about line or point
//   lock  {p, ex, ey}       fixed coordinates (expressions)
// Dimensions (have expr and lab = label offset {x, y} in world units):
//   dist  {a, b}
//   hdist {a, b}            b.x - a.x
//   vdist {a, b}            b.y - a.y
//   pldist {p, l}
//   rad   {e}               circle or arc
//   dia   {e}
//   ang   {l1, l2, sgn}     angle in degrees, sgn = +1 / -1 direction

export const ORIGIN = '0';

export const POINT_KEYS = ['a', 'b', 'p'];
export const ENT_KEYS = ['l', 'l1', 'l2', 'e', 'e1', 'e2'];
export const DIM_TYPES = new Set(['dist', 'hdist', 'vdist', 'pldist', 'rad', 'dia', 'ang']);

export function newDoc() {
    return {
        version: 1,
        nextId: 1,
        points: { [ORIGIN]: { id: ORIGIN, x: 0, y: 0 } },
        ents: {},
        cons: {},
        params: [],
    };
}

export function newId(doc) {
    return String(doc.nextId++);
}

export function addPoint(doc, x, y) {
    const id = newId(doc);
    doc.points[id] = { id, x, y };
    return id;
}

export function addEnt(doc, ent) {
    ent.id = newId(doc);
    doc.ents[ent.id] = ent;
    return ent.id;
}

export function addCon(doc, con) {
    con.id = newId(doc);
    doc.cons[con.id] = con;
    return con.id;
}

export function entPoints(ent) {
    switch (ent.type) {
        case 'line': return [ent.p1, ent.p2];
        case 'circle': return [ent.c];
        case 'arc': return [ent.c, ent.s, ent.e];
        case 'point': return [ent.p];
    }
    return [];
}

export function conPointRefs(con) {
    return POINT_KEYS.filter((k) => con[k] !== undefined).map((k) => con[k]);
}

export function conEntRefs(con) {
    return ENT_KEYS.filter((k) => con[k] !== undefined).map((k) => con[k]);
}

// Arc geometry derived from its three points.
export function arcGeom(doc, a) {
    const c = doc.points[a.c];
    const s = doc.points[a.s];
    const e = doc.points[a.e];
    const r = Math.hypot(s.x - c.x, s.y - c.y);
    const a0 = Math.atan2(s.y - c.y, s.x - c.x);
    let a1 = Math.atan2(e.y - c.y, e.x - c.x);
    while (a1 <= a0) a1 += 2 * Math.PI;
    return { cx: c.x, cy: c.y, r, a0, a1 };
}

export function lineGeom(doc, l) {
    const p1 = doc.points[l.p1];
    const p2 = doc.points[l.p2];
    return { x1: p1.x, y1: p1.y, x2: p2.x, y2: p2.y };
}

// Signed angle (radians) from direction of l1 to direction of l2, in (-pi, pi].
export function lineAngle(doc, l1, l2) {
    const a = lineGeom(doc, l1);
    const b = lineGeom(doc, l2);
    const ux = a.x2 - a.x1, uy = a.y2 - a.y1;
    const vx = b.x2 - b.x1, vy = b.y2 - b.y1;
    return Math.atan2(ux * vy - uy * vx, ux * vx + uy * vy);
}

// Remove points not used by any entity or constraint (origin is kept).
export function gcPoints(doc) {
    const used = new Set([ORIGIN]);
    for (const e of Object.values(doc.ents)) entPoints(e).forEach((p) => used.add(p));
    for (const id of Object.keys(doc.points)) {
        if (!used.has(id)) delete doc.points[id];
    }
}

// Remove constraints whose references no longer exist or became degenerate.
export function gcCons(doc) {
    for (const c of Object.values(doc.cons)) {
        const prefs = conPointRefs(c);
        const erefs = conEntRefs(c);
        let bad = prefs.some((p) => !doc.points[p]) || erefs.some((e) => !doc.ents[e]);
        if (!bad && (c.a !== undefined && c.a === c.b)) bad = true;
        if (!bad && c.l1 !== undefined && c.l1 === c.l2) bad = true;
        if (!bad && c.e1 !== undefined && c.e1 === c.e2) bad = true;
        if (bad) delete doc.cons[c.id];
    }
}

export function deleteEnts(doc, ids) {
    for (const id of ids) delete doc.ents[id];
    gcPoints(doc);
    gcCons(doc);
}

// Entities that use a point.
export function entsUsingPoint(doc, pid) {
    return Object.values(doc.ents).filter((e) => entPoints(e).includes(pid));
}

// Merge point 'from' into point 'to'. Returns error string or null.
export function mergePoints(doc, to, from) {
    if (to === from) return null;
    if (from === ORIGIN) {
        const t = to;
        to = from;
        from = t;
    }
    for (const e of Object.values(doc.ents)) {
        const pts = entPoints(e);
        if (pts.includes(to) && pts.includes(from)) {
            return 'Both points belong to the same entity';
        }
    }
    for (const e of Object.values(doc.ents)) {
        for (const k of ['p1', 'p2', 'c', 's', 'e', 'p']) {
            if (e[k] === from) e[k] = to;
        }
    }
    for (const c of Object.values(doc.cons)) {
        for (const k of POINT_KEYS) {
            if (c[k] === from) c[k] = to;
        }
    }
    delete doc.points[from];
    gcCons(doc);
    return null;
}

export function clone(doc) {
    return JSON.parse(JSON.stringify(doc));
}

// Basic validation of a loaded document.
export function validateDoc(doc) {
    if (!doc || typeof doc !== 'object') throw new Error('Not a document');
    for (const k of ['points', 'ents', 'cons']) {
        if (!doc[k] || typeof doc[k] !== 'object') throw new Error('Missing ' + k);
    }
    if (!Array.isArray(doc.params)) doc.params = [];
    if (!doc.points[ORIGIN]) doc.points[ORIGIN] = { id: ORIGIN, x: 0, y: 0 };
    doc.points[ORIGIN].x = 0;
    doc.points[ORIGIN].y = 0;
    let maxId = 0;
    for (const coll of [doc.points, doc.ents, doc.cons]) {
        for (const id of Object.keys(coll)) maxId = Math.max(maxId, parseInt(id, 10) || 0);
    }
    doc.nextId = Math.max(doc.nextId || 1, maxId + 1);
    gcCons(doc);
    return doc;
}
