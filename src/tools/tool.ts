// Interactive tools are state machines. They receive snapped world points, typed
// values and option changes from the editor, show a preview and change the drawing only
// through transactions. No DOM.

import type { Drawing } from '../core/drawing';
import type { Shape } from '../core/geom';
import type { Id, Pt } from '../core/types';

export interface ToolHost {
    readonly drawing: Drawing;
    readonly relZero: Pt;
    setRelZero(p: Pt): void;
    message(text: string, level?: 'info' | 'error'): void;
    // Leave the tool (back to the select tool).
    exitTool(): void;
    readonly selection: ReadonlySet<Id>;
    setSelection(ids: Iterable<Id>): void;
    evalExpr(src: string): number;
    formatLength(v: number): string;
    formatAngle(rad: number): string;
}

export interface ToolOption {
    key: string; // Name used in the command line: key=value
    label: string;
    kind: 'number' | 'choice' | 'button' | 'text'; // button: setOption(key, '') runs an action; text: free text
    value: string; // Expression text (number) or choice id; unused for buttons
    choices?: readonly { id: string; label: string }[];
}

export abstract class Tool {
    abstract readonly id: string; // Command code, e.g. 'li'
    abstract readonly label: string;
    protected cursor: Pt | null = null;

    constructor(protected readonly host: ToolHost) {}

    // Current step instruction shown in the command line / status.
    abstract get prompt(): string;

    // Point used for relative coordinate entry, perpendicular/tangent snaps and readout.
    base(): Pt | null { return null; }

    // True while the tool waits for a point (snaps and coordinate entry apply).
    get wantsPoint(): boolean { return true; }

    // A point was given (click or typed coordinate).
    abstract point(p: Pt): void;

    // Cursor moved (already snapped and restricted).
    move(p: Pt): void { this.cursor = p; }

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

    // Cursor readout lines while the tool is active (SPEC 3.1).
    readout(): string[] { return []; }

    options(): ToolOption[] { return []; }

    // Set an option from the options bar or the command line. Return an error text or null.
    setOption(key: string, _value: string): string | null { return 'Unknown option "' + key + '"'; }

    // Entities the snap engine must ignore (e.g. pasted preview).
    excluded(): ReadonlySet<Id> { return EMPTY; }

    // Called when the tool is left.
    finish(): void { /* Default: nothing to clean up */ }
}

const EMPTY: ReadonlySet<Id> = new Set();

export type ToolFactory = (host: ToolHost) => Tool;
