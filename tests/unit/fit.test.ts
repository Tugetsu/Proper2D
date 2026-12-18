// Simplify with an allowance (owner 2026-12-18): fewer lines, arcs or curves that stay within the
// allowance of the old path, corners kept, smooth joints, applied in one undo step.

import { describe, expect, it } from 'vitest';
import { Editor } from '../../src/app/editor';
import { simplifyApply, simplifyPlan, type SimplifyValues } from '../../src/app/simplifyCmd';
import { Drawing } from '../../src/core/drawing';
import { fitParts, fitPath, pathDeviation, type FitKind, type FitPath } from '../../src/core/fit';
import { partStart, type PathPart } from '../../src/core/geom';
import { polyParts } from '../../src/core/poly';
import { applyFit, fitPolylinePath } from '../../src/core/polyedit';
import type { Id, PolylineEnt, Pt } from '../../src/core/types';
import { addPolyline } from '../../src/tools/create';

const DEG = Math.PI / 180;

// A repeatable wobble of a traced outline, within +-amp.
function noise(seed: number, amp: number): () => number {
    let s = seed;
    return () => {
        s = (s * 1103515245 + 12345) % 2147483648;
        return (s / 2147483648 * 2 - 1) * amp;
    };
}

const circlePts = (r: number, n: number, amp = 0, seed = 1): Pt[] => {
    const z = noise(seed, amp);
    return Array.from({ length: n }, (_, i) => {
        const a = 2 * Math.PI * i / n, rr = r + z();
        return { x: rr * Math.cos(a), y: rr * Math.sin(a) };
    });
};

// A rectangle traced every `step` mm, with a wobble.
function rectPts(w: number, h: number, step: number, amp = 0): Pt[] {
    const z = noise(7, amp), out: Pt[] = [];
    const corners = [{ x: 0, y: 0 }, { x: w, y: 0 }, { x: w, y: h }, { x: 0, y: h }];
    corners.forEach((a, k) => {
        const b = corners[(k + 1) % 4] ?? a, n = Math.round(Math.hypot(b.x - a.x, b.y - a.y) / step);
        for (let i = 0; i < n; i++) {
            const t = i / n, nx = -(b.y - a.y), ny = b.x - a.x, l = Math.hypot(nx, ny), e = i === 0 ? 0 : z();
            out.push({ x: a.x + (b.x - a.x) * t + nx / l * e, y: a.y + (b.y - a.y) * t + ny / l * e });
        }
    });
    return out;
}

const segs = (pts: readonly Pt[], closed: boolean): PathPart[] => {
    const out: PathPart[] = [];
    const n = closed ? pts.length : pts.length - 1;
    for (let i = 0; i < n; i++) out.push({ k: 'seg', a: pts[i] ?? { x: 0, y: 0 }, b: pts[(i + 1) % pts.length] ?? { x: 0, y: 0 } });
    return out;
};

// Largest kink between pieces (degrees); the joint at the start too when closed.
function kinks(parts: readonly PathPart[], closed: boolean): number[] {
    const dirOut = (p: PathPart): Pt => (p.k === 'seg' ? { x: p.b.x - p.a.x, y: p.b.y - p.a.y } : p.k === 'cubic' ? { x: p.p1.x - p.p0.x, y: p.p1.y - p.p0.y }
        : (() => { const a = p.rev ? p.a0 + p.sweep : p.a0, s = p.rev ? -1 : 1; return { x: -Math.sin(a) * s, y: Math.cos(a) * s }; })());
    const dirIn = (p: PathPart): Pt => (p.k === 'seg' ? { x: p.b.x - p.a.x, y: p.b.y - p.a.y } : p.k === 'cubic' ? { x: p.p3.x - p.p2.x, y: p.p3.y - p.p2.y }
        : (() => { const a = p.rev ? p.a0 : p.a0 + p.sweep, s = p.rev ? -1 : 1; return { x: -Math.sin(a) * s, y: Math.cos(a) * s }; })());
    const out: number[] = [];
    for (let i = 0; i < parts.length - (closed ? 0 : 1); i++) {
        const a = parts[i], b = parts[(i + 1) % parts.length];
        if (!a || !b) continue;
        const u = dirIn(a), v = dirOut(b);
        out.push(Math.abs(Math.atan2(u.x * v.y - u.y * v.x, u.x * v.x + u.y * v.y)) / DEG);
    }
    return out;
}

