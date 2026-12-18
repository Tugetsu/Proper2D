// Simplify with an allowance (owner 2026-12-18): M P M on a traced outline opens the dialog, the new
// path shows on the canvas, the note tells the counts, OK makes it one undo step.

import { expect, test } from '@playwright/test';
import { TEST_URL } from '../../playwright.config';

test('M P M: dialog, preview, note, apply and undo', async ({ page }) => {
    const errors: string[] = [];
    page.on('pageerror', (e) => errors.push(e.message));
    await page.goto(TEST_URL);
    await expect(page.locator('body')).toHaveAttribute('data-solver', 'ready');
    // A traced outline: a rounded slot of 600 short segments with a small wobble, a square notch
    const id = await page.evaluate(() => {
        const ed = window.__proper2d?.editor;
        if (!ed) throw new Error('no editor');
        const pts: { x: number; y: number }[] = [];
        let s = 3;
        const z = (): number => { s = (s * 1103515245 + 12345) % 2147483648; return (s / 2147483648 - 0.5) * 0.01; };
        for (let i = 0; i < 300; i++) {
            const a = -Math.PI / 2 + Math.PI * i / 300;
            pts.push({ x: 30 + 15 * Math.cos(a) + z(), y: 20 + 15 * Math.sin(a) + z() });
        }
        for (let i = 0; i < 300; i++) {
            const a = Math.PI / 2 + Math.PI * i / 300;
            pts.push({ x: 10 + 15 * Math.cos(a) + z(), y: 20 + 15 * Math.sin(a) + z() });
        }
        const made = ed.drawing.transact('trace', (tx) => {
            const v = pts.map((p) => tx.addPoint(p.x, p.y));
            return tx.addEntity({ type: 'polyline', v, segs: v.map(() => ({ k: 'line' as const })), closed: true });
        });
        ed.zoomExtents();
        ed.changed();
        return made;
    });
    // Nothing selected: M P M asks for a polyline, a click on it opens the dialog
    await page.getByTestId('canvas').click({ position: { x: 5, y: 5 } });
    await page.keyboard.press('Escape');
    for (const k of ['m', 'p', 'm']) await page.keyboard.press(k);
    const box = await page.getByTestId('canvas').boundingBox();
    const on = await page.evaluate(() => window.__proper2d?.editor.view.toScreen({ x: 45, y: 20 }));
    if (!box || !on) throw new Error('no canvas');
    await page.mouse.click(box.x + on.x, box.y + on.y);
    const note = page.locator('[data-dlg-note]');
    await expect(note).toHaveText(/^1 polyline, 600 segments \u2192 \d+ \(.*\)\. Largest difference 0\.0[0-4]\d* mm\.$/);
    expect(await page.evaluate(() => window.__proper2d?.editor.fitPreview?.length)).toBe(1);
    await page.screenshot({ path: 'tests/e2e/screenshots/simplify-dialog.png' });
    // Lines only shows more pieces; a bad allowance says why
    const count = async (): Promise<number> => Number(/\u2192 (\d+)/.exec(await note.textContent() ?? '')?.[1]);
    const arcs = await count();
    await page.locator('[data-field=kind]').selectOption({ label: 'Lines only' });
    await expect(note).toContainText('lines)');
    expect(await count()).toBeGreaterThan(arcs);
    await page.locator('[data-field=tol]').fill('-1');
    await expect(note).toHaveText('The allowance must be 0 or more');
    expect(await page.evaluate(() => window.__proper2d?.editor.fitPreview)).toBeNull();
    await page.locator('[data-field=tol]').fill('0.05');
    await page.locator('[data-field=kind]').selectOption({ label: 'Lines and arcs' });
    await expect(note).toContainText('arcs');
    await page.locator('[data-dlg=ok]').click();
    await expect(note).toHaveCount(0);
    const after = await page.evaluate((i) => {
        const ed = window.__proper2d?.editor, e = ed?.drawing.entity(i);
        return { segs: e?.type === 'polyline' ? e.segs.length : 0, preview: ed?.fitPreview, sel: [...(ed?.selection ?? [])] };
    }, id);
    expect(after.segs).toBe(arcs);
    expect(after.preview).toBeNull();
    expect(after.sel).toEqual([id]);
    await page.screenshot({ path: 'tests/e2e/screenshots/simplify-applied.png' });
    await page.evaluate(() => { window.__proper2d?.editor.drawing.undo(); window.__proper2d?.editor.changed(); });
    expect(await page.evaluate((i) => { const e = window.__proper2d?.editor.drawing.entity(i); return e?.type === 'polyline' ? e.segs.length : 0; }, id))
        .toBe(600);
    expect(errors).toEqual([]);
});
