// The color list of the property editor, as in QCAD (owner 2026-12-17): the layer's color,
// the usual colors by name, and "Others..." for any color.

import { useEffect, useRef } from 'preact/hooks';
import { colorName, NAMED_COLORS } from '../core/colors';
import { ListSelect } from './listselect';

const OTHERS = 'others';

export interface ColorSelectProps {
    value: string; // 'bylayer', '#rrggbb' or '' = differs
    empty: string; // Shown for ''
    layerColor: string | null; // null: objects on layers of different colors
    onChange: (color: string) => void;
    data: Record<string, string>; // data-... of the button
}

const Swatch = ({ color }: { color: string | null }) => (
    <span class={'swatch' + (color === null ? ' many' : '')} style={color === null ? {} : { background: color }} />
);

export function ColorSelect({ value, empty, layerColor, onChange, data }: ColorSelectProps) {
    const picker = useRef<HTMLInputElement>(null);
    const change = useRef(onChange);
    change.current = onChange;
    useEffect(() => {
        // The DOM event: once, when the color is chosen (onChange of preact/compat: at every move)
        const el = picker.current;
        const fn = (): void => { if (el) change.current(el.value); };
        el?.addEventListener('change', fn);
        return () => { el?.removeEventListener('change', fn); };
    }, []);
    const name = value === '' ? empty : value === 'bylayer' ? 'By layer' : colorName(value) ?? value;
    const now = value === 'bylayer' ? layerColor : value;
    return (
        <div class="color-select">
            <ListSelect label="Colors" value={value} title={name} data={data} width={150}
                shown={<>{value !== '' && <Swatch color={now} />}<span>{name}</span></>}
                items={[
                    { id: 'bylayer', text: 'By layer', data: { 'data-color': 'bylayer' }, row: () => <><Swatch color={layerColor} />By layer</> },
                    ...NAMED_COLORS.map((c) => ({ id: c.hex, text: c.name, data: { 'data-color': c.hex }, row: () => <><Swatch color={c.hex} />{c.name}</> })),
                    { id: OTHERS, text: 'Others...', data: { 'data-color': OTHERS }, row: () => <><span class="swatch rainbow" />Others...</> },
                ]}
                onChange={(id) => {
                    if (id !== OTHERS) {
                        onChange(id);
                        return;
                    }
                    if (!picker.current) return;
                    picker.current.value = now === null || now === '' ? '#ffffff' : now;
                    picker.current.click();
                }} />
            <input type="color" ref={picker} tabIndex={-1} aria-label="Other color" />
        </div>
    );
}
