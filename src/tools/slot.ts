// Slot tools (owner 2026-12-16, Phase 16): straight, circular from center, start and end,
// and circular through three points. The last step of each is the width. No DOM.

import type { Tx } from '../core/drawing';
import { angleTo, arcFrom3, dist, polar, type Shape } from '../core/geom';
import { addSlot, slotError, slotParts, slotRadius, slotSide, type Slot, type SlotPath } from '../core/slot';
import { ANGLE_EQ, AUTO_HV_ANGLE } from '../core/tolerance';
import type { Pt } from '../core/types';
import { lineInputs, linePoint, normAngle, Tool, type InputField, type Locked, type ToolHost } from './tool';
import { commitTyped, dim, typedLine, type Typed } from './typed';

const TAU = 2 * Math.PI;

export interface SlotDef {
    id: string;
    label: string;
    prompts: readonly [string, string, string?]; // Points of the center line or arc
}

export const SLOTS: readonly SlotDef[] = [
    { id: 'sl1', label: 'Slot straight', prompts: ['Specify center of the first end', 'Specify center of the second end'] },
    { id: 'sl2', label: 'Slot center, start, end', prompts: ['Specify center of the circular slot', 'Specify start point', 'Specify end point'] },
    { id: 'sl3', label: 'Slot 3 points', prompts: ['Specify start point', 'Specify point on the center arc', 'Specify end point'] },
];

export class SlotTool extends Tool {
    readonly id: string;
    readonly label: string;
    private pts: Pt[] = [];
    private texts: (Typed | null)[] = []; // Typed values per point
    private sweep = 0; // Signed, follows the cursor around the center (sl2)
    private wanted: number | null = null; // Sweep typed in the box

    constructor(host: ToolHost, private readonly def: SlotDef) {
        super(host);
        this.id = def.id;
        this.label = def.label;
    }

    private get n(): number { return this.def.prompts.length; } // Points before the width
    private get widthStep(): boolean { return this.pts.length >= this.n; }
    private get sweepStep(): boolean { return this.id === 'sl2' && this.pts.length === 2; }

    get prompt(): string { return this.def.prompts[this.pts.length] ?? 'Specify width'; }
    override base(): Pt | null { return (this.sweepStep ? this.pts[0] : this.pts.at(-1)) ?? null; }

    // Center line or arc of the given points, or null when they give none.
    private path(pts: readonly Pt[], sweep: number): SlotPath | null {
        const [a, b, c] = pts;
        if (!a || !b) return null;
        if (this.id === 'sl1') return dist(a, b) > 0 ? { k: 'line', a, b } : null;
        if (this.id === 'sl2') {
            const r = dist(a, b), a0 = angleTo(a, b);
            return r > 0 && sweep !== 0 ? { k: 'arc', c: a, r, a0: sweep > 0 ? a0 : a0 + sweep, sweep: Math.abs(sweep) } : null;
        }
        const arc = c ? arcFrom3(a, b, c) : null;
        return arc ? { k: 'arc', c: arc.c, r: arc.r, a0: arc.a0, sweep: arc.sweep } : null;
    }

    // The sweep to p that goes on from the one before, so the arc follows the cursor
    // around the center, also past half a turn.
    private sweepTo(p: Pt): number {
        const [c, s] = this.pts;
        if (!c || !s || dist(c, p) === 0) return this.sweep;
        const to = angleTo(c, p) - angleTo(c, s);
        if (this.wanted !== null && Math.abs(normAngle(to - this.wanted)) < ANGLE_EQ) return this.wanted;
        const next = this.sweep + normAngle(to - this.sweep);
        return Math.abs(next) >= TAU ? next - Math.sign(next) * TAU : next;
    }

    override move(p: Pt): void {
        super.move(p);
        if (this.sweepStep) this.sweep = this.sweepTo(p);
    }

    point(p: Pt): void {
        const typed = this.host.typed?.() ?? null;
        if (!this.widthStep) {
            if (this.sweepStep) this.sweep = this.sweepTo(p);
            const pts = [...this.pts, p], last = this.pts.at(-1);
            if ((last && !this.sweepStep && dist(last, p) === 0) || (pts.length === this.n && !this.path(pts, this.sweep))) {
                this.host.message(this.label + ': the points give no slot', 'error');
                return;
            }
            this.pts = pts;
            this.texts.push(typed);
            this.wanted = null;
            this.host.setRelZero(p);
            return;
        }
        const path = this.path(this.pts, this.sweep);
        if (!path) return;
        const r = slotRadius(path, p), bad = slotError(path, r);
        if (bad) {
            this.host.message(bad, 'error');
            return;
        }
        const all = [...this.texts, typed], first = all.find((t) => t !== null);
        const text = new Map(all.flatMap((t) => [...(t?.text ?? [])]));
        const cw = this.sweep < 0;
        const ok = commitTyped(this.host, this.label, (tx, t) => {
            const s = addSlot(tx, path, r);
            if (t) this.dims(tx, t, s, path, r, cw);
            if (path.k === 'arc' || t?.text.has('angle')) return;
            // Level or upright: as the sides of a rectangle.
            const u = angleTo(path.a, path.b), off = (dir: number): number => Math.abs(Math.sin(u - dir));
            if (off(0) <= AUTO_HV_ANGLE) tx.addConstraint({ type: 'hor', l: s.sides[0] });
            else if (off(Math.PI / 2) <= AUTO_HV_ANGLE) tx.addConstraint({ type: 'ver', l: s.sides[0] });
        }, first ? { text, rel: false, off: first.off } : null);
        if (ok) this.finish();
    }

