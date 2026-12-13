// Info tools that take points (Phase 12): IO, IV, IL, IT, IP, IR, and the point step of IE.
// Results go to the command log; nothing in the drawing changes. No DOM.

import type { Shape } from '../core/geom';
import type { Pt } from '../core/types';
import { Tool, type ToolHost } from './tool';

// Points one by one; after the last one the report goes to the log and it starts over.
// With `open`, Enter ends the list (at least `min` points) instead of a fixed count.
export class InfoPointsTool extends Tool {
    private pts: Pt[] = [];

    constructor(host: ToolHost, readonly id: string, readonly label: string, private readonly prompts: readonly string[],
        private readonly report: (pts: readonly Pt[]) => string,
        private readonly opts: { open?: boolean; min?: number; closed?: boolean } = {}) {
        super(host);
    }

    get prompt(): string {
        const i = Math.min(this.pts.length, this.prompts.length - 1);
        return this.prompts[i] ?? '';
    }

    override base(): Pt | null { return this.pts.at(-1) ?? null; }

    point(p: Pt): void {
        this.pts.push({ x: p.x, y: p.y });
        if (!this.opts.open && this.pts.length >= this.prompts.length) this.finishList();
    }

    override enter(): boolean {
        if (!this.opts.open || this.pts.length === 0) return false;
        if (this.pts.length < (this.opts.min ?? 1)) {
            this.host.message('Give at least ' + String(this.opts.min ?? 1) + ' points', 'error');
            return true;
        }
        this.finishList();
        return true;
    }

    private finishList(): void {
        this.host.message(this.label + ': ' + this.report(this.pts));
        this.pts = [];
    }

    override escape(): boolean {
        if (this.pts.length === 0) return false;
        this.pts.pop();
        return true;
    }

    override preview(): Shape[] {
        const c = this.cursor;
        if (this.pts.length === 0 || !c) return [];
        const all = [...this.pts, c];
        const out: Shape[] = [];
        for (let i = 0; i + 1 < all.length; i++) {
            const a = all[i], b = all[i + 1];
            if (a && b) out.push({ k: 'seg', a, b });
        }
        const first = all[0];
        if (this.opts.closed && all.length > 2 && first) out.push({ k: 'seg', a: c, b: first });
        return out;
    }

    override finish(): void { this.pts = []; }
}
