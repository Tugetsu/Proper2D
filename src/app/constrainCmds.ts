// Constraint and dimension commands (SPEC 7.1, roadmap Phase 2). A command applies at
// once when the selection fits; otherwise it starts a pick tool. Codes: K* geometric
// constraints, D* dimensions (QCAD dimension codes where they exist). No DOM.

import { mirrorObject, mirrorPoints, plainObject } from '../core/symmetric';
import { angxLabel } from '../tools/typed';
import { isAngleDim,
    CONSTRAINT_LABEL, curveEnds, dimFactor, measureDim, measureDimShown, type DimGeo, signedAngle, type DimConstraint, type NewConstraint,
} from '../core/constraints';
import type { Tx } from '../core/drawing';
import { angleTo, dist } from '../core/geom';
import { LLDIST_PARALLEL_ANGLE, MIN_LENGTH } from '../core/tolerance';
import { entityPointIds, isAxis, ORIGIN_PT, type Entity, type Id, type Pt } from '../core/types';
import {
    PickTool, picksFit, wantMatches, wantsText, type AxesUse, type Pick, type PickFlow, type PickStep, type Want,
} from '../tools/pick';
import type { Editor } from './editor';
import { fmtNum } from './format';

// Default label distance from the measured geometry, in screen pixels.
const LABEL_OFFSET_PX = 28;

type Add = (id: string, label: string, run: () => void, enabled?: () => boolean) => void;

export interface ConstraintCommand {
    code: string;
    label: string;
    dim: boolean;
}

export const CONSTRAINT_COMMANDS: readonly ConstraintCommand[] = [
    { code: 'kc', label: 'Coincident', dim: false },
    { code: 'ko', label: 'Point on object', dim: false },
    { code: 'kh', label: 'Horizontal', dim: false },
    { code: 'kv', label: 'Vertical', dim: false },
    { code: 'kp', label: 'Parallel', dim: false },
    { code: 'kn', label: 'Perpendicular', dim: false },
    { code: 'kt', label: 'Tangent', dim: false },
    { code: 'kg', label: 'Smooth joint', dim: false }, // Not in the menus: Tangent makes it (owner 2026-12-15)
    { code: 'ke', label: 'Equal', dim: false },
    { code: 'km', label: 'Midpoint', dim: false },
    { code: 'ks', label: 'Symmetric', dim: false },
    { code: 'kf', label: 'Fix point', dim: false },
    { code: 'kx', label: 'Fix entity', dim: false },
    { code: 'd', label: 'Smart dimension', dim: true },
    { code: 'da', label: 'Distance', dim: true },
    { code: 'dh', label: 'Horizontal distance', dim: true },
    { code: 'dv', label: 'Vertical distance', dim: true },
    { code: 'dp', label: 'Point-line distance', dim: true },
    { code: 'dl', label: 'Line-line distance', dim: true },
    { code: 'dr', label: 'Radius', dim: true },
    { code: 'dd', label: 'Diameter', dim: true },
    { code: 'dn', label: 'Angle', dim: true },
    { code: 'dx', label: 'Angle from X axis', dim: true },
    { code: 'dq', label: 'Area', dim: true },
    { code: 'dc', label: 'Arc length', dim: true },
];

const pointOf = (p: Pick): Id => p.id;

export class ConstraintCommands {
    constructor(private readonly ed: Editor) {}

    register(add: Add): void {
        for (const c of CONSTRAINT_COMMANDS) {
            add(c.code, c.label, () => { this.run(c.code); }, () => this.ed.solve.solver !== null);
        }
        add('kd', 'Toggle measure only', () => { this.toggleDriving(); });
    }

    // ---- helpers ----

    // Selected entities that are operands: an entity whose node is selected only hosts
    // that point (select a line, click its end: the operand is the point). A polyline of
    // one segment is that line or arc.
    private sel(): Readonly<Entity>[] {
        const pts = this.ed.selectedPoints;
        return [...this.ed.selection].map((id) => plainObject(this.ed.drawing, id)).filter((e): e is Readonly<Entity> => !!e &&
            !entityPointIds(e).some((p) => pts.has(p)));
    }

    // The selection as picks: selected points (in click order), then operand entities.
    private operands(): Pick[] {
        const d = this.ed.drawing;
        const out: Pick[] = [];
        for (const id of this.ed.selectedPoints) {
            const p = d.point(id);
            if (p) out.push({ kind: 'point', id, at: { x: p.x, y: p.y } });
        }
        for (const e of this.sel()) out.push({ kind: 'entity', id: e.id, type: e.type, at: { x: 0, y: 0 } });
        return out;
    }

