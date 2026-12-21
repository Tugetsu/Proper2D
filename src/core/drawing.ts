// Document model: single source of truth. Every change goes through transact(), which
// records the before/after state of each touched record for undo/redo.

import type { Grown } from './autoconstrain';
import {
    constraintEntityRefs, constraintPointRefs, constraintProblem, remapConstraintPoints, type Constraint,
    type NewConstraint,
} from './constraints';
import {
    DEFAULT_ATTRS, entityPointIds, remapEntityPoints, segView, type Attrs, type Element, type Entity, type EntityType,
    type Group, type Id, type ImageEnt, type ImageRec, type Layer, type Param, type Part, type PartRefEnt, type PolylineEnt, type PolySeg, type Pt,
    RESERVED_ENTS, RESERVED_POINTS, type Settings, type SolverPoint, type TextEnt,
} from './types';

export const UNDO_LIMIT = 500;
const CHANGE_LOG = 8192; // Changed record keys kept for incremental caches
export const LAYER0_NAME = '0';

// Entity without id; attributes optional (defaults: ByLayer, current layer).
type Geo<E> = Omit<E, 'id' | keyof Attrs>;
// Polyline segment without a fixed id: a new id is given when it is missing or in use.
export type NewSeg = { id?: Id; k: 'line' } | { id?: Id; k: 'arc'; c: Id; ccw: boolean } | { id?: Id; k: 'cubic'; h1: Id; h2: Id };
export type NewPolyline = Geo<Omit<PolylineEnt, 'segs'>> & { segs: NewSeg[] } & Partial<Attrs>;
export type NewEntity = { [K in Exclude<EntityType, 'polyline'>]: Geo<Extract<Entity, { type: K }>> & Partial<Attrs> }[
    Exclude<EntityType, 'polyline'>] | NewPolyline;

// Entity record without its id, for re-inserting a copy.
export function entityTemplate(e: Readonly<Entity>): NewEntity {
    const c: Partial<Entity> = { ...e };
    delete c.id;
    return c as NewEntity; // Same fields as e minus id; TS cannot narrow the union through delete
}

// Fields an update may change (type and id never change).
export type EntityPatch = Partial<Attrs> & Partial<Record<'p' | 'p1' | 'p2' | 'c' | 's' | 'e' | 'm', Id>> & { r?: number }
    & { v?: Id[]; segs?: NewSeg[]; closed?: boolean } // Polyline fields
    & { ratio?: number } // Ellipse
    & { degree?: number; poles?: Id[]; knots?: number[]; weights?: number[]; fit?: Pt[] | null } // Spline
    & Partial<Pick<TextEnt, 'text' | 'font' | 'fontKind' | 'height' | 'angle' | 'spacing' | 'lineSpacing' | 'halign'
        | 'valign'>> // Text
    & Partial<Pick<PartRefEnt, 'part' | 'b' | 'd' | 'scale' | 'mirror' | 'overrides' | 'distort'>> // Part instance
    & Partial<Pick<ImageEnt, 'image' | 'ax' | 'ay' | 'opacity' | 'brightness' | 'contrast' | 'invert'>>; // Image

type Rec =
    | { kind: 'point'; id: Id; v: SolverPoint | null }
    | { kind: 'entity'; id: Id; v: Entity | null }
    | { kind: 'layer'; id: Id; v: Layer | null }
    | { kind: 'constraint'; id: Id; v: Constraint | null }
    | { kind: 'group'; id: Id; v: Group | null }
    | { kind: 'part'; id: Id; v: Part | null }
    | { kind: 'image'; id: Id; v: ImageRec | null }
    | { kind: 'order'; id: 0; v: Id[] }
    | { kind: 'params'; id: 0; v: Param[] }
    | { kind: 'settings'; id: 0; v: Settings };

interface Change {
    key: string;
    before: Rec;
    after: Rec;
}

export interface HistoryEntry {
    seq: number;
    label: string;
    changes: Change[];
}

export type ChangeKind = 'commit' | 'undo' | 'redo' | 'load' | 'saved';
export type Listener = (kind: ChangeKind, label: string) => void;

// Runs at the end of every transaction that changed something (after the integrity
// check), inside the transaction: it may change more (the solver writes solved
// positions) or throw to roll everything back.
export type CommitHook = (tx: Tx, label: string, opts: TransactOptions) => void;

export interface TransactOptions {
    hook?: boolean; // false: skip the commit hook (interactive drag previews)
    auto?: boolean; // Draw tool commit: the hook may add auto-constraints to new entities
    grown?: Grown[]; // With auto: what the polyline tool drew (filled while the change runs)
    enable?: readonly Id[]; // Constraints enabled by this change (they win like new ones)
    pin?: readonly Id[]; // Points the solver must not move in this commit (transformed selection)
    keepSizes?: boolean; // With pin: circles, arcs and ellipses connected to them keep their size
    soft?: boolean; // Auto-constrain command: added constraints that conflict or are redundant are dropped
}

export interface DrawingData {
    settings: Settings;
    layers: Layer[];
    params: Param[];
    points: SolverPoint[];
    entities: Entity[]; // In draw order
    constraints: Constraint[];
    groups?: Group[];
    parts?: Part[];
    images?: ImageRec[];
    nextId?: Id; // First id never used in this file (ids of deleted records are not used again)
    savedAt?: number; // ms of the last save of the file (smart text =.saved)
}

export interface DrawingOptions {
    // Part definitions not found in this drawing are looked up here (the drawing that
    // holds the part being evaluated or edited).
    partsFrom?: Drawing;
    // This drawing is the content of that part (being edited): instances of it, or of
    // parts that contain it, would be a cycle.
    editingPart?: Id;
    axes?: boolean; // A new drawing: false = without the axes and the origin (application preference)
}

const clone = <T>(v: T): T => structuredClone(v);

export function defaultLayer0(id: Id): Layer {
    return {
        id, name: LAYER0_NAME, parent: null, color: '#ffffff', linetype: 'CONTINUOUS', lineweight: 0.25,
        visible: true, frozen: false, locked: false, export: true, construction: false,
    };
}

export class Drawing {
    private pts = new Map<Id, SolverPoint>();
    private ents = new Map<Id, Entity>();
    private order: Id[] = [];
    private lays = new Map<Id, Layer>();
    private cons = new Map<Id, Constraint>();
    private grps = new Map<Id, Group>();
    private prts = new Map<Id, Part>();
    private imgs = new Map<Id, ImageRec>();
    private prms: Param[] = [];
    private sets: Settings;
    private nextIdValue = 1;

