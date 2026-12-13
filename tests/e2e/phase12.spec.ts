// Phase 12 in the real UI: area dimension, boolean operations with their dialog,
// auto-constrain with its live preview, info tools from the palette, select polygon,
// sublayers in the layer list and layer states.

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
        const p = window.__proper2d?.platform;
        if (p && 'native' in p) p.native = false;
        if (!ed) return;
        ed.view.scale = 4;
        ed.view.cx = 50;
        ed.view.cy = 30;
        ed.snapMode = 'free';
        ed.solve.auto = { coincident: false, on: false, mid: false, hv: false };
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

async function moveTo(page: Page, x: number, y: number): Promise<void> {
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

// Select every entity (Ctrl+A would select the command line text after cmd()).
async function selectAll(page: Page): Promise<void> {
    await page.evaluate(() => {
        const ed = window.__proper2d?.editor;
        ed?.setSelection([...ed.drawing.entities()].map((e) => e.id));
        ed?.changed();
    });
}

const log = (page: Page): Promise<string> => page.getByTestId('cmd-log').innerText();

async function menu(page: Page, title: string, item: RegExp): Promise<void> {
    await page.locator('.menu-title', { hasText: title }).click();
    await page.getByRole('menuitem', { name: item }).click();
}

const count = (page: Page): Promise<number> => page.evaluate(() => [...(window.__proper2d?.editor.drawing.entities() ?? [])].length);

test('area dimension from the menu; boolean union from the Modify menu with its dialog', async ({ page }) => {
    const errors = await boot(page);
    await cmd(page, 're', '0,0', '40,20');
    await page.keyboard.press('Escape');
    await selectAll(page);
    await menu(page, 'Dimension', /^Area/);
    await expect.poll(() => log(page)).toContain('Area added');
    const area = await page.evaluate(() => {
        const ed = window.__proper2d?.editor;
        const c = ed?.drawing.constraints().find((x) => x.type === 'area');
        return c && 'expr' in c ? c.expr : '';
    });
    expect(area).toBe('800');
    await cmd(page, 'ci', '40,10', '10');
    await page.keyboard.press('Escape');
    await selectAll(page);
    await menu(page, 'Modify', /^Boolean operations/);
    const dlg = page.getByRole('dialog');
    await expect(dlg).toContainText('2 closed shapes selected');
    await dlg.locator('[data-field=op]').selectOption('union');
    await page.screenshot({ path: SHOTS + 'phase12-boolean-dialog.png' });
    await page.locator('[data-dlg=ok]').click();
    await expect.poll(() => count(page)).toBe(1);
    await expect.poll(() => log(page)).toContain('Union: 1 shape from 2; 5 constraints on the originals dropped');
    await page.screenshot({ path: SHOTS + 'phase12-boolean-result.png' });
    expect(errors).toEqual([]);
});

test('auto-constrain shows its marks while the dialog is open and applies in one step', async ({ page }) => {
    const errors = await boot(page);
    await page.evaluate(() => {
        const ed = window.__proper2d?.editor;
        if (!ed) return;
        ed.drawing.transact('Import', (tx) => {
            const ln = (a: number, b: number, c: number, e: number): void => {
                tx.addEntity({ type: 'line', p1: tx.addPoint(a, b), p2: tx.addPoint(c, e) });
            };
            ln(0, 0, 100, 0.2);
            ln(100.004, 0.2, 100, 50);
            ln(100, 50.003, 0, 50);
            ln(0, 50, 0.002, 0.001);
        }, { hook: false });
        ed.changed();
    });
    await menu(page, 'Constrain', /^Auto-constrain/);
    const dlg = page.getByRole('dialog');
    await expect(dlg.locator('[data-dlg-note]')).toHaveText('Found: 4 coincident, 2 horizontal, 2 vertical');
    await expect.poll(() => page.evaluate(() => window.__proper2d?.editor.autoPreview?.length)).toBe(8);
    await page.screenshot({ path: SHOTS + 'phase12-autoconstrain.png' });
    await dlg.locator('[data-field=hv]').selectOption('off');
    await expect(dlg.locator('[data-dlg-note]')).toHaveText('Found: 4 coincident');
    await dlg.locator('[data-field=hv]').selectOption('on');
    await page.locator('[data-dlg=ok]').click();
    await expect.poll(() => log(page)).toContain('Auto-constrain: 4 points merged, 4 constraints added');
    expect(await page.evaluate(() => window.__proper2d?.editor.autoPreview)).toBeNull();
    expect(await page.evaluate(() => window.__proper2d?.editor.drawing.points.size)).toBe(4);
    expect(errors).toEqual([]);
});

test('info tools from the palette: distance point to point and entity to entity', async ({ page }) => {
    const errors = await boot(page);
    await cmd(page, 'li', '0,0', '100,0', '', '', 'ci', '50,40', '10');
    await page.keyboard.press('Escape');
    await page.locator('[data-cat=info]').click();
    await page.locator('[data-tool=ip]').click();
    await click(page, 0, 0);
    await click(page, 30, 40);
    await expect.poll(() => log(page)).toContain('Distance: 50 (dX 30, dY 40, angle 53.13');
    await page.locator('[data-tool=in]').click();
    await click(page, 70, 0);
    await click(page, 60, 40);
    await expect.poll(() => log(page)).toContain('Distance between entities: 30 (from X 50, Y 0 to X 50, Y 30)');
    await page.screenshot({ path: SHOTS + 'phase12-info.png' });
    expect(errors).toEqual([]);
});

test('select polygon; sublayer in the layer list; layer states dialog', async ({ page }) => {
    const errors = await boot(page);
    await cmd(page, 'li', '0,0', '20,0', '', '', 'li', '60,0', '80,0', '', '');
    await page.keyboard.press('Escape');
    await menu(page, 'Select', /^Select polygon/);
    await click(page, -5, -5);
    await click(page, 30, -5);
    await click(page, 30, 5);
    await moveTo(page, -5, 5);
    await click(page, -5, 5);
    await page.screenshot({ path: SHOTS + 'phase12-select-polygon.png' });
    await page.keyboard.press('Enter');
    await expect.poll(() => page.evaluate(() => window.__proper2d?.editor.selection.size)).toBe(1);
    await page.keyboard.press('Escape');
    await menu(page, 'Layer', /^Add sublayer/);
    await expect(page.locator('tr[data-layer="0 sub"]')).toHaveAttribute('data-depth', '1');
    await menu(page, 'Layer', /^Layer states/);
    const dlg = page.getByRole('dialog');
    await expect(dlg).toContainText('None saved yet.');
    await dlg.locator('[data-field=name]').fill('Before hiding');
    await page.screenshot({ path: SHOTS + 'phase12-layer-states.png' });
    await page.locator('[data-dlg=save]').click();
    await expect.poll(() => log(page)).toContain('Layer state "Before hiding" saved');
    await menu(page, 'Layer', /^Hide all layers/);
    await menu(page, 'Layer', /^Layer states/);
    await page.locator('[data-dlg=restore]').click();
    await expect.poll(() => page.evaluate(() => [...(window.__proper2d?.editor.drawing.layers.values() ?? [])]
        .every((l) => l.visible))).toBe(true);
    await page.screenshot({ path: SHOTS + 'phase12-layers.png' });
    expect(errors).toEqual([]);
});
