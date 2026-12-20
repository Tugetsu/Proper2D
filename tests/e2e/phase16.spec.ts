// Phase 16 in the real UI: tools pane without scroll bars, suggestions while typing an
// expression, fonts of the computer in the font list, the yellow cross of a reference point.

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

test('the tools pane never scrolls sideways, and not at all at the normal size', async ({ page }) => {
    test.setTimeout(180000);
    const errors = await boot(page);
    const check = async (): Promise<string[]> => {
        const bad: string[] = [];
        const look = async (what: string, down: boolean): Promise<void> => {
            const [w, h] = await page.locator('.palette').evaluate((p): [number, number] => [p.scrollWidth - p.clientWidth, p.scrollHeight - p.clientHeight]);
            if (w > 0 || (down && h > 0)) bad.push(what + ' ' + String(w) + ' ' + String(h));
        };
        const size = await page.evaluate(() => String(window.innerHeight) + ' px, ' + String(window.__proper2d?.editor.prefs.uiScale) + ' %');
        const down = size === '1000 px, 115 %';
        for (const cat of await page.locator('[data-cat]').evaluateAll((es) => es.map((e) => e.getAttribute('data-cat') ?? ''))) {
            await page.locator('[data-cat="' + cat + '"]').click();
            if (cat === 'text') { // Its dialog opens
                await expect(page.getByRole('dialog')).toBeVisible();
                await page.locator('[data-dlg=cancel]').click();
            }
            await look(size + ' ' + cat, down);
            for (const g of await page.locator('[data-group]').evaluateAll((es) => es.map((e) => e.getAttribute('data-group') ?? ''))) {
                await page.locator('[data-group="' + g + '"]').click();
                await look(size + ' ' + g, down);
            }
            await page.evaluate(() => { window.__proper2d?.editor.exitTool(); });
        }
        return bad;
    };
    const scale = (v: number): Promise<void> => page.evaluate((s) => {
        const ed = window.__proper2d?.editor;
        ed?.setPrefs({ ...ed.prefs, uiScale: s });
        ed?.changed();
    }, v);
    for (const [w, h, sizes] of [[1600, 1000, [90, 100, 115, 130, 150, 175, 200]], [1000, 640, [100, 115, 200]]] as const) {
        await page.setViewportSize({ width: w, height: h });
        for (const s of sizes) {
            await scale(s);
            expect(await check()).toEqual([]);
        }
    }
    expect(errors).toEqual([]);
});

test('suggestions while typing an expression: arrow and Enter take one', async ({ page }) => {
    const errors = await boot(page);
    await page.evaluate(() => { window.__proper2d?.editor.drawing.transact('p', (tx) => { tx.setParams([{ name: 'side', expr: '25' }]); }); });
    await submit(page, 'ci', '0,0', '10');
    await page.keyboard.press('Escape');
    await page.evaluate(() => { window.__proper2d?.editor.selectAll(); window.__proper2d?.editor.changed(); });
    const box = page.locator('input[data-prop=radius]');
    await box.fill('');
    await box.pressSequentially('s');
    const list = page.getByRole('listbox');
    await expect(list).toContainText('side');
    await expect(list).toContainText('sin');
    await expect(list).toContainText('sqrt');
    await page.screenshot({ path: SHOTS + 'phase16-suggestions.png' });
    await box.pressSequentially('id');
    await page.keyboard.press('ArrowDown');
    await page.keyboard.press('Enter');
    await expect(box).toHaveValue('side');
    await page.keyboard.press('Enter');
    expect(await page.evaluate(() => [...(window.__proper2d?.editor.drawing.entities() ?? [])].map((e) => (e.type === 'circle' ? e.r : 0)))).toEqual([25]);
    expect(errors).toEqual([]);
});

test('fonts of the computer are in the font list after the first click; choosing one loads it', async ({ page }) => {
    await page.addInitScript(() => {
        const font = { family: 'Office', fullName: 'Office Pro Bold', postscriptName: 'OfficePro-Bold', style: 'Bold',
            blob: async () => {
                const url = [...performance.getEntriesByType('resource')].map((r) => r.name).find((n) => /LiberationSerif/.test(n)) ?? '';
                return (await fetch(url)).blob();
            } };
        Object.assign(window, { queryLocalFonts: () => Promise.resolve([font]) });
    });
    const errors = await boot(page);
    await submit(page, 'te');
    const button = page.locator('button[data-field=font]');
    await button.click();
    await page.locator('[data-font="Office Pro Bold"]').click();
    await expect(button).toHaveAttribute('data-value', 'Office Pro Bold');
    await page.locator('[data-field=text]').fill('Serif');
    await page.locator('[data-dlg=ok]').click();
    await submit(page, '0,0');
    await expect.poll(() => page.evaluate(() => window.__proper2d?.editor.drawing.settings.fonts)).toEqual([
        { name: 'Office Pro Bold', kind: 'outline', source: 'system', path: 'OfficePro-Bold' }]);
    await page.keyboard.press('Escape');
    // Loaded: its name is drawn with its own glyphs.
    await page.evaluate(() => { window.__proper2d?.editor.selectAll(); window.__proper2d?.editor.changed(); });
    await expect(page.locator('button[data-prop=font] svg.font-name')).toHaveCount(1, { timeout: 15000 });
    expect(errors).toEqual([]);
});

test('copy asks for its reference point with a yellow cross', async ({ page }) => {
    const errors = await boot(page);
    await submit(page, 'li', '0,0', '50,0', '', '');
    await page.keyboard.press('Escape');
    await page.evaluate(() => { window.__proper2d?.editor.selectAll(); });
    const cv = page.getByTestId('canvas');
    await cv.hover();
    await page.keyboard.press('Control+c');
    await expect(cv).toHaveAttribute('data-cursor', 'ref');
    expect(await cv.evaluate((e) => getComputedStyle(e).cursor)).toContain('data:image/svg+xml');
    await page.keyboard.press('Escape');
    await expect(cv).not.toHaveAttribute('data-cursor', 'ref');
    expect(errors).toEqual([]);
});

