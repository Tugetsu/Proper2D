// Phase 16: moving an object never changes its shape or the size of the curves connected to
// it, for every way of moving (drag, arrow keys, the Move tool, the X / Y boxes).

import { readFileSync } from 'node:fs';
import { beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { Editor, type Mods } from '../../src/app/editor';
import { P } from '../../src/core/entities';
import { DEFAULT_ATTRS, type ArcEnt, type CircleEnt, type EllipseEnt, type Id, type LineEnt, type Pt } from '../../src/core/types';
import { parseP2d } from '../../src/io/p2d/reader';
import { loadPlaneGcs } from '../../src/solver/planegcs';
import { Solver } from '../../src/solver/system';

const NO: Mods = { shift: false, ctrl: true, alt: false }; // Ctrl: no snapping
let solver: Solver;
beforeAll(async () => { solver = new Solver(await loadPlaneGcs()); });
let ed: Editor;
beforeEach(() => {
    ed = new Editor();
    ed.setSolver(solver);
    ed.view.setSize(1000, 800);
    ed.view.scale = 4;
    ed.view.cx = ed.view.cy = 0;
    ed.setSnapMode('free');
});
const A = (): typeof DEFAULT_ATTRS & { layer: Id } => ({ layer: ed.drawing.layer0().id, ...DEFAULT_ATTRS });
const pt = (id: Id): Pt => { const p = P(ed.drawing, id); return { x: p.x, y: p.y }; };
const len = (a: Pt, b: Pt): number => Math.hypot(a.x - b.x, a.y - b.y);

// The four ways to move the selection by (dx, dy).
const WAYS: Record<string, (dx: number, dy: number, grab: Pt) => Promise<void>> = {
    drag: (dx, dy, g) => {
        const s = ed.view.toScreen(g);
        ed.pointerMove(s.x, s.y, NO);
        ed.pointerDown(s.x, s.y, 0, NO);
        for (let i = 1; i <= 12; i++) {
            const w = ed.view.toScreen({ x: g.x + dx * i / 12, y: g.y + dy * i / 12 });
            ed.pointerMove(w.x, w.y, NO);
        }
        const e = ed.view.toScreen({ x: g.x + dx, y: g.y + dy });
        ed.pointerUp(e.x, e.y, 0, NO);
        return Promise.resolve();
    },
    arrows: async (dx, dy) => {
        const n = Math.max(Math.abs(dx), Math.abs(dy)) / ed.nudgeStep;
        for (let i = 0; i < n; i++) {
            ed.nudge(Math.sign(dx), Math.sign(dy), false);
            await ed.pendingTransform;
        }
    },
    'Move tool': async (dx, dy) => {
        ed.runCommand('mv');
        ed.submit('0,0');
        ed.submit(dx + ',' + dy);
        await ed.pendingTransform;
        ed.exitTool();
    },
    'X Y boxes': async (dx, dy) => {
        const b = ed.barValues();
        if (dx) ed.applyBar('x', String((b?.x ?? 0) + dx));
        await ed.pendingTransform;
        if (dy) ed.applyBar('y', String((b?.y ?? 0) + dy));
        await ed.pendingTransform;
    },
};

// A line tangent to two circles, its ends on them.
function circles(): { a: Id; b: Id; l: Id } {
    const d = ed.drawing;
    return d.transact('make', (tx) => {
        const a = tx.addEntity({ type: 'circle', c: tx.addPoint(-60, 0), r: 11, ...A() });
        const b = tx.addEntity({ type: 'circle', c: tx.addPoint(50, 5), r: 20, ...A() });
        const l = tx.addEntity({ type: 'line', p1: tx.addPoint(-60, 11), p2: tx.addPoint(48, 25), ...A() });
        const e = d.entity(l) as LineEnt;
        tx.addConstraint({ type: 'on', p: e.p1, e: a });
        tx.addConstraint({ type: 'on', p: e.p2, e: b });
        tx.addConstraint({ type: 'tan', e1: l, e2: a });
        tx.addConstraint({ type: 'tan', e1: l, e2: b });
        return { a, b, l };
    });
}
const circ = (id: Id): CircleEnt => ed.drawing.entity(id) as CircleEnt;

for (const [way, run] of Object.entries(WAYS)) {
    describe('moving with ' + way, () => {
        it('a circle keeps its size and place of the other one; the tangent line follows', async () => {
            const { a, b, l } = circles(), ra = circ(a).r, rb = circ(b).r, pa = pt(circ(a).c), pb = pt(circ(b).c);
            ed.selection = new Set([a]);
            await run(10, 10, { x: pa.x + ra, y: pa.y });
            expect(circ(a).r).toBeCloseTo(ra, 6);
            expect(circ(b).r).toBeCloseTo(rb, 6);
            expect(pt(circ(a).c).x).toBeCloseTo(pa.x + 10, 5);
            expect(pt(circ(a).c).y).toBeCloseTo(pa.y + 10, 5);
            expect(len(pt(circ(b).c), pb)).toBeCloseTo(0, 5);
            // Still tangent.
            const e = ed.drawing.entity(l) as LineEnt, p = pt(e.p1), q = pt(e.p2);
            for (const id of [a, b]) {
                const c = pt(circ(id).c);
                expect(Math.abs((q.x - p.x) * (c.y - p.y) - (q.y - p.y) * (c.x - p.x)) / len(p, q)).toBeCloseTo(circ(id).r, 5);
            }
        });

        it('ellipses keep both radii and their angle', async () => {
            const d = ed.drawing;
            const [a, b] = d.transact('make', (tx) => {
                const x = tx.addEntity({ type: 'ellipse', c: tx.addPoint(-60, 0), m: tx.addPoint(-42, 4), ratio: 0.5, ...A() });
                const y = tx.addEntity({ type: 'ellipse', c: tx.addPoint(50, 0), m: tx.addPoint(70, 0), ratio: 0.75, ...A() });
                const l = tx.addEntity({ type: 'line', p1: tx.addPoint(-60, 9), p2: tx.addPoint(50, 15), ...A() }), e = d.entity(l) as LineEnt;
                tx.addConstraint({ type: 'on', p: e.p1, e: x });
                tx.addConstraint({ type: 'on', p: e.p2, e: y });
                tx.addConstraint({ type: 'tan', e1: l, e2: x });
                tx.addConstraint({ type: 'tan', e1: l, e2: y });
                return [x, y];
            });
            const shape = (id: Id): number[] => {
                const e = d.entity(id) as EllipseEnt, c = pt(e.c), m = pt(e.m), r = len(c, m);
                return [r, r * e.ratio, Math.atan2(m.y - c.y, m.x - c.x)];
            };
            const before = [shape(a), shape(b)], c0 = pt((d.entity(a) as EllipseEnt).c);
            ed.selection = new Set([a]);
            await run(0, 10, pt((d.entity(a) as EllipseEnt).m));
            [shape(a), shape(b)].forEach((s, i) => { s.forEach((v, k) => { expect(v).toBeCloseTo(before[i]?.[k] ?? 0, 5); }); });
            expect(pt((d.entity(a) as EllipseEnt).c).y).toBeCloseTo(c0.y + 10, 5);
        });

        it('a moved line keeps its length and direction and slides along what it is tied to (owner file)', async () => {
            ed.setDrawing(parseP2d(readFileSync('tests/fixtures/phase16/move-line.p2d', 'utf8')), 'm.p2d');
            const d = ed.drawing, L = (id: Id): { p: Pt; q: Pt; len: number } => {
                const e = d.entity(id) as LineEnt, p = pt(e.p1), q = pt(e.p2);
                return { p, q, len: len(p, q) };
            };
            const b59 = L(59), b60 = L(60), b58 = L(58);
            ed.view.cx = (b59.p.x + b59.q.x) / 2;
            ed.view.cy = (b59.p.y + b59.q.y) / 2;
            ed.view.scale = 1;
            ed.selection = new Set([59]);
            await run(ed.nudgeStep * 6, 0, { x: (b59.p.x + b59.q.x) / 2, y: (b59.p.y + b59.q.y) / 2 });
            const n59 = L(59), n60 = L(60), n58 = L(58);
            expect(n59.len).toBeCloseTo(b59.len, 4);
            expect(n59.q.x - n59.p.x).toBeCloseTo(b59.q.x - b59.p.x, 4);
            expect(n59.q.y - n59.p.y).toBeCloseTo(b59.q.y - b59.p.y, 4);
            expect(n59.p.x - b59.p.x).toBeGreaterThan(ed.nudgeStep); // It moved
            expect(n60.len).toBeCloseTo(b60.len, 4);
            expect(n58.len).toBeGreaterThan(1);
        });

        it('an impossible move stops at the last possible place and tells why', async () => {
            // A circle between two fixed lines it touches: up it could only go by changing its size.
            const d = ed.drawing;
            const c = d.transact('make', (tx) => {
                const id = tx.addEntity({ type: 'circle', c: tx.addPoint(0, 0), r: 15, ...A() });
                const l = tx.addEntity({ type: 'line', p1: tx.addPoint(-80, 15), p2: tx.addPoint(80, 15), ...A() });
                tx.addConstraint({ type: 'fixent', e: l });
                tx.addConstraint({ type: 'tan', e1: l, e2: id });
                return id;
            });
            ed.selection = new Set([c]);
            await run(10, 10, { x: 15, y: 0 });
            expect(circ(c).r).toBeCloseTo(15, 6);
            expect(pt(circ(c).c).y).toBeCloseTo(0, 5);
            expect(pt(circ(c).c).x).toBeCloseTo(10, 4);
            expect(ed.messages.some((m) => m.text.includes('would change the size of circle ' + c))).toBe(true);
        });
    });
}

describe('other moves', () => {
    it('a selection of both circles and the line only moves, all together', async () => {
        const { a, b, l } = circles(), ra = circ(a).r, rb = circ(b).r, e = ed.drawing.entity(l) as LineEnt;
        const before = [circ(a).c, circ(b).c, e.p1, e.p2].map(pt);
        ed.selection = new Set([a, b, l]);
        await WAYS['drag']?.(13, -7, { x: before[0] ? before[0].x + ra : 0, y: before[0]?.y ?? 0 });
        [circ(a).c, circ(b).c, e.p1, e.p2].map(pt).forEach((p, i) => {
            expect(p.x).toBeCloseTo((before[i]?.x ?? 0) + 13, 5);
            expect(p.y).toBeCloseTo((before[i]?.y ?? 0) - 7, 5);
        });
        expect(circ(a).r).toBe(ra);
        expect(circ(b).r).toBe(rb);
    });

    it('a rotation keeps the sizes of connected circles too', async () => {
        const { a, b, l } = circles(), ra = circ(a).r, rb = circ(b).r;
        ed.selection = new Set([a]);
        ed.runCommand('rot+');
        await ed.pendingTransform;
        expect(circ(a).r).toBeCloseTo(ra, 6);
        expect(circ(b).r).toBeCloseTo(rb, 6);
        expect(ed.drawing.entity(l)).toBeDefined();
    });

    it('connected arcs keep their radius', async () => {
        const d = ed.drawing;
        const { arc, l } = d.transact('make', (tx) => { // Two lines with a tangent rounding
            const s = tx.addPoint(40, 10), e = tx.addPoint(30, 20);
            const v = tx.addEntity({ type: 'line', p1: tx.addPoint(40, -40), p2: s, ...A() });
            const h = tx.addEntity({ type: 'line', p1: e, p2: tx.addPoint(-40, 20), ...A() });
            const c = tx.addEntity({ type: 'arc', c: tx.addPoint(30, 10), s, e, ...A() });
            tx.addConstraint({ type: 'smooth', e1: v, e2: c });
            tx.addConstraint({ type: 'smooth', e1: c, e2: h });
            tx.addConstraint({ type: 'ver', l: v });
            tx.addConstraint({ type: 'hor', l: h });
            return { arc: c, l: v };
        });
        ed.selection = new Set([l]);
        await WAYS['drag']?.(12, 0, { x: 40, y: -20 });
        const e = d.entity(arc) as ArcEnt;
        expect(len(pt(e.c), pt(e.s))).toBeCloseTo(10, 6);
        expect(pt((d.entity(l) as LineEnt).p1).x).toBeCloseTo(52, 5);
    });

    it('one undo step, and the arrow keys name theirs', async () => {
        const { a } = circles(), c0 = pt(circ(a).c);
        ed.selection = new Set([a]);
        await WAYS['Move tool']?.(10, 0, { x: 0, y: 0 });
        ed.runCommand('oo');
        expect(pt(circ(a).c)).toEqual(c0);
    });
});
