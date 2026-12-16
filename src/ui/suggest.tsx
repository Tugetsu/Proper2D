// Suggestions while typing an expression (owner 2026-12-15, Phase 16): parameters, functions
// and constants that start with what is typed. One list for every field marked with
// `data-expr`. Arrow keys choose, Enter or Tab takes the chosen one, a click takes any;
// as long as none is chosen the keys keep their meaning in the field.

import { useEffect, useRef, useState } from 'preact/hooks';
import type { Editor } from '../app/editor';
import { suggest, type Suggestion } from '../app/valueText';

interface Open {
    el: HTMLInputElement;
    from: number;
    to: number;
    list: Suggestion[];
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
    const take = (o: Open, s: Suggestion): void => {
        setOpen(null);
        taking.current = true;
        o.el.setRangeText(s.name + (s.kind === 'function' ? '(' : ''), o.from, o.to, 'end');
        o.el.dispatchEvent(new Event('input', { bubbles: true }));
        taking.current = false;
        o.el.focus();
    };
    useEffect(() => {
        const input = (e: Event): void => {
            const el = e.target;
            if (taking.current || !(el instanceof HTMLInputElement) || el.dataset['expr'] === undefined) return;
            const s = suggest(el.value, el.selectionStart ?? el.value.length, ed.drawing.params);
            setOpen(s.list.length ? { el, ...s, at: -1 } : null);
        };
        const key = (e: KeyboardEvent): void => {
            const o = now.current;
            if (!o || e.target !== o.el) return;
            const n = o.list.length;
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
