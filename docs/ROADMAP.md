# Proper2D roadmap

Rules: one phase at a time, in order. A phase is done when every checkbox is ticked,
each backed by an automated test (see CLAUDE.md). Phases can be split further when
started; record splits in `docs/DECISIONS.md`.

The prototype in `prototype/` already has: PlaneGCS bridge with two-pass diagnosis,
expression evaluator, constraint set (H, V, parallel, perpendicular, tangent incl.
endpoint tangency, equal, midpoint, symmetric, fix, distance, h/v distance,
point-line distance, radius, diameter, angle), drag solving with temporary
constraints, DXF R12 export, DXF import (LINE, CIRCLE, ARC, LWPOLYLINE, POLYLINE).
Port, do not copy blindly: the new model has layers, polylines and transactions.

---

## Phase 0 - Project setup

- [x] Repository layout as in CLAUDE.md; `prototype/` holds the old prototype
- [x] Vite + TypeScript strict; eslint; vitest; Playwright with Chromium
- [x] `npm run check:ascii` script (fails on non-ASCII bytes in src/, tests/, docs/)
- [x] LICENSE (GPL-3.0-or-later), THIRD_PARTY.md, docs/DECISIONS.md created
- [x] PlaneGCS WASM loads in browser build and in vitest (Node)
- [x] Test hook `window.__proper2d` in dev/test builds only
- [x] CI script runs lint, ascii check, unit and e2e tests

## Phase 1 - Core editor

UI shell
- [x] Layout per SPEC 3: menu bar, main toolbar, tool options bar, left dock
      (property editor, layer list), right dock (tool palette), command line, status bar
- [x] Dark theme, black drawing area, adaptive grid, origin marker
- [x] Pan (middle drag, Space+drag), zoom at cursor (wheel), zoom extents, zoom window,
      zoom selection, previous view
Model and editing
- [x] Document model: points, entities (point, line, arc, circle), layers, attributes
      ByLayer/explicit, construction flag
- [x] Transactions with undo/redo (500 steps), unsaved-changes tracking
- [x] Selection: click, Shift add, Ctrl toggle, window and crossing box, Esc, Select all,
      Deselect, Invert
- [x] Delete; copy/cut/paste inside the app (internal clipboard)
Draw tools (QCAD codes)
- [x] Point PO; Line from 2 points LI (chain), Horizontal LH, Vertical LV, from angle LA
- [x] Rectangle RE; Circle center-point CI, center-radius CR, center-diameter CA, 2 points C2,
      3 points C3; Arc center-point-angles AR, 3 points A3
Snaps and input
- [x] Snaps: free SF, grid SG, end SE, middle SM, center SC, on entity ST, intersection SI,
      perpendicular SU, tangential SB, auto SA; snap markers; snap radius setting
- [x] Restrictions: orthogonal EO, horizontal EH, vertical EV; relative zero RZ
- [x] Command line: QCAD two-letter tool codes, coordinates `x,y` `@dx,dy` `r<a` `@r<a`,
      plain distance, history (Up/Down)
- [x] Cursor readout (SPEC 3.1) for line, arc, circle, and while drawing; F8 toggle
- [x] Property editor shows and edits layer, color, linetype, lineweight, and geometry
      fields of line, arc, circle
Layers
- [x] Layer list: add, rename, delete, current layer, color, visible, frozen, locked,
      exportable, construction
Files
- [x] `.p2d` version 1 writer/reader (SPEC 15), canonical output, round-trip test,
      `docs/FILEFORMAT.md` and JSON Schema
- [x] DXF import: LINE, ARC, CIRCLE, POINT, layers and colors; unit prompt
- [x] DXF export R12: LINE, ARC, CIRCLE, layers and colors; verified with ezdxf
- [x] Autosave and recovery (browser storage)

## Phase 2 - Constraints and parameters

- [x] Port solver bridge; partition into subsystems; unconstrained geometry skipped
- [x] Constraint tools (Constrain menu + palette): coincident, point on object, H, V,
      parallel, perpendicular, tangent, equal, midpoint, symmetric, fix, fix entity
- [x] Dimension tools as constraints: distance, horizontal, vertical, point-line,
      line-line, radius, diameter, angle; driving / reference toggle
- [x] Dimension labels: draggable, double-click to edit, expression input
- [x] Parameters panel; command line `name = expr`; rename updates references
- [x] Constraints panel: list, select, edit values, delete, conflict/redundant highlight
- [x] Rejection of conflicting / non-converging / redundant changes with message and flash
- [x] Drag with temporary constraints (points, lines, circle/arc edges)
- [x] Per-entity DOF coloring; DOF in status bar (selection subsystem and total)
- [x] Auto-constraints while drawing (coincident, on object, H/V within 3 deg, midpoint),
      each toggleable
- [x] Parameters usable in tool options, coordinate input and property editor
- [x] `.p2d` stores constraints, parameters and label positions (format still v1 if done
      before first release, else migration)
- [x] Performance: 500-constraint subsystem committed solve < 100 ms, two passes (test;
      budget relaxed from 50 ms by owner decision 2026-12-12)

## Phase 3 - Desktop shell (Tauri 2)

- [ ] Tauri app for Windows 11 (MSI/NSIS) and Linux (AppImage, .deb, .rpm)
      (Windows MSI and NSIS build and pass `npm run test:desktop`; Linux packages are
      built by the `desktop` GitHub workflow, not run yet)
- [x] Platform adapter: native open/save dialogs, save in place, recent files
      (the native dialogs themselves are on the manual list)
- [ ] File association for `.p2d`; open file passed on the command line
      (command line tested; the association is registered by the installers and is on
      the manual list)
- [x] Full shortcut control (Ctrl+N/W/T etc.)
- [x] Autosave/recovery in the app data folder
- [x] Browser build still passes all e2e tests
- [x] Manual test checklist for Windows and Linux in `docs/TESTING-desktop.md`

## Phase 4 - Transform and groups (LightBurn style)

- [x] Selection box with 8 scale handles and move; second click toggles rotate/skew
      handles; movable rotation center; Shift/Ctrl modifiers (SPEC 6)
- [x] Transform bar: X, Y, W, H, lock aspect, angle, 3x3 anchor, rotate +-90,
      mirror H/V; expressions accepted
- [x] Arrow-key nudge (step setting, Shift = 10x)
- [x] Group Ctrl+G / ungroup Ctrl+Shift+G, nested groups, edit inside group (double-click)
- [x] Align (6 modes) and distribute (H/V); grid array and circular array
- [x] QCAD modify tools: Move/Copy MV (with copy count), Rotate RO, Scale SZ, Mirror MI,
      Flip horizontal FH, Flip vertical FV, Move and rotate MR, Rotate two R2,
      Align reference points AE, Align MA; quick modify (arrow nudge, F5/F6 rotate)
- [x] Constraint policy under transforms (SPEC 6) with dialogs; tests for each rule
- [x] Selection reference point snap SK (box corners, side middles, center)

## Phase 5 - Polylines and shapes

