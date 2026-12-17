// Phase 5 tools: polyline PY (segment modes line / tangent arc / arc by radius / arc 3
// points; close; undo last segment), shapes RE RS R3 PG1-PG4 PT, and the polyline editing
// click tools OA OP OD OB OT OR OX. No DOM.

import type { Tx } from '../core/drawing';
import { angxLabel, commitTyped, constructionLine, dim, sized, typedCircle, typedDirection, typedLine, typedRect, type Typed } from './typed';
import { lineAngle } from '../core/entities';
import { curveDeriv, curveRange } from '../core/curve';
import { angleTo, arcFrom3, dist, polar, type PathPart, type Shape } from '../core/geom';
import { signedAngle } from '../core/constraints';
import { bulgeArc } from '../core/poly';
import {
    appendNode, appendPath, deleteBetween, deleteNode, insertNode, setStart, toggleSegType, trimSegments,
} from '../core/polyedit';
import {
    addShape, polygonFromCorner, polygonFromSide, polygonFromSideMiddle, polygonSideSide, rect3Corners, rectCorners,
    rectSized, starVerts, type ShapeKind, type ShapeResult,
} from '../core/shapes';
import { isPlainNumber } from '../core/expr';
import { MIN_LENGTH, TRANSFORM_EPS } from '../core/tolerance';
import type { Id, Pt } from '../core/types';
import { openPolylineAt } from '../core/connect';
import type { Grown } from '../core/autoconstrain';
import { segPart } from '../core/poly';
import { addPolyline } from './create';
import { commit } from './draw';
import { lineInputs, linePoint, Tool, type InputField, type Locked, type ToolHost, type ToolOption } from './tool';

const DEG = Math.PI / 180;
const ON_OFF = [{ id: 'on', label: 'On' }, { id: 'off', label: 'Off' }] as const;

// Path parts for a preview of vertices and bulges (bulges[i]: segment from pts[i]).
export function previewParts(pts: readonly Pt[], bulges: readonly number[]): PathPart[] {
    const out: PathPart[] = [];
    for (let i = 0; i + 1 < pts.length; i++) {
        const a = pts[i], b = pts[i + 1];
        if (!a || !b) continue;
        out.push(partFor(a, b, bulges[i] ?? 0));
    }
    return out;
}

function partFor(a: Pt, b: Pt, bulge: number): PathPart {
    if (bulge === 0 || dist(a, b) < MIN_LENGTH) return { k: 'seg', a, b };
    const arc = bulgeArc(a, b, bulge);
    const r = dist(arc.c, a);
    const sweep = 4 * Math.atan(Math.abs(bulge));
    const start = arc.ccw ? a : b;
    return { k: 'arc', c: arc.c, r, a0: angleTo(arc.c, start), sweep, rev: !arc.ccw };
}

// Direction (radians) a path part has at its end, or at its start.
function partDir(p: PathPart, atStart: boolean): number {
    if (p.k === 'seg') return angleTo(p.a, p.b);
    if (p.k === 'arc') {
        const a = atStart !== p.rev ? p.a0 : p.a0 + p.sweep;
        return a + (p.rev ? -Math.PI / 2 : Math.PI / 2);
    }
    const v = curveDeriv(p, curveRange(p)[atStart ? 0 : 1]);
    return Math.atan2(v.y, v.x);
}

// Signed sweep of a bulge.
const sweepOf = (bulge: number): number => 4 * Math.atan(bulge);
const bulgeOf = (sweep: number): number => Math.tan(sweep / 4);

// ---- polyline ----

export type PlMode = 'line' | 'tangent' | 'radius' | 'arc3';
const MODE_CHOICES = [
    { id: 'line', label: 'Line' }, { id: 'tangent', label: 'Tangent arc' }, { id: 'radius', label: 'Arc by radius' },
    { id: 'arc3', label: 'Arc 3 points' },
] as const;

// Options kept between uses of the tool (this session).
const PL = { mode: 'line' as PlMode, radius: 10, radiusText: '', dir: 'left' as 'left' | 'right', cons: true };

export class PolylineTool extends Tool {
    readonly id = 'py'; // QCAD PL; PL places a line here (DECISIONS 2026-12-12)
    readonly label = 'Polyline';
    private pts: Pt[] = [];
    private bulges: number[] = [];
    private tangent: boolean[] = []; // Segment i was drawn as a tangent arc
    private typed: (Typed | null)[] = []; // Values typed for segment i
    private through: Pt | null = null; // Arc 3 points: the point on the arc
    private cont: { id: Id; atStart: boolean; dir: number } | null = null; // Started at the end of this polyline

    get prompt(): string {
        if (this.pts.length === 0) return 'Specify start point';
        if (PL.mode === 'arc3' && !this.through) return 'Specify point on arc';
        return 'Specify next point (Enter or right click: finish' + (this.ownEnds().length ? ', first point: close)' : ')');
    }
    override base(): Pt | null { return this.pts[this.pts.length - 1] ?? null; }
    get vertices(): readonly Pt[] { return this.pts; }

