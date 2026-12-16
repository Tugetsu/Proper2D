// File and app-level actions that need the platform or dialogs: New, Open, Save,
// Save As, Revert, Import DXF, Export DXF, layer delete, recovery. Registered as editor
// commands so menus, toolbar, keys and the command line share them.

import { Drawing } from '../core/drawing';
import type { TextFont } from '../core/fonts';
import type { FontRef, Id } from '../core/types';
import { scale } from '../core/transform';
import { UNIT_CHOICES } from '../io/dxf/common';
import { clipText, parseClipText } from '../io/p2d/clip';
import { importSvg, parseSvg } from '../io/svg/reader';
import { P2dError, parseP2d } from '../io/p2d/reader';
import { writeP2d } from '../io/p2d/writer';
import { textDefaults } from '../tools/text';
import { ask } from '../ui/dialog';
import type { Autosaver, RecoveryStore } from './autosave';
import type { Editor } from './editor';
import { LibraryCommands } from './libCmds';
import { listSystemFonts, loadSystemFont, loadUserFont, systemFontsAvailable } from './fontLoader';
import { IoCommands } from './ioCmds';
import { ImageCommands } from './imageCmds';
import { P2D_KIND, type FileRef, type Platform } from './platform';

const MENU_RECENT = 4; // Files listed in the File menu

export class Actions {
    fileRef: FileRef | null = null;
    readonly library: LibraryCommands;
    readonly io: IoCommands;
    readonly images: ImageCommands;

    constructor(
        private readonly ed: Editor,
        private readonly platform: Platform,
        private readonly autosave: Autosaver,
        private readonly store: RecoveryStore,
    ) {
        this.library = new LibraryCommands(ed, platform);
        this.images = new ImageCommands(ed, platform);
        this.io = new IoCommands(ed, platform, { newDrawing: () => this.newDrawing(), leavePart: () => { this.leavePart(); } });
        this.register();
        this.library.register((id, label, run) => { this.ed.commands.set(id, { id, label, run }); });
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
        add('recent', 'Recent files', () => { later(this.openRecentDialog()); });
        add('close', 'Close drawing', () => { later(this.closeDrawing()); });
        add('quit', 'Quit', () => { later(this.quit()); });
        add('reveal', 'Show in file manager', () => { later(this.reveal()); });
        this.io.register(add, later);
        this.images.register(add, later);
        add('cu', 'Convert drawing unit', () => { later(this.convertUnit()); });
        add('cut', 'Cut', () => { this.copy(true); });
        add('cp', 'Copy', () => { this.copy(false); });
        add('ps', 'Paste', () => { later(this.paste()); });
        add('readout', 'Toggle cursor readout', () => { this.ed.readoutOn = !this.ed.readoutOn; });
        add('zoomin', 'Zoom in', () => { this.ed.zoomBy(1.25); });
        add('zoomout', 'Zoom out', () => { this.ed.zoomBy(1 / 1.25); });
        add('ye', 'Rename current layer', () => { this.ed.message('Rename the layer in the layer list (double-click its name)'); });
        add('yr', 'Delete current layer', () => { later(this.deleteLayer(this.ed.drawing.settings.currentLayer)); });
        add('snapradius', 'Snap radius', () => { later(this.snapRadius()); });
        add('lf', 'Load font file', () => { later(this.loadFontFile()); });
        add('fy', 'Load system font', () => { later(this.loadSystemFontDialog()); });
        add('snapvalues', 'Snap values', () => { later(this.snapValues()); });
        add('keytree', 'Key tree', () => { this.ed.openKeyTree(); });
        add('update', 'Check for updates', () => { later(this.checkForUpdates()); });
        add('about', 'About', () => {
            void ask({ title: 'About Proper2D', text: 'Proper2D - parametric 2D CAD. License: GPL-3.0-or-later.',
                buttons: [{ id: 'ok', label: 'OK' }], cancel: 'ok' });
        });
    }

    // Remember a loaded font in the drawing (SPEC 4.2: font references) and make it the
    // font of the text tools.
    private useFont(f: TextFont, ref: FontRef): void {
        const refs = this.ed.drawing.settings.fonts.filter((r) => r.name !== f.name);
        this.ed.drawing.transact('Load font', (tx) => { tx.setSettings({ fonts: [...refs, ref] }); });
        textDefaults.font = f.name;
        textDefaults.fontKind = f.kind;
        this.ed.message('Loaded font "' + f.name + '" (' + (f.kind === 'single' ? 'single-line' : 'outline') + ')');
        this.ed.checkFonts();
    }

