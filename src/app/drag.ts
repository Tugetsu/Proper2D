// Dragging in select mode (SPEC 7.3): a node of a selected entity, the selected
// entities as a whole, the edge of a selected circle (radius), or a dimension label.
// Geometry follows the cursor through temporary solver constraints, so the other
// constraints stay satisfied. While dragging, preview transactions without the commit
// hook update the drawing; at the end they are undone and one "Drag" transaction with
// the final positions is committed (validated by the hook like any other change).

import { isDim } from '../core/constraints';
import type { Drawing } from '../core/drawing';
import { ENTITY_LABEL, P } from '../core/entities';
import { entityPointIds, type Entity, type Id, type Pt } from '../core/types';
import { MOVE_EQ, STOP_EQ } from '../core/tolerance';
import { fixedPoints, sizePatch, type Component, type DragTarget, type Hold, type Still } from '../solver/system';
import type { SolveState } from './solveState';

export type DragKind =
    | { kind: 'node'; point: Id }
    | { kind: 'entities'; points: Id[] } // Translate these points together
    | { kind: 'radius'; e: Id }
    | { kind: 'label'; c: Id };

const JUMP_STEPS = 16; // Of a move the solver does not find at once
const BISECTOR_MIN = 0.1; // A bisector keeps at least this part of its length when its corner comes near its end

type Found = { points: Map<Id, Pt>; radii: Map<Id, number> } | null;

// A bisector at the start of a drag: its corner, its end, and the coordinates of the two
// lines beside it.
interface Bisector {
    corner: Id;
    end: Id;
    at: Pt;
    len: number;
}

interface Base {
    start: Pt; // World cursor at the start
    pts: Map<Id, Pt>; // Start positions of the dragged points
    label: [number, number] | null;
}