    // Direction at the end of the last segment (null before the first segment).
    private endDir(): number | null {
        const n = this.pts.length;
        const a = this.pts[n - 2], b = this.pts[n - 1];
        if (!a || !b) return b && this.cont ? this.cont.dir : null;
        return angleTo(a, b) + sweepOf(this.bulges[n - 2] ?? 0) / 2;
    }

    // Bulge of the next segment to p, or an error text.
    private bulgeTo(p: Pt): number | string {
        const a = this.base();
        if (!a) return 0;
        switch (PL.mode) {
            case 'line': return 0;
            case 'tangent': {
                const t = this.endDir();
                if (t === null) return 0; // First segment: no direction to follow yet
                const sweep = 2 * signedAngle(t, angleTo(a, p));
                return Math.abs(sweep) < 1e-12 ? 0 : bulgeOf(sweep);
            }
            case 'radius': {
                const c = dist(a, p);
                const dia = this.host.formatLength(2 * PL.radius);
                if (c > 2 * PL.radius) return 'The point is farther than the arc diameter (' + dia + ')';
                const sweep = 2 * Math.asin(c / (2 * PL.radius));
                return bulgeOf(PL.dir === 'left' ? sweep : -sweep);
            }
            case 'arc3': {
                if (!this.through) return 0;
                const g = arcFrom3(a, this.through, p);
                if (!g) return 'The three points are on a line';
                return bulgeOf(g.ccw ? g.sweep : -g.sweep);
            }
        }
    }

    point(p: Pt): void {
        const last = this.base();
        if (!last) {
            this.pts.push(p);
            this.cont = this.continued(p);
            this.host.setRelZero(p);
            return;
        }
        if (PL.mode === 'arc3' && !this.through) {
            this.through = p;
            return;
        }
        if (dist(last, p) < MIN_LENGTH) {
            this.host.message('The point is the same as the last one', 'error');
            return;
        }
        const b = this.bulgeTo(p);
        if (typeof b === 'string') {
            this.host.message(b, 'error');
            return;
        }
        this.tangent.push(PL.mode === 'tangent' && b !== 0 && (this.pts.length >= 2 || this.cont !== null));
        this.typed.push(PL.mode === 'line' ? this.host.typed?.() ?? null
            : PL.mode === 'radius' ? sized(this.host, { radius: sizeText(this.host, PL.radiusText, PL.radius) }) : null);
        this.bulges.push(b);
        this.pts.push(p);
        this.through = null;
        this.host.setRelZero(p);
        const end = this.closingPoint();
        if (end && dist(end, p) < MIN_LENGTH) this.make(true); // Back at the first point: closed and done
    }

    // Drawing from the open end of a polyline continues it (Phase 16).
    private continued(p: Pt): { id: Id; atStart: boolean; dir: number } | null {
        const d = this.host.drawing, c = openPolylineAt(d, p, (id) => this.host.isSelectable?.(id) ?? true);
        const e = c ? d.entity(c.id) : undefined;
        if (!c || e?.type !== 'polyline') return null;
        const part = segPart(d, e, c.atStart ? 0 : e.segs.length - 1);
        const t = partDir(part, c.atStart);
        return { ...c, dir: c.atStart ? t + Math.PI : t };
    }

    // Where the path closes: its first point, or the other end of the continued polyline.
    private closingPoint(more = 3): Pt | null {
        if (!this.cont) return this.pts.length > 3 || (this.pts.length === 3 && this.bulges.some((b) => b !== 0)) ? this.pts[0] ?? null : null;
        const e = this.host.drawing.entity(this.cont.id);
        if (e?.type !== 'polyline') return null;
        const q = this.host.drawing.point((this.cont.atStart ? e.v.at(-1) : e.v[0]) ?? 0);
        return q && e.segs.length + this.pts.length > more ? { x: q.x, y: q.y } : null;
    }
    override ownEnds(): Pt[] {
        const c = this.cont ? this.closingPoint(2) : this.pts.length >= 3 ? this.pts[0] : null;
        return c ? [c] : [];
    }

    override value(v: number): boolean {
        const a = this.base();
        if (PL.mode === 'radius') {
            if (!(v > 0)) return false;
            PL.radius = this.host.len(v);
            PL.radiusText = String(v);
            return true;
        }
        if (!a || PL.mode !== 'line') return false;
        const ang = this.cursor && dist(a, this.cursor) > 0 ? angleTo(a, this.cursor) : 0;
        this.point(polar(a, this.host.len(v), ang));
        return true;
    }

    // Value boxes in line mode: length and angle of the next segment (Phase 11).
    override inputs(cursor: Pt, rel: boolean): InputField[] {
        const a = this.base();
        return a && PL.mode === 'line' ? lineInputs(a, cursor, this.endDir(), rel) : [];
    }
    override inputPoint(locked: Locked, cursor: Pt, rel: boolean): Pt {
        const a = this.base();
        return a && PL.mode === 'line' ? linePoint(a, locked, cursor, this.endDir(), rel) : cursor;
    }
    override hasPrevDir(): boolean { return PL.mode === 'line' && this.endDir() !== null; }

    override word(w: string): boolean {
        switch (w.toLowerCase()) {
            case 'c': case 'close': this.close(); return true;
            case 'u': case 'undo': this.undo(); return true;
            case 'l': case 'line': PL.mode = 'line'; return true;
            case 't': case 'tangent': PL.mode = 'tangent'; return true;
            case 'r': case 'radius': PL.mode = 'radius'; return true;
            case 'a': case 'arc3': PL.mode = 'arc3'; return true;
            default: return false;
        }
    }

