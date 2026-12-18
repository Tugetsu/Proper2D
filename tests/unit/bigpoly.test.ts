// Polylines with many arc segments (owner 2026-12-18: a simplified outline could not be moved or
// edited). Without constraints they are not sent to the solver: a moved vertex takes the centers
// of its arc segments along. A solver that runs out of memory is restarted.

import { beforeAll, describe, expect, it } from 'vitest';
import { Editor, type Mods } from '../../src/app/editor';
import { applyProperty } from '../../src/app/properties';
import type { Drawing } from '../../src/core/drawing';
import { arcGeom } from '../../src/core/entities';
import type { Id, PolylineEnt, Pt } from '../../src/core/types';
import { loadPlaneGcs } from '../../src/solver/planegcs';
import { Solver, SolverCrash } from '../../src/solver/system';
import { addPolyline } from '../../src/tools/create';

const NO: Mods = { shift: false, ctrl: false, alt: false };
let solver: Solver;
beforeAll(async () => { solver = new Solver(await loadPlaneGcs(), () => loadPlaneGcs()); });

// A closed wavy outline of n arc segments.
function wavy(d: Drawing, n: number): Id {
    const pts = Array.from({ length: n }, (_, i) => {
        const a = 2 * Math.PI * i / n, r = 50 + (i % 2) * 2;
        return { x: r * Math.cos(a), y: r * Math.sin(a) };
    });
    return d.transact('p', (tx) => addPolyline(tx, pts, pts.map((_, i) => (i % 2 ? 0.2 : -0.2)), true));
}

function editor(n: number): { ed: Editor; id: Id; e: () => PolylineEnt } {
    const ed = new Editor();
    ed.setSolver(solver);
    ed.view.setSize(1000, 800);
    const id = wavy(ed.drawing, n);
    ed.zoomExtents();
    return { ed, id, e: () => ed.drawing.entity(id) as PolylineEnt };
}

const at = (d: Drawing, id: Id): Pt => {
    const p = d.point(id);
    if (!p) throw new Error('no point ' + String(id));
    return { x: p.x, y: p.y };
};

// Every arc segment has its center as far from both ends; returns the largest miss.
function arcMiss(d: Drawing, e: PolylineEnt): number {
    let worst = 0;
    e.segs.forEach((g, i) => {
        if (g.k !== 'arc') return;
        const s = at(d, e.v[i] ?? 0), t = at(d, e.v[(i + 1) % e.v.length] ?? 0), c = at(d, g.c);
        worst = Math.max(worst, Math.abs(Math.hypot(s.x - c.x, s.y - c.y) - Math.hypot(t.x - c.x, t.y - c.y)));
    });
    return worst;
}

const sweepOf = (d: Drawing, e: PolylineEnt, i: number): number => {
    const g = e.segs[i];
    const geo = g ? d.geo(g.id) : undefined;
    if (geo?.type !== 'arc') throw new Error('not an arc');
    return arcGeom(at(d, geo.c), at(d, geo.s), at(d, geo.e)).sweep;
};

