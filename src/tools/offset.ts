// Offset OF / OH, Round RN and Chamfer CH (ROADMAP Phase 6). Geometry and edits are in
// core/round.ts. No DOM.

import { isCuttable } from '../core/cut';
import { entityShape } from '../core/entities';
import { addOffset, offsetShapes, pickShape, planOffset, type OffsetPick, type OffsetPiece } from '../core/offset';
import type { Shape } from '../core/geom';
import {
    carrierDistance, chamferEntities, cornerBetween, offsetEntity, offsetSide, polyCorner, roundEntities, type CornerCut,
    type Gap, type Pick, variableRound,
} from '../core/round';
import type { Entity, Id, Pt } from '../core/types';
import type { CutHost } from './cut';
import type { Want } from './pick';
import { Tool, type ToolDialog, type ToolOption } from './tool';

export interface OffsetHost extends CutHost {
    pickAt(world: Pt, wants: readonly Want[]): { kind: 'point' | 'entity'; id: Id } | null;
}

const YES_NO = [{ id: 'yes', label: 'Yes' }, { id: 'no', label: 'No' }];

function numberOption(h: OffsetHost, value: string, test: (v: number) => string | null): string | null {
    try {
        const v = h.evalExpr(value);
        if (!Number.isFinite(v)) return 'Not a number';
        return test(v);
    } catch (e) {
        return e instanceof Error ? e.message : String(e);
    }
}

function copiesOption(h: OffsetHost, value: string): string | null {
    return numberOption(h, value, (v) => (Number.isInteger(v) && v >= 1 && v <= 1000 ? null : 'Copies: a whole number 1..1000'));
}

// Offset the entity n times by step s (sign: side) in one change.
function runOffset(h: OffsetHost, id: Id, s: number, n: number, label: string): void {
    h.runEdit(label, (tx) => {
        const made: Id[] = [];
        for (let k = 1; k <= n; k++) made.push(offsetEntity(tx, id, s * k));
        h.setSelection(made);
    });
}

// ---- Offset OF (dialog as Alibre, owner 2026-12-15) ----

const GAPS = [{ id: 'sharp', label: 'Sharp' }, { id: 'round', label: 'Round' }, { id: 'flat', label: 'Flat' }] as const;

// The picked entities are listed in the dialog and their offset shows dashed until OK (or
// Enter). Entities that meet end to end are offset as one chain. The distance can be
// picked as a point the offset goes through.
export class OffsetTool extends Tool {
    readonly id = 'of';
    readonly label = 'Offset';
    private dist = '10';
    private copies = '1';
    private gap: Gap = 'sharp';
    private other = false;
    private picks: OffsetPick[];
    private measuring = false; // The next point gives the distance
    constructor(protected readonly oh: OffsetHost) {
        super(oh);
        this.picks = [...oh.selection].filter((id) => isCuttable(oh.drawing.entity(id))).map((id) => ({ id, at: null }));
    }
    get prompt(): string {
        return this.measuring ? 'Specify the point the offset goes through'
            : this.picks.length ? 'Click more entities, or press Enter to offset by ' + this.dist
                : 'Click the entities on the side to offset to (distance ' + this.dist + ')';
    }
    override get wantsPoint(): boolean { return this.measuring; }

    // The result, or why there is none.
    private plan(): { pieces: OffsetPiece[]; error: string | null } {
        const picks = this.picks.filter((p) => this.oh.drawing.entity(p.id));
        if (picks.length === 0) return { pieces: [], error: null };
        try {
            const by = this.oh.evalLen(this.dist), n = this.oh.evalExpr(this.copies);
            return { pieces: Array.from({ length: n }, (_, i) => i + 1)
                .flatMap((k) => planOffset(this.oh.drawing, picks, by * k, this.gap, this.other)), error: null };
        } catch (e) {
            return { pieces: [], error: e instanceof Error ? e.message : String(e) };
        }
    }

