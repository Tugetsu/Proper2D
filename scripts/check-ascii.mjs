// Fails (exit code 1) on any non-ASCII byte in text files under src/, tests/ and docs/.
// Usage: node scripts/check-ascii.mjs [dir ...]

import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative, extname } from 'node:path';
import { fileURLToPath } from 'node:url';

export const DEFAULT_ROOTS = ['src', 'tests', 'docs'];

// Binary files are not text; they are skipped.
const BINARY_EXT = new Set(['.png', '.jpg', '.jpeg', '.gif', '.webp', '.bmp', '.ico', '.wasm', '.dwg', '.pdf',
    '.ttf', '.otf', '.woff', '.woff2', '.zip']);
const SKIP_DIRS = new Set(['node_modules', '.git']);

/**
 * @typedef {{ file: string, line: number, col: number, byte: number }} Hit
 */

/**
 * @param {string} dir
 * @param {string[]} out
 */
function walk(dir, out) {
    for (const name of readdirSync(dir)) {
        const p = join(dir, name);
        const st = statSync(p);
        if (st.isDirectory()) {
            if (!SKIP_DIRS.has(name)) walk(p, out);
        } else if (!BINARY_EXT.has(extname(name).toLowerCase())) {
            out.push(p);
        }
    }
}

/**
 * Returns the first non-ASCII byte of every offending file.
 * @param {string[]} roots directories to scan (missing ones are skipped)
 * @returns {Hit[]}
 */
export function findNonAscii(roots) {
    /** @type {string[]} */
    const files = [];
    for (const r of roots) {
        let st;
        try {
            st = statSync(r);
        } catch {
            continue; // Missing root
        }
        if (st.isDirectory()) walk(r, files);
        else files.push(r);
    }
    /** @type {Hit[]} */
    const hits = [];
    for (const f of files) {
        const buf = readFileSync(f);
        let line = 1;
        let col = 1;
        for (const b of buf) {
            if (b > 0x7f) {
                hits.push({ file: f, line, col, byte: b });
                break;
            }
            if (b === 0x0a) {
                line++;
                col = 1;
            } else {
                col++;
            }
        }
    }
    return hits;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
    const roots = process.argv.length > 2 ? process.argv.slice(2) : DEFAULT_ROOTS;
    const hits = findNonAscii(roots);
    for (const h of hits) {
        const hex = h.byte.toString(16).toUpperCase();
        console.error(`${relative(process.cwd(), h.file)}:${h.line}:${h.col}: non-ASCII byte 0x${hex}`);
    }
    if (hits.length > 0) {
        console.error(`check:ascii failed: ${hits.length} file(s) with non-ASCII bytes`);
        process.exit(1);
    }
    console.log(`check:ascii ok (${roots.join(', ')})`);
}
