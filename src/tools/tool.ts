// Interactive tools are state machines. They receive snapped world points, typed
// values and option changes from the editor, show a preview and change the drawing only
// through transactions. No DOM.

import type { CornerRay } from '../snap/corner';
import type { Typed } from './typed';
import type { Drawing } from '../core/drawing';
import { angleTo, dist, polar, type Shape } from '../core/geom';
import type { Id, Pt } from '../core/types';

export interface ToolHost {
    readonly drawing: Drawing;
    readonly relZero: Pt;
    setRelZero(p: Pt): void;
    message(text: string, level?: 'info' | 'error'): void;
    // Leave the tool (back to the select tool).
    exitTool(): void;
    // Values typed in the value boxes for the point being given (tools/typed.ts).
    typed?(): Typed | null;
    // Distance of a dimension label from what it measures at this zoom, mm.
    labelOff?(): number;
    isSelectable?(id: Id): boolean;
    // The cursor is on the bisector of a corner: its direction and lines (null: the last segment).
    onBisector?(): CornerRay | null;
    readonly selection: ReadonlySet<Id>;
    setSelection(ids: Iterable<Id>): void;
    evalExpr(src: string): number;
    evalLen(src: string): number; // A typed length in the display unit, as mm
    len(v: number): number; // A typed plain length value (display unit) as mm
    formatLength(v: number): string; // mm shown in the display unit
    lengthText(v: number): string; // mm as editable text in the display unit
    formatAngle(rad: number): string;
}

export interface ToolOption {
    key: string;
    label: string;
    kind: 'number' | 'choice' | 'button' | 'text'; // button: setOption(key, '') runs an action; text: free text
    value: string; // Expression text (number) or choice id; unused for buttons
    choices?: readonly { id: string; label: string; hint?: string }[]; // hint: tooltip on the card
    font?: boolean; // The choices are fonts: each name is written in its own
}

// Options dialog of a tool (Phase 14): the picture name (drawn by the UI), a hint, and
// whether OK can apply the values now.
export interface ToolDialog {
    picture: 'move' | 'rotate' | 'scale' | 'mirror' | 'offset' | 'grid' | 'circular' | 'rotate2';
    hint: string;
    canApply: boolean; // OK is enabled
    items?: readonly { id: Id; label: string }[]; // Picked entities, listed (removeItem takes one out)
}

// On-canvas value boxes while drawing (owner feedback 2026-12-13, Phase 11; FreeCAD
// style). A tool lists the boxes of its current step with the values the cursor gives;
// typed values are locked and inputPoint() turns them, with the cursor for what is not
// locked, into the point the step takes. Angles are radians; with `rel` the angle box is
// relative to the previous segment (when the tool has one).
export interface InputField {
    key: string;
    label: string;
    kind: 'length' | 'angle' | 'coord'; // coord: a length that may be negative
    value: number;
}

export type Locked = ReadonlyMap<string, number>;

// What the value boxes measure, drawn while the segment is drawn (owner 2026-12-15, arcs
// 2026-12-21). A line: from the X axis or the segment before. An arc: around its center, from
// its start a to its end b. The sweep is signed (counterclockwise positive).
export interface LineGuide { k: 'line'; a: Pt; b: Pt; from: number; sweep: number }
export interface ArcGuide { k: 'arc'; a: Pt; b: Pt; from: number; sweep: number; c: Pt; r: number }

// Length and angle boxes of a line from a towards the cursor.
export function lineInputs(a: Pt, cursor: Pt, prevDir: number | null, rel: boolean): InputField[] {
    const r = rel && prevDir !== null;
    let ang = angleTo(a, cursor);
    if (r) ang = normAngle(ang - prevDir);
    return [{ key: 'length', label: 'Length', kind: 'length', value: dist(a, cursor) },
        { key: 'angle', label: r ? 'Angle to previous' : 'Angle', kind: 'angle', value: ang }];
}

// The end point of a line from a: locked length and / or angle, the cursor for the rest
// (a locked angle alone projects the cursor onto that direction).
export function linePoint(a: Pt, locked: Locked, cursor: Pt, prevDir: number | null, rel: boolean): Pt {
    const la = locked.get('angle');
    const ang = la !== undefined ? la + (rel && prevDir !== null ? prevDir : 0)
        : dist(a, cursor) > 0 ? angleTo(a, cursor) : 0;
    const ll = locked.get('length');
    const ahead = (cursor.x - a.x) * Math.cos(ang) + (cursor.y - a.y) * Math.sin(ang);
    const len = ll ?? (la !== undefined ? Math.max(0, ahead) : dist(a, cursor));
    return polar(a, len, ang);
}

// Angle in (-pi, pi].
export function normAngle(a: number): number {
    let x = a % (2 * Math.PI);
    if (x <= -Math.PI) x += 2 * Math.PI;
    if (x > Math.PI) x -= 2 * Math.PI;
    return x;
}

