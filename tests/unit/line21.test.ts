// Line tool notes of the owner (2026-12-21): value boxes and the angle at the center for arcs,
// snap to the bisector of a corner in place of the bisector tool, Backspace takes the last
// segment back, the line closes at its first point in every snap mode.

import { beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { Editor, type Mods } from '../../src/app/editor';
import { isDim, measureDim, type Constraint } from '../../src/core/constraints';
import { arcGeom, P } from '../../src/core/entities';
import type { Id, PolylineEnt, Pt } from '../../src/core/types';
import { cornerRays } from '../../src/snap/corner';
import { loadPlaneGcs } from '../../src/solver/planegcs';
import { Solver } from '../../src/solver/system';
import { addPolyline } from '../../src/tools/create';
import { guidePlaces } from '../../src/ui/boxes';

const NO: Mods = { shift: false, ctrl: false, alt: false };
const DEG = Math.PI / 180;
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
    ed.runCommand('py');
    ed.setToolOption('mode', 'line');
    ed.setToolOption('cons', 'on');
});

const move = (x: number, y: number, m = NO): void => { const s = ed.view.toScreen({ x, y }); ed.pointerMove(s.x, s.y, m); };
function click(x: number, y: number): void {
    const s = ed.view.toScreen({ x, y });
    move(x, y);
    ed.pointerDown(s.x, s.y, 0, NO);
    ed.pointerUp(s.x, s.y, 0, NO);
}
function type(x: number, y: number, v: Record<string, string>): void {
    move(x, y);
    for (const [k, t] of Object.entries(v)) expect(ed.setInput(k, t), k).toBe(true);
    ed.inputEnter();
}
const mode = (m: string): void => { ed.setToolOption('mode', m); };
const poly = (): PolylineEnt => [...ed.drawing.entities()].find((e) => e.type === 'polyline' && !e.construction) as PolylineEnt;
const cons = (): Readonly<Constraint>[] => [...ed.drawing.constraints()];
function dims(): string[] {
    expect(ed.messages.filter((m) => m.level === 'error' || m.text.includes('could not')).map((m) => m.text)).toEqual([]);
    expect([ed.solve.analysis?.ok, ed.solve.analysis?.redundant.size]).toEqual([true, 0]);
    return cons().filter(isDim).map((c) => {
        const off = measureDim(ed.drawing, c) - ed.evalExpr(c.expr);
        expect(Math.abs(c.type === 'ang' ? Math.sin(off * Math.PI / 360) : off), c.type + ' ' + c.expr).toBeLessThan(1e-6);
        return c.type + ' ' + c.expr;
    }).sort();
}
// Radius, sweep in degrees and direction of segment i.
function arc(i: number): { r: number; sweep: number } {
    const e = poly(), g = ed.drawing.geo(e.segs[i]?.id ?? 0);
    if (g?.type !== 'arc') throw new Error('not an arc');
    const a = arcGeom(P(ed.drawing, g.c), P(ed.drawing, g.s), P(ed.drawing, g.e));
    return { r: a.r, sweep: a.sweep / DEG };
}
const end = (): Pt => P(ed.drawing, poly().v.at(-1) ?? 0);
const near = (p: Pt, x: number, y: number): void => {
    expect(p.x).toBeCloseTo(x, 6);
    expect(p.y).toBeCloseTo(y, 6);
};
const keys = (): string[] => ed.drawInputs().map((f) => f.key);

