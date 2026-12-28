// Editor: interaction state hub (selection, active tool, snapping, view, commands,
// clipboard). No DOM: the UI layer feeds pointer/key events in screen coordinates and
// renders from this state, so all behaviour is unit-testable.

import { CONTEXT_TREE, isGroup, KEY_TREE, nodeAt, pathLabel, type KeyNode } from './keytree';
import { effectiveLayer } from '../core/layers';
import type { FoundKind } from '../core/autoconstrain';
import { partSolver } from '../solver/partSolve';
import { instanceAngle, instanceDist, instanceItems, setPartSolver } from '../core/parts';
import { PartCommands, type ScreenXf } from './partCmds';
import { scaleText } from '../io/print/layout';
import { PrintPreview, type Printer } from './printCmds';
import { simplifyDialog } from './simplifyCmd';
import type { LibraryCommands } from './libCmds';
import { Drawing, LAYER0_NAME } from '../core/drawing';
import { effectiveLineweight, entityBox, entityShape, lineAngle, P } from '../core/entities';
import { renameInText, setTextInfo, smartExprs, smartItems, type SmartItem } from '../core/smartText';
import { insideTextBox, textLayout, textToCurves } from '../core/text';
import { imageUv } from '../core/image';
import { EditTextTool, TextTool } from '../tools/text';
import { editTextDialog } from './textCmds';
import { imageDialog } from './imageDialog';
import { connectedIds, crossingIds, openEndsNear } from '../core/connect';
import { constraintName, selectionName } from '../core/names';
import { outlineArea, totalLength } from '../core/outline';
import { getFont } from '../core/fonts';
import { bundledFontsLoaded, loadFontRefs } from './fontLoader';
import { evalExpr as evalExprCore } from '../core/expr';
import { lengthText, unitScale } from '../core/units';
import { applyTheme } from '../render/renderer';
import { defaultKeyMap } from './keymap';
import { defaultPrefs, type AppPrefs } from './prefs';
import type { PrefsTab } from './prefsCmds';
import {
    boxInside, boxIsEmpty, boxUnion, dist, distToShape, emptyBox, shapeBox, shapeTouchesBox, type Box,
} from '../core/geom';
import {
    CLICK_SLOP_PX, PICK_RADIUS_PX, PRECISION_MAX, PRECISION_MIN, SNAP_RADIUS_MAX_PX,
    SNAP_RADIUS_MIN_PX,
} from '../core/tolerance';
import {
    AXIS_X, AXIS_Y, entityPointIds, ORIGIN_PT, type Entity, type Id, type ImageEnt, type Layer, type Param, type Pt, type TextEnt,
} from '../core/types';
import { gridSpacing } from '../render/grid';
import { View, type ViewState } from '../render/view';
import { restrict, RESTRICT_CODES, type Restriction } from '../snap/restrict';
import { cornerRays, type CornerRay } from '../snap/corner';
import { boxRefPoints, DEFAULT_SNAP_RADIUS_PX, snap, SNAP_CODES, type SnapMode, type SnapResult } from '../snap/snap';
import type { Shape } from '../core/geom';
import { apply, aroundFixed, fixedPoint, IDENTITY, scale, transformShape, type Affine, type PlanOptions } from '../core/transform';
import {
    AlignRefTool, CircularArrayTool, GridArrayTool, MirrorTool, MoveRotateTool, MoveTool, RotateTool, RotateTwoTool,
    ScaleTool, type ModifyHost,
} from '../tools/modify';
import { ALIGN_LABEL, Transformer, type AlignMode } from './transformer';
import {
    anchorPoint, barTransform, dragTransform, HANDLE_HIT_PX, handleOffset, handlePos, handles, isCorner, ROTATE_SNAP, type BarField,
    type BoxMode, type Handle, type HandleId,
} from './transformBox';
import { ask } from '../ui/dialog';
import {
    Arc3PTool, ArcCPATool, Circle2PTool, Circle3PTool, CircleCPTool, CircleSizeTool, LineAngleTool, LineTool, PointTool,
} from '../tools/draw';
import {
    AppendNodeTool, DeleteBetweenTool, DeleteNodeTool, InsertNodeTool, PolylineTool, PolyPickTool, SegmentTypeTool,
    ShapeTool, SHAPES, StartPointTool, TrimSegmentsTool, type PolyHost,
} from '../tools/poly';
import { readValue } from './valueText';
import { boxOptions, cardOptions, optionOf, TOOL_KEY, toolKeys } from './toolkeys';
import { SLOTS, SlotTool } from '../tools/slot';
import {
    arcsToLines, explodePolylines, joinEntities, reversePoly, setClosed, type JoinReport,
} from '../core/polyedit';
import { nearestSeg } from '../core/poly';
import { plainObject } from '../core/symmetric';
import type { Tx } from '../core/drawing';
import {
    AutoTrimTool, BreakGapTool, BreakManualTool, BreakOutTool, ClipTool, DivideTool, ExtendTool, IntersectTool, LengthenTool, splitEntities,
    StretchTool, TrimBothTool, TrimTool, type CutHost,
} from '../tools/cut';
import { ChamferTool, OffsetThroughTool, OffsetTool, RoundTool } from '../tools/offset';
import { PaintTool } from '../tools/paint';
import { BezierPenTool, EllipseCPRTool, EllipseSizeTool, SplineEditTool, SplineTool } from '../tools/curves';
import { CONSTRUCT_SPECS, ConstructTool } from '../tools/construct';
import { SHOT_LABEL, SnapShotTool, type ShotKind } from '../tools/snapshot';
import { findDuplicates, findZeroLength } from '../core/inspect';
import { CopyRefTool, PasteDrawingTool, PasteTool, PickPointTool, RelZeroTool, shapesOf, TwoCornerTool, type ClipData } from '../tools/misc';
import type { Typed } from '../tools/typed';
import { Tool, type ArcGuide, type LineGuide, type InputField, type ToolHost, type ToolOption } from '../tools/tool';
import { constraintEntityRefs, constraintPointRefs, CONSTRAINT_LABEL, isDim, measureDimShown } from '../core/constraints';
import { isPlainNumber, varsOf } from '../core/expr';
import { evalParams, paramNameProblem, renameInExpr } from '../core/params';
import { annotAt, layoutAnnots, type Annot } from '../render/annot';
import { hiddenConstraints } from '../core/closedGroups';
import { drawingIndex, itemsNear } from '../core/spatial';
import type { Solver } from '../solver/system';
import { PickTool, wantMatches, type AxesUse, type Pick, type Want } from '../tools/pick';
import { AutoCommands } from './autoCmds';
import { BooleanCommands } from './boolCmds';
import { InfoCommands } from './infoCmds';
import { MeasureTool } from './measureTool';
import { LayerCommands } from './layerCmds';
import { SelectCommands } from './selectCmds';
import { ConstraintCommands } from './constrainCmds';
import { Drag, pointsOf, type DragKind } from './drag';
import { parseInput } from './cmdparse';
import { SolveState } from './solveState';
import { fmtDeg, fmtNum } from './format';
import { entityReadout } from './readout';

// The editor state of a file tab that is not shown (Phase 17).
export interface DocView {
    view: { state: ViewState; history: ViewState[] };
    selection: Id[];
    constraints: Id[];
    points: Id[];
    relZero: Pt;
}

export interface Mods {
    shift: boolean;
    ctrl: boolean;
    alt: boolean;
}

export interface Message {
    text: string;
    level: 'info' | 'warn' | 'error' | 'input';
}

export interface Command {
    id: string; // Command line code (QCAD two-letter where one exists)
    label: string;
    run: () => void;
    enabled?: () => boolean;
}

export const ZOOM_STEP = 1.25;
const WHEEL_STEP = 1.15;

export type PanelId = 'props' | 'layers' | 'groups' | 'constraints' | 'params' | 'library';
export type PanelDrop = 'above' | 'below' | 'tab';
// Default order (owner decision 2026-12-12): layers, properties, constraints, parameters.
export const ALL_PANELS: readonly PanelId[] = ['layers', 'groups', 'props', 'constraints', 'params', 'library'];

export interface ContextItem {
    label: string;
    cmd: string; // Command id run on click
    enabled: boolean;
}

export interface SelectionInfo {
    count: number;
    name: string; // What is selected, also a constraint ('' = nothing)
    area: number | null; // Of one closed outline
    length: number | null; // Total length of lines, arcs (arc length) and circles (circumference)
    angle: number | null; // Angle between exactly two selected lines, radians in [0, pi/2]
}

export type CursorKind = 'draw' | 'ref' | 'pan' | 'move' | 'center' | 'rotate' | 'skew-h' | 'skew-v' | 'scale-ns' | 'scale-ew'
    | 'scale-nwse' | 'scale-nesw';

interface BoxDrag {
    startWorld: Pt; // A drawing point: zooming or panning during the drag keeps it (owner 2026-12-13)
    endScreen: Pt;
    add: boolean; // Shift held: add to selection
}

const NO_MODS: Mods = { shift: false, ctrl: false, alt: false };
const SHIFT_STEPS = { angle: ROTATE_SNAP, length: 0 }; // Shift while drawing or moving

const TYPED_LABEL_PX = 28; // Labels of typed dimensions from the geometry

const OPEN_ENDS_PX = 80; // Free ends this near the cursor are marked while drawing

// Commands that leave the print preview open (Phase 17); Zoom all shows its sheets.
const PREVIEW_COMMANDS: ReadonlySet<string> = new Set(['print', 'printpreview', 'zoomin', 'zoomout', 'za', 'save', 'saveas',
    'quit', 'readout', 'prefs', 'shortcuts', 'about']);

export class Editor implements ToolHost, ModifyHost, PolyHost, CutHost {
    drawing: Drawing;
    readonly view = new View();
    selection = new Set<Id>();
    previewEnt: TextEnt | ImageEnt | null = null; // The text or image of an open dialog, drawn in place of the entity
    editGroup: Id | null = null; // Group being edited inside (double-click); others are dimmed
    arcLineCount = 8; // Arc segments to lines: line segments per arc (session)
    alignToLast = false; // Align to the last selected object instead of the selection box
    readonly xf: Transformer = new Transformer(this);
    boxMode: BoxMode = 'scale'; // Selection box handles: scale, or rotate/skew (second click)
    rotCenter: Pt | null = null; // Rotation center (null: box center)
    lockAspect = true; // Transform bar W/H
    barAnchor = 4; // Transform bar anchor 0..8 (row by row from top left; 4 = center)
    xdrag: { h: HandleId; from: Pt; box: Box; center: Pt; m: Affine | null; why?: string } | null = null; // why: it cannot be done
    private selSig = '';
    hover: Id | null = null;
    hoverNode: Pt | null = null; // Node (point) of a selected entity under the cursor
    hoverAnnot: Id | null = null; // Constraint whose glyph / label is under the cursor
    tool: Tool | null = null; // null = select mode
    snapMode: SnapMode = 'auto';
    restriction: Restriction = 'none';
    keepCircles = false; // Stretching with the box keeps circles and arcs round (transform bar switch)
    snapRadiusPx = DEFAULT_SNAP_RADIUS_PX;
    prefs: AppPrefs = defaultPrefs(); // Application preferences (Phase 13)
    keys: Map<string, string> = defaultKeyMap(); // Keyboard shortcuts
    prefsTab: PrefsTab | null = null; // Open preferences dialog tab
    private readonly prefsListeners = new Set<() => void>();
    relZero: Pt = { x: 0, y: 0 };
    relZeroLocked = false; // RL: clicks and tools do not move the relative zero
    snapDistance = 10; // SD: mm from the entity ends (command line snapdist=...)
    restrictSteps = { angle: 15 * Math.PI / 180, length: 0 }; // EL steps (elangle=..., ellength=...)
    snapLock = false; // SQ: a one-shot snap starts again for every point until Esc
    private shotOuter: Tool | null = null; // The tool a one-shot snap works for
    readoutOn = true;
    gridOn = true;
    // The X and Y axes and the origin are shown and usable (a setting of the drawing).
    get axesOn(): boolean { return this.drawing.settings.axes !== false; }
    docks = { layers: true, groups: true, library: false, props: true, constraints: true, params: true, cmdline: true, status: true };
    // Right dock: panel order (top to bottom), collapsed panels, dock minimized.
    panelPlaces: PanelId[][] = ALL_PANELS.map((p) => [p]); // Places from the top, each with its tabs (Phase 19); hidden panels too
    panelFront = new Set<PanelId>(); // Tabs in front
    panelCollapsed = new Set<PanelId>();
    rightDockMin = false;
    contextMenu: Pt | null = null; // Screen position of the open context menu
    clipboard: ClipData | null = null;
    fileName = 'untitled.p2d';
    messages: Message[] = [];

    cursorScreen: Pt | null = null;
    cursorWorld: Pt | null = null; // Raw (unsnapped)
    snapped: SnapResult | null = null; // Snapped + restricted while a tool wants a point
    boxDrag: BoxDrag | null = null;
    private toolPress = false; // A tool took the press (Bezier pen drag)
    drag: Drag | null = null; // Dragging geometry or a dimension label
    // Snapping of a drag: the anchor (grabbed node, or the cursor) follows the cursor and
    // snaps; the dragged entities are not snap targets (owner 2026-12-13).
    private dragSnap: { anchor: Pt; start: Pt; exclude: Set<Id> } | null = null;

    private downAt: { s: Pt; button: number; mods: Mods } | null = null;
    private panLast: Pt | null = null;
    private spaceHeld = false;
    private listeners = new Set<() => void>();
    private unsubDrawing: (() => void) | null = null;
    keyPath: string[] | null = null; // Open key panel (key tree path), null = closed
    keyAt: Pt | null = null; // Where its level opened (cursor, screen px)
    contextPath: readonly string[] = []; // Open submenus of the context menu (key tree path)
    readonly commands = new Map<string, Command>();
    readonly solve = new SolveState();
    readonly consCmds: ConstraintCommands = new ConstraintCommands(this);
    readonly boolCmds: BooleanCommands = new BooleanCommands(this);
    readonly autoCmds: AutoCommands = new AutoCommands(this);
    readonly infoCmds: InfoCommands = new InfoCommands(this);
    readonly selCmds: SelectCommands = new SelectCommands(this);
    readonly layerCmds: LayerCommands = new LayerCommands(this);
    autoPreview: readonly { kind: FoundKind; at: Pt }[] | null = null; // Auto-constrain preview marks
    fitPreview: readonly Shape[] | null = null; // Simplify: the new paths while its dialog is open
    print: PrintPreview | null = null; // Print preview (Phase 17): open while not null
    printer: Printer | null = null; // The platform's print dialog (set by the app)
    // Smart texts (=.date, =.filename ...): where their values come from
    clock: () => number = Date.now;
    filePath: () => string | null = () => null; // Full path of the shown file (set by the file actions)
    private textNow = 0; // =.date and =.time: as of the last refreshTexts()
    private textScale: string | null = null; // =.scale while a PDF is written
    selectedConstraints = new Set<Id>();
    // Selected nodes (solver points) of selected entities, in click order (owner
    // decision 2026-12-12: nodes are selectable).
    selectedPoints = new Set<Id>();
    editingDim: Id | null = null; // Dimension whose value editor is open
    showGlyphs = true;
    overlays = { dir: false, start: false, order: false }; // VD, VS, VO (Phase 5)
    stateColors = true; // Draw entities in constraint state colors (fully constrained green, ...)
    readonly partCmds: PartCommands = new PartCommands(this);
    // In-place part editing: screen map from the editor's (virtual) screen to the real one.
    screenXf: ScreenXf | null = null;
    // Drop of a part from the library panel onto the canvas (set by the library commands):
    // JSON {key, overrides} and the screen point.
    partDrop: ((data: string, screen: Pt) => void) | null = null;
    library: LibraryCommands | null = null; // Set by the library commands (app start)

    constructor(drawing = new Drawing()) {
        this.drawing = drawing;
        this.attachDrawing();
        this.registerCommands();
    }

    // ---- change notification ----

    onChange(fn: () => void): () => void {
        this.listeners.add(fn);
        return () => { this.listeners.delete(fn); };
    }

    changed(): void {
        this.syncTexts();
        this.syncBox();
        for (const fn of [...this.listeners]) fn();
    }

    // The facts smart texts show. Date and time stand still between refreshTexts() calls.
    private syncTexts(): boolean {
        if (this.textNow === 0) this.textNow = this.clock();
        return setTextInfo({ now: this.textNow, savedAt: this.rootDrawing.savedAt, fileName: this.fileName,
            path: this.filePath() ?? this.fileName, author: this.prefs.author.trim(),
            scale: this.textScale ?? scaleText(this.print?.setup.scale ?? 1) });
    }

    // A file is opened, saved, printed or exported, or the text dialog opens: date and time now.
    // The drawing does not change. Returns true when a value changed.
    refreshTexts(): boolean {
        this.textNow = this.clock();
        return this.syncTexts();
    }

    // Run `f` with =.scale showing this scale (PDF export).
    atTextScale<T>(k: number, f: () => T): T {
        this.textScale = scaleText(k);
        this.syncTexts();
        try {
            return f();
        } finally {
            this.textScale = null;
            this.syncTexts();
        }
    }

    smartItems(): SmartItem[] { return smartItems(this.drawing); }

    private attachDrawing(): void {
        this.unsubDrawing?.();
        this.drawing.setCommitHook((tx, _label, opts) => { this.solve.hook(tx, opts, Date.now()); });
        this.unsubDrawing = this.drawing.onChange((kind) => {
            if (this.drag) return; // Drag previews: the drag refreshes at its end
            if (kind === 'commit') {
                const off = this.solve.takeDisabled();
                if (off.length) {
                    this.message('Disabled older constraint' + (off.length > 1 ? 's ' : ' ') + off.map((id) => {
                        const c = this.drawing.constraint(id);
                        return (c ? CONSTRAINT_LABEL[c.type] + ' ' : '') + id;
                    }).join(', ') + ' (the new one wins; enable or delete it in the Constraints panel)', 'warn');
                }
            }
            if (kind === 'undo' || kind === 'redo' || kind === 'commit') {
                this.pruneSelection();
                this.solve.refresh(this.drawing);
            }
            this.changed();
        });
        this.solve.refresh(this.drawing);
    }

    // Solver ready (loaded asynchronously at start).
    setSolver(s: Solver): void {
        this.solve.solver = s;
        setPartSolver(partSolver(s));
        this.solve.refresh(this.drawing);
        this.changed();
    }

    paramValues(): ReadonlyMap<string, number> { return this.solve.params(this.drawing).values; }

    setDrawing(d: Drawing, fileName: string): void {
        this.tool?.finish();
        this.tool = null;
        this.drawing = d;
        this.fileName = fileName;
        this.selection.clear();
        this.editGroup = null;
        this.hover = null;
        this.relZero = { x: 0, y: 0 };
        this.refreshTexts();
        this.attachDrawing();
        this.zoomExtents();
        this.changed();
        this.checkFonts();
    }

    // What a file tab keeps of the editor while another tab is shown (Phase 17).
    saveDoc(): DocView {
        return { view: this.view.saveAll(), selection: [...this.selection], constraints: [...this.selectedConstraints],
            points: [...this.selectedPoints], relZero: this.relZero };
    }

