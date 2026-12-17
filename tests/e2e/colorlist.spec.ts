// The color list in Properties (owner 2026-12-17, as in QCAD): by layer, named colors, Others.

import { expect, test, type Page } from '@playwright/test';
import { TEST_URL } from '../../playwright.config';

const colors = (page: Page): Promise<(string | number)[]> => page.evaluate(() =>
    [...(window.__proper2d?.editor.drawing.entities() ?? [])].map((e) => e.color));

// How many canvas pixels are orange (a thin line is blended with the background).
const orange = (page: Page): Promise<number> => page.evaluate(() => {
    const c = document.querySelector<HTMLCanvasElement>('[data-testid=canvas]');
    const el = c instanceof HTMLCanvasElement ? c : document.querySelector('canvas');
    const d = el?.getContext('2d')?.getImageData(0, 0, el.width, el.height).data ?? new Uint8ClampedArray();
    let n = 0;
    for (let i = 0; i < d.length; i += 4) {
        const r = d[i] ?? 0, g = d[i + 1] ?? 0, b = d[i + 2] ?? 0;
        if (r > 100 && b < 30 && Math.abs(g / r - 0.5) < 0.08) n++;
    }
    return n;
});

test('an object gets its own color from the list; Others takes any color; one undo step each', async ({ page }) => {
    const errors: string[] = [];
    page.on('pageerror', (e) => errors.push(e.message));
    await page.goto(TEST_URL);
    await expect(page.locator('body')).toHaveAttribute('data-solver', 'ready');
    await page.evaluate(() => {
        const ed = window.__proper2d?.editor;
        if (!ed) return;
        const ids = ed.drawing.transact('lines', (tx) => [0, 15].map((y) =>
            tx.addEntity({ type: 'line', p1: tx.addPoint(-30, y), p2: tx.addPoint(30, y) })));
        ed.setSelection(ids);
        ed.changed();
    });
    const button = page.locator('button[data-prop=color]');
    await expect(button).toHaveText(/By layer/);
    expect(await orange(page)).toBe(0);
    await button.click();
    await page.screenshot({ path: 'tests/e2e/screenshots/colorlist-open.png' });
    await expect(page.locator('.list-rows [role=option]')).toHaveCount(19);
    await page.locator('[data-color="#ff7f00"]').click();
    expect(await colors(page)).toEqual(['#ff7f00', '#ff7f00']);
    await expect(button).toHaveText(/Orange/);
    await page.evaluate(() => { const ed = window.__proper2d?.editor; ed?.setSelection([...ed.drawing.entities()].slice(0, 1).map((e) => e.id)); ed?.changed(); });
    await expect.poll(() => orange(page)).toBeGreaterThan(50);

    // Keys: type the start of a name, Enter
    await button.focus();
    await page.keyboard.press('Enter');
    await page.keyboard.type('dark b');
    await page.keyboard.press('Enter');
    expect(await colors(page)).toEqual(['#00007f', '#ff7f00']);
    await page.evaluate(() => { const ed = window.__proper2d?.editor; ed?.setSelection([...ed.drawing.entities()].map((e) => e.id)); ed?.changed(); });
    await expect(button).toHaveText(/varies/);

    // Others: the color picker of the browser (its window cannot be driven: the value is set)
    await page.locator('.color-select input[type=color]').fill('#123456');
    expect(await colors(page)).toEqual(['#123456', '#123456']);
    await expect(button).toHaveText(/#123456/);
    await page.evaluate(() => { window.__proper2d?.editor.drawing.undo(); });
    expect(await colors(page)).toEqual(['#00007f', '#ff7f00']);
    await button.click();
    await page.locator('[data-color=bylayer]').click();
    expect(await colors(page)).toEqual(['bylayer', 'bylayer']);
    expect(errors).toEqual([]);
});

test('Others opens the color picker', async ({ page }) => {
    await page.goto(TEST_URL);
    await expect(page.locator('body')).toHaveAttribute('data-solver', 'ready');
    await page.evaluate(() => {
        const ed = window.__proper2d?.editor;
        const id = ed?.drawing.transact('line', (tx) => tx.addEntity({ type: 'line', p1: tx.addPoint(0, 0), p2: tx.addPoint(9, 0) }));
        if (id !== undefined) ed?.setSelection([id]);
        ed?.changed();
    });
    await expect(page.locator('button[data-prop=color]')).toBeVisible();
    await page.evaluate(() => {
        document.querySelector('.color-select input[type=color]')?.addEventListener('click', () => { document.body.dataset['picker'] = '1'; });
    });
    await page.locator('button[data-prop=color]').click();
    await page.locator('[data-color=others]').click();
    await expect(page.locator('body')).toHaveAttribute('data-picker', '1');
});
