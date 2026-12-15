// Phase 9 in the real UI: DWG import through the Web Worker (LibreDWG WASM) with the
// import options dialog (new drawing, blocks as parts), SVG import with the pixel size
// question, SVG / PDF / PNG / DXF R2000 export downloads with their options, PDF import
// (pdf.js loaded on demand), and the system clipboard (Proper2D text written on copy,
// Proper2D and SVG text pasted from the paste event).

import { expect, test, type Page } from '@playwright/test';
import { readFileSync } from 'node:fs';
import { TEST_URL } from '../../playwright.config';

const SHOTS = 'tests/e2e/screenshots/';
test.use({ viewport: { width: 1400, height: 900 } });

async function boot(page: Page): Promise<string[]> {
    const errors: string[] = [];
    page.on('pageerror', (e) => errors.push(e.message));
    page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
    await page.goto(TEST_URL);
    await expect(page.locator('body')).toHaveAttribute('data-ready', '1', { timeout: 15000 });
    await expect(page.locator('body')).toHaveAttribute('data-solver', 'ready');
    await page.evaluate(() => {
        const ed = window.__proper2d?.editor;
        const p = window.__proper2d?.platform;
        if (p && 'native' in p) p.native = false; // <input> and download fallback
        if (!ed) return;
        ed.view.scale = 5;
        ed.view.cx = 60;
        ed.view.cy = 30;
        ed.solve.auto = { coincident: false, on: false, mid: false, hv: false };
        ed.snapMode = 'free';
        ed.changed();
    });
    return errors;
}

async function menu(page: Page, item: RegExp): Promise<void> {
    await page.locator('.menu-title', { hasText: 'File' }).click();
    await page.getByRole('menuitem', { name: item }).click();
}

async function at(page: Page, x: number, y: number): Promise<{ x: number; y: number }> {
    const box = await page.getByTestId('canvas').boundingBox();
    if (!box) throw new Error('no canvas');
    const s = await page.evaluate(([wx = 0, wy = 0]) => window.__proper2d?.editor.view.toScreen({ x: wx, y: wy }), [x, y]);
    return { x: box.x + (s?.x ?? 0), y: box.y + (s?.y ?? 0) };
}

async function kinds(page: Page): Promise<Record<string, number>> {
    return page.evaluate(() => {
        const out: Record<string, number> = {};
        for (const e of window.__proper2d?.editor.drawing.entities() ?? []) out[e.type] = (out[e.type] ?? 0) + 1;
        return out;
    });
}

// A line, a circle (layer Cut, red) and a construction line; nothing selected.
async function sample(page: Page): Promise<void> {
    await page.evaluate(() => {
        const ed = window.__proper2d?.editor;
        if (!ed) return;
        ed.drawing.transact('Sample', (tx) => {
            const l0 = ed.drawing.layer0();
            const cut = tx.addLayer({ ...structuredClone(l0), name: 'Cut', color: '#ff0000', lineweight: 0.5 });
            tx.addEntity({ type: 'line', p1: tx.addPoint(0, 0), p2: tx.addPoint(80, 0) });
            const c = tx.addEntity({ type: 'circle', c: tx.addPoint(40, 20), r: 10 });
            tx.updateEntity(c, { layer: cut });
            const k = tx.addEntity({ type: 'line', p1: tx.addPoint(0, 40), p2: tx.addPoint(80, 40) });
            tx.updateEntity(k, { construction: true });
        });
        ed.zoomExtents();
        ed.changed();
    });
}

