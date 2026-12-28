// Transforms of the selection (SPEC 6) for the editor: one entry point that asks the
// questions of the constraint policy (scale dimension values, drop orientation
// constraints, drop linking constraints) and commits; plus groups (Ctrl+G / Ctrl+Shift+G),
// nudge, flip, quarter turns, align and distribute. Copies (Move/Copy, arrays) carry the
// constraints among the copied entities.

import { CONSTRAINT_LABEL } from '../core/constraints';
import { duplicateEntities } from '../core/duplicate';
import type { Drawing, Tx } from '../core/drawing';
import { closedInfo, innerGroupOf } from '../core/closedGroups';
import { entityBox } from '../core/entities';
import type { Box } from '../core/geom';
import {
    applyTransform, aroundFixed, compose, hasFixed, IDENTITY, mirror, orientToWorld, planQuestions, planTransform, rotate, translate, type Affine,
    type PlanOptions, type TransformChoices, type TransformPlan,
} from '../core/transform';
import type { Id, Pt } from '../core/types';
import { ask } from '../ui/dialog';
import { SolveRejected } from './solveState';

// What the transformer needs from the editor.
export interface TransformHost {
    readonly drawing: Drawing;
    selection: Set<Id>;
    editGroup: Id | null;
    nudgeStep: number;
    alignToLast: boolean;
    message(text: string, level?: 'info' | 'warn' | 'error'): void;
    changed(): void;
    unitOf(id: Id): Id;
    // Move points together as a drag does (connected objects follow, sizes stay). Null when
    // the drawing has no solver; else what is left to tell the user ('' = done).
    moveTogether(points: Id[], dx: number, dy: number, label: string): boolean | null;
}

const isTranslation = (m: Readonly<Affine>): boolean => m.a === 1 && m.b === 0 && m.c === 0 && m.d === 1;

export type AlignMode = 'left' | 'hcenter' | 'right' | 'top' | 'vcenter' | 'bottom';

export const ALIGN_LABEL: Readonly<Record<AlignMode, string>> = {
    left: 'Align left', hcenter: 'Align horizontal centers', right: 'Align right', top: 'Align top',
    vcenter: 'Align vertical centers', bottom: 'Align bottom',
};

export class Transformer {
    // Last transform's outcome, for tests: 'done', 'cancelled' or the error text.
    last = '';

    constructor(private readonly h: TransformHost) {}

    private get d(): Drawing { return this.h.drawing; }

    // ---- selection units ----

    // Selected top-level objects (entities or groups) in selection order, each once.
    units(): Id[] {
        const out: Id[] = [];
        for (const id of this.h.selection) {
            const u = this.h.unitOf(id);
            const i = out.indexOf(u);
            if (i >= 0) out.splice(i, 1);
            out.push(u); // Last selected comes last
        }
        return out;
    }

    unitEntities(u: Id): Id[] { return this.d.group(u) ? this.d.groupEntities(u) : this.d.entity(u) ? [u] : []; }

    box(ids: Iterable<Id>): Box | null {
        let b: Box | null = null;
        for (const id of ids) {
            const e = this.d.entity(id);
            if (!e) continue;
            const eb = entityBox(this.d, e);
            b = b ? { minX: Math.min(b.minX, eb.minX), minY: Math.min(b.minY, eb.minY), maxX: Math.max(b.maxX, eb.maxX),
                maxY: Math.max(b.maxY, eb.maxY) } : eb;
        }
        return b;
    }

    selectionBox(): Box | null { return this.box(this.h.selection); }

    selectionCenter(): Pt | null {
        const b = this.selectionBox();
        return b ? { x: (b.minX + b.maxX) / 2, y: (b.minY + b.maxY) / 2 } : null;
    }

    private needSelection(): Id[] | null {
        const ids = [...this.h.selection].filter((id) => this.d.entity(id));
        if (ids.length === 0) {
            this.h.message('Nothing selected', 'error');
            this.last = 'Nothing selected';
            return null;
        }
        return ids;
    }

    // ---- transform with the SPEC 6 questions ----

