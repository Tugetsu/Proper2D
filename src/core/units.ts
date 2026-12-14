// Display unit of a drawing (SPEC 18, Phase 13). Stored lengths are always mm; a drawing
// whose unit is inch shows and takes every length in inches, including dimension and
// parameter values used as lengths (DECISIONS 2026-12-14). No DOM.

import type { DisplayUnit } from './types';

export const MM_PER_INCH = 25.4;

// Millimetres per display unit.
export function unitScale(u: DisplayUnit): number {
    return u === 'in' ? MM_PER_INCH : 1;
}

export function unitName(u: DisplayUnit): string {
    return u === 'in' ? 'in' : 'mm';
}

// Plain text of a stored length in the display unit, without rounding to the display
// precision (for option fields that are edited again).
export function lengthText(mm: number, u: DisplayUnit): string {
    const v = mm / unitScale(u);
    return String(Math.round(v * 1e9) / 1e9);
}
