// Auto-constrain command KA for imported geometry (SPEC 7.3, Phase 12): coincident end
// points within a tolerance, horizontal / vertical lines within an angle, tangent smooth
// joints, equal radii; each optional, with a live preview of what would be added. No DOM.

import { applyFound, findAutoConstraints, FIND_DEFAULTS, type Found, type FindOptions } from '../core/autoconstrain';
import { ask } from '../ui/dialog';
import { unitName } from '../core/units';
import type { Editor } from './editor';

type Add = (id: string, label: string, run: () => void, enabled?: () => boolean) => void;

export interface AutoResult {
    merged: number;
    added: number;
    dropped: number; // Found constraints the solver refused (conflicting or redundant)
}

const DEG = Math.PI / 180;

export function foundText(f: Readonly<Found>): string {
    const n = (k: string): number => f.marks.filter((m) => m.kind === k).length;
    const parts = [[n('coincident'), 'coincident'], [n('hor'), 'horizontal'], [n('ver'), 'vertical'], [n('tan'), 'tangent'],
        [n('eq'), 'equal radius']].filter(([c]) => (c as number) > 0).map(([c, t]) => String(c) + ' ' + String(t));
    return parts.length ? 'Found: ' + parts.join(', ') : 'Nothing found';
}

export class AutoCommands {
    constructor(private readonly ed: Editor) {}

    register(add: Add): void {
        add('ka', 'Auto-constrain', () => { this.dialog(); }, () => this.ed.solve.solver !== null);
    }

    // Entities it works on: the selection, or the whole drawing.
    private scope(): number[] {
        return this.ed.selection.size ? [...this.ed.selection] : [...this.ed.drawing.entities()].map((e) => e.id);
    }

    options(v: Record<string, string>): FindOptions | null {
        // Tolerances of points and radii are lengths in the display unit; def is in mm.
        const num = (k: string, def: number): number | null => {
            try {
                const src = v[k];
                const x = src === undefined ? def : k === 'angleTol' ? this.ed.evalExpr(src) : this.ed.evalLen(src);
                return x >= 0 ? x : null;
            } catch {
                return null;
            }
        };
        const pointTol = num('pointTol', FIND_DEFAULTS.pointTol), angle = num('angleTol', FIND_DEFAULTS.angleTol / DEG);
        const radiusTol = num('radiusTol', FIND_DEFAULTS.radiusTol);
        if (pointTol === null || angle === null || radiusTol === null) return null;
        return {
            coincident: v['coincident'] !== 'off', pointTol, hv: v['hv'] !== 'off', tangent: v['tangent'] !== 'off',
            angleTol: angle * DEG, equal: v['equal'] !== 'off', radiusTol,
        };
    }

    dialog(): void {
        const ids = this.scope();
        if (ids.length === 0) {
            this.ed.message('The drawing is empty', 'error');
            return;
        }
        const onOff = [{ id: 'on', label: 'On' }, { id: 'off', label: 'Off' }];
        let found: Found | null = null;
        void ask({
            title: 'Auto-constrain', side: true,
            text: (this.ed.selection.size ? ids.length + ' selected objects' : 'The whole drawing (' + ids.length + ' objects)')
                + '. The marks on the canvas show what would be added.',
            fields: [
                { key: 'coincident', label: 'Coincident end points', value: 'on', options: onOff },
                { key: 'pointTol', label: 'Point tolerance (' + unitName(this.ed.drawing.settings.unit) + ')',
                    value: this.ed.lengthText(FIND_DEFAULTS.pointTol) },
                { key: 'hv', label: 'Horizontal / vertical', value: 'on', options: onOff },
                { key: 'tangent', label: 'Tangent joints', value: 'on', options: onOff },
                { key: 'angleTol', label: 'Angle tolerance (deg)', value: String(FIND_DEFAULTS.angleTol / DEG) },
                { key: 'equal', label: 'Equal radius', value: 'on', options: onOff },
                { key: 'radiusTol', label: 'Radius tolerance (' + unitName(this.ed.drawing.settings.unit) + ')',
                    value: this.ed.lengthText(FIND_DEFAULTS.radiusTol) },
            ],
            onChange: (v) => {
                const o = this.options(v);
                if (!o) {
                    found = null;
                    this.ed.autoPreview = null;
                    this.ed.changed();
                    return 'Tolerances must be numbers >= 0';
                }
                found = findAutoConstraints(this.ed.drawing, ids, o);
                this.ed.autoPreview = found.marks;
                this.ed.changed();
                return foundText(found);
            },
            buttons: [{ id: 'ok', label: 'Apply' }, { id: 'cancel', label: 'Cancel' }], cancel: 'cancel',
        }).then((r) => {
            this.ed.autoPreview = null;
            this.ed.changed();
            if (r.button === 'ok' && found) this.apply(found);
        });
    }

    // Add what was found in one undo step; refused ones are dropped and counted.
    apply(f: Readonly<Found>): AutoResult | null {
        if (f.merges.length === 0 && f.constraints.length === 0) {
            this.ed.message('Auto-constrain: nothing to add');
            return null;
        }
        let ids: number[];
        try {
            ids = this.ed.drawing.transact('Auto-constrain', (tx) => applyFound(tx, f), { soft: true });
        } catch (e) {
            this.ed.message('Auto-constrain: ' + (e instanceof Error ? e.message : String(e)), 'error');
            return null;
        }
        const dropped = this.ed.solve.softDropped;
        const added = ids.filter((id) => this.ed.drawing.constraint(id)).length;
        this.ed.message('Auto-constrain: ' + f.merges.length + ' points merged, ' + added + ' constraints added'
            + (dropped ? ', ' + dropped + ' left out (conflicting or redundant)' : ''));
        return { merged: f.merges.length, added, dropped };
    }
}