    // Entity count for the direct "selection fits" shortcuts; 0 while points are selected
    // (then the selection goes through the pick flow, see tool()).
    private count(): number {
        return this.ed.selectedPoints.size ? 0 : this.sel().length;
    }

    private P(id: Id): Pt {
        const p = this.ed.drawing.point(id);
        if (!p) throw new Error('No point ' + id);
        return p;
    }

    // Add constraints in one transaction. Returns their ids, or null when refused.
    commit(label: string, fn: (tx: Tx) => Id[]): Id[] | null {
        try {
            const ids = this.ed.drawing.transact(label, fn);
            this.ed.message(label + ' added');
            return ids;
        } catch (e) {
            this.ed.message(e instanceof Error ? e.message : String(e), 'error');
            return null;
        }
    }

    private addAll(label: string, list: NewConstraint[]): Id[] | null {
        return this.commit(label, (tx) => list.map((c) => tx.addConstraint(c)));
    }

    // Apply the flow to the selection when it fits, else start the pick tool.
    private tool(code: string, label: string, flow: PickFlow): void {
        const ops = this.operands();
        if (ops.length && picksFit(flow, ops)) {
            flow.done(ops);
            return;
        }
        this.ed.startTool(new PickTool(this.ed, code, label, flow));
    }

    // Flow from a list of steps; `make` builds the result from all picks.
    // Every tool starts over after its constraint or dimension, until Esc (owner 2026-12-15).
    private steps(steps: (picks: readonly Pick[]) => PickStep | null, done: (picks: readonly Pick[]) => boolean): PickFlow {
        return { step: steps, done, repeat: true };
    }

    // ---- dispatch ----

