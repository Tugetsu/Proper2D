// Text typed in a value box (owner 2026-12-15, Phase 16): an expression, or NAME=expression,
// which adds a parameter and uses it for that value. A box can only add one: changing a
// parameter is done in the Parameters panel. No DOM.

import { paramNameProblem } from '../core/params';
import { FUNCTION_NAMES, CONSTANT_NAMES } from '../core/expr';
import type { Param } from '../core/types';

const ASSIGN_RE = /^\s*([A-Za-z_][A-Za-z0-9_]*)\s*=(?!=)\s*(.*)$/;

export interface ValueText {
    name: string | null; // Parameter to add
    expr: string;
    problem: string | null; // Why the name cannot be added
}

export function readValue(text: string, params: readonly Readonly<Param>[]): ValueText {
    const m = ASSIGN_RE.exec(text);
    if (!m) return { name: null, expr: text.trim(), problem: null };
    const name = m[1] ?? '', expr = (m[2] ?? '').trim();
    const used = params.some((p) => p.name === name);
    return { name, expr, problem: used ? name + ' is in use already. Change its value in the Parameters panel' : paramNameProblem(name, params) };
}

export interface Suggestion {
    name: string;
    kind: 'parameter' | 'function' | 'constant';
}

// The name being typed at the caret of an expression and what it can become. The
// drawing's parameters come first. Nothing for a name that is complete and the only match.
export function suggest(text: string, caret: number, params: readonly Readonly<Param>[]): { from: number; to: number; list: Suggestion[] } {
    const head = /[A-Za-z_][A-Za-z0-9_]*$/.exec(text.slice(0, caret))?.[0] ?? '';
    const from = caret - head.length, to = caret + (/^[A-Za-z0-9_]*/.exec(text.slice(caret))?.[0].length ?? 0);
    const before = text[from - 1] ?? '';
    if (head === '' || /[0-9.]/.test(before)) return { from, to, list: [] };
    const low = head.toLowerCase();
    const all: Suggestion[] = [...params.map((p) => ({ name: p.name, kind: 'parameter' as const })),
        ...FUNCTION_NAMES.map((name) => ({ name, kind: 'function' as const })), ...CONSTANT_NAMES.map((name) => ({ name, kind: 'constant' as const }))];
    const list = all.filter((s) => s.name.toLowerCase().startsWith(low));
    return { from, to, list: list.length === 1 && list[0]?.name === head ? [] : list };
}
