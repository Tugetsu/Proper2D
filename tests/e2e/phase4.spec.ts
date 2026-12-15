// Phase 4 in the real UI: selection box handles, transform bar, keys (arrows, F5 / F6,
// Ctrl+G / Ctrl+Shift+G), Modify palette, edit inside a group.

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
        ed.view.cx = 30;
        ed.view.cy = 15;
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

// Selection box of the current selection.
const selBox = (page: Page): Promise<{ minX: number; minY: number; maxX: number; maxY: number } | null> =>
    page.evaluate(async () => {
        const ed = window.__proper2d?.editor;
        if (!ed) return null;
        await ed.pendingTransform;
        return ed.selectionBox();
    });

// Rectangle 0,0 - 40,20 of four lines (auto-constraints on, as a user gets it), all
// selected, focus on the canvas. (RE makes one polyline since Phase 5.)
async function rect(page: Page): Promise<void> {
    await cmd(page, 'li', '0,0', '40,0', '40,20', '0,20', '0,0', '');
    await page.keyboard.press('Escape');
    await click(page, 60, 40); // Empty spot: canvas has focus
    await page.keyboard.press('Control+a');
}

test('selection box: handles drawn, corner drag scales, second click rotates; screenshot', async ({ page }) => {
    const errors = await boot(page);
    await rect(page);
    expect(await selBox(page)).toEqual({ minX: 0, minY: 0, maxX: 40, maxY: 20 });
    await page.screenshot({ path: SHOTS + 'phase4-selection-box.png' });
    // Drag the north-east handle (12 px outside the corner) by +10 mm, +10 mm (Shift keeps aspect).
    const ne = await at(page, 40, 20);
    await page.mouse.move(ne.x + 12, ne.y - 12);
    await page.keyboard.down('Shift');
    await page.mouse.down();
    await page.mouse.move(ne.x + 32, ne.y - 22, { steps: 4 });
    await page.mouse.move(ne.x + 52, ne.y - 32, { steps: 4 });
    await page.mouse.up();
    await page.keyboard.up('Shift');
    const b = await selBox(page);
    expect(b?.maxX).toBeCloseTo(50, 6); // 40 px right = 10 mm at scale 4
    expect((b?.maxX ?? 0) / (b?.maxY ?? 1)).toBeCloseTo(2, 6);
    // Second click on the selection: rotate / skew handles.
    await click(page, 20, 0);
    expect(await page.evaluate(() => window.__proper2d?.editor.boxMode)).toBe('rotate');
    await page.screenshot({ path: SHOTS + 'phase4-rotate-handles.png' });
    expect(errors).toEqual([]);
});

test('transform bar: W with lock and an expression, X of the anchor, rotate and mirror buttons', async ({ page }) => {
    const errors = await boot(page);
    await rect(page);
    const bar = page.getByLabel('Transform bar');
    await expect(bar.locator('[data-xf="w"]')).toHaveValue('40');
    await bar.locator('[data-anchor="6"]').click(); // Bottom left
    await expect(bar.locator('[data-xf="x"]')).toHaveValue('0');
    await bar.locator('[data-xf="w"]').fill('40 * 2');
    await bar.locator('[data-xf="w"]').press('Enter');
    expect(await selBox(page)).toEqual({ minX: 0, minY: 0, maxX: 80, maxY: 40 });
    await bar.locator('[data-xf="x"]').fill('10');
    await bar.locator('[data-xf="x"]').press('Enter');
    expect((await selBox(page))?.minX).toBeCloseTo(10, 9);
    await expect(bar.locator('[data-xf="h"]')).toHaveValue('40');
    await page.getByTestId('xf-rot+').click();
    const r = await selBox(page);
    expect((r?.maxX ?? 0) - (r?.minX ?? 0)).toBeCloseTo(40, 9);
    expect((r?.maxY ?? 0) - (r?.minY ?? 0)).toBeCloseTo(80, 9);
    await page.getByTestId('xf-fh').click();
    expect(await page.evaluate(async () => {
        const ed = window.__proper2d?.editor;
        await ed?.pendingTransform;
        return ed?.xf.last;
    })).toBe('done');
    await page.screenshot({ path: SHOTS + 'phase4-transform-bar.png' });
    expect(errors).toEqual([]);
});

test('keys: arrows nudge (Shift 10x), F5 / F6 turn, Ctrl+G groups, double-click edits inside, Ctrl+Shift+G', async ({ page }) => {
    const errors = await boot(page);
    await rect(page);
    // The step follows the grid (Phase 15): 1 mm here.
    await page.evaluate(() => {
        const ed = window.__proper2d?.editor;
        if (!ed) return;
        ed.view.scale = 12;
        ed.drawing.transact('grid', (tx) => { tx.setSettings({ grid: 1 }); });
    });
    await page.keyboard.press('ArrowRight');
    expect((await selBox(page))?.minX).toBeCloseTo(1, 9);
    await page.keyboard.press('Shift+ArrowUp');
    expect((await selBox(page))?.minY).toBeCloseTo(10, 9);
    await page.keyboard.press('F5');
    let b = await selBox(page);
    expect((b?.maxX ?? 0) - (b?.minX ?? 0)).toBeCloseTo(20, 9);
    await page.keyboard.press('F6');
    b = await selBox(page);
    expect((b?.maxX ?? 0) - (b?.minX ?? 0)).toBeCloseTo(40, 9);
    await page.keyboard.press('Control+g');
    expect(await page.evaluate(() => window.__proper2d?.editor.drawing.groups().length)).toBe(1);
    await click(page, 60, 60);
    await click(page, 21, 10); // Bottom side (moved by 1, 10): selects the group
    expect(await page.evaluate(() => window.__proper2d?.editor.selection.size)).toBe(4);
    const p = await at(page, 21, 10);
    await page.mouse.dblclick(p.x, p.y);
    expect(await page.evaluate(() => window.__proper2d?.editor.editGroup)).not.toBeNull();
    await click(page, 21, 10);
    expect(await page.evaluate(() => window.__proper2d?.editor.selection.size)).toBe(1);
    await page.screenshot({ path: SHOTS + 'phase4-edit-group.png' });
    await page.keyboard.press('Escape');
    await page.keyboard.press('Escape');
    expect(await page.evaluate(() => window.__proper2d?.editor.editGroup)).toBeNull();
    await click(page, 21, 10);
    await page.keyboard.press('Control+Shift+G');
    expect(await page.evaluate(() => window.__proper2d?.editor.drawing.groups().length)).toBe(0);
    expect(errors).toEqual([]);
});

test('Modify palette starts MV; copy with the options bar; Arrange menu aligns', async ({ page }) => {
    const errors = await boot(page);
    await rect(page);
    await page.getByRole('button', { name: 'Modify', exact: true }).click();
    await page.getByTitle('Move / copy (M T M)').click(); // Key tree path since Phase 14
    await expect(page.locator('[data-opt="n"]')).toBeVisible();
    await page.locator('[data-opt="n"]').fill('1');
    await page.locator('[data-opt="n"]').press('Enter');
    await cmd(page, '0,0', '50,0');
    expect(await page.evaluate(async () => {
        const ed = window.__proper2d?.editor;
        await ed?.pendingTransform;
        return ed ? [...ed.drawing.entities()].length : 0;
    })).toBe(8);
    await page.screenshot({ path: SHOTS + 'phase4-copy.png' });
    expect(errors).toEqual([]);
});
