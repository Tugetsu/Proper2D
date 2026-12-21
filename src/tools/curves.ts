// Phase 7 curve tools: ellipses EP EA EI ED, splines SP SL, fit point editing NI NA NR,
// simplify NP and the Bezier pen BP. No DOM.

import { curveAt, ellParamOfPoint, type Ell } from '../core/curve';
import type { Tx } from '../core/drawing';
import { addEllipse } from '../core/ellipse';
import { angleTo, dist, polar, projectOnLine, type PathPart, type Shape } from '../core/geom';
import { isPlainNumber } from '../core/expr';
import { interpolate, toCubics } from '../core/nurbs';
import {
    addSpline, appendFitPoint, controlNurbs, insertFitPoint, removeFitPoint, setSplineCurve, simplifySpline, validFit,
} from '../core/spline';
import type { Id, Pt, SplineEnt } from '../core/types';
import { commit } from './draw';
import { commitTyped, dim, sized, typedDirection, type Typed } from './typed';
import { lineInputs, linePoint, Tool, type InputField, type Locked, type ToolHost, type ToolOption } from './tool';

const DEG = Math.PI / 180;
const TAU = 2 * Math.PI;

export interface CurveHost extends ToolHost {
    // Top-level entity under a world point (pick radius), or null.
    entityAt(p: Pt): Id | null;
    // Pick radius in world units (mm) at the current zoom.
    pickRadius(): number;
}

const ellOf = (c: Pt, a: number, b: number, rot: number, t0 = 0, sweep = TAU): Ell => ({ k: 'ell', c, a, b, rot, t0, sweep });

// ---- ellipses ----

// What was typed for an ellipse as dimensions: the radii along `rot` and across, and the
// rotation. The entity's own axis is the longer one.
function typedEllipse(tx: Tx, t: Typed, id: Id, swapped: boolean): void {
    const e = tx.drawing.entity(id);
    const c = e?.type === 'ellipse' || e?.type === 'ellipseArc' ? tx.drawing.point(e.c) : undefined;
    const m = e?.type === 'ellipse' || e?.type === 'ellipseArc' ? tx.drawing.point(e.m) : undefined;
    if ((e?.type !== 'ellipse' && e?.type !== 'ellipseArc') || !c || !m) return;
    const a = dist(c, m), u = { x: (m.x - c.x) / a, y: (m.y - c.y) / a };
    const along = t.text.get(swapped ? 'radius2' : 'length'), across = t.text.get(swapped ? 'length' : 'radius2');
    if (along !== undefined) dim(tx, { type: 'dist', a: e.c, b: e.m }, along, [u.y * t.off, -u.x * t.off]);
    if (across !== undefined) dim(tx, { type: 'minr', e: id }, across, [-u.y * (a * e.ratio + t.off), u.x * (a * e.ratio + t.off)]);
    const ang = t.text.get('angle');
    if (ang === undefined) return;
    const turned = isPlainNumber(ang) ? String(Number(ang) + 90) : '(' + ang + ')+90';
    typedDirection(tx, t, e.c, e.m, swapped ? turned : ang);
}

