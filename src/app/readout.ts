// Cursor readout text for an entity (SPEC 3.1). No DOM.

import { arcGeom, P } from '../core/entities';
import type { Drawing } from '../core/drawing';
import { dist } from '../core/geom';
import { lineAngle } from '../core/entities';
import type { Entity } from '../core/types';
import { fmtDeg, fmtNum } from './format';

export function entityReadout(d: Drawing, e: Readonly<Entity>, precision: number): string[] {
    const L = (v: number): string => fmtNum(v, precision);
    switch (e.type) {
        case 'line': {
            const a = P(d, e.p1), b = P(d, e.p2);
            return ['Length: ' + L(dist(a, b)), 'Angle: ' + fmtDeg(lineAngle(a, b), precision)];
        }
        case 'arc': {
            const g = arcGeom(P(d, e.c), P(d, e.s), P(d, e.e));
            return ['Radius: ' + L(g.r), 'Diameter: ' + L(2 * g.r), 'Sweep: ' + fmtDeg(g.sweep, precision),
                'Arc length: ' + L(g.r * g.sweep)];
        }
        case 'circle':
            return ['Radius: ' + L(e.r), 'Diameter: ' + L(2 * e.r), 'Circumference: ' + L(2 * Math.PI * e.r)];
        case 'point': {
            const p = P(d, e.p);
            return ['X: ' + L(p.x), 'Y: ' + L(p.y)];
        }
    }
}
