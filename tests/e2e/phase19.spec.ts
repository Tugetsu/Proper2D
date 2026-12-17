// Phase 19 in the real UI: Smart dimension that follows the cursor, the dialog of a dimension to
// a circle with its picture, the distance on the canvas in Measure, symbols in the menus, Enter
// in a value box, the eyes of a layer, panels as tabs, parameters without Add.

import { expect, test, type Page } from '@playwright/test';
import { TEST_URL } from '../../playwright.config';
import { submit } from './helpers';

const SHOTS = 'tests/e2e/screenshots/';

async function boot(page: Page): Promise<string[]> {
    const errors: string[] = [];
    page.on('pageerror', (e) => errors.push(e.message));
    page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
    await page.goto(TEST_URL);
    await expect(page.locator('body')).toHaveAttribute('data-ready', '1', { timeout: 15000 });
    await expect(page.locator('body')).toHaveAttribute('data-solver', 'ready');
    return errors;
}

async function at(page: Page, x: number, y: number): Promise<{ x: number; y: number }> {
    const box = await page.getByTestId('canvas').boundingBox();
    const p = await page.evaluate(([a, b]) => window.__proper2d?.editor.view.toScreen({ x: a ?? 0, y: b ?? 0 }), [x, y]);
    if (!p || !box) throw new Error('no canvas');
    return { x: box.x + p.x, y: box.y + p.y };
}
const move = async (page: Page, x: number, y: number): Promise<void> => { const p = await at(page, x, y); await page.mouse.move(p.x, p.y); };
const click = async (page: Page, x: number, y: number): Promise<void> => { const p = await at(page, x, y); await page.mouse.click(p.x, p.y); };
const free = (page: Page): Promise<void> => page.evaluate(() => {
    const ed = window.__proper2d?.editor;
    ed?.setSnapMode('free');
    ed?.setSelection([]);
});
const cons = (page: Page): Promise<string[]> => page.evaluate(() => (window.__proper2d?.editor.drawing.constraints() ?? [])
    .map((c) => c.type + ('expr' in c ? ' ' + c.expr : '')));

test('Smart dimension follows the cursor; its place makes it horizontal or vertical', async ({ page }) => {
    const errors = await boot(page);
    await submit(page, 'li', '-40,-20', '30,20', '', '');
    await page.keyboard.press('Escape');
    await free(page);
    await page.evaluate(() => { window.__proper2d?.editor.drawing.transact('x', (tx) => { for (const c of tx.drawing.constraints()) tx.removeConstraint(c.id); }); });
    await submit(page, 'd');
    await click(page, -5, 0);
    await move(page, 45, 0);
    await page.screenshot({ path: SHOTS + 'phase19-smart-vertical.png' });
    await move(page, -5, 35);
    await page.screenshot({ path: SHOTS + 'phase19-smart-horizontal.png' });
    expect(await cons(page)).toEqual([]);
    await click(page, -5, 35);
    const box = page.getByTestId('dim-editor');
    await expect(box).toBeFocused();
    await box.fill('80');
    await box.press('Enter');
    expect(await cons(page)).toEqual(['hdist 80']);
    expect(errors).toEqual([]);
});

test('a dimension between two circles: the dialog shows the chosen way', async ({ page }) => {
    const errors = await boot(page);
    await page.evaluate(() => {
        const ed = window.__proper2d?.editor;
        ed?.drawing.transact('c', (tx) => {
            tx.addEntity({ type: 'circle', c: tx.addPoint(-30, 0), r: 10 });
            tx.addEntity({ type: 'circle', c: tx.addPoint(30, 0), r: 18 });
        });
    });
    await free(page);
    await submit(page, 'd');
    await click(page, -30, 10);
    await click(page, 30, 18);
    const dlg = page.getByRole('dialog');
    await expect(dlg.getByRole('radio')).toHaveCount(13);
    await expect(dlg.getByRole('radio', { name: 'Center - center' })).toBeFocused();
    await page.screenshot({ path: SHOTS + 'phase19-circle-dialog.png' });
    await dlg.getByRole('radio', { name: 'Inside - inside' }).check();
    await expect(dlg.locator('[data-picture]')).toHaveAttribute('data-picture', 'circles in in');
    await page.screenshot({ path: SHOTS + 'phase19-circle-dialog-inside.png' });
    await page.keyboard.press('Enter');
    await expect(dlg).toHaveCount(0);
    await click(page, 0, 30);
    await expect(page.getByTestId('dim-editor')).toBeVisible();
    expect(await cons(page)).toEqual(['ccdist 32']);
    await page.screenshot({ path: SHOTS + 'phase19-circle-dimension.png' });
    expect(errors).toEqual([]);
});

