// QCAD modify tools on the selection (SPEC 6, ROADMAP Phase 4): Move/Copy MV, Rotate RO,
// Scale SZ, Mirror MI, Move and rotate MR, Rotate two R2, Align reference points AE,
// grid array AY and circular array AC. The tools collect points and values; the
// transform itself (with the constraint questions) runs through the editor's
// Transformer via `run`. No DOM.

import type { Shape } from '../core/geom';
import { apply, compose, IDENTITY, isIdentity, mirror, rotate, scale, transformShape, translate, type Affine } from '../core/transform';
import type { Pt } from '../core/types';
import { Tool, type ToolDialog, type ToolHost, type ToolOption } from './tool';

const DEG = Math.PI / 180;

export interface ModifyHost extends ToolHost {
    // Shapes of the selected entities (preview source).
    selectionShapes(): Shape[];
    selectionCenter(): Pt | null;
    selectionBox(): { minX: number; minY: number; maxX: number; maxY: number } | null;
    // Run a transform of the selection: in place (copies 0) or as copies. For several
    // different copy transforms pass `list` (arrays).
    runTransform(m: Affine, label: string, copies: number, list?: Affine[]): void;
}

const YES_NO = [{ id: 'no', label: 'No' }, { id: 'yes', label: 'Yes' }] as const;
const MAX_PREVIEW_COPIES = 50; // Live preview of multiple copies shows at most this many

// mm as short editable text in the display unit (3 decimals).
function numText(h: ToolHost, v: number): string {
    return String(Number(Number(h.lengthText(v)).toFixed(3)));
}

// A number option: the value must evaluate; `test` may refuse it.
function numberOpt(h: ToolHost, value: string, len: boolean, test?: (v: number) => string | null): string | null {
    try {
        const v = len ? h.evalLen(value) : h.evalExpr(value);
        if (!Number.isFinite(v)) return 'Not a number';
        return test ? test(v) : null;
    } catch (e) {
        return e instanceof Error ? e.message : String(e);
    }
}

const PIVOT_OPTIONS = (cx: string, cy: string, label: string): ToolOption[] => [
    { key: 'cx', label: label + ' X', kind: 'number', value: cx },
    { key: 'cy', label: label + ' Y', kind: 'number', value: cy },
];

// Copies in the options dialog (Phase 14, QCAD style): 0 copies moves the original.
const COPY_MODES = [{ id: 'delete', label: 'Delete original' }, { id: 'keep', label: 'Keep original' },
    { id: 'multi', label: 'Multiple copies' }] as const;

abstract class ModifyTool extends Tool {
    protected copies = '0';
    // Center of rotate / scale / mirror in the options dialog (display unit text); the
    // selection center at the start, a picked center point replaces it.
    protected cx: string;
    protected cy: string;

    constructor(protected readonly mh: ModifyHost) {
        super(mh);
        const c = mh.selectionCenter();
        this.cx = c ? numText(mh, c.x) : '0';
        this.cy = c ? numText(mh, c.y) : '0';
    }

    protected pivot(): Pt | null {
        try {
            const p = { x: this.mh.evalLen(this.cx), y: this.mh.evalLen(this.cy) };
            return Number.isFinite(p.x) && Number.isFinite(p.y) ? p : null;
        } catch {
            return null;
        }
    }

    protected setPivot(p: Pt): void {
        this.cx = numText(this.mh, p.x);
        this.cy = numText(this.mh, p.y);
    }

    private copyMode(): 'delete' | 'keep' | 'multi' {
        const n = this.nCopies();
        return n === 0 ? 'delete' : n === 1 ? 'keep' : 'multi';
    }

    // Transform the dialog's values give (null: not valid or no change).
    protected dialogTransform(): Affine | null { return null; }
    protected dialogPicture(): ToolDialog['picture'] { return 'move'; }
    // Option keys of the dialog's values (besides the copies).
    protected valueOptions(): ToolOption[] { return []; }
    protected setValueOption(_key: string, _value: string): string | null | undefined { return undefined; }

