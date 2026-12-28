// Transform bar (SPEC 3 / 6, LightBurn style): X, Y of the anchor point, W, H, lock
// aspect, angle, 3x3 anchor picker, rotate +-90, mirror H / V, scale, and the group
// commands (owner 2026-12-23: from the Arrange menu). Fields take expressions;
// Enter or leaving the field applies the value through the transform engine.

import { useEffect, useState } from 'preact/hooks';
import type { Editor } from '../app/editor';
import type { BarField } from '../app/transformBox';
import { fmtNum } from '../app/format';
import { unitName, unitScale } from '../core/units';
import { Btn } from './toolbars';

function BarInput({ ed, field, label, value, title }: {
    ed: Editor; field: BarField; label: string; value: string; title: string;
}) {
    const [text, setText] = useState(value);
    const [dirty, setDirty] = useState(false); // Typed and not applied yet
    useEffect(() => { if (!dirty) setText(value); }, [value, dirty]);
    // Apply typed text once; afterwards the field follows the selection again.
    const commit = (): void => {
        if (dirty && text.trim() !== '' && !ed.applyBar(field, text)) setText(value);
        setDirty(false);
        ed.changed();
    };
    const off = value === '';
    return (
        <label class="opt xf-field" title={title}>{label}{' '}
            <input data-xf={field} data-expr value={text} size={9} disabled={off}
                onInput={(e) => { setText((e.target as HTMLInputElement).value); setDirty(true); }}
                onBlur={commit}
                onKeyDown={(e) => {
                    if (e.key === 'Enter') {
                        e.preventDefault();
                        commit();
                    } else if (e.key === 'Escape') {
                        setDirty(false);
                        setText(value);
                        (e.target as HTMLInputElement).blur();
                    }
                }} />
        </label>
    );
}

const ANCHOR_TITLE = ['Top left', 'Top', 'Top right', 'Left', 'Center', 'Right', 'Bottom left', 'Bottom', 'Bottom right'];

export function TransformBar({ ed, run }: { ed: Editor; run: (id: string) => void }) {
    const v = ed.barValues();
    const prec = ed.drawing.settings.precision;
    const u = ed.drawing.settings.unit, k = unitScale(u), un = unitName(u);
    const f = (n: number | undefined): string => (n === undefined ? '' : fmtNum(n / k, prec));
    const none = v === null;
    const grouped = ed.xf.units().some((id) => ed.drawing.group(id)); // A whole group is selected
    return (
        <div class="optionsbar xfbar" aria-label="Transform bar">
            <span class="anchor-grid" role="radiogroup" aria-label="Anchor">
                {ANCHOR_TITLE.map((t, i) => (
                    <button key={i} type="button" role="radio" aria-checked={ed.barAnchor === i} title={'Anchor: ' + t}
                        data-anchor={i} class={'anchor-cell' + (ed.barAnchor === i ? ' on' : '')}
                        onClick={() => { ed.barAnchor = i; ed.changed(); }} />
                ))}
            </span>
            <BarInput ed={ed} field="x" label="X" value={f(v?.x)} title={'X of the anchor point (' + un + ')'} />
            <BarInput ed={ed} field="y" label="Y" value={f(v?.y)} title={'Y of the anchor point (' + un + ')'} />
            <BarInput ed={ed} field="w" label="W" value={f(v?.w)} title={'Width (' + un + '); scales about the anchor'} />
            <BarInput ed={ed} field="h" label="H" value={f(v?.h)} title={'Height (' + un + '); scales about the anchor'} />
            <Btn icon={ed.lockAspect ? 'lock-on' : 'lock-off'} title="Lock aspect ratio" active={ed.lockAspect}
                testid="xf-lock" onClick={() => { ed.lockAspect = !ed.lockAspect; ed.changed(); }} />
            <Btn icon="keep-circles" title="Keep circles round when stretching with the selection box" active={ed.keepCircles}
                testid="xf-keepcircles" onClick={() => { ed.keepCircles = !ed.keepCircles; ed.changed(); }} />
            <BarInput ed={ed} field="angle" label="Angle" value={none ? '' : '0'}
                title="Rotate by this angle (degrees, counterclockwise) about the anchor" />
            <span class="tb-sep" />
            <Btn icon="rot-ccw" title="Rotate 90 counterclockwise (F5)" disabled={none} testid="xf-rot+"
                onClick={() => { run('rot+'); }} />
            <Btn icon="rot-cw" title="Rotate 90 clockwise (F6)" disabled={none} testid="xf-rot-"
                onClick={() => { run('rot-'); }} />
            <span class="tb-sep" />
            <Btn icon="fh" title="Mirror horizontally (FH)" disabled={none} testid="xf-fh" onClick={() => { run('fh'); }} />
            <Btn icon="fv" title="Mirror vertically (FV)" disabled={none} testid="xf-fv" onClick={() => { run('fv'); }} />
            <span class="tb-sep" />
            <Btn icon="sz" title="Scale by factors (X and Y)..." disabled={none} testid="xf-scaleby"
                onClick={() => { run('scaleby'); }} />
            <span class="tb-sep" />
            <Btn icon="group" title="Group (Ctrl+G)" disabled={none} testid="xf-group" onClick={() => { run('group'); }} />
            <Btn icon="ungroup" title="Ungroup (Ctrl+Shift+G)" disabled={!grouped} testid="xf-ungroup"
                onClick={() => { run('ungroup'); }} />
            <Btn icon="closegroup" title="Close / open group (G C): a closed group moves as one rigid object" disabled={!grouped}
                testid="xf-closegroup" onClick={() => { run('closegroup'); }} />
            <Btn icon="leavegroup" title="Leave group (Esc)" disabled={ed.editGroup === null} testid="xf-leavegroup"
                onClick={() => { run('leavegroup'); }} />
        </div>
    );
}