    private undoStack: HistoryEntry[] = [];
    private redoStack: HistoryEntry[] = [];
    private seqCounter = 0;
    private baseSeq = 0; // Seq of the state below the oldest undo entry
    private savedSeq = 0;
    private listeners = new Set<Listener>();
    private active: Map<string, Change> | null = null;
    private hook: CommitHook | null = null;
    private segIndex: Map<Id, { poly: Id; i: number }> | null = null; // Segment id -> polyline (cache)
    // Every change of a record (also inside a transaction, on rollback, undo and redo):
    // a revision number and the latest changed record keys, for caches kept up to date
    // incrementally (the spatial index).
    private rev = 0;
    private log: { rev: number; key: string }[] = [];

    // ms of the last save of the file, null: never saved. Not part of undo: Save sets it.
    savedAt: number | null = null;

    readonly partsFrom: Drawing | null;
    readonly editingPart: Id | null;

    constructor(data?: DrawingData, opts: DrawingOptions = {}) {
        this.partsFrom = opts.partsFrom ?? null;
        this.editingPart = opts.editingPart ?? null;
        if (data) {
            this.sets = clone(data.settings);
            this.savedAt = data.savedAt ?? null;
            for (const l of data.layers) this.lays.set(l.id, clone(l));
            this.prms = clone(data.params);
            for (const p of data.points) this.pts.set(p.id, clone(p));
            for (const e of data.entities) {
                this.ents.set(e.id, clone(e));
                this.order.push(e.id);
            }
            for (const c of data.constraints) this.cons.set(c.id, clone(c));
            for (const g of data.groups ?? []) this.grps.set(g.id, clone(g));
            for (const p of data.parts ?? []) this.prts.set(p.id, clone(p));
            for (const m of data.images ?? []) this.imgs.set(m.id, clone(m));
            let max = 0;
            for (const m of [this.pts, this.ents, this.lays, this.cons, this.grps, this.prts, this.imgs]) {
                for (const id of m.keys()) max = Math.max(max, id);
            }
            for (const id of this.segMap().keys()) max = Math.max(max, id);
            this.nextIdValue = Math.max(max + 1, data.nextId ?? 1);
            this.checkIntegrity();
        } else {
            const l0 = defaultLayer0(this.nextIdValue++);
            this.lays.set(l0.id, l0);
            this.sets = { precision: 3, anglePrecision: 3, unit: 'mm', grid: 0, currentLayer: l0.id, ltscale: 1, fonts: [], layerStates: [],
                ...(opts.axes === false ? { axes: false } : {}) };
        }
    }

    // ---- read access (records are frozen copies' views; do not mutate) ----

    get points(): ReadonlyMap<Id, Readonly<SolverPoint>> { return this.pts; }
    get layers(): ReadonlyMap<Id, Readonly<Layer>> { return this.lays; }
    get params(): readonly Readonly<Param>[] { return this.prms; }
    get settings(): Readonly<Settings> { return this.sets; }
    get nextId(): Id { return this.nextIdValue; }

    // True when the next free id does not follow from the records (the newest ones were
    // deleted): the file then stores it.
    get nextIdNeeded(): boolean {
        let max = 0;
        for (const m of [this.pts, this.ents, this.lays, this.cons, this.grps, this.prts, this.segMap()]) {
            for (const id of m.keys()) max = Math.max(max, id);
        }
        for (const m of this.usedImages()) max = Math.max(max, m.id);
        return this.nextIdValue > max + 1;
    }

    entity(id: Id): Readonly<Entity> | undefined { return this.ents.get(id); }

    // Entity, a polyline segment seen as a line or arc, or an axis (what constraints refer to).
    geo(id: Id): Readonly<Entity> | undefined {
        const e = this.ents.get(id);
        if (e) return e;
        const s = this.segMap().get(id);
        const p = s ? this.ents.get(s.poly) : undefined;
        return s && p?.type === 'polyline' ? segView(p, s.i) : RESERVED_ENTS.get(id);
    }

    // Polyline and index of a segment id.
    segment(id: Id): { poly: Readonly<PolylineEnt>; i: number } | undefined {
        const s = this.segMap().get(id);
        const p = s ? this.ents.get(s.poly) : undefined;
        return s && p?.type === 'polyline' ? { poly: p, i: s.i } : undefined;
    }

    // Entity that holds an element id (itself, or the polyline of a segment).
    ownerOf(id: Id): Id {
        return this.segMap().get(id)?.poly ?? id;
    }

    // Curves (entities, polyline arcs as arcs) with this center or end point (the solver
    // looks up mirrored arcs), kept per drawing state.
    private curveCache: { rev: number; at: Map<Id, Readonly<Element>[]> } | null = null;
    curvesAt(point: Id): readonly Readonly<Element>[] {
        if (this.curveCache?.rev !== this.changeRev) {
            const at = new Map<Id, Readonly<Element>[]>();
            for (const e of this.elements()) {
                if (e.type !== 'arc' && e.type !== 'ellipseArc') continue;
                for (const p of entityPointIds(e)) {
                    const l = at.get(p);
                    if (l) l.push(e); else at.set(p, [e]);
                }
            }
            this.curveCache = { rev: this.changeRev, at };
        }
        return this.curveCache.at.get(point) ?? [];
    }

    // Geometric elements in draw order: polylines are replaced by their segment views.
    *elements(): IterableIterator<Readonly<Element>> {
        for (const e of this.entities()) {
            if (e.type === 'polyline') {
                for (let i = 0; i < e.segs.length; i++) yield segView(e, i);
            } else {
                yield e;
            }
        }
    }

    private segMap(): Map<Id, { poly: Id; i: number }> {
        if (!this.segIndex) {
            const m = new Map<Id, { poly: Id; i: number }>();
            for (const e of this.ents.values()) {
                if (e.type === 'polyline') e.segs.forEach((g: PolySeg, i) => m.set(g.id, { poly: e.id, i }));
            }
            this.segIndex = m;
        }
        return this.segIndex;
    }

    // Is an id used by any record (entities, segments, points, layers, constraints, groups)?
    /** @internal */
    idInUse(id: Id): boolean {
        return this.ents.has(id) || this.pts.has(id) || this.lays.has(id) || this.cons.has(id) || this.grps.has(id)
            || this.prts.has(id) || this.imgs.has(id) || this.segMap().has(id);
    }