    override dialog(): ToolDialog | null {
        return { picture: this.dialogPicture(), hint: 'Or pick the points on the canvas', canApply: this.dialogTransform() !== null };
    }

    override applyDialog(): string | null {
        const m = this.dialogTransform();
        if (!m) return 'Check the values';
        this.done(m, this.label);
        return null;
    }

    protected nCopies(): number {
        try {
            return Math.max(0, Math.round(this.mh.evalExpr(this.copies)));
        } catch {
            return 0;
        }
    }

    override options(): ToolOption[] {
        return [...this.valueOptions(),
            { key: 'copy', label: 'Original', kind: 'choice', value: this.copyMode(), choices: COPY_MODES },
            { key: 'n', label: 'Copies', kind: 'number', value: this.copies }];
    }

    override setOption(key: string, value: string): string | null {
        const own = this.setValueOption(key, value);
        if (own !== undefined) return own;
        if (key === 'copy') {
            if (value === 'delete') this.copies = '0';
            else if (value === 'keep') this.copies = '1';
            else if (value === 'multi') this.copies = this.nCopies() >= 2 ? this.copies : '2';
            else return 'copy must be delete, keep or multi';
            return null;
        }
        if (key !== 'n') return super.setOption(key, value);
        try {
            const v = this.mh.evalExpr(value);
            if (!(v >= 0) || !Number.isFinite(v)) return 'Copies must be 0 or more';
        } catch (e) {
            return e instanceof Error ? e.message : String(e);
        }
        this.copies = value;
        return null;
    }

    // Transform under construction for the cursor (null: not enough input yet).
    protected abstract current(cursor: Pt | null): Affine | null;

    // The picks on the canvas win; before them the dialog's values are previewed (live).
    override preview(): Shape[] {
        const m = this.current(this.cursor) ?? this.dialogTransform();
        if (!m) return [];
        const src = this.mh.selectionShapes();
        const n = Math.min(this.nCopies(), MAX_PREVIEW_COPIES);
        if (n <= 1) return src.map((s) => transformShape(s, m));
        const out: Shape[] = [];
        let mi = IDENTITY;
        for (let i = 0; i < n; i++) {
            mi = compose(m, mi);
            for (const s of src) out.push(transformShape(s, mi));
        }
        return out;
    }

    protected done(m: Affine, label: string): void {
        this.mh.runTransform(m, label, this.nCopies());
        this.host.exitTool();
    }
}

// MV: reference point, then target point.
export class MoveTool extends ModifyTool {
    readonly id = 'mv';
    readonly label = 'Move / copy';
    private ref: Pt | null = null;
    private dx = '0';
    private dy = '0';
    protected override dialogPicture(): ToolDialog['picture'] { return 'move'; }
    protected override valueOptions(): ToolOption[] {
        return [{ key: 'dx', label: 'Distance X', kind: 'number', value: this.dx },
            { key: 'dy', label: 'Distance Y', kind: 'number', value: this.dy }];
    }
    protected override setValueOption(key: string, value: string): string | null | undefined {
        if (key !== 'dx' && key !== 'dy') return undefined;
        const err = numberOpt(this.mh, value, true);
        if (err === null) {
            if (key === 'dx') this.dx = value; else this.dy = value;
        }
        return err;
    }
    protected override dialogTransform(): Affine | null {
        try {
            const x = this.mh.evalLen(this.dx), y = this.mh.evalLen(this.dy);
            return Number.isFinite(x) && Number.isFinite(y) && (x !== 0 || y !== 0) ? translate(x, y) : null;
        } catch {
            return null;
        }
    }
    override applyDialog(): string | null {
        const m = this.dialogTransform();
        if (!m) return 'Type the distance';
        this.done(m, this.nCopies() ? 'Copy' : 'Move');
        return null;
    }
    get prompt(): string { return this.ref ? 'Specify target point' : 'Specify reference point'; }
    override base(): Pt | null { return this.ref; }
    protected current(c: Pt | null): Affine | null {
        return this.ref && c ? translate(c.x - this.ref.x, c.y - this.ref.y) : null;
    }
    point(p: Pt): void {
        if (!this.ref) {
            this.ref = p;
            return;
        }
        this.done(translate(p.x - this.ref.x, p.y - this.ref.y), this.nCopies() ? 'Copy' : 'Move');
    }
    override escape(): boolean {
        if (!this.ref) return false;
        this.ref = null;
        return true;
    }
    override readout(): string[] {
        if (!this.ref || !this.cursor) return [];
        return ['dX: ' + this.host.formatLength(this.cursor.x - this.ref.x), 'dY: ' + this.host.formatLength(this.cursor.y - this.ref.y)];
    }
}

