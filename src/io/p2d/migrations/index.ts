// .p2d migrations. MIGRATIONS[n] converts a parsed version-n file object to version n + 1.
// When the format changes: bump P2D_VERSION in writer.ts and add MIGRATIONS[old] here,
// with a test.

import { literalText } from '../../../core/smartText';

export type RawFile = Record<string, unknown>;

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);

// Texts that happen to look like a smart text keep showing what they showed.
function literalTexts(body: Record<string, unknown>): Record<string, unknown> {
    const ents = body['entities'];
    if (!Array.isArray(ents)) return body;
    return { ...body, entities: ents.map((e: unknown) => (isObj(e) && e['type'] === 'text' && typeof e['text'] === 'string'
        ? { ...e, text: literalText(e['text']) } : e)) };
}

export const MIGRATIONS: Readonly<Record<number, (f: RawFile) => RawFile>> = {
    // 1 -> 2 (Phase 8): parts and part instances added. Version 1 files have no parts
    // ("parts" is always empty) and no partRef entities, so the content stays as it is.
    1: (f) => ({ ...f, parts: Array.isArray(f['parts']) ? f['parts'] : [] }),
    // 2 -> 3 (Phase 10): bitmaps. Version 2 files have an empty "images" array and no image
    // entities, so the content stays as it is.
    2: (f) => ({ ...f, images: Array.isArray(f['images']) ? f['images'] : [] }),
    // 3 -> 4 (Phase 12): area and arc length dimensions, settings.layerStates (optional).
    // Version 3 files have neither, so the content stays as it is.
    3: (f) => ({ ...f }),
    // 4 -> 5 (Phase 13): settings.anglePrecision (angles were shown with the length
    // precision) and settings.unit (display unit; all older files are mm); closed groups
    // (optional keys, absent in version 4).
    4: (f) => {
        const s = f['settings'];
        if (typeof s !== 'object' || s === null || Array.isArray(s)) return { ...f };
        const so = s as Record<string, unknown>;
        return { ...f, settings: { ...so, anglePrecision: so['precision'], unit: 'mm' } };
    },
    // 5 -> 6 (Phase 15): part instances may have "distort" (changed proportions). Version 5
    // files have none, so the content stays as it is.
    5: (f) => ({ ...f }),
    // 6 -> 7 (Phase 16): constraints on the axes and the origin, bisector, "nextId", layer
    // "snap", settings "axes". All are optional, so the content stays as it is.
    6: (f) => ({ ...f }),
    // 7 -> 8 (Phase 19): dimensions to circle edges, minor radius, layer "dims" and "cons".
    // Version 7 files have none, so the content stays as it is.
    7: (f) => ({ ...f }),
    // 8 -> 9 (2026-12-21): smart texts and "saved". A text of an older file that holds "=.date" or
    // the like is written "==.date", which shows the same as before.
    8: (f) => {
        const parts = f['parts'];
        return { ...literalTexts(f), ...(Array.isArray(parts) ? { parts: parts.map((p: unknown) => (isObj(p) && isObj(p['content'])
            ? { ...p, content: literalTexts(p['content']) } : p)) } : {}) };
    },
};

// Bring f from version `from` to version `to`. Throws when a step is missing.
export function migrate(f: RawFile, from: number, to: number): RawFile {
    let cur = f;
    for (let v = from; v < to; v++) {
        const step = MIGRATIONS[v];
        if (!step) throw new Error('No migration from version ' + v + ' to ' + (v + 1));
        cur = { ...step(cur), version: v + 1 };
    }
    return cur;
}
