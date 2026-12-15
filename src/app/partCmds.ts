// Part commands (SPEC 11, codes: DECISIONS 2026-12-13): BC create part from selection, BI
// insert, BE edit (in place / own view), BR part properties, BD duplicate, BX delete,
// BU purge unused, explode of instances, and the part edit session. No DOM: dialogs go
// through ask().

import { Drawing, type Tx } from '../core/drawing';
import { evalExpr } from '../core/expr';
import { evalParams } from '../core/params';
import {
    addInstance, contentData, contentFromSelection, contentOfDrawing, copyParts, ensurePartLayers, explodeInstance, instancePlacement,
    instancesOf, partNameProblem, partPreview, placementMatrix, uniquePartName, usedParts,
} from '../core/parts';
import { invert, type Affine } from '../core/transform';
import type { Shape } from '../core/geom';
import type { Id, Part, Pt } from '../core/types';
import { Tool, type ToolHost, type ToolOption } from '../tools/tool';
import { ask } from '../ui/dialog';
import type { Editor } from './editor';
import { defaultPartPath } from './library';

// Screen map of in-place editing: real screen = center + lin (virtual screen - center).
export interface ScreenXf {
    lin: { a: number; b: number; c: number; d: number }; // Rotation (and mirror) in screen coordinates
}

export interface PartEditState {
    part: Id;
    root: Drawing; // The drawing that holds the part
    mode: 'place' | 'own';
    inst: Id | null; // The instance edited in place
    m: Affine; // Part -> root coordinates (in place), identity in own view
    rootView: { scale: number; cx: number; cy: number };
    rootSelection: Id[];
}

const DEG = Math.PI / 180;

// Last insert settings (session).
export const insertDefaults = { part: 0, angle: '0', scale: '1', mirror: 'no' };

export class PartCommands {
    edit: PartEditState | null = null;
    // Name of the part being edited.
    get editName(): string { return this.edit ? this.edit.root.part(this.edit.part)?.name ?? '' : ''; }

    constructor(private readonly ed: Editor) {}

    register(add: (id: string, label: string, run: () => void) => void): void {
        const later = (p: Promise<unknown>): void => { void p.catch((e: unknown) => { this.fail(e); }); };
        add('bc', 'Create part from selection', () => { this.create(); });
        add('bi', 'Insert part', () => { later(this.insertDialog()); });
        add('be', 'Edit part', () => { later(this.editCommand()); });
        add('br', 'Part properties', () => { later(this.propertiesDialog()); });
        add('bd', 'Duplicate part', () => { later(this.duplicate()); });
        add('bx', 'Delete part', () => { later(this.deleteDialog()); });
        add('bu', 'Purge unused parts', () => { this.purge(); });
        add('partown', 'Edit part in own view', () => { later(this.editCommand('own')); });
        add('partfinish', 'Finish editing part', () => { this.finish(); });
    }

    private fail(e: unknown): void {
        this.ed.message(e instanceof Error ? e.message : String(e), 'error');
        this.ed.changed();
    }

    private get d(): Drawing { return this.ed.drawing; }

    // Part of the selected instance (one instance selected), else null.
    selectedInstancePart(): { inst: Id; part: Id } | null {
        if (this.ed.selection.size !== 1) return null;
        const [id] = [...this.ed.selection];
        const e = id !== undefined ? this.d.entity(id) : undefined;
        return e?.type === 'partRef' ? { inst: e.id, part: e.part } : null;
    }

    private async choosePart(title: string, verb: string): Promise<Readonly<Part> | null> {
        const parts = this.d.parts();
        if (!parts.length) {
            this.ed.message('The drawing has no parts (BC makes one from a selection)', 'error');
            return null;
        }
        const sel = this.selectedInstancePart();
        const r = await ask({ title, text: 'Part:', field: { label: 'Part', value: String(sel?.part ?? parts[0]?.id ?? ''),
            options: parts.map((p) => ({ id: String(p.id), label: p.name })) },
        buttons: [{ id: 'ok', label: verb }, { id: 'cancel', label: 'Cancel' }], cancel: 'cancel' });
        if (r.button !== 'ok') return null;
        return this.d.part(Number(r.value)) ?? null;
    }

    // ---- BC: create from selection ----

    create(): void {
        const ids = [...this.ed.selection];
        if (!ids.length) {
            this.ed.message('Select the entities for the part first', 'error');
            return;
        }
        this.ed.startTool(new BasePointTool(this.ed, (p) => { void this.createAt(ids, p).catch((e: unknown) => { this.fail(e); }); }));
    }

