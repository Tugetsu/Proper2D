// Dragging in select mode (SPEC 7.3): a node of a selected entity, the selected
// entities as a whole, the edge of a selected circle (radius), or a dimension label.
// Geometry follows the cursor through temporary solver constraints, so the other
// constraints stay satisfied. While dragging, preview transactions without the commit
// hook update the drawing; at the end they are undone and one "Drag" transaction with
// the final positions is committed (validated by the hook like any other change).

import { isDim } from '../core/constraints';
import type { Drawing } from '../core/drawing';
import { P } from '../core/entities';
import { entityPointIds, type Id, type Pt } from '../core/types';
import { fixedPoints, sizePatch, type Component, type DragTarget } from '../solver/system';
import type { SolveState } from './solveState';

export type DragKind =
    | { kind: 'node'; point: Id }
    | { kind: 'entities'; points: Id[] } // Translate these points together
    | { kind: 'radius'; e: Id }
    | { kind: 'label'; c: Id };

interface Base {
    start: Pt; // World cursor at the start
    pts: Map<Id, Pt>; // Start positions of the dragged points
    label: [number, number] | null;
}

export class Drag {
    private previews = 0;
    private readonly base: Base;
    private comps: Component[] = [];
    moved = false;

    constructor(private readonly d: Drawing, private readonly solve: SolveState, readonly what: DragKind, start: Pt) {
        const pts = new Map<Id, Pt>();
        // An arc's radius drag moves its end points radially (the radius follows them).
        const arc = what.kind === 'radius' ? d.entity(what.e) : undefined;
        const ids = what.kind === 'node' ? [what.point] : what.kind === 'entities' ? what.points
            : arc?.type === 'arc' ? [arc.s, arc.e] : [];
        for (const id of ids) {
            const p = P(d, id);
            pts.set(id, { x: p.x, y: p.y });
        }
        const c = what.kind === 'label' ? d.constraint(what.c) : undefined;
        this.base = { start: { ...start }, pts, label: c && isDim(c) ? [c.label[0], c.label[1]] : null };
        const a = solve.analysis;
        if (a && what.kind !== 'label') {
            const want = new Set<Id>(ids);
            const ents = new Set<Id>(what.kind === 'radius' ? [what.e] : []);
            this.comps = a.components.map((x) => x.comp).filter((comp) => comp.active &&
                (comp.points.some((p) => want.has(p)) || comp.entities.some((e) => ents.has(e))));
        }
    }

    // Targets for the cursor at `w` (world).
    private targets(w: Pt): DragTarget[] {
        const dx = w.x - this.base.start.x, dy = w.y - this.base.start.y;
        const out: DragTarget[] = [];
        if (this.what.kind === 'radius') {
            const e = this.d.entity(this.what.e);
            if (e?.type === 'circle') {
                const c = P(this.d, e.c);
                out.push({ kind: 'radius', e: e.id, r: Math.max(Math.hypot(w.x - c.x, w.y - c.y), 1e-3) });
            } else if (e?.type === 'arc') {
                const c = P(this.d, e.c);
                const r = Math.max(Math.hypot(w.x - c.x, w.y - c.y), 1e-3);
                for (const [id, p] of this.base.pts) {
                    const a = Math.atan2(p.y - c.y, p.x - c.x);
                    out.push({ kind: 'point', id, x: c.x + r * Math.cos(a), y: c.y + r * Math.sin(a) });
                }
            }
            return out;
        }
        for (const [id, p] of this.base.pts) out.push({ kind: 'point', id, x: p.x + dx, y: p.y + dy });
        return out;
    }

    // Move to the cursor. Returns false when the solver finds no position (the last good
    // one stays).
    move(w: Pt): boolean {
        this.moved = true;
        if (this.what.kind === 'label') {
            const b = this.base.label;
            if (!b) return false;
            const lab: [number, number] = [b[0] + w.x - this.base.start.x, b[1] + w.y - this.base.start.y];
            const id = this.what.c;
            this.preview((tx) => { tx.updateConstraint(id, { label: lab }); });
            return true;
        }
        const r = this.solveTo(this.targets(w));
        if (!r) return false;
        this.preview((tx) => {
            for (const [id, p] of r.points) tx.movePoint(id, p.x, p.y);
            for (const [id, v] of r.radii) {
                const e = this.d.entity(id);
                const patch = e ? sizePatch(e, v) : null;
                if (patch) tx.updateEntity(id, patch);
            }
        });
        return true;
    }

