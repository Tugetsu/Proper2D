// Info tools (Phase 12): position IO, relative position IV, polar IL / IT, distance
// point-point IP, entity-point IE, entity-entity IN, angle IA, total length IS, polygon
// area IR, circle / arc area IC, polyline area II. The results go to the command log.

import { enclosedArea } from '../core/constraints';
import { entityShape } from '../core/entities';
import { angleTo, dist, normAngle, partEnd, partStart, pathArea, type PathPart, type Shape } from '../core/geom';
import { polygonArea, shapeDistance, shapeLength } from '../core/measure';
import { polyParts } from '../core/poly';
import type { Entity, Id, Pt } from '../core/types';
import { InfoPointsTool } from '../tools/info';
import { PickTool, type Pick, type PickFlow } from '../tools/pick';
import { Tool } from '../tools/tool';
import type { Editor } from './editor';

type ToolReg = (id: string, cat: string, make: () => Tool) => void;
type Add = (id: string, label: string, run: () => void, enabled?: () => boolean) => void;

// Kinds the length sum takes (curves); texts, images, dimensions-like entities are skipped.
const LENGTH_TYPES: ReadonlySet<Entity['type']> = new Set(['line', 'arc', 'circle', 'ellipse', 'ellipseArc', 'spline',
    'polyline']);

export class InfoCommands {
    constructor(private readonly ed: Editor) {}

    private L(v: number): string { return this.ed.formatLength(v); }
    private Ar(v: number): string { return this.ed.formatArea(v); }
    private A(v: number): string { return this.ed.formatAngle(v); }

    // Angle in [0, 2pi) for display.
    private dir(a: number): string {
        const x = normAngle(a);
        return this.A(x < 0 ? x + 2 * Math.PI : x);
    }

    private shape(id: Id): Shape | null {
        const e = this.ed.drawing.geo(id);
        return e ? entityShape(this.ed.drawing, e) : null;
    }

    // Single-step reports (exported for the tests through the tools).
    position(p: Pt): string { return 'X ' + this.L(p.x) + ', Y ' + this.L(p.y); }
    relative(p: Pt): string {
        const z = this.ed.relZero;
        return '@' + this.L(p.x - z.x) + ', ' + this.L(p.y - z.y) + ' from the relative zero';
    }
    polar(p: Pt): string { return this.L(dist({ x: 0, y: 0 }, p)) + ' < ' + this.dir(angleTo({ x: 0, y: 0 }, p)) + ' from the origin'; }
    polarRel(p: Pt): string {
        const z = this.ed.relZero;
        return '@' + this.L(dist(z, p)) + ' < ' + this.dir(angleTo(z, p)) + ' from the relative zero';
    }
    distance(a: Pt, b: Pt): string {
        return this.L(dist(a, b)) + ' (dX ' + this.L(b.x - a.x) + ', dY ' + this.L(b.y - a.y) + ', angle '
            + this.dir(angleTo(a, b)) + ')';
    }
    polygon(pts: readonly Pt[]): string {
        const r = polygonArea(pts);
        return 'area ' + this.Ar(r.area) + ', perimeter ' + this.L(r.perimeter) + ' (' + pts.length + ' points)';
    }

    totalLength(): string | null {
        const d = this.ed.drawing;
        let total = 0, n = 0, skipped = 0;
        for (const id of this.ed.selection) {
            const e = d.entity(id);
            if (!e) continue;
            if (!LENGTH_TYPES.has(e.type)) {
                skipped++;
                continue;
            }
            total += shapeLength(entityShape(d, e));
            n++;
        }
        if (n === 0) return null;
        return this.L(total) + ' (' + n + ' object' + (n > 1 ? 's' : '') + (skipped ? ', ' + skipped + ' without a length skipped' : '')
            + ')';
    }

    register(tool: ToolReg, add: Add): void {
        const pts = (id: string, label: string, prompts: string[], fn: (p: readonly Pt[]) => string): void => {
            tool(id, 'info', () => new InfoPointsTool(this.ed, id, label, prompts, fn));
        };
        pts('io', 'Position', ['Specify point'], (p) => this.position(p[0] ?? { x: 0, y: 0 }));
        pts('iv', 'Relative position', ['Specify point'], (p) => this.relative(p[0] ?? { x: 0, y: 0 }));
        pts('il', 'Polar position', ['Specify point'], (p) => this.polar(p[0] ?? { x: 0, y: 0 }));
        pts('it', 'Relative polar position', ['Specify point'], (p) => this.polarRel(p[0] ?? { x: 0, y: 0 }));
        pts('ip', 'Distance', ['Specify first point', 'Specify second point'],
            (p) => this.distance(p[0] ?? { x: 0, y: 0 }, p[1] ?? { x: 0, y: 0 }));
        tool('ir', 'info', () => new InfoPointsTool(this.ed, 'ir', 'Polygon area',
            ['Specify first point', 'Specify next point', 'Specify next point (Enter: done)'], (p) => this.polygon(p),
            { open: true, min: 3, closed: true }));
        tool('ie', 'info', () => new EntityPointTool(this.ed, this));
        tool('in', 'info', () => this.pickTool('in', 'Distance between entities', [
            { prompt: 'Select first entity', wants: ['any'] }, { prompt: 'Select second entity', wants: ['any'] }],
        (k) => this.entityDistance(k)));
        tool('ia', 'info', () => this.pickTool('ia', 'Angle', [
            { prompt: 'Select first line', wants: ['line'] }, { prompt: 'Select second line', wants: ['line'] }],
        (k) => this.angle(k)));
        tool('ic', 'info', () => this.pickTool('ic', 'Circle / arc area', [{ prompt: 'Select circle or arc', wants: ['curve'] }],
            (k) => this.circleArea(k)));
        tool('ii', 'info', () => this.pickTool('ii', 'Polyline area', [{ prompt: 'Select polyline', wants: ['poly'] }],
            (k) => this.polyArea(k)));
        add('is', 'Total length of selection', () => {
            const t = this.totalLength();
            if (t === null) this.ed.message('Select lines, arcs, circles, ellipses, splines or polylines first', 'error');
            else this.ed.message('Total length: ' + t);
        });
    }

