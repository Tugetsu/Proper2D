// Value boxes next to the cursor while a tool is on (owner feedback 2026-12-13, Phase 11;
// FreeCAD style): the values of the current step (length and angle, radius, width ...), the
// number options of the tool (a polygon's corners, Phase 16), and X and Y while a point is
// typed. They show the cursor's values; a typed value locks that box (the preview follows
// it), Tab moves between boxes, Enter places the point, Esc clears the typed values. The
// boxes stay where they are while one has the focus, so they can be clicked.

import { useEffect, useLayoutEffect, useRef, useState } from 'preact/hooks';
import type { Editor } from '../app/editor';
import { fmtNum } from '../app/format';
import type { Pt } from '../core/types';
import { unitName, unitScale } from '../core/units';
import { guideNormal, guideRadius } from '../render/renderer';
import type { ArcGuide, InputField, LineGuide, ToolOption } from '../tools/tool';

const BOX_OFFSET = 18; // From the cursor, px
const BOXES = 'input[data-draw-input], input[data-opt]';

// Places of the length and angle boxes beside the segment being drawn (centers): the
// length at its middle, the angle on the side of its arc. Both keep clear of the segment's
// whole line, so they never cover the cursor and take its click.
export function guidePlaces(ed: Editor, g: LineGuide | ArcGuide, n = 2): Pt[] {
    if (g.k === 'arc') return arcPlaces(ed, g, n);
    return linePlaces(ed, g);
}

function linePlaces(ed: Editor, g: LineGuide): Pt[] {
    const a = ed.toReal(ed.view.toScreen(g.a)), b = ed.toReal(ed.view.toScreen(g.b));
    const L = Math.hypot(b.x - a.x, b.y - a.y) || 1, u = { x: (b.x - a.x) / L, y: (b.y - a.y) / L };
    const n = guideNormal(u, g.sweep);
    const k = ed.prefs.uiScale / 100, W = 170 * k, H = 26 * k;
    const off = 16 + W / 2 * Math.abs(n.x) + H / 2 * Math.abs(n.y);
    const r = guideRadius(L);
    const len = { x: (a.x + b.x) / 2 + n.x * off, y: (a.y + b.y) / 2 + n.y * off };
    const ang = { x: a.x + u.x * r - n.x * off, y: a.y + u.y * r - n.y * off };
    // At the edge of the drawing area a box slides along the segment, not onto it.
    const slide = (p: Pt): Pt => {
        const over = (v: number, h: number, size: number): number => (v < h ? h - v : v > size - h ? size - h - v : 0);
        const dx = over(p.x, W / 2, ed.view.width), dy = over(p.y, H / 2, ed.view.height);
        const t = Math.abs(u.x) >= Math.abs(u.y) ? dx / u.x : dy / u.y;
        return { x: p.x + u.x * t, y: p.y + u.y * t };
    };
    return [slide(len), slide(ang)];
}

