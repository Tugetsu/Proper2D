// System clipboard text of Proper2D entities (owner decision 2026-12-13): a complete .p2d
// document of the selection with the reference point moved to the origin, so another
// Proper2D window pastes it as a drawing (core/paste.ts). Constraints among the selected
// geometry, the parameters they use, layers, groups and used parts come along. No DOM.

import { Drawing } from '../../core/drawing';
import { contentFromSelection } from '../../core/parts';
import type { Id, Part, Pt } from '../../core/types';
import { parseP2d } from './reader';
import { writeP2d } from './writer';

export function clipText(d: Drawing, ids: Iterable<Id>, ref: Pt): string {
    const { content } = contentFromSelection(d, ids, ref);
    // Parts the content uses, with the parts those use.
    const parts = new Map<Id, Part>();
    const want = (pid: Id): void => {
        const p = d.part(pid);
        if (!p || parts.has(pid)) return;
        parts.set(pid, structuredClone(p));
        for (const e of p.content.entities) if (e.type === 'partRef') want(e.part);
    };
    for (const e of content.entities) if (e.type === 'partRef') want(e.part);
    const data = d.toData();
    const out = new Drawing({
        settings: { ...data.settings, currentLayer: d.layer0().id }, layers: content.layers, params: content.params,
        points: content.points, entities: content.entities, constraints: content.constraints, groups: content.groups,
        parts: [...parts.values()],
        images: d.usedImages().filter((m) => content.entities.some((e) => e.type === 'image' && e.image === m.id))
            .map((m) => structuredClone(m)),
    });
    return writeP2d(out);
}

// The drawing of clipboard text when it is a Proper2D document, else null.
export function parseClipText(text: string): Drawing | null {
    if (!/^\s*\{[\s\S]*"format"\s*:\s*"proper2d"/.test(text.slice(0, 400))) return null;
    try {
        return parseP2d(text);
    } catch {
        return null;
    }
}
