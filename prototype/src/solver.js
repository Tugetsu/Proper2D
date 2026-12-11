// Bridge between the document model and the PlaneGCS solver (WASM).

import { GcsWrapper } from '@salusoft89/planegcs';
import init_planegcs_module from '@salusoft89/planegcs/dist/planegcs_dist/planegcs.js';
import { ORIGIN, arcGeom } from './model.js';
import { evalExpr } from './expr.js';

const DEG = Math.PI / 180;

let gcs = null;

// wasmBytes: optional Uint8Array of planegcs.wasm (used by the single-file build).
export async function initSolver(wasmBytes) {
    const opts = {};
    if (wasmBytes) {
        opts.instantiateWasm = (imports, done) => {
            WebAssembly.instantiate(wasmBytes, imports).then((r) => done(r.instance));
            return {};
        };
    }
    const mod = await init_planegcs_module(opts);
    gcs = new GcsWrapper(new mod.GcsSystem(), mod);
    gcs.debug_mode = 0;
}

const P = (id) => 'p' + id;
const E = (id) => 'e' + id;

// Evaluate the value of a dimension / lock expression. Throws with a readable message.
export function conValue(con, values, field = 'expr') {
    try {
        return evalExpr(con[field], values);
    } catch (e) {
        throw new Error('Constraint ' + con.id + ': ' + e.message);
    }
}

// Endpoint id shared by two line/arc entities, or null.
function sharedEndpoint(doc, id1, id2) {
    const ends = (e) => (e.type === 'line' ? [e.p1, e.p2] : e.type === 'arc' ? [e.s, e.e] : []);
    const a = ends(doc.ents[id1]);
    const b = ends(doc.ents[id2]);
    for (const p of a) if (b.includes(p)) return p;
    return null;
}

function entType(doc, id) {
    const e = doc.ents[id];
    return e ? e.type : null;
}

