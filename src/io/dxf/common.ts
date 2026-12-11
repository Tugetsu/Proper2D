// DXF helpers shared by reader and writer. No DOM.

// $INSUNITS code -> millimetres per drawing unit (0 = unitless: ask the user).
export const INSUNITS_MM: Readonly<Record<number, number>> = {
    1: 25.4, // Inches
    2: 304.8, // Feet
    3: 1609344, // Miles
    4: 1, // Millimetres
    5: 10, // Centimetres
    6: 1000, // Metres
    7: 1000000, // Kilometres
    8: 0.0000254, // Microinches
    9: 0.0254, // Mils
    10: 914.4, // Yards
    11: 1e-7, // Angstroms
    12: 1e-6, // Nanometres
    13: 0.001, // Microns
    14: 100, // Decimetres
};

export const UNIT_CHOICES: readonly { id: string; label: string; mm: number }[] = [
    { id: 'mm', label: 'Millimetres', mm: 1 },
    { id: 'cm', label: 'Centimetres', mm: 10 },
    { id: 'm', label: 'Metres', mm: 1000 },
    { id: 'in', label: 'Inches', mm: 25.4 },
    { id: 'ft', label: 'Feet', mm: 304.8 },
];

// Characters not allowed in DXF table names; control and non-ASCII characters too.
const BAD_CHARS = '<>/\\":;?*|=,`';

export function dxfName(name: string): string {
    let s = '';
    for (const ch of name) {
        const c = ch.charCodeAt(0);
        s += c < 32 || c > 126 || BAD_CHARS.includes(ch) ? '_' : ch;
    }
    s = s.trim();
    return s === '' ? '_' : s;
}

// Format a coordinate: up to 9 decimals, trailing zeros removed.
export function dxfNum(v: number): string {
    let s = v.toFixed(9);
    if (s.includes('.')) s = s.replace(/0+$/, '').replace(/\.$/, '');
    if (s === '-0') s = '0';
    return s;
}
