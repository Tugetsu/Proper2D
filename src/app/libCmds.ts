// Library commands (SPEC 11.3): BL library panel, export a part to a library, import a
// part file, update from library, library folders, zip export / import, and inserting
// from a library entry (panel double-click, drag and drop).

import type { Id, Pt } from '../core/types';
import { addPartFromFile, readPartFile } from '../io/p2d/partFile';
import { ask } from '../ui/dialog';
import type { Editor } from './editor';
import {
    defaultPartPath, entryName, LibraryManager, libraryToZip, zipToLibrary, type LibEntry, type LibraryStore,
} from './library';
import { insertAt, insertPlacement, InsertPartTool, type InsertSource } from './partCmds';
import { P2D_KIND, type Platform } from './platform';

export const entryKey = (e: LibEntry): string => e.lib.id + '|' + e.path;

export class LibraryCommands {
    readonly manager = new LibraryManager();
    loading = false;
    private warned = new Set<string>(); // Parts whose "newer" flag was reported

    constructor(private readonly ed: Editor, private readonly platform: Platform) {}

    register(add: (id: string, label: string, run: () => void) => void): void {
        const later = (p: Promise<unknown>): void => { void p.catch((e: unknown) => { this.fail(e); }); };
        add('bl', 'Library panel', () => {
            this.ed.leftTab = this.ed.leftTab === 'library' ? 'tools' : 'library';
            this.ed.changed();
        });
        add('libexport', 'Export part to library', () => { later(this.exportDialog()); });
        add('libimport', 'Import part file', () => { later(this.importFile()); });
        add('libupdate', 'Update from library', () => { later(this.updateDialog()); });
        add('libfolders', 'Library folders', () => { later(this.foldersDialog()); });
        add('librefresh', 'Refresh libraries', () => { later(this.refresh()); });
        add('libzipexport', 'Export library to zip', () => { later(this.zipExport()); });
        add('libzipimport', 'Import library zip', () => { later(this.zipImport()); });
        this.ed.library = this;
        this.ed.partDrop = (data, at) => {
            try {
                const v = JSON.parse(data) as { key?: unknown; overrides?: unknown };
                const ov = typeof v.overrides === 'object' && v.overrides !== null ? v.overrides as Record<string, unknown> : {};
                if (typeof v.key !== 'string') return;
                this.dropAt(v.key, at, Object.fromEntries(Object.entries(ov).filter((x): x is [string, string] =>
                    typeof x[1] === 'string')));
            } catch (e) {
                this.fail(e);
            }
        };
    }

    private fail(e: unknown): void {
        this.ed.message(e instanceof Error ? e.message : String(e), 'error');
        this.ed.changed();
    }

    // Load the kept libraries (start) and read their entries.
    async init(): Promise<void> {
        this.manager.stores = await this.platform.libraries();
        await this.refresh();
    }

    async refresh(): Promise<void> {
        this.loading = true;
        this.ed.changed();
        try {
            await this.manager.refresh();
        } finally {
            this.loading = false;
        }
        for (const err of this.manager.errors) this.ed.message('Library ' + err, 'warn');
        this.checkNewer();
        this.ed.changed();
    }

    // Report drawing parts whose library file changed (once per part and version).
    checkNewer(): string[] {
        const d = this.ed.rootDrawing;
        const newer = d.parts().filter((p) => this.manager.isNewer(p));
        const fresh = newer.filter((p) => !this.warned.has(p.name + '|' + (this.manager.sourceEntry(p)?.hash ?? '')));
        for (const p of fresh) this.warned.add(p.name + '|' + (this.manager.sourceEntry(p)?.hash ?? ''));
        if (fresh.length) {
            this.ed.message('Library version newer: ' + fresh.map((p) => '"' + p.name + '"').join(', ')
                + ' (Part > Update from library)', 'warn');
        }
        return newer.map((p) => p.name);
    }

    entry(key: string): LibEntry | undefined {
        return this.manager.entries.find((e) => entryKey(e) === key);
    }

    private writable(): LibraryStore[] { return this.manager.stores; }

    private async chooseLibrary(title: string, verb: string): Promise<LibraryStore | null> {
        const libs = this.writable();
        if (!libs.length) {
            this.ed.message('No library: add a library folder first (Part > Library folders)', 'error');
            return null;
        }
        if (libs.length === 1) return libs[0] ?? null;
        const r = await ask({ title, text: 'Library:', field: { label: 'Library', value: libs[0]?.id ?? '',
            options: libs.map((l) => ({ id: l.id, label: l.name })) },
        buttons: [{ id: 'ok', label: verb }, { id: 'cancel', label: 'Cancel' }], cancel: 'cancel' });
        return r.button === 'ok' ? libs.find((l) => l.id === r.value) ?? null : null;
    }