    async loadFontFile(): Promise<void> {
        const r = await this.platform.openBytes('Fonts', ['ttf', 'otf', 'svg', 'jhf']);
        if (!r) return;
        const f = await loadUserFont(r.ref.name, r.bytes);
        this.useFont(f, { name: f.name, kind: f.kind, source: 'file', path: r.ref.path ?? r.ref.name });
    }

    async loadSystemFontDialog(): Promise<void> {
        if (!systemFontsAvailable()) {
            this.ed.message('This browser cannot list system fonts; load a font file (LF) instead', 'error');
            return;
        }
        const list = await listSystemFonts();
        if (!list.length) {
            this.ed.message('No system fonts found', 'error');
            return;
        }
        const r = await ask({ title: 'System font', text: 'Font to load (' + list.length + ' found).',
            field: { label: 'Font', value: list[0]?.path ?? '', options: list.map((f) => ({ id: f.path, label: f.name })) },
            buttons: [{ id: 'ok', label: 'Load' }, { id: 'cancel', label: 'Cancel' }], cancel: 'cancel' });
        const sf = list.find((f) => f.path === r.value);
        if (r.button !== 'ok' || !sf) return;
        const f = await loadSystemFont(sf);
        this.useFont(f, { name: f.name, kind: f.kind, source: this.platform.desktop ? 'file' : 'system', path: sf.path });
    }

    // Help > Check for updates (owner idea 2026-12-14, Phase 14): only when asked (owner).
    // The install asks about unsaved changes first, because the app restarts.
    async checkForUpdates(): Promise<void> {
        const OK = [{ id: 'ok', label: 'OK' }];
        this.ed.message('Checking for updates...');
        const r = await this.platform.checkUpdate();
        if (r.kind !== 'available') {
            const text = r.kind === 'latest' ? 'Proper2D ' + r.current + ' is the latest version.' : r.reason;
            this.ed.message(text);
            await ask({ title: 'Check for updates', text, buttons: OK, cancel: 'ok' });
            return;
        }
        const notes = r.notes.trim();
        const a = await ask({ title: 'Update available', text: 'Proper2D ' + r.version + ' is available (this is ' + r.current
            + ').' + (notes ? '\n\n' + notes : '') + '\n\nDownload and install it now? Proper2D restarts afterwards.',
        buttons: [{ id: 'install', label: 'Download and install' }, { id: 'later', label: 'Later' }], cancel: 'later' });
        if (a.button !== 'install') return;
        if (!await this.confirmDiscard()) return;
        this.ed.message('Downloading Proper2D ' + r.version + '...');
        let shown = 0;
        await this.platform.installUpdate((done, total) => {
            const pct = total ? Math.floor((done / total) * 4) * 25 : 0;
            if (pct > shown && pct < 100) {
                shown = pct;
                this.ed.message('Downloading Proper2D ' + r.version + ': ' + String(pct) + ' %');
            }
        });
        this.ed.message('Proper2D ' + r.version + ' is installed; restarting');
    }

    private fail(e: unknown): void {
        this.ed.message(e instanceof Error ? e.message : String(e), 'error');
        this.ed.changed();
    }

    // Ask to save unsaved changes. Returns false when the user cancels.
    async confirmDiscard(): Promise<boolean> {
        this.leavePart();
        if (!this.ed.drawing.dirty) return true;
        const r = await ask({ title: 'Unsaved changes', text: 'Save changes to "' + this.ed.fileName + '"?',
            buttons: [{ id: 'save', label: 'Save' }, { id: 'discard', label: 'Don\'t save' },
                { id: 'cancel', label: 'Cancel' }], cancel: 'cancel' });
        if (r.button === 'cancel') return false;
        if (r.button !== 'save') return true;
        // A failed save keeps the drawing (and the window) open, with the reason shown.
        try {
            return await this.save(false);
        } catch (e) {
            this.fail(new Error('Not saved: ' + (e instanceof Error ? e.message : String(e))));
            return false;
        }
    }

    // A part being edited is written back before file actions (they act on the drawing).
    private leavePart(): void {
        if (this.ed.partCmds.edit) this.ed.partCmds.finish();
    }

    private load(d: Drawing, name: string, ref: FileRef | null): void {
        this.fileRef = ref;
        this.ed.setDrawing(d, name);
        this.library.checkNewer();
        if (d.usedImages().some((m) => m.data === null)) void this.images.loadLinked(d);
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
        if (this.openText(r.text, r.ref)) await this.addRecent(r.ref);
        await this.autosave.discard();
    }

