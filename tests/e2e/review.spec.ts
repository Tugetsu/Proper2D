// Phase 1 review fixes in the real UI (owner feedback 2026-12-11).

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
    await page.evaluate(() => {
        const ed = window.__proper2d?.editor;
        if (!ed) return;
        ed.view.scale = 2;
        ed.view.cx = 0;
        ed.view.cy = 0;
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

async function cmd(page: Page, ...lines: string[]): Promise<void> {
    await submit(page, ...lines);
}

test('status bar: fixed-width coordinates, abs/rel/polar, decimals field', async ({ page }) => {
    const errors = await boot(page);
    const abs = page.locator('[data-status=abs]');
    const widths = new Set<number>();
    for (const [x, y] of [[0, 0], [1.25, -3], [-123.5, 87.123], [99, 9]] as const) {
        const p = await at(page, x, y);
        await page.mouse.move(p.x, p.y);
        const b = await abs.boundingBox();
        widths.add(Math.round(b?.width ?? 0));
        const sel = await page.locator('[data-status=sel]').boundingBox();
        widths.add(Math.round((sel?.x ?? 0) * 1000)); // Next field does not move either
    }
    expect(widths.size).toBe(2);
    await cmd(page, 'sf', 'li', '10,10');
    const p = await at(page, 13, 14);
    await page.mouse.move(p.x, p.y);
    await expect(page.locator('[data-status=abs]')).toHaveText('13.000, 14.000');
    await expect(page.locator('[data-status=rel]')).toHaveText('@3.000, 4.000');
    await expect(page.locator('[data-status=polar]')).toHaveText('@5.000 < 53.130\u00B0');
    await page.getByTestId('decimals').selectOption('1');
    await expect(page.locator('[data-status=abs]')).toHaveText('13.0, 14.0');
    expect(await page.evaluate(() => window.__proper2d?.editor.drawing.settings.precision)).toBe(1);
    expect(errors).toEqual([]);
});

test('click moves relative zero; double click selects connected; context menu; selection info', async ({ page }) => {
    const errors = await boot(page);
    await cmd(page, 'li', '0,0', '40,0', '40,30', '0,30', '0,0', '', ''); // Four connected lines
    await cmd(page, 'li', '100,0', '150,0', '', '');
    // Click on empty space in select mode moves the relative zero (grid snapped).
    const e = await at(page, 60, 60);
    await page.mouse.click(e.x, e.y);
    expect(await page.evaluate(() => window.__proper2d?.editor.relZero)).toEqual({ x: 60, y: 60 });
    // Double click on the rectangle selects its 4 connected lines.
    const r = await at(page, 20, 0);
    await page.mouse.dblclick(r.x, r.y);
    await expect(page.locator('[data-status=sel]')).toHaveText('4 lines, length 140, area 1200');
    await page.screenshot({ path: SHOTS + 'review-connected-selection.png' });
    // Two lines: angle between them (Escape first: a click on the selection toggles the
    // rotate handles since Phase 4). The first Escape leaves the vertices (Phase 15).
    await page.keyboard.press('Escape');
    await page.keyboard.press('Escape');
    const l1 = await at(page, 20, 30);
    await page.mouse.click(l1.x, l1.y);
    await page.keyboard.down('Shift');
    const l2 = await at(page, 40, 15);
    await page.mouse.click(l2.x, l2.y);
    await page.keyboard.up('Shift');
    await expect(page.locator('[data-status=sel]')).toHaveText('2 lines, length 70, angle 90\u00B0');
    // Right click opens the context menu; Delete from it removes the selection.
    await page.mouse.click(l2.x, l2.y, { button: 'right' });
    const menu = page.getByRole('menu', { name: 'Context menu' });
    await expect(menu).toBeVisible();
    await page.screenshot({ path: SHOTS + 'review-context-menu.png' });
    await menu.getByRole('menuitem', { name: 'Delete' }).click();
    await expect(menu).toHaveCount(0);
    expect(await page.evaluate(() => window.__proper2d?.editor.drawing.entityCount)).toBe(3);
    // Right click on empty space: tools, no Delete; Esc closes.
    await page.mouse.click(e.x, e.y + 100, { button: 'right' });
    await expect(menu.getByRole('menuitem', { name: 'Delete' })).toHaveCount(0);
    await expect(menu.getByRole('menuitem', { name: 'Draw' })).toBeEnabled(); // Submenus (Phase 15)
    await page.keyboard.press('Escape');
    await expect(menu).toHaveCount(0);
    expect(errors).toEqual([]);
});

test('right dock: drag to reorder, collapse, hide, minimize; remembered after reload', async ({ page }) => {
    const errors = await boot(page);
    const titles = page.locator('.dock.right .panel-title');
    await expect(titles).toHaveText(['Layers', 'Groups', 'Properties', 'Constraints', 'Parameters']);
    await page.locator('[data-panel-title=constraints]').dragTo(page.locator('[data-panel=layers]'), { targetPosition: { x: 120, y: 3 } });
    await expect(titles).toHaveText(['Constraints', 'Layers', 'Groups', 'Properties', 'Parameters']);
    await page.getByRole('button', { name: 'Collapse Layers' }).click();
    await expect(page.locator('[data-panel=layers] .layers')).toHaveCount(0);
    await page.getByRole('button', { name: 'Expand Layers' }).click();
    await expect(page.locator('[data-panel=layers] .layers')).toHaveCount(1);
    await page.getByRole('button', { name: 'Hide Properties' }).click();
    await expect(titles).toHaveText(['Constraints', 'Layers', 'Groups', 'Parameters']);
    await page.locator('.menu-title', { hasText: 'View' }).click();
    await page.getByRole('menuitem', { name: /Property editor/ }).click();
    await expect(titles).toHaveText(['Constraints', 'Layers', 'Groups', 'Properties', 'Parameters']);
    const canvasBefore = (await page.getByTestId('canvas').boundingBox())?.width ?? 0;
    await page.getByRole('button', { name: 'Minimize panels' }).click();
    await expect(titles).toHaveCount(0);
    await expect.poll(async () => (await page.getByTestId('canvas').boundingBox())?.width ?? 0).toBeGreaterThan(canvasBefore + 300);
    await page.screenshot({ path: SHOTS + 'review-dock-minimized.png' });
    await page.reload();
    await expect(page.locator('body')).toHaveAttribute('data-ready', '1');
    await expect(titles).toHaveCount(0);
    await page.getByRole('button', { name: 'Restore panels' }).click();
    await expect(titles).toHaveText(['Constraints', 'Layers', 'Groups', 'Properties', 'Parameters']);
    expect(errors).toEqual([]);
});

test('selected entity keeps its layer color and lineweight, shows nodes', async ({ page }) => {
    const errors = await boot(page);
    await cmd(page, 'li', '-100,0', '100,0', '', '');
    await page.locator('[data-layer="0"]').dblclick();
    const dlg = page.getByRole('dialog');
    await dlg.locator('input[type=color]').evaluate((el: HTMLInputElement) => {
        el.value = '#00ff00';
        el.dispatchEvent(new Event('input', { bubbles: true }));
        el.dispatchEvent(new Event('change', { bubbles: true }));
    });
    await dlg.locator('[data-field=lineweight]').selectOption('2');
    await page.locator('[data-dlg=ok]').click();
    const m = await at(page, 50, 0);
    await page.mouse.click(m.x, m.y);
    await expect(page.locator('[data-status=sel]')).toHaveText(/^Line \d+, length 200$/);
    await page.mouse.move(m.x, m.y + 200);
    await page.waitForTimeout(100);
    const box = await page.getByTestId('canvas').boundingBox();
    const px = await page.evaluate(([x = 0, y = 0]) => {
        const ctx = document.querySelector('canvas')?.getContext('2d');
        const col = (yy: number): number[] => [...(ctx?.getImageData(x, yy, 1, 1).data ?? [])].slice(0, 3);
        return { center: col(y), up1: col(y - 1), up2: col(y - 2) };
    }, [Math.round(m.x - (box?.x ?? 0)), Math.round(m.y - (box?.y ?? 0))]);
    // 2 mm at 2 px/mm = 4 px wide line in green, with the halo outside it.
    expect(px.center).toEqual([0, 255, 0]);
    expect(px.up1).toEqual([0, 255, 0]);
    await page.mouse.dblclick(m.x, m.y); // Vertices show after a double-click (Phase 15)
    await page.mouse.move(m.x, m.y + 200);
    await page.waitForTimeout(100);
    const end = await at(page, 100, 0);
    const node = await page.evaluate(([x = 0, y = 0]) => {
        const ctx = document.querySelector('canvas')?.getContext('2d');
        return [...(ctx?.getImageData(x + 4, y, 1, 1).data ?? [])].slice(0, 3);
    }, [Math.round(end.x - (box?.x ?? 0)), Math.round(end.y - (box?.y ?? 0))]);
    expect(node).toEqual([0x3d, 0x7b, 0xd9]); // Node square outline
    await page.screenshot({ path: SHOTS + 'review-selected-style.png' });
    expect(errors).toEqual([]);
});