// Boxes of an arc (centers): radius and diameter outside the middle of the arc, the angle on
// the other side of its center. The angle comes last; without the others it is alone.
function arcPlaces(ed: Editor, g: ArcGuide, n: number): Pt[] {
    const k = ed.prefs.uiScale / 100, W = 170 * k, H = 26 * k, r = g.r * ed.view.scale;
    const px = (w: Pt): Pt => ed.toReal(ed.view.toScreen(w));
    const c = px(g.c), b = px(g.b), mid = g.from + g.sweep / 2, u = { x: Math.cos(mid), y: -Math.sin(mid) };
    const inside = (p: Pt, h: number): Pt => ({ x: Math.min(Math.max(p.x, W / 2), ed.view.width - W / 2),
        y: Math.min(Math.max(p.y, h / 2), ed.view.height - h / 2) });
    // Out from p along s * u by the size of the box, then on until the cursor is free.
    const place = (p: Pt, s: number, h: number): Pt => {
        const covers = (q: Pt): boolean => Math.abs(q.x - b.x) < W / 2 + 12 && Math.abs(q.y - b.y) < h / 2 + 12;
        const at = (d: number): Pt => inside({ x: p.x + s * u.x * d, y: p.y + s * u.y * d }, h);
        let d = 16 + W / 2 * Math.abs(u.x) + h / 2 * Math.abs(u.y);
        for (let i = 0; i < 30 && covers(at(d)); i++) d += 10;
        const q = at(d);
        // At the edge of the drawing area: above or below the cursor.
        return covers(q) ? inside({ x: q.x, y: b.y + (b.y > ed.view.height / 2 ? -1 : 1) * (h / 2 + 16) }, h) : q;
    };
    const top = { x: c.x + u.x * r, y: c.y + u.y * r };
    // A center outside the drawing area: the angle beside the arc, on its inner side.
    const seen = c.x > 0 && c.y > 0 && c.x < ed.view.width && c.y < ed.view.height;
    const angle = place(seen ? c : { x: top.x - u.x * 40, y: top.y - u.y * 40 }, -1, H);
    if (n < 2) return [angle];
    const size = place(top, 1, 2 * H + 4);
    // Both at an edge of the drawing area: the angle goes above or below the others.
    const apart = 1.5 * H + 12;
    if (Math.abs(size.x - angle.x) < W && Math.abs(size.y - angle.y) < apart) {
        const spots = [size.y + apart, size.y - apart].filter((y) => y > H / 2 && y < ed.view.height - H / 2);
        angle.x = size.x;
        angle.y = spots.find((y) => Math.abs(angle.x - b.x) > W / 2 + 6 || Math.abs(y - b.y) > H / 2 + 6) ?? spots[0] ?? angle.y;
    }
    return [{ x: size.x, y: size.y - H / 2 - 2 }, { x: size.x, y: size.y + H / 2 + 2 }, angle];
}

// A number option of the tool: a valid value goes to the tool at once.
function OptionBox({ ed, o, onKeyDown }: { ed: Editor; o: ToolOption; onKeyDown: (e: KeyboardEvent) => void }) {
    const [text, setText] = useState(o.value);
    const [bad, setBad] = useState<string | null>(null);
    const focused = useRef(false);
    useEffect(() => { if (!focused.current) setText(o.value); }, [o.value]);
    return (
        <label class={'draw-input' + (bad ? ' bad' : '')} title={bad ?? ''}>
            <span>{o.label}</span>
            <input data-opt={o.key} data-expr aria-label={o.label} value={text} autocomplete="off" spellcheck={false}
                onFocus={(e) => { focused.current = true; (e.target as HTMLInputElement).select(); }}
                onBlur={() => { focused.current = false; setText(o.value); setBad(null); }}
                onInput={(e) => {
                    const v = (e.target as HTMLInputElement).value;
                    setText(v);
                    setBad(ed.setBoxOption(o.key, v));
                }}
                onKeyDown={onKeyDown} />
        </label>
    );
}