    run(code: string): void {
        const lines = this.sel().filter((e) => e.type === 'line');
        const curves = this.sel().filter((e) => e.type === 'circle' || e.type === 'arc');
        const all = this.sel();
        const n = this.count();
        const L = CONSTRAINT_COMMANDS.find((c) => c.code === code)?.label ?? code;
        switch (code) {
            case 'kc':
                this.tool(code, L, this.steps((p) => (p.length === 0 ? { prompt: 'Select the point to move', wants: ['point'] }
                    : p.length === 1 ? { prompt: 'Select the target point or a line, circle or arc', wants: ['point', 'lcc'], axes: 'both' } : null),
                (p) => this.coincident(p)));
                return;
            case 'ko':
                this.tool(code, L, this.steps((p) => (p.length === 0 ? { prompt: 'Select a point', wants: ['point'], axes: 'origin' }
                    : p.length === 1 ? { prompt: 'Select a line, circle, arc, ellipse or spline', wants: ['on'], axes: 'both' } : null),
                (p) => !!this.addAll(L, [{ type: 'on', p: pointOf(p[0] as Pick), e: (p[1] as Pick).id }])));
                return;
            case 'kh':
            case 'kv': {
                const t = code === 'kh' ? 'hor' : 'ver';
                if (n > 0 && lines.length === n) {
                    this.addAll(L, lines.map((l) => ({ type: t, l: l.id })));
                    return;
                }
                this.tool(code, L, this.steps((p) => {
                    if (p.length === 0) return { prompt: 'Select a line or a first point', wants: ['point', 'line'], axes: 'origin' };
                    if (p.length === 1 && p[0]?.kind === 'point') return { prompt: 'Select the second point', wants: ['point'], axes: 'origin' };
                    return null;
                }, (p) => {
                    const [a, b] = p;
                    if (a?.kind === 'entity') return !!this.addAll(L, [{ type: t, l: a.id }]);
                    return !!this.addAll(L, [{ type: t === 'hor' ? 'horp' : 'verp', a: a?.id ?? 0, b: b?.id ?? 0 }]);
                }));
                return;
            }
            case 'kp':
            case 'kn': {
                const t = code === 'kp' ? 'par' : 'perp';
                const first = lines[0];
                if (first && lines.length === n && (t === 'par' ? n >= 2 : n === 2)) {
                    this.addAll(L, lines.slice(1).map((l) => ({ type: t, l1: first.id, l2: l.id })));
                    return;
                }
                this.tool(code, L, this.two('line', 'line', (a, b) => !!this.addAll(L, [{ type: t, l1: a.id, l2: b.id }]), 'both'));
                return;
            }
            case 'kt': {
                // One command for both (owner 2026-12-15): curves that share an end point go on
                // smoothly there, others touch.
                this.tool(code, L, this.two('on', 'on', (a, b) => this.tangent(L, a.id, b.id), 'both'));
                return;
            }
            case 'kg':
                this.tool(code, L, this.two('joint', 'joint', (a, b) => !!this.addAll(L, [{ type: 'smooth', e1: a.id, e2: b.id }])));
                return;
            case 'ke': {
                const ells = all.filter((e) => e.type === 'ellipse' || e.type === 'ellipseArc');
                const list = lines.length === n ? lines : curves.length === n ? curves : ells.length === n ? ells : [];
                const first = list[0];
                if (first && n >= 2) {
                    this.addAll(L, list.slice(1).map((e) => ({ type: 'eq', e1: first.id, e2: e.id })));
                    return;
                }
                this.tool(code, L, this.two('eq', 'eq', (a, b) => !!this.addAll(L, [{ type: 'eq', e1: a.id, e2: b.id }])));
                return;
            }
            case 'km':
                this.tool(code, L, this.two('point', 'line', (a, b) => !!this.addAll(L, [{ type: 'mid', p: a.id, l: b.id }])));
                return;
            case 'ks': // The axis, the object that stays, the object that becomes its mirror image
                this.tool(code, L, this.steps((p) => {
                    const [, m] = p;
                    if (p.length === 0) return { prompt: 'Select the symmetry axis: a line, or the X or Y axis', wants: ['line'], axes: 'both' };
                    if (p.length === 1) return { prompt: 'Select the object or point that stays', wants: ['point', 'plain'] };
                    if (p.length > 2 || !m) return null;
                    if (m.kind === 'point') return { prompt: 'Select the point that becomes its mirror image', wants: ['point'] };
                    const t = plainObject(this.ed.drawing, m.id)?.type ?? m.type;
                    const w = (t === 'polyline' ? 'poly' : t) as Want;
                    return { prompt: 'Select the ' + wantsText([w]) + ' that becomes its mirror image',
                        wants: t === 'line' || t === 'arc' ? [w, 'poly'] : [w] };
                }, (p) => {
                    const [l, x, y] = p;
                    if (!l || !x || !y) return false;
                    return !!this.commit(L, (tx) => (x.kind === 'point' ? mirrorPoints(tx, l.id, x.id, y.id) : mirrorObject(tx, l.id, x.id, y.id)));
                }));
                return;
            case 'kf':
                this.tool(code, L, this.steps((p) => (p.length === 0 ? { prompt: 'Select a point to fix', wants: ['point'] } : null),
                    (p) => !!this.addAll(L, [{ type: 'fix', p: p[0]?.id ?? 0 }])));
                return;
            case 'kx':
                if (n > 0) {
                    this.addAll(L, all.map((e) => ({ type: 'fixent', e: this.ed.drawing.ownerOf(e.id) })));
                    return;
                }
                this.tool(code, L, this.steps((p) => (p.length === 0 ? { prompt: 'Select an entity to fix', wants: ['any'] } : null),
                    (p) => !!this.addAll(L, [{ type: 'fixent', e: p[0]?.id ?? 0 }])));
                return;
            default:
                this.runDim(code, L);
        }
    }

    private tangent(L: string, e1: Id, e2: Id): boolean {
        const a = this.ed.drawing.geo(e1), b = this.ed.drawing.geo(e2);
        if (!a || !b) return false;
        const joint = (e: Readonly<Entity>): boolean => wantMatches('joint', e.type);
        const ends = curveEnds(a), shared = curveEnds(b).some((p) => ends.includes(p));
        if (shared && joint(a) && joint(b) && !(a.type === 'line' && b.type === 'line')) {
            return !!this.addAll(L, [{ type: 'smooth', e1, e2 }]);
        }
        if (a.type === 'spline' || b.type === 'spline') {
            this.ed.message('A spline can be tangent only to a curve that shares its end point (join the ends with Coincident first)', 'error');
            return false;
        }
        return !!this.addAll(L, [{ type: 'tan', e1, e2 }]);
    }

    // `axes`: the X and Y axes can be picked as one of the two.
    private two(w1: Want, w2: Want, done: (a: Pick, b: Pick) => boolean, axes?: AxesUse): PickFlow {
        const ax = axes ? { axes } : {};
        return this.steps((p) => (p.length === 0 ? { prompt: 'Select the first ' + wantsText([w1]), wants: [w1], ...ax }
            : p.length === 1 ? { prompt: 'Select the ' + (w1 === w2 ? 'second ' : '') + wantsText([w2]), wants: [w2], ...ax } : null),
        (p) => (p[0] && p[1] ? done(p[0], p[1]) : false));
    }

