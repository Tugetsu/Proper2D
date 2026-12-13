// Images for the PDF and PNG exports (SPEC 14): decoded pixels with the display
// adjustments and opacity applied. JPEG data without adjustments goes into the PDF as it
// is (DCTDecode); other images as zlib-compressed RGB with an alpha mask when needed.

import { adjustPixels, isPlainAdjust } from '../core/image';
import type { ExportImage } from '../io/exportGeom';
import type { PdfImage } from '../io/pdf/writer';
import { decodeImage, imageBytes, imagePixels } from '../render/imageCache';

async function zlib(data: Uint8Array): Promise<Uint8Array> {
    const s = new Blob([data as BlobPart]).stream().pipeThrough(new CompressionStream('deflate'));
    return new Uint8Array(await new Response(s).arrayBuffer());
}

// Images that cannot be read (a linked file missing) are left out and counted.
export async function pdfImages(list: readonly ExportImage[]): Promise<{ images: PdfImage[]; missing: number }> {
    const images: PdfImage[] = [];
    let missing = 0;
    for (const im of list) {
        const frame = { o: im.o, ax: im.ax, ay: im.ay };
        const jpeg = im.rec.mime === 'image/jpeg' ? imageBytes(im.rec) : null;
        if (jpeg && isPlainAdjust(im) && im.opacity >= 1) {
            images.push({ w: im.rec.w, h: im.rec.h, filter: 'DCTDecode', data: jpeg, alpha: null, ...frame });
            continue;
        }
        const px = (await decodeImage(im.rec)) ? imagePixels(im.rec) : null;
        if (!px) {
            missing++;
            continue;
        }
        adjustPixels(px.data, im);
        const n = px.width * px.height;
        const rgb = new Uint8Array(n * 3), alpha = new Uint8Array(n);
        let opaque = im.opacity >= 1;
        for (let i = 0; i < n; i++) {
            rgb[3 * i] = px.data[4 * i] ?? 0;
            rgb[3 * i + 1] = px.data[4 * i + 1] ?? 0;
            rgb[3 * i + 2] = px.data[4 * i + 2] ?? 0;
            const a = Math.round((px.data[4 * i + 3] ?? 255) * im.opacity);
            alpha[i] = a;
            if (a < 255) opaque = false;
        }
        images.push({ w: px.width, h: px.height, filter: 'FlateDecode', data: await zlib(rgb), alpha: opaque ? null : await zlib(alpha),
            ...frame });
    }
    return { images, missing };
}
