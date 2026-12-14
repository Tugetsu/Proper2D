// Groups panel (owner feedback 2026-12-13, Phase 11): every group of the drawing as a
// tree (nested groups indented). A click selects the group (Shift / Ctrl adds), a
// double-click edits inside it; buttons rename, close / open (Phase 13) and ungroup.

import type { Editor } from '../app/editor';
import type { Id } from '../core/types';
import { ask } from './dialog';

interface Row {
    id: Id;
    name: string;
    depth: number;
    count: number; // Entities in the group, nested groups included
    closed: boolean;
}

function rows(ed: Editor): Row[] {
    const d = ed.drawing;
    const out: Row[] = [];
    const walk = (g: Id, depth: number): void => {
        const grp = d.group(g);
        if (!grp) return;
        out.push({ id: g, name: grp.name, depth, count: d.groupEntities(g).length, closed: grp.closed === true });
        for (const m of grp.members) if (d.group(m)) walk(m, depth + 1);
    };
    for (const g of d.groups()) if (d.parentGroup(g.id) === null) walk(g.id, 0);
    return out;
}

export function GroupsPanel({ ed }: { ed: Editor }) {
    const list = rows(ed);
    if (list.length === 0) {
        return <div class="panel-body groups empty">No groups (select objects, then Ctrl+G)</div>;
    }
    return (
        <div class="panel-body groups">
            <table>
                <tbody>
                    {list.map((r) => (
                        <tr key={r.id} data-group={r.id} class={(ed.groupSelected(r.id) ? 'selected' : '')
                            + (ed.editGroup === r.id ? ' editing' : '')}
                            title="Click: select; Shift/Ctrl+click: add; double-click: edit inside the group"
                            onClick={(e) => { ed.selectGroup(r.id, e.shiftKey || e.ctrlKey || e.metaKey); }}
                            onDblClick={() => { ed.setEditGroup(r.id); }}>
                            <td class="gname" style={{ paddingLeft: (4 + 12 * r.depth) + 'px' }}>{r.name}
                                {r.closed && <span class="gclosed" title="Closed: one rigid object, inner constraints hidden">
                                    {' (closed)'}</span>}</td>
                            <td class="gcount" title="Entities in the group">{r.count}</td>
                            <td class="gacts">
                                <button class="small ghost" aria-label={'Rename group ' + r.name} title="Rename"
                                    onClick={(e) => {
                                        e.stopPropagation();
                                        void ask({ title: 'Rename group', text: 'New name of group "' + r.name + '"',
                                            fields: [{ key: 'name', label: 'Name', value: r.name }],
                                            buttons: [{ id: 'ok', label: 'Rename' }, { id: 'cancel', label: 'Cancel' }],
                                            cancel: 'cancel' }).then((a) => {
                                            if (a.button === 'ok') ed.renameGroup(r.id, a.values['name'] ?? '');
                                        });
                                    }}>Ren</button>
                                <button class="small ghost" aria-label={(r.closed ? 'Open group ' : 'Close group ') + r.name}
                                    title={r.closed ? 'Open: inner constraints shown, the parts move on their own'
                                        : 'Close: one rigid object, inner constraints hidden'} data-close-group={r.id}
                                    onClick={(e) => {
                                        e.stopPropagation();
                                        ed.xf.toggleClosed([r.id]);
                                    }}>{r.closed ? 'Opn' : 'Cls'}</button>
                                <button class="small ghost" aria-label={'Ungroup ' + r.name} title="Ungroup"
                                    onClick={(e) => {
                                        e.stopPropagation();
                                        ed.ungroupOne(r.id);
                                    }}>x</button>
                            </td>
                        </tr>
                    ))}
                </tbody>
            </table>
        </div>
    );
}
