// Phase 11 (owner feedback 2026-12-13) in the real UI: the Line button starts Line from
// 2 points, on-canvas length / angle boxes (typed on the canvas, Tab, Enter), cursors per
// handle mode, a click inside the selection box, the Groups panel, Scale by factors from
// the transform bar, the DXF unit with the size, and the selection rectangle under zoom.

import { expect, test, type Page } from '@playwright/test';
import { TEST_URL } from '../../playwright.config';
import { submit } from './helpers';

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
        if (p && 'native' in p) p.native = false;
        if (!ed) return;
        ed.view.scale = 4;
        ed.view.cx = 50;
        ed.view.cy = 30;
        ed.snapMode = 'free';
        ed.solve.auto = { coincident: false, on: false, mid: false, hv: false };
        ed.changed();
    });
    return errors;
}

async function at(page: Page, x: number, y: number): Promise<{ x: number; y: number }> {
    const box = await page.getByTestId('canvas').boundingBox();
    if (!box) throw new Error('no canvas');
    const s = await page.evaluate(([wx = 0, wy = 0]) => window.__proper2d?.editor.view.toScreen({ x: wx, y: wy }), [x, y]);
    return { x: box.x + (s?.x ?? 0), y: box.y + (s?.y ?? 0) };
}

async function click(page: Page, x: number, y: number): Promise<void> {
    const p = await at(page, x, y);
    await page.mouse.click(p.x, p.y);
}

async function moveTo(page: Page, x: number, y: number): Promise<void> {
    const p = await at(page, x, y);
    await page.mouse.move(p.x, p.y);
}

async function cmd(page: Page, ...lines: string[]): Promise<void> {
    await submit(page, ...lines);
}

// Select every entity (Ctrl+A would select the command line text after cmd()).
async function selectAll(page: Page): Promise<void> {
    await page.evaluate(() => {
        const ed = window.__proper2d?.editor;
        ed?.setSelection([...ed.drawing.entities()].map((e) => e.id));
        ed?.changed();
    });
}

const lines = (page: Page): Promise<{ x: number; y: number }[][]> => page.evaluate(() => {
    const ed = window.__proper2d?.editor;
    if (!ed) return [];
    return [...ed.drawing.entities()].flatMap((e) => {
        if (e.type !== 'line') return [];
        const a = ed.drawing.point(e.p1), b = ed.drawing.point(e.p2);
        return a && b ? [[{ x: Math.round(a.x * 1000) / 1000, y: Math.round(a.y * 1000) / 1000 },
            { x: Math.round(b.x * 1000) / 1000, y: Math.round(b.y * 1000) / 1000 }]] : [];
    });
});

test('Line button starts the polyline; numbers typed on the canvas go to the length box; Tab, Enter', async ({ page }) => {
    const errors = await boot(page);
    await page.locator('[data-cat=line]').click();
    await expect.poll(() => page.evaluate(() => window.__proper2d?.editor.tool?.id)).toBe('py');
    await page.keyboard.press('Escape');
    await cmd(page, 'li');
    await click(page, 10, 10);
    await moveTo(page, 40, 30);
    await expect(page.getByTestId('draw-input-length')).toBeVisible();
    await expect(page.getByTestId('draw-input-length')).toHaveValue('36.056'); // sqrt(30^2 + 20^2)
    // Typing on the canvas: 5 0, Tab to the angle, 3 0, Enter.
    await page.keyboard.type('50');
    await expect(page.getByTestId('draw-input-length')).toBeFocused();
    await page.keyboard.press('Tab');
    await expect(page.getByTestId('draw-input-angle')).toBeFocused();
    await page.keyboard.type('30');
    await page.screenshot({ path: SHOTS + 'phase11-length-angle-boxes.png' });
    await page.keyboard.press('Enter');
    await expect.poll(() => lines(page)).toEqual([[{ x: 10, y: 10 }, { x: 53.301, y: 35 }]]);
    // Next segment: relative angle to the previous one.
    await moveTo(page, 70, 40);
    await page.getByTestId('draw-input-length').focus(); // The boxes take clicks once one is in use
    await page.getByTestId('draw-angle-ref').click();
    await expect(page.getByTestId('draw-inputs')).toContainText('Angle to previous');
    await page.getByTestId('draw-input-length').fill('20');
    await page.getByTestId('draw-input-length').press('Tab');
    await page.keyboard.type('-30');
    await page.keyboard.press('Enter');
    await expect.poll(async () => (await lines(page))[1]?.[1]).toEqual({ x: 73.301, y: 35 });
    await page.keyboard.press('Escape');
    await page.keyboard.press('Escape');
    await page.keyboard.press('Escape');
    // The Line button always starts the same tool (Phase 16).
    await page.locator('[data-tool=py]').click();
    await page.keyboard.press('Escape');
    await page.locator('[data-cat=line]').click();
    await expect.poll(() => page.evaluate(() => window.__proper2d?.editor.tool?.id)).toBe('py');
    expect(errors).toEqual([]);
});

