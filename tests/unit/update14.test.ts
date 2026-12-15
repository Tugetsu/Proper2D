// Help > Check for updates (owner idea 2026-12-14, Phase 14): the command's flow on the
// desktop (latest, unavailable, available: install after the unsaved-changes prompt),
// the browser version's answer, the latest.json the release workflow publishes, and the
// Tauri configuration (endpoint, signed versions, permissions, release-only signing).

import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { describe, expect, it } from 'vitest';
import { Actions } from '../../src/app/actions';
import { Autosaver, MemoryStore } from '../../src/app/autosave';
import { Editor } from '../../src/app/editor';
import { BrowserPlatform } from '../../src/app/platform';
import { answerDialog, currentDialog } from '../../src/ui/dialog';
import { platformOf, updaterManifest } from '../../scripts/updater-json.mjs';
import { FakeDesktop } from './fakeDesktop';

function setup(): { ed: Editor; pf: FakeDesktop; act: Actions } {
    const ed = new Editor();
    const pf = new FakeDesktop();
    const store = new MemoryStore();
    const act = new Actions(ed, pf, new Autosaver(store, () => ({ drawing: ed.rootDrawing, name: ed.fileName })), store);
    return { ed, pf, act };
}

const tick = (): Promise<void> => new Promise((r) => { setTimeout(r, 0); });

async function answer(id: string): Promise<string> {
    for (let i = 0; i < 20 && !currentDialog(); i++) await tick();
    const d = currentDialog();
    if (!d) throw new Error('no dialog');
    const title = d.title + ': ' + d.text;
    answerDialog(id);
    return title;
}

describe('check for updates (Phase 14)', () => {
    it('latest version: says so', async () => {
        const { pf, act } = setup();
        pf.updateResult = { kind: 'latest', current: '0.2.0' };
        const run = act.checkForUpdates();
        expect(await answer('ok')).toContain('Proper2D 0.2.0 is the latest version.');
        await run;
        expect(pf.installed).toBe(0);
    });

    it('available: shows version and notes; Later does nothing; install asks about unsaved changes first', async () => {
        const { ed, pf, act } = setup();
        pf.updateResult = { kind: 'available', current: '0.1.0', version: '0.2.0', notes: 'Key tree', date: null };
        let run = act.checkForUpdates();
        const text = await answer('later');
        expect(text).toContain('Proper2D 0.2.0 is available (this is 0.1.0)');
        expect(text).toContain('Key tree');
        await run;
        expect(pf.installed).toBe(0);
        // Unsaved drawing: Cancel in the save prompt stops the install.
        ed.submit('li');
        for (const l of ['0,0', '10,0', '', '']) ed.submit(l);
        expect(ed.rootDrawing.dirty).toBe(true);
        run = act.checkForUpdates();
        await answer('install');
        expect(await answer('cancel')).toMatch(/^Unsaved changes/);
        await run;
        expect(pf.installed).toBe(0);
        // Don't save: installs, with progress messages.
        run = act.checkForUpdates();
        await answer('install');
        await answer('discard');
        await run;
        expect(pf.installed).toBe(1);
        const msgs = ed.messages.map((m) => m.text);
        expect(msgs).toContain('Downloading Proper2D 0.2.0: 25 %');
        expect(msgs.at(-1)).toBe('Proper2D 0.2.0 is installed; restarting');
    });

    it('a failed download is reported; a build without the key says why', async () => {
        const { ed, pf, act } = setup();
        pf.updateResult = { kind: 'available', current: '0.1.0', version: '0.2.0', notes: '', date: null };
        pf.installError = 'signature does not match';
        ed.runCommand('update');
        await answer('install');
        for (let i = 0; i < 20 && !ed.messages.some((m) => m.text.includes('signature')); i++) await tick();
        expect(ed.messages.at(-1)).toMatchObject({ level: 'error' });
        expect(ed.messages.at(-1)?.text).toContain('signature does not match');
        pf.updateResult = { kind: 'unavailable', reason: 'This build has no update key' };
        const run = act.checkForUpdates();
        expect(await answer('ok')).toContain('This build has no update key');
        await run;
    });

    it('the browser version answers that a reload gets the latest', async () => {
        const r = await new BrowserPlatform().checkUpdate();
        expect(r).toMatchObject({ kind: 'unavailable' });
        expect(r.kind === 'unavailable' ? r.reason : '').toMatch(/reload/);
    });
});