// EP / EA: center, end of the first axis, then a point on the other axis or the ratio;
// EA adds start and end angles (parametric, CCW).
export class EllipseCPRTool extends Tool {
    readonly id: string;
    readonly label: string;
    private c: Pt | null = null;
    private m: Pt | null = null;
    private b = 0; // Other radius (0: not given yet)
    private t0: number | null = null;
    private texts = new Map<string, string>(); // Typed radii and rotation
    private off = 0;
    constructor(host: ToolHost, private readonly arc: boolean) {
        super(host);
        this.id = arc ? 'ea' : 'ep';
        this.label = arc ? 'Ellipse arc' : 'Ellipse center, point, ratio';
    }
    get prompt(): string {
        if (!this.c) return 'Specify center';
        if (!this.m) return 'Specify end point of the first axis';
        if (this.b === 0) return 'Specify point on the other axis';
        return this.t0 === null ? 'Specify start point or start angle' : 'Specify end point or end angle';
    }
    override base(): Pt | null { return this.c; }
    private a(): number { return this.c && this.m ? dist(this.c, this.m) : 0; }
    private rot(): number { return this.c && this.m ? angleTo(this.c, this.m) : 0; }
    private otherRadius(p: Pt): number {
        if (!this.c || !this.m) return 0;
        return dist(p, projectOnLine(p, this.c, this.m).p);
    }
    private full(): Ell | null {
        return this.c && this.m && this.b > 0 ? ellOf(this.c, this.a(), this.b, this.rot()) : null;
    }
    point(p: Pt): void {
        if (!this.c) {
            this.c = p;
            this.host.setRelZero(p);
            return;
        }
        if (!this.m) {
            if (dist(this.c, p) > 0) {
                this.m = p;
                this.keep();
            }
            return;
        }
        if (this.b === 0) {
            const b = this.otherRadius(p);
            if (b > 0) {
                this.keep();
                this.setB(b);
            }
            return;
        }
        const g = this.full();
        if (g) this.angle(ellParamOfPoint(g, p));
    }
    // The values typed at this step (the angles of an arc's ends have no dimension).
    private keep(): void {
        const t = this.host.typed?.();
        if (!t) return;
        this.off = t.off;
        for (const [k, v] of t.text) this.texts.set(k, v);
    }
    private setB(b: number): void {
        this.b = b;
        if (!this.arc) this.make(null, null);
    }
    private angle(t: number): void {
        if (this.t0 === null) this.t0 = t;
        else this.make(this.t0, t);
    }
    private make(t0: number | null, t1: number | null): void {
        const c = this.c;
        if (!c) return;
        const spec = { c, a: this.a(), b: this.b, rot: this.rot(), ...(t0 !== null && t1 !== null ? { t0, t1 } : {}) };
        const typed = this.texts.size ? { text: new Map(this.texts), rel: false, off: this.off } : null;
        if (commitTyped(this.host, this.arc ? 'Ellipse arc' : 'Ellipse', (tx, t) => {
            const id = addEllipse(tx, spec);
            if (t) typedEllipse(tx, t, id, spec.b > spec.a);
        }, typed)) this.reset();
    }
    private reset(): void {
        this.c = null;
        this.m = null;
        this.b = 0;
        this.t0 = null;
        this.texts.clear();
    }
    override inputs(cursor: Pt): InputField[] {
        if (!this.c) return [];
        if (!this.m) return lineInputs(this.c, cursor, null, false).map((f) => (f.key === 'length' ? { ...f, label: 'Radius 1' } : f));
        if (this.b === 0) return [{ key: 'radius2', label: 'Radius 2', kind: 'length', value: this.otherRadius(cursor) }];
        const g = this.full();
        return g ? [{ key: 'angle', label: this.t0 === null ? 'Start angle' : 'End angle', kind: 'angle', value: ellParamOfPoint(g, cursor) }] : [];
    }
    override inputPoint(locked: Locked, cursor: Pt): Pt {
        const c = this.c;
        if (!c) return cursor;
        if (!this.m) return linePoint(c, locked, cursor, null, false);
        const r2 = locked.get('radius2'), ang = locked.get('angle'), g = this.full();
        if (this.b === 0) {
            if (r2 === undefined) return cursor;
            const u = this.rot(), left = (cursor.y - c.y) * Math.cos(u) - (cursor.x - c.x) * Math.sin(u) >= 0;
            return polar(c, r2, u + (left ? Math.PI / 2 : -Math.PI / 2));
        }
        return g && ang !== undefined ? curveAt(g, ang) : cursor;
    }
    override value(v: number): boolean {
        if (!this.c || !this.m) return false;
        if (this.b === 0) {
            if (!(v > 0)) return false;
            this.setB(v * this.a()); // Typed value: ratio of the other radius to the first
            return true;
        }
        this.angle(v * DEG);
        return true;
    }
    override escape(): boolean {
        if (this.t0 !== null) this.t0 = null;
        else if (this.b !== 0) {
            this.b = 0;
            this.texts.delete('radius2');
        } else if (this.m) {
            this.m = null;
            this.texts.clear();
        }
        else if (this.c) this.c = null;
        else return false;
        return true;
    }
    override preview(): Shape[] {
        const c = this.c, q = this.cursor;
        if (!c || !q) return [];
        if (!this.m) return [{ k: 'seg', a: c, b: q }];
        if (this.b === 0) {
            const b = this.otherRadius(q);
            return b > 0 ? [ellOf(c, this.a(), b, this.rot())] : [{ k: 'seg', a: c, b: this.m }];
        }
        const g = this.full();
        if (!g) return [];
        const t = ellParamOfPoint(g, q);
        if (this.t0 === null) return [g, { k: 'seg', a: c, b: curveAt(g, t) }];
        let sw = (t - this.t0) % TAU;
        if (sw <= 0) sw += TAU;
        return [ellOf(c, g.a, g.b, g.rot, this.t0, sw)];
    }
    override readout(): string[] {
        const q = this.cursor;
        if (!this.c || !this.m || !q) return [];
        const b = this.b || this.otherRadius(q);
        return ['Radius 1: ' + this.host.formatLength(this.a()), 'Radius 2: ' + this.host.formatLength(b),
            'Ratio: ' + (b / this.a()).toFixed(4), 'Rotation: ' + this.host.formatAngle(this.rot())];
    }
}

