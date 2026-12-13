// Layer tools (Phase 12): sublayers YU / set parent YX, show only current YO, show all YS,
// hide all YH, freeze all YZ / thaw all YW, lock all YK / unlock all YN, duplicate YY,
// purge YP, layer from selection YT, move selection to current YJ, activate the layer of
// an entity YB, select / deselect the current layer's entities YC / YD, layer states YM.

import { duplicateEntities } from '../core/duplicate';
import { layerAncestors, layerDescendants, layerPath } from '../core/layers';
import type { Id, Layer, LayerState } from '../core/types';
import { PickTool } from '../tools/pick';
import { ask } from '../ui/dialog';
import type { Editor } from './editor';

type Add = (id: string, label: string, run: () => void, enabled?: () => boolean) => void;
type Flag = 'visible' | 'frozen' | 'locked';

export class LayerCommands {
    constructor(private readonly ed: Editor) {}

    private get d(): Editor['drawing'] { return this.ed.drawing; }
    private cur(): Readonly<Layer> { return this.d.layer(this.d.settings.currentLayer) ?? this.d.layer0(); }

    // The current layer and its parents (kept visible / unfrozen / unlocked by the "all" tools).
    private keep(): Set<Id> {
        const c = this.cur();
        return new Set([c.id, ...layerAncestors(this.d, c).map((l) => l.id)]);
    }

    // Set one flag on many layers in one undo step.
    setFlag(label: string, flag: Flag, value: (l: Readonly<Layer>) => boolean): number {
        const ch = [...this.d.layers.values()].filter((l) => l[flag] !== value(l));
        if (ch.length) this.d.transact(label, (tx) => { for (const l of ch) tx.updateLayer(l.id, { [flag]: value(l) }); });
        this.prune();
        this.ed.message(label + ': ' + ch.length + ' layer' + (ch.length === 1 ? '' : 's') + ' changed');
        return ch.length;
    }

    private prune(): void {
        this.ed.setSelection([...this.ed.selection]); // Drops what is no longer selectable
    }

    addSublayer(name?: string): Id {
        const parent = this.cur();
        const id = this.d.transact('Add sublayer', (tx) => {
            const n = tx.addLayer({ ...parent, name: this.ed.uniqueLayerName(name ?? parent.name + ' sub'), parent: parent.id });
            tx.setSettings({ currentLayer: n });
            return n;
        });
        this.ed.message('Sublayer "' + layerPath(this.d, this.cur()) + '" added and made current');
        return id;
    }

    // Parents a layer can take: not itself, not one of its sublayers.
    parentChoices(id: Id): Readonly<Layer>[] {
        const no = new Set([id, ...layerDescendants(this.d, id)]);
        return [...this.d.layers.values()].filter((l) => !no.has(l.id));
    }

    setParent(id: Id, parent: Id | null): boolean {
        if (parent !== null && !this.parentChoices(id).some((l) => l.id === parent)) {
            this.ed.message('A layer cannot be put under itself or one of its sublayers', 'error');
            return false;
        }
        this.d.transact('Set parent layer', (tx) => { tx.updateLayer(id, { parent }); });
        this.prune();
        const l = this.d.layer(id);
        if (l) this.ed.message('Layer is now "' + layerPath(this.d, l) + '"');
        return true;
    }

    duplicate(): Id {
        const src = this.cur();
        const ents = this.ed.entitiesOnLayer(src.id);
        const id = this.d.transact('Duplicate layer', (tx) => {
            const n = tx.addLayer({ ...src, name: this.ed.uniqueLayerName(src.name + ' copy') });
            const r = duplicateEntities(tx, ents);
            for (const e of r.entities.values()) tx.updateEntity(e, { layer: n });
            tx.setSettings({ currentLayer: n });
            return n;
        });
        this.ed.message('Layer "' + src.name + '" duplicated with ' + ents.length + ' entities as "' + this.cur().name + '"');
        return id;
    }

    // Layers without entities (here or in parts, by name) and without sublayers that have
    // some; layer 0 and the current layer stay.
    unused(): Id[] {
        const used = new Set<Id>();
        const partNames = new Set<string>();
        for (const p of this.d.parts()) {
            for (const l of p.content.layers) partNames.add(l.name);
        }
        for (const e of this.d.entities()) used.add(e.layer);
        const c = this.cur();
        return [...this.d.layers.values()].filter((l) => l.name !== '0' && l.id !== c.id && !layerAncestors(this.d, c).includes(l)
            && !partNames.has(l.name) && ![l.id, ...layerDescendants(this.d, l.id)].some((x) => used.has(x))).map((l) => l.id);
    }

