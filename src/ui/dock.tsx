// Right dock (owner decision 2026-12-11; tabs as in Altium, Phase 19): places from the top,
// each with one panel or several as tabs. A panel is dragged by its title: on another panel it
// becomes a tab there, near the upper or lower edge it gets a place of its own. Panels can be
// collapsed to their title or hidden; the + button opens the list of panels. The whole dock
// can be minimized to a thin strip.

import { useState } from 'preact/hooks';
import type { Actions } from '../app/actions';
import { ALL_PANELS, type Editor, type PanelDrop, type PanelId } from '../app/editor';
import { ConstraintsPanel, ParamsPanel } from './conspanel';
import { ask } from './dialog';
import { GroupsPanel } from './groups';
import { LibraryPanel } from './library';
import { LayerAddButton, LayerDeleteButton, LayerList, PropertyEditor } from './panels';

const TITLES: Record<PanelId, string> = {
    props: 'Properties', layers: 'Layers', groups: 'Groups', constraints: 'Constraints', params: 'Parameters', library: 'Library',
};
const LABELS: Record<PanelId, string> = {
    props: 'Property editor', layers: 'Layer list', groups: 'Groups panel', constraints: 'Constraints panel',
    params: 'Parameters panel', library: 'Library panel',
};
const DND_TYPE = 'application/x-proper2d-panel';
const ABOVE_PX = 10, BELOW_PX = 24; // Edges of a panel where a dropped one gets its own place

type Drag = [PanelId | null, (p: PanelId | null) => void];

// Where a panel dropped here goes.
function dropPlace(e: DragEvent): PanelDrop {
    const b = (e.currentTarget as HTMLElement).getBoundingClientRect();
    if (e.clientY - b.top < Math.min(ABOVE_PX, b.height / 4)) return 'above';
    return b.bottom - e.clientY < Math.min(BELOW_PX, b.height / 4) ? 'below' : 'tab';
}

function Place({ ed, actions, tabs, front, drag: [dragging, setDragging], deleteLayer }: {
    ed: Editor; actions: Actions; tabs: readonly PanelId[]; front: PanelId; drag: Drag; deleteLayer: (id: number) => void;
}) {
    const collapsed = ed.panelCollapsed.has(front);
    const [over, setOver] = useState<PanelDrop | null>(null);
    return (
        <section class={'panel' + (over && dragging && (dragging !== front || tabs.length > 1) ? ' drop-' + over : '')} aria-label={LABELS[front]}
            data-panel={front}
            onDragOver={(e) => {
                if (!dragging) return;
                e.preventDefault();
                setOver(dropPlace(e));
            }}
            onDragLeave={(e) => { if (!(e.currentTarget).contains(e.relatedTarget as Node | null)) setOver(null); }}
            onDrop={(e) => {
                if (!dragging) return;
                e.preventDefault();
                setOver(null);
                ed.placePanel(dragging, front, dropPlace(e));
                setDragging(null);
            }}>
            <h2>
                <button class="small ghost" aria-label={(collapsed ? 'Expand ' : 'Collapse ') + TITLES[front]}
                    aria-expanded={!collapsed} onClick={() => { ed.togglePanelCollapsed(front); }}>{collapsed ? '+' : '-'}</button>
                <span class={'panel-tabs' + (tabs.length > 1 ? ' many' : '')} role="tablist">
                    {tabs.map((id) => (
                        <span key={id} role="tab" aria-selected={id === front} class={'panel-title' + (id === front ? ' on' : '')} draggable
                            title="Drag on another panel: a tab there; above or below it: on its own" data-panel-title={id}
                            onClick={() => { if (tabs.length > 1) ed.showPanel(id); }}
                            onDragStart={(e) => {
                                e.dataTransfer?.setData(DND_TYPE, id);
                                setDragging(id);
                            }}
                            onDragEnd={() => { setDragging(null); }}>{TITLES[id]}</span>
                    ))}
                </span>
                {front === 'layers' && <><LayerAddButton ed={ed} /><LayerDeleteButton ed={ed} deleteLayer={deleteLayer} /></>}
                <button class="small ghost" aria-label={'Hide ' + TITLES[front]} title="Hide (the + button above shows it again)"
                    onClick={() => { ed.hidePanel(front); }}>x</button>
            </h2>
            {!collapsed && (front === 'props' ? <PropertyEditor ed={ed} /> : front === 'constraints' ? <ConstraintsPanel ed={ed} />
                : front === 'params' ? <ParamsPanel ed={ed} /> : front === 'groups' ? <GroupsPanel ed={ed} />
                    : front === 'library' ? <LibraryPanel ed={ed} actions={actions} /> : <LayerList ed={ed} />)}
        </section>
    );
}

// The + button: which panels are shown.
async function panelsDialog(ed: Editor): Promise<void> {
    const r = await ask({ title: 'Panels', text: 'Panels shown in the right pane:', fields: ALL_PANELS.map((p) =>
        ({ key: p, label: TITLES[p], value: ed.docks[p] ? 'yes' : 'no', check: true })),
    buttons: [{ id: 'ok', label: 'OK' }, { id: 'cancel', label: 'Cancel' }], cancel: 'cancel' });
    if (r.button !== 'ok') return;
    for (const p of ALL_PANELS) {
        const on = r.values[p] === 'yes';
        if (on !== ed.docks[p]) {
            if (on) ed.showPanel(p); else ed.hidePanel(p);
        }
    }
}

export function RightDock({ ed, actions, deleteLayer }: { ed: Editor; actions: Actions; deleteLayer: (id: number) => void }) {
    const drag = useState<PanelId | null>(null);
    const [dragging, setDragging] = drag;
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
    const visible = ed.panelPlaces.map((place) => ({ tabs: place.filter((p) => ed.docks[p]), front: ed.frontPanel(place) }));
    const none = visible.every((v) => v.front === null);
    return (
        <aside class="dock right" aria-label="Right dock">
            <div class="dock-bar">
                <button class="small ghost" data-testid="panel-add" aria-label="Add panels" title="Add panels"
                    onClick={() => { void panelsDialog(ed); }}>+</button>
                <button class="small ghost" aria-label="Minimize panels" title="Minimize panels" onClick={() => {
                    ed.rightDockMin = true;
                    ed.changed();
                }}>{'>'}</button>
            </div>
            {visible.map(({ tabs, front }) => front && <Place key={tabs.join()} ed={ed} actions={actions} tabs={tabs} front={front} drag={drag}
                deleteLayer={deleteLayer} />)}
            {none && <div class="empty">All panels hidden (+ shows them)</div>}
            {dragging && (
                <div class="drop-end" onDragOver={(e) => { e.preventDefault(); }} onDrop={(e) => {
                    e.preventDefault();
                    ed.placePanel(dragging, null, 'below');
                    setDragging(null);
                }}>Drop here to move to the end</div>
            )}
        </aside>
    );
}