    // Undo the last segment (or the point on the arc of an arc 3 points step).
    undo(): void {
        if (this.through) {
            this.through = null;
            return;
        }
        if (this.pts.length === 0) return;
        this.pts.pop();
        this.bulges.pop();
        this.tangent.pop();
        this.typed.pop();
        const last = this.base();
        if (last) this.host.setRelZero(last); else this.cont = null;
    }

    close(): void {
        const e = this.cont ? this.host.drawing.entity(this.cont.id) : undefined;
        if (this.pts.length + (e?.type === 'polyline' ? e.segs.length : 0) < 3) {
            this.host.message('Closing needs at least 3 points', 'error');
            return;
        }
        this.make(true);
    }

    private make(closed: boolean): void {
        const pts = [...this.pts], bulges = [...this.bulges, 0], tangent = [...this.tangent], typed = [...this.typed];
        const cont = this.cont && this.host.drawing.entity(this.cont.id) ? this.cont : null;
        const grown: Grown[] = [];
        const build = (tx: Tx, withTyped: boolean): void => {
            grown.length = 0;
            let segs: Id[], before: Id | undefined;
            if (cont) {
                const r = appendPath(tx, cont.id, pts, bulges, cont.atStart, closed);
                segs = r.segs;
                before = r.before;
                grown.push({ id: cont.id, points: r.points, segs });
            } else {
                const id = addPolyline(tx, pts, bulges, closed);
                const e = tx.drawing.entity(id);
                if (e?.type !== 'polyline') return;
                segs = e.segs.map((g) => g.id);
                grown.push({ id, points: [...e.v], segs });
            }
            if (!PL.cons) return;
            const prev = (i: number): Id | undefined => (i > 0 ? segs[i - 1] : before);
            tangent.forEach((t, i) => {
                const a = prev(i), b = segs[i];
                if (t && a !== undefined && b !== undefined) tx.addConstraint({ type: 'tan', e1: a, e2: b });
            });
            if (withTyped) {
                typed.forEach((t, i) => {
                    const seg = segs[i], p = prev(i);
                    if (!t || seg === undefined) return;
                    const g = tx.drawing.geo(seg), c = g?.type === 'arc' ? tx.drawing.point(g.c) : undefined;
                    const a = pts[i], b = pts[i + 1];
                    if (c && a && b) typedCircle(tx, t, seg, dist(c, a), angleTo(c, { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 }));
                    else typedLine(tx, t, seg, p !== undefined && tx.drawing.geo(p)?.type === 'line' ? p : null);
                });
            }
        };
        let ok = false;
        if (typed.some((t) => t !== null) && PL.cons) {
            try {
                this.host.drawing.transact('Polyline', (tx) => { build(tx, true); }, { auto: true, grown });
                ok = true;
            } catch {
                this.host.message('The typed values could not be kept as constraints');
            }
        }
        ok ||= commit(this.host, 'Polyline', (tx) => { build(tx, false); }, { grown });
        if (ok) this.reset();
    }

    private reset(): void {
        this.pts = [];
        this.bulges = [];
        this.tangent = [];
        this.typed = [];
        this.through = null;
        this.cont = null;
    }

    override enter(): boolean {
        if (this.pts.length === 0) return false;
        if (this.pts.length >= 2) this.make(false); else this.reset();
        return true;
    }

    override escape(): boolean {
        if (this.through) {
            this.through = null;
            return true;
        }
        return this.enter();
    }

    override finish(): void { this.reset(); }

    override preview(): Shape[] {
        const parts = previewParts(this.pts, this.bulges);
        const a = this.base();
        if (a && this.cursor) {
            if (PL.mode === 'arc3' && !this.through) {
                parts.push({ k: 'seg', a, b: this.cursor });
            } else if (dist(a, this.cursor) >= MIN_LENGTH) {
                const b = this.bulgeTo(this.cursor);
                if (typeof b === 'number') parts.push(partFor(a, this.cursor, b));
            }
        }
        return parts.length ? [{ k: 'path', parts, closed: false }] : [];
    }

    override readout(): string[] {
        const a = this.base();
        if (!a || !this.cursor) return [];
        const b = PL.mode === 'arc3' && !this.through ? 0 : this.bulgeTo(this.cursor);
        const out: string[] = [];
        if (typeof b === 'number' && b !== 0) {
            const part = partFor(a, this.cursor, b);
            if (part.k === 'arc') out.push('Radius: ' + this.host.formatLength(part.r),
                'Sweep: ' + this.host.formatAngle(part.sweep));
        } else {
            out.push('Length: ' + this.host.formatLength(dist(a, this.cursor)),
                'Angle: ' + this.host.formatAngle(lineAngle(a, this.cursor)));
        }
        return out;
    }