// RO: center, then a typed angle or a reference point and a target point.
export class RotateTool extends ModifyTool {
    readonly id = 'ro';
    readonly label = 'Rotate';
    private c: Pt | null = null;
    private ref: Pt | null = null;
    private ang = '45';
    protected override dialogPicture(): ToolDialog['picture'] { return 'rotate'; }
    protected override valueOptions(): ToolOption[] {
        return [{ key: 'a', label: 'Angle', kind: 'number', value: this.ang }, ...PIVOT_OPTIONS(this.cx, this.cy, 'Center')];
    }
    protected override setValueOption(key: string, value: string): string | null | undefined {
        if (key !== 'a' && key !== 'cx' && key !== 'cy') return undefined;
        const err = numberOpt(this.mh, value, key !== 'a');
        if (err === null) {
            if (key === 'a') this.ang = value; else if (key === 'cx') this.cx = value; else this.cy = value;
        }
        return err;
    }
    protected override dialogTransform(): Affine | null {
        const p = this.pivot();
        try {
            const a = this.mh.evalExpr(this.ang);
            return p && Number.isFinite(a) && a % 360 !== 0 ? rotate(a * DEG, p) : null;
        } catch {
            return null;
        }
    }
    get prompt(): string {
        return !this.c ? 'Specify rotation center' : !this.ref ? 'Specify reference point or type the angle' : 'Specify target point';
    }
    override base(): Pt | null { return this.ref ?? this.c; }
    private angle(t: Pt): number {
        if (!this.c || !this.ref) return 0;
        return Math.atan2(t.y - this.c.y, t.x - this.c.x) - Math.atan2(this.ref.y - this.c.y, this.ref.x - this.c.x);
    }
    protected current(cur: Pt | null): Affine | null {
        return this.c && this.ref && cur ? rotate(this.angle(cur), this.c) : null;
    }
    point(p: Pt): void {
        if (!this.c) {
            this.c = p;
            this.setPivot(p); // The dialog's center follows the pick
        } else if (!this.ref) this.ref = p;
        else this.done(rotate(this.angle(p), this.c), 'Rotate');
    }
    override value(v: number): boolean {
        if (!this.c || this.ref) return false;
        this.done(rotate(v * DEG, this.c), 'Rotate');
        return true;
    }
    override escape(): boolean {
        if (this.ref) this.ref = null;
        else if (this.c) this.c = null;
        else return false;
        return true;
    }
    override readout(): string[] {
        return this.c && this.ref && this.cursor ? ['Angle: ' + this.host.formatAngle(this.angle(this.cursor))] : [];
    }
}

