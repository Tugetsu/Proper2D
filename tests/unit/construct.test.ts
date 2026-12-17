// Phase 6: line variants LB LP LG LT1 LT2 LN LR LO, arc variants AD A2 AL AH AO AG AN AT,
// circle variants CD CC CG CT1 CTP CT2 CTR CT3.

import { beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { Editor, type Mods } from '../../src/app/editor';
import { arcGeom, P } from '../../src/core/entities';
import { dist, projectOnLine } from '../../src/core/geom';
import type { Entity, Pt } from '../../src/core/types';
import { loadPlaneGcs } from '../../src/solver/planegcs';
import { Solver } from '../../src/solver/system';
import { addArc, addCircle, addLine } from '../../src/tools/create';

const NO: Mods = { shift: false, ctrl: false, alt: false };
let solver: Solver;
beforeAll(async () => { solver = new Solver(await loadPlaneGcs()); });

let ed: Editor;
beforeEach(() => {
    ed = new Editor();
    ed.setSolver(solver);
    ed.view.setSize(1000, 800);
    ed.view.scale = 4;
    ed.view.cx = 50;
    ed.view.cy = 50;
    ed.setSnapMode('free');
});

const cmd = (...lines: string[]): void => { for (const l of lines) ed.submit(l); };
function click(x: number, y: number): void {
    const s = ed.view.toScreen({ x, y });
    ed.pointerMove(s.x, s.y);
    ed.pointerDown(s.x, s.y, 0, NO);
    ed.pointerUp(s.x, s.y, 0, NO);
}
// Click near the wanted solution when the tool asks to choose (one solution is drawn at once).
function choose(x: number, y: number): void {
    if (ed.tool?.prompt.startsWith('Click near')) click(x, y);
}
const last = (): Readonly<Entity> | undefined => [...ed.drawing.entities()].at(-1);
const lastArc = (): Readonly<Entity> | undefined => [...ed.drawing.entities()].filter((e) => e.type === 'arc').at(-1); // Construction lines may follow
const errors = (): string[] => ed.messages.filter((m) => m.level === 'error').map((m) => m.text);
const near = (a: Pt | undefined, b: Pt, digits = 6): void => {
    expect(a?.x).toBeCloseTo(b.x, digits);
    expect(a?.y).toBeCloseTo(b.y, digits);
};
const line = (ax: number, ay: number, bx: number, by: number): void => {
    ed.drawing.transact('l', (tx) => { addLine(tx, { x: ax, y: ay }, { x: bx, y: by }); });
};
const circ = (x: number, y: number, r: number): void => { ed.drawing.transact('c', (tx) => { addCircle(tx, { x, y }, r); }); };
function seg(e: Readonly<Entity> | undefined): [Pt, Pt] {
    if (e?.type === 'polyline') return [P(ed.drawing, e.v[0] ?? 0), P(ed.drawing, e.v[1] ?? 0)]; // Lines are drawn so since Phase 16
    if (e?.type !== 'line') throw new Error('not a line: ' + e?.type);
    return [P(ed.drawing, e.p1), P(ed.drawing, e.p2)];
}
function arc(e: Readonly<Entity> | undefined): { c: Pt; r: number; s: Pt; e: Pt; sweep: number } {
    if (e?.type !== 'arc') throw new Error('not an arc: ' + e?.type);
    const s = P(ed.drawing, e.s), en = P(ed.drawing, e.e), c = P(ed.drawing, e.c);
    return { c, r: dist(c, s), s, e: en, sweep: arcGeom(c, s, en).sweep };
}
function circle(e: Readonly<Entity> | undefined): { c: Pt; r: number } {
    if (e?.type !== 'circle') throw new Error('not a circle: ' + e?.type);
    return { c: P(ed.drawing, e.c), r: e.r };
}
const lineDist = (p: Pt, a: Pt, b: Pt): number => dist(p, projectOnLine(p, a, b).p);

describe('line variants', () => {
    it('LB bisector, LP parallel at a distance, LG parallel through a point, LO orthogonal', () => {
        line(0, 0, 40, 0);
        line(0, 0, 0, 40);
        cmd('lb', 'len=10');
        click(20, 0);
        click(0, 20);
        click(5, 5); // Choose the bisector in the first quadrant
        const [a, b] = seg(last());
        near(a, { x: 0, y: 0 });
        near(b, { x: 10 / Math.SQRT2, y: 10 / Math.SQRT2 });
        cmd('lp', 'd=5');
        click(20, 0);
        click(20, -6);
        near(seg(last())[0], { x: 0, y: -5 });
        cmd('lg');
        click(20, 0);
        click(3, 7);
        near(seg(last())[0], { x: 0, y: 7 });
        cmd('lo');
        click(20, 0);
        click(13, 9);
        const lo = seg(last());
        near(lo[0], { x: 13, y: 9 });
        near(lo[1], { x: 13, y: 0 });
        expect(errors()).toEqual([]);
    });

    it('LT1 tangent from a point, LT2 tangent of two circles, LN orthogonal / tangent, LR relative angle', () => {
        circ(50, 0, 10);
        cmd('lt1');
        click(0, 0);
        click(50, 10);
        click(45, 10); // Upper tangent
        const [p, t] = seg(last());
        near(p, { x: 0, y: 0 });
        expect(dist(t, { x: 50, y: 0 })).toBeCloseTo(10, 6);
        expect(lineDist({ x: 50, y: 0 }, p, t)).toBeCloseTo(10, 6);
        expect(t.y).toBeGreaterThan(0);
        circ(100, 0, 5);
        cmd('lt2');
        click(50, 10);
        click(100, 5);
        click(75, 8); // Upper external tangent
        const [ta, tb] = seg(last());
        expect(lineDist({ x: 50, y: 0 }, ta, tb)).toBeCloseTo(10, 6);
        expect(lineDist({ x: 100, y: 0 }, ta, tb)).toBeCloseTo(5, 6);
        expect(ta.y).toBeGreaterThan(0);
        expect(tb.y).toBeGreaterThan(0);
        cmd('ln', 'len=20');
        click(60, 0); // On the circle at angle 0: tangent is vertical
        const ln = seg(last());
        near(ln[0], { x: 60, y: -10 });
        near(ln[1], { x: 60, y: 10 });
        line(0, 50, 40, 50);
        cmd('lr', 'a=30', 'len=10');
        click(10, 50);
        click(20, 55);
        const lr = seg(last());
        near(lr[0], { x: 10, y: 50 });
        near(lr[1], { x: 10 + 10 * Math.cos(Math.PI / 6), y: 50 + 10 * Math.sin(Math.PI / 6) });
    });
});

describe('arc variants', () => {
    it('AD radius, A2 angle, AL length, AH height between two points', () => {
        cmd('ad', 'r=10');
        click(0, 0);
        click(10, 0);
        click(5, -2); // The short arc below the chord
        let a = arc(lastArc());
        expect(a.r).toBeCloseTo(10, 9);
        expect(a.sweep).toBeLessThan(Math.PI);
        cmd('a2', 'a=90');
        click(0, 20);
        click(10, 20);
        click(5, 17);
        a = arc(lastArc());
        expect(a.sweep).toBeCloseTo(Math.PI / 2, 9);
        expect(a.r).toBeCloseTo(10 / Math.SQRT2, 9);
        cmd('al', 'l=12');
        click(0, 40);
        click(10, 40);
        click(5, 38);
        a = arc(lastArc());
        expect(a.r * a.sweep).toBeCloseTo(12, 6);
        cmd('ah', 'h=5');
        click(0, 60);
        click(10, 60);
        click(5, 55);
        a = arc(lastArc());
        expect(a.r).toBeCloseTo(5, 9); // Half circle
        expect(Math.min(...[a.s, a.e].map((q) => q.y))).toBeCloseTo(60, 9);
    });

    it('AO concentric at a distance, AG through a point, AN tangent continuation, AT tangent with radius', () => {
        ed.drawing.transact('a', (tx) => { addArc(tx, { x: 0, y: 0 }, 10, 0, Math.PI / 2); });
        cmd('ao', 'd=3');
        click(10 * Math.cos(0.7), 10 * Math.sin(0.7));
        click(14 * Math.cos(0.7), 14 * Math.sin(0.7));
        let a = arc(last());
        expect(a.r).toBeCloseTo(13, 9);
        expect(a.sweep).toBeCloseTo(Math.PI / 2, 9);
        cmd('ag');
        click(10 * Math.cos(0.7), 10 * Math.sin(0.7));
        click(20, 0);
        expect(arc(last()).r).toBeCloseTo(20, 9);
        line(50, 0, 70, 0);
        cmd('an');
        click(69, 0); // Near the end (70,0), going +X
        click(80, 10);
        a = arc(last());
        near(a.c, { x: 70, y: 10 });
        expect(a.r).toBeCloseTo(10, 9);
        cmd('at', 'r=5');
        click(60, 0);
        click(60, 10);
        click(57, 6);
        a = arc(last());
        expect(a.r).toBeCloseTo(5, 6);
        expect(Math.abs(a.c.y)).toBeCloseTo(5, 6); // Touches the line y = 0
        expect(errors()).toEqual([]);
    });
});

describe('circle variants', () => {
    it('CD 2 points and radius, CC concentric at a distance, CG through a point', () => {
        cmd('cd', 'r=10');
        click(0, 0);
        click(12, 0);
        click(6, 18); // On the upper solution's outline
        let c = circle(last());
        near(c.c, { x: 6, y: 8 });
        cmd('cc', 'd=2');
        click(6, 18);
        click(6, 19);
        expect(circle(last()).r).toBeCloseTo(12, 9);
        cmd('cg');
        click(6, 18);
        click(6, 30);
        c = circle(last());
        expect(c.r).toBeCloseTo(22, 9);
    });

    it('CT1, CTP, CT2, CTR and CT3 touch what they should', () => {
        line(0, 0, 100, 0); // y = 0
        line(0, 0, 0, 100); // x = 0
        cmd('ctr', 'r=5');
        click(50, 0);
        click(0, 50);
        click(5, 10); // On the outline of the circle in the first quadrant
        let c = circle(last());
        near(c.c, { x: 5, y: 5 });
        cmd('ctp', 'r=10');
        click(50, 0);
        click(40, 20);
        choose(40, 11);
        c = circle(last());
        expect(c.r).toBeCloseTo(10, 6);
        expect(c.c.y).toBeCloseTo(10, 6);
        expect(dist(c.c, { x: 40, y: 20 })).toBeCloseTo(10, 6);
        cmd('ct1');
        click(50, 0);
        click(60, 10);
        click(70, 10); // One solution: drawn at once
        c = circle(last());
        expect(c.c.y).toBeCloseTo(c.r, 6);
        expect(dist(c.c, { x: 60, y: 10 })).toBeCloseTo(c.r, 6);
        cmd('ct2');
        click(50, 0);
        click(0, 50);
        click(20, 20);
        click(0.5, 11.7); // Near the smaller solution
        c = circle(last());
        expect(c.c.x).toBeCloseTo(c.r, 6);
        expect(c.c.y).toBeCloseTo(c.r, 6);
        expect(dist(c.c, { x: 20, y: 20 })).toBeCloseTo(c.r, 6);
        line(0, 40, 100, 40); // y = 40
        cmd('ct3');
        click(50, 0);
        click(0, 20);
        click(50, 40);
        click(39, 20); // Outline of the right solution
        c = circle(last());
        near(c.c, { x: 20, y: 20 });
        expect(c.r).toBeCloseTo(20, 6);
        expect(errors()).toEqual([]);
    });

    it('CT3 of three circles (Apollonius) and no solution is reported', () => {
        circ(0, 0, 5);
        circ(40, 0, 5);
        circ(20, 30, 5);
        cmd('ct3');
        click(5, 0);
        click(35, 0);
        click(20, 25);
        click(28.33, -6.1); // On the circle around the middle, touching all three from outside
        const c = circle(last());
        for (const q of [{ x: 0, y: 0 }, { x: 40, y: 0 }, { x: 20, y: 30 }]) expect(dist(c.c, q)).toBeCloseTo(c.r + 5, 6);
        ed.escape();
        cmd('cd', 'r=1');
        click(0, 60);
        click(10, 60);
        expect(errors().at(-1)).toMatch(/No solution/);
    });
});