    private async choices(plan: TransformPlan): Promise<TransformChoices | null> {
        if (plan.refused) return this.refuse(plan.refused);
        if (plan.exprDims.length) {
            return this.refuse('Scaling would change dimension' + (plan.exprDims.length > 1 ? 's ' : ' ')
                + plan.exprDims.map((id) => this.name(id)).join(', ') + ', which use an expression; change the expression instead');
        }
        const q = planQuestions(plan);
        const ch: TransformChoices = { scaleDims: false, drop: false, dropLinking: false };
        if (q.scaleDims) {
            const r = await ask({ title: 'Scale dimensions', text: 'Scaling changes ' + q.scaleDims + ' driving dimension'
                + (q.scaleDims > 1 ? 's' : '') + '. Their values are multiplied by the scale factor (areas by the change of area).',
            buttons: [{ id: 'ok', label: 'Scale and update ' + q.scaleDims + ' dimension value' + (q.scaleDims > 1 ? 's' : '') },
                { id: 'cancel', label: 'Cancel' }], cancel: 'cancel' });
            if (r.button !== 'ok') return this.cancelled();
            ch.scaleDims = true;
        }
        if (q.drop) {
            const orient = plan.dropOrient.length;
            const what = orient && !plan.dropOther.length && !plan.removed.length ? 'orientation constraint' : 'constraint';
            const off = [...plan.dropOrient, ...plan.dropOther];
            const removed = plan.removed.length ? ' ' + plan.removed.length + ' of them ('
                + plan.removed.map((id) => this.name(id)).join(', ') + ') no longer fit the circles and arcs that become '
                + 'ellipses and are deleted.' : '';
            const r = await ask({ title: 'Constraints', text: q.drop + ' ' + what + (q.drop > 1 ? 's' : '')
                + ' cannot follow this transform (' + [...off, ...plan.removed].map((id) => this.name(id)).join(', ')
                + ').' + (off.length ? ' Disabled ones stay in the Constraints panel, where you can enable or delete them.' : '')
                + removed + ' "Keep circles round" in the transform bar keeps circles round when stretching.',
            buttons: [{ id: 'ok', label: 'Drop ' + q.drop + ' ' + what + (q.drop > 1 ? 's' : '') },
                { id: 'cancel', label: 'Cancel' }], cancel: 'cancel' });
            if (r.button !== 'ok') return this.cancelled();
            ch.drop = true;
        }
        return ch;
    }

    private refuse(msg: string): null {
        this.h.message(msg, 'error');
        this.last = msg;
        return null;
    }

    private cancelled(): null {
        this.last = 'cancelled';
        return null;
    }

    private name(id: Id): string {
        const c = this.d.constraint(id);
        return c ? CONSTRAINT_LABEL[c.type] + ' ' + id : String(id);
    }

    // Transform entities (moved in place, or `copies` transformed copies: copy i gets the
    // transform applied i times). Resolves true when the drawing changed.
    async transform(ids: Id[], m: Affine, label: string, copies = 0, opts: PlanOptions = {}): Promise<boolean> {
        if (copies > 0) {
            const list: Affine[] = [];
            let mi: Affine = IDENTITY;
            for (let i = 0; i < copies; i++) list.push(mi = compose(m, mi));
            return this.copiesWith(ids, list, label);
        }
        let held: Id | null = null;
        if (!isTranslation(m)) {
            const f = aroundFixed(this.d, ids, m);
            if ('why' in f) return !!this.refuse(f.why);
            m = f.m;
            held = f.held;
        }
        const plan = planTransform(this.d, ids, m, opts);
        if (isTranslation(m) && !plan.refused) { // Every way of moving works as a drag (owner 2026-12-15)
            const ok = this.h.moveTogether(plan.points, m.e, m.f, label);
            if (ok !== null) {
                this.last = ok ? 'done' : 'failed';
                return ok;
            }
        }
        const ch = await this.choices(plan);
        if (!ch) return false;
        const commit = (c: TransformChoices): Id[] => this.d.transact(label, (tx) => applyTransform(tx, m, plan, c),
            { pin: plan.points, keepSizes: plan.similarity && Math.abs(plan.k - 1) < 1e-9 });
        let off: Id[];
        try {
            off = commit(ch);
        } catch (e) {
            if (!(e instanceof SolveRejected) || plan.linking.length === 0) return this.failed(e);
            const n = plan.linking.length;
            const r = await ask({ title: 'Connected geometry', text: 'The geometry connected to the selection cannot follow ('
                + (e.message.replace(/^Change refused: /, '')) + '). ' + n + ' linking constraint' + (n > 1 ? 's' : '')
                + ' (' + plan.linking.map((id) => this.name(id)).join(', ') + ') can be disabled instead.',
            buttons: [{ id: 'ok', label: 'Drop ' + n + ' linking constraint' + (n > 1 ? 's' : '') },
                { id: 'cancel', label: 'Cancel' }], cancel: 'cancel' });
            if (r.button !== 'ok') return !!this.cancelled();
            try {
                off = commit({ ...ch, dropLinking: true });
            } catch (e2) {
                return this.failed(e2);
            }
        }
        if (off.length) {
            this.h.message('Disabled ' + off.map((id) => this.name(id)).join(', ')
                + ' (enable or delete in the Constraints panel)', 'warn');
        } else if (held !== null) this.h.message(label + ': ' + this.name(held) + ' keeps its place');
        this.last = 'done';
        this.h.changed();
        return true;
    }

