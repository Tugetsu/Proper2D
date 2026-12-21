// SVG icons from assets/icons (original drawings, GPL-3.0-or-later), inlined so they
// take the text color (stroke="currentColor").

import { isGroup, nodeAt } from '../app/keytree';

const RAW = import.meta.glob<string>('../../assets/icons/*.svg', { query: '?raw', import: 'default', eager: true });

const ICONS = new Map<string, string>();
for (const [path, svg] of Object.entries(RAW)) {
    const name = /([^/]+)\.svg$/.exec(path)?.[1];
    if (name) ICONS.set(name, svg.trim());
}

// Commands whose symbol has another name.
const COMMAND_ICON: Record<string, string> = {
    sa: 'snap-auto', sf: 'snap-free', sg: 'snap-grid', se: 'snap-end', sm: 'snap-middle', sc: 'snap-center',
    st: 'snap-on', si: 'snap-intersection', su: 'snap-perpendicular', sb: 'snap-tangential', sj: 'snap-bisector', sk: 'snap-reference',
    en: 'restrict-off', 'rot+': 'rot-ccw', 'rot-': 'rot-cw', scaleby: 'sz',
    eo: 'restrict-ortho', eh: 'restrict-h', ev: 'restrict-v', rz: 'relzero',
    sr: 'snap-refpoints', sd: 'snap-distance', el: 'restrict-steps',
    oo: 'undo', uu: 'redo', cp: 'copy', ps: 'paste', gr: 'grid',
};

// Symbols of the groups of the key tree; the others take the one of their first command.
const GROUP_ICON: Record<string, string> = {
    D: 'draw', 'D L': 'cat-line', 'D A': 'cat-arc', 'D C': 'cat-circle', 'D S': 'cat-shape', 'D E': 'cat-ellipse', 'D U': 'cat-spline',
    'D T': 'cat-text', 'D I': 'cat-image', M: 'cat-modify', 'M A': 'align-left', 'M P': 'cat-polyline', 'M L': 'lock',
    C: 'cat-constrain', 'C G': 'cat-constrain', 'C D': 'cat-dimension', S: 'cat-select', N: 'cat-snap', 'N R': 'restrict-ortho',
    L: 'layers', G: 'group', P: 'part', 'P L': 'bl', V: 'view', 'V A': 'panels', 'V Y': 'vd', F: 'open', 'F I': 'import', 'F E': 'export', 'F P': 'print',
    E: 'copy', 'E P': 'prefs', H: 'help',
};

// The symbol of a command: the same in the tools pane and in every menu (Phase 19); null: none.
export function commandIcon(id: string): string | null {
    const name = COMMAND_ICON[id] ?? id;
    return ICONS.has(name) ? name : null;
}

// The symbol of a place in the key tree.
export function nodeIcon(path: readonly string[]): string | null {
    const n = nodeAt(path);
    if (n === null) return null;
    if (!isGroup(n)) return commandIcon(n.cmd);
    const own = GROUP_ICON[path.join(' ')], first = n.items[0];
    return own ?? (first ? nodeIcon([...path, first.key]) : null);
}

// A symbol in front of a menu row; the place stays empty when there is none.
export function RowIcon({ name }: { name: string | null }) {
    return name ? <span class="row-icon"><Icon name={name} /></span> : <span class="row-icon" />;
}

export function Icon({ name }: { name: string }) {
    const svg = ICONS.get(name);
    if (!svg) return <span class="icon icon-missing">{name.slice(0, 2)}</span>;
    // Own asset files only, never user content.
    return <span class="icon" dangerouslySetInnerHTML={{ __html: svg }} />;
}