    purge(): number {
        const ids = this.unused();
        if (ids.length) this.d.transact('Purge layers', (tx) => { for (const id of ids) tx.removeLayer(id); });
        this.ed.message('Purge: ' + ids.length + ' unused layer' + (ids.length === 1 ? '' : 's') + ' removed');
        return ids.length;
    }

    fromSelection(name: string): Id | null {
        const ids = [...this.ed.selection];
        const n = name.trim();
        if (n === '' || this.d.layerByName(n)) {
            this.ed.message(n === '' ? 'Layer name must not be empty' : 'A layer named "' + n + '" already exists', 'error');
            return null;
        }
        const c = this.cur();
        const id = this.d.transact('Layer from selection', (tx) => {
            const l = tx.addLayer({ ...c, name: n, parent: null });
            for (const e of ids) tx.updateEntity(e, { layer: l });
            tx.setSettings({ currentLayer: l });
            return l;
        });
        this.ed.message('Layer "' + n + '" made from ' + ids.length + ' entities and made current');
        return id;
    }

    moveToCurrent(): number {
        const c = this.cur();
        const ids = [...this.ed.selection].filter((id) => this.d.entity(id)?.layer !== c.id);
        if (ids.length) this.d.transact('Move to current layer', (tx) => { for (const id of ids) tx.updateEntity(id, { layer: c.id }); });
        this.prune();
        this.ed.message(ids.length + ' entit' + (ids.length === 1 ? 'y' : 'ies') + ' moved to layer "' + c.name + '"');
        return ids.length;
    }

    activate(entity: Id): boolean {
        const e = this.d.entity(this.d.ownerOf(entity));
        if (!e) return false;
        this.ed.setCurrentLayer(e.layer);
        this.ed.message('Current layer: "' + layerPath(this.d, this.cur()) + '"');
        return true;
    }

    // ---- layer states (settings.layerStates) ----

    saveState(name: string): boolean {
        const n = name.trim();
        if (n === '') {
            this.ed.message('Give the layer state a name', 'error');
            return false;
        }
        const st: LayerState = { name: n, layers: [...this.d.layers.values()].map((l) => ({
            layer: l.id, visible: l.visible, frozen: l.frozen, locked: l.locked })) };
        const rest = this.d.settings.layerStates.filter((s) => s.name !== n);
        this.d.transact('Save layer state', (tx) => { tx.setSettings({ layerStates: [...rest, st] }); });
        this.ed.message('Layer state "' + n + '" saved');
        return true;
    }

    restoreState(name: string): boolean {
        const st = this.d.settings.layerStates.find((s) => s.name === name);
        if (!st) {
            this.ed.message('No layer state "' + name + '"', 'error');
            return false;
        }
        this.d.transact('Restore layer state', (tx) => {
            for (const x of st.layers) {
                const l = this.d.layer(x.layer);
                if (l && (l.visible !== x.visible || l.frozen !== x.frozen || l.locked !== x.locked)) {
                    tx.updateLayer(x.layer, { visible: x.visible, frozen: x.frozen, locked: x.locked });
                }
            }
        });
        this.prune();
        this.ed.message('Layer state "' + name + '" restored');
        return true;
    }

    deleteState(name: string): void {
        this.d.transact('Delete layer state', (tx) => {
            tx.setSettings({ layerStates: this.d.settings.layerStates.filter((s) => s.name !== name) });
        });
        this.ed.message('Layer state "' + name + '" deleted');
    }

    statesDialog(): void {
        const states = this.d.settings.layerStates;
        const NEW = '#new#';
        void ask({ title: 'Layer states', text: 'A layer state remembers which layers are visible, frozen and locked. '
            + (states.length ? states.length + ' saved.' : 'None saved yet.'), fields: [
            { key: 'state', label: 'State', value: states[0]?.name ?? NEW,
                options: [...states.map((s) => ({ id: s.name, label: s.name })), { id: NEW, label: '(new state)' }] },
            { key: 'name', label: 'Name for a new state', value: 'State ' + (states.length + 1) },
        ], buttons: [{ id: 'save', label: 'Save current' }, { id: 'restore', label: 'Restore' }, { id: 'delete', label: 'Delete' },
            { id: 'cancel', label: 'Close' }], cancel: 'cancel' }).then((r) => {
            const sel = r.values['state'] ?? NEW;
            if (r.button === 'save') this.saveState(sel === NEW ? r.values['name'] ?? '' : sel);
            else if (r.button === 'restore' && sel !== NEW) this.restoreState(sel);
            else if (r.button === 'delete' && sel !== NEW) this.deleteState(sel);
        });
    }