    // Bitmap record (SPEC 12).
    // A pasted drawing goes in as a part whose images are already in the drawing it belongs to.
    image(id: Id): Readonly<ImageRec> | undefined { return this.imgs.get(id) ?? this.partsFrom?.image(id); }

    // Bitmap records used by image entities, in id order (unused ones are not saved).
    usedImages(): Readonly<ImageRec>[] {
        const used = new Set<Id>();
        for (const e of this.ents.values()) if (e.type === 'image') used.add(e.image);
        return [...this.imgs.values()].filter((m) => used.has(m.id)).sort((a, b) => a.id - b.id);
    }
    // A point record, or the origin or a point of an axis (reserved ids).
    point(id: Id): Readonly<SolverPoint> | undefined { return this.pts.get(id) ?? RESERVED_POINTS.get(id); }
    layer(id: Id): Readonly<Layer> | undefined { return this.lays.get(id); }
    constraint(id: Id): Readonly<Constraint> | undefined { return this.cons.get(id); }
    group(id: Id): Readonly<Group> | undefined { return this.grps.get(id); }

    // Part definition: this drawing's own, else the one of the drawing it belongs to.
    part(id: Id): Readonly<Part> | undefined { return this.prts.get(id) ?? this.partsFrom?.part(id); }

    // This drawing's own part definitions in id order.
    parts(): Readonly<Part>[] { return [...this.prts.values()].sort((a, b) => a.id - b.id); }

    // Parts used (directly or nested) by a part, itself not included.
    partDeps(id: Id): Set<Id> {
        const out = new Set<Id>();
        const walk = (pid: Id): void => {
            for (const e of this.part(pid)?.content.entities ?? []) {
                if (e.type !== 'partRef' || out.has(e.part)) continue;
                out.add(e.part);
                walk(e.part);
            }
        };
        walk(id);
        return out;
    }

    // Groups in id order.
    groups(): Readonly<Group>[] { return [...this.grps.values()].sort((a, b) => a.id - b.id); }

    // The group that directly contains an entity or group, or null.
    parentGroup(id: Id): Id | null {
        for (const g of this.grps.values()) if (g.members.includes(id)) return g.id;
        return null;
    }

    // The outermost group containing an entity or group (itself when it is a top-level
    // group), or null for an ungrouped entity.
    topGroup(id: Id): Id | null {
        let top: Id | null = this.grps.has(id) ? id : null;
        let cur = id;
        for (let p = this.parentGroup(cur); p !== null; p = this.parentGroup(cur)) {
            top = p;
            cur = p;
        }
        return top;
    }

    // All entities in a group, nested groups included, in draw order.
    groupEntities(id: Id): Id[] {
        const out = new Set<Id>();
        const walk = (g: Id): void => {
            for (const m of this.grps.get(g)?.members ?? []) {
                if (this.grps.has(m)) walk(m); else out.add(m);
            }
        };
        walk(id);
        return this.order.filter((e) => out.has(e));
    }
    get entityCount(): number { return this.order.length; }
    get constraintCount(): number { return this.cons.size; }

    // Constraints in id (creation) order.
    constraints(): Readonly<Constraint>[] { return [...this.cons.values()].sort((a, b) => a.id - b.id); }

    // Entities in draw order.
    *entities(): IterableIterator<Readonly<Entity>> {
        for (const id of this.order) {
            const e = this.ents.get(id);
            if (e) yield e;
        }
    }

    entityIds(): readonly Id[] { return this.order; }

    layerByName(name: string): Readonly<Layer> | undefined {
        for (const l of this.lays.values()) if (l.name === name) return l;
        return undefined;
    }

    layer0(): Readonly<Layer> {
        const l = this.layerByName(LAYER0_NAME);
        if (!l) throw new Error('Layer 0 missing');
        return l;
    }

    toData(): DrawingData {
        return clone({
            settings: this.sets,
            layers: [...this.lays.values()],
            params: this.prms,
            points: [...this.pts.values()].sort((a, b) => a.id - b.id),
            entities: [...this.entities()],
            constraints: this.constraints(),
            groups: this.groups(),
            parts: this.parts(),
            images: this.usedImages(),
            ...(this.savedAt !== null ? { savedAt: this.savedAt } : {}),
        });
    }

    // ---- history ----

    get canUndo(): boolean { return this.undoStack.length > 0; }
    get canRedo(): boolean { return this.redoStack.length > 0; }
    get undoLabel(): string | null { return this.undoStack.at(-1)?.label ?? null; }
    get redoLabel(): string | null { return this.redoStack.at(-1)?.label ?? null; }
    get undoDepth(): number { return this.undoStack.length; }
    get redoDepth(): number { return this.redoStack.length; }

    // Changes with every committed transaction, undo and redo (also at the undo limit).
    get revision(): number { return this.currentSeq; }

    private get currentSeq(): number { return this.undoStack.at(-1)?.seq ?? this.baseSeq; }
    get dirty(): boolean { return this.currentSeq !== this.savedSeq; }
    // Identity of the current state: changes on commit, undo and redo.
    get seq(): number { return this.currentSeq; }

    markSaved(): void {
        this.savedSeq = this.currentSeq;
        this.emit('saved', '');
    }

    // Make the current state count as unsaved (e.g. a recovered drawing).
    markUnsaved(): void {
        this.savedSeq = -1;
        this.emit('saved', '');
    }

    setCommitHook(fn: CommitHook | null): void { this.hook = fn; }

    onChange(fn: Listener): () => void {
        this.listeners.add(fn);
        return () => { this.listeners.delete(fn); };
    }

    private emit(kind: ChangeKind, label: string): void {
        for (const fn of [...this.listeners]) fn(kind, label);
    }

    undo(): boolean {
        const e = this.undoStack.pop();
        if (!e) return false;
        for (let i = e.changes.length - 1; i >= 0; i--) {
            const c = e.changes[i];
            if (c) this.applyRec(c.before);
        }
        this.redoStack.push(e);
        this.emit('undo', e.label);
        return true;
    }

    redo(): boolean {
        const e = this.redoStack.pop();
        if (!e) return false;
        for (const c of e.changes) this.applyRec(c.after);
        this.undoStack.push(e);
        this.emit('redo', e.label);
        return true;
    }

