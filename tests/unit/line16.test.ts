// Phase 16: the polyline is the line tool. A single line is a polyline with one segment;
// drawing from an open end continues it; tools and constraints for lines work on segments.

import { beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { Editor, type Mods } from '../../src/app/editor';
import { isGroup, KEY_TREE, type KeyNode } from '../../src/app/keytree';
import { P } from '../../src/core/entities';
import { DEFAULT_ATTRS, type Id, type PolylineEnt, type Pt } from '../../src/core/types';
import { loadPlaneGcs } from '../../src/solver/planegcs';
import { Solver } from '../../src/solver/system';
import { MENUS } from '../../src/ui/menus';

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
    ed.setSnapMode('auto');
});
const cmd = (...l: string[]): void => { for (const x of l) ed.submit(x); };
const A = (): typeof DEFAULT_ATTRS & { layer: Id } => ({ layer: ed.drawing.layer0().id, ...DEFAULT_ATTRS });
const polys = (): PolylineEnt[] => [...ed.drawing.entities()].filter((e) => e.type === 'polyline');
const pts = (e: PolylineEnt | undefined): string => (e?.v ?? []).map((v) => { const p = P(ed.drawing, v); return +p.x.toFixed(6) + ',' + +p.y.toFixed(6); }).join(' ');
const errors = (): string[] => ed.messages.filter((m) => m.level === 'error').map((m) => m.text);
function click(x: number, y: number): void {
    const s = ed.view.toScreen({ x, y });
    ed.pointerMove(s.x, s.y, NO);
    ed.pointerDown(s.x, s.y, 0, NO);
    ed.pointerUp(s.x, s.y, 0, NO);
}
// A line as a line entity or as a polyline with one segment.
const mk = (kind: 'line' | 'polyline', a: Pt, b: Pt): Id => ed.drawing.transact('l', (tx) => {
    const p = tx.addPoint(a.x, a.y), q = tx.addPoint(b.x, b.y);
    return tx.addEntity(kind === 'line' ? { type: 'line', p1: p, p2: q, ...A() } : { type: 'polyline', v: [p, q], segs: [{ k: 'line' }], closed: false, ...A() });
});
// All geometry as end points of segments, without order or kind.
const geometry = (): string[] => [...ed.drawing.elements()].flatMap((e) => {
    if (e.type === 'line') {
        const t = [P(ed.drawing, e.p1), P(ed.drawing, e.p2)].map((p) => (p.x + 1e-9).toFixed(4) + ',' + (p.y + 1e-9).toFixed(4)).sort();
        return [t.join(' ')];
    }
    if (e.type === 'arc') return ['arc ' + P(ed.drawing, e.c).x.toFixed(4) + ',' + P(ed.drawing, e.c).y.toFixed(4)];
    return [];
}).map((t) => t.replaceAll('-0.0000', '0.0000')).sort();

describe('polyline as the line tool', () => {
    it('two clicks and Enter make a line: one polyline with one segment', () => {
        cmd('py', '0,0', '30,10', '');
        expect(polys().length).toBe(1);
        expect(polys()[0]?.segs.length).toBe(1);
        expect(ed.tool?.id).toBe('py');
    });

    it('drawing from the end, or from the start, continues the polyline as one undo step', () => {
        cmd('py', '0,0', '30,10', '');
        const id = polys()[0]?.id ?? 0;
        cmd('30,10', '60,40', '50,60', '');
        expect(polys().map((e) => e.id)).toEqual([id]);
        expect(pts(polys()[0])).toBe('0,0 30,10 60,40 50,60');
        cmd('0,0', '-20,-5', '');
        expect(polys().length).toBe(1);
        expect(pts(polys()[0])).toBe('50,60 60,40 30,10 0,0 -20,-5');
        cmd('oo');
        expect(pts(polys()[0])).toBe('0,0 30,10 60,40 50,60');
        expect(errors()).toEqual([]);
    });

    it('a constraint on the old segment stays; new segments get their own automatic ones', () => {
        cmd('py', '0,0', '30,10', '');
        const seg = polys()[0]?.segs[0]?.id ?? 0;
        ed.drawing.transact('c', (tx) => tx.addConstraint({ type: 'angx', l: seg, expr: '18.43494882292201', label: [5, 5], driving: true }));
        cmd('30,10', '60,10', '60,40', '');
        const segs = polys()[0]?.segs ?? [];
        expect(segs[0]?.id).toBe(seg);
        const by = (t: string): Id[] => ed.drawing.constraints().filter((c) => c.type === t).map((c) => ('l' in c ? c.l : 0));
        expect(by('hor')).toEqual([segs[1]?.id]);
        expect(by('ver')).toEqual([segs[2]?.id]);
        expect(by('angx')).toEqual([seg]);
    });

    it('a click on the first point closes it, for a new and for a continued polyline', () => {
        cmd('py');
        for (const [x, y] of [[0, 0], [40, 0], [40, 30], [0, 0]] as const) click(x, y);
        expect(polys()[0]?.closed).toBe(true);
        expect(polys()[0]?.segs.length).toBe(3);
        cmd('60,0', '90,5', ''); // A line, then on from its end back to its start
        click(90, 5);
        click(80, 40);
        click(60, 0);
        expect(polys().length).toBe(2);
        expect(polys()[1]?.closed).toBe(true);
        expect(polys()[1]?.segs.length).toBe(3);
        expect(errors()).toEqual([]);
    });

    it('a tangent arc follows the direction of the continued polyline', () => {
        cmd('py', '0,0', '30,0', '');
        click(30, 0);
        cmd('mode=tangent', '40,10', '');
        const e = polys()[0], c = ed.drawing.geo(e?.segs[1]?.id ?? 0);
        expect(c?.type).toBe('arc');
        if (c?.type === 'arc') expect(P(ed.drawing, c.c)).toMatchObject({ x: expect.closeTo(30, 6) as number, y: expect.closeTo(10, 6) as number });
        expect(ed.drawing.constraints().some((k) => k.type === 'tan' && k.e1 === e?.segs[0]?.id)).toBe(true);
        cmd('mode=line');
    });

    it('a locked polyline is not continued', () => {
        cmd('py', '0,0', '30,10', '');
        ed.setLocked([polys()[0]?.id ?? 0], true);
        ed.runCommand('py');
        cmd('30,10', '60,40', '');
        expect(polys().length).toBe(2);
    });
});

