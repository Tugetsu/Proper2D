// Phase 1 draw tools (QCAD codes): PO, LI, LH, LV, LA, CI, CR, CA, C2, C3, AR, A3 (RE is a
// shape since Phase 5, tools/poly.ts).

import { angleTo, arcFrom3, circleFrom3, dist, mid, polar, type Shape } from '../core/geom';
import type { TransactOptions } from '../core/drawing';
import type { Id, Pt } from '../core/types';
import { lineAngle } from '../core/entities';
import { addArc, addCircle, addLine, addPointEntity } from './create';
import { commitTyped, sized, typedCircle, typedDirection, typedLine, type Typed } from './typed';
import { lineInputs, linePoint, Tool, type InputField, type Locked, type ToolHost, type ToolOption } from './tool';

const DEG = Math.PI / 180;

// Run a drawing transaction; report errors. Returns true on success.
export function commit(host: ToolHost, label: string, fn: (tx: Parameters<Parameters<ToolHost['drawing']['transact']>[1]>[0]) => void,
    opts: TransactOptions = {}): boolean {
    try {
        host.drawing.transact(label, fn, { auto: true, ...opts });
        return true;
    } catch (e) {
        host.message(e instanceof Error ? e.message : String(e), 'error');
        return false;
    }
}

function lenAng(host: ToolHost, a: Pt, b: Pt): string[] {
    return ['Length: ' + host.formatLength(dist(a, b)), 'Angle: ' + host.formatAngle(lineAngle(a, b))];
}

// Point at distance v from a in the direction of the cursor (or +X).
function along(a: Pt, cursor: Pt | null, v: number): Pt {
    const ang = cursor && dist(a, cursor) > 0 ? angleTo(a, cursor) : 0;
    return polar(a, v, ang);
}

export class PointTool extends Tool {
    readonly id = 'po';
    readonly label = 'Point';
    get prompt(): string { return 'Specify point'; }
    point(p: Pt): void {
        if (commit(this.host, 'Point', (tx) => { addPointEntity(tx, p); })) this.host.setRelZero(p);
    }
}

export class LineTool extends Tool {
    readonly id = 'li';
    readonly label = 'Line from 2 points';
    private start: Pt | null = null;
    private prevDir: number | null = null; // Direction of the line drawn last (relative angle box)
    private prev: Id | null = null; // That line
    get prompt(): string { return this.start ? 'Specify next point, Enter to finish' : 'Specify first point'; }
    override base(): Pt | null { return this.start; }
    point(p: Pt): void {
        if (!this.start) {
            this.start = p;
            this.prevDir = null;
            this.prev = null;
            this.host.setRelZero(p);
            return;
        }
        const a = this.start;
        if (dist(a, p) === 0) return;
        let id: Id = 0;
        if (commitTyped(this.host, 'Line', (tx, t) => {
            id = addLine(tx, a, p);
            if (t) typedLine(tx, t, id, this.prev !== null && tx.drawing.entity(this.prev) ? this.prev : null);
        })) {
            this.prev = id;
            this.prevDir = angleTo(a, p);
            this.start = p;
            this.host.setRelZero(p);
        }
    }
    override inputs(cursor: Pt, rel: boolean): InputField[] {
        return this.start ? lineInputs(this.start, cursor, this.prevDir, rel) : [];
    }
    override inputPoint(locked: Locked, cursor: Pt, rel: boolean): Pt {
        return this.start ? linePoint(this.start, locked, cursor, this.prevDir, rel) : cursor;
    }
    override hasPrevDir(): boolean { return this.start !== null && this.prevDir !== null; }
    override value(v: number): boolean {
        if (!this.start) return false;
        this.point(along(this.start, this.cursor, this.host.len(v)));
        return true;
    }
    override enter(): boolean {
        if (!this.start) return false;
        this.start = null;
        return true;
    }
    override escape(): boolean { return this.enter(); }
    override preview(): Shape[] {
        return this.start && this.cursor ? [{ k: 'seg', a: this.start, b: this.cursor }] : [];
    }
    override readout(): string[] {
        return this.start && this.cursor ? lenAng(this.host, this.start, this.cursor) : [];
    }
}

type Ref = 'start' | 'middle' | 'end';
const REF_CHOICES = [{ id: 'start', label: 'Start' }, { id: 'middle', label: 'Middle' }, { id: 'end', label: 'End' }] as const;

