// Owner notes of 2026-12-23 in the real UI: submenus of Modify, group buttons in the transform bar,
// the box preview of an object with a fixed center.

import { expect, test, type Page } from '@playwright/test';
import { TEST_URL } from '../../playwright.config';

test.use({ viewport: { width: 1400, height: 900 } });
const SHOTS = 'tests/e2e/screenshots/';

async function boot(page: Page): Promise<void> {
    await page.goto(TEST_URL);
    await expect(page.locator('body')).toHaveAttribute('data-ready', '1', { timeout: 15000 });
    await page.evaluate(() => {
        const ed = window.__proper2d?.editor;
        if (!ed) return;
        ed.view.scale = 5;
        ed.view.cx = 0;
        ed.view.cy = 0;
        ed.drawing.transact('x', (tx) => {
            for (const [x, y] of [[-40, 0], [0, 10], [40, 25]]) tx.addEntity({ type: 'circle', c: tx.addPoint(x ?? 0, y ?? 0), r: 6 });
        });
        ed.setSelection([...ed.drawing.entityIds()]);
    });
}

test('Modify > Align > Top by mouse; submenus follow the mouse and fit the window', async ({ page }) => {
    await boot(page);
    await page.locator('.menu-title', { hasText: 'Modify' }).click();
    const menu = page.getByRole('menu', { name: 'Modify' });
    await menu.getByRole('menuitem', { name: /^Transform/ }).hover();
    await expect(page.getByRole('menu', { name: 'Transform' })).toBeVisible();
    await page.screenshot({ path: SHOTS + 'menus22-transform.png' });
    await menu.getByRole('menuitem', { name: /^Edit line/ }).hover();
    await expect(page.getByRole('menu', { name: 'Transform' })).toHaveCount(0);
    await expect(page.getByRole('menu', { name: 'Edit line' })).toBeVisible();
    await expect(page.getByRole('menuitem', { name: /^Explode/ })).toContainText('M P X');
    await page.screenshot({ path: SHOTS + 'menus22-line.png' });
    const low = await page.getByRole('menu', { name: 'Edit line' }).boundingBox();
    expect((low?.y ?? 0) + (low?.height ?? 0)).toBeLessThanOrEqual(900);
    await menu.getByRole('menuitem', { name: /^Boolean/ }).hover();
    await expect(page.locator('.menu-items.sub')).toHaveCount(0);
    await menu.getByRole('menuitem', { name: /^Align/ }).click();
    await page.getByRole('menu', { name: 'Align' }).getByRole('menuitem', { name: /^Top/ }).click();
    await expect(page.locator('.menu-items')).toHaveCount(0);
    await expect.poll(() => page.evaluate(() => {
        const d = window.__proper2d?.editor.drawing;
        return [...(d?.entities() ?? [])].map((e) => (e.type === 'circle' ? d?.point(e.c)?.y : null));
    })).toEqual([25, 25, 25]);
});

test('group buttons in the transform bar', async ({ page }) => {
    await boot(page);
    const groups = (): Promise<(boolean | undefined)[]> => page.evaluate(() => (window.__proper2d?.editor.drawing.groups() ?? []).map((g) => !!g.closed));
    await expect(page.getByTestId('xf-ungroup')).toBeDisabled();
    await page.getByTestId('xf-group').click();
    expect(await groups()).toEqual([false]);
    await page.getByTestId('xf-closegroup').click();
    expect(await groups()).toEqual([true]);
    await expect(page.getByTestId('xf-leavegroup')).toBeDisabled();
    await page.locator('.xfbar').screenshot({ path: SHOTS + 'menus22-bar.png' });
    expect(await page.locator('.xfbar').evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true);
    await page.getByTestId('xf-ungroup').click();
    expect(await groups()).toEqual([]);
});
