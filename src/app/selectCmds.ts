// Select tools (Phase 12): polygon TP, contour TC, intersected TX, layer TL, color TF,
// same type TY, store TS / use TU. They add to the selection. No DOM.

import { effectiveColor, entityShape } from '../core/entities';
import { intersect, type Shape } from '../core/geom';
import { insidePolygon, shapeSamples } from '../core/measure';
import type { Entity, Id, Pt } from '../core/types';
import { InfoPointsTool } from '../tools/info';
import { PickTool } from '../tools/pick';
import { TwoCornerTool } from '../tools/misc';
import type { Editor } from './editor';

type Add = (id: string, label: string, run: () => void, enabled?: () => boolean) => void;

export class SelectCommands {
    private stored: Id[] = []; // TS / TU, for this session

    constructor(private readonly ed: Editor) {}

    private selectable(): Readonly<Entity>[] {
        return [...this.ed.drawing.entities()].filter((e) => this.ed.isSelectable(e.id));
    }

    // Entities fully inside the polygon (and not crossing its edges).
    inPolygon(poly: readonly Pt[]): Id[] {
        const edges: Shape = { k: 'path', closed: true, parts: poly.map((a, i) => ({ k: 'seg', a, b: poly[(i + 1) % poly.length] ?? a })) };
        return this.selectable().filter((e) => {
            const s = entityShape(this.ed.drawing, e);
            return shapeSamples(s, 16).every((p) => insidePolygon(poly, p)) && intersect(s, edges).length === 0;
        }).map((e) => e.id);
    }

    // Entities the segment a-b crosses or touches.
    crossing(a: Pt, b: Pt): Id[] {
        const seg: Shape = { k: 'seg', a, b };
        return this.selectable().filter((e) => intersect(entityShape(this.ed.drawing, e), seg).length > 0).map((e) => e.id);
    }

    // Entities like the reference ones (same layer / color / type).
    like(refs: readonly Id[], key: (e: Readonly<Entity>) => string): Id[] {
        const d = this.ed.drawing;
        const keys = new Set(refs.map((id) => d.entity(id)).filter((e): e is Readonly<Entity> => !!e).map(key));
        return this.selectable().filter((e) => keys.has(key(e))).map((e) => e.id);
    }

    private addSel(ids: readonly Id[], what: string): void {
        const before = this.ed.selection.size;
        this.ed.setSelection([...this.ed.selection, ...ids]);
        const n = this.ed.selection.size - before;
        this.ed.message(what + ': ' + n + ' more selected (' + this.ed.selection.size + ' in all)');
    }

    // With a selection: use it as the reference at once; else click one entity.
    private byRef(id: string, label: string, key: (e: Readonly<Entity>) => string): void {
        if (this.ed.selection.size) {
            this.addSel(this.like([...this.ed.selection], key), label);
            return;
        }
        this.ed.startTool(new PickTool(this.ed, id, label, {
            repeat: false,
            step: (k) => (k.length ? null : { prompt: 'Select an entity', wants: ['any'] }),
            done: (k) => {
                const p = k[0];
                if (!p) return false;
                this.addSel(this.like([this.ed.drawing.ownerOf(p.id)], key), label);
                return true;
            },
        }), 'select');
    }

    register(add: Add): void {
        const d = (): typeof this.ed.drawing => this.ed.drawing;
        add('tp', 'Select polygon', () => {
            this.ed.startTool(new InfoPointsTool(this.ed, 'tp', 'Select polygon',
                ['Specify first corner', 'Specify next corner', 'Specify next corner (Enter: select)'], (p) => {
                    const ids = this.inPolygon(p);
                    this.ed.setSelection([...this.ed.selection, ...ids]);
                    return ids.length + ' inside';
                }, { open: true, min: 3, closed: true }), 'select');
        });
        add('tx', 'Select intersected entities', () => {
            this.ed.startTool(new TwoCornerTool(this.ed, 'tx', 'Select intersected entities', (a, b) => {
                this.addSel(this.crossing(a, b), 'Select intersected entities');
            }, 'line'), 'select');
        });
        add('tl', 'Select by layer', () => { this.byRef('tl', 'Select by layer', (e) => String(e.layer)); });
        add('tf', 'Select by color', () => {
            this.byRef('tf', 'Select by color', (e) => effectiveColor(e, d().layer(e.layer)).toLowerCase());
        });
        add('ty', 'Select same type', () => { this.byRef('ty', 'Select same type', (e) => e.type); });
        add('ts', 'Store selection', () => {
            this.stored = [...this.ed.selection];
            this.ed.message('Selection stored (' + this.stored.length + ' objects)');
        }, () => this.ed.selection.size > 0);
        add('tu', 'Use stored selection', () => {
            const ids = this.stored.filter((id) => d().entity(id));
            this.ed.setSelection(ids);
            this.ed.message('Stored selection: ' + this.ed.selection.size + ' of ' + this.stored.length + ' objects selected');
        }, () => this.stored.length > 0);
    }
}
