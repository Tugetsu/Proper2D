// Phase 17 printing (owner 2026-12-20): the sheet layout (count, names, centering, fit, typed
// scales), the overlap marks, and the printed pages (true size in mm, the drawing placed by scale
// and offset and clipped to the printable area, line weights in mm, color modes, marks only on
// several sheets, dimensions only when asked).

import { describe, expect, it } from 'vitest';
import { Drawing } from '../../src/core/drawing';
import { exportGeometry } from '../../src/io/exportGeom';
import { centered, defaultSetup, fitted, marginOf, overlapMarks, overlapOf, parseScale, printLayout, rowName, scaleText,
    type PrintSetup } from '../../src/io/print/layout';
import { printColor, printPages } from '../../src/io/print/pages';
import { Editor } from '../../src/app/editor';
import { addCircle, addLine } from '../../src/tools/create';
import { LineTool } from '../../src/tools/draw';

const BOX_500x300 = { minX: 0, minY: 0, maxX: 500, maxY: 300 };

function plate(): Drawing {
    const d = new Drawing();
    d.transact('s', (tx) => {
        const cut = tx.addLayer({ ...structuredClone(d.layer0()), name: 'Cut', color: '#ff0000', lineweight: 0.5 });
        const l = addLine(tx, { x: 0, y: 0 }, { x: 500, y: 0 });
        tx.updateEntity(l, { layer: cut });
        addLine(tx, { x: 0, y: 300 }, { x: 500, y: 300 });
        addCircle(tx, { x: 250, y: 150 }, 80);
    });
    return d;
}

describe('print layout', () => {
    it('names rows from the top with letters and columns with numbers', () => {
        expect([0, 1, 25, 26, 27].map(rowName)).toEqual(['A', 'B', 'Z', 'AA', 'AB']);
        const l = printLayout(centered(defaultSetup(), BOX_500x300), BOX_500x300);
        expect(l.sheets.map((s) => s.name)).toEqual(['A1', 'A2', 'A3', 'B1', 'B2', 'B3']);
        expect(l.sheets[0]).toMatchObject({ col: 0, row: 1 }); // A1 is the top left sheet
    });

    it('takes as many A4 sheets at 1:1 as the overlap needs, and one when it fits', () => {
        const s = centered(defaultSetup(), BOX_500x300);
        const l = printLayout(s, BOX_500x300);
        // A4 portrait, margin 10: area 190 x 277, step 175 x 262
        expect(l.paper).toEqual([210, 297]);
        expect(l.area).toEqual([190, 277]);
        expect(l.step).toEqual([175, 262]);
        expect([l.cols, l.rows]).toEqual([3, 2]); // 190 + 2 * 175 = 540 >= 500; 277 + 262 >= 300
        expect(l.cut).toBe(false);
        const small = { minX: 0, minY: 0, maxX: 100, maxY: 50 };
        expect(printLayout(centered(defaultSetup(), small), small).sheets).toHaveLength(1);
        const land = centered({ ...defaultSetup(), landscape: true, page: 'A3' }, BOX_500x300);
        const ll = printLayout(land, BOX_500x300);
        expect(ll.paper).toEqual([420, 297]);
        expect([ll.cols, ll.rows]).toEqual([2, 2]); // 300 mm is more than the 277 mm area
        const tall = printLayout(centered({ ...defaultSetup(), page: 'A3' }, BOX_500x300), BOX_500x300);
        expect([tall.cols, tall.rows]).toEqual([2, 1]);
    });

    it('centers the drawing on its sheets', () => {
        const s = centered(defaultSetup(), BOX_500x300);
        const l = printLayout(s, BOX_500x300);
        const gw = l.step[0] * (l.cols - 1) + l.area[0], gh = l.step[1] * (l.rows - 1) + l.area[1];
        expect(s.offset.x).toBeCloseTo((gw - 500) / 2, 9);
        expect(s.offset.y).toBeCloseTo((gh - 300) / 2, 9);
        // A drawing that does not start at the origin is moved by its corner
        const box = { minX: 100, minY: -50, maxX: 200, maxY: 0 };
        const c = centered({ ...defaultSetup(), scale: 0.5 }, box);
        expect(c.offset.x + 0.5 * 100).toBeCloseTo((190 - 50) / 2, 9);
        expect(c.offset.y + 0.5 * -50).toBeCloseTo((277 - 25) / 2, 9);
    });

    it('fits the drawing to one sheet', () => {
        const f = fitted(defaultSetup(), BOX_500x300);
        expect(f.scale).toBeCloseTo(190 / 500, 12);
        expect(printLayout(f, BOX_500x300).sheets).toHaveLength(1);
        const fl = fitted({ ...defaultSetup(), landscape: true }, BOX_500x300);
        expect(fl.scale).toBeCloseTo(Math.min(277 / 500, 190 / 300), 12);
    });

    it('marks a drawing that is moved off the sheets as cut', () => {
        const s = centered(defaultSetup(), BOX_500x300);
        expect(printLayout({ ...s, offset: { x: -30, y: s.offset.y } }, BOX_500x300).cut).toBe(true);
    });

    it('reads and writes scales', () => {
        expect(parseScale('1:2')).toBe(0.5);
        expect(parseScale(' 2 : 1 ')).toBe(2);
        expect(parseScale('0.25')).toBe(0.25);
        expect(parseScale('1:0')).toBeNull();
        expect(parseScale('abc')).toBeNull();
        expect(parseScale('-1')).toBeNull();
        expect(scaleText(1)).toBe('1:1');
        expect(scaleText(0.4)).toBe('1:2.5');
        expect(scaleText(5)).toBe('5:1');
    });

    it('keeps margin and overlap usable', () => {
        expect(marginOf({ ...defaultSetup(), margin: -5 })).toBe(0);
        expect(marginOf({ ...defaultSetup(), margin: 500 })).toBeLessThan(105);
        expect(overlapOf({ ...defaultSetup(), overlap: 1000 })).toBeLessThan(190);
        const l = printLayout(centered({ ...defaultSetup(), margin: 500, overlap: 1000 }, BOX_500x300), BOX_500x300);
        expect(l.step[0]).toBeGreaterThan(0);
        expect(l.step[1]).toBeGreaterThan(0);
    });

    it('puts the cut lines in the middle of each overlap, with crosses on them', () => {
        const s = centered(defaultSetup(), BOX_500x300);
        const l = printLayout(s, BOX_500x300);
        const m = overlapMarks(l, 15);
        expect(m.cuts).toHaveLength(2 + 1); // 2 between 3 columns, 1 between 2 rows
        expect(m.cuts[0]?.[0].x).toBeCloseTo(175 + 7.5, 9);
        expect(m.cuts[2]?.[0].y).toBeCloseTo(262 + 7.5, 9);
        // Every cross lies on a cut line and inside the overlap of both sheets
        for (const c of m.crosses) {
            const onV = m.cuts.some(([a, b]) => a.x === b.x && Math.abs(c.x - a.x) < 1e-9);
            const onH = m.cuts.some(([a, b]) => a.y === b.y && Math.abs(c.y - a.y) < 1e-9);
            expect(onV || onH).toBe(true);
        }
        expect(m.crosses.length).toBeGreaterThanOrEqual(3 * 2);
        expect(overlapMarks(printLayout(fitted(defaultSetup(), BOX_500x300), BOX_500x300), 15).cuts).toEqual([]);
    });
});

