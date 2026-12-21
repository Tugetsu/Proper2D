// Smart texts (owner 2026-12-21): the list after "=" and the Insert smart text list of the text
// dialog, the drawing shows the value, the author from the preferences.

import { expect, test } from '@playwright/test';
import { TEST_URL } from '../../playwright.config';
import { submit } from './helpers';

test.use({ viewport: { width: 1400, height: 900 } });
const SHOTS = 'tests/e2e/screenshots/';

test('text dialog: "=" lists the smart texts, Insert puts one at the cursor, the drawing shows values', async ({ page }) => {
    const errors: string[] = [];
    page.on('pageerror', (e) => errors.push(e.message));
    await page.goto(TEST_URL);
    await expect(page.locator('body')).toHaveAttribute('data-ready', '1', { timeout: 15000 });
    await page.evaluate(() => {
        const ed = window.__proper2d?.editor;
        ed?.setParam('L', '120');
        ed?.setPrefs({ ...ed.prefs, author: 'A. Maker' });
    });
    await submit(page, 'te');
    const box = page.locator('textarea[data-field=text]');
    const list = page.getByTestId('suggest');
    await box.pressSequentially('R=5 ');
    await expect(list).toHaveCount(0); // Plain text
    await box.pressSequentially('File =');
    await expect(list.locator('[data-suggest="=.filename"]')).toContainText('untitled.p2d');
    await page.screenshot({ path: SHOTS + 'smart-list.png' });
    await box.pressSequentially('.fi');
    await expect(list.locator('[data-suggest]')).toHaveCount(2);
    await page.keyboard.press('ArrowDown');
    await page.keyboard.press('Enter');
    await expect(box).toHaveValue('R=5 File =.filename');
    await expect(list).toHaveCount(0);
    // Enter with nothing chosen is a new line
    await box.pressSequentially('=');
    await expect(list).toBeVisible();
    await page.keyboard.press('Backspace');
    await page.keyboard.press('Enter');
    await expect(box).toHaveValue('R=5 File =.filename\n');
    // The Insert list
    await page.locator('[data-smart-insert]').click();
    await expect(page.locator('[data-smart-item="=.author"]')).toContainText('Author: A. Maker');
    await page.screenshot({ path: SHOTS + 'smart-insert.png' });
    await page.locator('[data-smart-item="=.param(L)"]').click();
    await expect(box).toHaveValue('R=5 File =.filename\n=.param(L)');
    await expect(box).toBeFocused();
    await expect(page.locator('[data-dlg-note]')).toHaveText(/^Shows: R=5 File untitled\.p2d\s120$/);
    await page.keyboard.press('Control+Enter');
    await submit(page, '0,0');
    await page.keyboard.press('Escape');
    // Edited again: Insert does not replace the text, which is selected when the dialog opens
    await page.evaluate(() => { const ed = window.__proper2d?.editor; ed?.selectAll(); ed?.zoomExtents(); ed?.runCommand('mt'); });
    await page.locator('[data-smart-insert]').click();
    await page.locator('[data-smart-item="=.scale"]').click();
    await expect(box).toHaveValue('R=5 File =.filename\n=.param(L)=.scale');
    await page.locator('[data-dlg=ok]').click();
    expect(await page.evaluate(() => [...(window.__proper2d?.editor.drawing.entities() ?? [])].map((e) => (e.type === 'text' ? e.text : ''))))
        .toEqual(['R=5 File =.filename\n=.param(L)=.scale']);
    // Also in Properties
    await expect(page.locator('input[data-prop=text]')).toHaveAttribute('data-smart', '');
    await page.screenshot({ path: SHOTS + 'smart-drawn.png' });
    expect(errors).toEqual([]);
});

test('the author is written in the preferences', async ({ page }) => {
    await page.goto(TEST_URL);
    await expect(page.locator('body')).toHaveAttribute('data-ready', '1', { timeout: 15000 });
    await page.evaluate(() => { window.__proper2d?.editor.runCommand('prefs'); });
    const f = page.locator('[data-pref=author]');
    await f.fill('A. Maker');
    await page.screenshot({ path: SHOTS + 'smart-author.png' });
    await page.getByRole('dialog', { name: 'Preferences' }).getByRole('button', { name: 'OK' }).click();
    expect(await page.evaluate(() => window.__proper2d?.editor.prefs.author)).toBe('A. Maker');
});
