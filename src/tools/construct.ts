// Line, arc and circle variants (ROADMAP Phase 6). Each tool is a spec: steps (points or
// entity picks), number options and a build function that returns the candidate shapes.
// One candidate is drawn at once; with several, a click near the wanted one chooses it
// (the preview shows the one nearest to the cursor). The given sizes become dimensions (owner
// 2026-12-17, Phase 19). No DOM.

import {
    arcAB, arcs2PR, arcs2PSweep, centers2, solveCircles, sweepForHeight, sweepForLength, tangentsFromPoint,
    tangentsOfCircles, touchPoint, type Cond,
} from '../core/construct';
import { entityShape } from '../core/entities';
import {
    add, angleTo, dist, distToShape, len, lineLine, mul, polar, projectOnLine, sub, type Shape,
} from '../core/geom';
import { carrierOf, type Carrier } from '../core/round';
import type { Entity, Id, Pt } from '../core/types';
import type { Tx } from '../core/drawing';
import { addArc, addCircle, addPolyline } from './create';
import type { Want } from './pick';
import { Tool, type ToolHost, type ToolOption } from './tool';
import { commitTyped, constructionLine, dim, sized, typedCircle, typedLine, typedSweep, type Typed } from './typed';

const DEG = Math.PI / 180;

export interface ConstructHost extends ToolHost {
    pickAt(world: Pt, wants: readonly Want[]): { kind: 'point' | 'entity'; id: Id } | null;
}

type In =
    | { kind: 'point'; p: Pt }
    | { kind: 'ent'; id: Id; at: Pt; geo: Readonly<Entity>; carrier: Carrier | null; shape: Shape };

interface Step {
    kind: 'point' | 'line' | 'curve' | 'lcc';
    prompt: string;
}

interface Opt {
    key: string;
    label: string;
    def: string;
    min?: number; // Smallest allowed value (exclusive); none = any
}

interface Spec {
    id: string;
    label: string;
    steps: Step[];
    opts?: Opt[];
    build(ins: readonly In[], o: (key: string) => number): Shape[];
}

// ---- helpers ----

const unit = (v: Pt): Pt => {
    const l = len(v);
    return l > 0 ? mul(v, 1 / l) : { x: 0, y: 0 };
};
const rot = (v: Pt, a: number): Pt => ({ x: v.x * Math.cos(a) - v.y * Math.sin(a), y: v.x * Math.sin(a) + v.y * Math.cos(a) });
const P = (i: In | undefined): Pt => (i?.kind === 'point' ? i.p : i?.kind === 'ent' ? i.at : { x: 0, y: 0 });
const lineOf = (i: In | undefined): { a: Pt; b: Pt } | null => (i?.kind === 'ent' && i.carrier?.k === 'line' ? i.carrier : null);
const circOf = (i: In | undefined): { c: Pt; r: number } | null => (i?.kind === 'ent' && i.carrier?.k === 'circ' ? i.carrier : null);
const seg = (a: Pt, b: Pt): Shape => ({ k: 'seg', a, b });
const circle = (c: Pt, r: number): Shape => ({ k: 'circle', c, r });
const tanCond = (i: In | undefined): Cond | null => (i?.kind === 'ent' && i.carrier ? { k: 'tan', c: i.carrier } : null);
const seeds = (ins: readonly In[]): Pt[] => ins.map(P);

// Arc shape of an arc entity pick (or null for circles).
function arcShape(i: In | undefined): Extract<Shape, { k: 'arc' }> | null {
    return i?.kind === 'ent' && i.shape.k === 'arc' ? i.shape : null;
}

const LEN: Opt = { key: 'len', label: 'Length', def: '50', min: 0 };
const RAD: Opt = { key: 'r', label: 'Radius', def: '10', min: 0 };
const DIST: Opt = { key: 'd', label: 'Distance', def: '10', min: 0 };

// ---- specs ----

