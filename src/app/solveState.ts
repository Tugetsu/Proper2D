// Constraint solving for the editor: the drawing's commit hook (solve, write back,
// reject), the current analysis (DOF, entity states) and the rejection flash. No DOM.

import { autoConstrain, AUTO_DEFAULTS, type AutoOptions } from '../core/autoconstrain';
import { closedInfo, fitSimilarity, rotAfter } from '../core/closedGroups';
import { constraintEntityRefs, constraintPointRefs, isDim } from '../core/constraints';
import type { Drawing, TransactOptions, Tx } from '../core/drawing';
import { evalParams, type ParamEval } from '../core/params';
import { FRAME_FIT_EQ, FRAME_ROT_EQ, SOLVE_WRITE_EQ } from '../core/tolerance';
import { entityPointIds, type Entity, type Id, type Param, type Pt } from '../core/types';
import { entityName } from '../core/names';
import { fixedPoints, type Analysis, type Solver } from '../solver/system';

export type EntityState = 'free' | 'full' | 'conflict' | 'redundant';

export const FLASH_MS = 1500;

// A change the solver refused; the transaction rolls back.
export class SolveRejected extends Error {
    constructor(msg: string, readonly ids: Id[]) {
        super(msg);
        this.name = 'SolveRejected';
    }
}

export class SolveState {
    solver: Solver | null = null;
    analysis: Analysis | null = null;
    auto: AutoOptions = { ...AUTO_DEFAULTS };
    flash: { ids: Set<Id>; until: number } | null = null;
    softDropped = 0; // Constraints the last soft commit dropped (conflicting or redundant)
    private states = new Map<Id, EntityState>();
    private paramsRef: readonly Readonly<Param>[] | null = null;
    private paramsEval: ParamEval = { values: new Map(), errors: new Map() };

    params(d: Drawing): ParamEval {
        if (this.paramsRef !== d.params) {
            this.paramsRef = d.params;
            this.paramsEval = evalParams(d.params);
        }
        return this.paramsEval;
    }

    // Recompute the analysis of the current state (cache hits after a commit).
    refresh(d: Drawing): void {
        if (!this.solver) {
            this.analysis = null;
            this.states.clear();
            return;
        }
        this.analysis = this.solver.analyze(d, this.params(d).values);
        this.updateStates(d);
    }

    // Per-entity DOF analysis runs in slices (Solver.freedomStep). Returns true while
    // more work remains; the UI calls it when idle and re-renders.
    work(d: Drawing, budgetMs: number, clock: () => number = () => performance.now()): boolean {
        const a = this.analysis;
        if (!a || !this.solver) return false;
        const deadline = clock() + budgetMs;
        let more = false;
        for (const { comp, result } of a.components) {
            if (!result || result.entityFree || !result.ok) continue;
            if (!this.solver.freedomStep(d, comp, this.params(d).values, result, deadline, clock)) {
                more = true;
                break;
            }
        }
        this.updateStates(d);
        return more;
    }

    // Per-entity analysis still to do.
    pending(): boolean {
        const a = this.analysis;
        if (!a || !this.solver) return false;
        return a.components.some(({ result }) => result !== null && result.ok && !result.entityFree);
    }

    // End time of the current flash (0: none).
    flashUntil(): number { return this.flash?.until ?? 0; }

    // Run all pending analysis now (tests, small drawings).
    finishWork(d: Drawing): void {
        while (this.work(d, 1000)) { /* Keep going */ }
    }

    private updateStates(d: Drawing): void {
        this.states.clear();
        const a = this.analysis;
        if (!a) return;
        for (const { comp, result } of a.components) {
            if (!result) continue;
            for (const id of comp.entities) {
                const f = result.entityFree?.get(id) ?? result.freePartial.get(id);
                if (f === 0) this.states.set(id, 'full');
            }
        }
        const mark = (cid: Id, st: EntityState): void => {
            const c = d.constraint(cid);
            if (!c) return;
            const pts = new Set(constraintPointRefs(c));
            for (const e of constraintEntityRefs(c)) this.states.set(e, st);
            if (pts.size) for (const e of d.entities()) if (entityPointIds(e).some((p) => pts.has(p))) this.states.set(e.id, st);
        };
        for (const c of a.redundant) mark(c, 'redundant');
        for (const c of a.conflicting) mark(c, 'conflict');
        // A polyline's state comes from its segments: conflict or redundant if any segment
        // is, fully constrained if all are.
        for (const e of d.entities()) {
            if (e.type !== 'polyline') continue;
            const st = e.segs.map((g) => this.states.get(g.id) ?? 'free');
            const own = st.includes('conflict') ? 'conflict' : st.includes('redundant') ? 'redundant'
                : st.every((x) => x === 'full') ? 'full' : null;
            if (own) this.states.set(e.id, own);
        }
    }