// LA (and LH / LV with a fixed angle): line of given angle and length, placed by one point.
export class LineAngleTool extends Tool {
    readonly id: string;
    readonly label: string;
    private angleExpr: string;
    private lengthExpr = '100';
    private ref: Ref = 'start';

    constructor(host: ToolHost, private readonly fixed: 'h' | 'v' | null) {
        super(host);
        this.id = fixed === 'h' ? 'lh' : fixed === 'v' ? 'lv' : 'la';
        this.label = fixed === 'h' ? 'Horizontal line' : fixed === 'v' ? 'Vertical line' : 'Line from angle';
        this.angleExpr = fixed === 'v' ? '90' : '0';
    }
    get prompt(): string { return 'Specify position'; }
    private ends(p: Pt): [Pt, Pt] | null {
        let ang: number, l: number;
        try {
            ang = this.host.evalExpr(this.angleExpr) * DEG;
            l = this.host.evalLen(this.lengthExpr);
        } catch {
            return null;
        }
        const d = { x: l * Math.cos(ang), y: l * Math.sin(ang) };
        const k = this.ref === 'start' ? 0 : this.ref === 'middle' ? 0.5 : 1;
        const a = { x: p.x - d.x * k, y: p.y - d.y * k };
        return [a, { x: a.x + d.x, y: a.y + d.y }];
    }
    point(p: Pt): void {
        const e = this.ends(p);
        if (!e) {
            this.host.message('Invalid angle or length', 'error');
            return;
        }
        if (commitTyped(this.host, this.label, (tx, t) => {
            const id = addLine(tx, e[0], e[1]);
            if (t) typedLine(tx, t, id, null);
        }, sized(this.host, { length: this.lengthExpr, angle: this.angleExpr }))) this.host.setRelZero(e[1]);
    }
    override value(v: number): boolean {
        this.lengthExpr = String(v);
        return true;
    }
    override options(): ToolOption[] {
        const o: ToolOption[] = [];
        if (!this.fixed) o.push({ key: 'a', label: 'Angle', kind: 'number', value: this.angleExpr });
        o.push({ key: 'l', label: 'Length', kind: 'number', value: this.lengthExpr });
        o.push({ key: 'ref', label: 'Snap point', kind: 'choice', value: this.ref, choices: REF_CHOICES });
        return o;
    }
    override setOption(key: string, value: string): string | null {
        if (key === 'ref') {
            if (value !== 'start' && value !== 'middle' && value !== 'end') return 'ref must be start, middle or end';
            this.ref = value;
            return null;
        }
        if (key === 'l' || (key === 'a' && !this.fixed)) {
            try {
                this.host.evalExpr(value);
            } catch (e) {
                return e instanceof Error ? e.message : String(e);
            }
            if (key === 'l') this.lengthExpr = value; else this.angleExpr = value;
            return null;
        }
        return super.setOption(key, value);
    }
    override preview(): Shape[] {
        const e = this.cursor ? this.ends(this.cursor) : null;
        return e ? [{ k: 'seg', a: e[0], b: e[1] }] : [];
    }
    override readout(): string[] {
        const e = this.cursor ? this.ends(this.cursor) : null;
        return e ? lenAng(this.host, e[0], e[1]) : [];
    }
}

// Radius and diameter boxes around center c; the one typed last wins.
export function radiusInputs(c: Pt, cursor: Pt): InputField[] {
    const r = dist(c, cursor);
    return [{ key: 'radius', label: 'Radius', kind: 'length', value: r },
        { key: 'diameter', label: 'Diameter', kind: 'length', value: 2 * r }];
}

export function radiusPoint(c: Pt, locked: Locked, cursor: Pt): Pt {
    let r = dist(c, cursor);
    for (const [k, v] of locked) {
        if (k === 'radius') r = v;
        else if (k === 'diameter') r = v / 2;
    }
    return polar(c, r, dist(c, cursor) > 0 ? angleTo(c, cursor) : 0);
}

function circleReadout(host: ToolHost, r: number): string[] {
    return ['Radius: ' + host.formatLength(r), 'Diameter: ' + host.formatLength(2 * r)];
}