describe('value boxes of arcs', () => {
    it('tangent arc: radius, diameter and arc angle follow the cursor; the guide is at the center', () => {
        click(0, 0);
        mode('tangent');
        move(10, 10);
        expect(keys()).toEqual(['length', 'angle']); // Nothing to follow yet: a straight line
        mode('line');
        click(40, 0);
        mode('tangent');
        move(60, 20);
        expect(keys()).toEqual(['radius', 'diameter', 'sweep']);
        expect(ed.drawInputs().map((f) => Math.round(f.value * 1e6) / 1e6)).toEqual([20, 40, 1.570796]);
        const g = ed.drawGuide();
        expect(g).toMatchObject({ k: 'arc' });
        if (g?.k !== 'arc') throw new Error('no arc');
        near(g.c, 40, 20);
        expect(g.from).toBeCloseTo(-Math.PI / 2, 9); // From the start of the arc ...
        expect(g.sweep).toBeCloseTo(Math.PI / 2, 9); // ... counterclockwise to the cursor
        move(60, -20);
        expect(ed.drawGuide()?.sweep).toBeCloseTo(-Math.PI / 2, 9);
        expect(ed.drawInputs().at(-1)?.value).toBeCloseTo(Math.PI / 2, 9); // Shown without a sign
        expect(ed.readoutLines()).toEqual([]); // The boxes show the values
    });

    it('tangent arc: typed radius and angle; they stay as dimensions and the arc stays tangent', () => {
        for (const [y, sign] of [[20, 1], [-20, -1]] as const) {
            click(0, 0);
            click(40, 0);
            mode('tangent');
            type(60, y, { radius: '15', sweep: '120' });
            ed.enter();
            expect(dims()).toEqual(['ang 120', 'rad 15']);
            expect(arc(1).r).toBeCloseTo(15, 6);
            expect(arc(1).sweep).toBeCloseTo(120, 6);
            near(end(), 40 + 15 * Math.sin(120 * DEG), sign * 15 * (1 - Math.cos(120 * DEG)));
            expect(cons().filter((c) => c.type === 'tan')).toHaveLength(1);
            ed.drawing.undo();
            mode('line');
        }
    });

    it('one typed value: the cursor gives the other one; the diameter; more than half a turn', () => {
        click(0, 0);
        click(40, 0);
        mode('tangent');
        type(70, 20, { diameter: '40' }); // To the direction of the cursor from the center 40, 20
        ed.enter();
        expect(dims()).toEqual(['dia 40']);
        expect(arc(1).sweep).toBeCloseTo(90, 6);
        ed.drawing.undo();
        mode('line');
        click(0, 0);
        click(40, 0);
        mode('tangent');
        type(60, 10, { sweep: '270' });
        ed.enter();
        expect(dims()).toEqual(['ang 270']);
        expect(arc(1).sweep).toBeCloseTo(270, 6);
        expect(Math.hypot(end().x - 40, end().y)).toBeCloseTo(Math.hypot(20, 10), 6); // As far as the cursor
    });

    it('arc by radius: the arc angle, also more than 180; radius and angle are dimensions', () => {
        mode('radius');
        ed.setToolOption('dir', 'left');
        ed.setToolOption('radius', '20');
        click(0, 0);
        move(10, 0);
        expect(keys()).toEqual(['sweep']);
        expect(ed.boxOptions().map((o) => o.key)).toEqual(['radius']);
        type(10, 0, { sweep: '270' });
        ed.enter();
        expect(dims()).toEqual(['ang 270', 'rad 20']);
        expect(arc(0).r).toBeCloseTo(20, 6);
        expect(arc(0).sweep).toBeCloseTo(270, 6);
        near(end(), 2 * 20 * Math.sin(135 * DEG), 0);
    });

    it('arc through 3 points: radius and angle keep the point on the arc', () => {
        mode('arc3');
        click(0, 0);
        move(10, 10);
        expect(keys()).toEqual([]);
        click(20, 20);
        move(0, 40);
        expect(keys()).toEqual(['radius', 'diameter', 'sweep']);
        type(-10, 45, { radius: '25', sweep: '200' });
        ed.enter();
        expect(dims()).toEqual(['ang 200', 'rad 25']);
        const g = ed.drawing.geo(poly().segs[0]?.id ?? 0);
        const c = g?.type === 'arc' ? P(ed.drawing, g.c) : { x: 0, y: 0 };
        expect(Math.hypot(c.x - 20, c.y - 20)).toBeCloseTo(25, 6);
        expect(arc(0).sweep).toBeCloseTo(200, 6);
    });

    it('a value the arc cannot have is refused with the reason', () => {
        const said = (): string => ed.messages.at(-1)?.text ?? '';
        click(0, 0);
        click(40, 0);
        mode('tangent');
        type(60, 20, { sweep: '360' });
        expect(said()).toMatch(/less than 360/);
        type(60, 20, { radius: '0' });
        expect(said()).toMatch(/greater than zero/);
        mode('arc3');
        click(60, 20);
        type(60, 60, { radius: '5' });
        expect(said()).toMatch(/too small for the two points/);
        type(60, 60, { sweep: '3' });
        expect(said()).toMatch(/does not reach/);
        ed.escape();
        ed.enter();
        expect(poly().segs).toHaveLength(1);
    });

    it('the boxes do not cover the cursor or each other', () => {
        click(0, 0);
        click(40, 0);
        mode('tangent');
        for (let a = 0; a < 360; a += 15) {
            for (const d of [6, 15, 40, 90]) {
                const at = { x: 40 + d * Math.cos(a * DEG), y: d * Math.sin(a * DEG) };
                move(at.x, at.y);
                const g = ed.drawGuide();
                if (g?.k !== 'arc') continue;
                const k = ed.prefs.uiScale / 100, w = 170 * k, h = 26 * k, s = ed.toReal(ed.view.toScreen(at));
                const boxes = guidePlaces(ed, g, 3);
                boxes.forEach((b, i) => {
                    expect(Math.abs(b.x - s.x) < w / 2 && Math.abs(b.y - s.y) < h / 2, `cursor ${a} ${d} box ${i}`).toBe(false);
                    for (const o of boxes.slice(i + 1)) {
                        expect(Math.abs(b.x - o.x) < w && Math.abs(b.y - o.y) < h, `boxes ${a} ${d} box ${i}`).toBe(false);
                    }
                });
            }
        }
    });
});