export function DrawInputs({ ed, onPlaced }: { ed: Editor; onPlaced: () => void }) {
    const fields = ed.drawInputs(), opts = ed.boxOptions();
    const box = useRef<HTMLDivElement>(null);
    const col = useRef<HTMLDivElement>(null);
    const frozen = useRef<{ at: Pt[]; col: Pt } | null>(null);
    const last = useRef<{ at: Pt[]; col: Pt } | null>(null); // Places before one got the focus
    const step = useRef<Pt | null>(null); // Point the segment starts at: the next one gets new places
    const focused = box.current?.contains(document.activeElement) ?? false;
    const inputs = (): HTMLInputElement[] => [...(box.current?.querySelectorAll<HTMLInputElement>(BOXES) ?? [])];
    useLayoutEffect(() => {
        // Boxes not being typed in show the live values (uncontrolled inputs keep the caret).
        for (const el of box.current?.querySelectorAll<HTMLInputElement>('input[data-draw-input]') ?? []) {
            const key = el.dataset['drawInput'] ?? '';
            if (ed.inputTexts.has(key) || el === document.activeElement) continue;
            const f = fields.find((x) => x.key === key);
            if (f) el.value = show(f);
        }
        // What was typed on the canvas starts the first box.
        const first = inputs()[0], text = ed.pendingText;
        if (first && text !== null) {
            ed.pendingText = null;
            first.focus();
            first.value = text;
            first.dispatchEvent(new Event('input', { bubbles: true }));
        }
    });
    // The column of boxes stays inside the drawing area, on the other side of the cursor
    // where there is no room.
    useLayoutEffect(() => {
        const el = col.current;
        if (el) {
            const p = { x: Number(el.dataset['x']), y: Number(el.dataset['y']) };
            const W = ed.view.width, H = ed.view.height;
            el.style.left = Math.max(0, p.x + BOX_OFFSET + el.offsetWidth <= W ? p.x + BOX_OFFSET : p.x - BOX_OFFSET - el.offsetWidth) + 'px';
            el.style.top = Math.max(0, p.y + BOX_OFFSET + el.offsetHeight <= H ? p.y + BOX_OFFSET : p.y - BOX_OFFSET - el.offsetHeight) + 'px';
        }
        onPlaced();
    });
    if (fields.length === 0 && opts.length === 0) {
        frozen.current = null;
        return null;
    }
    function show(f: InputField): string {
        return f.kind === 'angle' ? fmtNum(f.value * 180 / Math.PI, ed.drawing.settings.anglePrecision)
            : fmtNum(f.value / unitScale(ed.drawing.settings.unit), ed.drawing.settings.precision);
    }
    const t = ed.tool;
    const at = ed.snapped?.p ?? ed.cursorWorld;
    const base = t?.base() ?? null;
    if (step.current?.x !== base?.x || step.current?.y !== base?.y) frozen.current = last.current = null;
    step.current = base;
    let pos = frozen.current;
    const guide = ed.drawGuide();
    // The first digit typed must not move them: with a radius of 2 on the way to 20 they would
    // stay on top of the arc.
    if (focused && !pos && last.current && last.current.at.length === (guide ? fields.length : 0)) pos = frozen.current = last.current;
    if (!focused || !pos) {
        const px = (w: Pt): Pt => ed.toReal(ed.view.toScreen(w));
        // Beside the cursor; without one on the canvas in its middle.
        const cur = at ? px(at) : { x: ed.view.width / 2, y: ed.view.height / 2 };
        // Typed coordinates: the boxes stay where the mouse is, not at the typed point.
        const mouse = ed.cursorWorld ? px(ed.cursorWorld) : cur;
        const mid = at && base && !guide && fields.length ? px({ x: (at.x + base.x) / 2, y: (at.y + base.y) / 2 }) : cur;
        pos = { at: guide ? guidePlaces(ed, guide, fields.length) : [], col: ed.xy ? mouse : mid };
        if (focused && (guide || !base)) frozen.current = pos;
    }
    if (!focused) {
        frozen.current = null;
        last.current = pos;
    }
    const places = pos.at;
    const keys = (key: string | null) => (e: KeyboardEvent): void => {
        e.stopPropagation();
        const el = e.target as HTMLInputElement;
        if (e.key === 'Tab' || (e.key === ',' && key === 'x' && balanced(el.value.slice(0, el.selectionStart ?? 0)))) {
            e.preventDefault();
            const list = inputs();
            const next = list[(list.indexOf(el) + (e.shiftKey ? list.length - 1 : 1)) % list.length];
            next?.focus();
            next?.select();
        } else if (e.key === 'Enter') {
            e.preventDefault();
            if (key === null) { // An option: take the value, then the same as a click (owner 2026-12-17)
                const bad = el.value === ed.boxOptions().find((o) => o.key === el.dataset['opt'])?.value ? null
                    : ed.setBoxOption(el.dataset['opt'] ?? '', el.value, true);
                if (bad) return;
                el.blur();
                if (t?.enterInBox) ed.enter();
                // A step that picks an object, or no cursor on the canvas: only the value.
                if (t?.enterInBox || !t?.wantsPoint || (!ed.cursorWorld && !ed.inputLocked.size)) return;
            }
            ed.inputEnter();
            // Next step: keep typing in the first box.
            setTimeout(() => {
                const first = box.current?.querySelector<HTMLInputElement>('input[data-draw-input]');
                first?.focus();
                if (first && !ed.inputTexts.size) first.select();
            }, 0);
        } else if (e.key === 'Backspace' && !e.repeat && key !== null && el.value !== '' && !ed.inputTexts.size
            && el.selectionStart === 0 && el.selectionEnd === el.value.length && ed.stepBack()) {
            e.preventDefault(); // Nothing typed yet: the last segment is taken back
        } else if (e.key === 'Escape') {
            e.preventDefault();
            const had = key !== null && (ed.inputTexts.size > 0 || ed.xy !== null);
            if (key === null) el.blur(); else ed.escape();
            if (!had) (document.activeElement as HTMLElement | null)?.blur();
        }
    };
    const rel = t?.hasPrevDir() ?? false;
    const boxOf = (f: InputField, p?: Pt) => (
        <label key={f.key} style={p ? { left: p.x + 'px', top: p.y + 'px' } : {}}
            class={'draw-input' + (p ? ' apart' : '') + (ed.inputLocked.has(f.key) ? ' locked' : '')
            + (ed.inputTexts.has(f.key) && !ed.inputLocked.has(f.key) ? ' bad' : '')}>
            <span>{f.label}</span>
            <input data-draw-input={f.key} data-expr data-testid={'draw-input-' + f.key} aria-label={f.label}
                defaultValue={show(f)} autocomplete="off" spellcheck={false}
                onFocus={(e) => { (e.target as HTMLInputElement).select(); }}
                onInput={(e) => { ed.setInput(f.key, (e.target as HTMLInputElement).value); }}
                onKeyDown={keys(f.key)} />
            <span class="unit">{f.kind === 'angle' ? '\u00B0' : unitName(ed.drawing.settings.unit)}</span>
            {f.key === 'angle' && rel && (
                <button type="button" class="small ghost" data-testid="draw-angle-ref"
                    title="Angle from the X axis or relative to the previous segment"
                    onMouseDown={(e) => { e.preventDefault(); }}
                    onClick={() => { ed.toggleAngleRef(); }}>{ed.angleRelative ? 'prev' : 'X'}</button>
            )}
            {f.key === 'x' && (
                <button type="button" class="small ghost" data-testid="draw-xy-ref" title="From the origin or from the last point"
                    onMouseDown={(e) => { e.preventDefault(); }}
                    onClick={() => { ed.toggleXyRef(); }}>{ed.xy?.rel ? 'last' : '0,0'}</button>
            )}
        </label>
    );
    const own = places.length ? [] : fields;
    return (
        <div ref={box} class="draw-inputs" data-testid="draw-inputs">
            {places.length > 0 && fields.map((f, i) => boxOf(f, places[i]))}
            {own.length + opts.length > 0 && (
                <div ref={col} class="draw-col" data-x={pos.col.x} data-y={pos.col.y}>
                    {own.map((f) => boxOf(f))}
                    {opts.map((o) => <OptionBox key={'opt:' + o.key} ed={ed} o={o} onKeyDown={keys(null)} />)}
                </div>
            )}
        </div>
    );
}

