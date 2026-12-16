// Phase 13 closed groups (DECISIONS 2026-12-14): a closed group hides its inner
// constraints and acts as one rigid object (3 DOF) that can be moved, transformed and
// constrained to other geometry; its inner constraints still shape it (solved first, in
// the group's own frame).

import { readFileSync } from 'node:fs';
import { Ajv2020 } from 'ajv/dist/2020.js';
import { beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { Editor } from '../../src/app/editor';
import { P } from '../../src/core/entities';
import { rotate, scale, translate } from '../../src/core/transform';
import type { Id, LineEnt } from '../../src/core/types';
import { parseP2d } from '../../src/io/p2d/reader';
import { writeP2d } from '../../src/io/p2d/writer';
import { loadPlaneGcs } from '../../src/solver/planegcs';
import { Solver } from '../../src/solver/system';

let solver: Solver;
beforeAll(async () => { solver = new Solver(await loadPlaneGcs()); });

let ed: Editor;
beforeEach(() => {
    ed = new Editor();
    ed.setSolver(solver);
    ed.solve.auto = { coincident: false, on: false, mid: false, hv: false };
    ed.view.setSize(1000, 800);
    ed.view.scale = 1;
});

const DEG = Math.PI / 180;
const cmd = (...lines: string[]): void => { for (const l of lines) ed.submit(l); };
const line = (id: Id): LineEnt => {
    const e = ed.drawing.entity(id);
    if (e?.type !== 'line') throw new Error('no line ' + id);
    return e;
};
const dir = (id: Id): number => {
    const l = line(id), a = P(ed.drawing, l.p1), b = P(ed.drawing, l.p2);
    return Math.atan2(b.y - a.y, b.x - a.x);
};
const len = (id: Id): number => {
    const l = line(id), a = P(ed.drawing, l.p1), b = P(ed.drawing, l.p2);
    return Math.hypot(b.x - a.x, b.y - a.y);
};
const angDiff = (a: number, b: number): number => Math.abs(Math.atan2(Math.sin(a - b), Math.cos(a - b)));

// An L of two lines: A (0,0)-(20,0) horizontal with length 20, B (20,0)-(20,10) vertical,
// grouped and closed. Returns the ids.
function closedL(): { a: Id; b: Id; g: Id; dim: Id } {
    cmd('li', '0,0', '20,0', '20,10');
    ed.escape();
    ed.escape();
    const [a, b] = [...ed.drawing.entities()].map((e) => e.id);
    if (a === undefined || b === undefined) throw new Error('no lines');
    let dim = 0;
    ed.drawing.transact('Inner', (tx) => {
        tx.addConstraint({ type: 'hor', l: a });
        tx.addConstraint({ type: 'ver', l: b });
        dim = tx.addConstraint({ type: 'dist', a: line(a).p1, b: line(a).p2, expr: '20', driving: true, label: [0, 5] });
    });
    ed.selection = new Set([a, b]);
    expect(ed.xf.group()).toBe(true);
    const g = ed.drawing.groups()[0]?.id ?? 0;
    expect(ed.xf.toggleClosed([g])).toBe(true);
    return { a, b, g, dim };
}

// A fixed horizontal line C below, and an angle of 30 degrees from C to A.
function fixedLine(): Id {
    cmd('li', '0,-30', '10,-30');
    ed.escape();
    ed.escape();
    const c = [...ed.drawing.entities()].at(-1)?.id ?? 0;
    ed.drawing.transact('Fix', (tx) => { tx.addConstraint({ type: 'fixent', e: c }); });
    return c;
}

const angle30 = (c: Id, a: Id): number => ed.drawing.transact('Angle', (tx) => tx.addConstraint({ type: 'ang', l1: c, l2: a,
    sgn: 1, expr: '30', driving: true, label: [0, 5] }));

describe('closed groups', () => {
    it('closing hides the inner constraints (shown while editing the group) and is saved', () => {
        const { g } = closedL();
        expect(ed.drawing.group(g)).toMatchObject({ closed: true, rot: 0 });
        expect(ed.hiddenConstraints().size).toBe(3);
        expect(ed.annots().length).toBe(0);
        ed.setEditGroup(g);
        expect(ed.hiddenConstraints().size).toBe(0);
        ed.setEditGroup(null);
        const text = writeP2d(ed.drawing);
        const schema = JSON.parse(readFileSync('src/io/p2d/p2d-v7.schema.json', 'utf8')) as object;
        const valid = new Ajv2020({ allErrors: true }).compile(schema);
        expect(valid(JSON.parse(text))).toBe(true);
        const back = parseP2d(text);
        expect(back.groups().find((x) => x.id === g)).toMatchObject({ closed: true, rot: 0 });
        ed.drawing.undo();
        expect(ed.drawing.group(g)?.closed).toBeUndefined();
        expect(ed.hiddenConstraints().size).toBe(0);
    });

    it('a closed group is one rigid object (3 DOF)', () => {
        closedL();
        expect(ed.solve.analysis?.dof).toBe(3);
        ed.drawing.transact('Open', (tx) => { tx.updateGroup(ed.drawing.groups()[0]?.id ?? 0, { closed: undefined, rot: undefined }); });
        // Open: two lines (8 coordinates, ends not joined) minus horizontal, vertical and the length.
        expect(ed.solve.analysis?.dof).toBe(5);
    });

    it('outer constraints turn the whole group; the frame turns with it', () => {
        const { a, b, g } = closedL();
        const c = fixedLine();
        angle30(c, a);
        expect(angDiff(dir(a), 30 * DEG)).toBeLessThan(1e-7);
        expect(angDiff(dir(b), 120 * DEG)).toBeLessThan(1e-7); // Still square to A
        expect(len(a)).toBeCloseTo(20, 7);
        expect(len(b)).toBeCloseTo(10, 7);
        expect(ed.drawing.group(g)?.rot).toBeCloseTo(30 * DEG, 7);
    });

    it('the same angle on an open group conflicts with its horizontal constraint', () => {
        const { a, g } = closedL();
        expect(ed.xf.toggleClosed([g])).toBe(true); // Open again
        expect(ed.drawing.group(g)?.closed).toBeUndefined();
        const c = fixedLine();
        expect(() => angle30(c, a)).toThrow(/Conflicting|refused/);
    });

    it('inner dimensions still shape the group, in its frame', () => {
        const { a, b, dim } = closedL();
        const c = fixedLine();
        angle30(c, a);
        ed.drawing.transact('Len', (tx) => { tx.updateConstraint(dim, { expr: '40' }); });
        expect(len(a)).toBeCloseTo(40, 7);
        expect(angDiff(dir(a), 30 * DEG)).toBeLessThan(1e-7);
        expect(angDiff(dir(b), 120 * DEG)).toBeLessThan(1e-7);
        expect(len(b)).toBeCloseTo(10, 7);
    });

    it('rotate and mirror keep the inner constraints as they are; the frame follows', async () => {
        const { a, b, g } = closedL();
        ed.selection = new Set([a, b]);
        expect(await ed.xf.selection(rotate(90 * DEG), 'Rotate')).toBe(true);
        expect(ed.drawing.constraints().filter((x) => x.type === 'hor' || x.type === 'ver').map((x) => x.type)).toEqual(['hor', 'ver']);
        expect(ed.drawing.group(g)?.rot).toBeCloseTo(90 * DEG, 9);
        expect(angDiff(dir(a), 90 * DEG)).toBeLessThan(1e-9);
        // A later solve keeps the turned shape.
        ed.drawing.transact('Len', (tx) => { tx.updateConstraint(ed.drawing.constraints().find((x) => x.type === 'dist')?.id ?? 0, { expr: '25' }); });
        expect(angDiff(dir(a), 90 * DEG)).toBeLessThan(1e-9);
        expect(len(a)).toBeCloseTo(25, 7);
        ed.selection = new Set([a, b]);
        expect(await ed.xf.flip(true)).toBe(true);
        expect(ed.drawing.constraints().filter((x) => x.type === 'hor' || x.type === 'ver').map((x) => x.type)).toEqual(['hor', 'ver']);
        expect(angDiff(dir(a), 90 * DEG)).toBeLessThan(1e-9);
        expect(angDiff(dir(b), 0)).toBeLessThan(1e-9); // B now points the other way (mirrored)
        expect(len(b)).toBeCloseTo(10, 7);
    });

    it('opening a turned group converts its horizontal / vertical constraints to world axes', async () => {
        const { a, b, g } = closedL();
        ed.selection = new Set([a, b]);
        expect(await ed.xf.selection(rotate(90 * DEG), 'Rotate')).toBe(true);
        expect(ed.xf.toggleClosed([g])).toBe(true);
        expect(ed.drawing.group(g)?.closed).toBeUndefined();
        expect(ed.drawing.constraints().filter((x) => x.type === 'hor' || x.type === 'ver').map((x) => x.type)).toEqual(['ver', 'hor']);
        expect(angDiff(dir(a), 90 * DEG)).toBeLessThan(1e-9);
        // Closed again and turned by 30 degrees more: opening disables them.
        expect(ed.xf.toggleClosed([g])).toBe(true);
        ed.selection = new Set([a, b]);
        expect(await ed.xf.selection(rotate(30 * DEG), 'Rotate')).toBe(true);
        expect(ed.xf.toggleClosed([g])).toBe(true);
        expect(ed.drawing.constraints().filter((x) => x.disabled).length).toBe(2);
        expect(ed.messages.at(-1)?.text).toMatch(/2 horizontal \/ vertical constraint\(s\) disabled/);
        expect(angDiff(dir(a), 120 * DEG)).toBeLessThan(1e-9);
    });

    it('a closed group cannot be stretched', async () => {
        const { a, b } = closedL();
        ed.selection = new Set([a, b]);
        expect(await ed.xf.selection(scale(2, 1), 'Stretch')).toBe(false);
        expect(ed.xf.last).toMatch(/closed group/);
        expect(len(a)).toBeCloseTo(20, 9);
    });

    it('duplicates stay closed and keep their frame', async () => {
        const { a, b } = closedL();
        ed.selection = new Set([a, b]);
        expect(await ed.xf.selection(rotate(45 * DEG), 'Rotate')).toBe(true);
        ed.selection = new Set([a, b]);
        expect(await ed.xf.copiesWith([a, b], [translate(50, 0)], 'Copy')).toBe(true);
        const gs = ed.drawing.groups();
        expect(gs.length).toBe(2);
        expect(gs[1]).toMatchObject({ closed: true });
        expect(gs[1]?.rot).toBeCloseTo(45 * DEG, 9);
        expect(ed.hiddenConstraints().size).toBe(6);
    });

    it('dragging a point of a closed group moves the whole group rigidly', () => {
        const { a, b } = closedL();
        const an = ed.solve.analysis;
        if (!an) throw new Error('no analysis');
        const comps = an.components.map((x) => x.comp).filter((x) => x.active);
        const p = line(b).p2; // (20, 10)
        const r = solver.solveDrag(ed.drawing, new Map(), comps, [{ kind: 'point', id: p, x: 20, y: 30 }]);
        if (!r) throw new Error('drag failed');
        ed.drawing.transact('Drag', (tx) => { for (const [id, q] of r.points) tx.movePoint(id, q.x, q.y); });
        expect(len(a)).toBeCloseTo(20, 6);
        expect(len(b)).toBeCloseTo(10, 6);
        expect(angDiff(dir(b) - dir(a), 90 * DEG)).toBeLessThan(1e-6);
        // The frame turned with the drag: a later solve keeps the dragged pose.
        const turned = dir(a);
        expect(Math.abs(turned)).toBeGreaterThan(0.01);
        expect(ed.drawing.groups()[0]?.rot).toBeCloseTo(turned, 6);
        ed.drawing.transact('Len', (tx) => { tx.updateConstraint(ed.drawing.constraints().find((x) => x.type === 'dist')?.id ?? 0, { expr: '22' }); });
        expect(angDiff(dir(a), turned)).toBeLessThan(1e-6);
    });

    it('a file with rot but not closed is refused', () => {
        const { g } = closedL();
        const text = writeP2d(ed.drawing).replace('"closed": true', '"closed": false');
        expect(text).toContain('"rot"');
        expect(() => parseP2d(text)).toThrow();
        expect(g).toBeGreaterThan(0);
    });
});