const LINE_SPECS: Spec[] = [
    { id: 'lb', label: 'Angle bisector', opts: [LEN],
        steps: [{ kind: 'line', prompt: 'Select the first line' }, { kind: 'line', prompt: 'Select the second line' }],
        build(ins, o) {
            const a = lineOf(ins[0]), b = lineOf(ins[1]);
            if (!a || !b) return [];
            const x = lineLine(a.a, a.b, b.a, b.b);
            if (!x) return [];
            const u1 = unit(sub(a.b, a.a)), u2 = unit(sub(b.b, b.a));
            return [add(u1, u2), sub(u1, u2), mul(add(u1, u2), -1), mul(sub(u1, u2), -1)]
                .filter((v) => len(v) > 1e-9).map((v) => seg(x.p, add(x.p, mul(unit(v), o('len')))));
        } },
    { id: 'lp', label: 'Parallel with distance', opts: [DIST],
        steps: [{ kind: 'line', prompt: 'Select the line' }],
        build(ins, o) {
            const l = lineOf(ins[0]);
            if (!l) return [];
            const n = unit({ x: -(l.b.y - l.a.y), y: l.b.x - l.a.x });
            return [1, -1].map((s) => seg(add(l.a, mul(n, s * o('d'))), add(l.b, mul(n, s * o('d')))));
        } },
    { id: 'lg', label: 'Parallel through point',
        steps: [{ kind: 'line', prompt: 'Select the line' }, { kind: 'point', prompt: 'Specify the point' }],
        build(ins) {
            const l = lineOf(ins[0]);
            if (!l) return [];
            const p = P(ins[1]);
            const v = sub(p, projectOnLine(p, l.a, l.b).p);
            return len(v) > 1e-9 ? [seg(add(l.a, v), add(l.b, v))] : [];
        } },
    { id: 'lt1', label: 'Tangent point-circle',
        steps: [{ kind: 'point', prompt: 'Specify the start point' }, { kind: 'curve', prompt: 'Select the circle or arc' }],
        build(ins) {
            const c = circOf(ins[1]);
            return c ? tangentsFromPoint(P(ins[0]), c.c, c.r) : [];
        } },
    { id: 'lt2', label: 'Tangent two circles',
        steps: [{ kind: 'curve', prompt: 'Select the first circle or arc' }, { kind: 'curve', prompt: 'Select the second circle or arc' }],
        build(ins) {
            const a = circOf(ins[0]), b = circOf(ins[1]);
            return a && b ? tangentsOfCircles(a.c, a.r, b.c, b.r) : [];
        } },
    { id: 'ln', label: 'Orthogonal / tangent', opts: [LEN],
        steps: [{ kind: 'lcc', prompt: 'Click the line (orthogonal) or circle (tangent) at the position' }],
        build(ins, o) {
            const i = ins[0];
            if (i?.kind !== 'ent' || !i.carrier) return [];
            const k = i.carrier;
            const f = k.k === 'line' ? projectOnLine(i.at, k.a, k.b).p : polar(k.c, k.r, angleTo(k.c, i.at));
            const dir = k.k === 'line' ? unit({ x: -(k.b.y - k.a.y), y: k.b.x - k.a.x }) : unit({ x: -(f.y - k.c.y), y: f.x - k.c.x });
            const h = o('len') / 2;
            return [seg(add(f, mul(dir, -h)), add(f, mul(dir, h)))];
        } },
    { id: 'lr', label: 'Relative angle', opts: [{ key: 'a', label: 'Angle', def: '45' }, LEN],
        steps: [{ kind: 'line', prompt: 'Click the line at the start position' }],
        build(ins, o) {
            const i = ins[0], l = lineOf(i);
            if (!l) return [];
            const f = projectOnLine(P(i), l.a, l.b).p;
            const u = unit(sub(l.b, l.a));
            // Both run along the angle (its dimension is what was typed).
            const v = mul(rot(u, o('a') * DEG), o('len'));
            return [seg(f, add(f, v)), seg(sub(f, v), f)];
        } },
    { id: 'lo', label: 'Orthogonal',
        steps: [{ kind: 'line', prompt: 'Select the line' }, { kind: 'point', prompt: 'Specify the point' }],
        build(ins) {
            const l = lineOf(ins[0]);
            if (!l) return [];
            const p = P(ins[1]);
            const f = projectOnLine(p, l.a, l.b).p;
            return dist(p, f) > 1e-9 ? [seg(p, f)] : [];
        } },
];

const TWO_PTS: Step[] = [{ kind: 'point', prompt: 'Specify the start point' }, { kind: 'point', prompt: 'Specify the end point' }];

