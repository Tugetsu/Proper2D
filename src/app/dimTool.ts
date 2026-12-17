// Smart dimension (D; Phase 19, as in Alibre): one or two objects are picked, the dimension
// then follows the cursor, and a click puts it there. Between two points the place of the
// cursor chooses the distance: near them the shortest, above or below them the horizontal,
// beside them the vertical one. A circle or arc picked second asks which part of it is meant.
// Enter puts the dimension at its usual place.

import { edgeSpan, type CircleAt, type DimConstraint, type DimDir, type NewConstraint } from '../core/constraints';
import { P } from '../core/entities';
import { dist, sub } from '../core/geom';
import { MIN_LENGTH } from '../core/tolerance';
import { entityPointIds, isAxis, type Entity, type Id, type Pt } from '../core/types';
import { PickTool, type Pick, type PickFlow, type PickStep } from '../tools/pick';
import { ask } from '../ui/dialog';
import type { ConstraintCommands } from './constrainCmds';
import type { Editor } from './editor';

// The parts of two circles, in Alibre's order (owner 2026-12-17).
export const CIRCLE_PARTS: readonly (readonly [CircleAt, CircleAt])[] = [['out', 'out'], ['out', 'mid'], ['mid', 'out'], ['center', 'center'],
    ['in', 'in'], ['in', 'mid'], ['mid', 'in'], ['out', 'center'], ['center', 'out'], ['out', 'in'], ['in', 'out'], ['center', 'in'],
    ['in', 'center']];
const PART_NAME: Readonly<Record<CircleAt, string>> = { out: 'Outside', in: 'Inside', center: 'Center', mid: 'Middle' };
const CENTERS = '3'; // Center - center

// Makes the dimension for a cursor place; null: at its usual place.
interface Made { label: string; at: (c: Pt | null) => NewConstraint }

const FLOW: PickFlow = { repeat: true, step: () => null, done: () => true };

// Which distance between a and b the cursor place asks for.
export function dimDir(a: Pt, b: Pt, c: Pt): DimDir {
    const beyond = (v: number, p: number, q: number): number => Math.max(Math.min(p, q) - v, v - Math.max(p, q), 0);
    const x = beyond(c.x, a.x, b.x), y = beyond(c.y, a.y, b.y);
    // Level or plumb the shortest distance is the horizontal or vertical one already.
    if ((x === 0 && y === 0) || Math.abs(a.x - b.x) < MIN_LENGTH || Math.abs(a.y - b.y) < MIN_LENGTH) return 'near';
    return y >= x ? 'hor' : 'ver';
}

export class DimTool extends PickTool {
    private made: Made | null = null; // What is picked gives this dimension
    private at: Pt | null = null;
    private asking = false;

    constructor(private readonly ed: Editor, private readonly cmds: ConstraintCommands, start: readonly Pick[] = []) {
        super(ed, 'd', 'Smart dimension', FLOW);
        this.picks = [...start];
        this.update();
    }

    private get open(): PickStep | null { // The next object, when one can still be picked
        const [a, b] = this.picks;
        if (b) return null;
        if (!a) return { prompt: 'Select a point, line, circle or arc', wants: ['point', 'lcc'], axes: 'both' };
        if (a.kind === 'point') return { prompt: 'Select a second point, a line, a circle or an arc', wants: ['point', 'lcc'], axes: 'both' };
        if (isAxis(a.id)) return { prompt: 'Select the line, point, circle or arc to measure from the axis', wants: ['point', 'lcc'], axes: 'origin' };
        return { prompt: a.type === 'line'
            ? 'Click an empty place for the length (above or below: horizontal, beside: vertical), or select a second object'
            : 'Click an empty place for the ' + (a.type === 'arc' ? 'radius' : 'diameter') + ', or select a second object', wants: ['point', 'lcc'], axes: 'both' };
    }
    override get prompt(): string { return this.open?.prompt ?? 'Click where the dimension goes'; }