    entityState(id: Id): EntityState { return this.states.get(id) ?? 'free'; }

    setFlash(ids: Iterable<Id>, now: number): void {
        this.flash = { ids: new Set(ids), until: now + FLASH_MS };
    }

    flashing(now: number): ReadonlySet<Id> {
        if (!this.flash || now > this.flash.until) return EMPTY;
        return this.flash.ids;
    }

    // Older constraints disabled by the last commit (the editor reports them).
    disabledNow: Id[] = [];

    takeDisabled(): Id[] {
        const ids = this.disabledNow;
        this.disabledNow = [];
        return ids;
    }

    // Disable older constraints so that the fresh ones fit. First the older constraints
    // the solver names, then single older constraints sharing geometry with the fresh
    // ones (nearest first). Returns null (nothing changed) when no such choice works.
    private overrideOlder(tx: Tx, fresh: Id[], a0: Analysis, newRedundant: (x: Analysis) => Id[],
        values: () => ReadonlyMap<string, number>): { a: Analysis; disabled: Id[] } | null {
        const d = tx.drawing;
        const solver = this.solver;
        if (!solver) return null;
        // Everything this transaction added (dimensions too) is new, never "older".
        const isFresh = new Set([...fresh, ...tx.addedConstraints()]);
        const clean = (x: Analysis): boolean => x.ok && newRedundant(x).length === 0;
        const older = (id: Id): boolean => {
            const c = d.constraint(id);
            return c !== undefined && !isFresh.has(id) && !c.disabled;
        };
        const tryOff = (ids: Id[]): Analysis | null => {
            for (const id of ids) tx.updateConstraint(id, { disabled: true });
            const x = solver.analyze(d, values());
            if (clean(x)) return x;
            const k = this.kicked(tx, fresh, values, clean);
            if (k) return k;
            for (const id of ids) tx.updateConstraint(id, { disabled: false });
            return null;
        };
        const named = [...a0.conflicting, ...newRedundant(a0)].filter(older);
        if (named.length) {
            const x = tryOff(named);
            if (x) return { a: x, disabled: named };
        }
        // Older constraints touching the fresh ones' geometry, newest first.
        const pts = new Set<Id>();
        const ents = new Set<Id>();
        for (const id of fresh) {
            const c = d.constraint(id);
            if (!c) continue;
            for (const p of constraintPointRefs(c)) pts.add(p);
            for (const e of constraintEntityRefs(c)) {
                ents.add(e);
                const en = d.entity(e);
                if (en) for (const p of entityPointIds(en)) pts.add(p);
            }
        }
        const touching = d.constraints().filter((c) => older(c.id) && (constraintPointRefs(c).some((p) => pts.has(p)) ||
            constraintEntityRefs(c).some((e) => ents.has(e) || (d.entity(e) && entityPointIds(d.entity(e) as Entity)
                .some((p) => pts.has(p)))))).map((c) => c.id).reverse().slice(0, OVERRIDE_CANDIDATES);
        for (const id of touching) {
            const x = tryOff([id]);
            if (x) return { a: x, disabled: [id] };
        }
        return null;
    }