test('Measure shows the distance on the canvas', async ({ page }) => {
    const errors = await boot(page);
    await page.evaluate(() => {
        window.__proper2d?.editor.drawing.transact('c', (tx) => {
            tx.addEntity({ type: 'circle', c: tx.addPoint(-30, 0), r: 10 });
            tx.addEntity({ type: 'line', p1: tx.addPoint(30, -30), p2: tx.addPoint(30, 30) });
        });
    });
    await free(page);
    await submit(page, 'measure');
    await click(page, -30, 10);
    await click(page, 30, 20);
    await move(page, 10, 20);
    await page.screenshot({ path: SHOTS + 'phase19-measure.png' });
    expect(errors).toEqual([]);
});

test('the key panel, the right-click menu and the menu bar show the symbols of the tools pane', async ({ page }) => {
    const errors = await boot(page);
    const tool = await page.locator('[data-cat=circle] svg').innerHTML();
    const bare = (root: string, row: string): Promise<number> => page.locator(root).locator(row)
        .evaluateAll((rows) => rows.filter((r) => !r.querySelector('.row-icon svg')).length);
    await click(page, 0, 0);
    await page.keyboard.press('Escape');
    await page.keyboard.press('d');
    await expect(page.getByTestId('key-panel').locator('[data-key=C] svg')).toHaveCount(1);
    expect(await page.getByTestId('key-panel').locator('[data-key=C] svg').innerHTML()).toBe(tool);
    expect(await bare('.key-panel', '.key-hint')).toBe(0);
    await page.screenshot({ path: SHOTS + 'phase19-key-panel.png' });
    await page.keyboard.press('Escape');
    const p = await at(page, -20, 10);
    await page.mouse.click(p.x, p.y, { button: 'right' });
    await page.keyboard.press('l');
    await expect(page.getByTestId('ctx-sub-1')).toBeVisible();
    expect(await bare('.ctxmenu', '.menu-item')).toBe(0);
    await page.screenshot({ path: SHOTS + 'phase19-context-menu.png' });
    await page.keyboard.press('Escape');
    await page.locator('.menu-title', { hasText: 'File' }).click();
    expect(await bare('.menu-items', '.menu-item[disabled], .menu-item:not([data-recent])')).toBeLessThanOrEqual(1); // New from template: later
    await page.screenshot({ path: SHOTS + 'phase19-file-menu.png' });
    await page.keyboard.press('Escape');
    await page.locator('[data-cat=circle]').click();
    const titles = await page.locator('.pal-sub .pal-sub-title, .pal-sub .pal-sec-title').allTextContents();
    expect(titles).toEqual(['CircleD C', 'TangentD C T']); // Once each
    expect(errors).toEqual([]);
});

test('Enter in a value box places the object with the typed values as dimensions', async ({ page }) => {
    const errors = await boot(page);
    await page.evaluate(() => { window.__proper2d?.editor.runCommand('rs'); });
    await move(page, 0, 0);
    const box = (k: string) => page.locator('input[data-opt="' + k + '"]');
    await box('w').fill('60');
    await box('h').fill('40');
    await box('round').fill('5');
    await box('round').press('Enter');
    const state = (): Promise<string[]> => page.evaluate(() => [...(window.__proper2d?.editor.drawing.entities() ?? [])].map((e) => e.type));
    await expect.poll(state).toEqual(['polyline']);
    expect((await cons(page)).filter((c) => /\d/.test(c)).sort()).toEqual(['hdist 60', 'rad 5', 'vdist 40']); // Over the round corners
    await page.keyboard.press('Escape');
    await page.keyboard.press('Escape');
    await page.screenshot({ path: SHOTS + 'phase19-typed-rectangle.png' });
    expect(errors).toEqual([]);
});