    async reveal(): Promise<void> {
        const ref = this.fileRef;
        if (!ref || !(await this.platform.reveal(ref))) {
            this.ed.message(this.platform.desktop ? 'Save the drawing first' : 'Available in the desktop app', 'error');
            this.ed.changed();
        }
    }

    // Window title: "*name - Proper2D" (star = unsaved changes).
    title(): string {
        return (this.ed.rootDrawing.dirty || this.ed.partCmds.edit ? '*' : '') + this.ed.fileName + ' - Proper2D';
    }

    setTitle(): void { this.platform.setTitle(this.title()); }

    // Close the drawing (Ctrl+W): ask to save, then an empty drawing.
    async closeDrawing(): Promise<void> {
        if (!(await this.confirmDiscard())) return;
        this.load(new Drawing(), 'untitled.p2d', null);
        await this.autosave.discard();
        this.ed.message('Drawing closed');
        this.ed.changed();
    }

    // Window close / Quit: ask to save first. Returns true when the app may close.
    async allowClose(): Promise<boolean> {
        if (!(await this.confirmDiscard())) return false;
        await this.autosave.discard();
        return true;
    }

    async quit(): Promise<void> {
        if (await this.allowClose()) await this.platform.quit();
    }

    // The newest recent files for the File menu (desktop; owner 2026-12-15).
    recentFiles: FileRef[] = [];
    async loadRecent(): Promise<void> {
        try {
            this.recentFiles = (await this.platform.recent()).slice(0, MENU_RECENT);
        } catch {
            this.recentFiles = []; // The menu works without them
        }
        this.ed.changed();
    }

    private async addRecent(ref: FileRef): Promise<void> {
        await this.platform.addRecent(ref);
        await this.loadRecent();
    }

    // Open a recent file (desktop). The list comes from the platform.
    async openRecentDialog(): Promise<void> {
        const list = await this.platform.recent();
        if (list.length === 0) {
            this.ed.message(this.platform.desktop ? 'No recent files' : 'Recent files are available in the desktop app');
            this.ed.changed();
            return;
        }
        const r = await ask({ title: 'Recent files', text: 'Open a recently used drawing.',
            field: { label: 'File', value: '0', options: list.map((f, i) => ({ id: String(i), label: f.path ?? f.name })) },
            buttons: [{ id: 'open', label: 'Open' }, { id: 'cancel', label: 'Cancel' }], cancel: 'cancel' });
        const f = list[Number(r.value)];
        if (r.button !== 'open' || !f) return;
        await this.openRef(f);
    }

    // Open a file by reference (recent files, start file).
    async openRef(ref: FileRef): Promise<boolean> {
        if (!(await this.confirmDiscard())) return false;
        let text: string | null;
        try {
            text = await this.platform.read(ref);
        } catch (e) {
            this.fail(new Error('Cannot read ' + (ref.path ?? ref.name) + ': ' + (e instanceof Error ? e.message : String(e))));
            return false;
        }
        if (text === null) return false;
        if (!this.openText(text, ref)) return false;
        await this.addRecent(ref);
        await this.autosave.discard();
        return true;
    }

    // At start: open the file given on the command line (file association).
    async openStartFile(): Promise<boolean> {
        const r = await this.platform.startFile();
        if (!r) return false;
        if (!this.openText(r.text, r.ref)) return false;
        await this.addRecent(r.ref);
        return true;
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
        this.leavePart();
        const d = this.ed.drawing;
        const name = this.ed.fileName.endsWith('.p2d') ? this.ed.fileName : this.ed.fileName + '.p2d';
        const ref = await this.platform.save(P2D_KIND, name, writeP2d(d), this.fileRef, saveAs || !this.fileRef);
        if (!ref) return false;
        this.fileRef = ref;
        this.ed.fileName = ref.name;
        d.markSaved();
        await this.autosave.discard();
        await this.addRecent(ref);
        this.ed.message('Saved ' + ref.name);
        this.ed.changed();
        return true;
    }

    async revert(): Promise<void> {
        const ref = this.fileRef;
        if (!ref || !this.platform.canRead(ref)) {
            this.ed.message('Revert needs a file opened from disk', 'error');
            this.ed.changed();
            return;
        }
        this.leavePart();
        if (this.ed.drawing.dirty) {
            const r = await ask({ title: 'Revert', text: 'Discard all changes since the last save?',
                buttons: [{ id: 'revert', label: 'Revert' }, { id: 'cancel', label: 'Cancel' }], cancel: 'cancel' });
            if (r.button !== 'revert') return;
        }
        const text = await this.platform.read(ref);
        if (text !== null) this.openText(text, ref);
    }

