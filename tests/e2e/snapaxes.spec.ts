// Drawing a line with the mouse: auto snap finds the X and Y axes (owner 2026-12-17).

import { expect, test } from '@playwright/test';
import { TEST_URL } from '../../playwright.config';
import { submit } from './helpers';

test('a line drawn near the axes ends on them, square to them where it can', async ({ page }) => {
    await page.goto(TEST_URL);
    await expect(page.locator('body')).toHaveAttribute('data-solver', 'ready');
    const at = async (x: number, y: number, dx = 0, dy = 0): Promise<[number, number]> => {
        const box = await page.getByTestId('canvas').boundingBox();
        const p = await page.evaluate(([a, b]) => window.__proper2d?.editor.view.toScreen({ x: a ?? 0, y: b ?? 0 }), [x, y]);
        if (!p || !box) throw new Error('no canvas');
        return [box.x + p.x + dx, box.y + p.y + dy];
    };
    await submit(page, 'li', '23.3,21.7'); // Not a grid place
    await page.mouse.move(...await at(23.3, 0, 4, -5)); // Pixels beside the foot on the X axis
    await page.screenshot({ path: 'tests/e2e/screenshots/snapaxes-perpendicular.png' });
    expect(await page.evaluate(() => window.__proper2d?.editor.snapped?.type)).toBe('perpendicular');
    await page.mouse.click(...await at(23.3, 0, 4, -5));
    await page.mouse.click(...await at(0, 13.4, 5, 0)); // Beside the Y axis, between grid points
    await page.keyboard.press('Escape');
    const ends = await page.evaluate(() => {
        const d = window.__proper2d?.editor.drawing;
        return [...(d?.entities() ?? [])].flatMap((e) => (e.type === 'line' ? [d?.point(e.p1), d?.point(e.p2)] : []));
    });
    expect(ends).toHaveLength(4);
    expect(ends[1]?.x).toBeCloseTo(23.3, 6);
    expect(ends[1]?.y).toBeCloseTo(0, 6);
    expect(ends[3]?.x).toBeCloseTo(0, 6);
    // Nothing is tied to the axes by itself (decision of 2026-12-16).
    expect(await page.evaluate(() => window.__proper2d?.editor.drawing.constraints().map((c) => c.type))).not.toContain('on');
});