    // Positions for the targets: solved for constrained components, direct otherwise.
    private solveTo(targets: DragTarget[]): { points: Map<Id, Pt>; radii: Map<Id, number> } | null {
        const fixed = fixedPoints(this.d);
        const live = targets.filter((t) => t.kind !== 'point' || !fixed.has(t.id));
        const inComp = (t: DragTarget): boolean => this.comps.some((c) => (t.kind === 'point' ? c.points.includes(t.id)
            : c.entities.includes(t.e)));
        const points = new Map<Id, Pt>();
        const radii = new Map<Id, number>();
        const solver = this.solve.solver;
        const solved = live.filter(inComp);
        if (solved.length > 0) {
            if (!solver) return null;
            const r = solver.solveDrag(this.d, this.solve.params(this.d).values, this.comps, solved);
            if (!r) return null;
            for (const [k, v] of r.points) points.set(k, v);
            for (const [k, v] of r.radii) radii.set(k, v);
        }
        for (const t of live) {
            if (inComp(t)) continue;
            if (t.kind === 'point') points.set(t.id, { x: t.x, y: t.y });
            else radii.set(t.e, t.r);
        }
        return { points, radii };
    }

    // At most one preview entry is on the undo stack (the solve above already started
    // from the previous preview's positions).
    private preview(fn: Parameters<Drawing['transact']>[1]): void {
        this.rollback();
        const rev = this.d.revision;
        this.d.transact('Drag', fn, { hook: false });
        // A preview without real changes leaves no history entry: nothing to undo.
        if (this.d.revision !== rev) this.previews++;
    }

    private rollback(): void {
        for (; this.previews > 0; this.previews--) this.d.undo();
    }

    // Finish: undo the previews and commit the end state as one change. Throws (with the
    // drawing back at the start) when the commit is refused.
    finish(): void {
        if (this.previews === 0) return;
        const pts = new Map<Id, Pt>();
        const rad = new Map<Id, number>();
        let label: [number, number] | null = null;
        const what = this.what;
        if (what.kind === 'label') {
            const c = this.d.constraint(what.c);
            if (c && isDim(c)) label = [c.label[0], c.label[1]];
        } else {
            for (const comp of this.comps) {
                for (const id of comp.points) {
                    const p = P(this.d, id);
                    pts.set(id, { x: p.x, y: p.y });
                }
                for (const id of comp.entities) {
                    const e = this.d.entity(id);
                    if (e?.type === 'circle') rad.set(id, e.r);
                }
            }
            for (const id of this.base.pts.keys()) {
                const p = P(this.d, id);
                pts.set(id, { x: p.x, y: p.y });
            }
            if (what.kind === 'radius') {
                const e = this.d.entity(what.e);
                if (e?.type === 'circle') rad.set(e.id, e.r);
            }
        }
        this.rollback();
        if (what.kind === 'label') {
            const id = what.c;
            if (label) this.d.transact('Move label', (tx) => { tx.updateConstraint(id, { label }); }, { hook: false });
            return;
        }
        this.d.transact('Drag', (tx) => {
            for (const [id, p] of pts) {
                const now = P(this.d, id);
                if (now.x !== p.x || now.y !== p.y) tx.movePoint(id, p.x, p.y);
            }
            for (const [id, r] of rad) {
                const e = this.d.entity(id);
                if (e?.type === 'circle' && e.r !== r) tx.updateEntity(id, { r });
            }
        });
    }

    cancel(): void { this.rollback(); }
}

// Points of the entities (each once).
export function pointsOf(d: Drawing, ids: Iterable<Id>): Id[] {
    const out = new Set<Id>();
    for (const id of ids) {
        const e = d.entity(id);
        if (e) for (const p of entityPointIds(e)) out.add(p);
    }
    return [...out];
}
