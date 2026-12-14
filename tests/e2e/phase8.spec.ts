// Phase 8 in the real UI: create a part from a selection (BC with the dialog), insert
// (BI), edit in place with a double-click (turned instance, dimmed drawing) and in its
// own view, the library panel (browser storage, thumbnails, search, exposed
// parameters, double-click and drag-and-drop insert), a File System Access library
// (OPFS), zip export / import, and the performance target (500 instances of a
// 50-entity part pan / zoom at 30 fps or more).

import { expect, test, type Page } from '@playwright/test';
import { readFileSync } from 'node:fs';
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
        ed.view.scale = 5;
        ed.view.cx = 60;
        ed.view.cy = 30;
        ed.solve.auto = { coincident: false, on: false, mid: false, hv: false };
        ed.snapMode = 'free';
        ed.changed();
    });
    return errors;
}

async function at(page: Page, x: number, y: number): Promise<{ x: number; y: number }> {
    const box = await page.getByTestId('canvas').boundingBox();
    if (!box) throw new Error('no canvas');
    const s = await page.evaluate(([wx = 0, wy = 0]) => window.__proper2d?.editor.view.toScreen({ x: wx, y: wy }), [x, y]);
    return { x: box.x + (s?.x ?? 0), y: box.y + (s?.y ?? 0) };
}

async function click(page: Page, x: number, y: number): Promise<void> {
    const p = await at(page, x, y);
    await page.mouse.click(p.x, p.y);
}

// Screen point of a world point while a part is edited in place (the screen is turned).
async function realClick(page: Page, x: number, y: number): Promise<void> {
    const box = await page.getByTestId('canvas').boundingBox();
    const s = await page.evaluate(([wx = 0, wy = 0]) => {
        const ed = window.__proper2d?.editor;
        return ed ? ed.toReal(ed.view.toScreen({ x: wx, y: wy })) : null;
    }, [x, y]);
    await page.mouse.click((box?.x ?? 0) + (s?.x ?? 0), (box?.y ?? 0) + (s?.y ?? 0));
}

async function cmd(page: Page, ...lines: string[]): Promise<void> {
    const input = page.locator('#cmd-input');
    for (const l of lines) {
        await input.fill(l);
        await input.press('Enter');
    }
}

// A 30 x 10 rectangle with a hole, lower left corner at (10, 20); selects it.
async function rectWithHole(page: Page): Promise<void> {
    await page.evaluate(() => {
        const ed = window.__proper2d?.editor;
        if (!ed) return;
        const ids = ed.drawing.transact('Rect', (tx) => {
            const c = [[10, 20], [40, 20], [40, 30], [10, 30]].map(([x = 0, y = 0]) => tx.addPoint(x, y));
            const lines = c.map((p, i) => tx.addEntity({ type: 'line', p1: p, p2: c[(i + 1) % 4] ?? p }));
            return [...lines, tx.addEntity({ type: 'circle', c: tx.addPoint(18, 25), r: 2.5 })];
        });
        ed.setSelection(ids);
        ed.changed();
    });
}

const types = (page: Page): Promise<string[]> => page.evaluate(() =>
    [...(window.__proper2d?.editor.drawing.entities() ?? [])].map((e) => e.type));

