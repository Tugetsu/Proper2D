// The color list of the property editor (owner 2026-12-17).

import { describe, expect, test } from 'vitest';
import { colorText } from '../../src/app/properties';
import { colorName, hexToAci, NAMED_COLORS } from '../../src/core/colors';

describe('color list', () => {
    test('has the colors of QCAD in its order; every one has an ACI number, so DXF R12 keeps it', () => {
        expect(NAMED_COLORS.map((c) => c.name)).toEqual(['Red', 'Green', 'Blue', 'Cyan', 'Magenta', 'Yellow', 'Orange',
            'Dark red', 'Dark green', 'Dark blue', 'Dark cyan', 'Dark magenta', 'Dark yellow', 'Black', 'Gray', 'Light gray', 'White']);
        expect(NAMED_COLORS[0]?.hex).toBe('#ff0000');
        expect(NAMED_COLORS.filter((c) => hexToAci(c.hex) === null)).toEqual([]);
        expect(new Set(NAMED_COLORS.map((c) => c.hex)).size).toBe(17);
    });

    test('an ACI number from a DXF file reads as its color and has the same name', () => {
        expect(colorText(1)).toBe('#ff0000');
        expect(colorName(colorText(1))).toBe('Red');
        expect(colorText('bylayer')).toBe('bylayer');
        expect(colorName('#123456')).toBeNull();
    });
});