test('DWG import in a Web Worker: options dialog, new drawing, blocks as parts', async ({ page }) => {
    const errors = await boot(page);
    const fc = page.waitForEvent('filechooser');
    await menu(page, /Import DWG/);
    await (await fc).setFiles('tests/fixtures/dwg/sample_2000.dwg');
    await expect(page.getByRole('dialog')).toContainText('Import sample_2000.dwg');
    await page.screenshot({ path: SHOTS + 'phase9-dwg-import-dialog.png' });
    await page.locator('[data-dlg=ok]').click();
    await expect(page.getByTestId('cmd-log')).toContainText(/Imported \d+ entities.* from sample_2000\.dwg/);
    expect(await kinds(page)).toEqual({ circle: 1, text: 1, polyline: 1, line: 3 });
    await page.screenshot({ path: SHOTS + 'phase9-dwg-imported.png' });

    // A DWG with block definitions into a new drawing (the first import is unsaved: discard it).
    await page.evaluate(() => { (window as unknown as Record<string, unknown>)['oldDrawing'] = window.__proper2d?.editor.drawing; });
    const fc2 = page.waitForEvent('filechooser');
    await menu(page, /Import DWG/);
    await (await fc2).setFiles('tests/fixtures/dwg/2000_entities-2d.dwg');
    await expect(page.getByRole('dialog')).toContainText('Blocks');
    await page.getByRole('dialog').locator('[data-field=target]').selectOption('new');
    await page.getByRole('dialog').locator('[data-field=blocks]').selectOption('parts');
    await page.locator('[data-dlg=ok]').click();
    await expect(page.getByRole('dialog')).toContainText('Save changes'); // The first import is unsaved
    await page.locator('[data-dlg=discard]').click();
    await expect(page.getByTestId('cmd-log')).toContainText('from 2000_entities-2d.dwg');
    const info = await page.evaluate(() => {
        const d = window.__proper2d?.editor.drawing;
        return { parts: d?.parts().length ?? 0, refs: [...d?.entities() ?? []].filter((e) => e.type === 'partRef').length,
            fresh: d !== (window as unknown as Record<string, unknown>)['oldDrawing'] };
    });
    expect(info.parts).toBeGreaterThan(0);
    expect(info.refs).toBeGreaterThan(0);
    expect(info.fresh).toBe(true); // Imported into a new drawing
    // Not a DWG: an error, nothing imported.
    const fc3 = page.waitForEvent('filechooser');
    await menu(page, /Import DWG/);
    await (await fc3).setFiles({ name: 'bad.dwg', mimeType: 'application/octet-stream', buffer: Buffer.from('hello world') });
    await expect(page.getByTestId('cmd-log')).toContainText('Cannot import bad.dwg: not a DWG file');
    expect(errors).toEqual([]);
});

