// Modal dialogs: ask() shows a message with buttons (and optionally one choice field)
// and resolves with the pressed button id and the field value.

import { useEffect, useRef, useState } from 'preact/hooks';
import { DimPicture } from './dimpicture';
import { FontSelect } from './fontselect';
import { ListSelect } from './listselect';
import type { SmartItem } from '../core/smartText';

export interface DialogSpec {
    title: string;
    text: string;
    buttons: { id: string; label: string }[];
    cancel: string; // Button id returned for Esc
    field?: { label: string; options: { id: string; label: string }[]; value: string };
    // More fields (text inputs, or choices with options), returned in `values` by key.
    // `check`: a check box, 'yes' or 'no'; `color`: a color (#rrggbb); `expr`: an expression
    // (suggestions while typing); `font`: the options are fonts; `smart`: the smart texts that can
    // be put into a multiline text.
    fields?: { key: string; label: string; value: string; options?: readonly { id: string; label: string }[]; multiline?: boolean;
        check?: boolean; color?: boolean; expr?: boolean; font?: boolean; smart?: readonly SmartItem[] }[];
    // Called with the field values when the dialog opens and after every change (live
    // preview); the text it returns (if any) is shown under the fields.
    onChange?: (values: Record<string, string>) => string | undefined;
    // One of several ways, as a list with a picture of the chosen one; returned in `values`.
    choices?: { key: string; value: string; options: readonly { id: string; label: string }[]; picture: 'circles' | 'point' | 'line' };
    side?: boolean; // At the right edge with a clear backdrop, so the canvas stays visible
}

export interface DialogResult {
    button: string;
    value: string;
    values: Record<string, string>;
}

interface Pending {
    spec: DialogSpec;
    resolve: (r: DialogResult) => void;
}

let current: Pending | null = null;
const queue: Pending[] = [];
const listeners = new Set<() => void>();

function setCurrent(p: Pending | null): void {
    current = p;
    for (const fn of [...listeners]) fn();
}

export function ask(spec: DialogSpec): Promise<DialogResult> {
    return new Promise((resolve) => {
        const p = { spec, resolve };
        if (current) queue.push(p); else setCurrent(p);
    });
}

export function dialogOpen(): boolean {
    return current !== null;
}

// The open dialog's spec (tests and the test hook).
export function currentDialog(): DialogSpec | null {
    return current?.spec ?? null;
}

// Answer the open dialog as if a button was pressed (tests and the test hook).
export function answerDialog(button: string, value?: string, values?: Record<string, string>): void {
    if (current) {
        close({ button, value: value ?? current.spec.field?.value ?? '', values: { ...initialValues(current.spec), ...values } });
    }
}

function initialValues(s: DialogSpec): Record<string, string> {
    return { ...(s.choices ? { [s.choices.key]: s.choices.value } : {}), ...Object.fromEntries((s.fields ?? []).map((f) => [f.key, f.value])) };
}

function close(r: DialogResult): void {
    const p = current;
    setCurrent(queue.shift() ?? null);
    p?.resolve(r);
}

export function DialogHost() {
    const [p, setP] = useState<Pending | null>(current);
    useEffect(() => {
        const fn = (): void => { setP(current); };
        listeners.add(fn);
        fn();
        return () => { listeners.delete(fn); };
    }, []);
    // One body per dialog (keyed), so the field starts with its value in the first render.
    return p ? <DialogBody key={seqOf(p)} spec={p.spec} /> : null;
}

const seqs = new WeakMap<Pending, number>();
let nextSeq = 1;
function seqOf(p: Pending): number {
    let n = seqs.get(p);
    if (n === undefined) {
        n = nextSeq++;
        seqs.set(p, n);
    }
    return n;
}

// Puts a smart text at the cursor of the dialog's text box `field` (nothing in it is replaced: the
// whole text is selected when the dialog opens).
function InsertSmart({ field, items }: { field: string; items: readonly SmartItem[] }) {
    const box = useRef<HTMLDivElement>(null);
    const insert = (code: string): void => {
        const el = box.current?.closest('.dlg')?.querySelector<HTMLTextAreaElement>('textarea[data-field="' + field + '"]');
        if (!el) return;
        const at = el.selectionEnd;
        el.setRangeText(code, at, at, 'end');
        el.dispatchEvent(new InputEvent('input', { bubbles: true, inputType: 'insertReplacementText' }));
        el.focus();
    };
    return (
        <div class="dlg-field dlg-smart" ref={box}>
            <ListSelect label="Smart texts" value="" shown="Insert smart text" title="Date, last save, file name, parameters ... (or type = in the text)"
                width={380} data={{ 'data-smart-insert': '' }} onChange={insert}
                items={items.map((s) => ({ id: s.code, text: s.label, data: { 'data-smart-item': s.code },
                    row: () => <span class="smart-row"><span>{s.label}{s.value ? ': ' + s.value : ''}</span><code>{s.code}</code></span> }))} />
        </div>
    );
}