// SZ: base point, then a typed factor or a reference point and a target point.
export class ScaleTool extends ModifyTool {
    readonly id = 'sz';
    readonly label = 'Scale';
    private c: Pt | null = null;
    private ref: Pt | null = null;
    private f = '2';
    protected override dialogPicture(): ToolDialog['picture'] { return 'scale'; }
    protected override valueOptions(): ToolOption[] {
        return [{ key: 'f', label: 'Factor', kind: 'number', value: this.f }, ...PIVOT_OPTIONS(this.cx, this.cy, 'Base point')];
    }
    protected override setValueOption(key: string, value: string): string | null | undefined {
        if (key !== 'f' && key !== 'cx' && key !== 'cy') return undefined;
        const err = numberOpt(this.mh, value, key !== 'f', key === 'f' ? (v) => (v > 0 ? null : 'Factor must be greater than zero') : undefined);
        if (err === null) {
            if (key === 'f') this.f = value; else if (key === 'cx') this.cx = value; else this.cy = value;
        }
        return err;
    }
    protected override dialogTransform(): Affine | null {
        const p = this.pivot();
        try {
            const f = this.mh.evalExpr(this.f);
            return p && f > 0 && Number.isFinite(f) && f !== 1 ? scale(f, f, p) : null;
        } catch {
            return null;
        }
    }
    get prompt(): string {
        return !this.c ? 'Specify base point' : !this.ref ? 'Specify reference point or type the factor' : 'Specify target point';
    }
    override base(): Pt | null { return this.ref ?? this.c; }
    private factor(t: Pt): number {
        if (!this.c || !this.ref) return 1;
        const r = Math.hypot(this.ref.x - this.c.x, this.ref.y - this.c.y);
        return r > 0 ? Math.hypot(t.x - this.c.x, t.y - this.c.y) / r : 1;
    }
    protected current(cur: Pt | null): Affine | null {
        if (!this.c || !this.ref || !cur) return null;
        const f = this.factor(cur);
        return f > 0 ? scale(f, f, this.c) : null;
    }
    point(p: Pt): void {
        if (!this.c) {
            this.c = p;
            this.setPivot(p);
        } else if (!this.ref) {
            if (Math.hypot(p.x - this.c.x, p.y - this.c.y) === 0) this.host.message('Reference point must differ from the base point', 'error');
            else this.ref = p;
        } else {
            const f = this.factor(p);
            if (f > 0) this.done(scale(f, f, this.c), 'Scale');
        }
    }
    override value(v: number): boolean {
        if (!this.c || this.ref) return false;
        if (!(v > 0)) {
            this.host.message('Scale factor must be greater than zero', 'error');
            return true;
        }
        this.done(scale(v, v, this.c), 'Scale');
        return true;
    }
    override escape(): boolean {
        if (this.ref) this.ref = null;
        else if (this.c) this.c = null;
        else return false;
        return true;
    }
    override readout(): string[] {
        return this.c && this.ref && this.cursor ? ['Factor: ' + this.factor(this.cursor).toFixed(4)] : [];
    }
}

// MI: two points of the mirror line; option: keep the original.
export class MirrorTool extends ModifyTool {
    readonly id = 'mi';
    readonly label = 'Mirror';
    private a: Pt | null = null;
    private keep: 'no' | 'yes' = 'no';
    private axis = '90'; // Angle of the mirror line in the dialog (90: vertical line)
    get prompt(): string { return this.a ? 'Specify second point of the mirror line' : 'Specify first point of the mirror line'; }
    protected override dialogPicture(): ToolDialog['picture'] { return 'mirror'; }
    protected override dialogTransform(): Affine | null {
        const p = this.pivot();
        try {
            const a = this.mh.evalExpr(this.axis) * DEG;
            return p && Number.isFinite(a) ? mirror(p, { x: p.x + Math.cos(a), y: p.y + Math.sin(a) }) : null;
        } catch {
            return null;
        }
    }
    override applyDialog(): string | null {
        const m = this.dialogTransform();
        if (!m) return 'Check the values';
        this.mh.runTransform(m, 'Mirror', this.keep === 'yes' ? 1 : 0);
        this.host.exitTool();
        return null;
    }
    override base(): Pt | null { return this.a; }
    protected current(cur: Pt | null): Affine | null {
        return this.a && cur && (cur.x !== this.a.x || cur.y !== this.a.y) ? mirror(this.a, cur) : null;
    }
    point(p: Pt): void {
        if (!this.a) {
            this.a = p;
            this.setPivot(p);
            return;
        }
        if (p.x === this.a.x && p.y === this.a.y) return;
        this.mh.runTransform(mirror(this.a, p), 'Mirror', this.keep === 'yes' ? 1 : 0);
        this.host.exitTool();
    }
    override options(): ToolOption[] {
        return [{ key: 'a', label: 'Line angle', kind: 'number', value: this.axis }, ...PIVOT_OPTIONS(this.cx, this.cy, 'Through'),
            { key: 'k', label: 'Keep original', kind: 'choice', value: this.keep, choices: YES_NO }];
    }
    override setOption(key: string, value: string): string | null {
        if (key === 'a' || key === 'cx' || key === 'cy') {
            const err = numberOpt(this.mh, value, key !== 'a');
            if (err === null) {
                if (key === 'a') this.axis = value; else if (key === 'cx') this.cx = value; else this.cy = value;
            }
            return err;
        }
        if (key !== 'k') return super.setOption(key, value);
        if (value !== 'yes' && value !== 'no') return 'k must be yes or no';
        this.keep = value;
        return null;
    }
    override escape(): boolean {
        if (!this.a) return false;
        this.a = null;
        return true;
    }
}

