// Document model: single source of truth. Every change goes through transact(), which
// records the before/after state of each touched record for undo/redo.

import {
    constraintEntityRefs, constraintPointRefs, constraintProblem, remapConstraintPoints, type Constraint,
    type NewConstraint,
} from './constraints';
import {
    DEFAULT_ATTRS, entityPointIds, remapEntityPoints, type Attrs, type Entity, type EntityType, type Group, type Id, type Layer,
    type Param, type Settings, type SolverPoint,
} from './types';

export const UNDO_LIMIT = 500;
export const LAYER0_NAME = '0';

// Entity without id; attributes optional (defaults: ByLayer, current layer).
type Geo<E> = Omit<E, 'id' | keyof Attrs>;
export type NewEntity = { [K in EntityType]: Geo<Extract<Entity, { type: K }>> & Partial<Attrs> }[EntityType];

// Entity record without its id, for re-inserting a copy.
export function entityTemplate(e: Readonly<Entity>): NewEntity {
    const c: Partial<Entity> = { ...e };
    delete c.id;
    return c as NewEntity; // Same fields as e minus id; TS cannot narrow the union through delete
}

// Fields an update may change (type and id never change).
export type EntityPatch = Partial<Attrs> & Partial<Record<'p' | 'p1' | 'p2' | 'c' | 's' | 'e', Id>> & { r?: number };

type Rec =
    | { kind: 'point'; id: Id; v: SolverPoint | null }
    | { kind: 'entity'; id: Id; v: Entity | null }
    | { kind: 'layer'; id: Id; v: Layer | null }
    | { kind: 'constraint'; id: Id; v: Constraint | null }
    | { kind: 'group'; id: Id; v: Group | null }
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
    enable?: readonly Id[]; // Constraints enabled by this change (they win like new ones)
    pin?: readonly Id[]; // Points the solver must not move in this commit (transformed selection)
}

export interface DrawingData {
    settings: Settings;
    layers: Layer[];
    params: Param[];
    points: SolverPoint[];
    entities: Entity[]; // In draw order
    constraints: Constraint[];
    groups?: Group[];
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

    constructor(data?: DrawingData) {
        if (data) {
            this.sets = clone(data.settings);
            for (const l of data.layers) this.lays.set(l.id, clone(l));
            this.prms = clone(data.params);
            for (const p of data.points) this.pts.set(p.id, clone(p));
            for (const e of data.entities) {
                this.ents.set(e.id, clone(e));
                this.order.push(e.id);
            }
            for (const c of data.constraints) this.cons.set(c.id, clone(c));
            for (const g of data.groups ?? []) this.grps.set(g.id, clone(g));
            let max = 0;
            for (const m of [this.pts, this.ents, this.lays, this.cons, this.grps]) for (const id of m.keys()) max = Math.max(max, id);
            this.nextIdValue = max + 1;
            this.checkIntegrity();
        } else {
            const l0 = defaultLayer0(this.nextIdValue++);
            this.lays.set(l0.id, l0);
            this.sets = { precision: 3, grid: 0, currentLayer: l0.id };
        }
    }

    // ---- read access (records are frozen copies' views; do not mutate) ----

    get points(): ReadonlyMap<Id, Readonly<SolverPoint>> { return this.pts; }
    get layers(): ReadonlyMap<Id, Readonly<Layer>> { return this.lays; }
    get params(): readonly Readonly<Param>[] { return this.prms; }
    get settings(): Readonly<Settings> { return this.sets; }
    get nextId(): Id { return this.nextIdValue; }

    entity(id: Id): Readonly<Entity> | undefined { return this.ents.get(id); }
    point(id: Id): Readonly<SolverPoint> | undefined { return this.pts.get(id); }
    layer(id: Id): Readonly<Layer> | undefined { return this.lays.get(id); }
    constraint(id: Id): Readonly<Constraint> | undefined { return this.cons.get(id); }
    group(id: Id): Readonly<Group> | undefined { return this.grps.get(id); }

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

    /** @internal */
    touch(rec: Rec): void {
        if (!this.active) throw new Error('Change outside a transaction');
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
        cons: Map<Id, Constraint>; grps: Map<Id, Group>; prms: Param[]; sets: Settings;
    } {
        if (!this.active) throw new Error('Change outside a transaction');
        return {
            pts: this.pts, ents: this.ents, order: this.order, lays: this.lays, cons: this.cons, grps: this.grps,
            prms: this.prms, sets: this.sets,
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
            case 'order': return { kind: 'order', id: 0, v: [...this.order] };
            case 'params': return { kind: 'params', id: 0, v: clone(this.prms) };
            case 'settings': return { kind: 'settings', id: 0, v: clone(this.sets) };
        }
    }

    private applyRec(rec: Rec): void {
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
            case 'order': this.order = [...rec.v]; break;
            case 'params': this.prms = clone(rec.v); break;
            case 'settings': this.sets = clone(rec.v); break;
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
        if (this.order.length !== this.ents.size) throw new Error('Entity order out of sync');
        for (const id of this.order) {
            const e = this.ents.get(id);
            if (!e) throw new Error('Entity ' + id + ' missing');
            if (!this.lays.has(e.layer)) throw new Error('Entity ' + id + ': layer ' + e.layer + ' missing');
            for (const p of entityPointIds(e)) {
                if (!this.pts.has(p)) throw new Error('Entity ' + id + ': point ' + p + ' missing');
            }
            if (e.type === 'circle' && !(e.r > 0)) throw new Error('Circle ' + id + ': radius must be > 0');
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

    addEntity(e: NewEntity): Id {
        const id = this.d.allocId();
        const full = { ...DEFAULT_ATTRS, layer: this.d.settings.currentLayer, ...e, id };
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
        this.d.touch({ kind: 'entity', id, v: null });
        r.ents.set(id, { ...e, ...patch, id, type: e.type } as Entity);
    }

    // Removes entities, the points no other entity uses, and the constraints that refer
    // to any of them.
    removeEntities(ids: Iterable<Id>): void {
        const r = this.d.raw();
        const del = new Set(ids);
        if (del.size === 0) return;
        const candidates = new Set<Id>();
        for (const id of del) {
            const e = r.ents.get(id);
            if (!e) throw new Error('No entity ' + id);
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
            if (constraintEntityRefs(c).some((e) => del.has(e)) || constraintPointRefs(c).some((p) => candidates.has(p))) {
                this.removeConstraint(c.id);
            }
        }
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
        r.grps.set(id, { ...g, ...structuredClone(patch), id });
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

    removeConstraint(id: Id): void {
        const r = this.d.raw();
        if (!r.cons.has(id)) throw new Error('No constraint ' + id);
        this.d.touch({ kind: 'constraint', id, v: null });
        r.cons.delete(id);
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
