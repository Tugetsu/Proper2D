// Phase 12 info tools: position IO, relative IV, polar IL / IT, distance IP / IE / IN,
// angle IA, total length IS, polygon area IR, circle / arc area IC, polyline area II.

import { beforeEach, describe, expect, it } from 'vitest';
import { Editor, type Mods } from '../../src/app/editor';
import { shapeDistance, shapeLength } from '../../src/core/measure';
import type { Id } from '../../src/core/types';

const NO: Mods = { shift: false, ctrl: false, alt: false };
let ed: Editor;
beforeEach(() => {
    ed = new Editor();
    ed.view.setSize(1000, 800);
    ed.view.scale = 1;
    ed.view.cx = 0;
    ed.view.cy = 0;
    ed.solve.auto = { coincident: false, on: false, mid: false, hv: false };
});
const cmd = (...lines: string[]): void => { for (const l of lines) ed.submit(l); };
function click(x: number, y: number): void {
    const s = ed.view.toScreen({ x, y });
    ed.pointerMove(s.x, s.y);
    ed.pointerDown(s.x, s.y, 0, NO);
    ed.pointerUp(s.x, s.y, 0, NO);
}
const last = (): string => ed.messages.at(-1)?.text ?? '';
// Pick tools that repeat log the result, then the first prompt again.
const result = (): string => ed.messages.at(-2)?.text ?? '';
const all = (): Id[] => [...ed.drawing.entities()].map((e) => e.id);

describe('point info tools', () => {
    it('IO, IV, IL, IT report a point; the tool repeats', () => {
        cmd('rz', '10,10');
        cmd('io', '30,40');
        expect(last()).toBe('Position: X 30, Y 40');
        cmd('-5,2');
        expect(last()).toBe('Position: X -5, Y 2');
        cmd('iv', '30,40');
        expect(last()).toBe('Relative position: @20, 30 from the relative zero');
        cmd('il', '30,40');
        expect(last()).toBe('Polar position: 50 < 53.13\u00b0 from the origin');
        cmd('it', '13,6');
        expect(last()).toBe('Relative polar position: @5 < 306.87\u00b0 from the relative zero');
    });

    it('IP distance with dX, dY and angle', () => {
        cmd('ip', '0,0', '30,-40');
        expect(last()).toBe('Distance: 50 (dX 30, dY -40, angle 306.87\u00b0)');
    });

    it('IR polygon area: Enter ends; fewer than 3 points refused', () => {
        cmd('ir', '0,0', '40,0');
        ed.enter();
        expect(last()).toBe('Give at least 3 points');
        cmd('40,30', '0,30');
        ed.enter();
        expect(last()).toBe('Polygon area: area 1200, perimeter 140 (4 points)');
    });
});

describe('entity info tools', () => {
    it('IE: entity, then a point; IN between entities; touching gives 0', () => {
        cmd('li', '0,0', '100,0', '', '');
        cmd('ci', '50,50', '10');
        cmd('ie');
        click(30, 0);
        cmd('20,25');
        expect(last()).toBe('Distance entity to point: 25 (nearest point X 20, Y 0)');
        cmd('-30,-40'); // Back at the entity step: this click picks nothing
        expect(last()).toBe('Select an entity');
        ed.escape();
        cmd('in');
        click(70, 0);
        click(60, 50);
        expect(result()).toBe('Distance between entities: 40 (from X 50, Y 0 to X 50, Y 40)');
        cmd('ci', '50,10', '10');
        cmd('in');
        click(70, 0);
        click(60, 10);
        expect(result()).toMatch(/^Distance between entities: 0 \(they touch or cross at X 50, Y 0\)$/);
    });

    it('IA angle between two lines (acute and the other)', () => {
        cmd('li', '0,0', '100,0', '', '');
        cmd('li', '0,10', '100,110', '', '');
        cmd('ia');
        click(50, 0);
        click(50, 60);
        expect(result()).toBe('Angle: 45\u00b0 (other angle 135\u00b0)');
        cmd('li', '0,0', '-10,100', '', '');
        cmd('ia');
        click(50, 0);
        click(-5, 50);
        expect(result()).toBe('Angle: 84.289\u00b0 (other angle 95.711\u00b0)');
    });

    it('IC circle and arc; II closed and open polylines', () => {
        cmd('ci', '0,0', '10');
        cmd('ic');
        click(10, 0);
        expect(result()).toBe('Circle / arc area: area 314.159, circumference 62.832, radius 10');
        cmd('ar', '100,0', '110,0', '90,0'); // Half circle (center, start, end)
        cmd('ic');
        click(100, 10);
        expect(result()).toBe('Circle / arc area: sector area 157.08, segment area 157.08, arc length 31.416, radius 10');
        cmd('re', '200,0', '240,30');
        cmd('ii');
        click(220, 0);
        expect(result()).toBe('Polyline area: area 1200, perimeter 140');
        cmd('py', '300,0', '340,0', '340,30', '');
        cmd('ii');
        click(320, 0);
        expect(result()).toBe('Polyline area: area 600, length 70 (open: closed by a straight line for the area)');
    });

    it('IS sums the lengths of the selection; texts are skipped', () => {
        cmd('li', '0,0', '30,40', '', '');
        cmd('ci', '0,0', '10');
        cmd('re', '200,0', '240,30');
        cmd('te', 'abc', '0,-50');
        ed.setSelection(all());
        cmd('is');
        expect(last()).toBe('Total length: ' + ed.formatLength(50 + 20 * Math.PI + 140) + ' (3 objects, 1 without a length skipped)');
        ed.setSelection([]);
        cmd('is');
        expect(last()).toBe('Select lines, arcs, circles, ellipses, splines or polylines first');
    });
});

describe('measure core', () => {
    it('shortest distance between a circle and an ellipse arc / a cubic', () => {
        const r = shapeDistance({ k: 'circle', c: { x: 0, y: 0 }, r: 5 },
            { k: 'ell', c: { x: 20, y: 0 }, a: 10, b: 3, rot: Math.PI / 2, t0: 0, sweep: 2 * Math.PI });
        expect(r.d).toBeCloseTo(12, 9); // Nearest at (17, 0)
        const c = shapeDistance({ k: 'seg', a: { x: 0, y: 0 }, b: { x: 10, y: 0 } },
            { k: 'cubic', p0: { x: 0, y: 5 }, p1: { x: 3, y: 2 }, p2: { x: 7, y: 2 }, p3: { x: 10, y: 5 } });
        expect(c.d).toBeCloseTo(2.75, 9); // Lowest point of the symmetric cubic at t = 0.5
        expect(shapeLength({ k: 'arc', c: { x: 0, y: 0 }, r: 2, a0: 0, sweep: Math.PI })).toBeCloseTo(2 * Math.PI, 12);
    });
});