// MR: reference point, target point, then a typed angle (or a point giving the angle
// around the target).
export class MoveRotateTool extends ModifyTool {
    readonly id = 'mr';
    readonly label = 'Move and rotate';
    private ref: Pt | null = null;
    private tgt: Pt | null = null;
    get prompt(): string {
        return !this.ref ? 'Specify reference point' : !this.tgt ? 'Specify target point' : 'Type the angle or specify a point for it';
    }
    override base(): Pt | null { return this.tgt ?? this.ref; }
    private m(ang: number): Affine | null {
        if (!this.ref || !this.tgt) return null;
        return compose(rotate(ang, this.tgt), translate(this.tgt.x - this.ref.x, this.tgt.y - this.ref.y));
    }
    protected current(cur: Pt | null): Affine | null {
        if (!this.ref || !cur) return null;
        if (!this.tgt) return translate(cur.x - this.ref.x, cur.y - this.ref.y);
        return this.m(Math.atan2(cur.y - this.tgt.y, cur.x - this.tgt.x));
    }
    point(p: Pt): void {
        if (!this.ref) this.ref = p;
        else if (!this.tgt) this.tgt = p;
        else {
            const m = this.m(Math.atan2(p.y - this.tgt.y, p.x - this.tgt.x));
            if (m) this.done(m, 'Move and rotate');
        }
    }
    override value(v: number): boolean {
        const m = this.tgt ? this.m(v * DEG) : null;
        if (!m) return false;
        this.done(m, 'Move and rotate');
        return true;
    }
    override escape(): boolean {
        if (this.tgt) this.tgt = null;
        else if (this.ref) this.ref = null;
        else return false;
        return true;
    }
}

