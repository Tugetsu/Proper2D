// Linetype scale (owner decision 2026-12-13): drawing and entity scale, dashes never solid,
// file format, property editor, DXF $LTSCALE / group 48.

import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Ajv2020 } from 'ajv/dist/2020.js';
import { afterAll, describe, expect, it } from 'vitest';
import { Editor } from '../../src/app/editor';
import { applyProperty, getProperties } from '../../src/app/properties';
import { Drawing } from '../../src/core/drawing';
import { evalExpr } from '../../src/core/expr';
import { importDxf, parseDxf } from '../../src/io/dxf/reader';
import { writeDxfR12 } from '../../src/io/dxf/writer';
import { parseP2d } from '../../src/io/p2d/reader';
import { writeP2d } from '../../src/io/p2d/writer';
import { dashFor } from '../../src/render/renderer';
import { addLine } from '../../src/tools/create';

const tmp = mkdtempSync(join(tmpdir(), 'p2d-lt-'));
afterAll(() => { rmSync(tmp, { recursive: true, force: true }); });

function dashed(): { d: Drawing; id: number } {
    const d = new Drawing();
    const id = d.transact('l', (tx) => {
        const l = addLine(tx, { x: 0, y: 0 }, { x: 100, y: 0 });
        tx.updateEntity(l, { linetype: 'DASHED', ltscale: 2.5 });
        tx.setSettings({ ltscale: 4 });
        return l;
    });
    return { d, id };
}

describe('linetype scale', () => {
    it('dashes scale with the view and the scales; zoomed out they keep a minimum size, never solid', () => {
        expect(dashFor('DASHED', 1)).toEqual([12.7, 6.35]);
        expect(dashFor('DASHED', 2)).toEqual([25.4, 12.7]);
        const far = dashFor('DASHED', 0.001); // 1000 mm per px
        expect(far.length).toBe(2);
        expect(Math.min(...far)).toBeCloseTo(3, 9);
        expect((far[0] ?? 0) / (far[1] ?? 1)).toBeCloseTo(2, 9); // Pattern proportions kept
        expect(dashFor('CONTINUOUS', 1)).toEqual([]);
    });

    it('drawing setting is undoable; entity scale is a property; both are saved', () => {
        const ed = new Editor();
        expect(ed.drawing.settings.ltscale).toBe(1);
        expect(ed.setLtscale(0)).toBe(false);
        expect(ed.setLtscale(2)).toBe(true);
        expect(ed.drawing.settings.ltscale).toBe(2);
        ed.drawing.undo();
        expect(ed.drawing.settings.ltscale).toBe(1);
        const { d, id } = dashed();
        expect(getProperties(d, new Set([id])).find((f) => f.key === 'ltscale')?.value).toBe('2.5');
        applyProperty(d, new Set([id]), 'ltscale', '0.5*3', (s) => evalExpr(s));
        expect(d.entity(id)?.ltscale).toBe(1.5);
        expect(() => { applyProperty(d, new Set([id]), 'ltscale', '0', (s) => evalExpr(s)); }).toThrow(/greater than zero/);
        const text = writeP2d(d);
        expect(text).toContain('"ltscale": 4}');
        expect(text).toContain('"linetype": "DASHED", "ltscale": 1.5');
        const schema = JSON.parse(readFileSync('src/io/p2d/p2d-v6.schema.json', 'utf8')) as object;
        expect(new Ajv2020({ allErrors: true }).compile(schema)(JSON.parse(text))).toBe(true);
        const d2 = parseP2d(text);
        expect(d2.settings.ltscale).toBe(4);
        expect(d2.entity(id)?.ltscale).toBe(1.5);
        // Older files without the keys read as 1.
        const old = text.replace(', "ltscale": 4}', '}').replace(', "ltscale": 1.5', '');
        const d3 = parseP2d(old);
        expect(d3.settings.ltscale).toBe(1);
        expect(d3.entity(id)?.ltscale).toBe(1);
        expect(() => parseP2d(text.replace('"ltscale": 1.5', '"ltscale": -1'))).toThrow(/ltscale/);
    });

    it('DXF: $LTSCALE and group 48 are written (ezdxf reads them) and imported with the same look', () => {
        const { d, id } = dashed();
        const text = writeDxfR12(d).text;
        const file = join(tmp, 'lt.dxf');
        writeFileSync(file, text);
        const r = spawnSync('python', ['-P', '-c', `
import ezdxf, json, sys
doc = ezdxf.readfile(sys.argv[1])
e = list(doc.modelspace())[0]
print(json.dumps({'lts': doc.header.get('$LTSCALE'), 'e': e.dxf.get('ltscale', 1), 'errors': len(doc.audit().errors)}))
`, file], { encoding: 'utf8' });
        expect(r.status).toBe(0);
        expect(JSON.parse(r.stdout)).toEqual({ lts: 4, e: 2.5, errors: 0 });
        const d2 = new Drawing(); // Drawing scale 1: the entity gets 2.5 x 4
        importDxf(d2, parseDxf(text), 1);
        const e2 = [...d2.entities()][0];
        expect(e2?.ltscale).toBe(10);
        expect(e2?.linetype).toBe('DASHED');
        expect(d.entity(id)?.ltscale).toBe(2.5);
    });
});
