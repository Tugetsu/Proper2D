// Letters of the active tool (Phase 16): T in the key tree opens what the tool can do at
// this step (polyline: T C closes, T S A makes the next segment an arc). Made from the tool's
// choices and buttons; its numbers are in the boxes next to the cursor. No DOM.

import type { Tool, ToolOption } from '../tools/tool';
import type { KeyGroup, KeyLeaf, KeyNode } from './keytree';

export const TOOL_KEY = 'T';

// The options shown on the tool's card: all but the numbers.
export function cardOptions(t: Tool | null): ToolOption[] {
    return !t || t.dialog() || t.ownDialog ? [] : t.options().filter((o) => o.kind !== 'number');
}

// The options with a box next to the cursor.
export function boxOptions(t: Tool | null): ToolOption[] {
    return !t || t.dialog() || t.ownDialog ? [] : t.options().filter((o) => o.kind === 'number');
}

// A free letter for each label: a word's first letter, else any of its letters, else a digit.
export function lettersFor(labels: readonly string[]): string[] {
    const used = new Set<string>();
    return labels.map((l) => {
        const up = l.toUpperCase();
        const firsts = up.split(/[^A-Z0-9]+/).map((w) => w[0] ?? '');
        const key = [...firsts, ...up.split(''), '1', '2', '3', '4', '5', '6', '7', '8', '9'].find((c) => /^[A-Z0-9]$/.test(c) && !used.has(c)) ?? '0';
        used.add(key);
        return key;
    });
}

const leaf = (key: string, label: string, o: ToolOption, value: string): KeyLeaf => ({ key, label, cmd: 'opt:' + o.key + '=' + value });

export function toolKeys(t: Tool | null): KeyGroup | null {
    const opts = cardOptions(t).filter((o) => o.kind !== 'text');
    if (!t || !opts.length) return null;
    const keys = lettersFor(opts.map((o) => o.label));
    const items = opts.map((o, i): KeyNode => {
        const key = keys[i] ?? '';
        const ch = o.choices;
        if (o.kind === 'button' || !ch) return leaf(key, o.label, o, '');
        // Two values: the letter takes the other one.
        const other = ch.find((c) => c.id !== o.value);
        if (ch.length === 2 && other) return leaf(key, o.label + ': ' + other.label.toLowerCase(), o, other.id);
        const sub = lettersFor(ch.map((c) => c.label));
        return { key, label: o.label, items: ch.map((c, k) => leaf(sub[k] ?? '', c.label, o, c.id)) };
    });
    return { key: TOOL_KEY, label: t.label, items };
}

// 'opt:key=value' as key and value.
export function optionOf(cmd: string): [string, string] | null {
    const m = /^opt:([^=]*)=(.*)$/.exec(cmd);
    return m ? [m[1] ?? '', m[2] ?? ''] : null;
}