// Arc pieces of the circle solutions: from the tangent point to the through point.
function arcsTouching(circles: { c: Pt; r: number }[], k: Carrier, p: Pt): Shape[] {
    return circles.flatMap((s) => {
        const t = touchPoint(k, s.c, s.r);
        return dist(t, p) > 1e-9 ? [arcAB(s.c, t, p), arcAB(s.c, p, t)] : [];
    });
}

const ARC_SPECS: Spec[] = [
    { id: 'ad', label: 'Arc from 2 points and radius', opts: [RAD], steps: TWO_PTS,
        build: (ins, o) => arcs2PR(P(ins[0]), P(ins[1]), o('r')) },
    { id: 'a2', label: 'Arc from 2 points and angle', opts: [{ key: 'a', label: 'Angle', def: '90', min: 0 }], steps: TWO_PTS,
        build: (ins, o) => arcs2PSweep(P(ins[0]), P(ins[1]), o('a') * DEG) },
    { id: 'al', label: 'Arc from 2 points and length', opts: [{ key: 'l', label: 'Arc length', def: '20', min: 0 }], steps: TWO_PTS,
        build(ins, o) {
            const s = sweepForLength(dist(P(ins[0]), P(ins[1])), o('l'));
            return s === null ? [] : arcs2PSweep(P(ins[0]), P(ins[1]), s);
        } },
    { id: 'ah', label: 'Arc from 2 points and height', opts: [{ key: 'h', label: 'Height', def: '5', min: 0 }], steps: TWO_PTS,
        build(ins, o) {
            const s = sweepForHeight(dist(P(ins[0]), P(ins[1])), o('h'));
            return s === null ? [] : arcs2PSweep(P(ins[0]), P(ins[1]), s);
        } },
    { id: 'ao', label: 'Arc concentric with distance', opts: [DIST],
        steps: [{ kind: 'curve', prompt: 'Select the arc or circle' }],
        build(ins, o) {
            const c = circOf(ins[0]), a = arcShape(ins[0]);
            if (!c) return [];
            return [c.r + o('d'), c.r - o('d')].filter((r) => r > 1e-9)
                .map((r) => (a ? { ...a, r } : circle(c.c, r)));
        } },
    { id: 'ag', label: 'Arc concentric through point',
        steps: [{ kind: 'curve', prompt: 'Select the arc or circle' }, { kind: 'point', prompt: 'Specify the point' }],
        build(ins) {
            const c = circOf(ins[0]), a = arcShape(ins[0]);
            if (!c) return [];
            const r = dist(c.c, P(ins[1]));
            if (r <= 1e-9) return [];
            return [a ? { ...a, r } : circle(c.c, r)];
        } },
    { id: 'an', label: 'Arc tangentially connected',
        steps: [{ kind: 'lcc', prompt: 'Click the line or arc near the end to continue' }, { kind: 'point', prompt: 'Specify the end point' }],
        build(ins) {
            const i = ins[0];
            if (i?.kind !== 'ent') return [];
            const s = i.shape;
            let S: Pt, dir: Pt;
            if (s.k === 'seg') {
                const atB = dist(i.at, s.b) < dist(i.at, s.a);
                S = atB ? s.b : s.a;
                dir = unit(atB ? sub(s.b, s.a) : sub(s.a, s.b));
            } else if (s.k === 'arc') {
                const e0 = polar(s.c, s.r, s.a0), e1 = polar(s.c, s.r, s.a0 + s.sweep);
                const atEnd = dist(i.at, e1) < dist(i.at, e0);
                S = atEnd ? e1 : e0;
                const radial = unit(sub(S, s.c));
                dir = atEnd ? { x: -radial.y, y: radial.x } : { x: radial.y, y: -radial.x };
            } else return [];
            const p = P(ins[1]);
            const n = { x: -dir.y, y: dir.x };
            const w = sub(p, S);
            const den = 2 * (n.x * w.x + n.y * w.y);
            if (Math.abs(den) < 1e-12) return [];
            const t = (w.x * w.x + w.y * w.y) / den;
            const c = add(S, mul(n, t));
            return [t > 0 ? arcAB(c, S, p) : arcAB(c, p, S)];
        } },
    { id: 'at', label: 'Arc tangent, point and radius', opts: [RAD],
        steps: [{ kind: 'lcc', prompt: 'Select the entity to touch' }, { kind: 'point', prompt: 'Specify the end point' }],
        build(ins, o) {
            const t = tanCond(ins[0]);
            if (!t || t.k !== 'tan') return [];
            const p = P(ins[1]);
            return arcsTouching(solveCircles([t, { k: 'through', p }], o('r'), seeds(ins)), t.c, p);
        } },
];