    // Show the drawing of a file tab, with its view and selection when it had them (otherwise
    // the whole drawing in view).
    showDoc(d: Drawing, fileName: string, v: DocView | null): void {
        if (this.print) this.closePrint();
        this.swapDrawing(d);
        this.fileName = fileName;
        this.refreshTexts();
        this.contextMenu = null;
        this.keyPath = null;
        if (v) {
            this.view.restoreAll(v.view);
            this.selection = new Set(v.selection.filter((id) => d.entity(id) !== undefined));
            this.selectedConstraints = new Set(v.constraints.filter((id) => d.constraint(id) !== undefined));
            this.selectedPoints = new Set(v.points.filter((id) => d.point(id) !== undefined));
            this.relZero = v.relZero;
        } else {
            this.relZero = { x: 0, y: 0 };
            this.zoomExtents();
        }
        this.changed();
        this.checkFonts();
    }

    // Work on another drawing without leaving the file (part editing): selection and tool
    // reset, view kept.
    swapDrawing(d: Drawing): void {
        this.tool?.finish();
        this.tool = null;
        this.drawing = d;
        this.selection.clear();
        this.selectedConstraints.clear();
        this.selectedPoints.clear();
        this.editGroup = null;
        this.hover = null;
        this.editingDim = null;
        this.attachDrawing();
        this.changed();
    }

    // The drawing of the file (while a part is edited: the drawing that holds it).
    get rootDrawing(): Drawing { return this.partCmds.edit?.root ?? this.drawing; }

    // Real screen point -> editor screen point (they differ while a part is edited in place).
    toVirtual(sx: number, sy: number): Pt {
        const t = this.screenXf;
        if (!t) return { x: sx, y: sy };
        const cx = this.view.width / 2, cy = this.view.height / 2;
        const { a, b, c, d } = t.lin;
        const det = a * d - b * c;
        const x = sx - cx, y = sy - cy;
        return { x: cx + (d * x - c * y) / det, y: cy + (-b * x + a * y) / det };
    }

    // Editor screen point -> real screen point (DOM overlays).
    toReal(p: Pt): Pt {
        const t = this.screenXf;
        if (!t) return p;
        const cx = this.view.width / 2, cy = this.view.height / 2;
        const x = p.x - cx, y = p.y - cy;
        return { x: cx + t.lin.a * x + t.lin.c * y, y: cy + t.lin.b * x + t.lin.d * y };
    }

    // Load the drawing's font references and warn about texts whose font is missing
    // (they are drawn with the fallback font; SPEC 4.2).
    checkFonts(): void {
        const d = this.drawing;
        void bundledFontsLoaded().then(() => loadFontRefs(d.settings.fonts)).then(() => {
            if (d !== this.drawing) return;
            const missing = new Set<string>();
            for (const e of d.entities()) if (e.type === 'text' && !getFont(e.font)) missing.add(e.font);
            this.changed();
            if (missing.size) {
                this.message('Missing fonts, shown with a fallback font: ' + [...missing].join(', ')
                    + '. Choose another font in their properties, or load the font file (Draw > Text > Load font file).', 'warn');
            }
        });
    }

    private pruneSelection(): void {
        for (const id of [...this.selection]) if (this.drawing.entity(id)?.locked !== false) this.selection.delete(id);
        this.prunePoints();
        for (const id of [...this.selectedConstraints]) if (!this.drawing.constraint(id)) this.selectedConstraints.delete(id);
        if (this.editingDim !== null && !this.drawing.constraint(this.editingDim)) this.editingDim = null;
        if (this.hover !== null && !this.drawing.entity(this.hover)) this.hover = null;
        if (this.editGroup !== null && !this.drawing.group(this.editGroup)) this.editGroup = null;
    }

    // ---- groups in the selection (SPEC 5) ----

    // The object a click on entity `id` selects: the outermost group below the group
    // being edited, or the entity itself.
    unitOf(id: Id): Id {
        let cur = id;
        for (let p = this.drawing.parentGroup(cur); p !== null && p !== this.editGroup; p = this.drawing.parentGroup(cur)) cur = p;
        return cur;
    }

    unitEntities(u: Id): Id[] { return this.xf.unitEntities(u); }

    // Entities of the units of these entities (whole groups).
    expandUnits(ids: Iterable<Id>): Id[] {
        const out = new Set<Id>();
        for (const id of ids) for (const e of this.unitEntities(this.unitOf(id))) if (this.isSelectable(e)) out.add(e);
        return [...out];
    }

    // Enter a group to edit its members (double-click); null leaves.
    setEditGroup(g: Id | null): void {
        this.editGroup = g !== null && this.drawing.group(g) ? g : null;
        this.selection.clear();
        this.selectedPoints.clear();
        if (this.editGroup !== null) this.message('Editing group "' + (this.drawing.group(this.editGroup)?.name ?? '')
            + '"; Esc leaves the group');
        this.changed();
    }

    // Groups panel (owner feedback 2026-12-13, Phase 11): select a whole group (a nested
    // group is entered through its parent so that it is the selected unit).
    selectGroup(g: Id, add = false): void {
        if (!this.drawing.group(g)) return;
        this.tool?.finish();
        this.tool = null;
        const parent = this.drawing.parentGroup(g);
        if (this.editGroup !== parent) {
            this.editGroup = parent;
            this.selection.clear();
        }
        if (!add) this.selection.clear();
        for (const id of this.drawing.groupEntities(g)) if (this.isSelectable(id)) this.selection.add(id);
        this.selectedPoints.clear();
        this.selectedConstraints.clear();
        this.changed();
    }

    // True when every selectable entity of group g is selected (and it has some).
    groupSelected(g: Id): boolean {
        const ids = this.drawing.groupEntities(g).filter((id) => this.isSelectable(id));
        return ids.length > 0 && ids.every((id) => this.selection.has(id));
    }

    renameGroup(g: Id, name: string): boolean {
        const n = name.trim();
        if (!n) {
            this.message('A group needs a name', 'error');
            this.changed();
            return false;
        }
        this.drawing.transact('Rename group', (tx) => { tx.updateGroup(g, { name: n }); });
        this.changed();
        return true;
    }

    ungroupOne(g: Id): void {
        const grp = this.drawing.group(g);
        if (!grp) return;
        if (this.editGroup === g) this.editGroup = this.drawing.parentGroup(g);
        this.drawing.transact('Ungroup', (tx) => { tx.removeGroup(g); });
        this.message('Ungrouped "' + grp.name + '"');
        this.changed();
    }

    // Selected points must be nodes of selected entities.
    private prunePoints(): void {
        if (this.selectedPoints.size === 0) return;
        const ok = new Set<Id>();
        for (const id of this.selection) {
            const e = this.drawing.entity(id);
            if (e) for (const p of entityPointIds(e)) ok.add(p);
        }
        for (const p of [...this.selectedPoints]) if (!ok.has(p)) this.selectedPoints.delete(p);
    }

    // Re-read the tool after a call that may have changed it (defeats stale narrowing).
    private activeTool(): Tool | null { return this.tool; }

    // ---- ToolHost ----

    setRelZero(p: Pt): void { if (!this.relZeroLocked) this.relZero = { ...p }; }

    // ---- one-shot snaps (SN SH SY SX SO PX) ----

    startShot(kind: ShotKind): void {
        this.dropShot(false);
        const outer = this.tool;
        if (!outer || !outer.wantsPoint) {
            this.message(SHOT_LABEL[kind] + ' needs a tool that waits for a point', 'error');
            return;
        }
        this.shotOuter = outer;
        this.tool = new SnapShotTool(this, kind, outer, (p) => { this.shotDone(kind, p); });
        this.updateSnap();
        this.changed();
    }

    private shotDone(kind: ShotKind, p: Pt): void {
        const outer = this.shotOuter;
        this.shotOuter = null;
        this.tool = outer;
        this.givePoint(p);
        if (this.snapLock && outer && this.activeTool() === outer && outer.wantsPoint) this.startShot(kind);
    }

    // Leave a one-shot snap: back to its tool, or (finish = true) leave both.
    private dropShot(finish: boolean): void {
        const outer = this.shotOuter;
        if (!outer) return;
        this.shotOuter = null;
        if (finish) outer.finish();
        else this.tool = outer;
    }

    message(text: string, level: 'info' | 'warn' | 'error' = 'info'): void {
        this.messages.push({ text, level });
        if (this.messages.length > 200) this.messages.shift();
        this.changed();
    }

    exitTool(): void {
        this.dropShot(true);
        this.tool?.finish();
        this.tool = null;
        this.snapped = null;
        this.keyPath = null;
        this.clearInputs();
        this.changed();
    }

    // ---- on-canvas value boxes while drawing (owner feedback 2026-12-13, Phase 11) ----

    // Typed box texts by key, and the values they lock (lengths in mm, angles in radians).
    readonly inputTexts = new Map<string, string>();
    readonly inputLocked = new Map<string, number>();
    angleRelative = false; // Angle box relative to the previous segment instead of the X axis

    // Boxes of the current tool step with their live values, or [] when there are none.
    drawInputs(): InputField[] {
        const t = this.tool;
        if (!t || this.tool instanceof PickTool) return [];
        const v = t.valueBox();
        if (v) return [{ key: 'value', ...v }];
        const at = this.snapped?.p ?? this.cursorWorld ?? t.base() ?? this.relZero;
        if (!t.wantsPoint) return [];
        if (this.xy) {
            const z = this.xy.rel ? this.relZero : { x: 0, y: 0 }, d = this.xy.rel ? 'd' : '';
            return [{ key: 'x', label: d + 'X', kind: 'coord', value: at.x - z.x }, { key: 'y', label: d + 'Y', kind: 'coord', value: at.y - z.y }];
        }
        return t.inputs(at, this.angleRelative && t.hasPrevDir());
    }

    // X and Y boxes: open while a point is typed at a step without boxes of its own (Phase
    // 16); `rel`: from the relative zero.
    xy: { rel: boolean } | null = null;

    toggleXyRef(): void {
        if (!this.xy) return;
        this.xy = { rel: !this.xy.rel };
        this.updateSnap();
        this.changed();
    }

    // The point that the typed values give, with the cursor for the rest.
    private boxPoint(at: Pt): Pt {
        const t = this.tool;
        if (!t || !this.inputLocked.size) return at;
        if (!this.xy) return t.inputs(at, this.relAngle()).length ? t.inputPoint(this.inputLocked, at, this.relAngle()) : at;
        const z = this.xy.rel ? this.relZero : { x: 0, y: 0 }, x = this.inputLocked.get('x'), y = this.inputLocked.get('y');
        return { x: x === undefined ? at.x : z.x + x, y: y === undefined ? at.y : z.y + y };
    }

    refreshSnap(): void {
        this.updateSnap();
        this.changed();
    }

    // Options of the tool with a box next to the cursor, and those on its card.
    boxOptions(): ToolOption[] { return boxOptions(this.tool); }
    cardOptions(): ToolOption[] { return cardOptions(this.tool); }

    // Why a text typed in a value box cannot be used, or null. NAME=value adds a parameter.
    valueProblem(text: string): string | null {
        if (text.trim() === '') return null;
        const v = readValue(text, this.drawing.params);
        if (v.problem) return v.problem;
        try {
            return Number.isFinite(this.evalExpr(v.expr)) ? null : 'Not a number';
        } catch (e) {
            return e instanceof Error ? e.message : String(e);
        }
    }

    // The expression to use for a text typed in a value box; NAME=value adds the parameter.
    // Null when that is refused (the reason is on the message line).
    takeValue(text: string): string | null {
        const v = readValue(text, this.drawing.params);
        if (v.name === null) return v.expr;
        if (v.problem) {
            this.message(v.problem, 'error');
            return null;
        }
        return this.setParam(v.name, v.expr) ? v.name : null;
    }

    // Text typed in an option box: a value goes to the tool at once, a new parameter on
    // Enter. Returns what is wrong with it.
    setBoxOption(key: string, text: string, enter = false): string | null {
        const bad = this.valueProblem(text);
        if (bad) {
            if (enter) this.message(bad, 'error');
            return bad;
        }
        let expr = text;
        if (readValue(text, this.drawing.params).name !== null) {
            if (!enter) return null;
            expr = this.takeValue(text) ?? '';
        }
        const err = this.tool?.setOption(key, expr) ?? null;
        if (err && enter) this.message(err, 'error');
        this.updateSnap();
        this.changed();
        return err;
    }

    // The segment being drawn with its length and angle (Alibre style, owner 2026-12-15):
    // where the angle is measured from (the X axis, or the previous segment going on) and
    // how far it turns. Null when the step has no length and angle boxes.
    // An arc shows its center and the angle there instead (owner 2026-12-21).
    drawGuide(): LineGuide | ArcGuide | null {
        const f = this.drawInputs(), ang = f.find((x) => x.key === 'angle'), a = this.tool?.base();
        const b = this.snapped?.p ?? this.cursorWorld;
        if (b && f.some((x) => x.key === 'sweep')) return this.tool?.arcGuide(b) ?? null;
        if (!a || !b || !ang || !f.some((x) => x.key === 'length') || dist(a, b) === 0) return null;
        return { k: 'line', a, b, from: Math.atan2(b.y - a.y, b.x - a.x) - ang.value, sweep: ang.value };
    }

    private typedNow: Typed | null = null;
    typed(): Typed | null { return this.typedNow; }
    labelOff(): number { return this.view.px(TYPED_LABEL_PX); }

    private relAngle(): boolean { return this.angleRelative && (this.tool?.hasPrevDir() ?? false); }

    clearInputs(): void {
        this.xy = null;
        this.inputTexts.clear();
        this.inputLocked.clear();
    }

    // Text typed in a box: a valid value locks it (angles in degrees), empty text unlocks.
    // Returns false when the text is not a value (it may still be a word for Enter).
    setInput(key: string, text: string): boolean {
        const f = this.drawInputs().find((x) => x.key === key);
        if (!f) return false;
        this.inputTexts.set(key, text);
        this.inputLocked.delete(key); // Re-added last: the box typed last wins (radius / diameter)
        let ok = text.trim() === '';
        if (!ok) {
            try {
                const t = readValue(text, this.drawing.params);
                const v = t.problem ? NaN : this.evalExpr(t.expr);
                if (Number.isFinite(v) && (f.kind !== 'length' || v >= 0)) {
                    this.inputLocked.set(key, f.kind === 'angle' ? v * Math.PI / 180 : this.len(v));
                    ok = true;
                }
            } catch { /* Not a value (yet) */ }
        }
        if (ok && text.trim() === '') this.inputTexts.delete(key);
        this.updateSnap();
        this.changed();
        return ok;
    }

    // Enter in a box: place the point the boxes give. Text that is not a value goes to the
    // command line instead (coordinates like 10,20 or @5<30, or a word such as C to close).
    inputEnter(): void {
        const t = this.tool;
        if (t?.valueBox()) {
            const text = this.inputTexts.get('value') ?? '', v = this.inputLocked.get('value');
            const name = v === undefined ? null : this.takeValue(text);
            if (v === undefined) this.message(this.valueProblem(text) ?? t.prompt, 'error');
            if (v === undefined || name === null) return;
            this.clearInputs();
            t.value(this.evalExpr(name));
            if (this.activeTool()) this.updateSnap();
            this.changed();
            return;
        }
        const bad = [...this.inputTexts].find(([k, x]) => x.trim() !== '' && !this.inputLocked.has(k))?.[1];
        if (bad !== undefined) {
            // A whole point in one box: 10,20 or @5<30.
            const r = parseInput(bad, this.relZero, this.paramValues(), unitScale(this.drawing.settings.unit));
            if (r.kind === 'point' && t?.wantsPoint) this.givePoint(r.p);
            else this.message(this.valueProblem(bad) ?? 'The value must be 0 or more', 'error');
            return;
        }
        const at = this.snapped?.p ?? this.cursorWorld ?? t?.base() ?? this.relZero;
        if (!t) return;
        // With a cursor the snapped point has the typed values already: what the preview shows.
        this.givePoint(this.inputLocked.size && !(this.cursorWorld && this.snapped) ? this.boxPoint(at) : at, true);
    }

    toggleAngleRef(): void {
        this.angleRelative = !this.angleRelative;
        this.inputLocked.delete('angle');
        this.inputTexts.delete('angle');
        this.message('Angle box: ' + (this.angleRelative ? 'relative to the previous segment' : 'from the X axis'));
        this.updateSnap();
        this.changed();
    }

    setSelection(ids: Iterable<Id>): void {
        this.selection = new Set([...ids].filter((id) => this.isSelectable(id)));
        this.prunePoints();
        this.changed();
    }

    evalExpr(src: string): number {
        return evalExprCore(src, this.paramValues());
    }

    // A typed length in the display unit (DECISIONS 2026-12-14), as mm.
    evalLen(src: string): number {
        return this.evalExpr(src) * unitScale(this.drawing.settings.unit);
    }

    len(v: number): number { return v * unitScale(this.drawing.settings.unit); }

    // Stored mm shown in the display unit with the display precision.
    formatLength(v: number): string { return fmtNum(v / unitScale(this.drawing.settings.unit), this.drawing.settings.precision); }
    formatAngle(rad: number): string { return fmtDeg(rad, this.drawing.settings.anglePrecision); }
    formatArea(v: number): string {
        const k = unitScale(this.drawing.settings.unit);
        return fmtNum(v / (k * k), this.drawing.settings.precision);
    }
    // Stored mm as editable text in the display unit (full precision).
    lengthText(v: number): string { return lengthText(v, this.drawing.settings.unit); }

    // ---- layer visibility rules ----

    layerOf(id: Id): Readonly<Layer> | undefined {
        const e = this.drawing.entity(id);
        return e ? effectiveLayer(this.drawing, this.drawing.layer(e.layer)) : undefined;
    }

    isVisible(id: Id): boolean {
        const l = this.layerOf(id);
        return !!l && l.visible && !l.frozen;
    }

    // Points and edges of the object can be snapped to: it is shown, its layer is snappable
    // (Phase 16), and it is not an image (SPEC 12; their selection box reference points do).
    snaps(id: Id): boolean {
        return this.isVisible(id) && this.layerOf(id)?.snap !== false && this.drawing.entity(id)?.type !== 'image';
    }

    isSelectable(id: Id): boolean {
        const e = this.drawing.entity(id);
        const l = this.layerOf(id);
        if (!e || !l || e.locked || !l.visible || l.frozen || l.locked) return false;
        // Inside a group only its members can be picked.
        return this.editGroup === null || this.editMembers().has(id);
    }

    private editCache: { g: Id; rev: number; d: Drawing; ids: Set<Id> } | null = null;

    // Entities of the group being edited (cached per drawing revision).
    private editMembers(): ReadonlySet<Id> {
        const g = this.editGroup;
        if (g === null) return new Set();
        const c = this.editCache;
        if (c && c.g === g && c.rev === this.drawing.revision && c.d === this.drawing) return c.ids;
        const ids = new Set(this.drawing.groupEntities(g));
        this.editCache = { g, rev: this.drawing.revision, d: this.drawing, ids };
        return ids;
    }

    // Dimmed while a group is edited (SPEC 5).
    isDimmed(id: Id): boolean { return this.editGroup !== null && !this.editMembers().has(id); }

    // ---- tools ----