// A comma between X and Y, not one inside atan2(a, b).
function balanced(s: string): boolean {
    return s.split('(').length === s.split(')').length;
}

// The number of an object, typed on the canvas with no tool: selects it and zooms to it.
export function NumberBox({ ed }: { ed: Editor }) {
    const input = useRef<HTMLInputElement>(null);
    useLayoutEffect(() => {
        const el = input.current;
        if (!el || ed.pendingText === null) return;
        const typed = ed.pendingText;
        ed.pendingText = null;
        el.focus();
        el.value = document.activeElement === el && el.value !== '' ? el.value + typed : typed;
    });
    if (!ed.numberBox) return null;
    const c = ed.cursorScreen ? ed.toReal(ed.cursorScreen) : { x: ed.view.width / 2, y: ed.view.height / 2 };
    const close = (): void => {
        ed.numberBox = false;
        ed.changed();
    };
    return (
        <div class="draw-inputs" data-testid="number-box">
            <div class="draw-col" style={{ left: Math.min(c.x + BOX_OFFSET, ed.view.width - 200) + 'px', top: Math.min(c.y + BOX_OFFSET, ed.view.height - 40) + 'px' }}>
                <label class="draw-input"><span>Object number</span>
                    <input ref={input} data-testid="number-input" aria-label="Object number" autocomplete="off" onBlur={close}
                        onKeyDown={(e) => {
                            e.stopPropagation();
                            if (e.key === 'Enter') {
                                e.preventDefault();
                                if (ed.goToNumber((e.target as HTMLInputElement).value)) close();
                            } else if (e.key === 'Escape') {
                                e.preventDefault();
                                close();
                            }
                        }} />
                </label>
            </div>
        </div>
    );
}
