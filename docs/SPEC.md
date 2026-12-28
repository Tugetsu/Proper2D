# Proper2D functional specification

Status: draft 1 (2026-12-11). Owner: Mister. Changes to this file need the owner's
approval; record them in `docs/DECISIONS.md`.

## 1. Purpose and scope

Proper2D is a 2D CAD program for making laser and CNC parts. Goals:

- Precise drafting like QCAD: snaps, coordinate entry, value boxes at the cursor, short
  key paths for every command, layers, rich draw and modify tools.
- Parametric design: geometric constraints, driving dimensions and a named parameter
  table, solved by FreeCAD's PlaneGCS.
- Fast object handling like LightBurn: selection box with scale/rotate handles,
  numeric position/size/angle fields, group, align, arrays.
- Import DXF, DWG, SVG and bitmaps (also from the clipboard); trace bitmaps.
- Own ASCII text file format that stores geometry, constraints and parameters.
- Export DXF, SVG, PDF and PNG.

Non-goals (not planned unless the owner changes this): 3D, CAM/toolpaths/G-code
(LightBurn and CAM programs do that), paper-space layouts and viewports, isometric
projection tools, map projections, hatch patterns beyond simple solid fill preview,
scripting API (may come later), multi-user editing, block definitions (groups are
used instead), UI languages other than English.

## 2. Platform

- Web application in TypeScript, rendered with Canvas 2D. Runs in current Chrome,
  Edge and Firefox. Save-in-place in the browser uses the File System Access API where
  available (Chrome/Edge); elsewhere Save downloads a file.
- Desktop application built with Tauri 2 for Windows 11 and Linux (x86_64). Linux
  packages: AppImage, .deb, .rpm. The desktop shell adds native open/save dialogs,
  real file paths, recent files, file association for `.p2d`, and full keyboard
  shortcut control (Ctrl+N/W/T are reserved by browsers).
- Same code base for both; desktop-only features go through an adapter interface
  (`src/app/platform.ts`) with a browser implementation and a Tauri implementation
  (`src/app/tauriPlatform.ts`, Rust side in `src-tauri/`). The desktop app keeps the
  recent-files list (10 entries) and the recovery record in its app data folder, opens
  a `.p2d` file given on the command line, and asks to save unsaved changes when the
  window is closed.
- License: GPL-3.0-or-later.

## 3. User interface

