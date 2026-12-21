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
import { recoveredDrawings, type Autosaver, type RecoveryStore } from './autosave';
import type { Editor } from './editor';
import { LibraryCommands } from './libCmds';
import { loadUserFont } from './fontLoader';
import { IoCommands } from './ioCmds';
import { ImageCommands } from './imageCmds';
import { P2D_KIND, type FileRef, type Platform } from './platform';
import { Tabs } from './tabs';

const MENU_RECENT = 4; // Files listed in the File menu

export class Actions {
    readonly tabs: Tabs; // Open files (Phase 17)
    readonly library: LibraryCommands;
    readonly io: IoCommands;
    readonly images: ImageCommands;

    constructor(
        private readonly ed: Editor,
        private readonly platform: Platform,
        private readonly autosave: Autosaver,
        private readonly store: RecoveryStore,
    ) {
        this.tabs = new Tabs(ed);
        ed.filePath = () => this.tabs.path;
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
        add('nexttab', 'Next file tab', () => { this.showTab(this.tabs.index + 1); });
        add('prevtab', 'Previous file tab', () => { this.showTab(this.tabs.index - 1); });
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
        add('ye', 'Rename current layer', () => { this.ed.message('Double-click the layer in the layer list to rename it'); });
        add('yr', 'Delete current layer', () => { later(this.deleteLayer(this.ed.drawing.settings.currentLayer)); });
        add('snapradius', 'Snap radius', () => { later(this.snapRadius()); });
        add('lf', 'Load font file', () => { later(this.loadFontFile()); });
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
        if (!await this.confirmAll()) return;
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

    // The file of the shown tab.
    get fileRef(): FileRef | null { return this.tabs.current.fileRef; }
    set fileRef(r: FileRef | null) { this.tabs.current.fileRef = r; }

    // Show another file tab (wraps around at the ends).
    showTab(i: number): void {
        const n = this.tabs.count;
        if (n < 2) return;
        this.leavePart();
        this.tabs.show(((i % n) + n) % n);
        this.ed.changed();
    }

    // Ask about the unsaved changes of every tab, each shown in turn. False when the user cancels.
    async confirmAll(): Promise<boolean> {
        this.leavePart();
        for (const t of [...this.tabs.all]) {
            if (!this.tabs.dirty(t)) continue;
            this.tabs.show(this.tabs.all.indexOf(t));
            this.ed.changed();
            if (!await this.confirmDiscard()) return false;
        }
        return true;
    }

    // Ask to save unsaved changes of the shown tab. Returns false when the user cancels.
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

    // A drawing read from a file: in a new tab, or in the shown one when nothing was done in it;
    // here: in the shown tab (Revert).
    private load(d: Drawing, name: string, ref: FileRef | null, here = false): void {
        this.leavePart();
        if (here || this.tabs.blank(this.tabs.current)) this.tabs.replace(d, name, ref);
        else this.tabs.add(d, name, ref);
        this.library.checkNewer();
        if (d.usedImages().some((m) => m.data === null)) void this.images.loadLinked(d);
    }

    emptyDrawing(): Drawing { return new Drawing(undefined, { axes: this.ed.prefs.axes }); }

    // New (Phase 17): an empty drawing in a new tab.
    newDrawing(): Promise<void> {
        this.leavePart();
        this.tabs.add(this.emptyDrawing(), this.tabs.newName(), null);
        this.ed.changed();
        return Promise.resolve();
    }

    // A file that is open already: its tab is shown.
    private showOpen(ref: FileRef): boolean {
        const i = this.tabs.find(ref);
        if (i < 0) return false;
        this.showTab(i);
        this.ed.message(ref.name + ' is open already');
        this.ed.changed();
        return true;
    }

    async open(): Promise<void> {
        const r = await this.platform.open(P2D_KIND);
        if (!r) return;
        if (this.showOpen(r.ref)) return;
        if (this.openText(r.text, r.ref)) await this.addRecent(r.ref);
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

    // Close the shown tab (Ctrl+W).
    async closeDrawing(): Promise<void> { await this.closeTab(this.tabs.index); }

    // Close a tab: one with unsaved changes is shown and asked about first. The last tab leaves an
    // empty drawing. Returns false when the user cancels.
    async closeTab(i: number): Promise<boolean> {
        const t = this.tabs.all[i];
        if (!t) return false;
        this.leavePart();
        const back = this.tabs.current; // Shown again afterwards when another tab was closed
        if (this.tabs.dirty(t)) {
            this.tabs.show(i);
            this.ed.changed();
            if (!(await this.confirmDiscard())) return false;
        }
        this.tabs.remove(this.tabs.all.indexOf(t), () => this.emptyDrawing());
        const j = this.tabs.all.indexOf(back);
        if (back !== t && j >= 0) this.tabs.show(j);
        await this.autosave.sync();
        this.ed.message('Closed ' + t.fileName);
        this.ed.changed();
        return true;
    }

    // Window close / Quit: ask to save every tab first. Returns true when the app may close.
    async allowClose(): Promise<boolean> {
        if (!(await this.confirmAll())) return false;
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
        if (this.showOpen(ref)) return true;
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

    openText(text: string, ref: FileRef | null, here = false): boolean {
        try {
            const d = parseP2d(text);
            this.load(d, ref?.name ?? this.tabs.newName(), ref, here);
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
        // The time of the save goes into the file; one that was not saved keeps the time before.
        const before = d.savedAt;
        d.savedAt = Math.floor(this.ed.clock() / 1000) * 1000;
        let ref: FileRef | null = null;
        try {
            ref = await this.platform.save(P2D_KIND, name, writeP2d(d), this.fileRef, saveAs || !this.fileRef);
        } finally {
            if (!ref) d.savedAt = before;
        }
        if (!ref) return false;
        this.fileRef = ref;
        this.ed.fileName = ref.name;
        this.ed.refreshTexts();
        d.markSaved();
        await this.autosave.sync();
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
        if (text !== null) this.openText(text, ref, true);
        await this.autosave.sync();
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
    private clipFrom: Drawing | null = null; // The drawing it was copied from (file tabs, Phase 17)

    // Copy / cut with a reference point: the internal clipboard as before, and the system
    // clipboard gets Proper2D text (for other windows).
    copy(cut: boolean): void {
        const ids = [...this.ed.selection];
        this.ed.copy(cut, (ref) => {
            const text = clipText(this.ed.drawing, ids, ref);
            this.clipWritten = text;
            this.clipFrom = this.ed.drawing;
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
        // Copied in another tab: as from another window, with its constraints, parameters and layers.
        const own = this.clipWritten !== null && (text === null || text === this.clipWritten);
        if (own && this.clipWritten !== null && this.clipFrom !== this.ed.drawing) {
            const src = parseClipText(this.clipWritten);
            if (src) {
                this.ed.pasteDrawing(src, 'Proper2D entities');
                return;
            }
        }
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

    // On start: offer to recover the autosaved drawings, each in its own tab.
    async offerRecovery(): Promise<void> {
        const rec = await this.store.get();
        if (!rec) return;
        const when = new Date(rec.time).toLocaleString();
        const all = recoveredDrawings(rec), names = all.map((m) => '"' + m.name + '"').join(', ');
        const text = all.length === 1 ? 'An unsaved drawing ' + names + ' from ' + when + ' was found. Recover it?'
            : String(all.length) + ' unsaved drawings (' + names + ') from ' + when + ' were found. Recover them?';
        const r = await ask({ title: 'Recover drawing', text, buttons: [{ id: 'recover', label: 'Recover' },
            { id: 'discard', label: 'Discard' }], cancel: 'discard' });
        if (r.button === 'recover') {
            const got: string[] = [];
            for (const m of all) {
                if (!this.openText(m.text, null)) continue;
                this.ed.fileName = m.name;
                // Recovered content is not saved anywhere yet: dirty, and the record stays until
                // the user saves.
                this.ed.drawing.markUnsaved();
                got.push('"' + m.name + '"');
            }
            if (got.length) {
                this.ed.message('Recovered ' + got.join(', ') + ' (unsaved)');
                this.ed.changed();
                return;
            }
        }
        await this.autosave.discard();
    }
}
