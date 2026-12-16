// Expression parser and evaluator (ported from prototype/src/expr.js).
// Grammar:
//   expr   := term (('+' | '-') term)*
//   term   := unary (('*' | '/') unary)*
//   unary  := ('+' | '-') unary | power
//   power  := atom ('^' unary)?
//   atom   := number | name | name '(' args ')' | '(' expr ')'
// Trig functions use degrees (SPEC 7.2).

const DEG = Math.PI / 180;

type Fn = (...a: number[]) => number;

const FUNCS: Record<string, Fn> = {
    sin: (a = NaN) => Math.sin(a * DEG),
    cos: (a = NaN) => Math.cos(a * DEG),
    tan: (a = NaN) => Math.tan(a * DEG),
    asin: (a = NaN) => Math.asin(a) / DEG,
    acos: (a = NaN) => Math.acos(a) / DEG,
    atan: (a = NaN) => Math.atan(a) / DEG,
    atan2: (y = NaN, x = NaN) => Math.atan2(y, x) / DEG,
    sqrt: (a = NaN) => Math.sqrt(a),
    abs: (a = NaN) => Math.abs(a),
    min: (...a) => Math.min(...a),
    max: (...a) => Math.max(...a),
    round: (a = NaN) => Math.round(a),
    floor: (a = NaN) => Math.floor(a),
    ceil: (a = NaN) => Math.ceil(a),
};

const CONSTS: Record<string, number> = { pi: Math.PI };

export const NAME_RE = /^[A-Za-z_][A-Za-z0-9_]*$/;

const has = (o: object, k: string): boolean => Object.prototype.hasOwnProperty.call(o, k);

export const FUNCTION_NAMES: readonly string[] = Object.keys(FUNCS).sort();
export const CONSTANT_NAMES: readonly string[] = Object.keys(CONSTS).sort();

export function isReservedName(name: string): boolean {
    return has(FUNCS, name) || has(CONSTS, name);
}

type Tok = { t: 'num'; v: number } | { t: 'name'; v: string } | { t: '+' | '-' | '*' | '/' | '^' | '(' | ')' | ',' | 'end' };

export type Ast =
    | { k: 'num'; v: number }
    | { k: 'var'; n: string }
    | { k: 'neg'; a: Ast }
    | { k: 'bin'; op: '+' | '-' | '*' | '/' | '^'; a: Ast; b: Ast }
    | { k: 'call'; n: string; args: Ast[] };

const NUM_RE = /^([0-9]*\.?[0-9]+([eE][-+]?[0-9]+)?|[0-9]+\.)/;
const NAME_TOK_RE = /^[A-Za-z_][A-Za-z0-9_]*/;

function tokenize(src: string): Tok[] {
    const toks: Tok[] = [];
    let i = 0;
    while (i < src.length) {
        const ch = src.charAt(i);
        if (ch === ' ' || ch === '\t') {
            i++;
            continue;
        }
        if (/[0-9.]/.test(ch)) {
            const m = NUM_RE.exec(src.slice(i));
            if (!m) throw new Error('Bad number at ' + i);
            toks.push({ t: 'num', v: parseFloat(m[0]) });
            i += m[0].length;
            continue;
        }
        if (/[A-Za-z_]/.test(ch)) {
            const m = NAME_TOK_RE.exec(src.slice(i));
            const v = m ? m[0] : ch;
            toks.push({ t: 'name', v });
            i += v.length;
            continue;
        }
        if (ch === '+' || ch === '-' || ch === '*' || ch === '/' || ch === '^' || ch === '(' || ch === ')' ||
            ch === ',') {
            toks.push({ t: ch });
            i++;
            continue;
        }
        throw new Error('Unexpected character "' + ch + '"');
    }
    toks.push({ t: 'end' });
    return toks;
}

