import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { Ajv2020 } from 'ajv/dist/2020.js';
import { Drawing } from '../../src/core/drawing';
import { fmtNumber, fmtString, writeP2d } from '../../src/io/p2d/writer';
import { P2dError, parseP2d } from '../../src/io/p2d/reader';
import { migrate } from '../../src/io/p2d/migrations';

const schema = JSON.parse(readFileSync('src/io/p2d/p2d-v9.schema.json', 'utf8')) as object;
const ajv = new Ajv2020({ allErrors: true });
const validateSchema = ajv.compile(schema);

function sample(): Drawing {
    const d = new Drawing(); // Layer 0 gets id 1
    d.transact('build', (tx) => {
        const cut = tx.addLayer({ name: 'Cut \u00e4', parent: null, color: '#ff0000', linetype: 'DASHED', lineweight: 0.5,
            visible: true, frozen: false, locked: false, export: true, construction: false }); // id 2
        tx.addEntity({ type: 'line', p1: tx.addPoint(0, 0), p2: tx.addPoint(120, 0) }); // 3, 4 -> 5
        tx.addEntity({ type: 'circle', c: tx.addPoint(10.1234567891, -5), r: 3.2, layer: cut, color: 1 }); // 6 -> 7
        tx.addEntity({ type: 'arc', c: tx.addPoint(0, 0), s: tx.addPoint(10, 0), e: tx.addPoint(0, 10),
            linetype: 'CENTER', lineweight: 0.35, construction: true }); // 8, 9, 10 -> 11
        tx.addEntity({ type: 'point', p: tx.addPoint(1e-12, 2.5), color: '#00ff00', locked: true }); // 12 -> 13
        tx.setParams([{ name: 'w', expr: '120' }, { name: 'h', expr: 'w/2' }]);
    });
    return d;
}

const EXPECTED = `{
"format": "proper2d",
"version": 9,
"units": "mm",
"settings": {"precision": 3, "anglePrecision": 3, "unit": "mm", "grid": 0, "currentLayer": 1, "ltscale": 1},
"layers": [
{"id": 1, "name": "0", "parent": null, "color": "#ffffff", "linetype": "CONTINUOUS", "lineweight": 0.25, "visible": true, "frozen": false, "locked": false, "export": true, "construction": false},
{"id": 2, "name": "Cut \\u00e4", "parent": null, "color": "#ff0000", "linetype": "DASHED", "lineweight": 0.5, "visible": true, "frozen": false, "locked": false, "export": true, "construction": false}
],
"params": [
{"name": "w", "expr": "120"},
{"name": "h", "expr": "w/2"}
],
"points": [
{"id": 3, "x": 0, "y": 0},
{"id": 4, "x": 120, "y": 0},
{"id": 6, "x": 10.123456789, "y": -5},
{"id": 8, "x": 0, "y": 0},
{"id": 9, "x": 10, "y": 0},
{"id": 10, "x": 0, "y": 10},
{"id": 12, "x": 0, "y": 2.5}
],
"entities": [
{"id": 5, "type": "line", "layer": 1, "p1": 3, "p2": 4},
{"id": 7, "type": "circle", "layer": 2, "c": 6, "r": 3.2, "color": 1},
{"id": 11, "type": "arc", "layer": 1, "c": 8, "s": 9, "e": 10, "linetype": "CENTER", "lineweight": 0.35, "construction": true},
{"id": 13, "type": "point", "layer": 1, "p": 12, "color": "#00ff00", "locked": true}
],
"constraints": [],
"groups": [],
"parts": [],
"images": []
}
`;

describe('.p2d writer', () => {
    it('writes the canonical form exactly', () => {
        expect(writeP2d(sample())).toBe(EXPECTED);
    });

    it('output is ASCII only with LF line endings', () => {
        const t = writeP2d(sample());
        expect(Buffer.from(t, 'utf8').every((b) => b < 128)).toBe(true);
        expect(t.includes('\r')).toBe(false);
    });

    it('number format: 1e-9 rounding, no trailing zeros, no negative zero', () => {
        expect(fmtNumber(1.5)).toBe('1.5');
        expect(fmtNumber(2.0000000001)).toBe('2');
        expect(fmtNumber(-0.0000000001)).toBe('0');
        expect(fmtNumber(0.1 + 0.2)).toBe('0.3');
        expect(fmtNumber(123456.123456789)).toBe('123456.123456789');
        expect(() => fmtNumber(NaN)).toThrow();
    });

    it('strings escape non-ASCII', () => {
        expect(fmtString('\u00d8 10 \u00b0')).toBe('"\\u00d8 10 \\u00b0"');
    });

    it('output validates against the JSON Schema', () => {
        const ok = validateSchema(JSON.parse(writeP2d(sample())));
        expect(validateSchema.errors ?? []).toEqual([]);
        expect(ok).toBe(true);
        expect(validateSchema(JSON.parse(writeP2d(new Drawing())))).toBe(true);
    });

    it('schema rejects bad records', () => {
        const f = JSON.parse(writeP2d(sample())) as { entities: Record<string, unknown>[] };
        const e0 = f.entities[0];
        if (e0) e0['bogus'] = 1;
        expect(validateSchema(f)).toBe(false);
    });
});

