// Preferences dialog logic (SPEC 18, Phase 13): the form the dialog edits, its checks and
// how it is applied. Application preferences go to the editor (stored by main.ts);
// drawing settings (display unit, precisions, grid) change in one undoable transaction.
// The dialog itself is src/ui/prefs.tsx.

import type { AutoOptions } from '../core/autoconstrain';
import { PRECISION_MAX, PRECISION_MIN } from '../core/tolerance';
import type { DisplayUnit } from '../core/types';
import { applyUnitChange, planUnitChange, type UnitChangePlan } from '../core/unitChange';
import { unitScale } from '../core/units';
import type { Editor } from './editor';
import { prefsProblem, type AppPrefs } from './prefs';

export type PrefsTab = 'app' | 'drawing' | 'keys';

export interface PrefsForm {
    prefs: AppPrefs;
    keys: Map<string, string>;
    auto: AutoOptions;
    nudge: number; // mm, 0 = follow the grid
    unit: DisplayUnit;
    precision: number;
    anglePrecision: number;
    grid: number; // Fixed grid spacing in the form's unit; 0 = automatic
}

export function prefsForm(ed: Editor): PrefsForm {
    const s = ed.rootDrawing.settings;
    return {
        prefs: { ...ed.prefs, theme: { ...ed.prefs.theme }, exports: { ...ed.prefs.exports } },
        keys: new Map(ed.keys), auto: { ...ed.solve.auto }, nudge: ed.nudgeSetting, unit: s.unit,
        precision: s.precision, anglePrecision: s.anglePrecision, grid: s.grid / unitScale(s.unit),
    };
}

export function formProblem(f: PrefsForm): string | null {
    const p = prefsProblem(f.prefs);
    if (p) return p;
    if (!(f.nudge >= 0 && Number.isFinite(f.nudge))) return 'Nudge step must be 0 (follow the grid) or more';
    for (const [v, what] of [[f.precision, 'Length decimals'], [f.anglePrecision, 'Angle decimals']] as const) {
        if (!(Number.isInteger(v) && v >= PRECISION_MIN && v <= PRECISION_MAX)) {
            return what + ' must be a whole number from ' + PRECISION_MIN + ' to ' + PRECISION_MAX;
        }
    }
    if (!(f.grid >= 0 && Number.isFinite(f.grid))) return 'Grid spacing must be 0 (automatic) or more';
    return null;
}

// What switching the drawing's unit would do (null: the unit stays).
export function unitPlan(ed: Editor, f: PrefsForm): UnitChangePlan | null {
    return f.unit === ed.rootDrawing.settings.unit ? null : planUnitChange(ed.rootDrawing, f.unit);
}

// Apply the form. Returns an error text (nothing changed) or null.
export function applyPrefsForm(ed: Editor, f: PrefsForm): string | null {
    const err = formProblem(f);
    if (err) return err;
    const d = ed.rootDrawing;
    const s = d.settings;
    const grid = f.grid * unitScale(f.unit);
    const plan = unitPlan(ed, f);
    if (plan || f.precision !== s.precision || f.anglePrecision !== s.anglePrecision || grid !== s.grid) {
        try {
            d.transact('Drawing preferences', (tx) => {
                tx.setSettings({ precision: f.precision, anglePrecision: f.anglePrecision, grid });
                if (plan) applyUnitChange(tx, plan);
            });
        } catch (e) {
            return e instanceof Error ? e.message : String(e);
        }
    }
    ed.solve.auto = { ...f.auto };
    ed.nudgeSetting = f.nudge;
    ed.setPrefs(f.prefs, f.keys);
    return null;
}
