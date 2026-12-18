// Phase 15 in the real UI: owner test notes on 0.1.0 (modifiers and zoom keys, click and
// double-click, text dialog, editing inside groups and parts, library deletion).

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

async function at(page: Page, x: number, y: number): Promise<{ x: number; y: number }> {
    const p = await page.evaluate(([wx = 0, wy = 0]) => window.__proper2d?.editor.view.toScreen({ x: wx, y: wy }), [x, y]);
    const box = await page.getByTestId('canvas').boundingBox();
    return { x: (p?.x ?? 0) + (box?.x ?? 0), y: (p?.y ?? 0) + (box?.y ?? 0) };
}
async function dbl(page: Page, x: number, y: number): Promise<void> {
    const p = await at(page, x, y);
    await page.mouse.dblclick(p.x, p.y);
}
async function cmd(page: Page, ...lines: string[]): Promise<void> {
    await page.evaluate((ls) => { for (const l of ls) window.__proper2d?.editor.submit(l); }, lines);
}
// Pixel of the canvas at its bottom right corner area (background).
const background = (page: Page): Promise<number[]> => page.evaluate(() => {
    const cv = document.querySelector('canvas');
    const d = cv?.getContext('2d')?.getImageData(cv.width - 7, cv.height - 7, 5, 5).data ?? [];
    const px = Array.from({ length: d.length / 4 }, (_, i) => [...d].slice(4 * i, 4 * i + 3));
    const sum = (c: number[]): number => c.reduce((x, y) => x + y, 0);
    return px.sort((x, y) => sum(x) - sum(y))[0] ?? []; // The darkest: a grid line may pass there
});

test('zoom keys, middle double-click and interface size', async ({ page }) => {
    const errors = await boot(page);
    const scale = (): Promise<number> => page.evaluate(() => window.__proper2d?.editor.view.scale ?? 0);
    await cmd(page, 'li', '0,0', '40,0', '', '');
    const s0 = await scale();
    await page.keyboard.press('Control+=');
    await expect.poll(scale).toBeGreaterThan(s0);
    await page.keyboard.press('Control+-');
    await expect.poll(scale).toBeCloseTo(s0, 6);
    await page.keyboard.press('Control+0');
    await expect.poll(scale).not.toBeCloseTo(s0, 3);
    const fit = await scale();
    await page.keyboard.press('Control+-');
    const p = await at(page, 10, 10);
    await page.mouse.dblclick(p.x, p.y, { button: 'middle' });
    await expect.poll(scale).toBeCloseTo(fit, 6);
    const width = (): Promise<number> => page.evaluate(() => document.querySelector('.pal-cat')?.getBoundingClientRect().height ?? 0);
    const w0 = await width();
    await page.evaluate(() => { const ed = window.__proper2d?.editor; if (ed) { ed.prefs.uiScale = 175; ed.changed(); } });
    await expect.poll(width).toBeGreaterThan(w0 * 1.3);
    await page.screenshot({ path: SHOTS + 'phase15-interface-175.png' });
    expect(errors).toEqual([]);
});

test('double-click: vertices, text dialog, inside a group (blue canvas and the way out)', async ({ page }) => {
    const errors = await boot(page);
    await cmd(page, 'li', '0,0', '40,0', '40,30', '', '');
    await page.keyboard.press('Control+0');
    await dbl(page, 20, 0);
    await expect.poll(() => page.evaluate(() => window.__proper2d?.editor.nodesOn)).toBe(true);
    await page.screenshot({ path: SHOTS + 'phase15-vertices.png' });
    await page.keyboard.press('Escape');
    await page.keyboard.press('Escape');
    await page.evaluate(() => {
        const ed = window.__proper2d?.editor;
        ed?.drawing.transact('Text', (tx) => tx.addEntity({ type: 'text', p: tx.addPoint(5, 10), text: 'Plate 1', font: 'Liberation Sans',
            fontKind: 'outline', height: 5, angle: 0, spacing: 0, lineSpacing: 1, halign: 'left', valign: 'baseline' }));
        ed?.changed();
    });
    await dbl(page, 8, 12);
    const dlg = page.getByRole('dialog');
    await expect(dlg).toContainText('Edit text');
    await dlg.locator('[data-field=text]').fill('Plate 2\nsteel');
    await dlg.locator('[data-field=height]').fill('4');
    await page.waitForTimeout(100);
    await page.screenshot({ path: SHOTS + 'phase15-text-dialog.png' });
    await dlg.locator('[data-dlg=ok]').click();
    await expect.poll(() => page.evaluate(() => [...(window.__proper2d?.editor.drawing.entities() ?? [])]
        .map((e) => (e.type === 'text' ? e.text + e.height : '')).join(''))).toBe('Plate 2\nsteel4');
    // Group: double-click goes inside, the canvas turns blue, the button leaves.
    expect(await background(page)).toEqual([0, 0, 0]);
    await cmd(page, 'ta');
    await page.keyboard.press('Control+g');
    await cmd(page, 'tn');
    await dbl(page, 20, 0);
    const banner = page.getByTestId('edit-banner');
    await expect(banner).toContainText('Editing group');
    await expect.poll(() => background(page)).toEqual([0, 12, 48]);
    await page.screenshot({ path: SHOTS + 'phase15-inside-group.png' });
    await page.getByTestId('leave-group').click();
    await expect(banner).toHaveCount(0);
    await expect.poll(() => background(page)).toEqual([0, 0, 0]);
    expect(errors).toEqual([]);
});

