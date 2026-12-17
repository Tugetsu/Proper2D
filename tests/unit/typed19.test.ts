// Phase 19: every value typed while drawing becomes a dimension, for all objects.

import { beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { Editor, type Mods } from '../../src/app/editor';
import { isDim, measureDim, type Constraint } from '../../src/core/constraints';
import { loadPlaneGcs } from '../../src/solver/planegcs';
import { Solver } from '../../src/solver/system';
import { addCircle, addLine } from '../../src/tools/create';
import { applyProperty } from '../../src/app/properties';
import { SHAPE } from '../../src/tools/poly';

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
    Object.assign(SHAPE, { cons: true, round: 0, n: 6, starN: 5, ratio: 0.5, w: 100, h: 50, angle: 0, ax: 0, ay: 0 });
});

const move = (x: number, y: number): void => { const s = ed.view.toScreen({ x, y }); ed.pointerMove(s.x, s.y, NO); };
function click(x: number, y: number): void {
    const s = ed.view.toScreen({ x, y });
    move(x, y);
    ed.pointerDown(s.x, s.y, 0, NO);
    ed.pointerUp(s.x, s.y, 0, NO);
}
// Values typed in the boxes of the step, then Enter; the cursor is at x, y.
function type(x: number, y: number, v: Record<string, string>): void {
    move(x, y);
    for (const [k, t] of Object.entries(v)) expect(ed.setInput(k, t), k).toBe(true);
    ed.inputEnter();
}
const opts = (v: Record<string, string>): void => { for (const [k, t] of Object.entries(v)) expect(ed.setBoxOption(k, t), k).toBeNull(); };
const cons = (): Readonly<Constraint>[] => [...ed.drawing.constraints()];
// Every dimension as "type expression", sorted; each one measures what it says, nothing is
// redundant and nothing was refused.
function dims(): string[] {
    const out = cons().filter(isDim).map((c) => {
        const off = measureDim(ed.drawing, c) - ed.evalExpr(c.expr);
        expect(Math.abs(c.type.startsWith('ang') ? Math.sin(off * Math.PI / 360) : off), c.type + ' ' + c.expr).toBeLessThan(1e-6);
        return c.type + ' ' + c.expr;
    });
    expect([ed.solve.analysis?.ok, ed.solve.analysis?.redundant.size]).toEqual([true, 0]);
    expect(ed.messages.filter((m) => m.level === 'error' || m.text.includes('could not')).map((m) => m.text)).toEqual([]);
    return out.sort();
}
const count = (t: string): number => cons().filter((c) => c.type === t).length;

describe('rectangles', () => {
    it('by size: width and height; turned: the angle too', () => {
        ed.runCommand('rs');
        click(0, 0);
        expect(dims()).toEqual(['dist 100', 'dist 50']);
        expect(ed.solve.analysis?.dof).toBe(2);
        opts({ w: '40', h: '20', angle: '30' });
        click(0, -80);
        expect(dims()).toEqual(['angx 30', 'dist 100', 'dist 20', 'dist 40', 'dist 50']);
        expect(ed.solve.analysis?.dof).toBe(4);
    });

    it.each([['0', 'rs'], ['30', 'rs'], ['90', 'rs']])('rounded, at %s degrees: size between the sides, radius on one corner', (angle) => {
        ed.runCommand('rs');
        opts({ w: '40', h: '20', angle, round: '3' });
        click(0, 0);
        const size = angle === '30' ? ['angx 30', 'lldist 20', 'lldist 40', 'rad 3'] : angle === '0' ? ['hdist 40', 'rad 3', 'vdist 20'] : ['hdist 20', 'rad 3', 'vdist 40'];
        expect(dims()).toEqual(size);
        expect(ed.solve.analysis?.dof).toBe(2);
        expect(count('eq')).toBe(3);
        const r = cons().find((c) => c.type === 'rad');
        ed.drawing.transact('r', (tx) => { tx.updateConstraint(r?.id ?? 0, { expr: '5' }); });
        const e = [...ed.drawing.entities()][0];
        const radii = e?.type === 'polyline' ? e.segs.flatMap((g, i) => {
            const c = g.k === 'arc' ? ed.drawing.point(g.c) : undefined, p = ed.drawing.point(e.v[i] ?? 0);
            return c && p ? [Math.hypot(p.x - c.x, p.y - c.y)] : [];
        }) : [];
        expect(radii.map((x) => Math.round(x * 1e6) / 1e6)).toEqual([5, 5, 5, 5]);
    });

    it('by corners: what is typed, and the corner radius', () => {
        ed.runCommand('re');
        opts({ round: '2' });
        click(0, 0);
        type(30, 20, { w: '50' });
        expect(dims()).toEqual(['hdist 50', 'rad 2']);
        click(0, -50);
        type(-30, -80, { w: '25', h: '15' }); // Towards the left and down
        expect(dims()).toEqual(['hdist 25', 'hdist 50', 'rad 2', 'rad 2', 'vdist 15']);
    });

    it('by 3 points: side, its angle and the height', () => {
        ed.runCommand('r3');
        click(0, 0);
        type(20, 5, { length: '40', angle: '20' });
        type(0, -30, { h: '15' });
        expect(dims()).toEqual(['angx 20', 'dist 15', 'dist 40']);
        expect(ed.solve.analysis?.dof).toBe(2);
    });

    it('with parameters, and none with Constraints off', () => {
        ed.setParam('B', '35');
        ed.runCommand('rs');
        opts({ w: 'B', h: 'B/2' });
        click(0, 0);
        expect(dims()).toEqual(['dist B', 'dist B/2']);
        ed.setToolOption('cons', 'off');
        click(0, 80);
        expect(dims()).toEqual(['dist B', 'dist B/2']);
    });
});