    // Not the picked object again, nor its own points: a click near a line gives its length.
    protected override find(world: Pt, st: PickStep): Pick | null {
        const skip = new Set(this.picks.flatMap((p) => {
            const e = p.kind === 'entity' && !isAxis(p.id) ? this.ed.drawing.geo(p.id) : undefined;
            return e ? [p.id, ...entityPointIds(e)] : [p.id];
        }));
        return this.ed.pickAt(world, st.wants, st.axes, skip);
    }

    override hover(world: Pt): void {
        this.at = world;
        const st = this.open;
        this.hoverPick = st && !this.asking ? this.find(world, st) : null;
    }

    override pick(world: Pt): void {
        if (this.asking) return;
        this.hover(world);
        const k = this.hoverPick;
        if (k) {
            this.picks.push(k);
            this.hoverPick = null;
            this.update();
        } else if (this.made) this.place(world);
        else this.host.message('Select a point, line, circle or arc', 'error');
    }

    // The dimension of what is picked; asks for the part of a circle picked with another object.
    private update(): void {
        this.made = null;
        const [a, b] = this.picks, d = this.ed.drawing;
        if (!a) return;
        const geo = (p: Pick): Readonly<Entity> | undefined => (p.kind === 'entity' ? d.geo(p.id) : undefined);
        const ea = geo(a), eb = b ? geo(b) : undefined;
        if (!b) {
            if (ea?.type === 'line' && !isAxis(a.id)) this.made = { label: 'Distance', at: this.points(ea.p1, ea.p2) };
            else if (ea?.type === 'circle') this.made = { label: 'Diameter', at: this.fixed({ type: 'dia', e: ea.id }) };
            else if (ea?.type === 'arc') this.made = { label: 'Radius', at: this.fixed({ type: 'rad', e: ea.id }) };
            return;
        }
        const round = (e: Readonly<Entity> | undefined): e is Extract<Entity, { type: 'circle' | 'arc' }> => e?.type === 'circle' || e?.type === 'arc';
        if (round(ea) && round(eb)) {
            void this.choose('circles', CIRCLE_PARTS.map(([p, q]) => PART_NAME[p] + ' - ' + PART_NAME[q].toLowerCase()), CENTERS).then((i) => {
                const [at1, at2] = CIRCLE_PARTS[i] ?? ['center', 'center'];
                return at1 === 'center' && at2 === 'center' ? this.points(ea.c, eb.c) : this.edge({ type: 'ccdist', e1: ea.id, e2: eb.id, at1, at2, dir: 'near' });
            }).then((at) => { this.set('Circle-circle distance', at); }, () => { this.back(); });
            return;
        }
        const circle = round(ea) ? ea : round(eb) ? eb : null, other = round(ea) ? b : a;
        if (circle) {
            const line = other.kind === 'entity';
            void this.choose(line ? 'line' : 'point', ['Center', 'Inside (nearest edge)', 'Outside (farthest edge)'], '0').then((i) => {
                const at = i === 1 ? 'in' : 'out';
                if (line) return i === 0 ? this.fixed({ type: 'pldist', p: circle.c, l: other.id }) : this.fixed({ type: 'lcdist', l: other.id, e: circle.id, at });
                return i === 0 ? this.points(other.id, circle.c) : this.edge({ type: 'pcdist', p: other.id, e: circle.id, at, dir: 'near' });
            }).then((at) => { this.set('Distance to a circle', at); }, () => { this.back(); });
            return;
        }
        if (a.kind === 'point' && b.kind === 'point') this.made = { label: 'Distance', at: this.points(a.id, b.id) };
        else if (ea?.type === 'line' && eb?.type === 'line') {
            const { rec, label } = this.cmds.linePair(ea.id, eb.id);
            this.made = { label, at: (c) => this.labelled(rec, c) };
        } else {
            const pt = a.kind === 'point' ? a : b, ln = a.kind === 'point' ? eb : ea;
            if (ln?.type !== 'line') return;
            if (entityPointIds(ln).includes(pt.id)) {
                this.ed.message('The point is on the line itself; pick a point elsewhere', 'error');
                this.picks.pop();
                this.update();
                return;
            }
            this.made = { label: 'Point-line distance', at: this.fixed({ type: 'pldist', p: pt.id, l: ln.id }) };
        }
    }

