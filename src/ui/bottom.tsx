// Command line (history + input, Up/Down recalls) and status bar
// (abs X,Y | rel @dx,dy | polar @r<a | selection | DOF | snap).

import { useEffect, useRef, useState } from 'preact/hooks';
import type { Editor } from '../app/editor';
import { fmtDegPlain, fmtNum } from '../app/format';
import { SNAP_LABEL } from '../snap/snap';
import { unitScale } from '../core/units';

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

// Fixed decimals and fixed-width, right-aligned fields keep the text from jumping as
// the cursor moves (owner feedback).
function fixed(v: number, prec: number): string {
    const s = v.toFixed(prec);
    return /^-0(\.0*)?$/.test(s) ? s.slice(1) : s;
}

export function StatusBar({ ed, solver }: { ed: Editor; solver: string }) {
    const p = ed.snapped?.p ?? ed.cursorWorld;
    const prec = ed.drawing.settings.precision;
    const k = unitScale(ed.drawing.settings.unit), ap = ed.drawing.settings.anglePrecision;
    const n = (v: number): string => fixed(v / k, prec);
    let abs = '', rel = '', polar = '';
    if (p) {
        const dx = p.x - ed.relZero.x, dy = p.y - ed.relZero.y;
        abs = n(p.x) + ', ' + n(p.y);
        rel = '@' + n(dx) + ', ' + n(dy);
        let a = Math.atan2(dy, dx) * 180 / Math.PI;
        if (a < 0) a += 360;
        polar = '@' + n(Math.hypot(dx, dy)) + ' < ' + fixed(a, Math.min(ap, 3)) + '\u00B0';
    }
    const info = ed.selectionInfo();
    let sel = info.count ? info.count + ' selected' : 'No selection';
    if (info.length !== null) sel += ', length ' + fmtNum(info.length / k, prec);
    if (info.angle !== null) sel += ', angle ' + fmtDegPlain(info.angle, ap) + '\u00B0';
    const snap = SNAP_LABEL[ed.snapMode] + (ed.restriction !== 'none' ? ' / ' + ed.restriction : '');
    const width = 2 * (prec + 7) + 2; // Characters for "x, y" with room for sign and 5 digits
    return (
        <footer class="statusbar" aria-label="Status bar">
            <span class="coord" data-status="abs" title="Absolute X, Y" style={{ width: width + 'ch' }}>{abs}</span>
            <span class="coord" data-status="rel" title="Relative to the relative zero" style={{ width: (width + 1) + 'ch' }}>{rel}</span>
            <span class="coord" data-status="polar" title="Polar, relative to the relative zero"
                style={{ width: (width + 3) + 'ch' }}>{polar}</span>
            <span data-status="sel">{sel}</span>
            <span data-status="dof" title="Degrees of freedom">{ed.dofText()}</span>
            <span data-status="snap">Snap: {snap}</span>
            <span class="grow" />
            <label class="decimals" title="Decimals shown (saved in the drawing)">Decimals{' '}
                <select data-testid="decimals" value={String(prec)} onChange={(e) => {
                    ed.setPrecision(Number((e.target as HTMLSelectElement).value));
                    ed.changed();
                }}>
                    {[0, 1, 2, 3, 4, 5, 6, 7, 8].map((n) => <option key={n} value={String(n)}>{n}</option>)}
                </select>
            </label>
            <span id="solver-state" data-status="solver">{solver}</span>
        </footer>
    );
}
