// Phase 12 boolean operations (core): union, subtract, intersect and XOR of regions bounded
// by lines and arcs; arcs stay exact, shared edges, touching corners, holes, several shapes.

import { beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { Editor } from '../../src/app/editor';
import { booleanRegions, combine, fullCircle, loopArea, type BPart, type Loop, type Region } from '../../src/core/boolean';
import { enclosedArea } from '../../src/core/constraints';
import type { Id, Pt } from '../../src/core/types';
import { loadPlaneGcs } from '../../src/solver/planegcs';
import { Solver } from '../../src/solver/system';
import { answerDialog, currentDialog } from '../../src/ui/dialog';

function square(x: number, y: number, w: number, h = w): Loop {
    const p: Pt[] = [{ x, y }, { x: x + w, y }, { x: x + w, y: y + h }, { x, y: y + h }];
    return p.map((a, i) => ({ k: 'seg', a, b: p[(i + 1) % 4] ?? a }));
}
function circle(cx: number, cy: number, r: number): Loop {
    const c = { x: cx, y: cy };
    return [{ k: 'arc', c, r, a0: 0, sweep: Math.PI, rev: false }, { k: 'arc', c, r, a0: Math.PI, sweep: Math.PI, rev: false }];
}
const area = (r: Region): number => r.reduce((s, l) => s + loopArea(l), 0);
const arcs = (r: Region): BPart[] => r.flat().filter((p) => p.k === 'arc');

describe('two squares', () => {
    const A: Region = [square(0, 0, 10)], B: Region = [square(5, 5, 10)];
    it('union, intersect, subtract, XOR areas and loop counts', () => {
        const u = combine(A, B, 'union');
        expect(u).toHaveLength(1);
        expect(area(u)).toBeCloseTo(175, 9);
        expect(u[0]).toHaveLength(8); // Collinear pieces merged: 8 corners
        const i = combine(A, B, 'intersect');
        expect(area(i)).toBeCloseTo(25, 9);
        expect(i[0]).toHaveLength(4);
        const s = combine(A, B, 'subtract');
        expect(area(s)).toBeCloseTo(75, 9);
        const x = combine(A, B, 'xor');
        expect(x).toHaveLength(2);
        expect(area(x)).toBeCloseTo(150, 9);
        // Every result loop is CCW (filled on the left).
        for (const l of [...u, ...i, ...s, ...x]) expect(loopArea(l)).toBeGreaterThan(0);
    });

    it('a square inside another: subtract makes a hole (CW loop), union keeps the outer one', () => {
        const big: Region = [square(0, 0, 20)], small: Region = [square(5, 5, 5)];
        const s = combine(big, small, 'subtract');
        expect(s).toHaveLength(2);
        expect(area(s)).toBeCloseTo(375, 9);
        expect(s.map(loopArea).sort((a, b) => a - b)).toEqual([expect.closeTo(-25, 9), expect.closeTo(400, 9)]);
        expect(area(combine(big, small, 'union'))).toBeCloseTo(400, 9);
        expect(area(combine(small, big, 'subtract'))).toBeCloseTo(0, 9);
    });

    it('shared edge: union merges into one rectangle; intersect is empty; disjoint stay apart', () => {
        const u = combine([square(0, 0, 10)], [square(10, 0, 10)], 'union');
        expect(u).toHaveLength(1);
        expect(u[0]).toHaveLength(4);
        expect(area(u)).toBeCloseTo(200, 9);
        expect(combine([square(0, 0, 10)], [square(10, 0, 10)], 'intersect')).toEqual([]);
        expect(combine([square(0, 0, 10)], [square(30, 0, 10)], 'union')).toHaveLength(2);
    });

    it('touching corners: two separate loops', () => {
        const u = combine([square(0, 0, 10)], [square(10, 10, 10)], 'union');
        expect(u).toHaveLength(2);
        expect(u.every((l) => l.length === 4)).toBe(true);
    });
});

describe('arcs stay arcs', () => {
    it('circle minus square: exact area, arcs on the same circle', () => {
        const r = combine([circle(0, 0, 10)], [square(0, 0, 20)], 'subtract');
        expect(area(r)).toBeCloseTo(Math.PI * 75, 9);
        expect(arcs(r).every((p) => p.k === 'arc' && Math.abs(p.r - 10) < 1e-12)).toBe(true);
        expect(arcs(r)).toHaveLength(1); // Three quarters, merged into one arc
    });

    it('two overlapping circles: lens area; union area', () => {
        const d = 10, R = 10;
        const lens = 2 * R * R * Math.acos(d / (2 * R)) - (d / 2) * Math.sqrt(4 * R * R - d * d);
        expect(area(combine([circle(0, 0, R)], [circle(d, 0, R)], 'intersect'))).toBeCloseTo(lens, 9);
        expect(area(combine([circle(0, 0, R)], [circle(d, 0, R)], 'union'))).toBeCloseTo(2 * Math.PI * R * R - lens, 9);
    });

    it('a circle away from the others stays one full circle', () => {
        const u = combine([circle(0, 0, 5)], [square(20, 0, 5)], 'union');
        const c = u.map(fullCircle).filter((x) => x !== null);
        expect(c).toHaveLength(1);
        expect(c[0]?.r).toBe(5);
    });
});

describe('several shapes', () => {
    it('union of three, subtract two holes from a plate', () => {
        const u = booleanRegions([[square(0, 0, 10)], [square(5, 0, 10)], [square(10, 0, 10)]], 'union');
        expect(u).toHaveLength(1);
        expect(area(u)).toBeCloseTo(200, 9);
        const plate = booleanRegions([[square(0, 0, 100, 50)], [circle(20, 25, 5)], [circle(80, 25, 5)]], 'subtract');
        expect(plate).toHaveLength(3);
        expect(area(plate)).toBeCloseTo(5000 - 2 * Math.PI * 25, 9);
    });

    it('a clockwise input is read as the same region', () => {
        const cw = square(5, 5, 10).map((p) => (p.k === 'seg' ? { k: 'seg' as const, a: p.b, b: p.a } : p)).reverse();
        expect(area(combine([square(0, 0, 10)], [cw], 'union'))).toBeCloseTo(175, 9);
    });

    it('2000-segment outlines combine quickly', () => {
        const ring = (cx: number, n: number): Loop => {
            const p: Pt[] = [];
            for (let i = 0; i < n; i++) p.push({ x: cx + 50 * Math.cos(i / n * 2 * Math.PI), y: 50 * Math.sin(i / n * 2 * Math.PI) });
            return p.map((a, i) => ({ k: 'seg', a, b: p[(i + 1) % n] ?? a }));
        };
        const t0 = performance.now();
        const u = combine([ring(0, 2000)], [ring(30, 2000)], 'union');
        expect(performance.now() - t0).toBeLessThan(1000);
        expect(u).toHaveLength(1);
    });
});

describe('OW command in the editor', () => {
    let solver: Solver;
    let ed: Editor;
    beforeAll(async () => { solver = new Solver(await loadPlaneGcs()); });
    beforeEach(() => {
        ed = new Editor();
        ed.setSolver(solver);
        ed.solve.auto = { coincident: false, on: false, mid: false, hv: false };
    });
    const cmd = (...lines: string[]): void => { for (const l of lines) ed.submit(l); };
    const all = (): Id[] => [...ed.drawing.entities()].map((e) => e.id);
    const areaOf = (id: Id): number => enclosedArea(ed.drawing, id);

    it('dialog: union of a rectangle and a circle; constraints dropped and reported; undo restores', async () => {
        cmd('re', '0,0', '40,20');
        cmd('ci', '40,10', '10');
        expect(ed.drawing.constraints().length).toBeGreaterThan(0); // The rectangle's H / V
        ed.setSelection(all());
        cmd('ow');
        await Promise.resolve();
        expect(currentDialog()?.title).toBe('Boolean operations');
        answerDialog('ok', undefined, { op: 'union', keep: 'delete', tol: '0.01' });
        await Promise.resolve();
        const ids = all();
        expect(ids).toHaveLength(1);
        const e = ed.drawing.entity(ids[0] ?? 0);
        expect(e?.type === 'polyline' && e.closed).toBe(true);
        expect(e?.type === 'polyline' && e.segs.filter((g) => g.k === 'arc').length).toBe(1); // Exact arc kept
        expect(areaOf(ids[0] ?? 0)).toBeCloseTo(800 + Math.PI * 50, 9);
        expect(ed.drawing.constraints()).toEqual([]);
        expect(ed.messages.at(-1)?.text).toMatch(/^Union: 1 shape from 2; 4 constraints on the originals dropped$/);
        expect([...ed.selection]).toEqual(ids);
        ed.drawing.undo();
        expect(all()).toHaveLength(2);
    });

    it('subtract: click the base shape; holes; keep originals', async () => {
        cmd('re', '0,0', '100,50');
        cmd('ci', '20,25', '5');
        cmd('ci', '80,25', '5');
        ed.setSelection(all());
        cmd('ow');
        await Promise.resolve();
        answerDialog('ok', undefined, { op: 'subtract', keep: 'keep', tol: '0.01' });
        await Promise.resolve();
        expect(ed.tool?.prompt).toBe('Click the shape to subtract the others from');
        cmd('50,40'); // Inside the plate only
        const made = all().slice(3);
        expect(made).toHaveLength(3); // Plate outline and two holes
        expect(all()).toHaveLength(6);
        const total = made.reduce((s, id) => s + areaOf(id), 0);
        expect(total).toBeCloseTo(5000 + 2 * Math.PI * 25, 6); // Unsigned areas: outline + holes
        expect(made.map((id) => ed.drawing.entity(id)?.type).sort()).toEqual(['circle', 'circle', 'polyline']);
    });

    it('refuses open shapes, one shape, an empty result', () => {
        cmd('li', '0,0', '10,0', '', '');
        cmd('ci', '0,0', '5');
        ed.setSelection(all());
        cmd('ow');
        expect(ed.messages.at(-1)?.text).toBe('1 selected object is not a closed shape (circle, ellipse or closed polyline)');
        ed.setSelection([all()[1] ?? 0]);
        cmd('ow');
        expect(ed.messages.at(-1)?.text).toMatch(/^Select two or more closed shapes/);
        cmd('ci', '50,0', '5');
        expect(ed.boolCmds.apply('intersect', all().slice(1), false, 0.01)).toBeNull();
        expect(ed.messages.at(-1)?.text).toBe('Intersect: the result is empty; nothing changed');
        expect(all()).toHaveLength(3);
    });

    it('ellipse and Bezier segments are approximated within the tolerance', () => {
        cmd('ep', '0,0', '20,0', '0,10');
        cmd('re', '0,-20', '30,0');
        const ids = all();
        const r = ed.boolCmds.apply('intersect', ids, false, 0.001);
        expect(r?.ids).toHaveLength(1);
        // Quarter of the ellipse: pi * 20 * 10 / 4, chords lose at most the tolerance band.
        const a = areaOf(r?.ids[0] ?? 0);
        expect(a).toBeLessThan(Math.PI * 50);
        expect(a).toBeGreaterThan(Math.PI * 50 - 0.001 * 32);
    });
});