describe('polygons and stars', () => {
    it.each([['pg1', ['angx 20', 'rad 15']], ['pg3', ['angx 20', 'pldist 15']]])('%s: radius and angle', (cmd, want) => {
        ed.runCommand(cmd);
        click(0, 0);
        type(10, 10, { radius: '15', angle: '20' });
        expect(dims()).toEqual(want);
        expect(ed.solve.analysis?.dof).toBe(2);
    });
    it.each(['pg1', 'pg3'])('%s: an angle along an axis needs no line', (cmd) => {
        ed.runCommand(cmd);
        click(0, 0);
        type(10, 10, { radius: '15', angle: '90' });
        expect(dims()).toHaveLength(1);
        expect([...ed.drawing.entities()].filter((e) => e.type === 'polyline' && !e.closed)).toHaveLength(0);
        expect(ed.solve.analysis?.dof).toBe(2);
    });
    it('pg2: side and its angle', () => {
        ed.runCommand('pg2');
        click(0, 0);
        type(10, 10, { length: '12', angle: '10' });
        expect(dims()).toEqual(['angx 10', 'dist 12']);
        expect(ed.solve.analysis?.dof).toBe(2);
    });
    it('star: outer and inner radius', () => {
        ed.runCommand('pt');
        opts({ ratio: '0.4' });
        click(0, 0);
        type(10, 10, { radius: '20', angle: '15' });
        expect(dims()).toEqual(['angx 15', 'rad 20', 'rad 8']);
        expect(ed.solve.analysis?.dof).toBe(2);
    });
});

describe('circles, arcs, lines', () => {
    it('circle by radius and by diameter', () => {
        ed.runCommand('cr');
        opts({ r: '12' });
        click(0, 0);
        ed.runCommand('ca');
        click(50, 0);
        expect(dims()).toEqual(['dia 20', 'rad 12']);
    });
    it('line of a length and an angle; level lines', () => {
        ed.runCommand('la');
        opts({ l: '30', a: '25' });
        click(0, 0);
        ed.runCommand('lh');
        opts({ l: '22' });
        click(0, 50);
        expect(dims()).toEqual(['angx 25', 'dist 22', 'dist 30']);
        expect(count('hor')).toBe(1);
    });
    it.each(['ccw', 'cw'])('arc (%s): radius, start and end angle', (dir) => {
        ed.runCommand('ar');
        ed.setToolOption('dir', dir);
        click(0, 0);
        type(10, 3, { radius: '20', start: '25' });
        type(-5, 10, { end: '130' });
        expect(dims()).toEqual(['angx 130', 'angx 25', 'rad 20']);
        expect(ed.solve.analysis?.dof).toBe(2);
    });
    it('polyline arcs by radius', () => {
        ed.runCommand('py');
        ed.setToolOption('mode', 'radius');
        opts({ radius: '18' });
        click(0, 0);
        click(20, 5);
        ed.enter();
        ed.runCommand('py');
        ed.setToolOption('mode', 'line');
        expect(dims()).toEqual(['rad 18']);
    });
});

describe('the properties panel', () => {
    it('changes the dimension that holds the size', () => {
        const only = (): number => [...ed.drawing.entities()].at(-1)?.id ?? 0;
        const set = (key: string, v: string): void => { applyProperty(ed.drawing, new Set([only()]), key, v, (s) => ed.evalExpr(s)); };
        ed.setParam('W', '6');
        ed.runCommand('cr');
        click(0, 0);
        set('radius', 'W+1');
        expect(dims()).toEqual(['rad W+1']);
        set('diameter', '30');
        expect(dims()).toEqual(['rad 15']);
        ed.drawing.undo();
        ed.drawing.undo();
        ed.drawing.undo();
        ed.runCommand('la');
        opts({ l: '30', a: '25' });
        click(0, 0);
        set('length', '40');
        set('angle', '50');
        expect(dims()).toEqual(['angx 50', 'dist 40']);
        ed.setSelection([only()]);
        ed.runCommand('er');
        ed.runCommand('ei');
        click(0, 0);
        set('rb', '7');
        set('ra', '33');
        expect(dims()).toEqual(['dist 33', 'minr 7']);
    });
});

