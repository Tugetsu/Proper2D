// Switching a drawing's display unit (Phase 13, DECISIONS 2026-12-14). The geometry stays:
// plain-number dimension values are converted to the new unit. Dimensions whose value uses
// parameters keep their text, so they change size; they are listed first. No DOM.

import { isAngleDim, convertDimExpr, isDim } from './constraints';
import type { Drawing, Tx } from './drawing';
import { isPlainNumber } from './expr';
import type { DisplayUnit, Id } from './types';

export interface UnitChangePlan {
    to: DisplayUnit;
    exprs: { id: Id; expr: string }[]; // Converted plain values
    withParams: Id[]; // Length dimensions whose value is an expression: they change size
}

export function planUnitChange(d: Drawing, to: DisplayUnit): UnitChangePlan {
    const from = d.settings.unit;
    const plan: UnitChangePlan = { to, exprs: [], withParams: [] };
    if (from === to) return plan;
    for (const c of d.constraints()) {
        if (!isDim(c) || isAngleDim(c)) continue;
        if (isPlainNumber(c.expr)) plan.exprs.push({ id: c.id, expr: convertDimExpr(c, c.expr, from, to) });
        else if (c.driving) plan.withParams.push(c.id);
    }
    return plan;
}

export function applyUnitChange(tx: Tx, plan: UnitChangePlan): void {
    for (const x of plan.exprs) tx.updateConstraint(x.id, { expr: x.expr });
    tx.setSettings({ unit: plan.to });
}