    // Coincident: point onto point (merge; the first point moves) or onto an entity.
    private coincident(p: readonly Pick[]): boolean {
        const [a, b] = p;
        if (!a || !b) return false;
        if (b.kind === 'entity') return !!this.addAll('Point on object', [{ type: 'on', p: a.id, e: b.id }]);
        return !!this.commit('Coincident', (tx) => {
            if (b.id === ORIGIN_PT) { // Nothing to join with: the point goes there and stays
                tx.movePoint(a.id, 0, 0);
                return [tx.addConstraint({ type: 'fix', p: a.id })];
            }
            tx.mergePoints(b.id, a.id);
            return [];
        });
    }

    // ---- dimensions ----

    private runDim(code: string, L: string): void {
        const lines = this.sel().filter((e) => e.type === 'line');
        const curves = this.sel().filter((e) => e.type === 'circle' || e.type === 'arc');
        const n = this.count();
        const twoPts = (t: 'dist' | 'hdist' | 'vdist'): void => {
            const l = lines[0];
            if (n === 1 && l?.type === 'line') {
                this.addDim(L, this.pointDim(t, l.p1, l.p2));
                return;
            }
            this.tool(code, L, this.steps((p) => {
                if (p.length === 0) return { prompt: 'Select a line or a first point', wants: ['point', 'line'], axes: 'origin' };
                if (p.length === 1 && p[0]?.kind === 'point') return { prompt: 'Select the second point', wants: ['point'], axes: 'origin' };
                return null;
            }, (p) => {
                const [a, b] = p;
                const e = a?.kind === 'entity' ? this.ed.drawing.geo(a.id) : undefined;
                if (e?.type === 'line') return this.addDim(L, this.pointDim(t, e.p1, e.p2));
                return this.addDim(L, this.pointDim(t, a?.id ?? 0, b?.id ?? 0));
            }));
        };
        switch (code) {
            case 'd': this.distance(code, L); return; // Smart: picks the type (owner 2026-12-13)
            case 'da': twoPts('dist'); return; // Forced: two points or a line's length
            case 'dh': twoPts('hdist'); return;
            case 'dv': twoPts('vdist'); return;
            case 'dp':
                this.tool(code, L, this.two('point', 'line', (a, b) => this.addDim(L, this.dimRec({ type: 'pldist', p: a.id, l: b.id })), 'both'));
                return;
            case 'dl':
                this.tool(code, L, this.two('line', 'line', (a, b) => this.lineLine(L, a.id, b.id), 'both'));
                return;
            case 'dr':
            case 'dd': {
                const t = code === 'dr' ? 'rad' : 'dia';
                const c = curves[0];
                if (n === 1 && c) {
                    this.addDim(L, this.dimRec({ type: t, e: c.id }));
                    return;
                }
                this.tool(code, L, this.steps((p) => (p.length === 0 ? { prompt: 'Select a circle or arc', wants: ['curve'] } : null),
                    (p) => this.addDim(L, this.dimRec({ type: t, e: p[0]?.id ?? 0 }))));
                return;
            }
            case 'dq': {
                // Area of a circle, ellipse or closed polyline (Phase 12).
                const shape = this.sel().find((e) => e.type === 'circle' || e.type === 'ellipse' || (e.type === 'polyline' && e.closed));
                if (n === 1 && shape) {
                    this.addDim(L, this.dimRec({ type: 'area', e: shape.id }));
                    return;
                }
                this.tool(code, L, this.steps((p) => (p.length === 0
                    ? { prompt: 'Select a circle, ellipse or closed polyline', wants: ['area'] } : null),
                (p) => this.addDim(L, this.dimRec({ type: 'area', e: p[0]?.id ?? 0 }))));
                return;
            }
            case 'dc': {
                const arc = curves.find((e) => e.type === 'arc');
                if (n === 1 && arc) {
                    this.addDim(L, this.dimRec({ type: 'arclen', e: arc.id }));
                    return;
                }
                this.tool(code, L, this.steps((p) => (p.length === 0 ? { prompt: 'Select an arc', wants: ['arc'] } : null),
                    (p) => this.addDim(L, this.dimRec({ type: 'arclen', e: p[0]?.id ?? 0 }))));
                return;
            }
            case 'dx': {
                const l = lines[0];
                if (n === 1 && l) {
                    this.addDim(L, this.dimRec({ type: 'angx', l: l.id }));
                    return;
                }
                this.tool(code, L, this.steps((p) => (p.length === 0 ? { prompt: 'Select a line', wants: ['line'] } : null),
                    (p) => this.addDim(L, this.dimRec({ type: 'angx', l: p[0]?.id ?? 0 }))));
                return;
            }
            case 'dn': {
                const [l1, l2] = lines;
                if (n === 2 && l1 && l2) {
                    this.addDim(L, this.angleRec(l1.id, l2.id));
                    return;
                }
                this.tool(code, L, this.two('line', 'line', (a, b) => this.addDim(L, this.angleRec(a.id, b.id)), 'both'));
                return;
            }
        }
    }