    startTool(t: Tool): void {
        if (this.print) this.closePrint();
        this.dropShot(true);
        this.tool?.finish();
        this.tool = t;
        this.boxDrag = null;
        this.clearInputs();
        this.updateSnap();
        this.changed();
    }

    get prompt(): string {
        return this.tool ? this.tool.label + ': ' + this.tool.prompt : 'Select objects, or type a key letter';
    }

    toolOptions(): ToolOption[] { return this.tool?.options() ?? []; }

    setToolOption(key: string, value: string): boolean {
        if (!this.tool) return false;
        const err = this.tool.setOption(key, value);
        if (err) {
            this.message(err, 'error');
            return false;
        }
        this.changed();
        return true;
    }

    // Escape: tool step back, then leave tool, then clear selection.
    escape(): void {
        if (this.print) {
            this.closePrint();
            return;
        }
        if (this.keyPath !== null) {
            this.keyPath = null;
            this.changed();
            return;
        }
        if (this.drag) {
            this.downAt = null;
            this.endDrag(true);
            return;
        }
        if (this.contextMenu) {
            this.closeContextMenu();
            return;
        }
        if (this.editingDim !== null) {
            this.editingDim = null;
        } else if (this.boxDrag) {
            this.boxDrag = null;
        } else if (this.tool && (this.inputTexts.size || this.xy)) {
            this.clearInputs(); // First Escape clears the typed box values
            this.updateSnap();
        } else if (this.tool) {
            this.clearInputs();
            if (this.tool.escape()) { /* One step back */ } else if (this.shotOuter) {
                this.dropShot(false);
                this.updateSnap();
            } else this.exitTool();
        } else if (this.selectedPoints.size) {
            this.selectedPoints.clear(); // First Escape: the nodes, then the entities
        } else if (this.nodesOn) {
            this.nodeSig = null; // Back to the selection box
        } else if (this.partCmds.edit && this.editGroup === null && this.selection.size === 0
            && this.selectedConstraints.size === 0) {
            this.partCmds.finish(); // Esc with nothing selected leaves the part being edited
        } else if (this.editGroup !== null && this.selection.size === 0 && this.selectedConstraints.size === 0) {
            const up = this.drawing.parentGroup(this.editGroup); // Then out of the edited group, one level
            this.setEditGroup(up);
            if (up === null) this.message('Left the group');
        } else {
            this.selection.clear();
            this.selectedConstraints.clear();
        }
        this.changed();
    }

    enter(): void {
        if (this.tool && !this.tool.enter() && !this.shotOuter) this.exitTool();
        this.changed();
    }

    // ---- snapping ----

    gridSpacing(): number {
        return gridSpacing(this.view.scale, undefined, this.drawing.settings.grid, unitScale(this.drawing.settings.unit)).minor;
    }

    // Arrow-key step in mm: the minor grid spacing, so it grows with the zoom like the
    // grid (owner 2026-12-12; no setting of its own since 2026-12-15).
    get nudgeStep(): number { return this.gridSpacing(); }

    // Modifier keys held now. One meaning everywhere (owner 2026-12-15): Ctrl = no snapping,
    // Shift = constrain (15 degree steps, proportions) or add to the selection.
    private mods: Mods = NO_MODS;

    // A modifier pressed or released without moving the mouse: the step in progress follows.
    setMods(m: Mods): void {
        if (m.shift === this.mods.shift && m.ctrl === this.mods.ctrl && m.alt === this.mods.alt) return;
        this.mods = m;
        if (!this.cursorScreen || !(this.tool || this.drag || this.xdrag)) return;
        const r = this.toReal(this.cursorScreen);
        this.pointerMove(r.x, r.y, m);
    }

    // Free ends near the cursor while a tool asks for a point (Phase 16): marked on the canvas
    // and snapped to before the grid, from 1.5 snap radii, or the half line width more.
    openEnds(): { p: Pt; id: Id | null; r: number }[] {
        const c = this.cursorWorld, t = this.tool;
        if (!c || !t?.wantsPoint || this.mods.ctrl) return [];
        const r = this.view.px(this.snapRadiusPx), skip = t.excluded();
        const out: { p: Pt; id: Id | null; r: number }[] = t.ownEnds().map((p) => ({ p, id: null, r: 1.5 * r }));
        if (this.snapMode !== 'auto') return out; // Its own start closes the line in every mode
        for (const e of openEndsNear(this.drawing, c, this.view.px(OPEN_ENDS_PX), (id) => this.snaps(id) && !skip.has(id))) {
            const x = this.drawing.entity(e.id), w = x ? effectiveLineweight(x, this.layerOf(e.id)) : 0;
            out.push({ ...e, r: Math.max(1.5 * r, r + w / 2) });
        }
        return out;
    }

    // Bisectors of the corner the line being drawn starts at: shown on the canvas, and snapped to.
    corner(): { p: Pt; rays: CornerRay[] } | null {
        const t = this.tool, c = t?.bisects(), p = t?.base();
        if (!c || !p || !t?.wantsPoint || this.mods.ctrl || (this.snapMode !== 'auto' && this.snapMode !== 'bisector')) return null;
        const rays = cornerRays(this.drawing, p, (id) => this.snaps(id), c.own);
        return rays.length ? { p, rays } : null;
    }

    onBisector(): CornerRay | null { return this.snapped?.ray ?? null; }

    private updateSnap(): void {
        if (!this.tool || !this.tool.wantsPoint || !this.cursorWorld) {
            this.snapped = null;
            this.tool?.hoverAt(this.cursorWorld);
            return;
        }
        const base = this.tool.base() ?? this.relZero;
        const s = snap({
            drawing: this.drawing, cursor: this.cursorWorld, mode: this.mods.ctrl ? 'free' : this.snapMode,
            radius: this.view.px(this.snapRadiusPx), gridSpacing: this.gridSpacing(), base: this.tool.base(),
            snappable: (id) => this.snaps(id), exclude: this.tool.excluded(), refPoints: this.selectionRefPoints(),
            distance: this.snapDistance, origin: this.axesOn, openEnds: this.openEnds(),
            rays: this.corner()?.rays ?? [],
        });
        const hasBase = this.tool.base() !== null;
        const held = this.mods.shift; // Shift: 15 degree steps from the last point
        this.snapped = { ...s, p: !hasBase ? s.p : held ? restrict(s.p, base, 'steps', SHIFT_STEPS)
            : restrict(s.p, base, this.restriction, this.restrictSteps) };
        // Values typed in the on-canvas boxes override the cursor for what they lock.
        if (this.inputLocked.size) this.snapped = { ...this.snapped, p: this.boxPoint(this.snapped.p) };
        this.tool.move(this.snapped.p);
    }

    // Apply application preferences and shortcuts (preferences dialog, start-up). The
    // listeners store them and restart autosave.
    setPrefs(p: AppPrefs, keys: ReadonlyMap<string, string> = this.keys, notify = true): void {
        this.prefs = { ...p, theme: { ...p.theme }, exports: { ...p.exports } };
        this.keys = new Map(keys);
        this.snapRadiusPx = p.snapRadius;
        applyTheme(p.theme);
        if (notify) for (const fn of [...this.prefsListeners]) fn();
        this.updateSnap();
        this.changed();
    }

    onPrefs(fn: () => void): () => void {
        this.prefsListeners.add(fn);
        return () => { this.prefsListeners.delete(fn); };
    }

    // Snap radius in screen pixels (SNAP_RADIUS_MIN_PX..SNAP_RADIUS_MAX_PX).
    setSnapRadius(px: number): boolean {
        if (!Number.isFinite(px) || px < SNAP_RADIUS_MIN_PX || px > SNAP_RADIUS_MAX_PX) {
            this.message('Snap radius must be ' + SNAP_RADIUS_MIN_PX + ' to ' + SNAP_RADIUS_MAX_PX + ' px', 'error');
            return false;
        }
        this.snapRadiusPx = px;
        this.prefs = { ...this.prefs, snapRadius: px };
        for (const fn of [...this.prefsListeners]) fn();
        this.message('Snap radius ' + px + ' px');
        this.updateSnap();
        this.changed();
        return true;
    }

    setSnapMode(m: SnapMode): void {
        this.snapMode = m;
        this.updateSnap();
        this.changed();
    }

    // Snap values by name: snapdist (SD), elangle and ellength (EL).
    setSnapValue(name: string, expr: string): boolean {
        if (!['snapdist', 'elangle', 'ellength'].includes(name) || this.tool?.options().some((o) => o.key === name)) {
            return false;
        }
        let v: number;
        try {
            v = this.evalExpr(expr);
        } catch (e) {
            this.message(e instanceof Error ? e.message : String(e), 'error');
            return true;
        }
        if (!Number.isFinite(v) || v < 0 || (name === 'snapdist' && v === 0)) {
            this.message(name + ' must be ' + (name === 'snapdist' ? 'greater than 0' : '0 (off) or more'), 'error');
            return true;
        }
        if (name === 'snapdist') this.snapDistance = this.len(v);
        else if (name === 'elangle') this.restrictSteps = { ...this.restrictSteps, angle: v * Math.PI / 180 };
        else this.restrictSteps = { ...this.restrictSteps, length: this.len(v) };
        this.message(name + ' = ' + expr);
        this.updateSnap();
        this.changed();
        return true;
    }

    setRestriction(r: Restriction): void {
        this.restriction = r;
        this.updateSnap();
        this.changed();
    }

    // ---- hit testing ----

    entityAt(world: Pt, selectableOnly = true, only?: (id: Id) => boolean): Id | null {
        const tol = this.view.px(PICK_RADIUS_PX);
        let best: Id | null = null;
        let bd = Infinity;
        // Candidates near the cursor from the spatial index, in draw order (SPEC 17).
        for (const id of itemsNear(this.drawing, 'entities', world.x, world.y, tol)) {
            const e = this.drawing.entity(id);
            if (!e || (selectableOnly ? !this.isSelectable(e.id) : !this.isVisible(e.id)) || (only && !only(e.id))) continue;
            const d = e.type === 'text' && insideTextBox(world, textLayout(this.drawing, e).box) ? 0
                : e.type === 'partRef' ? instanceDist(this.drawing, e, world, tol)
                    : e.type === 'image' ? imagePickDist(this.drawing, e, world, tol)
                        : distToShape(world, entityShape(this.drawing, e));
            if (d <= tol && d < bd) {
                bd = d;
                best = e.id;
            }
        }
        return best;
    }

    // Node (solver point) of a selected entity within the pick radius.
    nodeAt(world: Pt): { id: Id; p: Pt } | null {
        if (!this.nodesOn) return null;
        const tol = this.view.px(PICK_RADIUS_PX);
        let best: { id: Id; p: Pt } | null = null;
        let bd = Infinity;
        for (const eid of this.selection) {
            const e = this.drawing.entity(eid);
            if (!e || e.type === 'partRef') continue; // An instance moves as a whole
            for (const pid of entityPointIds(e)) {
                const p = P(this.drawing, pid);
                const dd = dist(p, world);
                if (dd <= tol && dd < bd) {
                    bd = dd;
                    best = { id: pid, p: { x: p.x, y: p.y } };
                }
            }
        }
        return best;
    }

    // Window (fully inside) or crossing (touching) selection in a world box.
    entitiesInBox(b: Box, crossing: boolean): Id[] {
        const out: Id[] = [];
        for (const id of drawingIndex(this.drawing, 'entities').query(b)) {
            const e = this.drawing.entity(id);
            if (!e || !this.isSelectable(e.id)) continue;
            const s = entityShape(this.drawing, e);
            const touches = (): boolean => (e.type === 'partRef'
                ? shapeTouchesBox(s, b) && instanceItems(this.drawing, e).some((it) => shapeTouchesBox(it.shape, b))
                : shapeTouchesBox(s, b));
            if (crossing ? touches() : boxInside(shapeBox(s), b)) out.push(e.id);
        }
        return out;
    }

    // ---- pointer input (screen coordinates, CSS px) ----

    pointerMove(rx: number, ry: number, mods?: Mods): void {
        if (mods) this.mods = mods;
        const s = this.toVirtual(rx, ry);
        const sx = s.x, sy = s.y;
        if (this.panLast) {
            this.view.panBy(sx - this.panLast.x, sy - this.panLast.y);
            this.panLast = s;
        }
        this.cursorScreen = s;
        this.cursorWorld = this.view.toWorld(s);
        if (this.print) {
            this.print.move(s);
            this.changed();
            return;
        }
        if (this.xdrag) {
            this.moveHandle(this.cursorWorld, mods ?? this.downAt?.mods ?? NO_MODS);
            this.changed();
            return;
        }
        this.snapped = null;
        if (this.downAt && this.downAt.button === 0 && !this.tool && !this.panLast && !this.boxDrag && !this.drag &&
            dist(this.downAt.s, s) > CLICK_SLOP_PX) {
            const h = this.handleAt(this.downAt.s);
            const bv = h ? this.boxView() : null;
            if (h && bv) {
                this.xdrag = { h, from: this.view.toWorld(this.downAt.s), box: bv.box, center: bv.center, m: null };
                if (this.boxMode === 'rotate' && !isCorner(h) && h !== 'center' && this.partSelected()) {
                    this.message('Hold Alt to skew a part');
                }
                this.moveHandle(this.cursorWorld, mods ?? this.downAt.mods);
                this.changed();
                return;
            }
            const what = this.dragAt(this.downAt.s);
            if (what) {
                const start = this.view.toWorld(this.downAt.s);
                this.drag = new Drag(this.drawing, this.solve, what, start);
                this.dragSnap = this.dragSnapFor(what, start);
                const bc = what.kind === 'entities' && this.rotCenter ? this.xf.selectionCenter() : null;
                this.dragCenter = bc && this.rotCenter ? { rot: this.rotCenter, box: bc } : null;
            }
            else this.boxDrag = { startWorld: this.view.toWorld(this.downAt.s), endScreen: s, add: this.downAt.mods.shift };
        }
        if (this.toolPress && this.tool) {
            this.tool.dragTo(this.cursorWorld);
            this.changed();
            return;
        }
        if (this.drag) {
            this.cursorScreen = s;
            this.cursorWorld = this.view.toWorld(s);
            this.drag.move(this.dragTarget(this.cursorWorld, mods ?? this.downAt?.mods ?? NO_MODS));
            this.followCenter();
            this.changed();
            return;
        }
        if (this.boxDrag) this.boxDrag.endScreen = s;
        const t = this.tool;
        if (t instanceof PickTool) {
            t.hover(this.cursorWorld);
            const hp = t.hoverPick;
            this.hover = hp?.kind === 'entity' ? hp.id : null;
            this.hoverNode = hp?.kind === 'point' ? hp.at : null;
        } else {
            this.hover = t ? null : this.entityAt(this.cursorWorld);
            this.hoverNode = t ? null : this.nodeAt(this.cursorWorld)?.p ?? null;
        }
        this.hoverAnnot = t ? null : annotAt(this.annots(), s)?.id ?? null;
        if (this.hoverAnnot !== null) this.hover = null;
        this.updateSnap();
        this.changed();
    }

    pointerDown(rx: number, ry: number, button: number, mods: Mods): void {
        this.mods = mods;
        const s = this.toVirtual(rx, ry);
        if (this.contextMenu) {
            this.closeContextMenu(); // A press on the canvas closes the menu and does nothing else
            if (button !== 2) return;
        }
        if (this.keyPath !== null && button !== 1) { // So does the key panel (Phase 16)
            this.closeKeyPanel();
            return;
        }
        if (button === 1 || (button === 0 && this.spaceHeld)) {
            this.view.push();
            this.panLast = s;
            return;
        }
        if (this.print) { // Preview: the left button moves the drawing on the paper
            if (button === 0) this.print.press(s);
            return;
        }
        this.downAt = { s, button, mods };
        if (button === 0 && this.tool && this.tool.wantsPoint && !(this.tool instanceof PickTool)) {
            this.cursorScreen = s;
            this.cursorWorld = this.view.toWorld(s);
            this.updateSnap();
            if (this.snapped && this.tool.press(this.snapped.p)) this.toolPress = true;
        }
    }

    // Pick radius in world units (mm) at the current zoom.
    pickRadius(): number { return this.view.px(PICK_RADIUS_PX); }

    pointerUp(rx: number, ry: number, button: number, mods: Mods): void {
        this.mods = mods;
        const s = this.toVirtual(rx, ry);
        if (this.panLast) {
            this.panLast = null;
            this.changed();
            return;
        }
        if (this.print) {
            this.print.release();
            this.changed();
            return;
        }
        const down = this.downAt;
        this.downAt = null;
        if (this.toolPress) {
            this.toolPress = false;
            this.tool?.release(this.view.toWorld(s), !!down && dist(down.s, s) > CLICK_SLOP_PX);
            this.updateSnap();
            this.changed();
            return;
        }
        if (this.drag) {
            this.endDrag(false);
            return;
        }
        if (this.xdrag) {
            const xd = this.xdrag;
            this.xdrag = null;
            if (xd.why) this.message(xd.why, 'error');
            if (xd.h !== 'center' && xd.m) {
                const label = this.boxMode === 'scale' ? 'Scale' : isCorner(xd.h) ? 'Rotate' : 'Skew';
                this.runTransform(xd.m, label, 0, undefined, { keepCircles: this.keepCircles });
            }
            this.changed();
            return;
        }
        if (!down || down.button !== button) return;
        if (button === 2) {
            // Right click: in a tool finish like Enter (owner decision); otherwise open the
            // context menu. A right click on an unselected entity selects it first.
            if (this.tool) {
                this.enter();
                return;
            }
            const an = annotAt(this.annots(), s);
            if (an) {
                if (!this.selectedConstraints.has(an.id)) this.selectConstraints([an.id]);
            } else {
                const id = this.entityAt(this.view.toWorld(s));
                if (id !== null && !this.selection.has(id)) {
                    this.selection = new Set(this.expandUnits([id]));
                    this.selectedConstraints.clear();
                }
            }
            this.contextMenu = this.toReal(s);
            this.contextPath = [];
            this.changed();
            return;
        }
        if (button !== 0) return;
        if (this.boxDrag) {
            const bd = this.boxDrag;
            this.boxDrag = null;
            const a = bd.startWorld, b = this.view.toWorld(s);
            const box = { minX: Math.min(a.x, b.x), minY: Math.min(a.y, b.y), maxX: Math.max(a.x, b.x), maxY: Math.max(a.y, b.y) };
            const crossing = s.x < this.view.toScreen(a).x; // Right-to-left = crossing
            const hit = this.entitiesInBox(box, crossing);
            // Groups: crossing takes a group when any member is touched, a window only
            // when all its members are inside.
            const inBox = new Set(hit);
            const ids = this.expandUnits(hit).filter((id) => crossing || this.unitEntities(this.unitOf(id))
                .every((m) => inBox.has(m) || !this.isSelectable(m)));
            if (!bd.add) this.selection.clear();
            for (const id of ids) this.selection.add(id);
            this.changed();
            return;
        }
        this.cursorScreen = s;
        this.cursorWorld = this.view.toWorld(s);
        if (this.tool instanceof PickTool) {
            this.tool.pick(this.cursorWorld);
            this.changed();
            return;
        }
        if (this.tool) {
            this.updateSnap();
            if (this.tool.wantsPoint && this.snapped) this.givePoint(this.snapped.p, true);
            else if (!this.tool.wantsPoint) {
                // Entity picks (trim, lengthen ...) take the raw cursor position.
                this.tool.point(this.cursorWorld);
                this.changed();
            }
            return;
        }
        // Constraint glyph or dimension label: select the constraint.
        const an = annotAt(this.annots(), s);
        if (an) {
            if (!mods.shift) {
                this.selection.clear();
                this.selectedConstraints.clear();
            }
            if (mods.shift && this.selectedConstraints.has(an.id)) this.selectedConstraints.delete(an.id);
            else this.selectedConstraints.add(an.id);
            this.changed();
            return;
        }
        // A node of a selected entity: select the point (Shift adds or removes).
        const node = this.nodeAt(this.cursorWorld);
        if (node) {
            if (mods.shift && this.selectedPoints.has(node.id)) this.selectedPoints.delete(node.id);
            else if (mods.shift) this.selectedPoints.add(node.id);
            else this.selectedPoints = new Set([node.id]);
            this.setRelZero(node.p);
            this.changed();
            return;
        }
        // Select mode: the click also moves the relative zero (owner decision), snapped.
        this.setRelZero(this.snapPoint(this.cursorWorld, 'auto'));
        if (!mods.shift) this.selectedConstraints.clear();
        this.clickSelect(this.cursorWorld, mods);
    }