// EI / ED: radii (or diameters) and rotation as options; one click places the center.
export class EllipseSizeTool extends Tool {
    readonly id: string;
    readonly label: string;
    private sx: string;
    private sy: string;
    private ang = '0';
    constructor(host: ToolHost, private readonly byDiameter: boolean) {
        super(host);
        this.id = byDiameter ? 'ed' : 'ei';
        this.label = byDiameter ? 'Ellipse with diameters' : 'Ellipse with radii';
        this.sx = byDiameter ? '40' : '20';
        this.sy = byDiameter ? '20' : '10';
    }
    get prompt(): string { return 'Specify center'; }
    private size(): { a: number; b: number; rot: number } | null {
        try {
            const k = this.byDiameter ? 0.5 : 1;
            const a = this.host.evalLen(this.sx) * k, b = this.host.evalLen(this.sy) * k;
            const rot = this.host.evalExpr(this.ang) * DEG;
            return a > 0 && b > 0 ? { a, b, rot } : null;
        } catch {
            return null;
        }
    }
    point(p: Pt): void {
        const s = this.size();
        if (!s) {
            this.host.message('Invalid size', 'error');
            return;
        }
        const half = (x: string): string => (!this.byDiameter ? x : isPlainNumber(x) ? String(Number(x) / 2) : '(' + x + ')/2');
        if (commitTyped(this.host, 'Ellipse', (tx, t) => {
            const id = addEllipse(tx, { c: p, ...s });
            if (t) typedEllipse(tx, t, id, s.b > s.a);
        }, sized(this.host, { length: half(this.sx), radius2: half(this.sy), angle: this.ang }))) this.host.setRelZero(p);
    }
    override options(): ToolOption[] {
        const n = this.byDiameter ? ['dx', 'Diameter X', 'dy', 'Diameter Y'] : ['rx', 'Radius X', 'ry', 'Radius Y'];
        return [{ key: n[0] ?? '', label: n[1] ?? '', kind: 'number', value: this.sx },
            { key: n[2] ?? '', label: n[3] ?? '', kind: 'number', value: this.sy },
            { key: 'angle', label: 'Rotation', kind: 'number', value: this.ang }];
    }
    override setOption(key: string, value: string): string | null {
        const kx = this.byDiameter ? 'dx' : 'rx', ky = this.byDiameter ? 'dy' : 'ry';
        if (key !== kx && key !== ky && key !== 'angle') return super.setOption(key, value);
        let v: number;
        try {
            v = this.host.evalExpr(value);
        } catch (e) {
            return e instanceof Error ? e.message : String(e);
        }
        if (key === 'angle') this.ang = value;
        else if (!(v > 0)) return 'Size must be greater than zero';
        else if (key === kx) this.sx = value;
        else this.sy = value;
        return null;
    }
    override preview(): Shape[] {
        const s = this.size();
        return this.cursor && s ? [ellOf(this.cursor, s.a, s.b, s.rot)] : [];
    }
}

