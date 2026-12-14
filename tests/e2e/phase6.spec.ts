// Phase 6 in the real UI: modify tools from the palette (trim, round, offset), the
// construction variants (tangent line, CT3 with its solution choice), the Snap menu and a
// one-shot snap.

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
        ed.view.scale = 5;
        ed.view.cx = 40;
        ed.view.cy = 25;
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

async function hover(page: Page, x: number, y: number): Promise<void> {
    const p = await at(page, x, y);
    await page.mouse.move(p.x, p.y);
}

async function cmd(page: Page, ...lines: string[]): Promise<void> {
    const input = page.locator('#cmd-input');
    for (const l of lines) {
        await input.fill(l);
        await input.press('Enter');
    }
}

const types = (page: Page): Promise<string[]> => page.evaluate(() =>
    [...(window.__proper2d?.editor.drawing.entities() ?? [])].map((e) => e.type));

// Open a palette category (a click on the open one closes it).
async function category(page: Page, cat: string): Promise<void> {
    const b = page.locator('[data-cat=' + cat + ']');
    if (!(await b.getAttribute('class'))?.includes('open')) await b.click();
}

async function tool(page: Page, cat: string, id: string): Promise<void> {
    await category(page, cat);
    await page.locator('.pal-sub [data-tool="' + id + '"]').click();
}

test('modify palette: trim, round and offset from the palette; screenshot', async ({ page }) => {
    const errors = await boot(page);
    await cmd(page, 'sf', 'li', '0,0', '60,0', '', 'li', '50,-10', '50,40', '', 'li', '0,10', '0,40', '');
    await category(page, 'modify');
    await page.screenshot({ path: SHOTS + 'phase6-modify-palette.png' });
    await page.locator('.pal-sub [data-tool="rm"]').click();
    await click(page, 30, 0); // Limiting edge: the horizontal line
    await click(page, 50, 20); // Keep the part of the vertical line above it (QCAD: click the part to keep)
    await page.keyboard.press('Escape');
    await page.keyboard.press('Escape');
    await tool(page, 'modify', 'rn');
    await cmd(page, 'r=8');
    await click(page, 30, 0);
    await click(page, 50, 20);
    await page.keyboard.press('Escape');
    await tool(page, 'modify', 'of');
    await cmd(page, 'd=5');
    await click(page, 0.4, 25); // The side of the click is the offset side
    await page.keyboard.press('Escape');
    await page.mouse.move(10, 10);
    await page.screenshot({ path: SHOTS + 'phase6-trim-round-offset.png' });
    const t = await types(page);
    expect(t.filter((x) => x === 'arc')).toHaveLength(1);
    expect(t.filter((x) => x === 'line')).toHaveLength(4);
    const low = await page.evaluate(() => {
        const ed = window.__proper2d?.editor;
        if (!ed) return 0;
        const ys = [...ed.drawing.points.values()].map((p) => p.y);
        return Math.min(...ys);
    });
    expect(low).toBeGreaterThan(-1e-6); // Nothing is left below the trimming edge
    expect(errors).toEqual([]);
});

test('construction variants: tangent line LT2 and circle CT3 with solution choice; screenshot', async ({ page }) => {
    const errors = await boot(page);
    await category(page, 'line');
    await expect(page.locator('.pal-sub [data-tool]')).toHaveCount(12);
    await category(page, 'circle');
    await expect(page.locator('.pal-sub [data-tool]')).toHaveCount(13);
    await cmd(page, 'sf', 'cr', 'r=8', '10,10', 'r=5', '60,10');
    await page.keyboard.press('Escape');
    await tool(page, 'line', 'lt2');
    await click(page, 10, 18);
    await click(page, 60, 15);
    await hover(page, 35, 17);
    await page.screenshot({ path: SHOTS + 'phase6-lt2-choice.png' });
    await click(page, 35, 17);
    await page.keyboard.press('Escape');
    await cmd(page, 'li', '0,40', '80,40', '');
    await tool(page, 'circle', 'ct3');
    await click(page, 10, 18);
    await click(page, 60, 15);
    await click(page, 40, 40);
    await hover(page, 35, 28);
    await page.screenshot({ path: SHOTS + 'phase6-ct3-choice.png' });
    await click(page, 35, 28);
    await page.keyboard.press('Escape');
    const t = await types(page);
    expect(t).toEqual(['circle', 'circle', 'line', 'line', 'circle']);
    expect(errors).toEqual([]);
});

test('snap menu lists the Phase 6 snaps; SN middle manual in a line; screenshot', async ({ page }) => {
    const errors = await boot(page);
    await page.locator('.menubar .menu-title', { hasText: 'Snap' }).dispatchEvent('mousedown');
    const items = page.locator('.menu-items .menu-item');
    for (const label of ['Reference points', 'Distance from end', 'Middle manual', 'Intersection manual',
        'Polar coordinate', 'X/Y from points', 'Lock snap', 'Restrict angle / length', 'Lock relative zero']) {
        await expect(items.filter({ hasText: new RegExp('^' + label.replace('/', '\\/')) })).toBeEnabled();
    }
    await page.screenshot({ path: SHOTS + 'phase6-snap-menu.png' });
    await page.keyboard.press('Escape');
    await category(page, 'snap');
    await expect(page.locator('.pal-sub [data-tool]')).toHaveCount(28); // Snap radius too since Phase 14 (key tree N S)
    await cmd(page, 'sf', 'li', '0,0', 'sn');
    await click(page, 20, 0);
    await click(page, 40, 20);
    await page.keyboard.press('Escape');
    const end = await page.evaluate(() => {
        const ed = window.__proper2d?.editor;
        const l = [...(ed?.drawing.entities() ?? [])][0];
        return l?.type === 'line' && ed ? ed.drawing.point(l.p2) : null;
    });
    expect(end?.x).toBeCloseTo(30, 6);
    expect(end?.y).toBeCloseTo(10, 6);
    expect(errors).toEqual([]);
});
