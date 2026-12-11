// Pick tools: constraint and dimension tools ask for points and entities one by one
// (click near a node to pick the point, on an entity to pick the entity). No DOM.

import type { EntityType, Id, Pt } from '../core/types';
import { Tool, type ToolHost } from './tool';

export type Want = 'point' | 'line' | 'curve' | 'lcc' | 'any';

export type Pick =
    | { kind: 'point'; id: Id; at: Pt }
    | { kind: 'entity'; id: Id; type: EntityType; at: Pt };

export interface PickStep {
    prompt: string;
    wants: readonly Want[];
}

export interface PickFlow {
    // Next step for the picks so far, or null when the picks are complete.
    step(picks: readonly Pick[]): PickStep | null;
    // Apply the complete picks. Return false to stay at the same picks (error shown).
    done(picks: readonly Pick[]): boolean;
    repeat: boolean; // Start over after done (else leave the tool)
}

export interface PickHost extends ToolHost {
    pickAt(world: Pt, wants: readonly Want[]): Pick | null;
}

export function wantMatches(w: Want, type: EntityType): boolean {
    switch (w) {
        case 'point': return false;
        case 'line': return type === 'line';
        case 'curve': return type === 'circle' || type === 'arc';
        case 'lcc': return type === 'line' || type === 'circle' || type === 'arc';
        case 'any': return true;
    }
}

const WANT_TEXT: Readonly<Record<Want, string>> = {
    point: 'point', line: 'line', curve: 'circle or arc', lcc: 'line, circle or arc', any: 'entity',
};

export function wantsText(wants: readonly Want[]): string {
    return wants.map((w) => WANT_TEXT[w]).join(' or ');
}

export class PickTool extends Tool {
    private picks: Pick[] = [];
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
        this.hoverPick = st ? this.host.pickAt(world, st.wants) : null;
    }

    pick(world: Pt): void {
        const st = this.flow.step(this.picks);
        if (!st) return;
        const p = this.host.pickAt(world, st.wants);
        if (!p) {
            this.host.message('Select a ' + wantsText(st.wants), 'error');
            return;
        }
        if (this.picks.some((q) => q.kind === p.kind && q.id === p.id)) {
            this.host.message('Already selected; pick another one', 'error');
            return;
        }
        this.picks.push(p);
        if (this.flow.step(this.picks)) {
            this.host.message(this.label + ': ' + this.prompt);
            return;
        }
        const ok = this.flow.done(this.picks);
        if (!ok) {
            this.picks.pop();
            return;
        }
        this.picks = [];
        if (!this.flow.repeat) this.host.exitTool();
        else this.host.message(this.label + ': ' + this.prompt);
    }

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
