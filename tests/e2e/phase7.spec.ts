// Phase 7 in the real UI: ellipse and spline tools from the palette, the Bezier pen with a
// drag, text with outline and single-line fonts from the options bar, text to curves,
// and the bundled fonts in the production build.

import { expect, test, type Page } from '@playwright/test';
import { PROD_URL, TEST_URL } from '../../playwright.config';
import { submit } from './helpers';

const SHOTS = 'tests/e2e/screenshots/';
test.use({ viewport: { width: 1400, height: 900 } });

async function boot(page: Page, url = TEST_URL): Promise<string[]> {
    const errors: string[] = [];
    page.on('pageerror', (e) => errors.push(e.message));
    page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
    await page.goto(url);
    await expect(page.locator('body')).toHaveAttribute('data-ready', '1', { timeout: 15000 });
    await expect(page.locator('body')).toHaveAttribute('data-solver', 'ready');
    await page.evaluate(() => {
        const ed = window.__proper2d?.editor;
        if (!ed) return;
        ed.view.scale = 5;
        ed.view.cx = 60;
        ed.view.cy = 30;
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

async function drag(page: Page, a: [number, number], b: [number, number]): Promise<void> {
    const pa = await at(page, a[0], a[1]), pb = await at(page, b[0], b[1]);
    await page.mouse.move(pa.x, pa.y);
    await page.mouse.down();
    await page.mouse.move((pa.x + pb.x) / 2, (pa.y + pb.y) / 2);
    await page.mouse.move(pb.x, pb.y);
    await page.mouse.up();
}

async function cmd(page: Page, ...lines: string[]): Promise<void> {
    await submit(page, ...lines);
}

const types = (page: Page): Promise<string[]> => page.evaluate(() =>
    [...(window.__proper2d?.editor.drawing.entities() ?? [])].map((e) => e.type));

async function category(page: Page, cat: string): Promise<void> {
    const b = page.locator('[data-cat=' + cat + ']');
    if (!(await b.getAttribute('class'))?.includes('open')) await b.click();
}

async function tool(page: Page, cat: string, id: string): Promise<void> {
    await category(page, cat);
    await page.locator('.pal-sub [data-tool="' + id + '"]').click();
}

// Bundled fonts are loaded in the background; the font choice lists them when ready.
async function fontsReady(page: Page): Promise<void> {
    await page.locator('button[data-field=font]').click();
    await expect(page.locator('[data-font="Hershey Roman Simplex"] svg')).toHaveCount(1, { timeout: 15000 });
    await expect(page.locator('[data-font="Liberation Sans"] svg')).toHaveCount(1);
}

test('curves: ellipse, fit point spline and Bezier pen from the palette; screenshot', async ({ page }) => {
    const errors = await boot(page);
    await cmd(page, 'sf');
    await tool(page, 'ellipse', 'ep');
    await cmd(page, '20,30', '40,30', '0.5');
    await page.keyboard.press('Escape');
    await tool(page, 'spline', 'sl');
    await cmd(page, '0,0', '15,10', '30,0', '45,10', '');
    await page.keyboard.press('Escape');
    await tool(page, 'spline', 'bp');
    await click(page, 60, 0); // Corner node
    await drag(page, [80, 10], [90, 10]); // Smooth node with handles
    await click(page, 100, 0);
    await page.keyboard.press('Enter');
    await page.keyboard.press('Escape');
    const t = await types(page);
    expect(t).toEqual(['ellipse', 'spline', 'polyline']);
    const pen = await page.evaluate(() => {
        const d = window.__proper2d?.editor.drawing;
        const p = [...(d?.entities() ?? [])].find((e) => e.type === 'polyline');
        return p?.type === 'polyline' ? p.segs.map((g) => g.k) : [];
    });
    expect(pen).toEqual(['cubic', 'cubic']);
    await page.evaluate(() => {
        const ed = window.__proper2d?.editor;
        if (!ed) return;
        ed.setSelection([...ed.drawing.entities()].map((e) => e.id));
        ed.changed();
    });
    await page.screenshot({ path: SHOTS + 'phase7-curves.png' });
    expect(errors).toEqual([]);
});

test('text: TE with outline and single-line fonts, MT, text to curves; screenshot', async ({ page }) => {
    const errors = await boot(page);
    await cmd(page, 'sf');
    await category(page, 'text'); // Starts the tool: its dialog opens
    await fontsReady(page);
    await page.screenshot({ path: SHOTS + 'phase16-font-list.png' });
    await page.keyboard.press('Escape'); // Closes the list only
    await page.locator('[data-field=text]').fill('Proper2D\noutline text');
    await page.locator('[data-field=height]').fill('8');
    await page.locator('[data-dlg=ok]').click();
    await click(page, 0, 40);
    await tool(page, 'text', 'te');
    await page.locator('button[data-field=font]').click();
    await page.locator('[data-font="Hershey Roman Simplex"]').click();
    await page.locator('[data-field=text]').fill('Single-line strokes');
    await page.locator('[data-dlg=ok]').click();
    await click(page, 0, 10);
    await page.keyboard.press('Escape');
    const texts = await page.evaluate(() => [...(window.__proper2d?.editor.drawing.entities() ?? [])]
        .map((e) => (e.type === 'text' ? [e.text, e.font, e.height] : null)));
    expect(texts).toEqual([['Proper2D\noutline text', 'Liberation Sans', 8], ['Single-line strokes', 'Hershey Roman Simplex', 8]]);
    await page.screenshot({ path: SHOTS + 'phase7-text.png' });
    // MT: pick the second text and change it.
    await tool(page, 'text', 'mt');
    await click(page, 20, 13);
    await page.locator('[data-field=text]').fill('Edited text');
    await page.locator('[data-dlg=ok]').click();
    expect(await page.evaluate(() => {
        const e = [...(window.__proper2d?.editor.drawing.entities() ?? [])][1];
        return e?.type === 'text' ? e.text : null;
    })).toBe('Edited text');
    // Text to curves: select the first text, XP.
    await page.keyboard.press('Escape');
    await click(page, 10, 44);
    await cmd(page, 'xp');
    const t = await types(page);
    expect(t.filter((x) => x === 'polyline').length).toBeGreaterThan(10);
    expect(t.filter((x) => x === 'text')).toHaveLength(1);
    await page.screenshot({ path: SHOTS + 'phase7-text-to-curves.png' });
    expect(errors).toEqual([]);
});

test('production build: bundled fonts load', async ({ page }) => {
    const failed: string[] = [];
    page.on('response', (r) => { if (r.status() >= 400) failed.push(r.url()); });
    await page.goto(PROD_URL);
    await expect(page.locator('body')).toHaveAttribute('data-ready', '1', { timeout: 15000 });
    await page.keyboard.type('dtt'); // The production build has no test hook
    await fontsReady(page);
    await expect(page.locator('[data-font]')).toHaveCount(17);
    expect(failed).toEqual([]);
});
