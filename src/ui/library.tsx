// Library panel (left dock tab, SPEC 11.3): the drawing's parts and the libraries with
// their category tree, search by name / tag, generated thumbnails, a preview with the
// exposed parameters to set before inserting; double-click or drag onto the drawing
// inserts. Drawing parts can be edited from here.

import { useState } from 'preact/hooks';
import type { Actions } from '../app/actions';
import type { Editor } from '../app/editor';
import { entryKey } from '../app/libCmds';
import { entryName, type LibEntry } from '../app/library';
import { evalParams } from '../core/params';
import type { Drawing } from '../core/drawing';
import type { Id, Part } from '../core/types';
import { partThumb, type Thumb } from '../render/thumb';

export const PART_MIME = 'application/x-proper2d-part';

function ThumbSvg({ t, size }: { t: Thumb | null; size: number }) {
    if (!t) return <div class="lib-thumb empty" style={{ width: size + 'px', height: size + 'px' }} />;
    return (
        <svg class="lib-thumb" width={size} height={size} viewBox={t.viewBox} preserveAspectRatio="xMidYMid meet">
            <path d={t.d} fill="none" stroke="currentColor" stroke-width="1.2" vector-effect="non-scaling-stroke" />
        </svg>
    );
}

// One item of the list: a drawing part ('d:<id>') or a library entry (its key).
interface Item {
    key: string;
    name: string;
    part: Readonly<Part> | null; // Definition (drawing part, or the entry's part in its preview holder)
    holder: Drawing | null;
    entry: LibEntry | null;
    newer: boolean;
    error: string | null;
}

