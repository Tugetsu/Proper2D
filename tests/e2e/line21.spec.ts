// Line tool notes of the owner (2026-12-21) in the real UI: boxes and guide of an arc, Backspace
// on the canvas and in a value box, bisector snap.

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
        ed.view.cx = 30;
        ed.view.cy = 20;
        ed.changed();
    });
}
async function at(page: Page, x: number, y: number, click = false): Promise<void> {
    const p = await page.evaluate(([wx, wy]) => {
        const ed = window.__proper2d?.editor, r = document.querySelector('canvas')?.getBoundingClientRect();
        const s = ed?.toReal(ed.view.toScreen({ x: wx ?? 0, y: wy ?? 0 }));
        return { x: (r?.x ?? 0) + (s?.x ?? 0), y: (r?.y ?? 0) + (s?.y ?? 0) };
    }, [x, y]);
    await page.mouse.move(p.x, p.y);
    if (click) await page.mouse.click(p.x, p.y);
}
const segs = (page: Page): Promise<string[]> => page.evaluate(() => [...(window.__proper2d?.editor.drawing.entities() ?? [])]
    .map((e) => (e.type === 'polyline' ? e.segs.map((g) => g.k).join(' ') : e.type)));

test('tangent arc: boxes and angle at the center; Backspace takes segments back', async ({ page }) => {
    await boot(page);
    await page.keyboard.type('dl');
    await expect(page.getByTestId('tool-card')).toContainText('Next segment');
    await at(page, 0, 0, true);
    await at(page, 0, 30, true);
    await page.locator('[data-opt="mode"][data-choice=tangent]').click();
    await at(page, 30, 48);
    await expect(page.locator('input[data-draw-input]')).toHaveCount(3);
    await page.screenshot({ path: SHOTS + 'line21-tangent-arc.png' });
    // More than half a turn
    await at(page, 40, 10);
    await page.screenshot({ path: SHOTS + 'line21-tangent-long.png' });
    const place = async (): Promise<number[]> => {
        const b = await page.locator('label.draw-input').first().boundingBox();
        return [Math.round(b?.x ?? 0), Math.round(b?.y ?? 0)];
    };
    const before = await place();
    await page.keyboard.press('Tab');
    await page.keyboard.type('20');
    expect(await place()).toEqual(before); // The boxes stay while a value is typed
    await page.keyboard.press('Tab');
    await page.keyboard.press('Tab');
    await page.keyboard.type('90');
    await page.screenshot({ path: SHOTS + 'line21-tangent-typed.png' });
    await page.keyboard.press('Enter');
    const base = (): Promise<{ x: number; y: number } | null | undefined> => page.evaluate(() => {
        const p = window.__proper2d?.editor.tool?.base();
        return p ? { x: Math.round(p.x * 1e6) / 1e6, y: Math.round(p.y * 1e6) / 1e6 } : p;
    });
    expect(await base()).toEqual({ x: 20, y: 50 });
    // The box has the focus, with nothing typed yet: Backspace takes the arc back
    await expect(page.locator('input[data-draw-input]').first()).toBeFocused();
    await page.keyboard.press('Backspace');
    expect(await base()).toEqual({ x: 0, y: 30 });
    // Typed text is edited as usual
    await page.locator('input[data-draw-input]').first().focus();
    await page.keyboard.type('25');
    await page.keyboard.press('Backspace');
    await expect(page.locator('input[data-draw-input]').first()).toHaveValue('2');
    expect(await base()).toEqual({ x: 0, y: 30 });
    await page.keyboard.press('Escape');
    await page.evaluate(() => { (document.activeElement as HTMLElement | null)?.blur(); });
    await page.keyboard.press('Backspace');
    expect(await base()).toEqual({ x: 0, y: 0 });
    await page.locator('[data-opt="mode"][data-choice=line]').click();
});

test('arc by radius: the angle at the center', async ({ page }) => {
    await boot(page);
    await page.keyboard.type('dl');
    await at(page, 0, 0, true);
    await page.locator('[data-opt="mode"][data-choice=radius]').click();
    await page.evaluate(() => window.__proper2d?.editor.setToolOption('radius', '30'));
    await at(page, 40, 10);
    await expect(page.locator('input[data-draw-input]')).toHaveCount(1);
    await page.screenshot({ path: SHOTS + 'line21-radius.png' });
    await page.locator('[data-opt="mode"][data-choice=line]').click();
});

test('a line from a corner snaps to the bisector', async ({ page }) => {
    await boot(page);
    await page.keyboard.type('dl');
    await at(page, 50, 10, true);
    await at(page, 0, 0, true);
    await at(page, 10, 50, true);
    await page.keyboard.press('Enter');
    await at(page, 0, 0, true);
    await at(page, 28.5, 27.5);
    await expect(page.locator('body')).toContainText('Snap: bisector');
    await page.screenshot({ path: SHOTS + 'line21-bisector.png' });
    await at(page, 28.5, 27.5, true);
    await page.keyboard.press('Enter');
    expect(await segs(page)).toEqual(['line line', 'line']);
    expect(await page.evaluate(() => window.__proper2d?.editor.drawing.constraints().filter((c) => c.type === 'bis').length)).toBe(1);
});
