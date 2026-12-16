// One-shot snaps (SPEC 9, ROADMAP Phase 6): they run in front of a tool that waits for a
// point, build one point from a few clicks or typed values and give it to that tool.
// SN middle between two points, SH distance from a point towards a second point,
// SY intersection of two entities (lines extended, arcs as full circles), SX coordinate,
// SO polar coordinate from the relative zero, PX X from one point and Y from another (PY is
// the polyline tool since Phase 5; picking the points in the other order gives Y/X).
// No DOM.

import { add, dist, intersect, mul, polar, sub } from '../core/geom';
import { carrierOf, type Carrier } from '../core/round';
import type { Pt } from '../core/types';
import type { Want } from './pick';
import { Tool, type ToolHost, type ToolOption } from './tool';

export type ShotKind = 'sn' | 'sh' | 'sy' | 'sx' | 'so' | 'px';

export const SHOT_LABEL: Readonly<Record<ShotKind, string>> = {
    sn: 'Middle manual', sh: 'Distance manual', sy: 'Intersection manual', sx: 'Coordinate', so: 'Polar coordinate',
    px: 'X from first point, Y from second',
};

export interface ShotHost extends ToolHost {
    pickAt(world: Pt, wants: readonly Want[]): { kind: 'point' | 'entity'; id: number } | null;
}

const DEG = Math.PI / 180;

// Full carrier shape: lines become long segments, arcs full circles.
function carrierShape(k: Carrier, around: Pt): Parameters<typeof intersect>[0] {
    if (k.k === 'circ') return { k: 'circle', c: k.c, r: k.r };
    const d = sub(k.b, k.a), l = Math.hypot(d.x, d.y) || 1;
    const u = mul(d, 1 / l), far = 1e7 + dist(around, k.a);
    return { k: 'seg', a: add(k.a, mul(u, -far)), b: add(k.a, mul(u, far)) };
}

export class SnapShotTool extends Tool {
    readonly id: string;
    readonly label: string;
    private pts: Pt[] = [];
    private ks: Carrier[] = [];
    private readonly vals = new Map<string, string>();

    constructor(private readonly sh: ShotHost, readonly kind: ShotKind, private readonly outer: Tool,
        private readonly done: (p: Pt) => void) {
        super(sh);
        this.id = kind;
        this.label = SHOT_LABEL[kind] + ' (' + outer.label + ')';
        if (kind === 'sh') this.vals.set('d', '10');
        if (kind === 'sx') {
            this.vals.set('x', '0');
            this.vals.set('y', '0');
        }
        if (kind === 'so') {
            this.vals.set('r', '10');
            this.vals.set('a', '0');
        }
    }

    get prompt(): string {
        const n = this.pts.length + this.ks.length;
        switch (this.kind) {
            case 'sn': return n === 0 ? 'Specify the first point' : 'Specify the second point';
            case 'sh': return n === 0 ? 'Specify the start point (distance ' + this.vals.get('d') + ')'
                : 'Specify a point in the direction';
            case 'sy': return n === 0 ? 'Select the first entity' : 'Select the second entity near the intersection';
            case 'sx': return 'Type x and y in the boxes, Enter or click to use them';
            case 'so': return 'Type the distance and angle from the relative zero, Enter or click to use them';
            case 'px': return n === 0 ? 'Specify the point for X' : 'Specify the point for Y';
        }
    }

    override get wantsPoint(): boolean { return this.kind !== 'sy'; }

    override base(): Pt | null { return this.pts[this.pts.length - 1] ?? this.outer.base(); }

    // Option values: the angle 'a' in degrees, the others lengths in the display unit.
    private num(key: string): number {
        const src = this.vals.get(key) ?? '0';
        return key === 'a' ? this.sh.evalExpr(src) : this.sh.evalLen(src);
    }

    override options(): ToolOption[] {
        const label: Record<string, string> = { d: 'Distance', x: 'X', y: 'Y', r: 'Distance', a: 'Angle' };
        return [...this.vals].map(([key, value]) => ({ key, label: label[key] ?? key, kind: 'number', value }));
    }

    override setOption(key: string, value: string): string | null {
        if (!this.vals.has(key)) return super.setOption(key, value);
        try {
            if (!Number.isFinite(this.sh.evalExpr(value))) return 'Not a number';
        } catch (e) {
            return e instanceof Error ? e.message : String(e);
        }
        this.vals.set(key, value);
        return null;
    }

    override value(v: number): boolean {
        const key = this.kind === 'sh' ? 'd' : this.kind === 'so' ? 'r' : null;
        return key !== null && this.setOption(key, String(v)) === null;
    }

    // The point the fixed-value snaps (SX, SO) give.
    private fixed(): Pt | null {
        if (this.kind === 'sx') return { x: this.num('x'), y: this.num('y') };
        if (this.kind === 'so') return polar(this.sh.relZero, this.num('r'), this.num('a') * DEG);
        return null;
    }

    override get enterInBox(): boolean { return this.fixed() !== null; }
    override enter(): boolean {
        const f = this.fixed();
        if (f) this.done(f);
        return f !== null;
    }

    point(p: Pt): void {
        const f = this.fixed();
        if (f) {
            this.done(f);
            return;
        }
        if (this.kind === 'sy') {
            const pk = this.sh.pickAt(p, ['lcc']);
            const g = pk?.kind === 'entity' ? this.sh.drawing.geo(pk.id) : undefined;
            const k = g ? carrierOf(this.sh.drawing, g) : null;
            if (!k) {
                this.sh.message('Select a line, arc or circle', 'error');
                return;
            }
            this.ks.push(k);
            const [k1, k2] = this.ks;
            if (!k1 || !k2) return;
            this.ks = [];
            const xs = intersect(carrierShape(k1, p), carrierShape(k2, p));
            let best: Pt | null = null;
            for (const x of xs) if (!best || dist(x, p) < dist(best, p)) best = x;
            if (best) this.done(best);
            else this.sh.message('The entities do not intersect', 'error');
            return;
        }
        this.pts.push(p);
        const [a, b] = this.pts;
        if (!a || !b) return;
        this.pts = [];
        const out = this.result(a, b);
        if (out) this.done(out);
        else this.sh.message('The points are the same', 'error');
    }

    private result(a: Pt, b: Pt): Pt | null {
        switch (this.kind) {
            case 'sn': return mul(add(a, b), 0.5);
            case 'sh': {
                const l = dist(a, b);
                return l > 0 ? add(a, mul(sub(b, a), this.num('d') / l)) : null;
            }
            case 'px': return { x: a.x, y: b.y };
            default: return null;
        }
    }

    override escape(): boolean {
        if (this.pts.length || this.ks.length) {
            this.pts = [];
            this.ks = [];
            return true;
        }
        return false;
    }

    override preview(): ReturnType<Tool['preview']> {
        const c = this.cursor;
        const f = this.fixed();
        const a = this.pts[0];
        const p = f ?? (a && c ? this.result(a, c) : null);
        if (!p) return [];
        const s = 1; // Cross size in mm
        return [{ k: 'seg', a: { x: p.x - s, y: p.y }, b: { x: p.x + s, y: p.y } },
            { k: 'seg', a: { x: p.x, y: p.y - s }, b: { x: p.x, y: p.y + s } },
            ...(a && c ? [{ k: 'seg' as const, a, b: c }] : [])];
    }
}
