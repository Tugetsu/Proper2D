// Text tools (SPEC 4.2): TE places a text, MT edits a text's content and options. The
// text and its options are in a dialog (app/textCmds.ts).
// No DOM.

import type { Tx } from '../core/drawing';
import { chooseFont, FALLBACK_FONT, fontList, getFont, knownFont, withFontRef, type FontKind } from '../core/fonts';
import type { Shape } from '../core/geom';
import { shownText } from '../core/smartText';
import { layoutText } from '../core/text';
import type { Id, Pt, TextEnt, TextHAlign, TextVAlign } from '../core/types';
import { commit } from './draw';
import { Tool, type ToolHost, type ToolOption } from './tool';

const DEG = Math.PI / 180;

export interface TextHost extends ToolHost {
    entityAt(p: Pt): Id | null;
    editText(id: Id): void;
}

export type TextStyle = Pick<TextEnt, 'font' | 'fontKind' | 'height' | 'angle' | 'spacing' | 'lineSpacing' | 'halign'
    | 'valign'>;

// Last used style (kept between uses of the tool in a session).
export const textDefaults: TextStyle = {
    font: FALLBACK_FONT.outline, fontKind: 'outline', height: 5, angle: 0, spacing: 0, lineSpacing: 1,
    halign: 'left', valign: 'baseline',
};

// Text in a one-line field: a line break is \n, a backslash \\.
export function textToField(s: string): string {
    return s.replace(/\\/g, '\\\\').replace(/\n/g, '\\n');
}

export function textFromField(s: string): string {
    return s.replace(/\\(\\|n)/g, (_, c: string) => (c === 'n' ? '\n' : '\\'));
}

const H_CHOICES = [{ id: 'left', label: 'Left' }, { id: 'center', label: 'Center' }, { id: 'right', label: 'Right' }];
const V_CHOICES = [{ id: 'baseline', label: 'Baseline' }, { id: 'middle', label: 'Middle' }, { id: 'top', label: 'Top' }];

// The drawing remembers where a font of the computer came from, so that it loads again.
export function keepFont(tx: Tx, s: { font: string; fontKind: FontKind }): void {
    const refs = withFontRef(tx.drawing.settings.fonts, s.font, s.fontKind);
    if (refs) tx.setSettings({ fonts: refs });
}

function fontChoices(current: string): { id: string; label: string }[] {
    return fontList([current]).map((n) => ({ id: n, label: n + (getFont(n) || knownFont(n) ? '' : ' (missing)') }));
}

export function styleOptions(text: string, s: TextStyle, host: ToolHost): ToolOption[] {
    return [
        { key: 'text', label: 'Text', kind: 'text', value: textToField(text) },
        { key: 'font', label: 'Font', kind: 'choice', font: true, value: s.font, choices: fontChoices(s.font) },
        { key: 'height', label: 'Height', kind: 'number', value: host.lengthText(s.height) },
        { key: 'angle', label: 'Angle', kind: 'number', value: String(Math.round(s.angle / DEG * 1e6) / 1e6) },
        { key: 'spacing', label: 'Spacing', kind: 'number', value: host.lengthText(s.spacing) },
        { key: 'linespacing', label: 'Line spacing', kind: 'number', value: String(s.lineSpacing) },
        { key: 'halign', label: 'Align', kind: 'choice', value: s.halign, choices: H_CHOICES },
        { key: 'valign', label: 'Vertical', kind: 'choice', value: s.valign, choices: V_CHOICES },
    ];
}

// Apply an option to a style; returns an error text or null. `text` is handled by the caller.
function setStyle(s: TextStyle, key: string, value: string, host: ToolHost): string | null {
    try {
        switch (key) {
            case 'font': {
                const f = chooseFont(value);
                if (!f) return 'Font "' + value + '" is not loaded';
                s.font = f.name;
                s.fontKind = f.kind;
                return null;
            }
            case 'height': {
                const v = host.evalLen(value);
                if (!(v > 0)) return 'Height must be greater than zero';
                s.height = v;
                return null;
            }
            case 'angle': s.angle = host.evalExpr(value) * DEG; return null;
            case 'spacing': s.spacing = host.evalLen(value); return null;
            case 'linespacing': {
                const v = host.evalExpr(value);
                if (!(v > 0)) return 'Line spacing must be greater than zero';
                s.lineSpacing = v;
                return null;
            }
            case 'halign':
                if (!H_CHOICES.some((c) => c.id === value)) return 'Align must be left, center or right';
                s.halign = value as TextHAlign;
                return null;
            case 'valign':
                if (!V_CHOICES.some((c) => c.id === value)) return 'Vertical align must be baseline, middle or top';
                s.valign = value as TextVAlign;
                return null;
            default: return 'Unknown option "' + key + '"';
        }
    } catch (e) {
        return e instanceof Error ? e.message : String(e);
    }
}

