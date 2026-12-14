// latest.json for the desktop app's updater (Phase 14): which installer each platform
// downloads, with its signature. The release workflow runs it after the signed build:
//   node scripts/updater-json.mjs <installers folder> <tag, e.g. v0.1.0> <owner/repo> > latest.json
// The signatures (*.sig) come from `tauri build` with createUpdaterArtifacts and the
// private key in TAURI_SIGNING_PRIVATE_KEY.

import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';

// Updater platform of an installer file name; null when it is not an update installer.
// Windows takes the NSIS setup, Linux the AppImage (the .deb / .rpm / .msi are not used
// by the updater).
/** @param {string} name @returns {string | null} */
export function platformOf(name) {
    if (/_x64-setup\.exe$/i.test(name)) return 'windows-x86_64';
    if (/_amd64\.AppImage$/i.test(name)) return 'linux-x86_64';
    return null;
}

/**
 * @typedef {{ signature: string, url: string }} PlatformEntry
 * @param {{ version: string, notes: string, date: string, repo: string, tag: string,
 *   files: { name: string, sig: string }[] }} input Installers that have a signature
 * @returns {{ version: string, notes: string, pub_date: string, platforms: Record<string, PlatformEntry> }}
 */
export function updaterManifest({ version, notes, date, repo, tag, files }) {
    /** @type {Record<string, PlatformEntry>} */
    const platforms = {};
    for (const f of files) {
        const p = platformOf(f.name);
        if (!p) continue;
        const seen = platforms[p];
        if (seen) throw new Error('Two installers for ' + p + ': ' + seen.url + ', ' + f.name);
        platforms[p] = {
            signature: f.sig.trim(),
            url: 'https://github.com/' + repo + '/releases/download/' + tag + '/' + encodeURIComponent(f.name),
        };
    }
    if (Object.keys(platforms).length === 0) throw new Error('No signed installers found');
    return { version, notes, pub_date: date, platforms };
}

/** @param {string} dir @returns {string[]} */
function walk(dir) {
    return readdirSync(dir).flatMap((n) => {
        const p = join(dir, n);
        return statSync(p).isDirectory() ? walk(p) : [p];
    });
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
    const [dir, tag, repo] = process.argv.slice(2);
    if (!dir || !tag || !repo) {
        console.error('Usage: node scripts/updater-json.mjs <installers folder> <tag> <owner/repo>');
        process.exit(2);
    }
    const all = walk(dir);
    const files = all.filter((p) => all.includes(p + '.sig'))
        .map((p) => ({ name: p.split(/[\\/]/).pop() ?? p, sig: readFileSync(p + '.sig', 'utf8') }));
    const m = updaterManifest({
        version: tag.replace(/^v/, ''), notes: 'See https://github.com/' + repo + '/releases/tag/' + tag,
        date: new Date().toISOString(), repo, tag, files,
    });
    process.stdout.write(JSON.stringify(m, null, 2) + '\n');
}