    private async choose(picture: 'circles' | 'point' | 'line', names: readonly string[], value: string): Promise<number> {
        this.asking = true;
        const r = await ask({ title: 'Dimension to a circle', text: '', choices: { key: 'part', value, picture,
            options: names.map((label, i) => ({ id: String(i), label })) },
        buttons: [{ id: 'ok', label: 'OK' }, { id: 'cancel', label: 'Cancel' }], cancel: 'cancel' });
        this.asking = false;
        if (r.button !== 'ok') throw new Error('Cancelled');
        return Number(r.values['part'] ?? value);
    }

    private set(label: string, at: Made['at']): void {
        if (this.ed.tool !== this || this.picks.length < 2) return;
        this.made = { label, at };
        this.ed.changed();
    }

    private back(): void {
        if (this.picks.length > 1) this.picks.pop();
        this.update();
        this.ed.changed();
    }

    // ---- the dimension at a place ----

    private points(a: Id, b: Id): Made['at'] {
        return (c) => {
            const dir = c ? dimDir(P(this.ed.drawing, a), P(this.ed.drawing, b), c) : 'near';
            return this.labelled(this.cmds.pointDim(dir === 'hor' ? 'hdist' : dir === 'ver' ? 'vdist' : 'dist', a, b), c);
        };
    }
    private fixed(geo: Parameters<ConstraintCommands['dimRec']>[0]): Made['at'] {
        return (c) => this.labelled(this.cmds.dimRec(geo), c);
    }
    private edge(geo: Extract<Parameters<ConstraintCommands['dimRec']>[0], { type: 'pcdist' | 'ccdist' }>): Made['at'] {
        return (c) => {
            const rec = this.cmds.dimRec(geo);
            if (!c || this.sameCenter(rec)) return this.labelled(rec, c);
            const s = edgeSpan(this.ed.drawing, { ...rec, id: 0 } as Extract<DimConstraint, { type: 'ccdist' | 'pcdist' }>);
            return this.labelled({ ...rec, dir: dimDir(s.a, s.b, c) } as NewConstraint, c);
        };
    }

    // With its label at the cursor.
    private labelled(rec: NewConstraint, c: Pt | null): NewConstraint {
        if (!c || !('label' in rec)) return rec;
        const o = this.sameCenter(rec);
        if (!o) {
            const a = this.cmds.anchor({ ...rec, id: 0 });
            return { ...rec, label: [c.x - a.x, c.y - a.y] };
        }
        // Around one center the label gives the direction, and the anchor lies that way too.
        const v = sub(c, o), L = Math.hypot(v.x, v.y) || 1, a = sub(this.cmds.anchor({ ...rec, id: 0, label: [v.x, v.y] }), o);
        const k = Math.max(L - (a.x * v.x + a.y * v.y) / L, this.ed.view.px(4)) / L;
        return { ...rec, label: [v.x * k, v.y * k] };
    }

    // The center of two circles that share it, else null.
    private sameCenter(rec: NewConstraint): Pt | null {
        if (rec.type !== 'ccdist') return null;
        const a = this.center(rec.e1), b = this.center(rec.e2);
        return dist(a, b) < MIN_LENGTH ? a : null;
    }

    private center(e: Id): Pt {
        const g = this.ed.drawing.geo(e);
        return g?.type === 'circle' || g?.type === 'arc' ? P(this.ed.drawing, g.c) : { x: 0, y: 0 };
    }

    // What a click here would add (drawn at the cursor).
    override ghost(): DimConstraint | null {
        if (!this.made || !this.at || this.hoverPick || this.asking) return null;
        try {
            const rec = this.cmds.measured({ ...this.made.at(this.at) });
            return { ...rec, id: 0 } as DimConstraint;
        } catch {
            return null;
        }
    }

    private place(c: Pt | null): void {
        const m = this.made;
        if (!m) return;
        this.picks = [];
        this.made = null;
        this.at = null;
        this.cmds.addDim(m.label, m.at(c));
    }

    override enter(): boolean {
        if (!this.made || this.asking) return false;
        this.place(null);
        return true;
    }

    override escape(): boolean {
        const had = super.escape();
        this.update();
        return had;
    }

    override finish(): void {
        super.finish();
        this.made = null;
    }
}
