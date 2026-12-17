// A drop-down list whose rows can hold pictures (fonts, colors): what a <select> cannot show.
// Arrow keys, Enter, Esc and typing the start of a name work as in a <select>.

import type { ComponentChildren } from 'preact';
import { useEffect, useLayoutEffect, useRef, useState } from 'preact/hooks';

export interface ListItem {
    id: string;
    text: string; // Its name: tool tip, and found by typing
    data?: Record<string, string>; // data-... of the row
    row: () => ComponentChildren;
}

export interface ListSelectProps {
    label: string; // Of the list, for screen readers
    value: string; // Id of the chosen item
    shown: ComponentChildren; // On the button
    title?: string; // Tool tip of the button, else the value
    items: readonly ListItem[];
    width: number; // Least width of the list in px at interface size 1
    data: Record<string, string>; // data-... of the button
    onOpen?: () => void;
    onChange: (id: string) => void; // Only when another item is taken
}

export function ListSelect({ label, value, shown, title, items, width, data, onOpen, onChange }: ListSelectProps) {
    const [open, setOpen] = useState(false);
    const [at, setAt] = useState(0);
    const [place, setPlace] = useState<Record<string, string>>({});
    const box = useRef<HTMLDivElement>(null), list = useRef<HTMLDivElement>(null);
    const typed = useRef({ text: '', time: 0 });
    useEffect(() => {
        if (!open) return;
        const out = (e: Event): void => { if (!box.current?.contains(e.target as Node)) setOpen(false); };
        document.addEventListener('pointerdown', out, true);
        return () => { document.removeEventListener('pointerdown', out, true); };
    }, [open]);
    useLayoutEffect(() => {
        if (open) list.current?.children[at]?.scrollIntoView({ block: 'nearest' });
    }, [open, at]);
    const show = (): void => {
        const r = box.current?.getBoundingClientRect();
        if (r) {
            // Where there is more room, over everything else.
            const below = window.innerHeight - r.bottom, up = below < r.top && below < 250;
            const w = Math.max(r.width, width * (Number(getComputedStyle(box.current ?? document.body).getPropertyValue('--ui')) || 1));
            setPlace({ left: String(Math.max(4, Math.min(r.left, window.innerWidth - w - 4))) + 'px', width: String(w) + 'px',
                ...(up ? { bottom: String(window.innerHeight - r.top) + 'px' } : { top: String(r.bottom) + 'px' }),
                maxHeight: String(Math.min(400, (up ? r.top : below) - 8)) + 'px' });
        }
        setAt(Math.max(0, items.findIndex((i) => i.id === value)));
        setOpen(true);
        onOpen?.();
    };
    const take = (i: number): void => {
        const id = items[i]?.id;
        setOpen(false);
        if (id !== undefined && id !== value) onChange(id);
    };
    const key = (e: KeyboardEvent): void => {
        if (e.ctrlKey || e.altKey || e.metaKey) return;
        if (!open) {
            if (['Enter', ' ', 'ArrowDown', 'ArrowUp'].includes(e.key)) show();
            else return;
        } else if (e.key === 'Escape') setOpen(false);
        else if (e.key === 'Enter') take(at);
        else if (e.key === 'Tab') {
            setOpen(false);
            return;
        } else if (e.key === 'ArrowDown') setAt(Math.min(items.length - 1, at + 1));
        else if (e.key === 'ArrowUp') setAt(Math.max(0, at - 1));
        else if (e.key === 'PageDown') setAt(Math.min(items.length - 1, at + 10));
        else if (e.key === 'PageUp') setAt(Math.max(0, at - 10));
        else if (e.key.length === 1) {
            // Typing goes to the first name that starts so.
            const t = typed.current, now = Date.now();
            typed.current = { text: (now - t.time < 1000 ? t.text : '') + e.key.toLowerCase(), time: now };
            const i = items.findIndex((n) => n.text.toLowerCase().startsWith(typed.current.text));
            if (i >= 0) setAt(i);
        } else return;
        e.preventDefault();
        e.stopPropagation();
    };
    return (
        <div class="list-select" ref={box} onKeyDown={key}>
            <button type="button" {...data} data-value={value} aria-haspopup="listbox" aria-expanded={open} title={title ?? value}
                onClick={() => { if (open) setOpen(false); else show(); }}>
                {shown}<span class="list-arrow">{'\u25BE'}</span></button>
            {open && (
                <div class="list-rows" role="listbox" aria-label={label} ref={list} style={place}>
                    {items.map((item, i) => (
                        <div key={item.id} role="option" {...item.data} aria-selected={i === at} class={i === at ? 'on' : ''} title={item.text}
                            onClick={(e) => {
                                e.preventDefault(); // Inside a label: no second click on the button
                                e.stopPropagation();
                                take(i);
                            }}>{item.row()}</div>
                    ))}
                </div>
            )}
        </div>
    );
}
