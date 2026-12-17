// Constraints panel and parameters panel (SPEC 3, 7; roadmap Phase 2).

import { useEffect, useRef, useState } from 'preact/hooks';
import type { Editor } from '../app/editor';
import {
    constraintEntityRefs, constraintPointRefs, CONSTRAINT_LABEL, isDim, measureDimShown, type Constraint,
} from '../core/constraints';
import { constraintObjects } from '../core/names';
import { evalParams } from '../core/params';
import { entityPointIds, type Id } from '../core/types';
import { Icon } from './icons';

// Text field that commits on Enter / blur and resets on Escape or refusal.
function CommitInput({ value, onCommit, label, testid, placeholder }: {
    value: string; onCommit: (v: string) => boolean; label: string; testid?: string; placeholder?: string;
}) {
    const [text, setText] = useState(value);
    useEffect(() => { setText(value); }, [value]);
    const commit = (): void => {
        if (text.trim() === value.trim()) {
            setText(value);
            return;
        }
        if (!onCommit(text)) setText(value);
    };
    return (
        <input data-expr value={text} aria-label={label} data-testid={testid} placeholder={placeholder}
            onInput={(e) => { setText((e.target as HTMLInputElement).value); }} onBlur={commit}
            onKeyDown={(e) => {
                e.stopPropagation();
                if (e.key === 'Enter') {
                    e.preventDefault();
                    commit();
                } else if (e.key === 'Escape') {
                    setText(value);
                    (e.target as HTMLInputElement).blur();
                }
            }} />
    );
}

// Constraints touching an entity (directly or through its points).
function touches(ed: Editor, c: Readonly<Constraint>, ids: ReadonlySet<Id>): boolean {
    if (constraintEntityRefs(c).some((e) => ids.has(e))) return true;
    const pts = new Set<Id>();
    for (const id of ids) {
        const e = ed.drawing.entity(id);
        if (e) for (const p of entityPointIds(e)) pts.add(p);
    }
    return constraintPointRefs(c).some((p) => pts.has(p));
}

export function ConstraintsPanel({ ed }: { ed: Editor }) {
    const d = ed.drawing;
    const a = ed.solve.analysis;
    const filtered = ed.selection.size > 0;
    const hidden = ed.hiddenConstraints();
    const list = d.constraints().filter((c) => !hidden.has(c.id) && (!filtered || touches(ed, c, ed.selection)));
    const prec = d.settings.precision;
    return (
        <div class="panel-body">
            <div class="panel-note" data-testid="cons-summary">
                {(filtered ? list.length + ' of ' + d.constraintCount + ' (selection)' : d.constraintCount + ' constraints') +
                    (a ? ', DOF ' + a.dof : '') + (hidden.size ? ', ' + hidden.size + ' hidden in closed groups' : '')}
            </div>
            <table class="cons" aria-label="Constraints">
                {list.length > 0 && (
                    <thead>
                        <tr>
                            <th>Constraint</th>
                            <th>Value</th>
                            <th title="Measure only: the dimension shows the value in parentheses and does not constrain">Meas</th>
                            <th title="Enabled (unchecked: disabled, ignored by the solver)">On</th>
                            <th />
                        </tr>
                    </thead>
                )}
                <tbody>
                    {list.map((c) => {
                        const cls = [ed.selectedConstraints.has(c.id) ? 'sel' : '', c.disabled ? 'disabled' : '', a?.conflicting.has(c.id) ? 'conflict' : '',
                            a?.redundant.has(c.id) ? 'redundant' : '', ed.solve.flashing(Date.now()).has(c.id) ? 'conflict' : '']
                            .filter(Boolean).join(' ');
                        return (
                            <tr key={c.id} class={cls} data-constraint={c.id} onClick={(e) => {
                                if ((e.target as HTMLElement).closest('input,button')) return;
                                if (e.shiftKey || e.ctrlKey) {
                                    const s = new Set(ed.selectedConstraints);
                                    if (s.has(c.id)) s.delete(c.id); else s.add(c.id);
                                    ed.selectConstraints(s);
                                } else {
                                    ed.selectConstraints([c.id]);
                                }
                            }}>
                                <td class="cname" title={constraintObjects(ed.drawing, c)}>{CONSTRAINT_LABEL[c.type]}<span class="refs">{constraintObjects(ed.drawing, c)}</span></td>
                                <td class="cval">
                                    {isDim(c) && (c.driving
                                        ? <CommitInput value={c.expr} label={'Value of ' + CONSTRAINT_LABEL[c.type] + ' ' + c.id}
                                            onCommit={(v) => ed.setDimExpr(c.id, v)} />
                                        : <span class="measured">{safeMeasure(ed, c, prec)}</span>)}
                                </td>
                                <td class="cdrv">
                                    {isDim(c) && (
                                        <input type="checkbox" checked={!c.driving} title="Measure only (does not constrain)"
                                            aria-label={'Measure only ' + c.id} onChange={() => {
                                                ed.selectedConstraints = new Set([c.id]);
                                                ed.runCommand('kd');
                                            }} />
                                    )}
                                </td>
                                <td class="con">
                                    <input type="checkbox" checked={!c.disabled} aria-label={'Enabled ' + c.id}
                                        title={c.disabled ? 'Disabled (a newer constraint overrode it): check to enable' : 'Enabled'}
                                        onChange={() => { ed.setConstraintsEnabled([c.id], c.disabled === true); }} />
                                </td>
                                <td>
                                    <button class="small ghost" aria-label={'Delete constraint ' + c.id} title="Delete" onClick={() => {
                                        ed.selectedConstraints = new Set([c.id]);
                                        ed.selection.clear();
                                        ed.deleteSelection();
                                    }}><Icon name="bin" /></button>
                                </td>
                            </tr>
                        );
                    })}
                </tbody>
            </table>
            {list.length === 0 && <div class="empty">{filtered ? 'No constraints on the selection' : 'No constraints'}</div>}
        </div>
    );
}

