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
    // A monospaced font this computer has (Windows: Courier New; Linux: DejaVu or Liberation Mono),
    // found by its full name as the font list finds it
    const mono = await page.evaluate(async () => {
        for (const n of ['Courier New', 'DejaVu Sans Mono', 'Liberation Mono', 'Noto Sans Mono', 'Menlo']) {
            try {
                await new FontFace('probe', 'local("' + n + '")').load();
                return n;
            } catch { /* Not on this computer */ }
        }
        return null;
    });
    expect(mono).not.toBeNull();
    const name = mono ?? '';
    await page.evaluate((n) => {
        window.__proper2d?.lib.setKnownFonts([{ name: n, path: n, source: 'system' }]);
    }, name);
    await submit(page, 'te');
    await page.locator('button[data-field=font]').click();
    const row = page.locator(`[data-font="${name}"] span.font-name`);
    await expect(row).toBeVisible();
    await expect(row).toHaveCSS('font-family', `"p2d ${name}", sans-serif`);
    // Drawn in the font itself: a monospaced name has another width than in the UI font
    await expect.poll(() => page.evaluate((n) => document.fonts.check('15px "p2d ' + n + '"'), name)).toBe(true);
    const widths = await page.evaluate((n) => {
        const w = (font: string): number => {
            const c = document.createElement('canvas').getContext('2d');
            if (!c) return 0;
            c.font = font;
            return c.measureText(n).width;
        };
        return { own: w('15px "p2d ' + n + '"'), ui: w('15px sans-serif') };
    }, name);
    expect(Math.abs(widths.own - widths.ui)).toBeGreaterThan(5);
    await page.locator(`[data-font="${name}"]`).scrollIntoViewIfNeeded();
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
