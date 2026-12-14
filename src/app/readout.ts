// Cursor readout text for an entity (SPEC 3.1). No DOM.

import { arcGeom, ellShape, P, splineNurbs } from '../core/entities';
import { curveLength } from '../core/curve';
import { nurbsLength } from '../core/nurbs';
import type { Drawing } from '../core/drawing';
import { dist } from '../core/geom';
import { lineAngle } from '../core/entities';
import { nearestSeg, polyArea, polyLength } from '../core/poly';
import { segView, type Entity, type Pt } from '../core/types';
import { textFont } from '../core/text';
import { instanceAngle } from '../core/parts';
import { imageFrame } from '../core/image';
import { fmtDeg, fmtNum } from './format';
import { unitScale } from '../core/units';

// `at`: cursor position; for a polyline it picks the segment shown.
export function entityReadout(d: Drawing, e: Readonly<Entity>, precision: number, at?: Pt): string[] {
    const k = unitScale(d.settings.unit), ap = d.settings.anglePrecision;
    const L = (v: number): string => fmtNum(v / k, precision);
    const A = (rad: number): string => fmtDeg(rad, ap);
    switch (e.type) {
        case 'line': {
            const a = P(d, e.p1), b = P(d, e.p2);
            return ['Length: ' + L(dist(a, b)), 'Angle: ' + A(lineAngle(a, b))];
        }
        case 'arc': {
            const g = arcGeom(P(d, e.c), P(d, e.s), P(d, e.e));
            return ['Radius: ' + L(g.r), 'Diameter: ' + L(2 * g.r), 'Sweep: ' + A(g.sweep),
                'Arc length: ' + L(g.r * g.sweep)];
        }
        case 'circle':
            return ['Radius: ' + L(e.r), 'Diameter: ' + L(2 * e.r), 'Circumference: ' + L(2 * Math.PI * e.r)];
        case 'point': {
            const p = P(d, e.p);
            return ['X: ' + L(p.x), 'Y: ' + L(p.y)];
        }
        case 'ellipse':
        case 'ellipseArc': {
            const g = ellShape(d, e);
            return ['Major radius: ' + L(g.a), 'Minor radius: ' + L(g.b), 'Rotation: ' + A(g.rot),
                'Length: ' + L(curveLength(g))];
        }
        case 'spline': return ['Length: ' + L(nurbsLength(splineNurbs(d, e)))];
        case 'text': {
            const f = textFont(e);
            return ['Text: ' + (e.text.split('\n')[0] ?? ''), 'Height: ' + L(e.height),
                'Font: ' + e.font + (f.missing ? ' (missing)' : '')];
        }
        case 'partRef': {
            const p = P(d, e.b);
            return ['Part: ' + (d.part(e.part)?.name ?? '?'), 'Base: ' + L(p.x) + ', ' + L(p.y),
                'Angle: ' + A(instanceAngle(d, e)), 'Scale: ' + fmtNum(e.scale, precision) + (e.mirror ? ', mirrored' : '')];
        }
        case 'image': {
            const f = imageFrame(e), r = d.image(e.image);
            return ['Image: ' + (r?.name ?? '?') + (r ? ' (' + r.w + ' x ' + r.h + ' px)' : ''),
                'Size: ' + L(f.w) + ' x ' + L(f.h), 'Angle: ' + A(f.angle)];
        }
        case 'polyline': {
            const i = at ? nearestSeg(d, e, at) : 0;
            const seg = entityReadout(d, segView(e, i), precision);
            const out = ['Segment ' + (i + 1) + ' / ' + e.segs.length, ...seg, 'Total length: ' + L(polyLength(d, e))];
            const area = polyArea(d, e);
            if (area !== null) out.push('Area: ' + fmtNum(area / (k * k), precision));
            return out;
        }
    }
}
