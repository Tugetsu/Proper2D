// Phase 16, dimensions and constraints: the axes and the origin as picks, dimension tools
// that stay on, dimension lines that can be dragged along, the arc of an angle between two
// lines, Symmetric of whole objects, one Tangent command.

import { beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { Editor, type Mods } from '../../src/app/editor';
import { defaultPrefs } from '../../src/app/prefs';
import { applyPrefsForm, prefsForm } from '../../src/app/prefsCmds';
import type { Constraint, DimConstraint } from '../../src/core/constraints';
import { P } from '../../src/core/entities';
import {
    AXIS_X, AXIS_Y, DEFAULT_ATTRS, ORIGIN_PT, type ArcEnt, type CircleEnt, type EllipseArcEnt, type EllipseEnt, type Id, type LineEnt,
    type PolylineEnt, type Pt, type SplineEnt,
} from '../../src/core/types';
import { drawDimGeometry, type DimPen } from '../../src/render/annotDraw';
import { loadPlaneGcs } from '../../src/solver/planegcs';
import { Solver } from '../../src/solver/system';
import { PickTool } from '../../src/tools/pick';

const NO: Mods = { shift: false, ctrl: false, alt: false };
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
function click(x: number, y: number): void {
    const s = ed.view.toScreen({ x, y });
    ed.pointerMove(s.x, s.y, NO);
    ed.pointerDown(s.x, s.y, 0, NO);
    ed.pointerUp(s.x, s.y, 0, NO);
}
const A = (): typeof DEFAULT_ATTRS & { layer: Id } => ({ layer: ed.drawing.layer0().id, ...DEFAULT_ATTRS });
const line = (x1: number, y1: number, x2: number, y2: number, start?: Id): Id => ed.drawing.transact('l', (tx) =>
    tx.addEntity({ type: 'line', p1: start ?? tx.addPoint(x1, y1), p2: tx.addPoint(x2, y2), ...A() }));
const circle = (x: number, y: number, r: number): Id => ed.drawing.transact('c', (tx) =>
    tx.addEntity({ type: 'circle', c: tx.addPoint(x, y), r, ...A() }));
const at = (x: number, y: number, r: number, deg: number): [number, number] =>
    [x + r * Math.cos(deg * Math.PI / 180), y + r * Math.sin(deg * Math.PI / 180)];
const arc = (x: number, y: number, r: number, a0: number, a1: number): Id => ed.drawing.transact('a', (tx) =>
    tx.addEntity({ type: 'arc', c: tx.addPoint(x, y), s: tx.addPoint(...at(x, y, r, a0)), e: tx.addPoint(...at(x, y, r, a1)), ...A() }));
const poly = (pts: Pt[], closed = false, arcs: Record<number, { c: Pt; ccw: boolean }> = {}): Id => ed.drawing.transact('p', (tx) =>
    tx.addEntity({ type: 'polyline', v: pts.map((p) => tx.addPoint(p.x, p.y)), closed,
        segs: Array.from({ length: closed ? pts.length : pts.length - 1 }, (_, i) => {
            const g = arcs[i];
            return g ? { k: 'arc' as const, c: tx.addPoint(g.c.x, g.c.y), ccw: g.ccw } : { k: 'line' as const };
        }), ...A() }));
const cons = (type?: string): Constraint[] => ed.drawing.constraints().filter((c) => !type || c.type === type);
const pt = (id: Id): Pt => { const p = P(ed.drawing, id); return { x: p.x, y: p.y }; };
const near = (a: Pt, b: Pt, digits = 5): void => {
    expect(a.x).toBeCloseTo(b.x, digits);
    expect(a.y).toBeCloseTo(b.y, digits);
};
const mirY = (p: Pt): Pt => ({ x: -p.x, y: p.y });
const move = (p: Id, x: number, y: number): void => { ed.drawing.transact('m', (tx) => { tx.movePoint(p, x, y); }); };
const lastMessage = (): string => ed.messages[ed.messages.length - 1]?.text ?? '';
const healthy = (): void => {
    const a = ed.solve.analysis;
    expect(a?.ok).toBe(true);
    expect([...a?.redundant ?? []]).toEqual([]);
    expect(cons().filter((c) => c.disabled)).toEqual([]);
};

describe('the axes and the origin as picks', () => {
    it('Smart dimension measures from an axis and from the origin', () => {
        const l = line(30, 20, 60, 20);
        ed.runCommand('d');
        click(45, 20); // The line
        click(80, 0); // The X axis
        click(70, 10); // The place
        const [c] = cons('lldist') as (DimConstraint & { l1: Id; l2: Id })[];
        expect(c).toMatchObject({ l1: AXIS_X, l2: l, expr: '20' });
        ed.editingDim = null;
        click(30, 20); // Its start point
        click(0, 60); // The Y axis
        click(15, 30);
        expect(cons('pldist')[0]).toMatchObject({ l: AXIS_Y, expr: '30' });
        ed.editingDim = null;
        click(60, 20);
        click(0, 0); // The origin
        click(30, 15);
        expect(cons('dist')[0]).toMatchObject({ b: ORIGIN_PT });
    });

    it('Coincident with the origin puts the point there and keeps it', () => {
        const l = line(10, 10, 60, 20), p = (ed.drawing.entity(l) as LineEnt).p1;
        ed.runCommand('kc');
        click(10, 10);
        click(0, 0);
        near(pt(p), { x: 0, y: 0 });
        expect(cons('fix')).toHaveLength(1);
    });

    it('a point already on the origin can still be tied to it (the object is picked first, then the origin)', () => {
        line(0, 0, 60, 20);
        ed.runCommand('kc');
        click(0, 0);
        click(0, 0);
        expect(cons('fix')).toHaveLength(1);
    });

    it('cannot be used where nothing could hold: an axis made equal, two axes parallel', () => {
        const d = ed.drawing, l = line(10, 10, 60, 20);
        expect(() => d.transact('x', (tx) => tx.addConstraint({ type: 'eq', e1: l, e2: AXIS_X }))).toThrow('axes');
        expect(() => d.transact('x', (tx) => tx.addConstraint({ type: 'perp', l1: AXIS_Y, l2: AXIS_X }))).toThrow('axes');
        expect(() => d.transact('x', (tx) => tx.addConstraint({ type: 'fix', p: ORIGIN_PT }))).toThrow('axes');
    });

    it('are no objects: not selected by Select all, a click or a box; switched off they cannot be picked', () => {
        line(30, 20, 60, 20);
        ed.runCommand('ta');
        expect(ed.selection.size).toBe(1);
        ed.selection.clear();
        click(-50, 0);
        expect(ed.selection.size).toBe(0);
        ed.drawing.transact('s', (tx) => { tx.setSettings({ axes: false }); });
        ed.runCommand('d');
        click(-50, 0);
        expect((ed.tool as PickTool).picked).toEqual([]);
    });

    it('the origin is a snap point while they are on', () => {
        ed.setSnapMode('auto');
        ed.runCommand('li');
        const s = ed.view.toScreen({ x: 1.5, y: 1 });
        ed.pointerMove(s.x, s.y, NO);
        expect(ed.snapped).toMatchObject({ p: { x: 0, y: 0 }, type: 'origin' });
        ed.drawing.transact('s', (tx) => { tx.setSettings({ axes: false }); });
        ed.pointerMove(s.x, s.y, NO);
        expect(ed.snapped?.type).not.toBe('origin');
    });

    it('the drawing preferences switch them, the application preferences set new drawings', () => {
        expect(defaultPrefs().axes).toBe(true);
        const f = prefsForm(ed);
        expect(f.axes).toBe(true);
        expect(applyPrefsForm(ed, { ...f, axes: false })).toBeNull();
        expect(ed.axesOn).toBe(false);
        ed.runCommand('oo');
        expect(ed.axesOn).toBe(true);
    });
});

describe('dimension tools stay on', () => {
    for (const [code, picks] of [['d', [[10, 25]]], ['da', [[10, 25]]], ['dh', [[10, 25]]], ['dr', [[40, 0]]], ['dd', [[40, 0]]],
        ['dx', [[10, 25]]], ['dq', [[40, 0]]]] as [string, [number, number][]][]) {
        it(code + ': ready for the next pick after a value, Esc ends it', () => {
            line(-20, 25, 40, 25);
            circle(0, 0, 40);
            ed.runCommand(code);
            for (const [x, y] of picks) click(x, y);
            if (code === 'd') ed.enter();
            expect(ed.editingDim, lastMessage()).not.toBeNull();
            expect(ed.setDimExpr(ed.editingDim ?? 0, code === 'dx' ? '5' : '50')).toBe(true);
            ed.editingDim = null;
            expect(ed.tool).toBeInstanceOf(PickTool);
            expect((ed.tool as PickTool).picked).toEqual([]);
            ed.escape();
            expect(ed.tool).toBeNull();
        });
    }
});

// What drawDimGeometry draws: straight strokes (dashed or not), arcs, arrow tips.
interface Drawn { lines: { a: Pt; b: Pt; dashed: boolean }[]; arcs: { c: Pt; r: number; from: number; to: number }[]; tips: Pt[] }
function drawn(c: Constraint | undefined): Drawn {
    const out: Drawn = { lines: [], arcs: [], tips: [] };
    let path: Pt[] = [], dash = false, filled: Pt | null = null;
    const pen: DimPen = {
        beginPath: () => { path = []; filled = null; }, moveTo: (x, y) => { path.push({ x, y }); filled ??= { x, y }; },
        lineTo: (x, y) => { path.push({ x, y }); }, closePath: () => undefined,
        arc: (x, y, r, a0, a1) => { out.arcs.push({ c: { x, y }, r, from: -a1 * 180 / Math.PI, to: -a0 * 180 / Math.PI }); },
        stroke: () => { if (path[0] && path[1]) out.lines.push({ a: path[0], b: path[1], dashed: dash }); },
        fill: () => { if (filled && path.length === 3) out.tips.push(filled); }, setLineDash: (x) => { dash = x.length > 0; },
    };
    // World coordinates with Y down, as the screen.
    const flip = (p: Pt): Pt => ({ x: p.x, y: -p.y });
    drawDimGeometry(pen, ed.drawing, { toScreen: flip }, c as DimConstraint);
    return { lines: out.lines.map((l) => ({ a: flip(l.a), b: flip(l.b), dashed: l.dashed })), arcs: out.arcs.map((a) => ({ ...a, c: flip(a.c) })),
        tips: out.tips.map(flip) };
}
const dim = (c: object): Constraint => {
    const id = ed.drawing.transact('d', (tx) => tx.addConstraint({ expr: '1', driving: false, label: [0, 0], ...c } as never));
    return ed.drawing.constraint(id) as Constraint;
};

describe('distance dimensions follow their label along the object', () => {
    it('parallel lines: the arrows move with the label, a dashed line goes to the line that ends before', () => {
        const a = line(0, 0, 100, 0), b = line(20, 50, 60, 50);
        // Anchor: halfway below the start of the second line (20, 25); label 70 to the right.
        const g = drawn(dim({ type: 'lldist', l1: a, l2: b, label: [70, 0] }));
        expect(g.tips.map((t) => [t.x, Math.round(t.y)]).sort()).toEqual([[90, 0], [90, 50]]);
        expect(g.lines.filter((l) => l.dashed)).toEqual([{ a: { x: 60, y: 50 }, b: { x: 90, y: 50 }, dashed: true }]);
        // On both lines: no dashed line.
        const on = drawn(dim({ type: 'lldist', l1: a, l2: b, label: [10, 3] }));
        expect(on.lines.filter((l) => l.dashed)).toEqual([]);
        expect(on.tips[0]?.x).toBeCloseTo(30, 9);
    });

    it('point and line: a dashed line from the point to the arrow', () => {
        const a = line(0, 0, 100, 0), b = line(20, 40, 25, 90);
        const g = drawn(dim({ type: 'pldist', p: (ed.drawing.entity(b) as LineEnt).p1, l: a, label: [30, 0] }));
        expect(g.lines.filter((l) => l.dashed)).toEqual([{ a: { x: 20, y: 40 }, b: { x: 50, y: 40 }, dashed: true }]);
    });

    it('an axis is infinite: never a dashed line to it', () => {
        const b = line(200, 50, 300, 50);
        const g = drawn(dim({ type: 'lldist', l1: AXIS_X, l2: b, label: [30, 0] }));
        expect(g.lines.filter((l) => l.dashed)).toEqual([]);
        expect(g.tips.map((t) => t.x)).toEqual([230, 230]);
    });

    it('dragging the label in the program moves it along', () => {
        const a = line(-50, 0, 50, 0), b = line(-50, 40, 50, 40);
        const c = dim({ type: 'lldist', l1: a, l2: b, label: [10, 0] });
        const s = ed.view.toScreen({ x: -40, y: 20 }), e = ed.view.toScreen({ x: 25, y: 20 });
        ed.pointerMove(s.x, s.y, NO);
        ed.pointerDown(s.x, s.y, 0, NO);
        ed.pointerMove(s.x + 20, s.y, NO);
        ed.pointerMove(e.x, e.y, NO);
        ed.pointerUp(e.x, e.y, 0, NO);
        expect(drawn(ed.drawing.constraint(c.id)).tips.map((t) => t.x)).toEqual([25, 25].map((x) => expect.closeTo(x, 6) as number));
    });
});

describe('angle between two lines', () => {
    it('an arc with arrows through the label and dashed lines where the lines do not reach', () => {
        const a = line(0, 0, 100, 0), b = line(10, 10, 30, 30);
        const r = 60, m = 22.5 * Math.PI / 180;
        const g = drawn(dim({ type: 'ang', l1: a, l2: b, sgn: 1, label: [r * Math.cos(m), r * Math.sin(m)] }));
        expect(g.arcs).toHaveLength(1);
        expect(g.arcs[0]?.r).toBeCloseTo(r, 6);
        expect(g.arcs[0]?.from).toBeCloseTo(0, 6);
        expect(g.arcs[0]?.to).toBeCloseTo(45, 6);
        expect(g.tips).toHaveLength(2);
        near(g.tips[0] ?? { x: 0, y: 0 }, { x: 60, y: 0 });
        near(g.tips[1] ?? { x: 0, y: 0 }, { x: r * Math.SQRT1_2, y: r * Math.SQRT1_2 });
        const dashes = g.lines.filter((l) => l.dashed);
        expect(dashes).toHaveLength(1); // Only the short line
        near(dashes[0]?.a ?? { x: 0, y: 0 }, { x: 30, y: 30 });
    });

    it('a new one has its label in the middle of the angle, also between polyline segments', () => {
        const p = poly([{ x: 50, y: 10 }, { x: -20, y: 10 }, { x: -20, y: 60 }]), e = ed.drawing.entity(p) as PolylineEnt;
        ed.runCommand('dn');
        click(20, 10);
        click(-20, 40);
        const c = cons('ang')[0] as DimConstraint;
        expect(c).toMatchObject({ l1: e.segs[0]?.id, l2: e.segs[1]?.id });
        expect(Math.abs(Number(c.expr))).toBeCloseTo(90, 6);
        const g = drawn(c);
        const want = (g.arcs[0]?.to ?? 0) - (g.arcs[0]?.from ?? 0);
        expect(want).toBeCloseTo(90, 5); // The label is inside: the arc shows just the angle
    });

    it('the opposite angle is shown when the label is there', () => {
        const a = line(0, 0, 100, 0), b = line(0, 0, 50, 50);
        const g = drawn(dim({ type: 'ang', l1: a, l2: b, sgn: 1, label: [-40, -15] }));
        expect(((g.arcs[0]?.from ?? 0) + 360) % 360).toBeCloseTo(180, 5);
        expect(((g.arcs[0]?.to ?? 0) + 360) % 360).toBeCloseTo(225, 5);
    });
});

describe('Symmetric', () => {
    const ks = (...at: [number, number][]): void => {
        ed.runCommand('ks');
        for (const [x, y] of at) click(x, y);
        expect(ed.messages.filter((m) => m.level === 'error').map((m) => m.text)).toEqual([]);
        ed.escape();
        healthy();
    };
    it('asks for the axis first, then the object that stays, then the mirrored one (points)', () => {
        const a = line(20, 30, 60, 50), b = line(-25, 33, -70, 35);
        ks([0, 70], [20, 30], [-25, 33]);
        const la = ed.drawing.entity(a) as LineEnt, lb = ed.drawing.entity(b) as LineEnt;
        near(pt(la.p1), { x: 20, y: 30 });
        near(pt(lb.p1), { x: -20, y: 30 });
        near(pt(lb.p2), { x: -70, y: 35 });
    });

    it('lines: the second takes the place and length of the first; either can be moved later', () => {
        const a = line(20, 30, 60, 50), b = line(-25, 33, -70, 35);
        ks([0, 70], [40, 40], [-47.5, 34]);
        const la = ed.drawing.entity(a) as LineEnt, lb = ed.drawing.entity(b) as LineEnt;
        near(pt(la.p2), { x: 60, y: 50 });
        near(pt(lb.p1), mirY(pt(la.p1)));
        near(pt(lb.p2), mirY(pt(la.p2)));
        move(lb.p2, -80, 10);
        near(pt(lb.p2), mirY(pt(la.p2)));
        move(la.p1, 15, 60);
        near(pt(lb.p1), mirY(pt(la.p1)));
    });

    it('a line as the axis, circles with their size', () => {
        line(0, -50, 0, -20);
        const a = circle(30, 20, 10), b = circle(-40, 25, 4);
        ks([0, -35], [40, 20], [-36, 25]);
        const ca = ed.drawing.entity(a) as CircleEnt, cb = ed.drawing.entity(b) as CircleEnt;
        expect(ca.r).toBeCloseTo(10, 6);
        expect(cb.r).toBeCloseTo(10, 6);
        near(pt(cb.c), mirY(pt(ca.c)));
    });

    it('arcs, also a half circle, stay mirrored without extra constraints', () => {
        for (const [a0, a1] of [[-60, 40], [-90, 90]] as const) {
            ed.setDrawing(new Editor().drawing, 'x.p2d');
            ed.view.scale = 4;
            ed.view.cx = ed.view.cy = 0;
            const a = arc(30, 20, 15, a0, a1), b = arc(-40, 22, 9, 100, 250);
            ks([0, 70], [45, 20], [-49, 22]);
            const ea = ed.drawing.entity(a) as ArcEnt, eb = ed.drawing.entity(b) as ArcEnt;
            const same = (): void => {
                near(pt(eb.c), mirY(pt(ea.c)));
                near(pt(eb.s), mirY(pt(ea.e)));
                near(pt(eb.e), mirY(pt(ea.s)));
            };
            same();
            move(ea.c, 33, 26);
            same();
        }
    });

    it('ellipses and elliptic arcs', () => {
        const d = ed.drawing;
        const [a, b] = d.transact('e', (tx) => [
            tx.addEntity({ type: 'ellipse', c: tx.addPoint(40, 20), m: tx.addPoint(60, 26), ratio: 0.5, ...A() }),
            tx.addEntity({ type: 'ellipse', c: tx.addPoint(-40, 24), m: tx.addPoint(-58, 24), ratio: 0.8, ...A() })]);
        ks([0, 70], [60, 26], [-58, 24]);
        // The click on the axis end picks a point: the ends are mirrored only. Now the whole objects.
        const ea = d.entity(a) as EllipseEnt, eb = d.entity(b) as EllipseEnt;
        near(pt(eb.m), mirY(pt(ea.m)));
        d.transact('clear', (tx) => { for (const c of cons()) tx.removeConstraint(c.id); });
        d.transact('s', (tx) => { tx.movePoint(eb.m, -58, 24); });
        ed.runCommand('tn');
        const curve = (e: EllipseEnt): [number, number] => {
            const c = pt(e.c), m = pt(e.m), r = (d.entity(e.id) as EllipseEnt).ratio;
            return [c.x - (m.y - c.y) * r, c.y + (m.x - c.x) * r];
        };
        ks([0, 70], curve(ea), curve(eb));
        near(pt(eb.c), mirY(pt(ea.c)));
        near(pt(eb.m), mirY(pt(ea.m)));
        expect((d.entity(eb.id) as EllipseEnt).ratio).toBeCloseTo((d.entity(ea.id) as EllipseEnt).ratio, 6);

        const ell = (x: number, sx: number, t0: number, t1: number): Id => d.transact('ea', (tx) => {
            const q = (t: number): Id => tx.addPoint(x + sx * 20 * Math.cos(t), -40 + 8 * Math.sin(t));
            return tx.addEntity({ type: 'ellipseArc', c: tx.addPoint(x, -40), m: tx.addPoint(x + sx * 20, -40), ratio: 0.4, s: q(t0), e: q(t1), ...A() });
        });
        const u = ell(50, 1, 0.3, 2.2), w = ell(-60, 1, 0.5, 1.9);
        d.transact('clear', (tx) => { for (const c of cons()) tx.removeConstraint(c.id); });
        ks([0, 70], [50 + 20 * Math.cos(1.2), -40 + 8 * Math.sin(1.2)], [-60 + 20 * Math.cos(1.2), -40 + 8 * Math.sin(1.2)]);
        const eu = d.entity(u) as EllipseArcEnt, ew = d.entity(w) as EllipseArcEnt;
        near(pt(ew.s), mirY(pt(eu.e)));
        near(pt(ew.e), mirY(pt(eu.s)));
        near(pt(ew.m), mirY(pt(eu.m)));
    });

    it('polylines with lines and an arc, splines', () => {
        const d = ed.drawing;
        const a = poly([{ x: 20, y: 0.5 }, { x: 60, y: 0.5 }, { x: 60, y: 30 }], false, { 1: { c: { x: 60, y: 15.25 }, ccw: true } });
        const b = poly([{ x: -22, y: 5 }, { x: -50, y: 5 }, { x: -52, y: 35 }], false, { 1: { c: { x: -51, y: 20 }, ccw: true } });
        ks([0, 70], [40, 0.5], [-35, 5]);
        const pa = d.entity(a) as PolylineEnt, pb = d.entity(b) as PolylineEnt;
        pa.v.forEach((v, i) => { near(pt(pb.v[i] ?? 0), mirY(pt(v))); });
        expect(pb.segs[1]).toMatchObject({ k: 'arc', ccw: false }); // Mirrored: turns the other way
        const sp = (x: number, k: number): Id => d.transact('s', (tx) => tx.addEntity({ type: 'spline', degree: 3, fit: null,
            poles: [[0, 50], [10, 70], [30, 45], [40, 60]].map(([px = 0, py = 0]) => tx.addPoint(x + k * px, py)), knots: [0, 0, 0, 0, 1, 1, 1, 1],
            weights: [1, 1, 1, 1], ...A() }));
        const s = sp(15, 1), t = sp(-70, 0.9), es = d.entity(s) as SplineEnt, et = d.entity(t) as SplineEnt;
        ed.runCommand('ks');
        for (const [x, y] of [[0, 75], [15 + 20.125, 57.5], [-70 + 0.9 * 20.125, 57.5]] as const) click(x, y);
        ed.escape();
        healthy();
        const want = es.poles.map((p) => mirY(pt(p)));
        const got = et.poles.map(pt);
        const order = Math.hypot((got[0]?.x ?? 0) - (want[0]?.x ?? 0), (got[0]?.y ?? 0) - (want[0]?.y ?? 0)) < 1 ? got : [...got].reverse();
        order.forEach((p, i) => { near(p, want[i] ?? { x: 0, y: 0 }); });
    });

    it('objects that meet on the axis share that point', () => {
        const a = line(0.5, 40, 50, 10), b = line(0.5, 40, -45, 12, (ed.drawing.entity(a) as LineEnt).p1);
        ks([0, 70], [25, 25.3], [-22, 26.2]);
        const la = ed.drawing.entity(a) as LineEnt, lb = ed.drawing.entity(b) as LineEnt;
        expect(lb.p1).toBe(la.p1);
        expect(pt(la.p1).x).toBeCloseTo(0, 6);
        near(pt(lb.p2), mirY(pt(la.p2)));
    });

    it('refuses different types and segment counts with the reason', () => {
        poly([{ x: 20, y: 0.5 }, { x: 60, y: 0.5 }, { x: 60, y: 30 }]);
        poly([{ x: -20, y: 10 }, { x: -60, y: 10 }, { x: -60, y: 30 }, { x: -20, y: 30 }]);
        ed.runCommand('ks');
        click(0, 70);
        click(40, 0.5);
        click(-40, 10);
        expect(ed.messages.some((m) => m.text.includes('same number of segments'))).toBe(true);
        expect(cons()).toEqual([]);
    });
});

describe('Tangent', () => {
    it('makes the smooth joint when the curves share an end, else the tangent constraint', () => {
        const a = line(-60, 0.5, 0, 0.5), c = (ed.drawing.entity(a) as LineEnt).p2;
        ed.drawing.transact('a', (tx) => tx.addEntity({ type: 'arc', c: tx.addPoint(3, 25), s: c, e: tx.addPoint(27, 18), ...A() }));
        circle(-30, -30, 20);
        ed.runCommand('kt');
        click(-30, 0.5);
        const e = [...ed.drawing.entities()].find((x) => x.type === 'arc') as ArcEnt, cc = pt(e.c), s = pt(e.s), r = Math.hypot(s.x - cc.x, s.y - cc.y);
        click(...at(cc.x, cc.y, r, -50));
        expect(cons().map((x) => x.type)).toEqual(['smooth']);
        ed.escape();
        ed.runCommand('kt');
        const l0 = ed.drawing.entity(a) as LineEnt, m0 = pt(l0.p1), m1 = pt(l0.p2); // Turned a little by the joint
        click((m0.x + m1.x * 2) / 3, (m0.y + m1.y * 2) / 3);
        click(-30, -50);
        expect(cons().map((x) => x.type)).toEqual(['smooth', 'tan']);
        const l = ed.drawing.entity(a) as LineEnt, p = pt(l.p1), q = pt(l.p2), k = pt([...ed.drawing.entities()].flatMap((x) => (x.type === 'circle' ? [x.c] : []))[0] ?? 0);
        const dd = Math.abs((q.x - p.x) * (k.y - p.y) - (q.y - p.y) * (k.x - p.x)) / Math.hypot(q.x - p.x, q.y - p.y);
        const R = [...ed.drawing.entities()].flatMap((x) => (x.type === 'circle' ? [x.r] : []))[0] ?? 0;
        expect(dd).toBeCloseTo(R, 5);
    });

    it('a spline without a shared end is refused with the reason; a spline on a line end goes on smoothly', () => {
        const l = line(-60, 0.5, 0, 0.5), end = (ed.drawing.entity(l) as LineEnt).p2;
        const sp = (start: Id | null, y: number): Id => ed.drawing.transact('s', (tx) => tx.addEntity({ type: 'spline', degree: 3, fit: null,
            poles: [start ?? tx.addPoint(0, y), tx.addPoint(15, y + 20), tx.addPoint(30, y - 5), tx.addPoint(50, y + 10)],
            knots: [0, 0, 0, 0, 1, 1, 1, 1], weights: [1, 1, 1, 1], ...A() }));
        sp(null, 60);
        ed.runCommand('kt');
        click(-30, 0.5);
        click(0, 60);
        expect(lastMessage()).toContain('shares its end point');
        ed.escape();
        ed.escape();
        const s = ed.drawing.entity(sp(end, 0.5)) as SplineEnt;
        ed.selection = new Set([l, s.id]);
        ed.runCommand('kt');
        expect(cons().map((x) => x.type)).toEqual(['smooth']);
        const p = pt((ed.drawing.entity(l) as LineEnt).p1), q = pt(end), r = pt(s.poles[1] ?? 0);
        expect(Math.atan2(r.y - q.y, r.x - q.x)).toBeCloseTo(Math.atan2(q.y - p.y, q.x - p.x), 6);
    });

    it('one mark for both', () => {
        expect(ed.commands.get('kg')).toBeDefined(); // Kept, but in no menu
    });
});
