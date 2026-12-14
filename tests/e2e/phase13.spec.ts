// Phase 13 in the real UI: the preferences dialog (Application, Drawing, Shortcuts) from
// the Edit menu, kept after a reload; an inch drawing; a new shortcut that works and shows
// in the menus; closed groups from the groups panel (inner constraints hidden).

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
        ed.view.cy = 20;
        ed.snapMode = 'free';
        ed.solve.auto = { coincident: false, on: false, mid: false, hv: false };
        ed.changed();
    });
    return errors;
}

async function menu(page: Page, title: string, item: RegExp): Promise<void> {
    await page.locator('.menu-title', { hasText: title }).click();
    await page.getByRole('menuitem', { name: item }).click();
}

async function cmd(page: Page, ...lines: string[]): Promise<void> {
    const input = page.locator('#cmd-input');
    for (const l of lines) {
        await input.fill(l);
        await input.press('Enter');
    }
}

const dlg = (page: Page) => page.getByRole('dialog', { name: 'Preferences' });

test('application preferences: snap radius, autosave, colors, icon size; kept after a reload', async ({ page }) => {
    const errors = await boot(page);
    await menu(page, 'Edit', /^Application preferences/);
    await expect(dlg(page)).toBeVisible();
    await expect(dlg(page).locator('[data-pref-tab=app]')).toHaveAttribute('aria-selected', 'true');
    await dlg(page).locator('[data-pref=snapRadius]').selectOption('15');
    await dlg(page).locator('[data-pref=autosaveMin]').selectOption('5');
    await dlg(page).locator('[data-pref=iconSize]').selectOption('30');
    await dlg(page).locator('[data-pref=joinTol]').fill('0.01');
    await dlg(page).locator('[data-pref=theme-background]').fill('#ffffff');
    await page.screenshot({ path: SHOTS + 'phase13-prefs-app.png' });
    await dlg(page).locator('[data-dlg=ok]').click();
    await expect(dlg(page)).toHaveCount(0);
    const read = (): Promise<unknown> => page.evaluate(() => {
        const ed = window.__proper2d?.editor;
        return { snap: ed?.snapRadiusPx, auto: ed?.prefs.autosaveMin, join: ed?.prefs.joinTol, bg: ed?.prefs.theme.background,
            icon: getComputedStyle(document.documentElement).getPropertyValue('--icon-size').trim() };
    });
    const want = { snap: 15, auto: 5, join: 0.01, bg: '#ffffff', icon: '30px' };
    await expect.poll(read).toEqual(want); // Applied on the next frame
    await cmd(page, 'li', '0,0', '40,20', '');
    await page.keyboard.press('Escape');
    await page.screenshot({ path: SHOTS + 'phase13-light-theme.png' });
    await page.reload();
    await expect(page.locator('body')).toHaveAttribute('data-ready', '1', { timeout: 15000 });
    await expect.poll(read).toEqual(want); // Applied on the next frame
    // Back to the defaults for the other tests of this browser context.
    await page.evaluate(() => { localStorage.clear(); });
    expect(errors).toEqual([]);
});

test('a bad value is reported in the dialog and nothing changes; Escape cancels', async ({ page }) => {
    const errors = await boot(page);
    await menu(page, 'Edit', /^Application preferences/);
    await dlg(page).locator('[data-pref=joinTol]').fill('-1');
    await dlg(page).locator('[data-dlg=ok]').click();
    await expect(dlg(page).locator('[data-pref=error]')).toContainText('Join tolerance');
    await page.keyboard.press('Escape');
    await expect(dlg(page)).toHaveCount(0);
    expect(await page.evaluate(() => window.__proper2d?.editor.prefs.joinTol)).toBeLessThan(0.001);
    expect(errors).toEqual([]);
});

test('drawing preferences: inches, precision; lengths are typed and shown in inches; undoable', async ({ page }) => {
    const errors = await boot(page);
    await cmd(page, 'li', '0,0', '25.4,0', '');
    await page.keyboard.press('Escape');
    await menu(page, 'Edit', /^Drawing preferences/);
    await expect(dlg(page).locator('[data-pref-tab=drawing]')).toHaveAttribute('aria-selected', 'true');
    await dlg(page).locator('[data-pref=unit]').selectOption('in');
    await dlg(page).locator('[data-pref=precision]').selectOption('2');
    await page.screenshot({ path: SHOTS + 'phase13-prefs-drawing.png' });
    await dlg(page).locator('[data-dlg=ok]').click();
    await expect(dlg(page)).toHaveCount(0);
    // A line typed in inches: 2 in long.
    await cmd(page, 'li', '0,1', '@2,0', '');
    await page.keyboard.press('Escape');
    const lens = await page.evaluate(() => {
        const ed = window.__proper2d?.editor;
        const d = ed?.drawing;
        return [...(d?.entities() ?? [])].map((e) => {
            if (e.type !== 'line') return 0;
            const a = d?.point(e.p1), b = d?.point(e.p2);
            return a && b ? Math.hypot(b.x - a.x, b.y - a.y) : 0;
        });
    });
    expect(lens[1]).toBeCloseTo(50.8, 9);
    await page.evaluate(() => {
        const ed = window.__proper2d?.editor;
        ed?.setSelection([...(ed.drawing.entityIds())].slice(0, 1));
    });
    // The property editor shows the first line (25.4 mm long) in inches.
    const values = (): Promise<string[]> => page.evaluate(() => [...document.querySelectorAll<HTMLInputElement>('[data-panel=props] input')]
        .map((i) => i.value));
    await expect.poll(values).toContain('1');
    expect(await values()).not.toContain('25.4');
    await page.keyboard.press('Control+z'); // The line
    await page.keyboard.press('Control+z'); // The preferences
    expect(await page.evaluate(() => window.__proper2d?.editor.drawing.settings.unit)).toBe('mm');
    expect(errors).toEqual([]);
});

