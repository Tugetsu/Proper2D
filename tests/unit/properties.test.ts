import { describe, expect, it } from 'vitest';
import { Editor } from '../../src/app/editor';
import { applyProperty, getProperties, type PropField } from '../../src/app/properties';
import { arcGeom, P } from '../../src/core/entities';
import { evalExpr } from '../../src/core/expr';
import type { ArcEnt, CircleEnt, LineEnt } from '../../src/core/types';
import { gridSpacing, snapToGrid } from '../../src/render/grid';
import { View } from '../../src/render/view';

const ev = (s: string): number => evalExpr(s);
const field = (fs: PropField[], key: string): PropField | undefined => fs.find((f) => f.key === key);

function setup(): Editor {
    const ed = new Editor();
    ed.submit('li');
    ed.submit('0,0');
    ed.submit('30,40');
    ed.escape();
    ed.escape();
    ed.submit('ci');
    ed.submit('100,0');
    ed.submit('10');
    ed.submit('ci');
    ed.submit('200,0');
    ed.submit('20');
    ed.escape();
    ed.submit('ar');
    ed.submit('0,0');
    ed.submit('10,0');
    ed.submit('90');
    ed.escape();
    return ed;
}

describe('property editor: read', () => {
    it('single line shows attributes and geometry', () => {
        const ed = setup();
        const [l] = ed.drawing.entityIds();
        const fs = getProperties(ed.drawing, new Set([l ?? 0]));
        expect(field(fs, 'type')?.value).toBe('Line ' + (l ?? 0));
        expect(field(fs, 'layer')?.value).toBe(String(ed.drawing.layer0().id));
        expect(field(fs, 'color')?.value).toBe('bylayer');
        expect(field(fs, 'linetype')?.value).toBe('bylayer');
        expect(field(fs, 'lineweight')?.value).toBe('bylayer');
        expect(field(fs, 'construction')?.value).toBe(false);
        expect(field(fs, 'x2')?.value).toBe('30');
        expect(field(fs, 'length')?.value).toBe('50');
        expect(field(fs, 'angle')?.value).toBe('53.13');
    });

    it('two circles: common geometry fields, differing values vary', () => {
        const ed = setup();
        const ids = ed.drawing.entityIds();
        const fs = getProperties(ed.drawing, new Set([ids[1] ?? 0, ids[2] ?? 0]));
        expect(field(fs, 'type')?.value).toBe('2 circles');
        expect(field(fs, 'cy')?.value).toBe('0');
        expect(field(fs, 'radius')?.value).toBeNull(); // *varies*
        expect(field(fs, 'color')?.value).toBe('bylayer');
    });

    it('mixed selection shows only attribute fields', () => {
        const ed = setup();
        const fs = getProperties(ed.drawing, new Set(ed.drawing.entityIds()));
        expect(field(fs, 'type')?.value).toBe('1 line, 2 circles, 1 arc');
        expect(field(fs, 'radius')).toBeUndefined();
        expect(field(fs, 'layer')).toBeDefined();
    });

    it('arc fields', () => {
        const ed = setup();
        const a = ed.drawing.entityIds()[3] ?? 0;
        const fs = getProperties(ed.drawing, new Set([a]));
        expect(field(fs, 'radius')?.value).toBe('10');
        expect(field(fs, 'a0')?.value).toBe('0');
        expect(field(fs, 'a1')?.value).toBe('90');
        expect(field(fs, 'sweep')?.value).toBe('90');
        expect(field(fs, 'arclength')?.value).toBe('15.708');
        expect(field(fs, 'arclength')?.readonly).toBe(true);
    });
});

