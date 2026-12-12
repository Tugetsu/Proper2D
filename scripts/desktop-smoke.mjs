// Desktop smoke test (Windows): starts the built proper2d.exe with WebView2 remote
// debugging and drives it with Playwright over CDP. Checks what only the real shell
// does: start file from the command line, recent files and the recovery record in the
// app data folder, save in place, blocked reload keys, close prompt, quit, solver load
// under the app's Content-Security-Policy. Native dialogs are not driven (manual list in
// docs/TESTING-desktop.md). Run `npm run desktop:build` first, then
// `npm run test:desktop`. Uses (and deletes) the app data folder of the app.

import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { chromium } from '@playwright/test';

const root = path.resolve(import.meta.dirname, '..');
const exe = path.join(root, 'src-tauri', 'target', 'release', process.platform === 'win32' ? 'proper2d.exe' : 'proper2d');
if (process.platform !== 'win32') {
    console.log('desktop smoke: WebView2 CDP is Windows only; on Linux use docs/TESTING-desktop.md');
    process.exit(0);
}
if (!fs.existsSync(exe)) {
    console.error('desktop smoke: build first (npm run desktop:build): ' + exe);
    process.exit(1);
}
const PORT = 9333;
const env = { ...process.env, WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS: '--remote-debugging-port=' + PORT };
const appData = path.join(process.env.APPDATA ?? '', 'io.github.tugetsu.proper2d');
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'p2d-desktop-'));
for (const f of ['part one.p2d', 'broken.p2d']) fs.copyFileSync(path.join(root, 'tests/fixtures/desktop', f), path.join(dir, f));
const file = path.join(dir, 'part one.p2d');
/** @typedef {{ proc: import('node:child_process').ChildProcess, b: import('@playwright/test').Browser,
    p: import('@playwright/test').Page }} Session */

/** @param {number} ms */
const sleep = (ms) => new Promise((r) => { setTimeout(r, ms); });
/** @type {string[]} */
const errors = [];
let failed = 0;
/** @param {string} name @param {boolean | undefined} ok @param {unknown} [detail] */
const check = (name, ok, detail) => {
    console.log((ok ? 'ok   ' : 'FAIL ') + name + (ok || detail === undefined ? '' : ': ' + JSON.stringify(detail)));
    if (!ok) failed++;
};

/** @param {string[]} args @returns {Promise<Session>} */
async function start(args) {
    const proc = spawn(exe, args, { env, stdio: 'ignore' });
    let b;
    for (let i = 0; i < 60 && !b; i++) {
        try { b = await chromium.connectOverCDP('http://127.0.0.1:' + PORT); } catch { await sleep(500); }
    }
    if (!b) throw new Error('no CDP connection to the app');
    let p;
    for (let i = 0; i < 40 && !p; i++) {
        p = b.contexts().flatMap((c) => c.pages())[0];
        if (!p) await sleep(250);
    }
    if (!p) throw new Error('no page in the app window');
    p.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
    p.on('pageerror', (e) => { errors.push(String(e)); });
    await p.waitForFunction(() => document.body.dataset.ready === '1' || !!document.querySelector('.dlg'),
        null, { timeout: 20000 });
    await sleep(300);
    return { proc, b, p };
}
/** @param {Session} s */
async function stop(s) {
    s.proc.kill();
    await s.b.close().catch(() => {});
    await sleep(1200);
}
/** @param {import('node:child_process').ChildProcess} proc @returns {Promise<boolean>} */
const exited = (proc) => new Promise((r) => {
    if (proc.exitCode !== null) r(true);
    proc.on('exit', () => { r(true); });
    setTimeout(() => { r(false); }, 4000);
});
/** @param {import('@playwright/test').Page} p */
const lastMsg = (p) => p.evaluate(() => [...document.querySelectorAll('.msg')].map((m) => m.textContent).at(-1) ?? '');
/** @param {import('@playwright/test').Page} p @param {string} a @param {string} b */
async function line(p, a, b) {
    await p.keyboard.type('li');
    for (const t of [a, b]) {
        await p.keyboard.type(t);
        await p.keyboard.press('Enter');
    }
    await p.keyboard.press('Escape');
    await p.keyboard.press('Escape');
    await sleep(400);
}
// Call a Tauri command inside the app (window.__TAURI_INTERNALS__ is untyped).
/** @param {import('@playwright/test').Page} p @param {string} cmd @param {Record<string, unknown>} args */
const invoke = (p, cmd, args) => p.evaluate(([c, a]) => {
    /** @type {{ __TAURI_INTERNALS__: { invoke(c: unknown, a: unknown): Promise<unknown> } }} */
    const w = /** @type {never} */ (window);
    return w.__TAURI_INTERNALS__.invoke(c, a);
}, [cmd, args]);
const record = () => JSON.stringify({ name: 'lost.p2d', time: Date.now(), text: fs.readFileSync(file, 'utf8') });