    // What was typed stays as dimensions.
    private dims(tx: Tx, t: Typed, s: Slot, path: SlotPath, r: number, cw: boolean): void {
        const width = t.text.get('width'), radius = t.text.get('radius'), sweep = t.text.get('sweep');
        if (path.k === 'line') {
            const u = angleTo(path.a, path.b), off = r + t.off, length = t.text.get('length'), angle = t.text.get('angle');
            if (length !== undefined) dim(tx, { type: 'dist', a: s.a, b: s.b }, length, [-Math.sin(u) * off, Math.cos(u) * off]);
            if (angle !== undefined) typedLine(tx, { ...t, text: new Map([['angle', angle]]) }, s.sides[0], null);
            if (width !== undefined) dim(tx, { type: 'dist', a: s.across[0], b: s.across[1] }, width, [Math.cos(u) * off, Math.sin(u) * off]);
            return;
        }
        const a1 = path.a0 + path.sweep, d = r + t.off;
        if (width !== undefined) dim(tx, { type: 'dist', a: s.across[0], b: s.across[1] }, width, [-Math.sin(a1) * d, Math.cos(a1) * d]);
        if (s.c === null) return;
        const first = cw ? s.b : s.a; // The end given first
        if (radius !== undefined) dim(tx, { type: 'dist', a: s.c, b: first }, radius, [0, t.off]);
        if (sweep === undefined) return;
        // The angle needs two lines: construction lines from the center to the ends.
        const c = s.c, [l1, l2] = [s.a, s.b].map((p) => tx.addEntity({ type: 'polyline', v: [c, p], segs: [{ k: 'line' }], closed: false, construction: true }));
        const seg = (id: number | undefined): number => {
            const e = tx.drawing.entity(id ?? 0);
            return e?.type === 'polyline' ? e.segs[0]?.id ?? 0 : 0;
        };
        const m = path.a0 + path.sweep / 2;
        dim(tx, { type: 'ang', l1: seg(l1), l2: seg(l2), sgn: 1 }, sweep, [Math.cos(m) * path.r / 2, Math.sin(m) * path.r / 2]);
    }

    override escape(): boolean {
        if (this.pts.length === 0) return false;
        this.pts.pop();
        this.texts.pop();
        this.wanted = null;
        if (this.pts.length <= 2) this.sweep = 0;
        return true;
    }

    override finish(): void {
        this.pts = [];
        this.texts = [];
        this.sweep = 0;
        this.wanted = null;
    }

    override inputs(cursor: Pt, rel: boolean): InputField[] {
        const a = this.pts[0];
        if (!a) return [];
        if (this.widthStep) {
            const path = this.path(this.pts, this.sweep);
            return path ? [{ key: 'width', label: 'Width', kind: 'length', value: 2 * slotRadius(path, cursor) }] : [];
        }
        if (this.id === 'sl1') return lineInputs(a, cursor, null, rel);
        if (this.id !== 'sl2') return [];
        return this.sweepStep ? [{ key: 'sweep', label: 'Sweep', kind: 'angle', value: Math.abs(this.sweep) }]
            : [{ key: 'radius', label: 'Radius', kind: 'length', value: dist(a, cursor) }];
    }

    override inputPoint(locked: Locked, cursor: Pt, rel: boolean): Pt {
        const [a, b] = this.pts;
        if (!a) return cursor;
        if (this.widthStep) {
            const w = locked.get('width'), path = this.path(this.pts, this.sweep);
            return w !== undefined && path ? slotSide(path, w / 2) : cursor;
        }
        if (this.id === 'sl1') return linePoint(a, locked, cursor, null, rel);
        const r = locked.get('radius'), sweep = locked.get('sweep');
        if (r !== undefined) return polar(a, r, dist(a, cursor) > 0 ? angleTo(a, cursor) : 0);
        if (sweep === undefined || !b) return cursor;
        // The cursor tells the side it turns to.
        const a0 = angleTo(a, b), left = normAngle(angleTo(a, cursor) - a0) >= 0;
        this.wanted = left ? Math.abs(sweep) : -Math.abs(sweep);
        return polar(a, dist(a, b), a0 + this.wanted);
    }

    override preview(): Shape[] {
        const p = this.cursor, a = this.pts[0];
        if (!p || !a) return [];
        if (this.widthStep) {
            const path = this.path(this.pts, this.sweep), r = path ? slotRadius(path, p) : 0;
            return path && !slotError(path, r) ? [{ k: 'path', closed: true, parts: slotParts(path, r) }] : [];
        }
        return [];
    }

    // The center line or arc.
    override dashed(): Shape[] {
        const p = this.cursor, [a, b] = this.pts;
        if (!a || !p) return [];
        const path = this.path(this.widthStep ? this.pts : [...this.pts, p], this.sweep);
        if (path?.k === 'arc' && (this.id !== 'sl2' || b)) return [path];
        return [{ k: 'seg', a, b: path?.k === 'line' ? path.b : b && this.sweepStep ? b : p }];
    }

    override readout(): string[] {
        const p = this.cursor;
        if (!p || !this.widthStep) return [];
        const path = this.path(this.pts, this.sweep);
        return path ? ['Width: ' + this.host.formatLength(2 * slotRadius(path, p))] : [];
    }
}
