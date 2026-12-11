// .p2d migrations. MIGRATIONS[n] converts a parsed version-n file object to version n + 1.
// Version 1 is the first version, so there are none yet. When the format changes:
// bump P2D_VERSION in writer.ts and add MIGRATIONS[old] here, with a test.

export type RawFile = Record<string, unknown>;

export const MIGRATIONS: Readonly<Record<number, (f: RawFile) => RawFile>> = {};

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