const fit = (pts: readonly Pt[], closed: boolean, tol: number, kind: FitKind, smooth = true, corner = 30): { f: FitPath; parts: PathPart[]; dev: number } => {
    const old = segs(pts, closed), f = fitPath(old, closed, { tol, kind, corner: corner * DEG, smooth }), parts = fitParts(f);
    return { f, parts, dev: pathDeviation(old, parts, tol / 100) };
};

describe('fitting', () => {
    it('a traced circle becomes a few arcs within the allowance, smooth all round', () => {
        const pts = circlePts(20, 500, 0.01);
        const free = fit(pts, true, 0.05, 'arcs', false), smooth = fit(pts, true, 0.05, 'arcs', true);
        expect(free.parts.length).toBeLessThanOrEqual(6);
        expect(free.parts.every((p) => p.k === 'arc')).toBe(true);
        expect(free.dev).toBeLessThanOrEqual(0.05);
        expect(smooth.parts.length).toBeLessThanOrEqual(24); // Pairs of arcs
        expect(smooth.dev).toBeLessThanOrEqual(0.05);
        expect(Math.max(...kinks(smooth.parts, true))).toBeLessThan(0.01);
        // The new path is closed: it ends where it starts
        const last = smooth.f.pieces[smooth.f.pieces.length - 1];
        expect(Math.hypot((last?.b.x ?? 0) - smooth.f.start.x, (last?.b.y ?? 0) - smooth.f.start.y)).toBeLessThan(1e-9);
    });

    it('every result stays within the allowance: kinds, allowances, open and closed paths', () => {
        const shapes: [Pt[], boolean][] = [[circlePts(15, 300, 0.03, 3), true], [rectPts(40, 25, 0.5, 0.02), true],
            [circlePts(30, 400, 0.02, 5).slice(0, 250), false]];
        for (const [pts, closed] of shapes) {
            for (const kind of ['lines', 'arcs', 'curves'] as FitKind[]) {
                for (const tol of [0.01, 0.05, 0.2]) {
                    for (const smooth of kind === 'arcs' ? [false, true] : [false]) {
                        const r = fit(pts, closed, tol, kind, smooth);
                        expect(r.dev, kind + ' ' + String(tol) + (smooth ? ' smooth' : '')).toBeLessThanOrEqual(tol);
                        expect(r.parts.length).toBeLessThanOrEqual(closed ? pts.length : pts.length - 1); // Never more
                    }
                }
            }
        }
    });

    it('corners sharper than the corner angle stay corners, in spite of the wobble of a trace', () => {
        const pts = rectPts(40, 25, 0.5, 0.01);
        for (const kind of ['lines', 'arcs', 'curves'] as FitKind[]) {
            const r = fit(pts, true, 0.05, kind);
            const sharp = kinks(r.parts, true).filter((k) => k > 30);
            expect(sharp, kind).toHaveLength(4);
            for (const c of [{ x: 40, y: 0 }, { x: 40, y: 25 }, { x: 0, y: 25 }]) {
                const near = r.parts.some((p) => { const s = partStart(p); return Math.hypot(s.x - c.x, s.y - c.y) < 0.05; });
                expect(near, kind + ' corner ' + String(c.x) + ',' + String(c.y)).toBe(true);
            }
        }
        // Lines only: the four sides
        expect(fit(pts, true, 0.05, 'lines').parts).toHaveLength(4);
        // A corner angle above 90 degrees rounds nothing off, but keeps no corner either: still within the allowance
        expect(fit(pts, true, 0.05, 'arcs', true, 120).dev).toBeLessThanOrEqual(0.05);
    });

    it('curves meet without kinks between corners; an open path keeps its ends', () => {
        const pts = circlePts(25, 360, 0.01, 9).slice(30, 300);
        const r = fit(pts, false, 0.02, 'curves');
        expect(r.parts.every((p) => p.k === 'cubic')).toBe(true);
        expect(Math.max(...kinks(r.parts, false))).toBeLessThan(0.01);
        const first = r.parts[0], last = r.parts[r.parts.length - 1];
        expect(first?.k === 'cubic' && first.p0).toEqual(pts[0]);
        expect(last?.k === 'cubic' && last.p3).toEqual(pts[pts.length - 1]);
    });

    it('old arcs and curves are measured along their shape, not only at their ends', () => {
        const d = new Drawing();
        // A closed polyline of two half circles (bulge 1): one circle of radius 10
        const id = d.transact('p', (tx) => addPolyline(tx, [{ x: -10, y: 0 }, { x: 10, y: 0 }], [1, 1], true));
        const e = d.entity(id) as PolylineEnt;
        const f = fitPolylinePath(d, e, { tol: 0.01, kind: 'lines', corner: 30 * DEG, smooth: false });
        expect(f.pieces.length).toBeGreaterThan(20); // A circle of lines: many of them
        expect(pathDeviation(polyParts(d, e), fitParts(f), 0.0001)).toBeLessThanOrEqual(0.01);
    });
});