    // One copy of the entities per transform in `list` (Move/Copy, mirror keeping the
    // original, arrays). The questions are asked once, for the copy that needs most.
    async copiesWith(ids: Id[], list: Affine[], label: string): Promise<boolean> {
        if (list.length === 0) return false;
        const plans = list.map((m) => planTransform(this.d, ids, m));
        const worst = plans.reduce((a, b) => {
            const qa = planQuestions(a), qb = planQuestions(b);
            return qb.drop + qb.scaleDims + (b.refused ? 1e6 : 0) + b.exprDims.length * 1e3
                > qa.drop + qa.scaleDims + (a.refused ? 1e6 : 0) + a.exprDims.length * 1e3 ? b : a;
        });
        const ch = await this.choices(worst);
        if (!ch) return false;
        const copies = list.length;
        const made: Id[] = [];
        try {
            this.d.transact(label, (tx) => {
                for (const mi of list) {
                    const dup = duplicateEntities(tx, ids);
                    const newIds = [...dup.entities.values()];
                    const pl = planTransform(tx.drawing, newIds, mi);
                    applyTransform(tx, mi, pl, { scaleDims: true, drop: true, dropLinking: false });
                    made.push(...newIds);
                }
            });
        } catch (e) {
            return this.failed(e);
        }
        this.h.selection = new Set(made);
        this.h.message(label + ': ' + copies + ' cop' + (copies > 1 ? 'ies' : 'y'));
        this.last = 'done';
        this.h.changed();
        return true;
    }

    private failed(e: unknown): false {
        const msg = e instanceof Error ? e.message : String(e);
        this.h.message(msg, 'error');
        this.last = msg;
        this.h.changed();
        return false;
    }

    // Transform the selection (no copies).
    async selection(m: Affine, label: string): Promise<boolean> {
        const ids = this.needSelection();
        return ids ? this.transform(ids, m, label) : false;
    }

    // ---- quick modify ----

    nudge(dx: number, dy: number, big: boolean): Promise<boolean> {
        const f = this.h.nudgeStep * (big ? 10 : 1);
        return this.selection(translate(dx * f, dy * f), 'Nudge');
    }

    // Quarter turn about the selection center: +1 CCW (F5), -1 CW (F6).
    quarter(dir: 1 | -1): Promise<boolean> {
        const c = this.selectionCenter();
        if (!c) return this.selection(IDENTITY, 'Rotate');
        return this.selection(rotate(dir * Math.PI / 2, c), dir > 0 ? 'Rotate 90' : 'Rotate -90');
    }

    // Flip about the selection center: horizontal mirrors left-right (FH), vertical top-bottom (FV).
    flip(horizontal: boolean): Promise<boolean> {
        const c = this.selectionCenter();
        if (!c) return this.selection(IDENTITY, 'Flip');
        const m = horizontal ? mirror(c, { x: c.x, y: c.y + 1 }) : mirror(c, { x: c.x + 1, y: c.y });
        return this.selection(m, horizontal ? 'Flip horizontal' : 'Flip vertical');
    }

