// Number formatting for the UI (SPEC 3.1: up to `precision` decimals, trailing zeros
// removed). Angles are shown in degrees.

const DEG_SIGN = '\u00B0';

export function fmtNum(v: number, precision: number): string {
    if (!Number.isFinite(v)) return String(v);
    let s = v.toFixed(precision);
    if (s.includes('.')) s = s.replace(/0+$/, '').replace(/\.$/, '');
    if (s === '-0') s = '0';
    return s;
}

export function fmtDeg(rad: number, precision: number): string {
    return fmtNum((rad * 180) / Math.PI, precision) + DEG_SIGN;
}

// Value for an editable field (degrees without the sign).
export function fmtDegPlain(rad: number, precision: number): string {
    return fmtNum((rad * 180) / Math.PI, precision);
}
