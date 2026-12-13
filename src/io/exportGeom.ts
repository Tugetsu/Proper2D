// Geometry for the SVG, PDF and PNG exports (SPEC 14): the drawing's exportable
// entities (same rules as DXF: visible, unfrozen, exportable unless all layers are asked
// for, not construction; optionally the selection only) with part instances exploded
// and texts as their glyph outlines, each with its effective color and lineweight.
// White (ACI 7) is drawn black on paper, as CAD programs plot it. Images are left out
// unless asked for (PDF and PNG, SPEC 14); then they come in their own list. No DOM.

import { effectiveLayer } from '../core/layers';
import { Drawing } from '../core/drawing';
import { effectiveColor, effectiveLineweight, entityShape } from '../core/entities';
import { boxUnion, shapeBox, type Box, type Shape } from '../core/geom';
import { explodedCopy } from '../core/parts';
import { textLayout } from '../core/text';
import type { Entity, Id, ImageRec, Layer, Pt } from '../core/types';
import { imageCorners } from '../core/image';

export interface ExportItem {
    shape: Shape; // Never a point
    color: string; // #rrggbb
    width: number; // Lineweight, mm (0 = thinnest line)
    layer: string; // Layer name
}

// An image to export: its data, frame (lower left corner o, edge vectors ax, ay) and
// display settings.
export interface ExportImage {
    rec: ImageRec;
    o: Pt;
    ax: Pt;
    ay: Pt;
    opacity: number;
    brightness: number;
    contrast: number;
    invert: boolean;
    layer: string;
}

export interface ExportGeom {
    items: ExportItem[];
    images: ExportImage[]; // In draw order; drawn under the vector items
    layers: string[]; // Layer names in drawing order (those with items)
    entities: number; // Entities exported
    skipped: number; // Entities left out (construction, hidden or non-exportable layers, points)
    box: Box | null;
}

export interface ExportGeomOptions {
    selection?: Iterable<Id> | null;
    allLayers?: boolean;
    paper?: 'light' | 'dark'; // Light (default): white is drawn black; dark: as it is
    images?: boolean; // Include images (default: left out)
}

export function selectionCopy(d: Drawing, ids: Iterable<Id>): Drawing {
    const keep = new Set(ids);
    const c = new Drawing(structuredClone(d.toData()));
    const drop = [...c.entities()].filter((e) => !keep.has(e.id)).map((e) => e.id);
    if (drop.length) c.transact('Selection only', (tx) => { tx.removeEntities(drop); });
    return c;
}

export function exportable(e: Readonly<Entity>, l: Readonly<Layer> | undefined, allLayers = false): boolean {
    return !!l && !e.construction && l.visible && !l.frozen && (l.export || allLayers) && !l.construction;
}

export function exportGeometry(src: Drawing, opts: ExportGeomOptions = {}): ExportGeom {
    const d = explodedCopy(opts.selection ? selectionCopy(src, opts.selection) : src);
    const items: ExportItem[] = [];
    const images: ExportImage[] = [];
    const used = new Set<string>();
    let entities = 0, skipped = 0;
    let box: Box | null = null;
    const paperColor = (c: string): string => (opts.paper !== 'dark' && c.toLowerCase() === '#ffffff' ? '#000000' : c);
    for (const e of d.entities()) {
        const l = effectiveLayer(d, d.layer(e.layer));
        if (!exportable(e, l, opts.allLayers) || e.type === 'point' || (e.type === 'image' && !opts.images)) {
            skipped++;
            continue;
        }
        entities++;
        if (e.type === 'image') {
            const rec = d.image(e.image);
            if (!rec) continue;
            const c = imageCorners(d, e);
            images.push({ rec: structuredClone(rec), o: c[0], ax: { ...e.ax }, ay: { ...e.ay }, opacity: e.opacity,
                brightness: e.brightness, contrast: e.contrast, invert: e.invert, layer: l?.name ?? '0' });
            for (const p of c) box = box ? boxUnion(box, { minX: p.x, minY: p.y, maxX: p.x, maxY: p.y })
                : { minX: p.x, minY: p.y, maxX: p.x, maxY: p.y };
            used.add(l?.name ?? '0');
            continue;
        }
        const color = paperColor(effectiveColor(e, l)), width = effectiveLineweight(e, l), layer = l?.name ?? '0';
        const shapes: Shape[] = e.type === 'text'
            ? textLayout(d, e).paths.map((g) => ({ k: 'path', parts: g.parts, closed: g.closed }))
            : [entityShape(d, e)];
        for (const shape of shapes) {
            items.push({ shape, color, width, layer });
            const b = shapeBox(shape);
            box = box ? boxUnion(box, b) : b;
        }
        used.add(layer);
    }
    const layers = [...d.layers.values()].sort((a, b) => a.id - b.id).map((l) => l.name).filter((n) => used.has(n));
    return { items, images, layers, entities, skipped, box };
}