    override dialog(): ToolDialog | null {
        const { pieces, error } = this.plan();
        const d = this.oh.drawing;
        return {
            picture: 'offset', hint: error ?? (this.measuring ? 'Click the point the offset goes through' : this.picks.length ? 'Dashed: the result'
                : 'Click the entities on the side to offset to'),
            canApply: pieces.length > 0,
            items: this.picks.flatMap((p) => {
                const e = d.entity(p.id);
                return e ? [{ id: p.id, label: e.type.charAt(0).toUpperCase() + e.type.slice(1) + ' ' + p.id }] : [];
            }),
        };
    }

    override removeItem(id: Id): void { this.picks = this.picks.filter((p) => p.id !== id); }

    override applyDialog(): string | null {
        const { pieces, error } = this.plan();
        if (pieces.length === 0) return error ?? 'Click the entities to offset first';
        let made: Id[] = [];
        if (!this.oh.runEdit(this.label, (tx) => { made = addOffset(tx, pieces); })) return null;
        this.oh.exitTool();
        this.oh.setSelection(made);
        return null;
    }

    override enter(): boolean {
        if (this.picks.length === 0) return false;
        const err = this.applyDialog();
        if (err) this.oh.message(err, 'error');
        return true;
    }

    override options(): ToolOption[] {
        return [{ key: 'd', label: 'Distance', kind: 'number', value: this.dist },
            { key: 'pick', label: 'Pick distance from the drawing', kind: 'button', value: '' },
            { key: 'side', label: 'Other side', kind: 'button', value: '' },
            { key: 'gap', label: 'Corners', kind: 'choice', value: this.gap, choices: GAPS },
            { key: 'n', label: 'Copies', kind: 'number', value: this.copies }];
    }

    override setOption(key: string, value: string): string | null {
        if (key === 'd') {
            const err = numberOption(this.oh, value, (v) => (v > 0 ? null : 'The distance must be greater than zero'));
            if (!err) this.dist = value;
            return err;
        }
        if (key === 'n') {
            const err = copiesOption(this.oh, value);
            if (!err) this.copies = value;
            return err;
        }
        if (key === 'side') {
            this.other = !this.other;
            return null;
        }
        if (key === 'pick') {
            if (this.picks.length === 0) return 'Click the entities to offset first';
            this.measuring = !this.measuring;
            return null;
        }
        if (key === 'gap') {
            const g = GAPS.find((x) => x.id === value);
            if (!g) return 'gap is sharp, round or flat';
            this.gap = g.id;
            return null;
        }
        return super.setOption(key, value);
    }

    override value(v: number): boolean {
        if (!(v > 0)) return false;
        this.dist = String(v);
        return true;
    }

    point(p: Pt): void {
        if (this.measuring) {
            this.measure(p);
            return;
        }
        const id = this.oh.entityAt(p);
        const e = id === null ? undefined : this.oh.drawing.entity(id);
        if (!isCuttable(e)) {
            this.oh.message('Click on a line, arc, circle or polyline', 'error');
            return;
        }
        if (this.picks.some((x) => x.id === e.id)) this.removeItem(e.id); // Once more: not this one
        else this.picks.push({ id: e.id, at: p });
    }

    // Distance and side from a point: from the picked entity nearest to it.
    private measure(p: Pt): void {
        const d = this.oh.drawing;
        let best: Readonly<Entity> | null = null, bd = Infinity;
        for (const x of this.picks) {
            const e = d.entity(x.id);
            const s = e ? carrierDistance(d, e, p) : Infinity;
            if (e && s < bd) {
                best = e;
                bd = s;
            }
        }
        if (!best || bd <= 1e-9) {
            this.oh.message('The point is on the entity', 'error');
            return;
        }
        const id = best.id;
        this.dist = this.oh.lengthText(bd);
        // That entity leads now, so its side is the side of the point.
        this.picks = [{ id, at: p }, ...this.picks.filter((x) => x.id !== id)];
        this.other = false;
        this.measuring = false;
    }

    override escape(): boolean {
        if (this.measuring) this.measuring = false;
        else if (this.picks.length) this.picks.pop();
        else return false;
        return true;
    }

    override preview(): Shape[] { return this.picks.flatMap((p) => pickShape(this.oh.drawing, p.id)); }
    override dashed(): Shape[] { return offsetShapes(this.plan().pieces); }
}