const CIRCLE_SPECS: Spec[] = [
    { id: 'cd', label: 'Circle from 2 points and radius', opts: [RAD],
        steps: [{ kind: 'point', prompt: 'Specify the first point' }, { kind: 'point', prompt: 'Specify the second point' }],
        build: (ins, o) => centers2(P(ins[0]), P(ins[1]), o('r')).map((c) => circle(c, o('r'))) },
    { id: 'cc', label: 'Circle concentric with distance', opts: [DIST],
        steps: [{ kind: 'curve', prompt: 'Select the circle or arc' }],
        build(ins, o) {
            const c = circOf(ins[0]);
            return c ? [c.r + o('d'), c.r - o('d')].filter((r) => r > 1e-9).map((r) => circle(c.c, r)) : [];
        } },
    { id: 'cg', label: 'Circle concentric through point',
        steps: [{ kind: 'curve', prompt: 'Select the circle or arc' }, { kind: 'point', prompt: 'Specify the point' }],
        build(ins) {
            const c = circOf(ins[0]);
            const r = c ? dist(c.c, P(ins[1])) : 0;
            return c && r > 1e-9 ? [circle(c.c, r)] : [];
        } },
    { id: 'ct1', label: 'Circle tangent and 2 points',
        steps: [{ kind: 'lcc', prompt: 'Select the entity to touch' }, { kind: 'point', prompt: 'Specify the first point' },
            { kind: 'point', prompt: 'Specify the second point' }],
        build(ins) {
            const t = tanCond(ins[0]);
            if (!t) return [];
            return solveCircles([t, { k: 'through', p: P(ins[1]) }, { k: 'through', p: P(ins[2]) }], null, seeds(ins))
                .map((s) => circle(s.c, s.r));
        } },
    { id: 'ctp', label: 'Circle tangent, point and radius', opts: [RAD],
        steps: [{ kind: 'lcc', prompt: 'Select the entity to touch' }, { kind: 'point', prompt: 'Specify the point' }],
        build(ins, o) {
            const t = tanCond(ins[0]);
            if (!t) return [];
            return solveCircles([t, { k: 'through', p: P(ins[1]) }], o('r'), seeds(ins)).map((s) => circle(s.c, s.r));
        } },
    { id: 'ct2', label: 'Circle from 2 tangents and point',
        steps: [{ kind: 'lcc', prompt: 'Select the first entity to touch' }, { kind: 'lcc', prompt: 'Select the second entity to touch' },
            { kind: 'point', prompt: 'Specify the point' }],
        build(ins) {
            const a = tanCond(ins[0]), b = tanCond(ins[1]);
            if (!a || !b) return [];
            return solveCircles([a, b, { k: 'through', p: P(ins[2]) }], null, seeds(ins)).map((s) => circle(s.c, s.r));
        } },
    { id: 'ctr', label: 'Circle from 2 tangents and radius', opts: [RAD],
        steps: [{ kind: 'lcc', prompt: 'Select the first entity to touch' }, { kind: 'lcc', prompt: 'Select the second entity to touch' }],
        build(ins, o) {
            const a = tanCond(ins[0]), b = tanCond(ins[1]);
            if (!a || !b) return [];
            return solveCircles([a, b], o('r'), seeds(ins)).map((s) => circle(s.c, s.r));
        } },
    { id: 'ct3', label: 'Circle from 3 tangents',
        steps: [{ kind: 'lcc', prompt: 'Select the first entity to touch' }, { kind: 'lcc', prompt: 'Select the second entity to touch' },
            { kind: 'lcc', prompt: 'Select the third entity to touch' }],
        build(ins) {
            const c = ins.map(tanCond);
            if (c.some((x) => x === null)) return [];
            return solveCircles(c as Cond[], null, seeds(ins)).map((s) => circle(s.c, s.r));
        } },
];