describe('ellipses', () => {
    it.each([['12', ['angx 20', 'dist 30', 'minr 12']], ['45', ['angx 110', 'dist 45', 'minr 30']]])('center and axes, second radius %s', (r2, want) => {
        ed.runCommand('ep');
        click(0, 0);
        type(10, 5, { length: '30', angle: '20' });
        type(-10, 20, { radius2: r2 });
        expect(dims()).toEqual(want);
        expect(ed.solve.analysis?.dof).toBe(2);
    });
    it('by radii and by diameters', () => {
        ed.runCommand('ei');
        click(0, 0);
        expect(dims()).toEqual(['dist 20', 'minr 10']);
        expect(ed.solve.analysis?.dof).toBe(2);
        ed.runCommand('ed');
        opts({ dx: '10', dy: '30' });
        click(60, 0);
        expect(dims()).toEqual(['dist 15', 'dist 20', 'minr 10', 'minr 5']);
        expect(count('horp') + count('verp')).toBe(2);
    });
    it('ellipse arc keeps its radii', () => {
        ed.runCommand('ea');
        click(0, 0);
        type(10, 5, { length: '30' });
        type(-10, 20, { radius2: '12' });
        click(30, 5);
        click(-10, 20);
        expect(dims()).toEqual(['dist 30', 'minr 12']);
    });
});

describe('lines, arcs and circles made from others', () => {
    const run = (cmd: string, o: Record<string, string>, clicks: [number, number][]): string[] => {
        ed.runCommand(cmd);
        opts(o);
        for (const [x, y] of clicks) click(x, y);
        return dims();
    };
    beforeEach(() => {
        ed.drawing.transact('base', (tx) => {
            addLine(tx, { x: -60, y: 0 }, { x: 60, y: 5 });
            addCircle(tx, { x: 0, y: 50 }, 15);
        });
    });
    const L: [number, number] = [0, 2.5], C: [number, number] = [15, 50];

    it('parallel at a distance, orthogonal, relative angle, bisector', () => {
        expect(run('lp', { d: '12' }, [L, [0, 14]])).toEqual(['lldist 12']);
        expect(run('ln', { len: '33' }, [[20, 3.3333]])).toEqual(['dist 33', 'lldist 12']);
    });
    it.each([[8], [-8]])('relative angle, the side at %i', (s) => {
        expect(run('lr', { a: '40', len: '25' }, [L, [s, 2.5 + s]])).toEqual(['ang 40', 'dist 25']);
    });
    it('bisector', () => {
        ed.drawing.transact('l', (tx) => { addLine(tx, { x: -60, y: -20 }, { x: 40, y: -60 }); });
        expect(run('lb', { len: '30' }, [L, [-10, -40], [-150, 0]])).toEqual(['dist 30']);
    });
    it('arcs through two points: radius, angle, length, height', () => {
        const at: [number, number][] = [[0, -20], [30, -20], [15, -60]];
        expect(run('ad', { r: '25' }, at)).toEqual(['rad 25']);
        for (const [cmd, o, d] of [['a2', { a: '100' }, 'ang 100'], ['al', { l: '40' }, 'arclen 40'], ['ah', { h: '6' }, 'lcdist 6'], ['ah', { h: '25' }, 'lcdist 25']] as const) {
            ed.drawing.undo();
            expect(run(cmd, o, at), cmd).toEqual([d]);
        }
    });
    it('circles and arcs around the same center, a distance apart', () => {
        expect(run('cc', { d: '4' }, [C, [20, 50]])).toEqual(['ccdist 4']);
        const c = [...ed.drawing.entities()].filter((e) => e.type === 'circle');
        expect(c.map((e) => Math.round(e.r * 1e6) / 1e6)).toEqual([15, 19]);
        expect(new Set(c.map((e) => e.c)).size).toBe(1);
        const id = cons().find((x) => x.type === 'ccdist')?.id ?? 0;
        ed.drawing.transact('v', (tx) => { tx.updateConstraint(id, { expr: '7' }); });
        expect(dims()).toEqual(['ccdist 7']);
        const r = [...ed.drawing.entities()].flatMap((e) => (e.type === 'circle' ? [{ r: e.r, p: ed.drawing.point(e.c) }] : []))[1];
        const x = (r?.p?.x ?? 0) + (r?.r ?? 0), y = r?.p?.y ?? 0;
        expect(run('ao', { d: '3' }, [[x, y], [x + 5, y]])).toEqual(['ccdist 3', 'ccdist 7']);
    });
    it('circles with a radius', () => {
        expect(run('cd', { r: '20' }, [[-50, -30], [-30, -30], [-40, -60]])).toEqual(['rad 20']);
        expect(run('ctp', { r: '12' }, [L, [40, 20], [60, 15]])).toEqual(['rad 12', 'rad 20']);
    });
});