// ---- splines ----

function splinePath(pts: readonly Pt[], fitMode: boolean, degree: number): Shape[] {
    if (pts.length < 2) return [];
    try {
        const n = fitMode ? interpolate(pts) : controlNurbs(pts, degree);
        return [{ k: 'path', parts: toCubics(n), closed: false }];
    } catch {
        return [];
    }
}

// SP (control points) / SL (fit points): click points, Enter finishes.
export class SplineTool extends Tool {
    readonly id: string;
    readonly label: string;
    private pts: Pt[] = [];
    private degree = 3;
    constructor(host: ToolHost, private readonly fitMode: boolean) {
        super(host);
        this.id = fitMode ? 'sl' : 'sp';
        this.label = fitMode ? 'Spline fit points' : 'Spline control points';
    }
    get prompt(): string {
        const what = this.fitMode ? 'fit point' : 'control point';
        return this.pts.length === 0 ? 'Specify first ' + what : 'Specify next ' + what + ' (Enter finishes)';
    }
    override base(): Pt | null { return this.pts[this.pts.length - 1] ?? null; }
    point(p: Pt): void {
        const last = this.pts[this.pts.length - 1];
        if (last && dist(last, p) === 0) return;
        this.pts.push(p);
        this.host.setRelZero(p);
    }
    override enter(): boolean {
        if (this.pts.length < 2) {
            if (this.pts.length) this.host.message('A spline needs at least 2 points', 'error');
            return this.pts.length > 0;
        }
        const pts = this.pts;
        const ok = commit(this.host, 'Spline', (tx) => {
            if (this.fitMode) addSpline(tx, interpolate(pts), pts);
            else addSpline(tx, controlNurbs(pts, this.degree), null);
        });
        if (ok) this.pts = [];
        return true;
    }
    override word(w: string): boolean {
        if (w !== 'u' && w !== 'undo') return false;
        this.pts.pop();
        return true;
    }
    override takeBack(): boolean { return this.pts.pop() !== undefined; }
    override escape(): boolean {
        if (this.pts.length === 0) return false;
        this.pts.pop();
        return true;
    }
    override options(): ToolOption[] {
        return this.fitMode ? [] : [{ key: 'degree', label: 'Degree', kind: 'choice', value: String(this.degree),
            choices: [{ id: '1', label: '1' }, { id: '2', label: '2' }, { id: '3', label: '3' }] }];
    }
    override setOption(key: string, value: string): string | null {
        if (this.fitMode || key !== 'degree') return super.setOption(key, value);
        if (!['1', '2', '3'].includes(value)) return 'degree must be 1, 2 or 3';
        this.degree = Number(value);
        return null;
    }
    override preview(): Shape[] {
        const pts = this.cursor ? [...this.pts, this.cursor] : this.pts;
        const out = splinePath(pts, this.fitMode, this.degree);
        if (!this.fitMode) for (let i = 0; i + 1 < pts.length; i++) out.push({ k: 'seg', a: pts[i] ?? { x: 0, y: 0 }, b: pts[i + 1] ?? { x: 0, y: 0 } });
        return out;
    }
}