// R2: rotate about a first center, then about a second center (which moves with the
// first rotation). Centers and angles are in the options dialog with a live preview
// (owner 2026-12-15); centers can be picked and the angles typed one after the other.
export class RotateTwoTool extends ModifyTool {
    readonly id = 'r2';
    readonly label = 'Rotate two';
    private picked = 0; // Centers picked on the canvas
    private typed = false; // The first angle was typed
    private a1 = '45';
    private a2 = '-45';
    private dx: string;
    private dy: string;
    constructor(mh: ModifyHost) {
        super(mh);
        const b = mh.selectionBox();
        this.dx = b ? numText(mh, b.maxX) : this.cx;
        this.dy = b ? numText(mh, (b.minY + b.maxY) / 2) : this.cy;
    }
    get prompt(): string {
        return this.picked === 0 ? 'Specify first rotation center' : this.picked === 1 ? 'Specify second rotation center'
            : !this.typed ? 'Type the angle around the first center, or use the dialog' : 'Type the angle around the second center';
    }
    private centers(): [Pt, Pt] | null {
        const c1 = this.pivot();
        try {
            const c2 = { x: this.mh.evalLen(this.dx), y: this.mh.evalLen(this.dy) };
            return c1 && Number.isFinite(c2.x) && Number.isFinite(c2.y) ? [c1, c2] : null;
        } catch {
            return null;
        }
    }
    override base(): Pt | null {
        const c = this.centers();
        return c && this.picked ? c[this.picked === 1 ? 0 : 1] : null;
    }
    protected override dialogPicture(): ToolDialog['picture'] { return 'rotate2'; }
    protected override valueOptions(): ToolOption[] {
        return [...PIVOT_OPTIONS(this.cx, this.cy, 'Center 1'), { key: 'a1', label: 'Angle 1', kind: 'number', value: this.a1 },
            { key: 'dx', label: 'Center 2 X', kind: 'number', value: this.dx }, { key: 'dy', label: 'Center 2 Y', kind: 'number', value: this.dy },
            { key: 'a2', label: 'Angle 2', kind: 'number', value: this.a2 }];
    }
    protected override setValueOption(key: string, value: string): string | null | undefined {
        if (key !== 'a1' && key !== 'a2' && key !== 'cx' && key !== 'cy' && key !== 'dx' && key !== 'dy') return undefined;
        const err = numberOpt(this.mh, value, !key.startsWith('a'));
        if (err === null) this[key] = value;
        return err;
    }
    protected override dialogTransform(): Affine | null {
        const c = this.centers();
        if (!c) return null;
        try {
            const r1 = rotate(this.mh.evalExpr(this.a1) * DEG, c[0]);
            const m = compose(rotate(this.mh.evalExpr(this.a2) * DEG, apply(r1, c[1])), r1);
            return Number.isFinite(m.e + m.f) && !isIdentity(m) ? m : null;
        } catch {
            return null;
        }
    }
    protected current(): Affine | null { return null; } // The dialog's values are the preview
    // The arms between the centers: before and after the first rotation.
    override dashed(): Shape[] {
        const c = this.centers();
        if (!c) return [];
        try {
            const to = apply(rotate(this.mh.evalExpr(this.a1) * DEG, c[0]), c[1]);
            return [{ k: 'seg', a: c[0], b: c[1] }, { k: 'seg', a: c[0], b: to }];
        } catch {
            return [];
        }
    }
    override get wantsPoint(): boolean { return this.picked < 2; }
    point(p: Pt): void {
        if (this.picked === 0) this.setPivot(p);
        else {
            this.dx = numText(this.mh, p.x);
            this.dy = numText(this.mh, p.y);
        }
        this.picked++;
    }
    override value(v: number): boolean {
        if (this.picked < 2) return false;
        if (!this.typed) {
            this.a1 = String(v);
            this.typed = true;
            return true;
        }
        this.a2 = String(v);
        const m = this.dialogTransform();
        if (m) this.done(m, 'Rotate two'); else this.host.exitTool();
        return true;
    }
    override escape(): boolean {
        if (this.typed) this.typed = false;
        else if (this.picked) this.picked--;
        else return false;
        return true;
    }
}

// AE: source point 1, target point 1, source point 2, target point 2. The selection
// moves so source 1 lands on target 1 and turns so the source direction matches the
// target direction; option: scale so the distances match too.
export class AlignRefTool extends ModifyTool {
    readonly id = 'ae';
    readonly label = 'Align reference points';
    private pts: Pt[] = [];
    private scaleIt: 'no' | 'yes' = 'no';
    get prompt(): string {
        return ['Specify first source point', 'Specify first target point', 'Specify second source point',
            'Specify second target point'][this.pts.length] ?? '';
    }
    override base(): Pt | null { return this.pts.at(-1) ?? null; }
    private m(t2: Pt): Affine | null {
        const [s1, t1, s2] = this.pts;
        if (!s1 || !t1 || !s2) return null;
        const a = Math.atan2(t2.y - t1.y, t2.x - t1.x) - Math.atan2(s2.y - s1.y, s2.x - s1.x);
        const ds = Math.hypot(s2.x - s1.x, s2.y - s1.y), dt = Math.hypot(t2.x - t1.x, t2.y - t1.y);
        let m = compose(rotate(a, t1), translate(t1.x - s1.x, t1.y - s1.y));
        if (this.scaleIt === 'yes' && ds > 0 && dt > 0) m = compose(scale(dt / ds, dt / ds, t1), m);
        return m;
    }
    protected current(cur: Pt | null): Affine | null {
        const [s1, t1] = this.pts;
        if (this.pts.length === 3 && cur) return this.m(cur);
        if (this.pts.length >= 1 && s1 && (t1 ?? cur)) {
            const t = t1 ?? cur ?? s1;
            return translate(t.x - s1.x, t.y - s1.y);
        }
        return null;
    }
    // Dashed: which source point goes to which target point (owner 2026-12-15).
    override dashed(): Shape[] {
        const all = this.cursor ? [...this.pts, this.cursor] : this.pts;
        const out: Shape[] = [];
        for (let i = 0; i + 1 < all.length; i += 2) {
            const a = all[i], b = all[i + 1];
            if (a && b) out.push({ k: 'seg', a, b });
        }
        return out;
    }
    point(p: Pt): void {
        if (this.pts.length < 3) {
            this.pts.push(p);
            return;
        }
        const m = this.m(p);
        if (m) this.done(m, 'Align reference points');
    }
    override options(): ToolOption[] {
        return [...super.options(), { key: 's', label: 'Scale', kind: 'choice', value: this.scaleIt, choices: YES_NO }];
    }
    override setOption(key: string, value: string): string | null {
        if (key !== 's') return super.setOption(key, value);
        if (value !== 'yes' && value !== 'no') return 's must be yes or no';
        this.scaleIt = value;
        return null;
    }
    override escape(): boolean {
        if (this.pts.length === 0) return false;
        this.pts.pop();
        return true;
    }
}