    // Delete a part file from its library (the parts already in drawings stay).
    async removeEntry(e: LibEntry): Promise<boolean> {
        const r = await ask({ title: 'Delete from library', text: 'Delete "' + entryName(e) + '" (' + e.path + ') from the library "'
            + e.lib.name + '"? The file is removed for good. Drawings that use the part keep their own copy.',
        buttons: [{ id: 'cancel', label: 'Cancel' }, { id: 'delete', label: 'Delete' }], cancel: 'cancel' });
        if (r.button !== 'delete') return false;
        await e.lib.remove(e.path);
        this.ed.message('Deleted "' + e.path + '" from the library "' + e.lib.name + '"');
        await this.refresh();
        return true;
    }

    // ---- insert from a library entry ----

    source(e: LibEntry): InsertSource {
        return {
            name: entryName(e),
            preview: () => this.manager.preview(e),
            resolve: (tx) => this.manager.insertPart(tx, e),
        };
    }

    // Start inserting an entry (double-click in the panel): clicks place instances.
    insertEntry(e: LibEntry, overrides: Record<string, string> = {}): void {
        if (!e.file) {
            this.ed.message(e.path + ': ' + (e.error ?? 'not a part file'), 'error');
            return;
        }
        this.ed.startTool(new InsertPartTool(this.ed, this.source(e), overrides), 'part');
    }

    // Drop from the panel: one instance at the screen point (drawing part 'd:<id>' or an entry key).
    dropAt(key: string, screen: Pt, overrides: Record<string, string> = {}): Id | null {
        const at = this.ed.view.toWorld(this.ed.toVirtual(screen.x, screen.y));
        const pl = insertPlacement(this.ed);
        if (key.startsWith('d:')) {
            const pid = Number(key.slice(2));
            if (!this.ed.drawing.part(pid)) return null;
            return insertAt(this.ed, { name: '', preview: () => null, resolve: () => pid }, at, overrides, pl);
        }
        const e = this.entry(key);
        if (!e?.file) return null;
        return insertAt(this.ed, this.source(e), at, overrides, pl);
    }

    // ---- export / import / update ----

    async exportDialog(partId?: Id): Promise<void> {
        const d = this.ed.rootDrawing;
        if (this.ed.partCmds.edit) {
            this.ed.message('Finish editing the part first', 'error');
            return;
        }
        const sel = this.ed.partCmds.selectedInstancePart();
        let pid = partId ?? sel?.part;
        if (pid === undefined) {
            const parts = d.parts();
            if (!parts.length) {
                this.ed.message('The drawing has no parts', 'error');
                return;
            }
            const r = await ask({ title: 'Export part to library', text: 'Part:', field: { label: 'Part',
                value: String(parts[0]?.id ?? ''), options: parts.map((p) => ({ id: String(p.id), label: p.name })) },
            buttons: [{ id: 'ok', label: 'Next' }, { id: 'cancel', label: 'Cancel' }], cancel: 'cancel' });
            if (r.button !== 'ok') return;
            pid = Number(r.value);
        }
        const p = d.part(pid);
        if (!p) return;
        const lib = await this.chooseLibrary('Export part to library', 'Next');
        if (!lib) return;
        const r = await ask({ title: 'Export part to library', text: 'Part "' + p.name + '" to library "' + lib.name
            + '". Folders are categories; an existing file is replaced.',
        fields: [{ key: 'path', label: 'File', value: p.source?.library === lib.name ? p.source.path : defaultPartPath(p) }],
        buttons: [{ id: 'ok', label: 'Export' }, { id: 'cancel', label: 'Cancel' }], cancel: 'cancel' });
        if (r.button !== 'ok') return;
        let path = (r.values['path'] ?? '').trim();
        if (!/\.p2d$/i.test(path)) path += '.p2d';
        await this.exportPart(pid, lib, path);
    }

    async exportPart(pid: Id, lib: LibraryStore, path: string): Promise<boolean> {
        const d = this.ed.rootDrawing;
        const src = await this.manager.exportPart(d, pid, lib, path);
        // The drawing's copy is now that library version.
        const ok = this.ed.runChange('Export part to library', (tx) => { tx.updatePart(pid, { source: src }); });
        if (ok) this.ed.message('Exported part "' + (d.part(pid)?.name ?? '') + '" to ' + lib.name + '/' + src.path);
        this.ed.changed();
        return ok;
    }

    async importFile(): Promise<void> {
        const r = await this.platform.open(P2D_KIND);
        if (!r) return;
        this.importText(r.text, r.ref.name);
    }

    importText(text: string, name: string): Id | null {
        const f = readPartFile(text, name);
        let pid = 0;
        if (!this.ed.runChange('Import part file', (tx) => { pid = addPartFromFile(tx, f, null); })) return null;
        this.ed.message('Imported part "' + (this.ed.drawing.part(pid)?.name ?? '') + '" (BI inserts it)');
        return pid;
    }