// ---- Offset through point OH ----

export class OffsetThroughTool extends Tool {
    readonly id = 'oh';
    readonly label = 'Offset through point';
    private ent: Id | null = null;
    private copies = '1';
    constructor(protected readonly oh: OffsetHost) {
        super(oh);
    }
    get prompt(): string { return this.ent === null ? 'Click the entity to offset' : 'Specify the point the offset goes through'; }
    override get wantsPoint(): boolean { return this.ent !== null; }

    override options(): ToolOption[] {
        return [{ key: 'n', label: 'Copies', kind: 'number', value: this.copies }];
    }

    override setOption(key: string, value: string): string | null {
        if (key !== 'n') return super.setOption(key, value);
        const err = copiesOption(this.oh, value);
        if (!err) this.copies = value;
        return err;
    }

    point(p: Pt): void {
        const d = this.oh.drawing;
        if (this.ent === null) {
            const id = this.oh.entityAt(p);
            const e = id === null ? undefined : d.entity(id);
            if (!e || e.type === 'point') {
                this.oh.message('Click on a line, arc, circle or polyline', 'error');
                return;
            }
            this.ent = e.id;
            return;
        }
        const e = d.entity(this.ent);
        this.ent = null;
        if (!e) return;
        const dd = carrierDistance(d, e, p);
        if (dd <= 1e-9) {
            this.oh.message('The point is on the entity', 'error');
            return;
        }
        runOffset(this.oh, e.id, dd * offsetSide(d, e, p), this.oh.evalExpr(this.copies), this.label);
    }

    override escape(): boolean {
        if (this.ent === null) return false;
        this.ent = null;
        return true;
    }

    override preview(): Shape[] {
        const e = this.ent === null ? undefined : this.oh.drawing.entity(this.ent);
        return e ? [entityShape(this.oh.drawing, e)] : [];
    }
}

// ---- Round RN and Chamfer CH ----

abstract class CornerTool extends Tool {
    protected first: Pick | null = null;
    protected trim = 'yes';
    constructor(protected readonly oh: OffsetHost) {
        super(oh);
    }
    get prompt(): string { return this.first ? 'Click the second entity' : 'Click the first entity'; }
    override get wantsPoint(): boolean { return false; }

    protected abstract readonly wants: readonly Want[];
    protected abstract corner(polyId: Id, k: number, turned: boolean): void;
    protected abstract entities(a: Pick, b: Pick): void;

    protected pick(p: Pt): Pick | null {
        const pk = this.oh.pickAt(p, this.wants);
        if (!pk || pk.kind !== 'entity') {
            this.oh.message(this.wants.includes('lcc') ? 'Click on a line, arc or circle' : 'Click on a line', 'error');
            return null;
        }
        return { id: pk.id, owner: this.oh.drawing.ownerOf(pk.id), at: p };
    }

    point(p: Pt): void {
        const pk = this.pick(p);
        if (!pk) return;
        if (!this.first) {
            this.first = pk;
            return;
        }
        const a = this.first;
        this.first = null;
        if (a.id === pk.id) {
            this.oh.message('Pick two different entities', 'error');
            return;
        }
        const d = this.oh.drawing;
        const own = d.entity(a.owner);
        if (a.owner === pk.owner && own?.type === 'polyline') {
            const i = own.segs.findIndex((g) => g.id === a.id), j = own.segs.findIndex((g) => g.id === pk.id);
            const k = cornerBetween(own, i, j);
            if (k < 0) {
                this.oh.message('Pick two segments that meet at a corner', 'error');
                return;
            }
            this.corner(own.id, k, own.segs[k % own.segs.length]?.id === a.id);
            return;
        }
        this.entities(a, pk);
    }

    override escape(): boolean {
        if (!this.first) return false;
        this.first = null;
        return true;
    }

    override preview(): Shape[] {
        const g = this.first ? this.oh.drawing.geo(this.first.id) : undefined;
        return g ? [entityShape(this.oh.drawing, g)] : [];
    }
}

abstract class CutCornerTool extends CornerTool {
    protected d1 = '5';
    protected d2 = '5';

