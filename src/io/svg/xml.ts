// Small XML parser for SVG import (io must not use the DOM): elements, attributes,
// text, comments, CDATA, processing instructions and DOCTYPE (with an internal subset)
// skipped; the five named entities and numeric character references decoded. Throws on
// mismatched tags.

export interface XmlElement {
    name: string; // As written (may have a prefix, e.g. svg:path)
    attrs: Map<string, string>;
    children: XmlElement[];
    text: string; // Text content directly inside (CDATA included)
}

export class XmlError extends Error {
    constructor(msg: string) {
        super(msg);
        this.name = 'XmlError';
    }
}

const ENT: Readonly<Record<string, string>> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" };

export function decodeEntities(s: string): string {
    return s.replace(/&(#x[0-9a-fA-F]+|#\d+|[a-zA-Z]+);/g, (m, e: string) => {
        if (e.startsWith('#x')) return String.fromCodePoint(parseInt(e.slice(2), 16));
        if (e.startsWith('#')) return String.fromCodePoint(parseInt(e.slice(1), 10));
        return ENT[e] ?? m;
    });
}

// Local name without a namespace prefix.
export function localName(name: string): string {
    const i = name.indexOf(':');
    return i < 0 ? name : name.slice(i + 1);
}

export function parseXml(src: string): XmlElement {
    let i = 0;
    const root: XmlElement = { name: '#document', attrs: new Map(), children: [], text: '' };
    const stack: XmlElement[] = [root];
    const top = (): XmlElement => stack[stack.length - 1] ?? root;
    const skipTo = (end: string): void => {
        const k = src.indexOf(end, i);
        if (k < 0) throw new XmlError('Unclosed ' + end);
        i = k + end.length;
    };
    while (i < src.length) {
        const lt = src.indexOf('<', i);
        if (lt < 0) {
            top().text += decodeEntities(src.slice(i));
            break;
        }
        if (lt > i) top().text += decodeEntities(src.slice(i, lt));
        i = lt;
        if (src.startsWith('<!--', i)) { skipTo('-->'); continue; }
        if (src.startsWith('<![CDATA[', i)) {
            const k = src.indexOf(']]>', i);
            if (k < 0) throw new XmlError('Unclosed CDATA');
            top().text += src.slice(i + 9, k);
            i = k + 3;
            continue;
        }
        if (src.startsWith('<?', i)) { skipTo('?>'); continue; }
        if (src.startsWith('<!', i)) {
            // DOCTYPE, maybe with an internal subset in brackets.
            let depth = 0;
            for (; i < src.length; i++) {
                const ch = src[i];
                if (ch === '[') depth++;
                else if (ch === ']') depth--;
                else if (ch === '>' && depth <= 0) break;
            }
            i++;
            continue;
        }
        if (src.startsWith('</', i)) {
            const k = src.indexOf('>', i);
            if (k < 0) throw new XmlError('Unclosed end tag');
            const name = src.slice(i + 2, k).trim();
            const el = stack.pop();
            if (!el || el === root || el.name !== name) throw new XmlError('Mismatched </' + name + '>');
            i = k + 1;
            continue;
        }
        // Start tag.
        const m = /^<([A-Za-z_][\w.:-]*)/.exec(src.slice(i, i + 200));
        if (!m?.[1]) throw new XmlError('Bad tag at ' + i);
        const el: XmlElement = { name: m[1], attrs: new Map(), children: [], text: '' };
        i += m[0].length;
        const attrRe = /\s*([A-Za-z_][\w.:-]*)\s*=\s*("([^"]*)"|'([^']*)')/y;
        for (;;) {
            attrRe.lastIndex = i;
            const a = attrRe.exec(src);
            if (!a?.[1]) break;
            el.attrs.set(a[1], decodeEntities(a[3] ?? a[4] ?? ''));
            i = attrRe.lastIndex;
        }
        while (i < src.length && /\s/.test(src[i] ?? '')) i++;
        top().children.push(el);
        if (src.startsWith('/>', i)) {
            i += 2;
            continue;
        }
        if (src[i] !== '>') throw new XmlError('Bad attribute in <' + el.name + '>');
        i++;
        stack.push(el);
    }
    if (stack.length > 1) throw new XmlError('Unclosed <' + top().name + '>');
    const doc = root.children[0];
    if (!doc) throw new XmlError('No element');
    return doc;
}
