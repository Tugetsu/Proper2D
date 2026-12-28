// Phase 14 in the real UI: the key tree panel on the canvas (letters go down, Backspace
// up, Esc closes, click works), menus show the key paths, and the tool palette uses the
// same groups and letters.

import { expect, test, type Page } from '@playwright/test';
import { TEST_URL } from '../../playwright.config';

const SHOTS = 'tests/e2e/screenshots/';
test.use({ viewport: { width: 1400, height: 900 } });

async function boot(page: Page): Promise<string[]> {
    const errors: string[] = [];
    page.on('pageerror', (e) => errors.push(e.message));
    page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
    await page.goto(TEST_URL);
    await expect(page.locator('body')).toHaveAttribute('data-ready', '1', { timeout: 15000 });
    await expect(page.locator('body')).toHaveAttribute('data-solver', 'ready');
    return errors;
}

const toolId = (page: Page): Promise<string | undefined> => page.evaluate(() => window.__proper2d?.editor.tool?.id);

test('key tree on the canvas: M opens Modify, T Transform, R starts rotate; Backspace and Esc', async ({ page }) => {
    const errors = await boot(page);
    await page.getByTestId('canvas').click({ position: { x: 400, y: 300 } });
    await page.keyboard.press('Escape');
    const panel = page.getByTestId('key-panel');
    await page.keyboard.press('m');
    await expect(panel).toBeVisible();
    await expect(panel.locator('.key-panel-title')).toContainText('Modify');
    await expect(panel.locator('[data-key=T]')).toContainText('Transform');
    await page.screenshot({ path: SHOTS + 'phase14-key-panel-modify.png' });
    await page.keyboard.press('t');
    await expect(panel.locator('.key-panel-title')).toContainText('Modify > Transform');
    await expect(panel.locator('[data-key=R]')).toContainText('Rotate');
    await page.screenshot({ path: SHOTS + 'phase14-key-panel-transform.png' });
    await page.keyboard.press('Backspace');
    await expect(panel.locator('.key-panel-title')).toHaveText(/^Modify/);
    await expect(panel).toHaveAttribute('data-path', 'M');
    await page.keyboard.press('Escape');
    await expect(panel).toHaveCount(0);
    // Shift does not matter; the leaf starts the tool and closes the panel.
    await page.evaluate(() => {
        const ed = window.__proper2d?.editor;
        if (!ed) return;
        ed.drawing.transact('Line', (tx) => {
            const a = tx.addPoint(0, 0), b = tx.addPoint(30, 0);
            tx.addEntity({ type: 'line', layer: ed.drawing.settings.currentLayer, p1: a, p2: b });
        });
        ed.setSelection([...ed.drawing.entityIds()]);
    });
    await page.keyboard.press('Shift+M');
    await page.keyboard.press('t');
    await page.keyboard.press('r');
    await expect(panel).toHaveCount(0);
    await expect.poll(() => toolId(page)).toBe('ro');
    await page.keyboard.press('Escape');
    await page.keyboard.press('Escape');
    // Clicking entries works too: D, then Line.
    await page.keyboard.press('d');
    await panel.locator('[data-key=L]').click();
    await expect.poll(() => toolId(page)).toBe('py');
    expect(errors).toEqual([]);
});