    private pickTool(id: string, label: string, steps: PickFlow extends { step: (p: readonly Pick[]) => infer S } ?
        NonNullable<S>[] : never, report: (k: readonly Pick[]) => string | null): Tool {
        const flow: PickFlow = {
            repeat: true,
            step: (k) => steps[k.length] ?? null,
            done: (k) => {
                const r = report(k);
                if (r === null) return false;
                this.ed.message(label + ': ' + r);
                return true;
            },
        };
        return new PickTool(this.ed, id, label, flow);
    }

    entityPoint(id: Id, p: Pt): string | null {
        const s = this.shape(id);
        if (!s) return null;
        const r = shapeDistance(s, { k: 'point', p });
        return this.L(r.d) + ' (nearest point X ' + this.L(r.a.x) + ', Y ' + this.L(r.a.y) + ')';
    }

    entityDistance(k: readonly Pick[]): string | null {
        const s1 = this.shape(k[0]?.id ?? 0), s2 = this.shape(k[1]?.id ?? 0);
        if (!s1 || !s2) return null;
        const r = shapeDistance(s1, s2);
        return r.d === 0 ? '0 (they touch or cross at X ' + this.L(r.a.x) + ', Y ' + this.L(r.a.y) + ')'
            : this.L(r.d) + ' (from X ' + this.L(r.a.x) + ', Y ' + this.L(r.a.y) + ' to X ' + this.L(r.b.x) + ', Y '
                + this.L(r.b.y) + ')';
    }

    angle(k: readonly Pick[]): string | null {
        const s1 = this.shape(k[0]?.id ?? 0), s2 = this.shape(k[1]?.id ?? 0);
        if (s1?.k !== 'seg' || s2?.k !== 'seg') return null;
        let a = Math.abs(normAngle(angleTo(s2.a, s2.b) - angleTo(s1.a, s1.b))); // 0..pi
        if (a > Math.PI / 2) a = Math.PI - a;
        return this.A(a) + ' (other angle ' + this.A(Math.PI - a) + ')';
    }

    circleArea(k: readonly Pick[]): string | null {
        const s = this.shape(k[0]?.id ?? 0);
        if (s?.k === 'circle') {
            return 'area ' + this.Ar(Math.PI * s.r * s.r) + ', circumference ' + this.L(2 * Math.PI * s.r) + ', radius '
                + this.L(s.r);
        }
        if (s?.k !== 'arc') return null;
        const sector = s.r * s.r * s.sweep / 2, segment = s.r * s.r * (s.sweep - Math.sin(s.sweep)) / 2;
        return 'sector area ' + this.Ar(sector) + ', segment area ' + this.Ar(segment) + ', arc length ' + this.L(s.r * s.sweep)
            + ', radius ' + this.L(s.r);
    }

    polyArea(k: readonly Pick[]): string | null {
        const d = this.ed.drawing;
        const e = d.entity(k[0]?.id ?? 0);
        if (e?.type !== 'polyline') return null;
        const parts = polyParts(d, e);
        const length = parts.reduce((s, p) => s + shapeLength(p), 0);
        // An open polyline is measured as if closed by a straight line.
        const first = parts[0], end = parts.at(-1);
        const closing: PathPart[] = first && end ? [{ k: 'seg', a: partEnd(end), b: partStart(first) }] : [];
        const area = e.closed ? enclosedArea(d, e.id) : Math.abs(pathArea([...parts, ...closing]));
        return 'area ' + this.Ar(area) + ', ' + (e.closed ? 'perimeter ' : 'length ') + this.L(length)
            + (e.closed ? '' : ' (open: closed by a straight line for the area)');
    }
}

// IE: click an entity, then any point (snapped); repeats.
class EntityPointTool extends Tool {
    readonly id = 'ie';
    readonly label = 'Distance entity to point';
    private entity: Id | null = null;

    constructor(private readonly ed: Editor, private readonly info: InfoCommands) {
        super(ed);
    }

    get prompt(): string { return this.entity === null ? 'Select entity' : 'Specify point'; }

    point(p: Pt): void {
        if (this.entity === null) {
            const k = this.ed.pickAt(p, ['any']);
            if (k?.kind !== 'entity') {
                this.ed.message('Select an entity', 'error');
                return;
            }
            this.entity = k.id;
            return;
        }
        const r = this.info.entityPoint(this.entity, p);
        this.ed.message(this.label + ': ' + (r ?? 'the entity is gone'));
        this.entity = null;
    }

    override escape(): boolean {
        if (this.entity === null) return false;
        this.entity = null;
        return true;
    }

    override finish(): void { this.entity = null; }
}
