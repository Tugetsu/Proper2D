// Smart texts (owner 2026-12-21): codes in a text that show a value: =.date, =.saved,
// =.filename, =.param(L) ... The text keeps the code; what is drawn, exported and printed is the
// value. A code that means nothing stays as it is typed; ==.date shows "=.date".
// The facts about the file (name, last save, time ...) are set by the app for the drawing it
// shows, as the loaded fonts are. No DOM.

import type { Drawing } from './drawing';
import { evalExpr } from './expr';
import { evalParams, renameInExpr } from './params';

export interface TextInfo {
    now: number; // ms: refreshed when a file is opened, saved, printed or exported
    savedAt: number | null; // ms of the last save, null: never saved
    fileName: string;
    path: string; // Full path, or the name when there is none (browser, not saved)
    author: string; // Preferences
    scale: string; // "1:10": print preview, printing and PDF; otherwise 1:1
}

let info: TextInfo = { now: 0, savedAt: null, fileName: '', path: '', author: '', scale: '1:1' };
let version = 0;

export const textInfo = (): Readonly<TextInfo> => info;

// Changes with every new fact (caches of drawn texts use it).
export const textInfoVersion = (): number => version;

// Returns true when something changed.
export function setTextInfo(n: TextInfo): boolean {
    if ((Object.keys(n) as (keyof TextInfo)[]).every((k) => n[k] === info[k])) return false;
    info = { ...n };
    version++;
    return true;
}

// ---- dates ----

const DATE_TOKEN = /y+|m+|d+|h+|s+|[^a-z]|[a-z]/g;

// d dd m mm yy yyyy h hh mm ss with any signs between them, as in a spreadsheet: m is the month,
// but the minutes after h or before s. Null when the format holds something else.
export function formatDate(ms: number, format: string): string | null {
    const t = new Date(ms);
    const toks = format.toLowerCase().match(DATE_TOKEN) ?? [];
    const letters = toks.filter((k) => /^[a-z]/.test(k));
    if (!letters.length) return null;
    const two = (v: number): string => String(v).padStart(2, '0');
    let out = '', li = -1;
    for (const k of toks) {
        if (!/^[a-z]/.test(k)) {
            out += k;
            continue;
        }
        li++;
        const minutes = (letters[li - 1] ?? '').startsWith('h') || (letters[li + 1] ?? '').startsWith('s');
        switch (k) {
            case 'yyyy': out += String(t.getFullYear()).padStart(4, '0'); break;
            case 'yy': out += two(t.getFullYear() % 100); break;
            case 'm': out += String(minutes ? t.getMinutes() : t.getMonth() + 1); break;
            case 'mm': out += two(minutes ? t.getMinutes() : t.getMonth() + 1); break;
            case 'd': out += String(t.getDate()); break;
            case 'dd': out += two(t.getDate()); break;
            case 'h': out += String(t.getHours()); break;
            case 'hh': out += two(t.getHours()); break;
            case 's': out += String(t.getSeconds()); break;
            case 'ss': out += two(t.getSeconds()); break;
            default: return null;
        }
    }
    return out;
}

// ---- codes ----

const NAMES = ['date', 'time', 'saved', 'filename', 'path', 'author', 'scale', 'param'] as const;
export type SmartName = typeof NAMES[number];
const isName = (s: string): s is SmartName => (NAMES as readonly string[]).includes(s);

const DEFAULT_FORMAT = { date: 'yyyy-mm-dd', time: 'hh:mm', saved: 'yyyy-mm-dd hh:mm' } as const;

interface Code {
    from: number;
    nameEnd: number;
    to: number; // After the brackets, when there are any
    signs: number; // "=" before the dot; two or more: not a code but a text about one
    name: SmartName;
    arg: string | null; // Inside the brackets
}

// End of the brackets that open at `i` (index after the closing one), or -1.
function closing(text: string, i: number): number {
    let depth = 0;
    for (let k = i; k < text.length && text[k] !== '\n'; k++) {
        if (text[k] === '(') depth++;
        else if (text[k] === ')' && --depth === 0) return k + 1;
    }
    return -1;
}

function codes(text: string): Code[] {
    if (!text.includes('=.')) return [];
    const out: Code[] = [];
    const re = /(=+)\.([A-Za-z]+)/g;
    for (let m = re.exec(text); m; m = re.exec(text)) {
        const name = (m[2] ?? '').toLowerCase();
        if (!isName(name)) continue;
        const nameEnd = re.lastIndex, end = text[nameEnd] === '(' ? closing(text, nameEnd) : -1;
        out.push({ from: m.index, nameEnd, to: end < 0 ? nameEnd : end, signs: (m[1] ?? '').length, name,
            arg: end < 0 ? null : text.slice(nameEnd + 1, end - 1) });
        if (end > 0) re.lastIndex = end;
    }
    return out;
}

// "L/2, 1": the expression and its decimals.
function paramArg(arg: string): { expr: string; decimals: number | null } {
    const m = /^(.*),\s*(\d)\s*$/.exec(arg);
    return m ? { expr: m[1] ?? '', decimals: Number(m[2]) } : { expr: arg, decimals: null };
}

const paramCache = new WeakMap<Drawing, { rev: number; values: Map<string, number> }>();
function paramValues(d: Drawing): Map<string, number> {
    const hit = paramCache.get(d);
    if (hit && hit.rev === d.changeRev) return hit.values;
    const values = evalParams(d.params).values;
    paramCache.set(d, { rev: d.changeRev, values });
    return values;
}

