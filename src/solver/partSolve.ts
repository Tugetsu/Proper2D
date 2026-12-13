// Solving a part with overridden parameter values (SPEC 11.2): the part drawing is
// analyzed like any drawing; solved positions and sizes are returned, nothing is written.

import type { Drawing } from '../core/drawing';
import type { PartSolve } from '../core/parts';
import type { Id, Pt } from '../core/types';
import type { Solver } from './system';

export function partSolver(solver: Solver): PartSolve {
    return (d: Drawing, values: ReadonlyMap<string, number>) => {
        const points = new Map<Id, Pt>();
        const sizes = new Map<Id, number>();
        const a = solver.analyze(d, values);
        if (!a.ok) return { ok: false, error: a.errors[0] ?? 'The constraints cannot be solved', points, sizes };
        for (const { result } of a.components) {
            if (!result) continue;
            for (const [id, p] of result.points) points.set(id, { x: p.x, y: p.y });
            for (const [id, r] of result.radii) sizes.set(id, r);
        }
        return { ok: true, error: null, points, sizes };
    };
}