// The text with the values of the text dialog (by option key; the text as typed), or
// what is wrong with them.
export function textWithValues(e: Readonly<TextEnt>, values: Readonly<Record<string, string>>, host: ToolHost): TextEnt | string {
    const s: TextEnt = { ...e };
    const text = values['text'] ?? e.text;
    if (text.trim() === '') return 'Text must not be empty';
    s.text = text.replace(/\r\n?/g, '\n');
    for (const o of styleOptions(e.text, e, host)) {
        const v = values[o.key];
        if (o.key === 'text' || v === undefined || v === o.value) continue; // Unchanged: the exact value stays
        const err = setStyle(s, o.key, v, host);
        if (err) return o.label + ': ' + err;
    }
    return s;
}

// Glyph outlines and box of a text at an insert point (previews).
function textPreview(text: string, s: TextStyle, at: Pt): Shape[] {
    const e = { ...s, id: 0, type: 'text' as const, p: 0, text, layer: 0, color: 'bylayer' as const,
        linetype: 'bylayer', lineweight: 'bylayer' as const, ltscale: 1, construction: false, locked: false };
    const lay = layoutText(e, at, text);
    const out: Shape[] = lay.paths.map((g) => ({ k: 'path', parts: g.parts, closed: g.closed }));
    if (!out.length) {
        const b = lay.box;
        out.push({ k: 'path', parts: b.map((a, i) => ({ k: 'seg' as const, a, b: b[(i + 1) % 4] ?? a })), closed: true });
    }
    return out;
}

// TE: type the text in its dialog, then click insert points; each click
// places a copy. Enter / Esc leaves.
export class TextTool extends Tool {
    readonly id = 'te';
    readonly label = 'Text';
    private text = '';
    private readonly style: TextStyle = textDefaults;
    get prompt(): string {
        return this.text ? 'Specify insert point' : 'Type the text';
    }
    override get wantsPoint(): boolean { return this.text !== ''; }
    point(p: Pt): void {
        if (!this.text) {
            this.host.message('Type the text first', 'error');
            return;
        }
        const s = this.style, text = this.text;
        let id: Id = 0;
        if (commit(this.host, 'Text', (tx) => {
            id = tx.addEntity({ type: 'text', p: tx.addPoint(p.x, p.y), text, ...s });
            keepFont(tx, s);
        })) this.host.setSelection([id]);
    }
    override takesText(): boolean { return this.text === ''; }
    override get ownDialog(): boolean { return true; }
    override typedText(s: string): void {
        const t = textFromField(s);
        if (t.trim() !== '') this.text = t;
    }
    override preview(): Shape[] {
        return this.text && this.cursor ? textPreview(shownText(this.host.drawing, this.text), this.style, this.cursor) : [];
    }
    override options(): ToolOption[] { return styleOptions(this.text, this.style, this.host); }
    override setOption(key: string, value: string): string | null {
        if (key === 'text') {
            this.text = textFromField(value);
            return null;
        }
        return setStyle(this.style, key, value, this.host);
    }
}

// MT: pick a text; its dialog opens (with one text selected the command opens it at once).
export class EditTextTool extends Tool {
    readonly id = 'mt';
    readonly label = 'Edit text';
    constructor(protected override readonly host: TextHost) { super(host); }
    get prompt(): string { return 'Select text to edit'; }
    override get wantsPoint(): boolean { return false; } // The raw cursor position, not a snapped one
    point(p: Pt): void {
        const id = this.host.entityAt(p);
        const e = id !== null ? this.host.drawing.entity(id) : undefined;
        if (e?.type !== 'text') {
            this.host.message('Not a text', 'error');
            return;
        }
        this.host.exitTool();
        this.host.setSelection([e.id]);
        this.host.editText(e.id);
    }
}