    register(add: Add): void {
        const keep = (): Set<Id> => this.keep();
        add('yu', 'Add sublayer', () => { this.addSublayer(); });
        add('yx', 'Set parent layer', () => {
            const c = this.cur();
            const opts = this.parentChoices(c.id).map((l) => ({ id: String(l.id), label: layerPath(this.d, l) }));
            void ask({ title: 'Set parent layer', text: 'Parent of layer "' + c.name + '". A sublayer is hidden, frozen or locked '
                + 'with its parent.', fields: [{ key: 'parent', label: 'Parent', value: c.parent === null ? 'none' : String(c.parent),
                options: [{ id: 'none', label: '(none: top level)' }, ...opts] }],
            buttons: [{ id: 'ok', label: 'OK' }, { id: 'cancel', label: 'Cancel' }], cancel: 'cancel' }).then((r) => {
                if (r.button !== 'ok') return;
                const p = r.values['parent'] ?? 'none';
                this.setParent(c.id, p === 'none' ? null : Number(p));
            });
        });
        add('yo', 'Show only current layer', () => { this.setFlag('Show only current layer', 'visible', (l) => keep().has(l.id)); });
        add('ys', 'Show all layers', () => { this.setFlag('Show all layers', 'visible', () => true); });
        add('yh', 'Hide all layers', () => { this.setFlag('Hide all layers', 'visible', () => false); });
        add('yz', 'Freeze all layers', () => { this.setFlag('Freeze all layers', 'frozen', (l) => !keep().has(l.id)); });
        add('yw', 'Thaw all layers', () => { this.setFlag('Thaw all layers', 'frozen', () => false); });
        add('yk', 'Lock all layers', () => { this.setFlag('Lock all layers', 'locked', (l) => !keep().has(l.id)); });
        add('yn', 'Unlock all layers', () => { this.setFlag('Unlock all layers', 'locked', () => false); });
        add('yy', 'Duplicate layer', () => { this.duplicate(); });
        add('yp', 'Purge unused layers', () => { this.purge(); });
        add('yt', 'Layer from selection', () => {
            void ask({ title: 'Layer from selection', text: 'The ' + this.ed.selection.size + ' selected entities move to a new layer.',
                fields: [{ key: 'name', label: 'Name', value: this.ed.uniqueLayerName('Layer') }],
                buttons: [{ id: 'ok', label: 'Create' }, { id: 'cancel', label: 'Cancel' }], cancel: 'cancel' }).then((r) => {
                if (r.button === 'ok') this.fromSelection(r.values['name'] ?? '');
            });
        }, () => this.ed.selection.size > 0);
        add('yj', 'Move selection to current layer', () => { this.moveToCurrent(); }, () => this.ed.selection.size > 0);
        add('yb', 'Activate layer of entity', () => {
            const layers = new Set([...this.ed.selection].map((id) => this.d.entity(id)?.layer));
            const one = layers.size === 1 ? [...this.ed.selection][0] : undefined;
            if (one !== undefined) {
                this.activate(one);
                return;
            }
            this.ed.startTool(new PickTool(this.ed, 'yb', 'Activate layer of entity', {
                repeat: false,
                step: (k) => (k.length ? null : { prompt: 'Select an entity', wants: ['any'] }),
                done: (k) => this.activate(k[0]?.id ?? 0),
            }));
        });
        add('yc', 'Select entities of current layer', () => {
            this.ed.setSelection([...this.ed.selection, ...this.ed.entitiesOnLayer(this.cur().id)]);
        });
        add('yd', 'Deselect entities of current layer', () => {
            const on = new Set(this.ed.entitiesOnLayer(this.cur().id));
            this.ed.setSelection([...this.ed.selection].filter((id) => !on.has(id)));
        });
        add('ym', 'Layer states', () => { this.statesDialog(); });
    }
}
