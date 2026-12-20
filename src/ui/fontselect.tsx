// The font list (Phase 16, owner 2026-12-15): every name is written in its own font. Fonts
// that are loaded draw their name with their own glyphs (single-line fonts too); the other
// fonts of the computer are drawn by the browser and loaded when chosen.

import { useState } from 'preact/hooks';
import { offerSystemFonts } from '../app/fontLoader';
import { fontList, getFont, knownFont } from '../core/fonts';
import type { Contour } from '../core/svgpath';
import type { Pt } from '../core/types';
import { ListSelect } from './listselect';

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
    return '"' + family.replace(/["\\]/g, '') + '", sans-serif'; // "inherit" in a list would void it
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
    return (
        <ListSelect label="Fonts" value={value} data={data} width={340}
            shown={value === '' ? empty ?? '' : <FontName name={value} />}
            items={names.map((name) => ({ id: name, text: name, data: { 'data-font': name }, row: () => <><FontName name={name} />{plainNote(name)}</> }))}
            // In a browser the first click asks the user for the fonts of the computer.
            onOpen={() => { void offerSystemFonts(() => { redraw((n) => n + 1); }, true); }}
            onChange={onChange} />
    );
}
