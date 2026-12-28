// Phase 1 e2e: the editor driven through the real UI (mouse, keyboard, menus, panels,
// files) in the test build. Model state is read through window.__proper2d.

import { readFileSync } from 'node:fs';
import { expect, test, type Page } from '@playwright/test';
import { TEST_URL } from '../../playwright.config';
import { expectMessage, submit } from './helpers';

const SHOTS = 'tests/e2e/screenshots/';

test.use({ viewport: { width: 1400, height: 900 } });

interface EntSummary {
    type: string;
    layer: string;
    pts: number[][]; // Point coordinates in entity key order
    r?: number;
}

async function boot(page: Page): Promise<string[]> {
    const errors: string[] = [];
    page.on('pageerror', (e) => errors.push(e.message));
    page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
    await page.goto(TEST_URL);
    await expect(page.locator('body')).toHaveAttribute('data-ready', '1', { timeout: 15000 });
    return errors;
}

async function ents(page: Page): Promise<EntSummary[]> {
    return page.evaluate(() => {
        const ed = window.__proper2d?.editor;
        if (!ed) throw new Error('no hook');
        const d = ed.drawing;
        const keys: Record<string, string[]> = { point: ['p'], line: ['p1', 'p2'], arc: ['c', 's', 'e'], circle: ['c'] };
        return [...d.entities()].map((e) => {
            const rec = e as unknown as Record<string, number>;
            const pts = (keys[e.type] ?? []).map((k) => {
                const p = d.point(rec[k] ?? -1);
                return p ? [p.x, p.y] : [];
            });
            const s: EntSummary = { type: e.type, layer: d.layer(e.layer)?.name ?? '?', pts };
            if (e.type === 'circle') s.r = e.r;
            return s;
        });
    });
}

// Screen position (page coordinates) of a world point.
async function at(page: Page, x: number, y: number): Promise<{ x: number; y: number }> {
    const box = await page.getByTestId('canvas').boundingBox();
    if (!box) throw new Error('no canvas');
    const s = await page.evaluate(([wx, wy]) => {
        const ed = window.__proper2d?.editor;
        if (!ed) throw new Error('no hook');
        return ed.view.toScreen({ x: wx ?? 0, y: wy ?? 0 });
    }, [x, y]);
    return { x: box.x + s.x, y: box.y + s.y };
}

// page.mouse.click ignores modifiers: hold them with the keyboard.
async function clickWorld(page: Page, x: number, y: number, opts?: { modifiers?: ('Shift' | 'Control')[] }) {
    const p = await at(page, x, y);
    for (const m of opts?.modifiers ?? []) await page.keyboard.down(m);
    await page.mouse.click(p.x, p.y);
    for (const m of opts?.modifiers ?? []) await page.keyboard.up(m);
}

// Fixed view: 2 px per mm, origin at the canvas center.
async function fixView(page: Page): Promise<void> {
    await page.evaluate(() => {
        const ed = window.__proper2d?.editor;
        if (!ed) return;
        ed.view.scale = 2;
        ed.view.cx = 0;
        ed.view.cy = 0;
        ed.changed();
    });
}

async function cmd(page: Page, ...lines: string[]): Promise<void> {
    await submit(page, ...lines);
}