describe('print pages', () => {
    const setup = (p: Partial<PrintSetup> = {}): PrintSetup => centered({ ...defaultSetup(), ...p }, BOX_500x300);

    it('makes one true-size SVG page per sheet with the page size in the page style', () => {
        const d = plate(), g = exportGeometry(d);
        const out = printPages(g, setup());
        expect(out.pages).toHaveLength(6);
        for (const p of out.pages) {
            expect(p).toMatch(/^<svg [^>]*width="210mm" height="297mm" viewBox="0 0 210 297"/);
            expect(p).toContain('<clipPath');
        }
        expect(out.css).toContain('size: 210mm 297mm');
        expect(out.css).toContain('margin: 0');
        const land = printPages(g, setup({ landscape: true, page: 'A3' }));
        expect(land.pages).toHaveLength(4);
        expect(land.css).toContain('size: 420mm 297mm');
    });

    it('places the drawing by scale and offset, clipped to the printable area', () => {
        const d = plate(), g = exportGeometry(d), s = setup();
        const out = printPages(g, s);
        const l = out.layout, m = marginOf(s);
        out.layout.sheets.forEach((sh, i) => {
            const tx = m - sh.x0 + s.offset.x, ty = m + l.area[1] + sh.y0 - s.offset.y;
            const re = /matrix\(([^)]*)\)/.exec(out.pages[i] ?? '');
            const v = (re?.[1] ?? '').split(/[ ,]+/).map(Number);
            expect(v[0]).toBeCloseTo(1, 9);
            expect(v[3]).toBeCloseTo(1, 9);
            expect(v[4]).toBeCloseTo(tx, 3);
            expect(v[5]).toBeCloseTo(ty, 3);
            expect(out.pages[i]).toContain('<rect x="' + String(m) + '" y="' + String(m) + '"');
        });
        // At 1:2 the matrix halves the drawing
        const half = printPages(g, setup({ scale: 0.5 }));
        expect(/matrix\(0\.5[ ,]0[ ,]0[ ,]0\.5/.test(half.pages[0] ?? '')).toBe(true);
    });

    it('draws line weights in mm on paper, whatever the scale', () => {
        const d = plate(), g = exportGeometry(d);
        const one = printPages(g, setup()).pages.join('');
        expect(one).toContain('stroke-width="0.5"'); // The Cut layer's 0.5 mm line at 1:1
        const half = printPages(g, setup({ scale: 0.5 })).pages.join('');
        expect(half).toContain('stroke-width="1"'); // 0.5 mm on paper = 1 drawing mm at 1:2
        expect(half).not.toMatch(/stroke-width="0"/);
    });

    it('prints in color, grayscale or black', () => {
        expect(printColor('#ff0000', 'color')).toBe('#ff0000');
        expect(printColor('#ff0000', 'black')).toBe('#000000');
        const gray = printColor('#ff0000', 'gray');
        expect(gray).toMatch(/^#([0-9a-f]{2})\1\1$/);
        expect(printColor('#ffffff', 'gray')).toBe('#ffffff');
        const d = plate(), g = exportGeometry(d);
        expect(printPages(g, setup()).pages.join('')).toContain('stroke="#ff0000"');
        const blk = printPages(g, setup({ color: 'black' })).pages.join('');
        expect(blk).not.toContain('#ff0000');
        const gr = printPages(g, setup({ color: 'gray' })).pages.join('');
        expect(gr).toContain('stroke="' + gray + '"');
    });

    it('adds marks and sheet names only on several sheets, and only when asked', () => {
        const d = plate(), g = exportGeometry(d);
        const many = printPages(g, setup());
        expect(many.pages[0]).toContain('A1 (1 / 6)');
        expect(many.pages[0]).toContain('A2 &gt;');
        expect(many.pages[0]).toContain('v B1');
        expect(many.pages[4]).toContain('&lt; B1');
        expect(many.pages[4]).toContain('^ A2');
        expect(many.pages[0]).toContain('stroke-dasharray');
        expect(printPages(g, setup({ marks: false })).pages[0]).not.toContain('stroke-dasharray');
        const one = printPages(g, fitted(defaultSetup(), BOX_500x300));
        expect(one.pages).toHaveLength(1);
        expect(one.pages[0]).not.toContain('stroke-dasharray');
        expect(one.pages[0]).not.toContain('(1 / 1)');
    });

    it('prints a drawing with nothing in it as one empty page', () => {
        const d = new Drawing(), g = exportGeometry(d);
        const out = printPages(g, centered(defaultSetup(), g.box));
        expect(out.pages).toHaveLength(1);
    });
});

describe('print preview in the editor', () => {
    it('prints the dimensions only when asked', () => {
        const d = new Drawing();
        d.transact('s', (tx) => {
            const l = addLine(tx, { x: 0, y: 0 }, { x: 50, y: 0 });
            const e = d.geo(l);
            if (e?.type !== 'line') throw new Error('line');
            tx.addConstraint({ type: 'hdist', a: e.p1, b: e.p2, expr: '50', driving: true, label: [0, -10] });
        });
        const g = exportGeometry(d), s = centered(defaultSetup(), g.box);
        expect(printPages(g, s).pages[0]).not.toContain('>50<');
        expect(printPages(g, { ...s, dims: true }, { d, values: new Map(), precision: 2 }).pages[0]).toMatch(/>50(\.00)?</);
    });

    it('opens on the sheets, drags the drawing, and other commands and tools close it with the view back', () => {
        const ed = new Editor();
        ed.drawing.transact('s', (tx) => { addLine(tx, { x: 0, y: 0 }, { x: 500, y: 300 }); });
        ed.view.setSize(1000, 700);
        ed.zoomExtents();
        const v0 = ed.view.state;
        ed.runCommand('printpreview');
        const p = ed.print;
        if (!p) throw new Error('no preview');
        expect(p.layout().sheets).toHaveLength(1); // Too big for one A4 at 1:1: fitted on one
        p.set({ scale: 1 });
        expect(p.layout().sheets.length).toBeGreaterThan(1);
        const o = p.setup.offset;
        ed.pointerDown(500, 350, 0, { shift: false, ctrl: false, alt: false });
        ed.pointerMove(530, 330);
        ed.pointerUp(530, 330, 0, { shift: false, ctrl: false, alt: false });
        expect(p.setup.offset.x - o.x).toBeCloseTo(30 / ed.view.scale, 6);
        expect(p.setup.offset.y - o.y).toBeCloseTo(20 / ed.view.scale, 6);
        ed.runCommand('zoomin');
        expect(ed.print).toBe(p); // View commands keep it open
        ed.runCommand('ta'); // Select all: closes it
        expect(ed.print).toBeNull();
        expect(ed.view.state).toEqual(v0);
        ed.runCommand('printpreview');
        expect(ed.print?.setup.scale).toBe(1); // The last settings of this session
        ed.startTool(new LineTool(ed));
        expect(ed.print).toBeNull();
        ed.runCommand('printpreview');
        ed.escape();
        expect(ed.print).toBeNull();
        expect(ed.drawing.entityCount).toBe(1);
    });
});
