// Menu bar (SPEC 3). Click opens a menu; hovering moves between open menus and opens their
// submenus; a click outside or Esc closes. Items of later phases are disabled.

import { isGroup, keyPathOf, nodeAt } from '../app/keytree';
import { useEffect, useLayoutEffect, useRef, useState } from 'preact/hooks';
import type { Editor } from '../app/editor';
import { comboFor, DEFAULT_KEYS } from '../app/keymap';
import type { FileRef } from '../app/platform';
import { commandIcon, nodeIcon, RowIcon } from './icons';
import { isMenuGroup, MENUS, type MenuGroup, type MenuItem } from './menus';

function enabled(ed: Editor, it: MenuItem): boolean {
    if (!it.cmd) return false;
    const c = ed.commands.get(it.cmd);
    return !!c && (c.enabled ? c.enabled() : true);
}

function Item({ ed, it, pick, at }: { ed: Editor; it: MenuItem; pick: (cmd: string) => void; at?: string }) {
    return (
        <button role="menuitem" class="menu-item" disabled={!enabled(ed, it)} title={it.cmd ? undefined : 'Phase ' + it.phase}
            onClick={() => { if (it.cmd) pick(it.cmd); }}>
            <span class="menu-label"><RowIcon name={it.cmd ? commandIcon(it.cmd) : null} />{it.label}</span>
            <span class="menu-key">{menuKey(ed, it, at)}</span>
        </button>
    );
}

function Submenu({ ed, g, on, open, pick }: { ed: Editor; g: MenuGroup; on: boolean; open: () => void; pick: (cmd: string) => void }) {
    const box = useRef<HTMLDivElement>(null);
    // Beside its row, on the other side or higher where the window ends.
    useLayoutEffect(() => {
        const el = box.current, row = el?.parentElement?.getBoundingClientRect();
        if (!el || !row) return;
        if (row.right + el.offsetWidth > window.innerWidth) {
            el.style.left = 'auto';
            el.style.right = '100%';
        }
        el.style.top = Math.min(-4, window.innerHeight - el.offsetHeight - row.top) + 'px';
    }, [on]);
    return (
        <div class="menu-group" onMouseEnter={open}>
            <button role="menuitem" class={'menu-item' + (on ? ' on' : '')} aria-haspopup="true" aria-expanded={on} onClick={open}>
                <span class="menu-label"><RowIcon name={nodeIcon(g.path.split(' '))} />{g.label}</span>
                <span class="menu-key">{'\u25B8'}</span>
            </button>
            {on && (
                <div ref={box} class="menu-items sub" role="menu" aria-label={g.label}>
                    {g.items.map((it, k) => (it === 'sep' ? <hr key={k} /> : <Item key={k} ed={ed} it={it} pick={pick} at={g.path} />))}
                </div>
            )}
        </div>
    );
}

export function MenuBar({ ed, onCommand, recent = [], onRecent }: { ed: Editor; onCommand: (id: string) => void;
    recent?: readonly FileRef[]; onRecent?: (r: FileRef) => void }) {
    const [open, setOpenMenu] = useState<number | null>(null);
    const [sub, setSub] = useState<string | null>(null); // Label of the open submenu
    const setOpen = (i: number | null): void => {
        setOpenMenu(i);
        setSub(null);
    };
    const pick = (cmd: string): void => {
        setOpen(null);
        onCommand(cmd);
    };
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
                            {m.items.map((it, k) => (it === 'sep' ? <hr key={k} />
                                : isMenuGroup(it) ? <Submenu key={k} ed={ed} g={it} on={sub === it.label} open={() => { setSub(it.label); }} pick={pick} />
                                    : <div key={k} onMouseEnter={() => { setSub(null); }}><Item ed={ed} it={it} pick={pick} /></div>))}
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
function menuKey(ed: Editor, it: MenuItem, at?: string): string {
    const bound = it.cmd ? comboFor(ed.keys, it.cmd, document.body.dataset['desktop'] !== '1') : null;
    if (bound) return bound;
    if (it.key && !(it.cmd && BINDABLE.has(it.cmd))) return it.key;
    // Otherwise the canvas keys of the key tree (Phase 14), e.g. "M T R".
    // In a submenu those of its own group: Explode is in several.
    const g = at ? nodeAt(at.split(' ')) : null;
    const own = g && isGroup(g) ? g.items.find((n) => !isGroup(n) && n.cmd === it.cmd) : undefined;
    if (own) return at + ' ' + own.key;
    const path = it.cmd ? keyPathOf(it.cmd) : null;
    return path ? path.split('').join(' ') : '';
}