Default layout (dark theme, black drawing area like QCAD's default):

    +--------------------------------------------------------------------------+
    | Menu bar: File Edit View Select Draw Constrain Dimension Modify Snap      |
    |           Layer Part Image Help                                           |
    +--------------------------------------------------------------------------+
    | Main toolbar: New Open Save | Undo Redo | Cut Copy Paste | Snap toggles   |
    | Transform bar: X [ ] Y [ ] W [ ] H [ ] lock-aspect | Angle [ ] | anchor   |
    +----------------+----------------------------------------+----------------+
    | LEFT DOCK      |                                        | RIGHT DOCK     |
    | Tool palette   |            Drawing area                | Property editor|
    | (draw and      |  value boxes and the tool's card next  | Layer list     |
    |  constraint    |  to the cursor                         | Parameters     |
    |  categories)   |                                        | Constraints    |
    +----------------+----------------------------------------+----------------+
    | Message line: step of the tool, last message (click: older ones)         |
    | Status bar: abs X,Y | rel @dx,dy | polar @r<a | selection info | DOF | snap |
    +--------------------------------------------------------------------------+

  (Layout changed by the owner 2026-12-11: palette left, panels right.)

- Tool palette (left): QCAD-style grid of category buttons (Point, Line, Arc,
  Circle, Ellipse, Spline/Bezier, Polyline, Shape, Text, Image, Dimension, Constrain,
  Modify, Measure, Select, Snap). Clicking a category shows its tools in a sub-palette; a
  category of Draw starts its basic tool. The symbol of a category never changes, shows
  its key letters, and the pane never scrolls sideways (Phase 16).
- Property editor (right): shows and edits the properties of the selection:
  layer, color, linetype, lineweight (each "ByLayer" or explicit), construction flag,
  and geometry fields (line: start, end, length, angle; arc: center, radius, start and
  end angle, sweep, length; circle: center, radius, diameter; polyline: vertex list,
  closed, total length, area). Editing a geometry field runs through the solver like
  a drag. Multi-selection shows common fields; differing values show "*varies*".
- Layer list (right): see section 8.
- Parameters panel (right): name, expression, value, error. See section 7.
- Constraints panel (right): list of constraints of the selection (or all), with
  value fields for dimensions, delete buttons, conflict/redundancy highlighting.
- Panels of the right dock (Layers, Groups, Properties, Constraints, Parameters, Library) are
  dragged by their title: on another panel they become a tab there, above or below it they
  stand on their own (Phase 19). They can be hidden and collapsed to their title; a + button
  opens the list of panels. The whole dock can be minimized to a thin strip. The arrangement
  is remembered by the application.
- Every row of the key panel, the right-click menu and the menu bar shows the symbol its
  command has in the tools pane.
- Icons: SVG, 24 px, taken from FreeCAD (LGPL-2.1-or-later; Sketcher and Draft
  workbench icons), QCAD Community Edition (GPL-3.0) or drawn new. Each icon file's
  origin and license is recorded in `THIRD_PARTY.md`. The UI must look consistent:
  pick one icon set as primary per category.

### 3.1 Cursor readout

A small label follows the cursor (offset 16 px right/down, pushed inside the view at
the edges). Toggle with F8 and in View menu.

- Idle / select tool, entity under the cursor (or the single selected entity when
  nothing is under the cursor):
  - line or polyline line segment: length, angle (deg, 0 = +X, CCW positive)
  - arc or polyline arc segment: radius, diameter, sweep angle, arc length
  - circle: radius, diameter, circumference, area
  - ellipse: major and minor radius, rotation, area
  - first the name with the number of the object ("Line 59"), as everywhere (Phase 16)
  - spline / bezier segment: length
  - polyline segment readouts also show the total polyline length
- While drawing: length and angle from the last point (line), radius/diameter
  (circle), radius and sweep (arc), width x height (rectangle), plus the snap type.
- While transforming: dx, dy (move), scale factors (scale), angle (rotate).
- Number format: up to 3 decimals by default (setting), trailing zeros removed.

### 3.2 Keyboard and typed values

There is no command line (owner 2026-12-15, Phase 16). QCAD's two-letter codes are only
names in the program.

- Letters on the canvas go through the key tree (`docs/KEYTREE.md`): D L draws a line.
  T, while a tool is on, opens what that tool can do.
- A digit while a tool waits for a point opens the boxes of the step next to the cursor: X
  and Y, or length and angle. `@` opens X and Y relative to the last point. Tab: next
  box, Enter: give the point, Esc: close the boxes.
- All numbers can be expressions with parameters (`w/2`). Parameters, functions and
  constants are suggested while typing, in every field that takes an expression.
- `name=expression` in a value box adds a parameter and uses it. A name in use turns red,
  and Enter only tells the reason.
- Numbers of a tool (radius, number of sides) are boxes next to the cursor, its choices
  are on its card, or the tool has a dialog.
- A digit with no tool on asks for an object's number; the object is selected and zoomed to.
- Tab with a selection expands it: connected objects, objects crossing it, and so on (section 5).
- Standard keys: Esc (cancel step / leave tool / clear selection), Enter (finish
  chain), Del, Ctrl+Z / Ctrl+Y / Ctrl+Shift+Z, Ctrl+C / Ctrl+X / Ctrl+V, Ctrl+A,
  Ctrl+G group, Ctrl+Shift+G ungroup, Ctrl+S, Ctrl+Shift+S, Ctrl+O, Ctrl+N, arrow keys
  move the selection, F8 cursor readout, Space+drag or middle drag pan, wheel zoom at cursor.
  Desktop app also: Ctrl+W close the drawing, Ctrl+Q quit (both ask to save); the
  webview's reload, find and page zoom keys are switched off. Ctrl+P is Proper2D's print
  (Phase 17), not the webview's.
  All shortcuts are configurable in preferences.

## 4. Document model

    Drawing
      settings     units, display precision, grid, snap tolerance, export defaults
      layers       tree of Layer
      params       ordered list of Parameter {name, expr}
      points       solver points {id, x, y}   (shared by entities)
      entities     Entity (see 4.1)
      constraints  Constraint (see section 7)
      groups       Group {id, name, members: entity/group ids}
      parts        Part definitions (see section 11)
      images       Image (bitmap data, see section 12)

- IDs are positive integers, unique within a drawing, never reused in a session.
- Entities reference solver points by id; two entities that share a point id are
  topologically connected (this replaces a separate coincident constraint).
- Common entity attributes: `layer`, `color` (`bylayer` | `#rrggbb` | ACI index),
  `linetype` (`bylayer` | name), `lineweight` (`bylayer` | mm), `construction`
  (bool, never exported), `locked` (bool, cannot be selected or changed).

### 4.1 Entity types

| Type | Geometry | Notes |
|---|---|---|
| point | p | standalone point |
| line | p1, p2 | |
| arc | c, s, e | CCW from s to e around c |
| circle | c, r | |
| ellipse | c, majorEnd (point), ratio | full ellipse |
| ellipseArc | c, majorEnd, ratio, s, e | CCW, end points are solver points |
| polyline | vertices[], segs[], closed | segment kinds: `line`, `arc` (bulge), `cubic` (two handle points) |
| spline | degree, poles[], knots[], weights[], fitPoints[]? | NURBS, from DXF SPLINE and the spline tools |
| text | insert, height, angle, font, string | outline or single-line font (see 4.2); "Convert to curves" makes polylines |
| image | see section 12 | reference to Drawing.images |
| dimension | constraint id | label of a driving or reference dimension |
| partRef | part, base, dir, scale, mirror, overrides | instance of a part (section 11) |

### 4.2 Fonts

Two font kinds:

- **Outline fonts** (TTF/OTF, parsed with opentype.js): glyphs are closed contours.
  Converting to curves gives closed polylines with line and cubic segments (laser
  cuts around the letter, or LightBurn fills it).
- **Single-line fonts** (engraving / stick fonts): glyphs are open centerline strokes.
  Converting to curves gives open polylines, so the laser or tool passes each stroke
  once. Supported formats:
  - Hershey `.jhf` (bundled set: Roman simplex/duplex/triplex, script, italic, gothic,
    Greek, Cyrillic). License: Hershey use notice, attribution text must be shipped.
  - SVG fonts (`<font><glyph d="...">`), e.g. single-line SVG fonts made for plotters.
  - OpenType-SVG single-line fonts (e.g. Relief SingleLine, Mistral SingleLine, OFL-1.1):
    the open paths are read from the font's SVG table. Their plain OTF variants are
    closed "outline" versions and must not be treated as single-line.
  - Later, optional: LibreCAD `.lff` and QCAD `.cxf` stroke fonts (GPL-compatible).
- Bundled outline fonts: a small OFL / permissive set (e.g. Liberation Sans, Serif and
  Mono; DejaVu Sans), shipped as separate font files with their license files.
- User fonts: load a TTF/OTF/SVG/JHF file from disk (stored by reference in the
  drawing settings). The fonts of the computer are in the font list by their names, each
  name in its own font, and are loaded when chosen. Browser: only where the Local Font
  Access API exists (Chromium), after the user allows it.
- A text entity stores the font name and kind; if the font is missing on open, the
  text is shown with a fallback font and flagged in the property editor.
- Text options: height (cap height in mm), angle, letter spacing, line spacing,
  alignment (left/center/right, baseline/middle/top), multi-line.
- Smart texts (owner 2026-12-21): `=.date`, `=.time`, `=.saved`, `=.filename`, `=.path`, `=.author`,
  `=.scale` and `=.param(...)` in a text show their values; the file keeps the codes, exports and
  Explode get the values (USER-GUIDE 2a).

Polyline vertices and cubic handles are solver points, so constraints can attach to
them. A polyline arc segment stores its bulge; when the polyline takes part in
constraints the solver sees each arc segment as an arc with its own center point
(created on demand and hidden).

## 5. Selection

- Click selects (replaces selection); Shift+click adds; Ctrl+click toggles.
- Drag on empty area: left-to-right = window (fully inside), right-to-left = crossing
  (touching). Box color shows the mode.
- Clicking a member of a group selects the whole group. Double-click a group to edit
  inside it (other entities dimmed); Esc leaves the group.
- Select menu: Select all, Deselect all, Invert, Select connected,
  Select intersected entities (fence line), Select by layer, Select by color,
  Select same type, Store/Use selection.
- Tab expands the selection: everything connected (ends that meet, an end on an object), then
  what crosses it, and so on until nothing new is found; then the first selection again.
- Double-click on a line or curve selects everything connected and shows its vertices.
- A locked object cannot be selected and is marked with a lock; double-click unlocks it. A
  double-click on an image opens its properties, locked or not.
- Points (endpoints, centers, vertices) are selectable when the cursor is on them;
  they are drawn as small squares only when hovered or when their entity is selected.

## 6. Transform (LightBurn style)

- A selection shows a bounding box with 8 scale handles. Drag inside the box moves.
- Clicking the selection a second time toggles to rotate/skew mode: corner handles
  rotate, side handles skew, a center marker shows the rotation center and can be
  dragged (snaps apply).
- Modifiers: Shift = keep aspect ratio while scaling / snap rotation to 15 deg;
  Alt = scale or rotate around the box center; Ctrl = no snapping (owner 2026-12-13).
- Transform bar (top): X, Y of the anchor point chosen in a 3x3 anchor grid, W, H,
  lock-aspect, rotation angle; buttons rotate -90 / +90, mirror horizontal / vertical.
  Typing a value applies it to the whole selection. Values accept expressions.
- Arrow keys move the selection by one grid step; Shift+arrow = 10 steps.
- Align (left, h-center, right, top, v-center, bottom) relative to the selection box
  or to the last selected object; distribute horizontally / vertically by equal gaps.
- Arrays: grid array (rows, columns, spacing) and circular array (count, angle,
  center), as copies.
- Constraints under transforms:
  - Constraints entirely inside the selection that are invariant under the transform
    are kept (coincident, parallel, perpendicular, tangent, equal, distance, radius,
    angle between lines, symmetric, midpoint). Scaling changes distances: scaling a
    selection that contains driving dimensions is rejected unless the user chooses
    "scale and update dimension values" (plain numbers are multiplied; expressions
    stay and the scale is rejected for those).
  - Orientation constraints inside the selection (horizontal, vertical,
    horizontal/vertical distance, lock): rotation by a multiple of 90 deg converts
    them (H <-> V, hdist <-> vdist, locks get new coordinates). Any other angle asks:
    "Drop N orientation constraints / Cancel".
  - Constraints that link the selection to unselected geometry: the transform is run
    through the solver like a drag. If the result cannot follow, the user is asked
    "Drop N linking constraints / Cancel".

## 7. Constraints and parameters

### 7.1 Constraint types

Geometric: coincident (merges points), point on object (line, circle, arc, ellipse,
polyline segment, spline), horizontal, vertical (line, two points, polyline line
segment), parallel, perpendicular, tangent (line/arc/circle/ellipse combinations;
endpoint tangency uses a single non-degenerate equation), smooth joint (G1) between
polyline/bezier segments (made by the Tangent command where two curves share an end), equal
(length or radius), midpoint, symmetric (two objects of one type about a line or an axis),
bisector (made by snapping to the bisector of a corner; when a corner or an end of the lines beside it is
dragged only the bisector turns), fix (lock point coordinates; the point also stays when its object is transformed), fix entity (lock all points and radii of an entity).

Dimensional (value = expression): distance point-point, horizontal distance, vertical
distance, point-line distance, line-line distance (parallel lines), radius, diameter,
angle between lines, angle from the X axis, arc length, area, ellipse radii, and distances to
the nearest or farthest edge of a circle or arc from a point, a line or another circle
(Phase 19).

Each dimensional constraint is driving (changes geometry) or reference (only measures
and shows the value). Reference dimensions replace QCAD's annotation dimensions.
A dimension added to geometry that is already determined becomes a reference dimension.
The label shows the value only (a formula such as `10 / 3` shows 3.333); double click
opens the editor with the full formula, which is kept.

Smart dimension (Phase 19, as in Alibre) adapts to the picks and follows the cursor; a click
on an empty place puts it there. A line or two points: near them the shortest distance, above
or below them the horizontal, beside them the vertical one. A point and a line: the closest
distance; two lines: the distance when parallel, else the angle; a circle: the diameter; an
arc: the radius. A circle or arc as one of two objects: a dialog with a picture asks for the
part of it (center, inside, outside; between two circles also the middle of their centers).

A value typed while an object is drawn becomes a driving dimension of it (Phase 19).

Each constraint can be disabled: it stays in the drawing but the solver ignores it. A
new geometric constraint (or one enabled again) that conflicts with older ones or makes
them redundant wins: the older ones are disabled, with a message; they can be enabled
again or deleted in the Constraints panel. Points (nodes of selected entities) are
selectable and are used by the constraint and dimension commands.

The X and Y axes and the origin can be used by constraints and dimensions and are snapped
to (on the axis, perpendicular, intersection with an object). They have reserved numbers and are no objects: not selected, exported or deleted. A
drawing setting switches them off.

Moving never changes a shape (Phase 16): sizes of circles, arcs and ellipses hold, also of
connected ones, and a moved line keeps its length and direction. A move that would need a
size to change stops at the last possible place and tells why.

Measure is one tool (Phase 16): an object (sizes, and the area of its closed outline), or
two objects or points (distance, or angle of two lines). The distance stands at its line on
the canvas too. Nothing is added.

### 7.2 Parameters

- Ordered list of `{name, expr}`. Names: `[A-Za-z_][A-Za-z0-9_]*`, not a function or
  constant name. Expressions: + - * / ^, parentheses, functions sin cos tan asin acos
  atan atan2 sqrt abs min max round floor ceil (trig in degrees), constant pi, other
  parameter names. Cycles and unknown names are errors shown in the panel.
- Renaming a parameter updates every reference in parameters and constraints.
- Parameters can be used anywhere a number is typed: dimensions, tool options,
  coordinate entry, transform bar, property editor.
- Later: parameter import/export as CSV, and named parameter sets (variants).

### 7.3 Solving

- Solver: PlaneGCS (WASM). Dragging uses temporary constraints; committed changes use
  a full solve followed by a second pass from the solved state for rank analysis
  (DOF, redundant and conflicting constraints). When a new constraint would collapse a
  line (e.g. vertical on an exactly horizontal line), the solve is retried from a start
  where its lines are turned by 45 degrees.
- Partitioning: entities connected through constraints form subsystems; each subsystem
  is solved independently; unconstrained geometry is never sent to the solver.
- A change that leaves any subsystem conflicting, non-converged or with new redundant
  constraints (after the new-constraint-wins rule of 7.1) is rolled back. The involved constraints flash red and are listed in
  the status message.
- Per-entity state coloring: fully constrained (green), under-constrained (default
  color), involved in conflict (red), redundant (orange). Status bar shows DOF of the
  selection's subsystem and of the whole drawing.
- Auto-constraints while drawing (toggle each): coincident on point snap, point on
  object on entity snap, horizontal/vertical when within 3 deg, tangent when an arc is
  started tangentially, midpoint on middle snap.
- Auto-constrain command for imported geometry: coincident within tolerance,
  horizontal/vertical within angle tolerance, tangent at smooth line/arc joints,
  equal radius for identical radii (each optional, preview before apply).

## 8. Layers

- Layer tree with sublayers (QCAD-like). Properties: name, color, linetype,
  lineweight, visible, frozen (hidden and not selectable), locked (visible, not
  selectable), exportable (included in DXF/SVG/PDF/PNG export), construction (never
  exported, drawn dashed, one pixel wide and darker than the layer's color), snappable (off:
  seen, not snapped to), and an eye each for the dimensions and the constraint symbols of its
  objects (Phase 19).
- The layer list shows color, name, current mark, shown, the two eyes and locked; the rest is in a dialog
  (double-click). Delete is beside Add and deletes the current layer.
- One current layer; new entities go to it. Layer "0" always exists.
- Entity color/linetype/lineweight are "ByLayer" by default and can be overridden per
  entity; the color is chosen from a list with named colors and "Others...", as in QCAD. "Set attributes by layer" resets overrides.
- Layer list functions (from QCAD's Layer menu): toggle visibility / freeze / lock,
  show only active, show all, hide all, add layer, add sublayer, duplicate, delete
  (with entity handling choice), purge unused, edit, activate layer of entity, select
  layer entities, move selection to current layer, create layer from selection.
- Layer states: save/restore visibility, freeze and lock flags under a name.
- DXF export writes layer names and colors (ACI when the color matches an ACI color,
  otherwise true color). LightBurn maps DXF colors to its cut layers, so layer colors
  are how the user prepares cut/engrave separation.

## 9. Snaps

- Snap modes (from QCAD; bisector added 2026-12-21): free, grid, end, on entity, perpendicular, tangential, bisector,
  center, reference (quadrant points etc.), middle, middle manual, distance (along
  entity from end), distance manual, intersection, intersection manual, auto,
  coordinate, polar coordinate, X/Y from points, selection reference points
  (bounding box corners, side middles, center), lock snap.
- Auto snap: priority end > intersection > middle > center > perpendicular >
  tangential > bisector > on entity > grid. On the X and Y axes a grid point comes first. Snap radius in pixels (setting, default 10).
- Snap restrictions: off, orthogonal, horizontal, vertical, angle/length, plus a
  movable relative zero point (set, lock).
- Snap marker shows the snap type (square end, X intersection, triangle middle,
  circle center, etc.) and a short text near the cursor readout.
- Grid: adaptive spacing (1-2-5 steps), minimum pixel spacing, optional fixed spacing,
  metric or imperial.

## 10. Join, weld, group and boolean operations

These are four different operations:

- **Group** (Ctrl+G): entities stay as they are, with their constraints. The group
  selects, moves, rotates, scales, copies and aligns as one object. Groups can be
  nested. Ungroup (Ctrl+Shift+G) restores the members.
- **Join / Weld** (like QCAD "Polyline from Selection"): connected line, arc and
  bezier segments (end points within join tolerance) become one polyline per chain,
  closed when the chain closes. Shared points stay shared, so constraints on the
  original segments are mapped to the polyline segments and vertices. The tool reports
  chains it could not join (gaps, branches).
- **Explode**: polyline into lines/arcs/cubics (constraints mapped back), text into
  curves, group into members, part instance into plain geometry (section 11.2).
- **Boolean operations** (like QCAD Pro "Polyline Boolean Operations", LightBurn
  Weld): union, subtract, intersect, exclude (XOR) of closed contours. The result is new
  geometry; constraints on the inputs are dropped (reported). Arcs are preserved where
  the algorithm allows; otherwise they are approximated within a tolerance setting.

## 11. Parts and library

A **part** is a named, reusable piece of drawing (QCAD/AutoCAD call this a block).
It has one definition and any number of placed **instances**. Editing the definition
updates every instance. Typical parts: hinge cut-out, screw hole pattern, slot for a
standard nut, logo, finger-joint tab.

### 11.1 Part definition

- Contents: its own geometry, constraints and parameters, a base point (insertion
  point, the definition's origin), name, description, category, tags and a thumbnail
  (generated).
- **Exposed parameters**: a part's parameters can be marked as inputs with a default
  value (e.g. `d = 3.2` hole diameter, `n = 4` hole count used in an array inside the
  part). Each instance can override them.
- Parameters that are not exposed are internal to the part.
- Layers inside a part: entities on layer "0" take the instance's layer (like DXF
  blocks); entities on other layers keep them (layers created in the drawing if
  missing).
- Parts can contain instances of other parts (nesting); cycles are rejected.

### 11.2 Instances

- Entity type `partRef`: part id, base point (solver point), direction point (solver
  point at fixed distance 1 unit from the base, defines rotation), uniform scale,
  mirror flag, parameter overrides.
- An instance behaves as one rigid object: select, move, rotate, mirror, scale, copy,
  array, align, group like any object.
- Constraints can attach to an instance's base point and direction point (place it,
  align its rotation). Snaps work on the instance's geometry (end, center, middle,
  intersection), but constraints cannot attach to geometry inside an instance in
  version 1.
