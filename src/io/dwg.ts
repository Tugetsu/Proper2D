// DWG import (SPEC 13): LibreDWG (WASM, `@mlightcad/libredwg-web`) writes the DWG as DXF
// text, which the DXF reader turns into the same intermediate model. The WASM module runs
// in a Web Worker in the app (src/app/dwgWorker.ts) and directly in the unit tests. No DOM.

// The part of the LibreDWG module used here.
export interface DwgModule {
    FS: {
        writeFile(path: string, data: Uint8Array): void;
        readFile(path: string): Uint8Array;
        unlink(path: string): void;
        analyzePath(path: string, dontResolveLastLink: boolean): { exists: boolean };
    };
    dwg_write_dxf(input: string, output: string): number;
}

export class DwgError extends Error {
    constructor(msg: string) {
        super(msg);
        this.name = 'DwgError';
    }
}

// AutoCAD release of a DWG from its first 6 bytes (null: not a DWG file).
const VERSIONS: Readonly<Record<string, string>> = {
    AC1009: 'R11/R12', AC1012: 'R13', AC1014: 'R14', AC1015: '2000', AC1018: '2004', AC1021: '2007', AC1024: '2010',
    AC1027: '2013', AC1032: '2018',
};

export function dwgVersion(bytes: Uint8Array): string | null {
    const tag = String.fromCharCode(...bytes.subarray(0, 6));
    if (!/^AC\d{4}$/.test(tag)) return null;
    return VERSIONS[tag] ?? tag;
}

// LibreDWG errors from this value up are critical (DWG_ERR_CRITICAL); lower ones are
// warnings about parts it could not read.
const ERR_CRITICAL = 128;

// DXF text of a DWG file.
export function dwgToDxf(m: DwgModule, bytes: Uint8Array): { text: string; warning: string | null } {
    if (!dwgVersion(bytes)) throw new DwgError('Not a DWG file');
    const input = 'in.dwg', output = 'out.dxf';
    try {
        m.FS.writeFile(input, bytes);
        const err = m.dwg_write_dxf(input, output);
        if (err >= ERR_CRITICAL || !m.FS.analyzePath(output, false).exists) {
            throw new DwgError('LibreDWG could not read the file (error ' + err + ')');
        }
        const raw = m.FS.readFile(output);
        // DXF of R2007 and later is UTF-8; older ones use the drawing's code page (read as
        // Windows-1252 when the text is not valid UTF-8).
        let text: string;
        try {
            text = new TextDecoder('utf-8', { fatal: true }).decode(raw);
        } catch {
            text = new TextDecoder('windows-1252').decode(raw);
        }
        return { text, warning: err !== 0 ? 'LibreDWG reported problems reading the file (code ' + err + ')' : null };
    } finally {
        for (const f of [input, output]) if (m.FS.analyzePath(f, false).exists) m.FS.unlink(f);
    }
}