    // What a drag starting at screen point s moves: a dimension label, a node of a
    // selected entity, the radius of a lone selected circle, or the selected entities.
    dragAt(s: Pt): DragKind | null {
        const an = annotAt(this.annots(), s);
        if (an) {
            const c = this.drawing.constraint(an.id);
            return c && isDim(c) ? { kind: 'label', c: c.id } : null;
        }
        const w = this.view.toWorld(s);
        const node = this.nodeAt(w);
        if (node) return { kind: 'node', point: node.id };
        const id = this.entityAt(w);
        const e = id !== null ? this.drawing.entity(id) : undefined;
        if (this.nodesOn && id !== null && this.selection.has(id) && this.selection.size === 1 && (e?.type === 'circle' || e?.type === 'arc')) {
            return { kind: 'radius', e: id };
        }
        // A press on a selected entity or anywhere inside the selection box moves the selection.
        const bv = this.boxView();
        const inBox = bv !== null && w.x >= bv.box.minX && w.x <= bv.box.maxX && w.y >= bv.box.minY && w.y <= bv.box.maxY;
        if ((id === null || !this.selection.has(id)) && !inBox) return null;
        return { kind: 'entities', points: pointsOf(this.drawing, this.selection) };
    }

    // Move points as a drag of the selection does, in one step (arrow keys, Move, X / Y boxes).
    // Null: no constraints are involved, the caller moves the points itself.
    moveTogether(points: Id[], dx: number, dy: number, label: string): boolean | null {
        const a = this.solve.analysis, pts = new Set(points);
        if (!this.solve.solver || !a?.components.some(({ comp }) => comp.active
            && [...comp.points, ...comp.fixedPoints].some((p) => pts.has(p)))) return null;
        this.drag = new Drag(this.drawing, this.solve, { kind: 'entities', points }, { x: 0, y: 0 });
        this.drag.jump({ x: dx, y: dy });
        return this.endDrag(false, label);
    }

    // End a drag: commit (validated by the solver hook) or cancel.
    endDrag(cancel: boolean, label?: string): boolean {
        const dr = this.drag;
        if (!dr) return false;
        let ok = true;
        try {
            const why = cancel ? null : dr.stopped();
            if (cancel) dr.cancel();
            else dr.finish(label);
            if (why) this.message(why, 'warn');
            this.followCenter();
        } catch (e) {
            ok = false;
            this.message(e instanceof Error ? e.message : String(e), 'error');
        } finally {
            this.drag = null;
            this.dragSnap = null;
            this.dragCenter = null;
            this.snapped = null;
        }
        this.pruneSelection();
        this.solve.refresh(this.drawing);
        this.changed();
        return ok;
    }

    // A moved rotation center goes with the selection (owner 2026-12-15).
    private dragCenter: { rot: Pt; box: Pt } | null = null;
    private followCenter(): void {
        const dc = this.dragCenter, c = dc ? this.xf.selectionCenter() : null;
        if (dc && c) this.rotCenter = { x: dc.rot.x + c.x - dc.box.x, y: dc.rot.y + c.y - dc.box.y };
    }

    // Snap a point with the current snap mode, these entities excluded (null: free mode).
    private snapWith(w: Pt, exclude: Set<Id>): SnapResult | null {
        if (this.snapMode === 'free') return null;
        return snap({
            drawing: this.drawing, cursor: w, mode: this.snapMode, radius: this.view.px(this.snapRadiusPx),
            gridSpacing: this.gridSpacing(), base: null, snappable: (id) => this.snaps(id), exclude, origin: this.axesOn,
        });
    }

    // Selected entities and the entities of the selected groups (snap exclusion).
    private selectionClosure(): Set<Id> {
        return new Set(this.selection);
    }

    private dragSnapFor(what: DragKind, start: Pt): { anchor: Pt; start: Pt; exclude: Set<Id> } | null {
        const d = this.drawing;
        switch (what.kind) {
            case 'label': return null;
            case 'node': {
                const exclude = new Set<Id>();
                for (const e of d.entities()) if (entityPointIds(e).includes(what.point)) exclude.add(e.id);
                return { anchor: P(d, what.point), start, exclude };
            }
            case 'radius': return { anchor: start, start, exclude: new Set([what.e]) };
            case 'entities': {
                // Anchor: the selected node nearest to the press (within the snap radius),
                // so a corner can be dropped on a point; else the press point itself.
                const r = this.view.px(this.snapRadiusPx);
                let anchor = start, bd = r;
                for (const pid of what.points) {
                    const q = P(d, pid);
                    const dd = dist(q, start);
                    if (dd <= bd) {
                        bd = dd;
                        anchor = q;
                    }
                }
                return { anchor, start, exclude: this.selectionClosure() };
            }
        }
    }

    // Cursor position for the drag after snapping its anchor (Ctrl: no snapping).
    // Shift: along 15 degree steps from the start.
    private dragTarget(w: Pt, mods: Mods): Pt {
        const ds = this.dragSnap;
        const held = (p: Pt): Pt => (ds && mods.shift && this.drag?.what.kind !== 'radius'
            ? restrict(p, ds.start, 'steps', SHIFT_STEPS) : p);
        if (!ds || mods.ctrl) {
            this.snapped = null;
            return held(w);
        }
        const a = { x: ds.anchor.x + w.x - ds.start.x, y: ds.anchor.y + w.y - ds.start.y };
        const sn = this.snapWith(a, ds.exclude);
        this.snapped = sn;
        if (!sn) return held(w);
        return held({ x: ds.start.x + sn.p.x - ds.anchor.x, y: ds.start.y + sn.p.y - ds.anchor.y });
    }

    // Snap a world point with the given mode (no tool base, no restriction).
    snapPoint(world: Pt, mode: SnapMode): Pt {
        const r = snap({
            drawing: this.drawing, cursor: world, mode, radius: this.view.px(this.snapRadiusPx),
            gridSpacing: this.gridSpacing(), base: null, snappable: (id) => this.snaps(id), exclude: new Set(), origin: this.axesOn,
        }).p;
        return { x: r.x, y: r.y };
    }

    // Double click edits (owner 2026-12-15): a dimension's value, a text in its dialog, a
    // part, inside a group, the vertices of a curve; lines, arcs and circles with everything
    // connected to them. Shift adds to the selection.
    doubleClick(rx: number, ry: number, mods: Mods): void {
        if (this.tool) return;
        const { x: sx, y: sy } = this.toVirtual(rx, ry);
        const an = annotAt(this.annots(), { x: sx, y: sy });
        if (an) {
            const c = this.drawing.constraint(an.id);
            if (c && isDim(c)) this.editDim(c.id);
            return;
        }
        const at = this.view.toWorld({ x: sx, y: sy });
        const id = this.entityAt(at) ?? this.lockedAt(at); // What is not locked comes first
        if (id === null) return;
        const u = this.unitOf(id);
        const pe = this.drawing.entity(id);
        if (pe?.type === 'image' && u === id) { // Select it and set its properties, locked or not
            this.selection = new Set([id]);
            this.prunePoints();
            this.pendingDialog = imageDialog(this, id);
            this.changed();
            return;
        }
        if (pe?.locked) {
            this.setLocked([id], false);
            return;
        }
        if (u === id && pe?.type === 'partRef') { // Double-click an instance: edit its part in place (SPEC 11.2)
            this.partCmds.begin(pe.part, pe.id);
            return;
        }
        if (this.drawing.group(u)) { // Double-click a group: edit inside it
            this.setEditGroup(u);
            return;
        }
        if (pe?.type === 'text') {
            this.setSelection([id]);
            this.editText(id);
            return;
        }
        const chain = this.connectedTo(id);
        if (!mods.shift) this.selection.clear();
        for (const c of chain) this.selection.add(c);
        this.editNodes();
        if (chain.length > 1) this.message('Selected ' + chain.length + ' connected objects: drag their vertices');
        this.changed();
    }

    // ---- vertices of the selection (double-click; owner 2026-12-15) ----

    private nodeSig: string | null = null; // Selection whose vertices are shown

    // True while the vertices of the selected entities are shown and can be dragged. A
    // single click only selects: then the selection box is shown instead.
    get nodesOn(): boolean {
        if (this.nodeSig === null) return false;
        if (this.nodeSig !== this.selectionSig()) this.nodeSig = null; // Another selection: back to the box
        return this.nodeSig !== null;
    }

    editNodes(): void {
        this.nodeSig = this.selection.size ? this.selectionSig() : null;
        this.prunePoints();
        this.changed();
    }

    private selectionSig(): string { return [...this.selection].sort((a, b) => a - b).join(','); }

    editText(id: Id): void { this.pendingDialog = editTextDialog(this, id); }
    pendingDialog: Promise<boolean> = Promise.resolve(false); // The open text dialog (tests wait for it)

    // Everything connected to `start`: shared points, and ends that lie on another object.
    // Only selectable objects are included.
    connectedTo(start: Id): Id[] { return [...connectedIds(this.drawing, [start], (id) => this.isSelectable(id))]; }

    // ---- Tab expands the selection (Phase 16, owner) ----

    // The selection before the first Tab, what Tab made of it, and the kind of the next step.
    private tab: { orig: Id[]; sig: string; next: 'connected' | 'crossing' } | null = null;

    // Each Tab adds, in turn, what is connected to the selection and what crosses it; a kind
    // that adds nothing is skipped. With nothing new the first selection comes back.
    expandSelection(): void {
        if (this.tool || this.selection.size === 0) return;
        const sig = this.selectionSig(), nodes = this.nodesOn;
        const t = this.tab?.sig === sig ? this.tab : { orig: [...this.selection], sig, next: 'connected' as const };
        const ok = (id: Id): boolean => this.isSelectable(id);
        for (const kind of t.next === 'connected' ? ['connected', 'crossing'] as const : ['crossing', 'connected'] as const) {
            const found = kind === 'connected' ? connectedIds(this.drawing, this.selection, ok) : crossingIds(this.drawing, this.selection, ok);
            const add = this.expandUnits([...found]).filter((id) => !this.selection.has(id));
            if (add.length === 0) continue;
            this.selection = new Set([...this.selection, ...add]);
            if (nodes) this.editNodes();
            this.tab = { orig: t.orig, sig: this.selectionSig(), next: kind === 'connected' ? 'crossing' : 'connected' };
            this.message((kind === 'connected' ? 'Connected: ' : 'Crossing: ') + add.length + ' added, ' + this.selection.size + ' selected');
            this.changed();
            return;
        }
        const back = t.orig.filter(ok), same = back.length === this.selection.size;
        this.selection = new Set(back);
        if (nodes) this.editNodes();
        this.tab = null;
        this.message(same ? 'Nothing is connected to the selection or crosses it' : 'Back to the first selection: ' + back.length + ' selected');
        this.changed();
    }

    // ---- locked objects (Phase 16) ----

    // A locked object at a point (only the object is locked, not its layer).
    private lockedAt(world: Pt): Id | null {
        return this.entityAt(world, false, (id) => this.drawing.entity(id)?.locked === true && this.layerOf(id)?.locked === false
            && (this.editGroup === null || this.editMembers().has(id)));
    }

    setLocked(ids: readonly Id[], on: boolean): boolean {
        const list = ids.filter((id) => this.drawing.entity(id)?.locked === !on);
        if (list.length === 0) {
            this.message(on ? 'Select the objects to lock' : 'No locked objects', on ? 'error' : 'info');
            return false;
        }
        const name = selectionName(this.drawing, list);
        if (!this.runChange(on ? 'Lock' : 'Unlock', (tx) => { for (const id of list) tx.updateEntity(id, { locked: on }); })) return false;
        if (on) this.pruneSelection(); else this.setSelection(list);
        this.message(name + (on ? ' locked. A double-click unlocks' : ' unlocked'));
        this.changed();
        return true;
    }

    // ---- context menu (right click with no tool) ----

    closeContextMenu(): void {
        if (this.contextMenu) {
            this.contextMenu = null;
            this.contextPath = [];
            this.changed();
        }
    }

    closeKeyPanel(): void {
        if (this.keyPath === null) return;
        this.keyPath = null;
        this.changed();
    }

    // Title of the context menu: what it is about.
    contextTitle(): string {
        const c = this.selectedConstraints.size === 1 ? this.drawing.constraint([...this.selectedConstraints][0] ?? 0) : undefined;
        return selectionName(this.drawing, this.selection) || (c ? CONSTRAINT_LABEL[c.type] + ' ' + c.id : 'Commands');
    }

    // Items that depend on the selection, picked with the digits 1-9; the menu adds the groups
    // of the key tree.
    contextItems(): ContextItem[] {
        const has = (cmd: string): boolean => this.commands.has(cmd);
        const item = (label: string, cmd: string, enabled = true): ContextItem => ({ label, cmd, enabled: enabled && has(cmd) });
        const n = this.selection.size;
        const out: ContextItem[] = [];
        const cons = [...this.selectedConstraints].map((id) => this.drawing.constraint(id)).filter((c) => c !== undefined);
        if (cons.length > 0) {
            const dims = cons.filter((c) => isDim(c));
            if (dims.length === 1 && cons.length === 1) out.push(item('Edit value', 'de'));
            if (dims.length > 0) out.push(item('Measure only on / off', 'kd'), item('Reset label position', 'dz'));
            out.push(item(cons.every((c) => c.disabled) ? 'Enable' : 'Disable', 'kk'));
            out.push({ label: cons.length === 1 ? 'Delete constraint' : 'Delete constraints', cmd: 'er', enabled: has('er') });
        }
        const one = n === 1 ? this.drawing.entity([...this.selection][0] ?? 0) : undefined;
        if (one?.type === 'partRef') {
            out.push(item('Edit part in place', 'be'), item('Edit part in own view', 'partown'), item('Explode instance', 'xp'),
                item('Part properties', 'br'));
        }
        if (this.partCmds.edit) out.push(item('Finish editing part', 'partfinish'));
        if (n > 0) {
            out.push(...this.constraintContextItems());
            // Polylines and texts break up into their pieces (owner 2026-12-18: not found in the menus)
            if ([...this.selection].some((id) => { const t = this.drawing.entity(id)?.type; return t === 'polyline' || t === 'text'; })) {
                out.push(item('Explode', 'xp'));
            }
            out.push(item('Delete', 'er'), item('Copy', 'cp'), item('Cut', 'cut'), item('Select connected', 'tc'),
                item('Lock', 'lock'), item('Zoom to selection', 'zs'), item('Deselect all', 'tn'));
        }
        out.push(item('Paste', 'ps', this.clipboard !== null));
        return out;
    }

    // Constraint commands that apply directly to the selected entities.
    protected constraintContextItems(): ContextItem[] {
        const ents = [...this.selection].map((id) => plainObject(this.drawing, id)).filter((e) => e !== undefined);
        const lines = ents.filter((e) => e.type === 'line').length;
        const curves = ents.filter((e) => e.type === 'circle' || e.type === 'arc').length;
        const n = ents.length;
        const out: ContextItem[] = [];
        const it = (label: string, cmd: string): void => { out.push({ label, cmd, enabled: this.solve.solver !== null }); };
        if (n > 0 && lines === n) {
            it('Horizontal', 'kh');
            it('Vertical', 'kv');
        }
        if (n >= 2 && lines === n) {
            it('Parallel', 'kp');
            it('Equal', 'ke');
        }
        if (n === 2 && lines === 2) {
            it('Perpendicular', 'kn');
            it('Angle', 'dn');
        }
        if (n === 2 && lines < 2 && lines + curves === 2) it('Tangent', 'kt');
        if (n >= 2 && curves === n) it('Equal', 'ke');
        if (n === 1 && lines === 1) it('Distance', 'da');
        if (n === 1 && curves === 1) {
            it('Radius', 'dr');
            it('Diameter', 'dd');
        }
        it('Fix entity', 'kx');
        return out;
    }

    // ---- selection info (status bar) ----

    selectionInfo(): SelectionInfo {
        const d = this.drawing;
        const lines: number[] = [];
        for (const id of this.selection) {
            const e = plainObject(d, id);
            if (e?.type === 'line') lines.push(lineAngle(P(d, e.p1), P(d, e.p2)));
        }
        let angle: number | null = null;
        if (lines.length === 2 && this.selection.size === 2) {
            // Angle between the two line directions, 0..90 deg (lines have no direction sense).
            let a = Math.abs((lines[0] ?? 0) - (lines[1] ?? 0)) % Math.PI;
            if (a > Math.PI / 2) a = Math.PI - a;
            angle = a;
        }
        const cons = [...this.selectedConstraints].map((id) => d.constraint(id)).filter((c) => c !== undefined);
        const name = selectionName(d, this.selection)
            || (cons.length === 1 && cons[0] ? constraintName(d, cons[0]) : cons.length ? cons.length + ' constraints' : '');
        return { count: this.selection.size, name, length: totalLength(d, this.selection), area: this.selection.size ? outlineArea(d, this.selection) : null, angle };
    }

    // Degrees of freedom for the status bar: selection's subsystems / whole drawing.
    dofText(): string {
        const a = this.solve.analysis;
        if (!a) return 'DOF -';
        if (this.selection.size === 0) return 'DOF ' + a.dof;
        const comps = new Set<number>();
        for (const id of this.selection) {
            const c = a.compOf.get(id);
            if (c !== undefined) comps.add(c);
        }
        let n = 0;
        for (const c of comps) n += a.components[c]?.dof ?? 0;
        return 'DOF ' + n + ' / ' + a.dof;
    }

    // ---- settings ----

    setPrecision(n: number): boolean {
        if (!Number.isInteger(n) || n < PRECISION_MIN || n > PRECISION_MAX) {
            this.message('Decimals must be a whole number from ' + PRECISION_MIN + ' to ' + PRECISION_MAX, 'error');
            return false;
        }
        if (n !== this.drawing.settings.precision) {
            this.drawing.transact('Decimals', (tx) => { tx.setSettings({ precision: n }); });
        }
        return true;
    }

    // ---- right dock panels ----

