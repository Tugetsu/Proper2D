// Picture of a dimension to a circle: the parts it goes between (Phase 19; as in Alibre's
// dialog). Drawn here, no image files.

import { CIRCLE_PARTS } from '../app/dimTool';
import type { CircleAt } from '../core/constraints';

const A = { x: 62, r: 26 }, B = { x: 188, r: 38 }, Y = 62, BASE = 128;

// X of a part of the circle c; `side`: 1 when the other object is to its right.
const partX = (c: { x: number; r: number }, at: CircleAt, side: number): number =>
    (at === 'out' ? c.x - side * c.r : at === 'in' ? c.x + side * c.r : at === 'mid' ? (A.x + B.x) / 2 : c.x);

export function DimPicture({ kind, part }: { kind: 'circles' | 'point' | 'line'; part: number }) {
    const [p, q] = kind === 'circles' ? CIRCLE_PARTS[part] ?? ['center', 'center'] : ['center', (['center', 'in', 'out'] as const)[part] ?? 'center'] as const;
    const x1 = partX(A, p, 1), x2 = partX(B, q, -1);
    const cross = (x: number) => <path class="td-axis" d={`M ${x - 5} ${Y} h 10 M ${x} ${Y - 5} v 10`} />;
    return (
        <svg class="td-picture dim-picture" viewBox="0 0 240 140" width={240} height={140} data-picture={kind + ' ' + p + ' ' + q} aria-hidden="true">
            <defs>
                <marker id="dp-tip" viewBox="0 0 10 10" refX={9} refY={5} markerWidth={6} markerHeight={6} orient="auto-start-reverse">
                    <path d="M 0 0 L 10 5 L 0 10 z" class="td-tip" />
                </marker>
            </defs>
            {kind === 'circles' && <circle class="td-shape" cx={A.x} cy={Y} r={A.r} />}
            {kind === 'point' && <circle class="td-pt" cx={A.x} cy={Y} r={3} />}
            {kind === 'line' && <line class="td-shape" x1={A.x} y1={14} x2={A.x} y2={Y + 40} />}
            {kind === 'circles' && cross(A.x)}
            <circle class="td-shape" cx={B.x} cy={Y} r={B.r} />
            {cross(B.x)}
            <line class="td-axis dashed" x1={A.x} y1={Y} x2={B.x} y2={Y} />
            <line class="td-dim" x1={x1} y1={Y} x2={x1} y2={BASE + 4} />
            <line class="td-dim" x1={x2} y1={Y} x2={x2} y2={BASE + 4} />
            <line class="td-arrow" x1={x1} y1={BASE} x2={x2} y2={BASE} marker-start="url(#dp-tip)" marker-end="url(#dp-tip)" />
        </svg>
    );
}
