// Types for opentype.js 2.0.2 (MIT). The package ships no .d.ts; only what Proper2D uses
// is declared here.

declare module 'opentype.js' {
    export type PathCommand =
        | { type: 'M'; x: number; y: number }
        | { type: 'L'; x: number; y: number }
        | { type: 'C'; x1: number; y1: number; x2: number; y2: number; x: number; y: number }
        | { type: 'Q'; x1: number; y1: number; x: number; y: number }
        | { type: 'Z' };

    export class Path {
        commands: PathCommand[];
        constructor();
        moveTo(x: number, y: number): void;
        lineTo(x: number, y: number): void;
        curveTo(x1: number, y1: number, x2: number, y2: number, x: number, y: number): void;
        close(): void;
    }

    export class Glyph {
        index: number;
        name: string | null;
        unicode: number | undefined;
        advanceWidth: number | undefined;
        path: Path;
        constructor(opts: { name: string; unicode?: number; advanceWidth: number; path: Path });
    }

    export interface NameTable {
        fontFamily?: Record<string, string>;
        fullName?: Record<string, string>;
    }

    export interface FontNames {
        windows?: NameTable;
        macintosh?: NameTable;
        unicode?: NameTable;
    }

    export class Font {
        names: FontNames;
        unitsPerEm: number;
        ascender: number;
        descender: number;
        tables: {
            os2?: { sCapHeight?: number; sTypoLineGap?: number };
            hhea?: { lineGap?: number };
            svg?: Map<number, Uint8Array>;
        };
        glyphs: { length: number; get(i: number): Glyph };
        constructor(opts: {
            familyName: string; styleName: string; unitsPerEm: number; ascender: number; descender: number; glyphs: Glyph[];
        });
        getEnglishName(name: string): string | undefined;
        charToGlyphIndex(c: string): number;
        charToGlyph(c: string): Glyph;
        getKerningValue(left: Glyph, right: Glyph): number;
        toArrayBuffer(): ArrayBuffer;
    }

    export function parse(buffer: ArrayBuffer, opt?: Record<string, unknown>): Font;
}
