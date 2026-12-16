// Left dock: property editor and layer list (SPEC 3, 8).

import { layerTree } from '../core/layers';
import { useEffect, useState } from 'preact/hooks';
import type { Editor } from '../app/editor';
import { applyProperty, getProperties, type PropField } from '../app/properties';
import { LINETYPE_NAMES, LINEWEIGHTS } from '../core/linetypes';
import type { Id, Layer } from '../core/types';

const VARIES = '*varies*';

function TextField({ ed, f }: { ed: Editor; f: PropField }) {
    const shown = f.value === null ? '' : String(f.value);
    const [text, setText] = useState(shown);
    useEffect(() => { setText(shown); }, [shown]);
    const commit = (): void => {
        if (text === shown || text.trim() === '') {
            setText(shown);
            return;
        }
        try {
            applyProperty(ed.drawing, ed.selection, f.key, text, (s) => ed.evalExpr(s));
        } catch (e) {
            ed.message(e instanceof Error ? e.message : String(e), 'error');
            setText(shown);
        }
        ed.changed();
    };
    return (
        <input data-prop={f.key} {...(f.expr ? { 'data-expr': '' } : {})} value={text} placeholder={f.value === null ? VARIES : ''} readOnly={f.readonly}
            onInput={(e) => { setText((e.target as HTMLInputElement).value); }} onBlur={commit}
            onKeyDown={(e) => {
                if (e.key === 'Enter') {
                    e.preventDefault();
                    commit();
                } else if (e.key === 'Escape') {
                    setText(shown);
                    (e.target as HTMLInputElement).blur();
                }
            }} />
    );
}

function Field({ ed, f }: { ed: Editor; f: PropField }) {
    const set = (v: string | boolean): void => {
        try {
            applyProperty(ed.drawing, ed.selection, f.key, v, (s) => ed.evalExpr(s));
        } catch (e) {
            ed.message(e instanceof Error ? e.message : String(e), 'error');
        }
        ed.changed();
    };
    if (f.kind === 'bool') {
        return (
            <input type="checkbox" data-prop={f.key} checked={f.value === true}
                ref={(el) => { if (el) el.indeterminate = f.value === null; }}
                onChange={(e) => { set((e.target as HTMLInputElement).checked); }} />
        );
    }
    if (f.kind === 'choice') {
        return (
            <select data-prop={f.key} value={f.value === null ? '' : String(f.value)}
                onChange={(e) => { set((e.target as HTMLSelectElement).value); }}>
                {f.value === null && <option value="">{VARIES}</option>}
                {f.choices?.map((c) => <option key={c.id} value={c.id}>{c.label}</option>)}
            </select>
        );
    }
    if (f.readonly) return <span data-prop={f.key}>{f.value === null ? VARIES : String(f.value)}</span>;
    return <TextField ed={ed} f={f} />;
}

export function PropertyEditor({ ed }: { ed: Editor }) {
    const fields = ed.selection.size ? getProperties(ed.drawing, ed.selection) : [];
    return (
        <div class="panel-body">
            {fields.length === 0 ? <div class="empty">No selection</div> : (
                <table class="props">
                    <tbody>
                        {fields.map((f) => (
                            <tr key={f.key}>
                                <th>{f.label}</th>
                                <td>{f.key === 'type' ? <span data-prop="type">{String(f.value)}</span>
                                    : <Field ed={ed} f={f} />}</td>
                            </tr>
                        ))}
                    </tbody>
                </table>
            )}
        </div>
    );
}

function LayerName({ ed, l }: { ed: Editor; l: Readonly<Layer> }) {
    const [editing, setEditing] = useState(false);
    const [text, setText] = useState(l.name);
    if (!editing) {
        return (
            <span class="lname" data-layer-name={l.name} title="Double-click to rename"
                onDblClick={() => {
                    setText(l.name);
                    setEditing(true);
                }}>{l.name}</span>
        );
    }
    const commit = (): void => {
        setEditing(false);
        if (text !== l.name) ed.updateLayer(l.id, { name: text }, 'Rename layer');
        ed.changed();
    };
    return (
        <input class="lname-edit" value={text} ref={(el) => { el?.focus(); }}
            onInput={(e) => { setText((e.target as HTMLInputElement).value); }} onBlur={commit}
            onKeyDown={(e) => {
                if (e.key === 'Enter') commit();
                else if (e.key === 'Escape') setEditing(false);
            }} />
    );
}

