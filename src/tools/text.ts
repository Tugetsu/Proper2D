// Text tools (SPEC 4.2): TE places a text, MT edits a text's content and options. The
// text is typed in the options bar or the command line; a line break is typed as \n.
// No DOM.

import { FALLBACK_FONT, fontNames, getFont } from '../core/fonts';
import type { Shape } from '../core/geom';
import { layoutText } from '../core/text';
import type { Id, Pt, TextEnt, TextHAlign, TextVAlign } from '../core/types';
import { commit } from './draw';
import { Tool, type ToolHost, type ToolOption } from './tool';

const DEG = Math.PI / 180;

export interface TextHost extends ToolHost {
    entityAt(p: Pt): Id | null;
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

function fontChoices(current: string): { id: string; label: string }[] {
    const names = fontNames().map((f) => f.name);
    if (!names.includes(current)) names.push(current);
    return names.sort().map((n) => ({ id: n, label: n + (getFont(n) ? '' : ' (missing)') }));
}

function styleOptions(text: string, s: TextStyle, host: ToolHost): ToolOption[] {
    return [
        { key: 'text', label: 'Text', kind: 'text', value: textToField(text) },
        { key: 'font', label: 'Font', kind: 'choice', value: s.font, choices: fontChoices(s.font) },
        { key: 'height', label: 'Height', kind: 'number', value: host.formatLength(s.height) },
        { key: 'angle', label: 'Angle', kind: 'number', value: String(Math.round(s.angle / DEG * 1e6) / 1e6) },
        { key: 'spacing', label: 'Spacing', kind: 'number', value: host.formatLength(s.spacing) },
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
                const f = fontNames().find((n) => n.name === value);
                if (!f) return 'Font "' + value + '" is not loaded';
                s.font = f.name;
                s.fontKind = f.kind;
                return null;
            }
            case 'height': {
                const v = host.evalExpr(value);
                if (!(v > 0)) return 'Height must be greater than zero';
                s.height = v;
                return null;
            }
            case 'angle': s.angle = host.evalExpr(value) * DEG; return null;
            case 'spacing': s.spacing = host.evalExpr(value); return null;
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

// Glyph outlines and box of a text at an insert point (previews).
function textPreview(text: string, s: TextStyle, at: Pt): Shape[] {
    const e = { ...s, id: 0, type: 'text' as const, p: 0, text, layer: 0, color: 'bylayer' as const,
        linetype: 'bylayer', lineweight: 'bylayer' as const, ltscale: 1, construction: false, locked: false };
    const lay = layoutText(e, at);
    const out: Shape[] = lay.paths.map((g) => ({ k: 'path', parts: g.parts, closed: g.closed }));
    if (!out.length) {
        const b = lay.box;
        out.push({ k: 'path', parts: b.map((a, i) => ({ k: 'seg' as const, a, b: b[(i + 1) % 4] ?? a })), closed: true });
    }
    return out;
}

// TE: type the text (options bar or command line), then click insert points; each click
// places a copy. Enter / Esc leaves.
export class TextTool extends Tool {
    readonly id = 'te';
    readonly label = 'Text';
    private text = '';
    private readonly style: TextStyle = textDefaults;
    get prompt(): string {
        return this.text ? 'Specify insert point (or type a new text)' : 'Type the text (\\n = new line)';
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
        })) this.host.setSelection([id]);
    }
    override takesText(): boolean { return this.text === ''; }
    override typedText(s: string): void {
        const t = textFromField(s);
        if (t.trim() !== '') this.text = t;
    }
    override preview(): Shape[] {
        return this.text && this.cursor ? textPreview(this.text, this.style, this.cursor) : [];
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

// MT: pick a text (or start with one selected); the options bar shows its text and style
// and every change is applied to it at once (one undo step per change).
export class EditTextTool extends Tool {
    readonly id = 'mt';
    readonly label = 'Edit text';
    private target: Id | null = null;
    constructor(protected override readonly host: TextHost) {
        super(host);
        const sel = [...host.selection];
        const only = sel.length === 1 ? host.drawing.entity(sel[0] ?? 0) : undefined;
        if (only?.type === 'text') this.target = only.id;
    }
    private ent(): Readonly<TextEnt> | null {
        const e = this.target !== null ? this.host.drawing.entity(this.target) : undefined;
        return e?.type === 'text' ? e : null;
    }
    get prompt(): string {
        return this.ent() ? 'Edit the text in the options bar, or pick another text' : 'Select text to edit';
    }
    point(p: Pt): void {
        const id = this.host.entityAt(p);
        const e = id !== null ? this.host.drawing.entity(id) : undefined;
        if (e?.type !== 'text') {
            this.host.message('Not a text', 'error');
            return;
        }
        this.target = e.id;
        this.host.setSelection([e.id]);
    }
    override takesText(): boolean { return this.ent() !== null; }
    override typedText(s: string): void {
        const err = this.setOption('text', s);
        if (err) this.host.message(err, 'error');
    }
    override options(): ToolOption[] {
        const e = this.ent();
        return e ? styleOptions(e.text, { ...e }, this.host) : [];
    }
    override setOption(key: string, value: string): string | null {
        const e = this.ent();
        if (!e) return 'Select a text first';
        if (key === 'text') {
            const t = textFromField(value);
            if (t.trim() === '') return 'Text must not be empty';
            return commit(this.host, 'Edit text', (tx) => { tx.updateEntity(e.id, { text: t }); }) ? null : 'Not changed';
        }
        const s: TextStyle = { ...e };
        const err = setStyle(s, key, value, this.host);
        if (err) return err;
        return commit(this.host, 'Edit text', (tx) => { tx.updateEntity(e.id, s); }) ? null : 'Not changed';
    }
}