export const CONSTRUCT_SPECS: readonly { cat: 'line' | 'arc' | 'circle'; spec: Spec }[] = [
    ...LINE_SPECS.map((spec) => ({ cat: 'line' as const, spec })),
    ...ARC_SPECS.map((spec) => ({ cat: 'arc' as const, spec })),
    ...CIRCLE_SPECS.map((spec) => ({ cat: 'circle' as const, spec })),
];

// ---- the tool ----

export class ConstructTool extends Tool {
    readonly id: string;
    readonly label: string;
    private ins: In[] = [];
    private choices: Shape[] | null = null;
    private picked: Id[] = []; // Objects the shape being made comes from
    private readonly vals = new Map<string, string>();

    constructor(protected readonly kh: ConstructHost, private readonly spec: Spec) {
        super(kh);
        this.id = spec.id;
        this.label = spec.label;
        for (const o of spec.opts ?? []) this.vals.set(o.key, o.def);
    }

    private get step(): Step | undefined { return this.spec.steps[this.ins.length]; }

    get prompt(): string {
        if (this.choices) return 'Click near the solution to draw (' + this.choices.length + ' found)';
        return this.step?.prompt ?? '';
    }

    override get wantsPoint(): boolean { return this.choices !== null || this.step?.kind === 'point'; }

    override base(): Pt | null {
        const last = this.ins[this.ins.length - 1];
        return last?.kind === 'point' ? last.p : null;
    }

    // Option values: angles ('a') in degrees, the others lengths in the display unit.
    private o = (key: string): number => (key === 'a' ? this.kh.evalExpr(this.vals.get(key) ?? '0')
        : this.kh.evalLen(this.vals.get(key) ?? '0'));

    override options(): ToolOption[] {
        return (this.spec.opts ?? []).map((o) => ({ key: o.key, label: o.label, kind: 'number', value: this.vals.get(o.key) ?? o.def }));
    }

    override setOption(key: string, value: string): string | null {
        const opt = this.spec.opts?.find((o) => o.key === key);
        if (!opt) return super.setOption(key, value);
        try {
            const v = this.kh.evalExpr(value);
            if (!Number.isFinite(v)) return 'Not a number';
            if (opt.min !== undefined && !(v > opt.min)) return opt.label + ' must be greater than ' + opt.min;
        } catch (e) {
            return e instanceof Error ? e.message : String(e);
        }
        this.vals.set(key, value);
        if (this.choices) this.choices = this.build(this.ins);
        return null;
    }

    override value(v: number): boolean {
        const first = this.spec.opts?.[0];
        if (!first) return false;
        return this.setOption(first.key, String(v)) === null;
    }

    private build(ins: readonly In[]): Shape[] {
        try {
            return this.spec.build(ins, this.o);
        } catch {
            return [];
        }
    }

    point(p: Pt): void {
        if (this.choices) {
            const pick = nearest(this.choices, p);
            this.choices = null;
            this.ins = [];
            if (pick) this.create(pick);
            return;
        }
        const st = this.step;
        if (!st) return;
        if (st.kind === 'point') this.ins.push({ kind: 'point', p });
        else {
            const pk = this.kh.pickAt(p, [st.kind]);
            const geo = pk?.kind === 'entity' ? this.kh.drawing.geo(pk.id) : undefined;
            if (!pk || !geo) {
                this.kh.message(st.prompt, 'error');
                return;
            }
            this.ins.push({ kind: 'ent', id: pk.id, at: p, geo, carrier: carrierOf(this.kh.drawing, geo),
                shape: entityShape(this.kh.drawing, geo) });
        }
        if (this.ins.length < this.spec.steps.length) return;
        const cands = this.build(this.ins);
        this.picked = this.ins.flatMap((i) => (i.kind === 'ent' ? [i.id] : []));
        if (cands.length === 0) {
            this.kh.message('No solution for these inputs', 'error');
            this.ins.pop();
            return;
        }
        if (cands.length === 1 && cands[0]) {
            this.ins = [];
            this.create(cands[0]);
            return;
        }
        this.choices = cands;
        this.kh.message(this.label + ': ' + this.prompt);
    }