    // Two lines: parallel ones get a line-line distance, others an angle (owner decision
    // 2026-12-12).
    private lineLine(L: string, l1: Id, l2: Id): boolean {
        if (isAxis(l2)) [l1, l2] = [l2, l1]; // Measured at the end of the real line
        const ang = this.lineAngleBetween(l1, l2);
        if (Math.min(ang, Math.PI - ang) > LLDIST_PARALLEL_ANGLE) {
            this.ed.message('The lines are not parallel: angle dimension');
            return this.addDim('Angle', this.angleRec(l1, l2));
        }
        return this.addDim(L, this.dimRec({ type: 'lldist', l1, l2 }));
    }

    // Smart dimension (D) for whatever is picked: a line (its length; Enter after the
    // first pick), two points, a point and a line (closest distance), two lines (distance
    // when parallel, else angle), a circle (diameter) or an arc (radius).
    private distance(code: string, L: string): void {
        const d = this.ed.drawing;
        const flow = this.steps((p) => {
            const [a] = p;
            if (!a) return { prompt: 'Select a point, line, circle or arc', wants: ['point', 'lcc'], axes: 'both' };
            if (p.length > 1) return null;
            if (a.kind === 'point') return { prompt: 'Select a second point or a line', wants: ['point', 'line'], axes: 'both' };
            if (isAxis(a.id)) return { prompt: 'Select the line or point to measure from the axis', wants: ['point', 'line'], axes: 'origin' };
            if (a.type === 'line') {
                return { prompt: 'Select a second line or a point, or press Enter for the length', wants: ['point', 'line'], axes: 'both', optional: true };
            }
            return null;
        }, (p) => {
            const [a, b] = p;
            if (!a) return false;
            const ea = a.kind === 'entity' ? d.geo(a.id) : undefined;
            const eb = b?.kind === 'entity' ? d.geo(b.id) : undefined;
            if (!b) {
                if (ea?.type === 'line') return this.addDim(L, this.pointDim('dist', ea.p1, ea.p2));
                if (ea?.type === 'circle') return this.addDim('Diameter', this.dimRec({ type: 'dia', e: ea.id }));
                if (ea?.type === 'arc') return this.addDim('Radius', this.dimRec({ type: 'rad', e: ea.id }));
                return false;
            }
            if (a.kind === 'point' && b.kind === 'point') return this.addDim(L, this.pointDim('dist', a.id, b.id));
            if (ea?.type === 'line' && eb?.type === 'line') return this.lineLine(L, ea.id, eb.id);
            const pt = a.kind === 'point' ? a : b;
            const ln = a.kind === 'point' ? eb : ea;
            if (ln?.type !== 'line') return false;
            if (entityPointIds(ln).includes(pt.id)) {
                this.ed.message('The point is on the line itself; pick a point elsewhere', 'error');
                return false;
            }
            return this.addDim('Point-line distance', this.dimRec({ type: 'pldist', p: pt.id, l: ln.id }));
        });
        this.tool(code, L, flow);
    }

    private lineAngleBetween(l1: Id, l2: Id): number {
        const a = this.ed.drawing.geo(l1), b = this.ed.drawing.geo(l2);
        if (a?.type !== 'line' || b?.type !== 'line') return 0;
        return Math.abs(signedAngle(angleTo(this.P(a.p1), this.P(a.p2)), angleTo(this.P(b.p1), this.P(b.p2)))) % Math.PI;
    }

    // Point-point dimension; horizontal/vertical ones are ordered so the value is >= 0.
    private pointDim(t: 'dist' | 'hdist' | 'vdist', a: Id, b: Id): NewConstraint {
        const pa = this.P(a), pb = this.P(b);
        if ((t === 'hdist' && pb.x < pa.x) || (t === 'vdist' && pb.y < pa.y)) [a, b] = [b, a];
        return this.dimRec({ type: t, a, b });
    }