test('layout: menus, toolbars, palette left, panels right, message line and status bar at the bottom', async ({ page }) => {
    const errors = await boot(page);
    const menus = page.locator('.menubar .menu-title');
    await expect(menus).toHaveText(['File', 'Edit', 'View', 'Select', 'Draw', 'Constrain', 'Dimension', 'Modify', 'Snap',
        'Layer', 'Part', 'Image', 'Help']);
    const box = async (sel: string): Promise<{ x: number; y: number; width: number; height: number }> => {
        const b = await page.locator(sel).first().boundingBox();
        if (!b) throw new Error('missing ' + sel);
        return b;
    };
    const left = await box('.dock.left'), canvas = await box('[data-testid=canvas]'), right = await box('.dock.right');
    const tb = await box('.toolbar'), opts = await box('.optionsbar'), cl = await box('.msgline'), sb = await box('.statusbar');
    expect(left.x).toBeLessThan(canvas.x);
    expect(canvas.x + canvas.width).toBeLessThanOrEqual(right.x + 1);
    expect(tb.y).toBeLessThan(opts.y);
    expect(opts.y).toBeLessThan(canvas.y);
    expect(cl.y).toBeGreaterThanOrEqual(canvas.y + canvas.height - 1);
    expect(sb.y).toBeGreaterThan(cl.y);
    await expect(page.locator('.dock.right [aria-label="Property editor"]')).toBeVisible();
    await expect(page.locator('.dock.right [aria-label="Layer list"]')).toBeVisible();
    await expect(page.locator('.dock.left [aria-label="Tool palette"]')).toBeVisible();
    await expect(page.locator('[data-cat]')).toHaveCount(15);
    // Black drawing area
    const bg = await page.locator('.drawing').evaluate((el) => getComputedStyle(el).backgroundColor);
    expect(bg).toBe('rgb(0, 0, 0)');

    await page.locator('.menu-title', { hasText: 'Draw' }).click();
    const drawMenu = page.getByRole('menu', { name: 'Draw' });
    await expect(drawMenu.getByRole('menuitem', { name: /^Line/ })).toBeEnabled();
    await expect(drawMenu.getByRole('menuitem', { name: /^Ellipse center/ })).toBeEnabled(); // Phase 7
    await page.screenshot({ path: SHOTS + 'phase1-layout-draw-menu.png' });
    await page.locator('.menu-title', { hasText: 'Modify' }).hover();
    const modify = page.getByRole('menu', { name: 'Modify' });
    await modify.getByRole('menuitem', { name: /^Transform/ }).hover(); // Submenus since 2026-12-23
    await expect(modify.getByRole('menuitem', { name: /^Move \/ copy/ })).toBeEnabled(); // Phase 4
    await modify.getByRole('menuitem', { name: /^Cut/ }).hover();
    await expect(modify.getByRole('menuitem', { name: /^Trim/ }).first()).toBeEnabled(); // Phase 6
    await expect(modify.getByRole('menuitem', { name: /^Boolean operations/ })).toBeEnabled(); // Phase 12
    await page.locator('.menu-title', { hasText: 'View' }).hover();
    const view = page.getByRole('menu', { name: 'View' });
    await expect(view.getByRole('menuitem', { name: /^Draft mode/ })).toBeDisabled(); // Phase 13
    await page.keyboard.press('Escape');
    await expect(page.getByRole('menu')).toHaveCount(0);
    await drawMenu.waitFor({ state: 'detached' });
    expect(errors).toEqual([]);
});

test('draw by canvas keys (key tree, Phase 14) and coordinates; draw by mouse with snaps; readout', async ({ page }) => {
    const errors = await boot(page);
    await fixView(page);
    await page.getByTestId('canvas').click({ position: { x: 5, y: 5 } }); // Focus the canvas, select mode
    await page.keyboard.type('dl'); // Key tree: Draw > Line
    await expect(page.getByTestId('tool-card').locator('.td-title')).toContainText('Line');
    await page.keyboard.type('12,-7'); // A digit opens the X and Y boxes, the comma goes on to Y (Phase 16)
    await expect(page.getByTestId('draw-input-x')).toHaveValue('12');
    await expect(page.getByTestId('draw-input-y')).toHaveValue('-7');
    await page.screenshot({ path: SHOTS + 'phase16-xy-boxes.png' });
    await page.keyboard.press('Enter');
    expect(await page.evaluate(() => window.__proper2d?.editor.relZero)).toMatchObject({ x: 12, y: -7 });
    await page.keyboard.press('Escape');
    await page.keyboard.press('Escape');
    await cmd(page, 'li', '0,0', '@100,0', '@0,50', '', '');
    let e = await ents(page);
    expect(e.map((x) => x.type)).toEqual(['line', 'line']);
    expect(e[1]?.pts[1]).toEqual([100, 50]);

    // Circle by mouse: center snapped to the end point (100,50), radius by typing.
    await page.locator('[data-cat=circle]').click();
    await page.locator('[data-tool=ci]').click();
    await clickWorld(page, 102, 47); // Within the snap radius of (100,50)
    await cmd(page, '25');
    await page.keyboard.press('Escape');
    e = await ents(page);
    expect(e[2]).toMatchObject({ type: 'circle', pts: [[100, 50]], r: 25 });
    await expect(page.locator('[data-cat=circle] .pal-key')).toHaveText('DC');

    // Line by mouse with exclusive snap middle: starts at the middle of the first line.
    await page.getByTestId('snap-middle').click();
    await cmd(page, 'li');
    await clickWorld(page, 45, 8);
    await page.getByTestId('snap-free').click();
    await page.getByTestId('restrict-vertical').click();
    await clickWorld(page, 60, -40);
    await page.keyboard.press('Escape');
    await page.keyboard.press('Escape');
    e = await ents(page);
    expect(e[3]?.pts).toEqual([[50, 0], [50, -40]]);
    await page.getByTestId('restrict-none').click();
    await page.getByTestId('snap-auto').click();

    // Readout on hover over the first line; F8 toggles it.
    const p = await at(page, 70, 0);
    await page.mouse.move(p.x, p.y + 1);
    await expect(page.getByTestId('readout')).toHaveText(/Length: 100\s+Angle: 0\u00B0/);
    await expect(page.locator('[data-status=abs]')).toHaveText('70.000, -0.500'); // Select mode: raw cursor, fixed decimals
    await page.screenshot({ path: SHOTS + 'phase1-drawing-readout.png' });
    await page.keyboard.press('F8');
    await expect(page.getByTestId('readout')).toBeHidden();
    await page.keyboard.press('F8');
    expect(errors).toEqual([]);
});