test('shortcut editor: Alt+L starts the line tool and shows in the menu; Defaults removes it', async ({ page }) => {
    const errors = await boot(page);
    await menu(page, 'Edit', /^Keyboard shortcuts/);
    await expect(dlg(page).locator('[data-pref-tab=keys]')).toHaveAttribute('aria-selected', 'true');
    await dlg(page).locator('[data-pref=keys-filter]').fill('line');
    await dlg(page).locator('[data-key-set=li]').click();
    await expect(dlg(page).locator('[data-pref=keys-note]')).toContainText('Press the keys');
    await page.keyboard.press('Alt+l');
    await expect(dlg(page).locator('tr[data-cmd=li] .pref-combo')).toHaveText('Alt+L');
    // A key that is reserved is refused with the reason.
    await dlg(page).locator('[data-key-set=li]').click();
    await expect(dlg(page).locator('[data-pref=keys-note]')).toContainText('Press the keys');
    await page.keyboard.press('Control+v');
    await expect(dlg(page).locator('[data-pref=keys-note]')).toContainText('Ctrl+V');
    await page.keyboard.press('Escape'); // Ends the capture, not the dialog
    await expect(dlg(page)).toBeVisible();
    await page.screenshot({ path: SHOTS + 'phase13-prefs-keys.png' });
    await dlg(page).locator('[data-dlg=ok]').click();
    await page.locator('canvas').first().click({ position: { x: 700, y: 400 } });
    await page.keyboard.press('Alt+l');
    await expect.poll(() => page.evaluate(() => window.__proper2d?.editor.tool?.id)).toBe('li');
    await page.keyboard.press('Escape');
    await page.locator('.menu-title', { hasText: 'Draw' }).click();
    await expect(page.getByRole('menuitem', { name: /^Line/ }).first()).toContainText('Alt+L');
    await page.keyboard.press('Escape');
    await menu(page, 'Edit', /^Keyboard shortcuts/);
    await dlg(page).locator('[data-pref=keys-reset]').click();
    await dlg(page).locator('[data-dlg=ok]').click();
    expect(await page.evaluate(() => window.__proper2d?.editor.keys.get('Alt+L'))).toBeUndefined();
    await page.evaluate(() => { localStorage.clear(); });
    expect(errors).toEqual([]);
});

test('closed group from the groups panel: inner constraints hidden, moves as one object', async ({ page }) => {
    const errors = await boot(page);
    await cmd(page, 'li', '0,0', '20,0', '', '', 'li', '20,0', '20,10', '', '');
    await page.keyboard.press('Escape');
    await page.evaluate(() => {
        const ed = window.__proper2d?.editor;
        if (!ed) return;
        const [a, b] = [...ed.drawing.entityIds()];
        ed.drawing.transact('Inner', (tx) => {
            tx.addConstraint({ type: 'hor', l: a ?? 0 });
            tx.addConstraint({ type: 'ver', l: b ?? 0 });
        });
        ed.setSelection([a ?? 0, b ?? 0]);
        ed.changed();
    });
    await page.keyboard.press('Control+g');
    const panel = page.locator('[data-panel=groups]');
    const cons = page.locator('[data-testid=cons-summary]');
    await page.evaluate(() => { window.__proper2d?.editor.setSelection([]); });
    await expect(cons).toContainText('2 constraints');
    await panel.getByRole('button', { name: /^Close group/ }).click();
    await expect(panel.locator('tr[data-group]')).toContainText('(closed)');
    await expect(cons).toContainText('2 hidden in closed groups');
    await page.screenshot({ path: SHOTS + 'phase13-closed-group.png' });
    // Edit inside: the inner constraints show again.
    await panel.locator('tr[data-group] .gname').click();
    await expect.poll(() => page.evaluate(() => window.__proper2d?.editor.selection.size)).toBe(2);
    await panel.locator('tr[data-group] .gname').dblclick();
    await expect.poll(() => page.evaluate(() => window.__proper2d?.editor.editGroup)).not.toBeNull();
    await expect(cons).not.toContainText('hidden');
    await page.evaluate(() => { window.__proper2d?.editor.setEditGroup(null); });
    // Turned by 90 degrees (F5): the inner horizontal constraint turns with the group.
    await page.evaluate(() => {
        const ed = window.__proper2d?.editor;
        ed?.setSelection([...(ed.drawing.entityIds())]);
    });
    await page.locator('canvas').first().hover({ position: { x: 400, y: 300 } });
    await page.keyboard.press('F5');
    await expect.poll(() => page.evaluate(() => window.__proper2d?.editor.drawing.groups()[0]?.rot ?? 0)).toBeGreaterThan(1);
    const st = await page.evaluate(() => {
        const ed = window.__proper2d?.editor;
        const d = ed?.drawing;
        const a = [...(d?.entities() ?? [])][0];
        if (a?.type !== 'line' || !d) return null;
        const p = d.point(a.p1), q = d.point(a.p2);
        return { ang: p && q ? Math.atan2(q.y - p.y, q.x - p.x) * 180 / Math.PI : NaN, rot: (d.groups()[0]?.rot ?? 0) * 180 / Math.PI,
            ok: ed.solve.analysis?.ok };
    });
    expect(st?.ang).toBeCloseTo(90, 6);
    expect(st?.rot).toBeCloseTo(90, 6);
    expect(st?.ok).toBe(true);
    await panel.getByRole('button', { name: /^Open group/ }).click();
    await expect(cons).not.toContainText('hidden');
    expect(errors).toEqual([]);
});