    async createAt(ids: Id[], base: Pt): Promise<Id | null> {
        const d = this.d;
        const libs = this.edit ? [] : this.ed.library?.manager.stores ?? [];
        const r = await ask({
            title: 'Create part', text: 'Part from ' + ids.length + ' selected entities, base point (' + this.ed.formatLength(base.x)
                + ', ' + this.ed.formatLength(base.y) + ').',
            fields: [
                { key: 'name', label: 'Name', value: uniquePartName(d, 'Part') },
                { key: 'category', label: 'Category', value: '' },
                { key: 'keep', label: 'Selection', value: 'instance', options: [
                    { id: 'instance', label: 'Replace with an instance of the part' },
                    { id: 'leave', label: 'Leave unchanged' }] },
                ...(libs.length ? [{ key: 'library', label: 'Save to library', value: '', options: [
                    { id: '', label: 'No' }, ...libs.map((l) => ({ id: l.id, label: l.name }))] }] : []),
            ],
            buttons: [{ id: 'ok', label: 'Create' }, { id: 'cancel', label: 'Cancel' }], cancel: 'cancel',
        });
        if (r.button !== 'ok') return null;
        const name = (r.values['name'] ?? '').trim();
        const err = partNameProblem(d, name);
        if (err) {
            this.ed.message(err, 'error');
            return null;
        }
        const keep = r.values['keep'] === 'instance';
        const made = { part: 0, dropped: 0 };
        const ok = this.ed.runChange('Create part', (tx) => {
            if ([...ids].some((id) => d.entity(id)?.type === 'image')) throw new Error('Images cannot be part of a part');
            const res = contentFromSelection(d, ids, base);
            const part = tx.addPart({ name, description: '', category: normCategory(r.values['category'] ?? ''), tags: [],
                exposed: [], content: res.content, source: null });
            if (keep) {
                const before = d.constraintCount;
                tx.removeEntities(ids);
                made.dropped = before - d.constraintCount - res.content.constraints.length;
                const inst = addInstance(tx, part, base, { layer: d.layer0().id });
                this.ed.setSelection([inst]);
            }
            made.part = part;
        });
        if (!ok) return null;
        const lib = libs.find((l) => l.id === r.values['library']);
        const p = d.part(made.part);
        if (lib && p && this.ed.library) await this.ed.library.exportPart(made.part, lib, defaultPartPath(p));
        const dropped = made.dropped;
        this.ed.message('Created part "' + name + '"' + (keep ? ', the selection is now an instance' : '')
            + (dropped > 0 ? '; ' + dropped + ' constraint(s) linking it to other geometry removed' : ''), dropped > 0 ? 'warn' : 'info');
        return made.part;
    }

    // ---- BI: insert ----

    async insertDialog(partId?: Id): Promise<void> {
        const parts = this.d.parts();
        if (!parts.length) {
            this.ed.message('The drawing has no parts (BC makes one; the library panel inserts from a library)', 'error');
            return;
        }
        const first = partId ?? (this.d.part(insertDefaults.part) ? insertDefaults.part : parts[0]?.id ?? 0);
        const r = await ask({ title: 'Insert part', text: 'Part and placement; then click the insertion points (Esc ends).',
            field: { label: 'Part', value: String(first), options: parts.map((p) => ({ id: String(p.id), label: p.name })) },
            fields: [
                { key: 'angle', label: 'Angle', value: insertDefaults.angle },
                { key: 'scale', label: 'Scale', value: insertDefaults.scale },
                { key: 'mirror', label: 'Mirror', value: insertDefaults.mirror, options: [{ id: 'no', label: 'No' }, { id: 'yes', label: 'Yes' }] },
            ],
            buttons: [{ id: 'ok', label: 'Insert' }, { id: 'cancel', label: 'Cancel' }], cancel: 'cancel' });
        if (r.button !== 'ok') return;
        const pid = Number(r.value);
        if (!this.d.part(pid)) return;
        insertDefaults.part = pid;
        insertDefaults.angle = r.values['angle'] ?? '0';
        insertDefaults.scale = r.values['scale'] ?? '1';
        insertDefaults.mirror = r.values['mirror'] ?? 'no';
        this.startInsert(pid);
    }

    startInsert(pid: Id): void {
        this.ed.startTool(new InsertPartTool(this.ed, pid), 'part');
    }

