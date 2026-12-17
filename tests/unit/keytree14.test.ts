// Key tree (Phase 14, owner 2026-12-14): the table in src/app/keytree.ts is the grouping
// of docs/KEYTREE.md, letters are unique on every level, every menu command is reachable
// and every leaf runs a registered command.

import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { Actions } from '../../src/app/actions';
import { Autosaver, MemoryStore } from '../../src/app/autosave';
import { Editor } from '../../src/app/editor';
import { isGroup, KEY_TREE, keyLeaves, keyPathOf, nodeAt, type KeyGroup, type KeyNode } from '../../src/app/keytree';
import { MENUS, type MenuItem } from '../../src/ui/menus';
import { FakeDesktop } from './fakeDesktop';

// The tree as docs/KEYTREE.md writes it: "## D - Draw" sections; bullets or one paragraph;
// "X Name: ..." opens a group that runs to the end of its bullet; "X label (code)" is a leaf.
function parseDoc(text: string): KeyNode[] {
    const body = text.slice(text.indexOf('\n## D - Draw'), text.indexOf('\n## Option dialogs'));
    const tok = /\s*([A-Z0-9]) (?:([^,:()]+):|(.+?) \(([a-z0-9+-]+)\)\s*(?:,|$))/y;
    const parse = (t: string): KeyNode[] => {
        const out: KeyNode[] = [];
        const s = t.trim();
        tok.lastIndex = 0;
        while (tok.lastIndex < s.length) {
            const m = tok.exec(s);
            if (!m) throw new Error('parse error at ' + s.slice(tok.lastIndex, tok.lastIndex + 40));
            const [, key = '', group, label = '', cmd = ''] = m;
            if (group !== undefined) {
                const rest = s.slice(tok.lastIndex);
                out.push({ key, label: group.trim(), items: parse(rest) });
                return out;
            }
            out.push({ key, label: label.trim(), cmd });
        }
        return out;
    };
    return body.split('\n## ').slice(1).map((sec) => {
        const nl = sec.indexOf('\n');
        const head = /^([A-Z]) - (.+?)(?: \(([a-z]+)\))?$/.exec(sec.slice(0, nl));
        if (head?.[3]) return { key: head[1] ?? '', label: head[2] ?? '', cmd: head[3] }; // Starts its command at once
        const lines = sec.slice(nl + 1).trim().replace(/\n {2}/g, ' ').split('\n');
        const items = lines[0]?.startsWith('- ') ? lines.flatMap((l) => parse(l.slice(2))) : parse(lines.join(' '));
        return { key: head?.[1] ?? '', label: head?.[2] ?? '', items };
    });
}

// Same shape for comparing: keys, commands and lower-case labels.
function shape(n: KeyNode): unknown {
    return isGroup(n) ? { key: n.key, label: n.label.toLowerCase(), items: n.items.map(shape) }
        : { key: n.key, label: n.label.toLowerCase(), cmd: n.cmd };
}

describe('key tree (Phase 14)', () => {
    it('matches docs/KEYTREE.md', () => {
        const doc = parseDoc(readFileSync('docs/KEYTREE.md', 'utf8'));
        expect(KEY_TREE.items.map(shape)).toEqual(doc.map(shape));
    });

    it('every level has unique one-character keys; every group has entries', () => {
        const check = (g: KeyGroup, where: string): void => {
            const keys = g.items.map((c) => c.key);
            expect(new Set(keys).size, where).toBe(keys.length);
            for (const c of g.items) {
                expect(c.key, where).toMatch(/^[A-Z0-9]$/);
                if (isGroup(c)) {
                    expect(c.items.length, where + ' ' + c.key).toBeGreaterThan(0);
                    check(c, where + ' ' + c.key);
                }
            }
        };
        check(KEY_TREE, 'top');
        for (const g of KEY_TREE.items) expect((isGroup(g) || g.cmd === 'measure') && /^[A-Z]$/.test(g.key)).toBe(true); // Letters open groups
    });

    it('every menu command is reachable; every leaf is a registered command', () => {
        const leaves = new Set(keyLeaves().map((l) => l.leaf.cmd));
        const menuCmds = MENUS.flatMap((m) => m.items.filter((i): i is MenuItem => i !== 'sep'))
            .map((i) => i.cmd).filter((c): c is string => c !== undefined);
        for (const c of menuCmds) expect(leaves.has(c), c).toBe(true);
        const ed = new Editor();
        const store = new MemoryStore();
        new Actions(ed, new FakeDesktop(), new Autosaver(store, () => ({ drawing: ed.rootDrawing, name: ed.fileName })), store);
        for (const c of leaves) expect(ed.commands.has(c), c).toBe(true);
    });

    it('paths: M T R is rotate, M T M move, M O offset; keyPathOf gives the first path', () => {
        expect(nodeAt(['M', 'T', 'R'])).toMatchObject({ cmd: 'ro' });
        expect(nodeAt(['m', 't', 'm'])).toMatchObject({ cmd: 'mv' });
        expect(nodeAt(['M', 'O'])).toMatchObject({ cmd: 'of' });
        expect(nodeAt(['D', 'C', 'T', '3'])).toMatchObject({ cmd: 'ct3' });
        expect(nodeAt(['Q'])).toBeNull();
        expect(keyPathOf('ro')).toBe('MTR');
        expect(keyPathOf('duplicate')).toBe('ED'); // Not in Modify since Phase 19
        expect(nodeAt(['M', 'C'])?.label).toBe('Pattern');
        expect(keyPathOf('nope')).toBeNull();
    });
});