describe('open ends while drawing', () => {
    it('are marked near the cursor and snapped to before the grid, also a little outside the snap radius', () => {
        cmd('py', '0,0', '31,11', '');
        const s = ed.view.toScreen({ x: 31, y: 11 });
        ed.pointerMove(s.x + 13, s.y, NO); // Snap radius is 10 px
        expect(ed.openEnds().map((e) => [e.p.x, e.p.y])).toEqual([[31, 11]]);
        expect(ed.snapped).toMatchObject({ type: 'end', p: { x: 31, y: 11 } });
        ed.pointerMove(s.x + 25, s.y, NO);
        expect(ed.openEnds().length).toBe(1); // Still marked
        expect(ed.snapped?.type).not.toBe('end');
    });

    it('a thick line attracts over its whole width; a joined end is not an open one', () => {
        cmd('py', '0,0', '31,11', '');
        ed.drawing.transact('w', (tx) => { tx.updateEntity(polys()[0]?.id ?? 0, { lineweight: 2 }); });
        ed.view.scale = 40; // 2 mm = 80 px: the half width is 40 px
        ed.view.cx = 31;
        ed.view.cy = 11;
        const s = ed.view.toScreen({ x: 31, y: 11 });
        ed.pointerMove(s.x + 45, s.y, NO);
        expect(ed.snapped).toMatchObject({ type: 'end', p: { x: 31, y: 11 } });
        ed.exitTool();
        mk('line', { x: 31, y: 11 }, { x: 60, y: 11 });
        ed.runCommand('py');
        ed.pointerMove(s.x + 10, s.y, NO);
        expect(ed.openEnds()).toEqual([]);
    });
});

describe('hidden line tools and the bisector', () => {
    it('only the polyline and the bisector are in the menus and the key tree', () => {
        const cmds = (n: KeyNode): string[] => (isGroup(n) ? n.items.flatMap(cmds) : [n.cmd]);
        const all = [...cmds(KEY_TREE), ...MENUS.flatMap((m) => m.items.flatMap((i) => (i === 'sep' || !i.cmd ? [] : [i.cmd])))];
        for (const c of ['li', 'lh', 'lv', 'la', 'lr', 'lp', 'lg', 'lt1', 'lt2', 'ln', 'lo']) expect(all, c).not.toContain(c);
        for (const c of ['py', 'lb']) expect(all.filter((x) => x === c).length, c).toBe(2);
    });

    it('the bisector stays in the middle when a line turns', () => {
        const a = mk('polyline', { x: 0, y: 0 }, { x: 40, y: 0 });
        const b = mk('polyline', { x: 0, y: 0 }, { x: 0, y: 40 });
        cmd('lb', 'len=20');
        click(20, 0);
        click(0, 20);
        click(5, 5);
        const l = polys().at(-1);
        expect(ed.drawing.constraints().filter((c) => c.type === 'bis').length).toBe(1);
        const e = ed.drawing.entity(b) as PolylineEnt;
        ed.drawing.transact('m', (tx) => { tx.movePoint(e.v[1] ?? 0, -20, 40); }, { pin: [...e.v] });
        const dir = (id: Id): number => {
            const [p, q] = (ed.drawing.entity(id) as PolylineEnt).v.map((v) => P(ed.drawing, v));
            return Math.atan2((q?.y ?? 0) - (p?.y ?? 0), (q?.x ?? 0) - (p?.x ?? 0));
        };
        expect(dir(b)).toBeCloseTo(Math.atan2(40, -20), 6);
        expect(dir(l?.id ?? 0)).toBeCloseTo((dir(a) + dir(b)) / 2, 6);
    });
});

