// Measure (Phase 16, owner 2026-12-15): one tool in place of the twelve Info tools. It
// picks as Smart dimension does: one object gives its sizes, a second object or point gives
// the distance (two lines that are not parallel: the angle). The result stands at the
// cursor and on the message line; nothing is added to the drawing. Esc ends it.

import { connectedIds } from '../core/connect';
import { entityShape, P } from '../core/entities';
import { angleTo, dist, mid, normAngle, projectOnLine, type Shape } from '../core/geom';
import { shapeDistance } from '../core/measure';
import { entityName, lower, pointName } from '../core/names';
import { outlineArea, totalLength } from '../core/outline';
import { LLDIST_PARALLEL_ANGLE } from '../core/tolerance';
import { isAxis, type Id, type Pt } from '../core/types';
import { PickTool, type Pick, type PickFlow } from '../tools/pick';
import type { Editor } from './editor';
import { entityReadout } from './readout';

const FLOW: PickFlow = {
    repeat: true,
    step: (k) => (k.length === 0 ? { prompt: 'Click an object or a point', wants: ['point', 'on'], axes: 'both' }
        : k.length === 1 ? { prompt: 'Click another object or point for the distance or angle (Esc: start again)', wants: ['point', 'on'],
            axes: 'both', optional: true } : null),
    done: () => true,
};

interface Result {
    lines: string[];
    mark: Shape | null; // Between the nearest points
    tag?: string; // The distance, at the mark
}

export class MeasureTool extends PickTool {
    private last: (Result & { over: Id }) | null = null; // Stays until the cursor is on something else

    constructor(private readonly ed: Editor) {
        super(ed, 'measure', 'Measure', FLOW);
    }

    private at(k: Pick): Pt { return k.kind === 'point' ? P(this.ed.drawing, k.id) : k.at; }

    private shape(k: Pick): Shape | null {
        if (k.kind === 'point') return { k: 'point', p: this.at(k) };
        const e = this.ed.drawing.geo(k.id);
        return e ? entityShape(this.ed.drawing, e) : null;
    }

    private name(k: Pick): string { return k.kind === 'point' ? pointName(this.ed.drawing, k.id) : entityName(this.ed.drawing, k.id); }

    // Sizes of one object; of the whole outline too when it is a piece of one.
    one(k: Pick): Result {
        const ed = this.ed, d = ed.drawing;
        if (k.kind === 'point') {
            const p = this.at(k);
            return { lines: [cap(this.name(k)), 'X: ' + ed.formatLength(p.x), 'Y: ' + ed.formatLength(p.y)], mark: null };
        }
        const e = d.geo(k.id);
        if (!e || isAxis(k.id)) return { lines: [this.name(k)], mark: null };
        const owner = d.ownerOf(k.id), s = entityShape(d, e);
        const lines = [this.name(k), ...entityReadout(d, e, d.settings.precision).filter((l) => l !== this.name(k))];
        if (s.k === 'arc') lines.push('Sector area: ' + ed.formatArea(s.r * s.r * s.sweep / 2));
        const pl = d.entity(owner);
        const whole = pl?.type === 'polyline' && (pl.closed || pl.segs.length > 1) && k.id !== owner ? [owner]
            : connectedIds(d, [owner], (id) => ed.isSelectable(id));
        const all = [...whole], area = all.length > 1 || all[0] !== k.id ? outlineArea(d, all) : null;
        if (area !== null) lines.push('Outline length: ' + ed.formatLength(totalLength(d, all) ?? 0), 'Outline area: ' + ed.formatArea(area));
        else if (pl?.type === 'polyline' && pl.segs.length > 1 && k.id !== owner) {
            lines.push('Polyline length: ' + ed.formatLength(totalLength(d, [owner]) ?? 0));
        }
        return { lines, mark: null };
    }

    two(k1: Pick, k2: Pick): Result | null {
        const ed = this.ed, s1 = this.shape(k1), s2 = this.shape(k2);
        if (!s1 || !s2) return null;
        const head = cap(this.name(k1)) + ' - ' + lower(this.name(k2));
        let r = shapeDistance(s1, s2);
        if (s1.k === 'seg' && s2.k === 'seg') {
            let a = Math.abs(normAngle(angleTo(s2.a, s2.b) - angleTo(s1.a, s1.b)));
            if (a > Math.PI / 2) a = Math.PI - a;
            if (a > LLDIST_PARALLEL_ANGLE) {
                return { lines: [head, 'Angle: ' + ed.formatAngle(a), 'Other angle: ' + ed.formatAngle(Math.PI - a)], mark: null };
            }
            // Parallel lines: across, also when they do not stand opposite each other.
            const foot = projectOnLine(k2.at, s1.a, s1.b).p, b = projectOnLine(foot, s2.a, s2.b).p;
            r = { d: dist(foot, b), a: foot, b };
        }
        const lines = [head, 'Distance: ' + ed.formatLength(r.d)];
        if (r.d > 0) {
            lines.push('dX: ' + ed.formatLength(r.b.x - r.a.x), 'dY: ' + ed.formatLength(r.b.y - r.a.y));
            const a = normAngle(angleTo(r.a, r.b));
            if (k1.kind === 'point' && k2.kind === 'point') lines.push('Angle: ' + ed.formatAngle(a < 0 ? a + 2 * Math.PI : a));
        } else lines.push('They touch or cross');
        return { lines, mark: { k: 'seg', a: r.a, b: r.b }, tag: ed.formatLength(r.d) };
    }

    // A click: the first object is measured at once, the second with the first. A click on
    // nothing starts again.
    override pick(world: Pt): void {
        const first = this.picked[0];
        this.hover(world);
        const k = this.hoverPick;
        if (!k) {
            if (first) super.escape();
            this.last = null;
            return;
        }
        if (first && first.kind === k.kind && first.id === k.id) return;
        const r = first ? this.two(first, k) : this.one(k);
        super.pick(world);
        if (!r) return;
        this.last = { ...r, over: k.id };
        this.ed.message('Measure: ' + r.lines.join(', '));
    }

    private shown(): Result | null {
        const first = this.picked[0], h = this.hoverPick;
        if (first) return h && (h.id !== first.id || h.kind !== first.kind) ? this.two(first, h) : this.one(first);
        if (this.last && (!h || h.id === this.last.over)) return this.last;
        return h ? this.one(h) : null;
    }

    override readout(): string[] { return this.shown()?.lines ?? []; }
    override dashed(): Shape[] {
        const m = this.shown()?.mark;
        return m ? [m] : [];
    }
    // The distance at the middle of the dashed line (owner 2026-12-17, Phase 19).
    override tags(): { p: Pt; text: string }[] {
        const s = this.shown();
        return s?.mark?.k === 'seg' && s.tag !== undefined ? [{ p: mid(s.mark.a, s.mark.b), text: s.tag }] : [];
    }
    override escape(): boolean {
        const had = super.escape() || this.last !== null;
        this.last = null;
        return had;
    }
    override finish(): void {
        super.finish();
        this.last = null;
    }
}

const cap = (s: string): string => s.charAt(0).toUpperCase() + s.slice(1);
