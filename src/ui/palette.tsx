// Tool palette (left dock, SPEC 3): category buttons open the tools of the category. A
// drawing category also starts its first tool (Polyline for Line). The symbols never change
// (owner 2026-12-15, Phase 16), and every symbol shows its key: categories the whole path
// (D C: circle), the tools of an open category the letter that follows.
// Since Phase 14 the categories are parts of the key tree (owner 2026-12-14): the same
// groups, order and letters as the canvas keys (docs/KEYTREE.md).

import { useState } from 'preact/hooks';
import type { Editor } from '../app/editor';
import { isGroup, nodeAt, type KeyNode } from '../app/keytree';
import { hasIcon, Icon } from './icons';

export interface PaletteSection {
    title: string; // Group label ('' for single commands)
    keys: string; // Key path of the group, e.g. "M T"
    tools: { id: string; keys: string }[]; // Command ids with their full key path
}

export interface Category {
    id: string;
    label: string;
    keys: string; // Key path shown on the button
    groups: PaletteGroup[];
    sections: PaletteSection[];
    tools: string[]; // All command ids of the sections, in order
}

// Sections of a key tree node: a leaf is one tool; a group gives a section with its
// leaves, and nested groups give their own sections after it.
function sectionsOf(path: string[]): PaletteSection[] {
    const n: KeyNode | null = nodeAt(path);
    if (n === null) return [];
    if (!isGroup(n)) return [{ title: '', keys: '', tools: [{ id: n.cmd, keys: path.join(' ') }] }];
    const own: PaletteSection = { title: n.label, keys: path.join(' '), tools: [] };
    const nested: PaletteSection[] = [];
    for (const c of n.items) {
        if (isGroup(c)) nested.push(...sectionsOf([...path, c.key]));
        else own.tools.push({ id: c.cmd, keys: [...path, c.key].join(' ') });
    }
    return own.tools.length ? [own, ...nested] : nested;
}

// One part of the key tree in a category. Categories with several parts show a symbol for
// each (Phase 16); a part that is a single command runs it.
export interface PaletteGroup {
    keys: string; // "M T"
    label: string;
    icon: string;
    sections: PaletteSection[];
    cmd: string | null;
}

// Symbols of the groups; the others take the one of their first tool.
const GROUP_ICON: Record<string, string> = { 'M A': 'align-left', 'M P': 'cat-polyline', 'M L': 'lock', G: 'group', 'C G': 'cat-constrain', 'C A': 'ka' };

function groupAt(path: string[]): PaletteGroup {
    const n = nodeAt(path), keys = path.join(' '), sections = sectionsOf(path);
    const first = sections[0]?.tools[0]?.id ?? '';
    return { keys, label: n?.label ?? '', icon: GROUP_ICON[keys] ?? toolIcon(first), sections, cmd: n && !isGroup(n) ? n.cmd : null };
}

function category(id: string, label: string, keys: string, paths: string[][]): Category {
    const groups = paths.map((p) => groupAt(p)), sections = groups.flatMap((g) => g.sections);
    return { id, label, keys, groups, sections, tools: sections.flatMap((s) => s.tools.map((t) => t.id)) };
}

const SNAP_TOOL_ICON: Record<string, string> = {
    sa: 'snap-auto', sf: 'snap-free', sg: 'snap-grid', se: 'snap-end', sm: 'snap-middle', sc: 'snap-center',
    st: 'snap-on', si: 'snap-intersection', su: 'snap-perpendicular', sb: 'snap-tangential', sk: 'snap-reference',
    en: 'restrict-off', 'rot+': 'rot-ccw', 'rot-': 'rot-cw', scaleby: 'sz',
    eo: 'restrict-ortho', eh: 'restrict-h', ev: 'restrict-v', rz: 'relzero',
    sr: 'snap-refpoints', sd: 'snap-distance', el: 'restrict-steps',
};

function toolIcon(id: string): string {
    return SNAP_TOOL_ICON[id] ?? (hasIcon(id) ? id : 'cat-point');
}

const M = (k: string): string[] => ['M', k];

