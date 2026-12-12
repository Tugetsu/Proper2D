// Phase 6 snaps: reference SR, distance SD, one-shot snaps SN SH SY SX SO PX, lock snap SQ,
// restriction angle/length EL, lock relative zero RL.

import { beforeEach, describe, expect, it } from 'vitest';
import { Editor, type Mods } from '../../src/app/editor';
import { P } from '../../src/core/entities';
import type { Entity, Pt } from '../../src/core/types';
import { restrict } from '../../src/snap/restrict';
import { snap, type SnapMode } from '../../src/snap/snap';
import { addArc, addCircle, addLine } from '../../src/tools/create';

const NO: Mods = { shift: false, ctrl: false, alt: false };
let ed: Editor;
beforeEach(() => {
    ed = new Editor();
    ed.view.setSize(1000, 800);
    ed.view.scale = 4;
    ed.view.cx = 20;
    ed.view.cy = 20;
    ed.setSnapMode('free');
});

const cmd = (...lines: string[]): void => { for (const l of lines) ed.submit(l); };
function hover(x: number, y: number): void {
    const s = ed.view.toScreen({ x, y });
    ed.pointerMove(s.x, s.y);
}
function click(x: number, y: number): void {
    const s = ed.view.toScreen({ x, y });
    ed.pointerMove(s.x, s.y);
    ed.pointerDown(s.x, s.y, 0, NO);
    ed.pointerUp(s.x, s.y, 0, NO);
}
const lines = (): [Pt, Pt][] => [...ed.drawing.entities()]
    .filter((e): e is Extract<Entity, { type: 'line' }> => e.type === 'line')
    .map((e) => [P(ed.drawing, e.p1), P(ed.drawing, e.p2)]);
const near = (a: Pt | undefined, b: Pt): void => {
    expect(a?.x).toBeCloseTo(b.x, 6);
    expect(a?.y).toBeCloseTo(b.y, 6);
};
const errors = (): string[] => ed.messages.filter((m) => m.level === 'error').map((m) => m.text);
const at = (mode: SnapMode, x: number, y: number, distance?: number): Pt => snap({
    drawing: ed.drawing, cursor: { x, y }, mode, radius: 2, gridSpacing: 10, base: null, snappable: () => true, distance,
}).p;

describe('persistent snaps SR and SD', () => {
    it('SR snaps to end, middle, center and quadrant points', () => {
        ed.drawing.transact('c', (tx) => {
            addCircle(tx, { x: 0, y: 0 }, 10);
            addLine(tx, { x: 30, y: 0 }, { x: 50, y: 0 });
        });
        near(at('refpoints', 10.6, 0.4), { x: 10, y: 0 });
        near(at('refpoints', 0.5, -9.5), { x: 0, y: -10 });
        near(at('refpoints', 0.3, 0.2), { x: 0, y: 0 });
        near(at('refpoints', 39.4, 0.5), { x: 40, y: 0 });
        near(at('refpoints', 49.5, 0.5), { x: 50, y: 0 });
    });

    it('SD snaps at the set distance from the nearer end, on lines and arcs; snapdist sets it', () => {
        ed.drawing.transact('l', (tx) => {
            addLine(tx, { x: 0, y: 0 }, { x: 40, y: 0 });
            addArc(tx, { x: 0, y: 50 }, 10, 0, Math.PI);
        });
        near(at('distance', 6, 1, 5), { x: 5, y: 0 });
        near(at('distance', 34, 1, 5), { x: 35, y: 0 });
        const a = 5 / 10; // 5 mm along an arc of radius 10
        near(at('distance', 9, 55, 5), { x: 10 * Math.cos(a), y: 50 + 10 * Math.sin(a) });
        cmd('snapdist=8');
        expect(ed.snapDistance).toBe(8);
        cmd('sd', 'li');
        hover(7, 1);
        near(ed.snapped?.p, { x: 8, y: 0 });
        cmd('snapdist=0');
        expect(errors().at(-1)).toMatch(/greater than 0/);
    });
});