- [x] Polyline entity (line, arc segments; cubic segment type reserved for Phase 7)
- [x] Draw polyline PY (QCAD PL; see DECISIONS 2026-12-12): segment modes line / tangent arc /
      arc by radius / arc 3 points; close; undo last segment
- [x] Shapes: Rectangle with size RS, Rectangle 3 points R3, rounded corners option,
      Polygon center-corner PG1, 2 points of side PG2, center-side PG3, side-side PG4,
      Star PT; optional auto-constraints (regular polygon stays regular)
- [x] Join / weld = polyline from selection OC (constraints mapped, gaps reported);
      polyline from segments OG
- [x] Explode XP (polyline to segments, constraints mapped back)
- [x] Polyline editing: insert node OA, append node OP, delete node OD, remove nodes
      between OB, trim segments OT, relocate start point OR, change segment type OX,
      arc to line segments, simplify OS, logically close OE / open OJ, reverse RV
- [x] Constraints on polyline vertices and segments
- [x] Cursor readout and property editor for polyline segments (segment + total length,
      area when closed)
- [x] DXF import/export of LWPOLYLINE and 2D POLYLINE with bulges (export: 2D POLYLINE in R12;
      LWPOLYLINE export with the R2000 writer, Phase 9; DECISIONS 2026-12-12)

## Phase 6 - Modify tools and construction draw tools

- [x] Trim RM, Trim both TM, Lengthen/shorten LE, Auto trim AX
- [x] Offset with distance OF, Offset through point OH (lines, arcs, circles, polylines)
- [x] Round (fillet) RN and Chamfer CH, with constraints added (tangent + radius for RN)
- [x] Divide DI, Split entities MS, Break out segment D2, Break out manual B2,
      Break out gap D3, Stretch SS, Clip to rectangle CLR
- [x] Constraint remapping rules for every topology-changing tool (documented in
      DECISIONS.md, tested)
- [x] Line variants: angle bisector LB, parallel with distance LP, parallel through point LG,
      tangent point-circle LT1, tangent two circles LT2, orthogonal/tangent LN,
      relative angle LR, orthogonal LO
- [x] Arc variants: 2 points and radius AD, 2 points and angle A2, 2 points and length AL,
      2 points and height AH, concentric with distance AO (AC is the circular array), concentric through point AG,
      tangentially connected AN, tangent-point-radius AT
- [x] Circle variants: 2 points and radius CD, concentric CC/CG, tangent and 2 points CT1,
      tangent-point-radius CTP, 2 tangents and point CT2, 2 tangents and radius CTR,
      3 tangents CT3
- [x] Remaining snaps: reference SR, middle manual SN, distance SD, distance manual SH,
      intersection manual SY, coordinate SX, polar SO, X/Y from points PX (PY stays the polyline), lock SQ;
      restriction angle/length EL, lock relative zero RL
- [x] Owner feedback 2026-12-13: snapping while dragging (Ctrl = no snap, Alt = around
      center on box handles); rotating a constrained shape keeps its constraints;
      "Measure only" checkbox in the value box; smart dimension D; linetype scale
      (drawing and entity), dashes never solid
- [x] Draw order: bring to front MF, send to back MB; detect duplicates MD, detect
      zero-length MZ; property painter PI

## Phase 7 - Curves and text

- [x] Ellipse: center-point-ratio EP, ellipse arc EA, with radii EI, with diameters ED
- [x] Stretching circles / arcs makes ellipses; a modifier keeps them circles (DECISIONS 2026-12-12)
- [x] Spline: control points SP, fit points SL, insert/append/remove fit point NI/NA/NR,
      simplify NP
- [x] Bezier pen tool (click = corner node, drag = smooth node with handles; edit nodes
      and handles) producing polyline cubic segments; smooth-joint (G1) constraint
- [x] Constraints: point on ellipse/spline, tangent with ellipse, smooth joint
- [x] Text TE: outline fonts via opentype.js (bundled Liberation Sans/Serif/Mono and
      DejaVu Sans, user TTF/OTF files), height, angle, spacing, alignment, multi-line;
      edit text MT
- [x] Single-line fonts (SPEC 4.2): bundled Hershey .jhf set, SVG fonts, OpenType-SVG
      single-line fonts (Relief SingleLine); open strokes, no closing segments
- [x] Convert text to curves (closed polylines for outline fonts, open polylines for
      single-line fonts; XP, DECISIONS 2026-12-13); text along entity TG (later: not done
      in Phase 7)
- [x] Missing-font fallback and warning; font references stored in the drawing
- [x] Desktop: system font list; browser: Local Font Access API where available
- [x] DXF import/export of ELLIPSE, SPLINE, TEXT/MTEXT (option: export text as curves); the R12
      export skips and reports ellipses, splines and Bezier polylines until the R2000 writer
      (Phase 9; owner decision 2026-12-13)

## Phase 8 - Parts and library

- [x] Part definitions in the drawing (SPEC 11.1): geometry, constraints, parameters,
      base point, exposed parameters with defaults, metadata, generated thumbnail
- [x] Create part from selection (base point pick, name, category; keep as instance or not)
- [x] Part instances `partRef` (SPEC 11.2): rigid transform, uniform scale, mirror,
      parameter overrides; solve cache per distinct override set
- [x] Constraints on instance base and direction points; snaps on instance geometry
- [x] Edit part in place (double-click) and from the library panel; all instances update
- [x] Explode instance; nested parts; cycle detection; layer "0" inheritance
- [x] Library folders (SPEC 11.3): desktop folders, browser folder (File System Access)
      or browser storage with zip import/export
- [x] Library panel: category tree, search, thumbnails, preview with exposed parameters,
      drag-and-drop / double-click insert
- [x] Source path + hash tracking; "library version newer" flag; update from library
- [x] Part management: rename, duplicate, delete (explode or delete instances), purge
      unused, export to library, import part file
- [x] `.p2d` stores parts and instances; round-trip tests incl. nested parts
- [x] Performance: 500 instances of a 50-entity part pan/zoom at >= 30 fps

## Phase 9 - Import and export complete

- [x] DXF import: all entities in SPEC 13, HATCH boundaries optional,
      true color, linetypes, lineweights; unsupported counted and reported
- [ ] DXF export R2000 (default) and R12 (option) per SPEC 14; ezdxf validation; LightBurn
      import checked manually (checklist)
      (R2000 / R12 and ezdxf validation done and tested; the LightBurn check in
      docs/TESTING-lightburn.md is still to be run by the owner)
- [x] DWG import via libredwg-web in a Web Worker; fixtures from several DWG versions
- [x] SVG import (SPEC 13) and SVG export 1:1 mm
- [x] PDF export (vector, 1:1 or fit, page setup); PNG export (DPI, background, selection)
- [x] Clipboard: copy/paste Proper2D entities between windows as `.p2d` text; paste SVG text
- [x] Import options: into current drawing or new drawing; layer name conflicts handled
- [x] DXF/DWG blocks imported as drawing parts, INSERTs as part instances (nested;
      non-uniform scale exploded); option explode all; DXF export of instances as
      exploded geometry (default) or BLOCK/INSERT
