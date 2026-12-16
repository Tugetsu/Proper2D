// Application shell (SPEC 3 layout): menu bar, main toolbar, tool options bar, left dock
// (property editor, layer list), drawing area, right dock (tool palette), command line,
// status bar. Global keyboard handling (SPEC 3.2).

import { useCallback, useEffect, useRef, useState } from 'preact/hooks';
import type { Actions } from '../app/actions';
import type { Editor } from '../app/editor';
import { comboOf } from '../app/keymap';
import { CommandLine, StatusBar, type CmdLineApi } from './bottom';
import { DrawingArea } from './canvas';
import { EditBanner } from './editBanner';
import { DialogHost, dialogOpen } from './dialog';
import { PrefsDialog } from './prefs';
import { ContextMenu } from './contextmenu';
import { RightDock } from './dock';
import { MenuBar } from './menubar';
import { LibraryPanel } from './library';
import { Palette } from './palette';
import { MainToolbar, ToolOptionsBar } from './toolbars';
import { TransformBar } from './transformBar';

interface Props {
    ed: Editor;
    actions: Actions;
    solver: () => string;
}

// Webview keys that would reload, print, search or zoom the page. The desktop app
// blocks them (SPEC 2: full shortcut control); a browser keeps its own behavior.
export function blockedDesktopKey(e: { key: string; ctrlKey: boolean; metaKey: boolean; shiftKey: boolean }): boolean {
    const ctrl = e.ctrlKey || e.metaKey;
    const k = e.key.toLowerCase();
    if (e.key === 'F5' || e.key === 'F3' || e.key === 'F7' || e.key === 'F12') return true;
    if (!ctrl) return false;
    return ['r', 'p', 'f', 'g', 'u', 'j', 'h', 't', '+', '-', '=', '0'].includes(k) || (e.shiftKey && k === 'i');
}

const ARROWS: Record<string, [number, number]> = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, 1], ArrowDown: [0, -1] };

const isDesktop = (): boolean => document.body.dataset['desktop'] === '1';

const NON_TEXT_INPUTS = new Set(['checkbox', 'radio', 'color', 'button', 'submit', 'range', 'file']);

// A field where typed characters and Ctrl+C/V/A/Z belong to the field itself.
function isTextTarget(t: EventTarget | null): boolean {
    if (t instanceof HTMLTextAreaElement) return true;
    return t instanceof HTMLInputElement && !NON_TEXT_INPUTS.has(t.type);
}

// Other form controls (select, checkbox) keep their own keys (arrows, space) but not
// letters: those go to the canvas.
function isControlTarget(t: EventTarget | null): boolean {
    return t instanceof HTMLSelectElement || t instanceof HTMLInputElement || t instanceof HTMLButtonElement;
}

