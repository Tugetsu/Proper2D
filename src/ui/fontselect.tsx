// The font list (Phase 16, owner 2026-12-15): every name is written in its own font. Fonts
// that are loaded draw their name with their own glyphs (single-line fonts too); the other
// fonts of the computer are drawn by the browser and loaded when chosen.

import { useEffect, useLayoutEffect, useRef, useState } from 'preact/hooks';
import { offerSystemFonts } from '../app/fontLoader';
import { fontList, getFont, knownFont } from '../core/fonts';
import type { Contour } from '../core/svgpath';
import type { Pt } from '../core/types';

const xy = (p: Pt): string => p.x.toFixed(1) + ' ' + (-p.y).toFixed(1);

function pathData(c: Contour, dx: number): string {
    const at = (p: Pt): Pt => ({ x: p.x + dx, y: p.y });
    let out = '', end: Pt | null = null;
    for (const q of c.parts) {
        const a = q.k === 'seg' ? q.a : q.p0, b = q.k === 'seg' ? q.b : q.p3;
        if (!end || end.x !== a.x || end.y !== a.y) out += 'M' + xy(at(a));
        out += q.k === 'seg' ? 'L' + xy(at(b)) : 'C' + [q.p1, q.p2, q.p3].map((p) => xy(at(p))).join(' ');
        end = b;
    }
    return out + (c.closed ? 'Z' : '');
}

const drawn = new Map<string, { d: string; w: number; h: number; single: boolean } | null>();

// The name written with the font's own glyphs; null when it lacks some of the letters.
function ownName(name: string): { d: string; w: number; h: number; single: boolean } | null {
    const hit = drawn.get(name);
    if (hit !== undefined) return hit;
    const f = getFont(name);
    if (!f) return null; // Not loaded (yet)
    let x = 0, d = '', ok = true;
    for (const ch of name) {
        const g = f.glyph(ch);
        if (!g) {
            ok = false;
            break;
        }
        for (const c of g.contours) d += pathData(c, x);
        x += g.advance;
    }
    const out = ok && x > 0 && d !== '' ? { d, w: x, h: f.capHeight, single: f.kind === 'single' } : null;
    drawn.set(name, out);
    return out;
}

const faces = new Set<string>();

// A font of the computer by its full name ("Arial Bold"), without loading its file here.
function systemFace(name: string): string {
    const family = 'p2d ' + name;
    if (!faces.has(name) && typeof FontFace !== 'undefined') {
        faces.add(name);
        document.fonts.add(new FontFace(family, 'local("' + name.replace(/["\\]/g, '') + '")'));
    }
    return '"' + family.replace(/["\\]/g, '') + '", inherit';
}

export function FontName({ name }: { name: string }) {
    const own = ownName(name);
    if (own) {
        return (
            <svg class={'font-name' + (own.single ? ' single' : '')} role="img" aria-label={name} style={{ aspectRatio: String(own.w / (own.h * 1.8)) }}
                viewBox={[0, -own.h * 1.35, own.w, own.h * 1.8].map((v) => v.toFixed(1)).join(' ')}><path d={own.d} /></svg>
        );
    }
    const sys = !getFont(name) ? knownFont(name) : undefined;
    // A symbol font has no letters to write its name with.
    return <span class="font-name" style={sys && !sys.symbol ? { fontFamily: systemFace(name) } : {}}>{name}</span>;
}

// A name in Greek or Cyrillic letters is not readable: the plain name follows it.
function plainNote(name: string) {
    if (!getFont(name) && !knownFont(name)) return <span class="font-note">(missing)</span>;
    return /greek|cyrillic/i.test(name) && ownName(name) ? <span class="font-note">{name}</span> : null;
}

export interface FontSelectProps {
    value: string; // '' = differs
    empty?: string; // Shown for ''
    onChange: (name: string) => void;
    data: Record<string, string>; // data-... of the button
}

export function FontSelect({ value, empty, onChange, data }: FontSelectProps) {
    const [, redraw] = useState(0);
    const names = fontList(value ? [value] : []);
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
            const w = Math.max(r.width, 340 * (Number(getComputedStyle(box.current ?? document.body).getPropertyValue('--ui')) || 1));
            setPlace({ left: String(Math.max(4, Math.min(r.left, window.innerWidth - w - 4))) + 'px', width: String(w) + 'px',
                ...(up ? { bottom: String(window.innerHeight - r.top) + 'px' } : { top: String(r.bottom) + 'px' }),
                maxHeight: String(Math.min(360, (up ? r.top : below) - 8)) + 'px' });
        }
        setAt(Math.max(0, names.indexOf(value)));
        setOpen(true);
        // In a browser the first click asks the user for the fonts of the computer.
        void offerSystemFonts(() => { redraw((n) => n + 1); }, true);
    };
    const take = (i: number): void => {
        const name = names[i];
        setOpen(false);
        if (name !== undefined && name !== value) onChange(name);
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
        } else if (e.key === 'ArrowDown') setAt(Math.min(names.length - 1, at + 1));
        else if (e.key === 'ArrowUp') setAt(Math.max(0, at - 1));
        else if (e.key === 'PageDown') setAt(Math.min(names.length - 1, at + 10));
        else if (e.key === 'PageUp') setAt(Math.max(0, at - 10));
        else if (e.key.length === 1) {
            // Typing goes to the first name that starts so.
            const t = typed.current, now = Date.now();
            typed.current = { text: (now - t.time < 1000 ? t.text : '') + e.key.toLowerCase(), time: now };
            const i = names.findIndex((n) => n.toLowerCase().startsWith(typed.current.text));
            if (i >= 0) setAt(i);
        } else return;
        e.preventDefault();
        e.stopPropagation();
    };
    return (
        <div class="font-select" ref={box} onKeyDown={key}>
            <button type="button" {...data} data-value={value} aria-haspopup="listbox" aria-expanded={open} title={value}
                onClick={() => { if (open) setOpen(false); else show(); }}>
                {value === '' ? empty ?? '' : <FontName name={value} />}<span class="font-arrow">{'\u25BE'}</span></button>
            {open && (
                <div class="font-list" role="listbox" aria-label="Fonts" ref={list} style={place}>
                    {names.map((name, i) => (
                        <div key={name} role="option" data-font={name} aria-selected={i === at} class={i === at ? 'on' : ''} title={name}
                            onClick={(e) => {
                                e.preventDefault(); // Inside a label: no second click on the button
                                e.stopPropagation();
                                take(i);
                            }}><FontName name={name} />{plainNote(name)}</div>
                    ))}
                </div>
            )}
        </div>
    );
}