- [x] Optional, last: PDF import of vector paths (pdf.js), one page, text/images skipped
      and reported

## Phase 10 - Bitmaps

- [x] Image entity: insert IM from file, paste from clipboard (Ctrl+V), embedded in `.p2d`
      (base64) or linked
- [x] Image properties: position, scale, rotation, opacity, lock, brightness/contrast/invert
- [x] Scale by two points (with optional align to horizontal)
- [x] Manual tracing workflow (locked image layer, opacity, no snapping to image)
- [x] Auto trace (Potrace, own TypeScript port, in a Web Worker): threshold, invert, speckle size,
      smoothing, optimization, fit arcs option, live preview, output group of closed
      polylines on chosen layer
- [x] Performance: 2000x2000 px trace < 3 s, UI responsive
- [x] PNG/PDF export can include images (option)

## Phase 11 - Usability (owner feedback 2026-12-13)

Owner notes from drawing a laser-cut layout (`valas.dxf`); DECISIONS 2026-12-13.
Tests: `tests/unit/usability11.test.ts`, `tests/e2e/phase11.spec.ts`.

- [x] Zooming during a selection rectangle keeps its start point on the same drawing
      point
- [x] "Measure only" in the dimension value box applies at once (no Enter needed)
- [x] A click (no drag) inside the selection box, also on empty space, switches the
      handles between scale and rotate/skew
- [x] Tool buttons in the left pane remember the last used tool of their kind (line
      button: Line from 2 points by default)
- [x] DXF import always shows the unit, preset to the file's `$INSUNITS`, with the
      resulting size, so a wrong header (QCAD wrote cm) is easy to correct
- [x] Scale dialog: one factor or separate X and Y factors, base point (selection
      anchor or a picked point), copy option
- [x] Cursors per handle mode (move, scale, skew, rotate, rotation center) and round
      arc-arrow handles in rotate mode
- [x] Groups list in the right pane: all groups (nested), click selects, double-click
      edits inside, rename, ungroup
- [x] On-canvas value boxes while drawing (FreeCAD style): length and angle for lines
      and polyline segments (angle from the X axis, toggle to relative to the previous
      segment), radius / diameter for circles and arcs (with start / end angle), width
      and height for rectangles, radius / side length and angle for polygons and
      triangles; numbers typed on the canvas go to the first box, Tab moves between
      boxes, Enter places, Esc clears them

## Phase 12 - Boolean operations and analysis

- [x] Area constraint for closed shapes and circles (owner idea 2026-12-12)
- [x] Boolean union / subtract / intersect / exclude of closed contours OW (arcs preserved
      where possible, otherwise approximated within tolerance); constraints dropped with
      report
- [x] Auto-constrain command for imported geometry (SPEC 7.3) with preview
- [x] Info tools: position IO, relative position IV, polar IL/IT, distance point-point IP,
      entity-point IE, entity-entity IN, angle IA, total length of selection IS,
      polygonal area IR, arc/circle area IC, polyline area II
- [x] Select tools: polygon TP, contour TC, intersected TX, layer TL, by color, store/use
- [x] Layer: sublayers YU / set parent YX, show only active YO, show all YS, hide all YH,
      freeze/thaw all, lock/unlock all, duplicate YY, purge YP, create from selection YT,
      move selection to current YJ, activate layer of entity YB, select/deselect layer
      entities YC/YD, layer states YM

## Phase 13 - Polish

- [x] Preferences dialog (SPEC 18) and shortcut editor (Application, Drawing and
      Shortcuts tabs; display unit mm / inch and angle precision in the drawing, .p2d v5;
      tests: `prefs13`, `units13`, e2e `phase13`)
- [x] Performance budgets (SPEC 17) as automated tests on a reference drawing
      (`npm run test:perf`: `tests/perf` and the e2e tests tagged `@perf`; spatial index
      and view culling)
- [x] Unsaved-changes prompts everywhere; recovery tested (`unsaved13`)
- [x] User guide `docs/USER-GUIDE.md` (`guide13` checks it against the menus and keys)
- [ ] Optional: parameter sets/variants, CSV parameter import (not built: not chosen by
      the owner, DECISIONS 2026-12-14)
- [x] Closed groups: a group hides its inner constraints and acts as one rigid object that
      can be moved, transformed and constrained to other groups (owner idea 2026-12-13;
      builds on Parts, Phase 8; tests: `closed13`, e2e `phase13`)

## Phase 14 - Key tree and updates (owner ideas 2026-12-14)

Grouping: `docs/KEYTREE.md` (approved by the owner 2026-12-14).

- [x] Key tree: on the canvas a letter opens a key panel with the groups of that
      category and their letters; each letter goes one level down until a command
      starts (for example M T R = rotate). Backspace goes up, Esc closes, entries can be
      clicked. Every menu command is reachable. Two-letter codes still work in the
      command line
- [x] Tool palette and toolbar use the same groups and show the same letters
- [x] Option dialogs with a picture of the values and a live preview of the selection
      while values change (OK applies, Esc cancels): move / copy, rotate, scale, mirror,
      offset, grid array, circular array; copies: delete original, keep original or
      multiple copies
- [x] Help > Check for updates (desktop app): finds the latest GitHub release, shows its
      version and notes, downloads and installs it after the user agrees; release builds
      are signed and the app checks the signature. The web version says it is always the
      latest

## Phase 15 - Owner test notes on 0.1.0 (2026-12-14, built 2026-12-15)

The owner's choices are in DECISIONS.md (Phase 15). Tests: `ui15`, `draw15`, `trim15`,
`corner15`, `offset15`, e2e `phase15`.
Aim (owner 2026-12-15): the user interface is logical - one meaning per key, modifier
and gesture everywhere, in the browser and the desktop app alike.

### Modifiers, keys and zoom

- [x] Ctrl = snapping off, everywhere: while drawing (now ignored by the drawing tools),
      dragging nodes, moving, scaling or rotating with the selection box. Ctrl+click no
      longer toggles the selection (Shift does the same job; owner 2026-12-15)
- [x] Ctrl+drag on empty space no longer has its own meaning (now a box selection that
      replaces the selection, unlike Ctrl+click)
- [x] Shift: add to the selection on clicks, double-clicks and box selection; constrain
      while dragging or drawing (keep proportions, 15 degree steps, horizontal /
      vertical). Now Shift does nothing while drawing
- [x] Alt: about the center, or distort (parts: see below); replace the Shift+Alt "keep
      circles round" combination with something discoverable
- [x] Zoom keys in both versions: Ctrl+plus, Ctrl+minus, Ctrl+0 zoom the drawing (in, out,
      extents). Now the desktop app blocks them and the browser zooms the whole page
- [x] Middle-button double-click = zoom extents (middle drag already pans)
- [x] Wheel: decide Shift+wheel and touchpad sideways scrolling (now both zoom / are ignored)
- [x] F5 / F6: the same key must not rotate with a selection and reload the page without
      one (browser); pick keys that work the same in both versions