// AY: grid array of copies. Options: rows, columns, spacing (center to center); Enter
// creates it. The original is the bottom-left item.
export class GridArrayTool extends Tool {
    readonly id = 'ay';
    readonly label = 'Grid array';
    private rows = '2';
    private cols = '3';
    private dx: string;
    private dy: string;

    constructor(private readonly mh: ModifyHost) {
        super(mh);
        const b = mh.selectionBox();
        const fmt = (v: number): string => String(Number(Number(mh.lengthText(v)).toFixed(3)));
        this.dx = fmt(b ? b.maxX - b.minX + 5 : 10);
        this.dy = fmt(b ? b.maxY - b.minY + 5 : 10);
    }

    get prompt(): string { return 'Set rows, columns and spacing; Enter creates the array'; }
    override get wantsPoint(): boolean { return false; }
    point(): void { /* Options only */ }

    private grid(): Affine[] | null {
        try {
            const r = Math.round(this.mh.evalExpr(this.rows)), c = Math.round(this.mh.evalExpr(this.cols));
            const dx = this.mh.evalLen(this.dx), dy = this.mh.evalLen(this.dy);
            if (!(r >= 1 && c >= 1) || r * c > MAX_ARRAY) return null;
            const out: Affine[] = [];
            for (let i = 0; i < r; i++) for (let j = 0; j < c; j++) if (i || j) out.push(translate(j * dx, i * dy));
            return out;
        } catch {
            return null;
        }
    }

    override options(): ToolOption[] {
        return [{ key: 'r', label: 'Rows', kind: 'number', value: this.rows },
            { key: 'c', label: 'Columns', kind: 'number', value: this.cols },
            { key: 'dx', label: 'X spacing', kind: 'number', value: this.dx },
            { key: 'dy', label: 'Y spacing', kind: 'number', value: this.dy }];
    }

    override setOption(key: string, value: string): string | null {
        if (!['r', 'c', 'dx', 'dy'].includes(key)) return super.setOption(key, value);
        let v: number;
        try {
            v = this.mh.evalExpr(value);
        } catch (e) {
            return e instanceof Error ? e.message : String(e);
        }
        if ((key === 'r' || key === 'c') && !(Math.round(v) >= 1)) return 'Rows and columns must be 1 or more';
        if (key === 'r') this.rows = value;
        else if (key === 'c') this.cols = value;
        else if (key === 'dx') this.dx = value;
        else this.dy = value;
        return null;
    }

    override preview(): Shape[] {
        const g = this.grid() ?? [];
        const src = this.mh.selectionShapes();
        return g.flatMap((m) => src.map((s) => transformShape(s, m)));
    }

    override enter(): boolean {
        const err = this.applyDialog();
        if (err) this.host.message(err, 'error');
        return true;
    }

    override dialog(): ToolDialog | null {
        return { picture: 'grid', hint: 'The original is the bottom-left item', canApply: this.grid() !== null };
    }

