// Phase 9 system clipboard: Proper2D text of a selection (reference point at the origin)
// pasted into another drawing, with layers, constraints, parameters and parts; SVG text
// pasted the same way (lower-left corner as reference point).

import { describe, expect, it } from 'vitest';
import { Drawing } from '../../src/core/drawing';
import { entityShape } from '../../src/core/entities';
import { addInstance } from '../../src/core/parts';
import { pasteDrawing } from '../../src/core/paste';
import { clipText, parseClipText } from '../../src/io/p2d/clip';
import { importSvg, parseSvg } from '../../src/io/svg/reader';
import { addCircle, addLine } from '../../src/tools/create';

function source(): { d: Drawing; ids: number[] } {
    const d = new Drawing();
    const ids: number[] = [];
    d.transact('s', (tx) => {
        const cut = tx.addLayer({ ...structuredClone(d.layer0()), name: 'Cut', color: '#ff0000' });
        tx.setParams([{ name: 'w', expr: '30' }, { name: 'unused', expr: '1' }]);
        const l = addLine(tx, { x: 10, y: 10 }, { x: 40, y: 10 });
        tx.updateEntity(l, { layer: cut });
        const e = d.geo(l);
        if (e?.type !== 'line') throw new Error('line');
        tx.addConstraint({ type: 'hdist', a: e.p1, b: e.p2, expr: 'w', driving: true, label: [0, -5] });
        const c = addCircle(tx, { x: 20, y: 20 }, 3);
        // A part with a circle, used by an instance.
        const pd = new Drawing();
        pd.transact('p', (ptx) => { addCircle(ptx, { x: 0, y: 0 }, 2); });
        const part = tx.addPart({ name: 'Hole', description: '', category: '', tags: [], exposed: [], source: null,
            content: { ...pd.toData(), groups: [] } });
        const inst = addInstance(tx, part, { x: 30, y: 30 });
        addLine(tx, { x: 0, y: 100 }, { x: 1, y: 100 }); // Not selected
        ids.push(l, c, inst);
    });
    return { d, ids };
}

describe('System clipboard (Phase 9)', () => {
    it('copy writes Proper2D text relative to the reference point; paste places it at the click', () => {
        const { d, ids } = source();
        const text = clipText(d, ids, { x: 10, y: 10 });
        expect(text.startsWith('{\n"format": "proper2d"')).toBe(true);
        const src = parseClipText(text);
        expect(src?.entityCount).toBe(3);
        expect(src?.params.map((p) => p.name)).toEqual(['w']); // Only the parameters the dimensions use
        expect(src?.parts().map((p) => p.name)).toEqual(['Hole']);
        // Paste into another window's drawing that already has a parameter w and a layer Cut (blue).
        const t = new Drawing();
        t.transact('t', (tx) => {
            tx.addLayer({ ...structuredClone(t.layer0()), name: 'Cut', color: '#0000ff' });
            tx.setParams([{ name: 'w', expr: '5' }]);
        });
        let res: { entities: number[]; params: string[] } = { entities: [], params: [] };
        t.transact('Paste', (tx) => {
            if (!src) throw new Error('clip');
            res = pasteDrawing(tx, src, { x: 100, y: 200 });
        });
        expect(res.entities).toHaveLength(3);
        expect(res.params).toEqual(['w_2']);
        const types = res.entities.map((id) => t.entity(id)?.type);
        expect(types).toEqual(['line', 'circle', 'partRef']);
        const line = t.entity(res.entities[0] ?? 0);
        const s = line ? entityShape(t, line) : null;
        expect(s).toMatchObject({ k: 'seg', a: { x: 100, y: 200 }, b: { x: 130, y: 200 } });
        expect(t.layer(line?.layer ?? 0)?.color).toBe('#0000ff'); // Layer merged by name
        const dim = t.constraints().find((c) => c.type === 'hdist');
        expect(dim && 'expr' in dim ? dim.expr : null).toBe('w_2');
        expect(t.parts().map((p) => p.name)).toEqual(['Hole']); // The temporary part is gone
        const inst = t.entity(res.entities[2] ?? 0);
        expect(inst?.type === 'partRef' ? t.point(inst.b) : null).toMatchObject({ x: 120, y: 220 });
        expect(parseClipText('hello')).toBeNull();
        expect(parseClipText('{"format": "proper2d", broken')).toBeNull();
    });

    it('SVG text pastes with its lower-left corner as the reference point', () => {
        const svg = '<svg xmlns="http://www.w3.org/2000/svg" width="20mm" height="10mm" viewBox="0 0 20 10">'
            + '<rect x="0" y="0" width="20" height="10" stroke="#00ff00"/></svg>';
        const src = new Drawing();
        importSvg(src, parseSvg(svg), 1);
        const t = new Drawing();
        let ids: number[] = [];
        t.transact('Paste', (tx) => { ids = pasteDrawing(tx, src, { x: 5, y: 5 }).entities; });
        const e = t.entity(ids[0] ?? 0);
        const s = e ? entityShape(t, e) : null;
        const xs = s?.k === 'path' ? s.parts.map((q) => (q.k === 'seg' ? [q.a.x, q.a.y] : [])) : [];
        expect(xs).toEqual([[5, 15], [25, 15], [25, 5], [5, 5]]);
        expect(e?.color).toBe('#00ff00');
    });
});