- [x] Ctrl+W / Ctrl+N (close, new) cannot work in a browser tab (the browser keeps them):
      give the web version keys that work, or say so in the shortcut list
- [x] Esc in the tool options dialog steps back like Esc on the canvas (now it leaves
      the whole tool at once)
- [x] Edit > Keyboard shortcuts: fixed-key list up to date (Space no longer does pending
      keys; Backspace goes up in the key tree)
- [x] Arrow keys keep moving the selection (Shift: 10 times), but the separate "nudge
      step" setting goes: the step follows the grid (owner sees no reason for its own
      setting)
- [x] Interface scale in Preferences: text, buttons and icons larger or smaller (the
      owner finds the 12 px interface text too small)

### Selection box

- [x] Bug: in rotate mode, moving the selection box leaves the rotation center behind;
      the center moves with the box
- [x] Selection box of an inserted part: a plain drag scales evenly; with Alt held the
      handles change the proportions (non-uniform scale / skew). Now the part only
      scales evenly although skew handles are shown. Needs a .p2d format change if an
      instance stores only one scale (version bump and migration)
- [x] Rotating a part (or any selection) with the box: the angle in the value box next
      to the cursor follows the rotation live

### Click, double-click and editing

- [x] One rule for all objects: a click selects (not editable), a second click switches
      the box to rotate mode, a double-click edits: polylines, curves and shapes show
      their vertices to drag; lines, arcs and circles select the connected chain and show
      its vertices to drag; a part opens part editing; text opens the text dialog
- [x] Text dialog: text, font, height and alignment, live preview, OK / Cancel
- [x] Editing inside a closed group or a part is obvious: a different background (for
      example very dark blue instead of black) and a clear way out
- [x] Editing a part: an "Exit part editing" button in the Library pane
- [x] Deleting a part from the library is obvious (the owner could not find how)

### Transform tools

- [x] Rotate two: angles in an options dialog with a picture showing the two centers
      and both rotations, live preview (now both angles are typed in the command line
      and it is not obvious what the tool does)
- [x] Align reference points: while picking the points, dashed lines show which source
      point goes to which target point

### Right-click menu and key panel

- [x] Right-click menu like Altium: submenus (Draw > Arc > Center) with the key tree
      letter underlined in each entry, so the menu teaches the letters; a letter picks
      the entry
- [x] The key panel opens next to the cursor (now in the lower left corner), and each
      level opens next to the cursor in the same way

### Drawing feedback

- [x] Line by values: a length and angle typed in the value boxes add their
      constraints (distance, angle) also when the value is confirmed with Enter; now
      they are added only when the box is left with Tab
- [x] Line and polyline drawing shows the length and the angle next to the segment (as
      Alibre); when the angle is measured from the X axis, an arc from the X axis shows
      it

### Trim, extend, intersect (as Alibre)

- [x] Three tools are enough: trim, extend and intersect. Trim both, lengthen / shorten,
      auto trim (fence), split at intersections and break out are hidden from the menus,
      palette and key tree (code kept) until the owner decides whether they are needed
- [x] Trim: the piece of the entity under the cursor between its crossings is
      highlighted; a click deletes that piece
- [x] Extend: the entity under the cursor shows, dashed, where it would extend to the next
      entity; the end nearer the cursor extends (it switches when the cursor passes the
      midpoint). Lines, arcs and circles; curves (polylines, splines) too if not too hard
      (built: lines, arcs, open polylines; not splines and elliptic arcs)
- [x] Intersect: pick two entities; both are extended (or trimmed) to their
      intersection

### Fillet and chamfer

- [x] Chamfer keeps its distances as constraints (dimensions) that can be adjusted later,
      as the fillet radius is now (owner is not sure how usable it is: try it)
- [x] Variable fillet: two values (as the chamfer's two distances), e.g. a fillet whose
      ends sit at different distances from the corner (elliptical / conic blend): an
      elliptic arc tangent to both lines; equal distances give the normal round (owner)

### Offset (as Alibre)

- [x] Offset dialog: list of the picked entities, distance, "Other side", gap type (how
      corners where offset pieces meet are joined, e.g. round); the result shows as a
      ghost until OK
- [x] "Pick distance from the drawing" in the dialog: pick a point, its distance becomes
      the offset (instead of a separate through-point tool)
- [x] Offset through point is dropped for now (owner 2026-12-15)

### Library and files

- [x] File menu lists the last four files directly (now only File > Recent files...
      opens a dialog)

## Phase 16 - Owner test notes on 0.2.0 (2026-12-15, built 2026-12-16)

The owner's answers are in DECISIONS.md (Phase 16).
"Now" notes tell what the code does today (checked 2026-12-15).

### Parameters and value boxes

- [x] `L1=10` typed in a value box creates the parameter and uses it for that value: the
      line gets the length L1 (a dimension with the expression L1). Now the parameter is
      created but the box is cleared and the line does not get it
- [x] A value box can only add a parameter: when the typed name is already in use
      (`L1=30` with an L1 in the drawing) the text turns red, and Enter writes the reason
      on the message line and changes nothing. Values are changed in the Parameters panel
- [x] Suggestions while typing an expression, as code editors do: `s` offers the
      drawing's parameters (sideLeft) and the functions and constants (sqrt, sin, pi).
      The same list in every field that takes an expression: value boxes, dialogs,
      dimensions, constraints and parameters
- [x] Polygon and star: the number of corners also in the box next to the cursor. Now it
      is only in the options bar at the top
- [x] Bug (seen in the owner's polygon picture): the value boxes cover the snap label
      ("Snap: ...") next to the cursor

### Text input bar

- [x] Remove the text input bar at the bottom: it takes the keyboard focus and the owner
      sees no use for it. Now a key on the canvas that starts no key tree group (a digit
      or a sign, for example) moves the focus there, and the next letters go there too
- [x] A message line stays: messages, errors, results of the info tools (total length,
      area, ...) and the instruction of the current step ("Specify next point"). Nothing
      is typed there and given commands are not listed; a click opens the older messages
- [x] Everything else that is only in the bar now moves next to the cursor or to a dialog:
      - [x] typed coordinates (10,20 and @5<30), also for the first point, which has no
            value boxes: for example X and Y boxes that open when a digit is typed
      - [x] values for tools without boxes or a dialog, and the text of the Text tool
      - [x] the automated UI tests start tools with typed codes: they need another way in

### Line and polyline

- [x] One drawing tool: polyline. A single line is a polyline with one segment, saved as
      such. Lines of older drawings and imported files stay lines and keep working
- [x] Hidden from the menus, palette and key tree: horizontal, vertical, angle and
      relative angle lines
- [x] Also hidden (code kept): parallel (offset does it), tangent and orthogonal lines
      (constraints do it)
- [x] The bisector stays, for quick construction lines, and gets a constraint that keeps
      it in the middle of the angle. Now it gets none, and no present constraint type
      says this: probably a new type (.p2d version bump and migration)
- [x] Every tool and constraint for lines works the same on a polyline segment, with a
      test for each. Picking already sees a segment as a line; to go through: the cut
      tools, and commands that work on a selection (a selected polyline is not a line)

### Options next to the cursor

- [x] Nothing is set in the options bar at the top any more: the options of every tool
      (for example the radius of "Circle from 2 points and radius") are in the boxes next
      to the cursor, or in a dialog of their own as for text. The X, Y, W, H, Angle bar of
      the selection stays for now (owner has no opinion yet)

### Fonts

- [x] Installed system fonts are in the font list itself, no loading one by one first. Now
      Draw > Text > Load system font loads one font at a time, and the desktop app lists
      file names (arial.ttf), not font names
- [x] Each name in the font list is written in its own font, so the owner sees how it looks

### Images and locking

- [x] Double-click an image, locked or not: it is selected and a dialog opens with its
      properties: transparency and a Locked switch. Now a double-click does
      nothing for an image; Opacity % is only in the Properties panel, and a locked image
      cannot be selected to get there
- [x] Any object can be locked and unlocked, and a small lock symbol marks a locked one.
      Now only Image > Set up manual tracing locks (it fades the image to 50 % and locks
      it), and Unlock images leaves it faded. The file format already has the lock for
      every object
- [x] A double-click on any other locked object unlocks it at once. With objects on top of each other a
      double-click always edits the one that is not locked

### Moving connected objects

- [x] Moving an object never changes its shape: circles, arcs and ellipses keep their size
      (ellipses also both radii and the angle), for the moved object and for the ones
      connected to it. A line between them follows by turning and changing its length.
      Now the solver may change sizes to keep the constraints. Tried 2026-12-15 with the
      owner's drawing (a line tangent to two circles or ellipses, one of them moved by
      about 13 units): circles went from r 11.03 to 8.39 and from 20.03 to 19.60; with
      ellipses the other one shrank from 20.0 x 15.0 to 19.5 x 14.7. The arrow keys do the
      same (r 11.03 to 9.01, ellipse b 9.0 to 9.9), and dragging both ellipses and the
      line together changes them a little (20.005 to 20.020). With radius dimensions on
      both circles the same drag keeps both sizes, so the solver can do this
- [x] A moved line keeps its length and direction too (it is only moved). Now it does not:
      in the owner's file (tests/fixtures/phase16/move-line.p2d, tried 2026-12-15; line 59
      starts on line 58 and is equal to the vertical line 60) a drag of line 59 by 60 to
      the right makes it 458.85 long instead of 427.70, turns it by 1.2 deg and stretches
      line 60 as well. With its length and angle held the same drags work: the line slides
      along line 58 and line 60 stays as it is
