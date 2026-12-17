// Menu bar: 15 menus (SPEC 3). Click opens a menu; hovering moves between open menus;
// a click outside or Esc closes. Items of later phases are disabled.

import { keyPathOf } from '../app/keytree';
import { useEffect, useState } from 'preact/hooks';
import type { Editor } from '../app/editor';
import { comboFor, DEFAULT_KEYS } from '../app/keymap';
import type { FileRef } from '../app/platform';
import { commandIcon, RowIcon } from './icons';
import { MENUS, type MenuItem } from './menus';

function enabled(ed: Editor, it: MenuItem): boolean {
    if (!it.cmd) return false;
    const c = ed.commands.get(it.cmd);
    return !!c && (c.enabled ? c.enabled() : true);
}

export function MenuBar({ ed, onCommand, recent = [], onRecent }: { ed: Editor; onCommand: (id: string) => void;
    recent?: readonly FileRef[]; onRecent?: (r: FileRef) => void }) {
    const [open, setOpen] = useState<number | null>(null);
    useEffect(() => {
        if (open === null) return undefined;
        const close = (e: Event): void => {
            if (e instanceof KeyboardEvent && e.key !== 'Escape') return;
            if (e instanceof MouseEvent && (e.target as Element | null)?.closest('.menubar')) return;
            setOpen(null);
        };
        window.addEventListener('mousedown', close, true);
        window.addEventListener('keydown', close, true);
        return () => {
            window.removeEventListener('mousedown', close, true);
            window.removeEventListener('keydown', close, true);
        };
    }, [open]);
    return (
        <nav class="menubar" role="menubar">
            {MENUS.map((m, i) => (
                <div key={m.label} class={'menu' + (open === i ? ' open' : '')}>
                    <button class="menu-title" role="menuitem" aria-haspopup="true" aria-expanded={open === i}
                        onMouseDown={(e) => { e.preventDefault(); setOpen(open === i ? null : i); }}
                        onMouseEnter={() => { if (open !== null) setOpen(i); }}>{m.label}</button>
                    {open === i && (
                        <div class="menu-items" role="menu" aria-label={m.label}>
                            {m.items.map((it, k) => it === 'sep' ? <hr key={k} /> : (
                                <button key={k} role="menuitem" class="menu-item" disabled={!enabled(ed, it)}
                                    title={it.cmd ? undefined : 'Phase ' + it.phase}
                                    onClick={() => {
                                        setOpen(null);
                                        if (it.cmd) onCommand(it.cmd);
                                    }}>
                                    <span class="menu-label"><RowIcon name={it.cmd ? commandIcon(it.cmd) : null} />{it.label}</span>
                                    <span class="menu-key">{menuKey(ed, it)}</span>
                                </button>
                            ))}
                            {m.label === 'File' && recent.length > 0 && <hr />}
                            {m.label === 'File' && recent.map((r, k) => (
                                <button key={'r' + k} role="menuitem" class="menu-item" data-recent={k} title={r.path ?? r.name}
                                    onClick={() => {
                                        setOpen(null);
                                        onRecent?.(r);
                                    }}><span>{k + 1}  {r.name}</span></button>
                            ))}
                        </div>
                    )}
                </div>
            ))}
        </nav>
    );
}

// Shortcut shown in a menu: the bound key (preferences), else a fixed key (Ctrl+V, Esc),
// else the command code.
const BINDABLE = new Set(DEFAULT_KEYS.map(([, c]) => c));
function menuKey(ed: Editor, it: MenuItem): string {
    const bound = it.cmd ? comboFor(ed.keys, it.cmd, document.body.dataset['desktop'] !== '1') : null;
    if (bound) return bound;
    if (it.key && !(it.cmd && BINDABLE.has(it.cmd))) return it.key;
    // Otherwise the canvas keys of the key tree (Phase 14), e.g. "M T R".
    const path = it.cmd ? keyPathOf(it.cmd) : null;
    return path ? path.split('').join(' ') : '';
}