// CI: center, point on circle. A typed value is the radius.
export class CircleCPTool extends Tool {
    readonly id = 'ci';
    readonly label = 'Circle center, point';
    private c: Pt | null = null;
    get prompt(): string { return this.c ? 'Specify point on circle or radius' : 'Specify center'; }
    override base(): Pt | null { return this.c; }
    point(p: Pt): void {
        if (!this.c) {
            this.c = p;
            this.host.setRelZero(p);
            return;
        }
        this.make(dist(this.c, p));
    }
    private make(r: number): void {
        const c = this.c;
        if (!c) return;
        if (commitTyped(this.host, 'Circle', (tx, t) => {
            const id = addCircle(tx, c, r);
            if (t) typedCircle(tx, t, id, r);
        })) this.c = null;
    }
    override value(v: number): boolean {
        if (!this.c) return false;
        this.make(this.host.len(v));
        return true;
    }
    override escape(): boolean {
        if (!this.c) return false;
        this.c = null;
        return true;
    }
    override preview(): Shape[] {
        return this.c && this.cursor ? [{ k: 'circle', c: this.c, r: dist(this.c, this.cursor) }] : [];
    }
    override inputs(cursor: Pt): InputField[] {
        return this.c ? radiusInputs(this.c, cursor) : [];
    }
    override inputPoint(locked: Locked, cursor: Pt): Pt {
        return this.c ? radiusPoint(this.c, locked, cursor) : cursor;
    }
    override readout(): string[] { return this.c && this.cursor ? circleReadout(this.host, dist(this.c, this.cursor)) : []; }
}

// CR / CA: radius or diameter as option; one click places the center.
export class CircleSizeTool extends Tool {
    readonly id: string;
    readonly label: string;
    private expr: string;
    constructor(host: ToolHost, private readonly byDiameter: boolean) {
        super(host);
        this.id = byDiameter ? 'ca' : 'cr';
        this.label = byDiameter ? 'Circle center, diameter' : 'Circle center, radius';
        this.expr = byDiameter ? '20' : '10';
    }
    get prompt(): string { return 'Specify center'; }
    private radius(): number | null {
        try {
            const v = this.host.evalLen(this.expr);
            return this.byDiameter ? v / 2 : v;
        } catch {
            return null;
        }
    }
    point(p: Pt): void {
        const r = this.radius();
        if (r === null) {
            this.host.message('Invalid size', 'error');
            return;
        }
        if (commitTyped(this.host, 'Circle', (tx, t) => {
            const id = addCircle(tx, p, r);
            if (t) typedCircle(tx, t, id, r);
        }, sized(this.host, { [this.byDiameter ? 'diameter' : 'radius']: this.expr }))) this.host.setRelZero(p);
    }
    override value(v: number): boolean {
        this.expr = String(v);
        return true;
    }
    override options(): ToolOption[] {
        return [this.byDiameter
            ? { key: 'd', label: 'Diameter', kind: 'number', value: this.expr }
            : { key: 'r', label: 'Radius', kind: 'number', value: this.expr }];
    }
    override setOption(key: string, value: string): string | null {
        if (key !== (this.byDiameter ? 'd' : 'r')) return super.setOption(key, value);
        try {
            if (!(this.host.evalExpr(value) > 0)) return 'Size must be greater than zero';
        } catch (e) {
            return e instanceof Error ? e.message : String(e);
        }
        this.expr = value;
        return null;
    }
    override preview(): Shape[] {
        const r = this.radius();
        return this.cursor && r !== null && r > 0 ? [{ k: 'circle', c: this.cursor, r }] : [];
    }
    override readout(): string[] {
        const r = this.radius();
        return r !== null ? circleReadout(this.host, r) : [];
    }
}

// C2: two points on the diameter.
export class Circle2PTool extends Tool {
    readonly id = 'c2';
    readonly label = 'Circle 2 points';
    private p1: Pt | null = null;
    get prompt(): string { return this.p1 ? 'Specify second point' : 'Specify first point'; }
    override base(): Pt | null { return this.p1; }
    point(p: Pt): void {
        if (!this.p1) {
            this.p1 = p;
            this.host.setRelZero(p);
            return;
        }
        const a = this.p1;
        if (commit(this.host, 'Circle', (tx) => { addCircle(tx, mid(a, p), dist(a, p) / 2); })) this.p1 = null;
    }
    override escape(): boolean {
        if (!this.p1) return false;
        this.p1 = null;
        return true;
    }
    override preview(): Shape[] {
        return this.p1 && this.cursor ? [{ k: 'circle', c: mid(this.p1, this.cursor), r: dist(this.p1, this.cursor) / 2 }] : [];
    }
    override readout(): string[] {
        return this.p1 && this.cursor ? circleReadout(this.host, dist(this.p1, this.cursor) / 2) : [];
    }
}

