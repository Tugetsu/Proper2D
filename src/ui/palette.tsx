// Tool palette (left dock, SPEC 3): category buttons; a category button shows the last
// used tool of that category; clicking opens the category's sub-palette. A drawing
// category also starts its last used tool, by default the first one (Line from 2 points
// for Line; owner feedback 2026-12-13, Phase 11); clicking it again keeps it open.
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

function category(id: string, label: string, paths: string[][]): Category {
    const sections = paths.flatMap((p) => sectionsOf(p));
    return { id, label, sections, tools: sections.flatMap((s) => s.tools.map((t) => t.id)) };
}

const M = (k: string): string[] => ['M', k];

export const CATEGORIES: Category[] = [
    category('point', 'Point', [['D', 'P']]),
    category('line', 'Line', [['D', 'L']]),
    category('arc', 'Arc', [['D', 'A']]),
    category('circle', 'Circle', [['D', 'C']]),
    category('ellipse', 'Ellipse', [['D', 'E']]),
    category('spline', 'Spline / Bezier', [['D', 'U']]),
    category('polyline', 'Polyline', [['D', 'Y'], M('P')]),
    category('shape', 'Shape', [['D', 'S']]),
    category('text', 'Text', [['D', 'T']]),
    category('image', 'Image', [['D', 'I']]),
    category('dimension', 'Dimension', [['C', 'D']]),
    category('constrain', 'Constrain', [['C', 'G'], ['C', 'A']]),
    category('modify', 'Modify', [M('T'), M('A'), M('C'), M('O'), M('K'), M('F'), M('B'), M('R'), M('Y'), M('U'), M('E'),
        ['G']]),
    category('info', 'Info', [['I']]),
    category('select', 'Select', [['S']]),
    category('snap', 'Snap', [['N']]),
];

// Categories whose button also starts a tool.
// Not Dimension: its tools act on the selection at once, so a category click would add one.
export const DRAW_CATEGORIES: ReadonlySet<string> = new Set(['point', 'line', 'arc', 'circle', 'ellipse', 'spline',
    'polyline', 'shape', 'text']);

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

export function Palette({ ed, run }: { ed: Editor; run: (id: string) => void }) {
    const [open, setOpen] = useState<string | null>('line');
    const cat = CATEGORIES.find((c) => c.id === open);
    const activeId = ed.tool?.id;
    return (
        <div class="palette" aria-label="Tool palette">
            <div class="pal-grid">
                {CATEGORIES.map((c) => {
                    const last = ed.lastToolOf.get(c.id);
                    const icon = last ? toolIcon(last) : 'cat-' + c.id;
                    return (
                        <button key={c.id} class={'pal-cat' + (open === c.id ? ' open' : '')} disabled={c.tools.length === 0}
                            title={c.label + (c.tools.length ? '' : ' (later phase)')} aria-label={c.label}
                            data-cat={c.id} onMouseDown={(e) => { e.preventDefault(); }}
                            onClick={() => {
                                if (!DRAW_CATEGORIES.has(c.id)) {
                                    setOpen(open === c.id ? null : c.id);
                                    return;
                                }
                                setOpen(c.id);
                                const t = last && c.tools.includes(last) ? last : c.tools[0];
                                if (t && ed.commands.has(t)) run(t);
                            }}>
                            <Icon name={icon} />
                        </button>
                    );
                })}
            </div>
            {cat && (
                <div class="pal-sub" aria-label={cat.label + ' tools'}>
                    <div class="pal-sub-title">{cat.label}</div>
                    {cat.sections.map((sec) => (
                        <div key={sec.keys + sec.title} class="pal-section">
                            {sec.title && cat.sections.length > 1 && (
                                <div class="pal-sec-title">{sec.title}<span class="pal-keys">{sec.keys}</span></div>
                            )}
                            <div class="pal-grid">
                                {sec.tools.map((t) => {
                                    const c = ed.commands.get(t.id);
                                    return (
                                        <button key={t.id + t.keys} class={'pal-tool' + (activeId === t.id ? ' active' : '')}
                                            data-tool={t.id} data-keys={t.keys}
                                            title={(c?.label ?? t.id) + ' (' + t.keys + ')'} aria-label={c?.label ?? t.id}
                                            onMouseDown={(e) => { e.preventDefault(); }}
                                            onClick={() => {
                                                if (cat.id === 'select' || cat.id === 'snap') ed.lastToolOf.set(cat.id, t.id);
                                                run(t.id);
                                            }}>
                                            <Icon name={toolIcon(t.id)} />
                                            <span class="pal-key">{t.keys.slice(-1)}</span>
                                        </button>
                                    );
                                })}
                            </div>
                        </div>
                    ))}
                </div>
            )}
        </div>
    );
}