export const CATEGORIES: Category[] = [
    category('point', 'Point', 'D P', [['D', 'P']]),
    category('line', 'Line', 'D L', [['D', 'L']]),
    category('arc', 'Arc', 'D A', [['D', 'A']]),
    category('circle', 'Circle', 'D C', [['D', 'C']]),
    category('ellipse', 'Ellipse', 'D E', [['D', 'E']]),
    category('spline', 'Spline / Bezier', 'D U', [['D', 'U']]),
    category('shape', 'Shape', 'D S', [['D', 'S']]),
    category('text', 'Text', 'D T', [['D', 'T']]),
    category('image', 'Image', 'D I', [['D', 'I']]),
    category('dimension', 'Dimension', 'C D', [['C', 'D']]),
    category('constrain', 'Constrain', 'C', [['C', 'G'], ['C', 'A']]),
    category('modify', 'Modify', 'M', [...'TACOKFPBRYLUE'.split('').map(M), ['G']]),
    category('measure', 'Measure', 'I', [['I']]),
    category('select', 'Select', 'S', [['S']]),
    category('snap', 'Snap', 'N', [['N']]),
];

// Categories whose button also starts a tool: always the first one (owner 2026-12-15: the
// symbols and what they start do not change).
// Not Dimension: its tools act on the selection at once, so a category click would add one.
export const DRAW_CATEGORIES: ReadonlySet<string> = new Set(['point', 'line', 'arc', 'circle', 'ellipse', 'spline', 'shape', 'text', 'measure']);

const noFocus = (e: MouseEvent): void => { e.preventDefault(); };
const letters = (keys: string): string => keys.split(' ').join('');

export function Palette({ ed, run }: { ed: Editor; run: (id: string) => void }) {
    const [open, setOpen] = useState<string | null>('line');
    const [groups, setGroups] = useState<Record<string, string>>({}); // Open group of each category
    const cat = CATEGORIES.find((c) => c.id === open);
    const activeId = ed.tool?.id;
    const many = cat !== undefined && cat.groups.length > 1;
    const group = cat?.groups.find((g) => g.keys === groups[cat.id] && !g.cmd) ?? cat?.groups[0];
    const tool = (t: { id: string; keys: string }) => {
        const c = ed.commands.get(t.id);
        return (
            <button key={t.id + t.keys} class={'pal-tool' + (activeId === t.id ? ' active' : '')} data-tool={t.id} data-keys={t.keys}
                title={(c?.label ?? t.id) + ' (' + t.keys + ')'} aria-label={c?.label ?? t.id}
                onMouseDown={noFocus} onClick={() => { run(t.id); }}>
                <Icon name={toolIcon(t.id)} /><span class="pal-key">{t.keys.slice(-1)}</span>
            </button>
        );
    };
    return (
        <div class="palette" aria-label="Tool palette">
            <div class="pal-grid">
                {CATEGORIES.map((c) => (
                    <button key={c.id} class={'pal-cat' + (open === c.id ? ' open' : '')} title={c.label + ' (' + c.keys + ')'}
                        aria-label={c.label} data-cat={c.id} onMouseDown={noFocus}
                        onClick={() => {
                            if (!DRAW_CATEGORIES.has(c.id)) {
                                setOpen(open === c.id ? null : c.id);
                                return;
                            }
                            setOpen(c.id);
                            const t = c.tools[0];
                            if (t) run(t);
                        }}>
                        <Icon name={'cat-' + c.id} /><span class="pal-key">{letters(c.keys)}</span>
                    </button>
                ))}
            </div>
            {cat && (
                <div class="pal-sub" aria-label={cat.label + ' tools'}>
                    <div class="pal-sub-title">{cat.label}<span class="pal-keys">{cat.keys}</span></div>
                    {many && (
                        <div class="pal-grid pal-groups">
                            {cat.groups.map((g) => (g.cmd ? tool({ id: g.cmd, keys: g.keys }) : (
                                <button key={g.keys} class={'pal-cat' + (group === g ? ' open' : '')} data-group={g.keys}
                                    title={g.label + ' (' + g.keys + ')'} aria-label={g.label} onMouseDown={noFocus}
                                    onClick={() => { setGroups({ ...groups, [cat.id]: g.keys }); }}>
                                    <Icon name={g.icon} /><span class="pal-key">{g.keys.slice(-1)}</span>
                                </button>
                            )))}
                        </div>
                    )}
                    {group?.sections.map((sec) => (
                        <div key={sec.keys + sec.title} class="pal-section">
                            {sec.title && (many || cat.sections.length > 1) && (
                                <div class="pal-sec-title">{sec.title}<span class="pal-keys">{sec.keys}</span></div>
                            )}
                            <div class="pal-grid">{sec.tools.map(tool)}</div>
                        </div>
                    ))}
                </div>
            )}
        </div>
    );
}