test('BC creates a part through the dialog; BI inserts turned copies; double-click edits in place', async ({ page }) => {
    const errors = await boot(page);
    await rectWithHole(page);
    await cmd(page, 'bc');
    await click(page, 10, 20);
    const dlg = page.getByRole('dialog', { name: 'Create part' });
    await expect(dlg).toBeVisible();
    await dlg.locator('[data-field=name]').fill('Plate');
    await dlg.locator('[data-field=category]').fill('Plates/Small');
    await dlg.locator('[data-dlg=ok]').click();
    await expect.poll(() => types(page)).toEqual(['partRef']);
    // BI: angle 90 from the dialog, two clicks.
    await cmd(page, 'bi');
    const bi = page.getByRole('dialog', { name: 'Insert part' });
    await bi.locator('[data-field=angle]').fill('90');
    await bi.locator('[data-dlg=ok]').click();
    await click(page, 80, 10);
    await click(page, 100, 10);
    await page.keyboard.press('Escape');
    await expect.poll(() => types(page)).toEqual(['partRef', 'partRef', 'partRef']);
    await page.screenshot({ path: SHOTS + 'phase8-instances.png' });
    // Double-click the turned instance at (80, 10): part (15, 0) is at world (80, 25).
    const p = await at(page, 80, 25);
    await page.mouse.dblclick(p.x, p.y);
    await expect.poll(() => page.evaluate(() => window.__proper2d?.editor.partCmds.edit?.mode)).toBe('place');
    await page.screenshot({ path: SHOTS + 'phase8-edit-in-place.png' });
    // Draw a line in the part (screen turned: drawn in part coordinates), then finish.
    await cmd(page, 'li');
    await realClick(page, 0, 0);
    await realClick(page, 15, 5);
    await page.keyboard.press('Escape');
    const drawn = await page.evaluate(() => {
        const d = window.__proper2d?.editor.drawing;
        const l = [...(d?.entities() ?? [])].at(-1);
        return l?.type === 'line' ? [d?.point(l.p1), d?.point(l.p2)].map((p) => [Math.round(p?.x ?? 0), Math.round(p?.y ?? 0)])
            : null;
    });
    expect(drawn).toEqual([[0, 0], [15, 5]]); // Part coordinates, though the screen is turned
    await page.keyboard.press('Escape');
    await page.keyboard.press('Escape');
    await expect.poll(() => page.evaluate(() => window.__proper2d?.editor.partCmds.edit ?? null)).toBeNull();
    const n = await page.evaluate(() => window.__proper2d?.editor.drawing.parts()[0]?.content.entities.length);
    expect(n).toBe(6); // 4 lines, circle, new line
    await page.screenshot({ path: SHOTS + 'phase8-after-edit.png' });
    // Context menu of an instance offers editing in its own view.
    const q = await at(page, 100, 25);
    await page.mouse.click(q.x, q.y);
    await page.mouse.click(q.x, q.y, { button: 'right' });
    await page.getByRole('menuitem', { name: 'Edit part in own view' }).click();
    await expect.poll(() => page.evaluate(() => window.__proper2d?.editor.partCmds.edit?.mode)).toBe('own');
    await page.screenshot({ path: SHOTS + 'phase8-own-view.png' });
    await page.getByRole('menuitem', { name: 'Part' }).click().catch(() => undefined);
    await page.keyboard.press('Escape');
    await page.evaluate(() => window.__proper2d?.editor.partCmds.finish());
    expect(errors).toEqual([]);
});

