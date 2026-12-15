// Phase 2 in the real UI: constraints, dimensions, parameters, solver feedback, drag.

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

const types = (page: Page): Promise<string[]> => page.evaluate(() =>
    window.__proper2d?.editor.drawing.constraints().map((c) => c.type) ?? []);

test('rectangle gets auto-constraints; constraints panel, glyphs and DOF; fully constrained turns green', async ({ page }) => {
    const errors = await boot(page);
    await cmd(page, 're', '0,0', '60,30');
    await page.keyboard.press('Escape');
    await expect.poll(async () => (await types(page)).sort()).toEqual(['hor', 'hor', 'ver', 'ver']);
    await expect(page.locator('[data-status=dof]')).toHaveText('DOF 4');
    await expect(page.locator('[data-panel=constraints] tr[data-constraint]')).toHaveCount(4);
    // Fix a corner and dimension two sides: fully constrained.
    await cmd(page, 'kf');
    await click(page, 0, 0);
    await page.keyboard.press('Escape');
    await cmd(page, 'dh');
    await click(page, 0, 0);
    await click(page, 60, 0);
    await page.keyboard.press('Escape'); // Closes the value editor
    await page.keyboard.press('Escape'); // Ends the tool
    await cmd(page, 'dv');
    await click(page, 60, 0);
    await click(page, 60, 30);
    await page.keyboard.press('Escape');
    await page.keyboard.press('Escape');
    await expect(page.locator('[data-status=dof]')).toHaveText('DOF 0');
    await expect.poll(() => page.evaluate(() => {
        const ed = window.__proper2d?.editor;
        return ed ? [...ed.drawing.entityIds()].map((id) => ed.solve.entityState(id)) : [];
    })).toEqual(['full']); // RE: one closed polyline since Phase 5
    await page.waitForTimeout(100);
    await page.screenshot({ path: SHOTS + 'phase2-rectangle-full.png' });
    // A row click selects the constraint (also on the canvas).
    const fixRow = page.locator('[data-panel=constraints] tr[data-constraint]', { hasText: 'Fix' });
    await fixRow.locator('.cname').click();
    await expect(fixRow).toHaveClass(/sel/);
    // Distance on the determined top side: a reference dimension. Making it driving
    // would be redundant: refused, message, the involved rows flash.
    await cmd(page, 'da'); // On the two top corners (a click selects the whole polyline)
    await click(page, 0, 30);
    await click(page, 60, 30);
    await page.getByTestId('dim-editor').press('Escape');
    await page.keyboard.press('Escape');
    const ref = page.locator('[data-panel=constraints] tr[data-constraint]', { hasText: /^Distance/ });
    await expect(ref.locator('.measured')).toHaveText('(60.000)');
    // A click, not uncheck(): the refusal keeps the box ticked, which uncheck() reports as a
    // failure whenever the panel redraws before it looks.
    await ref.locator('input[aria-label^="Measure only"]').click();
    await expect(page.locator('.cmd-log .msg.error').last()).toContainText('refused');
    await expect(ref.locator('input[aria-label^="Measure only"]')).toBeChecked();
    await expect(page.locator('[data-panel=constraints] tr.conflict').first()).toBeVisible();
    await page.screenshot({ path: SHOTS + 'phase2-refused-flash.png' });
    expect(errors).toEqual([]);
});

test('palette Constrain / Dimension tools, inline value editor, new constraint wins', async ({ page }) => {
    const errors = await boot(page);
    await page.evaluate(() => {
        const ed = window.__proper2d?.editor;
        if (ed) ed.solve.auto.hv = false;
    });
    await cmd(page, 'li', '0,0', '50,4', '', '');
    await click(page, 25, 2);
    await page.locator('[data-cat=constrain]').click();
    await page.locator('[data-tool=kh]').click();
    await expect.poll(() => types(page)).toEqual(['hor']);
    await click(page, 25, 0);
    await page.locator('[data-cat=dimension]').click();
    await page.locator('[data-tool=da]').click();
    const box = page.getByTestId('dim-editor');
    await expect(box).toBeVisible();
    await expect(box).toBeFocused();
    await box.fill('80');
    await box.press('Enter');
    await expect(box).toHaveCount(0);
    const len = await page.evaluate(() => {
        const d = window.__proper2d?.editor.drawing;
        const e = d ? [...d.entities()][0] : undefined;
        if (!d || e?.type !== 'line') return 0;
        const a = d.point(e.p1), b = d.point(e.p2);
        return a && b ? Math.hypot(b.x - a.x, b.y - a.y) : 0;
    });
    expect(len).toBeCloseTo(80, 6);
    // Vertical on the horizontal line: the new one wins, Horizontal is disabled (shown
    // struck through in the panel, enable it again with its checkbox).
    await click(page, 40, 0);
    await cmd(page, 'kv');
    await expect(page.locator('.cmd-log .msg.warn').last()).toContainText('Disabled older constraint Horizontal');
    expect(await types(page)).toEqual(['hor', 'dist', 'ver']);
    await expect(page.locator('[data-panel=constraints] tr.disabled')).toHaveCount(1);
    await page.screenshot({ path: SHOTS + 'phase2-override.png' });
    // Double click on the label reopens the editor; Escape closes it unchanged.
    const lab = await page.evaluate(() => window.__proper2d?.editor.annots().find((a) => a.dim)?.c);
    const cb = await page.getByTestId('canvas').boundingBox();
    if (!lab || !cb) throw new Error('label');
    await page.mouse.dblclick(cb.x + lab.x, cb.y + lab.y);
    await expect(box).toBeVisible();
    await box.press('Escape');
    await expect(box).toHaveCount(0);
    expect(errors).toEqual([]);
});

