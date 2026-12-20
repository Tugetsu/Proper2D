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
    await expect.poll(count).toBeGreaterThan(arcs); // The note may still be the old one for a moment
    await expect(note).toContainText('lines)');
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
    // The new outline can be moved and edited (2026-12-18: the solver ran out of memory)
    const shape = async (): Promise<{ v: { x: number; y: number }[]; miss: number }> => page.evaluate((i) => {
        const d = window.__proper2d?.editor.drawing, e = d?.entity(i);
        if (!d || e?.type !== 'polyline') return { v: [], miss: 1 };
        const at = (p: number): { x: number; y: number } => d.point(p) ?? { x: NaN, y: NaN };
        let miss = 0;
        e.segs.forEach((g, k) => {
            if (g.k !== 'arc') return;
            const a = at(e.v[k] ?? 0), b = at(e.v[(k + 1) % e.v.length] ?? 0), c = at(g.c);
            miss = Math.max(miss, Math.abs(Math.hypot(a.x - c.x, a.y - c.y) - Math.hypot(b.x - c.x, b.y - c.y)));
        });
        return { v: e.v.map(at), miss };
    }, id);
    const before = await shape(), grab = await page.evaluate((p) => window.__proper2d?.editor.view.toScreen(p), before.v[0] ?? { x: 0, y: 0 });
    if (!grab) throw new Error('no point');
    await page.keyboard.press('Escape'); // End the pick tool; the selection stays
    expect(await page.evaluate(() => [...(window.__proper2d?.editor.selection ?? [])])).toEqual([id]);
    await page.mouse.move(box.x + on.x, box.y + on.y);
    await page.mouse.down();
    await page.mouse.move(box.x + on.x + 40, box.y + on.y + 30, { steps: 6 });
    await page.mouse.up();
    const moved = await shape();
    expect(moved.v[0]?.x).not.toBeCloseTo(before.v[0]?.x ?? 0, 3);
    const dx = (moved.v[0]?.x ?? 0) - (before.v[0]?.x ?? 0), dy = (moved.v[0]?.y ?? 0) - (before.v[0]?.y ?? 0);
    moved.v.forEach((p, k) => {
        expect(p.x - (before.v[k]?.x ?? 0)).toBeCloseTo(dx, 6);
        expect(p.y - (before.v[k]?.y ?? 0)).toBeCloseTo(dy, 6);
    });
    // Double-click shows the vertices; one is dragged, its arcs follow
    const v0 = await page.evaluate((p) => window.__proper2d?.editor.view.toScreen(p), moved.v[2] ?? { x: 0, y: 0 });
    if (!v0) throw new Error('no vertex');
    await page.mouse.dblclick(box.x + v0.x, box.y + v0.y);
    expect(await page.evaluate(() => window.__proper2d?.editor.nodesOn)).toBe(true);
    await page.mouse.move(box.x + v0.x, box.y + v0.y);
    await page.mouse.down();
    await page.mouse.move(box.x + v0.x + 25, box.y + v0.y - 20, { steps: 6 });
    await page.mouse.up();
    const edited = await shape();
    expect(Math.hypot((edited.v[2]?.x ?? 0) - (moved.v[2]?.x ?? 0), (edited.v[2]?.y ?? 0) - (moved.v[2]?.y ?? 0))).toBeGreaterThan(1);
    expect(edited.v[5]).toEqual(moved.v[5]);
    expect(edited.miss).toBeLessThan(1e-9);
    await page.screenshot({ path: 'tests/e2e/screenshots/simplify-edited.png' });
    // Explode is in the right-click menu of a polyline
    await page.mouse.click(box.x + v0.x + 25, box.y + v0.y - 20, { button: 'right' });
    await expect(page.getByRole('menu', { name: 'Context menu' }).getByRole('menuitem', { name: /Explode/ })).toBeVisible();
    await page.keyboard.press('Escape');
    for (let k = 0; k < 2; k++) await page.evaluate(() => { window.__proper2d?.editor.drawing.undo(); });
    await page.evaluate(() => { window.__proper2d?.editor.drawing.undo(); window.__proper2d?.editor.changed(); });
    expect(await page.evaluate((i) => { const e = window.__proper2d?.editor.drawing.entity(i); return e?.type === 'polyline' ? e.segs.length : 0; }, id))
        .toBe(600);
    expect(errors).toEqual([]);
});