function safeMeasure(ed: Editor, c: Readonly<Constraint>, prec: number): string {
    if (!isDim(c)) return '';
    try {
        return '(' + measureDimShown(ed.drawing, c).toFixed(prec) + ')';
    } catch {
        return '?';
    }
}

export function ParamsPanel({ ed }: { ed: Editor }) {
    const params = ed.drawing.params;
    const ev = evalParams(params);
    const [name, setName] = useState('');
    const [expr, setExpr] = useState('');
    const nameBox = useRef<HTMLInputElement>(null), exprBox = useRef<HTMLInputElement>(null);
    // Enter goes to the box that is still empty, else adds and starts the next one.
    const key = (e: KeyboardEvent): void => {
        e.stopPropagation();
        if (e.key !== 'Enter') return;
        e.preventDefault();
        if (name.trim() !== '' && expr.trim() === '') {
            exprBox.current?.focus();
            return;
        }
        add();
        nameBox.current?.focus();
    };
    const add = (): void => {
        if (name.trim() === '' || expr.trim() === '') return;
        if (ed.setParam(name.trim(), expr)) {
            setName('');
            setExpr('');
        }
    };
    return (
        <div class="panel-body">
            <table class="params" aria-label="Parameters">
                <tbody>
                    {params.map((p, i) => {
                        const err = ev.errors.get(p.name);
                        const v = ev.values.get(p.name);
                        return (
                            <tr key={p.name + ':' + String(i)} data-param={p.name} class={err ? 'conflict' : ''}>
                                <td><CommitInput value={p.name} label={'Name of ' + p.name} onCommit={(t) => ed.renameParam(p.name, t.trim())} /></td>
                                <td><CommitInput value={p.expr} label={'Expression of ' + p.name} onCommit={(t) => ed.setParam(p.name, t)} /></td>
                                <td class="pval" title={err ?? ''}>{err ? 'error' : v === undefined ? '' : ed.formatLength(v)}</td>
                                <td>
                                    <button class="small ghost" aria-label={'Delete parameter ' + p.name} title="Delete"
                                        onClick={() => { ed.deleteParam(p.name); }}><Icon name="bin" /></button>
                                </td>
                            </tr>
                        );
                    })}
                    <tr class="add" title="Enter adds the parameter, and so does leaving the row" onFocusOut={(e) => {
                        if (!(e.currentTarget as HTMLElement).contains(e.relatedTarget as Node | null)) add();
                    }}>
                        <td><input ref={nameBox} value={name} placeholder="name" aria-label="New parameter name" data-testid="param-name"
                            onInput={(e) => { setName((e.target as HTMLInputElement).value); }}
                            onKeyDown={key} /></td>
                        <td><input ref={exprBox} data-expr value={expr} placeholder="expression" aria-label="New parameter expression" data-testid="param-expr"
                            onInput={(e) => { setExpr((e.target as HTMLInputElement).value); }}
                            onKeyDown={key} /></td>
                        <td colSpan={2} />
                    </tr>
                </tbody>
            </table>
            {params.length > 0 && [...ev.errors].map(([n, m]) => <div key={n} class="error-note">{n}: {m}</div>)}
        </div>
    );
}