test('parameters panel drives a dimension; rename follows; constraint deleted from the panel', async ({ page }) => {
    const errors = await boot(page);
    await cmd(page, 'li', '0,0', '30,0', '', '');
    await click(page, 15, 0);
    await cmd(page, 'da');
    await page.getByTestId('dim-editor').press('Escape');
    await page.getByTestId('param-name').fill('w');
    await page.getByTestId('param-expr').fill('20 * 2');
    await page.getByTestId('param-add').click();
    await expect(page.locator('[data-param=w] .pval')).toHaveText('40');
    const value = page.locator('[data-panel=constraints] tr[data-constraint] input[aria-label^="Value of"]');
    await value.fill('w + 5');
    await value.press('Enter');
    const x2 = (): Promise<number> => page.evaluate(() => {
        const d = window.__proper2d?.editor.drawing;
        const e = d ? [...d.entities()][0] : undefined;
        if (!d || e?.type !== 'line') return 0;
        const a = d.point(e.p1), b = d.point(e.p2);
        return a && b ? Math.hypot(b.x - a.x, b.y - a.y) : 0;
    });
    await expect.poll(x2).toBeCloseTo(45, 6);
    const expr = page.getByRole('textbox', { name: 'Expression of w' });
    await expr.fill('60');
    await expr.press('Enter');
    await expect.poll(x2).toBeCloseTo(65, 6);
    const name = page.getByRole('textbox', { name: 'Name of w' });
    await name.fill('width');
    await name.press('Enter');
    await expect(value).toHaveValue('width + 5');
    await page.screenshot({ path: SHOTS + 'phase2-params.png' });
    expect(await types(page)).toEqual(['hor', 'dist']); // Horizontal from auto-constraints
    await page.locator('[data-panel=constraints] tr[data-constraint]', { has: page.locator('input[aria-label^="Value of"]') })
        .locator('button[aria-label^="Delete constraint"]').click();
    await expect.poll(() => types(page)).toEqual(['hor']);
    expect(errors).toEqual([]);
});

test('dragging a node keeps the constraints; one undo step', async ({ page }) => {
    const errors = await boot(page);
    await cmd(page, 'li', '0,0', '40,0', '60,20', '', '');
    await expect.poll(() => types(page)).toEqual(['hor']);
    await click(page, 20, 0);
    const from = await at(page, 40, 0), to = await at(page, 50, 15);
    await page.mouse.move(from.x, from.y);
    await page.mouse.down();
    await page.mouse.move((from.x + to.x) / 2, (from.y + to.y) / 2, { steps: 4 });
    await page.mouse.move(to.x, to.y, { steps: 4 });
    await page.screenshot({ path: SHOTS + 'phase2-drag.png' });
    await page.mouse.up();
    const r = await page.evaluate(() => {
        const ed = window.__proper2d?.editor;
        const d = ed?.drawing;
        const [l1, l2] = d ? [...d.entities()] : [];
        if (!d || l1?.type !== 'line' || l2?.type !== 'line') return null;
        const P = (id: number) => d.point(id) ?? { x: NaN, y: NaN };
        return { a: P(l1.p1), b: P(l1.p2), shared: l1.p2 === l2.p1, undo: d.undoLabel };
    });
    expect(r?.shared).toBe(true);
    expect(r?.b.y).toBeCloseTo(r?.a.y ?? NaN, 9);
    expect(r?.b.x).toBeGreaterThan(45);
    expect(r?.undo).toBe('Drag');
    expect(errors).toEqual([]);
});

test('C G shows the constraint keys (key tree); nodes are selectable and feed the commands', async ({ page }) => {
    const errors = await boot(page);
    await cmd(page, 'li', '0,0', '40,0', '', '');
    await cmd(page, 'li', '45,6', '60,30', '', '');
    await page.getByTestId('canvas').click({ position: { x: 5, y: 5 } }); // Focus the canvas
    await page.keyboard.press('Escape');
    await page.keyboard.press('c');
    await page.keyboard.press('g');
    const hints = page.getByTestId('key-panel');
    await expect(hints).toBeVisible();
    await expect(hints.locator('[data-key=C]')).toContainText('Coincident');
    await page.screenshot({ path: SHOTS + 'phase2-key-hints.png' });
    await page.keyboard.press('Escape');
    await expect(hints).toHaveCount(0);
    // Select line 2 and its start node, add line 1 and its end node, then KC.
    const l2 = await at(page, 52.5, 18);
    await page.mouse.dblclick(l2.x, l2.y); // Shows its vertices (Phase 15)
    await click(page, 45, 6);
    const shiftClick = async (x: number, y: number): Promise<void> => {
        const p = await at(page, x, y);
        await page.keyboard.down('Shift');
        await page.mouse.click(p.x, p.y);
        await page.keyboard.up('Shift');
    };
    await shiftClick(20, 0);
    await shiftClick(40, 0);
    await expect.poll(() => page.evaluate(() => window.__proper2d?.editor.selectedPoints.size)).toBe(2);
    await page.screenshot({ path: SHOTS + 'phase2-nodes-selected.png' });
    await page.keyboard.press('c');
    await page.keyboard.press('g');
    await page.keyboard.press('c');
    const shared = await page.evaluate(() => {
        const d = window.__proper2d?.editor.drawing;
        const [a, b] = d ? [...d.entities()] : [];
        return a?.type === 'line' && b?.type === 'line' && a.p2 === b.p1;
    });
    expect(shared).toBe(true);
    expect(errors).toEqual([]);
});
