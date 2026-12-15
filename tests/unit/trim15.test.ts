// Phase 15 trim, extend and intersect (Alibre style): the piece under the cursor goes, the
// end nearer the cursor extends to the next entity, two entities end at their meeting.

import { beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { Editor, type Mods } from '../../src/app/editor';
import { KEY_TREE } from '../../src/app/keytree';
import { P } from '../../src/core/entities';
import { dist } from '../../src/core/geom';
import { MENUS } from '../../src/ui/menus';
import type { Id, Pt } from '../../src/core/types';
import { addArc, addCircle, addLine } from '../../src/tools/create';
import { loadPlaneGcs } from '../../src/solver/planegcs';
import { Solver } from '../../src/solver/system';

const NO: Mods = { shift: false, ctrl: false, alt: false };
let solver: Solver;
beforeAll(async () => { solver = new Solver(await loadPlaneGcs()); });
let ed: Editor;
beforeEach(() => {
    ed = new Editor();
    ed.setSolver(solver);
    ed.view.setSize(1200, 900);
    ed.view.scale = 4;
    ed.view.cx = 50;
    ed.view.cy = 20;
    ed.setSnapMode('free');
});
const move = (x: number, y: number): void => { const s = ed.view.toScreen({ x, y }); ed.pointerMove(s.x, s.y, NO); };
function click(x: number, y: number): void {
    const s = ed.view.toScreen({ x, y });
    move(x, y);
    ed.pointerDown(s.x, s.y, 0, NO);
    ed.pointerUp(s.x, s.y, 0, NO);
}
const line = (x1: number, y1: number, x2: number, y2: number): Id => ed.drawing.transact('l', (tx) => addLine(tx, { x: x1, y: y1 }, { x: x2, y: y2 }));
function ends(id: Id): [Pt, Pt] {
    const d = ed.drawing, e = d.entity(id);
    if (e?.type === 'line') return [P(d, e.p1), P(d, e.p2)];
    if (e?.type === 'arc') return [P(d, e.s), P(d, e.e)];
    if (e?.type === 'polyline') return [P(d, e.v[0] ?? 0), P(d, e.v.at(-1) ?? 0)];
    throw new Error('no ends: ' + String(e?.type));
}
const near = (p: Pt | undefined, x: number, y: number): void => { expect(dist(p ?? { x: 1e9, y: 0 }, { x, y })).toBeLessThan(1e-6); };
const count = (): number => [...ed.drawing.entities()].length;
const ons = (): number => ed.drawing.constraints().filter((c) => c.type === 'on').length;
const errors = (): string[] => ed.messages.filter((m) => m.level === 'error').map((m) => m.text);

describe('trim', () => {
    it('marks the piece under the cursor between its crossings; a click deletes it', () => {
        const l = line(0, 0, 100, 0);
        line(30, -10, 30, 10);
        line(60, -10, 60, 10);
        ed.runCommand('rm');
        move(45, 0);
        expect(ed.tool?.marked()).toEqual([{ k: 'seg', a: { x: 30, y: 0 }, b: { x: 60, y: 0 } }]);
        move(80, 0);
        expect(ed.tool?.marked()).toEqual([{ k: 'seg', a: { x: 60, y: 0 }, b: { x: 100, y: 0 } }]);
        move(45, 30);
        expect(ed.tool?.marked()).toEqual([]);
        click(45, 0);
        expect(count()).toBe(4);
        near(ends(l)[1], 30, 0);
        expect(ons()).toBe(2); // The new ends stay on the lines that cut
        click(10, 0); // No crossing left of 30 except the new end: the whole piece goes
        expect(ed.drawing.entity(l)).toBeUndefined();
        expect(errors()).toEqual([]);
        ed.drawing.undo();
        ed.drawing.undo();
        expect(count()).toBe(3);
        near(ends(l)[1], 100, 0);
    });

    it('circles, arcs and closed polylines: the piece between two crossings', () => {
        const ci = ed.drawing.transact('c', (tx) => addCircle(tx, { x: 50, y: 50 }, 10));
        line(50, 30, 50, 70);
        ed.runCommand('rm');
        move(60, 50);
        expect(ed.tool?.marked()[0]).toMatchObject({ k: 'arc', r: 10, sweep: Math.PI });
        click(60, 50);
        near(ends(ci)[0], 50, 60);
        near(ends(ci)[1], 50, 40);
        ed.escape();
        ed.drawing.transact('p', (tx) => tx.addEntity({ type: 'polyline', closed: true, v: [tx.addPoint(0, 0), tx.addPoint(40, 0),
            tx.addPoint(40, 20), tx.addPoint(0, 20)], segs: [{ k: 'line' }, { k: 'line' }, { k: 'line' }, { k: 'line' }] }));
        line(20, -5, 20, 25);
        ed.runCommand('rm');
        move(0, 10); // The piece goes through the start vertex
        const len = (ed.tool?.marked() ?? []).reduce((a, g) => a + (g.k === 'seg' ? dist(g.a, g.b) : 0), 0);
        expect(len).toBeCloseTo(60, 9);
        click(0, 10);
        const left = [...ed.drawing.entities()].find((e) => e.type === 'polyline');
        const xs = left?.type === 'polyline' ? left.v.map((v) => P(ed.drawing, v).x) : [];
        expect(Math.min(...xs)).toBeCloseTo(20, 6);
        expect(errors()).toEqual([]);
    });
});

describe('extend', () => {
    it('the end nearer the cursor goes to the next entity, dashed first; it switches at the midpoint', () => {
        const l = line(20, 0, 40, 0);
        line(0, -10, 0, 10);
        line(60, -10, 60, 10);
        line(80, -10, 80, 10);
        ed.runCommand('ex');
        move(35, 0);
        expect(ed.tool?.dashed()).toEqual([{ k: 'seg', a: { x: 40, y: 0 }, b: { x: 60, y: 0 } }]);
        move(25, 0);
        expect(ed.tool?.dashed()).toEqual([{ k: 'seg', a: { x: 20, y: 0 }, b: { x: 0, y: 0 } }]);
        click(35, 0);
        near(ends(l)[1], 60, 0);
        near(ends(l)[0], 20, 0);
        expect(ons()).toBe(1);
        click(55, 0); // Once more: on to the one behind
        near(ends(l)[1], 80, 0);
        click(75, 0);
        expect(errors().at(-1)).toMatch(/Nothing ahead/);
    });

    it('arcs go around their circle, polylines along their end segment', () => {
        const a = ed.drawing.transact('a', (tx) => addArc(tx, { x: 50, y: 20 }, 10, 0, Math.PI / 2));
        line(30, 20, 45, 20);
        ed.runCommand('ex');
        const at = (deg: number): [number, number] => [50 + 10 * Math.cos(deg * Math.PI / 180), 20 + 10 * Math.sin(deg * Math.PI / 180)];
        move(...at(80));
        expect(ed.tool?.dashed()[0]).toMatchObject({ k: 'arc', r: 10 });
        const s = ed.tool?.dashed()[0];
        expect(s?.k === 'arc' ? [s.a0, s.sweep] : []).toEqual([expect.closeTo(Math.PI / 2, 9), expect.closeTo(Math.PI / 2, 9)]);
        click(...at(80));
        near(ends(a)[1], 40, 20);
        click(...at(10)); // The other end could only close the circle: refused
        expect(errors().at(-1)).toMatch(/Nothing ahead/);
        line(50, 0, 50, 12);
        click(...at(10)); // Clockwise to the new line
        near(ends(a)[0], 50, 10);
        const pl = ed.drawing.transact('p', (tx) => tx.addEntity({ type: 'polyline', closed: false,
            v: [tx.addPoint(0, -20), tx.addPoint(20, -20), tx.addPoint(30, -10)], segs: [{ k: 'line' }, { k: 'line' }] }));
        line(35, -30, 35, 0);
        click(28, -12);
        near(ends(pl)[1], 35, -5);
    });

    it('a driving length of the line becomes a measured one instead of pulling the other end', () => {
        const l = line(20, 0, 40, 0);
        line(60, -10, 60, 10);
        const e = ed.drawing.entity(l);
        const c = ed.drawing.transact('d', (tx) => tx.addConstraint({ type: 'dist', a: e?.type === 'line' ? e.p1 : 0, b: e?.type === 'line' ? e.p2 : 0,
            expr: '20', driving: true, label: [0, 5] }));
        ed.runCommand('ex');
        click(35, 0);
        near(ends(l)[0], 20, 0);
        near(ends(l)[1], 60, 0);
        expect(ed.drawing.constraint(c)).toMatchObject({ driving: false });
    });
});

describe('intersect', () => {
    it('extends or trims both to where they meet, with one shared point; dashed while picking', () => {
        const a = line(0, 0, 40, 0), b = line(60, 10, 60, 50);
        ed.runCommand('ix');
        click(20, 0);
        move(60, 30);
        expect(ed.tool?.dashed()).toEqual([{ k: 'seg', a: { x: 40, y: 0 }, b: { x: 60, y: 0 } }, { k: 'seg', a: { x: 60, y: 10 }, b: { x: 60, y: 0 } }]);
        click(60, 30);
        near(ends(a)[1], 60, 0);
        near(ends(b)[0], 60, 0);
        const ea = ed.drawing.entity(a), eb = ed.drawing.entity(b);
        expect(ea?.type === 'line' && eb?.type === 'line' && ea.p2 === eb.p1).toBe(true);
        // Crossing lines are trimmed: the clicked parts stay.
        const c = line(0, 50, 40, 50), f = line(20, 40, 20, 70);
        click(5, 50);
        click(20, 65);
        near(ends(c)[1], 20, 50);
        near(ends(f)[0], 20, 50);
    });
});

describe('menus', () => {
    it('three tools; the others are out of the menus, the key tree and the palette but still run by code', () => {
        const codes = new Set<string>();
        const walk = (n: unknown): void => {
            if (Array.isArray(n)) n.forEach(walk);
            else if (n !== null && typeof n === 'object') {
                const o = n as { cmd?: string };
                if (o.cmd) codes.add(o.cmd);
                Object.values(n).forEach(walk);
            }
        };
        walk(MENUS);
        walk(KEY_TREE);
        for (const c of ['rm', 'ex', 'ix']) expect(codes.has(c), c).toBe(true);
        for (const c of ['tm', 'le', 'ax', 'ms', 'd2', 'oh']) expect(codes.has(c), c).toBe(false);
        ed.runCommand('tm');
        expect(ed.tool?.id).toBe('tm');
    });
});