export abstract class Tool {
    abstract readonly id: string; // Command code, e.g. 'li'
    abstract readonly label: string;
    protected cursor: Pt | null = null;

    constructor(protected readonly host: ToolHost) {}

    // Current step instruction shown on the message line.
    abstract get prompt(): string;

    // A reference point is asked for: the cursor is a yellow cross (owner 2026-12-15).
    get asksRef(): boolean { return /\b(reference|base) point/i.test(this.prompt); }

    // Point used for relative coordinate entry, perpendicular/tangent snaps and readout.
    base(): Pt | null { return null; }

    // True while the tool waits for a point (snaps and coordinate entry apply).
    get wantsPoint(): boolean { return true; }

    // A point was given (click or typed coordinate).
    abstract point(p: Pt): void;

    // Cursor moved (already snapped and restricted).
    move(p: Pt): void { this.cursor = p; }

    // Raw cursor while the tool picks entities (wantsPoint is false): what a click would hit.
    protected hovered: Pt | null = null;
    hoverAt(p: Pt | null): void { this.hovered = p; }

    // Press and drag (Bezier pen): press() at the snapped point returns true to take the
    // drag; dragTo() follows the raw cursor; release() ends it (dragged: moved beyond the
    // click slop). A tool that takes the press gets no point() for that click.
    press(_p: Pt): boolean { return false; }
    dragTo(_p: Pt): void { /* Default: no drag */ }
    release(_p: Pt, _dragged: boolean): void { /* Default: no drag */ }

    // A plain number was typed. Return false when the tool has no use for it.
    value(_v: number): boolean { return false; }

    // A word was typed in the command line (e.g. "close"). Return false when the tool has
    // no use for it (the editor then runs it as a command).
    word(_w: string): boolean { return false; }

    // True while the tool takes the whole command line as text (TE, MT): input then goes
    // to text() as typed, not to the coordinate / command parser.
    takesText(): boolean { return false; }
    typedText(_s: string): void { /* Default: no text */ }

    // Enter / right click: finish the current sequence. Return false if nothing to finish.
    enter(): boolean { return false; }

    // Esc: go one step back. Return false when already at the first step (editor then
    // leaves the tool).
    escape(): boolean { return false; }

    preview(): Shape[] { return []; }
    // Drawn dashed with the preview: what would be added, or which point goes where.
    dashed(): Shape[] { return []; }
    // Drawn thick in the warning color: what a click takes away.
    marked(): Shape[] { return []; }

    // Cursor readout lines while the tool is active (SPEC 3.1).
    readout(): string[] { return []; }

    // On-canvas value boxes of the current step (none by default) and the point that the
    // locked values give with the cursor; see InputField.
    inputs(_cursor: Pt, _rel: boolean): InputField[] { return []; }
    inputPoint(_locked: Locked, cursor: Pt, _rel: boolean): Pt { return cursor; }
    // True when the angle box can be relative to a previous segment at this step.
    hasPrevDir(): boolean { return false; }

    // The arc being drawn, when the boxes are those of an arc.
    arcGuide(_cursor: Pt): ArcGuide | null { return null; }

    // Backspace: take back the last point or segment. False when there is nothing to take back.
    takeBack(): boolean { return false; }

    // A line starts at base(): the cursor also snaps to the middle of the angle there. `own`:
    // where the last segment of what is being drawn comes from (direction from base()).
    bisects(): { own: number | null } | null { return null; }

    options(): ToolOption[] { return []; }

    // Set an option (box, card, dialog or letter). Return an error text or null.
    setOption(key: string, _value: string): string | null { return 'Unknown option "' + key + '"'; }

    // Options dialog (owner idea 2026-12-14, Phase 14): tools that return one show their
    // options() in a dialog with a picture; the preview follows the values live. `apply`
    // is null when the tool still needs picks on the canvas (no OK button).
    dialog(): ToolDialog | null { return null; }
    // OK in the options dialog: run with the dialog's values. Return an error text or null.
    applyDialog(): string | null { return 'Nothing to apply'; }

    removeItem(_id: Id): void { /* Default: no list */ }

    // Points of what is being drawn that snap as open ends (where a polyline closes).
    ownEnds(): Pt[] { return []; }

    // A value asked for without a point (scale an image: the real distance). It gets a box
    // at the cursor, and value() takes what is typed.
    valueBox(): { label: string; kind: 'length' | 'angle'; value: number } | null { return null; }

    // The options are in a dialog of the tool's own (text): no card and no boxes.
    get ownDialog(): boolean { return false; }
    // Enter in an option box also finishes the step (a snap made of typed values).
    get enterInBox(): boolean { return false; }

    // Entities the snap engine must ignore (e.g. pasted preview).
    excluded(): ReadonlySet<Id> { return EMPTY; }

    // Called when the tool is left.
    finish(): void { /* Default: nothing to clean up */ }
}

const EMPTY: ReadonlySet<Id> = new Set();

export type ToolFactory = (host: ToolHost) => Tool;
