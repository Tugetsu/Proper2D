// Phase 13 performance budget in the browser (SPEC 17): pan and zoom of the 20 000
// segment reference drawing at 30 frames per second or more. The other budgets run in
// Node (npm run test:perf).

import { expect, test } from '@playwright/test';
import { TEST_URL } from '../../playwright.config';

test.use({ viewport: { width: 1600, height: 1000 } });

test('pan and zoom of 20 000 segments: 30 fps or more', { tag: '@perf' }, async ({ page }) => {
    test.setTimeout(120000);
    await page.goto(TEST_URL);
    await expect(page.locator('body')).toHaveAttribute('data-ready', '1', { timeout: 15000 });
    await page.evaluate(() => {
        const h = window.__proper2d;
        if (!h) throw new Error('no hook');
        h.editor.setDrawing(h.lib.referenceDrawing(), 'reference.p2d');
        h.editor.zoomExtents();
        h.editor.changed();
    });
    // Frames while the view moves every frame: whole sheet in view (worst case), then zoomed in.
    const fps = await page.evaluate(async () => {
        const ed = window.__proper2d?.editor;
        if (!ed) throw new Error('no editor');
        const frame = (): Promise<number> => new Promise((r) => { requestAnimationFrame((t) => { r(t); }); });
        const run = async (step: (i: number) => void): Promise<number> => {
            for (let i = 0; i < 5; i++) { step(i); ed.changed(); await frame(); } // Warm up
            const t0 = await frame();
            const n = 60;
            for (let i = 0; i < n; i++) {
                step(i);
                ed.changed();
                await frame();
            }
            return (n * 1000) / (performance.now() - t0);
        };
        const pan = await run((i) => { ed.view.panBy(i % 2 ? 7 : -5, 3); });
        const zoom = await run((i) => { ed.zoomBy(i % 2 ? 1.05 : 1 / 1.04); });
        ed.view.scale *= 8;
        const panIn = await run((i) => { ed.view.panBy(i % 2 ? 7 : -5, 3); });
        return { pan, zoom, panIn };
    });
    console.log('20k segments: pan ' + fps.pan.toFixed(1) + ' fps, zoom ' + fps.zoom.toFixed(1) + ' fps, pan zoomed in '
        + fps.panIn.toFixed(1) + ' fps');
    expect(fps.pan).toBeGreaterThanOrEqual(30);
    expect(fps.zoom).toBeGreaterThanOrEqual(30);
    expect(fps.panIn).toBeGreaterThanOrEqual(30);
});