export function App({ ed, actions, solver }: Props) {
    const [, setTick] = useState(0);
    const cmd = useRef<CmdLineApi | null>(null);
    const setApi = useCallback((a: CmdLineApi) => { cmd.current = a; }, []);

    // Re-render the shell at most once per frame on editor changes.
    useEffect(() => {
        let frame = 0;
        const off = ed.onChange(() => {
            if (!frame) {
                frame = requestAnimationFrame(() => {
                    frame = 0;
                    setTick((t) => t + 1);
                });
            }
        });
        return () => {
            off();
            if (frame) cancelAnimationFrame(frame);
        };
    }, [ed]);

    // Icon size (application preferences, Phase 13).
    useEffect(() => {
        document.documentElement.style.setProperty('--icon-size', String(ed.prefs.iconSize) + 'px');
        // Interface size (owner 2026-12-15): every size in style.css is multiplied by --ui.
        document.documentElement.style.setProperty('--ui', String(ed.prefs.uiScale / 100));
    }, [ed.prefs.iconSize, ed.prefs.uiScale]);

    const run = useCallback((id: string) => {
        if (!ed.runCommand(id)) ed.message('Unknown command "' + id + '"', 'error');
        ed.changed();
    }, [ed]);

    useEffect(() => {
        const modKeys = (e: KeyboardEvent): void => {
            ed.setMods({ shift: e.shiftKey, ctrl: e.ctrlKey || e.metaKey, alt: e.altKey });
        };
        const noMods = (): void => { ed.setMods({ shift: false, ctrl: false, alt: false }); };
        const down = (e: KeyboardEvent): void => {
            modKeys(e);
            // Alt is a modifier here: on its own it must not move the focus to the browser menu.
            if (e.key === 'Alt') e.preventDefault();
            if (dialogOpen() || ed.prefsTab !== null) return;
            const ctrl = e.ctrlKey || e.metaKey;
            const k = e.key.toLowerCase();
            // Shortcuts from the key map (preferences, Phase 13).
            const combo = comboOf(e);
            const field = isTextTarget(e.target);
            // Inside text fields leave clipboard, undo and editing keys to the field. Ctrl+V:
            // the browser's paste event below carries the system clipboard text (no
            // permission prompt); Ctrl+Shift+V is left to the browser too.
            const fieldKey = field && ((ctrl && !e.altKey && ['c', 'x', 'v', 'a', 'z', 'y'].includes(k))
                || ['Delete', 'Backspace', 'Home', 'End', 'Insert', 'PageUp', 'PageDown'].includes(e.key));
            if (combo && !fieldKey && !(ctrl && k === 'v')) {
                const id = ed.keys.get(combo);
                // F5 / F6 turn the selection (quick modify) only when something is selected.
                const quick = id === 'rot+' || id === 'rot-';
                if (id && (!quick || (!ed.tool && ed.selection.size > 0))) {
                    e.preventDefault();
                    run(id);
                    return;
                }
            }
            // F5 / F6 never reload the page or leave the drawing, also with nothing selected.
            if (combo === 'F5' || combo === 'F6') {
                e.preventDefault();
                if (!ed.tool && ed.selection.size === 0) ed.message('Select something to rotate first');
                ed.changed();
                return;
            }
            // Desktop: the webview's reload, print, find and zoom keys are off.
            if (isDesktop() && blockedDesktopKey(e)) {
                e.preventDefault();
                return;
            }
            if (ctrl && !e.altKey) return;
            if (field) return;
            if (isControlTarget(e.target) && (e.key === ' ' || e.key === 'Enter' || e.key.startsWith('Arrow'))) return;
            // Quick modify (SPEC 6): arrows nudge the selection, F5 / F6 turn it by 90 degrees.
            const sel = !ed.tool && ed.selection.size > 0;
            const arrow = ARROWS[e.key];
            if (sel && arrow && !ctrl && !e.altKey) {
                e.preventDefault();
                ed.nudge(arrow[0], arrow[1], e.shiftKey);
                return;
            }
            switch (e.key) {
                case 'Escape':
                    e.preventDefault();
                    ed.escape();
                    ed.changed();
                    return;
                case 'Enter':
                    e.preventDefault();
                    ed.enter();
                    ed.changed();
                    return;
                case ' ':
                    e.preventDefault();
                    ed.setSpace(true);
                    return;
                case 'Backspace':
                    if (ed.keyTreeBack()) { // Key panel: one level up
                        e.preventDefault();
                        ed.changed();
                        return;
                    }
                    break;
                default:
            }
            // While a tool shows value boxes (Phase 11), a number typed on the canvas starts the
            // first box and Tab moves into it; letters still build commands.
            const boxes = document.querySelectorAll<HTMLInputElement>('input[data-draw-input]');
            const first = boxes[0];
            if (e.key === 'Tab' && !first && !ctrl && !e.altKey) { // Phase 16: Tab expands the selection
                e.preventDefault();
                ed.expandSelection();
                return;
            }
            const numeric = e.key === 'Tab' || /^[0-9.+\-(]$/.test(e.key);
            if (first && numeric && !ctrl && !e.altKey && ed.keyPath === null) {
                e.preventDefault();
                first.focus();
                if (e.key === 'Tab') first.select();
                else {
                    first.value = e.key;
                    ed.setInput(first.dataset['drawInput'] ?? '', e.key);
                }
                return;
            }
            if (e.key.length === 1 && !e.altKey) {
                e.preventDefault();
                const text = ed.typeOnCanvas(e.key);
                if (text !== null) cmd.current?.focus(text);
                ed.changed();
            }
        };
        const up = (e: KeyboardEvent): void => {
            modKeys(e);
            if (e.key === 'Alt') e.preventDefault();
            if (e.key === ' ') ed.setSpace(false);
        };
        const paste = (e: ClipboardEvent): void => {
            if (dialogOpen() || ed.prefsTab !== null || isTextTarget(e.target)) return;
            e.preventDefault();
            // An image on the clipboard (SPEC 12) is inserted as an image.
            const img = [...(e.clipboardData?.files ?? [])].find((f) => f.type.startsWith('image/'));
            if (img) {
                void actions.images.pasteImage(img);
                return;
            }
            actions.pasteText(e.clipboardData?.getData('text/plain') ?? null);
        };
        const unload = (e: BeforeUnloadEvent): void => {
            if (ed.rootDrawing.dirty || ed.partCmds.edit) e.preventDefault();
        };
        window.addEventListener('keydown', down);
        window.addEventListener('keyup', up);
        window.addEventListener('blur', noMods);
        window.addEventListener('beforeunload', unload);
        window.addEventListener('paste', paste);
        return () => {
            window.removeEventListener('paste', paste);
            window.removeEventListener('keydown', down);
            window.removeEventListener('blur', noMods);
            window.removeEventListener('keyup', up);
            window.removeEventListener('beforeunload', unload);
        };
    }, [ed, run, actions]);

    useEffect(() => {
        actions.setTitle();
    });

    const deleteLayer = useCallback((id: number) => { void actions.deleteLayer(id); }, [actions]);
    return (
        <div class="app">
            <MenuBar ed={ed} onCommand={run} recent={actions.recentFiles}
                onRecent={(r) => { void actions.openRef(r); }} />
            <MainToolbar ed={ed} run={run} />
            <TransformBar ed={ed} run={run} />
            <ToolOptionsBar ed={ed} />
            <div class="main">
                <aside class={'dock left' + (ed.leftTab === 'library' ? ' wide' : '')} aria-label="Left dock">
                    <div class="dock-tabs" role="tablist">
                        <button role="tab" aria-selected={ed.leftTab === 'tools'} class={ed.leftTab === 'tools' ? 'on' : ''}
                            onClick={() => { ed.leftTab = 'tools'; ed.changed(); }}>Tools</button>
                        <button role="tab" aria-selected={ed.leftTab === 'library'} class={ed.leftTab === 'library' ? 'on' : ''}
                            data-testid="tab-library" onClick={() => { ed.leftTab = 'library'; ed.changed(); }}>Library</button>
                    </div>
                    {ed.leftTab === 'tools' ? <Palette ed={ed} run={run} /> : <LibraryPanel ed={ed} actions={actions} />}
                </aside>
                <div class="drawing-wrap">
                    <DrawingArea ed={ed} />
                    <EditBanner ed={ed} />
                    <ContextMenu ed={ed} run={run} />
                </div>
                <RightDock ed={ed} deleteLayer={deleteLayer} />
            </div>
            {ed.docks.cmdline && <CommandLine ed={ed} api={setApi} />}
            {ed.docks.status && <StatusBar ed={ed} solver={solver()} />}
            {ed.prefsTab !== null && <PrefsDialog ed={ed} />}
            <DialogHost />
        </div>
    );
}