export function LibraryPanel({ ed, actions }: { ed: Editor; actions: Actions }) {
    const lc = actions.library;
    const m = lc.manager;
    const [q, setQ] = useState('');
    const [scope, setScope] = useState<string>('drawing'); // 'drawing' or '<libId>' or '<libId>|<category>'
    const [sel, setSel] = useState<string | null>(null);
    const [values, setValues] = useState<Record<string, string>>({});
    const root = ed.rootDrawing;

    const words = q.toLowerCase().split(/\s+/).filter(Boolean);
    const items: Item[] = [];
    if (scope === 'drawing' || q) {
        for (const p of root.parts()) {
            const hay = [p.name, p.description, p.category, ...p.tags].join(' ').toLowerCase();
            if (!words.every((w) => hay.includes(w))) continue;
            items.push({ key: 'd:' + p.id, name: p.name, part: p, holder: root, entry: null, newer: m.isNewer(p), error: null });
        }
    }
    if (scope !== 'drawing' || q) {
        const [lib, cat] = scope === 'drawing' ? [null, null] : (scope.split('|') as [string, string | undefined]);
        for (const e of m.search(q, cat ?? null, lib)) {
            const pv = m.preview(e);
            items.push({ key: entryKey(e), name: entryName(e), part: pv ? pv.holder.part(pv.part) ?? null : null,
                holder: pv?.holder ?? null, entry: e, newer: false, error: e.error });
        }
    }
    const cur = items.find((i) => i.key === sel) ?? null;

    const select = (it: Item): void => {
        if (it.key === sel) return; // A double-click selects twice: keep the values
        setSel(it.key);
        setValues({});
    };
    const overrides = (): Record<string, string> => Object.fromEntries(Object.entries(values).filter(([, v]) => v.trim() !== ''));
    const insert = (it: Item): void => {
        if (it.entry) lc.insertEntry(it.entry, overrides());
        else if (it.part) ed.partCmds.startInsertWith(it.part.id, overrides());
    };

    const del = (it: Item): void => {
        void (it.entry ? lc.removeEntry(it.entry) : ed.partCmds.deleteDialog(it.part?.id ?? 0)).catch(report(ed));
    };

    const tree = (
        <div class="lib-tree" role="tree" aria-label="Library categories">
            <div role="treeitem" aria-selected={scope === 'drawing'} class={'lib-node' + (scope === 'drawing' ? ' on' : '')}
                onClick={() => { setScope('drawing'); }}>This drawing ({root.parts().length})</div>
            {m.stores.map((s) => (
                <div key={s.id}>
                    <div role="treeitem" aria-selected={scope === s.id} class={'lib-node lib-lib' + (scope === s.id ? ' on' : '')}
                        title={s.id} onClick={() => { setScope(s.id); }}>{s.name}</div>
                    {m.categories(s.id).map((c) => {
                        const k = s.id + '|' + c;
                        const depth = c.split('/').length;
                        return (
                            <div key={k} role="treeitem" aria-selected={scope === k} class={'lib-node' + (scope === k ? ' on' : '')}
                                style={{ paddingLeft: 6 + depth * 10 + 'px' }}
                                onClick={() => { setScope(k); }}>{c.slice(c.lastIndexOf('/') + 1)}</div>
                        );
                    })}
                </div>
            ))}
        </div>
    );

    const exposed = cur?.part?.exposed ?? [];
    const defaults = cur?.part ? evalParams(cur.part.content.params).values : new Map<string, number>();
    return (
        <div class="lib-panel" data-testid="library-panel">
            <input class="lib-search" type="search" placeholder="Search name or tag" aria-label="Search parts" value={q}
                onInput={(e) => { setQ((e.target as HTMLInputElement).value); }}
                onKeyDown={(e) => { e.stopPropagation(); }} />
            {ed.partCmds.edit && (
                <div class="lib-editing" data-testid="library-editing">Editing part <b>{ed.partCmds.editName}</b>
                    <button class="small" data-testid="library-exit-part" onClick={() => { ed.runCommand('partfinish'); ed.changed(); }}>Exit part editing</button>
                </div>
            )}
            {tree}
            {lc.loading && <div class="lib-note">Loading libraries...</div>}
            {m.stores.length === 0 && <div class="lib-note">No library yet: Add folder.</div>}
            <div class="lib-items" role="listbox" aria-label="Parts">
                {items.map((it) => (
                    <div key={it.key} role="option" aria-selected={it.key === sel} data-key={it.key} title={it.error ?? it.name}
                        class={'lib-item' + (it.key === sel ? ' on' : '') + (it.error ? ' bad' : '')} draggable={!it.error}
                        onClick={() => { select(it); }}
                        onDblClick={() => { insert(it); }} tabIndex={0}
                        onKeyDown={(e) => {
                            if (e.key !== 'Delete') return;
                            e.preventDefault();
                            e.stopPropagation();
                            select(it);
                            del(it);
                        }}
                        onDragStart={(e) => {
                            // The parameter values of the preview go along with the selected item.
                            e.dataTransfer?.setData(PART_MIME, JSON.stringify({ key: it.key,
                                overrides: it.key === sel ? overrides() : {} }));
                            if (e.dataTransfer) e.dataTransfer.effectAllowed = 'copy';
                        }}>
                        <ThumbSvg t={it.part && it.holder ? partThumb(it.holder, it.part.id) : null} size={48} />
                        <span class="lib-name">{it.name}{it.newer && <span class="lib-badge" title="Library version newer"> new</span>}</span>
                    </div>
                ))}
                {items.length === 0 && <div class="lib-note">No parts</div>}
            </div>
            {cur && (
                <div class="lib-preview" data-testid="library-preview">
                    <ThumbSvg t={cur.part && cur.holder ? partThumb(cur.holder, cur.part.id) : null} size={110} />
                    <div class="lib-title">{cur.name}</div>
                    {cur.error && <div class="lib-note err">{cur.error}</div>}
                    {cur.part?.description && <div class="lib-desc">{cur.part.description}</div>}
                    {cur.part && cur.part.tags.length > 0 && <div class="lib-desc">Tags: {cur.part.tags.join(', ')}</div>}
                    {cur.entry && <div class="lib-desc">{cur.entry.lib.name}/{cur.entry.path}</div>}
                    {exposed.map((name) => (
                        <label key={name} class="lib-param">{name}
                            <input type="text" data-param={name} data-expr placeholder={String(Number((defaults.get(name) ?? 0).toFixed(6)))}
                                value={values[name] ?? ''} onKeyDown={(e) => { e.stopPropagation(); }}
                                onInput={(e) => { setValues({ ...values, [name]: (e.target as HTMLInputElement).value }); }} />
                        </label>
                    ))}
                    <div class="lib-buttons">
                        <button class="small" disabled={!!cur.error} onClick={() => { insert(cur); }}>Insert</button>
                        {!cur.entry && cur.part && <>
                            <button class="small" onClick={() => { editPart(ed, cur.part?.id ?? 0); }}>Edit</button>
                            <button class="small" onClick={() => { void lc.exportDialog(cur.part?.id).catch(report(ed)); }}>
                                Export...</button>
                        </>}
                        {cur.newer && cur.part && <button class="small" onClick={() => { lc.update([cur.part?.id ?? 0]); }}>
                            Update from library</button>}
                        <button class="small danger" data-testid="library-delete" onClick={() => { del(cur); }}>
                            {cur.entry ? 'Delete from library...' : 'Delete from drawing...'}</button>
                    </div>
                </div>
            )}
            <div class="lib-buttons lib-foot">
                <button class="small" onClick={() => { ed.commands.get('libfolders')?.run(); }}>Folders...</button>
                <button class="small" onClick={() => { ed.commands.get('librefresh')?.run(); }}>Refresh</button>
                <button class="small" onClick={() => { ed.commands.get('libzipimport')?.run(); }}>Import zip</button>
                <button class="small" onClick={() => { ed.commands.get('libzipexport')?.run(); }}>Export zip</button>
            </div>
        </div>
    );
}

const report = (ed: Editor) => (e: unknown): void => {
    ed.message(e instanceof Error ? e.message : String(e), 'error');
    ed.changed();
};

function editPart(ed: Editor, id: Id): void {
    if (ed.partCmds.edit) {
        ed.message('Finish editing the current part first', 'error');
        ed.changed();
        return;
    }
    ed.partCmds.begin(id, null);
}
