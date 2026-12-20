// Owner notes on 0.5.0 (2026-12-20): font names of the computer's fonts are written in those
// fonts; the right-click menu has no File, Edit or Help.

import { expect, test } from '@playwright/test';
import { TEST_URL } from '../../playwright.config';
import { submit } from './helpers';

test.use({ viewport: { width: 1400, height: 900 } });

test('the font list writes the computer\'s fonts in themselves', async ({ page }) => {
    const errors: string[] = [];
    page.on('pageerror', (e) => errors.push(e.message));
    await page.goto(TEST_URL);
    await expect(page.locator('body')).toHaveAttribute('data-ready', '1', { timeout: 15000 });
    // Fonts every Windows has (the browser finds them by their full names)
    await page.evaluate(() => {
        window.__proper2d?.lib.setKnownFonts([
            { name: 'Arial Bold', path: 'Arial-BoldMT', source: 'system' },
            { name: 'Courier New', path: 'CourierNewPSMT', source: 'system' },
            { name: 'Times New Roman Italic', path: 'TimesNewRomanPS-ItalicMT', source: 'system' },
        ]);
    });
    await submit(page, 'te');
    await page.locator('button[data-field=font]').click();
    const row = (n: string) => page.locator(`[data-font="${n}"] span.font-name`);
    await expect(row('Courier New')).toBeVisible();
    for (const n of ['Arial Bold', 'Courier New', 'Times New Roman Italic']) {
        await expect(row(n)).toHaveCSS('font-family', `"p2d ${n}", sans-serif`);
    }
    // Drawn in the font itself: the monospaced and the bold names have other widths than in the UI font
    await page.evaluate(() => document.fonts.ready);
    await expect.poll(() => page.evaluate(() => document.fonts.check('15px "p2d Courier New"'))).toBe(true);
    const widths = await page.evaluate(() => {
        const w = (font: string): number => {
            const c = document.createElement('canvas').getContext('2d');
            if (!c) return 0;
            c.font = font;
            return c.measureText('Courier New').width;
        };
        return { own: w('15px "p2d Courier New"'), ui: w('15px sans-serif') };
    });
    expect(Math.abs(widths.own - widths.ui)).toBeGreaterThan(5);
    await page.screenshot({ path: 'tests/e2e/screenshots/owner051-fonts.png' });
    expect(errors).toEqual([]);
});

test('the right-click menu has no File, Edit or Help', async ({ page }) => {
    await page.goto(TEST_URL);
    await expect(page.locator('body')).toHaveAttribute('data-ready', '1', { timeout: 15000 });
    await page.getByTestId('canvas').click({ button: 'right', position: { x: 400, y: 300 } });
    const menu = page.getByRole('menu', { name: 'Context menu' });
    await expect(menu).toBeVisible();
    const labels = await menu.locator('.ctx-label').allTextContents();
    expect(labels).toContain('Draw');
    expect(labels).toContain('Modify');
    for (const gone of ['File', 'Edit', 'Help']) expect(labels).not.toContain(gone);
    await page.screenshot({ path: 'tests/e2e/screenshots/owner051-context.png' });
});