    get panelOrder(): PanelId[] { return this.panelPlaces.flat(); }

    // The panel of a place that is shown: the tab in front, else its first one; null: all hidden.
    frontPanel(place: readonly PanelId[]): PanelId | null {
        const shown = place.filter((p) => this.docks[p]);
        return shown.find((p) => this.panelFront.has(p)) ?? shown[0] ?? null;
    }

    private bringToFront(id: PanelId): void {
        for (const p of this.panelPlaces.find((x) => x.includes(id)) ?? []) this.panelFront.delete(p);
        this.panelFront.add(id);
        this.panelCollapsed.delete(id);
    }

    // A panel dropped on another one: a tab there, or a place of its own above or below it.
    // `on` null: at the end.
    placePanel(id: PanelId, on: PanelId | null, where: PanelDrop): void {
        if (id === on) {
            if (where === 'tab' || (this.panelPlaces.find((p) => p.includes(id))?.length ?? 0) < 2) return;
            on = this.panelPlaces.find((p) => p.includes(id))?.find((p) => p !== id) ?? null; // Out of its own tabs
        }
        const places = this.panelPlaces.map((p) => p.filter((x) => x !== id)).filter((p) => p.length);
        const i = on === null ? -1 : places.findIndex((p) => p.includes(on));
        const at = places[i];
        if (at && where === 'tab') at.push(id);
        else places.splice(i < 0 ? places.length : where === 'below' ? i + 1 : i, 0, [id]);
        this.panelPlaces = places;
        const collapsed = this.panelCollapsed.has(id);
        this.bringToFront(id);
        if (collapsed && where !== 'tab') this.panelCollapsed.add(id);
        this.changed();
    }

    movePanel(id: PanelId, before: PanelId | null): void { this.placePanel(id, before, 'above'); }

    showPanel(id: PanelId): void {
        this.docks[id] = true;
        this.rightDockMin = false;
        this.bringToFront(id);
        this.changed();
    }

    hidePanel(id: PanelId): void {
        this.docks[id] = false;
        this.panelFront.delete(id);
        this.changed();
    }

    // Shows a panel that cannot be seen (hidden, or behind another tab), else hides it.
    togglePanel(id: PanelId): void {
        const seen = !this.rightDockMin && this.panelPlaces.some((p) => this.frontPanel(p) === id);
        if (seen) this.hidePanel(id); else this.showPanel(id);
    }

    togglePanelCollapsed(id: PanelId): void {
        if (this.panelCollapsed.has(id)) this.panelCollapsed.delete(id); else this.panelCollapsed.add(id);
        this.changed();
    }

    clickSelect(world: Pt, mods: Mods): void {
        const id = this.entityAt(world);
        const unit = id === null ? [] : this.expandUnits([id]); // A member of a group selects the group
        const onSelection = id !== null && unit.every((u) => this.selection.has(u));
        // A click inside the selection box on empty space counts as a click on the selection
        // (owner 2026-12-13); a click there on another entity still selects that entity.
        const bv = id === null ? this.boxView() : null;
        const inBox = bv !== null && world.x >= bv.box.minX && world.x <= bv.box.maxX && world.y >= bv.box.minY
            && world.y <= bv.box.maxY;
        if (onSelection && this.nodesOn && !mods.shift) return; // Editing the vertices: the next click picks one
        if ((onSelection || inBox) && !mods.shift) {
            // A second click on the selection toggles scale / rotate-skew handles (SPEC 6).
            this.syncBox();
            this.boxMode = this.boxMode === 'scale' ? 'rotate' : 'scale';
            this.changed();
            return;
        }
        if (id === null) {
            if (!mods.shift) this.selection.clear();
        } else if (mods.shift) { // Adds, or removes what is already selected (vertices stay shown)
            const nodes = this.nodesOn;
            if (onSelection) for (const u of unit) this.selection.delete(u);
            else for (const u of unit) this.selection.add(u);
            if (nodes) this.nodeSig = this.selectionSig();
        } else {
            this.selection = new Set(unit);
        }
        this.prunePoints();
        this.changed();
    }

    // The wheel zooms at the cursor. Shift+wheel and sideways scrolling (touchpad) pan
    // sideways; browsers report Shift+wheel as deltaX on some systems.
    wheel(rx: number, ry: number, deltaY: number, deltaX = 0, mods: Mods = NO_MODS): void {
        const side = Math.abs(deltaX) > Math.abs(deltaY) ? deltaX : mods.shift ? deltaY : 0;
        if (side !== 0) {
            this.view.panBy(-side, 0);
            if (this.cursorScreen) this.cursorWorld = this.view.toWorld(this.cursorScreen);
            this.updateSnap();
            this.changed();
            return;
        }
        if (deltaY === 0) return;
        // A press not yet dragged keeps its drawing point too (the box starts there).
        const downWorld = this.downAt ? this.view.toWorld(this.downAt.s) : null;
        this.view.zoomAt(this.toVirtual(rx, ry), deltaY < 0 ? WHEEL_STEP : 1 / WHEEL_STEP);
        if (this.downAt && downWorld) this.downAt = { ...this.downAt, s: this.view.toScreen(downWorld) };
        if (this.cursorScreen) this.cursorWorld = this.view.toWorld(this.cursorScreen);
        this.updateSnap();
        this.changed();
    }

    setSpace(held: boolean): void { this.spaceHeld = held; }

    // `typed`: the point comes from the value boxes (Enter or a click); what was typed
    // becomes constraints (tools/typed.ts).
    private givePoint(p: Pt, typed = false): void {
        if (!this.tool) return;
        const text = new Map([...this.inputTexts].filter(([k]) => this.inputLocked.has(k)));
        if (typed) {
            for (const [k, t] of text) {
                const expr = this.takeValue(t); // NAME=value: the parameter is added, the value is its name
                if (expr === null) return;
                text.set(k, expr);
            }
        }
        this.typedNow = typed && text.size ? { text, rel: this.relAngle(), off: this.labelOff() } : null;
        this.clearInputs(); // The next step starts with empty boxes
        try {
            this.tool.point(p);
        } finally {
            this.typedNow = null;
        }
        this.activeTool()?.move(p); // point() may have left the tool
        this.updateSnap();
        this.changed();
    }

    // ---- keyboard on the canvas ----