    // Run fn as one undoable step. If fn throws, every change is rolled back and the
    // error is rethrown. A transaction without changes leaves no history entry.
    transact<T>(label: string, fn: (tx: Tx) => T, opts: TransactOptions = {}): T {
        if (this.active) throw new Error('Nested transaction: ' + label);
        this.active = new Map();
        const tx = new Tx(this);
        let result: T;
        try {
            result = fn(tx);
            tx.dropUnfitShapeDims();
            this.checkIntegrity();
            if (this.hook && opts.hook !== false && this.active.size > 0) {
                this.hook(tx, label, opts);
                this.checkIntegrity();
            }
        } catch (err) {
            const changes = [...this.active.values()];
            for (let i = changes.length - 1; i >= 0; i--) {
                const c = changes[i];
                if (c) this.applyRec(c.before);
            }
            this.active = null;
            throw err;
        }
        const changes = [...this.active.values()].map((c) => ({ ...c, after: this.snapshot(c.before) }));
        this.active = null;
        const real = changes.filter((c) => JSON.stringify(c.before.v) !== JSON.stringify(c.after.v));
        if (real.length > 0) {
            this.undoStack.push({ seq: ++this.seqCounter, label, changes: real });
            this.redoStack = [];
            while (this.undoStack.length > UNDO_LIMIT) {
                const dropped = this.undoStack.shift();
                if (dropped) this.baseSeq = dropped.seq;
            }
            this.emit('commit', label);
        }
        return result;
    }

    // ---- internals used by Tx ----

    // Counts every record change, also previews inside a transaction (see changesSince).
    get changeRev(): number { return this.rev; }

    // Keys ('point:12', 'entity:7', 'order:0', ...) of the records changed after revision
    // `rev`; null when they are no longer all known (too many: rebuild the cache).
    changesSince(rev: number): string[] | null {
        if (rev === this.rev) return [];
        const first = this.log[0];
        if (!first || first.rev > rev + 1 || rev > this.rev) return null;
        const out: string[] = [];
        for (const c of this.log) if (c.rev > rev) out.push(c.key);
        return out;
    }

    private noteChange(key: string): void {
        this.rev++;
        this.log.push({ rev: this.rev, key });
        if (this.log.length > CHANGE_LOG) this.log.splice(0, this.log.length - CHANGE_LOG / 2);
    }

    /** @internal */
    touch(rec: Rec): void {
        if (!this.active) throw new Error('Change outside a transaction');
        this.noteChange(rec.kind + ':' + rec.id);
        if (rec.kind === 'entity') this.segIndex = null;
        const key = rec.kind + ':' + rec.id;
        if (!this.active.has(key)) this.active.set(key, { key, before: this.snapshot(rec), after: rec });
    }

    /** @internal */
    allocId(): Id { return this.nextIdValue++; }

    // Constraints added, changed or removed in the running transaction.
    changedConstraints(): Id[] {
        if (!this.active) return [];
        return [...this.active.keys()].filter((k) => k.startsWith('constraint:')).map((k) => Number(k.slice(11)));
    }

    // Points moved by the running transaction (new ones not included).
    movedPoints(): Id[] {
        const out: Id[] = [];
        for (const [k, c] of this.active ?? []) {
            if (!k.startsWith('point:') || c.before.kind !== 'point' || !c.before.v) continue;
            const p = this.pts.get(c.before.v.id);
            if (p && (p.x !== c.before.v.x || p.y !== c.before.v.y)) out.push(p.id);
        }
        return out;
    }

    // Where a point was before the running transaction (undefined: it is new).
    pointBefore(id: Id): Readonly<Pt> | undefined {
        const c = this.active?.get('point:' + id);
        if (!c) return this.pts.get(id);
        return c.before.kind === 'point' && c.before.v ? c.before.v : undefined;
    }

    // Constraints created in the running transaction (that still exist).
    addedConstraints(): Id[] {
        if (!this.active) return [];
        return [...this.active.values()].filter((c) => c.key.startsWith('constraint:') && c.before.v === null &&
            this.cons.has(Number(c.key.slice(11)))).map((c) => Number(c.key.slice(11)));
    }

    // Entities created in the running transaction (that still exist), in draw order.
    addedEntities(): Id[] {
        if (!this.active) return [];
        const act = this.active;
        return this.order.filter((id) => act.get('entity:' + id)?.before.v === null);
    }

    /** @internal */
    raw(): {
        pts: Map<Id, SolverPoint>; ents: Map<Id, Entity>; order: Id[]; lays: Map<Id, Layer>;
        cons: Map<Id, Constraint>; grps: Map<Id, Group>; prts: Map<Id, Part>; imgs: Map<Id, ImageRec>; prms: Param[];
        sets: Settings;
    } {
        if (!this.active) throw new Error('Change outside a transaction');
        return {
            pts: this.pts, ents: this.ents, order: this.order, lays: this.lays, cons: this.cons, grps: this.grps,
            prts: this.prts, imgs: this.imgs, prms: this.prms, sets: this.sets,
        };
    }

    /** @internal */
    setParamsRaw(p: Param[]): void { this.prms = p; }
    /** @internal */
    setSettingsRaw(s: Settings): void { this.sets = s; }
    /** @internal */
    setOrderRaw(o: Id[]): void { this.order = o; }

    // Current state of the record identified by rec.kind/rec.id.
    private snapshot(rec: Rec): Rec {
        switch (rec.kind) {
            case 'point': return { kind: 'point', id: rec.id, v: clone(this.pts.get(rec.id) ?? null) };
            case 'entity': return { kind: 'entity', id: rec.id, v: clone(this.ents.get(rec.id) ?? null) };
            case 'layer': return { kind: 'layer', id: rec.id, v: clone(this.lays.get(rec.id) ?? null) };
            case 'constraint': return { kind: 'constraint', id: rec.id, v: clone(this.cons.get(rec.id) ?? null) };
            case 'group': return { kind: 'group', id: rec.id, v: clone(this.grps.get(rec.id) ?? null) };
            case 'part': return { kind: 'part', id: rec.id, v: clone(this.prts.get(rec.id) ?? null) };
            case 'image': return { kind: 'image', id: rec.id, v: clone(this.imgs.get(rec.id) ?? null) };
            case 'order': return { kind: 'order', id: 0, v: [...this.order] };
            case 'params': return { kind: 'params', id: 0, v: clone(this.prms) };
            case 'settings': return { kind: 'settings', id: 0, v: clone(this.sets) };
        }
    }

