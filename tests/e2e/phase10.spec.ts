// Phase 10 in the real UI: insert an image from a file (IM) and from the clipboard
// (paste event), scale it by two points, set up manual tracing (locked, faded, no
// snapping), auto trace in the Web Worker with the live preview (also the 2000 x 2000 px
// budget with the UI kept responsive), and PDF / PNG export with images.

import { expect, test, type Page } from '@playwright/test';
import { readFileSync } from 'node:fs';
import { TEST_URL } from '../../playwright.config';
import { expectMessage, messages } from './helpers';

const SHOTS = 'tests/e2e/screenshots/';
const PNG = 'tests/fixtures/images/shapes.png';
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
        const p = window.__proper2d?.platform;
        if (p && 'native' in p) p.native = false; // <input> and download fallback
        localStorage.removeItem('proper2d.imageLayer');
        if (!ed) return;
        ed.view.scale = 12;
        ed.view.cx = 35;
        ed.view.cy = 22;
        ed.solve.auto = { coincident: false, on: false, mid: false, hv: false };
        ed.snapMode = 'free';
        ed.changed();
    });
    return errors;
}

async function menu(page: Page, title: string, item: RegExp): Promise<void> {
    await page.locator('.menu-title', { hasText: title }).click();
    await page.getByRole('menuitem', { name: item }).click();
}

// File > Export...: the format first, then its options (0.5.1).
async function exportAs(page: Page, format: string): Promise<void> {
    await menu(page, 'File', /^Export\.\.\./);
    await expect(page.getByRole('dialog')).toContainText('Export the drawing as');
    await page.getByRole('dialog').locator('select').selectOption(format);
    await page.locator('[data-dlg=ok]').click();
}

async function at(page: Page, x: number, y: number): Promise<{ x: number; y: number }> {
    const box = await page.getByTestId('canvas').boundingBox();
    if (!box) throw new Error('no canvas');
    const s = await page.evaluate(([wx = 0, wy = 0]) => window.__proper2d?.editor.view.toScreen({ x: wx, y: wy }), [x, y]);
    return { x: box.x + (s?.x ?? 0), y: box.y + (s?.y ?? 0) };
}

interface Img { id: number; p: { x: number; y: number }; ax: { x: number; y: number }; ay: { x: number; y: number };
    opacity: number; locked: boolean; layer: string; w: number; h: number; data: boolean }

async function images(page: Page): Promise<Img[]> {
    return page.evaluate(() => {
        const d = window.__proper2d?.editor.drawing;
        if (!d) return [];
        return [...d.entities()].flatMap((e) => {
            if (e.type !== 'image') return [];
            const r = d.image(e.image);
            return [{ id: e.id, p: { ...(d.point(e.p) ?? { x: 0, y: 0 }) }, ax: e.ax, ay: e.ay, opacity: e.opacity, locked: e.locked,
                layer: d.layer(e.layer)?.name ?? '', w: r?.w ?? 0, h: r?.h ?? 0, data: r?.data !== null }];
        });
    });
}

// Canvas pixel (RGBA) at a drawing point.
async function pixel(page: Page, x: number, y: number): Promise<number[]> {
    return page.evaluate(([wx = 0, wy = 0]) => {
        const ed = window.__proper2d?.editor;
        const cv = document.querySelector<HTMLCanvasElement>('[data-testid=canvas]');
        if (!ed || !cv) return [];
        const s = ed.view.toScreen({ x: wx, y: wy });
        const k = cv.width / cv.clientWidth;
        return [...(cv.getContext('2d')?.getImageData(Math.round(s.x * k), Math.round(s.y * k), 1, 1).data ?? [])];
    }, [x, y]);
}

// Pastes the fixture PNG through the paste event (Ctrl+V with an image on the clipboard).
async function pasteImage(page: Page, bytes: number[]): Promise<void> {
    await page.evaluate((b) => {
        const dt = new DataTransfer();
        dt.items.add(new File([new Uint8Array(b)], 'image.png', { type: 'image/png' }));
        window.dispatchEvent(new ClipboardEvent('paste', { clipboardData: dt }));
    }, bytes);
}

const fixture = (): number[] => [...readFileSync(PNG)];

// The fixture placed at (10, 10) by pasting: 400 x 200 px at 200 dpi = 50.8 x 25.4 mm.
async function placed(page: Page): Promise<Img> {
    await pasteImage(page, fixture());
    await expect.poll(() => page.evaluate(() => window.__proper2d?.editor.tool?.id)).toBe('im');
    const q = await at(page, 10, 10);
    await page.mouse.move(q.x, q.y);
    await page.mouse.click(q.x, q.y);
    await expect.poll(async () => (await images(page)).length).toBe(1);
    return (await images(page))[0] as Img;
}