function DialogBody({ spec: s }: { spec: DialogSpec }) {
    const [value, setValue] = useState(s.field?.value ?? '');
    const [values, setValues] = useState<Record<string, string>>(() => initialValues(s));
    const first = useRef<HTMLButtonElement>(null);
    const firstChoice = useRef<HTMLInputElement>(null);
    const firstInput = useRef<HTMLInputElement & HTMLTextAreaElement>(null);
    useEffect(() => {
        if (firstChoice.current) firstChoice.current.focus(); // The arrow keys go through them
        else if (firstInput.current) {
            firstInput.current.focus();
            firstInput.current.select();
        } else first.current?.focus();
    }, []);
    const onKey = (e: KeyboardEvent): void => {
        if (e.key === 'Escape') {
            e.preventDefault();
            e.stopPropagation();
            close({ button: s.cancel, value, values });
        } else if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) {
            e.preventDefault();
            close({ button: s.buttons[0]?.id ?? s.cancel, value, values });
        } else if (e.key === 'Enter' && e.target instanceof HTMLInputElement && (e.target.type === 'text' || e.target.type === 'radio')) {
            e.preventDefault();
            close({ button: s.buttons[0]?.id ?? s.cancel, value, values });
        }
    };
    const [note, setNote] = useState<string | undefined>(undefined);
    useEffect(() => { setNote(s.onChange?.(values)); }, [values]);
    const set = (k: string, v: string): void => { setValues((o) => ({ ...o, [k]: v })); };
    let firstText = true;
    return (
        <div class={s.side ? 'dlg-back dlg-side' : 'dlg-back'} onKeyDown={onKey}>
            <div class="dlg" role="dialog" aria-label={s.title}>
                <div class="dlg-title">{s.title}</div>
                {s.text ? <div class="dlg-text">{s.text}</div> : <div class="dlg-gap" />}
                {s.field && (
                    <label class="dlg-field">{s.field.label}{' '}
                        <select value={value} onChange={(e) => { setValue((e.target as HTMLSelectElement).value); }}>
                            {s.field.options.map((o) => <option key={o.id} value={o.id}>{o.label}</option>)}
                        </select>
                    </label>
                )}
                {s.choices && (
                    <div class="dlg-choices">
                        <div role="radiogroup" aria-label={s.title}>
                            {s.choices.options.map((o) => {
                                const key = s.choices?.key ?? '', on = values[key] === o.id;
                                return (
                                    <label key={o.id}>
                                        <input type="radio" name={key} value={o.id} checked={on} ref={on ? firstChoice : undefined}
                                            onChange={() => { set(key, o.id); }} /> {o.label}
                                    </label>
                                );
                            })}
                        </div>
                        <DimPicture kind={s.choices.picture} part={Number(values[s.choices.key] ?? 0)} />
                    </div>
                )}
                {(s.fields ?? []).map((f) => {
                    const text = !f.options && !f.check && !f.color, isFirst = text && firstText;
                    if (text) firstText = false;
                    const field = (
                        <label key={f.key} class={'dlg-field' + (f.check ? ' dlg-check' : '')}>{f.label}{' '}
                            {f.check ? <input type="checkbox" data-field={f.key} checked={values[f.key] === 'yes'}
                                onChange={(e) => { set(f.key, (e.target as HTMLInputElement).checked ? 'yes' : 'no'); }} />
                                : f.color ? <input type="color" data-field={f.key} value={values[f.key] ?? '#ffffff'}
                                    onInput={(e) => { set(f.key, (e.target as HTMLInputElement).value); }} />
                            : f.options && f.font
                                ? <FontSelect value={values[f.key] ?? ''} data={{ 'data-field': f.key }}
                                    onChange={(v) => { set(f.key, v); }} />
                            : f.options
                                ? <select data-field={f.key} value={values[f.key] ?? ''}
                                    onChange={(e) => { set(f.key, (e.target as HTMLSelectElement).value); }}>
                                    {f.options.map((o) => <option key={o.id} value={o.id}>{o.label}</option>)}
                                </select>
                                : f.multiline ? <textarea data-field={f.key} {...(f.smart ? { 'data-smart': '' } : {})} ref={isFirst ? firstInput : undefined} rows={4}
                                    value={values[f.key] ?? ''}
                                    onInput={(e) => { set(f.key, (e.target as HTMLTextAreaElement).value); }} />
                                : <input type="text" data-field={f.key} {...(f.expr ? { 'data-expr': '' } : {})} ref={isFirst ? firstInput : undefined}
                                    value={values[f.key] ?? ''}
                                    onInput={(e) => { set(f.key, (e.target as HTMLInputElement).value); }} />}
                        </label>
                    );
                    return f.smart ? [field, <InsertSmart key={f.key + '-smart'} field={f.key} items={f.smart} />] : field;
                })}
                {note !== undefined && <div class="dlg-text" data-dlg-note>{note}</div>}
                <div class="dlg-buttons">
                    {s.buttons.map((b, i) => (
                        <button key={b.id} ref={i === 0 ? first : undefined} data-dlg={b.id}
                            onClick={() => { close({ button: b.id, value, values }); }}>{b.label}</button>
                    ))}
                </div>
            </div>
        </div>
    );
}