export function parse(src: string): Ast {
    const toks = tokenize(src);
    let pos = 0;
    const peek = (): Tok => toks[pos] ?? { t: 'end' };
    const take = (t: Tok['t']): void => {
        if (peek().t !== t) throw new Error('Expected "' + t + '"');
        pos++;
    };

    function expr(): Ast {
        let a = term();
        for (let t = peek().t; t === '+' || t === '-'; t = peek().t) {
            pos++;
            a = { k: 'bin', op: t, a, b: term() };
        }
        return a;
    }
    function term(): Ast {
        let a = unary();
        for (let t = peek().t; t === '*' || t === '/'; t = peek().t) {
            pos++;
            a = { k: 'bin', op: t, a, b: unary() };
        }
        return a;
    }
    function unary(): Ast {
        const t = peek().t;
        if (t === '-') {
            pos++;
            return { k: 'neg', a: unary() };
        }
        if (t === '+') {
            pos++;
            return unary();
        }
        return power();
    }
    function power(): Ast {
        const a = atom();
        if (peek().t === '^') {
            pos++;
            return { k: 'bin', op: '^', a, b: unary() };
        }
        return a;
    }
    function atom(): Ast {
        const t = peek();
        if (t.t === 'num') {
            pos++;
            return { k: 'num', v: t.v };
        }
        if (t.t === 'name') {
            pos++;
            if (peek().t === '(') {
                pos++;
                const args: Ast[] = [];
                if (peek().t !== ')') {
                    args.push(expr());
                    while (peek().t === ',') {
                        pos++;
                        args.push(expr());
                    }
                }
                take(')');
                return { k: 'call', n: t.v, args };
            }
            return { k: 'var', n: t.v };
        }
        if (t.t === '(') {
            pos++;
            const a = expr();
            take(')');
            return a;
        }
        throw new Error('Unexpected ' + (t.t === 'end' ? 'end of expression' : '"' + t.t + '"'));
    }

    const ast = expr();
    const rest = peek();
    if (rest.t !== 'end') throw new Error('Unexpected "' + (rest.t === 'num' || rest.t === 'name' ? String(rest.v) : rest.t) + '"');
    return ast;
}

export function varsOf(src: string): Set<string> {
    const out = new Set<string>();
    const walk = (n: Ast): void => {
        if (n.k === 'var') out.add(n.n);
        else if (n.k === 'neg') walk(n.a);
        else if (n.k === 'bin') {
            walk(n.a);
            walk(n.b);
        } else if (n.k === 'call') n.args.forEach(walk);
    };
    walk(parse(src));
    return out;
}

export function evalAst(n: Ast, lookup: (name: string) => number): number {
    switch (n.k) {
        case 'num':
            return n.v;
        case 'var': {
            const c = CONSTS[n.n];
            if (c !== undefined) return c;
            return lookup(n.n);
        }
        case 'neg':
            return -evalAst(n.a, lookup);
        case 'bin': {
            const a = evalAst(n.a, lookup);
            const b = evalAst(n.b, lookup);
            switch (n.op) {
                case '+': return a + b;
                case '-': return a - b;
                case '*': return a * b;
                case '/': return a / b;
                case '^': return Math.pow(a, b);
            }
            break;
        }
        case 'call': {
            const f = has(FUNCS, n.n) ? FUNCS[n.n] : undefined;
            if (!f) throw new Error('Unknown function "' + n.n + '"');
            return f(...n.args.map((a) => evalAst(a, lookup)));
        }
    }
    throw new Error('Bad expression');
}

export type ParamValues = ReadonlyMap<string, number>;

// Evaluate an expression with parameter values. Throws with a readable message.
export function evalExpr(src: string, values: ParamValues = new Map()): number {
    const v = evalAst(parse(src), (name) => {
        const x = values.get(name);
        if (x === undefined) throw new Error('Unknown parameter "' + name + '"');
        return x;
    });
    if (!Number.isFinite(v)) throw new Error('Result is not finite');
    return v;
}

// True when the expression is a plain number literal.
export function isPlainNumber(src: string): boolean {
    return /^\s*[-+]?([0-9]*\.?[0-9]+([eE][-+]?[0-9]+)?|[0-9]+\.)\s*$/.test(src);
}

// Split at commas that are not inside parentheses: "max(1,2), 3" -> ["max(1,2)", " 3"].
export function splitTopLevel(src: string, sep: string): string[] {
    const out: string[] = [];
    let depth = 0;
    let start = 0;
    for (let i = 0; i < src.length; i++) {
        const ch = src.charAt(i);
        if (ch === '(') depth++;
        else if (ch === ')') depth--;
        else if (ch === sep && depth === 0) {
            out.push(src.slice(start, i));
            start = i + 1;
        }
    }
    out.push(src.slice(start));
    return out;
}
