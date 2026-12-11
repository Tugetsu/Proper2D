// Platform adapter (SPEC 2): file dialogs and saving. Browser implementation: File
// System Access API where available (Chrome/Edge), otherwise <input type=file> for open
// and a download for save. The desktop shell (Phase 3) gets its own implementation.

export interface FileRef {
    name: string;
    handle: FileSystemFileHandleLike | null; // Save-in-place handle, browser only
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
    open(kind: FileKind): Promise<OpenResult | null>;
    // Save text. With ref.handle (and not saveAs) the file is written in place. Returns the
    // new reference, or null when the user cancelled.
    save(kind: FileKind, name: string, text: string, ref: FileRef | null, saveAs: boolean): Promise<FileRef | null>;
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
    // Tests switch this off to use the <input>/download fallback that Playwright can drive.
    native = true;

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