    private applyRec(rec: Rec): void {
        this.noteChange(rec.kind + ':' + rec.id);
        if (rec.kind === 'entity') this.segIndex = null;
        switch (rec.kind) {
            case 'point':
                if (rec.v) this.pts.set(rec.id, clone(rec.v)); else this.pts.delete(rec.id);
                break;
            case 'entity':
                if (rec.v) this.ents.set(rec.id, clone(rec.v)); else this.ents.delete(rec.id);
                break;
            case 'layer':
                if (rec.v) this.lays.set(rec.id, clone(rec.v)); else this.lays.delete(rec.id);
                break;
            case 'constraint':
                if (rec.v) this.cons.set(rec.id, clone(rec.v)); else this.cons.delete(rec.id);
                break;
            case 'group':
                if (rec.v) this.grps.set(rec.id, clone(rec.v)); else this.grps.delete(rec.id);
                break;
            case 'part':
                if (rec.v) this.prts.set(rec.id, clone(rec.v)); else this.prts.delete(rec.id);
                break;
            case 'image':
                if (rec.v) this.imgs.set(rec.id, clone(rec.v)); else this.imgs.delete(rec.id);
                break;
            case 'order': this.order = [...rec.v]; break;
            case 'params': this.prms = clone(rec.v); break;
            case 'settings': this.sets = clone(rec.v); break;
        }
    }

    private checkPolyline(e: Readonly<PolylineEnt>, seen: Set<Id>): void {
        const name = 'Line ' + e.id;
        if (e.v.length < 2) throw new Error(name + ': needs at least 2 vertices');
        const want = e.closed ? e.v.length : e.v.length - 1;
        if (e.segs.length !== want) throw new Error(name + ': has ' + e.segs.length + ' segments, needs ' + want);
        if (e.closed && e.v.length === 2 && e.segs.every((g) => g.k === 'line')) {
            throw new Error(name + ': a closed line of 2 vertices needs an arc segment');
        }
        for (const g of e.segs) {
            if (seen.has(g.id) || this.ents.has(g.id) || this.pts.has(g.id) || this.cons.has(g.id) || this.grps.has(g.id)
                || this.lays.has(g.id)) {
                throw new Error(name + ': segment id ' + g.id + ' is not unique');
            }
            seen.add(g.id);
        }
    }

    private checkImage(e: Readonly<ImageEnt>): void {
        const name = 'Image ' + e.id;
        const m = this.image(e.image);
        if (!m) throw new Error(name + ': image data ' + e.image + ' missing');
        if (!(m.w > 0 && m.h > 0)) throw new Error(name + ': image size must be > 0');
        if (Math.abs(e.ax.x * e.ay.y - e.ax.y * e.ay.x) < 1e-12) throw new Error(name + ': width and height must be > 0');
        if (!(e.opacity >= 0 && e.opacity <= 1)) throw new Error(name + ': opacity must be 0..1');
        if (!(Math.abs(e.brightness) <= 100 && Math.abs(e.contrast) <= 100)) {
            throw new Error(name + ': brightness and contrast must be -100..100');
        }
    }

    private checkInstance(e: Readonly<PartRefEnt>): void {
        const name = 'Part instance ' + e.id;
        if (!this.part(e.part)) throw new Error(name + ': part ' + e.part + ' missing');
        if (!(e.scale > 0) || !Number.isFinite(e.scale)) throw new Error(name + ': scale must be > 0');
        const ep = this.editingPart;
        if (ep !== null && (e.part === ep || this.partDeps(e.part).has(ep))) {
            throw new Error(name + ': a part cannot contain itself');
        }
    }

    // Part names unique; nested instances refer to existing parts; no part contains itself.
    private checkParts(): void {
        const names = new Set<string>();
        for (const p of this.prts.values()) {
            if (!p.name.trim()) throw new Error('Part ' + p.id + ' has no name');
            if (names.has(p.name)) throw new Error('Duplicate part name "' + p.name + '"');
            names.add(p.name);
            for (const e of p.content.entities) {
                if (e.type === 'partRef' && !this.part(e.part)) throw new Error('Part "' + p.name + '": part ' + e.part + ' missing');
            }
            if (this.partDeps(p.id).has(p.id)) throw new Error('Part "' + p.name + '" contains itself');
            for (const x of p.exposed) {
                if (!p.content.params.some((q) => q.name === x)) throw new Error('Part "' + p.name + '": no parameter ' + x);
            }
        }
    }

    // Throws when references are broken. Runs at the end of every transaction.
    checkIntegrity(): void {
        if (!this.layerByName(LAYER0_NAME)) throw new Error('Layer "0" must exist');
        if (!this.lays.has(this.sets.currentLayer)) throw new Error('Current layer does not exist');
        const names = new Set<string>();
        for (const l of this.lays.values()) {
            if (names.has(l.name)) throw new Error('Duplicate layer name "' + l.name + '"');
            names.add(l.name);
            if (l.parent !== null && !this.lays.has(l.parent)) throw new Error('Layer parent missing: ' + l.name);
        }
        // Sublayers (Phase 12): no layer is its own ancestor.
        for (const l of this.lays.values()) {
            const seen = new Set<Id>([l.id]);
            for (let p = l.parent; p !== null; p = this.lays.get(p)?.parent ?? null) {
                if (seen.has(p)) throw new Error('Layer "' + l.name + '" is inside itself');
                seen.add(p);
            }
        }
        for (const st of this.sets.layerStates) {
            for (const x of st.layers) {
                if (!this.lays.has(x.layer)) throw new Error('Layer state "' + st.name + '": layer ' + x.layer + ' missing');
            }
        }
        if (this.order.length !== this.ents.size) throw new Error('Entity order out of sync');
        const segIds = new Set<Id>();
        for (const id of this.order) {
            const e = this.ents.get(id);
            if (!e) throw new Error('Entity ' + id + ' missing');
            if (!this.lays.has(e.layer)) throw new Error('Entity ' + id + ': layer ' + e.layer + ' missing');
            for (const p of entityPointIds(e)) {
                if (!this.pts.has(p)) throw new Error('Entity ' + id + ': point ' + p + ' missing');
            }
            if (e.type === 'circle' && !(e.r > 0)) throw new Error('Circle ' + id + ': radius must be > 0');
            if (e.type === 'partRef') this.checkInstance(e);
            if (e.type === 'image') this.checkImage(e);
            if (e.type === 'polyline') this.checkPolyline(e, segIds);
            const ids = entityPointIds(e);
            if (new Set(ids).size !== ids.length) throw new Error('Entity ' + id + ' uses the same point twice');
        }
        for (const c of this.cons.values()) {
            const err = constraintProblem(this, c);
            if (err) throw new Error(err);
        }
        const owner = new Map<Id, Id>();
        for (const g of this.grps.values()) {
            if (g.members.length === 0) throw new Error('Group ' + g.id + ' is empty');
            for (const m of g.members) {
                if (!this.ents.has(m) && !this.grps.has(m)) throw new Error('Group ' + g.id + ': member ' + m + ' missing');
                if (owner.has(m)) throw new Error('Member ' + m + ' is in groups ' + String(owner.get(m)) + ' and ' + g.id);
                owner.set(m, g.id);
            }
        }
        this.checkParts();
        for (const g of this.grps.keys()) {
            const seen = new Set<Id>();
            for (let cur: Id | undefined = g; cur !== undefined; cur = owner.get(cur)) {
                if (seen.has(cur)) throw new Error('Group ' + g + ' contains itself');
                seen.add(cur);
            }
        }
    }
}