    override options(): ToolOption[] {
        const out: ToolOption[] = [
            { key: 'mode', label: 'Segment', kind: 'choice', value: PL.mode, choices: MODE_CHOICES },
        ];
        if (PL.mode === 'radius') {
            out.push({ key: 'radius', label: 'Radius', kind: 'number', value: this.host.lengthText(PL.radius) },
                { key: 'dir', label: 'Side', kind: 'choice', value: PL.dir,
                    choices: [{ id: 'left', label: 'Left (CCW)' }, { id: 'right', label: 'Right (CW)' }] });
        }
        out.push({ key: 'close', label: 'Close', kind: 'button', value: '' },
            { key: 'undo', label: 'Undo segment', kind: 'button', value: '' },
            { key: 'cons', label: 'Constraints', kind: 'choice', value: PL.cons ? 'on' : 'off', choices: ON_OFF });
        return out;
    }

    override setOption(key: string, value: string): string | null {
        switch (key) {
            case 'mode':
                if (!MODE_CHOICES.some((c) => c.id === value)) return 'mode must be line, tangent, radius or arc3';
                PL.mode = value as PlMode;
                this.through = null;
                return null;
            case 'radius': {
                const r = this.host.evalLen(value);
                if (!(r > 0)) return 'Radius must be greater than zero';
                PL.radius = r;
                PL.radiusText = value;
                return null;
            }
            case 'dir':
                if (value !== 'left' && value !== 'right') return 'dir must be left or right';
                PL.dir = value;
                return null;
            case 'cons':
                if (value !== 'on' && value !== 'off') return 'cons must be on or off';
                PL.cons = value === 'on';
                return null;
            case 'close': this.close(); return null;
            case 'undo': this.undo(); return null;
            default: return super.setOption(key, value);
        }
    }
}

// ---- shapes ----

// Options kept between uses of the shape tools (this session). Constraints default on
// (owner decision 2026-12-12).
export const SHAPE = {
    cons: true, round: 0, n: 6, starN: 5, ratio: 0.5, w: 100, h: 50, angle: 0, ax: 0, ay: 0,
};

// What was typed for the sizes (an expression stays an expression while it gives the value).
const SHAPE_TEXT: Partial<Record<'round' | 'w' | 'h' | 'angle' | 'ratio', string>> = {};

// `text` when it still gives the length v (mm), else v as text.
function sizeText(host: ToolHost, text: string | undefined, v: number): string {
    try {
        if (text !== undefined && text.trim() !== '' && Math.abs(host.evalLen(text) - v) < MIN_LENGTH) return text;
    } catch { /* A parameter of another drawing */ }
    return host.lengthText(v);
}

function plainText(host: ToolHost, text: string | undefined, v: number): string {
    try {
        if (text !== undefined && text.trim() !== '' && Math.abs(host.evalExpr(text) - v) < MIN_LENGTH) return text;
    } catch { /* A parameter of another drawing */ }
    return String(v);
}

const ANCHORS = [
    { id: '0,0', label: 'Bottom left' }, { id: '1,0', label: 'Bottom center' }, { id: '2,0', label: 'Bottom right' },
    { id: '0,1', label: 'Middle left' }, { id: '1,1', label: 'Center' }, { id: '2,1', label: 'Middle right' },
    { id: '0,2', label: 'Top left' }, { id: '1,2', label: 'Top center' }, { id: '2,2', label: 'Top right' },
] as const;

interface ShapeDef {
    id: string;
    label: string;
    kind: ShapeKind;
    prompts: readonly string[]; // One per point
    verts(p: readonly Pt[]): Pt[] | null;
    center?(p: readonly Pt[]): Pt;
    opts: readonly ('cons' | 'round' | 'n' | 'starN' | 'ratio' | 'size')[];
}

export const SHAPES: Readonly<Record<string, ShapeDef>> = {
    re: { id: 're', label: 'Rectangle', kind: 'rect', prompts: ['Specify first corner', 'Specify second corner'],
        verts: ([a, b]) => (a && b && Math.abs(a.x - b.x) > 0 && Math.abs(a.y - b.y) > 0 ? rectCorners(a, b) : null),
        opts: ['round', 'cons'] },
    rs: { id: 'rs', label: 'Rectangle with size', kind: 'rect', prompts: ['Specify position'],
        verts: ([p]) => (p ? rectSized(p, SHAPE.w, SHAPE.h, SHAPE.angle * DEG, SHAPE.ax, SHAPE.ay) : null),
        opts: ['size', 'round', 'cons'] },
    r3: { id: 'r3', label: 'Rectangle 3 points', kind: 'rect',
        prompts: ['Specify first corner', 'Specify second corner', 'Specify opposite side'],
        verts: ([a, b, c]) => (a && b && c && dist(a, b) > 0 ? rect3Corners(a, b, c) : null), opts: ['round', 'cons'] },
    pg1: { id: 'pg1', label: 'Polygon center, corner', kind: 'polygon', prompts: ['Specify center', 'Specify corner'],
        verts: ([c, p]) => (c && p ? polygonFromCorner(c, p, SHAPE.n) : null), center: ([c]) => c ?? { x: 0, y: 0 },
        opts: ['n', 'cons'] },
    pg2: { id: 'pg2', label: 'Polygon 2 corners of a side', kind: 'polygon',
        prompts: ['Specify first corner', 'Specify second corner'],
        verts: ([a, b]) => (a && b ? polygonFromSide(a, b, SHAPE.n) : null), opts: ['n', 'cons'] },
    pg3: { id: 'pg3', label: 'Polygon center, side', kind: 'polygon', prompts: ['Specify center',
        'Specify middle of a side'],
        verts: ([c, m]) => (c && m ? polygonFromSideMiddle(c, m, SHAPE.n) : null), center: ([c]) => c ?? { x: 0, y: 0 },
        opts: ['n', 'cons'] },
    pg4: { id: 'pg4', label: 'Polygon side, side', kind: 'polygon',
        prompts: ['Specify middle of a side', 'Specify opposite side (or corner)'],
        verts: ([a, b]) => (a && b ? polygonSideSide(a, b, SHAPE.n) : null), opts: ['n', 'cons'] },
    pt: { id: 'pt', label: 'Star', kind: 'star', prompts: ['Specify center', 'Specify outer corner'],
        verts: ([c, p]) => (c && p ? starVerts(c, p, SHAPE.starN, SHAPE.ratio) : null), center: ([c]) => c ?? { x: 0,
            y: 0 },
        opts: ['starN', 'ratio', 'cons'] },
};

