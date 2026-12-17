// Phase 0 e2e: PlaneGCS loads in the browser builds; test hook only in dev and test builds.

import { expect, test } from '@playwright/test';
import { DEV_URL, PROD_URL, TEST_URL } from '../../playwright.config';

test('test build: solver loads, hook present, smoke solve', async ({ page }) => {
    const errors: string[] = [];
    page.on('pageerror', (e) => errors.push(e.message));
    page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
    await page.goto(TEST_URL);
    await expect(page.locator('body')).toHaveAttribute('data-solver', 'ready', { timeout: 15000 });
    const hook = await page.evaluate(() => {
        const h = window.__proper2d;
        if (!h) return null;
        return { mode: h.mode, ready: h.solverReady, err: h.solverError, smoke: h.solveSmoke() };
    });
    expect(hook).not.toBeNull();
    expect(hook?.mode).toBe('test');
    expect(hook?.ready).toBe(true);
    expect(hook?.err).toBeNull();
    expect(hook?.smoke.status).toBe(0);
    expect(hook?.smoke.p2.x).toBeCloseTo(25, 6);
    expect(hook?.smoke.p2.y).toBeCloseTo(0, 6);
    expect(hook?.smoke.dof).toBe(0);
    await page.screenshot({ path: 'tests/e2e/screenshots/phase0-test-build.png' });
    expect(errors).toEqual([]);
});

test('production build: solver loads, no test hook', async ({ page }) => {
    const errors: string[] = [];
    page.on('pageerror', (e) => errors.push(e.message));
    page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
    await page.goto(PROD_URL);
    await expect(page.locator('body')).toHaveAttribute('data-solver', 'ready', { timeout: 15000 });
    await expect(page.locator('#solver-state')).toHaveText('Solver ready');
    const hasHook = await page.evaluate(() => '__proper2d' in window);
    expect(hasHook).toBe(false);
    await page.screenshot({ path: 'tests/e2e/screenshots/phase0-prod-build.png' });
    expect(errors).toEqual([]);
});

test('dev server: solver loads, hook present', async ({ page }) => {
    test.setTimeout(90000); // Hundreds of single files while the other tests run: 25 s is usual
    await page.goto(DEV_URL);
    await expect(page.locator('body')).toHaveAttribute('data-solver', 'ready', { timeout: 60000 });
    const hook = await page.evaluate(() => {
        const h = window.__proper2d;
        return h ? { mode: h.mode, smoke: h.solveSmoke() } : null;
    });
    expect(hook?.mode).toBe('development');
    expect(hook?.smoke.status).toBe(0);
    expect(hook?.smoke.p2.x).toBeCloseTo(25, 6);
});