test('library panel: browser library, thumbnails, search, parameters, double-click and drag insert', async ({ page }) => {
    const errors = await boot(page);
    // A part with an exposed parameter (hole diameter d), exported to the browser library.
    await page.evaluate(async () => {
        const h = window.__proper2d;
        if (!h) return;
        const ed = h.editor;
        ed.drawing.transact('Hole', (tx) => {
            tx.setParams([{ name: 'd', expr: '6' }]);
            const c = tx.addPoint(0, 0);
            tx.addConstraint({ type: 'fix', p: c });
            const circle = tx.addEntity({ type: 'circle', c, r: 3 });
            tx.addConstraint({ type: 'dia', e: circle, expr: 'd', driving: true, label: [3, 3] });
            const sq = [[-5, -5], [5, -5], [5, 5], [-5, 5]].map(([x = 0, y = 0]) => tx.addPoint(x, y));
            const lines = sq.map((p, i) => tx.addEntity({ type: 'line', p1: p, p2: sq[(i + 1) % 4] ?? p }));
            const content = h.lib.contentFromSelection(tx.drawing, [circle, ...lines], { x: 0, y: 0 }).content;
            tx.addPart({ name: 'Hole plate', description: 'Square with a hole', category: 'Holes', tags: ['m6'],
                exposed: ['d'], content, source: null });
            tx.removeEntities([circle, ...lines]);
            tx.setParams([]);
        });
        const lib = h.actions.library;
        const store = lib.manager.stores.find((s) => s.kind === 'browser');
        if (!store) throw new Error('no browser library');
        await lib.exportPart(ed.drawing.parts()[0]?.id ?? 0, store, 'Holes/Hole plate.p2d');
        await lib.refresh();
    });
    await page.getByTestId('tab-library').click();
    const panel = page.getByTestId('library-panel');
    await expect(panel).toBeVisible();
    await panel.getByRole('treeitem', { name: 'Browser library' }).click();
    await expect(panel.getByRole('treeitem', { name: 'Holes' })).toBeVisible();
    const item = panel.locator('.lib-item[data-key="browser|Holes/Hole plate.p2d"]');
    await expect(item).toBeVisible();
    await expect(item.locator('svg path')).toHaveAttribute('d', /M/);
    await panel.getByRole('searchbox').fill('m6');
    await expect(panel.locator('.lib-item')).toHaveCount(2); // The drawing part and the library entry
    await item.click();
    await panel.locator('[data-param=d]').fill('8');
    await page.screenshot({ path: SHOTS + 'phase8-library-panel.png' });
    // Double-click: insert tool with d = 8.
    await item.dblclick();
    await expect.poll(() => page.evaluate(() => window.__proper2d?.editor.tool?.id)).toBe('bi');
    await click(page, 60, 30);
    await page.keyboard.press('Escape');
    // Drag onto the canvas: one more instance at the drop point.
    const target = await at(page, 90, 30);
    const box = await page.getByTestId('canvas').boundingBox();
    await item.dragTo(page.getByTestId('canvas'), { targetPosition: { x: target.x - (box?.x ?? 0), y: target.y - (box?.y ?? 0) } });
    const insts = await page.evaluate(() => {
        const d = window.__proper2d?.editor.drawing;
        return [...(d?.entities() ?? [])].flatMap((e) => (e.type === 'partRef'
            ? [{ part: d?.part(e.part)?.name, x: Math.round(d?.point(e.b)?.x ?? 0), ov: e.overrides }] : []));
    });
    expect(insts).toEqual([
        { part: 'Hole plate', x: 60, ov: { d: '8' } },
        { part: 'Hole plate', x: 90, ov: { d: '8' } },
    ]);
    await page.screenshot({ path: SHOTS + 'phase8-library-insert.png' });
    // Edit the drawing's copy from the panel (own view), then finish.
    await panel.locator('.lib-item[data-key^="d:"]').click();
    await panel.getByRole('button', { name: 'Edit' }).click();
    await expect.poll(() => page.evaluate(() => window.__proper2d?.editor.partCmds.edit?.mode)).toBe('own');
    await page.screenshot({ path: SHOTS + 'phase8-library-edit.png' });
    await page.evaluate(() => window.__proper2d?.editor.commands.get('partfinish')?.run());
    await expect.poll(() => page.evaluate(() => window.__proper2d?.editor.partCmds.edit ?? null)).toBeNull();
    expect(errors).toEqual([]);
});

