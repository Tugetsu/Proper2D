// Boolean operations command OW (SPEC 10, Phase 12): union, subtract, intersect and exclude
// of selected closed shapes (circles, ellipses, closed polylines). The result is new
// geometry; constraints on the inputs are dropped and reported. No DOM.

import { BOOL_OPS, booleanRegions, contourOf, fullCircle, insideRegion, loopArea, type BoolOp, type Loop, type Region } from '../core/boolean';
import { constraintEntityRefs, constraintPointRefs } from '../core/constraints';
import type { NewSeg, Tx } from '../core/drawing';
import { BOOL_APPROX } from '../core/tolerance';
import { unitName } from '../core/units';
import { entityPointIds, type Entity, type Id, type Pt } from '../core/types';
import { PickPointTool } from '../tools/misc';
import { ask } from '../ui/dialog';
import type { Editor } from './editor';

type Add = (id: string, label: string, run: () => void, enabled?: () => boolean) => void;

export interface BoolResult {
    ids: Id[]; // New entities
    dropped: number; // Constraints removed with the inputs
}

const isShape = (e: Readonly<Entity> | undefined): boolean =>
    !!e && (e.type === 'circle' || e.type === 'ellipse' || (e.type === 'polyline' && e.closed));

export class BooleanCommands {
    constructor(private readonly ed: Editor) {}

    register(add: Add): void {
        add('ow', 'Boolean operations', () => { this.dialog(); });
    }

    // Selected closed shapes, or null (message) when the selection does not fit.
    private shapes(): Id[] | null {
        const d = this.ed.drawing;
        const ids = [...this.ed.selection];
        const bad = ids.filter((id) => !isShape(d.entity(id)));
        if (bad.length) {
            this.ed.message(bad.length + ' selected object' + (bad.length > 1 ? 's are' : ' is')
                + ' not a closed shape (circle, ellipse or closed polyline)', 'error');
            return null;
        }
        if (ids.length < 2) {
            this.ed.message('Select two or more closed shapes (circles, ellipses, closed polylines) first', 'error');
            return null;
        }
        return ids;
    }

    dialog(): void {
        const ids = this.shapes();
        if (!ids) return;
        void ask({ title: 'Boolean operations', text: ids.length + ' closed shapes selected. Subtract asks for the shape '
            + 'to subtract the others from. Ellipses, splines and Bezier segments become lines within the tolerance.',
        fields: [
            { key: 'op', label: 'Operation', value: 'union', options: BOOL_OPS.map((o) => ({ id: o.id, label: o.label })) },
            { key: 'keep', label: 'Originals', value: 'delete', options: [{ id: 'delete', label: 'Replace them with the result' },
                { id: 'keep', label: 'Keep them' }] },
            { key: 'tol', label: 'Tolerance (' + unitName(this.ed.drawing.settings.unit) + ')', value: this.ed.lengthText(BOOL_APPROX) },
        ], buttons: [{ id: 'ok', label: 'Apply' }, { id: 'cancel', label: 'Cancel' }], cancel: 'cancel' }).then((r) => {
            if (r.button !== 'ok') return;
            const op = (r.values['op'] ?? 'union') as BoolOp;
            const keep = r.values['keep'] === 'keep';
            let tol: number;
            try {
                tol = r.values['tol'] === undefined ? BOOL_APPROX : this.ed.evalLen(r.values['tol']);
            } catch (e) {
                this.ed.message(e instanceof Error ? e.message : String(e), 'error');
                return;
            }
            if (op !== 'subtract') {
                this.apply(op, ids, keep, tol);
                return;
            }
            this.ed.startTool(new PickPointTool(this.ed, 'ow', 'Boolean subtract', 'Click the shape to subtract the others from',
                (p) => {
                    const base = this.shapeAt(ids, p, tol);
                    if (base === null) {
                        this.ed.message('No selected shape there', 'error');
                        return;
                    }
                    this.apply('subtract', [base, ...ids.filter((id) => id !== base)], keep, tol);
                }));
        });
    }

