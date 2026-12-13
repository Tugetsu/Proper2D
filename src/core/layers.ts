// Sublayers (SPEC 4, Phase 12): a layer's parent is another layer. Hidden, frozen, locked,
// not exported and construction are inherited: a sublayer of a hidden layer is hidden.
// Color, linetype and lineweight are the layer's own. No DOM.

import type { Id, Layer } from './types';

export interface LayerSource {
    layer(id: Id): Readonly<Layer> | undefined;
    readonly layers: ReadonlyMap<Id, Readonly<Layer>>;
}

// Parent chain of a layer (parent first), stopping at a missing parent or a cycle.
export function layerAncestors(d: LayerSource, l: Readonly<Layer>): Readonly<Layer>[] {
    const out: Readonly<Layer>[] = [];
    const seen = new Set<Id>([l.id]);
    for (let p = l.parent === null ? undefined : d.layer(l.parent); p && !seen.has(p.id);
        p = p.parent === null ? undefined : d.layer(p.parent)) {
        out.push(p);
        seen.add(p.id);
    }
    return out;
}

// The layer with its flags combined with its ancestors' (a copy when any differs).
export function effectiveLayer(d: LayerSource, l: Readonly<Layer> | undefined): Readonly<Layer> | undefined {
    if (!l || l.parent === null) return l;
    const up = layerAncestors(d, l);
    if (up.length === 0) return l;
    const all = [l, ...up];
    return {
        ...l,
        visible: all.every((x) => x.visible), frozen: all.some((x) => x.frozen), locked: all.some((x) => x.locked),
        export: all.every((x) => x.export), construction: all.some((x) => x.construction),
    };
}

// Layers below a layer (children, their children, ...).
export function layerDescendants(d: LayerSource, id: Id): Id[] {
    const out: Id[] = [];
    const walk = (p: Id): void => {
        for (const l of d.layers.values()) {
            if (l.parent === p && !out.includes(l.id) && l.id !== id) {
                out.push(l.id);
                walk(l.id);
            }
        }
    };
    walk(id);
    return out;
}

// Layers in tree order (each parent before its children, siblings by name) with depth.
export function layerTree(d: LayerSource): { l: Readonly<Layer>; depth: number }[] {
    const byName = (a: Readonly<Layer>, b: Readonly<Layer>): number => a.name.localeCompare(b.name, 'en', { numeric: true });
    const all = [...d.layers.values()];
    const out: { l: Readonly<Layer>; depth: number }[] = [];
    const placed = new Set<Id>();
    const walk = (parent: Id | null, depth: number): void => {
        for (const l of all.filter((x) => x.parent === parent).sort(byName)) {
            if (placed.has(l.id)) continue;
            placed.add(l.id);
            out.push({ l, depth });
            walk(l.id, depth + 1);
        }
    };
    walk(null, 0);
    // Parents that do not exist (should not happen): at the top.
    for (const l of all.filter((x) => !placed.has(x.id)).sort(byName)) {
        out.push({ l, depth: 0 });
        placed.add(l.id);
        walk(l.id, 1);
    }
    return out;
}

// Full name with the parents ("Parts / Holes").
export function layerPath(d: LayerSource, l: Readonly<Layer>): string {
    return [...layerAncestors(d, l).reverse(), l].map((x) => x.name).join(' / ');
}
