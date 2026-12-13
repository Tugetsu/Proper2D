// Tool palette (left dock, SPEC 3): 16 category buttons; a category button shows the
// last used tool of that category; clicking opens the category's sub-palette.

import { useState } from 'preact/hooks';
import type { Editor } from '../app/editor';
import { hasIcon, Icon } from './icons';

export interface Category {
    id: string;
    label: string;
    tools: string[]; // Command ids; empty = arrives in a later phase
}

export const CATEGORIES: Category[] = [
    { id: 'point', label: 'Point', tools: ['po'] },
    { id: 'line', label: 'Line', tools: ['li', 'lh', 'lv', 'la', 'lb', 'lp', 'lg', 'lt1', 'lt2', 'ln', 'lr', 'lo'] },
    { id: 'arc', label: 'Arc', tools: ['ar', 'a3', 'ad', 'a2', 'al', 'ah', 'ao', 'ag', 'an', 'at'] },
    { id: 'circle', label: 'Circle', tools: ['ci', 'cr', 'ca', 'c2', 'c3', 'cd', 'cc', 'cg', 'ct1', 'ctp', 'ct2', 'ctr', 'ct3'] },
    { id: 'ellipse', label: 'Ellipse', tools: ['ep', 'ea', 'ei', 'ed'] },
    { id: 'spline', label: 'Spline / Bezier', tools: ['sp', 'sl', 'ni', 'na', 'nr', 'np', 'bp'] },
    { id: 'polyline', label: 'Polyline', tools: ['py', 'oc', 'og', 'xp', 'oa', 'op', 'od', 'ob', 'ot', 'or', 'ox',
        'arclines', 'os', 'oe', 'oj', 'rv'] },
    { id: 'shape', label: 'Shape', tools: ['re', 'rs', 'r3', 'pg1', 'pg2', 'pg3', 'pg4', 'pt'] },
    { id: 'text', label: 'Text', tools: ['te', 'mt', 'lf', 'fy'] },
    { id: 'image', label: 'Image', tools: [] },
    { id: 'dimension', label: 'Dimension', tools: ['d', 'da', 'dh', 'dv', 'dp', 'dl', 'dr', 'dd', 'dn'] },
    { id: 'constrain', label: 'Constrain', tools: ['kc', 'ko', 'kh', 'kv', 'kp', 'kn', 'kt', 'kg', 'ke', 'km', 'ks', 'kf', 'kx'] },
    { id: 'modify', label: 'Modify', tools: ['mv', 'ro', 'sz', 'mi', 'fh', 'fv', 'rot+', 'rot-', 'mr', 'r2', 'ae', 'ma',
        'ay', 'ac', 'rm', 'tm', 'le', 'ax', 'of', 'oh', 'rn', 'ch', 'mf', 'mb', 'pi', 'md', 'mz', 'di', 'ms', 'd2', 'b2',
        'd3', 'clr', 'ss', 'group', 'ungroup', 'align-left', 'align-hcenter', 'align-right', 'align-top', 'align-vcenter',
        'align-bottom', 'dist-h', 'dist-v'] },
    { id: 'info', label: 'Info', tools: [] },
    { id: 'select', label: 'Select', tools: ['ta', 'tn', 'ti', 'tr'] },
    { id: 'snap', label: 'Snap', tools: ['sa', 'sf', 'sg', 'se', 'sm', 'sc', 'st', 'si', 'su', 'sb', 'sk', 'en', 'eo', 'eh',
        'ev', 'el', 'sr', 'sd', 'sn', 'sh', 'sy', 'sx', 'so', 'px', 'sq', 'rz', 'rl'] },
];

const SNAP_TOOL_ICON: Record<string, string> = {
    sa: 'snap-auto', sf: 'snap-free', sg: 'snap-grid', se: 'snap-end', sm: 'snap-middle', sc: 'snap-center',
    st: 'snap-on', si: 'snap-intersection', su: 'snap-perpendicular', sb: 'snap-tangential', sk: 'snap-reference',
    en: 'restrict-off', 'rot+': 'rot-ccw', 'rot-': 'rot-cw',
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
                            onClick={() => { setOpen(open === c.id ? null : c.id); }}>
                            <Icon name={icon} />
                        </button>
                    );
                })}
            </div>
            {cat && (
                <div class="pal-sub" aria-label={cat.label + ' tools'}>
                    <div class="pal-sub-title">{cat.label}</div>
                    <div class="pal-grid">
                        {cat.tools.map((t) => {
                            const c = ed.commands.get(t);
                            return (
                                <button key={t} class={'pal-tool' + (activeId === t ? ' active' : '')} data-tool={t}
                                    title={(c?.label ?? t) + ' (' + t.toUpperCase() + ')'} aria-label={c?.label ?? t}
                                    onMouseDown={(e) => { e.preventDefault(); }}
                                    onClick={() => {
                                        if (cat.id === 'select' || cat.id === 'snap') ed.lastToolOf.set(cat.id, t);
                                        run(t);
                                    }}>
                                    <Icon name={toolIcon(t)} />
                                </button>
                            );
                        })}
                    </div>
                </div>
            )}
        </div>
    );
}