- [x] The same for every way of moving: drag, arrow keys, the Move tool and the X, Y boxes
- [x] When the move is not possible without changing a size, the object stops at the last
      possible place and the message line tells why

### Tab expands the selection

- [x] With objects selected and the focus not in a field, each Tab expands the selection
      one step: (1) everything connected to it, (2) what crosses the selected objects,
      (3) everything connected to those, (4) what crosses those, and so on. When a Tab
      finds nothing new, it returns to the original selection. A step of one kind that
      adds nothing is skipped when the other kind still adds something. The message line
      tells the step and the number of objects. Now Tab on the canvas moves the focus to
      the first button or panel of the window
- [x] Connected: ends that meet, an end that lies on another object (the tangent line of
      the owner's circles). All object types. Now Select connected (TC) and the double-click
      know only lines, arcs and points: in the owner's circle drawing it finds nothing,
      and polylines are never included
- [x] Double-click on any curve or line selects everything connected to it and shows the
      vertices of all, as the first Tab does for the selection: connected pieces work like
      one polyline. Now it fails in the owner's file (tests/fixtures/phase16/connected.p2d,
      tried 2026-12-15): a polyline that was cut into 8 pieces (they share their end
      points) gives only the piece under the cursor, and an ellipse gives only itself.
      Expected there: all 8 pieces; both ellipses and the line between them. Nothing
      crosses in that file: the crossing steps need a test drawing of their own
- [x] Nothing selected and no focus: Tab does nothing. In a field of a panel, the value
      boxes or a dialog Tab moves to the next field, as now. A click on the canvas already
      takes the focus out of a panel

### Tools pane

- [x] The symbol of a category never changes: Line always shows the plain line. A click on it
      starts the basic tool of the category. Now the symbol and the click take the tool
      that was used last
- [x] A category with several groups (Modify: Transform, Align, Copy, Cut, ...) shows one
      symbol per group; a click on a group shows only its tools. Same groups as the key tree
- [x] No scroll bars in the pane, horizontal never: the pane is wider, and the groups keep it
      short enough. Now the pane is just as wide as four symbols, so the vertical bar of
      Modify (927 px of content in a 619 px pane at 1400 x 900) takes the room of the symbols
      and a horizontal bar appears. Test: every category and group, at every interface size
      and at a small window

- [x] The key letters on the symbols are easy to read: another color, a dark background of
      their own and larger. Now they are 9 px yellow (at 100 %) and drawn over the white lines
      of the symbol. Choose from screenshots with the owner

### Axes and origin

- [x] The X and Y axes are infinite construction lines and the origin is a point: dimensions
      and constraints can use them, and the origin can be snapped to. They are not objects:
      not exported, not deleted, not in Select all. Now they are only two 20 px marks, and a
      dimension needs a real object. Constraints refer to objects by number, so the file
      needs reserved ones (.p2d version bump, together with the bisector constraint)
- [x] On / off in the application preferences (new drawings) and the drawing preferences

### Dimensions and constraints

- [x] Smart dimension stays on after a value is entered with Enter: the next dimension can be
      picked at once, Esc ends it. The same for every dimension tool. Now they end after
      one, while the constraint tools go on
- [x] Line-to-line and point-to-line distance: a thin dashed line goes from the dimension
      arrow to the object it measures, when the arrow is not on the object. Now the arrow of
      the owner's 150 mm dimension ends in the air beside the lower line
- [x] The line of these two dimensions can be dragged along the object, as the other distance
      dimensions can be placed. Now it always sits at the start of the second line
- [x] Angle between two lines: an arc with arrows from one line to the other, through the
      label, and dashed lines where a line does not reach the arc. Now there is only a dot
      at the corner and a dotted line to the value (the angle from the X axis has its arc)
- [x] Symmetric: pick the symmetry axis first (a line, or the X or Y axis), then the object
      that stays, then the object that becomes its mirror image. Both of the same type:
      points, lines, arcs, circles, ellipses, polylines (same number of segments), splines.
      The second one takes the size and shape of the first. Now only two points and then a
      line or a center point can be picked. The center point goes from the tool; old files
      with it keep working
- [x] Symmetric objects stay mirrored afterwards: either one can be moved or changed, and the
      other one follows
- [x] One command, Tangent, for both: two curves that share an end point get the smooth joint
      (also splines), all others the tangent constraint. One mark on the drawing (now T and
      G1). Smooth joint goes from the menus, palette and key tree; its constraint type stays
      in the code and the file, so older drawings keep working

### Status bar