// NI / NA / NR / NP: pick a spline (and a point for NA).
export class SplineEditTool extends Tool {
    readonly label: string;
    private target: Id | null = null; // NA: the spline picked first
    private near: Pt | null = null;
    private tol = '0.1';
    constructor(private readonly ch: CurveHost, readonly id: 'ni' | 'na' | 'nr' | 'np') {
        super(ch);
        this.label = { ni: 'Insert fit point', na: 'Append fit point', nr: 'Remove fit point', np: 'Simplify spline' }[id];
    }
    get prompt(): string {
        if (this.id === 'na' && this.target !== null) return 'Specify the new end point';
        if (this.id === 'nr') return 'Select the fit point to remove';
        if (this.id === 'ni') return 'Select the spline where the fit point goes';
        if (this.id === 'np') return 'Select the spline to simplify';
        return 'Select the spline near the end to extend';
    }
    override get wantsPoint(): boolean { return this.id === 'na' && this.target !== null; }
    private spline(p: Pt): Readonly<SplineEnt> | null {
        const id = this.ch.entityAt(p);
        const e = id !== null ? this.host.drawing.entity(id) : undefined;
        if (e?.type !== 'spline') {
            this.host.message('Select a spline', 'error');
            return null;
        }
        return e;
    }
    private apply(e: Readonly<SplineEnt>, label: string, fit: (tx: Tx) => Pt[] | null): void {
        commit(this.host, label, (tx) => {
            const f = fit(tx);
            if (f) setSplineCurve(tx, e, interpolate(f), f);
        });
    }
    point(p: Pt): void {
        const d = this.host.drawing;
        if (this.id === 'na' && this.target !== null) {
            const e = d.entity(this.target);
            const near = this.near ?? p;
            this.target = null;
            if (e?.type === 'spline') this.apply(e, this.label, () => appendFitPoint(d, e, near, p));
            return;
        }
        const e = this.spline(p);
        if (!e) return;
        if (this.id === 'np') {
            let tol: number;
            try {
                tol = this.host.evalLen(this.tol);
            } catch {
                tol = 0.1;
            }
            const before = (validFit(d, e) ?? e.poles).length;
            this.apply(e, this.label, () => simplifySpline(d, e, tol));
            const after = d.entity(e.id);
            if (after?.type === 'spline') this.host.message('Simplified: ' + before + ' -> ' + (after.fit?.length ?? 0) + ' fit points');
            return;
        }
        if (!validFit(d, e)) {
            this.host.message('This spline has no fit points (it is defined by its control points)', 'error');
            return;
        }
        if (this.id === 'na') {
            this.target = e.id;
            this.near = p;
            return;
        }
        if (this.id === 'ni') {
            this.apply(e, this.label, () => insertFitPoint(d, e, p));
            return;
        }
        const st = { none: false };
        this.apply(e, this.label, () => {
            const f = removeFitPoint(d, e, p, this.ch.pickRadius());
            st.none = f === null;
            return f;
        });
        if (st.none) this.host.message('No fit point there', 'error');
    }
    override escape(): boolean {
        if (this.target === null) return false;
        this.target = null;
        return true;
    }
    override options(): ToolOption[] {
        return this.id === 'np' ? [{ key: 'tol', label: 'Tolerance', kind: 'number', value: this.tol }] : [];
    }
    override setOption(key: string, value: string): string | null {
        if (this.id !== 'np' || key !== 'tol') return super.setOption(key, value);
        try {
            if (!(this.host.evalExpr(value) > 0)) return 'Tolerance must be greater than zero';
        } catch (e) {
            return e instanceof Error ? e.message : String(e);
        }
        this.tol = value;
        return null;
    }
    override preview(): Shape[] {
        const d = this.host.drawing;
        const e = this.target !== null ? d.entity(this.target) : undefined;
        if (e?.type !== 'spline' || !this.cursor) return [];
        const f = validFit(d, e);
        if (!f) return [];
        try {
            return [{ k: 'path', parts: toCubics(interpolate(appendFitPoint(d, e, this.near ?? this.cursor, this.cursor))), closed: false }];
        } catch {
            return [];
        }
    }
}