fs.rmSync(appData, { recursive: true, force: true });
try {
    // 1. Start file on the command line.
    let s = await start([file]);
    let p = s.p;
    check('desktop platform active', await p.evaluate(() => document.body.dataset.desktop === '1'));
    check('solver loads under the CSP', await p.evaluate(() => document.body.dataset.solver === 'ready'));
    check('start file opened', (await p.title()) === 'part one.p2d - Proper2D', await p.title());
    /** @type {unknown} */
    const recent = JSON.parse(fs.readFileSync(path.join(appData, 'recent.json'), 'utf8'));
    check('start file in recent list', Array.isArray(recent) && recent[0] === file, recent);
    // 2. Save in place.
    const before = fs.readFileSync(file, 'utf8');
    await p.locator('canvas').first().click({ position: { x: 600, y: 300 } });
    await line(p, '0,60', '50,60');
    check('title shows unsaved changes', (await p.title()).startsWith('*'), await p.title());
    await p.keyboard.press('Control+s');
    await sleep(800);
    check('Ctrl+S saves in place', fs.readFileSync(file, 'utf8') !== before && !(await p.title()).startsWith('*'));
    // 3. Reload keys are blocked.
    await p.evaluate(() => { document.body.dataset['marker'] = '1'; });
    await p.keyboard.press('Control+r');
    await p.keyboard.press('F5');
    await sleep(800);
    check('Ctrl+R and F5 do not reload', await p.evaluate(() => document.body.dataset['marker'] === '1'));
    // 4. Window close with unsaved changes asks; Cancel keeps the window.
    await line(p, '0,80', '50,80');
    await invoke(p, 'plugin:window|close', { label: 'main' });
    await sleep(700);
    check('window close asks to save', (await p.locator('.dlg-title').textContent()) === 'Unsaved changes');
    await p.keyboard.press('Escape');
    await sleep(500);
    check('Cancel keeps the window open', s.proc.exitCode === null);
    // 5. Recovery record; Ctrl+Q + Don't save quits and removes it.
    await invoke(p, 'recovery_put', { text: record() });
    check('recovery record in app data', fs.existsSync(path.join(appData, 'recovery.json')));
    await p.keyboard.press('Control+q');
    await sleep(500);
    await p.getByRole('button', { name: 'Don\'t save' }).click();
    check('Ctrl+Q, Don\'t save quits', await exited(s.proc));
    check('quit removes the recovery record', !fs.existsSync(path.join(appData, 'recovery.json')));
    await s.b.close().catch(() => {});
    await sleep(1200);
    // 6. Start with a recovery record: the app offers it.
    fs.writeFileSync(path.join(appData, 'recovery.json'), record());
    s = await start([]);
    p = s.p;
    check('recovery offered at start', (await p.locator('.dlg-text').textContent())?.includes('lost.p2d'));
    await p.getByRole('button', { name: 'Recover' }).click();
    await sleep(300);
    check('recovered drawing is unsaved', (await p.title()) === '*lost.p2d - Proper2D', await p.title());
    await stop(s);
    // 7. Broken and missing start files.
    s = await start([path.join(dir, 'broken.p2d')]);
    check('broken start file: message, empty drawing', (await lastMsg(s.p)).startsWith('Cannot open broken.p2d')
        && (await s.p.title()) === 'untitled.p2d - Proper2D');
    await stop(s);
    s = await start([path.join(dir, 'missing.p2d')]);
    check('missing start file: plain start', (await s.p.title()) === 'untitled.p2d - Proper2D');
    await stop(s);
    check('no console errors', errors.length === 0, errors);
} catch (e) {
    console.error(e);
    failed++;
}
fs.rmSync(dir, { recursive: true, force: true });
console.log(failed ? 'desktop smoke: ' + failed + ' failed' : 'desktop smoke: all passed');
process.exit(failed ? 1 : 0);