    // Convert drawing unit (CU): drawings are in mm; this scales the whole drawing about the
    // origin by the ratio of two units (a drawing read with the wrong unit). Driving
    // dimensions scale with it ("(expr)*k" for expressions).
    async convertUnit(): Promise<void> {
        this.leavePart();
        const ids = [...this.ed.drawing.entityIds()];
        if (!ids.length) {
            this.ed.message('The drawing is empty', 'error');
            this.ed.changed();
            return;
        }
        const options = UNIT_CHOICES.map((c) => ({ id: c.id, label: c.label }));
        const r = await ask({ title: 'Convert drawing unit', text: 'Proper2D drawings are in millimetres. This scales the '
            + 'whole drawing about the origin, e.g. a drawing that was drawn in inches but read as millimetres: from Inches '
            + 'to Millimetres (x 25.4).', fields: [{ key: 'from', label: 'From', value: 'in', options },
            { key: 'to', label: 'To', value: 'mm', options }],
        buttons: [{ id: 'ok', label: 'Convert' }, { id: 'cancel', label: 'Cancel' }], cancel: 'cancel' });
        if (r.button !== 'ok') return;
        const from = UNIT_CHOICES.find((c) => c.id === r.values['from']), to = UNIT_CHOICES.find((c) => c.id === r.values['to']);
        if (!from || !to || from === to) return;
        const k = from.mm / to.mm;
        if (await this.ed.xf.transform(ids, scale(k), 'Convert unit', 0, { scaleExprs: true })) {
            this.ed.zoomExtents();
            this.ed.message('Converted from ' + from.label.toLowerCase() + ' to ' + to.label.toLowerCase() + ' (scale '
                + Number(k.toPrecision(10)) + ')');
        }
        this.ed.changed();
    }

    // ---- system clipboard (owner decision 2026-12-13) ----

    private clipWritten: string | null = null; // Text this window last wrote to the system clipboard

    // Copy / cut with a reference point: the internal clipboard as before, and the system
    // clipboard gets Proper2D text (for other windows).
    copy(cut: boolean): void {
        const ids = [...this.ed.selection];
        this.ed.copy(cut, (ref) => {
            const text = clipText(this.ed.drawing, ids, ref);
            this.clipWritten = text;
            void navigator.clipboard.writeText(text).catch(() => { /* Internal clipboard still works */ });
        });
    }

    // Paste: system clipboard text from another window (Proper2D) or SVG text; otherwise
    // (or when it is what this window wrote) the internal clipboard.
    async paste(): Promise<void> {
        let text: string | null;
        try {
            text = await navigator.clipboard.readText();
        } catch {
            text = null; // No permission or no text: internal clipboard
        }
        this.pasteText(text);
    }

    // Paste with the system clipboard text (Ctrl+V gives it through the paste event).
    pasteText(raw: string | null): void {
        // The system clipboard may change line ends (Windows: CRLF).
        const text = raw?.replace(/\r\n/g, '\n') ?? null;
        if (text && text !== this.clipWritten) {
            const src = parseClipText(text);
            if (src) {
                this.ed.pasteDrawing(src, 'Proper2D entities');
                return;
            }
            if (/^\s*(<\?xml[^>]*>\s*)?(<!--[\s\S]*?-->\s*)*(<!DOCTYPE[^>]*>\s*)?<svg[\s>]/i.test(text)) {
                try {
                    const d = new Drawing();
                    importSvg(d, parseSvg(text), 1);
                    this.ed.pasteDrawing(d, 'SVG');
                } catch (e) {
                    this.ed.message('Cannot paste SVG: ' + (e instanceof Error ? e.message : String(e)), 'error');
                    this.ed.changed();
                }
                return;
            }
        }
        this.ed.paste();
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

    // Values of the snaps Distance from end (SD) and Angle / length (EL).
    async snapValues(): Promise<void> {
        const ed = this.ed, r = ed.restrictSteps;
        const now = [['snapdist', 'Distance from end', ed.lengthText(ed.snapDistance)],
            ['elangle', 'Angle step, degrees (0 = off)', String(+(r.angle * 180 / Math.PI).toFixed(6))],
            ['ellength', 'Length step (0 = off)', ed.lengthText(r.length)]] as const;
        const a = await ask({ title: 'Snap values', text: 'For the snap Distance from end and the restriction Angle / length.',
            fields: now.map(([key, label, value]) => ({ key, label, value, expr: true })),
            buttons: [{ id: 'ok', label: 'OK' }, { id: 'cancel', label: 'Cancel' }], cancel: 'cancel' });
        if (a.button !== 'ok') return;
        for (const [key, , value] of now) if (a.values[key] !== value) ed.setSnapValue(key, a.values[key] ?? '');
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