test('SVG import with pixel size; SVG, PDF, PNG and DXF export with options', async ({ page }) => {
    const errors = await boot(page);
    const svg = '<svg xmlns="http://www.w3.org/2000/svg" width="96" height="48">'
        + '<rect x="0" y="0" width="96" height="48" stroke="blue" fill="none"/><circle cx="48" cy="24" r="12" stroke="red"/>'
        + '<text x="1" y="10">t</text></svg>';
    const fc = page.waitForEvent('filechooser');
    await menu(page, /Import SVG/);
    await (await fc).setFiles({ name: 'px.svg', mimeType: 'image/svg+xml', buffer: Buffer.from(svg) });
    await expect(page.getByRole('dialog')).toContainText('gives its size in pixels');
    await page.locator('[data-dlg=ok]').click(); // 96 per inch
    await expect(page.getByTestId('cmd-log')).toContainText('Imported 2 entities; not supported: text x1 from px.svg');
    const circle = await page.evaluate(() => {
        const d = window.__proper2d?.editor.drawing;
        const c = [...d?.entities() ?? []].find((e) => e.type === 'circle');
        return c?.type === 'circle' ? { r: c.r, color: c.color, c: d?.point(c.c) } : null;
    });
    expect(circle?.r).toBeCloseTo(3.175, 9); // 12 px at 96 per inch
    expect(circle?.color).toBe('#ff0000');
    expect(circle?.c?.x).toBeCloseTo(12.7, 9);
    expect(circle?.c?.y).toBeCloseTo(6.35, 9);
    await page.keyboard.press('Control+n');
    await page.locator('[data-dlg=discard]').click();
    await sample(page);

    // SVG
    const d1 = page.waitForEvent('download');
    await menu(page, /Export SVG/);
    await page.locator('[data-dlg=ok]').click();
    const svgOut = readFileSync(await (await d1).path(), 'utf8');
    // Extents 80 x 30 mm and half the widest line (0.5 mm) around them; Y turned over.
    expect(svgOut).toContain('width="80.5mm" height="30.5mm" viewBox="-0.25 -30.25 80.5 30.5"');
    expect(svgOut).toContain('<g id="Cut" inkscape:groupmode="layer" inkscape:label="Cut" fill="none"');
    await expect(page.getByTestId('cmd-log')).toContainText('Exported untitled.svg: 2 entities, skipped 1');

    // PDF 1:1 on A4 with dimensions option absent (no dimensions in the drawing)
    const d2 = page.waitForEvent('download');
    await menu(page, /Export PDF/);
    await expect(page.getByRole('dialog').locator('[data-field=page]')).toBeVisible();
    await page.getByRole('dialog').locator('[data-field=scale]').selectOption('1');
    await page.screenshot({ path: SHOTS + 'phase9-export-pdf-dialog.png' });
    await page.locator('[data-dlg=ok]').click();
    const pdf = readFileSync(await (await d2).path());
    expect(pdf.subarray(0, 8).toString('latin1')).toBe('%PDF-1.4');
    expect(pdf.toString('latin1')).toContain('/MediaBox [0 0 841.8898 595.2756]'); // A4 landscape (wide drawing)
    await expect(page.getByTestId('cmd-log')).toContainText('Exported untitled.pdf: 2 entities, skipped 1');
    await expect(page.getByTestId('cmd-log')).toContainText('(1:1)');

    // PNG at 96 DPI, black background, hard edges
    const d3 = page.waitForEvent('download');
    await menu(page, /Export PNG/);
    await page.getByRole('dialog').locator('[data-field=res]').selectOption('dpi96');
    await page.getByRole('dialog').locator('[data-field=bg]').selectOption('black');
    await page.getByRole('dialog').locator('[data-field=aa]').selectOption('off');
    await page.locator('[data-dlg=ok]').click();
    const png = readFileSync(await (await d3).path());
    expect([...png.subarray(1, 4)].map((c) => String.fromCharCode(c)).join('')).toBe('PNG');
    const w = png.readUInt32BE(16), h = png.readUInt32BE(20);
    expect([w, h]).toEqual([Math.ceil(80 * 96 / 25.4), Math.ceil(30 * 96 / 25.4)]); // Extents 80 x 30 mm
    expect(png.subarray(37, 41).toString('latin1')).toBe('pHYs');
    expect(png.readUInt32BE(41)).toBe(Math.round(96 / 0.0254));
    await expect(page.getByTestId('cmd-log')).toContainText('Exported untitled.png: 2 entities, skipped 1 (construction, hidden or '
        + 'non-exportable layers, points) (303 x 114 px, 96 DPI)');

    // DXF R2000 of the selection only
    await page.evaluate(() => {
        const ed = window.__proper2d?.editor;
        const c = [...ed?.drawing.entities() ?? []].find((e) => e.type === 'circle');
        if (ed && c) ed.setSelection([c.id]);
    });
    const d4 = page.waitForEvent('download');
    await menu(page, /Export DXF/);
    await page.getByRole('dialog').locator('[data-field=scope]').selectOption('selection');
    await page.screenshot({ path: SHOTS + 'phase9-export-dxf-dialog.png' });
    await page.locator('[data-dlg=ok]').click();
    const dxf = readFileSync(await (await d4).path(), 'utf8');
    expect(dxf).toContain('AC1015');
    expect(dxf.match(/^CIRCLE\r?$/gm)?.length).toBe(1);
    expect(dxf).not.toMatch(/^LINE\r?$/m);
    await expect(page.getByTestId('cmd-log')).toContainText('Exported untitled.dxf: 1 entities');
    expect(errors).toEqual([]);
});