// Mutation API handed to transaction functions.
export class Tx {
    constructor(private readonly d: Drawing) {}

    get drawing(): Drawing { return this.d; }

    addedEntities(): Id[] { return this.d.addedEntities(); }
    addedConstraints(): Id[] { return this.d.addedConstraints(); }
    changedConstraints(): Id[] { return this.d.changedConstraints(); }
    pointBefore(id: Id): Readonly<Pt> | undefined { return this.d.pointBefore(id); }
    movedPoints(): Id[] { return this.d.movedPoints(); }

    addPoint(x: number, y: number): Id {
        const id = this.d.allocId();
        this.d.touch({ kind: 'point', id, v: null });
        this.d.raw().pts.set(id, { id, x, y });
        return id;
    }

    movePoint(id: Id, x: number, y: number): void {
        const r = this.d.raw();
        const p = r.pts.get(id);
        if (!p) throw new Error('No point ' + id);
        this.d.touch({ kind: 'point', id, v: null });
        r.pts.set(id, { id, x, y });
    }

    // `fixedId`: give the entity this id (it must be free), e.g. a polyline segment that
    // becomes a line again (Explode keeps the ids constraints refer to).
    addEntity(e: NewEntity, fixedId?: Id): Id {
        if (fixedId !== undefined && this.d.idInUse(fixedId)) throw new Error('Id ' + fixedId + ' is in use');
        const id = fixedId ?? this.d.allocId();
        const full = { ...DEFAULT_ATTRS, layer: this.d.settings.currentLayer, ...e, id } as Entity;
        if (full.type === 'polyline') full.segs = this.segIds(full.segs, new Set());
        this.d.touch({ kind: 'entity', id, v: null });
        this.d.touch({ kind: 'order', id: 0, v: [] });
        const r = this.d.raw();
        r.ents.set(id, full);
        r.order.push(id);
        return id;
    }

    updateEntity(id: Id, patch: EntityPatch): void {
        const r = this.d.raw();
        const e = r.ents.get(id);
        if (!e) throw new Error('No entity ' + id);
        const next = { ...e, ...patch, id, type: e.type } as Entity;
        if (next.type === 'polyline' && e.type === 'polyline' && patch.segs) {
            next.segs = this.segIds(patch.segs, new Set(e.segs.map((g) => g.id)));
        }
        this.d.touch({ kind: 'entity', id, v: null });
        r.ents.set(id, next);
        if (e.type === 'polyline' && next.type === 'polyline') this.dropGone(e, next);
    }

    // Replace an entity's geometry with another type (a circle becoming an ellipse),
    // keeping its id, attributes, draw order and group membership.
    replaceEntity(id: Id, geo: Exclude<NewEntity, NewPolyline>): void {
        const r = this.d.raw();
        const e = r.ents.get(id);
        if (!e) throw new Error('No entity ' + id);
        const attrs: Attrs & { layer: number } = {
            layer: e.layer, color: e.color, linetype: e.linetype, lineweight: e.lineweight, ltscale: e.ltscale,
            construction: e.construction, locked: e.locked,
        };
        this.d.touch({ kind: 'entity', id, v: null });
        r.ents.set(id, { ...attrs, ...geo, id });
    }

    // Ids for new segments: a given id is kept when it is free (or one of `own`, the
    // segments the polyline had), else a new one is made.
    private segIds(segs: readonly NewSeg[], own: ReadonlySet<Id>): PolySeg[] {
        const taken = new Set<Id>();
        return segs.map((g) => {
            let sid = g.id;
            if (sid === undefined || taken.has(sid) || (!own.has(sid) && this.d.idInUse(sid))) sid = this.d.allocId();
            taken.add(sid);
            if (g.k === 'line') return { id: sid, k: 'line' };
            return g.k === 'arc' ? { id: sid, k: 'arc', c: g.c, ccw: g.ccw } : { id: sid, k: 'cubic', h1: g.h1, h2: g.h2 };
        });
    }

    // After a polyline edit: points it no longer uses (and no other entity does) and the
    // constraints on them or on removed segments are removed.
    private dropGone(before: Readonly<PolylineEnt>, after: Readonly<PolylineEnt>): void {
        const r = this.d.raw();
        const segs = new Set(after.segs.map((g) => g.id));
        const goneSegs = new Set(before.segs.map((g) => g.id).filter((g) => !segs.has(g)));
        const pts = new Set(entityPointIds(after));
        const cand = new Set(entityPointIds(before).filter((p) => !pts.has(p)));
        // Attribute changes keep every point and segment: nothing to look for (SPEC 17,
        // a DXF import sets the attributes of thousands of polylines).
        if (cand.size === 0 && goneSegs.size === 0) return;
        for (const e of r.ents.values()) for (const p of entityPointIds(e)) cand.delete(p);
        for (const p of cand) {
            this.d.touch({ kind: 'point', id: p, v: null });
            r.pts.delete(p);
        }
        for (const c of [...r.cons.values()]) {
            if (constraintEntityRefs(c).some((x) => goneSegs.has(x)) || constraintPointRefs(c).some((p) => cand.has(p))) {
                this.removeConstraint(c.id);
            }
        }
    }