- [x] The status bar names what is selected: "Line 59", "3 lines, 1 circle", and for a
      constraint its type and objects: "Parallel: line 59, line 60". Now it shows only the
      number of objects, and "No selection" when only a constraint is selected

### Measure

- [x] One tool, Measure, in place of the 12 Info tools. It picks as Smart dimension does: one
      object (length; circle and arc also radius and area; closed outline also area), two
      points, a point and an object, or two objects (distance; two lines that are not
      parallel: angle). The result is shown at the cursor and on the message line, and
      nothing is added to the drawing. It stays on until Esc
- [x] The Info tools go from the menus, palette and key tree (code kept). Positions are in the
      status bar, the length of the whole selection too: it must count every type of curve
      (now only lines, arcs and circles). The area of freely clicked points has no
      replacement

### Area

- [x] Area of a circle and an ellipse in the Properties panel and in the text at the cursor.
      Now only with Info > Circle / arc area (circle) or an Area dimension
- [x] Area of an outline made of connected pieces that closes, when all of it is selected.
      Now only one closed polyline has an area (tried: 600 for a 40 x 30 triangle, right);
      for an open one Properties shows "-". The outline in the owner's test.p2d is open:
      its ends are at (-32, 114) and (-102, 110)

### Layers

- [x] A row shows only: color, name, a mark on the current layer, show / hide, lock / unlock.
      A click on the row makes the layer current
- [x] Double-click on a layer: a dialog with name, parent layer, color, line weight, line
      type, exportable, snappable, frozen and construction. Now a double-click renames, and
      the rest is in the row. Snappable is new (the layer is seen but not snapped to)
- [x] Delete layer is a button beside Add layer and deletes the selected layer; the question
      about its objects stays. Now every row has its own x

### Copy and paste

- [x] Copy and Cut: a yellow crosshair at the cursor while the reference point is asked for,
      from the first moment. Now the cursor is the same thin crosshair as with no tool, so
      nothing tells that a point is wanted. The same cursor in every tool that asks for a
      reference point

### Object numbers

- [x] Every object shows its number: Properties ("Line 59"), the text at the cursor, the
      Constraints panel and messages. Typing the number selects the object and zooms to it.
      Now every object, point, layer and constraint already has a number that is unique in
      the file and saved in it, and pasted objects get new ones; it is only not shown
- [x] A number is never used again in the same file. Now the highest number can be given again
      when its object was deleted and the file opened again: the file must save the next
      number (with the same .p2d version bump)

### Tracing with the polyline

- [x] Drawing that starts at the open end of a polyline continues that polyline (one
      object). Now it makes a new one that is joined to it

- [x] Round line ends and corners on the canvas. Now they are cut straight there, but round
      in the PNG and SVG exports
- [x] A segment drawn while tracing was not connected to the previous one (owner's picture:
      two polylines with a gap of about 19 px). Tried 2026-12-15: ends that are snapped
      together stay together, also with a horizontal constraint and when dragged. A click
      more than the snap radius (10 px) from the end goes to the grid and leaves a gap
      without a sign, and a thick line hides where its end point is. This is the likely
      cause, not certain. To do: the open end near the cursor is clearly marked and
      snapped to before the grid, also when the line is drawn thick

### Menus, shortcut letters, slot, parts (owner 2026-12-16)

- [x] The right-click menu looks as the key panel does (the owner likes it): the letters in
      front in yellow, dark blue panel, title row. A letter runs its item
- [x] A click or press anywhere else closes the right-click menu and the key panel
- [x] The category symbols of the tools pane show their shortcut letters too (now only the
      tools below them do)
- [x] Slot tool, as in Alibre: straight slot, circular slot (center, start, end) and
      circular slot (three points). The result is fully constrained as a slot: tangent
      joints and equal ends, so only its size and place are free
- [x] Bug: a part made from a selection with a fixed line does not move as one, the fixed
      line stays behind. Constraints among the selected objects go into the part and move
      with it. Constraints to anything outside the selection (also to the origin and the
      axes) are dropped, and the message tells how many. Done 2026-12-16: with a part the
      fault could not be made to happen (tests/unit/partfix16.test.ts); a *closed group* with
      a fixed line does leave the line behind, see Phase 18

## Phase 17 - Several files in tabs, printing (owner 2026-12-15 and 2026-12-20, built 2026-12-20)

### Files in tabs
Built 2026-12-20 (tests: tests/unit/tabs17.test.ts, tests/e2e/tabs.spec.ts).
- [x] Several .p2d files open in one window, each in its own tab with its own undo, view,
      selection, autosave and unsaved mark
- [x] Copy and paste between tabs, with constraints, parameters and layers as now between two
      windows
- [x] Open and New make a new tab; closing a tab or the program asks about unsaved changes

### Printing (owner 2026-12-20, interface as in QCAD, sheets as in BigPrint)
Built 2026-12-20 (tests: tests/unit/print17.test.ts, tests/e2e/print.spec.ts). The print dialog of
the desktop app's webview is not run by a test (the browser test stubs window.print).
- [x] File > Print preview: the canvas shows the paper and the drawing on it as it will be
      printed. A bar above the canvas: Print, paper size, orientation, scale (a list and a typed
      value), fit to page, center, color mode (color, grayscale, black), margin, overlap and
      alignment marks. Dragging moves the drawing on the paper; Esc closes the preview
- [x] Print opens the system's print dialog. The pages are vectors at true size: at 1:1 a line
      of 100 mm is 100 mm on paper when the printer prints at 100 %
- [x] A drawing bigger than the paper is printed on several sheets (as BigPrint does): the sheets
      overlap, and the overlap carries alignment crosses at the same places on both sheets, a
      cut line and the names of the neighbour sheets (A1, A2 ...), so the sheets can be taped
      together. The preview shows the sheets with their names
- [x] Line weights are true mm on paper, white is printed black (as in the PDF export);
      dimensions can be printed

## Phase 18 - Parts and groups (owner 2026-12-16, to be planned with the owner)

- [ ] Parts live outside the drawing: creating a part always needs a library file that holds
      it. Now a part is kept inside the drawing and the library is optional
- [ ] Groups live only inside the drawing, and can be used as parts are: similar behaviour
      and options
- A closed group with a fixed line inside does not move as one: the fixed line stays (earlier
  decision, `innerGroupOf` in src/core/closedGroups.ts). If groups are to work as parts do, the
  line should move with the group
- Open questions for the owner: what a drawing shows when the library file is missing or
  changed (a copy in the drawing, or a warning); what happens to parts inside older
  drawings; whether copies of a group follow each other when one is edited; and if groups
  get exposed parameters as parts have

## Phase 19 - Owner test notes on 0.3.0 (2026-12-17, built the same day)

Collected from the owner's message and screenshots. The answers are in DECISIONS.md (Phase 19).
"Now" notes tell what 0.3.0 did.

### Smart dimension as in Alibre
- [x] One line picked: the dimension follows the cursor and a click on an empty place puts it
      there. Near the line it is the length; above the highest or below the lowest point the
      horizontal distance; right of the rightmost or left of the leftmost point the vertical
      distance. Now a line always gives its length, and Enter instead of a click ends it