test('PDF import (pdf.js on demand): one page, paths in mm, text skipped and reported', async ({ page }) => {
    const errors = await boot(page);
    // 72 x 36 pt rectangle at (72, 72) pt, a red line, a text.
    const bytes = await page.evaluate(() => [...window.__proper2d?.lib.pdfFile(
        '0 0 1 RG 72 72 72 36 re S\n1 0 0 RG 0 0 m 72 0 l S\nBT /F1 12 Tf 10 10 Td (Hi) Tj ET', 300, 300, 't') ?? []]);
    const fc = page.waitForEvent('filechooser');
    await menu(page, /Import PDF/);
    await (await fc).setFiles({ name: 'v.pdf', mimeType: 'application/pdf', buffer: Buffer.from(bytes) });
    await expect(page.getByRole('dialog')).toContainText('Vector paths of one page');
    await page.locator('[data-dlg=ok]').click();
    await expect(page.getByTestId('cmd-log')).toContainText('Imported 2 paths; skipped: text x1 from v.pdf');
    const r = await page.evaluate(() => {
        const d = window.__proper2d?.editor.drawing;
        return [...d?.entities() ?? []].map((e) => ({ type: e.type, color: e.color,
            pts: e.type === 'polyline' ? e.v.map((id) => d?.point(id)) : e.type === 'line' ? [d?.point(e.p1), d?.point(e.p2)] : [] }));
    });
    expect(r.map((e) => [e.type, e.color])).toEqual([['polyline', '#0000ff'], ['line', '#ff0000']]);
    expect(r[0]?.pts[0]?.x).toBeCloseTo(25.4, 6);
    expect(r[0]?.pts[2]?.y).toBeCloseTo(38.1, 6);
    expect(errors).toEqual([]);
});

test('system clipboard: copy writes Proper2D text, paste takes Proper2D and SVG text', async ({ page, context }) => {
    await context.grantPermissions(['clipboard-read', 'clipboard-write']);
    const errors = await boot(page);
    await sample(page);
    // Copy the circle with reference point at its center.
    await page.evaluate(() => {
        const ed = window.__proper2d?.editor;
        const c = [...ed?.drawing.entities() ?? []].find((e) => e.type === 'circle');
        if (ed && c) ed.setSelection([c.id]);
        ed?.changed();
    });
    await page.keyboard.press('Control+c');
    const p = await at(page, 40, 20);
    await page.mouse.click(p.x, p.y);
    await expect(page.getByTestId('cmd-log')).toContainText('Copied 1 entities');
    const text = await page.evaluate(() => navigator.clipboard.readText()); // Windows: CRLF line ends
    expect(text.replace(/\r\n/g, '\n').startsWith('{\n"format": "proper2d"')).toBe(true);
    expect(text).toContain('"name": "Cut"');

    // Proper2D text from another window: a line and a circle with the origin as reference point.
    const otherText = await page.evaluate(() => {
        const lib = window.__proper2d?.lib;
        if (!lib) return '';
        const other = new lib.Drawing();
        other.transact('o', (tx) => {
            tx.addEntity({ type: 'line', p1: tx.addPoint(0, 0), p2: tx.addPoint(10, 0) });
            tx.addEntity({ type: 'circle', c: tx.addPoint(5, 5), r: 2 });
        });
        return lib.clipText(other, [...other.entities()].map((e) => e.id), { x: 0, y: 0 });
    });
    const paste = async (t: string): Promise<void> => {
        await page.evaluate((s) => {
            const dt = new DataTransfer();
            dt.setData('text/plain', s);
            window.dispatchEvent(new ClipboardEvent('paste', { clipboardData: dt }));
        }, t);
    };
    const before = await page.evaluate(() => window.__proper2d?.editor.drawing.entityCount ?? 0);
    await paste(otherText);
    const q = await at(page, 55, 5);
    await page.mouse.move(q.x, q.y);
    await page.screenshot({ path: SHOTS + 'phase9-paste-preview.png' });
    await page.mouse.click(q.x, q.y);
    await page.keyboard.press('Escape');
    const added = await page.evaluate((n) => {
        const d = window.__proper2d?.editor.drawing;
        return [...d?.entities() ?? []].slice(n).map((e) => (e.type === 'circle' ? { c: d?.point(e.c), r: e.r }
            : e.type === 'line' ? { a: d?.point(e.p1), b: d?.point(e.p2) } : e.type));
    }, before);
    const near = (v: number): number => expect.closeTo(v, 9) as unknown as number;
    expect(added).toMatchObject([{ a: { x: near(55), y: near(5) }, b: { x: near(65), y: near(5) } }, { c: { x: near(60), y: near(10) }, r: 2 }]);

    // SVG text: lower-left corner at the click.
    await paste('<svg xmlns="http://www.w3.org/2000/svg" width="10mm" height="10mm" viewBox="0 0 10 10">'
        + '<line x1="0" y1="10" x2="10" y2="0" stroke="#00ff00"/></svg>');
    const s = await at(page, 10, 25);
    await page.mouse.click(s.x, s.y);
    await page.keyboard.press('Escape');
    const svgLine = await page.evaluate(() => {
        const d = window.__proper2d?.editor.drawing;
        const e = [...d?.entities() ?? []].at(-1);
        return e?.type === 'line' ? { a: d?.point(e.p1), b: d?.point(e.p2), color: e.color } : null;
    });
    expect(svgLine).toMatchObject({ a: { x: near(10), y: near(25) }, b: { x: near(20), y: near(35) }, color: '#00ff00' });

    // This window's own text pastes from the internal clipboard (the copied circle).
    const n = await page.evaluate(() => window.__proper2d?.editor.drawing.entityCount ?? 0);
    await paste(text);
    const r = await at(page, 70, 30);
    await page.mouse.click(r.x, r.y);
    await page.keyboard.press('Escape');
    const last = await page.evaluate(() => {
        const d = window.__proper2d?.editor.drawing;
        const e = [...d?.entities() ?? []].at(-1);
        return e?.type === 'circle' ? { c: d?.point(e.c), layer: d?.layer(e.layer)?.name } : null;
    });
    expect(await page.evaluate(() => window.__proper2d?.editor.drawing.entityCount ?? 0)).toBe(n + 1);
    expect(last).toMatchObject({ c: { x: 70, y: 30 }, layer: 'Cut' });
    await page.screenshot({ path: SHOTS + 'phase9-pasted.png' });
    expect(errors).toEqual([]);
});

