// Right dock (owner decision 2026-12-11): panels in a user-defined order; each can be
// dragged by its title to a new place, collapsed to its title, or hidden (View menu
// brings it back). The whole dock can be minimized to a thin strip.

import type { ComponentChildren } from 'preact';
import { useState } from 'preact/hooks';
import type { Editor, PanelId } from '../app/editor';
import { ConstraintsPanel, ParamsPanel } from './conspanel';
import { GroupsPanel } from './groups';
import { LayerAddButton, LayerDeleteButton, LayerList, PropertyEditor } from './panels';

const TITLES: Record<PanelId, string> = {
    props: 'Properties', layers: 'Layers', groups: 'Groups', constraints: 'Constraints', params: 'Parameters',
};
const LABELS: Record<PanelId, string> = {
    props: 'Property editor', layers: 'Layer list', groups: 'Groups panel', constraints: 'Constraints panel',
    params: 'Parameters panel',
};
const DND_TYPE = 'application/x-proper2d-panel';

function Panel({ ed, id, extra, children, dragging, setDragging }: {
    ed: Editor; id: PanelId; extra?: ComponentChildren; children: ComponentChildren;
    dragging: PanelId | null; setDragging: (p: PanelId | null) => void;
}) {
    const collapsed = ed.panelCollapsed.has(id);
    const [over, setOver] = useState(false);
    return (
        <section class={'panel' + (over && dragging && dragging !== id ? ' drop-target' : '')} aria-label={LABELS[id]}
            data-panel={id}
            onDragOver={(e) => {
                if (!dragging) return;
                e.preventDefault();
                setOver(true);
            }}
            onDragLeave={() => { setOver(false); }}
            onDrop={(e) => {
                e.preventDefault();
                setOver(false);
                const from = (e.dataTransfer?.getData(DND_TYPE) ?? '') as PanelId | '';
                if (from && from !== id) ed.movePanel(from, id);
                setDragging(null);
            }}>
            <h2 draggable title="Drag to move the panel" data-panel-title={id}
                onDragStart={(e) => {
                    e.dataTransfer?.setData(DND_TYPE, id);
                    setDragging(id);
                }}
                onDragEnd={() => { setDragging(null); }}>
                <button class="small ghost" aria-label={(collapsed ? 'Expand ' : 'Collapse ') + TITLES[id]}
                    aria-expanded={!collapsed} onClick={() => { ed.togglePanelCollapsed(id); }}>{collapsed ? '+' : '-'}</button>
                <span class="panel-title">{TITLES[id]}</span>
                {extra}
                <button class="small ghost" aria-label={'Hide ' + TITLES[id]} title="Hide (View menu shows it again)"
                    onClick={() => {
                        ed.docks[id] = false;
                        ed.changed();
                    }}>x</button>
            </h2>
            {!collapsed && children}
        </section>
    );
}

export function RightDock({ ed, deleteLayer }: { ed: Editor; deleteLayer: (id: number) => void }) {
    const [dragging, setDragging] = useState<PanelId | null>(null);
    if (ed.rightDockMin) {
        return (
            <aside class="dock right min" aria-label="Right dock">
                <button class="small ghost" aria-label="Restore panels" title="Show panels" onClick={() => {
                    ed.rightDockMin = false;
                    ed.changed();
                }}>{'<'}</button>
            </aside>
        );
    }
    const visible = ed.panelOrder.filter((p) => ed.docks[p]);
    return (
        <aside class="dock right" aria-label="Right dock">
            <div class="dock-bar">
                <button class="small ghost" aria-label="Minimize panels" title="Minimize panels" onClick={() => {
                    ed.rightDockMin = true;
                    ed.changed();
                }}>{'>'}</button>
            </div>
            {visible.map((p) => (
                <Panel key={p} ed={ed} id={p} dragging={dragging} setDragging={setDragging}
                    extra={p === 'layers' ? <><LayerAddButton ed={ed} /><LayerDeleteButton ed={ed} deleteLayer={deleteLayer} /></> : undefined}>
                    {p === 'props' ? <PropertyEditor ed={ed} /> : p === 'constraints' ? <ConstraintsPanel ed={ed} />
                        : p === 'params' ? <ParamsPanel ed={ed} /> : p === 'groups' ? <GroupsPanel ed={ed} />
                            : <LayerList ed={ed} />}
                </Panel>
            ))}
            {visible.length === 0 && <div class="empty">All panels hidden (View menu)</div>}
            {dragging && (
                <div class="drop-end" onDragOver={(e) => { e.preventDefault(); }} onDrop={(e) => {
                    e.preventDefault();
                    const from = (e.dataTransfer?.getData(DND_TYPE) ?? '') as PanelId | '';
                    if (from) ed.movePanel(from, null);
                    setDragging(null);
                }}>Drop here to move to the end</div>
            )}
        </aside>
    );
}