export class Drag {
    private previews = 0;
    private readonly base: Base;
    private comps: Component[] = [];
    private readonly bis: Bisector[] = [];
    private readonly beside: Still[] = []; // Ends of the lines beside the bisectors
    private best: Still[] | null = null; // Those that can stay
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
        if (what.kind === 'node') this.findBisectors(what.point);
    }

    private findBisectors(node: Id): void {
        const d = this.d, fixed = fixedPoints(d), seen = new Set<Id>([node]);
        for (const c of this.comps.flatMap((k) => k.constraints).map((id) => d.constraint(id))) {
            if (c?.type !== 'bis') continue;
            const l = d.geo(c.l), sides = [d.geo(c.l1), d.geo(c.l2)];
            if (l?.type !== 'line') continue;
            const a = P(d, l.p1), b = P(d, l.p2);
            this.bis.push({ corner: l.p1, end: l.p2, at: { x: b.x, y: b.y }, len: Math.hypot(b.x - a.x, b.y - a.y) });
            for (const p of sides.flatMap((e) => (e?.type === 'line' ? [e.p1, e.p2] : []))) {
                if (seen.has(p) || fixed.has(p)) continue;
                seen.add(p);
                const q = P(d, p);
                this.beside.push({ p, axis: 'x', v: q.x }, { p, axis: 'y', v: q.y });
            }
        }
    }

    // A node next to a bisector (owner 2026-12-23): the ends of the two lines beside it stay
    // where the other constraints let them, and the bisector turns to the new middle with its
    // end as near to its place as it gets. The end of the bisector itself slides along it.
    private solveNode(targets: DragTarget[]): Found {
        const t = targets[0];
        if (!this.beside.length || t?.kind !== 'point') return this.solveTo(targets);
        const gap = (r: Found): number => {
            const p = r?.points.get(t.id);
            return p ? Math.hypot(p.x - t.x, p.y - t.y) : Infinity;
        };
        const stays = (r: Found, still: readonly Still[]): boolean => !!r && still.every((s) =>
            Math.abs((r.points.get(s.p) ?? P(this.d, s.p))[s.axis] - s.v) <= MOVE_EQ);
        const slides = this.bis.some((b) => b.end === t.id);
        let free: Found | undefined;
        const attempt = (still: readonly Still[]): Found => {
            const r = this.solveTo(targets, undefined, still);
            if (!stays(r, still)) return null;
            if (slides || gap(r) <= MOVE_EQ) return r;
            free ??= this.solveTo(targets);
            return gap(r) <= gap(free) + MOVE_EQ ? r : null;
        };
        let kept: Still[] = this.best ?? this.beside, r = attempt(kept);
        if (!r) {
            kept = [];
            for (const s of this.beside) {
                const q = attempt([...kept, s]);
                if (!q) continue;
                kept.push(s);
                r = q;
            }
            r ??= free ?? this.solveTo(targets);
        }
        this.best ??= kept;
        return r ? this.endsBack(r, kept, t.id, stays) : null;
    }

    // Ends of the bisectors back towards where they started, along the new direction.
    private endsBack(r: NonNullable<Found>, kept: readonly Still[], node: Id, stays: (r: Found, still: readonly Still[]) => boolean): Found {
        const at = (id: Id): Pt => r.points.get(id) ?? P(this.d, id);
        const own = new Set([node, ...this.beside.map((s) => s.p)]);
        const ends = this.bis.filter((b) => !own.has(b.end)).flatMap((b): DragTarget[] => {
            const c = at(b.corner), e = at(b.end), len = Math.hypot(e.x - c.x, e.y - c.y);
            if (!(len > 0)) return [];
            const u = { x: (e.x - c.x) / len, y: (e.y - c.y) / len };
            const s = Math.max((b.at.x - c.x) * u.x + (b.at.y - c.y) * u.y, b.len * BISECTOR_MIN);
            return [{ kind: 'point', id: b.end, x: c.x + s * u.x, y: c.y + s * u.y }];
        });
        if (!ends.length) return r;
        const n = at(node), still: Still[] = [...kept, { p: node, axis: 'x', v: n.x }, { p: node, axis: 'y', v: n.y }];
        const q = this.solveTo(ends, undefined, still);
        return stays(q, still) ? q : r;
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
        this.target = { ...w };
        const r = this.what.kind === 'entities' ? this.solveMove(this.targets(w)) : this.solveNode(this.targets(w));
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

    private target: Pt | null = null;

    // Moving keeps shapes (owner 2026-12-15): the moved objects are only moved, and circles,
    // arcs and ellipses connected to them keep their size. First those stay where they are
    // and only lines follow; when that does not reach the target they move along.
    private solveMove(targets: DragTarget[]): { points: Map<Id, Pt>; radii: Map<Id, number> } | null {
        const move = new Set(this.base.pts.keys()), stay = new Set<Id>();
        for (const comp of this.comps) {
            const rigid = new Set((comp.rigid ?? []).flatMap((b) => b.points));
            for (const id of comp.entities) {
                const e = this.d.geo(id);
                if (!e || e.type === 'line' || e.type === 'point') continue;
                for (const p of entityPointIds(e)) if (!move.has(p) && !rigid.has(p)) stay.add(p);
            }
        }
        const gap = (r: { points: Map<Id, Pt> } | null): number => {
            if (!r) return Infinity;
            let g = 0;
            for (const t of targets) {
                if (t.kind !== 'point') continue;
                const p = r.points.get(t.id) ?? P(this.d, t.id);
                g = Math.max(g, Math.hypot(p.x - t.x, p.y - t.y));
            }
            return g;
        };
        const still = stay.size ? this.solveTo(targets, { move, stay }) : null;
        if (still && gap(still) <= MOVE_EQ) return still;
        const along = this.solveTo(targets, { move });
        return gap(along) < gap(still) - MOVE_EQ ? along : still;
    }

    // Positions for one jump (arrow keys, typed values): step by step when the solver does
    // not find the way at once.
    jump(w: Pt): void {
        const s = this.base.start;
        if (this.move(w) && this.left() <= MOVE_EQ) return;
        this.rollback();
        for (let i = 1; i <= JUMP_STEPS; i++) {
            if (!this.move({ x: s.x + (w.x - s.x) * i / JUMP_STEPS, y: s.y + (w.y - s.y) * i / JUMP_STEPS })) break;
        }
        this.target = { ...w };
    }

    // How far the moved objects are from where they should be.
    private left(): number {
        const [first] = this.base.pts, t = this.target;
        if (!first || !t) return 0;
        const p = P(this.d, first[0]), s = this.base.start;
        return Math.hypot(p.x - first[1].x - (t.x - s.x), p.y - first[1].y - (t.y - s.y));
    }

    // Why a move stopped before the target (null: it did not, or it slides along its
    // constraints as it should). To be asked before finish().
    stopped(): string | null {
        if (this.what.kind !== 'entities' || !this.target) return null;
        const gap = this.left(), [first] = this.base.pts;
        if (!first || gap <= STOP_EQ) return null;
        // Would it come nearer if sizes could change?
        const free = this.solveTo(this.targets(this.target));
        const q = free?.points.get(first[0]), s = this.base.start;
        if (free && q && Math.hypot(q.x - first[1].x - (this.target.x - s.x), q.y - first[1].y - (this.target.y - s.y)) < gap - STOP_EQ) {
            const what = this.resized(free);
            if (what) return 'Moved as far as it goes: going on would change the size of ' + what;
        }
        const p = P(this.d, first[0]);
        return Math.hypot(p.x - first[1].x, p.y - first[1].y) <= STOP_EQ
            ? 'The selection cannot move there: its constraints hold it' : null;
    }

    // The first object whose size or shape a free solve would change.
    private resized(r: { points: Map<Id, Pt>; radii: Map<Id, number> }): string | null {
        const at = (id: Id): Pt => r.points.get(id) ?? P(this.d, id);
        const len = (f: (id: Id) => Pt, a: Id, b: Id): number => Math.hypot(f(a).x - f(b).x, f(a).y - f(b).y);
        const now = (id: Id): Pt => P(this.d, id);
        const name = (id: Id, type: Entity['type']): string => ENTITY_LABEL[type].toLowerCase() + ' ' + this.d.ownerOf(id);
        for (const comp of this.comps) {
            for (const id of comp.entities) {
                const e = this.d.geo(id);
                if (!e) continue;
                const grew = (a: Id, b: Id): boolean => Math.abs(len(at, a, b) - len(now, a, b)) > STOP_EQ;
                if (e.type === 'circle' && Math.abs((r.radii.get(id) ?? e.r) - e.r) > STOP_EQ) return name(id, e.type);
                if (e.type === 'arc' && grew(e.c, e.s)) return name(id, e.type);
                if ((e.type === 'ellipse' || e.type === 'ellipseArc') && (grew(e.c, e.m)
                    || Math.abs((r.radii.get(id) ?? e.ratio) * len(at, e.c, e.m) - e.ratio * len(now, e.c, e.m)) > STOP_EQ)) return name(id, e.type);
                if (e.type === 'line' && this.base.pts.has(e.p1) && this.base.pts.has(e.p2)
                    && Math.hypot(at(e.p2).x - at(e.p1).x - now(e.p2).x + now(e.p1).x, at(e.p2).y - at(e.p1).y - now(e.p2).y + now(e.p1).y) > STOP_EQ) {
                    return name(id, e.type);
                }
            }
        }
        return null;
    }

    // Positions for the targets: solved for constrained components, direct otherwise.
    private solveTo(targets: DragTarget[], hold?: Hold, still?: readonly Still[]): { points: Map<Id, Pt>; radii: Map<Id, number> } | null {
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
            const r = solver.solveDrag(this.d, this.solve.params(this.d).values, this.comps, hold ? this.anchors(solved, hold) : solved, hold, still);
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

    // Points held together need one pull per component.
    private anchors(targets: DragTarget[], hold: Hold): DragTarget[] {
        const out: DragTarget[] = [];
        for (const c of this.comps) {
            const pts = new Set(c.points), mine = targets.filter((t) => t.kind === 'point' && pts.has(t.id) && hold.move.has(t.id));
            if (mine[0]) out.push(mine[0]);
        }
        return out;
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
    finish(name = 'Drag'): void {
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
        this.d.transact(name, (tx) => {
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