describe('applying', () => {
    function traced(d: Drawing): Id {
        const pts = circlePts(20, 400, 0.01);
        return d.transact('p', (tx) => addPolyline(tx, pts, pts.map(() => 0), true));
    }

    it('replaces the polyline in one undo step, its constraints go; or keeps it and adds a new one', () => {
        const d = new Drawing();
        const id = traced(d);
        const e = d.entity(id) as PolylineEnt;
        const seg = e.segs[0]?.id ?? 0;
        d.transact('c', (tx) => { tx.addConstraint({ type: 'hor', l: seg }); });
        const f = fitPolylinePath(d, e, { tol: 0.05, kind: 'arcs', corner: 30 * DEG, smooth: true });
        d.transact('fit', (tx) => { applyFit(tx, id, f, false); });
        const now = d.entity(id) as PolylineEnt;
        expect(now.segs.length).toBe(f.pieces.length);
        expect(now.v.length).toBe(f.pieces.length); // Closed: as many vertices as segments
        expect(d.constraints()).toHaveLength(0);
        expect(d.points.size).toBeLessThan(100); // The old vertices are gone
        d.undo();
        expect((d.entity(id) as PolylineEnt).segs).toHaveLength(400);
        expect(d.constraints()).toHaveLength(1);
        let made = 0;
        d.transact('fit', (tx) => { made = applyFit(tx, id, f, true); });
        expect(made).not.toBe(id);
        expect((d.entity(id) as PolylineEnt).segs).toHaveLength(400);
        expect((d.entity(made) as PolylineEnt).segs).toHaveLength(f.pieces.length);
    });

    it('the dialog values: the note tells the counts and the difference; allowance 0 merges only exact ones', () => {
        const ed = new Editor();
        const id = traced(ed.drawing);
        const v: SimplifyValues = { tol: '0.05', kind: 'arcs', corner: '30', smooth: false, keep: false };
        const plan = simplifyPlan(ed, [id], v);
        if (typeof plan === 'string') throw new Error(plan);
        expect(plan.note).toMatch(/^1 polyline, 400 segments \u2192 \d+ \(\d+ arcs(, \d+ lines)?\)\. Largest difference 0\.0\d\d mm\.$/);
        expect(simplifyPlan(ed, [id], { ...v, tol: '-1' })).toBe('The allowance must be 0 or more');
        expect(simplifyPlan(ed, [id], { ...v, corner: 'x+' })).toMatch(/./);
        expect(simplifyApply(ed, [id], plan, false)).toBe(true);
        expect((ed.drawing.entity(id) as PolylineEnt).segs.length).toBeLessThanOrEqual(6);
        expect([...ed.selection]).toEqual([id]);
        // Allowance 0: four collinear pieces become one, nothing else changes
        const id2 = ed.drawing.transact('p', (tx) => addPolyline(tx, [{ x: 0, y: 0 }, { x: 1, y: 0 }, { x: 2, y: 0 }, { x: 2, y: 5 }], [0, 0, 0], false));
        const p0 = simplifyPlan(ed, [id2], { ...v, tol: '0' });
        if (typeof p0 === 'string') throw new Error(p0);
        expect(p0.note).toContain('Allowance 0');
        simplifyApply(ed, [id2], p0, false);
        expect((ed.drawing.entity(id2) as PolylineEnt).segs).toHaveLength(2);
    });
});
