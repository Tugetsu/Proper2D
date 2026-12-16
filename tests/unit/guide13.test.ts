// User guide (Phase 13): docs/USER-GUIDE.md exists, is ASCII, and matches the program: it
// covers every menu and every Phase 13 command, each key path it names exists, and
// it lists every default shortcut and fixed key.

import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { DEFAULT_KEYS } from '../../src/app/keymap';
import { nodeAt } from '../../src/app/keytree';
import { MENUS, type MenuItem } from '../../src/ui/menus';

const guide = readFileSync('docs/USER-GUIDE.md', 'utf8');
const items = MENUS.flatMap((m) => m.items.filter((i): i is MenuItem => i !== 'sep'));

describe('user guide (Phase 13)', () => {
    it('is plain ASCII with LF line endings', () => {
        const bad = Array.from({ length: guide.length }, (_, i) => guide.charCodeAt(i))
            .filter((c) => c !== 10 && c !== 9 && (c < 32 || c > 126));
        expect(bad).toEqual([]);
        expect(guide.includes('\r')).toBe(false);
    });

    it('names every menu and every Phase 13 command', () => {
        for (const m of MENUS) expect(guide, m.label).toContain(m.label);
        const p13 = items.filter((i) => i.phase === 13 && i.cmd !== undefined).map((i) => i.label.replace(/\.\.\.$/, ''));
        expect(p13.length).toBeGreaterThanOrEqual(4);
        for (const l of p13) expect(guide, l).toContain(l);
    });

    it('every key path it names, as (D L L), exists', () => {
        const named = [...guide.matchAll(/\(([A-Z](?: [A-Z0-9])+)(?=[);,])/g)].map((m) => (m[1] ?? '').split(' '));
        expect(named.length).toBeGreaterThan(8);
        for (const p of named) {
            expect(nodeAt(p), p.join(' ')).not.toBeNull();
        }
    });

    it('lists every default shortcut and the fixed keys', () => {
        const keys = guide.slice(guide.indexOf('## 14. Keys'));
        for (const [combo] of DEFAULT_KEYS) expect(keys, combo).toContain(combo);
        for (const k of ['Esc', 'Enter', 'Space', 'Arrows', 'Ctrl+V']) expect(keys, k).toContain(k);
        for (const k of ['Tab', 'Ctrl+V']) expect(guide.slice(guide.indexOf('**Shortcuts**')), k).toContain(k);
    });
});
