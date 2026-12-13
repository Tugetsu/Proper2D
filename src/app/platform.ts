// Platform adapter (SPEC 2): file dialogs, saving, recent files, start file, window
// close. Browser implementation: File System Access API where available (Chrome/Edge),
// otherwise <input type=file> for open and a download for save. The desktop shell
// (Tauri) has its own implementation in tauriPlatform.ts.

export interface FileRef {
    name: string;
    handle: FileSystemFileHandleLike | null; // Save-in-place handle, browser only
    path?: string; // Full path, desktop only
}

export interface OpenResult {
    ref: FileRef;
    text: string;
}

export interface FileKind {
    description: string;
    ext: string; // '.p2d'
    mime: string;
}

export interface Platform {
    readonly desktop: boolean;
    open(kind: FileKind): Promise<OpenResult | null>;
    // Open a binary file (fonts). exts without the dot.
    openBytes(description: string, exts: readonly string[]): Promise<{ ref: FileRef; bytes: ArrayBuffer } | null>;
    // Save text. With a writable ref (and not saveAs) the file is written in place. Returns
    // the new reference, or null when the user cancelled.
    save(kind: FileKind, name: string, text: string, ref: FileRef | null, saveAs: boolean): Promise<FileRef | null>;
    // Read a file again (Revert, recent files). Null when it cannot be read.
    read(ref: FileRef): Promise<string | null>;
    canRead(ref: FileRef | null): boolean;
    // Recent files, newest first (desktop; the browser has none).
    recent(): Promise<FileRef[]>;
    addRecent(ref: FileRef): Promise<void>;
    // File given on the command line / by the file association, read at start.
    startFile(): Promise<OpenResult | null>;
    // Called when the window is about to close; resolve false to keep it open.
    onCloseRequest(fn: () => Promise<boolean>): void;
    quit(): Promise<void>;
    setTitle(title: string): void;
    // Show the file in the system file manager (desktop).
    reveal(ref: FileRef): Promise<boolean>;
}

// True inside the Tauri webview (the desktop app).
export function isTauri(): boolean {
    return typeof window !== 'undefined' && '__TAURI_INTERNALS__' in window;
}

export const P2D_KIND: FileKind = { description: 'Proper2D drawing', ext: '.p2d', mime: 'application/x-proper2d' };
export const DXF_KIND: FileKind = { description: 'DXF drawing', ext: '.dxf', mime: 'application/dxf' };

// Minimal typings of the File System Access API (not in TypeScript's DOM lib).
interface WritableLike {
    write(data: string): Promise<void>;
    close(): Promise<void>;
}
export interface FileSystemFileHandleLike {
    name: string;
    getFile(): Promise<File>;
    createWritable(): Promise<WritableLike>;
}
interface PickerType {
    description: string;
    accept: Record<string, string[]>;
}
interface PickerWindow {
    showOpenFilePicker?: (o: { types: PickerType[]; multiple: boolean }) => Promise<FileSystemFileHandleLike[]>;
    showSaveFilePicker?: (o: { types: PickerType[]; suggestedName: string }) => Promise<FileSystemFileHandleLike>;
}

const isAbort = (e: unknown): boolean => e instanceof DOMException && e.name === 'AbortError';

export class BrowserPlatform implements Platform {
    readonly desktop = false;
    // Tests switch this off to use the <input>/download fallback that Playwright can drive.
    native = true;

    async read(ref: FileRef): Promise<string | null> {
        if (!ref.handle) return null;
        return (await ref.handle.getFile()).text();
    }

    canRead(ref: FileRef | null): boolean { return ref?.handle != null; }
    recent(): Promise<FileRef[]> { return Promise.resolve([]); }
    addRecent(): Promise<void> { return Promise.resolve(); }
    startFile(): Promise<OpenResult | null> { return Promise.resolve(null); }
    // The browser asks through beforeunload (see app.tsx); nothing else can be done here.
    onCloseRequest(): void { /* Browser: beforeunload */ }
    quit(): Promise<void> {
        window.close();
        return Promise.resolve();
    }

    setTitle(title: string): void { document.title = title; }
    reveal(): Promise<boolean> { return Promise.resolve(false); }

    private get win(): PickerWindow { return window as unknown as PickerWindow; }

    private types(k: FileKind): PickerType[] {
        return [{ description: k.description, accept: { [k.mime]: [k.ext] } }];
    }

    async open(kind: FileKind): Promise<OpenResult | null> {
        const picker = this.native ? this.win.showOpenFilePicker : undefined;
        if (picker) {
            try {
                const [h] = await picker({ types: this.types(kind), multiple: false });
                if (!h) return null;
                const f = await h.getFile();
                return { ref: { name: f.name, handle: h }, text: await f.text() };
            } catch (e) {
                if (isAbort(e)) return null;
                throw e;
            }
        }
        return new Promise((resolve) => {
            const input = document.createElement('input');
            input.type = 'file';
            input.accept = kind.ext;
            input.addEventListener('change', () => {
                const f = input.files?.[0];
                if (!f) {
                    resolve(null);
                    return;
                }
                void f.text().then((text) => { resolve({ ref: { name: f.name, handle: null }, text }); });
            });
            input.addEventListener('cancel', () => { resolve(null); });
            input.click();
        });
    }

    openBytes(_description: string, exts: readonly string[]): Promise<{ ref: FileRef; bytes: ArrayBuffer } | null> {
        return new Promise((resolve) => {
            const input = document.createElement('input');
            input.type = 'file';
            input.accept = exts.map((e) => '.' + e).join(',');
            input.addEventListener('change', () => {
                const f = input.files?.[0];
                if (!f) {
                    resolve(null);
                    return;
                }
                void f.arrayBuffer().then((bytes) => { resolve({ ref: { name: f.name, handle: null }, bytes }); });
            });
            input.addEventListener('cancel', () => { resolve(null); });
            input.click();
        });
    }

    async save(kind: FileKind, name: string, text: string, ref: FileRef | null, saveAs: boolean): Promise<FileRef | null> {
        if (ref?.handle && !saveAs) {
            const w = await ref.handle.createWritable();
            await w.write(text);
            await w.close();
            return ref;
        }
        const picker = this.native ? this.win.showSaveFilePicker : undefined;
        if (picker) {
            try {
                const h = await picker({ types: this.types(kind), suggestedName: name });
                const w = await h.createWritable();
                await w.write(text);
                await w.close();
                return { name: h.name, handle: h };
            } catch (e) {
                if (isAbort(e)) return null;
                throw e;
            }
        }
        const url = URL.createObjectURL(new Blob([text], { type: kind.mime }));
        const a = document.createElement('a');
        a.href = url;
        a.download = name;
        document.body.appendChild(a);
        a.click();
        a.remove();
        setTimeout(() => { URL.revokeObjectURL(url); }, 10000);
        return { name, handle: null };
    }
}
