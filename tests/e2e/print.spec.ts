// Printing (Phase 17, owner 2026-12-20): Ctrl+P opens the preview with its bar; at 1:1 a drawing
// bigger than the paper takes several sheets with names and marks; Print hands true-size pages to
// the print dialog; dragging moves the drawing on the paper; Esc closes the preview.

import { expect, test } from '@playwright/test';
import { TEST_URL } from '../../playwright.config';

test('print preview, sheets at 1:1, print, drag and close', async ({ page }) => {
    const errors: string[] = [];
    page.on('pageerror', (e) => errors.push(e.message));
    await page.setViewportSize({ width: 1400, height: 900 });
    await page.goto(TEST_URL);
    await expect(page.locator('body')).toHaveAttribute('data-solver', 'ready');
    // A 500 x 300 mm plate with a hole and a slot
    const view0 = await page.evaluate(() => {
        const ed = window.__proper2d?.editor;
        if (!ed) throw new Error('no editor');
        ed.drawing.transact('plate', (tx) => {
            const p = [[0, 0], [500, 0], [500, 300], [0, 300]].map(([x, y]) => tx.addPoint(x ?? 0, y ?? 0));
            tx.addEntity({ type: 'polyline', v: p, segs: p.map(() => ({ k: 'line' as const })), closed: true });
            const c = tx.addPoint(250, 150);
            tx.addEntity({ type: 'circle', c, r: 80, color: '#ff0000' } as never);
        });
        ed.zoomExtents();
        ed.changed();
        return { ...ed.view.state };
    });
    await page.getByTestId('canvas').click({ position: { x: 5, y: 5 } });
    await page.keyboard.press('Escape');
    await page.keyboard.press('Control+p');
    const bar = page.getByLabel('Print preview');
    await expect(bar).toBeVisible();
    await expect(bar.locator('[data-print=sheets]')).toHaveText('1 sheet');
    await page.screenshot({ path: 'tests/e2e/screenshots/print-fit.png' });
    // 1:1 on A4: 3 x 2 sheets
    await bar.locator('[data-print=scale]').fill('1:1');
    await bar.locator('[data-print=scale]').press('Enter');
    await expect(bar.locator('[data-print=sheets]')).toHaveText('6 sheets (3 x 2)');
    await page.screenshot({ path: 'tests/e2e/screenshots/print-sheets.png' });
    // Print: the pages go to the print dialog (stubbed here)
    await page.evaluate(() => {
        const w = window as unknown as { print: () => void; printed: { n: number; w: string[]; names: string[] } | null };
        w.printed = null;
        w.print = () => {
            const pages = [...document.querySelectorAll('#print-root .print-page svg')];
            w.printed = { n: pages.length, w: pages.map((s) => s.getAttribute('width') + ' ' + s.getAttribute('height')),
                names: pages.map((s) => s.querySelector('text')?.textContent ?? '') };
        };
    });
    await bar.locator('[data-print=go]').click();
    const printed = await page.evaluate(() => (window as unknown as { printed: { n: number; w: string[]; names: string[] } | null }).printed);
    expect(printed?.n).toBe(6);
    expect(new Set(printed?.w)).toEqual(new Set(['210mm 297mm']));
    expect(printed?.names).toEqual(['A1 (1 / 6)', 'A2 (2 / 6)', 'A3 (3 / 6)', 'B1 (4 / 6)', 'B2 (5 / 6)', 'B3 (6 / 6)']);
    await page.emulateMedia({ media: 'print' });
    await page.screenshot({ path: 'tests/e2e/screenshots/print-pages.png', fullPage: true });
    await page.emulateMedia({ media: 'screen' });
    // Landscape A3: fewer sheets
    await bar.locator('[data-print=page]').selectOption({ label: 'A3 (297 x 420)' });
    await bar.locator('[data-print=orient]').selectOption({ label: 'Landscape' });
    expect(await page.evaluate(() => window.__proper2d?.editor.print?.setup.landscape)).toBe(true);
    await expect(bar.locator('[data-print=sheets]')).toHaveText('4 sheets (2 x 2)');
    // Dragging moves the drawing on the paper
    const before = await page.evaluate(() => window.__proper2d?.editor.print?.setup.offset);
    const box = await page.getByTestId('canvas').boundingBox();
    if (!box || !before) throw new Error('no canvas');
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
    await page.mouse.down();
    await page.mouse.move(box.x + box.width / 2 + 60, box.y + box.height / 2 - 40, { steps: 5 });
    await page.mouse.up();
    const after = await page.evaluate(() => window.__proper2d?.editor.print?.setup.offset);
    expect((after?.x ?? 0) - before.x).toBeGreaterThan(0);
    expect((after?.y ?? 0) - before.y).toBeGreaterThan(0);
    // Esc closes it: the view and the transform bar are back, nothing was changed in the drawing
    await page.keyboard.press('Escape');
    await expect(bar).toHaveCount(0);
    expect(await page.evaluate(() => window.__proper2d?.editor.view.state)).toEqual(view0);
    expect(await page.evaluate(() => window.__proper2d?.editor.drawing.dirty)).toBe(true); // Only from drawing the plate
    expect(errors).toEqual([]);
});