describe('property editor: write', () => {
    it('line length and angle keep the start point', () => {
        const ed = setup();
        const id = ed.drawing.entityIds()[0] ?? 0;
        applyProperty(ed.drawing, new Set([id]), 'length', '100', ev);
        const l = ed.drawing.entity(id) as LineEnt;
        expect(P(ed.drawing, l.p2).x).toBeCloseTo(60, 9);
        expect(P(ed.drawing, l.p2).y).toBeCloseTo(80, 9);
        applyProperty(ed.drawing, new Set([id]), 'angle', '90', ev);
        expect(P(ed.drawing, l.p2).x).toBeCloseTo(0, 9);
        expect(P(ed.drawing, l.p2).y).toBeCloseTo(100, 9);
        applyProperty(ed.drawing, new Set([id]), 'x1', '5*2', ev);
        expect(P(ed.drawing, l.p1).x).toBe(10);
        ed.drawing.undo();
        expect(P(ed.drawing, l.p1).x).toBe(0);
    });

    it('two circles get one diameter in one undo step', () => {
        const ed = setup();
        const ids = ed.drawing.entityIds();
        const sel = new Set([ids[1] ?? 0, ids[2] ?? 0]);
        const before = ed.drawing.undoDepth;
        applyProperty(ed.drawing, sel, 'diameter', '8', ev);
        expect((ed.drawing.entity(ids[1] ?? 0) as CircleEnt).r).toBe(4);
        expect((ed.drawing.entity(ids[2] ?? 0) as CircleEnt).r).toBe(4);
        expect(ed.drawing.undoDepth).toBe(before + 1);
    });

    it('arc radius, start angle and sweep', () => {
        const ed = setup();
        const id = ed.drawing.entityIds()[3] ?? 0;
        const sel = new Set([id]);
        applyProperty(ed.drawing, sel, 'radius', '20', ev);
        applyProperty(ed.drawing, sel, 'sweep', '180', ev);
        const a = ed.drawing.entity(id) as ArcEnt;
        const g = arcGeom(P(ed.drawing, a.c), P(ed.drawing, a.s), P(ed.drawing, a.e));
        expect(g.r).toBeCloseTo(20, 9);
        expect(g.sweep).toBeCloseTo(Math.PI, 9);
        applyProperty(ed.drawing, sel, 'cx', '5', ev);
        expect(P(ed.drawing, a.c).x).toBeCloseTo(5, 9);
        expect(P(ed.drawing, a.s).x).toBeCloseTo(25, 9);
    });

    it('attributes: color (ByLayer, hex, ACI), linetype, lineweight, layer, construction', () => {
        const ed = setup();
        const id = ed.drawing.entityIds()[0] ?? 0;
        const sel = new Set([id]);
        applyProperty(ed.drawing, sel, 'color', '#00FF00', ev);
        expect(ed.drawing.entity(id)?.color).toBe('#00ff00');
        applyProperty(ed.drawing, sel, 'color', '3', ev);
        expect(ed.drawing.entity(id)?.color).toBe(3);
        applyProperty(ed.drawing, sel, 'color', 'ByLayer', ev);
        expect(ed.drawing.entity(id)?.color).toBe('bylayer');
        applyProperty(ed.drawing, sel, 'linetype', 'DASHED', ev);
        applyProperty(ed.drawing, sel, 'lineweight', '0.5', ev);
        applyProperty(ed.drawing, sel, 'construction', true, ev);
        const l = ed.addLayer('cut');
        applyProperty(ed.drawing, sel, 'layer', String(l), ev);
        expect(ed.drawing.entity(id)).toMatchObject({ linetype: 'DASHED', lineweight: 0.5, construction: true, layer: l });
    });

    it('invalid input changes nothing', () => {
        const ed = setup();
        const id = ed.drawing.entityIds()[1] ?? 0;
        const depth = ed.drawing.undoDepth;
        expect(() => { applyProperty(ed.drawing, new Set([id]), 'radius', '-1', ev); }).toThrow('greater than zero');
        expect(() => { applyProperty(ed.drawing, new Set([id]), 'color', 'red', ev); }).toThrow('Color must be');
        expect(() => { applyProperty(ed.drawing, new Set([id]), 'radius', 'abc', ev); }).toThrow('Unknown parameter');
        expect(ed.drawing.undoDepth).toBe(depth);
        expect((ed.drawing.entity(id) as CircleEnt).r).toBe(10);
    });
});