test('insert image from a file: size from its dpi, layer "Images", drawn on the canvas', async ({ page }) => {
    const errors = await boot(page);
    const fc = page.waitForEvent('filechooser');
    await menu(page, 'Image', /Insert image/);
    await (await fc).setFiles(PNG);
    const dlg = page.getByRole('dialog');
    await expect(dlg).toContainText('shapes.png: 400 x 200 px, 200 dpi');
    await expect(dlg.locator('[data-field=width]')).toHaveValue('50.8');
    await dlg.locator('[data-field=layer]').selectOption('images');
    await page.screenshot({ path: SHOTS + 'phase10-insert-dialog.png' });
    await page.locator('[data-dlg=ok]').click();
    const q = await at(page, 10, 10);
    await page.mouse.move(q.x, q.y);
    await page.mouse.click(q.x, q.y);
    await expect.poll(async () => (await images(page)).length).toBe(1);
    const im = (await images(page))[0] as Img;
    expect(im).toMatchObject({ p: { x: 10, y: 10 }, ax: { x: 50.8, y: 0 }, layer: 'Images', w: 400, h: 200, data: true });
    expect(im.ay.y).toBeCloseTo(25.4, 9);
    // The black square (pixels 220..300 x 40..120) is dark on screen, the white paper light.
    const sq = { x: 10 + 260 / 400 * 50.8, y: 10 + (1 - 80 / 200) * 25.4 };
    await expect.poll(async () => (await pixel(page, sq.x, sq.y))[0] ?? 255).toBeLessThan(60);
    await expect.poll(async () => (await pixel(page, 10 + 200 / 400 * 50.8, 10 + (1 - 20 / 200) * 25.4))[0] ?? 0).toBeGreaterThan(200);
    await page.evaluate(() => { window.__proper2d?.editor.setSelection([]); });
    await page.screenshot({ path: SHOTS + 'phase10-image-inserted.png' });
    expect(errors).toEqual([]);
});

test('paste an image (Ctrl+V), scale it by two points to a real distance', async ({ page }) => {
    const errors = await boot(page);
    const im = await placed(page);
    expect(im.ax.x).toBeCloseTo(50.8, 9);
    expect(im.layer).toBe('0');
    await page.evaluate((id) => { window.__proper2d?.editor.setSelection([id]); }, im.id);
    await menu(page, 'Image', /Scale by two points/);
    // The square's top edge: pixels (220, 40) and (300, 40) = 80 px = 10.16 mm apart.
    const p = (px: number, py: number): { x: number; y: number } => ({ x: 10 + px / 400 * 50.8, y: 10 + (1 - py / 200) * 25.4 });
    const a = await at(page, p(220, 40).x, p(220, 40).y), b = await at(page, p(300, 40).x, p(300, 40).y);
    await page.mouse.click(a.x, a.y);
    await page.mouse.move(b.x, b.y);
    await page.screenshot({ path: SHOTS + 'phase10-scale-two-points.png' });
    await page.mouse.click(b.x, b.y);
    await expect(page.getByTestId('prompt')).toContainText('real distance');
    await page.keyboard.type('20'); // Goes to the box next to the cursor
    await expect(page.getByTestId('draw-input-value')).toHaveValue('20');
    await page.keyboard.press('Enter');
    await expect.poll(async () => ((await images(page))[0]?.ax.x ?? 0)).toBeCloseTo(50.8 * 20 / 10.16, 3); // Clicks land within 1e-4 mm
    const after = (await images(page))[0] as Img;
    // Scaled about the first point: that point stays.
    const pa = p(220, 40);
    const k = 20 / 10.16;
    expect(after.p.x).toBeCloseTo(pa.x + (10 - pa.x) * k, 3);
    expect(after.p.y).toBeCloseTo(pa.y + (10 - pa.y) * k, 3);
    expect(errors).toEqual([]);
});

