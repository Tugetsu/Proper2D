// Owner notes on 0.5.0 (2026-12-20): the right-click menu has no File, Edit or Help; File >
// Import... reads DXF, DWG, SVG and PDF by the file's type and Export... asks the format first;
// no next / previous tab entries, Ctrl+Tab does it; the Ctrl+PageDown / PageUp keys given in 0.5.0
// are taken back from saved shortcuts.

import { describe, expect, it, vi } from 'vitest';
import { Actions } from '../../src/app/actions';
import { Autosaver, MemoryStore } from '../../src/app/autosave';
import { Editor } from '../../src/app/editor';
import { CONTEXT_TREE, KEY_TREE } from '../../src/app/keytree';
import { defaultKeyMap, FIXED_KEYS } from '../../src/app/keymap';
import { loadPrefs, PREFS_KEY } from '../../src/app/prefs';
import { MENUS } from '../../src/ui/menus';
import { answerDialog, currentDialog } from '../../src/ui/dialog';
import { FakeDesktop } from './fakeDesktop';

const tick = (): Promise<void> => new Promise((r) => { setTimeout(r, 0); });
const NO = { shift: false, ctrl: false, alt: false };

function setup(): { ed: Editor; pf: FakeDesktop; act: Actions } {
    const ed = new Editor();
    ed.view.setSize(1000, 800);
    const pf = new FakeDesktop();
    const store = new MemoryStore();
    const act = new Actions(ed, pf, new Autosaver(store, () => ({ drawing: ed.rootDrawing, name: ed.fileName })), store);
    return { ed, pf, act };
}

describe('owner notes on 0.5.0', () => {
    it('the right-click menu has the key tree without File, Edit and Help', () => {
        expect(CONTEXT_TREE.items.map((n) => n.key)).toEqual(KEY_TREE.items.map((n) => n.key).filter((k) => !'FEH'.includes(k)));
        const { ed } = setup();
        ed.pointerDown(500, 400, 2, NO);
        ed.pointerUp(500, 400, 2, NO);
        expect(ed.contextMenu).not.toBeNull();
        ed.typeOnCanvas('F');
        expect(ed.messages.at(-1)?.text).toMatch(/No F in the menu/);
        ed.typeOnCanvas('D');
        expect(ed.contextPath).toEqual(['D']);
    });

    it('the File menu has one Import... and one Export..., and no tab entries', () => {
        const file = MENUS.find((m) => m.label === 'File')?.items.filter((i) => i !== 'sep') ?? [];
        const labels = file.map((i) => i.label);
        expect(labels.filter((l) => /^Import|^Export/.test(l))).toEqual(['Import...', 'Export...']);
        expect(labels.some((l) => /tab/i.test(l))).toBe(false);
        expect(FIXED_KEYS.some(([k]) => k === 'Ctrl+Tab')).toBe(true);
        expect([...defaultKeyMap().values()]).not.toContain('nexttab');
    });

    it('Import... picks the reader by the file type and reads a DXF that is not UTF-8', async () => {
        const { ed, pf, act } = setup();
        const dxf = vi.spyOn(act.io, 'importDxfText').mockResolvedValue(undefined);
        const dwg = vi.spyOn(act.io, 'importDwgBytes').mockResolvedValue(undefined);
        const svg = vi.spyOn(act.io, 'importSvgText').mockResolvedValue(undefined);
        const pdf = vi.spyOn(act.io, 'importPdfBytes').mockResolvedValue(undefined);
        // Windows-1252 text: "M\xe4" (a-umlaut) is not UTF-8
        pf.nextBytes = { path: 'C:/d/OLD.DXF', bytes: new Uint8Array([0x4d, 0xe4, 0x0a]) };
        await act.io.importAny();
        expect(dxf).toHaveBeenCalledWith('M\u00e4\n', 'OLD.DXF');
        pf.nextBytes = { path: 'C:/d/a.svg', bytes: new TextEncoder().encode('<svg>\u00e4</svg>') };
        await act.io.importAny();
        expect(svg).toHaveBeenCalledWith('<svg>\u00e4</svg>', 'a.svg');
        pf.nextBytes = { path: 'C:/d/b.dwg', bytes: new Uint8Array([1, 2]) };
        await act.io.importAny();
        expect(dwg).toHaveBeenCalledTimes(1);
        pf.nextBytes = { path: 'C:/d/c.pdf', bytes: new Uint8Array([3]) };
        await act.io.importAny();
        expect(pdf).toHaveBeenCalledTimes(1);
        pf.nextBytes = { path: 'C:/d/notes.txt', bytes: new Uint8Array([3]) };
        await act.io.importAny();
        expect(ed.messages.at(-1)?.text).toMatch(/not a DXF, DWG, SVG or PDF file/);
    });

    it('Export... asks the format, then that format\'s options; the choice is kept', async () => {
        const { act } = setup();
        const svg = vi.spyOn(act.io, 'exportSvg').mockResolvedValue(undefined);
        const png = vi.spyOn(act.io, 'exportPng').mockResolvedValue(undefined);
        let p = act.io.exportAny();
        await tick();
        expect(currentDialog()?.title).toBe('Export');
        answerDialog('ok', 'svg');
        await p;
        expect(svg).toHaveBeenCalledTimes(1);
        p = act.io.exportAny();
        await tick();
        expect(currentDialog()?.field?.value).toBe('svg');
        answerDialog('ok', 'png');
        await p;
        expect(png).toHaveBeenCalledTimes(1);
        p = act.io.exportAny();
        await tick();
        answerDialog('cancel');
        await p;
        expect(svg).toHaveBeenCalledTimes(1);
        expect(png).toHaveBeenCalledTimes(1);
    });

    it('Ctrl+PageDown / PageUp saved by 0.5.0 for the tabs are taken back; other uses of the keys stay', () => {
        const m = new Map<string, string>();
        const st = { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => { m.set(k, v); } };
        m.set(PREFS_KEY, JSON.stringify({ keys: [['Ctrl+PageDown', 'nexttab'], ['Ctrl+PageUp', 'za'], ['Ctrl+P', 'print']], keysVersion: 3 }));
        const keys = loadPrefs(st).keys;
        expect(keys.has('Ctrl+PageDown')).toBe(false);
        expect(keys.get('Ctrl+PageUp')).toBe('za');
        expect(keys.get('Ctrl+P')).toBe('print');
    });
});