    // The solver takes the shortest way from the current shape; a line made vertical
    // from exactly horizontal then collapses to zero length. Retry from a start where
    // the fresh constraints' lines are turned by 45 degrees about their middle; positions
    // are restored when that does not help either.
    private kicked(tx: Tx, fresh: Id[], values: () => ReadonlyMap<string, number>, clean: (x: Analysis) => boolean):
        Analysis | null {
        const d = tx.drawing;
        const solver = this.solver;
        if (!solver) return null;
        const fixed = fixedPoints(d);
        const saved = new Map<Id, { x: number; y: number }>();
        for (const id of fresh) {
            const c = d.constraint(id);
            if (!c) continue;
            for (const eid of constraintEntityRefs(c)) {
                const e = d.entity(eid);
                if (e?.type !== 'line' || fixed.has(e.p1) || fixed.has(e.p2) || saved.has(e.p1) || saved.has(e.p2)) continue;
                const a = d.point(e.p1), b = d.point(e.p2);
                if (!a || !b) continue;
                saved.set(e.p1, { x: a.x, y: a.y });
                saved.set(e.p2, { x: b.x, y: b.y });
                const mx = (a.x + b.x) / 2, my = (a.y + b.y) / 2;
                const k = Math.SQRT1_2;
                const rot = (p: { x: number; y: number }): { x: number; y: number } =>
                    ({ x: mx + (p.x - mx) * k - (p.y - my) * k, y: my + (p.x - mx) * k + (p.y - my) * k });
                const ra = rot(a), rb = rot(b);
                tx.movePoint(e.p1, ra.x, ra.y);
                tx.movePoint(e.p2, rb.x, rb.y);
            }
        }
        if (saved.size === 0) return null;
        const x = solver.analyze(d, values());
        if (clean(x)) return x;
        for (const [id, p] of saved) tx.movePoint(id, p.x, p.y);
        return null;
    }

    // The drawing's commit hook.
    hook(tx: Tx, opts: TransactOptions, now: number): void {
        const d = tx.drawing;
        keepLocked(tx);
        followFrames(tx);
        let autoIds = opts.auto ? autoConstrain(tx, tx.addedEntities(), this.auto, opts.grown) : [];
        if (opts.soft) autoIds = tx.addedConstraints();
        this.softDropped = 0;
        if (!this.solver) return;
        const before = this.analysis?.redundant ?? new Set<Id>();
        const values = (): ReadonlyMap<string, number> => evalParams(d.params).values;
        const pins = opts.pin?.length ? new Set(opts.pin) : undefined;
        let a = this.solver.analyze(d, values(), pins, opts.keepSizes === true);
        const newRedundant = (x: Analysis): Id[] => [...x.redundant].filter((id) => !before.has(id));
        // Auto-constraints that conflict or are redundant are dropped, not reported (the
        // auto-constrain command reports the count: softDropped). Named ones first, a few
        // rounds; then all that are left.
        const passes = opts.soft ? 6 : 2;
        for (let pass = 0; pass < passes && autoIds.length && (!a.ok || newRedundant(a).length); pass++) {
            const bad = autoIds.filter((id) => a.conflicting.has(id) || (a.redundant.has(id) && !before.has(id)));
            const drop = pass < passes - 1 && bad.length ? bad : autoIds;
            for (const id of drop) tx.removeConstraint(id);
            this.softDropped += drop.length;
            autoIds = autoIds.filter((id) => !drop.includes(id));
            a = this.solver.analyze(d, values());
        }
        // A new geometric constraint wins over older ones it conflicts with or makes
        // redundant: those are disabled (owner decision 2026-12-12). Dimensions are not
        // handled here (a dimension on determined geometry becomes a reference one).
        const fresh = tx.addedConstraints().filter((id) => {
            const c = d.constraint(id);
            return c !== undefined && !isDim(c) && !c.disabled && !autoIds.includes(id);
        });
        for (const id of opts.enable ?? []) if (!fresh.includes(id)) fresh.push(id);
        // With pinned points, redundancy is not a reason (the pins cause it; see below).
        if (fresh.length && (!a.ok || (!pins && newRedundant(a).length))) {
            const r = this.overrideOlder(tx, fresh, a, newRedundant, values);
            if (r) {
                a = r.a;
                this.disabledNow.push(...r.disabled);
            }
        }
        if (fresh.length && !a.ok) {
            const k = this.kicked(tx, fresh, values, (x) => x.ok && newRedundant(x).length === 0);
            if (k) a = k;
        }
        if (!a.ok) {
            const ids = a.conflicting.size ? [...a.conflicting] : tx.changedConstraints().filter((id) => d.constraint(id));
            this.setFlash(ids, now);
            throw new SolveRejected('Change refused: ' + (a.errors[0] ?? 'the constraints cannot be solved'), ids);
        }
        // Pinned points (a transform, a typed vertex) are held only for this solve: they can
        // make satisfied constraints look redundant (5 corners pinned on one circle).
        // Redundancy is judged after the solve, without the pins.
        const red = pins ? [] : newRedundant(a);
        if (red.length) {
            this.setFlash(red, now);
            throw new SolveRejected('Change refused: redundant constraint' + (red.length > 1 ? 's ' : ' ') + red.join(', ') +
                ' (the geometry is already determined)', red);
        }
        for (const [g, dt] of a.frames) {
            const grp = d.group(g);
            if (grp?.closed) tx.updateGroup(g, { rot: normRot((grp.rot ?? 0) + dt) });
        }
        for (const { result } of a.components) {
            if (!result) continue;
            for (const [id, p] of result.points) {
                const q = d.point(id);
                if (q && (Math.abs(q.x - p.x) > SOLVE_WRITE_EQ || Math.abs(q.y - p.y) > SOLVE_WRITE_EQ)) tx.movePoint(id, p.x, p.y);
            }
            for (const [id, r] of result.radii) {
                const e = d.entity(id);
                if (e?.type === 'circle' && Math.abs(e.r - r) > SOLVE_WRITE_EQ) tx.updateEntity(id, { r });
                if ((e?.type === 'ellipse' || e?.type === 'ellipseArc') && Math.abs(e.ratio - r) > SOLVE_WRITE_EQ * 1e-3) {
                    tx.updateEntity(id, { ratio: r });
                }
            }
        }
        // A pinned solve is not the drawing's normal analysis: the next refresh redoes it.
        if (!pins) {
            this.solver.adopt(d, values(), a);
            return;
        }
        const after = this.solver.analyze(d, values());
        const red2 = after.ok ? newRedundant(after) : [];
        if (!after.ok || red2.length) {
            const ids = after.ok ? red2 : [...after.conflicting];
            this.setFlash(ids, now);
            throw new SolveRejected('Change refused: ' + (after.ok ? 'redundant constraint' + (ids.length > 1 ? 's ' : ' ')
                + ids.join(', ') + ' (the geometry is already determined)' : after.errors[0] ?? 'the constraints cannot be solved'),
            ids);
        }
    }
}

