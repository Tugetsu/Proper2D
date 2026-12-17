// Pick tools: constraint and dimension tools ask for points and entities one by one
// (click near a node to pick the point, on an entity to pick the entity). No DOM.

import type { DimConstraint } from '../core/constraints';
import type { EntityType, Id, Pt } from '../core/types';
import { Tool, type ToolHost } from './tool';

// tan: line, circle, arc or ellipse (arc); on: tan or spline; joint: line, arc or spline (Bezier segment);
// area: circle, ellipse or closed polyline (the whole polyline, not a segment); arc: arc or arc segment;
// poly: a whole polyline, open or closed
// plain: a whole object with a mirror image (Symmetric): everything but texts, images and parts;
// eq: what Equal takes
export type Want = 'point' | 'line' | 'curve' | 'lcc' | 'tan' | 'on' | 'joint' | 'any' | 'area' | 'arc' | 'poly' | 'plain' | 'eq'
    | 'circle' | 'ellipse' | 'ellipseArc' | 'spline';

// The X and Y axes and the origin as picks: both, only the origin (a point), or neither.
export type AxesUse = 'both' | 'origin';

export type Pick =
    | { kind: 'point'; id: Id; at: Pt }
    | { kind: 'entity'; id: Id; type: EntityType; at: Pt };

export interface PickStep {
    prompt: string;
    wants: readonly Want[];
    axes?: AxesUse; // The axes / the origin can be picked too (an object at the same place wins)
    optional?: boolean; // Enter (or right click) completes the picks without this step
}

export interface PickFlow {
    // Next step for the picks so far, or null when the picks are complete.
    step(picks: readonly Pick[]): PickStep | null;
    // Apply the complete picks. Return false to stay at the same picks (error shown).
    done(picks: readonly Pick[]): boolean;
    repeat: boolean; // Start over after done (else leave the tool)
}

export interface PickHost extends ToolHost {
    // `skip`: ids picked already, so that the next one under them is found.
    pickAt(world: Pt, wants: readonly Want[], axes?: AxesUse, skip?: ReadonlySet<Id>): Pick | null;
}

// Do these picks (e.g. from the selection) complete the flow, step by step?
export function picksFit(flow: PickFlow, picks: readonly Pick[]): boolean {
    for (let i = 0; i < picks.length; i++) {
        const st = flow.step(picks.slice(0, i));
        const p = picks[i];
        if (!st || !p) return false;
        const ok = p.kind === 'point' ? st.wants.includes('point') : st.wants.some((w) => wantMatches(w, p.type));
        if (!ok) return false;
    }
    const last = flow.step(picks);
    return last === null || last.optional === true;
}

export function wantMatches(w: Want, type: EntityType): boolean {
    switch (w) {
        case 'point': return false;
        case 'line': return type === 'line';
        case 'curve': return type === 'circle' || type === 'arc';
        case 'lcc': return type === 'line' || type === 'circle' || type === 'arc';
        case 'tan': return wantMatches('lcc', type) || type === 'ellipse' || type === 'ellipseArc';
        case 'on': return wantMatches('tan', type) || type === 'spline';
        case 'joint': return type === 'line' || type === 'arc' || type === 'spline';
        case 'any': return true;
        case 'area': return type === 'circle' || type === 'ellipse' || type === 'polyline';
        case 'arc': return type === 'arc';
        case 'poly': return type === 'polyline';
        case 'plain': return type !== 'text' && type !== 'image' && type !== 'partRef';
        case 'eq': return wantMatches('tan', type);
        case 'circle':
        case 'ellipse':
        case 'ellipseArc':
        case 'spline': return type === w;
    }
}

const WANT_TEXT: Readonly<Record<Want, string>> = {
    point: 'point', line: 'line', curve: 'circle or arc', lcc: 'line, circle or arc', tan: 'line, circle, arc or ellipse',
    on: 'line, circle, arc, ellipse or spline', joint: 'line, arc, spline or Bezier segment', any: 'entity',
    area: 'circle, ellipse or closed polyline', arc: 'arc', poly: 'polyline', plain: 'object', eq: 'line, circle, arc or ellipse',
    circle: 'circle', ellipse: 'ellipse', ellipseArc: 'elliptic arc', spline: 'spline',
};

export function wantsText(wants: readonly Want[]): string {
    return wants.map((w) => WANT_TEXT[w]).join(' or ');
}

export class PickTool extends Tool {
    protected picks: Pick[] = [];
    hoverPick: Pick | null = null;

    constructor(protected override readonly host: PickHost, readonly id: string, readonly label: string,
        private readonly flow: PickFlow) {
        super(host);
    }

    get prompt(): string { return this.flow.step(this.picks)?.prompt ?? ''; }
    override get wantsPoint(): boolean { return false; }
    get picked(): readonly Pick[] { return this.picks; }

    // Pointer moved (raw world position): candidate under the cursor for highlighting.
    hover(world: Pt): void {
        const st = this.flow.step(this.picks);
        this.hoverPick = st ? this.find(world, st) : null;
    }

    // What is under the cursor for a step: something not picked yet when there is.
    protected find(world: Pt, st: PickStep): Pick | null {
        const skip = new Set(this.picks.map((p) => p.id));
        return this.host.pickAt(world, st.wants, st.axes, skip) ?? this.host.pickAt(world, st.wants, st.axes);
    }

    pick(world: Pt): void {
        const st = this.flow.step(this.picks);
        if (!st) return;
        const p = this.find(world, st);
        if (!p) {
            this.host.message('Select a ' + wantsText(st.wants), 'error');
            return;
        }
        if (this.picks.some((q) => q.kind === p.kind && q.id === p.id)) {
            this.host.message('Already selected; pick another one', 'error');
            return;
        }
        this.picks.push(p);
        if (!this.flow.step(this.picks)) this.complete();
    }

    // Enter: complete the picks when the current step is optional.
    override enter(): boolean {
        const st = this.flow.step(this.picks);
        if (!st?.optional || this.picks.length === 0) return false;
        this.complete();
        return true;
    }

    private complete(): void {
        const ok = this.flow.done(this.picks);
        if (!ok) {
            this.picks.pop();
            return;
        }
        this.picks = [];
        if (!this.flow.repeat) this.host.exitTool();
    }

    // A dimension drawn at the cursor, not added yet (Smart dimension).
    ghost(): DimConstraint | null { return null; }
    // Values shown on the canvas (Measure: the distance at its line).
    tags(): { p: Pt; text: string }[] { return []; }

    point(_p: Pt): void { /* Picks come through pick() */ }

    override escape(): boolean {
        if (this.picks.length === 0) return false;
        this.picks.pop();
        return true;
    }

    override finish(): void { this.picks = []; }

    // Ids of picked entities and points (highlighted while the tool runs).
    pickedIds(): { entities: Id[]; points: Id[] } {
        return {
            entities: this.picks.filter((p) => p.kind === 'entity').map((p) => p.id),
            points: this.picks.filter((p) => p.kind === 'point').map((p) => p.id),
        };
    }
}
