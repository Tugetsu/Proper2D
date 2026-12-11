// Phase 0 project setup checks: layout, TypeScript strictness, license files.

import { describe, expect, it } from 'vitest';
import { existsSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';

const root = process.cwd();
const read = (p: string): string => readFileSync(join(root, p), 'utf8');
const isDir = (p: string): boolean => existsSync(join(root, p)) && statSync(join(root, p)).isDirectory();

interface PackageJson {
    name: string;
    license?: string;
    version: string;
    dependencies?: Record<string, string>;
    devDependencies?: Record<string, string>;
    scripts?: Record<string, string>;
}

describe('repository layout (CLAUDE.md)', () => {
    const dirs = ['src/core', 'src/solver', 'src/io', 'src/io/p2d/migrations', 'src/snap', 'src/tools',
        'src/render', 'src/ui', 'src/app', 'tests/unit', 'tests/e2e', 'tests/fixtures', 'assets/icons',
        'prototype'];
    it.each(dirs)('has %s/', (d) => {
        expect(isDir(d)).toBe(true);
    });

    it('keeps the prototype sources', () => {
        for (const f of ['solver.js', 'expr.js', 'model.js', 'dxf.js', 'main.js', 'render.js']) {
            expect(existsSync(join(root, 'prototype/src', f))).toBe(true);
        }
    });

    it('has tolerance module', () => {
        expect(existsSync(join(root, 'src/core/tolerance.ts'))).toBe(true);
    });
});

describe('toolchain config', () => {
    it('tsconfig is strict ES2022', () => {
        const ts = JSON.parse(read('tsconfig.json')) as { compilerOptions: Record<string, unknown> };
        expect(ts.compilerOptions['strict']).toBe(true);
        expect(ts.compilerOptions['target']).toBe('ES2022');
        expect(ts.compilerOptions['module']).toBe('ES2022');
    });

    it('package.json has the documented scripts', () => {
        const pkg = JSON.parse(read('package.json')) as PackageJson;
        for (const s of ['dev', 'build', 'test', 'test:e2e', 'lint', 'check:ascii', 'ci']) {
            expect(pkg.scripts?.[s], s).toBeTruthy();
        }
        expect(pkg.scripts?.['lint']).toContain('eslint');
        expect(pkg.scripts?.['lint']).toContain('tsc --noEmit');
    });

    it('has vite, vitest, eslint and playwright configs', () => {
        for (const f of ['vite.config.ts', 'vitest.config.ts', 'eslint.config.js', 'playwright.config.ts']) {
            expect(existsSync(join(root, f)), f).toBe(true);
        }
        expect(read('playwright.config.ts')).toContain("devices['Desktop Chrome']");
    });
});

describe('license files', () => {
    it('LICENSE is the GPL version 3 text', () => {
        const t = read('LICENSE');
        expect(t).toContain('GNU GENERAL PUBLIC LICENSE');
        expect(t).toContain('Version 3, 29 June 2007');
    });

    it('package.json declares GPL-3.0-or-later', () => {
        const pkg = JSON.parse(read('package.json')) as PackageJson;
        expect(pkg.license).toBe('GPL-3.0-or-later');
    });

    it('docs/DECISIONS.md exists', () => {
        expect(read('docs/DECISIONS.md')).toContain('# Decisions log');
    });

    it('THIRD_PARTY.md lists every direct dependency with installed version and license', () => {
        const pkg = JSON.parse(read('package.json')) as PackageJson;
        const names = [...Object.keys(pkg.dependencies ?? {}), ...Object.keys(pkg.devDependencies ?? {})];
        expect(names.length).toBeGreaterThan(0);
        const rows = new Map<string, string[]>();
        for (const line of read('THIRD_PARTY.md').split('\n')) {
            if (!line.startsWith('| ') || line.startsWith('| Name') || line.startsWith('|---')) continue;
            const cells = line.split('|').slice(1, -1).map((c) => c.trim().replace(/^`|`$/g, ''));
            const name = cells[0];
            if (name) rows.set(name, cells);
        }
        for (const n of names) {
            const row = rows.get(n);
            expect(row, `THIRD_PARTY.md row for ${n}`).toBeDefined();
            const installed = JSON.parse(read(`node_modules/${n}/package.json`)) as PackageJson;
            expect(row?.[1], `${n} version`).toBe(installed.version);
            expect(row?.[2], `${n} license`).toBe(installed.license);
        }
    });
});