    async updateDialog(): Promise<void> {
        const d = this.ed.rootDrawing;
        const newer = d.parts().filter((p) => this.manager.isNewer(p));
        if (!newer.length) {
            this.ed.message('No drawing part has a newer library version');
            this.ed.changed();
            return;
        }
        const r = await ask({ title: 'Update from library', text: 'The library file of these parts changed. Update the '
            + 'part (all its instances follow) or keep the drawing\'s copy.',
        field: { label: 'Part', value: String(newer[0]?.id ?? ''), options: [
            ...newer.map((p) => ({ id: String(p.id), label: p.name + ' (' + (p.source?.path ?? '') + ')' })),
            ...(newer.length > 1 ? [{ id: 'all', label: 'All ' + newer.length + ' parts' }] : [])] },
        buttons: [{ id: 'update', label: 'Update from library' }, { id: 'keep', label: 'Keep drawing copy' },
            { id: 'cancel', label: 'Cancel' }], cancel: 'cancel' });
        if (r.button === 'cancel') return;
        const ids = r.value === 'all' ? newer.map((p) => p.id) : [Number(r.value)];
        if (r.button === 'update') this.update(ids); else this.keep(ids);
    }

    update(ids: Id[]): boolean {
        const ok = this.ed.runChange('Update from library', (tx) => { for (const id of ids) this.manager.updatePart(tx, id); });
        if (ok) this.ed.message('Updated ' + ids.length + ' part(s) from the library');
        return ok;
    }

    // Keep the drawing's copy: it counts as based on the current library version, so the
    // flag goes away until the file changes again (DECISIONS 2026-12-13, Claude).
    keep(ids: Id[]): boolean {
        return this.ed.runChange('Keep drawing copy of part', (tx) => {
            for (const id of ids) {
                const p = tx.drawing.part(id);
                const e = p ? this.manager.sourceEntry(p) : undefined;
                if (p?.source && e) tx.updatePart(id, { source: { ...p.source, hash: e.hash } });
            }
        });
    }

    // ---- folders and zip ----

    async foldersDialog(): Promise<void> {
        const libs = this.manager.stores;
        const r = await ask({ title: 'Library folders', text: libs.length ? 'Libraries: ' + libs.map((l) => l.name).join(', ')
            : 'No libraries yet.',
        ...(libs.length ? { field: { label: 'Library', value: libs[0]?.id ?? '', options: libs.map((l) => ({ id: l.id,
            label: l.name + (l.kind === 'browser' ? ' (browser storage)' : '') })) } } : {}),
        buttons: [{ id: 'add', label: 'Add folder...' }, ...(libs.length ? [{ id: 'remove', label: 'Remove' }] : []),
            { id: 'close', label: 'Close' }], cancel: 'close' });
        if (r.button === 'add') {
            const lib = await this.platform.addLibrary();
            if (!lib) return;
            this.manager.stores = [...libs.filter((l) => l.id !== lib.id), lib];
            await this.refresh();
            this.ed.message('Added library "' + lib.name + '"');
        } else if (r.button === 'remove') {
            const lib = libs.find((l) => l.id === r.value);
            if (!lib) return;
            if (lib.kind === 'browser') {
                this.ed.message('The browser library cannot be removed', 'error');
                return;
            }
            await this.platform.removeLibrary(lib.id);
            this.manager.stores = libs.filter((l) => l !== lib);
            await this.refresh();
            this.ed.message('Removed library "' + lib.name + '" (its files are not deleted)');
        }
    }

    async zipExport(): Promise<void> {
        const lib = await this.chooseLibrary('Export library to zip', 'Export');
        if (!lib) return;
        const bytes = await libraryToZip(lib);
        if (await this.platform.saveBytes(lib.name.replace(/[\\/:*?"<>|]/g, '_') + '.zip', bytes, 'Zip archive', 'zip')) {
            this.ed.message('Exported library "' + lib.name + '" to a zip file');
        }
    }

    async zipImport(): Promise<void> {
        const f = await this.platform.openBytes('Zip archive', ['zip']);
        if (!f) return;
        const lib = await this.chooseLibrary('Import library zip', 'Import');
        if (!lib) return;
        await this.importZip(new Uint8Array(f.bytes), lib);
    }

    async importZip(bytes: Uint8Array, lib: LibraryStore): Promise<number> {
        const r = await zipToLibrary(bytes, lib);
        await this.refresh();
        this.ed.message('Imported ' + r.written.length + ' part file(s) into "' + lib.name + '"'
            + (r.skipped.length ? '; skipped ' + r.skipped.join('; ') : ''), r.skipped.length ? 'warn' : 'info');
        return r.written.length;
    }
}