describe('polylines with many arc segments', () => {
    it('400 arc segments: the analysis needs no solver and counts the freedom', () => {
        const { ed } = editor(400);
        const a = ed.solve.analysis;
        expect(a?.ok).toBe(true);
        expect(a?.dof).toBe(400 * 2 * 2 - 400); // Vertices and centers 2 each, minus 1 per arc
    });

    it('a dragged vertex takes its two arcs along, each keeping its sweep; nothing else moves', () => {
        const { ed, e } = editor(200);
        const d = ed.drawing, v = e().v[10] ?? 0, others = e().v.filter((x) => x !== v).map((x) => [x, at(d, x)] as const);
        const sweeps = [sweepOf(d, e(), 9), sweepOf(d, e(), 10)];
        ed.setSelection([e().id]);
        ed.editNodes();
        const s = ed.view.toScreen(at(d, v));
        ed.pointerMove(s.x, s.y);
        ed.pointerDown(s.x, s.y, 0, NO);
        for (let i = 1; i <= 4; i++) ed.pointerMove(s.x + i * 5, s.y - i * 4);
        ed.pointerUp(s.x + 20, s.y - 16, 0, NO);
        const q = at(d, v);
        const w = ed.view.toWorld(s);
        expect(Math.hypot(q.x - w.x, q.y - w.y)).toBeGreaterThan(ed.view.px(15)); // Moved (snapping may shift it a little)
        expect(arcMiss(d, e())).toBeLessThan(1e-9);
        expect(sweepOf(d, e(), 9)).toBeCloseTo(sweeps[0] ?? 0, 9);
        expect(sweepOf(d, e(), 10)).toBeCloseTo(sweeps[1] ?? 0, 9);
        for (const [id, p] of others) expect(at(d, id)).toEqual(p);
        d.undo();
        expect(at(d, v)).not.toEqual(q);
    });

    it('the whole outline moves as it is: a drag of the selection, arrow keys', () => {
        const { ed, e } = editor(200);
        const d = ed.drawing, before = [...e().v, ...e().segs.flatMap((g) => (g.k === 'arc' ? [g.c] : []))].map((id) => [id, at(d, id)] as const);
        ed.setSelection([e().id]);
        expect(ed.moveTogether(before.map(([id]) => id), 3, -2, 'Move')).toBe(true);
        for (const [id, p] of before) {
            expect(at(d, id).x).toBeCloseTo(p.x + 3, 9);
            expect(at(d, id).y).toBeCloseTo(p.y - 2, 9);
        }
        expect(ed.messages.filter((m) => m.level === 'error')).toEqual([]);
    });

    it('a vertex typed in Properties: its arcs follow', () => {
        const { ed, e } = editor(200);
        const d = ed.drawing;
        ed.setSelection([e().id]);
        applyProperty(d, ed.selection, 'v5x', '60', (s) => ed.evalExpr(s));
        expect(at(d, e().v[4] ?? 0).x).toBe(60);
        expect(arcMiss(d, e())).toBeLessThan(1e-9);
    });

    it('a dragged center slides along the middle of its chord; the ends stay', () => {
        const { ed, e } = editor(200);
        const d = ed.drawing, g = e().segs[3];
        if (g?.k !== 'arc') throw new Error('not an arc');
        const s0 = at(d, e().v[3] ?? 0), t0 = at(d, e().v[4] ?? 0);
        ed.setSelection([e().id]);
        ed.editNodes();
        const s = ed.view.toScreen(at(d, g.c));
        ed.pointerMove(s.x, s.y);
        ed.pointerDown(s.x, s.y, 0, NO);
        ed.pointerMove(s.x + 30, s.y + 10);
        ed.pointerUp(s.x + 30, s.y + 10, 0, NO);
        expect(at(d, e().v[3] ?? 0)).toEqual(s0);
        expect(at(d, e().v[4] ?? 0)).toEqual(t0);
        expect(at(d, g.c)).not.toEqual(s0);
        expect(arcMiss(d, e())).toBeLessThan(1e-9);
    });

    it('with a constraint the outline goes to the solver; one too big for it is restarted, not broken', async () => {
        const { ed, e } = editor(200);
        const d = ed.drawing, [a, , b] = e().segs;
        if (!a || !b) throw new Error('no segment');
        let msg = '';
        try {
            d.transact('c', (tx) => { tx.addConstraint({ type: 'eq', e1: a.id, e2: b.id }); });
        } catch (err) {
            msg = err instanceof Error ? err.message : String(err);
        }
        expect(msg).toBe(new SolverCrash().message);
        await solver.restarted();
        // The new solver works: a small constrained drawing solves
        const small = editor(8);
        small.ed.drawing.transact('c', (tx) => { tx.addConstraint({ type: 'eq', e1: small.e().segs[0]?.id ?? 0, e2: small.e().segs[2]?.id ?? 0 }); });
        expect(small.ed.solve.analysis?.ok).toBe(true);
    });
});
