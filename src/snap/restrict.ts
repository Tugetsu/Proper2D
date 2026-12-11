// Snap restrictions (SPEC 9): applied to the snapped point relative to a base point
// (the relative zero). No DOM.

import type { Pt } from '../core/types';

export type Restriction = 'none' | 'orthogonal' | 'horizontal' | 'vertical';

export const RESTRICT_CODES: Readonly<Record<Restriction, string>> = {
    none: 'en', orthogonal: 'eo', horizontal: 'eh', vertical: 'ev',
};

export const RESTRICT_LABEL: Readonly<Record<Restriction, string>> = {
    none: 'Off', orthogonal: 'Orthogonal', horizontal: 'Horizontal', vertical: 'Vertical',
};

export function restrict(p: Pt, base: Pt | null, r: Restriction): Pt {
    if (!base || r === 'none') return p;
    if (r === 'horizontal') return { x: p.x, y: base.y };
    if (r === 'vertical') return { x: base.x, y: p.y };
    return Math.abs(p.x - base.x) >= Math.abs(p.y - base.y) ? { x: p.x, y: base.y } : { x: base.x, y: p.y };
}
