// Snap restrictions (SPEC 9): applied to the snapped point relative to a base point
// (the relative zero). No DOM.

import type { Pt } from '../core/types';

export type Restriction = 'none' | 'orthogonal' | 'horizontal' | 'vertical' | 'steps';

// Angle / length restriction EL: the angle from the base in multiples of `angle` (radians)
// and the distance in multiples of `length` (mm); 0 = that part is free.
export interface RestrictSteps {
    angle: number;
    length: number;
}

export const RESTRICT_CODES: Readonly<Record<Restriction, string>> = {
    none: 'en', orthogonal: 'eo', horizontal: 'eh', vertical: 'ev', steps: 'el',
};

export const RESTRICT_LABEL: Readonly<Record<Restriction, string>> = {
    none: 'Off', orthogonal: 'Orthogonal', horizontal: 'Horizontal', vertical: 'Vertical', steps: 'Angle / length',
};

export function restrict(p: Pt, base: Pt | null, r: Restriction, steps?: RestrictSteps): Pt {
    if (!base || r === 'none') return p;
    if (r === 'steps') {
        const dx = p.x - base.x, dy = p.y - base.y;
        let a = Math.atan2(dy, dx), l = Math.hypot(dx, dy);
        if (steps && steps.angle > 0) a = Math.round(a / steps.angle) * steps.angle;
        if (steps && steps.length > 0) l = Math.round(l / steps.length) * steps.length;
        return { x: base.x + l * Math.cos(a), y: base.y + l * Math.sin(a) };
    }
    if (r === 'horizontal') return { x: p.x, y: base.y };
    if (r === 'vertical') return { x: base.x, y: p.y };
    return Math.abs(p.x - base.x) >= Math.abs(p.y - base.y) ? { x: p.x, y: base.y } : { x: base.x, y: p.y };
}