describe('bisector snap', () => {
    // Two lines from the origin at 0 and 60 degrees.
    const a = { x: 40, y: 0 }, b = { x: 40 * Math.cos(60 * DEG), y: 40 * Math.sin(60 * DEG) }, O = { x: 0, y: 0 };
    let corner: Id;
    const line = (...p: Pt[]): Id => {
        let id = 0;
        ed.drawing.transact('l', (tx) => { id = addPolyline(tx, p, p.map(() => 0), false); }, { auto: true });
        return id;
    };
    const dir = (e: PolylineEnt): number => {
        const [p, q] = e.v.map((v) => P(ed.drawing, v));
        return Math.atan2((q?.y ?? 0) - (p?.y ?? 0), (q?.x ?? 0) - (p?.x ?? 0)) / DEG;
    };
    beforeEach(() => {
        corner = line(a, O, b);
        ed.setSnapMode('auto');
    });

    it('inside and outside of the angle, between neighbours when there are more lines', () => {
        const dirs = (): number[] => cornerRays(ed.drawing, O, () => true).map((r) => Math.round(r.dir / DEG));
        expect(dirs()).toEqual([30, 210]);
        line(O, { x: -40, y: 0 });
        expect(dirs()).toEqual([30, 120, 270]);
        expect(cornerRays(ed.drawing, a, () => true)).toEqual([]); // One line only
        expect(cornerRays(ed.drawing, { x: 20, y: 0 }, () => true)).toEqual([]); // Not an end
    });

    it('the cursor snaps to it, the line stays in the middle, and the end is free along it', () => {
        click(0, 0);
        expect(ed.corner()?.rays).toHaveLength(2);
        move(26.3, 14.2);
        expect(ed.snapped).toMatchObject({ type: 'bisector' });
        expect(Math.atan2(ed.snapped?.p.y ?? 0, ed.snapped?.p.x ?? 0) / DEG).toBeCloseTo(30, 9);
        expect(ed.readoutLines()).toEqual(['Snap: bisector']);
        click(26.3, 14.2);
        ed.enter();
        const l = [...ed.drawing.entities()].at(-1) as PolylineEnt;
        expect(cons().filter((c) => c.type === 'bis')).toHaveLength(1);
        expect(ed.solve.analysis?.redundant.size).toBe(0);
        // One of the lines turns: the new one follows
        const e = ed.drawing.entity(corner) as PolylineEnt;
        ed.drawing.transact('m', (tx) => { tx.movePoint(e.v[2] ?? 0, -10, 40); }, { pin: [...e.v] });
        expect(dir(ed.drawing.entity(l.id) as PolylineEnt)).toBeCloseTo(Math.atan2(40, -10) / DEG / 2, 5);
    });

    it('a typed length goes along it; with constraints off nothing is tied', () => {
        ed.setToolOption('cons', 'off');
        click(0, 0);
        type(26.3, 14.2, { length: '50' });
        ed.enter();
        const l = [...ed.drawing.entities()].at(-1) as PolylineEnt;
        near(P(ed.drawing, l.v[1] ?? 0), 50 * Math.cos(30 * DEG), 50 * Math.sin(30 * DEG));
        expect(cons().filter((c) => c.type === 'bis')).toHaveLength(0);
    });

    it('takes the place where it crosses an object; off the bisector and with Ctrl it does not snap', () => {
        line({ x: 50, y: -10 }, { x: 50, y: 60 });
        click(0, 0);
        move(49, 27.5);
        expect(ed.snapped).toMatchObject({ type: 'bisector' });
        near(ed.snapped?.p ?? O, 50, 50 * Math.tan(30 * DEG));
        move(26.3, 14.2, { ...NO, ctrl: true });
        expect(ed.snapped?.type).toBe('free');
        move(30, 5);
        expect(ed.snapped?.type).not.toBe('bisector');
        mode('radius');
        expect(ed.corner()).toBeNull(); // Arcs do not start along it
    });

    it('has a mode of its own (N B), which finds it from farther away', () => {
        for (const k of 'nb') ed.typeOnCanvas(k);
        expect(ed.snapMode).toBe('bisector');
        click(0.2, 0.1); // Nothing to halve before the first point
        expect(ed.snapped?.type).toBe('free');
        ed.stepBack();
        ed.setSnapMode('auto');
        click(0, 0);
        ed.setSnapMode('bisector');
        move(30, 9);
        expect(ed.snapped).toMatchObject({ type: 'bisector' });
    });

    it('also between the segment just drawn and a line that ends there', () => {
        ed.setSnapMode('auto');
        click(40, -40);
        click(40, 0); // The end of the line at 0 degrees, which goes left from here
        move(20, -20.5);
        expect(ed.snapped).toMatchObject({ type: 'bisector' });
        click(20, -20.5);
        ed.enter();
        const l = [...ed.drawing.entities()].at(-1) as PolylineEnt;
        const c = cons().find((x) => x.type === 'bis');
        const lines = [l.segs[0]?.id, (ed.drawing.entity(corner) as PolylineEnt).segs[0]?.id].sort();
        expect(c?.type === 'bis' ? [c.l, ...[c.l1, c.l2].sort()] : []).toEqual([l.segs[1]?.id, ...lines]);
        expect(ed.solve.analysis?.redundant.size).toBe(0);
    });
});