    // Insert a drawing part with exposed parameter values (library panel).
    startInsertWith(pid: Id, overrides: Record<string, string>): void {
        if (this.edit && (pid === this.edit.part || this.d.partDeps(pid).has(this.edit.part))) {
            this.ed.message('A part cannot contain itself', 'error');
            this.ed.changed();
            return;
        }
        this.ed.startTool(new InsertPartTool(this.ed, pid, overrides), 'part');
    }

    // ---- BE: edit ----

    async editCommand(mode: 'place' | 'own' = 'place'): Promise<void> {
        if (this.edit) {
            this.ed.message('Already editing part "' + (this.edit.root.part(this.edit.part)?.name ?? '') + '" (Esc finishes)', 'error');
            return;
        }
        const sel = this.selectedInstancePart();
        if (sel) {
            this.begin(sel.part, mode === 'place' ? sel.inst : null);
            return;
        }
        const p = await this.choosePart('Edit part', 'Edit');
        if (p) this.begin(p.id, null);
    }

    // Start editing a part: in place at an instance (its position, angle, scale, mirror;
    // the rest of the drawing dimmed) or alone in its own coordinates (inst null).
    begin(part: Id, inst: Id | null): boolean {
        const root = this.d;
        const p = root.part(part);
        if (!p || this.edit) return false;
        const ie = inst !== null ? root.entity(inst) : undefined;
        const m = ie?.type === 'partRef' ? instancePlacement(root, ie) : null; // Edited in its own proportions
        const v = this.ed.view;
        const data = { ...contentData(p.content), parts: root.parts().map((q) => structuredClone(q) as Part) };
        const work = new Drawing(data, { editingPart: part });
        this.edit = { part, root, mode: m ? 'place' : 'own', inst: m ? inst : null, m: m ?? IDENT, rootView: { scale: v.scale, cx: v.cx, cy: v.cy },
            rootSelection: [...this.ed.selection] };
        this.ed.swapDrawing(work);
        if (m) {
            // Local view: the part where the instance is; the screen map turns it.
            const k = Math.sqrt(Math.abs(m.a * m.d - m.b * m.c));
            const c = applyM(invert(m), { x: v.cx, y: v.cy });
            v.scale *= k;
            v.cx = c.x;
            v.cy = c.y;
            const ang = Math.atan2(m.b, m.a);
            const mir = m.a * m.d - m.b * m.c < 0;
            // Screen Y points down: world rotation +ang is screen rotation -ang; a mirrored
            // instance flips the screen Y axis first.
            const cs = Math.cos(-ang), sn = Math.sin(-ang);
            this.ed.screenXf = { lin: mir ? { a: cs, b: sn, c: sn, d: -cs } : { a: cs, b: sn, c: -sn, d: cs } };
        } else {
            this.ed.screenXf = null;
            this.ed.zoomExtents();
        }
        this.ed.message('Editing part "' + p.name + '"' + (m ? ' in place' : '') + ': Esc or Finish editing returns', 'info');
        this.ed.changed();
        return true;
    }

    // Write the edited part back (one undo step in the drawing) and return to the drawing.
    finish(): boolean {
        const s = this.edit;
        if (!s) {
            this.ed.message('No part is being edited', 'error');
            return false;
        }
        const work = this.d;
        this.ed.exitTool();
        const name = s.root.part(s.part)?.name ?? '';
        const content = contentOfDrawing(work);
        const changed = JSON.stringify(content) !== JSON.stringify(s.root.part(s.part)?.content);
        // Parts made while editing (nested parts) come along.
        const newParts = work.parts().filter((q) => !s.root.part(q.id));
        // Back to the drawing first (its view and selection).
        const v = this.ed.view;
        const k = Math.sqrt(Math.abs(s.m.a * s.m.d - s.m.b * s.m.c));
        const c = applyM(s.m, { x: v.cx, y: v.cy });
        this.edit = null;
        this.ed.screenXf = null;
        this.ed.swapDrawing(s.root);
        if (s.mode === 'place') {
            v.scale /= k;
            v.cx = c.x;
            v.cy = c.y;
        } else {
            v.scale = s.rootView.scale;
            v.cx = s.rootView.cx;
            v.cy = s.rootView.cy;
        }
        this.ed.setSelection(s.rootSelection.filter((id) => s.root.entity(id)));
        if (!changed && !newParts.length) {
            this.ed.message('Left part "' + name + '" (no changes)');
            return true;
        }
        const ok = this.ed.runChange('Edit part ' + name, (tx) => {
            for (const q of newParts) tx.addPart(structuredClone(q), q.id);
            const exposed = (tx.drawing.part(s.part)?.exposed ?? []).filter((x) => content.params.some((p) => p.name === x));
            tx.updatePart(s.part, { content, exposed });
            for (const id of instancesOf(tx.drawing, s.part)) ensureLayersFor(tx, id);
        });
        if (ok) this.ed.message('Part "' + name + '" updated: ' + instancesOf(s.root, s.part).length + ' instance(s) follow');
        return ok;
    }