test('selection, property editor, delete, undo/redo, copy/paste with reference point', async ({ page }) => {
    const errors = await boot(page);
    await fixView(page);
    await cmd(page, 'li', '0,0', '100,0', '', '', 'ci', '50,60', '10');
    await page.keyboard.press('Escape');
    // Click selects; property editor shows the circle.
    await clickWorld(page, 60, 60);
    await expect(page.locator('[data-prop=type]')).toHaveText(/^Circle \d+$/);
    await page.locator('input[data-prop=radius]').fill('2*10');
    await page.locator('input[data-prop=radius]').press('Enter');
    expect((await ents(page))[1]?.r).toBe(20);
    // Shift adds the line; mixed selection shows attributes only.
    await clickWorld(page, 30, 0, { modifiers: ['Shift'] });
    await expect(page.locator('[data-prop=type]')).toHaveText('1 circle, 1 line');
    await expect(page.locator('[data-status=sel]')).toHaveText(/^1 circle, 1 line, length /);
    await page.locator('button[data-prop=color]').click();
    await page.locator('[data-color="#ff0000"]').click(); // A list since 2026-12-17
    expect(await page.evaluate(() => [...(window.__proper2d?.editor.drawing.entities() ?? [])].map((x) => x.color)))
        .toEqual(['#ff0000', '#ff0000']);
    // Shift on a selected object removes it; click on empty space clears.
    await clickWorld(page, 30, 0, { modifiers: ['Shift'] });
    await expect(page.locator('[data-status=sel]')).toHaveText(/^Circle \d+, length /);
    await clickWorld(page, -150, -150);
    await expect(page.locator('[data-status=sel]')).toHaveText('No selection');
    // Crossing box (right to left) touching only the line.
    const a = await at(page, 60, 10), b = await at(page, 40, -10);
    await page.mouse.move(a.x, a.y);
    await page.mouse.down();
    await page.mouse.move((a.x + b.x) / 2, (a.y + b.y) / 2);
    await page.mouse.move(b.x, b.y);
    await page.screenshot({ path: SHOTS + 'phase1-crossing-box.png' });
    await page.mouse.up();
    await expect(page.locator('[data-prop=type]')).toHaveText(/^Line \d+$/);
    // Ctrl+C asks for the reference point; Ctrl+V places by it.
    await page.keyboard.press('Control+c');
    await expect(page.getByTestId('prompt')).toContainText('reference point');
    await clickWorld(page, 0, 0);
    await page.keyboard.press('Control+v');
    await clickWorld(page, -100, -100);
    await page.keyboard.press('Escape');
    let e = await ents(page);
    expect(e).toHaveLength(3);
    expect(e[2]?.pts).toEqual([[-100, -100], [0, -100]]);
    // Ctrl+A, Delete, Ctrl+Z, Ctrl+Y
    await page.keyboard.press('Control+a');
    await page.keyboard.press('Delete');
    expect(await ents(page)).toHaveLength(0);
    await page.keyboard.press('Control+z');
    expect(await ents(page)).toHaveLength(3);
    await page.keyboard.press('Control+y');
    expect(await ents(page)).toHaveLength(0);
    await page.keyboard.press('Control+Shift+z'); // Nothing more to redo
    await page.keyboard.press('Control+z');
    e = await ents(page);
    expect(e).toHaveLength(3);
    expect(errors).toEqual([]);
});

