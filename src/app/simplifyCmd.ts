// Simplify (M P M, owner 2026-12-18): selected polylines are fitted again with few lines, arcs or
// curves within an allowance. The dialog shows the new paths on the canvas while its values change.
// Allowance 0: only segments on one line or circle are merged (as before).

import type { FitKind, FitOptions, FitPath } from '../core/fit';
import { fitParts, pathDeviation } from '../core/fit';
import type { Shape } from '../core/geom';
import { polyParts } from '../core/poly';
import { applyFit, fitPolylinePath, polylineConstraints, simplifyPoly } from '../core/polyedit';
import { SIMPLIFY_EQ } from '../core/tolerance';
import type { Id, PolylineEnt } from '../core/types';
import { unitName, unitScale } from '../core/units';
import { ask } from '../ui/dialog';
import type { Editor } from './editor';
import { fmtNum } from './format';

const DEG = Math.PI / 180;
const KINDS: readonly { id: FitKind; label: string }[] = [
    { id: 'arcs', label: 'Lines and arcs' }, { id: 'lines', label: 'Lines only' }, { id: 'curves', label: 'Curves (Bezier)' },
];

export interface SimplifyValues {
    tol: string; // Display unit
    kind: FitKind;
    corner: string; // Degrees
    smooth: boolean;
    keep: boolean;
}

// The values of the last use (this session).
let last: SimplifyValues = { tol: '', kind: 'arcs', corner: '30', smooth: true, keep: false };

interface Plan {
    o: FitOptions | null; // null: allowance 0
    paths: Map<Id, FitPath>;
    note: string;
}

// What the values would do (nothing changes).
export function simplifyPlan(ed: Editor, ids: readonly Id[], v: Readonly<SimplifyValues>): Plan | string {
    let tol: number, corner: number;
    try {
        tol = ed.len(ed.evalExpr(v.tol));
        corner = ed.evalExpr(v.corner) * DEG;
    } catch (e) {
        return e instanceof Error ? e.message : String(e);
    }
    if (!(tol >= 0)) return 'The allowance must be 0 or more';
    if (!(corner >= 0 && corner <= Math.PI)) return 'The corner angle must be 0 to 180 degrees';
    const d = ed.drawing;
    const polys = ids.map((id) => d.entity(id)).filter((e): e is Readonly<PolylineEnt> => e?.type === 'polyline');
    const before = polys.reduce((n, e) => n + e.segs.length, 0);
    const what = polys.length + ' polyline' + (polys.length > 1 ? 's' : '') + ', ' + before + ' segments';
    const cons = polys.reduce((n, e) => n + polylineConstraints(d, e).length, 0);
    const lost = cons && !v.keep ? ' Their ' + cons + ' constraint' + (cons > 1 ? 's go' : ' goes') + '.' : '';
    if (tol === 0) return { o: null, paths: new Map(), note: what + '. Allowance 0: only segments on one line or circle are merged.' };
    const o: FitOptions = { tol, kind: v.kind, corner, smooth: v.smooth };
    const paths = new Map<Id, FitPath>();
    let after = 0, arcs = 0, curves = 0, dev = 0;
    for (const e of polys) {
        const f = fitPolylinePath(d, e, o);
        paths.set(e.id, f);
        after += f.pieces.length;
        arcs += f.pieces.filter((q) => q.k === 'arc').length;
        curves += f.pieces.filter((q) => q.k === 'cubic').length;
        dev = Math.max(dev, pathDeviation(polyParts(d, e), fitParts(f), tol / 50));
    }
    const kinds = [arcs ? arcs + ' arcs' : '', curves ? curves + ' curves' : '', after - arcs - curves ? after - arcs - curves + ' lines' : '']
        .filter((x) => x).join(', ');
    return { o, paths, note: what + ' \u2192 ' + after + ' (' + kinds + '). Largest difference ' + fmtNum(dev / unitScale(d.settings.unit), Math.max(3, d.settings.precision)) + ' '
        + unitName(d.settings.unit) + '.' + lost };
}

// Apply in one undo step; the new polylines are selected.
export function simplifyApply(ed: Editor, ids: readonly Id[], plan: Readonly<Plan>, keep: boolean): boolean {
    const made: Id[] = [];
    const ok = ed.runChange('Simplify polyline', (tx) => {
        for (const id of ids) {
            if (!plan.o) {
                simplifyPoly(tx, id, SIMPLIFY_EQ);
                made.push(id);
                continue;
            }
            const f = plan.paths.get(id);
            if (f) made.push(applyFit(tx, id, f, keep));
        }
    });
    if (ok) {
        ed.setSelection(made);
        ed.message('Simplify: ' + plan.note);
        ed.changed();
    }
    return ok;
}

let open = false; // One dialog at a time: the pick tool stays on for the next polyline

export function simplifyDialog(ed: Editor, ids: readonly Id[]): void {
    if (open) return;
    open = true;
    if (!last.tol) last = { ...last, tol: ed.lengthText(0.05) };
    let plan: Plan | null = null;
    const values = (r: Record<string, string>): SimplifyValues => ({ tol: r['tol'] ?? '', kind: (r['kind'] ?? 'arcs') as FitKind,
        corner: r['corner'] ?? '', smooth: r['smooth'] === 'yes', keep: r['keep'] === 'yes' });
    void ask({
        title: 'Simplify', side: true,
        text: 'The new path stays within the allowance of the old one. A sharper bend than the corner angle stays a corner.',
        fields: [
            { key: 'tol', label: 'Allowance (' + unitName(ed.drawing.settings.unit) + ')', value: last.tol, expr: true },
            { key: 'kind', label: 'Result', value: last.kind, options: KINDS },
            { key: 'corner', label: 'Corner angle (deg)', value: last.corner, expr: true },
            { key: 'smooth', label: 'Smooth joints (arcs)', value: last.smooth ? 'yes' : 'no', check: true },
            { key: 'keep', label: 'Keep the original', value: last.keep ? 'yes' : 'no', check: true },
        ],
        onChange: (r) => {
            const got = simplifyPlan(ed, ids, values(r));
            plan = typeof got === 'string' ? null : got;
            ed.fitPreview = plan ? [...plan.paths.values()].map((f): Shape => ({ k: 'path', parts: fitParts(f), closed: false })) : null;
            ed.changed();
            return typeof got === 'string' ? got : got.note;
        },
        buttons: [{ id: 'ok', label: 'OK' }, { id: 'cancel', label: 'Cancel' }], cancel: 'cancel',
    }).then((r) => {
        open = false;
        ed.fitPreview = null;
        ed.changed();
        if (r.button !== 'ok') return;
        last = values(r.values);
        const p = plan ?? simplifyPlan(ed, ids, last);
        if (typeof p === 'string') {
            ed.message(p, 'error');
            return;
        }
        simplifyApply(ed, ids, p, last.keep);
    });
}
