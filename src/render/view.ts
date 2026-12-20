// View transform: world (mm, Y up) <-> screen (CSS px, Y down). No DOM.

import { boxIsEmpty, type Box } from '../core/geom';
import type { Pt } from '../core/types';

export const MIN_SCALE = 1e-4; // px per mm
export const MAX_SCALE = 1e6;
export const VIEW_HISTORY = 50;

export interface ViewState {
    scale: number; // px per mm
    cx: number; // World point shown at the screen center
    cy: number;
}

export class View {
    scale = 4;
    cx = 0;
    cy = 0;
    width = 800; // Screen size in CSS px
    height = 600;
    private history: ViewState[] = [];

    get state(): ViewState { return { scale: this.scale, cx: this.cx, cy: this.cy }; }

    // The view with its history, kept by a file tab while another one is shown (Phase 17).
    saveAll(): { state: ViewState; history: ViewState[] } { return { state: this.state, history: [...this.history] }; }
    restoreAll(v: { state: ViewState; history: readonly ViewState[] }): void {
        this.scale = v.state.scale;
        this.cx = v.state.cx;
        this.cy = v.state.cy;
        this.history = [...v.history];
    }

    setSize(w: number, h: number): void {
        this.width = Math.max(1, w);
        this.height = Math.max(1, h);
    }

    toScreen(p: Pt): Pt {
        return { x: (p.x - this.cx) * this.scale + this.width / 2, y: (this.cy - p.y) * this.scale + this.height / 2 };
    }

    toWorld(s: Pt): Pt {
        return { x: (s.x - this.width / 2) / this.scale + this.cx, y: this.cy - (s.y - this.height / 2) / this.scale };
    }

    // World length of n screen pixels.
    px(n: number): number { return n / this.scale; }

    visibleBox(): Box {
        const a = this.toWorld({ x: 0, y: this.height });
        const b = this.toWorld({ x: this.width, y: 0 });
        return { minX: a.x, minY: a.y, maxX: b.x, maxY: b.y };
    }

    // Remember the current view for "previous view" (zoom/pan commands, not every wheel tick).
    push(): void {
        const s = this.state;
        const last = this.history.at(-1);
        if (last && last.scale === s.scale && last.cx === s.cx && last.cy === s.cy) return;
        this.history.push(s);
        if (this.history.length > VIEW_HISTORY) this.history.shift();
    }

    previous(): boolean {
        const s = this.history.pop();
        if (!s) return false;
        this.scale = s.scale;
        this.cx = s.cx;
        this.cy = s.cy;
        return true;
    }

    get historyDepth(): number { return this.history.length; }

    // Zoom by factor keeping the world point under screen point s fixed.
    zoomAt(s: Pt, factor: number): void {
        const w = this.toWorld(s);
        this.scale = Math.min(MAX_SCALE, Math.max(MIN_SCALE, this.scale * factor));
        const w2 = this.toWorld(s);
        this.cx += w.x - w2.x;
        this.cy += w.y - w2.y;
    }

    // Pan by a screen delta.
    panBy(dx: number, dy: number): void {
        this.cx -= dx / this.scale;
        this.cy += dy / this.scale;
    }

    // Fit a world box with a margin in px. Empty or degenerate boxes center on the point.
    fit(b: Box, marginPx = 20): void {
        if (boxIsEmpty(b)) return;
        const w = b.maxX - b.minX, h = b.maxY - b.minY;
        const availW = Math.max(1, this.width - 2 * marginPx), availH = Math.max(1, this.height - 2 * marginPx);
        this.cx = (b.minX + b.maxX) / 2;
        this.cy = (b.minY + b.maxY) / 2;
        if (w <= 0 && h <= 0) return;
        const s = Math.min(w > 0 ? availW / w : Infinity, h > 0 ? availH / h : Infinity);
        this.scale = Math.min(MAX_SCALE, Math.max(MIN_SCALE, s));
    }
}
