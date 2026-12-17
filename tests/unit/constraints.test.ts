// Constraint and dimension commands, parameters, constraint selection (Phase 2).

import { beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { Editor, type Mods } from '../../src/app/editor';
import type { DimConstraint } from '../../src/core/constraints';
import { evalParams, renameInExpr } from '../../src/core/params';
import { applyProperty } from '../../src/app/properties';
import type { Id, LineEnt, Pt } from '../../src/core/types';
import { loadPlaneGcs } from '../../src/solver/planegcs';
import { Solver } from '../../src/solver/system';

let solver: Solver;
beforeAll(async () => { solver = new Solver(await loadPlaneGcs()); });

const NO: Mods = { shift: false, ctrl: false, alt: false };
let ed: Editor;

beforeEach(() => {
    ed = new Editor();
    ed.setSolver(solver);
    ed.view.setSize(1000, 800);
    ed.view.scale = 1;
    ed.view.cx = 0;
    ed.view.cy = 0;
    ed.solve.auto = { coincident: false, on: false, mid: false, hv: false };
});

const cmd = (...lines: string[]): void => { for (const l of lines) ed.submit(l); };
function click(x: number, y: number, mods: Mods = NO): void {
    const s = ed.view.toScreen({ x, y });
    ed.pointerMove(s.x, s.y);
    ed.pointerDown(s.x, s.y, 0, mods);
    ed.pointerUp(s.x, s.y, 0, mods);
}
const ents = (): Id[] => [...ed.drawing.entityIds()];
const line = (id: Id): { a: Pt; b: Pt; e: LineEnt } => {
    const e = ed.drawing.entity(id);
    if (e?.type !== 'line') throw new Error('not a line');
    const a = ed.drawing.point(e.p1), b = ed.drawing.point(e.p2);
    if (!a || !b) throw new Error('points');
    return { a, b, e };
};
const types = (): string[] => ed.drawing.constraints().map((c) => c.type);
const lastError = (): string => [...ed.messages].reverse().find((m) => m.level === 'error')?.text ?? '';

describe('geometric constraint commands', () => {
    it('apply to a fitting selection at once (H, parallel, perpendicular, equal, fix entity)', () => {
        cmd('li', '0,0', '50,3', '', '');
        cmd('li', '0,20', '40,30', '', '');
        cmd('li', '60,0', '65,40', '', '');
        const [l1, l2, l3] = ents();
        ed.setSelection([l1 ?? 0]);
        cmd('kh');
        expect(line(l1 ?? 0).b.y).toBeCloseTo(line(l1 ?? 0).a.y, 9);
        ed.setSelection([l1 ?? 0, l2 ?? 0]);
        cmd('kp');
        ed.setSelection([l1 ?? 0, l3 ?? 0]);
        cmd('kn');
        ed.setSelection([l2 ?? 0, l3 ?? 0]);
        cmd('ke');
        expect(types()).toEqual(['hor', 'par', 'perp', 'eq']);
        const L2 = line(l2 ?? 0), L3 = line(l3 ?? 0);
        expect(L2.b.y - L2.a.y).toBeCloseTo(0, 9);
        expect(L3.b.x - L3.a.x).toBeCloseTo(0, 9);
        expect(Math.hypot(L2.b.x - L2.a.x, L2.b.y - L2.a.y)).toBeCloseTo(Math.hypot(L3.b.x - L3.a.x, L3.b.y - L3.a.y), 9);
        // Fix entity on the horizontal line: the new constraint wins, the older ones it
        // makes redundant are disabled (owner decision 2026-12-12).
        ed.setSelection([l1 ?? 0]);
        cmd('kx');
        expect(types()).toContain('fixent');
        const off = ed.drawing.constraints().filter((c) => c.disabled).map((c) => c.type);
        expect(off.length).toBeGreaterThan(0);
        expect(ed.messages.some((m) => m.level === 'warn' && m.text.startsWith('Disabled older constraint'))).toBe(true);
    });

    it('pick tools: coincident merges points (the first one moves), point on object, midpoint, symmetric, fix', () => {
        cmd('li', '0,0', '50,0', '', '');
        cmd('li', '52,3', '80,30', '', '');
        cmd('li', '0,40', '30,40', '', '');
        const [l1, l2, l3] = ents();
        cmd('kc');
        click(52, 3); // Start of l2 ...
        click(50, 0); // ... onto the end of l1
        expect(line(l2 ?? 0).e.p1).toBe(line(l1 ?? 0).e.p2);
        expect(line(l2 ?? 0).a).toMatchObject({ x: 50, y: 0 });
        ed.escape();
        cmd('km');
        click(80, 30); // End of l2 ...
        click(15, 40); // ... at the middle of l3
        const L3 = line(l3 ?? 0);
        expect(line(l2 ?? 0).b.x).toBeCloseTo((L3.a.x + L3.b.x) / 2, 9);
        expect(line(l2 ?? 0).b.y).toBeCloseTo((L3.a.y + L3.b.y) / 2, 9);
        ed.escape();
        cmd('kf');
        click(0, 0);
        expect(types()).toEqual(['mid', 'fix']);
        ed.escape();
        // Wrong pick: message, nothing added.
        cmd('ko');
        click(500, 500);
        expect(lastError()).toMatch(/Select a point/);
        ed.escape();
    });

    it('coincident of two points of one line is refused with a message', () => {
        cmd('li', '0,0', '50,0', '', '');
        cmd('kc');
        click(0, 0);
        click(50, 0);
        expect(lastError()).toMatch(/same point twice/);
        expect(ed.drawing.points.size).toBe(2);
    });

    it('Vertical on a horizontal line: the new one wins (H disabled, line turned, length kept)', () => {
        cmd('li', '0,0', '50,0', '', '');
        const [l] = ents();
        ed.setSelection([l ?? 0]);
        cmd('kh');
        ed.setSelection([l ?? 0]);
        cmd('kv');
        expect(types()).toEqual(['hor', 'ver']);
        expect(ed.drawing.constraints().map((c) => c.disabled === true)).toEqual([true, false]);
        const L = line(l ?? 0);
        expect(L.a.x).toBeCloseTo(L.b.x, 9);
        expect(Math.hypot(L.b.x - L.a.x, L.b.y - L.a.y)).toBeGreaterThan(10);
        // Enabling H again: it wins over V.
        ed.selectConstraints([ed.drawing.constraints()[0]?.id ?? 0]);
        cmd('kk');
        expect(ed.drawing.constraints().map((c) => c.disabled === true)).toEqual([false, true]);
        const L2 = line(l ?? 0);
        expect(L2.a.y).toBeCloseTo(L2.b.y, 9);
    });

    it('a conflicting dimension is refused and the involved constraints flash', () => {
        cmd('li', '0,0', '50,0', '', '');
        const [l] = ents();
        ed.setSelection([l ?? 0]);
        cmd('da');
        ed.escape();
        const L = line(l ?? 0);
        const depth = ed.drawing.undoDepth;
        expect(() => {
            ed.drawing.transact('D', (tx) => {
                tx.addConstraint({ type: 'hdist', a: L.e.p1, b: L.e.p2, expr: '80', driving: true, label: [0, 0] });
            });
        }).toThrow(/refused/);
        expect(ed.drawing.undoDepth).toBe(depth);
        expect(ed.solve.flashing(Date.now()).size).toBeGreaterThan(0);
    });
});

describe('dimensions', () => {
    it('distance of a selected line: measured value, label offset, value editor opens; editing drives the geometry', () => {
        cmd('li', '0,0', '30,40', '', '');
        const [l] = ents();
        ed.setSelection([l ?? 0]);
        cmd('da');
        const c = ed.drawing.constraints()[0] as DimConstraint;
        expect(c).toMatchObject({ type: 'dist', expr: '50', driving: true });
        expect(ed.editingDim).toBe(c.id);
        expect(ed.selectedConstraints.has(c.id)).toBe(true);
        expect(ed.setDimExpr(c.id, '100')).toBe(true);
        const L = line(l ?? 0);
        expect(Math.hypot(L.b.x - L.a.x, L.b.y - L.a.y)).toBeCloseTo(100, 9);
        expect(ed.setDimExpr(c.id, '0')).toBe(false);
        expect(ed.setDimExpr(c.id, 'w')).toBe(false);
        expect(lastError()).toMatch(/Unknown parameter "w"/);
    });

    it('"Measure only" in the value box: the dimension stops constraining and shows the measured value', () => {
        cmd('li', '0,0', '30,40', '', '');
        const [l] = ents();
        ed.setSelection([l ?? 0]);
        cmd('da');
        const c = ed.drawing.constraints()[0] as DimConstraint;
        expect(ed.setDimExpr(c.id, '80', true)).toBe(true); // Typed value ignored
        const now = ed.drawing.constraint(c.id) as DimConstraint;
        expect(now).toMatchObject({ driving: false, expr: '50' });
        const L = line(l ?? 0);
        expect(Math.hypot(L.b.x - L.a.x, L.b.y - L.a.y)).toBeCloseTo(50, 9);
        expect(ed.commands.get('kd')?.label).toBe('Toggle measure only');
        // Typing a value again makes it constrain.
        expect(ed.setDimExpr(c.id, '60')).toBe(true);
        expect(ed.drawing.constraint(c.id)).toMatchObject({ driving: true, expr: '60' });
    });

    it('a dimension on determined geometry becomes a reference dimension', () => {
        cmd('li', '0,0', '30,0', '', '');
        const [l] = ents();
        ed.setSelection([l ?? 0]);
        cmd('da');
        ed.setSelection([l ?? 0]);
        cmd('da');
        const [a, b] = ed.drawing.constraints() as DimConstraint[];
        expect(a?.driving).toBe(true);
        expect(b?.driving).toBe(false);
        // Toggle the first to reference, then the second can drive.
        ed.selectConstraints([a?.id ?? 0]);
        cmd('kd');
        ed.selectConstraints([b?.id ?? 0]);
        cmd('kd');
        expect((ed.drawing.constraints() as DimConstraint[]).map((c) => c.driving)).toEqual([false, true]);
    });

    it('horizontal / vertical / point-line / radius / diameter / angle dimensions via picks', () => {
        cmd('li', '0,0', '40,10', '', '');
        cmd('li', '0,30', '40,60', '', '');
        cmd('ci', '100,0', '7');
        ed.escape();
        const [l1, l2, c] = ents();
        cmd('dh');
        click(40, 10);
        click(0, 0);
        ed.escape();
        cmd('dv');
        click(20, 5); // Pick the line (not near an end): its ends' vertical distance
        ed.escape();
        cmd('dp');
        click(0, 30);
        click(20, 5);
        ed.escape();
        ed.setSelection([c ?? 0]);
        cmd('dr');
        ed.setSelection([c ?? 0]);
        cmd('dd');
        ed.setSelection([l1 ?? 0, l2 ?? 0]);
        cmd('dn');
        ed.escape();
        const dims = ed.drawing.constraints() as DimConstraint[];
        expect(dims.map((d) => d.type)).toEqual(['hdist', 'vdist', 'pldist', 'rad', 'dia', 'ang']);
        expect(dims.map((d) => d.driving)).toEqual([true, true, true, true, false, true]);
        expect(dims[0]?.expr).toBe('40');
        expect(dims[1]?.expr).toBe('10');
        expect(Number(dims[2]?.expr)).toBeCloseTo(30 * 40 / Math.hypot(40, 10), 3);
        expect(dims[3]?.expr).toBe('7');
        expect(Number(dims[5]?.expr)).toBeCloseTo((Math.atan2(30, 40) - Math.atan2(10, 40)) * 180 / Math.PI, 3);
        expect(ed.setDimExpr(dims[5]?.id ?? 0, '45')).toBe(true);
        const A = line(l1 ?? 0), B = line(l2 ?? 0);
        const ang = Math.atan2(B.b.y - B.a.y, B.b.x - B.a.x) - Math.atan2(A.b.y - A.a.y, A.b.x - A.a.x);
        expect(ang * 180 / Math.PI).toBeCloseTo(45, 6);
    });

    it('line-line distance implies parallel; non-parallel lines get an angle instead', () => {
        cmd('li', '0,0', '40,0', '', '');
        cmd('li', '0,10', '40,10.1', '', '');
        cmd('li', '0,50', '40,90', '', '');
        cmd('dl');
        click(20, 0);
        click(20, 70);
        expect(types()).toEqual(['ang']);
        ed.escape();
        ed.drawing.undo();
        cmd('dl');
        click(20, 0);
        click(20, 10.05);
        const d = ed.drawing.constraints()[0] as DimConstraint;
        expect(d.type).toBe('lldist');
        expect(ed.setDimExpr(d.id, '20')).toBe(true);
        const A = line(ents()[0] ?? 0), B = line(ents()[1] ?? 0);
        const L = Math.hypot(A.b.x - A.a.x, A.b.y - A.a.y);
        const off = (p: Pt): number => ((A.b.x - A.a.x) * (p.y - A.a.y) - (A.b.y - A.a.y) * (p.x - A.a.x)) / L;
        expect(off(B.a)).toBeCloseTo(20, 6);
        expect(off(B.b)).toBeCloseTo(20, 6);
    });

    it('clicking a dimension label selects it; double click opens the editor; Delete removes it', () => {
        cmd('li', '0,0', '30,0', '', '');
        ed.setSelection(ents());
        cmd('da');
        ed.escape();
        ed.escape();
        const c = ed.drawing.constraints()[0] as DimConstraint;
        expect(ed.selectedConstraints.size).toBe(0);
        const an = ed.annots().find((a) => a.id === c.id && a.dim);
        if (!an) throw new Error('label not laid out');
        expect(an.text).toBe('30.000');
        ed.pointerMove(an.c.x, an.c.y);
        expect(ed.hoverAnnot).toBe(c.id);
        ed.pointerDown(an.c.x, an.c.y, 0, NO);
        ed.pointerUp(an.c.x, an.c.y, 0, NO);
        expect([...ed.selectedConstraints]).toEqual([c.id]);
        ed.doubleClick(an.c.x, an.c.y, NO);
        expect(ed.editingDim).toBe(c.id);
        cmd('er');
        expect(ed.drawing.constraintCount).toBe(0);
        expect(ed.drawing.entityCount).toBe(1);
    });
});

describe('parameters', () => {
    it('evaluates in dependency order; reports cycles, unknown names and duplicates', () => {
        const r = evalParams([{ name: 'h', expr: 'w/2' }, { name: 'w', expr: '10*2' }, { name: 'a', expr: 'b' },
            { name: 'b', expr: 'a+1' }, { name: 'u', expr: 'zz' }, { name: 'v', expr: 'u+1' }]);
        expect(r.values.get('h')).toBe(10);
        expect(r.errors.get('a')).toMatch(/Cycle/);
        expect(r.errors.get('b')).toMatch(/Cycle/);
        expect(r.errors.get('u')).toMatch(/Unknown parameter "zz"/);
        expect(r.errors.get('v')).toMatch(/Depends on "u"/);
    });

    it('rename replaces whole names only and leaves function calls', () => {
        expect(renameInExpr('w + w2*w - max(w, 1e5) + sin(w)', 'w', 'width')).toBe('width + w2*width - max(width, 1e5) + sin(width)');
        expect(renameInExpr('min(min, 2)', 'min', 'x')).toBe('min(x, 2)');
    });

    it('command line name = expr creates and changes parameters; dimensions follow; rename updates references', () => {
        cmd('w = 40');
        cmd('h = w / 2');
        expect(ed.drawing.params).toEqual([{ name: 'w', expr: '40' }, { name: 'h', expr: 'w / 2' }]);
        cmd('li', '0,0', '30,0', '', '');
        const [l] = ents();
        ed.setSelection([l ?? 0]);
        cmd('da');
        const c = ed.drawing.constraints()[0] as DimConstraint;
        ed.setDimExpr(c.id, 'h + 5');
        const len = (): number => {
            const L = line(l ?? 0);
            return Math.hypot(L.b.x - L.a.x, L.b.y - L.a.y);
        };
        expect(len()).toBeCloseTo(25, 9);
        cmd('w = 60');
        expect(len()).toBeCloseTo(35, 9);
        expect(ed.renameParam('h', 'half')).toBe(true);
        expect((ed.drawing.constraint(c.id) as DimConstraint).expr).toBe('half + 5');
        expect(ed.drawing.params[1]).toEqual({ name: 'half', expr: 'w / 2' });
        expect(ed.renameParam('half', 'sin')).toBe(false);
        expect(ed.deleteParam('w')).toBe(false);
        expect(lastError()).toMatch(/used by parameter half/);
        cmd('w = 1 +');
        expect(lastError()).toMatch(/Parameter w/);
        // Parameters in coordinates and tool values.
        cmd('li', 'w,0', '@half,0', '', '');
        const L = line(ents()[1] ?? 0);
        expect(L.a.x).toBe(60);
        expect(L.b.x).toBe(90);
    });

    it('a parameter change that breaks the constraints is refused', () => {
        cmd('li', '0,0', '30,0', '', '');
        const [l] = ents();
        ed.setSelection([l ?? 0]);
        cmd('da');
        cmd('d = 20');
        ed.setDimExpr((ed.drawing.constraints()[0] as DimConstraint).id, 'd');
        cmd('d = -5');
        expect(lastError()).toMatch(/refused|zero/);
        expect(ed.drawing.params[0]?.expr).toBe('20');
    });
});

describe('status bar DOF and context menu', () => {
    it('DOF of the selection subsystem and of the drawing', () => {
        cmd('li', '0,0', '30,0', '', '');
        cmd('ci', '100,0', '5');
        ed.escape();
        expect(ed.dofText()).toBe('DOF 7');
        ed.setSelection([ents()[0] ?? 0]);
        cmd('kh');
        expect(ed.dofText()).toBe('DOF 3 / 6');
    });

    it('context menu lists constraint commands for the selection', () => {
        cmd('li', '0,0', '30,0', '', '');
        cmd('li', '0,10', '30,20', '', '');
        ed.setSelection(ents());
        const labels = ed.contextItems().map((i) => i.label);
        expect(labels).toEqual(expect.arrayContaining(['Parallel', 'Perpendicular', 'Angle', 'Equal', 'Horizontal']));
        expect(labels).not.toContain('Radius');
    });
});

describe('auto-constraints while drawing', () => {
    it('near-horizontal and near-vertical lines (within 3 degrees) get H / V; steeper ones do not', () => {
        ed.solve.auto = { coincident: true, on: true, mid: true, hv: true };
        cmd('li', '0,0', '@50<2', '', '');
        cmd('li', '0,20', '@50<88', '', '');
        cmd('li', '100,0', '@50<5', '', '');
        expect(types()).toEqual(['hor', 'ver']);
        const L1 = line(ents()[0] ?? 0);
        expect(L1.b.y).toBeCloseTo(L1.a.y, 9);
    });

    it('end points on the middle or on an entity get midpoint / point on object', () => {
        ed.solve.auto = { coincident: true, on: true, mid: true, hv: false };
        cmd('li', '0,0', '40,0', '', '');
        cmd('li', '20,0', '30,30', '', ''); // Starts at the middle of the first
        cmd('li', '10,0', '0,30', '', ''); // Starts on the first
        expect(types()).toEqual(['mid', 'on']);
        ed.solve.auto = { coincident: true, on: false, mid: false, hv: false };
        cmd('li', '35,0', '35,-20', '', '');
        expect(types()).toEqual(['mid', 'on']);
    });

    it('auto-constraint toggles are commands with messages', () => {
        expect(ed.solve.auto.hv).toBe(false); // Set off in beforeEach
        cmd('xah');
        expect(ed.solve.auto.hv).toBe(true);
        expect(ed.messages.at(-1)?.text).toBe('Auto horizontal / vertical on');
        cmd('xah');
        expect(ed.solve.auto.hv).toBe(false);
    });
});

describe('selected nodes and the generic distance (owner decisions 2026-12-12)', () => {
    it('clicking a node of a selected entity selects the point; Escape clears points first', () => {
        cmd('li', '0,0', '40,0', '', '');
        const [l] = ents();
        click(20, 0);
        expect([...ed.selection]).toEqual([l]);
        ed.editNodes(); // As a double-click
        click(40, 0);
        const e = line(l ?? 0).e;
        expect([...ed.selectedPoints]).toEqual([e.p2]);
        expect([...ed.selection]).toEqual([l]);
        click(0, 0, { ...NO, shift: true });
        expect([...ed.selectedPoints]).toEqual([e.p2, e.p1]);
        ed.escape();
        expect(ed.selectedPoints.size).toBe(0);
        expect(ed.nodesOn).toBe(true);
        ed.escape(); // Then back to the selection box
        expect(ed.nodesOn).toBe(false);
        expect(ed.selection.size).toBe(1);
        ed.escape();
        expect(ed.selection.size).toBe(0);
    });

    it('selected points feed the commands: two nodes + Coincident, node + line + Distance', () => {
        cmd('li', '0,0', '40,0', '', '');
        cmd('li', '45,5', '60,30', '', '');
        cmd('li', '0,20', '30,25', '', '');
        const [l1, l2, l3] = ents();
        click(50, 15); // Select l2
        ed.editNodes(); // As a double-click
        click(45, 5); // Its start node
        click(20, 0, { ...NO, shift: true }); // Add l1
        click(40, 0, { ...NO, shift: true }); // Its end node
        cmd('kc');
        expect(ed.tool).toBeNull();
        expect(line(l2 ?? 0).e.p1).toBe(line(l1 ?? 0).e.p2);
        // Point (end of l3) and line l1: closest distance.
        ed.escape();
        ed.escape();
        ed.escape();
        click(15, 22.5);
        ed.editNodes();
        click(30, 25);
        click(10, 0, { ...NO, shift: true });
        cmd('d'); // Smart dimension: takes them, then asks for the place (Phase 19)
        ed.enter();
        const c = ed.drawing.constraints().at(-1);
        expect(c?.type).toBe('pldist');
        expect(c?.type === 'pldist' ? [c.p, c.l] : []).toEqual([line(l3 ?? 0).e.p2, l1]);
    });

    it('smart dimension D on picks: two points, a line (Enter = length), two lines, a circle, an arc', () => {
        cmd('li', '0,0', '40,0', '', '');
        cmd('li', '0,10', '40,10', '', '');
        cmd('ci', '100,0', '20');
        ed.escape();
        ed.drawing.transact('Arc', (tx) => {
            tx.addEntity({ type: 'arc', c: tx.addPoint(200, 0), s: tx.addPoint(230, 0), e: tx.addPoint(200, 30) });
        });
        ed.escape();
        // Enter puts each at its usual place and opens its value editor (Escape closes it).
        const da = (...pts: [number, number][]): void => {
            cmd('d');
            for (const [x, y] of pts) click(x, y);
            ed.enter();
        };
        da([20, 0]); // Line length
        ed.escape();
        da([0, 0], [0, 10]); // Two points: the starts of l1 and l2
        ed.escape();
        da([20, 0], [20, 10]); // Two parallel lines
        ed.escape();
        da([80, 0]); // Circle: diameter
        ed.escape();
        da([200 + 30 * Math.SQRT1_2, 30 * Math.SQRT1_2]); // Arc (away from its nodes): radius
        ed.escape();
        expect(ed.drawing.constraints().map((c) => c.type)).toEqual(['dist', 'dist', 'lldist', 'dia', 'rad']);
        // Two lines at an angle: angle.
        cmd('li', '300,0', '340,0', '', '');
        cmd('li', '300,50', '340,90', '', '');
        da([320, 0], [320, 70]);
        ed.escape();
        expect(ed.drawing.constraints().at(-1)?.type).toBe('ang');
    });

    it('forced types: DA only takes points or a line (no circle); DH a horizontal distance', () => {
        cmd('ci', '100,0', '20');
        ed.escape();
        cmd('da');
        click(80, 0); // A circle is not a pick for DA
        expect(ed.drawing.constraints()).toHaveLength(0);
        expect(ed.tool?.id).toBe('da');
        ed.escape();
        cmd('li', '0,0', '40,30', '', '');
        cmd('dh');
        click(20, 15);
        expect(ed.drawing.constraints().at(-1)).toMatchObject({ type: 'hdist', expr: '40' });
    });

    // Since Phase 14 canvas letters drive the key tree (owner 2026-12-14): C D S is the smart
    // dimension; the codes D and DH still work in the command line.
    it('smart dimension from the key tree (C D S) and from the command line (D, DH)', () => {
        for (const k of ['c', 'd', 's']) ed.typeOnCanvas(k);
        expect(ed.tool?.id).toBe('d');
        ed.escape();
        cmd('d');
        expect(ed.tool?.id).toBe('d');
        ed.escape();
        cmd('dh');
        expect(ed.tool?.id).toBe('dh');
    });
});

describe('key tree on the canvas (owner 2026-12-14, Phase 14; replaces the key hints of 2026-12-12)', () => {
    it('C shows the constraint groups; G lists the geometric constraints; a letter runs one', () => {
        expect(ed.keyPanel()).toBeNull();
        ed.typeOnCanvas('c');
        expect(ed.keyPanel()?.title).toBe('Constrain and dimension');
        expect(ed.keyPanel()?.entries.map((e) => e.key)).toEqual(['G', 'D', 'A', 'W']);
        ed.typeOnCanvas('g');
        const geo = ed.keyPanel();
        expect(geo?.title).toBe('Constrain and dimension > Geometric');
        expect(geo?.entries.find((e) => e.key === 'H')).toEqual({ key: 'H', label: 'Horizontal', group: false, cmd: 'kh' });
        ed.typeOnCanvas('o');
        expect(ed.keyPanel()).toBeNull();
        expect(ed.tool?.id).toBe('ko');
        ed.escape();
    });

    it('Backspace goes up, Esc closes, an unknown key keeps the panel and says so', () => {
        ed.typeOnCanvas('m');
        ed.typeOnCanvas('t');
        expect(ed.keyPath).toEqual(['M', 'T']);
        ed.typeOnCanvas('q');
        expect(ed.keyPath).toEqual(['M', 'T']);
        expect(ed.messages.at(-1)?.text).toMatch(/No Q in Modify > Transform/);
        expect(ed.keyTreeBack()).toBe(true);
        expect(ed.keyPath).toEqual(['M']);
        ed.escape();
        expect(ed.keyPath).toBeNull();
        expect(ed.keyTreeBack()).toBe(false);
        ed.openKeyTree(); // Help > Key tree
        expect(ed.keyPanel()?.entries.map((e) => e.key).join('')).toBe('DMCSNILGPVFEH');
        ed.keyTreeKey('d');
        ed.keyTreeKey('l');
        ed.keyTreeKey('l');
        expect(ed.tool?.id).toBe('py');
        ed.escape();
    });

    it('a letter without a group says so (Phase 16: no command line); the P codes still work', () => {
        ed.typeOnCanvas('r');
        expect(ed.keyPath).toBeNull();
        expect(ed.messages.at(-1)?.text).toMatch(/^No R in the key tree/);
        cmd('pl');
        expect(ed.tool?.id).toBe('py');
        ed.escape();
        cmd('pc');
        expect(ed.tool?.id).toBe('ci');
        ed.escape();
    });
});

describe('parameters in tool options and the property editor', () => {
    it('a circle radius option and a property value take parameter expressions', () => {
        cmd('w = 12');
        cmd('cr');
        expect(ed.setToolOption('r', 'w / 2')).toBe(true);
        cmd('0,0');
        ed.escape();
        const [c] = ents();
        const e = ed.drawing.entity(c ?? 0);
        expect(e?.type === 'circle' ? e.r : 0).toBe(6);
        ed.setSelection([c ?? 0]);
        applyProperty(ed.drawing, ed.selection, 'radius', 'w + 1', (src) => ed.evalExpr(src));
        const e2 = ed.drawing.entity(c ?? 0);
        expect(e2?.type === 'circle' ? e2.r : 0).toBe(13);
    });
});
