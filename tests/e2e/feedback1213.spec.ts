// Owner feedback 2026-12-13 in the real UI: snapping while dragging (Ctrl off), "Measure
// only" in the value box, smart dimension D from the canvas keys, rotating a constrained
// polygon, dashes when zoomed out.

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
    await page.evaluate(() => {
        const ed = window.__proper2d?.editor;
        if (!ed) return;
        ed.view.scale = 4;
        ed.view.cx = 50;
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

async function cmd(page: Page, ...lines: string[]): Promise<void> {
    const input = page.locator('#cmd-input');
    for (const l of lines) {
        await input.fill(l);
        await input.press('Enter');
    }
}

const lineEnd = (page: Page, i: number): Promise<{ x: number; y: number } | null> => page.evaluate((k) => {
    const ed = window.__proper2d?.editor;
    const e = ed ? [...ed.drawing.entities()][k] : undefined;
    if (!ed || e?.type !== 'line') return null;
    const p = ed.drawing.point(e.p2);
    return p ? { x: p.x, y: p.y } : null;
}, i);

test('dragging a node snaps to an end point (marker shown); with Ctrl it does not; screenshot', async ({ page }) => {
    const errors = await boot(page);
    await cmd(page, 'li', '0,0', '40,0', '', '');
    await cmd(page, 'li', '60,23', '90,23', '', '');
    await click(page, 20, 0); // Select the first line
    const a = await at(page, 40, 0), b = await at(page, 59.3, 22.4);
    await page.mouse.move(a.x, a.y);
    await page.mouse.down();
    await page.mouse.move(b.x, b.y, { steps: 6 });
    await page.screenshot({ path: SHOTS + 'feedback-drag-snap.png' });
    await page.mouse.up();
    expect(await lineEnd(page, 0)).toEqual({ x: 60, y: 23 });
    await page.keyboard.press('Control+z');
    await click(page, 20, 0);
    await page.mouse.move(a.x, a.y);
    await page.keyboard.down('Control');
    await page.mouse.down();
    await page.mouse.move(b.x, b.y, { steps: 6 });
    await page.mouse.up();
    await page.keyboard.up('Control');
    const free = await lineEnd(page, 0);
    expect(free?.x).not.toBe(60);
    expect(free?.x).toBeCloseTo(59.25, 0);
    expect(errors).toEqual([]);
});

test('C D S on the canvas: smart dimension; Measure only in the value box shows (value); screenshot', async ({ page }) => {
    const errors = await boot(page);
    await cmd(page, 'ci', '30,20', '10');
    await page.keyboard.press('Escape');
    await page.keyboard.press('Escape');
    await click(page, 80, 50); // Canvas focus
    await page.keyboard.press('c'); // Key tree (Phase 14): Constrain > Dimension > Smart
    await page.keyboard.press('d');
    await expect(page.getByTestId('key-panel')).toContainText('Smart');
    await page.keyboard.press('s');
    await click(page, 20, 20); // The circle: diameter
    await expect(page.getByTestId('dim-editor')).toBeVisible();
    await page.screenshot({ path: SHOTS + 'feedback-measure-only-box.png' });
    // Ticking applies at once, no Enter (owner feedback 2026-12-13, Phase 11).
    await page.getByTestId('dim-measure').click();
    await expect(page.getByTestId('dim-editor')).toHaveCount(0);
    const c = await page.evaluate(() => window.__proper2d?.editor.drawing.constraints()[0]);
    expect(c).toMatchObject({ type: 'dia', driving: false });
    await expect(page.locator('[data-panel=constraints] .measured')).toHaveText('(20.000)');
    await page.screenshot({ path: SHOTS + 'feedback-measure-only.png' });
    expect(errors).toEqual([]);
});

test('rotating a constrained pentagon with F5 keeps its constraints; dashed lines zoomed out; screenshot', async ({ page }) => {
    const errors = await boot(page);
    await cmd(page, 'pg1', 'n=5', '20,20', '30,20');
    await page.keyboard.press('Escape');
    await click(page, 80, 50);
    await page.evaluate(() => {
        const ed = window.__proper2d?.editor;
        const e = ed ? [...ed.drawing.entities()].find((x) => x.type === 'polyline') : undefined;
        if (ed && e) ed.setSelection([e.id]);
    });
    await page.keyboard.press('F5');
    await expect(page.getByRole('dialog')).toHaveCount(0);
    expect(await page.evaluate(() => window.__proper2d?.editor.drawing.constraints().filter((c) => c.disabled).length)).toBe(0);
    // A dashed line far zoomed out still shows dashes (not solid).
    await cmd(page, 'li', '-2000,-60', '2000,-60', '', '');
    await page.evaluate(() => {
        const ed = window.__proper2d?.editor;
        const l = ed ? [...ed.drawing.entities()].at(-1) : undefined;
        if (!ed || !l) return;
        ed.drawing.transact('lt', (tx) => { tx.updateEntity(l.id, { linetype: 'DASHED' }); });
        ed.view.scale = 0.05;
        ed.view.cx = 0;
        ed.view.cy = 0;
        ed.changed();
    });
    await page.screenshot({ path: SHOTS + 'feedback-rotated-dashes.png' });
    expect(errors).toEqual([]);
});
