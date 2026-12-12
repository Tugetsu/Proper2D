// DXF R12 (AC1009) ASCII writer: LINE, ARC, CIRCLE, POINT, 2D POLYLINE with bulges
// (Phase 5); layers with ACI color and
// linetype; LTYPE table. Exported: entities on visible, unfrozen, exportable,
// non-construction layers that are not construction entities themselves (SPEC 14).

import type { Drawing } from '../../core/drawing';
import { arcGeom, P } from '../../core/entities';
import { hexToAci, nearestAci } from '../../core/colors';
import { linetypeDef } from '../../core/linetypes';
import { partBulge, polyParts } from '../../core/poly';
import type { Entity, Id, Layer } from '../../core/types';
import { dxfName, dxfNum } from './common';

export interface DxfExportResult {
    text: string;
    entities: number;
    skipped: number; // Entities not exported (construction, hidden or non-exportable layer)
}

function layerAci(l: Readonly<Layer>): number {
    return hexToAci(l.color) ?? nearestAci(l.color);
}

function isExported(e: Readonly<Entity>, l: Readonly<Layer> | undefined): boolean {
    return !!l && !e.construction && l.visible && !l.frozen && l.export && !l.construction;
}

const deg = (r: number): number => (r * 180) / Math.PI;

export function writeDxfR12(d: Drawing): DxfExportResult {
    const out: string[] = [];
    const g = (code: number, v: string | number): void => {
        out.push(String(code).padStart(3, ' '), typeof v === 'number' ? dxfNum(v) : v);
    };

    // Unique DXF layer names.
    const names = new Map<Id, string>();
    const used = new Set<string>();
    for (const l of [...d.layers.values()].sort((a, b) => a.id - b.id)) {
        let n = dxfName(l.name);
        for (let i = 2; used.has(n.toUpperCase()); i++) n = dxfName(l.name) + '_' + i;
        used.add(n.toUpperCase());
        names.set(l.id, n);
    }

    const exported: Readonly<Entity>[] = [];
    let skipped = 0;
    for (const e of d.entities()) {
        if (isExported(e, d.layer(e.layer))) exported.push(e); else skipped++;
    }

    const linetypes = new Set<string>(['CONTINUOUS']);
    for (const l of d.layers.values()) linetypes.add(l.linetype);
    for (const e of exported) if (e.linetype !== 'bylayer') linetypes.add(e.linetype);

    g(0, 'SECTION');
    g(2, 'HEADER');
    g(9, '$ACADVER');
    g(1, 'AC1009');
    g(9, '$INSUNITS');
    g(70, '4');
    g(9, '$MEASUREMENT');
    g(70, '1');
    g(9, '$LTSCALE');
    g(40, d.settings.ltscale);
    g(0, 'ENDSEC');

    g(0, 'SECTION');
    g(2, 'TABLES');
    g(0, 'TABLE');
    g(2, 'LTYPE');
    g(70, String(linetypes.size));
    for (const name of linetypes) {
        const def = linetypeDef(name);
        const pat = def?.pattern ?? [];
        g(0, 'LTYPE');
        g(2, name);
        g(70, '0');
        g(3, def?.description ?? '');
        g(72, '65');
        g(73, String(pat.length));
        g(40, pat.reduce((s, v) => s + Math.abs(v), 0));
        for (const v of pat) g(49, v);
    }
    g(0, 'ENDTAB');
    g(0, 'TABLE');
    g(2, 'LAYER');
    g(70, String(d.layers.size));
    for (const l of [...d.layers.values()].sort((a, b) => a.id - b.id)) {
        g(0, 'LAYER');
        g(2, names.get(l.id) ?? '0');
        g(70, String((l.frozen ? 1 : 0) | (l.locked ? 4 : 0)));
        g(62, String(l.visible ? layerAci(l) : -layerAci(l))); // Negative color = layer off
        g(6, l.linetype);
    }
    g(0, 'ENDTAB');
    g(0, 'ENDSEC');

    g(0, 'SECTION');
    g(2, 'ENTITIES');
    for (const e of exported) {
        const common = (type: string): void => {
            g(0, type);
            g(8, names.get(e.layer) ?? '0');
            if (e.linetype !== 'bylayer') g(6, e.linetype);
            if (e.ltscale !== 1) g(48, e.ltscale);
            if (e.color !== 'bylayer') {
                g(62, String(typeof e.color === 'number' ? e.color : hexToAci(e.color) ?? nearestAci(e.color)));
            }
        };
        switch (e.type) {
            case 'line': {
                const a = P(d, e.p1), b = P(d, e.p2);
                common('LINE');
                g(10, a.x); g(20, a.y); g(30, 0);
                g(11, b.x); g(21, b.y); g(31, 0);
                break;
            }
            case 'circle': {
                const c = P(d, e.c);
                common('CIRCLE');
                g(10, c.x); g(20, c.y); g(30, 0);
                g(40, e.r);
                break;
            }
            case 'arc': {
                const ag = arcGeom(P(d, e.c), P(d, e.s), P(d, e.e));
                common('ARC');
                g(10, ag.c.x); g(20, ag.c.y); g(30, 0);
                g(40, ag.r);
                g(50, normDeg(deg(ag.a0)));
                g(51, normDeg(deg(ag.a1)));
                break;
            }
            case 'point': {
                const p = P(d, e.p);
                common('POINT');
                g(10, p.x); g(20, p.y); g(30, 0);
                break;
            }
            case 'polyline': {
                // R12 has no LWPOLYLINE: a 2D POLYLINE with VERTEX records and SEQEND.
                const parts = polyParts(d, e);
                common('POLYLINE');
                g(66, '1');
                g(10, 0); g(20, 0); g(30, 0);
                g(70, e.closed ? '1' : '0');
                e.v.forEach((pid, i) => {
                    const p = P(d, pid);
                    const part = parts[i];
                    g(0, 'VERTEX');
                    g(8, names.get(e.layer) ?? '0');
                    g(10, p.x); g(20, p.y); g(30, 0);
                    if (part && part.k === 'arc') g(42, partBulge(part));
                });
                g(0, 'SEQEND');
                g(8, names.get(e.layer) ?? '0');
                break;
            }
        }
    }
    g(0, 'ENDSEC');
    g(0, 'EOF');
    return { text: out.join('\n') + '\n', entities: exported.length, skipped };
}

function normDeg(a: number): number {
    const r = ((a % 360) + 360) % 360;
    return Number(r.toFixed(9)) === 360 ? 0 : r;
}
