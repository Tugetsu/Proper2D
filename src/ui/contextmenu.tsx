// Context menu (right click with no tool active). First what fits the selection
// (Editor.contextItems()), then the groups of the key tree as submenus (Altium style,
// owner 2026-12-15), without File, Edit and Help (owner 2026-12-20). It looks like the key panel (owner 2026-12-16, Phase 16): the key of
// each entry stands in front of it and picks it - digits for the selection, the letters of
// the key tree for the rest. Closes on Esc, on a press anywhere else, or after a choice.

import { useEffect, useLayoutEffect, useRef } from 'preact/hooks';
import type { Editor } from '../app/editor';
import { commandIcon, nodeIcon, RowIcon } from './icons';
import { CONTEXT_TREE, isGroup, keyPathOf, nodeAt, type KeyNode } from '../app/keytree';

// Only a mouse that really moved opens or closes submenus: one opened with a letter must
// not react to the cursor that happens to be over it.
let lastMouse = { x: NaN, y: NaN };
let openedAt: object | null = null; // The menu position lastMouse was set for

const moved = (f: () => void) => (e: MouseEvent): void => {
    if (Math.abs(e.clientX - lastMouse.x) < 1.5 && Math.abs(e.clientY - lastMouse.y) < 1.5) return; // Also rounding
    lastMouse = { x: e.clientX, y: e.clientY };
    f();
};

function NodeItem({ ed, n, level, run }: { ed: Editor; n: KeyNode; level: number; run: (id: string) => void }) {
    const group = isGroup(n);
    const c = group ? undefined : ed.commands.get(n.cmd);
    const on = ed.contextPath[level] === n.key;
    const open = (): void => {
        const path = [...ed.contextPath.slice(0, level), ...(group ? [n.key] : [])];
        if (path.join() !== ed.contextPath.join()) ed.openContextPath(path);
    };
    return (
        <button role="menuitem" class={'menu-item' + (on ? ' on' : '')} data-ctx={[...ed.contextPath.slice(0, level), n.key].join('')}
            aria-haspopup={group} aria-expanded={group ? on : undefined} disabled={!group && !(c && (c.enabled ? c.enabled() : true))}
            onMouseMove={moved(open)} onClick={() => {
                if (group) {
                    open();
                    return;
                }
                ed.closeContextMenu();
                run(n.cmd);
            }}>
            <RowIcon name={nodeIcon([...ed.contextPath.slice(0, level), n.key])} />
            <span class="key">{n.key}</span><span class="ctx-label">{n.label}</span><span class="menu-key">{group ? '\u25B8' : ''}</span>
        </button>
    );
}

function Title({ text, path }: { text: string; path: string }) {
    return <div class="key-panel-title">{text}{path ? <span class="key-panel-path">{path}</span> : null}</div>;
}

export function ContextMenu({ ed, run }: { ed: Editor; run: (id: string) => void }) {
    const at = ed.contextMenu;
    const box = useRef<HTMLDivElement>(null);
    useEffect(() => {
        if (!at) return undefined;
        const close = (e: Event): void => {
            if (!ed.contextMenu) return; // Closed already, not drawn yet: the key is for the tool
            if (e instanceof KeyboardEvent && e.key !== 'Escape') return;
            if (e instanceof MouseEvent && (e.target as Element | null)?.closest('.ctxmenu')) return;
            ed.closeContextMenu();
            if (e instanceof KeyboardEvent) e.stopPropagation();
        };
        window.addEventListener('mousedown', close, true);
        window.addEventListener('keydown', close, true);
        return () => {
            window.removeEventListener('mousedown', close, true);
            window.removeEventListener('keydown', close, true);
        };
    }, [at, ed]);
    const path = ed.contextPath;
    // Places: the menu at the cursor, each submenu beside its entry; all inside the drawing area.
    useLayoutEffect(() => {
        const host = box.current, area = host?.parentElement;
        if (!at || !host || !area) return;
        const W = area.clientWidth, H = area.clientHeight, o = area.getBoundingClientRect();
        const cols = [...host.querySelectorAll<HTMLElement>('.ctxmenu')];
        let left = false; // Submenus keep going the way the last one opened while there is room
        cols.forEach((el, i) => {
            el.style.maxHeight = H + 'px';
            const w = el.offsetWidth, h = el.offsetHeight;
            // Beside the cursor, on its other side where there is no room.
            let x = at.x + w <= W ? at.x : at.x - w, y = at.y + h <= H ? at.y : at.y - h;
            if (i === 0) {
                // Once per menu, also when a letter came before the first drawing.
                if (openedAt !== at) lastMouse = { x: o.left + at.x, y: o.top + at.y };
                openedAt = at;
            } else {
                const a = host.querySelector(`[data-ctx="${path.slice(0, i).join('')}"]`)?.getBoundingClientRect();
                const p = cols[i - 1]?.getBoundingClientRect();
                if (!a || !p) return;
                const fitsR = p.right - o.left + w <= W, fitsL = p.left - o.left - w >= 0;
                left = left ? fitsL || !fitsR : !fitsR;
                x = left ? p.left - o.left - w + 2 : p.right - o.left - 2;
                y = a.top - o.top - 4;
            }
            el.style.left = Math.max(0, Math.min(x, W - w)) + 'px';
            el.style.top = Math.max(0, Math.min(y, H - h)) + 'px';
        });
    }, [at, path.join()]);
    if (!at) return null;
    const items = ed.contextItems();
    const subs = path.map((_, i) => ({ n: nodeAt(path.slice(0, i + 1), CONTEXT_TREE), level: i + 1 }));
    return (
        <div ref={box} onContextMenu={(e) => { e.preventDefault(); }}>
            <div class="ctxmenu" role="menu" aria-label="Context menu">
                <Title text={ed.contextTitle()} path="" />
                {items.map((it, i) => (
                    <button key={i} role="menuitem" class="menu-item" disabled={!it.enabled} onMouseMove={moved(() => { ed.openContextPath([]); })}
                        onClick={() => {
                            ed.closeContextMenu();
                            run(it.cmd);
                        }}><RowIcon name={commandIcon(it.cmd)} /><span class="key">{i < 9 ? i + 1 : ''}</span><span class="ctx-label">{it.label}</span><span class="menu-key">{keyPathOf(it.cmd)?.split('').join(' ') ?? ''}</span></button>
                ))}
                {items.length > 0 && <hr />}
                {CONTEXT_TREE.items.map((n) => <NodeItem key={n.key} ed={ed} n={n} level={0} run={run} />)}
                <div class="key-panel-foot">Backspace: up, Esc: close</div>
            </div>
            {subs.map(({ n, level }) => (n && isGroup(n) ? (
                <div key={level} class="ctxmenu" role="menu" aria-label={n.label} data-testid={'ctx-sub-' + level}>
                    <Title text={n.label} path={path.slice(0, level).join(' ')} />
                    {n.items.map((c) => <NodeItem key={c.key} ed={ed} n={c} level={level} run={run} />)}
                </div>
            ) : null))}
        </div>
    );
}