// Distance of p from the line a-b, positive to its left.
function across(a: Pt, b: Pt, p: Pt): number {
    return ((b.x - a.x) * (p.y - a.y) - (b.y - a.y) * (p.x - a.x)) / (dist(a, b) || 1);
}

export class ShapeTool extends Tool {
    readonly id: string;
    readonly label: string;
    private pts: Pt[] = [];
    private texts: Typed | null = null; // Typed at the steps before

    constructor(host: ToolHost, private readonly def: ShapeDef) {
        super(host);
        this.id = def.id;
        this.label = def.label;
    }

    get prompt(): string { return this.def.prompts[this.pts.length] ?? ''; }
    override base(): Pt | null { return this.pts[this.pts.length - 1] ?? null; }

    point(p: Pt): void {
        const pts = [...this.pts, p];
        const now = this.host.typed?.() ?? null;
        const typed = now && this.texts ? { ...now, text: new Map([...this.texts.text, ...now.text]) } : now ?? this.texts;
        if (pts.length < this.def.prompts.length) {
            this.pts = pts;
            this.texts = typed;
            this.host.setRelZero(p);
            return;
        }
        const verts = this.def.verts(pts);
        if (!verts) {
            this.host.message(this.label + ': the points give no shape', 'error');
            return;
        }
        const center = this.def.center?.(pts);
        const kind = this.def.kind;
        const ok = commitTyped(this.host, this.label, (tx, t) => {
            const s = addShape(tx, kind, verts, { round: kind === 'rect' ? SHAPE.round : 0, constrain: SHAPE.cons }, center);
            if (t) this.dims(tx, t, s);
        }, SHAPE.cons ? this.sizes(typed) : null);
        if (ok) {
            this.pts = [];
            this.texts = null;
            this.host.setRelZero(p);
        }
    }

    // What becomes dimensions: the values typed in the boxes, and the sizes given as options.
    private sizes(typed: Typed | null): Typed | null {
        const own: Record<string, string> = {}, h = this.host;
        if (this.id === 'rs') {
            own['w'] = sizeText(h, SHAPE_TEXT.w, SHAPE.w);
            own['h'] = sizeText(h, SHAPE_TEXT.h, SHAPE.h);
            own['angle'] = plainText(h, SHAPE_TEXT.angle, SHAPE.angle);
        }
        if (this.def.kind === 'rect' && SHAPE.round > 0) own['round'] = sizeText(h, SHAPE_TEXT.round, SHAPE.round);
        if (Object.keys(own).length === 0) return typed;
        const o = sized(h, own);
        return { ...o, text: new Map([...o.text, ...(typed?.text ?? [])]) };
    }

    private dims(tx: Tx, t: Typed, s: ShapeResult): void {
        const e = tx.drawing.entity(s.id);
        if (e?.type !== 'polyline') return;
        const segs = e.segs.map((g) => g.id), seg = segs[0] ?? 0;
        if (this.def.kind === 'rect') {
            const round = segs.length === 8; // Arcs and sides by turns
            typedRect(tx, t, round ? segs.filter((_, i) => i % 2 === 1) : segs, round ? segs.filter((_, i) => i % 2 === 0) : []);
            return;
        }
        if (this.id === 'pg2') {
            typedLine(tx, t, seg, null);
            return;
        }
        const [outer, inner] = s.helpers.map((id) => tx.drawing.entity(id));
        const radius = t.text.get('radius'), angle = t.text.get('angle'), v0 = e.v[0], v1 = e.v[1];
        if (outer?.type !== 'circle' || v0 === undefined || v1 === undefined) return;
        const p = tx.drawing.point(outer.c), q = tx.drawing.point(v0), b = tx.drawing.point(v1);
        if (!p || !q || !b) return;
        if (this.id === 'pg3') { // The radius and the direction of a side
            const m = { x: (q.x + b.x) / 2, y: (q.y + b.y) / 2 }, u = angleTo(q, b), dir = angleTo(p, m);
            if (radius !== undefined) dim(tx, { type: 'pldist', p: outer.c, l: seg }, radius, [Math.cos(u) * t.off, Math.sin(u) * t.off]);
            if (angle === undefined) return;
            if (isPlainNumber(angle) && Math.abs(Math.sin(2 * dir)) < TRANSFORM_EPS) {
                tx.addConstraint({ type: Math.abs(Math.sin(dir)) < 0.5 ? 'ver' : 'hor', l: seg });
                return;
            }
            const pm = tx.addPoint(m.x, m.y), l = constructionLine(tx, outer.c, pm);
            tx.addConstraint({ type: 'mid', p: pm, l: seg });
            dim(tx, { type: 'angx', l }, angle, angxLabel(dir, t.off * 3));
            return;
        }
        typedCircle(tx, t, outer.id, outer.r, angleTo(p, q) + Math.PI / SHAPE.n);
        if (angle !== undefined) typedDirection(tx, t, outer.c, v0, angle);
        if (radius === undefined || inner?.type !== 'circle') return;
        const k = plainText(this.host, SHAPE_TEXT.ratio, SHAPE.ratio);
        const size = isPlainNumber(radius) && isPlainNumber(k) ? String(Number((Number(radius) * Number(k)).toFixed(9))) : '(' + radius + ')*(' + k + ')';
        typedCircle(tx, { ...t, text: new Map([['radius', size]]) }, inner.id, inner.r, angleTo(p, q) + Math.PI);
    }

