// Constraint solving for the editor: the drawing's commit hook (solve, write back,
// reject), the current analysis (DOF, entity states) and the rejection flash. No DOM.

import { autoConstrain, AUTO_DEFAULTS, type AutoOptions } from '../core/autoconstrain';
import { constraintEntityRefs, constraintPointRefs } from '../core/constraints';
import type { Drawing, TransactOptions, Tx } from '../core/drawing';
import { evalParams, type ParamEval } from '../core/params';
import { SOLVE_WRITE_EQ } from '../core/tolerance';
import { entityPointIds, type Id, type Param } from '../core/types';
import type { Analysis, Solver } from '../solver/system';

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
    }

    entityState(id: Id): EntityState { return this.states.get(id) ?? 'free'; }

    setFlash(ids: Iterable<Id>, now: number): void {
        this.flash = { ids: new Set(ids), until: now + FLASH_MS };
    }

    flashing(now: number): ReadonlySet<Id> {
        if (!this.flash || now > this.flash.until) return EMPTY;
        return this.flash.ids;
    }

    // The drawing's commit hook.
    hook(tx: Tx, opts: TransactOptions, now: number): void {
        const d = tx.drawing;
        let autoIds = opts.auto ? autoConstrain(tx, tx.addedEntities(), this.auto) : [];
        if (!this.solver) return;
        const before = this.analysis?.redundant ?? new Set<Id>();
        const values = (): ReadonlyMap<string, number> => evalParams(d.params).values;
        let a = this.solver.analyze(d, values());
        const newRedundant = (x: Analysis): Id[] => [...x.redundant].filter((id) => !before.has(id));
        // Auto-constraints that conflict or are redundant are dropped, not reported.
        for (let pass = 0; pass < 2 && autoIds.length && (!a.ok || newRedundant(a).length); pass++) {
            const bad = autoIds.filter((id) => a.conflicting.has(id) || (a.redundant.has(id) && !before.has(id)));
            const drop = pass === 0 && bad.length ? bad : autoIds;
            for (const id of drop) tx.removeConstraint(id);
            autoIds = autoIds.filter((id) => !drop.includes(id));
            a = this.solver.analyze(d, values());
        }
        if (!a.ok) {
            const ids = a.conflicting.size ? [...a.conflicting] : tx.changedConstraints().filter((id) => d.constraint(id));
            this.setFlash(ids, now);
            throw new SolveRejected('Change refused: ' + (a.errors[0] ?? 'the constraints cannot be solved'), ids);
        }
        const red = newRedundant(a);
        if (red.length) {
            this.setFlash(red, now);
            throw new SolveRejected('Change refused: redundant constraint' + (red.length > 1 ? 's ' : ' ') + red.join(', ') +
                ' (the geometry is already determined)', red);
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
            }
        }
        this.solver.adopt(d, values(), a);
    }
}

const EMPTY: ReadonlySet<Id> = new Set();
