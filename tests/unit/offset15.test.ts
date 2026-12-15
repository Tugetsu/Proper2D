// Phase 15: offset dialog (list, ghost until OK, other side, corners, distance from the
// drawing, chains), rotate two with both centers and angles, align reference points with
// lines from source to target.

import { beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { Editor, type Mods } from '../../src/app/editor';
import { P } from '../../src/core/entities';
import { dist, type Shape } from '../../src/core/geom';
import type { Entity, Id, Pt } from '../../src/core/types';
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
    ed.view.setSize(1000, 800);
    ed.view.scale = 5;
    ed.view.cx = 30;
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
const cmd = (...lines: string[]): void => { for (const l of lines) ed.submit(l); };
const line = (x1: number, y1: number, x2: number, y2: number): Id => ed.drawing.transact('l', (tx) => addLine(tx, { x: x1, y: y1 }, { x: x2, y: y2 }));
const ents = (t?: string): Readonly<Entity>[] => [...ed.drawing.entities()].filter((e) => !t || e.type === t);
const ends = (id: Id): [Pt, Pt] => { const e = ed.drawing.entity(id); if (e?.type !== 'line') throw new Error('line'); return [P(ed.drawing, e.p1), P(ed.drawing, e.p2)]; };
const near = (p: Pt | undefined, x: number, y: number): void => { expect(dist(p ?? { x: 1e9, y: 0 }, { x, y })).toBeLessThan(1e-6); };
const ghost = (): Shape[] => ed.tool?.dashed() ?? [];
const set = (k: string, v = ''): void => { ed.setToolOption(k, v); };

describe('offset dialog', () => {
    it('lists the picked entities and shows a ghost until OK; a second click takes an entity out', () => {
        const a = line(0, 0, 40, 0);
        line(0, 30, 40, 30);
        cmd('of');
        set('d', '5');
        click(20, 0.5);
        click(20, 30.5);
        expect(ed.tool?.dialog()?.items?.map((i) => i.label)).toEqual(['Line ' + a, expect.stringMatching(/^Line /)]);
        expect(ents()).toHaveLength(2); // Nothing drawn yet
        expect(ghost()).toEqual([{ k: 'seg', a: { x: 0, y: 5 }, b: { x: 40, y: 5 } }, { k: 'seg', a: { x: 0, y: 35 }, b: { x: 40, y: 35 } }]);
        click(20, 30);
        expect(ghost()).toHaveLength(1);
        ed.tool?.removeItem(a);
        expect(ed.tool?.dialog()).toMatchObject({ canApply: false, items: [] });
        click(20, 0.5);
        set('side');
        expect(ghost()[0]).toMatchObject({ a: { x: 0, y: -5 } });
        expect(ed.tool?.applyDialog()).toBeNull();
        expect(ents()).toHaveLength(3);
        near(ends(ents().at(-1)?.id ?? 0)[0], 0, -5);
        expect(ed.tool).toBeNull();
    });

    it('starts with the selection', () => {
        const c = ed.drawing.transact('c', (tx) => addCircle(tx, { x: 20, y: 20 }, 10));
        ed.setSelection([c]);
        cmd('of');
        set('d', '2');
        expect(ghost()[0]).toMatchObject({ k: 'circle', r: 12 }); // Closed shapes grow
        set('side');
        expect(ghost()[0]).toMatchObject({ k: 'circle', r: 8 });
    });

    it('lines that meet are offset as one chain; corners sharp, round or flat', () => {
        line(0, 0, 40, 0);
        line(40, 30, 40, 0); // Drawn the other way round
        cmd('of');
        set('d', '5');
        click(20, -0.5); // Outside of the corner
        click(40, 15);
        expect(ghost()).toHaveLength(2);
        expect(ghost()[0]).toMatchObject({ b: { x: 45, y: -5 } });
        set('gap', 'round');
        const arc = ghost().find((s) => s.k === 'arc');
        expect(arc?.k === 'arc' ? [arc.c, arc.r, arc.sweep] : []).toEqual([{ x: expect.closeTo(40, 9) as number, y: expect.closeTo(0, 9) as number },
            expect.closeTo(5, 9), expect.closeTo(Math.PI / 2, 9)]);
        set('gap', 'flat');
        expect(ghost().map((s) => s.k)).toEqual(['seg', 'seg', 'seg']);
        expect(ghost()[1]).toMatchObject({ a: { x: 40, y: -5 }, b: { x: 45, y: 0 } });
        set('side'); // The inner corner has no gap
        expect(ghost()).toHaveLength(2);
        set('side');
        set('gap', 'round');
        ed.enter();
        // Three pieces that share their end points.
        const made = [...ed.selection].map((id) => ed.drawing.entity(id));
        expect(made.map((e) => e?.type).sort()).toEqual(['arc', 'line', 'line']);
        const pts = made.flatMap((e) => (e?.type === 'line' ? [e.p1, e.p2] : e?.type === 'arc' ? [e.s, e.e] : []));
        expect(new Set(pts).size).toBe(4);
    });

    it('a closed chain of lines and an arc grows outwards by default and keeps its looks', () => {
        const ids = [line(0, 0, 40, 0), line(40, 20, 0, 20), line(0, 20, 0, 0),
            ed.drawing.transact('a', (tx) => addArc(tx, { x: 40, y: 10 }, 10, -Math.PI / 2, Math.PI / 2))];
        ed.drawing.transact('c', (tx) => { tx.updateEntity(ids[0] ?? 0, { color: '#ff0000' }); });
        ed.setSelection(ids);
        cmd('of');
        set('d', '3');
        ed.enter();
        const made = [...ed.selection].map((id) => ed.drawing.entity(id));
        expect(made).toHaveLength(4);
        const arc = made.find((e) => e?.type === 'arc');
        expect(arc?.type === 'arc' ? dist(P(ed.drawing, arc.c), P(ed.drawing, arc.s)) : 0).toBeCloseTo(13, 9);
        expect(made.filter((e) => e?.color === '#ff0000')).toHaveLength(1);
    });

    it('the distance can be picked from the drawing: the offset goes through the point', () => {
        line(0, 0, 40, 0);
        cmd('of');
        ed.setToolOption('pick', '');
        expect(ed.messages.at(-1)?.text).toMatch(/first/);
        click(20, 0.5);
        set('pick');
        expect(ed.tool?.wantsPoint).toBe(true);
        click(12, -7);
        expect(ed.tool?.wantsPoint).toBe(false);
        expect(Number(ed.tool?.options().find((o) => o.key === 'd')?.value)).toBeCloseTo(7, 6);
        expect(ghost()[0]?.k === 'seg' ? ghost()[0] : null).toMatchObject({ a: { y: expect.closeTo(-7, 6) as number } });
        ed.enter();
        near(ends(ents().at(-1)?.id ?? 0)[0], 0, -7);
    });
});

describe('rotate two and align', () => {
    it('R2: dialog with both centers and angles, live preview, OK', async () => {
        const l = line(10, 0, 20, 0);
        ed.setSelection([l]);
        cmd('r2');
        expect(ed.tool?.dialog()?.picture).toBe('rotate2');
        for (const [k, v] of [['cx', '0'], ['cy', '0'], ['a1', '90'], ['dx', '10'], ['dy', '0'], ['a2', '-90']] as const) set(k, v);
        const p = ed.tool?.preview()[0];
        // Turned 90 about the origin, then back about the center that moved to (0,10).
        expect(p).toMatchObject({ k: 'seg', a: { x: expect.closeTo(0, 9) as number, y: expect.closeTo(10, 9) as number },
            b: { x: expect.closeTo(10, 9) as number, y: expect.closeTo(10, 9) as number } });
        expect(ghost()).toHaveLength(2); // The arms between the centers
        expect(ed.tool?.applyDialog()).toBeNull();
        await ed.pendingTransform;
        near(ends(l)[1], 10, 10);
    });

    it('AE: dashed lines from each source point to its target point', () => {
        const l = line(0, 0, 10, 0);
        ed.setSelection([l]);
        cmd('ae', '0,0');
        move(20, 20);
        expect(ghost()).toEqual([{ k: 'seg', a: { x: 0, y: 0 }, b: { x: expect.closeTo(20, 9) as number, y: expect.closeTo(20, 9) as number } }]);
        cmd('20,20', '10,0');
        move(20, 30);
        expect(ghost()).toHaveLength(2);
        expect(ghost()[1]).toMatchObject({ k: 'seg', a: { x: 10, y: 0 } });
    });
});
