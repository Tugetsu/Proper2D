// Phase 6 cut tools: trim RM, trim both TM, lengthen LE, auto trim AX, divide DI, split MS,
// break out D2 / B2 / D3, clip CLR, stretch SS, and the constraint rules when entities
// are cut (DECISIONS 2026-12-13).

import { beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { Editor, type Mods } from '../../src/app/editor';
import { Drawing } from '../../src/core/drawing';
import { arcGeom, P } from '../../src/core/entities';
import { cutAway, hitsOf, paramOf, splitAt } from '../../src/core/cut';
import type { Entity, Id, Pt } from '../../src/core/types';
import { loadPlaneGcs } from '../../src/solver/planegcs';
import { Solver } from '../../src/solver/system';
import { addArc, addCircle, addLine, addPolyline } from '../../src/tools/create';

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
const ents = (): Readonly<Entity>[] => [...ed.drawing.entities()];
const errors = (): string[] => ed.messages.filter((m) => m.level === 'error').map((m) => m.text);
function ends(id: Id, d: Drawing = ed.drawing): Pt[] {
    const e = d.entity(id);
    if (e?.type === 'line') return [P(d, e.p1), P(d, e.p2)];
    if (e?.type === 'arc') return [P(d, e.s), P(d, e.e)];
    if (e?.type === 'polyline') return [P(d, e.v[0] ?? 0), P(d, e.v[e.v.length - 1] ?? 0)];
    return [];
}
const near = (a: Pt | undefined, b: Pt, digits = 6): void => {
    expect(a?.x).toBeCloseTo(b.x, digits);
    expect(a?.y).toBeCloseTo(b.y, digits);
};
function line(ax: number, ay: number, bx: number, by: number): Id {
    return ed.drawing.transact('l', (tx) => addLine(tx, { x: ax, y: ay }, { x: bx, y: by }));
}

describe('split core and constraint rules', () => {
    it('a line splits into pieces in order; the first keeps the id; constrained pieces stay in line', () => {
        const l = line(0, 0, 90, 0);
        cmd('kh');
        click(45, 0);
        expect(ed.drawing.constraints().map((c) => c.type)).toEqual(['hor']);
        const pieces = ed.drawing.transact('split', (tx) => splitAt(tx, l, [1 / 3, 2 / 3]));
        expect(pieces[0]).toBe(l);
        expect(pieces).toHaveLength(3);
        near(ends(pieces[1] ?? 0)[0], { x: 30, y: 0 });
        near(ends(pieces[2] ?? 0)[1], { x: 90, y: 0 });
        // Pieces share their cut points (connected).
        const a = ed.drawing.entity(pieces[0] ?? 0), b = ed.drawing.entity(pieces[1] ?? 0);
        expect(a?.type === 'line' && b?.type === 'line' && a.p2 === b.p1).toBe(true);
        expect(ed.drawing.constraints().map((c) => c.type)).toEqual(['hor', 'par', 'par']);
        expect(ed.solve.analysis?.ok).toBe(true);
        expect(ed.solve.analysis?.redundant.size).toBe(0);
    });

    it('arcs keep their center point; a circle becomes arcs; a closed polyline opens; segment ids stay', () => {
        const d = new Drawing();
        const arc = d.transact('a', (tx) => addArc(tx, { x: 0, y: 0 }, 10, 0, Math.PI));
        const pa = d.transact('s', (tx) => splitAt(tx, arc, [Math.PI / 2]));
        const [a1, a2] = pa.map((id) => d.entity(id));
        expect(a1?.type === 'arc' && a2?.type === 'arc' && a1.c === a2.c && a1.e === a2.s).toBe(true);
        const ci = d.transact('c', (tx) => addCircle(tx, { x: 50, y: 0 }, 5));
        const pc = d.transact('s', (tx) => splitAt(tx, ci, [0, Math.PI]));
        expect(pc[0]).toBe(ci);
        expect(pc.map((id) => d.entity(id)?.type)).toEqual(['arc', 'arc']);
        const g = d.entity(ci);
        if (g?.type !== 'arc') throw new Error('arc');
        expect(arcGeom(P(d, g.c), P(d, g.s), P(d, g.e)).sweep).toBeCloseTo(Math.PI, 9);
        expect(() => d.transact('s', (tx) => splitAt(tx, pc[1] ?? 0, []))).not.toThrow();
        const c2 = d.transact('c', (tx) => addCircle(tx, { x: 80, y: 0 }, 5));
        expect(() => d.transact('s', (tx) => splitAt(tx, c2, [1]))).toThrow(/two points/);
        // Closed square polyline, cut on its 2nd and 4th sides.
        const sq = d.transact('p', (tx) => addPolyline(tx, [{ x: 0, y: 20 }, { x: 10, y: 20 }, { x: 10, y: 30 },
            { x: 0, y: 30 }], [0, 0, 0, 0], true));
        const segIds = (() => { const e = d.entity(sq); return e?.type === 'polyline' ? e.segs.map((s) => s.id) : []; })();
        const pp = d.transact('s', (tx) => splitAt(tx, sq, [1.5, 3.5]));
        expect(pp).toHaveLength(2);
        const all = pp.flatMap((id) => { const e = d.entity(id); return e?.type === 'polyline' ? e.segs.map((s) => s.id) : []; });
        for (const s of segIds) expect(all).toContain(s);
        expect(pp.every((id) => { const e = d.entity(id); return e?.type === 'polyline' && !e.closed; })).toBe(true);
        // One cut opens it: one open polyline whose ends are two points at the same place.
        const sq2 = d.transact('p', (tx) => addPolyline(tx, [{ x: 0, y: 50 }, { x: 10, y: 50 }, { x: 10, y: 60 }],
            [0, 0, 0], true));
        const p1 = d.transact('s', (tx) => splitAt(tx, sq2, [0.5]));
        expect(p1).toEqual([sq2]);
        const [s0, s1] = ends(sq2, d);
        near(s0, { x: 5, y: 50 });
        near(s1, { x: 5, y: 50 });
    });

    it('cutting away a part removes its points and the constraints on them; the kept part keeps the id', () => {
        const l = line(0, 0, 100, 0);
        cmd('da');
        click(50, 0);
        ed.enter();
        ed.escape();
        cmd('kh');
        click(50, 0);
        expect(ed.drawing.constraints().map((c) => c.type)).toEqual(['dist', 'hor']);
        const left = ed.drawing.transact('cut', (tx) => cutAway(tx, l, [0.3], (m) => m.x < 30));
        expect(left).toEqual([l]);
        // The length dimension was on the removed start point: gone; horizontal stays.
        expect(ed.drawing.constraints().map((c) => c.type)).toEqual(['hor']);
        near(ends(l)[0], { x: 30, y: 0 });
    });
});

describe('trim, trim both, lengthen', () => {
    it('RM: the clicked part stays, the new end is on the limit (constraint); extends a short line to it', () => {
        line(50, -20, 50, 20); // Limit
        const l = line(0, 0, 80, 0);
        const s = line(0, 10, 30, 10); // Too short: extended
        cmd('rm');
        click(50, 15); // Limiting entity
        click(20, 0); // Keep the left part
        near(ends(l)[1], { x: 50, y: 0 });
        click(10, 10);
        near(ends(s)[1], { x: 50, y: 10 });
        expect(ed.drawing.constraints().filter((c) => c.type === 'on')).toHaveLength(2);
        expect(errors()).toEqual([]);
        // A circle is trimmed between two intersections: the clicked arc stays.
        ed.escape();
        ed.escape();
        const ci = ed.drawing.transact('c', (tx) => addCircle(tx, { x: 50, y: 50 }, 10));
        cmd('rm');
        click(50, 15);
        click(60, 50); // No intersection with the limit
        expect(errors().at(-1)).toMatch(/do not meet/);
        ed.escape();
        line(50, 30, 50, 70);
        click(50, 35);
        click(60, 50); // The right half stays
        const e = ed.drawing.entity(ci);
        expect(e?.type).toBe('arc');
        near(ends(ci)[0], { x: 50, y: 40 });
        near(ends(ci)[1], { x: 50, y: 60 });
    });

    it('TM: both entities end at their intersection, which becomes one shared point', () => {
        const a = line(0, 0, 40, 0);
        const b = line(60, 10, 60, 50);
        cmd('tm');
        click(20, 0);
        click(60, 30);
        const ea = ed.drawing.entity(a), eb = ed.drawing.entity(b);
        expect(ea?.type === 'line' && eb?.type === 'line' && ea.p2 === eb.p1).toBe(true);
        near(ends(a)[1], { x: 60, y: 0 });
    });

    it('LE: lengthens at the clicked end, shortens with a negative amount, refuses too much', () => {
        const l = line(0, 0, 40, 0);
        const arcId = ed.drawing.transact('a', (tx) => addArc(tx, { x: 100, y: 0 }, 10, 0, Math.PI / 2));
        cmd('le', 'd=5');
        click(38, 0);
        near(ends(l)[1], { x: 45, y: 0 });
        cmd('d=-10');
        click(2, 0);
        near(ends(l)[0], { x: 10, y: 0 });
        cmd('d=-50');
        click(2 + 10, 0);
        expect(errors().at(-1)).toMatch(/Cannot shorten/);
        cmd('d=10*pi/2'); // Quarter of the arc's circle: 90 deg more
        click(100 + 10 * Math.cos(1.4), 10 * Math.sin(1.4));
        near(ends(arcId)[1], { x: 90, y: 0 });
    });
});

describe('break out, auto trim, divide, split', () => {
    it('D2 removes the part between the nearest intersections; remove=no only cuts', () => {
        const l = line(0, 0, 100, 0);
        line(30, -10, 30, 10);
        line(60, -10, 60, 10);
        cmd('d2');
        click(45, 0);
        const parts = ents().filter((e) => e.type === 'line' && ends(e.id)[0]?.y === 0 && ends(e.id)[1]?.y === 0);
        expect(parts).toHaveLength(2);
        near(ends(l)[1], { x: 30, y: 0 });
        cmd('remove=no');
        click(80, 0);
        expect(ents().filter((e) => e.type === 'line')).toHaveLength(4);
    });

    it('AX: a fence removes every part it crosses (between intersections)', () => {
        line(0, 0, 100, 0);
        line(0, 20, 100, 20);
        line(50, -10, 50, 30);
        cmd('ax');
        click(70, -5);
        click(70, 25);
        const xs = ents().map((e) => ends(e.id)).filter((p) => p.length === 2);
        // The two horizontal lines now end at x = 50.
        expect(xs.filter((p) => Math.max(p[0]?.x ?? 0, p[1]?.x ?? 0) > 50.001)).toHaveLength(0);
        expect(ents()).toHaveLength(3);
    });

    it('DI divides at the click (circle: at two points); MS splits the selection at intersections', () => {
        const l = line(0, 0, 100, 0);
        cmd('di');
        click(25, 0);
        expect(ents()).toHaveLength(2);
        near(ends(l)[1], { x: 25, y: 0 });
        ed.drawing.transact('c', (tx) => addCircle(tx, { x: 50, y: 50 }, 10));
        click(60, 50);
        click(40, 50);
        expect(ents().filter((e) => e.type === 'arc')).toHaveLength(2);
        ed.escape();
        ed.escape();
        const a = line(0, 80, 100, 80), b = line(50, 70, 50, 90);
        ed.setSelection([a, b]);
        cmd('ms');
        expect(ents().filter((e) => e.type === 'line')).toHaveLength(2 + 4);
    });

    it('B2 removes between two points; D3 cuts a gap of the given width', () => {
        const l = line(0, 0, 100, 0);
        cmd('b2');
        click(50, 0);
        click(20, 0);
        click(40, 0);
        near(ends(l)[1], { x: 20, y: 0 });
        ed.escape();
        const m = line(0, 30, 100, 30);
        cmd('d3', 'gap=4');
        click(50, 30);
        near(ends(m)[1], { x: 48, y: 30 });
        const rest = ents().find((e) => e.id !== m && ends(e.id)[1]?.x === 100 && ends(e.id)[1]?.y === 30);
        near(ends(rest?.id ?? 0)[0], { x: 52, y: 30 });
    });
});

describe('clip and stretch', () => {
    it('CLR keeps what is inside the rectangle (or outside)', () => {
        line(0, 0, 100, 0);
        ed.drawing.transact('c', (tx) => addCircle(tx, { x: 80, y: 50 }, 5));
        cmd('clr');
        click(10, -10);
        click(60, 10);
        const ls = ents().filter((e) => e.type === 'line');
        expect(ls).toHaveLength(1);
        near(ends(ls[0]?.id ?? 0)[0], { x: 10, y: 0 });
        near(ends(ls[0]?.id ?? 0)[1], { x: 60, y: 0 });
        expect(ents().some((e) => e.type === 'circle')).toBe(false);
    });

    it('SS moves the points inside the window; a constrained line follows its constraints', () => {
        const l = line(0, 0, 40, 0);
        cmd('kh');
        click(20, 0);
        cmd('ss');
        click(30, -5);
        click(50, 5);
        click(40, 0);
        click(60, 0);
        near(ends(l)[1], { x: 60, y: 0 });
        near(ends(l)[0], { x: 0, y: 0 });
    });

    it('hits are found against polyline segments by segment id', () => {
        const d = ed.drawing;
        const p = d.transact('p', (tx) => addPolyline(tx, [{ x: 0, y: 0 }, { x: 10, y: 0 }, { x: 10, y: 10 }], [0, 0], false));
        const l = line(5, -5, 5, 5);
        const e = d.entity(l);
        if (e?.type !== 'line') throw new Error('line');
        const hits = hitsOf(d, e, [d.entity(p) as Entity]);
        const pe = d.entity(p);
        expect(hits.map((h) => h.by)).toEqual([pe?.type === 'polyline' ? pe.segs[0]?.id : -1]);
        expect(paramOf(d, e, { x: 5, y: 0 })).toBeCloseTo(0.5, 9);
    });
});