    // The innermost selected shape containing p (smallest area).
    shapeAt(ids: readonly Id[], p: Pt, tol: number): Id | null {
        let best: Id | null = null, bestArea = Infinity;
        for (const id of ids) {
            const e = this.ed.drawing.entity(id);
            const loop = e ? contourOf(this.ed.drawing, e, tol) : null;
            if (!loop) continue;
            const a = Math.abs(loopArea(loop));
            if (a < bestArea && insideRegion([loop], p)) {
                best = id;
                bestArea = a;
            }
        }
        return best;
    }

    // Run the operation on the shapes (for subtract: the first minus the others). Returns
    // the result, or null (message) when nothing was made.
    apply(op: BoolOp, ids: readonly Id[], keep: boolean, tol: number): BoolResult | null {
        const d = this.ed.drawing;
        if (!(tol > 0)) {
            this.ed.message('The tolerance must be greater than zero', 'error');
            return null;
        }
        const regions: Region[] = [];
        for (const id of ids) {
            const e = d.entity(id);
            const loop = e ? contourOf(d, e, tol) : null;
            if (!loop) {
                this.ed.message('Entity ' + id + ' is not a closed shape', 'error');
                return null;
            }
            regions.push([loop]);
        }
        const res = booleanRegions(regions, op);
        const label = BOOL_OPS.find((o) => o.id === op)?.label ?? op;
        if (res.length === 0) {
            this.ed.message(label + ': the result is empty; nothing changed', 'warn');
            return null;
        }
        const base = d.entity(ids[0] ?? 0);
        if (!base) return null;
        const dropped = keep ? 0 : this.constraintsOn(ids);
        const group = d.parentGroup(base.id);
        let made: Id[];
        try {
            made = d.transact(label, (tx) => {
                const out = res.map((loop) => addLoop(tx, base, loop));
                if (!keep) tx.removeEntities(ids);
                const g = group !== null ? d.group(group) : undefined;
                if (g) tx.updateGroup(g.id, { members: [...g.members, ...out] });
                return out;
            });
        } catch (e) {
            this.ed.message(label + ': ' + (e instanceof Error ? e.message : String(e)), 'error');
            return null;
        }
        this.ed.setSelection(made);
        this.ed.message(label + ': ' + made.length + ' shape' + (made.length > 1 ? 's' : '') + ' from ' + ids.length
            + (dropped ? '; ' + dropped + ' constraint' + (dropped > 1 ? 's' : '') + ' on the originals dropped' : ''));
        return { ids: made, dropped };
    }

    // Constraints that go away with the inputs.
    private constraintsOn(ids: readonly Id[]): number {
        const d = this.ed.drawing;
        const refs = new Set<Id>(ids), pts = new Set<Id>();
        for (const id of ids) {
            const e = d.entity(id);
            if (!e) continue;
            if (e.type === 'polyline') for (const g of e.segs) refs.add(g.id);
            for (const p of entityPointIds(e)) pts.add(p);
        }
        return d.constraints().filter((c) => constraintEntityRefs(c).some((x) => refs.has(x))
            || constraintPointRefs(c).some((p) => pts.has(p))).length;
    }
}

// New entity for one result loop with the base shape's attributes: a circle when the loop
// is a full circle, else a closed polyline (arcs keep their centers).
function addLoop(tx: Tx, base: Readonly<Entity>, loop: Loop): Id {
    const attrs = {
        layer: base.layer, color: base.color, linetype: base.linetype, lineweight: base.lineweight, ltscale: base.ltscale,
        construction: base.construction, locked: false,
    };
    const circ = fullCircle(loop);
    if (circ) return tx.addEntity({ ...attrs, type: 'circle', c: tx.addPoint(circ.c.x, circ.c.y), r: circ.r });
    const v: Id[] = [];
    const segs: NewSeg[] = [];
    for (const p of loop) {
        const s = p.k === 'seg' ? p.a : p.rev ? { x: p.c.x + p.r * Math.cos(p.a0 + p.sweep), y: p.c.y + p.r * Math.sin(p.a0 + p.sweep) }
            : { x: p.c.x + p.r * Math.cos(p.a0), y: p.c.y + p.r * Math.sin(p.a0) };
        v.push(tx.addPoint(s.x, s.y));
        segs.push(p.k === 'seg' ? { k: 'line' } : { k: 'arc', c: tx.addPoint(p.c.x, p.c.y), ccw: !p.rev });
    }
    return tx.addEntity({ ...attrs, type: 'polyline', v, segs, closed: true });
}