test('pan, zoom at cursor, zoom extents and previous view', async ({ page }) => {
    const errors = await boot(page);
    await fixView(page);
    await cmd(page, 'li', '0,0', '500,250', '', '');
    const view = async (): Promise<{ scale: number; cx: number; cy: number }> => page.evaluate(() => {
        const v = window.__proper2d?.editor.view;
        return { scale: v?.scale ?? 0, cx: v?.cx ?? 0, cy: v?.cy ?? 0 };
    });
    const p = await at(page, 100, 100);
    await page.mouse.move(p.x, p.y);
    await page.mouse.wheel(0, -300);
    const v1 = await view();
    expect(v1.scale).toBeGreaterThan(2);
    const p2 = await at(page, 100, 100); // Point under the cursor stays
    expect(Math.abs(p2.x - p.x)).toBeLessThan(1);
    expect(Math.abs(p2.y - p.y)).toBeLessThan(1);
    // Middle drag pans
    await page.mouse.down({ button: 'middle' });
    await page.mouse.move(p.x + 100, p.y);
    await page.mouse.up({ button: 'middle' });
    const v2 = await view();
    expect(v2.cx).toBeCloseTo(v1.cx - 100 / v1.scale, 6);
    // Space + left drag pans
    await page.keyboard.down(' ');
    await page.mouse.move(p.x, p.y);
    await page.mouse.down();
    await page.mouse.move(p.x, p.y + 50);
    await page.mouse.up();
    await page.keyboard.up(' ');
    const v3 = await view();
    expect(v3.cy).toBeCloseTo(v2.cy + 50 / v2.scale, 6);
    await page.keyboard.type('ve'); // View > Extents
    const v4 = await view();
    expect(v4.cx).toBeCloseTo(250, 6);
    await page.keyboard.type('vp'); // View > Previous
    expect((await view()).cx).toBeCloseTo(v3.cx, 6);
    expect(errors).toEqual([]);
});

test('layers: add, dialog, current, eye and lock, delete with move', async ({ page }) => {
    const errors = await boot(page);
    await page.getByTestId('layer-add').click();
    const dlg = page.getByRole('dialog');
    await page.locator('[data-layer="Layer"]').dblclick();
    await dlg.locator('[data-field=name]').fill('Cut');
    await dlg.locator('[data-field=linetype]').selectOption('DASHED');
    await dlg.locator('[data-field=export]').uncheck();
    await dlg.locator('[data-field=snap]').uncheck();
    await page.screenshot({ path: SHOTS + 'phase1-layer-dialog.png' });
    await page.locator('[data-dlg=ok]').click();
    const row = page.locator('[data-layer=Cut]');
    await expect(row).toHaveClass(/current/);
    const l = await page.evaluate(() => window.__proper2d?.editor.drawing.layerByName('Cut'));
    expect(l).toMatchObject({ locked: false, export: false, snap: false, linetype: 'DASHED' });
    // A click makes a layer the current one; layer 0 cannot be deleted.
    await page.locator('[data-layer="0"]').click();
    await expect(row).not.toHaveClass(/current/);
    await expect(page.getByTestId('layer-delete')).toBeDisabled();
    await row.click();
    await expect(row).toHaveClass(/current/);
    await cmd(page, 'ci', '0,0', '5');
    await page.keyboard.press('Escape');
    expect((await ents(page))[0]?.layer).toBe('Cut');
    await page.keyboard.press('Control+a'); // Focus is in the panel: still selects entities
    await expect(page.locator('[data-status=sel]')).toHaveText(/^Circle \d+,/);
    await row.locator('[data-flag=locked]').click();
    await page.keyboard.press('Control+a');
    await expect(page.locator('[data-status=sel]')).toHaveText('No selection'); // Locked
    expect(await page.evaluate(() => window.getSelection()?.toString() ?? '')).toBe('');
    await row.locator('[data-flag=visible]').click();
    await expect(row.locator('[data-flag=visible]')).toHaveAttribute('aria-checked', 'false');
    await page.screenshot({ path: SHOTS + 'phase1-layers.png' });
    await page.getByTestId('layer-delete').click();
    await expect(dlg).toContainText('has 1 entities');
    await page.locator('[data-dlg=move]').click();
    await expect(row).toHaveCount(0);
    expect((await ents(page))[0]?.layer).toBe('0');
    expect(errors).toEqual([]);
});

