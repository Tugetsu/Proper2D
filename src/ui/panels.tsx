// Left dock: property editor and layer list (SPEC 3, 8).

import { layerTree } from '../core/layers';
import { useLayoutEffect, useState } from 'preact/hooks';
import type { Editor } from '../app/editor';
import { applyProperty, getProperties, type PropField } from '../app/properties';
import { layerDialog } from '../app/layerDialog';
import type { Id, Layer } from '../core/types';
import { ColorSelect } from './colorselect';
import { FontSelect } from './fontselect';
import { Icon } from './icons';

const VARIES = '*varies*';

function TextField({ ed, f }: { ed: Editor; f: PropField }) {
    const shown = f.value === null ? '' : String(f.value);
    const [text, setText] = useState(shown);
    useLayoutEffect(() => { setText(shown); }, [shown]); // Before the user can type in it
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
        <input data-prop={f.key} {...(f.expr ? { 'data-expr': '' } : {})} {...(f.smart ? { 'data-smart': '' } : {})} value={text} placeholder={f.value === null ? VARIES : ''} readOnly={f.readonly}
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
    if (f.key === 'font') {
        return <FontSelect value={f.value === null ? '' : String(f.value)} empty={VARIES}
            data={{ 'data-prop': 'font' }} onChange={set} />;
    }
    if (f.key === 'color') {
        const colors = new Set<string>();
        for (const id of ed.selection) {
            const e = ed.drawing.entity(id);
            if (e) colors.add(ed.drawing.layer(e.layer)?.color ?? '#ffffff');
        }
        const [first] = colors;
        return <ColorSelect value={f.value === null ? '' : String(f.value)} empty={VARIES} data={{ 'data-prop': 'color' }}
            layerColor={colors.size === 1 && first !== undefined ? first : null} onChange={set} />;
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

// A layer row (owner 2026-12-15, Phase 16): the mark of the current layer, color, name, shown
// and locked. A click makes the layer current, a double-click opens its dialog.
function LayerRow({ ed, l, depth, current }: { ed: Editor; l: Readonly<Layer>; depth: number; current: boolean }) {
    const flag = (key: 'visible' | 'locked' | 'dims' | 'cons', label: string, icon: string, on = l[key] !== false) => (
        <button type="button" class={'lflag' + (on ? ' on' : '')} data-flag={key} role="switch" aria-checked={on}
            aria-label={label + ' ' + l.name} title={label}
            onDblClick={(e) => { e.stopPropagation(); }}
            onClick={(e) => {
                e.stopPropagation();
                ed.updateLayer(l.id, { [key]: !on });
                ed.changed();
            }}><Icon name={icon} /></button>
    );
    return (
        <div role="row" class={'lrow' + (current ? ' current' : '')} data-layer={l.name} data-depth={depth} aria-selected={current}
            title="Click: current layer, double-click: its properties"
            onClick={() => {
                if (!current) ed.setCurrentLayer(l.id);
                ed.changed();
            }}
            onDblClick={() => { void layerDialog(ed, l.id); }}>
            <span class="lcur" aria-label={current ? 'Current layer' : undefined}>{current ? '\u25CF' : ''}</span>
            <span class="lcolor" style={{ background: l.color }} />
            <span class="lname" data-layer-name={l.name} style={{ paddingLeft: String(depth * 12) + 'px' }}>{l.name}</span>
            {flag('visible', l.visible ? 'Shown' : 'Hidden', l.visible ? 'eye' : 'eye-off')}
            {flag('dims', l.dims === false ? 'Dimensions hidden' : 'Dimensions shown', l.dims === false ? 'eye-off' : 'eye')}
            {flag('cons', l.cons === false ? 'Constraints hidden' : 'Constraints shown', l.cons === false ? 'eye-off' : 'eye')}
            {flag('locked', l.locked ? 'Locked' : 'Not locked', l.locked ? 'padlock' : 'padlock-open')}
        </div>
    );
}

export function LayerList({ ed }: { ed: Editor }) {
    const d = ed.drawing; // Sublayers stand under their parents (Phase 12)
    return (
        <div class="panel-body layers" role="grid" aria-label="Layers">
            {layerTree(d).map(({ l, depth }) => <LayerRow key={l.id} ed={ed} l={l} depth={depth} current={l.id === d.settings.currentLayer} />)}
        </div>
    );
}

// Beside Add: deletes the current layer (asks about its objects).
export function LayerDeleteButton({ ed, deleteLayer }: { ed: Editor; deleteLayer: (id: Id) => void }) {
    const l = ed.drawing.layer(ed.drawing.settings.currentLayer);
    const ok = l !== undefined && l.name !== '0';
    return (
        <button class="small" data-testid="layer-delete" disabled={!ok} title={ok ? 'Delete layer ' + l.name : 'Layer 0 cannot be deleted'}
            onClick={() => { if (ok) deleteLayer(l.id); }}>{'\u2212'}</button>
    );
}

export function LayerAddButton({ ed }: { ed: Editor }) {
    return (
        <button class="small" data-testid="layer-add" title="Add layer (L A)" onClick={() => {
            const id = ed.addLayer();
            ed.setCurrentLayer(id);
            ed.changed();
        }}>+</button>
    );
}