// C3: three points on the circle.
export class Circle3PTool extends Tool {
    readonly id = 'c3';
    readonly label = 'Circle 3 points';
    private pts: Pt[] = [];
    get prompt(): string { return ['Specify first point', 'Specify second point', 'Specify third point'][this.pts.length] ?? ''; }
    override base(): Pt | null { return this.pts.at(-1) ?? null; }
    point(p: Pt): void {
        if (this.pts.length < 2) {
            this.pts.push(p);
            this.host.setRelZero(p);
            return;
        }
        const [a, b] = this.pts;
        const c = a && b ? circleFrom3(a, b, p) : null;
        if (!c) {
            this.host.message('Points are on one line', 'error');
            return;
        }
        if (commit(this.host, 'Circle', (tx) => { addCircle(tx, c.c, c.r); })) this.pts = [];
    }
    override escape(): boolean {
        if (this.pts.length === 0) return false;
        this.pts.pop();
        return true;
    }
    override preview(): Shape[] {
        const [a, b] = this.pts;
        if (!a || !this.cursor) return [];
        if (!b) return [{ k: 'seg', a, b: this.cursor }];
        const c = circleFrom3(a, b, this.cursor);
        return c ? [{ k: 'circle', c: c.c, r: c.r }] : [{ k: 'seg', a, b: this.cursor }];
    }
    override readout(): string[] {
        const [a, b] = this.pts;
        const c = a && b && this.cursor ? circleFrom3(a, b, this.cursor) : null;
        return c ? circleReadout(this.host, c.r) : [];
    }
}

// AR: center, start point (radius and start angle), end angle. Direction option.
export class ArcCPATool extends Tool {
    readonly id = 'ar';
    readonly label = 'Arc center, point, angles';
    private c: Pt | null = null;
    private r = 0;
    private a0 = 0;
    private dir: 'ccw' | 'cw' = 'ccw';
    get prompt(): string {
        if (!this.c) return 'Specify center';
        if (this.r === 0) return 'Specify start point or radius';
        return 'Specify end point or end angle';
    }
    override base(): Pt | null { return this.c; }
    point(p: Pt): void {
        if (!this.c) {
            this.c = p;
            this.host.setRelZero(p);
            return;
        }
        if (this.r === 0) {
            const r = dist(this.c, p);
            if (r <= 0) return;
            this.r = r;
            this.a0 = angleTo(this.c, p);
            this.typedR = this.host.typed?.() ?? null;
            return;
        }
        this.make(angleTo(this.c, p));
    }
    private make(a1: number): void {
        const c = this.c;
        if (!c) return;
        const [s, e] = this.dir === 'ccw' ? [this.a0, a1] : [a1, this.a0];
        const r = this.r, ccw = this.dir === 'ccw', now = this.host.typed?.() ?? null, before = this.typedR ?? now;
        const all = before ? { ...before, text: new Map([...(this.typedR?.text ?? []), ...(now?.text ?? [])]) } : null;
        if (commitTyped(this.host, 'Arc', (tx, t) => {
            const id = addArc(tx, c, r, s, e), g = tx.drawing.entity(id);
            if (!t || g?.type !== 'arc') return;
            typedCircle(tx, t, id, r);
            const start = t.text.get('start'), end = t.text.get('end');
            if (start !== undefined) typedDirection(tx, t, g.c, ccw ? g.s : g.e, start);
            if (end !== undefined) typedDirection(tx, t, g.c, ccw ? g.e : g.s, end);
        }, all)) {
            this.c = null;
            this.r = 0;
            this.typedR = null;
        }
    }
    private typedR: Typed | null = null; // Radius and start angle typed at the step before
    override value(v: number): boolean {
        if (!this.c) return false;
        if (this.r === 0) {
            if (!(v > 0)) return false;
            this.r = this.host.len(v);
            this.a0 = this.cursor && dist(this.c, this.cursor) > 0 ? angleTo(this.c, this.cursor) : 0;
            return true;
        }
        this.make(v * DEG);
        return true;
    }
    override escape(): boolean {
        if (this.r !== 0) {
            this.r = 0;
            return true;
        }
        if (this.c) {
            this.c = null;
            return true;
        }
        return false;
    }
    override inputs(cursor: Pt): InputField[] {
        if (!this.c) return [];
        const ang = dist(this.c, cursor) > 0 ? angleTo(this.c, cursor) : 0;
        if (this.r === 0) {
            return [...radiusInputs(this.c, cursor), { key: 'start', label: 'Start angle', kind: 'angle', value: ang }];
        }
        return [{ key: 'end', label: 'End angle', kind: 'angle', value: ang }];
    }
    override inputPoint(locked: Locked, cursor: Pt): Pt {
        if (!this.c) return cursor;
        const ang = dist(this.c, cursor) > 0 ? angleTo(this.c, cursor) : 0;
        if (this.r === 0) {
            const r = dist(this.c, radiusPoint(this.c, locked, cursor));
            return polar(this.c, r, locked.get('start') ?? ang);
        }
        return polar(this.c, this.r, locked.get('end') ?? ang);
    }
    override options(): ToolOption[] {
        return [{ key: 'dir', label: 'Direction', kind: 'choice', value: this.dir,
            choices: [{ id: 'ccw', label: 'Counterclockwise' }, { id: 'cw', label: 'Clockwise' }] }];
    }
    override setOption(key: string, value: string): string | null {
        if (key !== 'dir') return super.setOption(key, value);
        if (value !== 'ccw' && value !== 'cw') return 'dir must be ccw or cw';
        this.dir = value;
        return null;
    }
    private sweep(a1: number): { a0: number; sweep: number } {
        let s = this.dir === 'ccw' ? a1 - this.a0 : this.a0 - a1;
        s = ((s % (2 * Math.PI)) + 2 * Math.PI) % (2 * Math.PI);
        if (s === 0) s = 2 * Math.PI;
        return { a0: this.dir === 'ccw' ? this.a0 : a1, sweep: s };
    }
    override preview(): Shape[] {
        if (!this.c || !this.cursor) return [];
        if (this.r === 0) return [{ k: 'seg', a: this.c, b: this.cursor }];
        const w = this.sweep(angleTo(this.c, this.cursor));
        return [{ k: 'arc', c: this.c, r: this.r, a0: w.a0, sweep: w.sweep }];
    }
    override readout(): string[] {
        if (!this.c || !this.cursor) return [];
        if (this.r === 0) return circleReadout(this.host, dist(this.c, this.cursor));
        const w = this.sweep(angleTo(this.c, this.cursor));
        return ['Radius: ' + this.host.formatLength(this.r), 'Sweep: ' + this.host.formatAngle(w.sweep)];
    }
}

