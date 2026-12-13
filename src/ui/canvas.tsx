// Drawing area: canvas sized to its box (device pixels), pointer and wheel input, and
// the cursor readout overlay (SPEC 3.1: offset 16 px right/down, kept inside the view).

import { useEffect, useRef, useState } from 'preact/hooks';
import type { Editor, Mods } from '../app/editor';
import { isDim } from '../core/constraints';
import { render } from '../render/renderer';
import { onImageReady } from '../render/imageCache';
import { PART_MIME } from './library';

const READOUT_OFFSET = 16;

// Inline value editor at a dimension label (SPEC 7.2): Enter applies, Escape closes;
// a refused value keeps the editor open with the text. "Measure only" makes the
// dimension show its value in parentheses without constraining (owner 2026-12-13).
function DimEditor({ ed, id }: { ed: Editor; id: number }) {
    const c = ed.drawing.constraint(id);
    const [text, setText] = useState(c && isDim(c) ? c.expr : '');
    const [measure, setMeasure] = useState(c && isDim(c) ? !c.driving : false);
    const input = useRef<HTMLInputElement>(null);
    const box = useRef<HTMLDivElement>(null);
    useEffect(() => {
        input.current?.focus();
        input.current?.select();
    }, []);
    if (!c || !isDim(c)) return null;
    const an = ed.annots().find((a) => a.id === id && a.dim);
    const pos = ed.toReal(an ? an.c : { x: ed.view.width / 2, y: ed.view.height / 2 });
    const close = (): void => {
        ed.editingDim = null;
        ed.changed();
    };
    const apply = (): void => {
        if (ed.setDimExpr(id, text, measure)) close(); else ed.changed();
    };
    const keys = (e: KeyboardEvent): void => {
        e.stopPropagation();
        if (e.key === 'Enter') {
            e.preventDefault();
            apply();
        } else if (e.key === 'Escape') {
            e.preventDefault();
            close();
        }
    };
    return (
        <div ref={box} class="dim-editor-box" style={{ left: pos.x + 'px', top: pos.y + 'px' }}
            onFocusOut={(e) => {
                // Moving between the value and the checkbox keeps the editor open.
                const to = e.relatedTarget as Node | null;
                if (!to || !box.current?.contains(to)) close();
            }}>
            <input ref={input} class="dim-editor" data-testid="dim-editor" aria-label="Dimension value" value={text}
                disabled={measure}
                onInput={(e) => { setText((e.target as HTMLInputElement).value); }}
                onKeyDown={keys} />
            <label class="dim-measure" title="Show the value in parentheses without constraining">
                <input type="checkbox" data-testid="dim-measure" checked={measure} onKeyDown={keys}
                    onChange={(e) => {
                        const on = (e.target as HTMLInputElement).checked;
                        setMeasure(on);
                        if (!on) setTimeout(() => input.current?.focus(), 0);
                    }} />
                Measure only
            </label>
        </div>
    );
}

// Commands for the keys typed so far (e.g. K lists the constraints with their keys).
function KeyHints({ ed }: { ed: Editor }) {
    const hints = ed.keyHints();
    if (hints.length === 0) return null;
    return (
        <div class="key-hints" role="listbox" aria-label="Commands for the typed keys" data-testid="key-hints">
            {hints.map((h) => (
                <div key={h.code} role="option" aria-selected={false} class="key-hint" data-code={h.code}
                    onMouseDown={(e) => {
                        e.preventDefault();
                        ed.runHint(h.code);
                    }}>
                    <span class="key">{h.code.toUpperCase()}</span>{h.label}
                </div>
            ))}
        </div>
    );
}

const mods = (e: MouseEvent): Mods => ({ shift: e.shiftKey, ctrl: e.ctrlKey || e.metaKey, alt: e.altKey });

