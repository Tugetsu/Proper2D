// check:ascii script: detects non-ASCII bytes, skips binaries, passes on the repo.

import { afterAll, describe, expect, it } from 'vitest';
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { DEFAULT_ROOTS, findNonAscii } from '../../scripts/check-ascii.mjs';

const tmp = mkdtempSync(join(tmpdir(), 'p2d-ascii-'));
afterAll(() => { rmSync(tmp, { recursive: true, force: true }); });

describe('check:ascii', () => {
    it('scans src, tests and docs by default', () => {
        expect(DEFAULT_ROOTS).toEqual(['src', 'tests', 'docs']);
    });

    it('accepts pure ASCII', () => {
        const d = join(tmp, 'ok');
        mkdirSync(d);
        writeFileSync(join(d, 'a.ts'), 'const a = \'\\u00B0\'; // degree sign as escape\n');
        expect(findNonAscii([d])).toEqual([]);
    });

    it('reports file, line, column and byte of the first non-ASCII byte', () => {
        const d = join(tmp, 'bad');
        mkdirSync(d);
        writeFileSync(join(d, 'b.md'), 'line one\nangle 90' + String.fromCharCode(0xb0) + '\n', 'utf8');
        const hits = findNonAscii([d]);
        expect(hits).toHaveLength(1);
        expect(hits[0]).toMatchObject({ line: 2, col: 9, byte: 0xc2 }); // UTF-8 of U+00B0 is C2 B0
    });

    it('skips binary files such as PNG', () => {
        const d = join(tmp, 'bin');
        mkdirSync(d);
        writeFileSync(join(d, 'shot.png'), Buffer.from([0x89, 0x50, 0x4e, 0x47]));
        expect(findNonAscii([d])).toEqual([]);
    });

    it('CLI exits 1 on a bad file and 0 on a good one', () => {
        const script = join(process.cwd(), 'scripts/check-ascii.mjs');
        const bad = spawnSync(process.execPath, [script, join(tmp, 'bad')], { encoding: 'utf8' });
        expect(bad.status).toBe(1);
        expect(bad.stderr).toContain('non-ASCII byte 0xC2');
        const good = spawnSync(process.execPath, [script, join(tmp, 'ok')], { encoding: 'utf8' });
        expect(good.status).toBe(0);
    });

    it('the repository itself is clean', () => {
        expect(findNonAscii(DEFAULT_ROOTS)).toEqual([]);
    });
});