test('manual tracing: locked and faded image, not picked, no snapping to it; unlock', async ({ page }) => {
    const errors = await boot(page);
    const im = await placed(page);
    await page.evaluate((id) => { window.__proper2d?.editor.setSelection([id]); }, im.id);
    await menu(page, 'Image', /Set up manual tracing/);
    await expect.poll(async () => (await images(page))[0]?.locked).toBe(true);
    expect((await images(page))[0]?.opacity).toBe(0.5);
    // A click on the image selects nothing.
    const c = await at(page, 30, 20);
    await page.mouse.click(c.x, c.y);
    expect(await page.evaluate(() => window.__proper2d?.editor.selection.size)).toBe(0);
    // Drawing a line near the image corner (60.8, 35.4): auto snap does not catch it.
    await page.evaluate(() => {
        const ed = window.__proper2d?.editor;
        if (!ed) return;
        ed.snapMode = 'auto';
        ed.submit('li');
    });
    const n = await at(page, 60.9, 35.5);
    await page.mouse.move(n.x, n.y);
    const snapped = await page.evaluate(() => window.__proper2d?.editor.snapped?.p ?? null);
    expect(snapped === null || Math.hypot(snapped.x - 60.8, snapped.y - 35.4) > 0.01).toBe(true);
    await page.mouse.click(n.x, n.y);
    const n2 = await at(page, 20, 30);
    await page.mouse.click(n2.x, n2.y);
    await page.keyboard.press('Escape');
    await page.keyboard.press('Escape');
    await page.screenshot({ path: SHOTS + 'phase10-manual-tracing.png' });
    await page.locator('.menu-title', { hasText: 'Modify' }).click();
    await page.getByRole('menuitem', { name: /^Lock/ }).hover();
    await page.getByRole('menuitem', { name: /^Unlock all objects/ }).click();
    await expect.poll(async () => (await images(page))[0]?.locked).toBe(false);
    expect(errors).toEqual([]);
});

test('auto trace: live preview in the worker, options, closed polylines as a group on the chosen layer', async ({ page }) => {
    const errors = await boot(page);
    const im = await placed(page);
    await page.evaluate((id) => { window.__proper2d?.editor.setSelection([id]); }, im.id);
    await menu(page, 'Image', /Trace image/);
    const dlg = page.getByRole('dialog');
    await expect(dlg).toContainText('Trace image');
    await expectMessage(page, 'Trace preview: 4 curves', { timeout: 10000 });
    expect(await page.evaluate(() => window.__proper2d?.editor.tool?.preview().length ?? 0)).toBeGreaterThan(4);
    await page.screenshot({ path: SHOTS + 'phase10-trace-preview.png' });
    // Speckles up to 5000 px: the hole (about 2830 px) and the triangle (2800 px) go.
    await dlg.locator('[data-field=speckle]').fill('5000');
    await expectMessage(page, 'Trace preview: 2 curves', { timeout: 10000 });
    await dlg.locator('[data-field=speckle]').fill('2');
    await dlg.locator('[data-field=arcs]').selectOption('yes');
    await expectMessage(page, 'Trace preview: 4 curves', { timeout: 10000 });
    await dlg.locator('[data-field=threshold]').fill('300');
    await expect(dlg.locator('[data-dlg-note]')).toHaveText('Threshold must be auto or 1..255');
    await dlg.locator('[data-field=threshold]').fill('auto');
    await page.locator('[data-dlg=ok]').click();
    await expectMessage(page, 'Traced 4 closed lines');
    const r = await page.evaluate(() => {
        const d = window.__proper2d?.editor.drawing;
        if (!d) return null;
        const polys = [...d.entities()].flatMap((e) => (e.type === 'polyline' ? [e] : []));
        return {
            polys: polys.length,
            closed: polys.every((e) => e.closed),
            arcs: polys.some((e) => e.segs.some((g) => g.k === 'arc')),
            cubics: polys.some((e) => e.segs.some((g) => g.k === 'cubic')),
            groups: d.groups().map((g) => ({ name: g.name, n: g.members.length })),
            tool: window.__proper2d?.editor.tool?.id,
        };
    });
    expect(r).toMatchObject({ polys: 4, closed: true, arcs: true, cubics: false, groups: [{ name: 'Trace', n: 4 }] });
    expect(r?.tool).not.toBe('imagetrace');
    await page.evaluate(() => { window.__proper2d?.editor.setSelection([]); });
    await page.screenshot({ path: SHOTS + 'phase10-traced.png' });
    expect(errors).toEqual([]);
});