test('Convert drawing unit (CU) scales the drawing and its dimensions; XS / XD / XB codes open the exports', async ({ page }) => {
    const errors = await boot(page);
    await page.evaluate(() => {
        const ed = window.__proper2d?.editor;
        if (!ed) return;
        ed.drawing.transact('Line', (tx) => {
            const a = tx.addPoint(1, 1), b = tx.addPoint(11, 1);
            tx.addEntity({ type: 'line', p1: a, p2: b });
            tx.addConstraint({ type: 'hdist', a, b, expr: '10', driving: true, label: [0, -3] });
        });
        ed.changed();
    });
    const input = page.locator('#cmd-input');
    await input.fill('cu');
    await input.press('Enter');
    await expect(page.getByRole('dialog')).toContainText('Convert drawing unit');
    await page.screenshot({ path: SHOTS + 'phase9-convert-unit.png' });
    await page.locator('[data-dlg=ok]').click(); // Inches to millimetres
    await page.locator('[data-dlg=ok]').click(); // Scale the driving dimension too
    await expect(page.getByTestId('cmd-log')).toContainText('Converted from inches to millimetres (scale 25.4)');
    const r = await page.evaluate(() => {
        const d = window.__proper2d?.editor.drawing;
        const l = [...d?.entities() ?? []][0];
        const c = d?.constraints()[0];
        return { a: l?.type === 'line' ? d?.point(l.p1) : null, b: l?.type === 'line' ? d?.point(l.p2) : null,
            expr: c && 'expr' in c ? c.expr : null };
    });
    expect(r.a?.x).toBeCloseTo(25.4, 9);
    expect(r.b?.x).toBeCloseTo(279.4, 9);
    expect(r.expr).toBe('254');
    for (const [code, title] of [['xs', 'Export SVG'], ['xd', 'Export PDF'], ['xb', 'Export PNG']]) {
        await input.fill(code ?? '');
        await input.press('Enter');
        await expect(page.getByRole('dialog')).toContainText(title ?? '');
        await page.locator('[data-dlg=cancel]').click();
    }
    expect(errors).toEqual([]);
});