// ---- Bezier pen ----

interface PenNode {
    p: Pt;
    hin: Pt | null; // Handle toward the previous node
    hout: Pt | null; // Handle toward the next node
    smooth: boolean;
}

const lerp = (a: Pt, b: Pt, t: number): Pt => ({ x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t });

// Handles of the segment a -> b: a missing handle sits a third along the chord.
function segHandles(a: PenNode, b: PenNode): [Pt, Pt] | null {
    if (!a.hout && !b.hin) return null;
    return [a.hout ?? lerp(a.p, b.p, 1 / 3), b.hin ?? lerp(b.p, a.p, 1 / 3)];
}

function penParts(nodes: readonly PenNode[], closed: boolean): PathPart[] {
    const parts: PathPart[] = [];
    const n = nodes.length;
    for (let i = 0; i < (closed ? n : n - 1); i++) {
        const a = nodes[i], b = nodes[(i + 1) % n];
        if (!a || !b) continue;
        const h = segHandles(a, b);
        parts.push(h ? { k: 'cubic', p0: a.p, p1: h[0], p2: h[1], p3: b.p } : { k: 'seg', a: a.p, b: b.p });
    }
    return parts;
}

// BP: click = corner node, press and drag = smooth node (the drag sets the outgoing
// handle, the incoming one mirrors it). Enter finishes open; clicking the first node or
// "close" closes. Smooth nodes get a smooth joint (G1) constraint.
export class BezierPenTool extends Tool {
    readonly id = 'bp';
    readonly label = 'Bezier pen';
    private nodes: PenNode[] = [];
    private dragging = false;
    private auto = 'yes';
    constructor(private readonly ch: CurveHost) { super(ch); }
    get prompt(): string {
        return this.nodes.length === 0 ? 'Click a corner node or drag a smooth node'
            : 'Next node: click = corner, drag = smooth (Enter finishes, click the first node to close)';
    }
    override base(): Pt | null { return this.nodes[this.nodes.length - 1]?.p ?? null; }
    point(p: Pt): void {
        // A click without press (typed coordinates): a corner node.
        this.addNode(p);
    }
    private closesAt(p: Pt): boolean {
        const f = this.nodes[0];
        return !!f && this.nodes.length >= 2 && dist(f.p, p) <= this.ch.pickRadius();
    }
    private addNode(p: Pt): void {
        if (this.closesAt(p)) {
            this.finish2(true);
            return;
        }
        const last = this.nodes[this.nodes.length - 1];
        if (last && dist(last.p, p) === 0) return;
        this.nodes.push({ p, hin: null, hout: null, smooth: false });
        this.host.setRelZero(p);
    }
    override press(p: Pt): boolean {
        if (this.closesAt(p)) {
            this.dragging = false;
            return true; // The release closes (dragging there shapes the first node)
        }
        const last = this.nodes[this.nodes.length - 1];
        if (!last || dist(last.p, p) > 0) this.nodes.push({ p, hin: null, hout: null, smooth: false });
        this.dragging = true;
        return true;
    }
    override dragTo(q: Pt): void {
        const n = this.dragging ? this.nodes[this.nodes.length - 1] : this.nodes[0];
        if (!n || dist(n.p, q) === 0) return;
        // Pen at the new node: the drag is the outgoing handle. Closing on the first node:
        // the drag is the incoming handle of the closing segment.
        const mirror = { x: 2 * n.p.x - q.x, y: 2 * n.p.y - q.y };
        n.hout = this.dragging ? q : mirror;
        n.hin = this.dragging ? mirror : q;
        n.smooth = true;
    }
    override release(_p: Pt, dragged: boolean): void {
        if (!this.dragging) {
            this.finish2(true);
            return;
        }
        this.dragging = false;
        const n = this.nodes[this.nodes.length - 1];
        if (n && !dragged) {
            n.hin = null;
            n.hout = null;
            n.smooth = false;
        }
        if (n) this.host.setRelZero(n.p);
    }
    override word(w: string): boolean {
        if (w === 'close' || w === 'c') {
            this.finish2(true);
            return true;
        }
        if (w === 'u' || w === 'undo') {
            this.nodes.pop();
            return true;
        }
        return false;
    }
    override takeBack(): boolean { return this.nodes.pop() !== undefined; }
    override enter(): boolean {
        if (this.nodes.length === 0) return false;
        this.finish2(false);
        return true;
    }
    override escape(): boolean {
        if (this.nodes.length === 0) return false;
        this.nodes.pop();
        return true;
    }
    private finish2(closed: boolean): void {
        const nodes = this.nodes;
        if (nodes.length < (closed ? 3 : 2) && !(closed && nodes.some((n) => n.smooth) && nodes.length >= 2)) {
            this.host.message('The path needs at least ' + (closed ? 3 : 2) + ' nodes', 'error');
            return;
        }
        const auto = this.auto === 'yes';
        const ok = commit(this.host, 'Bezier path', (tx) => { addPenPath(tx, nodes, closed, auto); });
        if (ok) this.nodes = [];
    }
    override options(): ToolOption[] {
        return [{ key: 'smooth', label: 'Smooth joint constraints', kind: 'choice', value: this.auto,
            choices: [{ id: 'yes', label: 'Yes' }, { id: 'no', label: 'No' }] }];
    }
    override setOption(key: string, value: string): string | null {
        if (key !== 'smooth') return super.setOption(key, value);
        if (value !== 'yes' && value !== 'no') return 'smooth must be yes or no';
        this.auto = value;
        return null;
    }
    override preview(): Shape[] {
        const nodes = [...this.nodes];
        const q = this.cursor;
        const out: Shape[] = [];
        if (q && nodes.length && !this.dragging) nodes.push({ p: q, hin: null, hout: null, smooth: false });
        const parts = penParts(nodes, false);
        if (parts.length) out.push({ k: 'path', parts, closed: false });
        for (const n of this.nodes) {
            if (n.hin) out.push({ k: 'seg', a: n.p, b: n.hin });
            if (n.hout) out.push({ k: 'seg', a: n.p, b: n.hout });
        }
        return out;
    }
}

