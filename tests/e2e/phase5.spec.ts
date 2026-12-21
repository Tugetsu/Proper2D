// Phase 5 in the real UI: polyline tool (modes, Close button), shapes from the palette,
// polyline editing clicks, overlays, property editor rows.

import { expect, test, type Page } from '@playwright/test';
import { TEST_URL } from '../../playwright.config';
import { submit } from './helpers';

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
    await submit(page, ...lines);
}

interface PolyInfo { type: string; closed?: boolean; v?: number; kinds?: string }
const ents = (page: Page): Promise<PolyInfo[]> => page.evaluate(() => {
    const ed = window.__proper2d?.editor;
    if (!ed) return [];
    return [...ed.drawing.entities()].map((e) => (e.type === 'polyline'
        ? { type: e.type, closed: e.closed, v: e.v.length, kinds: e.segs.map((g) => (g.k === 'arc' ? 'a' : 'l')).join('') }
        : { type: e.type }));
});

test('polyline tool: clicks, tangent arc mode, closed at its first point; screenshot', async ({ page }) => {
    const errors = await boot(page);
    await cmd(page, 'sf', 'py');
    await click(page, 0, 0);
    await click(page, 40, 0);
    await page.locator('[data-opt="mode"][data-choice=tangent]').click();
    await click(page, 40, 30);
    await page.locator('[data-opt="mode"][data-choice=line]').click();
    await click(page, 0, 30);
    await page.screenshot({ path: SHOTS + 'phase5-polyline-drawing.png' });
    await expect(page.locator('button[data-opt="close"], button[data-opt="undo"]')).toHaveCount(0); // Owner 2026-12-21
    await click(page, 0, 0);
    const e = await ents(page);
    expect(e).toEqual([{ type: 'polyline', closed: true, v: 4, kinds: 'lall' }]);
    // Tangent arc got its tangent constraint.
    const tan = await page.evaluate(() => window.__proper2d?.editor.drawing.constraints().filter((c) => c.type === 'tan').length);
    expect(tan).toBe(1);
    expect(errors).toEqual([]);
});

test('shape palette: every shape tool makes a closed polyline; screenshot', async ({ page }) => {
    const errors = await boot(page);
    await page.locator('[data-cat=shape]').click();
    const tools = page.locator('.pal-sub [data-tool]');
    await expect(tools).toHaveCount(11);
    await cmd(page, 'sf');
    const place: [string, [number, number][]][] = [
        ['re', [[0, 0], [20, 15]]], ['rs', [[40, 10]]], ['r3', [[60, 0], [80, 5], [75, 15]]],
        ['pg1', [[10, 40], [18, 40]]], ['pg2', [[30, 35], [38, 35]]], ['pg3', [[60, 40], [66, 40]]],
        ['pg4', [[80, 35], [80, 47]]], ['pt', [[100, 40], [100, 48]]],
    ];
    for (const [id, pts] of place) {
        await page.locator('.pal-sub [data-tool="' + id + '"]').click();
        for (const [x, y] of pts) await click(page, x, y);
        await page.keyboard.press('Escape');
    }
    const polys = (await ents(page)).filter((x) => x.type === 'polyline');
    expect(polys).toHaveLength(8);
    expect(polys.every((p) => p.closed)).toBe(true);
    await page.screenshot({ path: SHOTS + 'phase5-shapes.png' });
    expect(errors).toEqual([]);
});

test('polyline editing: insert and delete a node by clicking, overlays, property rows; screenshot', async ({ page }) => {
    const errors = await boot(page);
    await cmd(page, 'py', '0,0', '40,0', '40,30', '0,30', 'c');
    await page.keyboard.press('Escape');
    await cmd(page, 'oa');
    await click(page, 20, 30);
    expect((await ents(page))[0]?.v).toBe(5);
    await page.keyboard.press('Escape');
    await cmd(page, 'od');
    await click(page, 40, 30);
    expect((await ents(page))[0]?.v).toBe(4);
    await page.keyboard.press('Escape');
    await page.keyboard.press('Escape');
    await cmd(page, 'vd', 'vs', 'vo');
    await click(page, 0, 15); // Select the polyline
    await expect(page.locator('[data-prop="vertices"]')).toHaveText('4');
    await expect(page.locator('[data-prop="v1x"]')).toBeVisible();
    await page.screenshot({ path: SHOTS + 'phase5-edit-overlays.png' });
    expect(errors).toEqual([]);
});
