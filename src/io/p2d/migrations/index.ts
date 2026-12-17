// .p2d migrations. MIGRATIONS[n] converts a parsed version-n file object to version n + 1.
// When the format changes: bump P2D_VERSION in writer.ts and add MIGRATIONS[old] here,
// with a test.

export type RawFile = Record<string, unknown>;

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