    // ---- align and distribute (SPEC 6) ----

    // Several units moved by their own offsets in one change.
    private async moveUnits(moves: { ids: Id[]; dx: number; dy: number }[], label: string): Promise<boolean> {
        const wanted = moves.filter((mv) => Math.abs(mv.dx) > 1e-12 || Math.abs(mv.dy) > 1e-12);
        const live = wanted.filter((mv) => !hasFixed(this.d, mv.ids)); // Fixed objects stay
        const stay = wanted.length - live.length;
        if (stay) this.h.message(label + ': ' + stay + ' fixed object' + (stay > 1 ? 's stay' : ' stays') + ' in place', 'warn');
        if (live.length === 0) {
            if (!stay) this.h.message(label + ': already in place');
            this.last = 'done';
            return false;
        }
        const plans = live.map((mv) => ({ m: translate(mv.dx, mv.dy), plan: planTransform(this.d, mv.ids, translate(mv.dx, mv.dy)) }));
        const pins = plans.flatMap((p) => p.plan.points);
        const run = (dropLinking: boolean): void => {
            this.d.transact(label, (tx) => {
                for (const p of plans) applyTransform(tx, p.m, p.plan, { scaleDims: false, drop: false, dropLinking });
            }, { pin: pins, keepSizes: true });
        };
        try {
            run(false);
        } catch (e) {
            if (!(e instanceof SolveRejected)) return this.failed(e);
            const links = [...new Set(plans.flatMap((p) => p.plan.linking))];
            const r = await ask({ title: 'Connected geometry', text: 'The constraints between the moved objects or to other '
                + 'geometry cannot follow. ' + links.length + ' linking constraint(s) can be disabled instead.',
            buttons: [{ id: 'ok', label: 'Drop ' + links.length + ' linking constraint' + (links.length > 1 ? 's' : '') },
                { id: 'cancel', label: 'Cancel' }], cancel: 'cancel' });
            if (r.button !== 'ok') return !!this.cancelled();
            try {
                run(true);
            } catch (e2) {
                return this.failed(e2);
            }
        }
        this.last = 'done';
        this.h.changed();
        return true;
    }

    // Align the selected objects (entities or groups) to the selection box, or to the last
    // selected object when "align to last selected" is on.
    align(mode: AlignMode): Promise<boolean> {
        const units = this.units();
        if (units.length < 2) {
            this.h.message('Select at least two objects to align', 'error');
            this.last = 'too few';
            return Promise.resolve(false);
        }
        const lastU = units.at(-1) ?? 0;
        const ref = this.h.alignToLast ? this.box(this.unitEntities(lastU)) : this.selectionBox();
        if (!ref) return Promise.resolve(false);
        const moves = units.filter((u) => !(this.h.alignToLast && u === lastU)).map((u) => {
            const ids = this.unitEntities(u);
            const b = this.box(ids) ?? ref;
            let dx = 0, dy = 0;
            switch (mode) {
                case 'left': dx = ref.minX - b.minX; break;
                case 'right': dx = ref.maxX - b.maxX; break;
                case 'hcenter': dx = (ref.minX + ref.maxX) / 2 - (b.minX + b.maxX) / 2; break;
                case 'top': dy = ref.maxY - b.maxY; break;
                case 'bottom': dy = ref.minY - b.minY; break;
                case 'vcenter': dy = (ref.minY + ref.maxY) / 2 - (b.minY + b.maxY) / 2; break;
            }
            return { ids, dx, dy };
        });
        return this.moveUnits(moves, ALIGN_LABEL[mode]);
    }