// The value of a code and where the code ends (brackets it does not know are text after it), or
// what is wrong with it.
function valueOf(c: Code, d: Drawing): { value: string; to: number } | { problem: string } {
    const plain = (value: string): { value: string; to: number } => ({ value, to: c.arg?.trim() === '' ? c.to : c.nameEnd });
    switch (c.name) {
        case 'date':
        case 'time':
        case 'saved': {
            const at = c.name === 'saved' ? info.savedAt : info.now;
            const f = c.arg === null || c.arg.trim() === '' ? DEFAULT_FORMAT[c.name] : c.arg;
            const value = formatDate(at ?? 0, f);
            if (value === null) return { problem: 'format "' + f + '" is not known; use d, m, yyyy, h, mm, ss' };
            return { value: at === null ? 'not saved' : value, to: c.to };
        }
        case 'filename':
            if (c.arg?.trim().toLowerCase() === 'noext') return { value: info.fileName.replace(/\.p2d$/i, ''), to: c.to };
            return plain(info.fileName);
        case 'path': return plain(info.path);
        case 'author': return info.author ? plain(info.author) : { problem: 'write your name in Edit > Preferences' };
        case 'scale': return plain(info.scale);
        case 'param': {
            if (c.arg === null || c.arg.trim() === '') return { problem: 'needs a parameter, e.g. =.param(L)' };
            const { expr, decimals } = paramArg(c.arg);
            try {
                const v = evalExpr(expr, paramValues(d));
                if (!Number.isFinite(v)) return { problem: 'has no value' };
                return { value: decimals === null ? String(Number(v.toFixed(d.settings.precision))) : v.toFixed(decimals), to: c.to };
            } catch (e) {
                return { problem: e instanceof Error ? e.message : String(e) };
            }
        }
    }
}

// The text as it is shown.
export function shownText(d: Drawing, text: string): string {
    let out = '', at = 0;
    for (const c of codes(text)) {
        if (c.signs > 1) {
            out += text.slice(at, c.from);
            at = c.from + 1; // One "=" less
            continue;
        }
        const v = valueOf(c, d);
        if ('problem' in v) continue; // As typed
        out += text.slice(at, c.from) + v.value;
        at = v.to;
    }
    return out + text.slice(at);
}

// What is wrong with the first code that shows no value, or null.
export function smartProblem(d: Drawing, text: string): string | null {
    for (const c of codes(text)) {
        if (c.signs > 1) continue;
        const v = valueOf(c, d);
        if ('problem' in v) return text.slice(c.from, c.to) + ': ' + v.problem;
    }
    return null;
}

// The text has a code (of this name).
export function hasSmart(text: string, name?: SmartName): boolean {
    return codes(text).some((c) => c.signs === 1 && (name === undefined || c.name === name));
}

// A text of the drawing, or of a part it holds, has a code (of this name).
export function drawingHasSmart(d: Drawing, name?: SmartName): boolean {
    for (const e of d.entities()) if (e.type === 'text' && hasSmart(e.text, name)) return true;
    return d.parts().some((p) => p.content.entities.some((e) => e.type === 'text' && hasSmart(e.text, name)));
}

// The expressions in the =.param(...) codes of a text.
export function smartExprs(text: string): string[] {
    return codes(text).filter((c) => c.signs === 1 && c.name === 'param' && c.arg !== null).map((c) => paramArg(c.arg ?? '').expr);
}

// The text with the expressions of its =.param(...) codes changed.
export function mapSmartExprs(text: string, f: (expr: string) => string): string {
    let out = '', at = 0;
    for (const c of codes(text)) {
        if (c.signs !== 1 || c.name !== 'param' || c.arg === null) continue;
        const { expr } = paramArg(c.arg);
        out += text.slice(at, c.nameEnd + 1) + f(expr);
        at = c.nameEnd + 1 + expr.length;
    }
    return out + text.slice(at);
}

export const renameInText = (text: string, from: string, to: string): string => mapSmartExprs(text, (s) => renameInExpr(s, from, to));

// A text that shows exactly this (files from before the smart texts).
export function literalText(text: string): string {
    let out = '', at = 0;
    for (const c of codes(text)) {
        out += text.slice(at, c.from) + '=';
        at = c.from;
    }
    return out + text.slice(at);
}

// ---- the list to choose from ----

export interface SmartItem {
    code: string;
    label: string;
    value: string; // What it shows now
}

export function smartItems(d: Drawing): SmartItem[] {
    const list: [string, string][] = [
        ['=.date', 'Date today'], ['=.date(d.m.yyyy)', 'Date today'], ['=.time', 'Time now'],
        ['=.saved', 'Last saved'], ['=.saved(d.m.yyyy)', 'Last saved, date'],
        ['=.filename', 'File name'], ['=.filename(noext)', 'File name without .p2d'], ['=.path', 'File path'],
        ['=.author', 'Author'], ['=.scale', 'Print scale'],
        ...d.params.map((p): [string, string] => ['=.param(' + p.name + ')', 'Parameter ' + p.name]),
    ];
    return list.map(([code, label]) => ({ code, label, value: smartProblem(d, code) === null ? shownText(d, code) : '' }));
}

// The code being typed at the caret (from its "=") and what it can become. An "=" with something
// else than a dot after it is plain text.
export function suggestSmart(text: string, caret: number, items: readonly SmartItem[]): { from: number; to: number; list: SmartItem[] } {
    const m = /(=+)(\.[A-Za-z]*(?:\([A-Za-z0-9_]*)?)?$/.exec(text.slice(0, caret));
    if (!m || (m[1] ?? '').length > 1) return { from: caret, to: caret, list: [] };
    const head = m[0].toLowerCase();
    const to = m[2] === undefined ? caret : caret + (/^[A-Za-z0-9_]*/.exec(text.slice(caret))?.[0].length ?? 0);
    const list = items.filter((i) => i.code.toLowerCase().startsWith(head));
    return { from: m.index, to, list: list.length === 1 && list[0]?.code.toLowerCase() === head ? [] : list };
}
