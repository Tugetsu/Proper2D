// Message line and status bar
// (abs X,Y | rel @dx,dy | polar @r<a | selection | DOF | snap).

import { useEffect, useRef, useState } from 'preact/hooks';
import type { Editor } from '../app/editor';
import { fmtDegPlain, fmtNum } from '../app/format';
import { SNAP_LABEL } from '../snap/snap';
import { unitScale } from '../core/units';

// What the active tool asks for, and the last message (errors, results). Nothing is typed
// here (owner 2026-12-15, Phase 16): a click opens the older messages.
export function MessageLine({ ed }: { ed: Editor }) {
    const [open, setOpen] = useState(false);
    const log = useRef<HTMLDivElement>(null);
    const msgs = ed.messages.filter((m) => m.level !== 'input');
    const last = msgs.at(-1);
    useEffect(() => {
        const el = log.current;
        if (el) el.scrollTop = el.scrollHeight;
    }, [open, msgs.length]);
    useEffect(() => {
        if (!open) return undefined;
        const close = (e: Event): void => {
            if (e instanceof KeyboardEvent ? e.key === 'Escape' : !(e.target as Element | null)?.closest('.msgline')) setOpen(false);
        };
        window.addEventListener('pointerdown', close, true);
        window.addEventListener('keydown', close, true);
        return () => {
            window.removeEventListener('pointerdown', close, true);
            window.removeEventListener('keydown', close, true);
        };
    }, [open]);
    return (
        <div class="msgline" data-testid="message-line">
            {open && (
                <div class="msg-log" ref={log} aria-label="Messages" data-testid="msg-log">
                    {msgs.map((m, i) => <div key={i} class={'msg ' + m.level}>{m.text}</div>)}
                </div>
            )}
            <button type="button" class="msg-row" title="Click: older messages" aria-expanded={open}
                onMouseDown={(e) => { e.preventDefault(); }} onClick={() => { setOpen(!open); }}>
                {ed.prompt ? <span class="msg-prompt" data-testid="prompt">{ed.prompt}</span> : null}
                <span class={'msg ' + (last?.level ?? '')} data-testid="last-message">{last?.text ?? ''}</span>
            </button>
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
    let sel = info.name || 'No selection';
    if (info.length !== null) sel += ', length ' + fmtNum(info.length / k, prec);
    if (info.area !== null) sel += ', area ' + fmtNum(info.area / (k * k), prec);
    if (info.angle !== null) sel += ', angle ' + fmtDegPlain(info.angle, ap) + '\u00B0';
    const snap = SNAP_LABEL[ed.snapMode] + (ed.restriction !== 'none' ? ' / ' + ed.restriction : '');
    const width = 2 * (prec + 7) + 2; // Characters for "x, y" with room for sign and 5 digits
    return (
        <footer class="statusbar" aria-label="Status bar">
            <span class="coord" data-status="abs" title="Absolute X, Y" style={{ width: width + 'ch' }}>{abs}</span>
            <span class="coord" data-status="rel" title="Relative to the relative zero" style={{ width: (width + 1) + 'ch' }}>{rel}</span>
            <span class="coord" data-status="polar" title="Polar, relative to the relative zero"
                style={{ width: (width + 3) + 'ch' }}>{polar}</span>
            <span data-status="sel" class="sel" title={sel}>{sel}</span>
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