// The same clicks on two lines and on two one-segment polylines give the same geometry.
describe('line tools and constraints work the same on a polyline segment', () => {
    const a1 = { x: -40, y: -3 }, a2 = { x: 40, y: 2 }, b1 = { x: -5, y: -30 }, b2 = { x: 8, y: 45 };
    const run = async (kind: 'line' | 'polyline', fn: () => void, setup = true): Promise<{ geo: string[]; cons: string[]; errs: string[] }> => {
        ed.setDrawing(new Editor().drawing, 't');
        // A fresh one: where several solutions are as good, the one it takes depends on what it
        // solved before (the order of its variables in memory).
        ed.setSolver(new Solver(await loadPlaneGcs()));
        ed.setSnapMode('free');
        if (setup) {
            mk(kind, a1, a2);
            mk(kind, b1, b2);
        }
        const from = ed.messages.length;
        fn();
        await ed.pendingTransform;
        ed.exitTool();
        return { geo: geometry(), cons: ed.drawing.constraints().map((c) => c.type).sort(), errs: ed.messages.slice(from).filter((m) => m.level === 'error').map((m) => m.text) };
    };
    const on1 = { x: -30, y: -2.375 }, on2 = { x: 7, y: 39.23 }, low2 = { x: -4, y: -24.2 }, right1 = { x: 30, y: 1.375 };
    const cases: [string, () => void][] = [
        ['Horizontal (kh)', () => { cmd('kh'); click(on1.x, on1.y); }],
        ['Vertical (kv)', () => { cmd('kv'); click(on2.x, on2.y); }],
        ['Parallel (kp)', () => { cmd('kp'); click(on1.x, on1.y); click(on2.x, on2.y); }],
        ['Perpendicular (kn)', () => { cmd('kn'); click(on1.x, on1.y); click(on2.x, on2.y); }],
        ['Equal (ke)', () => { cmd('ke'); click(on1.x, on1.y); click(on2.x, on2.y); }],
        ['Fix entity (kx)', () => { cmd('kx'); click(on1.x, on1.y); }],
        ['Trim (rm)', () => { cmd('rm'); click(on1.x, on1.y); }],
        ['Intersect (ix)', () => { cmd('ix'); click(on1.x, on1.y); click(on2.x, on2.y); }],
        ['Round (rn)', () => { cmd('rn', 'r=5'); click(right1.x, right1.y); click(on2.x, on2.y); }],
        ['Chamfer (ch)', () => { cmd('ch'); click(right1.x, right1.y); click(on2.x, on2.y); }],
        ['Divide (di)', () => { cmd('di'); click(on1.x, on1.y); }],
        ['Break out gap (d3)', () => { cmd('d3'); click(on1.x, on1.y); }],
        ['Mirror (mi)', () => { ed.setSelection([[...ed.drawing.entities()][0]?.id ?? 0]); cmd('mi', '0,-50', '0,50'); }],
        ['Offset (of)', () => { cmd('of'); click(on1.x, on1.y); cmd(''); click(-30, 10); }],
        ['Bisector (lb)', () => { cmd('lb', 'len=10'); click(on1.x, on1.y); click(low2.x, low2.y); click(-6, -6); }],
        ['Delete crossing pair, select by crossing', () => { ed.setSelection([[...ed.drawing.entities()][0]?.id ?? 0]); ed.expandSelection(); cmd('er'); }],
    ];
    for (const [name, fn] of cases) {
        it(name, async () => {
            const l = await run('line', fn), p = await run('polyline', fn);
            expect(l.errs).toEqual([]);
            expect(p.errs).toEqual([]);
            expect(p.geo).toEqual(l.geo);
            expect(p.cons).toEqual(l.cons);
            const before = await run('line', () => undefined);
            expect(JSON.stringify([l.geo, l.cons])).not.toBe(JSON.stringify([before.geo, before.cons])); // It did something
        });
    }

    it('Extend (ex): an end runs on to the next object', async () => {
        const fn = (kind: 'line' | 'polyline'): Promise<{ geo: string[]; errs: string[] }> => run(kind, () => {
            mk(kind, { x: 0, y: 0 }, { x: 20, y: 0 });
            mk(kind, { x: 40, y: -20 }, { x: 40, y: 20 });
            cmd('ex');
            click(18, 0);
        }, false);
        const l = await fn('line'), p = await fn('polyline');
        expect(l.errs).toEqual([]);
        expect(p.geo).toEqual(l.geo);
        expect(l.geo).toContain('0.0000,0.0000 40.0000,0.0000');
    });

    it('context menu of two selected lines offers the same constraints', () => {
        const items = (kind: 'line' | 'polyline'): string[] => {
            ed.setDrawing(new Editor().drawing, 't');
            ed.setSelection([mk(kind, a1, a2), mk(kind, b1, b2)]);
            return ed.contextItems().map((i) => i.label);
        };
        // The same, apart from Explode, which polylines have (2026-12-18)
        expect(items('polyline').filter((x) => x !== 'Explode')).toEqual(items('line'));
        expect(items('polyline')).toContain('Perpendicular');
        expect(items('polyline')).toContain('Explode');
        expect(items('line')).not.toContain('Explode');
    });
});
