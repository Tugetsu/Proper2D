// File and app-level actions that need the platform or dialogs: New, Open, Save,
// Save As, Revert, Import DXF, Export DXF, layer delete, recovery. Registered as editor
// commands so menus, toolbar, keys and the command line share them.

import { Drawing } from '../core/drawing';
import type { Id } from '../core/types';
import { UNIT_CHOICES } from '../io/dxf/common';
import { DxfError, importDxf, parseDxf, reportText } from '../io/dxf/reader';
import { writeDxfR12 } from '../io/dxf/writer';
import { P2dError, parseP2d } from '../io/p2d/reader';
import { writeP2d } from '../io/p2d/writer';
import { ask } from '../ui/dialog';
import type { Autosaver, RecoveryStore } from './autosave';
import type { Editor } from './editor';
import { DXF_KIND, P2D_KIND, type FileRef, type Platform } from './platform';

export class Actions {
    fileRef: FileRef | null = null;

    constructor(
        private readonly ed: Editor,
        private readonly platform: Platform,
        private readonly autosave: Autosaver,
        private readonly store: RecoveryStore,
    ) {
        this.register();
    }

    private register(): void {
        const add = (id: string, label: string, run: () => void): void => {
            this.ed.commands.set(id, { id, label, run });
        };
        const later = (p: Promise<unknown>): void => { void p.catch((e: unknown) => { this.fail(e); }); };
        add('new', 'New', () => { later(this.newDrawing()); });
        add('open', 'Open', () => { later(this.open()); });
        add('save', 'Save', () => { later(this.save(false)); });
        add('saveas', 'Save As', () => { later(this.save(true)); });
        add('revert', 'Revert', () => { later(this.revert()); });
        add('importdxf', 'Import DXF', () => { later(this.importDxf()); });
        add('exportdxf', 'Export DXF', () => { later(this.exportDxf()); });
        add('cut', 'Cut', () => { this.ed.copy(true); });
        add('readout', 'Toggle cursor readout', () => { this.ed.readoutOn = !this.ed.readoutOn; });
        add('zoomin', 'Zoom in', () => { this.ed.zoomBy(1.25); });
        add('zoomout', 'Zoom out', () => { this.ed.zoomBy(1 / 1.25); });
        add('ye', 'Rename current layer', () => { this.ed.message('Rename the layer in the layer list (double-click its name)'); });
        add('yr', 'Delete current layer', () => { later(this.deleteLayer(this.ed.drawing.settings.currentLayer)); });
        add('snapradius', 'Snap radius', () => { later(this.snapRadius()); });
        add('help', 'Command codes', () => {
            const codes = [...this.ed.commands.values()].filter((c) => /^[a-z][a-z0-9]$/.test(c.id))
                .map((c) => c.id.toUpperCase() + ' ' + c.label);
            this.ed.message('Codes: ' + codes.join(', '));
        });
        add('about', 'About', () => {
            void ask({ title: 'About Proper2D', text: 'Proper2D - parametric 2D CAD. License: GPL-3.0-or-later.',
                buttons: [{ id: 'ok', label: 'OK' }], cancel: 'ok' });
        });
    }

    private fail(e: unknown): void {
        this.ed.message(e instanceof Error ? e.message : String(e), 'error');
        this.ed.changed();
    }

    // Ask to save unsaved changes. Returns false when the user cancels.
    async confirmDiscard(): Promise<boolean> {
        if (!this.ed.drawing.dirty) return true;
        const r = await ask({ title: 'Unsaved changes', text: 'Save changes to "' + this.ed.fileName + '"?',
            buttons: [{ id: 'save', label: 'Save' }, { id: 'discard', label: 'Don\'t save' },
                { id: 'cancel', label: 'Cancel' }], cancel: 'cancel' });
        if (r.button === 'cancel') return false;
        if (r.button === 'save') return this.save(false);
        return true;
    }

    private load(d: Drawing, name: string, ref: FileRef | null): void {
        this.fileRef = ref;
        this.ed.setDrawing(d, name);
    }

    async newDrawing(): Promise<void> {
        if (!(await this.confirmDiscard())) return;
        this.load(new Drawing(), 'untitled.p2d', null);
        await this.autosave.discard();
    }

    async open(): Promise<void> {
        if (!(await this.confirmDiscard())) return;
        const r = await this.platform.open(P2D_KIND);
        if (!r) return;
        this.openText(r.text, r.ref);
        await this.autosave.discard();
    }

    openText(text: string, ref: FileRef | null): boolean {
        try {
            const d = parseP2d(text);
            this.load(d, ref?.name ?? 'untitled.p2d', ref);
            this.ed.message('Opened ' + (ref?.name ?? 'drawing'));
            return true;
        } catch (e) {
            this.ed.message('Cannot open ' + (ref?.name ?? 'file') + ': '
                + (e instanceof P2dError || e instanceof Error ? e.message : String(e)), 'error');
            this.ed.changed();
            return false;
        }
    }

    async save(saveAs: boolean): Promise<boolean> {
        const d = this.ed.drawing;
        const name = this.ed.fileName.endsWith('.p2d') ? this.ed.fileName : this.ed.fileName + '.p2d';
        const ref = await this.platform.save(P2D_KIND, name, writeP2d(d), this.fileRef, saveAs || !this.fileRef);
        if (!ref) return false;
        this.fileRef = ref;
        this.ed.fileName = ref.name;
        d.markSaved();
        await this.autosave.discard();
        this.ed.message('Saved ' + ref.name);
        this.ed.changed();
        return true;
    }

