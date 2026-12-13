// Minimal zip archive writer and reader (library import / export, SPEC 11.3; no
// dependency, DECISIONS 2026-12-13). Entries are deflated with the platform's
// CompressionStream ('deflate-raw'); the reader takes stored (0) and deflated (8)
// entries. UTF-8 file names. No zip64, encryption or multi-disk archives.

export interface ZipEntry {
    name: string; // '/' separated path
    data: Uint8Array;
}

const CRC_TABLE = (() => {
    const t = new Uint32Array(256);
    for (let n = 0; n < 256; n++) {
        let c = n;
        for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
        t[n] = c >>> 0;
    }
    return t;
})();

export function crc32(data: Uint8Array): number {
    let c = 0xffffffff;
    for (const b of data) c = (CRC_TABLE[(c ^ b) & 0xff] ?? 0) ^ (c >>> 8);
    return (c ^ 0xffffffff) >>> 0;
}

async function through(data: Uint8Array, stream: CompressionStream | DecompressionStream): Promise<Uint8Array> {
    const out = new Response(new Blob([data as BlobPart]).stream().pipeThrough(stream));
    return new Uint8Array(await out.arrayBuffer());
}

const deflate = (d: Uint8Array): Promise<Uint8Array> => through(d, new CompressionStream('deflate-raw'));
const inflate = (d: Uint8Array): Promise<Uint8Array> => through(d, new DecompressionStream('deflate-raw'));

// DOS date and time of a JS date (local time, 2 s resolution).
function dosTime(t: Date): { time: number; date: number } {
    const y = Math.max(1980, t.getFullYear());
    return {
        time: (t.getHours() << 11) | (t.getMinutes() << 5) | (t.getSeconds() >> 1),
        date: ((y - 1980) << 9) | ((t.getMonth() + 1) << 5) | t.getDate(),
    };
}

export async function writeZip(entries: readonly ZipEntry[], when = new Date()): Promise<Uint8Array> {
    const enc = new TextEncoder();
    const { time, date } = dosTime(when);
    const chunks: Uint8Array[] = [];
    const central: Uint8Array[] = [];
    let offset = 0;
    for (const e of entries) {
        const name = enc.encode(e.name);
        const packed = await deflate(e.data);
        const method = packed.length < e.data.length ? 8 : 0;
        const body = method === 8 ? packed : e.data;
        const crc = crc32(e.data);
        const local = new DataView(new ArrayBuffer(30));
        local.setUint32(0, 0x04034b50, true);
        local.setUint16(4, 20, true); // Version needed 2.0
        local.setUint16(6, 0x0800, true); // UTF-8 names
        local.setUint16(8, method, true);
        local.setUint16(10, time, true);
        local.setUint16(12, date, true);
        local.setUint32(14, crc, true);
        local.setUint32(18, body.length, true);
        local.setUint32(22, e.data.length, true);
        local.setUint16(26, name.length, true);
        local.setUint16(28, 0, true);
        const cen = new DataView(new ArrayBuffer(46));
        cen.setUint32(0, 0x02014b50, true);
        cen.setUint16(4, 20, true); // Made by 2.0 (MS-DOS)
        cen.setUint16(6, 20, true);
        cen.setUint16(8, 0x0800, true);
        cen.setUint16(10, method, true);
        cen.setUint16(12, time, true);
        cen.setUint16(14, date, true);
        cen.setUint32(16, crc, true);
        cen.setUint32(20, body.length, true);
        cen.setUint32(24, e.data.length, true);
        cen.setUint16(28, name.length, true);
        cen.setUint32(42, offset, true);
        chunks.push(new Uint8Array(local.buffer), name, body);
        central.push(new Uint8Array(cen.buffer), name);
        offset += 30 + name.length + body.length;
    }
    const cenSize = central.reduce((s, c) => s + c.length, 0);
    const end = new DataView(new ArrayBuffer(22));
    end.setUint32(0, 0x06054b50, true);
    end.setUint16(8, entries.length, true);
    end.setUint16(10, entries.length, true);
    end.setUint32(12, cenSize, true);
    end.setUint32(16, offset, true);
    const all = [...chunks, ...central, new Uint8Array(end.buffer)];
    const out = new Uint8Array(all.reduce((s, c) => s + c.length, 0));
    let at = 0;
    for (const c of all) {
        out.set(c, at);
        at += c.length;
    }
    return out;
}

// Files of a zip archive (directories skipped). Throws on a broken or unsupported archive.
export async function readZip(bytes: Uint8Array): Promise<ZipEntry[]> {
    const v = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    let eocd = -1;
    for (let i = bytes.length - 22; i >= Math.max(0, bytes.length - 22 - 0xffff); i--) {
        if (v.getUint32(i, true) === 0x06054b50) {
            eocd = i;
            break;
        }
    }
    if (eocd < 0) throw new Error('Not a zip file');
    const count = v.getUint16(eocd + 10, true);
    let p = v.getUint32(eocd + 16, true);
    const dec = new TextDecoder();
    const out: ZipEntry[] = [];
    for (let n = 0; n < count; n++) {
        if (p + 46 > bytes.length || v.getUint32(p, true) !== 0x02014b50) throw new Error('Broken zip directory');
        const flags = v.getUint16(p + 8, true);
        const method = v.getUint16(p + 10, true);
        const crc = v.getUint32(p + 16, true);
        const csize = v.getUint32(p + 20, true);
        const size = v.getUint32(p + 24, true);
        const nlen = v.getUint16(p + 28, true), xlen = v.getUint16(p + 30, true), clen = v.getUint16(p + 32, true);
        const lho = v.getUint32(p + 42, true);
        const name = dec.decode(bytes.subarray(p + 46, p + 46 + nlen)).replace(/\\/g, '/');
        p += 46 + nlen + xlen + clen;
        if (flags & 1) throw new Error(name + ': encrypted zip entries are not supported');
        if (name.endsWith('/')) continue;
        if (v.getUint32(lho, true) !== 0x04034b50) throw new Error(name + ': broken zip entry');
        const start = lho + 30 + v.getUint16(lho + 26, true) + v.getUint16(lho + 28, true);
        const raw = bytes.subarray(start, start + csize);
        let data: Uint8Array;
        if (method === 0) data = raw.slice();
        else if (method === 8) data = await inflate(raw);
        else throw new Error(name + ': zip compression method ' + method + ' is not supported');
        if (data.length !== size || crc32(data) !== crc) throw new Error(name + ': zip entry checksum mismatch');
        out.push({ name, data });
    }
    return out;
}