    // Equal gaps between the selected objects; the outermost two stay.
    distribute(horizontal: boolean): Promise<boolean> {
        const units = this.units();
        if (units.length < 3) {
            this.h.message('Select at least three objects to distribute', 'error');
            this.last = 'too few';
            return Promise.resolve(false);
        }
        const items = units.map((u) => {
            const ids = this.unitEntities(u);
            const b = this.box(ids) ?? { minX: 0, minY: 0, maxX: 0, maxY: 0 };
            return { ids, lo: horizontal ? b.minX : b.minY, size: horizontal ? b.maxX - b.minX : b.maxY - b.minY };
        }).sort((a, b) => a.lo + a.size / 2 - (b.lo + b.size / 2));
        const first = items[0], lastI = items.at(-1);
        if (!first || !lastI) return Promise.resolve(false);
        const total = items.reduce((s, it) => s + it.size, 0);
        const gap = (lastI.lo + lastI.size - first.lo - total) / (items.length - 1);
        let pos = first.lo;
        const moves = items.map((it) => {
            const d = pos - it.lo;
            pos += it.size + gap;
            return { ids: it.ids, dx: horizontal ? d : 0, dy: horizontal ? 0 : d };
        });
        return this.moveUnits(moves, horizontal ? 'Distribute horizontally' : 'Distribute vertically');
    }

    // ---- groups ----

    group(): boolean {
        const units = this.units();
        if (units.length === 0) {
            this.h.message('Nothing selected', 'error');
            return false;
        }
        if (units.length === 1 && this.d.group(units[0] ?? 0)) {
            this.h.message('The selection is already one group');
            return false;
        }
        const n = this.d.groups().length + 1;
        let name = 'Group ' + n;
        for (let i = n; this.d.groups().some((g) => g.name === name); i++) name = 'Group ' + (i + 1);
        this.d.transact('Group', (tx) => tx.addGroup(name, units));
        this.h.message('Grouped ' + units.length + ' objects as "' + name + '"');
        this.h.changed();
        return true;
    }

    // Close the selected groups (rigid, inner constraints hidden), or open them when all
    // are closed already (Phase 13). The frame of a newly closed group is the world frame.
    toggleClosed(ids: Id[] = this.units().filter((u) => this.d.group(u))): boolean {
        const groups = ids.filter((g) => this.d.group(g));
        if (groups.length === 0) {
            this.h.message('No group selected', 'error');
            return false;
        }
        const close = !groups.every((g) => this.d.group(g)?.closed);
        let off = 0;
        try {
            this.d.transact(close ? 'Close group' : 'Open group', (tx) => {
                for (const g of groups) {
                    if (!close) off += this.innerToWorld(tx, g);
                    tx.updateGroup(g, close ? { closed: true, rot: 0 } : { closed: undefined, rot: undefined });
                }
            });
        } catch (e) {
            return this.failed(e);
        }
        const names = groups.map((g) => '"' + (this.d.group(g)?.name ?? '') + '"').join(', ');
        this.h.message(close ? 'Closed ' + names + ': moves as one rigid object, inner constraints hidden'
            : 'Opened ' + names + ': inner constraints shown' + (off ? '; ' + off + ' horizontal / vertical constraint(s) '
                + 'disabled (the group is turned by an angle that is not a multiple of 90 degrees)' : ''));
        this.h.changed();
        return true;
    }

    // Opening a turned closed group: its inner horizontal / vertical constraints meant the
    // group's axes; convert them to world axes, or disable them. Returns how many were disabled.
    private innerToWorld(tx: Tx, g: Id): number {
        const rot = this.d.group(g)?.rot ?? 0;
        if (rot === 0) return 0;
        const info = closedInfo(this.d);
        let off = 0;
        for (const c of this.d.constraints()) {
            if (c.disabled || innerGroupOf(info, c) !== g) continue;
            const w = orientToWorld(c, rot);
            if (w === 'keep') continue;
            if (w === null) {
                tx.updateConstraint(c.id, { disabled: true });
                off++;
            } else {
                tx.replaceConstraint(c.id, w);
            }
        }
        return off;
    }

    ungroup(): boolean {
        const groups = this.units().filter((u) => this.d.group(u));
        if (groups.length === 0) {
            this.h.message('No group selected', 'error');
            return false;
        }
        this.d.transact('Ungroup', (tx) => { for (const g of groups) tx.removeGroup(g); });
        this.h.message('Ungrouped ' + groups.length + ' group' + (groups.length > 1 ? 's' : ''));
        this.h.changed();
        return true;
    }
}
