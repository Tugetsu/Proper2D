// Phase 9 DWG import: LibreDWG (WASM) converts DWG fixtures of R14 to 2018 into DXF text,
// which the DXF reader imports like any DXF (owner 2026-12-13: LibreDWG test data).

import { readdirSync, readFileSync } from 'node:fs';
import { beforeAll, describe, expect, it } from 'vitest';
import { createModule } from '@mlightcad/libredwg-web';
import { Drawing } from '../../src/core/drawing';
import { dwgToDxf, dwgVersion, DwgError, type DwgModule } from '../../src/io/dwg';
import { importDxf, parseDxf } from '../../src/io/dxf/reader';

const DIR = 'tests/fixtures/dwg/';
let m: DwgModule;
beforeAll(async () => {
    m = await createModule();
});

function load(name: string): Drawing {
    const bytes = new Uint8Array(readFileSync(DIR + name));
    const { text } = dwgToDxf(m, bytes);
    const data = parseDxf(text);
    const d = new Drawing();
    const { report } = importDxf(d, data, data.unitMm ?? 1);
    expect(report.skipped).toBe(0);
    return d;
}

const kinds = (d: Drawing): Record<string, number> => {
    const out: Record<string, number> = {};
    for (const e of d.entities()) out[e.type] = (out[e.type] ?? 0) + 1;
    return out;
};

describe('DWG import (Phase 9)', () => {
    it('reads the release of every fixture: R14 to 2018', () => {
        const versions = readdirSync(DIR).filter((f) => f.endsWith('.dwg'))
            .map((f) => dwgVersion(new Uint8Array(readFileSync(DIR + f))));
        expect(new Set(versions)).toEqual(new Set(['R14', '2000', '2004', '2007', '2010', '2013', '2018']));
    });

    it('every fixture converts and imports', () => {
        for (const f of readdirSync(DIR).filter((x) => x.endsWith('.dwg'))) {
            const d = load(f);
            expect(d.entityCount + d.parts().length, f).toBeGreaterThan(0);
        }
    });

    it('entities per fixture', () => {
        expect(kinds(load('sample_2000.dwg'))).toEqual({ circle: 1, text: 1, polyline: 1, line: 3 });
        expect(kinds(load('sample_2018.dwg'))).toEqual({ circle: 1, text: 1, polyline: 1, line: 3 });
        expect(kinds(load('2004_Spline.dwg'))).toEqual({ spline: 1 });
        expect(kinds(load('2007_Arc.dwg'))).toEqual({ arc: 1 });
        expect(kinds(load('2010_Polyline.dwg'))).toEqual({ polyline: 1 });
        expect(kinds(load('2013_circle.dwg'))).toEqual({ circle: 1 });
        expect(kinds(load('2018_Ellipse.dwg'))).toMatchObject({ ellipse: 1 });
        const v = kinds(load('r14_v.dwg'));
        expect(v.line).toBe(16);
    });

    it('blocks in a DWG come in as parts and instances', () => {
        const d = load('2000_entities-2d.dwg');
        expect(d.parts().length).toBeGreaterThan(0);
        expect(kinds(d).partRef).toBeGreaterThan(0);
    });

    it('a file of block definitions only (empty model space) gives parts', () => {
        const d = load('2007_block_acad2027.dwg');
        expect(d.entityCount).toBe(0);
        expect(d.parts().map((p) => p.name).sort()).toEqual(['ABCDEFGHIJKLMNOPQRSTUVWXYZ12345', 'BLOCK']);
    });

    it('a file that is not a DWG is refused', () => {
        expect(() => dwgToDxf(m, new TextEncoder().encode('hello world'))).toThrow(DwgError);
    });
});