test('Library pane: exit part editing, delete a part from the drawing and from the library', async ({ page }) => {
    const errors = await boot(page);
    await page.evaluate(async () => {
        const h = window.__proper2d;
        if (!h) throw new Error('no hook');
        const ed = h.editor;
        const pid = ed.drawing.transact('Part', (tx) => {
            const c = [[0, 0], [30, 0], [30, 20], [0, 20]].map(([x = 0, y = 0]) => tx.addPoint(x, y));
            const ids = c.map((q, i) => tx.addEntity({ type: 'line', p1: q, p2: c[(i + 1) % 4] ?? q }));
            const content = h.lib.contentFromSelection(tx.drawing, ids, { x: 0, y: 0 }).content;
            const part = tx.addPart({ name: 'Plate', description: '', category: '', tags: [], exposed: [], content, source: null });
            tx.removeEntities(ids);
            return part;
        });
        const store = h.actions.library.manager.stores.find((s) => s.kind === 'browser');
        if (!store) throw new Error('no browser library');
        await h.actions.library.exportPart(pid, store, 'Plate.p2d');
        ed.showPanel('library');
    });
    const panel = page.getByTestId('library-panel');
    await panel.locator('.lib-item').first().click();
    await panel.getByRole('button', { name: 'Edit', exact: true }).click();
    await expect(page.getByTestId('edit-banner')).toContainText('Editing part Plate');
    await page.screenshot({ path: SHOTS + 'phase15-part-editing.png' });
    await page.getByTestId('library-exit-part').click();
    await expect(page.getByTestId('edit-banner')).toHaveCount(0);
    await panel.locator('.lib-item').first().click();
    await page.screenshot({ path: SHOTS + 'phase15-library-delete.png' });
    await page.getByTestId('library-delete').click();
    await expect(panel).toContainText('This drawing (0)');
    await panel.getByRole('treeitem', { name: 'Browser library' }).click();
    await panel.locator('.lib-item').first().click();
    await page.getByTestId('library-delete').click();
    const dlg = page.getByRole('dialog');
    await expect(dlg).toContainText('removed for good');
    await dlg.locator('[data-dlg=delete]').click();
    await expect(panel.locator('.lib-item')).toHaveCount(0);
    expect(errors).toEqual([]);
});

