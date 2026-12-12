// Property painter PI (ROADMAP Phase 6): pick a source entity, then click the entities
// that get its layer, color, linetype, lineweight and linetype scale. No DOM.

import { entityShape } from '../core/entities';
import type { Shape } from '../core/geom';
import type { Attrs, Id, Pt } from '../core/types';
import type { CutHost } from './cut';
import { Tool } from './tool';

export type PaintAttrs = Pick<Attrs, 'layer' | 'color' | 'linetype' | 'lineweight' | 'ltscale'>;

export class PaintTool extends Tool {
    readonly id = 'pi';
    readonly label = 'Property painter';
    private src: Id | null = null;
    constructor(protected readonly ph: CutHost) {
        super(ph);
    }
    get prompt(): string { return this.src === null ? 'Click the entity to take the properties from' : 'Click the entities to paint'; }
    override get wantsPoint(): boolean { return false; }

    point(p: Pt): void {
        const id = this.ph.entityAt(p);
        if (id === null) {
            this.ph.message('Click on an entity', 'error');
            return;
        }
        if (this.src === null) {
            this.src = id;
            const sel = [...this.ph.selection].filter((x) => x !== id);
            if (sel.length) this.paint(sel);
            return;
        }
        this.paint([id]);
    }

    private paint(ids: Id[]): void {
        const s = this.src === null ? undefined : this.ph.drawing.entity(this.src);
        if (!s) return;
        const a: PaintAttrs = { layer: s.layer, color: s.color, linetype: s.linetype, lineweight: s.lineweight, ltscale: s.ltscale };
        this.ph.runEdit(this.label, (tx) => { for (const id of ids) tx.updateEntity(id, a); });
    }

    override escape(): boolean {
        if (this.src === null) return false;
        this.src = null;
        return true;
    }

    override preview(): Shape[] {
        const e = this.src === null ? undefined : this.ph.drawing.entity(this.src);
        return e ? [entityShape(this.ph.drawing, e)] : [];
    }
}
