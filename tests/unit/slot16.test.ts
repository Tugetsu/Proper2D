// Phase 16: slot tools. A slot is a closed polyline with tangent joints and equal ends; only
// its place and size are free, and typed values stay as dimensions.

import { beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { Editor, type Mods } from '../../src/app/editor';
import { addSlot, slotError, type SlotPath } from '../../src/core/slot';
import { P } from '../../src/core/entities';
import { angleTo, dist } from '../../src/core/geom';
import type { PolylineEnt, Pt } from '../../src/core/types';
import { loadPlaneGcs } from '../../src/solver/planegcs';
import { Solver } from '../../src/solver/system';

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
function move(x: number, y: number): void {
    const s = ed.view.toScreen({ x, y });
    ed.pointerMove(s.x, s.y, NO);
}
function click(x: number, y: number): void {
    const s = ed.view.toScreen({ x, y });
    ed.pointerMove(s.x, s.y, NO);
    ed.pointerDown(s.x, s.y, 0, NO);
    ed.pointerUp(s.x, s.y, 0, NO);
}
const slots = (): PolylineEnt[] => [...ed.drawing.entities()].filter((e) => e.type === 'polyline' && e.closed) as PolylineEnt[];
const errors = (): string[] => ed.messages.filter((m) => m.level === 'error').map((m) => m.text);
const state = (): { dof: number; red: number; conf: number } => {
    const a = ed.solve.analysis;
    return { dof: a?.dof ?? -1, red: a?.redundant.size ?? -1, conf: a?.conflicting.size ?? -1 };
};
// Centers and radii of the two ends, and whether every joint is smooth.
function shape(e: PolylineEnt): { b: Pt; a: Pt; rb: number; ra: number; smooth: boolean } {
    const v = e.v.map((p) => P(ed.drawing, p)), at = (i: number): Pt => v[i] ?? { x: 0, y: 0 };
    const c = e.segs.map((g) => (g.k === 'arc' ? { c: P(ed.drawing, g.c), ccw: g.ccw } : null));
    // Direction of segment i at its vertex p.
    const dir = (i: number, p: Pt): number => {
        const g = c[i];
        return g ? angleTo(g.c, p) + (g.ccw ? Math.PI / 2 : -Math.PI / 2) : angleTo(at(i), at((i + 1) % 4));
    };
    const smooth = v.every((p, i) => Math.cos(dir(i, p) - dir((i + 3) % 4, p)) > 1 - 1e-9);
    const b = c[1]?.c ?? { x: 0, y: 0 }, a = c[3]?.c ?? { x: 0, y: 0 };
    return { a, b, rb: dist(b, at(1)), ra: dist(a, at(0)), smooth };
}
const dims = (): string[] => ed.drawing.constraints().flatMap((c) => ('expr' in c ? [c.type + ' ' + c.expr] : [])).sort();

describe('slot geometry', () => {
    const make = (path: SlotPath, r: number): void => { ed.drawing.transact('s', (tx) => { addSlot(tx, path, r); }); };
    it('a straight slot has 5 degrees of freedom: place, direction, length, width', () => {
        make({ k: 'line', a: { x: 0, y: 0 }, b: { x: 30, y: 10 } }, 4);
        expect(state()).toEqual({ dof: 5, red: 0, conf: 0 });
        expect(shape(slots()[0] as PolylineEnt)).toMatchObject({ a: { x: 0, y: 0 }, b: { x: 30, y: 10 }, smooth: true });
    });
    it('a circular slot has 6: center, radius, both ends, width', () => {
        make({ k: 'arc', c: { x: 5, y: 5 }, r: 20, a0: 0.3, sweep: 2 }, 4);
        expect(state()).toEqual({ dof: 6, red: 0, conf: 0 });
        expect(shape(slots()[0] as PolylineEnt).smooth).toBe(true);
        make({ k: 'arc', c: { x: 105, y: 5 }, r: 20, a0: 0.3, sweep: 4.5 }, 4); // Over half a turn
        expect(state()).toEqual({ dof: 12, red: 0, conf: 0 });
        expect(shape(slots()[1] as PolylineEnt).smooth).toBe(true);
    });
    it('refuses a slot without width, wider than its arc, or with ends that meet', () => {
        const arc = (sweep: number): SlotPath => ({ k: 'arc', c: { x: 0, y: 0 }, r: 10, a0: 0, sweep });
        expect(slotError(arc(1), 0)).toMatch(/no width/);
        expect(slotError(arc(1), 10)).toMatch(/wider/);
        expect(slotError(arc(6), 3)).toMatch(/overlap/);
        expect(slotError(arc(4), 3)).toBeNull();
        expect(slotError({ k: 'line', a: { x: 1, y: 1 }, b: { x: 1, y: 1 } }, 3)).toMatch(/no length/);
    });
});

describe('slot tools', () => {
    it.each([['sl1', 'line'], ['sl2', 'arc'], ['sl3', 'arc']])('%s: a construction %s between the centers of the ends (Phase 19)', (cmd, k) => {
        ed.runCommand(cmd);
        for (const [x, y] of cmd === 'sl1' ? [[0, 0], [40, 10]] : cmd === 'sl2' ? [[0, 0], [30, 0], [0, 30]] : [[30, 0], [21, 21], [0, 30]]) click(x ?? 0, y ?? 0);
        click(25, 25);
        const mid = [...ed.drawing.entities()].find((e) => e.type === 'polyline' && !e.closed) as PolylineEnt;
        const s = slots()[0] as PolylineEnt;
        expect([mid.construction, mid.segs[0]?.k]).toEqual([true, k]);
        expect(new Set(mid.v)).toEqual(new Set(s.segs.flatMap((g, i) => (g.k === 'arc' && i % 2 === 1 ? [g.c] : []))));
        expect(state()).toEqual({ dof: cmd === 'sl1' ? 5 : 6, red: 0, conf: 0 }); // As without it
        expect(errors()).toEqual([]);
    });

    it('straight: two centers and the width; it stays a slot when a side is dragged', () => {
        ed.runCommand('sl1');
        click(0, 0);
        click(40, 20);
        click(20, 16);
        const e = slots()[0] as PolylineEnt, s = shape(e);
        expect(s.a).toMatchObject({ x: 0, y: 0 });
        expect(s.b).toMatchObject({ x: 40, y: 20 });
        expect(s.ra).toBeCloseTo(s.rb, 9);
        expect(s.ra).toBeCloseTo(6 * Math.cos(Math.atan2(20, 40)), 6);
        expect(state()).toMatchObject({ red: 0, conf: 0 });
        ed.exitTool();
        ed.drawing.transact('m', (tx) => { tx.movePoint(e.v[1] ?? 0, 48, 8); }, { pin: [e.v[1] ?? 0] });
        const t = shape(ed.drawing.entity(e.id) as PolylineEnt);
        expect(t.smooth).toBe(true);
        expect(t.ra).toBeCloseTo(t.rb, 6);
        expect(errors()).toEqual([]);
    });

    it('typed length, angle and width stay as dimensions, also with a parameter', () => {
        ed.setParam('w', '8');
        ed.runCommand('sl1');
        click(0, 0);
        move(20, 10);
        ed.setInput('length', '50');
        ed.setInput('angle', '30');
        ed.inputEnter();
        move(20, 30);
        ed.setInput('width', 'w');
        ed.inputEnter();
        expect(dims()).toEqual(['angx 30', 'dist 50', 'dist w']);
        expect(state()).toEqual({ dof: 2, red: 0, conf: 0 }); // Only its place is free
        ed.setParam('w', '12');
        const s = shape(slots()[0] as PolylineEnt);
        expect(s.ra).toBeCloseTo(6, 6);
        expect(dist(s.a, s.b)).toBeCloseTo(50, 6);
        expect(s.smooth).toBe(true);
    });

    it('a level slot gets one horizontal constraint and nothing redundant', () => {
        ed.runCommand('sl1');
        click(0, 0);
        click(40, 0);
        click(20, 5);
        expect(state()).toEqual({ dof: 4, red: 0, conf: 0 });
        expect(ed.drawing.constraints().filter((c) => c.type === 'hor').length).toBe(1);
    });

    it('center, start, end: the arc follows the cursor, both ways and past half a turn', () => {
        const run = (turn: number): { e: PolylineEnt; len: number } => {
            const n = slots().length;
            ed.runCommand('sl2');
            click(0, 0);
            click(30, 0);
            for (let i = 1; i <= 10; i++) move(30 * Math.cos(turn * i / 10), 30 * Math.sin(turn * i / 10));
            click(30 * Math.cos(turn), 30 * Math.sin(turn));
            click(35, 0);
            ed.exitTool();
            const e = slots()[n] as PolylineEnt;
            const s = shape(e), g = e.segs[0];
            expect(s.smooth).toBe(true);
            expect(g?.k === 'arc' && g.ccw).toBe(true);
            const sweep = (angleTo({ x: 0, y: 0 }, s.b) - angleTo({ x: 0, y: 0 }, s.a) + 4 * Math.PI) % (2 * Math.PI);
            return { e, len: sweep };
        };
        expect(run(1).len).toBeCloseTo(1, 2);
        expect(run(-1).len).toBeCloseTo(1, 2);
        expect(run(4).len).toBeCloseTo(4, 2);
        expect(run(-4).len).toBeCloseTo(4, 2);
        expect(errors()).toEqual([]);
        expect(state()).toMatchObject({ red: 0, conf: 0 });
    });

    it('center, start, end: typed radius, sweep and width', () => {
        for (const [y, sweep, n] of [[20, '120', 1], [-20, '120', 2], [20, '270', 3]] as const) {
            const x = 10 * n, y0 = 7 * n, c = { x, y: y0 }; // Apart from the others
            ed.runCommand('sl2');
            click(x, y0);
            move(x + 10, y0);
            ed.setInput('radius', '40');
            ed.inputEnter();
            move(x + 20, y0 + y);
            ed.setInput('sweep', sweep);
            ed.inputEnter();
            move(x + 50, y0);
            ed.setInput('width', '10');
            ed.inputEnter();
            ed.exitTool();
            const s = shape(slots()[n - 1] as PolylineEnt);
            expect(s.ra).toBeCloseTo(5, 6);
            expect(dist(s.a, c)).toBeCloseTo(40, 6);
            const turn = (angleTo(c, s.b) - angleTo(c, s.a) + 4 * Math.PI) % (2 * Math.PI);
            expect(turn * 180 / Math.PI).toBeCloseTo(Number(sweep), 5);
            expect(s[y > 0 ? 'a' : 'b'].y).toBeCloseTo(y0, 6); // Starts to the right of the center
            expect(dims().length).toBe(3 * n);
            expect(state()).toEqual({ dof: 3 * n, red: 0, conf: 0 });
        }
        expect(errors()).toEqual([]);
    });

    it('3 points: the center arc goes through them', () => {
        ed.runCommand('sl3');
        click(-30, 0);
        click(0, 30);
        click(30, 0);
        click(0, 34);
        const s = shape(slots()[0] as PolylineEnt);
        expect(s.smooth).toBe(true);
        expect(s.ra).toBeCloseTo(4, 6);
        expect([s.a.x, s.b.x].map(Math.round).sort((p, q) => p - q)).toEqual([-30, 30]);
        ed.runCommand('sl3');
        click(0, 0);
        click(10, 0);
        click(20, 0);
        expect(errors().at(-1)).toMatch(/give no slot/);
    });

    it('Esc goes back one step; one undo removes the slot', () => {
        ed.runCommand('sl1');
        click(0, 0);
        click(40, 20);
        expect(ed.tool?.prompt).toBe('Specify width');
        ed.escape();
        expect(ed.tool?.prompt).toBe('Specify center of the second end');
        click(40, 0);
        click(0, 5);
        expect(slots().length).toBe(1);
        ed.exitTool();
        ed.submit('oo');
        expect(slots().length).toBe(0);
    });
});