async function at(page: Page, x: number, y: number): Promise<{ x: number; y: number }> {
    const p = await page.evaluate(([wx = 0, wy = 0]) => window.__proper2d?.editor.view.toScreen({ x: wx, y: wy }), [x, y]);
    const box = await page.getByTestId('canvas').boundingBox();
    return { x: (p?.x ?? 0) + (box?.x ?? 0), y: (p?.y ?? 0) + (box?.y ?? 0) };
}
async function click(page: Page, x: number, y: number): Promise<void> {
    const p = await at(page, x, y);
    await page.mouse.move(p.x, p.y);
    await page.mouse.click(p.x, p.y);
}

test('Smart dimension stays on after a value is entered; Esc ends it', async ({ page }) => {
    const errors = await boot(page);
    await submit(page, 'li', '-40,-20', '40,-20', '', '', 'li', '-40,20', '20,20', '', '');
    await page.keyboard.press('Escape');
    await page.evaluate(() => { window.__proper2d?.editor.setSelection([]); });
    await submit(page, 'd');
    const box = page.getByTestId('dim-editor');
    for (const [y, v] of [[-20, '70'], [20, '50']] as const) {
        await click(page, 0, y);
        if (!(await box.isVisible())) await page.keyboard.press('Enter'); // No second object
        await expect(box).toBeFocused();
        await box.fill(v);
        await box.press('Enter');
        await expect(box).toHaveCount(0);
        expect(await page.evaluate(() => window.__proper2d?.editor.tool?.id)).toBe('d');
    }
    expect(await page.evaluate(() => [...(window.__proper2d?.editor.drawing.constraints() ?? [])].map((c) => ('expr' in c ? c.expr : '')).filter((e) => e))).toEqual(['70', '50']);
    await page.keyboard.press('Escape');
    expect(await page.evaluate(() => window.__proper2d?.editor.tool)).toBeNull();
    expect(errors).toEqual([]);
});

test('a category keeps its symbol and starts its basic tool, whatever was used last', async ({ page }) => {
    const errors = await boot(page);
    const cat = page.locator('[data-cat=circle]');
    const symbol = await cat.innerHTML();
    const tool = (): Promise<string | undefined> => page.evaluate(() => window.__proper2d?.editor.tool?.id);
    await cat.click();
    const basic = await tool();
    expect(basic).toBeDefined();
    await page.locator('.pal-sub [data-tool=c3]').click();
    expect(await tool()).toBe('c3');
    expect(await cat.innerHTML()).toBe(symbol);
    await page.locator('[data-cat=line]').click();
    await cat.click();
    expect(await tool()).toBe(basic);
    expect(errors).toEqual([]);
});

test('the value boxes never cover the text at the cursor', async ({ page }) => {
    const errors = await boot(page);
    await submit(page, 'li', '0,0', '30,0', '', '');
    await page.keyboard.press('Escape');
    await page.locator('[data-cat=shape]').click();
    await submit(page, '0,0');
    for (const [x, y] of [[30, 0], [-35, 22], [5, -30], [60, 40], [-60, -40]] as const) {
        const p = await at(page, x, y);
        await page.mouse.move(p.x, p.y);
        await page.waitForTimeout(80);
        const text = await page.getByTestId('readout').boundingBox();
        const boxes = await page.locator('.draw-input').evaluateAll((es) => es.map((e) => e.getBoundingClientRect().toJSON() as { x: number; y: number; width: number; height: number }));
        expect(boxes.length).toBeGreaterThan(0);
        if (!text) continue; // Nothing to say there
        const over = boxes.filter((b) => b.x < text.x + text.width && text.x < b.x + b.width && b.y < text.y + text.height && text.y < b.y + b.height);
        expect(over, String(x) + ',' + String(y)).toEqual([]);
    }
    expect(errors).toEqual([]);
});

test('thick lines have round ends on the canvas', async ({ page }) => {
    const errors = await boot(page);
    await page.evaluate(() => {
        const ed = window.__proper2d?.editor;
        if (!ed) return;
        ed.drawing.transact('w', (tx) => { tx.updateLayer(ed.drawing.layer0().id, { lineweight: 2 }); });
        ed.gridOn = false;
    });
    await submit(page, 'li', '-30,15', '30,15', '', '');
    await page.keyboard.press('Escape');
    await page.mouse.move(5, 5);
    await page.waitForTimeout(100);
    const lit = await page.evaluate(() => {
        const cv = document.querySelector('canvas'), ed = window.__proper2d?.editor;
        const ctx = cv?.getContext('2d');
        if (!ctx || !ed) return null;
        const p = ed.view.toScreen({ x: 30, y: 15 });
        const on = (dx: number, dy: number): boolean => (ctx.getImageData(Math.round(p.x + dx), Math.round(p.y + dy), 1, 1).data[0] ?? 0) > 128;
        // Half the width of the line, from its whole width across (one side alone depends on where
        // the line falls inside a pixel)
        let up = 0, down = 0;
        while (up < 40 && on(-20, -(up + 1))) up++;
        while (down < 40 && on(-20, down + 1)) down++;
        const r = (up + down + 1) / 2;
        return { r, end: on(r * 0.6, 0), corner: on(r * 0.9, r * 0.9) };
    });
    expect(lit?.r).toBeGreaterThan(2);
    expect(lit).toMatchObject({ end: true, corner: false });
    expect(errors).toEqual([]);
});