// A3: start point, point on arc, end point.
export class Arc3PTool extends Tool {
    readonly id = 'a3';
    readonly label = 'Arc 3 points';
    private pts: Pt[] = [];
    get prompt(): string { return ['Specify start point', 'Specify point on arc', 'Specify end point'][this.pts.length] ?? ''; }
    override base(): Pt | null { return this.pts.at(-1) ?? null; }
    point(p: Pt): void {
        if (this.pts.length < 2) {
            this.pts.push(p);
            this.host.setRelZero(p);
            return;
        }
        const [a, b] = this.pts;
        const arc = a && b ? arcFrom3(a, b, p) : null;
        if (!arc) {
            this.host.message('Points are on one line', 'error');
            return;
        }
        if (commit(this.host, 'Arc', (tx) => { addArc(tx, arc.c, arc.r, arc.a0, arc.a0 + arc.sweep); })) {
            this.pts = [];
            this.host.setRelZero(p);
        }
    }
    override escape(): boolean {
        if (this.pts.length === 0) return false;
        this.pts.pop();
        return true;
    }
    override preview(): Shape[] {
        const [a, b] = this.pts;
        if (!a || !this.cursor) return [];
        if (!b) return [{ k: 'seg', a, b: this.cursor }];
        const arc = arcFrom3(a, b, this.cursor);
        return arc ? [{ k: 'arc', c: arc.c, r: arc.r, a0: arc.a0, sweep: arc.sweep }] : [{ k: 'seg', a, b: this.cursor }];
    }
    override readout(): string[] {
        const [a, b] = this.pts;
        const arc = a && b && this.cursor ? arcFrom3(a, b, this.cursor) : null;
        return arc ? ['Radius: ' + this.host.formatLength(arc.r), 'Sweep: ' + this.host.formatAngle(arc.sweep)] : [];
    }
}

