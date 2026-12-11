// Application shell (SPEC 3 layout): menu bar, main toolbar, tool options bar, left dock
// (property editor, layer list), drawing area, right dock (tool palette), command line,
// status bar. Global keyboard handling (SPEC 3.2).

import { useCallback, useEffect, useRef, useState } from 'preact/hooks';
import type { Actions } from '../app/actions';
import type { Editor } from '../app/editor';
import { CommandLine, StatusBar, type CmdLineApi } from './bottom';
import { DrawingArea } from './canvas';
import { DialogHost, dialogOpen } from './dialog';
import { LayerList, PropertyEditor } from './leftdock';
import { MenuBar } from './menubar';
import { Palette } from './palette';
import { MainToolbar, ToolOptionsBar } from './toolbars';

interface Props {
    ed: Editor;
    actions: Actions;
    solver: () => string;
}

const CTRL_KEYS: Record<string, string> = {
    z: 'oo', y: 'uu', c: 'cp', x: 'cut', v: 'ps', a: 'ta', s: 'save', o: 'open', n: 'new',
};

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

    const run = useCallback((id: string) => {
        if (!ed.runCommand(id)) ed.message('Unknown command "' + id + '"', 'error');
        ed.changed();
    }, [ed]);

    useEffect(() => {
        const down = (e: KeyboardEvent): void => {
            if (dialogOpen()) return;
            const ctrl = e.ctrlKey || e.metaKey;
            const k = e.key.toLowerCase();
            if (ctrl && !e.altKey) {
                let id = CTRL_KEYS[k];
                if (k === 'z' && e.shiftKey) id = 'uu';
                if (k === 's' && e.shiftKey) id = 'saveas';
                // Inside text fields leave clipboard and undo keys to the browser.
                if (isTextTarget(e.target) && ['c', 'x', 'v', 'a', 'z', 'y'].includes(k)) return;
                if (id) {
                    e.preventDefault();
                    run(id);
                }
                return;
            }
            if (e.key === 'F8') {
                e.preventDefault();
                run('readout');
                return;
            }
            if (isTextTarget(e.target)) return;
            if (isControlTarget(e.target) && (e.key === ' ' || e.key === 'Enter' || e.key.startsWith('Arrow'))) return;
            switch (e.key) {
                case 'Delete':
                    e.preventDefault();
                    run('er');
                    return;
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
                default:
            }
            if (e.key.length === 1 && !e.altKey) {
                e.preventDefault();
                const text = ed.typeOnCanvas(e.key);
                if (text !== null) cmd.current?.focus(text);
                ed.changed();
            }
        };
        const up = (e: KeyboardEvent): void => {
            if (e.key === ' ') ed.setSpace(false);
        };
        const unload = (e: BeforeUnloadEvent): void => {
            if (ed.drawing.dirty) e.preventDefault();
        };
        window.addEventListener('keydown', down);
        window.addEventListener('keyup', up);
        window.addEventListener('beforeunload', unload);
        return () => {
            window.removeEventListener('keydown', down);
            window.removeEventListener('keyup', up);
            window.removeEventListener('beforeunload', unload);
        };
    }, [ed, run]);

    useEffect(() => {
        document.title = (ed.drawing.dirty ? '*' : '') + ed.fileName + ' - Proper2D';
    });

    const deleteLayer = useCallback((id: number) => { void actions.deleteLayer(id); }, [actions]);
    const showLeft = ed.docks.props || ed.docks.layers;
    return (
        <div class="app">
            <MenuBar ed={ed} onCommand={run} />
            <MainToolbar ed={ed} run={run} />
            <ToolOptionsBar ed={ed} />
            <div class="main">
                {showLeft && (
                    <aside class="dock left" aria-label="Left dock">
                        {ed.docks.props && <PropertyEditor ed={ed} />}
                        {ed.docks.layers && <LayerList ed={ed} deleteLayer={deleteLayer} />}
                    </aside>
                )}
                <DrawingArea ed={ed} />
                <aside class="dock right" aria-label="Right dock">
                    <Palette ed={ed} run={run} />
                </aside>
            </div>
            {ed.docks.cmdline && <CommandLine ed={ed} api={setApi} />}
            {ed.docks.status && <StatusBar ed={ed} solver={solver()} />}
            <DialogHost />
        </div>
    );
}