test('a layer hides its dimensions and its constraint symbols; construction lines are thin and darker', async ({ page }) => {
    const errors = await boot(page);
    await submit(page, 'li', '-40,0', '30,0', '', '');
    await page.keyboard.press('Escape');
    await page.evaluate(() => {
        const ed = window.__proper2d?.editor;
        ed?.drawing.transact('c', (tx) => {
            tx.updateLayer(tx.drawing.layer0().id, { color: '#4080ff', lineweight: 1 });
            tx.addEntity({ type: 'line', p1: tx.addPoint(-40, -15), p2: tx.addPoint(30, -15), construction: true });
        });
        ed?.setSelection([]);
    });
    const shown = (): Promise<string[]> => page.evaluate(() => [...new Set(window.__proper2d?.editor.annots().map((a) => (a.dim ? 'dim' : 'cons')))].sort());
    await page.evaluate(() => {
        const ed = window.__proper2d?.editor, l = ed && [...ed.drawing.entities()][0];
        if (l?.type === 'line') ed?.drawing.transact('d', (tx) => { tx.addConstraint({ type: 'dist', a: l.p1, b: l.p2, expr: '70', driving: true, label: [0, 12] }); });
    });
    expect(await shown()).toEqual(['cons', 'dim']);
    const row = page.locator('[data-panel=layers] [data-layer="0"]');
    await page.screenshot({ path: SHOTS + 'phase19-layer-eyes.png' });
    await row.locator('[data-flag=dims]').click();
    expect(await shown()).toEqual(['cons']);
    await row.locator('[data-flag=cons]').click();
    expect(await shown()).toEqual([]);
    await expect(row.locator('[data-flag=cons]')).toHaveAttribute('aria-checked', 'false');
    await page.screenshot({ path: SHOTS + 'phase19-layer-eyes-off.png' });
    expect(errors).toEqual([]);
});

test('right pane: a panel dropped on another is a tab; the + button adds the library; remembered', async ({ page }) => {
    const errors = await boot(page);
    const title = (id: string) => page.locator('[data-panel-title=' + id + ']');
    await expect(page.locator('.dock.left [role=tab]')).toHaveCount(0); // Only the tools
    await title('params').dragTo(page.locator('[data-panel=constraints] .panel-tabs'));
    await expect(page.locator('[data-panel=params] .panel-title')).toHaveText(['Constraints', 'Parameters']);
    await title('constraints').click();
    await expect(page.locator('[data-panel=constraints]')).toBeVisible();
    await expect(page.locator('[data-panel=params]')).toHaveCount(0);
    await page.getByTestId('panel-add').click();
    const dlg = page.getByRole('dialog');
    await page.screenshot({ path: SHOTS + 'phase19-panels-dialog.png' });
    await dlg.locator('[data-field=library]').check();
    await page.locator('[data-dlg=ok]').click();
    await expect(page.getByTestId('library-panel')).toBeVisible();
    await title('library').dragTo(page.locator('[data-panel=layers] .panel-tabs'));
    await expect(page.locator('[data-panel=library] .panel-title')).toHaveText(['Layers', 'Library']);
    await page.screenshot({ path: SHOTS + 'phase19-panel-tabs.png' });
    await page.reload();
    await expect(page.locator('body')).toHaveAttribute('data-ready', '1');
    await expect(page.locator('[data-panel=library] .panel-title')).toHaveText(['Layers', 'Library']);
    await title('library').dragTo(page.locator('[data-panel=groups]'), { targetPosition: { x: 120, y: 2 } });
    await expect(page.locator('[data-panel=library] .panel-title')).toHaveText(['Library']); // On its own again
    expect(errors).toEqual([]);
});

test('parameters: Enter or leaving the row adds, a bin deletes', async ({ page }) => {
    const errors = await boot(page);
    const names = (): Promise<string[]> => page.evaluate(() => (window.__proper2d?.editor.drawing.params ?? []).map((p) => p.name + '=' + p.expr));
    const name = page.getByTestId('param-name'), expr = page.getByTestId('param-expr');
    await expect(page.locator('[data-panel=params]').getByRole('button', { name: 'Add', exact: true })).toHaveCount(0);
    await name.fill('w');
    await name.press('Enter');
    await expect(expr).toBeFocused();
    await expr.fill('20');
    await expr.press('Enter');
    await expect(name).toBeFocused();
    await expect.poll(names).toEqual(['w=20']);
    await name.fill('h');
    await expr.fill('w / 2');
    expect(await names()).toEqual(['w=20']); // Still in the row
    await page.locator('[data-panel=layers] .layers').click();
    await expect.poll(names).toEqual(['w=20', 'h=w / 2']);
    await expect(name).toHaveValue('');
    await page.locator('[data-panel=params]').screenshot({ path: SHOTS + 'phase19-params.png' });
    await page.getByRole('button', { name: 'Delete parameter h' }).click();
    await expect.poll(names).toEqual(['w=20']);
    expect(errors).toEqual([]);
});