test('save and open .p2d, dirty title, DXF import with unit prompt and export', async ({ page }) => {
    const errors = await boot(page);
    await page.evaluate(() => {
        const p = window.__proper2d?.platform;
        if (p && 'native' in p) p.native = false; // Browser platform: use the <input>/download fallback
    });
    await cmd(page, 'li', '0,0', '10,0', '', '');
    await expect(page).toHaveTitle(/^\*untitled\.p2d/);
    const dl = page.waitForEvent('download');
    await page.keyboard.press('Control+s');
    const saved = await dl;
    expect(saved.suggestedFilename()).toBe('untitled.p2d');
    const file = await saved.path();
    const text = readFileSync(file, 'utf8');
    expect(text).toContain('"format": "proper2d"');
    await expect(page).toHaveTitle(/^untitled\.p2d/);

    // New, then open the saved file.
    await page.keyboard.press('Control+n');
    expect(await ents(page)).toHaveLength(0);
    const fc = page.waitForEvent('filechooser');
    await page.keyboard.press('Control+o');
    await (await fc).setFiles({ name: 'part.p2d', mimeType: 'application/octet-stream', buffer: Buffer.from(text) });
    await expect(page).toHaveTitle(/^part\.p2d/);
    expect((await ents(page))[0]?.pts).toEqual([[0, 0], [10, 0]]);

    // Unsaved changes prompt on Close (New makes a tab since Phase 17; Alt+W: the browser keeps Ctrl+W)
    await cmd(page, 'ci', '0,0', '1');
    await page.keyboard.press('Escape');
    await page.keyboard.press('Alt+w');
    await expect(page.getByRole('dialog')).toContainText('Save changes to "part.p2d"');
    await page.locator('[data-dlg=cancel]').click();
    expect(await ents(page)).toHaveLength(2);

    // DXF without $INSUNITS: unit prompt
    const dxf = '  0\nSECTION\n  2\nENTITIES\n  0\nLINE\n  8\nIMP\n 62\n1\n 10\n0\n 20\n0\n 11\n2\n 21\n0\n'
        + '  0\nENDSEC\n  0\nEOF\n';
    const fc2 = page.waitForEvent('filechooser');
    await page.locator('.menu-title', { hasText: 'File' }).click();
    await page.getByRole('menuitem', { name: /^Import\.\.\./ }).click(); // DXF by its type (0.5.1)
    await (await fc2).setFiles({ name: 'imp.dxf', mimeType: 'application/dxf', buffer: Buffer.from(dxf) });
    await expect(page.getByRole('dialog')).toContainText('does not say its unit');
    await page.screenshot({ path: SHOTS + 'phase1-dxf-unit-prompt.png' });
    await page.getByRole('dialog').locator('[data-field=unit]').selectOption('in');
    await page.locator('[data-dlg=ok]').click();
    await expectMessage(page, 'Imported 1 entities');
    const e = await ents(page);
    expect(e[2]).toMatchObject({ layer: 'IMP', pts: [[0, 0], [50.8, 0]] });

    const dl2 = page.waitForEvent('download');
    await page.locator('.menu-title', { hasText: 'File' }).click();
    await page.getByRole('menuitem', { name: /^Export\.\.\./ }).click();
    await page.getByRole('dialog').locator('select').selectOption('dxf'); // The format first (0.5.1)
    await page.locator('[data-dlg=ok]').click();
    await page.getByRole('dialog').locator('[data-field=version]').selectOption('R12'); // Phase 9: options dialog
    await page.locator('[data-dlg=ok]').click();
    const out = readFileSync(await (await dl2).path(), 'utf8');
    expect(out).toContain('AC1009');
    expect(out).toContain('IMP');
    await expectMessage(page, 'Exported part.dxf: 3 entities');
    expect(errors).toEqual([]);
});