describe('latest.json for the updater (release workflow)', () => {
    it('Windows NSIS setup and Linux AppImage with their signatures and download URLs', () => {
        expect(platformOf('Proper2D_0.2.0_x64-setup.exe')).toBe('windows-x86_64');
        expect(platformOf('Proper2D_0.2.0_amd64.AppImage')).toBe('linux-x86_64');
        expect(platformOf('Proper2D_0.2.0_x64_en-US.msi')).toBeNull();
        const m = updaterManifest({ version: '0.2.0', notes: 'n', date: '2026-12-14T00:00:00Z', repo: 'Tugetsu/Proper2D',
            tag: 'v0.2.0', files: [{ name: 'Proper2D_0.2.0_x64-setup.exe', sig: 'SIGW\n' },
                { name: 'Proper2D_0.2.0_amd64.AppImage', sig: 'SIGL' }, { name: 'Proper2D_0.2.0_x64_en-US.msi', sig: 'X' }] });
        expect(m).toEqual({ version: '0.2.0', notes: 'n', pub_date: '2026-12-14T00:00:00Z', platforms: {
            'windows-x86_64': { signature: 'SIGW',
                url: 'https://github.com/Tugetsu/Proper2D/releases/download/v0.2.0/Proper2D_0.2.0_x64-setup.exe' },
            'linux-x86_64': { signature: 'SIGL',
                url: 'https://github.com/Tugetsu/Proper2D/releases/download/v0.2.0/Proper2D_0.2.0_amd64.AppImage' },
        } });
        expect(() => updaterManifest({ version: '1', notes: '', date: '', repo: 'a/b', tag: 'v1', files: [] }))
            .toThrow('No signed installers found');
    });

    it('the script reads the installers folder (only signed files count)', () => {
        const dir = mkdtempSync(join(tmpdir(), 'p2d-upd-'));
        try {
            mkdirSync(join(dir, 'nsis'));
            writeFileSync(join(dir, 'nsis', 'Proper2D_0.3.0_x64-setup.exe'), 'exe');
            writeFileSync(join(dir, 'nsis', 'Proper2D_0.3.0_x64-setup.exe.sig'), 'SIG');
            writeFileSync(join(dir, 'Proper2D_0.3.0_amd64.AppImage'), 'not signed');
            const r = spawnSync(process.execPath, ['scripts/updater-json.mjs', dir, 'v0.3.0', 'Tugetsu/Proper2D'], { encoding: 'utf8' });
            expect(r.status, r.stderr).toBe(0);
            const m = JSON.parse(r.stdout) as { version: string; platforms: Record<string, { signature: string }> };
            expect(m.version).toBe('0.3.0');
            expect(Object.keys(m.platforms)).toEqual(['windows-x86_64']);
            expect(m.platforms['windows-x86_64']?.signature).toBe('SIG');
        } finally {
            rmSync(dir, { recursive: true, force: true });
        }
    });
});

describe('Tauri updater configuration', () => {
    const conf = JSON.parse(readFileSync('src-tauri/tauri.conf.json', 'utf8')) as {
        plugins: { updater: { endpoints: string[]; pubkey: string; requireSignedVersion: boolean } };
        bundle: { createUpdaterArtifacts?: boolean };
    };
    it('reads latest.json of the latest GitHub release over HTTPS; signed versions required', () => {
        expect(conf.plugins.updater.endpoints).toEqual(['https://github.com/Tugetsu/Proper2D/releases/latest/download/latest.json']);
        expect(conf.plugins.updater.requireSignedVersion).toBe(true);
        // The owner's public key (2026-12-15); the private key files can never be committed.
        expect(Buffer.from(conf.plugins.updater.pubkey, 'base64').toString('utf8')).toMatch(/^untrusted comment: minisign public key/);
        const ignored = readFileSync('.gitignore', 'utf8').split('\n');
        for (const l of ['*.key', '.tauri/']) expect(ignored).toContain(l);
    });

    it('signing only in release builds; the window may check, install and restart', () => {
        expect(conf.bundle.createUpdaterArtifacts).toBeUndefined(); // Local builds need no private key
        const rel = JSON.parse(readFileSync('src-tauri/tauri.release.conf.json', 'utf8')) as { bundle: { createUpdaterArtifacts: boolean } };
        expect(rel.bundle.createUpdaterArtifacts).toBe(true);
        const cap = JSON.parse(readFileSync('src-tauri/capabilities/default.json', 'utf8')) as { permissions: string[] };
        expect(cap.permissions).toEqual(expect.arrayContaining(['updater:default', 'process:allow-restart']));
        const wf = readFileSync('.github/workflows/desktop.yml', 'utf8');
        expect(wf).toContain('TAURI_SIGNING_PRIVATE_KEY');
        expect(wf).toContain('scripts/updater-json.mjs');
    });
});
