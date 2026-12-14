// Adaptive grid (SPEC 9): spacing from 1-2-5 steps so that grid lines are at least
// minPx apart on screen; every 5th (for 1 and 2 steps: every 5th / 10th) line is major.

import { REL_EQ } from '../core/tolerance';

export const GRID_MIN_PX = 10; // Default minimum pixel spacing of minor grid lines

export interface GridSpacing {
    minor: number; // mm
    major: number; // mm
}

// scale: px per mm. fixed > 0 forces the minor spacing (major = 10 x minor); if that is
// denser than minPx on screen, the grid is thinned by powers of 10 so it stays readable.
// `unit`: mm per display unit; an inch drawing gets steps of 1, 2, 5 x 10^n inches (Phase 13).
export function gridSpacing(scale: number, minPx = GRID_MIN_PX, fixed = 0, unit = 1): GridSpacing {
    if (unit !== 1 && fixed <= 0) {
        const g = gridSpacing(scale * unit, minPx);
        return { minor: g.minor * unit, major: g.major * unit };
    }
    if (fixed > 0) {
        let minor = fixed;
        while (minor * scale < minPx) minor *= 10;
        return { minor, major: minor * 10 };
    }
    const raw = minPx / scale; // Smallest acceptable spacing in mm
    const exp = Math.floor(Math.log10(raw));
    const base = Math.pow(10, exp);
    for (const m of [1, 2, 5, 10]) {
        const minor = m * base;
        if (minor >= raw * (1 - REL_EQ)) {
            const major = m === 2 ? minor * 5 : minor * (m === 5 ? 2 : 10);
            return { minor: clean(minor), major: clean(major) };
        }
    }
    return { minor: clean(10 * base), major: clean(100 * base) };
}

// Remove float noise such as 0.30000000000000004.
function clean(v: number): number {
    return Number(v.toPrecision(12));
}

// Snap a value to the nearest grid line.
export function snapToGrid(v: number, spacing: number): number {
    return clean(Math.round(v / spacing) * spacing);
}
