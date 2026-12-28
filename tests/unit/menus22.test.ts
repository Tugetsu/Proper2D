// The Modify menu with submenus and no Arrange menu (owner 2026-12-23).

import { expect, it } from 'vitest';
import { isGroup, keyPathOf, nodeAt } from '../../src/app/keytree';
import { isMenuGroup, menuItems, MENUS } from '../../src/ui/menus';

const modify = MENUS.find((m) => m.label === 'Modify');
const group = (label: string): string[] => modify?.items.filter(isMenuGroup).filter((g) => g.label === label)
    .flatMap(menuItems).map((i) => i.cmd ?? '') ?? [];

it('Arrange is gone; its align commands are in Modify > Align', () => {
    expect(MENUS.map((m) => m.label)).not.toContain('Arrange');
    expect(group('Align').sort()).toEqual(['ae', 'align-bottom', 'align-hcenter', 'align-left', 'align-right', 'align-top',
        'align-vcenter', 'alignlast', 'dist-h', 'dist-v']);
    for (const c of ['mv', 'ro', 'sz', 'scaleby', 'mi']) expect(group('Transform'), c).toContain(c);
    const all = MENUS.flatMap(menuItems).map((i) => i.cmd);
    for (const c of ['rot+', 'rot-', 'group', 'ungroup']) {
        expect(all, c).not.toContain(c);
        expect(keyPathOf(c), c).not.toBeNull(); // Still on their keys
    }
});

it('each submenu is the group of the key tree with that path, with all its commands there', () => {
    const groups = MENUS.flatMap((m) => m.items.filter(isMenuGroup));
    expect(groups.length).toBeGreaterThan(5);
    for (const g of groups) {
        const n = nodeAt(g.path.split(' '));
        if (!n || !isGroup(n)) throw new Error(g.path);
        expect(n.label).toBe(g.label);
        const cmds = n.items.flatMap((i) => (isGroup(i) ? [] : [i.cmd]));
        for (const i of menuItems(g)) expect(cmds, i.label).toContain(i.cmd);
    }
});