    override escape(): boolean {
        if (this.pts.length === 0) return false;
        this.pts.pop();
        this.texts = null;
        return true;
    }

    override finish(): void {
        this.pts = [];
        this.texts = null;
    }

    // Value boxes (Phase 11): rectangle width and height; polygon and star radius and
    // angle; a side (PG2, R3 first side) length and angle, then the height of R3.
    override inputs(cursor: Pt, rel: boolean): InputField[] {
        const a = this.pts[0], b = this.pts[1];
        if (a && b && this.id === 'r3') return [{ key: 'h', label: 'Height', kind: 'length', value: Math.abs(across(a, b, cursor)) }];
        if (!a || this.pts.length !== 1) return [];
        switch (this.id) {
            case 're': return [{ key: 'w', label: 'Width', kind: 'length', value: Math.abs(cursor.x - a.x) },
                { key: 'h', label: 'Height', kind: 'length', value: Math.abs(cursor.y - a.y) }];
            case 'pg1': case 'pg3': case 'pt': return [
                { key: 'radius', label: this.id === 'pg3' ? 'Inner radius' : 'Radius', kind: 'length', value: dist(a, cursor) },
                { key: 'angle', label: 'Angle', kind: 'angle', value: dist(a, cursor) > 0 ? angleTo(a, cursor) : 0 }];
            case 'pg2': case 'r3': return lineInputs(a, cursor, null, rel);
            default: return [];
        }
    }
    override inputPoint(locked: Locked, cursor: Pt, rel: boolean): Pt {
        const a = this.pts[0], b = this.pts[1];
        if (a && b && this.id === 'r3') {
            const h = locked.get('h');
            return h === undefined ? cursor : polar(b, h, angleTo(a, b) + (across(a, b, cursor) < 0 ? -1 : 1) * Math.PI / 2);
        }
        if (!a || this.pts.length !== 1) return cursor;
        switch (this.id) {
            case 're': {
                const sx = cursor.x < a.x ? -1 : 1, sy = cursor.y < a.y ? -1 : 1;
                const w = locked.get('w'), h = locked.get('h');
                return { x: w !== undefined ? a.x + sx * w : cursor.x, y: h !== undefined ? a.y + sy * h : cursor.y };
            }
            case 'pg1': case 'pg3': case 'pt': {
                const r = locked.get('radius') ?? dist(a, cursor);
                return polar(a, r, locked.get('angle') ?? (dist(a, cursor) > 0 ? angleTo(a, cursor) : 0));
            }
            case 'pg2': case 'r3': return linePoint(a, locked, cursor, null, rel);
            default: return cursor;
        }
    }

    override preview(): Shape[] {
        if (!this.cursor) return [];
        const pts = [...this.pts, this.cursor];
        if (pts.length < this.def.prompts.length) {
            return pts.length >= 2 ? [{ k: 'seg', a: pts[0] ?? this.cursor, b: this.cursor }] : [];
        }
        const v = this.def.verts(pts);
        if (!v) return [];
        return [{ k: 'path', closed: true, parts: v.map((a, i) => ({ k: 'seg', a, b: v[(i + 1) % v.length] ?? a })) }];
    }

    override readout(): string[] {
        if (!this.cursor) return [];
        const pts = [...this.pts, this.cursor];
        if (pts.length < this.def.prompts.length) return [];
        const v = this.def.verts(pts);
        if (!v || v.length < 3) return [];
        if (this.def.kind === 'rect') {
            const w = dist(v[0] ?? this.cursor, v[1] ?? this.cursor), h = dist(v[1] ?? this.cursor,
                v[2] ?? this.cursor);
            return [this.host.formatLength(w) + ' x ' + this.host.formatLength(h)];
        }
        return ['Side: ' + this.host.formatLength(dist(v[0] ?? this.cursor, v[1] ?? this.cursor))];
    }