test('performance: a 2000 x 2000 px image traces in < 3 s while the UI keeps drawing frames', async ({ page }) => {
    const errors = await boot(page);
    // A generated scan-like picture: 600 disks and rings plus noise speckles.
    const bytes = await page.evaluate(async () => {
        const cv = document.createElement('canvas');
        cv.width = 2000;
        cv.height = 2000;
        const c = cv.getContext('2d');
        if (!c) return [];
        c.fillStyle = '#fff';
        c.fillRect(0, 0, 2000, 2000);
        c.fillStyle = '#000';
        for (let i = 0; i < 600; i++) {
            const x = (i * 397) % 1900 + 50, y = (i * 211) % 1900 + 50, r = 10 + (i % 35);
            c.beginPath();
            c.arc(x, y, r, 0, 2 * Math.PI);
            if (i % 3 === 0) c.arc(x, y, r / 2, 0, 2 * Math.PI, true);
            c.fill();
        }
        for (let i = 0; i < 3000; i++) c.fillRect((i * 7919) % 2000, (i * 104729) % 2000, 1, 1);
        const blob = await new Promise<Blob | null>((res) => { cv.toBlob(res, 'image/png'); });
        return blob ? [...new Uint8Array(await blob.arrayBuffer())] : [];
    });
    await pasteImage(page, bytes);
    await expect.poll(() => page.evaluate(() => window.__proper2d?.editor.tool?.id)).toBe('im');
    const q = await at(page, 20, 20);
    await page.mouse.click(q.x, q.y);
    await expect.poll(async () => (await images(page))[0]?.w).toBe(2000);
    await page.evaluate(() => {
        const ed = window.__proper2d?.editor;
        const id = [...(ed?.drawing.entities() ?? [])].find((e) => e.type === 'image')?.id;
        if (ed && id) ed.setSelection([id]);
        // Frame gaps while the worker runs (the main thread must stay free).
        const w = window as unknown as { gaps: number[] };
        w.gaps = [];
        let last = performance.now();
        const tick = (t: number): void => {
            w.gaps.push(t - last);
            last = t;
            if (w.gaps.length < 100000) requestAnimationFrame(tick);
        };
        requestAnimationFrame(tick);
    });
    await menu(page, 'Image', /Trace image/);
    await expectMessage(page, /Trace preview: \d+ curves, threshold \d+, \d+ ms/, { timeout: 15000 });
    const log = await messages(page);
    const ms = Number(/Trace preview: \d+ curves, threshold \d+, (\d+) ms/.exec(log)?.[1]);
    const curves = Number(/Trace preview: (\d+) curves/.exec(log)?.[1]);
    expect(curves).toBeGreaterThanOrEqual(200); // Overlapping disks merge
    expect(ms).toBeLessThan(3000);
    const maxGap = await page.evaluate(() => Math.max(...(window as unknown as { gaps: number[] }).gaps.slice(5)));
    expect(maxGap).toBeLessThan(250);
    console.log('2000 x 2000 trace in the worker: ' + curves + ' curves, ' + ms + ' ms; longest frame gap '
        + Math.round(maxGap) + ' ms');
    await page.locator('[data-dlg=cancel]').click();
    expect(errors).toEqual([]);
});

test('PDF and PNG export can include images', async ({ page }) => {
    const errors = await boot(page);
    await placed(page);
    await page.evaluate(() => { window.__proper2d?.editor.setSelection([]); });
    const d1 = page.waitForEvent('download');
    await exportAs(page, 'pdf');
    await expect(page.getByRole('dialog').locator('[data-field=images]')).toHaveValue('yes');
    await page.screenshot({ path: SHOTS + 'phase10-export-pdf-images.png' });
    await page.locator('[data-dlg=ok]').click();
    const pdf = readFileSync(await (await d1).path()).toString('latin1');
    expect(pdf).toContain('/Subtype /Image /Width 400 /Height 200 /ColorSpace /DeviceRGB');
    expect(pdf).toContain('/Im1 Do');
    await expectMessage(page, '1 images');

    const d2 = page.waitForEvent('download');
    await exportAs(page, 'pdf');
    await page.getByRole('dialog').locator('[data-field=images]').selectOption('no');
    await page.locator('[data-dlg=ok]').click();
    expect(readFileSync(await (await d2).path()).toString('latin1')).not.toContain('/Subtype /Image');

    const d3 = page.waitForEvent('download');
    await exportAs(page, 'png');
    await page.getByRole('dialog').locator('[data-field=res]').selectOption('dpi96');
    await page.locator('[data-dlg=ok]').click();
    const png = [...readFileSync(await (await d3).path())];
    // Decode in the page: 50.8 x 25.4 mm at 96 dpi = 192 x 96 px; the square is black.
    const px = await page.evaluate(async (b) => {
        const bmp = await createImageBitmap(new Blob([new Uint8Array(b)], { type: 'image/png' }));
        const cv = document.createElement('canvas');
        cv.width = bmp.width;
        cv.height = bmp.height;
        const c = cv.getContext('2d');
        c?.drawImage(bmp, 0, 0);
        const at = (x: number, y: number): number => c?.getImageData(Math.round(x * bmp.width), Math.round(y * bmp.height), 1, 1).data[0] ?? -1;
        return { w: bmp.width, h: bmp.height, square: at(260 / 400, 80 / 200), paper: at(200 / 400, 20 / 200) };
    }, png);
    expect(px.w).toBe(192);
    expect(px.h).toBe(96);
    expect(px.square).toBeLessThan(60);
    expect(px.paper).toBeGreaterThan(200);
    expect(errors).toEqual([]);
});
