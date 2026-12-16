// Phase 15, one meaning per key (owner 2026-12-15): Ctrl = no snapping, Shift = constrain /
// add to the selection, zoom keys, wheel; and the selection box: the rotation center goes
// with the selection, parts scale evenly unless Alt is held, the angle is shown live.

import { beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { Editor, type Mods } from '../../src/app/editor';
import { comboFor, comboOf, defaultKeyMap, parseCombo } from '../../src/app/keymap';
import { defaultPrefs, loadPrefs, PREFS_KEY, savePrefs } from '../../src/app/prefs';
import { handleOffset } from '../../src/app/transformBox';
import { Drawing } from '../../src/core/drawing';
import { P } from '../../src/core/entities';
import { shapeBox } from '../../src/core/geom';
import { addInstance, contentFromSelection, explodeInstance, instanceBox, instanceItems } from '../../src/core/parts';
import { applyTransform, planTransform, scale, skew, compose, rotate } from '../../src/core/transform';
import type { Id, LineEnt, PartRefEnt, Pt } from '../../src/core/types';
import { writeDxf } from '../../src/io/dxf/writer';
import { parseP2d } from '../../src/io/p2d/reader';
import { writeP2d } from '../../src/io/p2d/writer';
import { MemoryLibrary } from '../../src/app/library';
import { loadPlaneGcs } from '../../src/solver/planegcs';
import { Solver } from '../../src/solver/system';
import { answerDialog, currentDialog } from '../../src/ui/dialog';

const NO: Mods = { shift: false, ctrl: false, alt: false };
const SHIFT: Mods = { ...NO, shift: true }, CTRL: Mods = { ...NO, ctrl: true }, ALT: Mods = { ...NO, alt: true };

let solver: Solver;
beforeAll(async () => { solver = new Solver(await loadPlaneGcs()); });
let ed: Editor;
beforeEach(() => {
    ed = new Editor();
    ed.setSolver(solver);
    ed.solve.auto = { coincident: false, on: false, mid: false, hv: false };
    ed.view.setSize(1000, 800);
    ed.view.scale = 4;
    ed.view.cx = ed.view.cy = 0;
});
const scr = (x: number, y: number): Pt => ed.view.toScreen({ x, y });
const move = (x: number, y: number, m: Mods = NO): void => { const s = scr(x, y); ed.pointerMove(s.x, s.y, m); };
function click(x: number, y: number, m: Mods = NO): void {
    const s = scr(x, y);
    move(x, y, m);
    ed.pointerDown(s.x, s.y, 0, m);
    ed.pointerUp(s.x, s.y, 0, m);
}
function line(x1: number, y1: number, x2: number, y2: number): Id {
    return ed.drawing.transact('line', (tx) => tx.addEntity({ type: 'line', p1: tx.addPoint(x1, y1), p2: tx.addPoint(x2, y2) }));
}
const lineEnd = (id: Id, k: 'p1' | 'p2'): Pt => { const p = P(ed.drawing, (ed.drawing.entity(id) as LineEnt)[k]); return { x: p.x, y: p.y }; };
const lastLine = (): Id => [...ed.drawing.entities()].at(-1)?.id ?? 0;
const near = (a: Pt | null | undefined, x: number, y: number, n = 6): void => {
    expect(a?.x).toBeCloseTo(x, n);
    expect(a?.y).toBeCloseTo(y, n);
};

describe('modifier keys', () => {
    it('Ctrl frees the point while drawing, also when pressed without moving the mouse', () => {
        line(30, 10, 60, 10);
        ed.runCommand('li');
        click(0, 0, CTRL);
        move(30.5, 10.5);
        near(ed.snapped?.p, 30, 10); // Snaps to the end point
        ed.setMods(CTRL);
        near(ed.snapped?.p, 30.5, 10.5);
        ed.setMods(NO);
        near(ed.snapped?.p, 30, 10);
        click(30.5, 10.5, CTRL);
        near(lineEnd(lastLine(), 'p2'), 30.5, 10.5);
    });

    it('Shift while drawing: 15 degree steps from the last point', () => {
        ed.setSnapMode('free');
        ed.runCommand('li');
        click(0, 0);
        click(40, 1.5, SHIFT);
        const p = lineEnd(lastLine(), 'p2');
        expect(p.y).toBeCloseTo(0, 9);
        expect(p.x).toBeCloseTo(Math.hypot(40, 1.5), 9);
    });

    it('Shift while moving the selection: along 15 degree steps', () => {
        const l = line(0, 0, 40, 0);
        ed.setSnapMode('free');
        ed.setSelection([l]);
        const a = scr(13, 0), b = scr(33, 1);
        ed.pointerMove(a.x, a.y, SHIFT);
        ed.pointerDown(a.x, a.y, 0, SHIFT);
        ed.pointerMove(b.x, b.y, SHIFT);
        ed.pointerUp(b.x, b.y, 0, SHIFT);
        expect(lineEnd(l, 'p1').y).toBeCloseTo(0, 9);
        expect(lineEnd(l, 'p1').x).toBeGreaterThan(19);
    });

    it('Shift+click adds and removes; a Ctrl box selects like a plain box', () => {
        const a = line(0, 0, 10, 0), b = line(0, 20, 10, 20);
        ed.setSelection([a]);
        click(5, 20, SHIFT);
        expect([...ed.selection]).toEqual([a, b]);
        click(5, 0, SHIFT);
        expect([...ed.selection]).toEqual([b]);
        const p = scr(-5, 5), q = scr(15, -5);
        ed.pointerDown(p.x, p.y, 0, CTRL);
        ed.pointerMove(q.x, q.y, CTRL);
        ed.pointerUp(q.x, q.y, 0, CTRL);
        expect([...ed.selection]).toEqual([a]);
    });

    it('the wheel zooms; Shift+wheel and sideways scrolling pan', () => {
        const s0 = ed.view.scale, cx = ed.view.cx;
        ed.wheel(500, 400, -100);
        expect(ed.view.scale).toBeGreaterThan(s0);
        const s1 = ed.view.scale;
        ed.wheel(500, 400, 100, 0, SHIFT);
        expect(ed.view.scale).toBe(s1);
        expect(ed.view.cx).toBeGreaterThan(cx);
        ed.wheel(500, 400, 0, -100);
        expect(ed.view.cx).toBeCloseTo(cx, 9);
    });
});

describe('shortcuts', () => {
    const key = (k: string, m: Partial<{ shiftKey: boolean; altKey: boolean }> = {}): string | null =>
        comboOf({ key: k, ctrlKey: true, shiftKey: false, altKey: false, ...m });
    it('zoom keys work on any keyboard layout', () => {
        const map = defaultKeyMap();
        for (const c of [key('+'), key('='), key('+', { shiftKey: true })]) expect(map.get(c ?? '')).toBe('zoomin');
        expect(map.get(key('-') ?? '')).toBe('zoomout');
        expect(map.get(key('0') ?? '')).toBe('za');
        expect(parseCombo('Ctrl+Plus')).toBe('Ctrl+Plus');
        expect(parseCombo('Ctrl+-')).toBe('Ctrl+Minus');
    });

    it('a browser tab shows the New / Close keys that work there', () => {
        expect(comboFor(defaultKeyMap(), 'new')).toBe('Ctrl+N');
        expect(comboFor(defaultKeyMap(), 'new', true)).toBe('Alt+N');
        expect(comboFor(defaultKeyMap(), 'close', true)).toBe('Alt+W');
    });

    it('shortcuts saved by an older version get the new keys; interface size is stored', () => {
        const mem = new Map<string, string>([[PREFS_KEY, JSON.stringify({ keys: [['Alt+N', 'li'], ['F8', 'readout']] })]]);
        const store = { getItem: (k: string) => mem.get(k) ?? null, setItem: (k: string, v: string) => { mem.set(k, v); } };
        const r = loadPrefs(store);
        expect(r.keys.get('Ctrl+Plus')).toBe('zoomin');
        expect(r.keys.get('Alt+N')).toBe('li'); // Taken: stays
        r.keys.delete('Ctrl+Plus');
        savePrefs(store, { ...defaultPrefs(), uiScale: 150 }, r.keys);
        const again = loadPrefs(store);
        expect(again.keys.has('Ctrl+Plus')).toBe(false); // Removed by the user: stays away
        expect(again.prefs.uiScale).toBe(150);
    });
});

describe('selection box', () => {
    const handle = (id: string): Pt => {
        const h = ed.boxView()?.handles.find((x) => x.id === id);
        if (!h) throw new Error('no handle ' + id);
        const s = ed.view.toScreen(h.p), [ox, oy] = handleOffset(h.id);
        return { x: s.x + ox, y: s.y + oy };
    };
    const drag = (a: Pt, b: Pt, m: Mods = NO, up = true): void => {
        ed.pointerMove(a.x, a.y, m);
        ed.pointerDown(a.x, a.y, 0, m);
        ed.pointerMove(b.x, b.y, m);
        if (up) ed.pointerUp(b.x, b.y, 0, m);
    };

    it('the moved rotation center goes with the selection: drag, arrow keys, undo', async () => {
        const l = line(0, 0, 40, 20);
        ed.setSnapMode('free');
        ed.setSelection([l]);
        ed.boxView();
        ed.boxMode = 'rotate';
        ed.rotCenter = { x: 0, y: 0 };
        drag(scr(30, 5), scr(50, 15));
        near(ed.rotCenter, 20, 10);
        const step = ed.nudgeStep;
        ed.nudge(1, 0, false);
        await ed.pendingTransform;
        near(ed.rotCenter, 20 + step, 10);
        ed.runCommand('oo');
        const bv = ed.boxView();
        near(bv?.center, ((bv?.box.minX ?? 0) + (bv?.box.maxX ?? 0)) / 2, ((bv?.box.minY ?? 0) + (bv?.box.maxY ?? 0)) / 2);
    });

    function part(): Id {
        const d = ed.drawing;
        const ids = d.transact('shape', (tx) => {
            const p = [[0, 0], [40, 0], [40, 20], [0, 20]].map(([x = 0, y = 0]) => tx.addPoint(x, y));
            const ls = p.map((q, i) => tx.addEntity({ type: 'line', p1: q, p2: p[(i + 1) % 4] ?? q }));
            return [...ls, tx.addEntity({ type: 'circle', c: tx.addPoint(20, 10), r: 5 })];
        });
        const { content } = contentFromSelection(d, ids, { x: 0, y: 0 });
        return d.transact('part', (tx) => {
            const pid = tx.addPart({ name: 'Plate', description: '', category: '', tags: [], exposed: [], content, source: null });
            tx.removeEntities(ids);
            return addInstance(tx, pid, { x: 0, y: 0 });
        });
    }
    const size = (id: Id): [number, number] => {
        const b = instanceBox(ed.drawing, ed.drawing.entity(id) as PartRefEnt);
        return [b.maxX - b.minX, b.maxY - b.minY];
    };

    it('a part scales evenly; with Alt the side handle changes its proportions', async () => {
        const i = part();
        ed.setSnapMode('free');
        ed.setSelection([i]);
        let e = handle('e');
        drag(e, { x: e.x + 160, y: e.y }); // 40 -> 80 mm
        await ed.pendingTransform;
        expect(size(i)[0]).toBeCloseTo(80, 6);
        expect(size(i)[1]).toBeCloseTo(40, 6);
        ed.runCommand('oo');
        ed.setSelection([i]);
        e = handle('e');
        drag(e, { x: e.x + 160, y: e.y }, ALT);
        await ed.pendingTransform;
        expect(size(i)[0]).toBeCloseTo(80, 6);
        expect(size(i)[1]).toBeCloseTo(20, 6);
        const ell = instanceItems(ed.drawing, ed.drawing.entity(i) as PartRefEnt).find((x) => x.ent.type === 'circle')?.shape;
        expect(ell).toMatchObject({ k: 'ell' });
        if (ell) expect(shapeBox(ell).maxX - shapeBox(ell).minX).toBeCloseTo(20, 4);
    });

    it('rotating a part shows its angle live; skewing one needs Alt', async () => {
        const i = part();
        ed.setSnapMode('free');
        ed.setSelection([i]);
        ed.boxView();
        ed.boxMode = 'rotate';
        const c = ed.view.toScreen({ x: 20, y: 10 }), ne = handle('ne');
        const r = Math.hypot(ne.x - c.x, ne.y - c.y), a0 = Math.atan2(ne.y - c.y, ne.x - c.x) - Math.PI / 6;
        drag(ne, { x: c.x + r * Math.cos(a0), y: c.y + r * Math.sin(a0) }, SHIFT, false);
        expect(ed.readoutLines()).toEqual(['Angle: 30\u00B0', 'Turned: 30\u00B0']);
        ed.escape();
        ed.pointerUp(0, 0, 0, NO);
        await ed.pendingTransform;
        ed.setSelection([i]);
        ed.boxView();
        ed.boxMode = 'rotate';
        const before = JSON.stringify(ed.drawing.entity(i));
        const n = handle('n');
        drag(n, { x: n.x + 40, y: n.y });
        await ed.pendingTransform;
        expect(JSON.stringify(ed.drawing.entity(i))).toBe(before);
        drag(n, { x: n.x + 40, y: n.y }, ALT);
        await ed.pendingTransform;
        expect((ed.drawing.entity(i) as PartRefEnt).distort?.[0]).toBeCloseTo(1, 6);
    });

    it('any stretch, skew, turn and mirror maps the part exactly; saved, opened and exploded the same', () => {
        const i = part();
        const d = ed.drawing;
        const pts = (dr: Drawing): Pt[] => {
            const e = [...dr.entities()].find((x) => x.type === 'partRef') as PartRefEnt;
            return instanceItems(dr, e).flatMap((it) => (it.shape.k === 'seg' ? [it.shape.a] : []));
        };
        const m = compose(rotate(0.7), compose(skew(0.4, 0), scale(-2, 0.5)));
        const p0 = pts(d);
        for (const t of [scale(1.5, 3), m]) {
            const want = pts(d).map((p) => ({ x: t.a * p.x + t.c * p.y + t.e, y: t.b * p.x + t.d * p.y + t.f }));
            d.transact('t', (tx) => applyTransform(tx, t, planTransform(d, [i], t), { scaleDims: true, drop: true, dropLinking: false }));
            pts(d).forEach((p, k) => { near(p, want[k]?.x ?? 0, want[k]?.y ?? 0); });
        }
        expect(p0).toHaveLength(4);
        const back = parseP2d(writeP2d(d));
        pts(back).forEach((p, k) => { near(p, pts(d)[k]?.x ?? 0, pts(d)[k]?.y ?? 0, 5); });
        expect(writeP2d(d)).toContain('"distort": [');
        // A skewed part cannot be a DXF INSERT: written as geometry.
        expect(writeDxf(d, { blocks: true }).text).not.toContain('INSERT');
        const want = pts(d);
        const out = d.transact('x', (tx) => explodeInstance(tx, i)).entities;
        const got = out.flatMap((id) => { const e = d.entity(id); return e?.type === 'line' ? [P(d, e.p1)] : []; });
        got.forEach((p, k) => { near(p, want[k]?.x ?? 0, want[k]?.y ?? 0); });
        expect(out.some((id) => d.entity(id)?.type === 'ellipse')).toBe(true);
    });

    it('explodes a stretched part that holds a closed group and a polyline with arcs', () => {
        const d = ed.drawing;
        const i = d.transact('p', (tx) => {
            const pl = tx.addEntity({ type: 'polyline', v: [tx.addPoint(0, 0), tx.addPoint(10, 0)],
                segs: [{ k: 'arc', c: tx.addPoint(5, 0), ccw: false }], closed: false } as never);
            tx.updateGroup(tx.addGroup('G', [pl]), { closed: true });
            const { content } = contentFromSelection(tx.drawing, [pl], { x: 0, y: 0 });
            const pid = tx.addPart({ name: 'A', description: '', category: '', tags: [], exposed: [], content, source: null });
            tx.removeEntities([pl]);
            return addInstance(tx, pid, { x: 0, y: 0 });
        });
        d.transact('t', (tx) => applyTransform(tx, scale(1, 2), planTransform(d, [i], scale(1, 2)), { scaleDims: true, drop: true, dropLinking: false }));
        const b0 = instanceBox(d, d.entity(i) as PartRefEnt);
        expect(b0.maxY).toBeCloseTo(10, 4);
        d.transact('x', (tx) => explodeInstance(tx, i));
        ed.runCommand('ta');
        const b = ed.selectionBox();
        expect(b?.maxY).toBeCloseTo(10, 4);
        expect(b?.maxX).toBeCloseTo(10, 4);
    });
});

describe('click selects, double-click edits', () => {
    const dbl = (x: number, y: number, m: Mods = NO): void => {
        click(x, y, m);
        click(x, y, m);
        const s = scr(x, y);
        ed.doubleClick(s.x, s.y, m);
    };
    const drag = (a: Pt, b: Pt): void => {
        const p = scr(a.x, a.y), q = scr(b.x, b.y);
        ed.pointerMove(p.x, p.y, NO);
        ed.pointerDown(p.x, p.y, 0, NO);
        ed.pointerMove(q.x, q.y, NO);
        ed.pointerUp(q.x, q.y, 0, NO);
    };

    it('a line: click selects, the second click rotates, a double-click shows the vertices of its chain', () => {
        ed.setSnapMode('free');
        const a = line(0, 0, 40, 0), b = line(40, 0, 40, 30), c = line(0, 60, 40, 60);
        click(20, 0);
        expect([...ed.selection]).toEqual([a]);
        expect(ed.nodesOn).toBe(false);
        expect(ed.boxView()?.mode).toBe('scale');
        drag({ x: 0, y: 0 }, { x: 5, y: 5 }); // On the end point: not editable, so the whole line moves or scales
        expect(Math.abs(lineEnd(a, 'p1').y - lineEnd(a, 'p2').y)).toBeLessThan(1e-9);
        ed.runCommand('oo');
        ed.setSelection([]);
        click(20, 0);
        click(20, 0);
        expect(ed.boxView()?.mode).toBe('rotate');
        ed.setSelection([]);
        dbl(20, 0);
        expect([...ed.selection].sort()).toEqual([a, b].sort());
        expect(ed.nodesOn).toBe(true);
        expect(ed.boxView()).toBeNull();
        drag({ x: 0, y: 0 }, { x: -10, y: 5 });
        near(lineEnd(a, 'p1'), -10, 5);
        near(lineEnd(a, 'p2'), 40, 0);
        ed.setSelection([...ed.selection, c]); // Another selection: selected only
        expect(ed.nodesOn).toBe(false);
    });

    it('a polyline shows its vertices and those of the objects connected to it (Phase 16); Esc goes back to the box', () => {
        ed.setSnapMode('free');
        const pl = ed.drawing.transact('p', (tx) => tx.addEntity({ type: 'polyline', v: [tx.addPoint(0, 0), tx.addPoint(30, 0), tx.addPoint(30, 20)],
            segs: [{ k: 'line' }, { k: 'line' }], closed: false }));
        const l = line(30, 20, 60, 20);
        dbl(15, 0);
        expect(new Set(ed.selection)).toEqual(new Set([pl, l]));
        drag({ x: 30, y: 0 }, { x: 35, y: -5 });
        const e = ed.drawing.entity(pl);
        near(P(ed.drawing, e?.type === 'polyline' ? e.v[1] ?? 0 : 0), 35, -5);
        ed.escape(); // The dragged vertex is not selected: leaves the vertices
        expect(ed.nodesOn).toBe(false);
        expect(ed.boxView()).not.toBeNull();
    });

    it('text opens its dialog: the canvas shows the new text, only OK changes the drawing', async () => {
        const t = ed.drawing.transact('t', (tx) => tx.addEntity({ type: 'text', p: tx.addPoint(0, 0), text: 'Abc', font: 'Liberation Sans',
            fontKind: 'outline', height: 5, angle: 0, spacing: 0, lineSpacing: 1, halign: 'left', valign: 'baseline' }));
        const read = (): string => { const e = ed.drawing.entity(t); return e?.type === 'text' ? e.text + '|' + e.height + '|' + e.halign : ''; };
        ed.setSelection([t]);
        for (const button of ['cancel', 'ok']) {
            ed.editText(t);
            const spec = currentDialog();
            expect(spec?.fields?.map((f) => f.key)).toEqual(expect.arrayContaining(['text', 'font', 'height', 'halign']));
            const v = { ...Object.fromEntries((spec?.fields ?? []).map((f) => [f.key, f.value])), text: 'Two\nlines', height: '8', halign: 'center' };
            expect(spec?.onChange?.({ ...v, height: 'x+' })).toMatch(/Height/);
            spec?.onChange?.(v);
            expect(ed.previewEnt).toMatchObject({ text: 'Two\nlines', height: 8, halign: 'center' });
            expect(read()).toBe('Abc|5|left');
            answerDialog(button, undefined, v);
            expect(await ed.pendingDialog).toBe(button === 'ok');
            expect(ed.previewEnt).toBeNull();
        }
        expect(read()).toBe('Two\nlines|8|center');
        ed.runCommand('oo');
        expect(read()).toBe('Abc|5|left'); // One undo step
    });

    it('a library part file can be deleted', async () => {
        const lib = new MemoryLibrary('L');
        await lib.write('Holes/A.p2d', 'x');
        await lib.remove('Holes/A.p2d');
        expect(await lib.list()).toEqual([]);
        await expect(lib.remove('Holes/A.p2d')).rejects.toThrow('No file');
    });
});

describe('right-click menu and key panel', () => {
    const right = (x: number, y: number): void => {
        const s = scr(x, y);
        move(x, y);
        ed.pointerDown(s.x, s.y, 2, NO);
        ed.pointerUp(s.x, s.y, 2, NO);
    };

    it('letters go down the submenus as in the key tree, Backspace goes up, a leaf runs', () => {
        right(50, 50);
        expect(ed.contextMenu).not.toBeNull();
        ed.typeOnCanvas('d');
        ed.typeOnCanvas('a');
        expect(ed.contextPath).toEqual(['D', 'A']);
        expect(ed.keyPath).toBeNull(); // The menu, not the key panel
        ed.keyTreeBack();
        expect(ed.contextPath).toEqual(['D']);
        ed.typeOnCanvas('a');
        ed.typeOnCanvas('c');
        expect(ed.contextMenu).toBeNull();
        expect(ed.contextPath).toEqual([]);
        expect(ed.tool?.id).toBe('ar');
    });

    it('digits pick the entries for the selection; a press on the canvas only closes the menu (Phase 16)', () => {
        const id = ed.drawing.transact('l', (tx) => tx.addEntity({ type: 'line', p1: tx.addPoint(0, 0), p2: tx.addPoint(80, 30) }));
        ed.setSelection([id]);
        right(40, 15);
        expect(ed.contextTitle()).toBe('Line ' + id);
        expect(ed.contextItems()[0]).toMatchObject({ label: 'Horizontal', cmd: 'kh' });
        ed.typeOnCanvas('1');
        expect(ed.contextMenu).toBeNull();
        expect(ed.drawing.constraints().map((c) => c.type)).toEqual(['hor']);
        ed.setSelection([]);
        right(40, 60);
        expect(ed.contextTitle()).toBe('Commands');
        ed.typeOnCanvas('1'); // Paste: nothing to paste
        expect(ed.contextMenu).not.toBeNull();
        const s = scr(0, 0);
        ed.pointerDown(s.x, s.y, 0, NO);
        ed.pointerUp(s.x, s.y, 0, NO);
        expect(ed.contextMenu).toBeNull();
    });

    it('a press on the canvas closes the key panel and does nothing else (Phase 16)', () => {
        ed.runCommand('py');
        ed.typeOnCanvas('t');
        expect(ed.keyPanel()).not.toBeNull();
        const s = scr(20, 20);
        move(20, 20);
        ed.pointerDown(s.x, s.y, 0, NO);
        ed.pointerUp(s.x, s.y, 0, NO);
        expect(ed.keyPanel()).toBeNull();
        expect(ed.tool?.base()).toBeNull(); // No point placed
        ed.pointerDown(s.x, s.y, 0, NO);
        ed.pointerUp(s.x, s.y, 0, NO);
        expect(ed.tool?.base()).toMatchObject({ x: 20, y: 20 });
        ed.exitTool();
    });

    it('each level of the key panel opens at the cursor', () => {
        move(10, 10);
        ed.typeOnCanvas('m');
        expect(ed.keyAt).toEqual(scr(10, 10));
        move(30, -5);
        ed.typeOnCanvas('t');
        expect(ed.keyAt).toEqual(scr(30, -5));
        expect(ed.keyPath).toEqual(['M', 'T']);
    });
});