    private angleRec(l1: Id, l2: Id): NewConstraint {
        const rec = this.dimRec({ type: 'ang', l1, l2, sgn: 1 });
        const d = this.ed.drawing;
        const a = d.geo(l1), b = d.geo(l2);
        if (a?.type === 'line' && b?.type === 'line') {
            const s = signedAngle(angleTo(this.P(a.p1), this.P(a.p2)), angleTo(this.P(b.p1), this.P(b.p2)));
            if (s < 0 && rec.type === 'ang') rec.sgn = -1;
            if (rec.type === 'ang') rec.label = angleLabel(this.P(a.p1), this.P(a.p2), s, this.ed.view.px(LABEL_OFFSET_PX) * 2.5);
        }
        return rec;
    }

    // Dimension record with a default label offset (expression filled in by addDim).
    private dimRec(geo: DimGeo): NewConstraint {
        const off = this.ed.view.px(LABEL_OFFSET_PX);
        let label: [number, number] = [off * 0.7, off * 0.7];
        const g = geo as unknown as Record<string, Id>;
        if (geo.type === 'dist' || geo.type === 'hdist' || geo.type === 'vdist') {
            const a = this.P(g['a'] ?? 0), b = this.P(g['b'] ?? 0);
            const L = dist(a, b);
            if (geo.type === 'hdist') label = [0, off];
            else if (geo.type === 'vdist') label = [off, 0];
            else if (L > MIN_LENGTH) label = [-(b.y - a.y) / L * off, (b.x - a.x) / L * off];
        }
        if (geo.type === 'angx') {
            const e = this.ed.drawing.geo(geo.l);
            if (e?.type === 'line') label = angxLabel(angleTo(this.P(e.p1), this.P(e.p2)), off * 3);
        }
        return { ...geo, expr: '0', driving: true, label };
    }

    // Create a dimension with its measured value; if the geometry is already determined
    // it becomes a reference dimension. Opens the value editor.
    private addDim(label: string, rec: NewConstraint): boolean {
        const d = this.ed.drawing;
        let v: number;
        try {
            v = measureDim(d, { ...rec, id: 0 } as DimConstraint);
        } catch (e) {
            this.ed.message(e instanceof Error ? e.message : String(e), 'error');
            return false;
        }
        if (rec.type !== 'hdist' && rec.type !== 'vdist' && !isAngleDim(rec) && v < MIN_LENGTH) {
            this.ed.message(label + ': the measured value is zero', 'error');
            return false;
        }
        const expr = fmtNum(v / dimFactor(rec, d.settings.unit), isAngleDim(rec) ? d.settings.anglePrecision : d.settings.precision);
        let id: Id;
        try {
            id = d.transact(label, (tx) => tx.addConstraint({ ...rec, expr } as NewConstraint));
            this.ed.message(label + ' added');
        } catch {
            try {
                id = d.transact(label + ' (reference)', (tx) => tx.addConstraint({ ...rec, expr, driving: false } as NewConstraint));
                this.ed.message(label + ': the geometry is already determined, added as a reference dimension');
            } catch (e) {
                this.ed.message(e instanceof Error ? e.message : String(e), 'error');
                return false;
            }
        }
        this.ed.selectConstraints([id]);
        this.ed.editDim(id);
        return true;
    }

    toggleDriving(): void {
        const ids = [...this.ed.selectedConstraints].filter((id) => {
            const c = this.ed.drawing.constraint(id);
            return c && 'driving' in c;
        });
        if (ids.length === 0) {
            this.ed.message('Select a dimension first', 'error');
            return;
        }
        this.commit('Measure only', (tx) => {
            for (const id of ids) {
                const c = this.ed.drawing.constraint(id);
                if (c && 'driving' in c) {
                    const expr = c.driving ? c.expr : fmtNum(measureDimShown(this.ed.drawing, c), this.ed.drawing.settings.precision);
                    tx.updateConstraint(id, { driving: !c.driving, expr });
                }
            }
            return ids;
        });
    }
}

// Label of an angle between two lines: in the middle of the angle, so the arc runs through it.
function angleLabel(a1: Pt, a2: Pt, s: number, r: number): [number, number] {
    const m = angleTo(a1, a2) + s / 2;
    return [r * Math.cos(m), r * Math.sin(m)];
}

export const constraintName = (t: keyof typeof CONSTRAINT_LABEL): string => CONSTRAINT_LABEL[t];