test('right-click submenus with key letters; key panel at the cursor; recent files in the File menu', async ({ page }) => {
    const errors = await boot(page);
    const c = await at(page, 0, 0);
    await page.mouse.click(c.x, c.y, { button: 'right' });
    const menu = page.getByRole('menu', { name: 'Context menu' });
    await expect(menu).toBeVisible();
    await expect(menu.locator('[data-ctx=D] .key')).toHaveText('D');
    await menu.locator('[data-ctx=D]').hover();
    const draw = page.getByTestId('ctx-sub-1');
    await expect(draw).toBeVisible();
    await draw.locator('[data-ctx=DA]').hover();
    const arc = page.getByTestId('ctx-sub-2');
    await expect(arc.locator('[data-ctx=DAC] .key')).toHaveText('C');
    const a = await draw.locator('[data-ctx=DA]').boundingBox(), b = await arc.boundingBox();
    expect(Math.abs((b?.x ?? 0) - (a?.x ?? 0) - (a?.width ?? 0))).toBeLessThan(6); // Beside its entry
    await page.screenshot({ path: SHOTS + 'phase15-context-submenus.png' });
    await page.keyboard.press('c');
    await expect(menu).toHaveCount(0);
    await expect.poll(() => page.evaluate(() => window.__proper2d?.editor.tool?.id)).toBe('ar');
    await page.keyboard.press('Escape');
    // Near the lower right corner everything stays inside the drawing area.
    const area = await page.getByTestId('canvas').boundingBox();
    const far = { x: (area?.x ?? 0) + (area?.width ?? 0) - 5, y: (area?.y ?? 0) + (area?.height ?? 0) - 5 };
    await page.mouse.click(far.x, far.y, { button: 'right' });
    await page.keyboard.press('m');
    await page.keyboard.press('t');
    const sub = await page.getByTestId('ctx-sub-2').boundingBox();
    expect((sub?.x ?? 0) + (sub?.width ?? 0)).toBeLessThanOrEqual(far.x + 6);
    expect((sub?.y ?? 0) + (sub?.height ?? 0)).toBeLessThanOrEqual(far.y + 6);
    await page.screenshot({ path: SHOTS + 'phase15-context-corner.png' });
    await page.keyboard.press('Escape');
    await expect(page.locator('.ctxmenu')).toHaveCount(0);
    // Key panel: next to the cursor, and again where the cursor is at the next level.
    await page.mouse.move(c.x, c.y);
    await page.keyboard.press('m');
    const panel = page.getByTestId('key-panel');
    const p1 = await panel.boundingBox();
    expect(Math.hypot((p1?.x ?? 0) - c.x, (p1?.y ?? 0) - c.y)).toBeLessThan(30);
    await page.mouse.move(c.x - 100, c.y - 80); // With room at the right for the wider letters of Linux too, else the panel goes to the left
    await page.keyboard.press('t');
    await expect.poll(async () => { const q = await panel.boundingBox(); return Math.hypot((q?.x ?? 0) - c.x + 100, (q?.y ?? 0) - c.y + 80); })
        .toBeLessThan(30);
    await page.screenshot({ path: SHOTS + 'phase15-key-panel.png' });
    // A press anywhere else closes the key panel and the menu (Phase 16).
    await page.locator('.statusbar').click();
    await expect(panel).toHaveCount(0);
    await page.mouse.click(c.x, c.y, { button: 'right' });
    await expect(menu).toBeVisible();
    await page.locator('.dock.right').click({ position: { x: 100, y: 5 } });
    await expect(menu).toHaveCount(0);
    await page.evaluate(() => {
        const h = window.__proper2d;
        if (!h) return;
        h.actions.recentFiles = ['Plate.p2d', 'Bracket.p2d', 'Frame.p2d', 'Flange.p2d'].map((name) => ({ name, path: 'C:/w/' + name, handle: null }));
        h.editor.changed();
    });
    await page.getByRole('menuitem', { name: 'File', exact: true }).click();
    await expect(page.locator('[data-recent]')).toHaveCount(4);
    await expect(page.locator('[data-recent="1"]')).toContainText('Bracket.p2d');
    await page.screenshot({ path: SHOTS + 'phase15-recent-files.png' });
    expect(errors).toEqual([]);
});

test('line by values: length and angle beside the segment, typed values stay as dimensions after Enter', async ({ page }) => {
    const errors = await boot(page);
    await page.evaluate(() => { const ed = window.__proper2d?.editor; if (ed) { ed.view.scale = 8; ed.view.cx = 25; ed.view.cy = 15; ed.changed(); } });
    await cmd(page, 'li');
    const a = await at(page, 0, 0), b = await at(page, 45, 25);
    await page.mouse.click(a.x, a.y);
    await page.mouse.move(b.x, b.y);
    const len = page.getByTestId('draw-input-length'), ang = page.getByTestId('draw-input-angle');
    await expect(len).toBeVisible();
    const l = await len.boundingBox(), g = await ang.boundingBox();
    const mid = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
    expect(Math.hypot((l?.x ?? 0) - mid.x, (l?.y ?? 0) - mid.y)).toBeLessThan(160); // At the middle of the segment
    expect(Math.hypot((g?.x ?? 0) - a.x, (g?.y ?? 0) - a.y)).toBeLessThan(200); // At the angle
    await page.screenshot({ path: SHOTS + 'phase15-draw-guide.png' });
    await page.keyboard.type('50');
    await page.keyboard.press('Tab');
    await page.keyboard.type('35');
    await page.keyboard.press('Enter');
    await page.keyboard.press('Escape');
    await page.keyboard.press('Escape');
    await page.keyboard.press('Escape');
    await expect.poll(() => page.evaluate(() => [...(window.__proper2d?.editor.drawing.constraints() ?? [])].map((c) => c.type).sort().join()))
        .toBe('angx,dist');
    await page.mouse.move(b.x + 100, b.y + 150);
    await page.screenshot({ path: SHOTS + 'phase15-typed-dimensions.png' });
    expect(errors).toEqual([]);
});