test('cursors per handle mode; a click inside the box switches to rotate handles; screenshot', async ({ page }) => {
    const errors = await boot(page);
    await cmd(page, 'li', '0,0', '60,0', '', '', 'li', '0,40', '60,40', '', '');
    await selectAll(page);
    const cursor = (): Promise<string | undefined> => page.getByTestId('canvas').evaluate((c) => (c as HTMLCanvasElement).dataset['cursor']);
    await moveTo(page, 30, 20);
    await expect.poll(cursor).toBe('move');
    const css = await page.getByTestId('canvas').evaluate((c) => (c as HTMLCanvasElement).style.cursor);
    expect(css).toBe('move');
    const handle = async (h: string): Promise<void> => {
        const p = await page.evaluate((id) => {
            const ed = window.__proper2d?.editor;
            const bv = ed?.boxView();
            const hh = bv?.handles.find((x) => x.id === id);
            return hh && ed ? ed.view.toScreen(hh.p) : null;
        }, h);
        const box = await page.getByTestId('canvas').boundingBox();
        const off: Record<string, [number, number]> = { ne: [12, -12], e: [24, 0], n: [0, -24] };
        const o = off[h] ?? [0, 0];
        await page.mouse.move((box?.x ?? 0) + (p?.x ?? 0) + o[0], (box?.y ?? 0) + (p?.y ?? 0) + o[1]);
    };
    await handle('ne');
    await expect.poll(cursor).toBe('scale-nesw');
    await handle('e');
    await expect.poll(cursor).toBe('scale-ew');
    await click(page, 30, 20); // Empty space inside the box
    await expect.poll(() => page.evaluate(() => window.__proper2d?.editor.boxMode)).toBe('rotate');
    await handle('ne');
    await expect.poll(cursor).toBe('rotate');
    expect(await page.getByTestId('canvas').evaluate((c) => (c as HTMLCanvasElement).style.cursor)).toContain('url(');
    await page.screenshot({ path: SHOTS + 'phase11-rotate-handles.png' });
    await handle('n');
    await expect.poll(cursor).toBe('skew-h');
    expect(errors).toEqual([]);
});

test('groups panel lists groups; a click selects, rename, ungroup; screenshot', async ({ page }) => {
    const errors = await boot(page);
    await cmd(page, 'li', '0,0', '20,0', '', '', 'li', '0,10', '20,10', '', '', 'ci', '60,20', '8', '');
    await page.keyboard.press('Escape');
    await page.evaluate(() => {
        const ed = window.__proper2d?.editor;
        const ids = [...(ed?.drawing.entities() ?? [])].map((e) => e.id);
        ed?.setSelection(ids.slice(0, 2));
    });
    await page.keyboard.press('Control+g');
    await page.evaluate(() => { window.__proper2d?.editor.setSelection([]); });
    const panel = page.locator('[data-panel=groups]');
    await expect(panel.locator('tr[data-group]')).toHaveCount(1);
    await expect(panel.locator('tr[data-group]')).toContainText('2');
    await panel.locator('tr[data-group] .gname').click();
    await expect.poll(() => page.evaluate(() => window.__proper2d?.editor.selection.size)).toBe(2);
    await expect(panel.locator('tr[data-group]')).toHaveClass(/selected/);
    await panel.locator('tr[data-group] .gname').dblclick(); // Edit inside the group
    await expect.poll(() => page.evaluate(() => window.__proper2d?.editor.editGroup)).not.toBeNull();
    await expect(panel.locator('tr[data-group]')).toHaveClass(/editing/);
    await page.evaluate(() => { window.__proper2d?.editor.setEditGroup(null); });
    await panel.getByRole('button', { name: /^Rename group/ }).click();
    await page.getByRole('dialog').locator('[data-field=name]').fill('Fin');
    await page.locator('[data-dlg=ok]').click();
    await expect(panel.locator('tr[data-group] .gname')).toHaveText('Fin');
    await page.screenshot({ path: SHOTS + 'phase11-groups-panel.png' });
    await panel.getByRole('button', { name: 'Ungroup Fin' }).click();
    await expect(panel).toContainText('No groups');
    expect(errors).toEqual([]);
});