type Flag = 'visible' | 'frozen' | 'locked' | 'export' | 'construction';
const FLAGS: { key: Flag; label: string; short: string }[] = [
    { key: 'visible', label: 'Visible', short: 'V' },
    { key: 'frozen', label: 'Frozen', short: 'F' },
    { key: 'locked', label: 'Locked', short: 'L' },
    { key: 'export', label: 'Exportable', short: 'E' },
    { key: 'construction', label: 'Construction', short: 'C' },
];

export function LayerList({ ed, deleteLayer }: { ed: Editor; deleteLayer: (id: Id) => void }) {
    const d = ed.drawing;
    const layers = layerTree(d); // Sublayers under their parents (Phase 12)
    const cur = d.settings.currentLayer;
    const upd = (id: Id, patch: Partial<Omit<Layer, 'id'>>): void => {
        ed.updateLayer(id, patch);
        ed.changed();
    };
    return (
        <div class="panel-body layers">
            <table>
                <thead>
                    <tr>
                        <th title="Current layer">Cur</th><th>Name</th><th title="Color">Col</th>
                        {FLAGS.map((f) => <th key={f.key} title={f.label}>{f.short}</th>)}
                        <th>Linetype</th><th>Weight</th><th />
                    </tr>
                </thead>
                <tbody>
                    {layers.map(({ l, depth }) => (
                        <tr key={l.id} data-layer={l.name} data-depth={depth} class={l.id === cur ? 'current' : ''}>
                            <td><input type="radio" name="curlayer" aria-label={'Current layer ' + l.name} checked={l.id === cur}
                                onChange={() => {
                                    ed.setCurrentLayer(l.id);
                                    ed.changed();
                                }} /></td>
                            <td style={{ whiteSpace: 'nowrap', ...(depth ? { paddingLeft: String(depth * 12) + 'px' } : {}) }}>
                                <LayerName ed={ed} l={l} /></td>
                            <td><input type="color" aria-label={'Color of ' + l.name} value={l.color}
                                onChange={(e) => { upd(l.id, { color: (e.target as HTMLInputElement).value }); }} /></td>
                            {FLAGS.map((f) => (
                                <td key={f.key}><input type="checkbox" data-flag={f.key} aria-label={f.label + ' ' + l.name}
                                    checked={l[f.key]} onChange={(e) => {
                                        upd(l.id, { [f.key]: (e.target as HTMLInputElement).checked });
                                    }} /></td>
                            ))}
                            <td><select aria-label={'Linetype of ' + l.name} value={l.linetype}
                                onChange={(e) => { upd(l.id, { linetype: (e.target as HTMLSelectElement).value }); }}>
                                {LINETYPE_NAMES.map((n) => <option key={n} value={n}>{n}</option>)}
                            </select></td>
                            <td><select aria-label={'Lineweight of ' + l.name} value={String(l.lineweight)}
                                onChange={(e) => { upd(l.id, { lineweight: Number((e.target as HTMLSelectElement).value) }); }}>
                                {LINEWEIGHTS.map((w) => <option key={w} value={String(w)}>{w.toFixed(2)}</option>)}
                            </select></td>
                            <td>{l.name !== '0' && (
                                <button class="small" title={'Delete layer ' + l.name} data-testid={'layer-del-' + l.name}
                                    onClick={() => { deleteLayer(l.id); }}>x</button>
                            )}</td>
                        </tr>
                    ))}
                </tbody>
            </table>
        </div>
    );
}

export function LayerAddButton({ ed }: { ed: Editor }) {
    return (
        <button class="small" data-testid="layer-add" title="Add layer (YA)" onClick={() => {
            const id = ed.addLayer();
            ed.setCurrentLayer(id);
            ed.changed();
        }}>+</button>
    );
}
