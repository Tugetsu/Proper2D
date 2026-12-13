// Phase 9 PNG export helpers: size from DPI or pixel size, anti-aliasing off, and the DPI
// stored in the file (pHYs), checked by Python's PIL when available, else by our parser.

import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { crc32 as zcrc, deflateSync } from 'node:zlib';
import { afterAll, describe, expect, it } from 'vitest';
import { crc32, hardEdges, MAX_PNG_PX, pngSize, setPngDpi } from '../../src/io/png';

const tmp = mkdtempSync(join(tmpdir(), 'p2d-png9-'));
afterAll(() => { rmSync(tmp, { recursive: true, force: true }); });

function chunk(type: string, data: Uint8Array): Buffer {
    const len = Buffer.alloc(4);
    len.writeUInt32BE(data.length);
    const td = Buffer.concat([Buffer.from(type, 'latin1'), Buffer.from(data)]);
    const crc = Buffer.alloc(4);
    crc.writeUInt32BE(zcrc(td));
    return Buffer.concat([len, td, crc]);
}

// A 2 x 1 RGB PNG.
function tinyPng(): Uint8Array {
    const ihdr = Buffer.alloc(13);
    ihdr.writeUInt32BE(2, 0);
    ihdr.writeUInt32BE(1, 4);
    ihdr[8] = 8;
    ihdr[9] = 2;
    const raw = Buffer.from([0, 255, 0, 0, 0, 0, 255]);
    return new Uint8Array(Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', ihdr),
        chunk('IDAT', deflateSync(raw)), chunk('IEND', new Uint8Array(0))]));
}

describe('PNG export helpers (Phase 9)', () => {
    it('size from DPI (1:1) or the longer side in pixels; limited per side', () => {
        const box = { minX: 0, minY: 0, maxX: 254, maxY: 127 };
        expect(pngSize(box, { dpi: 100 })).toEqual({ w: 1000, h: 500, pxPerMm: 100 / 25.4, limited: false });
        const p = pngSize(box, { px: 2048 });
        expect([p.w, p.h]).toEqual([2048, 1024]);
        const m = pngSize(box, { dpi: 100, margin: 12.7 });
        expect([m.w, m.h]).toEqual([1100, 600]);
        const big = pngSize({ minX: 0, minY: 0, maxX: 10000, maxY: 10 }, { dpi: 600 });
        expect(big.limited).toBe(true);
        expect(big.w).toBe(MAX_PNG_PX);
    });

    it('anti-aliasing off: pixels become fully covered or empty', () => {
        const px = new Uint8ClampedArray([255, 0, 0, 200, 0, 255, 0, 100, 0, 0, 255, 128]);
        hardEdges(px);
        expect([...px]).toEqual([255, 0, 0, 255, 0, 0, 0, 0, 0, 0, 255, 255]);
    });

    it('DPI in a pHYs chunk after IHDR (replacing an old one); file stays valid', () => {
        expect(crc32(new TextEncoder().encode('IEND'))).toBe(zcrc('IEND'));
        const once = setPngDpi(tinyPng(), 300);
        const twice = setPngDpi(once, 600);
        expect(twice.length).toBe(once.length); // Replaced, not added
        const file = join(tmp, 'a.png');
        writeFileSync(file, twice);
        const py = spawnSync('python', ['-P', '-c', 'import sys\ntry:\n from PIL import Image\nexcept ImportError:\n print("none"); sys.exit()\n'
            + 'im = Image.open(sys.argv[1]); im.load(); print(round(im.info["dpi"][0]), im.size)', file], { encoding: 'utf8' });
        if (py.stdout.trim() !== 'none') expect(py.stdout.trim()).toBe('600 (2, 1)');
        // Own check: chunk order and pixels per metre.
        const v = new DataView(twice.buffer, twice.byteOffset);
        const types: string[] = [];
        for (let i = 8; i < twice.length;) {
            const len = v.getUint32(i);
            const type = String.fromCharCode(...twice.subarray(i + 4, i + 8));
            types.push(type);
            if (type === 'pHYs') expect(v.getUint32(i + 8)).toBe(Math.round(600 / 0.0254));
            expect(v.getUint32(i + 8 + len)).toBe(zcrc(twice.subarray(i + 4, i + 8 + len)));
            i += 12 + len;
        }
        expect(types).toEqual(['IHDR', 'pHYs', 'IDAT', 'IEND']);
        expect(() => setPngDpi(new Uint8Array(40), 72)).toThrow('Not a PNG');
    });
});