test('Scale by factors from the transform bar: X and Y factors about the anchor', async ({ page }) => {
    const errors = await boot(page);
    await cmd(page, 'li', '0,0', '100,0', '', '', 'li', '0,0', '0,50', '', '');
    await selectAll(page);
    await page.locator('[data-anchor="6"]').click(); // Bottom left
    await page.getByTestId('xf-scaleby').click();
    const dlg = page.getByRole('dialog');
    await expect(dlg).toContainText('Scale by factors');
    await dlg.locator('[data-field=fx]').fill('1/10');
    await dlg.locator('[data-field=fy]').fill('0.5');
    await page.screenshot({ path: SHOTS + 'phase11-scale-dialog.png' });
    await page.locator('[data-dlg=ok]').click();
    await expect.poll(() => lines(page)).toEqual([[{ x: 0, y: 0 }, { x: 10, y: 0 }], [{ x: 0, y: 0 }, { x: 0, y: 25 }]]);
    expect(errors).toEqual([]);
});

test('DXF import shows the unit from the header with the size; changing it fixes the scale', async ({ page }) => {
    const errors = await boot(page);
    const text = await page.evaluate(() => {
        const lib = window.__proper2d?.lib;
        if (!lib) return '';
        const d = new lib.Drawing();
        d.transact('L', (tx) => {
            tx.addEntity({ type: 'line', p1: tx.addPoint(0, 0), p2: tx.addPoint(778, 0) });
            tx.addEntity({ type: 'line', p1: tx.addPoint(0, 0), p2: tx.addPoint(0, 2486) });
        });
        return lib.writeDxf(d).text.replace(/\$INSUNITS(\r?\n\s*70\r?\n)4/, '$INSUNITS$15');
    });
    const fc = page.waitForEvent('filechooser');
    await page.locator('.menu-title', { hasText: 'File' }).click();
    await page.getByRole('menuitem', { name: /^Import\.\.\./ }).click();
    await (await fc).setFiles({ name: 'valas.dxf', mimeType: 'application/dxf', buffer: Buffer.from(text) });
    const dlg = page.getByRole('dialog');
    await expect(dlg).toContainText('valas.dxf says its unit is centimetres');
    await expect(dlg.locator('[data-field=unit]')).toHaveValue('cm');
    await expect(dlg.locator('[data-dlg-note]')).toHaveText('Size: 778 x 2486 units = 7780 x 24860 mm (7.78 x 24.86 m)');
    await dlg.locator('[data-field=unit]').selectOption('mm');
    await expect(dlg.locator('[data-dlg-note]')).toHaveText('Size: 778 x 2486 units = 778 x 2486 mm');
    await page.screenshot({ path: SHOTS + 'phase11-dxf-unit.png' });
    await page.locator('[data-dlg=ok]').click();
    await expect.poll(() => lines(page)).toEqual([[{ x: 0, y: 0 }, { x: 778, y: 0 }], [{ x: 0, y: 0 }, { x: 0, y: 2486 }]]);
    expect(errors).toEqual([]);
});

test('zooming with the wheel during a selection rectangle keeps its start point', async ({ page }) => {
    const errors = await boot(page);
    await cmd(page, 'li', '0,0', '10,0', '', '', 'li', '80,0', '90,0', '', '');
    await page.keyboard.press('Escape');
    const a = await at(page, -5, 5);
    await page.mouse.move(a.x, a.y);
    await page.mouse.down();
    const m = await at(page, 30, -5);
    await page.mouse.move(m.x, m.y, { steps: 4 });
    await page.mouse.wheel(0, -200); // Zoom in at the cursor
    await expect.poll(() => page.evaluate(() => window.__proper2d?.editor.view.scale)).toBeGreaterThan(4);
    const start = await page.evaluate(() => window.__proper2d?.editor.boxDrag?.startWorld);
    expect(start?.x).toBeCloseTo(-5, 6);
    expect(start?.y).toBeCloseTo(5, 6);
    const e = await at(page, 30, -5);
    await page.mouse.move(e.x, e.y, { steps: 2 });
    await page.screenshot({ path: SHOTS + 'phase11-zoom-selection.png' });
    await page.mouse.up();
    await expect.poll(() => page.evaluate(() => window.__proper2d?.editor.selection.size)).toBe(1);
    expect(errors).toEqual([]);
});
