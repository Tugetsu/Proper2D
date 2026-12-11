// Linetypes (owner decision 2026-12-11: basic AutoCAD set). Pattern lengths in mm:
// positive = dash, negative = gap, 0 = dot. Values are the acad.lin inch patterns x 25.4.

export interface LinetypeDef {
    name: string;
    description: string; // ASCII sketch, written to DXF LTYPE
    pattern: readonly number[];
}

export const LINETYPES: readonly LinetypeDef[] = [
    { name: 'CONTINUOUS', description: 'Solid line', pattern: [] },
    { name: 'DASHED', description: 'Dashed __ __ __ __', pattern: [12.7, -6.35] },
    { name: 'HIDDEN', description: 'Hidden _ _ _ _ _ _', pattern: [6.35, -3.175] },
    { name: 'CENTER', description: 'Center ____ _ ____ _', pattern: [31.75, -6.35, 6.35, -6.35] },
    { name: 'DOT', description: 'Dot . . . . . . . .', pattern: [0, -6.35] },
    { name: 'DASHDOT', description: 'Dash dot __ . __ . __', pattern: [12.7, -6.35, 0, -6.35] },
    { name: 'PHANTOM', description: 'Phantom ____ _ _ ____', pattern: [31.75, -6.35, 6.35, -6.35, 6.35, -6.35] },
    { name: 'BORDER', description: 'Border __ __ . __ __ .', pattern: [12.7, -6.35, 12.7, -6.35, 0, -6.35] },
    { name: 'DIVIDE', description: 'Divide __ . . __ . .', pattern: [12.7, -6.35, 0, -6.35, 0, -6.35] },
];

export const LINETYPE_NAMES: readonly string[] = LINETYPES.map((l) => l.name);

export function linetypeDef(name: string): LinetypeDef | undefined {
    const u = name.toUpperCase();
    return LINETYPES.find((l) => l.name === u);
}

// Total pattern length in mm.
export function patternLength(p: readonly number[]): number {
    return p.reduce((s, v) => s + Math.abs(v), 0);
}

// Lineweights offered in the UI (mm, DXF standard set).
export const LINEWEIGHTS: readonly number[] = [0, 0.05, 0.09, 0.13, 0.15, 0.18, 0.2, 0.25, 0.3, 0.35, 0.4, 0.5,
    0.53, 0.6, 0.7, 0.8, 0.9, 1, 1.06, 1.2, 1.4, 1.58, 2, 2.11];