- Each distinct set of override values is solved once per definition change and
  cached; instances with the same values share the result.
- Edit a part: double-click an instance (edit in place, rest of the drawing dimmed)
  or open the definition from the library panel. Esc / "Finish editing" returns.
- Explode an instance: replaces it with a plain copy of its current geometry (and the
  part's internal constraints and parameters, renamed to stay unique).
- Property editor of an instance: part name, position, angle, scale, mirror, and the
  exposed parameters with their override values (empty = default).

### 11.3 Library

- **Drawing parts**: definitions stored inside the drawing file. Every inserted part
  has its definition in the drawing, so a drawing always opens complete.
- **Library folders**: one or more folders of part files (each part is a `.p2d` file
  whose drawing content is the part; file metadata holds base point, exposed
  parameters, description, category, tags). Subfolders are categories.
  Desktop app: real folders. Browser: a folder picked with the File System Access API
  (Chromium), otherwise a library stored in browser storage with zip import/export.
- **Library panel** (right dock): category tree, search by name/tag, thumbnails,
  drag-and-drop or double-click to insert, preview with exposed parameters to set
  before inserting.
- Inserting from a library folder copies the definition into the drawing and records
  its source path and content hash. When the source file changes, the drawing marks the
  part "library version newer" and offers "Update from library" (all instances update)
  or keep the drawing's copy.
- Create part from selection: pick base point, name, category; choose "keep selection
  as an instance" or "leave selection unchanged". Save to a library folder optionally.
- Part management: rename, duplicate, delete (with instance handling choice: explode
  or delete instances), purge unused parts, export part to library, import part file.

## 12. Bitmaps

- Insert from file (PNG, JPEG, BMP, WebP) or paste from the system clipboard (Ctrl+V
  when the clipboard holds an image). The image goes to the current layer, or to an
  "Images" layer if the setting says so.
- An image has an origin, two axis vectors (scale and rotation), opacity, locked flag,
  and display adjustments (brightness, contrast, invert) that do not change the data.
- Embedded in the `.p2d` file by default (base64 PNG/JPEG as stored); option to link
  an external file instead.
- **Scale by two points**: click two points on the image, enter the real distance;
  the image is scaled about the first point (optionally also rotated so the line is
  horizontal).
- **Manual tracing**: lock the image on its layer, lower opacity, draw over it with
  any tool. Images never snap except "selection reference points".
- **Auto trace** (like LightBurn Trace Image): dialog with threshold (or auto),
  invert, ignore speckles smaller than N px, smoothing, curve optimization tolerance,
  optional fit lines and arcs, live preview over the image. Output: closed polylines
  (line and cubic segments, or line and arc segments when "fit arcs" is on) on a
  chosen layer, as a group. Engine: Potrace (own TypeScript port of Potrace 1.16, in a
  Web Worker; owner decision 2026-12-13).

## 13. Import

- Import never creates constraints (use Auto-constrain afterwards).
- Units: from the file when present (`$INSUNITS`, SVG width/height units); otherwise
  ask, default mm.
- **DXF** (ASCII R12 to current; binary DXF later): POINT, LINE, ARC, CIRCLE, ELLIPSE,
  LWPOLYLINE, 2D POLYLINE (bulges), SPLINE, TEXT, MTEXT (as text), INSERT (see below),
  HATCH (boundaries only, optional), SOLID (outline),
  layers with color/linetype/lineweight, true color. Block definitions become drawing
  parts and INSERTs become part instances (nested too; non-uniform scale is exploded
  because instances only support uniform scale); option "explode all blocks".
  Unsupported entities are counted and reported.
- **DWG**: LibreDWG compiled to WASM (`@mlightcad/libredwg-web`), run in a Web
  Worker, converted to the same intermediate model as DXF.
- **SVG**: path (all commands), rect, circle, ellipse, line, polyline, polygon,
  transforms, groups to groups; viewBox/width/height to mm.
- **Bitmap**: section 12.
- **PDF** (optional, lowest priority): vector paths of one chosen page via pdf.js
  (Apache-2.0) operator list: moveTo/lineTo/curveTo/rectangle/closePath with the
  transformation matrix, points to mm (1 pt = 25.4/72 mm). Text and embedded images
  are skipped and reported. Intended for vector PDFs exported from CAD programs.
- **Clipboard**: image (bitmap import); Proper2D entities copied from another Proper2D window
  (stored on the clipboard as `.p2d` text); plain SVG text.
- Import into the current drawing (merges, new layers added) or as a new drawing.

## 14. Export

- **DXF**: default R2000 (AC1015) with LWPOLYLINE, ARC, CIRCLE, ELLIPSE, SPLINE,
  layers and colors; part instances exploded (default) or written as BLOCK/INSERT
  (option); option R12 (AC1009) for old readers (polylines and splines
  converted). Options: selection only, exportable layers only (default), convert
  splines/cubics to polylines with tolerance, text as curves. Construction geometry,
  images, dimensions and hidden layers are not exported.
- **SVG**: 1:1 in mm (width/height in mm, viewBox in mm), layers as groups with ids,
  colors as stroke, no fill.
- **PDF**: vector, scale 1:1 or fit to page, page size and orientation, margins,
  line weights from layers/entities, optional dimensions and images.
- **PNG**: DPI or pixel size, background (white, black, transparent), selection or
  extents, anti-aliasing on/off.
- After export the status bar shows file name, entity count and skipped items.

## 15. File format (.p2d)

- Plain text, ASCII only (any non-ASCII character in strings is written as a JSON
  `\uXXXX` escape), LF line endings, extension `.p2d`, MIME `application/x-proper2d`.
- Content is canonical JSON written by a fixed writer: fixed key order, one record per
  line inside each array, numbers rounded to 1e-9 and written without trailing zeros.
  This keeps files diff-friendly in git.
- `version` is an integer. A reader opens older versions through migrations
  (`src/io/p2d/migrations/`) and refuses newer versions with a clear message.
- Example (version 1):

      {
      "format": "proper2d",
      "version": 1,
      "units": "mm",
      "settings": {"precision": 3, "grid": 10},
      "layers": [
      {"id": 1, "name": "0", "parent": null, "color": "#ffffff", "linetype": "CONTINUOUS", "lineweight": 0.25, "visible": true, "frozen": false, "locked": false, "export": true, "construction": false}
      ],
      "params": [
      {"name": "w", "expr": "120"},
      {"name": "h", "expr": "w/2"}
      ],
      "points": [
      {"id": 2, "x": 0, "y": 0},
      {"id": 3, "x": 120, "y": 0}
      ],
      "entities": [
      {"id": 4, "type": "line", "layer": 1, "p1": 2, "p2": 3}
      ],
      "constraints": [
      {"id": 5, "type": "hor", "l": 4},
      {"id": 6, "type": "dist", "a": 2, "b": 3, "expr": "w", "driving": true, "label": [0, 8]}
      ],
      "groups": [],
      "parts": [],
      "images": []
      }

- Image data is stored as base64 in `images[].data` (one line per image).
- The full schema lives in `docs/FILEFORMAT.md` (written in the phase that introduces
  the format) and in a JSON Schema file used by tests.

## 16. Undo, autosave, recovery

- Undo/redo of every transaction, unlimited within memory budget (default 500 steps).
- Autosave every N minutes (default 2) to a recovery location (browser storage or the
  desktop app data folder); on start, offer to recover an unsaved drawing.
- Unsaved-changes prompt on close/new/open.

## 17. Performance budgets

Measured on a mid-range laptop (4 cores, integrated GPU), Chrome:

- 20 000 line/arc segments: pan/zoom at >= 30 fps; hover hit test < 5 ms
  (spatial index, e.g. R-tree).
- DXF import of a 5 MB file: < 3 s.
- Committed solve of a 500-constraint subsystem (two passes): < 100 ms (relaxed from
  50 ms, owner decision 2026-12-12). Drag solve of a
  200-constraint subsystem: >= 20 updates/s.
- Auto trace of a 2000 x 2000 px bitmap: < 3 s, in a Web Worker (UI stays responsive).

Checked by `npm run test:perf` on the reference drawing of `src/app/referenceDrawing.ts`
(20 000 segments on 4 layers; Phase 13), one test at a time.

## 18. Preferences

Units display (mm/inch), display precision, angle precision, grid, snap radius, join
tolerance, auto-constraint toggles, autosave interval, theme colors, keyboard
shortcuts, default export options, interface size, icon size.

Display unit, length and angle precision and grid are drawing settings (saved in the
file, undoable); the others are application preferences (owner 2026-12-14, Phase 13).

## 19. Resolved questions

1. UI language: English only. Strings still live in one module (`src/ui/strings.ts`).
2. Blocks: provided as Parts and library (section 11). Groups stay a separate, simpler
   feature.
3. Fonts: bundled open outline fonts plus single-line engraving fonts (section 4.2).
4. Transform constraint policy (section 6): accepted as written.
5. PDF import: optional, last item of the import/export phase (section 13).

New open questions go here.