test('File System Access library (OPFS) and zip export / import', async ({ page }) => {
    const errors = await boot(page);
    const r = await page.evaluate(async () => {
        const h = window.__proper2d;
        if (!h) throw new Error('no hook');
        const ed = h.editor;
        ed.drawing.transact('Part', (tx) => {
            const a = tx.addPoint(0, 0), b = tx.addPoint(20, 0);
            const l = tx.addEntity({ type: 'line', p1: a, p2: b });
            tx.addPart({ name: 'Bar', description: '', category: 'Bars', tags: [], exposed: [],
                content: h.lib.contentFromSelection(tx.drawing, [l], { x: 0, y: 0 }).content, source: null });
            tx.removeEntities([l]);
        });
        const root = await navigator.storage.getDirectory();
        const dir = await root.getDirectoryHandle('p2d-lib-test', { create: true });
        const store = new h.lib.FsaLibrary(dir);
        const lib = h.actions.library;
        lib.manager.stores = [...lib.manager.stores, store];
        await lib.exportPart(ed.drawing.parts()[0]?.id ?? 0, store, 'Bars/Steel/Bar.p2d');
        await lib.refresh();
        const listed = await store.list();
        const steel = await (await dir.getDirectoryHandle('Bars')).getDirectoryHandle('Steel');
        const text = await (await (await steel.getFileHandle('Bar.p2d')).getFile()).text();
        return { listed, head: text.split('\n').slice(0, 5).join('|'), cats: lib.manager.categories(store.id) };
    });
    expect(r.listed).toEqual(['Bars/Steel/Bar.p2d']);
    expect(r.head).toContain('"part": {"name": "Bar"');
    expect(r.cats).toEqual(['Bars', 'Bars/Steel']);
    // Zip export of the browser library (a download), then import it back into it.
    await page.evaluate(async () => {
        const h = window.__proper2d;
        const store = h?.actions.library.manager.stores.find((s) => s.kind === 'browser');
        if (!h || !store) return;
        await h.actions.library.exportPart(h.editor.drawing.parts()[0]?.id ?? 0, store, 'Bars/Bar.p2d');
    });
    const [download] = await Promise.all([
        page.waitForEvent('download'),
        page.evaluate(() => {
            const h = window.__proper2d;
            if (!h) return;
            h.actions.library.manager.stores = h.actions.library.manager.stores.filter((s) => s.kind === 'browser');
            h.editor.commands.get('libzipexport')?.run();
        }),
    ]);
    expect(download.suggestedFilename()).toBe('Browser library.zip');
    const zipPath = await download.path();
    const bytes = readFileSync(zipPath);
    expect(bytes.subarray(0, 4).toString('latin1')).toBe('PK\x03\x04');
    const names = await page.evaluate(async (b64) => {
        const h = window.__proper2d;
        if (!h) return [];
        const bin = Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));
        return (await h.lib.readZip(bin)).map((e) => e.name);
    }, bytes.toString('base64'));
    expect(names).toContain('Bars/Bar.p2d');
    // Import: the file chooser of Import zip.
    const [chooser] = await Promise.all([
        page.waitForEvent('filechooser'),
        page.evaluate(() => window.__proper2d?.editor.commands.get('libzipimport')?.run()),
    ]);
    await chooser.setFiles(zipPath);
    await expect.poll(() => page.evaluate(() => window.__proper2d?.editor.messages.at(-1)?.text))
        .toMatch(/Imported \d+ part file\(s\) into "Browser library"/);
    expect(errors).toEqual([]);
});

// Frame rate: run alone by npm run test:perf (tag @perf, Phase 13).
test('performance: 500 instances of a 50-entity part pan and zoom at 30 fps or more', { tag: '@perf' }, async ({ page }) => {
    const errors = await boot(page);
    const fps = await page.evaluate(async () => {
        const h = window.__proper2d;
        if (!h) throw new Error('no hook');
        const ed = h.editor;
        ed.drawing.transact('Part', (tx) => {
            const ids: number[] = [];
            for (let i = 0; i < 50; i++) {
                const a = i * Math.PI / 25;
                if (i % 5 === 0) ids.push(tx.addEntity({ type: 'circle', c: tx.addPoint(4 * Math.cos(a), 4 * Math.sin(a)), r: 0.8 }));
                else {
                    ids.push(tx.addEntity({ type: 'line', p1: tx.addPoint(6 * Math.cos(a), 6 * Math.sin(a)),
                        p2: tx.addPoint(8 * Math.cos(a), 8 * Math.sin(a)) }));
                }
            }
            const content = h.lib.contentFromSelection(tx.drawing, ids, { x: 0, y: 0 }).content;
            const part = tx.addPart({ name: 'Gear', description: '', category: '', tags: [], exposed: [], content, source: null });
            tx.removeEntities(ids);
            for (let k = 0; k < 500; k++) {
                h.lib.addInstance(tx, part, { x: (k % 25) * 20, y: Math.floor(k / 25) * 20 }, { angle: k * 0.1 });
            }
        });
        ed.zoomExtents();
        ed.changed();
        const frame = (): Promise<number> => new Promise((r) => requestAnimationFrame(r));
        await frame();
        await frame();
        const t0 = performance.now();
        const N = 60;
        for (let i = 0; i < N; i++) {
            if (i % 2) ed.view.panBy(7, 3); else ed.view.zoomAt({ x: 500, y: 400 }, i % 4 ? 1.05 : 1 / 1.05);
            ed.changed();
            await frame();
        }
        return N / ((performance.now() - t0) / 1000);
    });
    const count = await page.evaluate(() => window.__proper2d?.editor.drawing.entityCount);
    expect(count).toBe(500);
    await page.screenshot({ path: SHOTS + 'phase8-perf.png' });
    console.log('phase 8 instances fps: ' + fps.toFixed(1));
    expect(fps).toBeGreaterThanOrEqual(30);
    expect(errors).toEqual([]);
});
