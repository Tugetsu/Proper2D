// Main toolbar (New Open Save | Undo Redo | Cut Copy Paste | snaps | restrictions | view)
// (the options of a tool are next to the cursor or on its card, Phase 16).

import type { Editor } from '../app/editor';
import { RESTRICT_CODES, type Restriction } from '../snap/restrict';
import { SNAP_CODES, SNAP_LABEL, type SnapMode } from '../snap/snap';
import { Icon } from './icons';

const SNAP_ICON: Record<SnapMode, string> = {
    auto: 'snap-auto', free: 'snap-free', grid: 'snap-grid', end: 'snap-end', middle: 'snap-middle',
    center: 'snap-center', on: 'snap-on', intersection: 'snap-intersection', perpendicular: 'snap-perpendicular',
    tangential: 'snap-tangential', bisector: 'snap-bisector', reference: 'snap-reference', refpoints: 'snap-refpoints', distance: 'snap-distance',
};
const RESTRICT_ICON: Record<Restriction, string> = {
    none: 'restrict-off', orthogonal: 'restrict-ortho', horizontal: 'restrict-h', vertical: 'restrict-v',
    steps: 'restrict-steps',
};
const RESTRICT_LABEL: Record<Restriction, string> = {
    none: 'Restriction off', orthogonal: 'Orthogonal', horizontal: 'Horizontal', vertical: 'Vertical',
    steps: 'Angle / length steps (elangle=, ellength=)',
};

interface BtnProps {
    icon: string;
    title: string;
    onClick: () => void;
    active?: boolean;
    disabled?: boolean;
    testid?: string;
}

export function Btn({ icon, title, onClick, active, disabled, testid }: BtnProps) {
    return (
        <button class={'tb' + (active ? ' active' : '')} title={title} aria-label={title} aria-pressed={active}
            disabled={disabled} data-testid={testid} onMouseDown={(e) => { e.preventDefault(); }} onClick={onClick}>
            <Icon name={icon} />
        </button>
    );
}

export function MainToolbar({ ed, run }: { ed: Editor; run: (id: string) => void }) {
    const d = ed.drawing;
    return (
        <div class="toolbar" role="toolbar" aria-label="Main toolbar">
            <Btn icon="new" title="New (Ctrl+N)" onClick={() => { run('new'); }} />
            <Btn icon="open" title="Open (Ctrl+O)" onClick={() => { run('open'); }} />
            <Btn icon="save" title="Save (Ctrl+S)" onClick={() => { run('save'); }} />
            <span class="tb-sep" />
            <Btn icon="undo" title="Undo (Ctrl+Z)" disabled={!d.canUndo} onClick={() => { run('oo'); }} />
            <Btn icon="redo" title="Redo (Ctrl+Y)" disabled={!d.canRedo} onClick={() => { run('uu'); }} />
            <span class="tb-sep" />
            <Btn icon="cut" title="Cut (Ctrl+X)" disabled={ed.selection.size === 0} onClick={() => { run('cut'); }} />
            <Btn icon="copy" title="Copy (Ctrl+C)" disabled={ed.selection.size === 0} onClick={() => { run('cp'); }} />
            <Btn icon="paste" title="Paste (Ctrl+V)" disabled={!ed.clipboard} onClick={() => { run('ps'); }} />
            <span class="tb-sep" />
            {(Object.keys(SNAP_CODES) as SnapMode[]).map((m) => (
                <Btn key={m} icon={SNAP_ICON[m]} title={'Snap ' + SNAP_LABEL[m] + ' (' + SNAP_CODES[m].toUpperCase() + ')'}
                    active={ed.snapMode === m} testid={'snap-' + m} onClick={() => { run(SNAP_CODES[m]); }} />
            ))}
            <span class="tb-sep" />
            {(Object.keys(RESTRICT_CODES) as Restriction[]).map((r) => (
                <Btn key={r} icon={RESTRICT_ICON[r]} title={RESTRICT_LABEL[r] + ' (' + RESTRICT_CODES[r].toUpperCase() + ')'}
                    active={ed.restriction === r} testid={'restrict-' + r} onClick={() => { run(RESTRICT_CODES[r]); }} />
            ))}
            <Btn icon="relzero" title="Set relative zero (RZ)" onClick={() => { run('rz'); }} />
            <span class="tb-sep" />
            <Btn icon="grid" title="Grid (GR)" active={ed.gridOn} onClick={() => { run('gr'); }} />
            <Btn icon="za" title="Zoom extents (ZA)" onClick={() => { run('za'); }} />
            <Btn icon="zw" title="Zoom window (ZW)" onClick={() => { run('zw'); }} />
            <Btn icon="zs" title="Zoom selection (ZS)" onClick={() => { run('zs'); }} />
            <Btn icon="zv" title="Previous view (ZV)" onClick={() => { run('zv'); }} />
        </div>
    );
}