- [x] The same three ways (nearest, horizontal, vertical) for two points, and for a point or a
      circle with a circle
- [x] A click on a second object instead: two lines give the angle, parallel lines the distance
      (works now; the placing with the cursor is new)
- [x] A circle or arc as the second object, which is not possible now. A dialog asks which part
      of it is meant. Point to circle: center, inside (nearest edge), outside (farthest edge)
- [x] A circle picked first: diameter (arc: radius) when the next click is on an empty place;
      with a second circle or arc a dialog with the part of both: outside, center or inside of
      each, or the middle between the two centers at one end. The 13 choices of Alibre, in its
      order: outside - outside, outside - middle, middle - outside, center - center, inside -
      inside, inside - middle, middle - inside, outside - center, center - outside, outside -
      inside, inside - outside, center - inside, inside - center
- [x] The dialog shows a picture of the chosen way
- Dimensions to the edge of a circle are new constraint types: solver, file format (new
  version and migration). DXF export has no dimensions (SPEC 14), so nothing changed there

### Measure
- [x] The distance is shown on the canvas at the dashed line, not only in the box at the cursor

### Tools and menus
- [x] The key panel and the right-click menu show the same symbols as the tools pane, in every
      row
- [x] Modify > Copy becomes Modify > Pattern with the grid and circular array. Duplicate goes
      from there; it stays in the Edit menu (Ctrl+D)
- [x] Tools pane: the title of a group is not repeated ("Circle D C" stands there twice,
      "Shape D S" too)
- [x] A slot gets a construction line between the centers of its ends (a circular slot a
      construction arc), so that it can be dimensioned from its center or its ends. The three
      slot tools of Alibre are there since Phase 16 (D S L)

### Construction lines
- [x] Always drawn with no width (one pixel), whatever lineweight they or their layer have
- [x] Drawn in a darker shade of their layer's color: a blue layer gives dark blue, black (shown
      white on the dark canvas) dark grey. A color that is dark already still has to be seen on
      the canvas

### Typed values
- [x] Every value typed while an object is drawn becomes a dimension, for all objects. Now only
      lines, circles (center and radius), arcs by center, slots and rectangles without rounded
      corners do it; Rectangle with size, rounded rectangles, polygons, stars and ellipses do not
- [x] The corner radius of a rectangle is a dimension on one corner; the other corners are equal
      to it as now
- [x] Bug: Enter in the last box (corners, corner radius) only takes the value and places
      nothing; the next Enter ends the tool and the typed shape is gone. Checked 2026-12-17 with
      polygons and rectangles. Enter in any box has to place the object with all typed values,
      as a left click does. A right click ends the tool, as now
- No dimension exists for the start and end angle of an ellipse arc, nor for the number of
  corners of a polygon: these only shape the new object
- The orange color of typed values stays (the owner likes it)

### Layers
- [x] Next to show / hide: an eye for the dimensions (in the blue of the dimensions) and one
      for the constraints (in their green), for each layer. Now only the constraint symbols of
      the whole drawing can be switched

### Right pane as in Altium
- [x] Panels can be tabs of one place: dragged on another panel they become a tab there, dragged
      above or below it they stand on their own as now
- [x] A + button at the right opens a dialog with the panels that can be added
- [x] The library becomes a panel of the right pane; the left pane has only the tools
- [x] Parameters: a bin instead of the x to delete one, and no Add button (Enter or leaving the
      row adds it)

### Added on 0.4.0 (2026-12-17, built the same day as 0.4.1)
- [x] Properties: the color of an object from a list as in QCAD (by layer, 17 named colors,
      "Others..."). Before, the color had to be typed
- [x] Auto snap finds the X and Y axes while drawing: on the axis, perpendicular to it and where
      an object crosses it. Before, only the origin was found

### Added after 0.4.1
- [x] Simplify with an allowance (M P M): a dialog fits the selected polylines again with lines,
      lines and arcs, or curves that stay within the allowance; sharp corners stay, the joints can
      be smooth, the original can be kept; the new path shows while the values change, with the
      count and the largest difference. Allowance 0 merges only what lies on one line or circle
      (as before). Tests: `tests/unit/fit.test.ts`, `tests/e2e/simplify.spec.ts`
- [x] A simplified outline can be moved and its vertices edited: polylines without constraints
      need no solver (the solver ran out of memory with about 150 arc segments), and a solver that
      runs out of memory starts again. Explode in the right-click menu of polylines. Tests:
      `tests/unit/bigpoly.test.ts`, `tests/e2e/simplify.spec.ts`

### Added after 0.5.3 (owner 2026-12-21)
- [x] Smart texts: date, time, last save, file name, path, author, print scale and parameter
      values in a text. Typing `=` lists them, and so does Insert smart text in the text dialog.
      Values show on the canvas, in print and in exports. Tests: `tests/unit/smart21.test.ts`,
      `tests/e2e/smart.spec.ts`
- [x] Arcs of the line tool have boxes for radius, diameter and arc angle, and show the angle at
      their center. Typed values stay as dimensions. Tests: `tests/unit/line21.test.ts`,
      `tests/e2e/line21.spec.ts`
- [x] Snap to the bisector of a corner, in place of the bisector tool; the line stays in the middle.
      Same tests
- [x] Backspace takes the last segment back; Close and Undo segment are off the tool card; the
      polyline is called Line everywhere (D L). Same tests

### Added after 0.5.4 (owner 2026-12-23)
- [x] The Modify menu has submenus (Transform, Align, Pattern, Cut, Fillet, Edit line, Draw order,
      Lock, Clean up); the Arrange menu is gone: align and distribute are under Modify > Align, the
      group commands are buttons in the transform bar. Tests: `tests/unit/menus22.test.ts`,
      `tests/e2e/menus22.spec.ts`
- [x] A fixed point stays where it is when its object is scaled, distorted, turned or aligned.
      Tests: `tests/unit/fixed22.test.ts`
- [x] Dragging a corner with a bisector: the ends of the lines beside it stay where they can and only
      the bisector turns. Same tests

---

## Appendix A - QCAD feature mapping

Source: QCAD User Reference Manual table of contents (qcad.org, current version).
Phase numbers refer to this roadmap. "-" = not planned (see SPEC 1 non-goals).

### File
| QCAD | Code | Phase |
|---|---|---|
| New, Open, Save, Save As, Close, Revert | | 1 |
| Open PDF (vector import) | | 9 (optional, last) |
| New from template | | 13 |
| Import (DXF/DWG into drawing) | | 1 (DXF basic), 9 |
| Bitmap export | XB | 9 |
| SVG export (quick/advanced), SVG import | XS | 9 |
| PDF export | XD | 9 |
| Print, print preview | | 17 |
| Show in file manager | FI | 3 |