// Translate one constraint into PlaneGCS primitives.
function conPrims(doc, c, values) {
    const id = 'c' + c.id;
    const t1 = (k) => entType(doc, c[k]);
    switch (c.type) {
        case 'hor':
            if (c.l !== undefined) return [{ id, type: 'horizontal_l', l_id: E(c.l) }];
            return [{ id, type: 'horizontal_pp', p1_id: P(c.a), p2_id: P(c.b) }];
        case 'ver':
            if (c.l !== undefined) return [{ id, type: 'vertical_l', l_id: E(c.l) }];
            return [{ id, type: 'vertical_pp', p1_id: P(c.a), p2_id: P(c.b) }];
        case 'par':
            return [{ id, type: 'parallel', l1_id: E(c.l1), l2_id: E(c.l2) }];
        case 'perp':
            return [{ id, type: 'perpendicular_ll', l1_id: E(c.l1), l2_id: E(c.l2) }];
        case 'eq': {
            const a = t1('e1'), b = t1('e2');
            if (a === 'line' && b === 'line') return [{ id, type: 'equal_length', l1_id: E(c.e1), l2_id: E(c.e2) }];
            if (a === 'circle' && b === 'circle') return [{ id, type: 'equal_radius_cc', c1_id: E(c.e1), c2_id: E(c.e2) }];
            if (a === 'arc' && b === 'arc') return [{ id, type: 'equal_radius_aa', a1_id: E(c.e1), a2_id: E(c.e2) }];
            if (a === 'circle' && b === 'arc') return [{ id, type: 'equal_radius_ca', c1_id: E(c.e1), a2_id: E(c.e2) }];
            if (a === 'arc' && b === 'circle') return [{ id, type: 'equal_radius_ca', c1_id: E(c.e2), a2_id: E(c.e1) }];
            break;
        }
        case 'tan': {
            let a = t1('e1'), b = t1('e2');
            let e1 = c.e1, e2 = c.e2;
            if (b === 'line') {
                [a, b] = [b, a];
                [e1, e2] = [e2, e1];
            }
            // Tangency at a shared endpoint. A curve-to-curve tangent constraint plus a shared
            // point is rank deficient at the solution (the tangent function has an extremum
            // there), so use an equivalent single equation instead:
            //   line-arc: line is perpendicular to the radius through the shared point
            //   arc-arc:  both centers and the shared point are collinear
            const shared = sharedEndpoint(doc, e1, e2);
            if (shared !== null) {
                const A = doc.ents[e1], B = doc.ents[e2];
                if (a === 'line' && b === 'arc') {
                    return [{ id, type: 'perpendicular_pppp', l1p1_id: P(A.p1), l1p2_id: P(A.p2), l2p1_id: P(B.c), l2p2_id: P(shared) }];
                }
                if (a === 'arc' && b === 'arc') {
                    return [{ id, type: 'point_on_line_ppp', p_id: P(B.c), lp1_id: P(A.c), lp2_id: P(shared) }];
                }
            }
            if (a === 'line' && b === 'circle') return [{ id, type: 'tangent_lc', l_id: E(e1), c_id: E(e2) }];
            if (a === 'line' && b === 'arc') return [{ id, type: 'tangent_la', l_id: E(e1), a_id: E(e2) }];
            if (a === 'circle' && b === 'circle') return [{ id, type: 'tangent_cc', c1_id: E(e1), c2_id: E(e2) }];
            if (a === 'arc' && b === 'arc') return [{ id, type: 'tangent_aa', a1_id: E(e1), a2_id: E(e2) }];
            if (a === 'circle' && b === 'arc') return [{ id, type: 'tangent_ca', c_id: E(e1), a_id: E(e2) }];
            if (a === 'arc' && b === 'circle') return [{ id, type: 'tangent_ca', c_id: E(e2), a_id: E(e1) }];
            break;
        }
        case 'on': {
            const t = t1('e');
            if (t === 'line') return [{ id, type: 'point_on_line_pl', p_id: P(c.p), l_id: E(c.e) }];
            if (t === 'circle') return [{ id, type: 'point_on_circle', p_id: P(c.p), c_id: E(c.e) }];
            if (t === 'arc') return [{ id, type: 'point_on_arc', p_id: P(c.p), a_id: E(c.e) }];
            break;
        }
        case 'mid': {
            const l = doc.ents[c.l];
            return [{ id, type: 'p2p_symmetric_ppp', p1_id: P(l.p1), p2_id: P(l.p2), p_id: P(c.p) }];
        }
        case 'sym':
            if (c.l !== undefined) return [{ id, type: 'p2p_symmetric_ppl', p1_id: P(c.a), p2_id: P(c.b), l_id: E(c.l) }];
            return [{ id, type: 'p2p_symmetric_ppp', p1_id: P(c.a), p2_id: P(c.b), p_id: P(c.p) }];
        case 'lock':
            return [
                { id: id + 'x', type: 'coordinate_x', p_id: P(c.p), x: conValue(c, values, 'ex') },
                { id: id + 'y', type: 'coordinate_y', p_id: P(c.p), y: conValue(c, values, 'ey') },
            ];
        case 'dist':
            return [{ id, type: 'p2p_distance', p1_id: P(c.a), p2_id: P(c.b), distance: conValue(c, values) }];
        case 'hdist':
            return [{
                id, type: 'difference',
                param1: { o_id: P(c.a), prop: 'x' }, param2: { o_id: P(c.b), prop: 'x' },
                difference: conValue(c, values),
            }];
        case 'vdist':
            return [{
                id, type: 'difference',
                param1: { o_id: P(c.a), prop: 'y' }, param2: { o_id: P(c.b), prop: 'y' },
                difference: conValue(c, values),
            }];
        case 'pldist':
            return [{ id, type: 'p2l_distance', p_id: P(c.p), l_id: E(c.l), distance: conValue(c, values) }];
        case 'rad': {
            const v = conValue(c, values);
            if (t1('e') === 'circle') return [{ id, type: 'circle_radius', c_id: E(c.e), radius: v }];
            return [{ id, type: 'arc_radius', a_id: E(c.e), radius: v }];
        }
        case 'dia': {
            const v = conValue(c, values);
            if (t1('e') === 'circle') return [{ id, type: 'circle_diameter', c_id: E(c.e), diameter: v }];
            return [{ id, type: 'arc_diameter', a_id: E(c.e), diameter: v }];
        }
        case 'ang':
            return [{ id, type: 'l2l_angle_ll', l1_id: E(c.l1), l2_id: E(c.l2), angle: (c.sgn || 1) * conValue(c, values) * DEG }];
    }
    throw new Error('Constraint ' + c.id + ' (' + c.type + ') does not fit the selected geometry');
}

