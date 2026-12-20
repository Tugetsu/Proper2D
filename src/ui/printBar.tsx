// Print preview bar (Phase 17, as QCAD's): shown in place of the transform bar while the preview
// is open. Print, paper, orientation, scale, fit, center, color mode, margin, overlap, marks,
// dimensions, and how many sheets it takes.

import { useEffect, useState } from 'preact/hooks';
import type { Editor } from '../app/editor';
import { PAGE_SIZES } from '../io/pdf/writer';
import { marginOf, overlapOf, parseScale, SCALES, scaleText, type ColorMode } from '../io/print/layout';

// A number field that applies on Enter or when it is left.
function NumField({ value, onSet, label, test, size = 5 }: {
    value: string; onSet: (text: string) => boolean; label: string; test: string; size?: number;
}) {
    const [text, setText] = useState(value);
    useEffect(() => { setText(value); }, [value]);
    const commit = (): void => { if (text !== value && !onSet(text)) setText(value); };
    return (
        <label class="opt">{label}{' '}
            <input data-print={test} value={text} size={size} list={test === 'scale' ? 'print-scales' : undefined}
                onInput={(e) => { setText((e.target as HTMLInputElement).value); }} onBlur={commit}
                onKeyDown={(e) => {
                    if (e.key === 'Enter') {
                        e.preventDefault();
                        commit();
                    } else if (e.key === 'Escape') {
                        setText(value);
                        (e.target as HTMLInputElement).blur();
                    }
                }} />
        </label>
    );
}

export function PrintBar({ ed, run }: { ed: Editor; run: (id: string) => void }) {
    const p = ed.print;
    if (!p) return null;
    const s = p.setup, l = p.layout();
    const mm = (t: string, max: number): number | null => {
        const v = Number(t.replace(',', '.'));
        return Number.isFinite(v) && v >= 0 && v <= max ? v : null;
    };
    const sheets = l.sheets.length === 1 ? '1 sheet' : String(l.sheets.length) + ' sheets (' + String(l.cols) + ' x ' + String(l.rows) + ')';
    return (
        <div class="optionsbar printbar" aria-label="Print preview">
            <button type="button" class="small" data-print="go" title="Print (Ctrl+P)" onClick={() => { run('print'); }}>Print...</button>
            <label class="opt">Paper{' '}
                <select data-print="page" value={s.page} onChange={(e) => { p.set({ page: (e.target as HTMLSelectElement).value }); }}>
                    {Object.entries(PAGE_SIZES).map(([k, [w, h]]) => <option key={k} value={k}>{k + ' (' + String(w) + ' x ' + String(h) + ')'}</option>)}
                </select>
            </label>
            <label class="opt">{' '}
                <select data-print="orient" value={s.landscape ? 'landscape' : 'portrait'}
                    onChange={(e) => { p.set({ landscape: (e.target as HTMLSelectElement).value === 'landscape' }); }}>
                    <option value="portrait">Portrait</option>
                    <option value="landscape">Landscape</option>
                </select>
            </label>
            <NumField label="Scale" test="scale" size={7} value={scaleText(s.scale)} onSet={(t) => {
                const k = parseScale(t);
                if (k === null) {
                    ed.message('Scale is written 1:2, 2:1 or a number', 'error');
                    ed.changed();
                    return false;
                }
                p.set({ scale: k });
                return true;
            }} />
            <datalist id="print-scales">{SCALES.map((k) => <option key={k} value={scaleText(k)} />)}</datalist>
            <button type="button" class="small" data-print="fit" title="Scale the drawing to fill one sheet" onClick={() => { p.fit(); }}>Fit to page</button>
            <button type="button" class="small" data-print="center" title="Put the drawing in the middle of its sheets" onClick={() => { p.center(); }}>Center</button>
            <label class="opt">Color{' '}
                <select data-print="color" value={s.color} onChange={(e) => { p.set({ color: (e.target as HTMLSelectElement).value as ColorMode }); }}>
                    <option value="color">Color</option>
                    <option value="gray">Grayscale</option>
                    <option value="black">Black</option>
                </select>
            </label>
            <NumField label="Margin (mm)" test="margin" value={String(Math.round(marginOf(s) * 100) / 100)} onSet={(t) => {
                const v = mm(t, 50);
                if (v === null) return false;
                p.set({ margin: v });
                return true;
            }} />
            <NumField label="Overlap (mm)" test="overlap" value={String(Math.round(overlapOf(s) * 100) / 100)} onSet={(t) => {
                const v = mm(t, 100);
                if (v === null) return false;
                p.set({ overlap: v });
                return true;
            }} />
            <label class="opt" title="Alignment crosses, cut lines and sheet names where sheets overlap">
                <input type="checkbox" data-print="marks" checked={s.marks} onChange={(e) => { p.set({ marks: (e.target as HTMLInputElement).checked }); }} />
                {' '}Marks
            </label>
            <label class="opt">
                <input type="checkbox" data-print="dims" checked={s.dims} onChange={(e) => { p.set({ dims: (e.target as HTMLInputElement).checked }); }} />
                {' '}Dimensions
            </label>
            <span class="opt" data-print="sheets">{sheets}{l.cut ? '; part is off the paper' : ''}</span>
            <button type="button" class="small" data-print="close" title="Close the preview (Esc)" onClick={() => { run('printpreview'); }}>Close</button>
        </div>
    );
}