    // ---- management ----

    async propertiesDialog(): Promise<void> {
        const p = await this.choosePart('Part properties', 'Edit');
        if (!p) return;
        const r = await ask({ title: 'Part properties', text: 'Parameters of the part: ' + (p.content.params.map((q) => q.name)
            .join(', ') || 'none') + '. Exposed parameters can be set per instance.',
        fields: [
            { key: 'name', label: 'Name', value: p.name },
            { key: 'description', label: 'Description', value: p.description },
            { key: 'category', label: 'Category', value: p.category },
            { key: 'tags', label: 'Tags (comma separated)', value: p.tags.join(', ') },
            { key: 'exposed', label: 'Exposed parameters (comma separated)', value: p.exposed.join(', ') },
        ],
        buttons: [{ id: 'ok', label: 'Apply' }, { id: 'cancel', label: 'Cancel' }], cancel: 'cancel' });
        if (r.button !== 'ok') return;
        this.setProperties(p.id, {
            name: (r.values['name'] ?? '').trim(), description: r.values['description'] ?? '',
            category: normCategory(r.values['category'] ?? ''), tags: splitList(r.values['tags'] ?? ''),
            exposed: splitList(r.values['exposed'] ?? ''),
        });
    }

    setProperties(id: Id, patch: Pick<Part, 'name' | 'description' | 'category' | 'tags' | 'exposed'>): boolean {
        const p = this.d.part(id);
        if (!p) return false;
        const err = partNameProblem(this.d, patch.name, id);
        if (err) {
            this.ed.message(err, 'error');
            return false;
        }
        const bad = patch.exposed.filter((x) => !p.content.params.some((q) => q.name === x));
        if (bad.length) {
            this.ed.message('The part has no parameter ' + bad.join(', '), 'error');
            return false;
        }
        return this.ed.runChange('Part properties', (tx) => {
            tx.updatePart(id, patch);
            // Overrides of parameters that are no longer exposed are dropped.
            for (const iid of instancesOf(tx.drawing, id)) {
                const e = tx.drawing.entity(iid);
                if (e?.type !== 'partRef') continue;
                const ov = Object.fromEntries(Object.entries(e.overrides).filter(([k]) => patch.exposed.includes(k)));
                if (Object.keys(ov).length !== Object.keys(e.overrides).length) tx.updateEntity(iid, { overrides: ov });
            }
        });
    }

    async duplicate(): Promise<void> {
        const p = await this.choosePart('Duplicate part', 'Duplicate');
        if (!p) return;
        const name = uniquePartName(this.d, p.name + ' copy');
        if (this.ed.runChange('Duplicate part', (tx) => {
            tx.addPart({ ...structuredClone(p) as Omit<Part, 'id'>, name, source: null });
        })) this.ed.message('Duplicated part "' + p.name + '" as "' + name + '"');
    }

    // `id`: the part to delete (Library pane), else it is chosen in a dialog.
    async deleteDialog(id?: Id): Promise<void> {
        const p = id !== undefined ? this.d.part(id) : await this.choosePart('Delete part', 'Delete');
        if (!p) return;
        if (this.edit) {
            this.ed.message('Exit part editing first', 'error');
            this.ed.changed();
            return;
        }
        const insts = instancesOf(this.d, p.id);
        let how: 'explode' | 'delete' = 'delete';
        if (insts.length) {
            const r = await ask({ title: 'Delete part', text: 'Part "' + p.name + '" has ' + insts.length + ' instance(s).',
                buttons: [{ id: 'explode', label: 'Explode instances' }, { id: 'delete', label: 'Delete instances' },
                    { id: 'cancel', label: 'Cancel' }], cancel: 'cancel' });
            if (r.button === 'cancel') return;
            how = r.button === 'explode' ? 'explode' : 'delete';
        }
        this.deletePart(p.id, how);
    }