describe('.p2d reader', () => {
    it('round-trip: write -> read -> write is identical and data is equal', () => {
        const d = sample();
        const t = writeP2d(d);
        const r = parseP2d(t);
        expect(writeP2d(r)).toBe(t);
        expect(r.toData()).toEqual(parseP2d(writeP2d(r)).toData());
        expect(r.dirty).toBe(false);
        expect(r.nextId).toBe(14);
    });

    it('reads the SPEC 15 style minimal file', () => {
        const t = EXPECTED;
        const d = parseP2d(t);
        expect(d.entityCount).toBe(4);
        expect(d.layer(2)?.name).toBe('Cut \u00e4');
        expect(d.params).toEqual([{ name: 'w', expr: '120' }, { name: 'h', expr: 'w/2' }]);
    });

    it('refuses newer versions with a clear message', () => {
        const t = EXPECTED.replace('"version": 9', '"version": 10');
        expect(() => parseP2d(t)).toThrow(P2dError);
        expect(() => parseP2d(t)).toThrow('newer than this program supports');
    });

    // Files before version 5 have no anglePrecision / unit settings.
    const older = (v: number): string => EXPECTED.replace('"version": 9', '"version": ' + v)
        .replace('"anglePrecision": 3, "unit": "mm", ', '');

    it('opens a version 1 file through the 1 -> 2 -> 3 -> 4 -> 5 migrations (Phase 8, 10, 12, 13)', () => {
        const d = parseP2d(older(1));
        expect(d.entityCount).toBe(4);
        expect(d.parts()).toEqual([]);
        expect(writeP2d(d)).toBe(EXPECTED); // Saved again as version 6
    });

    it('opens a version 2 file through the 2 -> ... -> 5 migrations (Phase 10, 12, 13)', () => {
        const d = parseP2d(older(2));
        expect(d.entityCount).toBe(4);
        expect(d.usedImages()).toEqual([]);
        expect(writeP2d(d)).toBe(EXPECTED);
    });

    it('opens a version 3 file through the 3 -> 4 -> 5 migrations (Phase 12, 13)', () => {
        const d = parseP2d(older(3));
        expect(d.entityCount).toBe(4);
        expect(d.settings.layerStates).toEqual([]);
        expect(writeP2d(d)).toBe(EXPECTED);
    });

    it('opens a version 4 file through the 4 -> 5 migration: angle precision from precision, unit mm (Phase 13)', () => {
        const d = parseP2d(older(4).replace('"precision": 3', '"precision": 2'));
        expect(d.settings.anglePrecision).toBe(2);
        expect(d.settings.unit).toBe('mm');
        expect(writeP2d(d)).toContain('"settings": {"precision": 2, "anglePrecision": 2, "unit": "mm", ');
        expect(writeP2d(d)).toContain('"version": 9,');
    });

    it('opens a version 5 file through the 5 -> 6 migration (Phase 15)', () => {
        expect(writeP2d(parseP2d(EXPECTED.replace('"version": 9', '"version": 5')))).toBe(EXPECTED);
    });

    it('rejects broken files with readable errors', () => {
        expect(() => parseP2d('nope')).toThrow('JSON error');
        expect(() => parseP2d('{"format": "dxf"}')).toThrow('Not a Proper2D file');
        expect(() => parseP2d(EXPECTED.replace('"p2": 4}', '"p2": 99}'))).toThrow('point 99 missing');
        expect(() => parseP2d(EXPECTED.replace('"r": 3.2', '"r": -1'))).toThrow('"r" must be > 0');
        expect(() => parseP2d(EXPECTED.replace('"linetype": "CENTER"', '"linetype": "WAVY"'))).toThrow('unknown linetype');
        expect(() => parseP2d(EXPECTED.replace('{"id": 12, "x"', '{"id": 5, "x"'))).toThrow('duplicate id 5');
        expect(() => parseP2d(EXPECTED.replace('"name": "0"', '"name": "zero"'))).toThrow('Layer "0" must exist');
    });

    it('migration framework reports missing steps', () => {
        expect(() => migrate({}, 0, 1)).toThrow('No migration from version 0');
        expect(migrate({ a: 1 }, 1, 1)).toEqual({ a: 1 });
    });
});

