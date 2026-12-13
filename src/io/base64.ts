// Base64 of bytes and back (image data in .p2d files, SPEC 15). No DOM.

const ABC = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';
const REV = (() => {
    const t = new Int16Array(128).fill(-1);
    for (let i = 0; i < ABC.length; i++) t[ABC.charCodeAt(i)] = i;
    return t;
})();

export function bytesToBase64(b: Uint8Array): string {
    const out: string[] = [];
    let chunk = '';
    for (let i = 0; i < b.length; i += 3) {
        const x = ((b[i] ?? 0) << 16) | ((b[i + 1] ?? 0) << 8) | (b[i + 2] ?? 0);
        chunk += (ABC[(x >> 18) & 63] ?? '') + (ABC[(x >> 12) & 63] ?? '')
            + (i + 1 < b.length ? ABC[(x >> 6) & 63] ?? '' : '=') + (i + 2 < b.length ? ABC[x & 63] ?? '' : '=');
        if (chunk.length >= 8192) {
            out.push(chunk);
            chunk = '';
        }
    }
    out.push(chunk);
    return out.join('');
}

export function base64ToBytes(s: string): Uint8Array {
    const clean = s.replace(/[\s=]+/g, '');
    const out = new Uint8Array(Math.floor(clean.length * 3 / 4));
    let o = 0, acc = 0, bits = 0;
    for (let i = 0; i < clean.length; i++) {
        const v = REV[clean.charCodeAt(i)] ?? -1;
        if (v < 0) throw new Error('Not base64 data');
        acc = (acc << 6) | v;
        bits += 6;
        if (bits >= 8) {
            bits -= 8;
            out[o++] = (acc >> bits) & 255;
        }
    }
    return out.subarray(0, o);
}
