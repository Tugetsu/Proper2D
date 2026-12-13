// Web Worker of the DWG import (SPEC 13): LibreDWG (WASM) converts the DWG bytes to DXF
// text off the main thread. Message in: { bytes: Uint8Array }; out: { text, warning } or
// { error }. The module is loaded on the first file and kept.

import { createModule } from '@mlightcad/libredwg-web';
import wasmUrl from '../../node_modules/@mlightcad/libredwg-web/wasm/libredwg-web.wasm?url';
import { dwgToDxf, DwgError, type DwgModule } from '../io/dwg';

let mod: Promise<DwgModule> | null = null;

interface Scope {
    onmessage: ((e: MessageEvent<{ bytes: Uint8Array }>) => void) | null;
    postMessage(m: unknown): void;
}
const scope = self as unknown as Scope;

scope.onmessage = (e) => {
    mod ??= createModule({ locateFile: () => wasmUrl }) as unknown as Promise<DwgModule>;
    mod.then((m) => {
        scope.postMessage(dwgToDxf(m, e.data.bytes));
    }).catch((err: unknown) => {
        scope.postMessage({ error: err instanceof DwgError ? err.message : 'LibreDWG failed: ' + String(err) });
    });
};