test('autosave and recovery after reload', async ({ page }) => {
    const errors = await boot(page);
    await cmd(page, 're', '0,0', '30,20');
    await page.keyboard.press('Escape');
    const wrote = await page.evaluate(async () => window.__proper2d?.autosave.tick());
    expect(wrote).toBe(true);
    await page.evaluate(() => { window.onbeforeunload = null; });
    page.on('dialog', (d) => { void d.accept(); }); // beforeunload confirm
    await page.goto(TEST_URL);
    await expect(page.getByRole('dialog')).toContainText('Recover it?');
    await page.screenshot({ path: SHOTS + 'phase1-recovery.png' });
    await page.locator('[data-dlg=recover]').click();
    await expect(page.locator('body')).toHaveAttribute('data-ready', '1');
    expect(await ents(page)).toHaveLength(1); // RE: one closed polyline since Phase 5
    await expect(page).toHaveTitle(/^\*untitled\.p2d/);
    // Declining removes the record
    await page.goto(TEST_URL);
    await page.locator('[data-dlg=discard]').click();
    await expect(page.locator('body')).toHaveAttribute('data-ready', '1');
    expect(await page.evaluate(async () => window.__proper2d?.store.get())).toBeNull();
    expect(errors).toEqual([]);
});

// Colors of canvas pixels in a square around a page position (device pixel ratio 1).
async function pixels(page: Page, px: number, py: number, half: number): Promise<number[][]> {
    const box = await page.getByTestId('canvas').boundingBox();
    if (!box) throw new Error('no canvas');
    return page.evaluate(([x = 0, y = 0, h = 0]) => {
        const cv = document.querySelector('canvas');
        const ctx = cv?.getContext('2d');
        if (!ctx) return [];
        const d = ctx.getImageData(x - h, y - h, 2 * h + 1, 2 * h + 1).data;
        const out: number[][] = [];
        for (let i = 0; i < d.length; i += 4) out.push([d[i] ?? 0, d[i + 1] ?? 0, d[i + 2] ?? 0]);
        return out;
    }, [Math.round(px - box.x), Math.round(py - box.y), half]);
}

const near = (c: number[], hex: string, tol = 40): boolean => {
    const v = parseInt(hex.slice(1), 16);
    return Math.abs((c[0] ?? 0) - ((v >> 16) & 255)) <= tol && Math.abs((c[1] ?? 0) - ((v >> 8) & 255)) <= tol
        && Math.abs((c[2] ?? 0) - (v & 255)) <= tol;
};

test('canvas: black background, grid lines, origin axes, snap marker; snap radius setting', async ({ page }) => {
    const errors = await boot(page);
    await fixView(page);
    await page.waitForTimeout(100); // One frame
    const o = await at(page, 0, 0);
    // Dashed axes: red X axis to the right, green Y axis upwards.
    expect((await pixels(page, o.x + 20, o.y, 8)).some((c) => near(c, '#a03030'))).toBe(true);
    expect((await pixels(page, o.x, o.y - 20, 8)).some((c) => near(c, '#30a030'))).toBe(true);
    // Grid: at 2 px/mm the minor grid is 5 mm (10 px), major 10 mm... lines are non-black, cells black.
    const g = await at(page, 50, 50);
    const around = await pixels(page, g.x, g.y, 2);
    expect(around.some((c) => c[0] === c[1] && (c[0] ?? 0) > 20)).toBe(true);
    const cell = await at(page, 52.5 + 100, 52.5 + 100);
    expect((await pixels(page, cell.x, cell.y, 1)).every((c) => c.every((v) => v === 0))).toBe(true);
    // Snap marker at a line end point while drawing.
    await cmd(page, 'li', '-100,-100', '-40,-100', '', '');
    await cmd(page, 'li');
    const e = await at(page, -40, -100);
    await page.mouse.move(e.x + 4, e.y + 3);
    await page.waitForTimeout(100);
    expect((await pixels(page, e.x, e.y, 8)).some((c) => near(c, '#ffcc00'))).toBe(true);
    // Snap radius dialog: 3 px; then 7 px away no longer snaps to the end point.
    await page.keyboard.press('Escape');
    await page.locator('.menu-title', { hasText: 'Snap' }).click();
    await page.getByRole('menuitem', { name: /Snap radius/ }).click();
    await page.getByRole('dialog').locator('select').selectOption('3');
    await page.locator('[data-dlg=ok]').click();
    await expect.poll(() => page.evaluate(() => window.__proper2d?.editor.snapRadiusPx)).toBe(3);
    await cmd(page, 'li');
    await page.mouse.move(e.x + 5, e.y + 5);
    expect(await page.evaluate(() => window.__proper2d?.editor.snapped?.type)).not.toBe('end');
    await page.mouse.move(e.x + 1, e.y + 1);
    expect(await page.evaluate(() => window.__proper2d?.editor.snapped?.type)).toBe('end');
    await page.screenshot({ path: SHOTS + 'phase1-snap-marker.png' });
    expect(errors).toEqual([]);
});