    protected distances(): ToolOption[] {
        return [{ key: 'd1', label: 'Distance 1', kind: 'number', value: this.d1 },
            { key: 'd2', label: 'Distance 2', kind: 'number', value: this.d2 }];
    }

    protected trimOption(): ToolOption {
        return { key: 'trim', label: 'Trim', kind: 'choice', value: this.trim, choices: YES_NO };
    }

    override setOption(key: string, value: string): string | null {
        if (key === 'd1' || key === 'd2') {
            const err = numberOption(this.oh, value, (v) => (v > 0 ? null : 'The distance must be greater than zero'));
            if (!err) {
                if (key === 'd1') this.d1 = value;
                else this.d2 = value;
            }
            return err;
        }
        if (key === 'trim') {
            if (value !== 'yes' && value !== 'no') return 'Trim is yes or no';
            this.trim = value;
            return null;
        }
        return super.setOption(key, value);
    }

    // `turned`: the first pick is the outgoing segment of a polyline corner.
    protected cut(turned = false): CornerCut {
        const c = { d1: this.oh.evalLen(this.d1), d2: this.oh.evalLen(this.d2), e1: this.d1, e2: this.d2 };
        return turned ? { d1: c.d2, d2: c.d1, e1: c.e2, e2: c.e1 } : c;
    }
}

// A fillet: round with a radius, or with two distances from the corner (elliptic).
export class RoundTool extends CutCornerTool {
    readonly id = 'rn';
    readonly label = 'Round';
    protected get wants(): readonly Want[] { return this.kind === 'r' ? ['lcc'] : ['line']; }
    private kind: 'r' | 'two' = 'r';
    private radius = '5';

    override options(): ToolOption[] {
        return [{ key: 'by', label: 'Fillet by', kind: 'choice', value: this.kind,
            choices: [{ id: 'r', label: 'Radius' }, { id: 'two', label: 'Two distances' }] },
        ...(this.kind === 'r' ? [{ key: 'r', label: 'Radius', kind: 'number', value: this.radius } as const] : this.distances()),
        this.trimOption()];
    }

    override setOption(key: string, value: string): string | null {
        if (key === 'by') {
            if (value !== 'r' && value !== 'two') return 'by is r or two';
            this.kind = value;
            return null;
        }
        if (key === 'r') {
            const err = numberOption(this.oh, value, (v) => (v > 0 ? null : 'The radius must be greater than zero'));
            if (!err) this.radius = value;
            return err;
        }
        return super.setOption(key, value);
    }

    override value(v: number): boolean {
        if (!(v > 0) || this.kind !== 'r') return false;
        this.radius = String(v);
        return true;
    }

    protected corner(polyId: Id, k: number, turned: boolean): void {
        const c = this.cut(turned), r = this.oh.evalLen(this.radius);
        this.oh.runEdit(this.label, (tx) => {
            polyCorner(tx, polyId, k, this.kind === 'r' ? { kind: 'round', r, expr: this.radius } : { kind: 'variable', ...c });
        });
    }

    protected entities(a: Pick, b: Pick): void {
        const r = this.oh.evalLen(this.radius), trim = this.trim === 'yes';
        this.oh.runEdit(this.label, (tx, pin) => {
            if (this.kind === 'r') roundEntities(tx, a, b, r, trim, pin, this.radius);
            else variableRound(tx, a, b, this.cut(), trim, pin);
        });
    }
}

export class ChamferTool extends CutCornerTool {
    readonly id = 'ch';
    readonly label = 'Chamfer';
    protected readonly wants: readonly Want[] = ['line'];

    override options(): ToolOption[] { return [...this.distances(), this.trimOption()]; }

    protected corner(polyId: Id, k: number, turned: boolean): void {
        this.oh.runEdit(this.label, (tx) => { polyCorner(tx, polyId, k, { kind: 'chamfer', ...this.cut(turned) }); });
    }

    protected entities(a: Pick, b: Pick): void {
        this.oh.runEdit(this.label, (tx, pin) => { chamferEntities(tx, a, b, this.cut(), this.trim === 'yes', pin); });
    }
}