const EMPTY: ReadonlySet<Id> = new Set();

// A change that would move a locked object is refused (Phase 16).
function keepLocked(tx: Tx): void {
    const moved = new Set(tx.movedPoints());
    if (moved.size === 0) return;
    for (const e of tx.drawing.entities()) {
        if (e.locked && entityPointIds(e).some((p) => moved.has(p))) {
            throw new SolveRejected(entityName(tx.drawing, e.id) + ' is locked: double-click it to unlock it', []);
        }
    }
}

const normRot = (a: number): number => Math.atan2(Math.sin(a), Math.cos(a));

// A change that moved a closed group as a whole (move, rotate, mirror, drag) turns its
// frame with it, so its inner constraints keep their meaning (Phase 13). A change of the
// group's shape (editing inside it) leaves the frame.
export function followFrames(tx: Tx): void {
    const d = tx.drawing;
    const info = closedInfo(d);
    for (const [g, ents] of info.members) {
        const grp = d.group(g);
        if (!grp) continue;
        const from: Pt[] = [], to: Pt[] = [];
        let moved = false;
        const seen = new Set<Id>();
        for (const id of ents) {
            const e = d.entity(id);
            if (!e) continue;
            for (const p of entityPointIds(e)) {
                if (seen.has(p)) continue;
                seen.add(p);
                const a = tx.pointBefore(p), b = d.point(p);
                if (!a || !b) continue;
                from.push(a);
                to.push(b);
                if (a.x !== b.x || a.y !== b.y) moved = true;
            }
        }
        if (!moved || from.length < 2) continue;
        const f = fitSimilarity(from, to);
        if (f.err > FRAME_FIT_EQ) continue;
        const rot = rotAfter(grp.rot ?? 0, f.a, f.b, f.c, f.d);
        if (Math.abs(normRot(rot - (grp.rot ?? 0))) > FRAME_ROT_EQ) tx.updateGroup(g, { rot });
    }
}
const OVERRIDE_CANDIDATES = 20; // Older constraints tried one by one for a new one