    // Key tree (owner 2026-12-14, Phase 14; docs/KEYTREE.md): a letter of the top level
    // typed on the canvas opens the key panel at that group, the next keys go down, a leaf
    // runs its command. A digit or a sign opens a box and starts it (Phase 16): the point's X
    // and Y, or the values the step asks for; with no tool the number of an object.
    typeOnCanvas(ch: string): void {
        if (this.print) return; // The preview has its own bar
        const k = ch.toUpperCase();
        if (this.contextMenu) {
            this.contextKey(k);
            return;
        }
        if (this.keyPath === null) {
            if (/^[0-9.+\-(@]$/.test(ch)) {
                this.typeInBox(ch);
                return;
            }
            this.keyPath = [];
            this.keyTreeKey(k); // Null after a command of the top level (I: Measure)
            if (!this.currentKeys().length) this.keyPath = null;
            return;
        }
        this.keyTreeKey(k);
    }

    private currentKeys(): readonly string[] { return this.keyPath ?? []; }

    // Characters for the first box, until it is drawn and takes the keyboard (canvas.tsx).
    pendingText: string | null = null;
    numberBox = false; // The box for an object's number is open

    // Select the object with this number and zoom to it (Phase 16). Every object, segment,
    // point and constraint has its own number in the file.
    goToNumber(text: string): boolean {
        const id = Number(text.trim()), d = this.drawing;
        const own = d.entity(id) ? id : d.segment(id)?.poly.id;
        const at = own === undefined ? [...d.entities()].filter((e) => d.point(id) && entityPointIds(e).includes(id)).map((e) => e.id) : [own];
        const con = d.constraint(id);
        if (con) {
            this.selection = new Set();
            this.selectedConstraints = new Set([id]);
            const refs = [...constraintEntityRefs(con).map((e) => d.ownerOf(e)), ...[...d.entities()].filter((e) => {
                const pts = entityPointIds(e);
                return constraintPointRefs(con).some((p) => pts.includes(p));
            }).map((e) => e.id)].filter((e) => d.entity(e));
            if (refs.length) this.zoomTo(refs);
            this.message(CONSTRAINT_LABEL[con.type] + ' ' + id);
            return true;
        }
        if (!at.length) {
            this.message('No object has the number ' + text.trim(), 'error');
            return false;
        }
        this.setSelection(at);
        if (!this.selection.size) {
            this.message('Object ' + id + ' is locked or on a layer that is hidden, frozen or locked', 'error');
            return false;
        }
        this.zoomTo(at);
        return true;
    }

    private zoomTo(ids: readonly Id[]): void {
        this.view.push();
        this.view.fit(this.drawingBox(ids));
        this.changed();
    }

    private typeInBox(ch: string): void {
        const text = ch === '@' ? '' : ch;
        if (this.pendingText !== null) {
            this.pendingText += text;
            return;
        }
        if (!this.tool) {
            if (!/^[0-9]$/.test(ch)) return;
            this.numberBox = true;
        } else if (!this.drawInputs().length) {
            if (this.tool.wantsPoint && !(this.tool instanceof PickTool) && !this.tool.takesText()) this.xy = { rel: ch === '@' };
            else if (!this.boxOptions().length) {
                this.message('No value is asked for here');
                return;
            }
        }
        this.pendingText = text;
        this.changed();
    }

    // Node at a path of keys; T is the active tool's own group.
    private keyNode(path: readonly string[]): KeyNode | null {
        const own = toolKeys(this.tool);
        if (path[0] === TOOL_KEY) return own ? nodeAt(path.slice(1), own) : null;
        return own && !path.length ? { ...KEY_TREE, items: [own, ...KEY_TREE.items] } : nodeAt(path);
    }

    private keyLabel(path: readonly string[]): string {
        if (path[0] !== TOOL_KEY) return pathLabel(path);
        const own = toolKeys(this.tool);
        return own ? [own.label, pathLabel(path.slice(1), own)].filter((x) => x !== '').join(' > ') : '';
    }

    // One key in the open key panel: down a group, or run a leaf.
    keyTreeKey(key: string): void {
        if (this.keyPath === null) return;
        const k = key.toUpperCase();
        const path = [...this.keyPath, k];
        const n = this.keyNode(path);
        if (n === null) {
            this.message('No ' + k + ' in ' + (this.keyLabel(this.keyPath) || 'the key tree') + ' (Backspace: up, Esc: close)',
                'error');
            return;
        }
        if (isGroup(n)) {
            this.keyPath = path;
            this.keyAt = this.cursorPlace();
            return;
        }
        this.keyPath = null;
        const o = optionOf(n.cmd);
        if (o) {
            this.setToolOption(o[0], o[1]);
            if (this.activeTool()) this.updateSnap();
        } else this.runCommand(n.cmd);
    }

    private cursorPlace(): Pt | null { return this.cursorScreen ? this.toReal(this.cursorScreen) : null; }

    // The same letters in the open context menu: open a submenu, or run its entry.
    private contextKey(k: string): void {
        const own = !this.contextPath.length && /^[1-9]$/.test(k) ? this.contextItems()[Number(k) - 1] : undefined;
        if (own) {
            if (!own.enabled) return;
            this.closeContextMenu();
            this.runCommand(own.cmd);
            return;
        }
        const path = [...this.contextPath, k], n = nodeAt(path, CONTEXT_TREE);
        if (n === null) this.message('No ' + k + ' in ' + (pathLabel(this.contextPath) || 'the menu') + ' (Backspace: up, Esc: close)', 'error');
        else if (isGroup(n)) this.contextPath = path;
        else {
            this.closeContextMenu();
            this.runCommand(n.cmd);
        }
    }

    openContextPath(path: readonly string[]): void {
        if (!path.length && !this.contextPath.length) return;
        this.contextPath = path;
        this.changed();
    }

    // Backspace in the key panel: one level up; at the top it closes. False when closed.
    keyTreeBack(): boolean {
        if (this.contextMenu && this.contextPath.length) {
            this.contextPath = this.contextPath.slice(0, -1);
            return true;
        }
        if (this.keyPath === null) return false;
        this.keyAt = this.cursorPlace();
        this.keyPath = this.keyPath.length ? this.keyPath.slice(0, -1) : null;
        return true;
    }

    // Backspace while drawing: the last point or segment is taken back.
    stepBack(): boolean {
        if (!this.tool?.takeBack()) return false;
        this.clearInputs();
        this.updateSnap();
        this.changed();
        return true;
    }

    // Help > Key tree: the panel at the top level.
    openKeyTree(): void {
        this.keyPath = [];
        this.keyAt = this.cursorPlace();
        this.changed();
    }

    // What the key panel shows, or null when it is closed.
    keyPanel(): { title: string; path: string; entries: { key: string; label: string; group: boolean; cmd: string | null }[] } | null {
        if (this.keyPath === null) return null;
        const n = this.keyNode(this.keyPath);
        if (n === null || !isGroup(n)) return null;
        return {
            title: this.keyLabel(this.keyPath) || 'Key tree', path: this.keyPath.join(' '),
            entries: n.items.map((c) => ({ key: c.key, label: c.label, group: isGroup(c), cmd: isGroup(c) ? null : c.cmd })),
        };
    }

    // ---- commands ----

    runCommand(id: string): boolean {
        const c = this.commands.get(id);
        if (!c) return false;
        if (c.enabled && !c.enabled()) {
            this.message(c.label + ' is not available now', 'error');
            return true;
        }
        // Print preview: other commands close it first (it shows the drawing as it was opened)
        if (this.print && !PREVIEW_COMMANDS.has(id)) this.closePrint();
        if (this.print && id === 'za') {
            this.print.show();
            return true;
        }
        c.run();
        this.changed();
        return true;
    }

    submit(text: string): void {
        const trimmed = text.trim();
        if (trimmed !== '') this.messages.push({ text: trimmed, level: 'input' });
        if (trimmed !== '' && this.tool?.takesText()) {
            this.tool.typedText(text);
            this.changed();
            return;
        }
        const r = parseInput(text, this.relZero, this.paramValues(), unitScale(this.drawing.settings.unit));
        switch (r.kind) {
            case 'empty':
                this.enter();
                return;
            case 'word':
                if (this.tool?.word(r.word)) {
                    if (this.activeTool()) this.updateSnap();
                    this.changed();
                    return;
                }
                if (this.runCommand(r.word)) return;
                this.message('Unknown command "' + r.word + '"', 'error');
                return;
            case 'assign': {
                if (this.setSnapValue(r.name, r.expr)) return;
                if (this.tool && this.tool.options().some((o) => o.key === r.name)) {
                    if (this.setToolOption(r.name, r.expr)) this.message(r.name + ' = ' + r.expr);
                    return;
                }
                this.setParam(r.name, r.expr);
                return;
            }
            case 'point':
                if (this.tool?.wantsPoint) {
                    this.givePoint(r.p);
                    return;
                }
                this.message('No tool is waiting for a point', 'error');
                return;
            case 'value':
                if (this.tool?.value(r.v)) {
                    if (this.activeTool()) this.updateSnap(); // value() may have left the tool
                    this.changed();
                    return;
                }
                // "pi" is the number when a tool takes a value, else the property painter PI.
                if (r.text.trim().toLowerCase() === 'pi' && this.runCommand('pi')) return;
                this.message('A value is not expected here', 'error');
                return;
            case 'error':
                this.message(r.message, 'error');
                return;
        }
    }

    // ---- view ----

    drawingBox(ids?: Iterable<Id>): Box {
        let b = emptyBox();
        const list = ids ? [...ids] : [...this.drawing.entityIds()];
        for (const id of list) {
            const e = this.drawing.entity(id);
            if (e && this.isVisible(id)) b = boxUnion(b, entityBox(this.drawing, e));
        }
        return b;
    }

    // Print preview (Phase 17): tools end, the selection stays.
    openPrint(): void {
        if (this.print) return;
        if (this.tool) this.exitTool();
        this.closeContextMenu();
        this.keyPath = null;
        this.refreshTexts();
        this.print = new PrintPreview(this);
        this.message('Print preview: drag to move the drawing on the paper, Esc to close');
        this.changed();
    }

    closePrint(): void {
        this.print?.close();
        this.print = null;
        this.changed();
    }

    zoomExtents(): void {
        this.view.push();
        const b = this.drawingBox();
        if (boxIsEmpty(b)) {
            this.view.cx = 0;
            this.view.cy = 0;
        } else {
            this.view.fit(b);
        }
        this.changed();
    }

    zoomSelection(): void {
        if (this.selection.size === 0) {
            this.message('Nothing selected', 'error');
            return;
        }
        this.view.push();
        this.view.fit(this.drawingBox(this.selection));
        this.changed();
    }

    zoomBy(f: number): void {
        this.view.push();
        this.view.zoomAt({ x: this.view.width / 2, y: this.view.height / 2 }, f);
        this.changed();
    }

    zoomPrevious(): void {
        if (!this.view.previous()) this.message('No previous view', 'error');
        this.changed();
    }

    // ---- selection commands ----

    selectAll(): void {
        this.selection = new Set(this.drawing.entityIds().filter((id) => this.isSelectable(id)));
        this.changed();
    }

    invertSelection(): void {
        this.selection = new Set(this.drawing.entityIds().filter((id) => this.isSelectable(id) && !this.selection.has(id)));
        this.changed();
    }

    deleteSelection(): void {
        const ids = [...this.selection];
        const cons = [...this.selectedConstraints].filter((id) => this.drawing.constraint(id));
        if (ids.length === 0 && cons.length === 0) {
            this.message('Nothing selected', 'error');
            return;
        }
        try {
            this.drawing.transact('Delete', (tx) => {
                for (const c of cons) tx.removeConstraint(c);
                tx.removeEntities(ids);
            });
        } catch (e) {
            this.message(e instanceof Error ? e.message : String(e), 'error');
            return;
        }
        this.selection.clear();
        this.selectedConstraints.clear();
        const parts = [];
        if (ids.length) parts.push(ids.length + ' entities');
        if (cons.length) parts.push(cons.length + ' constraints');
        this.message('Deleted ' + parts.join(' and '));
    }

    // ---- parameters (SPEC 7.2) ----

    // Create or change a parameter. Refused when the name is not usable, the expression
    // has an error, or the solver rejects the result.
    setParam(name: string, expr: string): boolean {
        const params = [...this.drawing.params];
        const i = params.findIndex((p) => p.name === name);
        if (i < 0) {
            const prob = paramNameProblem(name, params);
            if (prob) {
                this.message(prob, 'error');
                return false;
            }
        }
        const next = i < 0 ? [...params, { name, expr: expr.trim() }] : params.map((p, k) => (k === i ? { name, expr: expr.trim() } : p));
        const err = evalParams(next).errors.get(name);
        if (err) {
            this.message('Parameter ' + name + ': ' + err, 'error');
            return false;
        }
        return this.commitParams(i < 0 ? 'Add parameter' : 'Set parameter', next,
            name + ' = ' + expr.trim() + ' (' + fmtNum(evalParams(next).values.get(name) ?? NaN, this.drawing.settings.precision) + ')');
    }

    // Rename a parameter and every reference to it in parameters, dimensions and smart texts.
    renameParam(from: string, to: string): boolean {
        const params = this.drawing.params;
        if (!params.some((p) => p.name === from)) return false;
        if (from === to) return true;
        const prob = paramNameProblem(to, params, from);
        if (prob) {
            this.message(prob, 'error');
            return false;
        }
        const next = params.map((p) => ({ name: p.name === from ? to : p.name, expr: renameInExpr(p.expr, from, to) }));
        try {
            this.drawing.transact('Rename parameter', (tx) => {
                tx.setParams(next);
                for (const c of this.drawing.constraints()) {
                    if (!isDim(c)) continue;
                    const e = renameInExpr(c.expr, from, to);
                    if (e !== c.expr) tx.updateConstraint(c.id, { expr: e });
                }
                for (const t of [...this.drawing.entities()]) {
                    if (t.type !== 'text') continue;
                    const text = renameInText(t.text, from, to);
                    if (text !== t.text) tx.updateEntity(t.id, { text });
                }
            });
        } catch (e) {
            this.message(e instanceof Error ? e.message : String(e), 'error');
            return false;
        }
        this.message('Renamed parameter ' + from + ' to ' + to);
        return true;
    }

    // Delete a parameter; refused while dimensions, parameters or smart texts use it.
    deleteParam(name: string): boolean {
        const users = [
            ...this.drawing.params.filter((p) => p.name !== name && safeVars(p.expr).has(name)).map((p) => 'parameter ' + p.name),
            ...this.drawing.constraints().filter((c) => isDim(c) && safeVars(c.expr).has(name)).map((c) => 'dimension ' + c.id),
            ...[...this.drawing.entities()].filter((e) => e.type === 'text' && smartExprs(e.text).some((s) => safeVars(s).has(name)))
                .map((e) => 'text ' + e.id),
        ];
        if (users.length) {
            this.message('Parameter ' + name + ' is used by ' + users.join(', '), 'error');
            return false;
        }
        return this.commitParams('Delete parameter', this.drawing.params.filter((p) => p.name !== name), 'Deleted parameter ' + name);
    }

    // Move a parameter up or down in the list (display order only).
    moveParam(name: string, delta: number): void {
        const list = [...this.drawing.params];
        const i = list.findIndex((p) => p.name === name);
        const j = i + delta;
        if (i < 0 || j < 0 || j >= list.length) return;
        const [p] = list.splice(i, 1);
        if (p) list.splice(j, 0, p);
        this.commitParams('Move parameter', list, null);
    }

    private commitParams(label: string, next: Param[], done: string | null): boolean {
        try {
            this.drawing.transact(label, (tx) => { tx.setParams(next); });
        } catch (e) {
            this.message(e instanceof Error ? e.message : String(e), 'error');
            return false;
        }
        if (done) this.message(done);
        return true;
    }

    // ---- constraints ----

    selectConstraints(ids: Iterable<Id>): void {
        this.selection.clear();
        this.selectedConstraints = new Set(ids);
        this.changed();
    }

    // Open the inline value editor of a dimension (the UI shows it at the label).
    editDim(id: Id): void {
        const c = this.drawing.constraint(id);
        if (!c || !isDim(c)) return;
        this.editingDim = id;
        this.changed();
    }

    // Set a dimension's value expression. Refused (message, false) when it does not
    // evaluate, is not positive where it must be, or the solver rejects it. `measureOnly`:
    // the dimension becomes measure only (shows the value in parentheses, no constraint)
    // and the typed value is not used (owner decision 2026-12-13).
    setDimExpr(id: Id, raw: string, measureOnly = false): boolean {
        const c = this.drawing.constraint(id);
        if (!c || !isDim(c)) return false;
        if (measureOnly) {
            if (!c.driving) return true;
            const expr = fmtNum(measureDimShown(this.drawing, c), this.drawing.settings.precision);
            this.drawing.transact('Measure only', (tx) => { tx.updateConstraint(id, { driving: false, expr }); });
            this.message('Dimension ' + id + ' is measure only');
            return true;
        }
        const expr = this.takeValue(raw); // NAME=value adds a parameter
        if (expr === null) return false;
        let v: number;
        try {
            v = evalExprCore(expr, this.paramValues());
        } catch (e) {
            this.message('Invalid value: ' + (e instanceof Error ? e.message : String(e)), 'error');
            return false;
        }
        if (c.type !== 'hdist' && c.type !== 'vdist' && !(v > 0)) {
            this.message('The value must be greater than zero', 'error');
            return false;
        }
        if (expr === c.expr && c.driving) return true;
        try {
            this.drawing.transact('Edit dimension', (tx) => {
                tx.updateConstraint(id, { expr, ...(c.driving ? {} : { driving: true }) });
            });
        } catch (e) {
            this.message(e instanceof Error ? e.message : String(e), 'error');
            return false;
        }
        this.message('Dimension ' + id + ' = ' + (isPlainNumber(expr) ? expr : expr + ' (' + fmtNum(v, this.drawing.settings.precision) + ')'));
        return true;
    }

    // Enable or disable constraints. Enabling one that conflicts disables the older ones
    // it overrides (the same rule as for a new constraint) or is refused.
    setConstraintsEnabled(ids: Iterable<Id>, on: boolean): boolean {
        const list = [...ids].filter((id) => this.drawing.constraint(id));
        if (list.length === 0) {
            this.message('Select constraints first', 'error');
            return false;
        }
        try {
            this.drawing.transact(on ? 'Enable constraint' : 'Disable constraint', (tx) => {
                for (const id of list) tx.updateConstraint(id, { disabled: !on });
            }, { enable: on ? list : [] });
        } catch (e) {
            this.message(e instanceof Error ? e.message : String(e), 'error');
            return false;
        }
        this.message((on ? 'Enabled ' : 'Disabled ') + list.length + ' constraint' + (list.length > 1 ? 's' : ''));
        return true;
    }

    // Put the labels of the selected dimensions back to their default place.
    resetLabels(): void {
        const ids = [...this.selectedConstraints].filter((id) => {
            const c = this.drawing.constraint(id);
            return c && isDim(c);
        });
        if (ids.length === 0) {
            this.message('Select dimensions first', 'error');
            return;
        }
        const off = this.view.px(28);
        this.drawing.transact('Reset label position', (tx) => {
            for (const id of ids) tx.updateConstraint(id, { label: [off * 0.7, off * 0.7] });
        });
    }

    // Move a dimension label (offset from its anchor, world mm).
    setLabel(id: Id, label: [number, number], opts: { hook?: boolean } = {}): void {
        this.drawing.transact('Move label', (tx) => { tx.updateConstraint(id, { label }); }, opts);
    }

    // Current value of a dimension for display / editing.
    dimValue(id: Id): number | null {
        const c = this.drawing.constraint(id);
        if (!c || !isDim(c)) return null;
        try {
            return measureDimShown(this.drawing, c);
        } catch {
            return null;
        }
    }

    // Annotation layout (glyphs and dimension labels) for the current view.
    annots(): Annot[] {
        return layoutAnnots(this.drawing, this.view, {
            values: this.paramValues(), precision: this.drawing.settings.precision, visible: (id) => this.isVisible(id),
            glyphs: this.showGlyphs, hidden: this.hiddenConstraints(), always: this.selectedConstraints,
        });
    }

    // Inner constraints of closed groups, hidden except in the group being edited (Phase 13).
    private hiddenCache: { seq: number; edit: Id | null; n: number; ids: Set<Id> } | null = null;
    hiddenConstraints(): ReadonlySet<Id> {
        const d = this.drawing, h = this.hiddenCache;
        if (h && h.seq === d.seq && h.edit === this.editGroup && h.n === d.constraintCount) return h.ids;
        const ids = hiddenConstraints(d, this.editGroup);
        this.hiddenCache = { seq: d.seq, edit: this.editGroup, n: d.constraintCount, ids };
        return ids;
    }

    // Point or entity for a pick tool: a node within the pick radius wins when points
    // are wanted, else the nearest matching entity.
    // The axes and the origin come last: an object at the same place is picked first.
    pickAt(world: Pt, wants: readonly Want[], axes?: AxesUse, skip?: ReadonlySet<Id>): Pick | null {
        const tol = this.view.px(PICK_RADIUS_PX);
        const node = wants.includes('point') ? this.pickNode(world, skip) : null;
        if (node) return node;
        if (axes && this.axesOn && wants.includes('point') && Math.hypot(world.x, world.y) <= tol && !skip?.has(ORIGIN_PT)) {
            return { kind: 'point', id: ORIGIN_PT, at: { x: 0, y: 0 } };
        }
        const hit = this.pickObject(world, wants, skip);
        if (hit || !axes || !this.axesOn) return hit;
        if (axes !== 'both' || !wants.some((w) => wantMatches(w, 'line'))) return null;
        const near = ([[AXIS_X, Math.abs(world.y)], [AXIS_Y, Math.abs(world.x)]] as const)
            .filter(([id, dd]) => dd <= tol && !skip?.has(id)).sort((a, b) => a[1] - b[1])[0];
        return near ? { kind: 'entity', id: near[0], type: 'line', at: { ...world } } : null;
    }

    private pickNode(world: Pt, skip?: ReadonlySet<Id>): Pick | null {
        const tol = this.view.px(PICK_RADIUS_PX);
        let best: Pick | null = null;
        let bd = Infinity;
        for (const e of this.drawing.entities()) {
            if (!this.isVisible(e.id)) continue;
            for (const pid of entityPointIds(e)) {
                if (skip?.has(pid)) continue;
                const p = P(this.drawing, pid);
                const dd = dist(p, world);
                if (dd <= tol && dd < bd) {
                    bd = dd;
                    best = { kind: 'point', id: pid, at: { x: p.x, y: p.y } };
                }
            }
        }
        return best;
    }

    private pickObject(world: Pt, wants: readonly Want[], skip?: ReadonlySet<Id>): Pick | null {
        const tol = this.view.px(PICK_RADIUS_PX);
        let best: Pick | null = null;
        let bd = Infinity;
        // Elements: a polyline segment is picked as the line or arc it is (constraints on segments).
        const items: Readonly<Entity>[] = wants.includes('any') ? [...this.drawing.entities(), ...this.drawing.elements()]
           
            : wants.some((w) => w === 'area' || w === 'poly' || w === 'plain') ? [...this.drawing.entities()] : [...this.drawing.elements()];
        for (const e of items) {
            if (skip?.has(e.id) || !this.isVisible(this.drawing.ownerOf(e.id)) || !wants.some((w) => wantMatches(w, e.type))) continue;
            if (e.type === 'polyline' && !e.closed && wants.includes('area')) continue; // Area: closed
            const dd = distToShape(world, entityShape(this.drawing, e));
            if (dd <= tol && dd < bd) {
                bd = dd;
                best = { kind: 'entity', id: e.id, type: e.type, at: { ...world } };
            }
        }
        return best;
    }

    // ---- selection box and transform bar (SPEC 6) ----

    // Selection changed: back to scale handles and the default rotation center.
    private syncBox(): void {
        if (this.selection.size === 0 && this.selSig === '') return;
        const sig = this.selectionSig();
        if (sig === this.selSig) return;
        this.selSig = sig;
        this.boxMode = 'scale';
        this.rotCenter = null;
    }

    // The selection box with its handles, when shown (select mode with a selection).
    boxView(): { box: Box; mode: BoxMode; center: Pt; handles: Handle[] } | null {
        if (this.tool || this.selection.size === 0 || this.nodesOn || this.previewEnt) return null;
        this.syncBox();
        const box = this.xf.selectionBox();
        if (!box) return null;
        const center = this.rotCenter ?? fixedPoint(this.drawing, this.selected()) ?? { x: (box.minX + box.maxX) / 2, y: (box.minY + box.maxY) / 2 };
        return { box, mode: this.boxMode, center, handles: handles(box, this.boxMode, center) };
    }

    // What the mouse cursor shows (owner feedback 2026-12-13, Phase 11): the handle under it
    // or being dragged (scale, skew, rotate, rotation center), move over the selection or
    // inside its box, otherwise the drawing crosshair. The UI maps it to a CSS cursor.
    cursorKind(): CursorKind {
        if (this.panLast) return 'pan';
        if (this.tool) return this.tool.asksRef ? 'ref' : 'draw';
        if (!this.cursorScreen) return 'draw';
        const h = this.xdrag?.h ?? this.handleAt(this.cursorScreen);
        if (h) {
            if (h === 'center') return 'center';
            const corner = isCorner(h);
            if (this.boxMode === 'rotate') return corner ? 'rotate' : h === 'n' || h === 's' ? 'skew-h' : 'skew-v';
            if (h === 'n' || h === 's') return 'scale-ns';
            if (h === 'e' || h === 'w') return 'scale-ew';
            return h === 'nw' || h === 'se' ? 'scale-nwse' : 'scale-nesw';
        }
        if (this.drag) return 'move';
        if (this.boxDrag) return 'draw';
        const w = this.cursorWorld ?? this.view.toWorld(this.cursorScreen);
        const bv = this.boxView();
        if (bv && w.x >= bv.box.minX && w.x <= bv.box.maxX && w.y >= bv.box.minY && w.y <= bv.box.maxY) return 'move';
        const id = this.hover;
        return id !== null && this.selection.has(id) ? 'move' : 'draw';
    }

    handleAt(s: Pt): HandleId | null {
        const bv = this.boxView();
        if (!bv) return null;
        let best: HandleId | null = null;
        let bd = HANDLE_HIT_PX;
        // The center marker wins over a handle at the same place.
        for (const h of [...bv.handles].reverse()) {
            const sp = this.view.toScreen(h.p);
            const [ox, oy] = handleOffset(h.id);
            const d = dist({ x: sp.x + ox, y: sp.y + oy }, s);
            if (d <= bd) {
                bd = d;
                best = h.id;
            }
        }
        return best;
    }

    private selected(): Id[] { return [...this.selection].filter((id) => this.drawing.entity(id)); }

    private partSelected(): boolean {
        for (const id of this.selection) if (this.drawing.entity(id)?.type === 'partRef') return true;
        return false;
    }

    private moveHandle(w: Pt, mods: Mods): void {
        const xd = this.xdrag;
        if (!xd) return;
        // Ctrl: no snapping (owner 2026-12-13). The handle's own point (the press was a few
        // pixels outside it) is what snaps; the selection is not a target.
        const hp = xd.h === 'center' ? xd.from : handlePos(xd.box, xd.h, xd.center);
        const moved = { x: hp.x + w.x - xd.from.x, y: hp.y + w.y - xd.from.y };
        const sn = mods.ctrl ? null : this.snapWith(moved, this.selectionClosure());
        this.snapped = sn;
        const to = sn ? { x: sn.p.x + xd.from.x - hp.x, y: sn.p.y + xd.from.y - hp.y } : w;
        if (xd.h === 'center') {
            this.rotCenter = sn ? sn.p : w;
            return;
        }
        // Fixed points stay (owner 2026-12-23).
        const ids = this.selected(), fixed = fixedPoint(this.drawing, ids);
        const set = (m: Affine | null): void => {
            const f = m ? aroundFixed(this.drawing, ids, m) : null;
            xd.m = f && 'm' in f ? f.m : null;
            if (f && 'why' in f) xd.why = f.why;
            else delete xd.why;
        };
        // Parts keep their proportions unless Alt is held (owner 2026-12-15).
        if (this.partSelected()) {
            set(this.boxMode === 'rotate' && !isCorner(xd.h) && !mods.alt ? null
                : dragTransform(xd.box, this.boxMode, xd.h, xd.center, xd.from, to,
                    this.boxMode === 'scale' ? { shift: mods.shift || !mods.alt, alt: false } : { shift: mods.shift, alt: false }, fixed));
            return;
        }
        set(dragTransform(xd.box, this.boxMode, xd.h, xd.center, xd.from, to, mods, fixed));
    }

    // Preview of a handle drag.
    xdragShapes(): Shape[] {
        const m = this.xdrag?.m;
        return m ? this.selectionShapes().map((s) => transformShape(s, m, this.keepCircles)) : [];
    }

    // Transform bar values for the anchor point (null: nothing selected).
    barValues(): { x: number; y: number; w: number; h: number } | null {
        const b = this.selection.size ? this.xf.selectionBox() : null;
        if (!b) return null;
        const a = anchorPoint(b, this.barAnchor);
        return { x: a.x, y: a.y, w: b.maxX - b.minX, h: b.maxY - b.minY };
    }

    // Apply a typed transform bar value (expression; angle in degrees, turns by it).
    applyBar(field: BarField, src: string): boolean {
        const b = this.selection.size ? this.xf.selectionBox() : null;
        if (!b) {
            this.message('Nothing selected', 'error');
            return false;
        }
        let v: number;
        try {
            v = field === 'angle' ? this.evalExpr(src) : this.evalLen(src);
        } catch (e) {
            this.message(e instanceof Error ? e.message : String(e), 'error');
            return false;
        }
        const m = barTransform(b, this.barAnchor, field, v, this.lockAspect);
        if (!m) {
            this.message(field === 'w' || field === 'h' ? 'Size must be greater than zero (and the selection must have '
                + 'that size)' : 'Cannot apply that value', 'error');
            return false;
        }
        this.runTransform(m, field === 'angle' ? 'Rotate' : field === 'w' || field === 'h' ? 'Scale' : 'Move', 0);
        return true;
    }

    // ---- transforms (SPEC 6) ----

    selectionShapes(): Shape[] { return shapesOf(this.drawing, this.selection); }
    selectionBox(): Box | null { return this.xf.selectionBox(); }
    selectionCenter(): Pt | null { return this.xf.selectionCenter(); }

    // SK snap candidates: corners, side middles and center of the selection box.
    selectionRefPoints(): Pt[] {
        const b = this.selection.size ? this.xf.selectionBox() : null;
        return b ? boxRefPoints(b) : [];
    }

    // Scale by factors (owner feedback 2026-12-13, Phase 11): one factor or separate X and Y
    // factors (expressions), about the transform bar anchor of the selection box or a picked
    // point, optionally as a copy. Circles become ellipses when X and Y differ unless kept.
    scaleDialog(): void {
        if (!this.selection.size) {
            this.message('Select the entities to scale first', 'error');
            this.changed();
            return;
        }
        void ask({ title: 'Scale by factors', text: 'Factors are numbers or expressions (0.1, 1/10, 25.4). Leave Y empty '
            + 'for the same factor as X.', fields: [
            { key: 'fx', label: 'Factor X', value: '1' },
            { key: 'fy', label: 'Factor Y', value: '' },
            { key: 'base', label: 'Base point', value: 'anchor', options: [
                { id: 'anchor', label: 'Anchor of the selection box (transform bar)' }, { id: 'pick', label: 'Pick a point' }] },
            { key: 'copy', label: 'Result', value: 'move', options: [{ id: 'move', label: 'Scale the selection' },
                { id: 'copy', label: 'Scaled copy' }] },
            { key: 'circles', label: 'Circles and arcs', value: 'ellipse', options: [
                { id: 'ellipse', label: 'Become ellipses when X and Y differ' }, { id: 'keep', label: 'Stay round' }] },
        ], buttons: [{ id: 'ok', label: 'Scale' }, { id: 'cancel', label: 'Cancel' }], cancel: 'cancel' }).then((r) => {
            if (r.button !== 'ok') return;
            const v = r.values;
            const run = (base: Pt): void => {
                this.scaleBy(v['fx'] ?? '1', v['fy'] ?? '', base, v['copy'] === 'copy', v['circles'] === 'keep');
            };
            if (v['base'] === 'pick') {
                this.startTool(new PickPointTool(this, 'scaleby', 'Scale by factors', 'Specify base point', run));
                return;
            }
            const b = this.xf.selectionBox();
            if (b) run(anchorPoint(b, this.barAnchor));
        });
    }

    // Apply Scale by factors; false (message) when a factor is not a positive number.
    scaleBy(fxSrc: string, fySrc: string, base: Pt, copy: boolean, keepCircles: boolean): boolean {
        let fx: number, fy: number;
        try {
            fx = this.evalExpr(fxSrc);
            fy = fySrc.trim() === '' ? fx : this.evalExpr(fySrc);
        } catch (e) {
            this.message(e instanceof Error ? e.message : String(e), 'error');
            this.changed();
            return false;
        }
        if (!(fx > 0 && fy > 0)) {
            this.message('Scale factors must be greater than zero', 'error');
            this.changed();
            return false;
        }
        this.runTransform(scale(fx, fy, base), 'Scale', copy ? 1 : 0, undefined, { keepCircles });
        return true;
    }

    // Promise of the last transform started from a tool or key (tests wait for it).
    pendingTransform: Promise<boolean> = Promise.resolve(false);

    runTransform(m: Affine, label: string, copies: number, list?: Affine[], opts: PlanOptions = {}): void {
        const ids = [...this.selection].filter((id) => this.drawing.entity(id));
        if (ids.length === 0) {
            this.message('Nothing selected', 'error');
            return;
        }
        // The moved rotation center takes the same transform (a rotation about it keeps it).
        const rc = this.rotCenter;
        this.pendingTransform = (list ? this.xf.copiesWith(ids, list, label) : this.xf.transform(ids, m, label, copies, opts))
            .then((ok) => {
                if (ok && rc && !list && copies === 0 && this.rotCenter === rc) this.rotCenter = apply(m, rc);
                return ok;
            })
            .finally(() => { this.solve.refresh(this.drawing); this.changed(); });
    }

    // Start a modify tool; it needs a selection first (QCAD style: select, then modify).
    private modifyTool(make: () => Tool): void {
        if (![...this.selection].some((id) => this.drawing.entity(id))) {
            this.message('Select the entities to modify first', 'error');
            return;
        }
        this.startTool(make());
    }

    private quick(p: Promise<boolean>): void {
        const bc = this.rotCenter ? this.xf.selectionCenter() : null;
        const dc = this.rotCenter && bc ? { rot: this.rotCenter, box: bc } : null;
        this.pendingTransform = p.finally(() => {
            this.dragCenter = dc;
            this.followCenter();
            this.dragCenter = null;
            this.solve.refresh(this.drawing);
            this.changed();
        });
    }

    nudge(dx: number, dy: number, big: boolean): void { this.quick(this.xf.nudge(dx, dy, big)); }
    rotateQuarter(dir: 1 | -1): void { this.quick(this.xf.quarter(dir)); }
    align(mode: AlignMode): void { this.quick(this.xf.align(mode)); }
    distribute(horizontal: boolean): void { this.quick(this.xf.distribute(horizontal)); }

    // Drawing linetype scale (owner decision 2026-12-13). Undoable drawing setting.
    setLtscale(k: number): boolean {
        if (!(k > 0) || !Number.isFinite(k)) {
            this.message('Linetype scale must be greater than zero', 'error');
            return false;
        }
        this.drawing.transact('Linetype scale', (tx) => { tx.setSettings({ ltscale: k }); });
        this.message('Linetype scale ' + k);
        this.changed();
        return true;
    }

    // ---- cut tools (Phase 6) ----

    cutters(): Readonly<Entity>[] {
        return [...this.drawing.entities()].filter((e) => this.isVisible(e.id));
    }

    targets(): Id[] {
        const sel = [...this.selection].filter((id) => this.isSelectable(id));
        return sel.length ? sel : this.drawing.entityIds().filter((id) => this.isSelectable(id));
    }

    // MF / MB: the selection is drawn last (on top) or first; its own order is kept.
    drawOrder(front: boolean): void {
        const sel = this.drawing.entityIds().filter((id) => this.selection.has(id));
        if (sel.length === 0) {
            this.message('Select the entities first', 'error');
            return;
        }
        const rest = this.drawing.entityIds().filter((id) => !this.selection.has(id));
        this.runEdit(front ? 'Bring to front' : 'Send to back', (tx) => { tx.setOrder(front ? [...rest, ...sel] : [...sel, ...rest]); });
    }

    // MD / MZ: select what was found (Delete removes it).
    private selectFound(ids: Id[], what: string): void {
        this.setSelection(ids);
        const plural = what.endsWith('entit') ? (ids.length === 1 ? 'y' : 'ies') : ids.length === 1 ? '' : 's';
        this.message(ids.length === 0 ? 'No ' + what + (what.endsWith('entit') ? 'ies' : 's') + ' found'
            : ids.length + ' ' + what + plural + ' selected (Delete removes them)');
        this.changed();
    }

    runEdit(label: string, fn: (tx: Tx, pin: Id[]) => void): boolean {
        const pin: Id[] = [];
        try {
            this.drawing.transact(label, (tx) => { fn(tx, pin); }, { pin });
            return true;
        } catch (e) {
            this.message(e instanceof Error ? e.message : String(e), 'error');
            return false;
        } finally {
            this.changed();
        }
    }

    private registerCutCommands(add: (id: string, label: string, run: () => void) => void,
        tool: (id: string, cat: string, make: () => Tool) => void): void {
        tool('rm', 'modify', () => new TrimTool(this));
        tool('ex', 'modify', () => new ExtendTool(this));
        tool('ix', 'modify', () => new IntersectTool(this));
        // Not in the menus, palette and key tree for now (owner 2026-12-15): tm, le, ax, d2, ms, oh.
        tool('tm', 'modify', () => new TrimBothTool(this));
        tool('le', 'modify', () => new LengthenTool(this));
        tool('ax', 'modify', () => new AutoTrimTool(this));
        tool('di', 'modify', () => new DivideTool(this));
        tool('d2', 'modify', () => new BreakOutTool(this));
        tool('b2', 'modify', () => new BreakManualTool(this));
        tool('d3', 'modify', () => new BreakGapTool(this));
        tool('clr', 'modify', () => new ClipTool(this));
        tool('ss', 'modify', () => new StretchTool(this));
        tool('of', 'modify', () => new OffsetTool(this));
        tool('oh', 'modify', () => new OffsetThroughTool(this));
        tool('rn', 'modify', () => new RoundTool(this));
        tool('ch', 'modify', () => new ChamferTool(this));
        tool('pi', 'modify', () => new PaintTool(this));
        for (const { cat, spec } of CONSTRUCT_SPECS) tool(spec.id, cat, () => new ConstructTool(this, spec));
        add('mf', 'Bring to front', () => { this.drawOrder(true); });
        add('mb', 'Send to back', () => { this.drawOrder(false); });
        add('md', 'Detect duplicates', () => {
            this.selectFound(findDuplicates(this.drawing, this.targets()), 'duplicate');
        });
        add('mz', 'Detect zero-length', () => {
            this.selectFound(findZeroLength(this.drawing, this.targets()), 'zero-length entit');
        });
        add('ms', 'Split entities', () => {
            const ids = [...this.selection].filter((id) => this.isSelectable(id));
            if (ids.length < 2) {
                this.message('Select the entities to split at their intersections first', 'error');
                return;
            }
            const n = splitEntities(this, ids);
            if (n > 0) this.message('Split entities: ' + n + ' new piece' + (n === 1 ? '' : 's'));
        });
    }

    // ---- polylines (Phase 5) ----

    // Polyline segment under a world point (pick radius).
    polyAt(p: Pt): { id: Id; seg: number } | null {
        const tol = this.view.px(PICK_RADIUS_PX);
        let best: { id: Id; seg: number } | null = null;
        let bd = Infinity;
        for (const e of this.drawing.entities()) {
            if (e.type !== 'polyline' || !this.isSelectable(e.id)) continue;
            const dd = distToShape(p, entityShape(this.drawing, e));
            if (dd <= tol && dd < bd) {
                bd = dd;
                best = { id: e.id, seg: nearestSeg(this.drawing, e, p) };
            }
        }
        return best;
    }

    // Polyline vertex under a world point (pick radius).
    vertexAt(p: Pt): { id: Id; v: Id } | null {
        const tol = this.view.px(PICK_RADIUS_PX);
        let best: { id: Id; v: Id } | null = null;
        let bd = Infinity;
        for (const e of this.drawing.entities()) {
            if (e.type !== 'polyline' || !this.isSelectable(e.id)) continue;
            for (const v of e.v) {
                const dd = dist(P(this.drawing, v), p);
                if (dd <= tol && dd < bd) {
                    bd = dd;
                    best = { id: e.id, v };
                }
            }
        }
        return best;
    }

    // Run a change; report a refusal. Returns true when it was committed.
    runChange(label: string, fn: (tx: Tx) => void): boolean {
        try {
            this.drawing.transact(label, fn);
            return true;
        } catch (e) {
            this.message(e instanceof Error ? e.message : String(e), 'error');
            return false;
        } finally {
            this.changed();
        }
    }

    selectedPolylines(): Id[] {
        return [...this.selection].filter((id) => this.drawing.entity(id)?.type === 'polyline');
    }

    // A polyline command: on the selected polylines, or (none selected) on clicked ones.
    private polyCommand(code: string, label: string, fn: (tx: Tx, id: Id) => void): void {
        const ids = this.selectedPolylines();
        if (ids.length) {
            if (this.runChange(label, (tx) => { for (const id of ids) fn(tx, id); })) {
                this.message(label + ': ' + ids.length + ' line' + (ids.length > 1 ? 's' : ''));
            }
            return;
        }
        this.startTool(new PolyPickTool(this, code, label, 'Click on a line', (id) =>
            this.runChange(label, (tx) => { fn(tx, id); })));
    }

    // Explode XP: selected polylines become lines and arcs.
    explodeSelection(): void {
        const insts = [...this.selection].filter((id) => this.drawing.entity(id)?.type === 'partRef');
        if (insts.length) {
            this.partCmds.explode(insts);
            return;
        }
        const ids = this.selectedPolylines();
        const texts = [...this.selection].filter((id) => this.drawing.entity(id)?.type === 'text');
        if (texts.length) {
            // Text to curves (SPEC 4.2): polylines; polylines in the selection stay as they are.
            let made: Id[] = [];
            if (this.runChange('Text to curves', (tx) => { made = texts.flatMap((id) => textToCurves(tx, id)); })) {
                this.setSelection(made);
                this.message('Converted ' + texts.length + ' text' + (texts.length > 1 ? 's' : '') + ' into ' + made.length
                    + ' lines');
            }
            return;
        }
        if (ids.length === 0) {
            this.message('Select lines of several segments, or texts, to explode', 'error');
            return;
        }
        let made: Id[] = [];
        if (this.runChange('Explode', (tx) => { made = explodePolylines(tx, ids); })) {
            this.setSelection(made);
            this.message('Exploded ' + ids.length + ' line' + (ids.length > 1 ? 's' : '') + ' into ' + made.length
                + ' entities');
        }
    }

    // Join OC: the selection's connected lines, arcs and open polylines become polylines.
    joinSelection(ids: Iterable<Id> = this.selection): JoinReport | null {
        const list = [...ids];
        if (list.length === 0) {
            this.message('Select the entities to join', 'error');
            return null;
        }
        let rep: JoinReport | null = null;
        if (!this.runChange('Join', (tx) => { rep = joinEntities(tx, list, this.prefs.joinTol); })) return null;
        const r = rep as JoinReport | null;
        if (!r) return null;
        this.setSelection(r.polylines);
        const parts = [r.polylines.length + ' line' + (r.polylines.length === 1 ? '' : 's') + ' made'];
        if (r.unjoined.length) parts.push(r.unjoined.length + ' not connected to others (gap)');
        if (r.branches) parts.push(r.branches + ' branch point' + (r.branches > 1 ? 's' : '') + ' (chains stop there)');
        if (r.skipped.length) parts.push(r.skipped.length + ' skipped (circle, point, closed line or locked)');
        this.message('Join: ' + parts.join('; '), r.unjoined.length || r.branches ? 'warn' : 'info');
        return r;
    }

    // Chain of connected lines, arcs and open polylines through an entity (for OG): it
    // follows ends shared (or within the join tolerance) with exactly one other entity.
    chainFrom(id: Id): Id[] {
        const d = this.drawing;
        const endsOf = (eid: Id): Id[] => {
            const e = d.entity(eid);
            if (!e) return [];
            if (e.type === 'line') return [e.p1, e.p2];
            if (e.type === 'arc') return [e.s, e.e];
            if (e.type === 'polyline' && !e.closed) return [e.v[0] ?? 0, e.v[e.v.length - 1] ?? 0];
            return [];
        };
        const cands = [...d.entities()].filter((e) => this.isSelectable(e.id) && endsOf(e.id).length === 2).map((e) => e.id);
        const touching = (pid: Id, not: Id): Id[] => {
            const p = P(d, pid);
            return cands.filter((c) => c !== not && endsOf(c).some((q) => q === pid || dist(P(d, q), p) <= this.prefs.joinTol));
        };
        if (!cands.includes(id)) return [];
        const out = new Set<Id>([id]);
        for (const start of endsOf(id)) {
            let cur = id, pid = start;
            for (let guard = 0; guard < cands.length; guard++) {
                const next = touching(pid, cur);
                if (next.length !== 1) break;
                const n = next[0] ?? 0;
                if (out.has(n)) break;
                out.add(n);
                const ends = endsOf(n);
                const p = P(d, pid);
                const far = ends.find((q) => q !== pid && dist(P(d, q), p) > this.prefs.joinTol) ?? ends[1] ?? 0;
                cur = n;
                pid = far;
            }
        }
        return [...out];
    }

    private registerPolyCommands(add: (id: string, label: string, run: () => void) => void,
        tool: (id: string, cat: string, make: () => Tool) => void): void {
        tool('oa', 'polyline', () => new InsertNodeTool(this));
        tool('op', 'polyline', () => new AppendNodeTool(this));
        tool('od', 'polyline', () => new DeleteNodeTool(this));
        tool('ob', 'polyline', () => new DeleteBetweenTool(this));
        tool('ot', 'polyline', () => new TrimSegmentsTool(this));
        tool('or', 'polyline', () => new StartPointTool(this));
        tool('ox', 'polyline', () => new SegmentTypeTool(this));
        add('oe', 'Close line', () => { this.polyCommand('oe', 'Close line', (tx, id) => { setClosed(tx, id, true); }); });
        add('oj', 'Open line', () => { this.polyCommand('oj', 'Open line', (tx, id) => { setClosed(tx, id, false); }); });
        add('rv', 'Reverse', () => { this.polyCommand('rv', 'Reverse', (tx, id) => { reversePoly(tx, id); }); });
        add('printpreview', 'Print preview', () => { if (this.print) this.closePrint(); else this.openPrint(); });
        add('print', 'Print', () => {
            const p = this.print;
            if (!p) {
                this.openPrint();
                return;
            }
            void p.print(this.printer).catch((e: unknown) => { this.message(e instanceof Error ? e.message : String(e), 'error'); })
                .finally(() => { this.changed(); });
        });
        add('os', 'Simplify line', () => {
            const ids = this.selectedPolylines();
            if (ids.length) simplifyDialog(this, ids);
            else this.startTool(new PolyPickTool(this, 'os', 'Simplify line', 'Click on a line', (id) => {
                simplifyDialog(this, [id]);
                return true;
            }));
        });
        add('arclines', 'Arc segments to lines', () => {
            void ask({ title: 'Arc segments to lines', text: 'Each arc segment of the line becomes this many line segments.',
                field: { label: 'Line segments per arc', value: String(this.arcLineCount),
                    options: [...new Set([2, 4, 8, 16, 32, 64, this.arcLineCount])].sort((a, b) => a - b)
                        .map((n) => ({ id: String(n), label: String(n) })) },
                buttons: [{ id: 'ok', label: 'OK' }, { id: 'cancel', label: 'Cancel' }], cancel: 'cancel' }).then((r) => {
                if (r.button !== 'ok') return;
                let n: number;
                try {
                    n = this.evalExpr(r.value);
                } catch (e) {
                    this.message(e instanceof Error ? e.message : String(e), 'error');
                    return;
                }
                if (!Number.isInteger(n) || n < 1 || n > 10000) {
                    this.message('The number of line segments must be a whole number from 1 to 10000', 'error');
                    return;
                }
                this.arcLineCount = n;
                this.polyCommand('arclines', 'Arc segments to lines', (tx, id) => { arcsToLines(tx, id, n); });
            });
        });
        add('xp', 'Explode', () => { this.explodeSelection(); });
        add('vd', 'Direction overlay', () => { this.overlays.dir = !this.overlays.dir; });
        add('vs', 'Start point overlay', () => { this.overlays.start = !this.overlays.start; });
        add('vo', 'Draw order overlay', () => { this.overlays.order = !this.overlays.order; });
        add('oc', 'Join selection into one line', () => { this.joinSelection(); });
        add('og', 'Join connected lines', () => {
            this.startTool(new SegmentsTool(this));
        });
    }

    // ---- clipboard (internal; owner decision: copy asks for a reference point) ----

    // `onRef` gets the reference point too (the app writes the system clipboard).
    copy(cut: boolean, onRef?: (ref: Pt) => void): void {
        if (this.selection.size === 0) {
            this.message('Nothing selected', 'error');
            return;
        }
        this.startTool(new CopyRefTool(this, cut, (c, ref) => {
            this.clipboard = c;
            onRef?.(ref);
        }));
    }

    // Paste a whole drawing (system clipboard content) with its origin as reference point.
    pasteDrawing(src: Drawing, what: string): void {
        if (src.entityCount === 0) {
            this.message('The clipboard ' + what + ' has nothing to paste', 'error');
            return;
        }
        this.startTool(new PasteDrawingTool(this, src, what));
    }

    paste(): void {
        if (!this.clipboard) {
            this.message('Clipboard is empty', 'error');
            return;
        }
        this.startTool(new PasteTool(this, this.clipboard));
    }

    // ---- layers ----

    uniqueLayerName(base: string): string {
        if (!this.drawing.layerByName(base)) return base;
        for (let i = 2; ; i++) if (!this.drawing.layerByName(base + ' ' + i)) return base + ' ' + i;
    }

    addLayer(name?: string): Id {
        const l0 = this.drawing.layer0();
        const id = this.drawing.transact('Add layer', (tx) => tx.addLayer({
            ...l0, name: this.uniqueLayerName(name ?? 'Layer'), color: '#ffffff', linetype: 'CONTINUOUS',
        }));
        this.changed();
        return id;
    }

    updateLayer(id: Id, patch: Partial<Omit<Layer, 'id'>>, label = 'Edit layer'): boolean {
        try {
            if (patch.name !== undefined) {
                const n = patch.name.trim();
                if (n === '') throw new Error('Layer name must not be empty');
                const other = this.drawing.layerByName(n);
                if (other && other.id !== id) throw new Error('A layer named "' + n + '" already exists');
                patch = { ...patch, name: n };
            }
            this.drawing.transact(label, (tx) => { tx.updateLayer(id, patch); });
            this.pruneHiddenSelection();
            return true;
        } catch (e) {
            this.message(e instanceof Error ? e.message : String(e), 'error');
            return false;
        }
    }

    private pruneHiddenSelection(): void {
        for (const id of [...this.selection]) if (!this.isSelectable(id)) this.selection.delete(id);
        this.changed();
    }

    setCurrentLayer(id: Id): void {
        this.drawing.transact('Current layer', (tx) => { tx.setSettings({ currentLayer: id }); });
    }

    entitiesOnLayer(id: Id): Id[] {
        return this.drawing.entityIds().filter((eid) => this.drawing.entity(eid)?.layer === id);
    }

    // Delete a layer; its entities are moved to layer "0" or deleted.
    deleteLayer(id: Id, entities: 'move' | 'delete'): boolean {
        const l = this.drawing.layer(id);
        if (!l) return false;
        if (l.name === LAYER0_NAME) {
            this.message('Layer "0" cannot be deleted', 'error');
            return false;
        }
        const ents = this.entitiesOnLayer(id);
        const l0 = this.drawing.layer0().id;
        this.drawing.transact('Delete layer', (tx) => {
            if (entities === 'delete') tx.removeEntities(ents);
            else for (const e of ents) tx.updateEntity(e, { layer: l0 });
            tx.removeLayer(id);
        });
        this.message('Deleted layer "' + l.name + '"' + (ents.length ? (entities === 'delete'
            ? ', deleted ' + ents.length + ' entities' : ', moved ' + ents.length + ' entities to layer "0"') : ''));
        return true;
    }

    // ---- commands ----

    private registerCommands(): void {
        const add = (id: string, label: string, run: () => void, enabled?: () => boolean): void => {
            this.commands.set(id, enabled ? { id, label, run, enabled } : { id, label, run });
        };
        const tool = (id: string, cat: string, make: () => Tool): void => {
            add(id, make().label, () => { this.startTool(make()); });
        };
        tool('measure', 'measure', () => new MeasureTool(this));
        this.infoCmds.register(tool, add);
        tool('po', 'point', () => new PointTool(this));
        tool('li', 'line', () => new LineTool(this));
        tool('lh', 'line', () => new LineAngleTool(this, 'h'));
        tool('lv', 'line', () => new LineAngleTool(this, 'v'));
        tool('la', 'line', () => new LineAngleTool(this, null));
        for (const code of Object.keys(SHAPES)) {
            const def = SHAPES[code];
            if (def) tool(code, 'shape', () => new ShapeTool(this, def));
        }
        for (const def of SLOTS) tool(def.id, 'shape', () => new SlotTool(this, def));
        tool('py', 'polyline', () => new PolylineTool(this));
        tool('ci', 'circle', () => new CircleCPTool(this));
        tool('cr', 'circle', () => new CircleSizeTool(this, false));
        tool('ca', 'circle', () => new CircleSizeTool(this, true));
        tool('c2', 'circle', () => new Circle2PTool(this));
        tool('c3', 'circle', () => new Circle3PTool(this));
        tool('ar', 'arc', () => new ArcCPATool(this));
        tool('a3', 'arc', () => new Arc3PTool(this));
        tool('ep', 'ellipse', () => new EllipseCPRTool(this, false));
        tool('ea', 'ellipse', () => new EllipseCPRTool(this, true));
        tool('ei', 'ellipse', () => new EllipseSizeTool(this, false));
        tool('ed', 'ellipse', () => new EllipseSizeTool(this, true));
        tool('sp', 'spline', () => new SplineTool(this, false));
        tool('sl', 'spline', () => new SplineTool(this, true));
        for (const k of ['ni', 'na', 'nr', 'np'] as const) tool(k, 'spline', () => new SplineEditTool(this, k));
        tool('bp', 'spline', () => new BezierPenTool(this));
        this.partCmds.register(add);
        tool('te', 'text', () => new TextTool(this));
        add('mt', 'Edit text', () => {
            const one = this.selection.size === 1 ? [...this.selection][0] : undefined;
            if (one !== undefined && this.drawing.entity(one)?.type === 'text') this.editText(one);
            else this.startTool(new EditTextTool(this));
        });
        // P + letter places objects (owner decision 2026-12-12); the QCAD codes stay.
        const place = (code: string, target: string): void => {
            const t = this.commands.get(target);
            if (t) add(code, t.label, () => { this.runCommand(target); });
        };
        place('pl', 'py');
        place('pa', 'ar');
        place('pc', 'ci');
        place('pr', 're');
        place('pp', 'po');
        for (const [m, code] of Object.entries(SNAP_CODES) as [SnapMode, string][]) {
            add(code, 'Snap ' + m, () => { this.setSnapMode(m); });
        }
        for (const [r, code] of Object.entries(RESTRICT_CODES) as [Restriction, string][]) {
            add(code, 'Restriction ' + r, () => { this.setRestriction(r); });
        }
        add('rz', 'Set relative zero', () => {
            if (this.relZeroLocked) this.message('The relative zero is locked (RL unlocks it)', 'error');
            else this.startTool(new RelZeroTool(this));
        });
        add('rl', 'Lock relative zero', () => {
            this.relZeroLocked = !this.relZeroLocked;
            this.message('Relative zero ' + (this.relZeroLocked ? 'locked' : 'unlocked'));
        });
        add('sq', 'Lock snap', () => {
            this.snapLock = !this.snapLock;
            this.message('One-shot snaps ' + (this.snapLock ? 'stay on until Esc' : 'give one point'));
        });
        for (const k of Object.keys(SHOT_LABEL) as ShotKind[]) add(k, 'Snap ' + SHOT_LABEL[k], () => { this.startShot(k); });
        add('oo', 'Undo', () => {
            if (this.drawing.undo()) this.rotCenter = null; else this.message('Nothing to undo', 'error');
        });
        add('uu', 'Redo', () => {
            if (this.drawing.redo()) this.rotCenter = null; else this.message('Nothing to redo', 'error');
        });
        add('er', 'Delete', () => { this.deleteSelection(); });
        add('cp', 'Copy', () => { this.copy(false); });
        add('ps', 'Paste', () => { this.paste(); });
        add('ta', 'Select all', () => { this.selectAll(); });
        add('tn', 'Deselect all', () => { this.selection.clear(); });
        add('ti', 'Invert selection', () => { this.invertSelection(); });
        add('tc', 'Select connected', () => {
            if (this.selection.size === 0) {
                // Click one entity: it and everything connected to it.
                this.startTool(new PickTool(this, 'tc', 'Select connected', {
                    repeat: false,
                    step: (k) => (k.length ? null : { prompt: 'Select an object', wants: ['any'] }),
                    done: (k) => {
                        const p = k[0];
                        if (!p) return false;
                        this.setSelection(this.connectedTo(this.drawing.ownerOf(p.id)));
                        return true;
                    },
                }));
                return;
            }
            this.setSelection(connectedIds(this.drawing, this.selection, (id) => this.isSelectable(id)));
        });
        add('lock', 'Lock', () => { this.setLocked([...this.selection], true); }, () => this.selection.size > 0);
        add('unlockall', 'Unlock all objects', () => {
            this.setLocked([...this.drawing.entities()].filter((e) => e.locked).map((e) => e.id), false);
        });
        add('tr', 'Select rectangular area', () => {
            this.startTool(new TwoCornerTool(this, 'tr', 'Select rectangular area', (a, b) => {
                const box = { minX: Math.min(a.x, b.x), minY: Math.min(a.y, b.y), maxX: Math.max(a.x, b.x), maxY: Math.max(a.y, b.y) };
                for (const id of this.entitiesInBox(box, false)) this.selection.add(id);
            }));
        });
        this.consCmds.register(add);
        this.selCmds.register(add);
        this.boolCmds.register(add);
        this.autoCmds.register(add);
        add('za', 'Zoom extents', () => { this.zoomExtents(); });
        add('zs', 'Zoom selection', () => { this.zoomSelection(); });
        add('zv', 'Previous view', () => { this.zoomPrevious(); });
        add('zw', 'Zoom window', () => {
            this.startTool(new TwoCornerTool(this, 'zw', 'Zoom window', (a, b) => {
                this.view.push();
                this.view.fit({ minX: Math.min(a.x, b.x), minY: Math.min(a.y, b.y), maxX: Math.max(a.x, b.x), maxY: Math.max(a.y, b.y) }, 0);
            }));
        });
        add('gr', 'Toggle grid', () => { this.gridOn = !this.gridOn; });
        add('gy', 'Toggle layer list', () => { this.togglePanel('layers'); });
        add('gp', 'Toggle property editor', () => { this.togglePanel('props'); });
        add('gm', 'Toggle message line', () => { this.docks.cmdline = !this.docks.cmdline; });
        add('gs', 'Toggle status bar', () => { this.docks.status = !this.docks.status; });
        add('gc', 'Toggle constraints panel', () => { this.togglePanel('constraints'); });
        add('gv', 'Toggle parameters panel', () => { this.togglePanel('params'); });
        add('groupspanel', 'Toggle groups panel', () => { this.togglePanel('groups'); });
        // Preferences dialog (Phase 13): opened on a tab; the UI shows it while prefsTab is set.
        add('prefs', 'Application preferences', () => { this.prefsTab = 'app'; });
        add('drawprefs', 'Drawing preferences', () => { this.prefsTab = 'drawing'; });
        add('shortcuts', 'Keyboard shortcuts', () => { this.prefsTab = 'keys'; });
        add('gg', 'Toggle constraint glyphs', () => {
            this.showGlyphs = !this.showGlyphs;
            this.message('Constraint glyphs ' + (this.showGlyphs ? 'on' : 'off'));
        });
        add('gd', 'Toggle constraint state colors', () => {
            this.stateColors = !this.stateColors;
            this.message('Constraint state colors ' + (this.stateColors ? 'on' : 'off'));
        });
        const auto = (code: string, key: keyof SolveState['auto'], label: string): void => {
            add(code, 'Toggle auto ' + label, () => {
                this.solve.auto[key] = !this.solve.auto[key];
                this.message('Auto ' + label + ' ' + (this.solve.auto[key] ? 'on' : 'off'));
            });
        };
        auto('xac', 'coincident', 'coincident');
        auto('xao', 'on', 'point on object');
        auto('xam', 'mid', 'midpoint');
        auto('xah', 'hv', 'horizontal / vertical');
        add('dz', 'Reset label position', () => { this.resetLabels(); });
        // Modify (QCAD codes, SPEC 6).
        const mod = (code: string, make: () => Tool): void => {
            add(code, make().label, () => { this.modifyTool(make); });
        };
        mod('mv', () => new MoveTool(this));
        mod('ro', () => new RotateTool(this));
        mod('sz', () => new ScaleTool(this));
        add('scaleby', 'Scale by factors...', () => { this.scaleDialog(); });
        mod('mi', () => new MirrorTool(this));
        mod('mr', () => new MoveRotateTool(this));
        mod('r2', () => new RotateTwoTool(this));
        mod('ae', () => new AlignRefTool(this));
        mod('ay', () => new GridArrayTool(this));
        mod('ac', () => new CircularArrayTool(this));
        add('fh', 'Flip horizontal', () => { this.quick(this.xf.flip(true)); });
        add('fv', 'Flip vertical', () => { this.quick(this.xf.flip(false)); });
        add('rot+', 'Rotate 90 degrees counterclockwise', () => { this.rotateQuarter(1); });
        add('rot-', 'Rotate 90 degrees clockwise', () => { this.rotateQuarter(-1); });
        add('group', 'Group', () => { this.xf.group(); });
        add('duplicate', 'Duplicate', () => {
            const ids = [...this.selection].filter((id) => this.drawing.entity(id));
            if (ids.length === 0) this.message('Nothing selected', 'error');
            else this.quick(this.xf.copiesWith(ids, [IDENTITY], 'Duplicate'));
        });
        add('ungroup', 'Ungroup', () => { this.xf.ungroup(); });
        add('closegroup', 'Close / open group', () => { this.xf.toggleClosed(); });
        add('leavegroup', 'Leave group', () => { // One level, like Esc
            if (this.editGroup !== null) this.setEditGroup(this.drawing.parentGroup(this.editGroup));
        });
        for (const m of Object.keys(ALIGN_LABEL) as AlignMode[]) add('align-' + m, ALIGN_LABEL[m], () => { this.align(m); });
        add('dist-h', 'Distribute horizontally', () => { this.distribute(true); });
        add('dist-v', 'Distribute vertically', () => { this.distribute(false); });
        add('alignlast', 'Toggle align to last selected', () => {
            this.alignToLast = !this.alignToLast;
            this.message('Align to ' + (this.alignToLast ? 'the last selected object' : 'the selection box'));
        });
        add('ma', 'Align', () => {
            void ask({ title: 'Align', text: 'Align the selected objects to '
                + (this.alignToLast ? 'the last selected object.' : 'the selection box.'), field: { label: 'Mode',
                value: 'left', options: (Object.keys(ALIGN_LABEL) as AlignMode[]).map((m) => ({ id: m, label: ALIGN_LABEL[m] })) },
            buttons: [{ id: 'ok', label: 'Align' }, { id: 'cancel', label: 'Cancel' }], cancel: 'cancel' }).then((r) => {
                if (r.button === 'ok') this.align(r.value as AlignMode);
            });
        });
        add('ltscale', 'Linetype scale', () => {
            const vals = ['0.1', '0.25', '0.5', '1', '2', '5', '10', '25', '100'];
            const cur = String(this.drawing.settings.ltscale);
            if (!vals.includes(cur)) vals.push(cur);
            void ask({ title: 'Linetype scale', text: 'Dash and gap lengths of all linetypes are multiplied by this'
                + ' (each entity also has its own scale in the property editor). Written to DXF as $LTSCALE.',
                field: { label: 'Scale', value: cur, options: vals.map((v) => ({ id: v, label: v })) },
                buttons: [{ id: 'ok', label: 'OK' }, { id: 'cancel', label: 'Cancel' }], cancel: 'cancel' }).then((r) => {
                if (r.button === 'ok') this.setLtscale(Number(r.value));
                this.changed();
            });
        });
        this.registerPolyCommands(add, tool);
        this.registerCutCommands(add, tool);
        add('kk', 'Enable / disable constraint', () => {
            const ids = [...this.selectedConstraints];
            const allOn = ids.every((id) => !this.drawing.constraint(id)?.disabled);
            this.setConstraintsEnabled(ids, !allOn);
        });
        add('de', 'Edit dimension value', () => {
            const dims = [...this.selectedConstraints].filter((id) => {
                const c = this.drawing.constraint(id);
                return c && isDim(c);
            });
            if (dims.length === 1 && dims[0] !== undefined) this.editDim(dims[0]);
            else this.message('Select one dimension first', 'error');
        });
        add('ya', 'Add layer', () => { this.addLayer(); });
        this.layerCmds.register(add);
        const cur = (): Readonly<Layer> | undefined => this.drawing.layer(this.drawing.settings.currentLayer);
        add('yv', 'Toggle current layer visibility', () => {
            const l = cur();
            if (l) this.updateLayer(l.id, { visible: !l.visible }, 'Layer visibility');
        });
        add('yf', 'Toggle current layer freeze', () => {
            const l = cur();
            if (l) this.updateLayer(l.id, { frozen: !l.frozen }, 'Layer freeze');
        });
        add('yl', 'Toggle current layer lock', () => {
            const l = cur();
            if (l) this.updateLayer(l.id, { locked: !l.locked }, 'Layer lock');
        });
    }

    // ---- cursor readout (SPEC 3.1) ----

    // While a box handle is dragged: the angle, size or skew as it will be.
    private boxReadout(): string[] {
        const xd = this.xdrag, s = this.drawing.settings;
        if (!xd || xd.h === 'center' || !xd.m) return [];
        const m = xd.m, deg = (a: number): string => fmtNum(a * 180 / Math.PI, s.anglePrecision) + '\u00B0';
        const L = (v: number): string => fmtNum(v / unitScale(s.unit), s.precision);
        if (this.boxMode === 'scale') {
            const w = xd.box.maxX - xd.box.minX, h = xd.box.maxY - xd.box.minY;
            return ['W: ' + L(Math.abs(w * m.a)), 'H: ' + L(Math.abs(h * m.d)),
                'Scale: ' + fmtNum(m.a, 3) + (Math.abs(m.a - m.d) > 1e-9 ? ' x ' + fmtNum(m.d, 3) : '')];
        }
        if (!isCorner(xd.h)) return ['Skew: ' + deg(Math.atan(m.c !== 0 ? m.c : m.b))];
        const turn = Math.atan2(m.b, m.a);
        const id = this.selection.size === 1 ? [...this.selection][0] : undefined;
        const e = id !== undefined ? this.drawing.entity(id) : undefined;
        if (e?.type !== 'partRef') return ['Angle: ' + deg(turn)];
        const a = instanceAngle(this.drawing, e) + turn;
        return ['Angle: ' + deg(Math.atan2(Math.sin(a), Math.cos(a))), 'Turned: ' + deg(turn)];
    }

    readoutLines(): string[] {
        if (!this.readoutOn) return [];
        if (this.xdrag) return this.boxReadout();
        const prec = this.drawing.settings.precision;
        if (this.tool) {
            // The value boxes show length / angle etc. themselves (Phase 11): no repeat here.
            const lines = this.drawInputs().length ? [] : this.tool.readout();
            if (this.snapped && this.snapped.type !== 'free') lines.push('Snap: ' + this.snapped.type);
            return lines;
        }
        const id = this.hover ?? (this.selection.size === 1 ? [...this.selection][0] ?? null : null);
        const e = id !== null ? this.drawing.entity(id) : undefined;
        return e ? entityReadout(this.drawing, e, prec, this.cursorWorld ?? undefined) : [];
    }
}

// Names used by an expression (empty when it does not parse).
function safeVars(src: string): Set<string> {
    try {
        return varsOf(src);
    } catch {
        return new Set();
    }
}

// OG: click an entity; the chain of connected lines and arcs through it becomes a polyline.
class SegmentsTool extends Tool {
    readonly id = 'og';
    readonly label = 'Join connected lines';
    constructor(private readonly ed: Editor) {
        super(ed);
    }
    get prompt(): string { return 'Click on a line or arc of the chain'; }
    point(p: Pt): void {
        const id = this.ed.entityAt(p);
        const chain = id !== null ? this.ed.chainFrom(id) : [];
        if (chain.length === 0) {
            this.ed.message('Click on an open line or an arc', 'error');
            return;
        }
        this.ed.joinSelection(chain);
    }
}

// An image is picked at its frame, or anywhere inside it with the lowest priority (so
// geometry drawn over it is picked first).
function imagePickDist(d: Drawing, e: Readonly<ImageEnt>, world: Pt, tol: number): number {
    const edge = distToShape(world, entityShape(d, e));
    if (edge <= tol) return edge;
    const q = imageUv(d, e, world);
    return q && q.x >= 0 && q.x <= 1 && q.y >= 0 && q.y <= 1 ? tol : edge;
}