describe('one-shot snaps', () => {
    it('SN middle and SH distance manual give one point to the tool', () => {
        cmd('li');
        click(0, 0);
        cmd('sn');
        click(10, 0);
        click(20, 10);
        expect(ed.tool?.id).toBe('li'); // Back to the line tool
        near(lines()[0]?.[1], { x: 15, y: 5 });
        ed.escape();
        cmd('li');
        click(0, 20);
        cmd('sh', '4');
        click(10, 20);
        click(10, 30);
        near(lines()[1]?.[1], { x: 10, y: 24 });
    });

    it('SY intersection manual uses the extended lines', () => {
        ed.drawing.transact('l', (tx) => {
            addLine(tx, { x: 0, y: 0 }, { x: 10, y: 0 });
            addLine(tx, { x: 20, y: 5 }, { x: 20, y: 15 });
        });
        cmd('li');
        click(0, 30);
        cmd('sy');
        click(5, 0);
        click(20, 10);
        near(lines()[2]?.[1], { x: 20, y: 0 });
    });

    it('SX coordinate, SO polar from the relative zero, PX X/Y from points', () => {
        cmd('li');
        click(3, 4);
        cmd('sx', 'x=7', 'y=8', '');
        near(lines()[0]?.[1], { x: 7, y: 8 });
        ed.escape();
        ed.setRelZero({ x: 3, y: 4 });
        cmd('li');
        click(0, 0);
        ed.setRelZero({ x: 3, y: 4 });
        cmd('so', 'r=10', 'a=90', '');
        near(lines()[1]?.[1], { x: 3, y: 14 });
        ed.escape();
        cmd('li');
        click(0, 0);
        cmd('px');
        click(5, 1);
        click(2, 9);
        near(lines()[2]?.[1], { x: 5, y: 9 });
        ed.escape();
        cmd('li');
        click(0, 0);
        cmd('px');
        click(2, 9);
        click(5, 1); // The other order gives Y/X
        near(lines()[3]?.[1], { x: 2, y: 1 });
        expect(errors()).toEqual([]);
    });

    it('needs a tool that waits for a point; Esc goes back to the tool', () => {
        cmd('sn');
        expect(errors().at(-1)).toMatch(/needs a tool/);
        cmd('li', 'sn');
        expect(ed.tool?.id).toBe('sn');
        ed.escape();
        expect(ed.tool?.id).toBe('li');
    });

    it('SQ lock snap repeats the one-shot snap until Esc', () => {
        cmd('sq', 'li', 'sn');
        click(0, 0);
        click(10, 0); // First point (5,0)
        expect(ed.tool?.id).toBe('sn');
        click(10, 0);
        click(10, 10); // Second point (10,5)
        const l = lines()[0];
        near(l?.[0], { x: 5, y: 0 });
        near(l?.[1], { x: 10, y: 5 });
        ed.escape();
        expect(ed.tool?.id).toBe('li');
        cmd('sq');
        expect(ed.snapLock).toBe(false);
    });
});

describe('restriction EL and relative zero lock RL', () => {
    it('EL rounds the angle and the length from the base', () => {
        const p = restrict({ x: 7.2, y: 6.1 }, { x: 0, y: 0 }, 'steps', { angle: Math.PI / 4, length: 5 });
        near(p, { x: 10 * Math.SQRT1_2, y: 10 * Math.SQRT1_2 });
        cmd('el', 'elangle=30', 'ellength=0', 'li');
        click(0, 0);
        hover(10, 4);
        const q = ed.snapped?.p;
        expect(Math.atan2(q?.y ?? 0, q?.x ?? 0)).toBeCloseTo(Math.PI / 6, 9);
        expect(Math.hypot(q?.x ?? 0, q?.y ?? 0)).toBeCloseTo(Math.hypot(10, 4), 9);
    });

    it('RL keeps the relative zero where it is; RZ is refused while locked', () => {
        ed.setRelZero({ x: 1, y: 2 });
        cmd('rl');
        click(30, 30); // A click in select mode would move it
        cmd('po');
        click(20, 20); // The point tool would move it
        near(ed.relZero, { x: 1, y: 2 });
        ed.escape();
        cmd('rz');
        expect(errors().at(-1)).toMatch(/locked/);
        cmd('rl');
        click(30, 30);
        near(ed.relZero, { x: 30, y: 30 });
    });
});