    override applyDialog(): string | null {
        const g = this.grid();
        if (!g) return 'Check rows, columns and spacing (at most ' + MAX_ARRAY + ' items)';
        if (g.length) this.mh.runTransform(IDENTITY, 'Grid array', g.length, g);
        this.host.exitTool();
        return null;
    }
}

// AC: circular array around a center point. Options: count (with the original) and
// total angle (360 = full circle, equal steps; otherwise first to last item).
export class CircularArrayTool extends Tool {
    readonly id = 'ac';
    readonly label = 'Circular array';
    private count = '6';
    private angle = '360';
    private cx: string;
    private cy: string;
    private typedCenter = false; // The dialog's center was typed: preview there, not at the cursor

    constructor(private readonly mh: ModifyHost) {
        super(mh);
        const c = mh.selectionCenter();
        const b = mh.selectionBox();
        // Default center: below the selection by its height, so the default array is visible.
        this.cx = c ? numText(mh, c.x) : '0';
        this.cy = c && b ? numText(mh, b.minY - Math.max(b.maxY - b.minY, b.maxX - b.minX, 1)) : '0';
    }

    private center(): Pt | null {
        try {
            const p = { x: this.mh.evalLen(this.cx), y: this.mh.evalLen(this.cy) };
            return Number.isFinite(p.x) && Number.isFinite(p.y) ? p : null;
        } catch {
            return null;
        }
    }

    override dialog(): ToolDialog | null {
        const c = this.center();
        return { picture: 'circular', hint: 'Or click the center on the canvas',
            canApply: c !== null && this.steps(c) !== null };
    }

    override applyDialog(): string | null {
        const c = this.center();
        const s = c ? this.steps(c) : null;
        if (!s) return 'Count must be 2 to ' + MAX_ARRAY;
        this.mh.runTransform(IDENTITY, 'Circular array', s.length, s);
        this.host.exitTool();
        return null;
    }

    get prompt(): string { return 'Specify the center of the array'; }

    private steps(c: Pt): Affine[] | null {
        try {
            const n = Math.round(this.mh.evalExpr(this.count));
            const total = this.mh.evalExpr(this.angle);
            if (!(n >= 2) || n > MAX_ARRAY) return null;
            const full = Math.abs(Math.abs(total) - 360) < 1e-9;
            const step = (full ? total / n : total / (n - 1)) * DEG;
            const out: Affine[] = [];
            for (let i = 1; i < n; i++) out.push(rotate(i * step, c));
            return out;
        } catch {
            return null;
        }
    }

    point(p: Pt): void {
        const s = this.steps(p);
        if (!s) {
            this.host.message('Count must be 2 to ' + MAX_ARRAY, 'error');
            return;
        }
        this.mh.runTransform(IDENTITY, 'Circular array', s.length, s);
        this.host.exitTool();
    }

    override options(): ToolOption[] {
        return [{ key: 'n', label: 'Count', kind: 'number', value: this.count },
            { key: 'a', label: 'Total angle', kind: 'number', value: this.angle }, ...PIVOT_OPTIONS(this.cx, this.cy, 'Center')];
    }

    override setOption(key: string, value: string): string | null {
        if (key === 'cx' || key === 'cy') {
            const err = numberOpt(this.mh, value, true);
            if (err === null) {
                if (key === 'cx') this.cx = value; else this.cy = value;
                this.typedCenter = true;
            }
            return err;
        }
        if (key !== 'n' && key !== 'a') return super.setOption(key, value);
        let v: number;
        try {
            v = this.mh.evalExpr(value);
        } catch (e) {
            return e instanceof Error ? e.message : String(e);
        }
        if (key === 'n' && !(Math.round(v) >= 2)) return 'Count must be 2 or more';
        if (key === 'n') this.count = value; else this.angle = value;
        return null;
    }

    override preview(): Shape[] {
        const c = this.typedCenter || !this.cursor ? this.center() : this.cursor;
        if (!c) return [];
        const src = this.mh.selectionShapes();
        return (this.steps(c) ?? []).flatMap((m) => src.map((s) => transformShape(s, m)));
    }
}

export const MAX_ARRAY = 2500;
