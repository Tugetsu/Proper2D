// The image dialog (Phase 16, owner): double-click an image, locked or not, to set its
// transparency and lock. The image shows the new transparency while the dialog is open.

import { entityName } from '../core/names';
import type { Id, ImageEnt } from '../core/types';
import { ask } from '../ui/dialog';
import type { Editor } from './editor';

export async function imageDialog(ed: Editor, id: Id): Promise<boolean> {
    const d = ed.drawing, e = d.entity(id);
    if (e?.type !== 'image') return false;
    const rec = d.image(e.image);
    // Transparency as typed, 0..100 % -> opacity.
    const read = (v: Record<string, string>): ImageEnt | string => {
        const s = (v['transparency'] ?? '').replace('%', '').trim(), t = Number(s);
        if (s === '' || !(t >= 0 && t <= 100)) return 'Transparency must be 0 to 100 %';
        return { ...e, opacity: 1 - t / 100, locked: v['locked'] === 'yes' };
    };
    let values: Record<string, string> = { transparency: String(Math.round((1 - e.opacity) * 100)), locked: e.locked ? 'yes' : 'no' };
    for (;;) {
        const r = await ask({
            title: entityName(d, id), side: true, cancel: 'cancel',
            text: rec ? rec.name + ', ' + rec.w + ' x ' + rec.h + ' px' : 'The image data is missing',
            fields: [{ key: 'transparency', label: 'Transparency %', value: values['transparency'] ?? '' },
                { key: 'locked', label: 'Locked', value: values['locked'] ?? 'no', check: true }],
            buttons: [{ id: 'ok', label: 'OK' }, { id: 'cancel', label: 'Cancel' }],
            onChange: (v) => {
                const t = read(v);
                if (typeof t !== 'string') ed.previewEnt = t;
                ed.changed();
                return typeof t === 'string' ? t : '';
            },
        });
        values = r.values;
        const t = read(values);
        if (r.button === 'ok' && typeof t === 'string') {
            ed.message(t, 'error');
            continue;
        }
        ed.previewEnt = null;
        const ok = r.button === 'ok' && typeof t !== 'string' && ed.drawing === d && d.entity(id) !== undefined
            && (t.opacity !== e.opacity || t.locked !== e.locked)
            && ed.runChange('Image properties', (tx) => { tx.updateEntity(id, { opacity: t.opacity, locked: t.locked }); });
        ed.setSelection([id]); // A locked image is not left selected
        if (ok && d.entity(id)?.locked) ed.message(entityName(d, id) + ' locked. A double-click opens its properties');
        ed.changed();
        return ok;
    }
}
