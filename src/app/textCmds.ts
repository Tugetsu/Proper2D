// Text dialog (owner 2026-12-15, Phase 15): double-click a text (or Edit text with one
// selected) opens its text, font, height and alignment. The drawing shows the text as
// it will be; only OK changes the drawing.

import type { Id, TextEnt } from '../core/types';
import { keepFont, styleOptions, textFromField, textToField, textWithValues } from '../tools/text';
import { hasSmart, shownText, smartProblem } from '../core/smartText';
import { ask } from '../ui/dialog';
import type { Editor } from './editor';

// Under the text box: what is wrong with a smart text, else (`shows`) what the text will show.
function smartNote(ed: Editor, text: string, shows: boolean): string {
    const p = smartProblem(ed.drawing, text);
    if (p !== null) return p;
    return shows && hasSmart(text) ? 'Shows: ' + shownText(ed.drawing, text) : '';
}

// The Text tool just started: its text and style; OK goes on to the insert point.
export async function newTextDialog(ed: Editor): Promise<void> {
    const tool = ed.tool;
    if (!tool?.takesText()) return;
    const opts = tool.options();
    ed.refreshTexts();
    const smart = ed.smartItems();
    let values = Object.fromEntries(opts.map((o) => [o.key, o.key === 'text' ? textFromField(o.value) : o.value]));
    for (;;) {
        const r = await ask({
            title: 'Text', text: 'Ctrl+Enter = OK. Then click the place of the text.', side: true, cancel: 'cancel',
            fields: opts.map((o) => ({ key: o.key, label: o.label, value: values[o.key] ?? o.value, ...(o.kind === 'number' ? { expr: true } : {}),
                ...(o.key === 'text' ? { multiline: true, smart } : {}), ...(o.choices ? { options: o.choices } : {}), ...(o.font ? { font: true } : {}) })),
            buttons: [{ id: 'ok', label: 'OK' }, { id: 'cancel', label: 'Cancel' }],
            onChange: (v) => smartNote(ed, v['text'] ?? '', true),
        });
        if (ed.tool !== tool) return;
        if (r.button !== 'ok') {
            ed.exitTool();
            return;
        }
        values = r.values;
        let err = values['text']?.trim() ? null : 'Text must not be empty';
        for (const o of opts) {
            const v = values[o.key] ?? '';
            if (o.key !== 'text' && v !== o.value) err ??= tool.setOption(o.key, v);
        }
        if (err === null) {
            tool.setOption('text', textToField(values['text'] ?? ''));
            ed.refreshSnap();
            return;
        }
        ed.message(err, 'error'); // The dialog opens again with what was typed
    }
}

export async function editTextDialog(ed: Editor, id: Id): Promise<boolean> {
    const e = ed.drawing.entity(id);
    if (e?.type !== 'text') return false;
    const d = ed.drawing;
    let values: Record<string, string> = { ...Object.fromEntries(styleOptions(e.text, e, ed).map((o) => [o.key, o.value])), text: e.text };
    ed.refreshTexts();
    const smart = ed.smartItems();
    const read = (v: Record<string, string>): TextEnt | string => textWithValues(e, v, ed);
    for (;;) {
        const r = await ask({
            title: 'Edit text', text: 'Ctrl+Enter = OK.', side: true, cancel: 'cancel',
            fields: styleOptions(e.text, e, ed).map((o) => ({ key: o.key, label: o.label, value: values[o.key] ?? o.value,
                ...(o.kind === 'number' ? { expr: true } : {}),
                ...(o.key === 'text' ? { multiline: true, smart } : {}), ...(o.choices ? { options: o.choices } : {}), ...(o.font ? { font: true } : {}) })),
            buttons: [{ id: 'ok', label: 'OK' }, { id: 'cancel', label: 'Cancel' }],
            onChange: (v) => {
                const t = read(v);
                if (typeof t !== 'string') ed.previewEnt = t;
                ed.changed();
                return typeof t === 'string' ? t : smartNote(ed, t.text, false);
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
                    keepFont(tx, t);
                });
            ed.changed();
            return ok;
        }
        ed.message(t, 'error'); // A bad value: the dialog opens again with what was typed
    }
}
