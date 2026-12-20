// File tabs (Phase 17): the tab bar above the drawing, + for a new drawing, a click to switch, a
// dot for unsaved changes, the x asks about them; each tab keeps its drawing and undo.

import { expect, test } from '@playwright/test';
import { TEST_URL } from '../../playwright.config';
import { submit } from './helpers';

test.use({ viewport: { width: 1400, height: 900 } });

test('file tabs: new, switch, unsaved dot, close asks, own undo', async ({ page }) => {
    const errors: string[] = [];
    page.on('pageerror', (e) => errors.push(e.message));
    await page.goto(TEST_URL);
    await expect(page.locator('body')).toHaveAttribute('data-ready', '1', { timeout: 15000 });
    const bar = page.getByRole('tablist', { name: 'Open files' });
    const tabs = bar.getByRole('tab');
    await expect(tabs).toHaveText(['untitled.p2d']);
    // The tab bar sits right above the canvas
    const tb = await bar.boundingBox(), cv = await page.getByTestId('canvas').boundingBox();
    if (!tb || !cv) throw new Error('no boxes');
    expect(Math.abs(tb.y + tb.height - cv.y)).toBeLessThanOrEqual(2);
    await submit(page, 'li', '0,0', '50,0', '50,30');
    await page.keyboard.press('Escape');
    await expect(tabs.first()).toHaveClass(/dirty/);
    await expect(tabs.first()).toHaveText('*untitled.p2d'); // A star, and the X stays an X (0.5.1)
    await expect(tabs.first().locator('.file-tab-x svg')).toHaveCount(1);
    await bar.getByRole('button', { name: 'New drawing' }).click();
    await expect(tabs).toHaveCount(2);
    await expect(tabs.nth(1)).toHaveAttribute('aria-selected', 'true');
    await expect(tabs.nth(1).locator('.file-tab-name')).toHaveText('untitled-2.p2d');
    // Ctrl+Tab / Ctrl+Shift+Tab go through the tabs (0.5.1)
    await page.getByTestId('canvas').click({ position: { x: 5, y: 5 } });
    await page.keyboard.press('Control+Tab');
    await expect(tabs.first()).toHaveAttribute('aria-selected', 'true');
    await page.keyboard.press('Control+Shift+Tab');
    await expect(tabs.nth(1)).toHaveAttribute('aria-selected', 'true');
    await page.keyboard.press('Control+Shift+Tab');
    await expect(tabs.first()).toHaveAttribute('aria-selected', 'true');
    await page.keyboard.press('Control+Tab');
    await expect(tabs.nth(1)).toHaveAttribute('aria-selected', 'true');
    await submit(page, 'ci', '0,0', '20');
    await page.keyboard.press('Escape');
    const count = (): Promise<number> => page.evaluate(() => window.__proper2d?.editor.drawing.entityCount ?? -1);
    expect(await count()).toBe(1);
    await expect(page).toHaveTitle(/^\*untitled-2\.p2d/);
    await page.screenshot({ path: 'tests/e2e/screenshots/tabs-two.png' });
    // Switch by click: the first drawing with its two lines and its own undo
    await tabs.first().click();
    await expect(page).toHaveTitle(/^\*untitled\.p2d/);
    expect(await count()).toBe(2);
    await page.getByTestId('canvas').click({ position: { x: 5, y: 5 } });
    await page.keyboard.press('Control+z');
    expect(await count()).toBe(1);
    await tabs.nth(1).click();
    expect(await count()).toBe(1);
    // Closing the shown unsaved tab asks; Cancel keeps it, Don't save closes it
    await tabs.nth(1).locator('.file-tab-x').click();
    await expect(page.getByRole('dialog')).toContainText('Save changes to "untitled-2.p2d"?');
    await page.locator('[data-dlg=cancel]').click();
    await expect(tabs).toHaveCount(2);
    await tabs.nth(1).locator('.file-tab-x').click();
    await page.locator('[data-dlg=discard]').click();
    await expect(tabs).toHaveCount(1);
    await expect(page).toHaveTitle(/^\*untitled\.p2d/);
    expect(await count()).toBe(1);
    // Middle click on the last tab: asks, Don't save leaves an empty drawing
    await tabs.first().click({ button: 'middle' });
    await page.locator('[data-dlg=discard]').click();
    await expect(tabs).toHaveText(['untitled.p2d']);
    expect(await count()).toBe(0);
    expect(errors).toEqual([]);
});