// Build the complete primitive list. temps: extra temporary constraints (dragging).
export function buildPrims(doc, values, temps = []) {
    const prims = [];
    for (const p of Object.values(doc.points)) {
        prims.push({ id: P(p.id), type: 'point', x: p.x, y: p.y, fixed: p.id === ORIGIN });
    }
    for (const e of Object.values(doc.ents)) {
        if (e.type === 'line') {
            prims.push({ id: E(e.id), type: 'line', p1_id: P(e.p1), p2_id: P(e.p2) });
        } else if (e.type === 'circle') {
            prims.push({ id: E(e.id), type: 'circle', c_id: P(e.c), radius: e.r });
        } else if (e.type === 'arc') {
            const g = arcGeom(doc, e);
            prims.push({
                id: E(e.id), type: 'arc', c_id: P(e.c), start_id: P(e.s), end_id: P(e.e),
                radius: g.r, start_angle: g.a0, end_angle: g.a1,
            });
            prims.push({ id: 'r' + e.id, type: 'arc_rules', a_id: E(e.id) });
        }
    }
    for (const c of Object.values(doc.cons)) {
        for (const p of conPrims(doc, c, values)) prims.push(p);
    }
    temps.forEach((t, i) => prims.push({ ...t, id: 't' + i, temporary: true }));
    return prims;
}

function runOnce(prims) {
    gcs.clear_data();
    gcs.push_primitives_and_params(prims);
    const status = gcs.solve();
    gcs.apply_solution();
    const out = gcs.sketch_index.get_primitives().map((p) => ({ ...p }));
    return {
        status,
        out,
        dof: gcs.gcs.dof(),
        conflicting: gcs.get_gcs_conflicting_constraints(),
        redundant: gcs.get_gcs_redundant_constraints(),
    };
}

const toConIds = (ids) => [...new Set(ids.map((s) => /^c(\d+)/.exec(s)).filter(Boolean).map((m) => m[1]))];

function writeBack(doc, out) {
    for (const p of out) {
        if (p.type === 'point') {
            const id = p.id.slice(1);
            if (doc.points[id] && id !== ORIGIN) {
                doc.points[id].x = p.x;
                doc.points[id].y = p.y;
            }
        } else if (p.type === 'circle') {
            const e = doc.ents[p.id.slice(1)];
            if (e) e.r = p.radius;
        }
    }
}

function finite(out) {
    for (const p of out) {
        if (p.type === 'point' && !(Number.isFinite(p.x) && Number.isFinite(p.y))) return false;
        if ((p.type === 'circle' || p.type === 'arc') && !Number.isFinite(p.radius)) return false;
    }
    return true;
}

// Full solve with diagnosis. Modifies doc in place only on success.
// Returns {ok, status, dof, conflicting:[conId], redundant:[conId], error}
export function solveDoc(doc, values) {
    let prims;
    try {
        prims = buildPrims(doc, values);
    } catch (e) {
        return { ok: false, error: e.message, conflicting: [], redundant: [], dof: null };
    }
    // Pass 1 converges. Pass 2 starts from the solution so that the
    // rank analysis (DOF, redundancy, conflicts) is done at the solved state.
    const r1 = runOnce(prims);
    const r2 = runOnce(r1.out);
    const conflicting = toConIds(r2.conflicting.length ? r2.conflicting : r1.conflicting);
    const redundant = toConIds(r2.redundant);
    const ok = (r2.status === 0 || r2.status === 1) && conflicting.length === 0 && finite(r2.out);
    const res = { ok, status: r2.status, dof: r2.dof, conflicting, redundant, error: null };
    if (ok) writeBack(doc, r2.out);
    else if (conflicting.length) res.error = 'Conflicting constraints: ' + conflicting.join(', ');
    else res.error = 'Solver did not converge (status ' + r2.status + ')';
    return res;
}

// Fast single-pass solve with temporary constraints for interactive dragging.
// Returns true on success (doc updated).
export function solveDrag(doc, values, temps) {
    let prims;
    try {
        prims = buildPrims(doc, values, temps);
    } catch (e) {
        return false;
    }
    const r = runOnce(prims);
    if ((r.status === 0 || r.status === 1) && finite(r.out)) {
        writeBack(doc, r.out);
        return true;
    }
    return false;
}
