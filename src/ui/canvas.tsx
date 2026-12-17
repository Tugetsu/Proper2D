// Drawing area: canvas sized to its box (device pixels), pointer and wheel input, and
// the cursor readout overlay (SPEC 3.1: offset 16 px right/down, kept inside the view).

import { ToolOptionsDialog } from './tooldialog';
import { useEffect, useLayoutEffect, useRef, useState } from 'preact/hooks';
import { DrawInputs, NumberBox } from './boxes';
import type { CursorKind, Editor, Mods } from '../app/editor';
import { isDim } from '../core/constraints';
import { render } from '../render/renderer';
import { onImageReady } from '../render/imageCache';
import { PART_MIME } from './library';
import { commandIcon, nodeIcon, RowIcon } from './icons';

const READOUT_OFFSET = 16;

// Arc arrow for rotate handles: white with a dark outline, hot spot in the middle.
const ROTATE_SVG = '<svg xmlns="http://www.w3.org/2000/svg" width="24" height="24" viewBox="0 0 24 24">'
    + '<g fill="none" stroke-linecap="round" stroke-linejoin="round">'
    + '<path d="M5 15 A8 8 0 0 1 17 6" stroke="#000" stroke-width="4"/>'
    + '<path d="M13 3 L18 6 L14 10" stroke="#000" stroke-width="4"/>'
    + '<path d="M5 15 A8 8 0 0 1 17 6" stroke="#fff" stroke-width="2"/>'
    + '<path d="M13 3 L18 6 L14 10" stroke="#fff" stroke-width="2"/></g></svg>';

const REF_SVG = '<svg xmlns="http://www.w3.org/2000/svg" width="33" height="33"><g fill="none">'
    + '<path d="M16.5 1v12M16.5 20v12M1 16.5h12M20 16.5h12" stroke="#000" stroke-width="4"/>'
    + '<path d="M16.5 1v12M16.5 20v12M1 16.5h12M20 16.5h12" stroke="#ffcc00" stroke-width="2"/></g></svg>';

// CSS cursor for each editor cursor kind (owner feedback 2026-12-13, Phase 11).
export const CSS_CURSOR: Record<CursorKind, string> = {
    draw: 'crosshair', ref: 'url("data:image/svg+xml,' + encodeURIComponent(REF_SVG) + '") 16 16, crosshair', pan: 'grabbing', move: 'move', center: 'move',
    rotate: 'url("data:image/svg+xml,' + encodeURIComponent(ROTATE_SVG) + '") 12 12, alias',
    'skew-h': 'col-resize', 'skew-v': 'row-resize', 'scale-ns': 'ns-resize', 'scale-ew': 'ew-resize',
    'scale-nwse': 'nwse-resize', 'scale-nesw': 'nesw-resize',
};

// Inline value editor at a dimension label (SPEC 7.2): Enter applies, Escape closes;
// a refused value keeps the editor open with the text. "Measure only" makes the
// dimension show its value in parentheses without constraining (owner 2026-12-13);
// ticking it applies at once and closes the editor, unticking waits for a value and
// Enter (owner feedback 2026-12-13, Phase 11).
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
            <input ref={input} data-expr class={'dim-editor' + (ed.valueProblem(text) ? ' bad' : '')} title={ed.valueProblem(text) ?? ''} data-testid="dim-editor" aria-label="Dimension value" value={text}
                disabled={measure}
                onInput={(e) => { setText((e.target as HTMLInputElement).value); }}
                onKeyDown={keys} />
            <label class="dim-measure" title="Show the value in parentheses without constraining">
                <input type="checkbox" data-testid="dim-measure" checked={measure} onKeyDown={keys}
                    onChange={(e) => {
                        const on = (e.target as HTMLInputElement).checked;
                        setMeasure(on);
                        if (on) {
                            if (ed.setDimExpr(id, text, true)) close(); else ed.changed();
                        } else setTimeout(() => input.current?.focus(), 0);
                    }} />
                Measure only
            </label>
        </div>
    );
}

const KEY_PANEL_GAP_PX = 16; // From the cursor