export function DrawingArea({ ed }: { ed: Editor }) {
    const host = useRef<HTMLDivElement>(null);
    const canvas = useRef<HTMLCanvasElement>(null);
    const readout = useRef<HTMLDivElement>(null);

    useEffect(() => {
        const cv = canvas.current;
        const box = host.current;
        if (!cv || !box) return undefined;
        const ctx = cv.getContext('2d');
        if (!ctx) return undefined;
        let frame = 0;
        const draw = (): void => {
            frame = 0;
            const dpr = window.devicePixelRatio || 1;
            render(ctx, ed, dpr);
            placeReadout();
        };
        const schedule = (): void => { if (!frame) frame = requestAnimationFrame(draw); };
        const placeReadout = (): void => {
            const el = readout.current;
            if (!el) return;
            const lines = ed.cursorScreen ? ed.readoutLines() : [];
            if (lines.length === 0) {
                el.style.display = 'none';
                return;
            }
            el.style.display = 'block';
            el.textContent = lines.join('\n');
            const c = ed.toReal(ed.cursorScreen ?? { x: 0, y: 0 });
            let x = c.x + READOUT_OFFSET, y = c.y + READOUT_OFFSET;
            const w = el.offsetWidth, h = el.offsetHeight;
            if (x + w > ed.view.width) x = Math.max(0, c.x - READOUT_OFFSET - w);
            if (y + h > ed.view.height) y = Math.max(0, c.y - READOUT_OFFSET - h);
            el.style.transform = 'translate(' + x + 'px,' + y + 'px)';
        };
        const resize = (): void => {
            const r = box.getBoundingClientRect();
            const dpr = window.devicePixelRatio || 1;
            const first = ed.view.width === 0;
            ed.view.setSize(r.width, r.height);
            cv.width = Math.round(r.width * dpr);
            cv.height = Math.round(r.height * dpr);
            cv.style.width = r.width + 'px';
            cv.style.height = r.height + 'px';
            if (first) ed.zoomExtents();
            draw();
        };
        const ro = new ResizeObserver(resize);
        ro.observe(box);
        const off = ed.onChange(schedule);
        const offImg = onImageReady(schedule); // Bitmaps decode asynchronously
        resize();

        const local = (e: MouseEvent): { x: number; y: number } => {
            const r = cv.getBoundingClientRect();
            return { x: e.clientX - r.left, y: e.clientY - r.top };
        };
        const down = (e: PointerEvent): void => {
            (document.activeElement as HTMLElement | null)?.blur();
            cv.setPointerCapture(e.pointerId);
            const p = local(e);
            if (e.button === 1) e.preventDefault();
            ed.pointerDown(p.x, p.y, e.button, mods(e));
        };
        const move = (e: PointerEvent): void => {
            const p = local(e);
            ed.pointerMove(p.x, p.y, mods(e));
        };
        const up = (e: PointerEvent): void => {
            const p = local(e);
            ed.pointerUp(p.x, p.y, e.button, mods(e));
        };
        const leave = (): void => {
            ed.cursorScreen = null;
            ed.hover = null;
            ed.changed();
        };
        const wheel = (e: WheelEvent): void => {
            e.preventDefault();
            const p = local(e);
            ed.wheel(p.x, p.y, e.deltaMode === 1 ? e.deltaY * 33 : e.deltaY);
        };
        const ctxmenu = (e: Event): void => { e.preventDefault(); };
        const dbl = (e: MouseEvent): void => {
            const p = local(e);
            ed.doubleClick(p.x, p.y, mods(e));
        };
        cv.addEventListener('dblclick', dbl);
        cv.addEventListener('pointerdown', down);
        cv.addEventListener('pointermove', move);
        cv.addEventListener('pointerup', up);
        cv.addEventListener('pointerleave', leave);
        cv.addEventListener('wheel', wheel, { passive: false });
        cv.addEventListener('contextmenu', ctxmenu);
        return () => {
            off();
            offImg();
            ro.disconnect();
            if (frame) cancelAnimationFrame(frame);
            cv.removeEventListener('pointerdown', down);
            cv.removeEventListener('pointermove', move);
            cv.removeEventListener('pointerup', up);
            cv.removeEventListener('pointerleave', leave);
            cv.removeEventListener('wheel', wheel);
            cv.removeEventListener('contextmenu', ctxmenu);
            cv.removeEventListener('dblclick', dbl);
        };
    }, [ed]);

    return (
        <div class="drawing" ref={host}
            onDragOver={(e) => {
                if (e.dataTransfer?.types.includes(PART_MIME)) {
                    e.preventDefault();
                    e.dataTransfer.dropEffect = 'copy';
                }
            }}
            onDrop={(e) => {
                const key = e.dataTransfer?.getData(PART_MIME);
                if (!key || !host.current) return;
                e.preventDefault();
                const r = host.current.getBoundingClientRect();
                ed.partDrop?.(key, { x: e.clientX - r.left, y: e.clientY - r.top });
            }}>
            <canvas ref={canvas} data-testid="canvas" />
            <div class="readout" ref={readout} data-testid="readout" />
            {ed.editingDim !== null && <DimEditor key={ed.editingDim} ed={ed} id={ed.editingDim} />}
            <KeyHints ed={ed} />
        </div>
    );
}