    override options(): ToolOption[] {
        const out: ToolOption[] = [];
        for (const o of this.def.opts) {
            switch (o) {
                case 'size':
                    out.push({ key: 'w', label: 'Width', kind: 'number', value: this.host.lengthText(SHAPE.w) },
                        { key: 'h', label: 'Height', kind: 'number', value: this.host.lengthText(SHAPE.h) },
                        { key: 'angle', label: 'Angle', kind: 'number', value: String(SHAPE.angle) },
                        { key: 'ref', label: 'Position', kind: 'choice', value: SHAPE.ax + ',' + SHAPE.ay,
                            choices: ANCHORS });
                    break;
                case 'round': out.push({ key: 'round', label: 'Corner radius', kind: 'number',
                    value: this.host.lengthText(SHAPE.round) }); break;
                case 'n': out.push({ key: 'n', label: 'Corners', kind: 'number', value: String(SHAPE.n) }); break;
                case 'starN': out.push({ key: 'n', label: 'Points', kind: 'number',
                    value: String(SHAPE.starN) }); break;
                case 'ratio': out.push({ key: 'ratio', label: 'Inner ratio', kind: 'number',
                    value: String(SHAPE.ratio) }); break;
                case 'cons':
                    out.push({ key: 'cons', label: 'Constraints', kind: 'choice', value: SHAPE.cons ? 'on' : 'off',
                        choices: ON_OFF });
                    break;
            }
        }
        return out;
    }

    override setOption(key: string, value: string): string | null {
        const num = (): number => this.host.evalExpr(value);
        const len = (): number => this.host.evalLen(value);
        switch (key) {
            case 'cons':
                if (value !== 'on' && value !== 'off') return 'cons must be on or off';
                SHAPE.cons = value === 'on';
                return null;
            case 'round': {
                const r = len();
                if (!(r >= 0)) return 'Corner radius must be 0 or more';
                SHAPE.round = r;
                SHAPE_TEXT.round = value;
                return null;
            }
            case 'n': {
                const n = num();
                const min = this.def.kind === 'star' ? 2 : 3;
                if (!Number.isInteger(n) || n < min || n > 1000) {
                    return 'Number must be a whole number from ' + min + ' to 1000';
                }
                if (this.def.kind === 'star') SHAPE.starN = n; else SHAPE.n = n;
                return null;
            }
            case 'ratio': {
                const r = num();
                if (!(r > 0 && r < 1)) return 'Inner ratio must be between 0 and 1';
                SHAPE.ratio = r;
                SHAPE_TEXT.ratio = value;
                return null;
            }
            case 'w':
            case 'h': {
                const v = len();
                if (!(v > 0)) return (key === 'w' ? 'Width' : 'Height') + ' must be greater than zero';
                SHAPE[key] = v;
                SHAPE_TEXT[key] = value;
                return null;
            }
            case 'angle':
                SHAPE.angle = num();
                SHAPE_TEXT.angle = value;
                return null;
            case 'ref': {
                const m = /^([012]),([012])$/.exec(value);
                if (!m) return 'ref must be x,y with 0, 1 or 2 (e.g. 1,1 = center)';
                SHAPE.ax = Number(m[1]);
                SHAPE.ay = Number(m[2]);
                return null;
            }
            default: return super.setOption(key, value);
        }
    }
}

// ---- polyline editing by clicks ----

export interface PolyHost extends ToolHost {
    // Polyline segment under a world point (pick radius), or null.
    polyAt(p: Pt): { id: Id; seg: number } | null;
    // Polyline vertex under a world point (pick radius), or null.
    vertexAt(p: Pt): { id: Id; v: Id } | null;
}

type Step = (p: Pt) => boolean; // Returns true when the click was used

// A click tool: steps in order; after the last one it starts over.
abstract class PolyClickTool extends Tool {
    protected step = 0;
    protected abstract readonly prompts: readonly string[];
    protected abstract readonly steps: readonly Step[];

    constructor(protected override readonly host: PolyHost) {
        super(host);
    }

    get prompt(): string { return this.prompts[this.step] ?? ''; }

    point(p: Pt): void {
        const st = this.steps[this.step];
        if (!st || !st(p)) return;
        this.step = this.step + 1 < this.steps.length ? this.step + 1 : 0;
    }

    override escape(): boolean {
        if (this.step === 0) return false;
        this.step = 0;
        return true;
    }

    protected run(fn: Parameters<typeof commit>[2]): boolean {
        return commit(this.host, this.label, fn);
    }

    protected seg(p: Pt): { id: Id; seg: number } | null {
        const s = this.host.polyAt(p);
        if (!s) this.host.message('Click on a polyline segment', 'error');
        return s;
    }

    protected vertex(p: Pt): { id: Id; v: Id } | null {
        const v = this.host.vertexAt(p);
        if (!v) this.host.message('Click on a polyline vertex', 'error');
        return v;
    }
}

export class InsertNodeTool extends PolyClickTool {
    readonly id = 'oa';
    readonly label = 'Insert node';
    protected readonly prompts = ['Click on a segment where the node goes'];
    protected readonly steps: Step[] = [(p) => {
        const s = this.seg(p);
        return s !== null && this.run((tx) => { insertNode(tx, s.id, s.seg, p); });
    }];
}