    deletePart(id: Id, how: 'explode' | 'delete'): boolean {
        const p = this.d.part(id);
        if (!p) return false;
        const users = this.d.parts().filter((q) => q.id !== id && q.content.entities.some((e) => e.type === 'partRef' && e.part === id));
        if (users.length) {
            this.ed.message('Part "' + p.name + '" is used inside part ' + users.map((q) => '"' + q.name + '"').join(', '), 'error');
            return false;
        }
        const insts = instancesOf(this.d, id);
        const ok = this.ed.runChange('Delete part', (tx) => {
            if (how === 'explode') for (const i of insts) explodeInstance(tx, i);
            else tx.removeEntities(insts);
            tx.removePart(id);
        });
        if (ok) {
            this.ed.message('Deleted part "' + p.name + '"' + (insts.length ? ' (' + insts.length + ' instance(s) '
                + (how === 'explode' ? 'exploded)' : 'deleted)') : ''));
        }
        return ok;
    }

    purge(): number {
        const used = usedParts(this.d);
        const gone = this.d.parts().filter((p) => !used.has(p.id));
        if (!gone.length) {
            this.ed.message('No unused parts');
            return 0;
        }
        // Remove the outermost first: a part used only by unused parts goes too.
        const ok = this.ed.runChange('Purge unused parts', (tx) => {
            const left = new Set(gone.map((p) => p.id));
            while (left.size) {
                const free = [...left].filter((id) => ![...left].some((o) => o !== id && tx.drawing.part(o)?.content.entities
                    .some((e) => e.type === 'partRef' && e.part === id)));
                if (!free.length) break;
                for (const id of free) {
                    tx.removePart(id);
                    left.delete(id);
                }
            }
        });
        if (ok) this.ed.message('Removed ' + gone.length + ' unused part(s): ' + gone.map((p) => p.name).join(', '));
        return ok ? gone.length : 0;
    }

    // Explode the selected instances (XP).
    explode(ids: Id[]): Id[] {
        let made: Id[] = [];
        let dropped = 0, params: string[] = [];
        if (this.ed.runChange('Explode instances', (tx) => {
            for (const id of ids) {
                const r = explodeInstance(tx, id);
                made = [...made, ...r.entities];
                dropped += r.dropped;
                params = [...params, ...r.params];
            }
        })) {
            this.ed.setSelection(made);
            this.ed.message('Exploded ' + ids.length + ' instance(s) into ' + made.length + ' entities'
                + (params.length ? '; parameters added: ' + params.join(', ') : '')
                + (dropped ? '; ' + dropped + ' constraint(s) disabled or removed' : ''), dropped ? 'warn' : 'info');
        }
        return made;
    }

    // Copy parts from another drawing (library file) into this one and insert.
    importFrom(src: Drawing, ids: Id[]): Map<Id, Id> | null {
        let map: Map<Id, Id> | null = null;
        this.ed.runChange('Import parts', (tx) => { map = copyParts(tx, src, ids); });
        return map;
    }
}

const IDENT: Affine = { a: 1, b: 0, c: 0, d: 1, e: 0, f: 0 };
const applyM = (m: Affine, p: Pt): Pt => ({ x: m.a * p.x + m.c * p.y + m.e, y: m.b * p.x + m.d * p.y + m.f });

function ensureLayersFor(tx: Tx, inst: Id): void {
    const e = tx.drawing.entity(inst);
    if (e?.type === 'partRef') ensurePartLayers(tx, e.part);
}

export function normCategory(s: string): string {
    return s.split('/').map((x) => x.trim()).filter(Boolean).join('/');
}

function splitList(s: string): string[] {
    return s.split(',').map((x) => x.trim()).filter(Boolean);
}

// Values of the exposed parameters given as overrides (evaluated with the drawing's
// parameters) for the insert preview.
function previewValues(holder: Drawing, part: Id, d: Drawing, ov: Record<string, string>): Map<string, number> {
    const out = new Map<string, number>();
    const exposed = holder.part(part)?.exposed ?? [];
    const scope = evalParams(d.params).values;
    for (const [k, v] of Object.entries(ov)) {
        if (!exposed.includes(k) || !v.trim()) continue;
        try {
            out.set(k, evalExpr(v, scope));
        } catch { /* Shown as the default */ }
    }
    return out;
}

