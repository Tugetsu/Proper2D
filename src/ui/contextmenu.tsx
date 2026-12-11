// Context menu (right click with no tool active). Items come from Editor.contextItems()
// and depend on the selection. Closes on Esc, on a click elsewhere, or after a choice.

import { useEffect } from 'preact/hooks';
import type { Editor } from '../app/editor';

export function ContextMenu({ ed, run }: { ed: Editor; run: (id: string) => void }) {
    const at = ed.contextMenu;
    useEffect(() => {
        if (!at) return undefined;
        const close = (e: Event): void => {
            if (e instanceof KeyboardEvent && e.key !== 'Escape') return;
            if (e instanceof MouseEvent && (e.target as Element | null)?.closest('.ctxmenu')) return;
            ed.closeContextMenu();
        };
        window.addEventListener('mousedown', close, true);
        window.addEventListener('keydown', close, true);
        return () => {
            window.removeEventListener('mousedown', close, true);
            window.removeEventListener('keydown', close, true);
        };
    }, [at, ed]);
    if (!at) return null;
    const items = ed.contextItems();
    // Keep the menu inside the drawing area.
    const h = items.length * 24 + 8;
    const x = Math.min(at.x, Math.max(0, ed.view.width - 200));
    const y = Math.min(at.y, Math.max(0, ed.view.height - h));
    return (
        <div class="ctxmenu" role="menu" aria-label="Context menu" style={{ left: x + 'px', top: y + 'px' }}
            onContextMenu={(e) => { e.preventDefault(); }}>
            {items.map((it, i) => (
                <button key={i} role="menuitem" class="menu-item" disabled={!it.enabled} onClick={() => {
                    ed.closeContextMenu();
                    run(it.cmd);
                }}>{it.label}</button>
            ))}
        </div>
    );
}
