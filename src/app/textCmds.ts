// Text dialog (owner 2026-12-15, Phase 15): double-click a text (or Edit text with one
// selected) opens its text, font, height and alignment. The drawing shows the text as
// it will be; only OK changes the drawing.

import type { Id, TextEnt } from '../core/types';
import { styleOptions, textWithValues } from '../tools/text';
import { ask } from '../ui/dialog';
import type { Editor } from './editor';

export async function editTextDialog(ed: Editor, id: Id): Promise<boolean> {
    const e = ed.drawing.entity(id);
    if (e?.type !== 'text') return false;
    const d = ed.drawing;
    let values: Record<string, string> = { ...Object.fromEntries(styleOptions(e.text, e, ed).map((o) => [o.key, o.value])), text: e.text };
    const read = (v: Record<string, string>): TextEnt | string => textWithValues(e, v, ed);
    for (;;) {
        const r = await ask({
            title: 'Edit text', text: 'Ctrl+Enter = OK.', side: true, cancel: 'cancel',
            fields: styleOptions(e.text, e, ed).map((o) => ({ key: o.key, label: o.label, value: values[o.key] ?? o.value,
                ...(o.key === 'text' ? { multiline: true } : {}), ...(o.choices ? { options: o.choices } : {}) })),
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
        if (r.button !== 'ok' || typeof t !== 'string') {
            ed.previewEnt = null;
            const ok = r.button === 'ok' && typeof t !== 'string' && ed.drawing === d && d.entity(id) !== undefined
                && ed.runChange('Edit text', (tx) => {
                    tx.updateEntity(id, { text: t.text, font: t.font, fontKind: t.fontKind, height: t.height, angle: t.angle,
                        spacing: t.spacing, lineSpacing: t.lineSpacing, halign: t.halign, valign: t.valign });
                });
            ed.changed();
            return ok;
        }
        ed.message(t, 'error'); // A bad value: the dialog opens again with what was typed
    }
}