    // Removes entities, the points no other entity uses, and the constraints that refer
    // to any of them.
    removeEntities(ids: Iterable<Id>): void {
        const r = this.d.raw();
        const del = new Set(ids);
        if (del.size === 0) return;
        const candidates = new Set<Id>();
        const refs = new Set(del); // Entity and segment ids constraints may refer to
        for (const id of del) {
            const e = r.ents.get(id);
            if (!e) throw new Error('No entity ' + id);
            if (e.type === 'polyline') for (const g of e.segs) refs.add(g.id);
            for (const p of entityPointIds(e)) candidates.add(p);
            this.d.touch({ kind: 'entity', id, v: null });
            r.ents.delete(id);
        }
        this.dropMembers(del);
        this.d.touch({ kind: 'order', id: 0, v: [] });
        this.d.setOrderRaw(r.order.filter((id) => !del.has(id)));
        for (const e of r.ents.values()) for (const p of entityPointIds(e)) candidates.delete(p);
        for (const p of candidates) {
            this.d.touch({ kind: 'point', id: p, v: null });
            r.pts.delete(p);
        }
        for (const c of [...r.cons.values()]) {
            if (constraintEntityRefs(c).some((e) => refs.has(e)) || constraintPointRefs(c).some((p) => candidates.has(p))) {
                this.removeConstraint(c.id);
            }
        }
    }

    // Remove entity records only: their points and the constraints on them stay (the
    // caller puts new records in their place in the same transaction, e.g. Join, Explode).
    removeEntityRecords(ids: Iterable<Id>): void {
        const r = this.d.raw();
        const del = new Set(ids);
        for (const id of del) {
            if (!r.ents.has(id)) throw new Error('No entity ' + id);
            this.d.touch({ kind: 'entity', id, v: null });
            r.ents.delete(id);
        }
        this.dropMembers(del);
        this.d.touch({ kind: 'order', id: 0, v: [] });
        this.d.setOrderRaw(r.order.filter((id) => !del.has(id)));
    }

    // Remove ids from their groups; groups left empty are removed too (and so on up).
    private dropMembers(gone: ReadonlySet<Id>): void {
        const r = this.d.raw();
        let next = new Set<Id>(gone);
        while (next.size > 0) {
            const emptied = new Set<Id>();
            for (const g of [...r.grps.values()]) {
                if (!g.members.some((m) => next.has(m))) continue;
                this.d.touch({ kind: 'group', id: g.id, v: null });
                const members = g.members.filter((m) => !next.has(m));
                if (members.length === 0) {
                    r.grps.delete(g.id);
                    emptied.add(g.id);
                } else r.grps.set(g.id, { ...g, members });
            }
            next = emptied;
        }
    }

    // New group of entities and/or groups; members leave their current group and the
    // new group takes the place of the first one there.
    addGroup(name: string, members: readonly Id[]): Id {
        const r = this.d.raw();
        if (members.length === 0) throw new Error('A group needs members');
        const id = this.d.allocId();
        const parent = this.d.parentGroup(members[0] ?? 0);
        const set = new Set(members);
        for (const g of [...r.grps.values()]) {
            if (!g.members.some((m) => set.has(m))) continue;
            this.d.touch({ kind: 'group', id: g.id, v: null });
            const ms = g.members.filter((m) => !set.has(m));
            if (g.id === parent) ms.push(id);
            r.grps.set(g.id, { ...g, members: ms });
        }
        this.d.touch({ kind: 'group', id, v: null });
        r.grps.set(id, { id, name, members: [...set] });
        this.dropEmpty();
        return id;
    }

    updateGroup(id: Id, patch: Partial<Omit<Group, 'id'>>): void {
        const r = this.d.raw();
        const g = r.grps.get(id);
        if (!g) throw new Error('No group ' + id);
        this.d.touch({ kind: 'group', id, v: null });
        const next: Group = { ...g, ...structuredClone(patch), id };
        // An undefined value removes the field (opening a closed group).
        if ('closed' in patch && patch.closed === undefined) delete next.closed;
        if ('rot' in patch && patch.rot === undefined) delete next.rot;
        r.grps.set(id, next);
    }

    // Ungroup: the members take the group's place in its parent (or become top level).
    removeGroup(id: Id): void {
        const r = this.d.raw();
        const g = r.grps.get(id);
        if (!g) throw new Error('No group ' + id);
        const parent = this.d.parentGroup(id);
        this.d.touch({ kind: 'group', id, v: null });
        r.grps.delete(id);
        if (parent !== null) {
            const p = r.grps.get(parent);
            if (p) {
                this.d.touch({ kind: 'group', id: parent, v: null });
                const ms = p.members.flatMap((m) => (m === id ? g.members : [m]));
                r.grps.set(parent, { ...p, members: ms });
            }
        }
    }

    private dropEmpty(): void {
        const r = this.d.raw();
        const empty = new Set([...r.grps.values()].filter((g) => g.members.length === 0).map((g) => g.id));
        for (const id of empty) {
            this.d.touch({ kind: 'group', id, v: null });
            r.grps.delete(id);
        }
        if (empty.size) this.dropMembers(empty);
    }

    addConstraint(c: NewConstraint): Id {
        const id = this.d.allocId();
        this.d.touch({ kind: 'constraint', id, v: null });
        this.d.raw().cons.set(id, { ...structuredClone(c), id });
        return id;
    }

    updateConstraint(id: Id, patch: Partial<Constraint>): void {
        const r = this.d.raw();
        const c = r.cons.get(id);
        if (!c) throw new Error('No constraint ' + id);
        this.d.touch({ kind: 'constraint', id, v: null });
        const next = { ...c, ...structuredClone(patch), id, type: c.type } as Constraint;
        if (next.disabled !== true) delete next.disabled; // Stored only when set
        r.cons.set(id, next);
    }

    // Replace a constraint's record (type may change), keeping its id.
    replaceConstraint(id: Id, c: NewConstraint): void {
        const r = this.d.raw();
        if (!r.cons.has(id)) throw new Error('No constraint ' + id);
        this.d.touch({ kind: 'constraint', id, v: null });
        const next = { ...structuredClone(c), id };
        if (next.disabled !== true) delete next.disabled;
        r.cons.set(id, next);
    }

    // Area and arc length dimensions whose shape went away or no longer fits (a polyline
    // opened or exploded, an arc turned into a line) are removed with the change (Phase 12).
    dropUnfitShapeDims(): void {
        for (const c of [...this.d.raw().cons.values()]) {
            if (c.type !== 'area' && c.type !== 'arclen') continue;
            if (constraintProblem(this.d, c) !== null) this.removeConstraint(c.id);
        }
    }