describe('.p2d constraints (Phase 2)', () => {
    function withConstraints(): Drawing {
        const d = new Drawing();
        d.transact('build', (tx) => {
            const a = tx.addPoint(0, 0), b = tx.addPoint(40, 0), c = tx.addPoint(40, 30);
            const l1 = tx.addEntity({ type: 'line', p1: a, p2: b });
            const l2 = tx.addEntity({ type: 'line', p1: b, p2: c });
            const ci = tx.addEntity({ type: 'circle', c: tx.addPoint(80, 0), r: 5 });
            const l3 = tx.addEntity({ type: 'line', p1: tx.addPoint(0, 50), p2: tx.addPoint(30, 70) });
            tx.addConstraint({ type: 'hor', l: l1 });
            tx.addConstraint({ type: 'perp', l1, l2 });
            tx.addConstraint({ type: 'fix', p: a });
            tx.addConstraint({ type: 'on', p: c, e: l3 });
            tx.addConstraint({ type: 'sym', a, b, l: l3 });
            tx.addConstraint({ type: 'dist', a, b, expr: 'w', driving: true, label: [0, -5] });
            tx.addConstraint({ type: 'rad', e: ci, expr: '5', driving: false, label: [3.5, 3.5] });
            tx.addConstraint({ type: 'ang', l1, l2: l3, sgn: -1, expr: '33.69', driving: true, label: [1, 2] });
            tx.setParams([{ name: 'w', expr: '40' }]);
        });
        return d;
    }

    it('constraints are written in id order with canonical keys, validate, and round-trip', () => {
        const d = withConstraints();
        const t = writeP2d(d);
        expect(t).toContain('{"id": 12, "type": "hor", "l": 5}');
        expect(t).toContain('{"id": 17, "type": "dist", "a": 2, "b": 3, "expr": "w", "driving": true, "label": [0, -5]}');
        expect(t).toContain('{"id": 19, "type": "ang", "l1": 5, "l2": 11, "sgn": -1, "expr": "33.69", "driving": true, "label": [1, 2]}');
        expect(validateSchema(JSON.parse(t))).toBe(true);
        expect(validateSchema.errors ?? []).toEqual([]);
        const r = parseP2d(t);
        expect(writeP2d(r)).toBe(t);
        expect(r.constraintCount).toBe(8);
    });

    it('a disabled constraint is stored as "disabled": true and read back', () => {
        const d = withConstraints();
        d.transact('off', (tx) => { tx.updateConstraint(12, { disabled: true }); });
        const t = writeP2d(d);
        expect(t).toContain('{"id": 12, "type": "hor", "l": 5, "disabled": true}');
        expect(validateSchema(JSON.parse(t))).toBe(true);
        expect(parseP2d(t).constraint(12)?.disabled).toBe(true);
        d.transact('on', (tx) => { tx.updateConstraint(12, { disabled: false }); });
        expect(writeP2d(d)).toContain('{"id": 12, "type": "hor", "l": 5}');
        expect(() => parseP2d(t.replace('"disabled": true', '"disabled": false'))).toThrow(P2dError);
    });

    it('bad constraint records are rejected by the reader and the schema', () => {
        const t = writeP2d(withConstraints());
        const bad = [
            t.replace('"type": "hor", "l": 5', '"type": "hor", "l": 99'),
            t.replace('"type": "hor", "l": 5', '"type": "hor", "l": 8'), // A circle
            t.replace('"sgn": -1', '"sgn": 2'),
            t.replace('"expr": "w"', '"expr": ""'),
            t.replace('"type": "hor"', '"type": "glue"'),
        ];
        bad.forEach((b, i) => {
            let msg = 'no error';
            try { parseP2d(b); } catch (e) { msg = e instanceof P2dError ? 'P2dError' : 'other: ' + String(e); }
            expect([i, msg]).toEqual([i, 'P2dError']);
        });
        expect(validateSchema(JSON.parse(bad[2] ?? ''))).toBe(false);
        expect(validateSchema(JSON.parse(bad[3] ?? ''))).toBe(false);
        expect(validateSchema(JSON.parse(bad[4] ?? ''))).toBe(false);
    });
});
