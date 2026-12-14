// Command line input parsing (SPEC 3.2). No DOM.
//   x,y        absolute point
//   @dx,dy     relative to the relative zero
//   r<a        polar from the origin (a in degrees)
//   @r<a       polar from the relative zero
//   name=expr  assignment (tool option, later also parameters)
//   expr       plain value (distance along the cursor direction, radius, ...)
// Numbers can be expressions. `scale`: mm per display unit; coordinates and polar radii are
// typed in the display unit and returned in mm (a plain value is returned as typed).

import { evalExpr, splitTopLevel, type ParamValues } from '../core/expr';
import type { Pt } from '../core/types';

export type ParsedInput =
    | { kind: 'empty' }
    | { kind: 'word'; word: string } // A single bare word: command code or unknown name
    | { kind: 'assign'; name: string; expr: string }
    | { kind: 'point'; p: Pt }
    | { kind: 'value'; v: number; text: string }
    | { kind: 'error'; message: string };

const DEG = Math.PI / 180;
const WORD_RE = /^[A-Za-z][A-Za-z0-9]*$/;
const ASSIGN_RE = /^([A-Za-z_][A-Za-z0-9_]*)\s*=(?!=)\s*(.*)$/;

export function parseInput(raw: string, relZero: Pt, params: ParamValues = new Map(), scale = 1): ParsedInput {
    const text = raw.trim();
    if (text === '') return { kind: 'empty' };
    try {
        if (WORD_RE.test(text) && !params.has(text) && text !== 'pi') return { kind: 'word', word: text.toLowerCase() };
        const am = ASSIGN_RE.exec(text);
        if (am) {
            const name = am[1] ?? '';
            const expr = (am[2] ?? '').trim();
            if (expr === '') return { kind: 'error', message: 'Missing value after "="' };
            return { kind: 'assign', name, expr };
        }
        const rel = text.startsWith('@');
        const body = rel ? text.slice(1).trim() : text;
        const base = rel ? relZero : { x: 0, y: 0 };
        if (body.includes('<')) {
            const [rs, as, extra] = body.split('<');
            if (extra !== undefined || rs === undefined || as === undefined) return { kind: 'error', message: 'Bad polar coordinate' };
            const r = evalExpr(rs, params) * scale;
            const a = evalExpr(as, params) * DEG;
            return { kind: 'point', p: { x: base.x + r * Math.cos(a), y: base.y + r * Math.sin(a) } };
        }
        const parts = splitTopLevel(body, ',');
        if (parts.length === 2) {
            const x = evalExpr(parts[0] ?? '', params) * scale;
            const y = evalExpr(parts[1] ?? '', params) * scale;
            return { kind: 'point', p: { x: base.x + x, y: base.y + y } };
        }
        if (parts.length > 2) return { kind: 'error', message: 'Too many values (use x,y)' };
        if (rel) return { kind: 'error', message: 'Relative input needs @dx,dy or @r<a' };
        return { kind: 'value', v: evalExpr(body, params), text: body };
    } catch (e) {
        return { kind: 'error', message: e instanceof Error ? e.message : String(e) };
    }
}
