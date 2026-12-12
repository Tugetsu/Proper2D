// Modal dialogs: ask() shows a message with buttons (and optionally one choice field)
// and resolves with the pressed button id and the field value.

import { useEffect, useRef, useState } from 'preact/hooks';

export interface DialogSpec {
    title: string;
    text: string;
    buttons: { id: string; label: string }[];
    cancel: string; // Button id returned for Esc
    field?: { label: string; options: { id: string; label: string }[]; value: string };
}

export interface DialogResult {
    button: string;
    value: string;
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
export function answerDialog(button: string, value?: string): void {
    if (current) close({ button, value: value ?? current.spec.field?.value ?? '' });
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

function DialogBody({ spec: s }: { spec: DialogSpec }) {
    const [value, setValue] = useState(s.field?.value ?? '');
    const first = useRef<HTMLButtonElement>(null);
    useEffect(() => { first.current?.focus(); }, []);
    const onKey = (e: KeyboardEvent): void => {
        if (e.key === 'Escape') {
            e.preventDefault();
            e.stopPropagation();
            close({ button: s.cancel, value });
        }
    };
    return (
        <div class="dlg-back" onKeyDown={onKey}>
            <div class="dlg" role="dialog" aria-label={s.title}>
                <div class="dlg-title">{s.title}</div>
                <div class="dlg-text">{s.text}</div>
                {s.field && (
                    <label class="dlg-field">{s.field.label}{' '}
                        <select value={value} onChange={(e) => { setValue((e.target as HTMLSelectElement).value); }}>
                            {s.field.options.map((o) => <option key={o.id} value={o.id}>{o.label}</option>)}
                        </select>
                    </label>
                )}
                <div class="dlg-buttons">
                    {s.buttons.map((b, i) => (
                        <button key={b.id} ref={i === 0 ? first : undefined} data-dlg={b.id}
                            onClick={() => { close({ button: b.id, value }); }}>{b.label}</button>
                    ))}
                </div>
            </div>
        </div>
    );
}