    removeConstraint(id: Id): void {
        const r = this.d.raw();
        if (!r.cons.has(id)) throw new Error('No constraint ' + id);
        this.d.touch({ kind: 'constraint', id, v: null });
        r.cons.delete(id);
    }

    // Remove points no entity uses any more, with the constraints on them.
    removePoints(ids: Iterable<Id>): void {
        const r = this.d.raw();
        const del = new Set(ids);
        for (const e of r.ents.values()) {
            for (const p of entityPointIds(e)) if (del.has(p)) throw new Error('Point ' + p + ' is in use');
        }
        for (const c of [...r.cons.values()]) {
            if (constraintPointRefs(c).some((p) => del.has(p))) this.removeConstraint(c.id);
        }
        for (const p of del) {
            if (!r.pts.has(p)) continue;
            this.d.touch({ kind: 'point', id: p, v: null });
            r.pts.delete(p);
        }
    }

    // Coincident (SPEC 4): every reference to `drop` becomes `keep`, then `drop` is
    // removed. Fails (rolling back the transaction) when an entity or constraint would
    // use the same point twice.
    mergePoints(keep: Id, drop: Id): void {
        if (keep === drop) throw new Error('A point cannot be merged with itself');
        const r = this.d.raw();
        if (!r.pts.has(keep) || !r.pts.has(drop)) throw new Error('No point ' + (r.pts.has(keep) ? drop : keep));
        const map = new Map([[drop, keep]]);
        for (const e of [...r.ents.values()]) {
            if (!entityPointIds(e).includes(drop)) continue;
            this.d.touch({ kind: 'entity', id: e.id, v: null });
            r.ents.set(e.id, remapEntityPoints(e, map));
        }
        for (const c of [...r.cons.values()]) {
            if (!constraintPointRefs(c).includes(drop)) continue;
            this.d.touch({ kind: 'constraint', id: c.id, v: null });
            r.cons.set(c.id, remapConstraintPoints(c, map));
        }
        this.d.touch({ kind: 'point', id: drop, v: null });
        r.pts.delete(drop);
    }

    // Move entities to the end of the draw order (keeps their relative order).
    setOrder(order: Id[]): void {
        this.d.touch({ kind: 'order', id: 0, v: [] });
        this.d.setOrderRaw([...order]);
    }

    addLayer(l: Omit<Layer, 'id'>): Id {
        const id = this.d.allocId();
        this.d.touch({ kind: 'layer', id, v: null });
        this.d.raw().lays.set(id, { ...l, id });
        return id;
    }

    updateLayer(id: Id, patch: Partial<Omit<Layer, 'id'>>): void {
        const r = this.d.raw();
        const l = r.lays.get(id);
        if (!l) throw new Error('No layer ' + id);
        if (l.name === LAYER0_NAME && patch.name !== undefined && patch.name !== LAYER0_NAME) {
            throw new Error('Layer "0" cannot be renamed');
        }
        this.d.touch({ kind: 'layer', id, v: null });
        r.lays.set(id, { ...l, ...patch, id });
    }

    // Removes a layer. Entities still on it make the transaction fail (caller moves or
    // deletes them first). Layer "0" cannot be removed.
    removeLayer(id: Id): void {
        const r = this.d.raw();
        const l = r.lays.get(id);
        if (!l) throw new Error('No layer ' + id);
        if (l.name === LAYER0_NAME) throw new Error('Layer "0" cannot be deleted');
        this.d.touch({ kind: 'layer', id, v: null });
        r.lays.delete(id);
        if (this.d.settings.currentLayer === id) this.setSettings({ currentLayer: this.d.layer0().id });
        const states = this.d.settings.layerStates;
        if (states.some((st) => st.layers.some((x) => x.layer === id))) {
            this.setSettings({ layerStates: states.map((st) => ({ ...st, layers: st.layers.filter((x) => x.layer !== id) })) });
        }
        // Its sublayers move up to its parent.
        for (const c of [...r.lays.values()]) {
            if (c.parent === id) {
                this.d.touch({ kind: 'layer', id: c.id, v: null });
                r.lays.set(c.id, { ...c, parent: l.parent });
            }
        }
    }

    addPart(p: Omit<Part, 'id'>, fixedId?: Id): Id {
        if (fixedId !== undefined && this.d.idInUse(fixedId)) throw new Error('Id ' + fixedId + ' is in use');
        const id = fixedId ?? this.d.allocId();
        this.d.touch({ kind: 'part', id, v: null });
        this.d.raw().prts.set(id, { ...structuredClone(p), id });
        return id;
    }

    updatePart(id: Id, patch: Partial<Omit<Part, 'id'>>): void {
        const r = this.d.raw();
        const p = r.prts.get(id);
        if (!p) throw new Error('No part ' + id);
        this.d.touch({ kind: 'part', id, v: null });
        r.prts.set(id, { ...p, ...structuredClone(patch), id });
    }

    // Removes a part definition. Instances still using it make the transaction fail.
    removePart(id: Id): void {
        const r = this.d.raw();
        if (!r.prts.has(id)) throw new Error('No part ' + id);
        for (const e of r.ents.values()) if (e.type === 'partRef' && e.part === id) throw new Error('Part ' + id + ' is in use');
        this.d.touch({ kind: 'part', id, v: null });
        r.prts.delete(id);
    }

    // Adds a bitmap record (pixel data shared by image entities).
    addImage(m: Omit<ImageRec, 'id'>, fixedId?: Id): Id {
        if (fixedId !== undefined && this.d.idInUse(fixedId)) throw new Error('Id ' + fixedId + ' is in use');
        const id = fixedId ?? this.d.allocId();
        this.d.touch({ kind: 'image', id, v: null });
        this.d.raw().imgs.set(id, { ...m, id });
        return id;
    }

    updateImage(id: Id, patch: Partial<Omit<ImageRec, 'id'>>): void {
        const r = this.d.raw();
        const m = r.imgs.get(id);
        if (!m) throw new Error('No image ' + id);
        this.d.touch({ kind: 'image', id, v: null });
        r.imgs.set(id, { ...m, ...patch, id });
    }

    setSettings(patch: Partial<Settings>): void {
        this.d.touch({ kind: 'settings', id: 0, v: this.d.settings });
        this.d.setSettingsRaw({ ...this.d.settings, ...patch });
    }

    setParams(params: Param[]): void {
        this.d.touch({ kind: 'params', id: 0, v: [] });
        this.d.setParamsRaw(structuredClone(params));
    }
}
