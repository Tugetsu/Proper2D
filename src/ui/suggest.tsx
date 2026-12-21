// Suggestions while typing an expression (owner 2026-12-15, Phase 16): parameters, functions
// and constants that start with what is typed. One list for every field marked with
// `data-expr`. Arrow keys choose, Enter or Tab takes the chosen one, a click takes any;
// as long as none is chosen the keys keep their meaning in the field.
// Fields marked with `data-smart` (texts) list the smart texts after an "=" (owner 2026-12-21).

import { useEffect, useRef, useState } from 'preact/hooks';
import type { Editor } from '../app/editor';
import { suggest } from '../app/valueText';
import { suggestSmart } from '../core/smartText';

interface Choice {
    name: string;
    put: string; // What is written
    kind: string; // Shown after the name
}

type Field = HTMLInputElement | HTMLTextAreaElement;

// What can be written at the caret of a field.
function choices(ed: Editor, el: Field): { from: number; to: number; list: Choice[] } | null {
    const caret = el.selectionStart ?? el.value.length;
    if (el.dataset['smart'] !== undefined) {
        const s = suggestSmart(el.value, caret, ed.smartItems());
        return { ...s, list: s.list.map((i) => ({ name: i.code, put: i.code, kind: i.value || i.label })) };
    }
    if (el.dataset['expr'] === undefined) return null;
    const s = suggest(el.value, caret, ed.drawing.params);
    return { ...s, list: s.list.map((i) => ({ name: i.name, put: i.name + (i.kind === 'function' ? '(' : ''), kind: i.kind })) };
}

interface Open {
    el: Field;
    from: number;
    to: number;
    list: Choice[];
    at: number; // Chosen, -1: none
}

export function Suggestions({ ed }: { ed: Editor }) {
    const [open, setOpenState] = useState<Open | null>(null);
    const now = useRef<Open | null>(null);
    const taking = useRef(false);
    const setOpen = (o: Open | null): void => {
        now.current = o;
        setOpenState(o);
    };
    const take = (o: Open, s: Choice): void => {
        setOpen(null);
        taking.current = true;
        o.el.setRangeText(s.put, o.from, o.to, 'end');
        o.el.dispatchEvent(new Event('input', { bubbles: true }));
        taking.current = false;
        o.el.focus();
    };
    useEffect(() => {
        const input = (e: Event): void => {
            const el = e.target;
            if (taking.current || !(el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement)) return;
            const s = choices(ed, el);
            if (s) setOpen(s.list.length && !(e instanceof InputEvent && e.inputType === 'insertReplacementText') ? { el, ...s, at: -1 } : null);
        };
        const key = (e: KeyboardEvent): void => {
            const o = now.current;
            if (!o || e.target !== o.el) return;
            const n = o.list.length;
            if (e.ctrlKey || e.metaKey) { // Ctrl+Enter: the dialog's OK
                if (e.key === 'Enter') setOpen(null);
                return;
            }
            if (e.key === 'ArrowDown') setOpen({ ...o, at: (o.at + 1) % n });
            else if (e.key === 'ArrowUp') setOpen({ ...o, at: o.at <= 0 ? n - 1 : o.at - 1 });
            else if (e.key === 'Escape') setOpen(null);
            else {
                const s = o.list[o.at];
                if ((e.key !== 'Enter' && e.key !== 'Tab') || !s) {
                    if (e.key === 'Enter' || e.key === 'Tab') setOpen(null);
                    return;
                }
                take(o, s);
            }
            e.preventDefault();
            e.stopPropagation();
        };
        const out = (): void => { if (!taking.current) setOpen(null); };
        document.addEventListener('input', input);
        document.addEventListener('focusout', out);
        window.addEventListener('keydown', key, true);
        return () => {
            document.removeEventListener('input', input);
            document.removeEventListener('focusout', out);
            window.removeEventListener('keydown', key, true);
        };
    }, [ed]);
    if (!open) return null;
    const r = open.el.getBoundingClientRect();
    const below = r.bottom + 180 < window.innerHeight;
    return (
        <div class="suggest" role="listbox" aria-label="Suggestions" data-testid="suggest"
            style={{ left: r.left + 'px', ...(below ? { top: r.bottom + 2 + 'px' } : { bottom: window.innerHeight - r.top + 2 + 'px' }) }}>
            {open.list.map((s, i) => (
                <div key={s.name} role="option" aria-selected={i === open.at} class={i === open.at ? 'on' : ''} data-suggest={s.name}
                    ref={(el) => { if (i === open.at) el?.scrollIntoView({ block: 'nearest' }); }}
                    onMouseDown={(e) => {
                        e.preventDefault();
                        take(open, s);
                    }}><span>{s.name}</span><span class="suggest-kind">{s.kind}</span></div>
            ))}
        </div>
    );
}