// Polyline for pen nodes: line segments between corner nodes, cubic segments where a
// handle is set; smooth joint constraints at smooth nodes when `auto`.
export function addPenPath(tx: Tx, nodes: readonly PenNode[], closed: boolean, auto: boolean): Id {
    const v = nodes.map((n) => tx.addPoint(n.p.x, n.p.y));
    const n = nodes.length;
    const segs = [];
    for (let i = 0; i < (closed ? n : n - 1); i++) {
        const a = nodes[i], b = nodes[(i + 1) % n];
        const h = a && b ? segHandles(a, b) : null;
        segs.push(h ? { k: 'cubic' as const, h1: tx.addPoint(h[0].x, h[0].y), h2: tx.addPoint(h[1].x, h[1].y) } : { k: 'line' as const });
    }
    const id = tx.addEntity({ type: 'polyline', v, segs, closed });
    if (auto) {
        const e = tx.drawing.entity(id);
        if (e?.type !== 'polyline') return id;
        nodes.forEach((node, i) => {
            if (!node.smooth) return;
            const before = i > 0 ? e.segs[i - 1] : closed ? e.segs[e.segs.length - 1] : undefined;
            const after = i < e.segs.length ? e.segs[i] : undefined;
            if (before && after && before.id !== after.id) tx.addConstraint({ type: 'smooth', e1: before.id, e2: after.id });
        });
    }
    return id;
}

export type { PenNode };
