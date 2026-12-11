// Expression parser and evaluator for parameters and dimension values.
// Grammar:
//   expr   := term (('+' | '-') term)*
//   term   := unary (('*' | '/') unary)*
//   unary  := ('+' | '-') unary | power
//   power  := atom ('^' unary)?
//   atom   := number | name | name '(' args ')' | '(' expr ')'
// Trig functions use degrees.

const DEG = Math.PI / 180;

const FUNCS = {
    sin: (a) => Math.sin(a * DEG),
    cos: (a) => Math.cos(a * DEG),
    tan: (a) => Math.tan(a * DEG),
    asin: (a) => Math.asin(a) / DEG,
    acos: (a) => Math.acos(a) / DEG,
    atan: (a) => Math.atan(a) / DEG,
    atan2: (y, x) => Math.atan2(y, x) / DEG,
    sqrt: Math.sqrt,
    abs: Math.abs,
    min: Math.min,
    max: Math.max,
    round: Math.round,
    floor: Math.floor,
    ceil: Math.ceil,
};

const CONSTS = {
    pi: Math.PI,
};

export const NAME_RE = /^[A-Za-z_][A-Za-z0-9_]*$/;

export function isReservedName(name) {
    return Object.prototype.hasOwnProperty.call(FUNCS, name) ||
        Object.prototype.hasOwnProperty.call(CONSTS, name);
}

function tokenize(src) {
    const toks = [];
    let i = 0;
    while (i < src.length) {
        const ch = src[i];
        if (ch === ' ' || ch === '\t') {
            i++;
            continue;
        }
        if (/[0-9.]/.test(ch)) {
            const m = /^([0-9]*\.?[0-9]+([eE][-+]?[0-9]+)?|[0-9]+\.)/.exec(src.slice(i));
            if (!m) throw new Error('Bad number at ' + i);
            toks.push({ t: 'num', v: parseFloat(m[0]) });
            i += m[0].length;
            continue;
        }
        if (/[A-Za-z_]/.test(ch)) {
            const m = /^[A-Za-z_][A-Za-z0-9_]*/.exec(src.slice(i));
            toks.push({ t: 'name', v: m[0] });
            i += m[0].length;
            continue;
        }
        if ('+-*/^(),'.includes(ch)) {
            toks.push({ t: ch });
            i++;
            continue;
        }
        throw new Error('Unexpected character "' + ch + '"');
    }
    toks.push({ t: 'end' });
    return toks;
}

// Parse to AST. AST nodes: {k:'num',v} {k:'var',n} {k:'neg',a} {k:'bin',op,a,b} {k:'call',n,args}
export function parse(src) {
    const toks = tokenize(String(src));
    let pos = 0;
    const peek = () => toks[pos];
    const take = (t) => {
        if (toks[pos].t !== t) throw new Error('Expected "' + t + '"');
        return toks[pos++];
    };

    function expr() {
        let a = term();
        while (peek().t === '+' || peek().t === '-') {
            const op = toks[pos++].t;
            a = { k: 'bin', op, a, b: term() };
        }
        return a;
    }
    function term() {
        let a = unary();
        while (peek().t === '*' || peek().t === '/') {
            const op = toks[pos++].t;
            a = { k: 'bin', op, a, b: unary() };
        }
        return a;
    }
    function unary() {
        if (peek().t === '-') {
            pos++;
            return { k: 'neg', a: unary() };
        }
        if (peek().t === '+') {
            pos++;
            return unary();
        }
        return power();
    }
    function power() {
        const a = atom();
        if (peek().t === '^') {
            pos++;
            return { k: 'bin', op: '^', a, b: unary() };
        }
        return a;
    }
    function atom() {
        const t = peek();
        if (t.t === 'num') {
            pos++;
            return { k: 'num', v: t.v };
        }
        if (t.t === 'name') {
            pos++;
            if (peek().t === '(') {
                pos++;
                const args = [];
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
    if (peek().t !== 'end') throw new Error('Unexpected "' + peek().t + '"');
    return ast;
}

// Collect variable names referenced by an expression.
export function varsOf(src) {
    const out = new Set();
    const walk = (n) => {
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

// lookup(name) -> number, or throws.
export function evalAst(n, lookup) {
    switch (n.k) {
        case 'num':
            return n.v;
        case 'var':
            if (Object.prototype.hasOwnProperty.call(CONSTS, n.n)) return CONSTS[n.n];
            return lookup(n.n);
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
            const f = FUNCS[n.n];
            if (!f) throw new Error('Unknown function "' + n.n + '"');
            return f(...n.args.map((a) => evalAst(a, lookup)));
        }
    }
    throw new Error('Bad expression');
}

// Evaluate the parameter list [{name, expr}] in dependency order.
// Returns {values: Map name->number, errors: Map name->message}.
export function evalParams(params) {
    const byName = new Map();
    const errors = new Map();
    const values = new Map();
    for (const p of params) {
        if (!NAME_RE.test(p.name)) {
            errors.set(p.name, 'Invalid name');
            continue;
        }
        if (isReservedName(p.name)) {
            errors.set(p.name, 'Reserved name');
            continue;
        }
        if (byName.has(p.name)) {
            errors.set(p.name, 'Duplicate name');
            continue;
        }
        byName.set(p.name, p);
    }
    const state = new Map(); // name -> 'busy' | 'done'

    function get(name) {
        if (values.has(name)) return values.get(name);
        if (errors.has(name)) throw new Error('Parameter "' + name + '" has an error');
        const p = byName.get(name);
        if (!p) throw new Error('Unknown parameter "' + name + '"');
        if (state.get(name) === 'busy') throw new Error('Circular reference via "' + name + '"');
        state.set(name, 'busy');
        try {
            const v = evalAst(parse(p.expr), get);
            if (!Number.isFinite(v)) throw new Error('Result is not finite');
            values.set(name, v);
            return v;
        } catch (e) {
            if (!errors.has(name)) errors.set(name, e.message);
            throw e;
        } finally {
            state.set(name, 'done');
        }
    }

    for (const name of byName.keys()) {
        try {
            get(name);
        } catch (e) {
            // Recorded in errors.
        }
    }
    return { values, errors };
}

export function evalExpr(src, values) {
    const v = evalAst(parse(src), (name) => {
        if (!values.has(name)) throw new Error('Unknown parameter "' + name + '"');
        return values.get(name);
    });
    if (!Number.isFinite(v)) throw new Error('Result is not finite');
    return v;
}

// Format a number for display: up to 4 decimals, trailing zeros removed.
export function fmt(v) {
    if (!Number.isFinite(v)) return String(v);
    let s = v.toFixed(4);
    if (s.includes('.')) s = s.replace(/0+$/, '').replace(/\.$/, '');
    if (s === '-0') s = '0';
    return s;
}

// True when the expression is a plain number literal.
export function isPlainNumber(src) {
    return /^\s*[-+]?([0-9]*\.?[0-9]+([eE][-+]?[0-9]+)?|[0-9]+\.)\s*$/.test(String(src));
}