    // Lines are polylines with one segment (Phase 16); the bisector stays in the middle.
    private line(tx: Tx, t: Typed | null, a: Pt, b: Pt, ids: readonly Id[]): void {
        const e = tx.drawing.entity(addPolyline(tx, [a, b], [0], false));
        const l = e?.type === 'polyline' ? e.segs[0]?.id : undefined, [l1, l2] = ids;
        if (this.id === 'lb' && l !== undefined && l1 !== undefined && l2 !== undefined) tx.addConstraint({ type: 'bis', l, l1, l2 });
        if (!t || l === undefined) return;
        const len = t.text.get('len'), d = t.text.get('d'), ang = t.text.get('a');
        if (len !== undefined) typedLine(tx, { ...t, text: new Map([['length', len]]) }, l, null);
        if (l1 === undefined) return;
        if (d !== undefined) dim(tx, { type: 'lldist', l1, l2: l }, d, [0, 0]);
        const u = unit(sub(b, a));
        if (ang !== undefined) dim(tx, { type: 'ang', l1, l2: l, sgn: 1 }, ang, [u.x * t.off * 2, u.y * t.off * 2]);
    }

    // Sizes of a new circle or arc.
    private round(tx: Tx, t: Typed, id: Id, s: { r: number; a0?: number; sweep?: number }, from: Id | undefined): void {
        const r = t.text.get('r'), d = t.text.get('d'), l = t.text.get('l'), h = t.text.get('h'), a = t.text.get('a');
        const mid = (s.a0 ?? 0) + (s.sweep ?? Math.PI / 2) / 2, out = [Math.cos(mid) * (s.r + t.off), Math.sin(mid) * (s.r + t.off)] as [number, number];
        if (r !== undefined) typedCircle(tx, { ...t, text: new Map([['radius', r]]) }, id, s.r, mid);
        if (a !== undefined) typedSweep(tx, t, id, a);
        if (l !== undefined) dim(tx, { type: 'arclen', e: id }, l, out);
        if (d !== undefined && from !== undefined) { // Around the same center, d apart
            const g = tx.drawing.geo(from), n = tx.drawing.geo(id);
            if ((g?.type !== 'circle' && g?.type !== 'arc') || (n?.type !== 'circle' && n?.type !== 'arc')) return;
            tx.mergePoints(g.c, n.c);
            dim(tx, { type: 'ccdist', e1: from, e2: id, at1: 'out', at2: 'in', dir: 'near' }, d, out);
        }
        const e = tx.drawing.geo(id);
        if (h !== undefined && e?.type === 'arc') { // From the chord to the top of the arc
            dim(tx, { type: 'lcdist', l: constructionLine(tx, e.s, e.e), e: id, at: (s.sweep ?? 0) > Math.PI ? 'out' : 'in' }, h, [0, 0]);
        }
    }

    private create(s: Shape): void {
        const ids = this.picked;
        commitTyped(this.kh, this.label, (tx, t) => {
            if (s.k === 'seg') this.line(tx, t, s.a, s.b, ids);
            else if (s.k === 'circle' || s.k === 'arc') {
                const id = s.k === 'circle' ? addCircle(tx, s.c, s.r) : addArc(tx, s.c, s.r, s.a0, s.a0 + s.sweep);
                if (t) this.round(tx, t, id, s, ids[0]);
            }
        }, this.vals.size ? sized(this.kh, Object.fromEntries(this.vals)) : null);
    }

    override escape(): boolean {
        if (this.choices) {
            this.choices = null;
            this.ins.pop();
            return true;
        }
        if (this.ins.length === 0) return false;
        this.ins.pop();
        return true;
    }

    override preview(): Shape[] {
        const c = this.cursor;
        if (this.choices) {
            const n = c ? nearest(this.choices, c) : this.choices[0];
            return n ? [n] : [];
        }
        if (!c || this.step?.kind !== 'point' || this.ins.length !== this.spec.steps.length - 1) return [];
        const n = nearest(this.build([...this.ins, { kind: 'point', p: c }]), c);
        return n ? [n] : [];
    }

    override finish(): void {
        this.ins = [];
        this.choices = null;
    }
}

function nearest(list: readonly Shape[], p: Pt): Shape | undefined {
    let best: Shape | undefined, bd = Infinity;
    for (const s of list) {
        const d = distToShape(p, s);
        if (d < bd) {
            bd = d;
            best = s;
        }
    }
    return best;
}
