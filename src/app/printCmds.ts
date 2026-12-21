// Print preview and printing (Phase 17, owner 2026-12-20; the interface as in QCAD). While the
// preview is open the canvas shows the sheets and the drawing on them as they will be printed;
// dragging moves the drawing on the paper. The pages are made by io/print and handed to the
// printer of the platform (the app's document and the system's print dialog).

import { evalParams } from '../core/params';
import { drawingHasSmart } from '../core/smartText';
import type { Box } from '../core/geom';
import type { Pt } from '../core/types';
import { exportGeometry, type ExportGeom } from '../io/exportGeom';
import { centered, defaultSetup, fitted, printLayout, scaleText, type PrintLayout, type PrintSetup } from '../io/print/layout';
import { printPages } from '../io/print/pages';
import type { Editor } from './editor';

// Hands the pages (SVG documents) and their page style to the system's print dialog.
export type Printer = (pages: readonly string[], css: string) => Promise<void>;

const FIT_ROUNDS = 4;

// The settings of the last preview (this session), so that the next one starts from them.
let last: PrintSetup | null = null;

export class PrintPreview {
    setup: PrintSetup;
    geom: ExportGeom;
    private geomScale = '1:1'; // The scale that =.scale shows in it
    private readonly saved: { cx: number; cy: number; scale: number };
    private grab: Pt | null = null;

    constructor(private readonly ed: Editor) {
        this.geom = exportGeometry(ed.drawing);
        const v = ed.view;
        this.saved = { cx: v.cx, cy: v.cy, scale: v.scale };
        // The settings of the last preview, centered; the first time at 1:1 when that fits on one
        // sheet, otherwise fitted on one.
        const s = last ? { ...last } : defaultSetup();
        const one = printLayout(centered(s, this.geom.box), this.geom.box).sheets.length === 1;
        this.setup = last || one ? this.scaled(s) : this.fittedNow(s);
        this.show();
    }

    get box(): Box | null { return this.geom.box; }
    layout(): PrintLayout { return printLayout(this.setup, this.geom.box); }

    // The drawing again with =.scale showing this scale. Returns true when it is another drawing.
    private atScale(k: number): boolean {
        const t = scaleText(k);
        if (t === this.geomScale || !drawingHasSmart(this.ed.drawing, 'scale')) return false;
        this.geomScale = t;
        this.geom = this.ed.atTextScale(k, () => exportGeometry(this.ed.drawing));
        return true;
    }

    // Centered at its scale.
    private scaled(s: PrintSetup): PrintSetup {
        this.atScale(s.scale);
        return centered(s, this.geom.box);
    }

    // Fitted on one sheet. A scale text can make the drawing a little wider, so fit again then.
    private fittedNow(s: PrintSetup): PrintSetup {
        let r = fitted(s, this.geom.box);
        for (let i = 0; i < FIT_ROUNDS && this.atScale(r.scale); i++) r = fitted(r, this.geom.box);
        return this.scaled(r);
    }

    // Drawing mm of a poster point (the sheets are drawn in drawing space).
    toDrawing(p: Pt): Pt {
        const s = this.setup;
        return { x: (p.x - s.offset.x) / s.scale, y: (p.y - s.offset.y) / s.scale };
    }

    // The sheets in view.
    show(): void {
        const l = this.layout(), a = this.toDrawing({ x: 0, y: 0 });
        const b = this.toDrawing({ x: l.step[0] * (l.cols - 1) + l.area[0], y: l.step[1] * (l.rows - 1) + l.area[1] });
        const m = (l.paper[0] - l.area[0]) / 2 / this.setup.scale;
        this.ed.view.fit({ minX: a.x - m, minY: a.y - m, maxX: b.x + m, maxY: b.y + m }, 30);
    }

    // A changed paper, orientation, scale, margin or overlap places the drawing in the middle again.
    set(patch: Partial<PrintSetup>): void {
        const s = { ...this.setup, ...patch };
        const moves = ['page', 'landscape', 'scale', 'margin', 'overlap'].some((k) => k in patch);
        this.setup = moves ? this.scaled(s) : s;
        last = this.setup;
        if (moves) this.show();
        this.ed.changed();
    }

    fit(): void {
        this.setup = this.fittedNow(this.setup);
        last = this.setup;
        this.show();
        this.ed.changed();
    }

    center(): void {
        this.setup = centered(this.setup, this.geom.box);
        last = this.setup;
        this.ed.changed();
    }

    // Dragging the drawing over the paper: the sheets stay where they are on the screen.
    press(s: Pt): void { this.grab = s; }
    move(s: Pt): boolean {
        if (!this.grab) return false;
        const v = this.ed.view, dx = s.x - this.grab.x, dy = s.y - this.grab.y;
        const k = this.setup.scale / v.scale;
        this.setup = { ...this.setup, offset: { x: this.setup.offset.x + dx * k, y: this.setup.offset.y - dy * k } };
        v.panBy(dx, dy);
        this.grab = s;
        this.ed.changed();
        return true;
    }
    release(): boolean {
        if (!this.grab) return false;
        this.grab = null;
        last = this.setup;
        return true;
    }

    // The view as it was before the preview.
    close(): void {
        const v = this.ed.view;
        v.cx = this.saved.cx;
        v.cy = this.saved.cy;
        v.scale = this.saved.scale;
    }

    pages(): { pages: string[]; css: string; layout: PrintLayout } {
        const d = this.ed.drawing;
        const dims = this.setup.dims ? { d, values: evalParams(d.params).values, precision: d.settings.precision } : null;
        return printPages(this.geom, this.setup, dims);
    }

    async print(printer: Printer | null): Promise<void> {
        if (!printer) throw new Error('Printing is not available here');
        // Date and time of the printing
        if (this.ed.refreshTexts() && drawingHasSmart(this.ed.drawing)) {
            this.geom = this.ed.atTextScale(this.setup.scale, () => exportGeometry(this.ed.drawing));
        }
        const p = this.pages();
        await printer(p.pages, p.css);
        const n = p.layout.sheets.length;
        this.ed.message('Printed ' + String(n) + (n === 1 ? ' sheet' : ' sheets (' + String(p.layout.cols) + ' x ' + String(p.layout.rows) + ')')
            + (p.layout.cut ? '; part of the drawing is outside the sheets' : ''));
    }
}
