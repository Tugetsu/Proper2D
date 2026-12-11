// Command line (history + input, Up/Down recalls) and status bar
// (abs X,Y | rel @dx,dy | polar @r<a | selection | DOF | snap).

import { useEffect, useRef, useState } from 'preact/hooks';
import type { Editor } from '../app/editor';
import { fmtDegPlain, fmtNum } from '../app/format';
import { SNAP_LABEL } from '../snap/snap';

export interface CmdLineApi {
    focus(text?: string): void;
}

export function CommandLine({ ed, api }: { ed: Editor; api: (a: CmdLineApi) => void }) {
    const input = useRef<HTMLInputElement>(null);
    const log = useRef<HTMLDivElement>(null);
    const [text, setText] = useState('');
    const [hist, setHist] = useState<{ list: string[]; pos: number }>({ list: [], pos: 0 });
    useEffect(() => {
        api({
            focus: (t?: string) => {
                if (t !== undefined) setText(t);
                input.current?.focus();
            },
        });
    }, [api]);
    const msgs = ed.messages.slice(-200);
    useEffect(() => {
        const el = log.current;
        if (el) el.scrollTop = el.scrollHeight;
    }, [msgs.length]);
    const onKey = (e: KeyboardEvent): void => {
        if (e.key === 'Enter') {
            e.preventDefault();
            const t = text;
            setText('');
            if (t.trim() !== '') {
                const list = hist.list.at(-1) === t ? hist.list : [...hist.list, t];
                setHist({ list, pos: list.length });
            } else {
                setHist({ ...hist, pos: hist.list.length });
            }
            ed.submit(t);
            ed.changed();
        } else if (e.key === 'ArrowUp' || e.key === 'ArrowDown') {
            e.preventDefault();
            const pos = Math.max(0, Math.min(hist.list.length, hist.pos + (e.key === 'ArrowUp' ? -1 : 1)));
            setHist({ ...hist, pos });
            setText(hist.list[pos] ?? '');
        } else if (e.key === 'Escape') {
            e.preventDefault();
            e.stopPropagation();
            if (text !== '') setText('');
            else {
                ed.escape();
                input.current?.blur();
                ed.changed();
            }
        }
    };
    return (
        <div class="cmdline">
            <div class="cmd-log" ref={log} aria-label="Command history" data-testid="cmd-log">
                {msgs.map((m, i) => <div key={i} class={'msg ' + m.level}>{m.level === 'input' ? '> ' + m.text : m.text}</div>)}
            </div>
            <div class="cmd-row">
                <label class="cmd-prompt" for="cmd-input">{ed.prompt || 'Command'}:</label>
                <input id="cmd-input" ref={input} value={text} autocomplete="off" spellcheck={false}
                    onInput={(e) => { setText((e.target as HTMLInputElement).value); }} onKeyDown={onKey} />
            </div>
        </div>
    );
}

export function StatusBar({ ed, solver }: { ed: Editor; solver: string }) {
    const p = ed.snapped?.p ?? ed.cursorWorld;
    const prec = ed.drawing.settings.precision;
    const n = (v: number): string => fmtNum(v, prec);
    let abs = '-', rel = '-', polar = '-';
    if (p) {
        const dx = p.x - ed.relZero.x, dy = p.y - ed.relZero.y;
        abs = n(p.x) + ', ' + n(p.y);
        rel = '@' + n(dx) + ', ' + n(dy);
        polar = '@' + n(Math.hypot(dx, dy)) + '<' + fmtDegPlain(Math.atan2(dy, dx), prec);
    }
    const snap = SNAP_LABEL[ed.snapMode] + (ed.restriction !== 'none' ? ' / ' + ed.restriction : '');
    return (
        <footer class="statusbar" aria-label="Status bar">
            <span data-status="abs" title="Absolute">{abs}</span>
            <span data-status="rel" title="Relative to relative zero">{rel}</span>
            <span data-status="polar" title="Polar relative">{polar}</span>
            <span data-status="sel">{ed.selection.size ? ed.selection.size + ' selected' : 'No selection'}</span>
            <span data-status="dof" title="Degrees of freedom (Phase 2)">DOF -</span>
            <span data-status="snap">Snap: {snap}</span>
            <span class="grow" />
            <span id="solver-state" data-status="solver">{solver}</span>
        </footer>
    );
}
