// Library part files (SPEC 11.3): a part is a .p2d file whose drawing is the part's
// content and whose "part" block holds its metadata (format v2). Parts it uses (nested)
// travel in the file's own part list. The content hash identifies the library version a
// drawing's copy came from.

import { Drawing, type Tx } from '../../core/drawing';
import { contentData, contentOfDrawing, copyParts, uniquePartName } from '../../core/parts';
import type { Id, Part, PartSource } from '../../core/types';
import { P2dError, parseP2dFile } from './reader';
import { writeP2d, type PartMeta } from './writer';

export interface PartFile {
    drawing: Drawing; // The part's content, with the parts it uses
    meta: PartMeta;
}

// 64-bit FNV-1a of the text (UTF-16 code units), 16 hex digits.
export function textHash(text: string): string {
    let h = 0xcbf29ce484222325n;
    const prime = 0x100000001b3n;
    const mask = 0xffffffffffffffffn;
    for (let i = 0; i < text.length; i++) {
        h ^= BigInt(text.charCodeAt(i));
        h = (h * prime) & mask;
    }
    return h.toString(16).padStart(16, '0');
}

// Identifies a library file's version: its text without the time of the last save.
export const fileHash = (text: string): string => textHash(text.replace(/^"saved": "[^"]*",\n/m, ''));

// The part as a stand-alone drawing (its content plus the parts it uses).
export function partDrawing(root: Drawing, id: Id): Drawing {
    const p = root.part(id);
    if (!p) throw new Error('No part ' + id);
    const deps = [...root.partDeps(id)].sort((a, b) => a - b);
    const parts = deps.map((pid) => root.part(pid)).filter((q) => q !== undefined).map((q) => ({ ...structuredClone(q),
        source: null }));
    return new Drawing({ ...contentData(p.content), parts });
}

export function partMeta(p: Readonly<Part>): PartMeta {
    return { name: p.name, description: p.description, category: p.category, tags: [...p.tags], exposed: [...p.exposed] };
}

// Text of the library file of a part.
export function partFileText(root: Drawing, id: Id): string {
    const p = root.part(id);
    if (!p) throw new Error('No part ' + id);
    return writeP2d(partDrawing(root, id), partMeta(p));
}

// Read a part file. A plain drawing (no "part" block) is a part named after the file.
export function readPartFile(text: string, fileName: string): PartFile {
    const r = parseP2dFile(text);
    const base = fileName.replace(/^.*[\\/]/, '').replace(/\.p2d$/i, '');
    const meta = r.part ?? { name: base || 'Part', description: '', category: '', tags: [], exposed: [] };
    if (!r.drawing.layerByName('0')) throw new P2dError('A part file needs layer "0"');
    return { drawing: r.drawing, meta };
}

// Content of a part file with its nested parts copied into tx's drawing.
function fileContent(tx: Tx, f: PartFile): Part['content'] {
    const map = copyParts(tx, f.drawing, f.drawing.parts().map((p) => p.id));
    const content = contentOfDrawing(f.drawing);
    for (const e of content.entities) if (e.type === 'partRef') e.part = map.get(e.part) ?? e.part;
    return content;
}

// Add the part of a file to tx's drawing (nested parts too). A part with the same source
// is reused when its hash matches. Returns the part id.
export function addPartFromFile(tx: Tx, f: PartFile, source: PartSource | null): Id {
    const d = tx.drawing;
    if (source) {
        const have = d.parts().find((p) => p.source?.library === source.library && p.source.path === source.path
            && p.source.hash === source.hash);
        if (have) return have.id;
    }
    const content = fileContent(tx, f);
    return tx.addPart({ name: uniquePartName(d, f.meta.name), description: f.meta.description, category: f.meta.category,
        tags: [...f.meta.tags], exposed: [...f.meta.exposed], content, source });
}

// Replace a part's definition with the file's (Update from library): the name stays,
// the rest follows the file. Overrides of parameters no longer exposed are dropped.
export function replacePartFromFile(tx: Tx, id: Id, f: PartFile, source: PartSource | null): void {
    const content = fileContent(tx, f);
    tx.updatePart(id, { description: f.meta.description, category: f.meta.category, tags: [...f.meta.tags],
        exposed: [...f.meta.exposed], content, source });
    for (const e of tx.drawing.entities()) {
        if (e.type !== 'partRef' || e.part !== id) continue;
        const ov = Object.fromEntries(Object.entries(e.overrides).filter(([k]) => f.meta.exposed.includes(k)));
        if (Object.keys(ov).length !== Object.keys(e.overrides).length) tx.updateEntity(e.id, { overrides: ov });
    }
}