test('trim marks the piece, extend shows it dashed', async ({ page }) => {
    const errors = await boot(page);
    await cmd(page, 'li', '0,0', '50,0', '', 'li', '20,-10', '20,10', '', 'li', '35,-10', '35,10', '', 'li', '65,-10', '65,10', '');
    await cmd(page, 'rm');
    const a = await at(page, 27, 0), b = await at(page, 45, 0);
    await page.mouse.move(a.x, a.y);
    await page.screenshot({ path: SHOTS + 'phase15-trim.png' });
    await page.mouse.click(a.x, a.y);
    await cmd(page, 'ex');
    await page.mouse.move(b.x, b.y);
    await page.screenshot({ path: SHOTS + 'phase15-extend.png' });
    await page.mouse.click(b.x, b.y);
    await expect.poll(() => page.evaluate(() => {
        const d = window.__proper2d?.editor.drawing;
        return Math.max(...[...d?.entities() ?? []].flatMap((e) => (e.type === 'line' && d?.point(e.p1)?.y === 0 ? [d.point(e.p1)?.x ?? 0, d.point(e.p2)?.x ?? 0] : [])));
    })).toBeCloseTo(65, 6);
    expect(errors).toEqual([]);
});

test('offset and rotate two dialogs; fillet by two distances and chamfer dimensions', async ({ page }) => {
    const errors = await boot(page);
    await cmd(page, 'sf', 'li', '0,0', '50,0', '50,30', '');
    await page.evaluate(() => { const ed = window.__proper2d?.editor; if (ed) { ed.view.cx = 60; ed.view.cy = 40; ed.changed(); } }); // Beside the dialog
    await cmd(page, 'of');
    const a = await at(page, 20, 0), b = await at(page, 50, 15);
    await page.mouse.click(a.x, a.y + 2);
    await page.mouse.click(b.x, b.y);
    const dlg = page.getByTestId('tool-dialog');
    await expect(page.getByTestId('td-items')).toContainText('Entities (2)');
    await dlg.locator('input[value=round]').check();
    await dlg.locator('input[data-dopt=d]').fill('6');
    await page.screenshot({ path: SHOTS + 'phase15-offset.png' });
    await dlg.locator('[data-td=ok]').click();
    await expect.poll(() => page.evaluate(() => [...(window.__proper2d?.editor.drawing.entities() ?? [])].map((e) => e.type).join()))
        .toBe('line,line,line,arc,line');
    await cmd(page, 'r2');
    await expect(dlg.locator('[data-picture=rotate2]')).toBeVisible();
    await page.screenshot({ path: SHOTS + 'phase15-rotate-two.png' });
    // Esc in a field goes one step back as on the canvas: first the picked center, then the tool.
    await page.mouse.click(a.x, a.y);
    const prompt = (): Promise<string | undefined> => page.evaluate(() => window.__proper2d?.editor.tool?.prompt);
    await expect.poll(prompt).toBe('Specify second rotation center');
    await dlg.locator('[data-dopt=a1]').press('Escape');
    await expect.poll(prompt).toBe('Specify first rotation center');
    await page.keyboard.press('Escape');
    await expect(dlg).toHaveCount(0);
    await page.keyboard.press('Escape');
    await cmd(page, 'rn', 'by=two', 'd1=20', 'd2=8');
    await page.mouse.click(a.x, a.y);
    await page.mouse.click(b.x, b.y);
    await page.keyboard.press('Escape');
    await page.mouse.move(a.x - 60, a.y + 120);
    await page.screenshot({ path: SHOTS + 'phase15-variable-fillet.png' });
    await expect.poll(() => page.evaluate(() => [...(window.__proper2d?.editor.drawing.entities() ?? [])].filter((e) => e.type === 'ellipseArc').length)).toBe(1);
    expect(errors).toEqual([]);
});

test('the value boxes never cover the cursor while a line is drawn', async ({ page }) => {
    const errors = await boot(page);
    await cmd(page, 'sf', 'li');
    const a = await at(page, 10, 10);
    await page.mouse.click(a.x, a.y);
    for (const len of [25, 70, 160, 240]) {
        for (let deg = 0; deg < 360; deg += 15) {
            const p = { x: a.x + len * Math.cos(deg * Math.PI / 180), y: a.y - len * Math.sin(deg * Math.PI / 180) };
            await page.mouse.move(p.x, p.y);
            const hit = await page.evaluate(async (q) => {
                await new Promise((r) => { requestAnimationFrame(() => requestAnimationFrame(r)); });
                const e = document.elementFromPoint(q.x, q.y), r = e?.closest('.draw-input')?.getBoundingClientRect();
                return e?.tagName + (r ? ' ' + [r.left - q.x, r.top - q.y, r.width, r.height].map(Math.round).join() : '');
            }, p);
            expect(hit, len + ' px at ' + deg).toBe('CANVAS');
        }
    }
    expect(errors).toEqual([]);
});