test('Help > Key tree opens the top level; menus show key paths; palette shows the same letters', async ({ page }) => {
    const errors = await boot(page);
    await page.locator('.menu-title', { hasText: 'Help' }).click();
    await page.getByRole('menuitem', { name: /^Key tree/ }).click();
    const panel = page.getByTestId('key-panel');
    await expect(panel.locator('.key-panel-title')).toHaveText('Key tree');
    await expect(panel.locator('.key-hint')).toHaveCount(13);
    await page.keyboard.press('Escape');
    await page.locator('.menu-title', { hasText: 'Modify' }).click();
    await page.getByRole('menuitem', { name: /^Transform/ }).hover();
    await expect(page.getByRole('menuitem', { name: /^Rotate/ }).first()).toContainText('M T R');
    await expect(page.getByRole('menuitem', { name: /^Offset/ }).first()).toContainText('M O');
    await page.keyboard.press('Escape');
    await page.locator('[data-cat=modify]').click();
    const sub = page.locator('.pal-sub');
    await expect(sub.locator('.pal-sec-title').first()).toContainText('Transform');
    await expect(sub.locator('[data-tool=ro]')).toHaveAttribute('data-keys', 'M T R');
    await expect(sub.locator('[data-tool=ro] .pal-key')).toHaveText('R');
    await expect(sub.locator('[data-tool=ro]')).toHaveAttribute('title', /\(M T R\)/);
    await page.screenshot({ path: SHOTS + 'phase14-palette-modify.png' });
    // One symbol per part of Modify (Phase 16); nothing scrolls sideways.
    await expect(sub.locator('[data-tool=er]')).toBeInViewport();
    await expect(sub.locator('[data-group="M T"]')).toHaveClass(/open/);
    await sub.locator('[data-group="M A"]').click();
    await expect(sub.locator('[data-tool=align-left]')).toBeVisible();
    await expect(sub.locator('[data-tool=ro]')).toHaveCount(0);
    await page.screenshot({ path: SHOTS + 'phase16-palette-align.png' });
    expect(await page.locator('.dock').evaluateAll((ds) => ds.every((d) => d.scrollWidth <= d.clientWidth))).toBe(true);
    await page.locator('[data-cat=circle]').click();
    await expect(sub.locator('.pal-sec-title').filter({ hasText: 'Tangent' })).toContainText('D C T');
    await expect(sub.locator('[data-tool=ct3]')).toHaveAttribute('data-keys', 'D C T 3');
    expect(errors).toEqual([]);
});

test('M T R: rotate options dialog; typing the angle moves the preview live; OK rotates; screenshot', async ({ page }) => {
    const errors = await boot(page);
    await page.evaluate(() => {
        const ed = window.__proper2d?.editor;
        if (!ed) return;
        ed.view.scale = 4;
        ed.view.cx = 20;
        ed.view.cy = 10;
        ed.drawing.transact('Shape', (tx) => {
            const l = ed.drawing.settings.currentLayer;
            const a = tx.addPoint(0, 0), b = tx.addPoint(40, 0), c = tx.addPoint(40, 20);
            tx.addEntity({ type: 'line', layer: l, p1: a, p2: b });
            tx.addEntity({ type: 'line', layer: l, p1: b, p2: c });
        });
        ed.setSelection([...ed.drawing.entityIds()]);
        ed.changed();
    });
    await page.getByTestId('canvas').click({ position: { x: 20, y: 20 }, modifiers: ['Shift'] }); // Focus, keep selection
    await page.keyboard.press('m');
    await page.keyboard.press('t');
    await page.keyboard.press('r');
    const dlg = page.getByTestId('tool-dialog');
    await expect(dlg).toBeVisible();
    await expect(dlg.locator('[data-picture=rotate]')).toBeVisible();
    await expect(dlg.locator('[data-dopt=cx]')).toHaveValue('20'); // Selection center
    const previewEnd = (): Promise<number[]> => page.evaluate(() => {
        const s = window.__proper2d?.editor.tool?.preview()[0];
        return s?.k === 'seg' ? [Math.round(s.b.x * 1000) / 1000, Math.round(s.b.y * 1000) / 1000] : [];
    });
    await dlg.locator('[data-dopt=a]').fill('90');
    await expect.poll(previewEnd).toEqual([30, 30]);
    await dlg.locator('[data-dopt=a]').fill('180'); // Live, without OK
    await expect.poll(previewEnd).toEqual([0, 20]);
    await dlg.locator('[data-dopt=copy] input[value=keep]').check();
    await expect(dlg.locator('[data-dopt=n]')).toHaveValue('1'); // Keep original = one copy
    await page.screenshot({ path: SHOTS + 'phase14-rotate-dialog.png' });
    await dlg.locator('[data-td=ok]').click();
    await expect(dlg).toHaveCount(0);
    await expect.poll(() => page.evaluate(() => [...(window.__proper2d?.editor.drawing.entities() ?? [])].length)).toBe(4);
    // Esc in a field cancels the tool; nothing changes.
    await page.getByTestId('canvas').click({ position: { x: 20, y: 20 }, modifiers: ['Shift'] });
    await page.keyboard.press('m');
    await page.keyboard.press('t');
    await page.keyboard.press('s');
    await expect(dlg.locator('[data-picture=scale]')).toBeVisible();
    await dlg.locator('[data-dopt=f]').fill('0');
    await expect(dlg.locator('[data-dopt=f]')).toHaveClass(/bad/);
    await dlg.locator('[data-dopt=f]').press('Escape');
    await expect(dlg).toHaveCount(0);
    expect(await page.evaluate(() => window.__proper2d?.editor.tool)).toBeNull();
    expect(errors).toEqual([]);
});