describe('layers', () => {
    it('add, rename (unique), current, delete with move or delete', () => {
        const ed = setup();
        const a = ed.addLayer();
        const b = ed.addLayer();
        expect(ed.drawing.layer(a)?.name).toBe('Layer');
        expect(ed.drawing.layer(b)?.name).toBe('Layer 2');
        expect(ed.updateLayer(b, { name: 'Layer' })).toBe(false);
        expect(ed.messages.at(-1)?.text).toContain('already exists');
        expect(ed.updateLayer(b, { name: '  Engrave ' })).toBe(true);
        expect(ed.drawing.layer(b)?.name).toBe('Engrave');
        ed.setCurrentLayer(b);
        ed.submit('ci');
        ed.submit('0,0');
        ed.submit('1');
        ed.escape();
        expect(ed.entitiesOnLayer(b)).toHaveLength(1);
        ed.deleteLayer(b, 'move');
        expect(ed.drawing.layer(b)).toBeUndefined();
        expect(ed.drawing.settings.currentLayer).toBe(ed.drawing.layer0().id);
        expect(ed.drawing.entityCount).toBe(5);
        ed.drawing.transact('mv', (tx) => { tx.updateEntity(ed.drawing.entityIds()[4] ?? 0, { layer: a }); });
        ed.deleteLayer(a, 'delete');
        expect(ed.drawing.entityCount).toBe(4);
        expect(ed.deleteLayer(ed.drawing.layer0().id, 'move')).toBe(false);
    });

    it('layer flags: color, visible, frozen, locked, export, construction are stored', () => {
        const ed = new Editor();
        const a = ed.addLayer('x');
        ed.updateLayer(a, { color: '#123456', visible: false, frozen: true, locked: true, export: false, construction: true });
        expect(ed.drawing.layer(a)).toMatchObject({ color: '#123456', visible: false, frozen: true, locked: true,
            export: false, construction: true });
    });

    it('YV / YF / YL toggle the current layer', () => {
        const ed = new Editor();
        ed.submit('yv');
        expect(ed.drawing.layer0().visible).toBe(false);
        ed.submit('yf');
        ed.submit('yl');
        expect(ed.drawing.layer0()).toMatchObject({ frozen: true, locked: true });
    });
});

describe('grid and view', () => {
    it('adaptive grid uses 1-2-5 steps with a minimum pixel spacing', () => {
        expect(gridSpacing(1, 10)).toEqual({ minor: 10, major: 100 });
        expect(gridSpacing(4, 10)).toEqual({ minor: 5, major: 10 });
        expect(gridSpacing(6, 10)).toEqual({ minor: 2, major: 10 });
        expect(gridSpacing(100, 10)).toEqual({ minor: 0.1, major: 1 });
        expect(gridSpacing(1, 10, 3)).toEqual({ minor: 30, major: 300 }); // Fixed 3 mm thinned to 30
        expect(snapToGrid(0.3 * 3, 0.3)).toBe(0.9);
    });

    it('view transform round-trips and fits boxes', () => {
        const v = new View();
        v.setSize(800, 600);
        v.scale = 2.5;
        v.cx = 10;
        v.cy = -20;
        const w = v.toWorld(v.toScreen({ x: 3, y: 4 }));
        expect(w.x).toBeCloseTo(3, 12);
        expect(w.y).toBeCloseTo(4, 12);
        v.fit({ minX: 0, minY: 0, maxX: 100, maxY: 50 }, 0);
        expect(v.scale).toBe(8);
        expect(v.cx).toBe(50);
        v.push();
        v.zoomAt({ x: 0, y: 0 }, 2);
        expect(v.previous()).toBe(true);
        expect(v.scale).toBe(8);
    });
});