// Key tree panel (Phase 14): the groups and commands of the current level with their keys.
function KeyPanel({ ed }: { ed: Editor }) {
    const p = ed.keyPanel();
    const box = useRef<HTMLDivElement>(null);
    // Next to the cursor (owner 2026-12-15), inside the drawing area; without a cursor on
    // the canvas in its middle.
    useLayoutEffect(() => {
        const el = box.current;
        if (!el) return;
        const W = ed.view.width, H = ed.view.height, w = el.offsetWidth, h = el.offsetHeight, g = KEY_PANEL_GAP_PX;
        const at = ed.keyAt ?? { x: (W - w) / 2 - g, y: (H - h) / 2 - g };
        el.style.left = Math.max(0, at.x + g + w <= W ? at.x + g : at.x - g - w) + 'px';
        el.style.top = Math.max(0, Math.min(at.y + g, H - h)) + 'px';
    }, [p?.path, p === null]);
    const open = p !== null;
    useEffect(() => {
        if (!open) return undefined;
        const close = (e: MouseEvent): void => {
            if (!(e.target as Element | null)?.closest('.key-panel')) ed.closeKeyPanel();
        };
        window.addEventListener('mousedown', close, true);
        return () => { window.removeEventListener('mousedown', close, true); };
    }, [open, ed]);
    if (p === null) return null;
    return (
        <div ref={box} class="key-hints key-panel" role="listbox" aria-label={'Keys: ' + p.title} data-testid="key-panel"
            data-path={p.path}>
            <div class="key-panel-title">{p.title}{p.path ? <span class="key-panel-path">{p.path}</span> : null}</div>
            {p.entries.map((h) => (
                <div key={h.key} role="option" aria-selected={false} class={'key-hint' + (h.group ? ' group' : '')}
                    data-key={h.key}
                    onMouseDown={(e) => {
                        e.preventDefault();
                        ed.keyTreeKey(h.key);
                        ed.changed();
                    }}>
                    <RowIcon name={h.cmd !== null ? commandIcon(h.cmd) : nodeIcon([...(p.path ? p.path.split(' ') : []), h.key])} />
                    <span class="key">{h.key}</span>{h.label}{h.group ? ' ...' : ''}
                </div>
            ))}
            <div class="key-panel-foot">Backspace: up, Esc: close</div>
        </div>
    );
}

const mods = (e: MouseEvent): Mods => ({ shift: e.shiftKey, ctrl: e.ctrlKey || e.metaKey, alt: e.altKey });

export function DrawingArea({ ed }: { ed: Editor }) {
    const host = useRef<HTMLDivElement>(null);
    const canvas = useRef<HTMLCanvasElement>(null);
    const readout = useRef<HTMLDivElement>(null);
    const place = useRef<() => void>(() => { /* Set below */ });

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
            const cur = CSS_CURSOR[ed.cursorKind()];
            if (cv.style.cursor !== cur) cv.style.cursor = cur;
            cv.dataset['cursor'] = ed.cursorKind();
            placeReadout();
        };
        place.current = () => { placeReadout(); };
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
            const w = el.offsetWidth, h = el.offsetHeight, W = ed.view.width, H = ed.view.height;
            const o = box.getBoundingClientRect();
            // Beside the cursor where no value box is (Phase 16): right below first, then the
            // other corners, else under the lowest box.
            const taken = [...box.querySelectorAll('.draw-input, .tool-dialog')].map((b) => {
                const r = b.getBoundingClientRect();
                return { x0: r.left - o.left, y0: r.top - o.top, x1: r.right - o.left, y1: r.bottom - o.top };
            });
            const fits = (p: { x: number; y: number }): boolean => p.x >= 0 && p.y >= 0 && p.x + w <= W && p.y + h <= H;
            const free = (p: { x: number; y: number }): boolean => taken.every((r) => p.x + w <= r.x0 || p.x >= r.x1 || p.y + h <= r.y0 || p.y >= r.y1);
            const R = READOUT_OFFSET, low = Math.max(c.y + R, ...taken.map((r) => r.y1 + 4));
            const spots = [{ x: c.x + R, y: c.y + R }, { x: c.x + R, y: c.y - R - h }, { x: c.x - R - w, y: c.y + R }, { x: c.x - R - w, y: c.y - R - h },
                { x: c.x + R, y: low }, { x: c.x - R - w, y: low }];
            const { x, y } = spots.find((p) => fits(p) && free(p)) ?? spots.find(fits) ?? { x: 0, y: 0 };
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
            const k = e.deltaMode === 1 ? 33 : 1;
            ed.wheel(p.x, p.y, e.deltaY * k, e.deltaX * k, mods(e));
        };
        // Middle double-click: zoom extents (there is no dblclick event for that button).
        const mouse = (e: MouseEvent): void => {
            // Here, not on pointerdown: that would suppress this event. No browser autoscroll.
            if (e.button === 1) e.preventDefault();
            if (e.button === 1 && e.detail === 2) {
                ed.runCommand('za');
                ed.changed();
            }
        };
        const ctxmenu = (e: Event): void => { e.preventDefault(); };
        const dbl = (e: MouseEvent): void => {
            const p = local(e);
            ed.doubleClick(p.x, p.y, mods(e));
        };
        cv.addEventListener('dblclick', dbl);
        cv.addEventListener('mousedown', mouse);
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
            cv.removeEventListener('mousedown', mouse);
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
            <DrawInputs key={(ed.tool?.id ?? '') + '|' + ed.drawInputs().map((f) => f.key).join(',')} ed={ed}
                onPlaced={() => { place.current(); }} />
            <NumberBox ed={ed} />
            <KeyPanel ed={ed} />
            <ToolOptionsDialog ed={ed} />
        </div>
    );
}