describe('Backspace and closing', () => {
    it('takes back segments one by one, then the first point', () => {
        click(0, 0);
        click(40, 0);
        click(40, 30);
        expect(ed.stepBack()).toBe(true);
        move(20, 20);
        expect(ed.tool?.base()).toEqual({ x: 40, y: 0 });
        mode('arc3');
        click(60, 10);
        ed.stepBack(); // The point on the arc
        expect(ed.tool?.base()).toEqual({ x: 40, y: 0 });
        ed.stepBack();
        ed.stepBack();
        expect(ed.tool?.base()).toBeNull();
        expect(ed.stepBack()).toBe(false);
        expect(ed.tool?.id).toBe('py');
        ed.runCommand('sl'); // Splines too
        click(0, 0);
        click(10, 0);
        expect(ed.stepBack()).toBe(true);
        expect(ed.tool?.base()).toEqual({ x: 0, y: 0 });
    });

    it('a click near the first point closes the line, whatever the snap mode', () => {
        for (const m of ['auto', 'free', 'grid', 'middle'] as const) {
            ed.setSnapMode('free');
            ed.runCommand('py');
            click(0.3, 0.2);
            click(40, 0);
            click(40, 30);
            ed.setSnapMode(m);
            click(1.5, 1);
            expect(poly().closed, m).toBe(true);
            expect(poly().v, m).toHaveLength(3);
            ed.drawing.undo();
        }
    });
});