### Edit
| QCAD | Code | Phase |
|---|---|---|
| Undo, Redo | OO, UU | 1 |
| Delete | ER | 1 |
| Cut, Copy, Paste | CP, PS | 1 (internal), 9 (system clipboard) |
| Cut/Copy with reference | RT, RC | 4 |
| Paste along entity | PE | - |
| Duplicate | DP | 4 |
| Quick modify (nudge, rotate F5/F6) | | 4 |
| Find/replace text, substitute fonts, scale text heights | RP, FF, MG | - |
| Convert drawing unit | CU | 9 |
| Drawing / application preferences | | 13 |

### View
| QCAD | Code | Phase |
|---|---|---|
| Grid | GR | 1 |
| Zoom in/out, auto zoom, zoom selection, previous, window, pan | ZA, ZS, ZV, ZW, ZP | 1 |
| Draft mode, screen-based linetypes, anti-aliasing | DF, NL, NT | 13 |
| Overlays: direction, order, start point | VD, VO, VS | 5 |
| Stored views | VA, VR, VE, VP | 13 |
| Isometric grid and projections | JO, JT, JR, JL | - |
| Layer list, property editor, command line, status bar | GY, GP, GM, GS | 1 |
| Block list, library browser | GB, GL | 8 (library panel) |
| Selection filter | GF | 12 |
| Display distance/angle | F8 | 1 (cursor readout) |

### Select
| QCAD | Code | Phase |
|---|---|---|
| Deselect all, select all, invert | TN, TA, TI | 1 |
| Rectangular area | TR | 1 |
| Polygon, contour, intersected, layer | TP, TC, TX, TL | 12 |
| By handle | TH | - |
| By color, store/use selection | TF, TS, TU | 12 |

### Draw
| QCAD | Code | Phase |
|---|---|---|
| Single point | PO | 1 |
| N points on line, MxN points | PN, PM | 6 |
| Line 2 points, horizontal, vertical, from angle | LI, LH, LV, LA | 1 |
| Line bisector, parallel, tangents, orthogonal, relative angle | LB, LP, LG, LT1, LT2, LN, LR, LO | 6 |
| Freehand line | LF | - |
| Arc center-point-angles, 3 points | AR, A3 | 1 |
| Other arc variants | AD, A2, AL, AH, AO, AG, AN, AT | 6 |
| Circle CI, CR, CA, C2, C3 | | 1 |
| Other circle variants | CD, CC, CG, CT1, CTP, CT2, CTR, CT3 | 6 |
| Ellipse EP, EA, EI, ED | | 7 |
| Ellipse parallel curve, inscribed in quadrilateral | EC, EG, EQ | - |
| Spline control points, fit points, fit point editing, simplify | SP, SL, NI, NA, NR, NP | 7 |
| Polyline draw, from segments, from selection (join/weld) | PL (PY here), OG, OC | 5 |
| Polyline node editing, trim, start point, segment type, arc to lines, simplify, close/open | OA, OP, OD, OB, OT, OR, OX, OS, OE, OJ | 5 |
| Polyline offset | OQ | 6 |
| Polyline boolean operations | OW | 12 |
| Polyline partial along selection, morph, normalize, nodes at self-intersections | OL, OM, ON, OV | - |
| Rectangle | RE | 1 |
| Rectangle with size, 3 points | RS, R3 | 5 |
| Polygon variants, star | PG1-PG4, PT | 5 |
| Hatch | HA, HS | - |
| Viewport | VT, VY | - |
| Ring, wipeout | RI, WP | - |
| Text | TE | 7 |
| Insert bitmap | IM | 10 |
| Trace bitmap | | 10 |

### Dimension
| QCAD | Code | Phase |
|---|---|---|
| Aligned, horizontal, vertical, radial, diametric, angular | DA, DH, DV, DR, DD, DN | 2 (as driving or reference constraints) |
| Rotated/linear, arc length | DL, DG | 12 |
| Baseline, continue, ordinate, leader, datum, tolerance | DB, DC, DO, DE, DT, TO | - |
| Reset label position | DS | 2 |

### Modify
| QCAD | Code | Phase |
|---|---|---|
| Move/copy, rotate, scale, mirror, flip H/V, move and rotate, rotate two, align ref points, align | MV, RO, SZ, MI, FH, FV, MR, R2, AE, MA | 4 |
| Offset with distance / through point | OF, OH | 6 |
| Trim, trim both, lengthen, auto trim | RM, TM, LE, AX | 6 |
| Stretch, clip to rectangle | SS, CLR | 6 |
| Chamfer, round | CH, RN | 6 |
| Divide, split, break out segment/manual/gap | DI, MS, D2, B2, D3 | 6 |
| Reverse | RV | 5 |
| Edit text | MT | 7 |
| Edit tolerance, edit hatch | ML, MH | - |
| Explode | XP | 5 |
| Bring to front, send to back | MF, MB | 6 |
| Reorder, order connected entities | MO, MC | - |
| Detect duplicates, zero-length entities | MD, MZ | 6 |
| Projections, matrix transformation | PR, PJ, PC, MX | - |
| Property painter | PI | 6 |

### Snap and restrictions
| QCAD | Code | Phase |
|---|---|---|
| Free, grid, end, on entity, perpendicular, tangential, center, middle, intersection, auto | SF, SG, SE, ST, SU, SB, SC, SM, SI, SA | 1 |
| Reference, middle manual, distance, distance manual, intersection manual, coordinate, polar, X/Y from points, lock snap | SR, SN, SD, SH, SY, SX, SO, PX, SQ | 6 |
| Selection reference points | SK | 4 |
| Restrictions off, orthogonal, horizontal, vertical, relative zero | EN, EO, EH, EV, RZ | 1 |
| Restrict angle/length, lock relative zero | EL, RL | 6 |

### Info
| QCAD | Code | Phase |
|---|---|---|
| All info tools | IO, IV, IL, IT, IP, IE, IN, IA, IS, IR, IC, II | 12 (live readout of selected segment already in 1) |

### Layer
| QCAD | Code | Phase |
|---|---|---|
| Toggle visibility, freeze, lock; add, edit, delete | YV, YF, YL, YA, YE, YR | 1 |
| All other layer tools, sublayers, layer states | YO, YS, YH, YW, YZ, YK, YN, YU, YX, YT, YJ, YY, YP, YB, YC, YD, YM | 12 |

### Block
| QCAD | Code | Phase |
|---|---|---|
| Create block from selection, insert, edit, edit in place, rename, duplicate, remove, purge, select references, create library item | BC, BI, BE, BB, BN, BY, BR, BP, BK, BT | 8 (as Parts) |
| Explode block reference | XP | 8 |
| Toggle block visibility, show/hide all blocks, layout blocks | BV, BS, BH, BL | - |
| Block attributes | UA, UY | - (exposed part parameters instead) |

### Misc / CAM
| QCAD | Phase |
|---|---|
| Box joint, dovetail joint (laser/CNC useful) | 13 (optional) |
| Draw bounding box, polygon hull | 12 |
| Convert splines to Bezier segments, straight splines to lines | 7 |
| Scale in X / in Y / one way | 4 (transform bar W/H unlocked) |
| Set attributes by layer | 1 |
| Script shell, CAM, nesting, G-code/Gerber import, map projection, KML | - |
