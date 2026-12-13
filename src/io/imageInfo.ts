// Bitmap file headers (SPEC 12): kind, pixel size and resolution of PNG, JPEG, BMP and
// WebP files, read without decoding the pixels. No DOM.

export type ImageKind = 'png' | 'jpeg' | 'bmp' | 'webp' | 'gif';

export interface ImageInfo {
    kind: ImageKind;
    w: number; // Pixels (0 when the header does not say)
    h: number;
    dpi: number | null; // Horizontal resolution, null when the file has none
}

const u16be = (b: Uint8Array, i: number): number => ((b[i] ?? 0) << 8) | (b[i + 1] ?? 0);
const u32be = (b: Uint8Array, i: number): number => (u16be(b, i) * 65536) + u16be(b, i + 2);
const u16le = (b: Uint8Array, i: number): number => (b[i] ?? 0) | ((b[i + 1] ?? 0) << 8);
const u32le = (b: Uint8Array, i: number): number => u16le(b, i) + u16le(b, i + 2) * 65536;
const i32le = (b: Uint8Array, i: number): number => u32le(b, i) | 0;
const ascii = (b: Uint8Array, i: number, n: number): string => String.fromCharCode(...b.subarray(i, i + n));

export function sniffImage(b: Uint8Array): ImageKind | null {
    if (b.length >= 8 && u32be(b, 0) === 0x89504e47 && u32be(b, 4) === 0x0d0a1a0a) return 'png';
    if (b.length >= 3 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return 'jpeg';
    if (b.length >= 26 && b[0] === 0x42 && b[1] === 0x4d) return 'bmp';
    if (b.length >= 12 && ascii(b, 0, 4) === 'RIFF' && ascii(b, 8, 4) === 'WEBP') return 'webp';
    if (b.length >= 6 && ascii(b, 0, 4) === 'GIF8') return 'gif';
    return null;
}

const INCH = 0.0254; // m

export function imageInfo(b: Uint8Array): ImageInfo | null {
    const kind = sniffImage(b);
    if (!kind) return null;
    switch (kind) {
        case 'png': return pngInfo(b);
        case 'jpeg': return jpegInfo(b);
        case 'bmp': {
            const ppm = b.length >= 42 ? i32le(b, 38) : 0;
            return { kind, w: Math.abs(i32le(b, 18)), h: Math.abs(i32le(b, 22)), dpi: ppm > 0 ? Math.round(ppm * INCH) : null };
        }
        case 'webp': return { kind, ...webpSize(b), dpi: null };
        case 'gif': return { kind, w: u16le(b, 6), h: u16le(b, 8), dpi: null };
    }
}

function pngInfo(b: Uint8Array): ImageInfo {
    let dpi: number | null = null;
    for (let i = 8; i + 12 <= b.length;) {
        const len = u32be(b, i), type = ascii(b, i + 4, 4);
        if (type === 'pHYs' && len >= 9 && b[i + 16] === 1) dpi = Math.round(u32be(b, i + 8) * INCH);
        if (type === 'IDAT' || type === 'IEND') break;
        i += 12 + len;
    }
    return { kind: 'png', w: u32be(b, 16), h: u32be(b, 20), dpi };
}

function jpegInfo(b: Uint8Array): ImageInfo {
    let w = 0, h = 0, dpi: number | null = null;
    for (let i = 2; i + 4 <= b.length;) {
        if (b[i] !== 0xff) {
            i++;
            continue;
        }
        const m = b[i + 1] ?? 0;
        if (m === 0xd8 || (m >= 0xd0 && m <= 0xd7) || m === 0xff) {
            i += m === 0xff ? 1 : 2;
            continue;
        }
        const len = u16be(b, i + 2);
        if (m === 0xe0 && ascii(b, i + 4, 5) === 'JFIF\0') {
            const units = b[i + 11], x = u16be(b, i + 12);
            if (x > 0 && units === 1) dpi = x;
            if (x > 0 && units === 2) dpi = Math.round(x * 2.54);
        }
        // SOF0..SOF15 except DHT (c4), JPG (c8) and DAC (cc).
        if (m >= 0xc0 && m <= 0xcf && m !== 0xc4 && m !== 0xc8 && m !== 0xcc) {
            h = u16be(b, i + 5);
            w = u16be(b, i + 7);
            break;
        }
        if (m === 0xda) break;
        i += 2 + len;
    }
    return { kind: 'jpeg', w, h, dpi };
}

function webpSize(b: Uint8Array): { w: number; h: number } {
    const chunk = ascii(b, 12, 4);
    if (chunk === 'VP8X') return { w: 1 + (u32le(b, 24) & 0xffffff), h: 1 + (u32le(b, 27) & 0xffffff) };
    if (chunk === 'VP8 ') return { w: u16le(b, 26) & 0x3fff, h: u16le(b, 28) & 0x3fff };
    if (chunk === 'VP8L') {
        const x = u32le(b, 21);
        return { w: 1 + (x & 0x3fff), h: 1 + ((x >> 14) & 0x3fff) };
    }
    return { w: 0, h: 0 };
}
