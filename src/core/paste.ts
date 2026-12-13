// Paste of a whole source drawing (system clipboard: Proper2D text from another window,
// or SVG text) with its origin as the reference point. The source goes in as a temporary
// part that is placed and exploded at once, so layers (by name), parameters (renamed to
// stay unique), constraints, groups and nested part instances (their parts copied) come
// along exactly as an exploded instance does; the temporary part is removed again.

import type { Drawing, Tx } from './drawing';
import { addInstance, contentOfDrawing, copyParts, ensurePartLayers, explodeInstance, uniquePartName } from './parts';
import type { Id, Pt } from './types';

export function pasteDrawing(tx: Tx, src: Drawing, at: Pt): { entities: Id[]; params: string[] } {
    const d = tx.drawing;
    const pmap = copyParts(tx, src, src.parts().map((p) => p.id));
    const content = contentOfDrawing(src);
    // Bitmap data is copied into the drawing first (the temporary part's images resolve there).
    const imap = new Map<Id, Id>();
    for (const m of src.usedImages()) {
        const { id, ...rec } = m;
        imap.set(id, tx.addImage(structuredClone(rec)));
    }
    for (const e of content.entities) if (e.type === 'image') e.image = imap.get(e.image) ?? e.image;
    for (const e of content.entities) if (e.type === 'partRef') e.part = pmap.get(e.part) ?? e.part;
    const tmp = tx.addPart({ name: uniquePartName(d, 'Pasted'), description: '', category: '', tags: [], exposed: [], content,
        source: null });
    ensurePartLayers(tx, tmp);
    // On layer "0": the source's layer "0" maps to the instance's layer.
    const inst = addInstance(tx, tmp, at, { layer: d.layer0().id });
    const r = explodeInstance(tx, inst);
    tx.removePart(tmp);
    // Parts copied but used only by the temporary part's own content stay (they are used by
    // the pasted instances, if any).
    return { entities: r.entities, params: r.params };
}