export class AppendNodeTool extends PolyClickTool {
    readonly id = 'op';
    readonly label = 'Append node';
    private target: { id: Id; atStart: boolean } | null = null;
    protected readonly prompts = ['Click on an open polyline near the end to extend',
        'Specify the new node (Esc: done)'];
    protected readonly steps: Step[] = [(p) => {
        const s = this.seg(p);
        if (!s) return false;
        const e = this.host.drawing.entity(s.id);
        if (e?.type !== 'polyline' || e.closed) {
            this.host.message('Nodes can only be appended to an open polyline', 'error');
            return false;
        }
        this.target = { id: s.id, atStart: s.seg < e.segs.length / 2 };
        return true;
    }, (p) => {
        const t = this.target;
        if (!t) return false;
        if (this.run((tx) => { appendNode(tx, t.id, p, t.atStart); })) this.host.setRelZero(p);
        return false; // Stay at this step: more nodes
    }];
    override base(): Pt | null {
        const t = this.target;
        const e = t && this.step === 1 ? this.host.drawing.entity(t.id) : undefined;
        if (e?.type !== 'polyline') return null;
        return this.host.drawing.point((t?.atStart ? e.v[0] : e.v[e.v.length - 1]) ?? 0) ?? null;
    }
    override preview(): Shape[] {
        const a = this.base();
        return a && this.cursor ? [{ k: 'seg', a, b: this.cursor }] : [];
    }
}

export class DeleteNodeTool extends PolyClickTool {
    readonly id = 'od';
    readonly label = 'Delete node';
    protected readonly prompts = ['Click on the node to delete'];
    protected readonly steps: Step[] = [(p) => {
        const v = this.vertex(p);
        return v !== null && this.run((tx) => { deleteNode(tx, v.id, v.v); });
    }];
}

export class DeleteBetweenTool extends PolyClickTool {
    readonly id = 'ob';
    readonly label = 'Delete nodes between';
    private first: { id: Id; v: Id } | null = null;
    protected readonly prompts = ['Click on the first node', 'Click on the second node'];
    protected readonly steps: Step[] = [(p) => {
        this.first = this.vertex(p);
        return this.first !== null;
    }, (p) => {
        const a = this.first, b = this.vertex(p);
        if (!a || !b) return false;
        if (a.id !== b.id) {
            this.host.message('Both nodes must be on the same polyline', 'error');
            return false;
        }
        return this.run((tx) => { deleteBetween(tx, a.id, a.v, b.v); });
    }];
}

export class TrimSegmentsTool extends PolyClickTool {
    readonly id = 'ot';
    readonly label = 'Trim segments';
    private first: { id: Id; seg: number } | null = null;
    protected readonly prompts = ['Click on the first segment', 'Click on the second segment'];
    protected readonly steps: Step[] = [(p) => {
        this.first = this.seg(p);
        return this.first !== null;
    }, (p) => {
        const a = this.first, b = this.seg(p);
        if (!a || !b) return false;
        if (a.id !== b.id) {
            this.host.message('Both segments must be on the same polyline', 'error');
            return false;
        }
        return this.run((tx) => { trimSegments(tx, a.id, a.seg, b.seg); });
    }];
}

export class StartPointTool extends PolyClickTool {
    readonly id = 'or';
    readonly label = 'Relocate start point';
    protected readonly prompts = ['Click on the node that becomes the start point'];
    protected readonly steps: Step[] = [(p) => {
        const v = this.vertex(p);
        return v !== null && this.run((tx) => { setStart(tx, v.id, v.v); });
    }];
}

// Sweep used when a line segment becomes an arc (session option, degrees).
const SEGTYPE = { sweep: 90 };

export class SegmentTypeTool extends PolyClickTool {
    readonly id = 'ox';
    readonly label = 'Change segment type';
    protected readonly prompts = ['Click on a segment (line becomes arc, arc becomes line)'];
    protected readonly steps: Step[] = [(p) => {
        const s = this.seg(p);
        return s !== null && this.run((tx) => { toggleSegType(tx, s.id, s.seg, SEGTYPE.sweep * DEG); });
    }];
    override options(): ToolOption[] {
        return [{ key: 'sweep', label: 'Arc sweep', kind: 'number', value: String(SEGTYPE.sweep) }];
    }
    override setOption(key: string, value: string): string | null {
        if (key !== 'sweep') return super.setOption(key, value);
        const v = this.host.evalExpr(value);
        if (!(Math.abs(v) > 0 && Math.abs(v) < 360)) return 'Sweep must be between -360 and 360 degrees, not 0';
        SEGTYPE.sweep = v;
        return null;
    }
}

// Pick a polyline by clicking (for selection-based commands with nothing selected).
export class PolyPickTool extends PolyClickTool {
    protected readonly prompts: readonly string[];
    protected readonly steps: Step[];
    constructor(host: PolyHost, readonly id: string, readonly label: string, prompt: string,
        apply: (id: Id, p: Pt) => boolean) {
        super(host);
        this.prompts = [prompt];
        this.steps = [(p) => {
            const s = this.seg(p);
            return s !== null && apply(s.id, p);
        }];
    }
}