    async revert(): Promise<void> {
        const h = this.fileRef?.handle;
        if (!h) {
            this.ed.message('Revert needs a file opened from disk', 'error');
            this.ed.changed();
            return;
        }
        if (this.ed.drawing.dirty) {
            const r = await ask({ title: 'Revert', text: 'Discard all changes since the last save?',
                buttons: [{ id: 'revert', label: 'Revert' }, { id: 'cancel', label: 'Cancel' }], cancel: 'cancel' });
            if (r.button !== 'revert') return;
        }
        this.openText(await (await h.getFile()).text(), this.fileRef);
    }

    async importDxf(): Promise<void> {
        const r = await this.platform.open(DXF_KIND);
        if (!r) return;
        await this.importDxfText(r.text, r.ref.name);
    }

    async importDxfText(text: string, name: string): Promise<void> {
        let data;
        try {
            data = parseDxf(text);
        } catch (e) {
            this.ed.message('Cannot import ' + name + ': ' + (e instanceof DxfError ? e.message : String(e)), 'error');
            this.ed.changed();
            return;
        }
        let scale = data.unitMm;
        if (scale === null) {
            const u = await ask({ title: 'DXF units', text: name + ' does not say its unit ($INSUNITS). '
                + 'Which unit was it drawn in?', field: { label: 'Unit', value: 'mm',
                options: UNIT_CHOICES.map((c) => ({ id: c.id, label: c.label })) },
            buttons: [{ id: 'ok', label: 'Import' }, { id: 'cancel', label: 'Cancel' }], cancel: 'cancel' });
            if (u.button !== 'ok') return;
            scale = UNIT_CHOICES.find((c) => c.id === u.value)?.mm ?? 1;
        }
        const { report, ids } = importDxf(this.ed.drawing, data, scale);
        this.ed.setSelection(ids);
        this.ed.zoomExtents();
        this.ed.message(reportText(report) + ' from ' + name);
        for (const w of report.warnings) this.ed.message(w, 'error');
        this.ed.changed();
    }

    async exportDxf(): Promise<void> {
        const r = writeDxfR12(this.ed.drawing);
        const name = this.ed.fileName.replace(/\.p2d$/i, '') + '.dxf';
        const ref = await this.platform.save(DXF_KIND, name, r.text, null, true);
        if (!ref) return;
        this.ed.message('Exported ' + ref.name + ': ' + r.entities + ' entities'
            + (r.skipped ? ', skipped ' + r.skipped + ' (construction, hidden or non-exportable layers)' : ''));
        this.ed.changed();
    }

    async snapRadius(): Promise<void> {
        const opts = [3, 5, 8, 10, 15, 20, 30].map((v) => ({ id: String(v), label: v + ' px' }));
        const cur = String(this.ed.snapRadiusPx);
        if (!opts.some((o) => o.id === cur)) opts.push({ id: cur, label: cur + ' px' });
        const r = await ask({ title: 'Snap radius', text: 'Distance on screen within which points snap.',
            field: { label: 'Radius', value: cur, options: opts },
            buttons: [{ id: 'ok', label: 'OK' }, { id: 'cancel', label: 'Cancel' }], cancel: 'cancel' });
        if (r.button === 'ok') this.ed.setSnapRadius(Number(r.value));
    }

    async deleteLayer(id: Id): Promise<void> {
        const l = this.ed.drawing.layer(id);
        if (!l) return;
        const n = this.ed.entitiesOnLayer(id).length;
        let mode: 'move' | 'delete' = 'move';
        if (n > 0) {
            const r = await ask({ title: 'Delete layer', text: 'Layer "' + l.name + '" has ' + n + ' entities.',
                buttons: [{ id: 'move', label: 'Move them to layer 0' }, { id: 'delete', label: 'Delete them' },
                    { id: 'cancel', label: 'Cancel' }], cancel: 'cancel' });
            if (r.button === 'cancel') return;
            mode = r.button === 'delete' ? 'delete' : 'move';
        }
        this.ed.deleteLayer(id, mode);
        this.ed.changed();
    }

    // On start: offer to recover an autosaved drawing.
    async offerRecovery(): Promise<void> {
        const rec = await this.store.get();
        if (!rec) return;
        const when = new Date(rec.time).toLocaleString();
        const r = await ask({ title: 'Recover drawing', text: 'An unsaved drawing "' + rec.name + '" from ' + when
            + ' was found. Recover it?', buttons: [{ id: 'recover', label: 'Recover' },
            { id: 'discard', label: 'Discard' }], cancel: 'discard' });
        if (r.button === 'recover') {
            if (this.openText(rec.text, null)) {
                this.ed.fileName = rec.name;
                this.ed.message('Recovered "' + rec.name + '" (unsaved)');
                // Recovered content is not saved anywhere yet: mark dirty by keeping the
                // record until the user saves.
                this.ed.drawing.markUnsaved();
                this.ed.changed();
                return;
            }
        }
        await this.autosave.discard();
    }
}
