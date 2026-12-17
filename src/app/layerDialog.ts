// Dialog of a layer (Phase 16, as in QCAD): a double-click on its row. The row itself shows
// only what is used all the time.

import { LINETYPE_NAMES, LINEWEIGHTS } from '../core/linetypes';
import { layerPath } from '../core/layers';
import type { Id, Layer } from '../core/types';
import { ask } from '../ui/dialog';
import type { Editor } from './editor';

const CHECKS = [['export', 'Exportable'], ['snap', 'Snappable'], ['frozen', 'Frozen'], ['construction', 'Construction'],
    ['dims', 'Dimensions shown'], ['cons', 'Constraints shown']] as const;
const yes = (v: boolean): string => (v ? 'yes' : 'no');

export async function layerDialog(ed: Editor, id: Id): Promise<void> {
    const l = ed.drawing.layer(id);
    if (!l) return;
    const base = l.name === '0'; // Its name and place are fixed
    let values: Record<string, string> = {
        name: l.name, parent: l.parent === null ? 'none' : String(l.parent), color: l.color, lineweight: String(l.lineweight),
        linetype: l.linetype, export: yes(l.export), snap: yes(l.snap !== false), frozen: yes(l.frozen), construction: yes(l.construction),
        dims: yes(l.dims !== false), cons: yes(l.cons !== false),
    };
    const parents = ed.layerCmds.parentChoices(id).map((p) => ({ id: String(p.id), label: layerPath(ed.drawing, p) }));
    for (;;) {
        const field = (key: string, label: string): { key: string; label: string; value: string } => ({ key, label, value: values[key] ?? '' });
        const r = await ask({
            title: 'Layer "' + l.name + '"', text: '',
            fields: [
                ...(base ? [] : [field('name', 'Name'), { ...field('parent', 'Parent layer'), options: [{ id: 'none', label: 'None' }, ...parents] }]),
                { ...field('color', 'Color'), color: true },
                { ...field('lineweight', 'Line weight'), options: LINEWEIGHTS.map((w) => ({ id: String(w), label: w.toFixed(2) + ' mm' })) },
                { ...field('linetype', 'Line type'), options: LINETYPE_NAMES.map((n) => ({ id: n, label: n })) },
                ...CHECKS.map(([key, label]) => ({ ...field(key, label), check: true })),
            ],
            buttons: [{ id: 'ok', label: 'OK' }, { id: 'cancel', label: 'Cancel' }], cancel: 'cancel',
        });
        if (r.button !== 'ok' || !ed.drawing.layer(id)) return;
        values = { ...values, ...r.values };
        const v = values, on = (k: string): boolean => v[k] === 'yes';
        const patch: Partial<Omit<Layer, 'id'>> = {
            ...(base ? {} : { name: v['name'] ?? l.name, parent: v['parent'] === 'none' ? null : Number(v['parent']) }),
            color: v['color'] ?? l.color, lineweight: Number(v['lineweight']), linetype: v['linetype'] ?? l.linetype,
            export: on('export'), frozen: on('frozen'), construction: on('construction'), snap: on('snap'),
            dims: on('dims'), cons: on('cons'),
        };
        if (ed.updateLayer(id, patch)) {
            ed.changed();
            return;
        }
        // The reason is on the message line; the dialog opens again with what was typed.
    }
}
