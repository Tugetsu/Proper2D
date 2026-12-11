// Named parameters (SPEC 7.2): evaluation in dependency order with cycle and
// unknown-name errors, name validation and renaming inside expressions.

import { evalExpr, isReservedName, NAME_RE, varsOf } from './expr';
import type { Param } from './types';

export interface ParamEval {
    values: Map<string, number>; // Parameters that evaluated
    errors: Map<string, string>; // Parameter name -> readable error
}

// Evaluate every parameter. Order in the list does not matter for dependencies; a
// parameter that depends on a failed one fails too.
export function evalParams(params: readonly Readonly<Param>[]): ParamEval {
    const values = new Map<string, number>();
    const errors = new Map<string, string>();
    const byName = new Map<string, Readonly<Param>>();
    for (const p of params) {
        if (byName.has(p.name)) errors.set(p.name, 'Duplicate parameter name "' + p.name + '"');
        byName.set(p.name, p);
    }
    const state = new Map<string, 'busy' | 'done'>();
    const visit = (name: string, path: string[]): void => {
        if (state.get(name) === 'done') return;
        const p = byName.get(name);
        if (!p) return;
        if (state.get(name) === 'busy') {
            const cyc = [...path.slice(path.indexOf(name)), name].join(' -> ');
            for (const n of path.slice(path.indexOf(name))) errors.set(n, 'Cycle: ' + cyc);
            return;
        }
        state.set(name, 'busy');
        let deps: Set<string>;
        try {
            deps = varsOf(p.expr);
        } catch (e) {
            errors.set(name, msg(e));
            state.set(name, 'done');
            return;
        }
        for (const dep of deps) visit(dep, [...path, name]);
        state.set(name, 'done');
        if (errors.has(name)) return;
        for (const dep of deps) {
            if (errors.has(dep)) {
                errors.set(name, 'Depends on "' + dep + '", which has an error');
                return;
            }
        }
        try {
            values.set(name, evalExpr(p.expr, values));
        } catch (e) {
            errors.set(name, msg(e));
        }
    };
    for (const p of params) visit(p.name, []);
    return { values, errors };
}

const msg = (e: unknown): string => (e instanceof Error ? e.message : String(e));

// Readable problem with a new parameter name, or null when it is usable.
export function paramNameProblem(name: string, params: readonly Readonly<Param>[], except?: string): string | null {
    if (!NAME_RE.test(name)) return 'Parameter names start with a letter or "_" and contain letters, digits and "_"';
    if (isReservedName(name)) return '"' + name + '" is a function or constant name';
    if (name !== except && params.some((p) => p.name === name)) return 'A parameter named "' + name + '" already exists';
    return null;
}

const TOKEN_RE = /[A-Za-z_][A-Za-z0-9_]*|[0-9]*\.?[0-9]+(?:[eE][-+]?[0-9]+)?|[0-9]+\.|[\s\S]/g;

// Replace the parameter name `from` by `to` in an expression (whole names only; a
// function call of the same name is left alone).
export function renameInExpr(src: string, from: string, to: string): string {
    const toks = src.match(TOKEN_RE) ?? [];
    let out = '';
    for (let i = 0; i < toks.length; i++) {
        const t = toks[i] ?? '';
        if (t === from) {
            let j = i + 1;
            while (j < toks.length && /^\s$/.test(toks[j] ?? '')) j++;
            out += toks[j] === '(' ? t : to;
        } else {
            out += t;
        }
    }
    return out;
}