// Insert one instance (one undo step; a library part is added in the same step).
export function insertAt(ed: Editor, src: InsertSource, p: Pt, overrides: Record<string, string>,
    pl: { angle: number; k: number; mirror: boolean }): Id | null {
    let id = 0;
    if (!ed.runChange('Insert part', (tx) => {
        const part = src.resolve(tx);
        ensurePartLayers(tx, part);
        const exposed = tx.drawing.part(part)?.exposed ?? [];
        const ov = Object.fromEntries(Object.entries(overrides).filter(([k, v]) => exposed.includes(k) && v.trim() !== ''));
        id = addInstance(tx, part, p, { angle: pl.angle, scale: pl.k, mirror: pl.mirror, overrides: ov });
    })) return null;
    ed.setSelection([id]);
    return id;
}

// Current insert placement (angle in degrees, scale, mirror from insertDefaults).
export function insertPlacement(ed: Editor): { angle: number; k: number; mirror: boolean } {
    const k = ed.evalExpr(insertDefaults.scale);
    return { angle: ed.evalExpr(insertDefaults.angle) * DEG, k: k > 0 ? k : 1, mirror: insertDefaults.mirror === 'yes' };
}

// Pick one point, then hand it to `done` (BC base point).
class BasePointTool extends Tool {
    readonly id = 'bc';
    readonly label = 'Create part';
    constructor(host: ToolHost, private readonly done: (p: Pt) => void) { super(host); }
    get prompt(): string { return 'Specify the base point of the part'; }
    point(p: Pt): void {
        this.host.exitTool();
        this.done(p);
    }
}

// BI: each click places an instance; options angle, scale, mirror.
// Where an inserted part comes from: a drawing part, or a part that is added to the
// drawing in the transaction of the first insertion (a library entry).
export interface InsertSource {
    name: string;
    preview: () => { holder: Drawing; part: Id } | null;
    resolve: (tx: Tx) => Id; // Part id in the drawing
}

export const drawingPartSource = (d: Drawing, part: Id): InsertSource => ({
    name: d.part(part)?.name ?? '?',
    preview: () => ({ holder: d, part }),
    resolve: () => part,
});

export class InsertPartTool extends Tool {
    readonly id = 'bi';
    readonly label = 'Insert part';
    private readonly src: InsertSource;
    constructor(private readonly ed: Editor, src: Id | InsertSource, private readonly overrides: Record<string, string> = {}) {
        super(ed);
        this.src = typeof src === 'number' ? drawingPartSource(ed.drawing, src) : src;
    }
    get prompt(): string { return 'Specify the insertion point of "' + this.src.name + '"'; }

    private placement(): { angle: number; k: number; mirror: boolean } {
        const angle = this.host.evalExpr(insertDefaults.angle) * DEG;
        const k = this.host.evalExpr(insertDefaults.scale);
        if (!(k > 0)) throw new Error('Scale must be greater than zero');
        return { angle, k, mirror: insertDefaults.mirror === 'yes' };
    }

    override options(): ToolOption[] {
        return [
            { key: 'angle', label: 'Angle', kind: 'number', value: insertDefaults.angle },
            { key: 'scale', label: 'Scale', kind: 'number', value: insertDefaults.scale },
            { key: 'mirror', label: 'Mirror', kind: 'choice', value: insertDefaults.mirror,
                choices: [{ id: 'no', label: 'No' }, { id: 'yes', label: 'Yes' }] },
        ];
    }

    override setOption(key: string, value: string): string | null {
        if (key === 'mirror') {
            if (value !== 'yes' && value !== 'no') return 'Mirror must be yes or no';
            insertDefaults.mirror = value;
            return null;
        }
        if (key !== 'angle' && key !== 'scale') return 'Unknown option "' + key + '"';
        let v: number;
        try {
            v = evalExpr(value, evalParams(this.ed.drawing.params).values);
        } catch (e) {
            return e instanceof Error ? e.message : String(e);
        }
        if (key === 'scale' && !(v > 0)) return 'Scale must be greater than zero';
        insertDefaults[key] = value;
        return null;
    }

    point(p: Pt): void {
        insertAt(this.ed, this.src, p, this.overrides, this.placement());
    }

    override preview(): Shape[] {
        if (!this.cursor) return [];
        try {
            const pl = this.placement();
            const pv = this.src.preview();
            if (!pv) return [];
            const values = previewValues(pv.holder, pv.part, this.ed.drawing, this.overrides);
            return partPreview(pv.holder, pv.part, placementMatrix(this.cursor, pl.angle, pl.k, pl.mirror), values);
        } catch {
            return [];
        }
    }
}
