# Decisions log

Append-only. Format: date - question - decision - reason.

- 2026-12-11 - Platform - Web core in TypeScript (Canvas 2D), desktop shell with Tauri 2
  for Windows 11 and Linux - reuses the working PlaneGCS prototype, all needed libraries
  exist for the web, and the coding agent can test the full UI headless.
- 2026-12-11 - License - GPL-3.0-or-later - allows LibreDWG (DWG import), Potrace
  (bitmap trace), QCAD CE and FreeCAD icons.
- 2026-12-11 - UI layout - QCAD style, but tool palette on the RIGHT and property editor
  / layer list on the LEFT (owner's choice).
- 2026-12-11 - "Union" - means Group (entities kept, transformed together). Weld/Join is
  QCAD "Polyline from Selection". Boolean union/subtract/intersect is a separate tool.
  All three are needed.
- 2026-12-11 - Bitmaps - all three: auto trace (LightBurn style), manual tracing over a
  locked image, scale image by two points with a known distance.
- 2026-12-11 - File format - own ASCII text format, canonical JSON with one record per
  line (diff-friendly), versioned with migrations.
- 2026-12-11 - Keyboard - QCAD two-letter command codes; no single-key tool shortcuts.
- 2026-12-11 - Transform handling - LightBurn style selection box, second click toggles
  rotate/skew, transform bar with X/Y/W/H/angle.

- 2026-12-11 - UI language - English only (strings kept in one module).
- 2026-12-11 - Blocks - first "not planned", then replaced the same day by Parts and
  library (see below).
- 2026-12-11 - Fonts - bundled open outline fonts (Liberation, DejaVu) and single-line
  engraving fonts (Hershey .jhf, SVG fonts, OpenType-SVG single-line such as Relief
  SingleLine). User font files loadable; system fonts in the desktop app.
- 2026-12-11 - Transform constraint policy (SPEC 6) - accepted as proposed.
- 2026-12-11 - PDF import - optional, last item of the import/export phase (Phase 9),
  only if it stays simple (vector paths via pdf.js).

- 2026-12-11 - Project name - Proper2D. File extension `.p2d` (chosen by Claude, owner
  may change before Phase 1), format id `proper2d`, MIME `application/x-proper2d`.
- 2026-12-11 - Parts and library - block-like reusable parts with one definition and
  many instances, exposed parameters overridable per instance, library folders, library
  panel. New Phase 8; later phases renumbered (import/export 9, bitmaps 10, booleans and
  analysis 11, polish 12). DXF/DWG blocks import as parts.

- 2026-12-11 - Phase 0: repository location and VCS - separate git repository (branch
  `main`), first commit after Phase 0 passes - owner's choice.
- 2026-12-11 - Phase 0: Node.js - Node LTS installed by the owner with winget (26.15.0 at
  setup time); `engines.node` >= 20.19 - owner's choice; minimum is what Vite 8 needs.
- 2026-12-11 - Phase 0: test hook gating - `window.__proper2d` is installed when the Vite
  mode is `development` or `test` (`import.meta.env.DEV || MODE === 'test'`), so the
  production build drops the hook module. e2e runs against three servers: the dev server
  (hook present), a `--mode test` build (hook present, used by later e2e tests) and the
  real production build (hook absent) - Claude's choice; e2e tests built bundles.
- 2026-12-11 - Phase 0: CI - `npm run ci` (`scripts/ci.mjs`) runs lint, ASCII check, unit
  and e2e tests in order and stops at the first failure; `.github/workflows/ci.yml` runs
  the same script on GitHub - Claude's choice, one entry point for local and hosted CI.
- 2026-12-11 - Phase 0: PlaneGCS loading - browser passes the wasm URL from a Vite `?url`
  import; Node (vitest) uses the module's default file location; workers / single-file
  builds can pass the wasm bytes. `@salusoft89/planegcs` 1.3.0 ships `planegcs.js`
  without type declarations, so `src/solver/planegcs-module.d.ts` declares the part we
  use - needed for strict type-aware lint.
- 2026-12-11 - Phase 0: Preact - not installed yet; added in Phase 1 with the first UI
  panels - Phase 0 has no panels (CLAUDE.md rule 1).
- 2026-12-11 - Phase 0: Vite 8 preview lock - Vite 8 refuses a second `vite preview`
  for the same project; the e2e config passes `--bypass-lock` - needed for the multi-server
  setup above.

- 2026-12-11 - Phase 1: copy/paste placement - Ctrl+C (and Cut) inside the app asks for a
  reference point after the selection is taken; Ctrl+V attaches the clipboard to the
  cursor at that reference point (snaps and coordinate entry apply), click places it,
  Esc cancels. Content pasted from outside the app (Phase 9) uses the lower-left corner
  of its bounding box as reference - owner's choice.
- 2026-12-11 - Phase 1: icons - QCAD Community Edition SVG icons for now (license checked
  per file, listed in THIRD_PARTY.md); expected to be replaced later - owner's choice.
- 2026-12-11 - Phase 1: menus - all 15 menus of SPEC 3 are shown with their full item
  lists; items of later phases are disabled - owner's choice.
- 2026-12-11 - Phase 1: linetypes - CONTINUOUS, DASHED, HIDDEN, CENTER, DOT, DASHDOT,
  PHANTOM, BORDER, DIVIDE with acad.lin patterns, pattern lengths in mm - owner's choice.
- 2026-12-11 - Phase 1 split - 1a core model, transactions, .p2d v1; 1b canvas view,
  grid, pan/zoom, selection; 1c draw tools, snaps, restrictions, command line, cursor
  readout; 1d UI shell, property editor, layer list; 1e DXF import/export, autosave.
  Each part is committed when its tests pass - Claude's choice, smaller reviewable steps.

- 2026-12-11 - Phase 1: icons (replaces the QCAD icon decision above) - QCAD's LICENSE.txt
  states its icons are CC-BY-3.0, not GPL-3.0; the FSF lists only CC-BY 4.0 as GPL-3
  compatible. Owner's choice: Claude draws original SVG icons, licensed GPL-3.0-or-later
  with the project. The "To verify" note about QCAD CE icons is corrected below.

- 2026-12-11 - Phase 1: exclusive snap range - an exclusive snap mode (SE, SM, SC, ST, SI,
  SU, SB) searches 5x the snap radius; auto snap (SA) uses the radius (default 10 px)
  with priority end > intersection > middle > center > perpendicular > tangential >
  on entity > grid - Claude's choice: an explicitly chosen snap should find its target
  from farther away, as in QCAD. Not in SPEC.
- 2026-12-11 - Phase 1: lineweight on screen - every entity is drawn 1 px wide on screen
  in Phase 1; lineweight is stored, edited and exported. Weighted display comes with
  the display settings (Phase 12) - Claude's choice, SPEC does not say.
- 2026-12-11 - Phase 1: point selection - clicking selects entities; selecting single
  solver points is deferred to Phase 2 (constraints need it) - Claude's choice.
- 2026-12-11 - Phase 1: typed values in tools - CI: a plain number is the radius; AR:
  step 2 number = radius, step 3 number = end angle in degrees; LI: a plain number is
  the length along the cursor direction (SPEC 3.2) - Claude's choice for CI and AR.
- 2026-12-11 - Phase 1: LA/LH/LV - QCAD-style placement: options angle (LA), length and
  reference point (start, middle or end of the line), then one click places the line -
  Claude's choice following QCAD.
- 2026-12-11 - Phase 1: current layer - `settings.currentLayer` is stored in the .p2d file
  (format v1, no version change: it was part of v1 from the start) - Claude's choice.
- 2026-12-11 - Phase 1: status bar coordinates - with a tool active the status bar shows
  the snapped (and restricted) point; in select mode, with no snapping, it shows the raw
  cursor position - Claude's choice.
- 2026-12-11 - Phase 1: DXF export content - exported: entities on layers that are visible,
  not frozen, exportable and not construction, and that are not construction entities
  themselves; the count of skipped entities is reported. Layer colors and explicit
  colors are written as ACI (nearest ACI for hex colors, R12 has no true color) -
  Claude's choice following SPEC 14.
- 2026-12-11 - Phase 1: DXF units - when $INSUNITS is missing or 0 the user picks the unit
  (mm, cm, m, in, ft; default mm) in a dialog; export writes $INSUNITS = 4 (mm) -
  following ROADMAP "unit prompt".
- 2026-12-11 - Phase 1: autosave store - IndexedDB database "proper2d", one record; written
  every 2 minutes when the drawing changed since the last autosave, removed on save,
  New, Open and when recovery is declined - Claude's choice following SPEC 16.
- 2026-12-11 - Phase 1: UI state - `@preact/signals` removed again: it installs a global
  shouldComponentUpdate that skipped panels whose props did not change (all panels read
  the mutable editor). The shell re-renders from editor change events instead -
  Claude's choice after an e2e failure.
- 2026-12-11 - Phase 1: snap radius setting - Snap > Snap radius... sets it in screen pixels
  (2 to 50, default 10); it is an application setting kept for the session until the
  preferences dialog (Phase 12) stores it - Claude's choice.

### Phase 1 review (owner feedback 2026-12-11)

- 2026-12-11 - Layout - tool palette on the left (draw and constraint categories),
  property editor, layer list and later panels on the right; right-dock panels can be
  reordered by drag, hidden and collapsed, and the dock can be minimized - owner's
  decision, replaces the SPEC 3 default. CLAUDE.md and SPEC 3 updated.
- 2026-12-11 - Status bar - fixed-width fields for absolute X,Y, relative @dx,dy and
  polar relative @r<a (polar kept), so the text does not jump - owner's choice.
- 2026-12-11 - Decimals - display precision is per drawing (settings.precision, 0..8,
  default 3), set from a field in the status bar - owner's choice.
- 2026-12-11 - Right click - inside a tool right click finishes like Enter (QCAD style);
  with no tool active it opens a context menu whose items depend on the selection
  (selection actions, applicable constraints, common tools) - owner's choice.
- 2026-12-11 - Relative zero - moves to every point a tool places (the first point of a
  line becomes @0,0); in select mode a left click on the canvas moves it to the
  clicked point (auto snap applied) - owner's request.
- 2026-12-11 - Double click - selects all entities connected to the clicked one through
  shared points (and, for geometry without shared points, end points that coincide
  within POINT_EQ) - owner's request; "connected" interpretation is Claude's.
- 2026-12-11 - Selected entities - drawn in their own color, linetype and lineweight
  with a highlight halo and their nodes (end points, centers) as squares; nodes can be
  dragged. Before, selection was drawn red dashed, which hid layer color/linetype
  changes (the "layer settings have no effect" report) - Claude's fix.
- 2026-12-11 - Lineweight display - lines are drawn with their lineweight in mm at the
  current zoom, at least 1 px (replaces the earlier 1 px decision) - owner's report.
- 2026-12-11 - Selection info - the status bar shows the count, the total length of the
  selected lines, arcs and circles, and the angle between two selected lines - owner's
  request; to be refined after use.
- 2026-12-11 - Attach popup - when a drawn point snaps to an existing node, a small
  chooser offers the constraint for the joint (coincident by default; perpendicular,
  parallel/same direction, angle, tangent where they apply) - owner's request, first
  version, to be iterated.
- 2026-12-11 - Pattern tool (linear and angular) - planned with the arrays of Phase 4
  (grid and circular array), which need the copy/transform machinery - Claude's
  scheduling; the owner can move it earlier.

- 2026-12-12 - Second solver pass (SPEC 7.3) - always solve twice as the spec says;
  the committed-solve budget for a 500-constraint subsystem is relaxed from 50 ms to
  100 ms - owner: "relax the budget".
- 2026-12-12 - Constraint that makes an older one redundant or conflicting (e.g. Fix
  entity on a horizontal line) - the new constraint wins: the older ones it overrides are
  disabled (kept in the file, shown greyed in the Constraints panel, can be enabled
  again or deleted there); constraints get an optional `"enabled": false` key - owner.
- 2026-12-12 - Side panel order - Layers, Properties, Constraints, Parameters by default
  (still reorderable) - owner.
- 2026-12-12 - Dimension on determined geometry - added as a reference dimension with a
  message - owner: ok.
- 2026-12-12 - Dimension expressions - the label shows only the value (10 / 3 shows
  3.333); the editor opened by double click shows the full formula, which is kept -
  owner.
- 2026-12-12 - Distance between two lines - parallel lines give a line-line distance;
  non-parallel lines give an angle dimension instead; a point (line end, arc end, arc or
  circle center) and a line give the closest distance - owner. Midpoints of lines as
  dimension references need a new reference kind and are scheduled later (QUESTIONS).
- 2026-12-12 - Coincident - the first picked point moves onto the second - owner: ok.
- 2026-12-12 - Initial dimension value - the measured value rounded to the drawing's
  decimals - owner.
- 2026-12-12 - Nodes are selectable - clicking a node (end point, center) of a selected
  entity selects that point; constraint and dimension commands take selected points and
  entities - owner.
- 2026-12-12 - Command codes - K + letter for constraints, D + letter for dimensions.
  Typing the first letter (K, D, P) on the canvas opens a small list of the commands with
  that prefix and their keys, so the pairs are learned. P + letter places objects (PL
  line, PA arc, PC circle, PR rectangle, PP point); the QCAD codes (LI, AR, CI, RE, PO)
  stay as aliases - owner (P codes), Claude (aliases kept for QCAD users).
- 2026-12-12 - Auto point on object - for any new end point lying on an entity, however
  it got there - owner: ok.
- 2026-12-12 - File format - stays changeable (version 1, no migrations) until Phase 7
  ends; then it is locked and every change needs a version bump and migration - owner.
- 2026-12-12 - Area constraint (closed shape or circle) - wanted; scheduled after Phase 2
  (backlog item in ROADMAP) - owner idea, Claude's scheduling.

- 2026-12-12 - Midpoint of a line as a dimension reference - in Phase 5 (new reference
  kind in constraint records) - owner.
- 2026-12-12 - Switching a line H to V (new constraint wins, solver retry) - the line
  turns about its middle (length kept) - owner.
- 2026-12-12 - Key hint list - shown for every typed command prefix - owner.
- 2026-12-12 - Distance tool on a single circle / arc - diameter / radius - owner.

- 2026-12-12 - Desktop app Content-Security-Policy - `default-src 'self'`, scripts only
  from the app itself, but `'unsafe-eval'` allowed - the solver (planegcs, Emscripten
  embind) creates functions with `new Function` at run time and fails without it; the
  app loads no remote content, so only its own bundled code can use it. Found by the
  desktop smoke test (Claude, Phase 3).
- 2026-12-12 - Constraints that cannot follow a transform - disabled, not deleted
  (owner preference from Phase 2, SPEC 7.1); the dialogs say "Drop" as SPEC 6 does and
  explain that the constraints are disabled and can be enabled again (Claude, Phase 4).
- 2026-12-12 - Non-uniform scale or skew of circles and arcs - refused with a message,
  since they would have to become ellipses, which arrive in a later phase (Claude,
  Phase 4; open question below).
- 2026-12-12 - Which constraints survive a stretch or skew - parallel, midpoint, point
  symmetry, fix, fix entity and point on a line; all others are dropped (disabled) with
  the "Drop N orientation constraints" question, since stretch changes angles and
  lengths (Claude, Phase 4).
- 2026-12-12 - F5 / F6 - F5 rotates +90 (counterclockwise), F6 -90 (clockwise), about
  the selection box center (Claude, Phase 4).
- 2026-12-12 - MA and AE - MA (Align) asks for one of the six align modes; AE aligns two
  source points to two target points, optionally scaling (Claude, Phase 4).
- 2026-12-12 - Constraints between points that do not move - now checked: a constraint
  whose points are all fixed in a solve (pinned by a transform, or locked) is tested on
  its own; if it is broken, the solve is rejected. Before this, such constraints were
  silently skipped by the solver (also in Phases 2 and 3) (Claude, Phase 4).
- 2026-12-12 - Selection box handles - drawn 12 px outside the box so they never cover
  nodes or entity ends; a drag anywhere inside the box moves the selection (Claude,
  Phase 4).
- 2026-12-12 - Transform bar angle - the field shows 0 and turns the selection by the
  typed angle about the anchor (a selection has no stored angle) (Claude, Phase 4).
- 2026-12-12 - Copies and groups - copies made by MV / RO / arrays / Ctrl+D duplicate
  whole groups and the constraints among the copied entities; constraints to other
  geometry are not copied (Claude, Phase 4).
- 2026-12-12 - Click on an entity that is already selected - toggles the scale / rotate
  handles (SPEC 6) and keeps the selection; before Phase 4 it selected only that entity.
  To pick one entity out of a selection, press Escape first (or Ctrl+click to remove
  others) (Claude, Phase 4).
- 2026-12-12 - Window selection and groups - a window takes a group only when all its
  members are inside; a crossing selection takes it when any member is touched
  (Claude, Phase 4).
- 2026-12-12 - Stretching circles and arcs (W / H without lock, side handles, skew) - the
  user decides per drag: once ellipses exist (Phase 7) a stretch turns circles and arcs
  into ellipses and ellipse arcs, and holding a modifier keeps them circles. Until then a
  stretch is refused. The owner suggested Ctrl, but Ctrl already means "scale about the
  center" (LightBurn); the key is settled in Phase 7 (owner).
- 2026-12-12 - Nudge step - an application preference (kept with the window layout), not a
  drawing setting. Default Auto: the step is the minor grid spacing, which follows the
  zoom like the LibreCAD grid, so a house drawing nudges by metres and a part by
  millimetres. A fixed step can still be chosen (owner).
- 2026-12-12 - Polyline arc segments: bulge or center point? - each arc segment stores its
  center as a normal solver point and its direction (ccw flag); the bulge is computed for
  DXF. The center can be snapped, constrained and dimensioned like an arc center
  (deviation from SPEC 4.1 "stores its bulge") - reason: one model for solver and snaps,
  no hidden points created on demand (owner).
- 2026-12-12 - What do the shape tools make? - one closed polyline for RE, RS, R3,
  PG1-PG4 and PT (RE changes from 4 lines to a polyline); Explode XP gives separate
  lines - reason: as QCAD / LightBurn, one object to select and cut (owner).
- 2026-12-12 - Shape auto-constraints default - on (tool option can turn it off) (owner).
- 2026-12-12 - Polyline command code (QCAD PL is "place line" here) - PP if free, else Y:
  PP places a point, so the polyline tool is PY for now; command codes become adjustable
  in the shortcut editor (Phase 12) - owner.
- 2026-12-12 - DXF export of polylines while only the R12 writer exists - R12 has no
  LWPOLYLINE, so polylines are written as 2D POLYLINE with VERTEX bulges and SEQEND;
  LWPOLYLINE export comes with the R2000 writer (Phase 9). Import reads both - Claude.
- 2026-12-12 - Constraints when polylines are edited - vertices and segments that stay
  keep their ids, so their constraints stay; constraints on removed segments or points
  are removed (as on delete); a kept segment whose length changes (insert node, trim,
  simplify) gets its equal-length and midpoint constraints disabled, not deleted.
  Explode XP gives each line / arc the id of its segment, so constraints carry over;
  join OC reuses the ids the other way; fix-entity on a polyline becomes one per piece
  - Claude.
- 2026-12-12 - Delete node OD / remove nodes between OB - the two (or more) segments
  around the removed nodes become one line segment, also when one was an arc - Claude.
- 2026-12-12 - Escape in the polyline tool - Escape (like Enter) keeps what is drawn as an
  open polyline when it has at least 2 points; in arc 3 points mode it first drops the
  point on the arc. U undoes the last segment - Claude.
- 2026-12-12 - Solver and polyline arcs - a constraint component that holds an arc
  segment is always solved, so moving a vertex moves the arc's center with it and the
  segment stays an arc - Claude.
- 2026-12-12 - Constraints of polygons and stars - a construction circle (stars: two)
  around a shared center point, every corner on its circle, all sides equal to the first;
  rectangles get H/V (perpendicular / parallel when rotated), rounded corners tangent and
  equal radii. A shape that has its own constraints gets no global auto H/V (that made
  opposite hexagon sides redundant) - Claude.
- 2026-12-12 - Polyline state color - a polyline is fully constrained (green) when all
  its segments are, conflicting / redundant when any segment is - Claude.
- 2026-12-12 - Codes without a QCAD code - arc segments to lines ARCLINES; overlays VD
  direction, VS start point, VO draw order (View menu) - Claude.
- 2026-12-13 - Snapping while modifying - dragging a node, moving the selection, dragging a
  circle edge and the selection box handles snap like drawing does. Holding Ctrl turns
  snapping off everywhere. On the box handles "scale / rotate around the center" moves
  from Ctrl to Alt (changes the Phase 4 LightBurn-style key) - owner.
- 2026-12-13 - Rotating a constrained shape - points held during a transform are only
  temporary, so the redundancy check runs after the solve without them (five corners held
  on one circle looked redundant and the rotation asked to drop the constraints) - owner
  report, Claude fix.
- 2026-12-13 - Dimensions that do not constrain - the value box gets a "Measure only"
  checkbox; a measure-only dimension shows its value in parentheses, e.g. (10.24) - owner.
- 2026-12-13 - Smart dimension - plain D picks the dimension from what is clicked (one line:
  length, two parallel lines: distance, two lines at an angle: angle, circle: diameter,
  arc: radius, two points: distance); DA, DH, DV, DP, DL, DR, DD, DN force one type. On the
  canvas D shows the D list and Enter (or Space) runs D itself - owner (D), Claude (keys).
- 2026-12-13 - Dash spacing - a drawing-wide linetype scale and a per-entity linetype scale
  (as AutoCAD LTSCALE / CELTSCALE, written to DXF); dashes are never drawn solid when
  zoomed out, they keep a minimum size on screen - owner.
- 2026-12-13 - Groups as closed objects - idea: a group can be closed so its inner
  constraints are hidden and it acts as one rigid object that can be constrained to other
  groups; planned for the last phase (Phase 12, builds on Parts in Phase 8) - owner.
- 2026-12-13 - Constraints when tools cut entities (Phase 6) - same rules as the Phase 5
  polyline edits: the piece that keeps part of the entity keeps its id and so its
  constraints (the first piece that stays); other pieces get new ids; fix-entity is
  copied to every piece; pieces of a line that had constraints get "parallel" to the kept
  piece (with their shared cut points: collinear); pieces of an arc or circle share its
  center point; equal-length and midpoint constraints of a line whose length changes are
  disabled; removed parts take their points and the constraints on those points with
  them. Trim and extend put the new end "on" the limiting entity; trim both makes the
  corner one shared point; the new and moved ends are held during the solve - Claude.
- 2026-12-13 - Trim RM - the clicked part stays (QCAD); the limiting entity stays chosen
  for more trims until Escape. A line or arc that does not reach the limit is extended to
  it. A circle or closed polyline keeps the clicked part between two intersections.
  Extending moves the end point when only this entity uses it, else the entity gets a new
  end point (it leaves the shared corner) - Claude.
- 2026-12-13 - Codes without a clear QCAD meaning - AX auto trim draws a fence line: every
  part between intersections that it crosses is removed (an entity without intersections
  goes whole); D2 break out segment removes (or, with Remove = No, only cuts) the clicked
  part between the nearest intersections; B2 removes between two picked points (on a
  circle CCW from the first to the second); D3 cuts a gap of a given width centered on the
  click (default 2 mm); DI divides at the click (a circle at two clicks); MS splits the
  selected entities where they cross each other; CLR keeps the inside (option: outside)
  of a rectangle, on the selection or, when nothing is selected, on everything that can be
  changed; SS moves the solver points inside a window (selection or everything) - Claude.
- 2026-12-13 - Offset, round and chamfer (Phase 6) - OF offsets to the side of the click
  (one click, n copies at d, 2d ...); OH offsets through a point. Offsets are plain new
  geometry (no constraints). A polyline offset meets its corners (lines extended or
  trimmed); where offset parts do not meet, an arc around the corner joins them. RN adds
  the arc with "tangent" to both and a radius dimension; with Trim on, the arc ends are
  the trimmed ends (shared points); circles and closed polylines are not trimmed. On two
  segments of one polyline that meet, RN puts an arc segment in the corner and CH a line
  segment (line segments only). CH needs lines; it shares its ends with them and adds no
  dimensions - Claude.
- 2026-12-13 - PI in the command line - "pi" is also the constant 3.14159...: when the
  active tool takes a value it is the number, otherwise it runs the property painter (on
  the canvas P then I always runs it). Draw order MF / MB moves the selection to the end /
  start of the drawing's entity order (kept in the file). MD selects entities that repeat
  an earlier one (same geometry, also reversed); MZ selects zero-length ones; both work on
  the selection or, without one, on everything; Delete then removes them - Claude.
- 2026-12-13 - Line, arc and circle variants (Phase 6) - they draw plain geometry (no
  tangent or distance constraints, like QCAD; the usual auto constraints such as H/V and
  point on object still apply, as for the other draw tools). When several solutions exist
  (tangents, circles through points, Apollonius CT3) the one whose outline is nearest the
  cursor is previewed and a click draws it; a single solution is drawn at once. Tangent
  circles are solved numerically (every touching variant, Newton from several starts).
  LN is a line of the given length centered on the picked point, orthogonal to a line or
  tangent to a circle; LO goes from a point to its foot on a line; LR starts at the picked
  point on the line. Arc concentric with distance uses the code AO because AC is the
  circular array since Phase 4 - Claude.
- 2026-12-13 - Remaining snaps (Phase 6) - SR snaps to end, middle and center points and
  the quadrant points of circles and arcs. SD snaps at a distance from the nearer end along
  lines, arcs and open polylines; the distance is typed as snapdist=10 (default 10 mm).
  SN, SH, SY, SX, SO and PX are one-shot snaps: they run in front of the active drawing
  tool, build one point and give it to the tool (SN middle of two points; SH distance d from
  a first point towards a second; SY intersection of two entities with lines extended and
  arcs as full circles; SX the typed x and y; SO r and angle from the relative zero; PX X of
  the first point and Y of the second). PY stays the polyline tool (Phase 5): PX with the
  points in the other order gives Y/X, so there is no separate PY snap. SQ (lock snap) makes
  a one-shot snap start again for every point until Esc. EL rounds the angle from the base
  to elangle steps (default 15 deg) and the length to ellength steps (default 0 = free).
  RL locks the relative zero: clicks and tools do not move it and RZ is refused until RL is
  used again - Claude.
- 2026-12-13 - A commit that adds a dimension together with geometric constraints (RN, CH)
  disabled the new dimension or an older H/V as "conflicting" - the new-wins rule now never
  treats constraints of the same transaction as older, and ignores redundancy that only
  pinned points cause (judged again after the solve, as before) - Claude (bug fix).
- 2026-12-13 - Phase 7: which key keeps circles circles while stretching (Shift, Alt and
  Ctrl are taken)? - hold Shift+Alt while dragging; without it a stretch turns circles and
  arcs into ellipses and ellipse arcs. Typed W / H values always make ellipses - owner.
- 2026-12-13 - Phase 7 fonts - install opentype.js and bundle Liberation Sans / Serif /
  Mono, DejaVu Sans and the Hershey .jhf set from their official sources, each with its
  license file, listed in THIRD_PARTY.md - owner.
- 2026-12-13 - Ellipse storage and solving - center and major axis end are solver points,
  plus the ratio minor / major (<= 1; a larger second radius swaps the axes). PlaneGCS
  sees an ellipse with an auxiliary focus and an auxiliary opposite axis end aligned to
  the major diameter (the point-alignment pair gave one equation only) - Claude, Phase 7.
- 2026-12-13 - Spline storage - clamped NURBS (degree, knots, weights fixed; poles are
  solver points) plus optional fit points as plain coordinates. Fit points count only
  while they still produce the poles: once a pole is moved on its own (drag, solver) the
  spline is a control-point spline and NI / NA / NR refuse it - Claude, Phase 7.
- 2026-12-13 - Splines in the solver - sent as PlaneGCS B-splines only when a point lies
  on them; otherwise their poles are plain points. The wrapper adds 4 unconstrained
  end-point values per B-spline, which are taken off the DOF count - Claude, Phase 7.
- 2026-12-13 - Smooth joint (G1, KG) - a constraint on two curves (lines, arcs, splines,
  Bezier segments) sharing an end point: handle - node - handle collinear, handle
  perpendicular to the radius, or both centers and the node collinear. Like tangency it
  does not choose the side (a cusp also fits); the Bezier pen adds it at smooth nodes
  (option) - Claude, Phase 7.
- 2026-12-13 - Tangent with an ellipse - line and ellipse (arc) only (PlaneGCS tangent_le);
  circle-ellipse and ellipse-ellipse tangency are refused with a message - Claude, Phase 7.
- 2026-12-13 - Stretch details - polylines with arc segments are still refused (there is
  no elliptic polyline segment). Constraints on a circle turned ellipse that no longer
  fit (radius, diameter, equal, tangent to a non-line, smooth) are deleted after the
  constraints question; with Shift+Alt the radius takes the mean scale sqrt(|det|), the
  center follows and arc ends move onto the new circle - Claude, Phase 7.
- 2026-12-13 - Trim, extend, offset, fillet and chamfer on ellipses, splines and Bezier
  segments - not in Phase 7 (they report the entity cannot be cut); clip to rectangle
  keeps or removes such curves whole - Claude, Phase 7 (later phase if wanted).
- 2026-12-13 - Tool codes without a QCAD equivalent - BP Bezier pen, KG smooth joint. EP
  takes a typed number at the third step as the ratio (QCAD); a point gives the other
  radius - Claude, Phase 7.
- 2026-12-13 - DXF R12 export of ellipses, splines and polylines with Bezier segments (R12
  has no ELLIPSE / SPLINE) - skipped and reported in the export message until the R2000
  writer (Phase 9) writes them natively - owner.
- 2026-12-13 - DXF export of text - one R12 TEXT per line (height, angle, alignment, a
  STYLE per font) by default; an export option writes texts as curves instead (open /
  closed 2D POLYLINEs; R12 has no curves, so glyph Bezier pieces are flattened to lines
  within 0.01 mm) - owner (TEXT default), Claude (flattening, forced by R12).
- 2026-12-13 - DXF import of TEXT / MTEXT fonts - the STYLE font file names the font:
  SHX fonts with a Hershey counterpart (txt, simplex, romans, romand, romant, scripts,
  scriptc, italic, gothice, gothicg, gothici, greeks, greekc, cyrillic) map to the
  bundled Hershey fonts; other SHX files are single-line, TTF / OTF outline, both kept by
  name (missing fonts show the fallback, flagged). MTEXT formatting codes are dropped
  (plain text, \P line breaks kept); TEXT "aligned" / "fit" import as left aligned with
  a warning. A SPLINE with control points imports exactly (unclamped / periodic knots
  are clamped by knot insertion, same curve); a SPLINE with fit points only is
  interpolated with Proper2D's own method, which passes through the fit points but can
  differ from AutoCAD's curve between them - Claude, Phase 7.
- 2026-12-13 - Mirroring a text keeps it readable: the text's up direction follows the
  map and the glyphs are not mirrored; non-uniform scale changes the height by
  sqrt(|det|) - Claude, Phase 7.
- 2026-12-13 - Text in the solver - only its insert point is a solver point (constraints
  attach there); a text snaps by its insert point and is picked inside its box. Convert
  to curves (XP, like QCAD explode) gives polylines with line and cubic segments -
  Claude, Phase 7.
- 2026-12-13 - Font codes and storage - LF loads a font file, FY a system font; loaded
  fonts are stored in the drawing settings as references (name, kind, file / system,
  path) and loaded again on open (desktop: from the path; browser: system fonts only,
  else reported missing). Text height is the cap height; a line break is typed as \n
  in one-line fields - Claude, Phase 7.
- 2026-12-13 - Editing a part - both: double-click an instance edits the part in place
  (the part geometry shown where that instance sits, the rest of the drawing dimmed and
  locked; Finish / Esc writes it back and every instance updates); the right-click menu
  of an instance also offers "Edit in own view" (definition alone, base point at 0,0) -
  owner.
- 2026-12-13 - Browser library without the File System Access API - parts kept in
  browser storage (IndexedDB), zip import/export written with the browser's own
  compression streams, no new dependency - owner.
- 2026-12-13 - Part command codes - QCAD B codes: BC create part from selection, BI
  insert part, BE edit part, BL library panel, BR rename, BD duplicate, BX delete part,
  BU purge unused; explode stays XP - owner.
- 2026-12-13 - Part details - the base point is the part's origin; part content is
  stored solved for the default parameter values; an instance's override is an
  expression written with the drawing's parameters (e.g. `w / 2`). A part that should
  grow in one direction when a parameter changes needs a fix (or other anchor) in it: an
  unanchored part changes size around its least-squares middle. An instance moves and
  turns as a whole (its base point is its only node); a transform that is not
  uniform (skew, non-uniform scale) gives the instance the uniform scale sqrt(|det|) -
  Claude, Phase 8.
- 2026-12-13 - Explode instance - the part's parameters come along renamed to stay
  unique (`d`, `d_2`, ...); an overridden exposed parameter takes the override
  expression; dimensions of a scaled instance become `(expr)*k`; constraints between the
  instance's base / direction points and other geometry are removed - Claude, Phase 8.
- 2026-12-13 - Part edit session - editing (in place or own view) works on a copy of the
  part; Esc with nothing selected or "Finish editing part" writes it back as one undo
  step ("Edit part NAME") and every instance follows; an unchanged part writes nothing.
  Saving, opening and exporting finish the edit first. In place, the screen turns with
  the instance (its angle and mirror) so the part is drawn in its own coordinates where
  the instance sits; the other instances of the same part show the old definition until
  finished - Claude, Phase 8.
- 2026-12-13 - Library files and versions - a library is a folder tree of `.p2d` part
  files (folders = categories), the file name is the default path `category/name.p2d`.
  The source hash is the 64-bit FNV-1a of the file text. "Keep drawing copy" in Update
  from library records the current library hash, so the flag stays off until the file
  changes again. Updating a part from the library replaces its content and metadata
  (the name stays); parts nested in the file come in as copies (renamed when a different
  part of that name exists) - Claude, Phase 8.
- 2026-12-13 - Library storage - desktop: real folders, the list kept in the app's local
  storage, Rust commands lib_list / lib_read / lib_write refuse paths that leave the
  folder. Browser: the browser library (IndexedDB) is always there; a folder picked with
  the File System Access API is kept as a handle (the browser asks for access again
  after a restart). Zip: own writer / reader (deflate through CompressionStream, CRC-32,
  UTF-8 names, no zip64 or encryption); files that do not read as part files are skipped
  and reported - Claude, Phase 8.
- 2026-12-13 - Library panel - left dock tab "Library" next to "Tools" (BL toggles it):
  search box, tree (This drawing, each library and its category folders), thumbnails
  generated from the geometry (not stored), preview with the exposed parameters (empty =
  default) used by Insert, double-click and drag-and-drop. Import part file and the
  library commands are in the Part menu - Claude, Phase 8.
- 2026-12-13 - DXF R12 export of part instances - written as exploded geometry (R12 has
  no BLOCK / INSERT writer yet; Phase 9 adds the BLOCK option) - Claude, Phase 8.
- 2026-12-13 - Import layer name clash - the import dialog asks: merge into the existing
  layer (the drawing's layer settings stay; default) or rename the imported layer
  (`Cut (2)`) - owner.
- 2026-12-13 - DWG fixtures - small sample DWGs of several versions from the LibreDWG
  test data (GPL-3.0) in tests/fixtures/dwg; DWG read by `@mlightcad/libredwg-web` in a
  Web Worker - owner.
- 2026-12-13 - PDF import - done this phase if it stays simple: pdf.js, one page, vector
  paths only, text and images skipped and reported, loaded on demand - owner.
- 2026-12-13 - System clipboard - Ctrl+C / Cut also writes the copy to the system
  clipboard as `.p2d` text with its reference point; Ctrl+V reads the system clipboard
  (Proper2D text from another window, or SVG text) - owner.
- 2026-12-13 - DXF import details - HATCH boundaries are off by default (the import
  dialog offers them when the file has hatches; edge paths are joined into closed
  polylines, ellipse and spline edges come in as separate curves); SOLID / TRACE as a
  closed outline; paper space entities are skipped and counted. Named blocks the model
  space does not use come in as parts too (a DWG may hold only block definitions); anonymous
  `*` blocks and `_` blocks (arrow heads) only where used. ByBlock colors take the
  insert's color when exploded and become ByLayer inside parts (reported). Mirrored and
  upside-down texts come in readable (turned by 180 degrees). Linetypes match by name,
  else by a dash pattern proportional to a known one (1 % tolerance, e.g. CENTER2 ->
  CENTER with entity linetype scale 0.5) - Claude, Phase 9.
- 2026-12-13 - DXF R2000 export - LWPOLYLINE for polylines; polylines with Bezier segments
  are written as LWPOLYLINE runs for the line / arc parts plus one cubic SPLINE per Bezier
  segment (exact) unless the curve tolerance option turns them into polylines; true color
  (group 420) when a color is not an exact ACI color; lineweights rounded to the nearest
  DXF standard weight. R12 now writes ellipses, splines and Bezier polylines as flattened
  POLYLINEs (0.01 mm) instead of skipping them (replaces the Phase 7 skip, which was meant
  to last until the R2000 writer). BLOCK / INSERT export writes one block per part and
  per set of overridden parameter values (`Hole`, `Hole_2`, ...) - Claude, Phase 9.
- 2026-12-13 - SVG import - the document's view box bottom left comes in at 0,0, Y up;
  absolute width / height units give mm directly, pixel documents ask for the pixel size
  (96 per inch default). Circular arcs stay arc segments, a non-circular elliptic arc
  inside a path becomes cubic Bezier segments, whole `ellipse` elements (and circles under
  a non-uniform scale) become ellipses. Stroke color, else fill color, becomes the entity
  color; the current layer takes everything; `<g>` becomes a group (named by
  inkscape:label or id); `<use>` and symbols are expanded; text, images and unknown
  elements are counted and reported. Own small XML parser (io stays DOM-free) - Claude,
  Phase 9.
- 2026-12-13 - SVG / PDF / PNG export - the same entities as DXF (exportable layers, no
  construction, optional selection only), part instances exploded, texts as their glyph
  outlines, points left out. White (ACI 7) is drawn black on white paper (SVG, PDF, PNG on
  white or transparent), as CAD programs plot it; a black PNG background keeps it white.
  SVG: margin of half the widest line so strokes stay inside, layer groups with Inkscape
  layer attributes, lineweight 0 as 0.01 mm. PDF: own writer (no dependency), one page,
  arcs as cubic Beziers of at most 45 degrees (error under 1e-5 of the radius), lineweights
  in true mm on paper at any scale, clipped to the margins, automatic orientation follows
  the drawing's shape, dimensions (when asked) drawn with their value labels in
  Helvetica; images come with Phase 10. PNG: DPI (1:1) or the longer side in pixels,
  at most 16384 px per side, DPI stored in the file (pHYs), anti-aliasing off = every
  pixel either covered or background (50 % threshold) - Claude, Phase 9.
- 2026-12-13 - PDF import - paths of the chosen page with the full transformation (forms
  too), filled and stroked paths both come in (fills as closed polylines), clip paths do
  not; stroke color, else fill color. pdf.js and its worker are separate chunks loaded on
  first use - Claude, Phase 9.
- 2026-12-13 - Import dialog - one dialog per import: "Import into" current drawing (default)
  or new drawing (asks about unsaved changes first), plus only the questions the file
  needs (unit, same layer names, blocks as parts or explode all, hatch boundaries, SVG
  pixel size, PDF page). DWG files are converted by LibreDWG to DXF text in a Web
  Worker and then read like DXF; LibreDWG's non-critical errors are shown as a warning -
  Claude, Phase 9.
- 2026-12-13 - System clipboard details - the text is a complete `.p2d` document of the
  selection with the reference point moved to the origin (constraints among the copied
  geometry, the parameters they use, layers, groups and used parts come along). Pasting
  it, or SVG text, starts a paste tool with the content's origin at the cursor (SVG:
  lower-left corner of its view box); it goes in like an exploded part instance
  (layers by name, parameters renamed to stay unique). Text this window wrote itself
  pastes from the internal clipboard as before. Ctrl+V uses the browser's paste event
  (no permission prompt); the Paste menu item and toolbar button read the clipboard
  through the Clipboard API - Claude, Phase 9.
- 2026-12-13 - Phase 8 explode fix - exploding an instance with a polyline that has arc
  or Bezier segments kept the part's point ids for arc centers and handles (found by the
  Phase 9 block import tests); fixed - Claude, Phase 9.
- 2026-12-13 - Auto trace engine - own TypeScript port of upstream Potrace 1.16
  (GPL-2.0-or-later, compatible) run in a Web Worker, instead of a WASM package: the npm
  Potrace WASM packages say only "GPL-2.0" and return SVG text. SPEC 12 changed from
  "Potrace (WASM)" accordingly - owner.
- 2026-12-13 - Linked images - only the desktop app offers Embed or Link (the path is
  stored and the image read again on open; a missing file shows a placeholder); the
  browser always embeds - owner.
- 2026-12-13 - Images layer - the insert dialog has "Layer: current / Images"; the last
  choice is remembered by the app (browser storage), not in the drawing; it moves to the
  preferences in Phase 12 - owner.
- 2026-12-13 - Image model - an image is a corner point plus two edge vectors (width and
  height edges), so move, rotate, scale, mirror and skew map it exactly; the pixel data
  lives in a drawing-level images table shared by copies, and only data still used is
  saved. Images cannot go into parts; DXF export leaves them out (reported as skipped)
  - Claude, Phase 10.
- 2026-12-13 - Image size - placed at the resolution in the file header (PNG pHYs, JPEG
  JFIF, BMP), else 96 dpi; Ctrl+V pastes at that size without a dialog. PNG and JPEG
  are stored as they are; BMP and WebP are converted to PNG. Only PNG and JPEG can be
  linked - Claude, Phase 10.
- 2026-12-13 - Image picking and display - a click inside an image picks it, with the
  lowest priority (geometry over it wins); the frame is drawn only when the image is
  selected or under the cursor; a locked image cannot be picked. Snapping never uses
  images (also not their corners) - Claude, Phase 10.
- 2026-12-13 - Manual tracing - Image > Set up manual tracing locks the selected images
  and sets them to at most 50 % opacity; Image > Unlock images unlocks all and selects
  them - Claude, Phase 10.
- 2026-12-13 - Auto trace input - traces the raw pixels (transparent counts as white),
  not the display adjustments; threshold "auto" uses Otsu's method. Arcs are fitted to
  Bezier pieces within 0.25 px (world size). The dialog sits at the right edge so the
  preview stays visible - Claude, Phase 10.
- 2026-12-13 - Images in PDF / PNG export - included by default ("Images: Include"), the
  option shown only when the drawing has images. In PDF an unadjusted, opaque JPEG is
  embedded as it is; other images as zlib RGB with an alpha mask - Claude, Phase 10.
- 2026-12-13 - Owner feedback becomes Phase 11 - the owner's notes from drawing a
  laser-cut layout (valas.dxf) form a new Phase 11 "Usability", done before the boolean
  operations. Boolean operations and analysis move to Phase 12, Polish to Phase 13.
  Entries above that say "Phase 11" or "Phase 12" use the old numbers (now 12 and 13)
  - owner.
- 2026-12-13 - DXF import unit - the import dialog always shows the unit, preset to the
  file's $INSUNITS, with the resulting size; QCAD wrote centimetres into a drawing made
  in millimetres - owner.
- 2026-12-13 - On-canvas value boxes - the angle of a line or polyline segment is
  measured from the X axis by default; a toggle switches to relative to the previous
  segment - owner.
- 2026-12-13 - Handle modes - the cursor changes per handle (move, scale, skew, rotate,
  rotation center), and rotate mode draws round arc-arrow handles instead of squares
  - owner.
- Left pane: a click on a drawing category (point, line, arc, circle, ellipse, spline,
  polyline, shape, text) opens it and starts its last used tool, else its first (Line
  from 2 points). Constrain, Dimension and Modify only open, since their tools act on
  the selection at once - Claude, Phase 11.
- A click inside the selection box on another (unselected) entity still selects that
  entity; only a click on empty space or on the selection switches scale / rotate -
  Claude, Phase 11.
- Unticking "Measure only" keeps the value box open for a new value (Enter applies it);
  with the value unchanged it makes the dimension driving again - Claude, Phase 11.
- Scale by factors is its own command (Modify menu, palette, transform bar button), next
  to SZ, which stays the interactive scale - Claude, Phase 11.
- The Groups panel sits after Layers; older saved layouts get it at the end, shown -
  Claude, Phase 11.
- Value boxes: digits, '.', '-', '+' or '(' typed on the canvas go to the first box (Tab
  too); letters still build commands. Text in a box that is not a value (a coordinate,
  an option letter) goes to the command line on Enter. Between radius and diameter the
  box typed last wins. The arc end angle is absolute (from the X axis). The cursor
  readout hides while the boxes show the same values - Claude, Phase 11.
- Dialog text fields use the dark field style (they were white with pale text) -
  Claude, Phase 11.
- Area dimension (DQ) on circles, ellipses and closed polylines; arc length (DC) on arcs
  and polyline arc segments (Arc length is listed in the Dimension menu for Phase 12).
  PlaneGCS has no area primitive: a circle's area is solved as its radius; other shapes
  are fitted by an outer loop that pulls the free points along the area gradient and
  then checks the plain solve. Each area dimension takes one degree of freedom. An area
  dimension on a polyline that is opened or exploded is removed - Claude, Phase 12.
- Scaling scales area dimensions by the change of area (|det|) - Claude, Phase 12.
- Boolean operations (OW, Modify menu): union, subtract, intersect, exclude (XOR) of
  selected circles, ellipses and closed polylines. Results are closed polylines with the
  exact lines and arcs, or circles; ellipses and Bezier segments become lines within the
  tolerance asked in the dialog (default 0.01 mm). Subtract asks for a click on the shape
  the others are taken from. The result takes the attributes of the first shape; the
  originals are replaced unless "Keep them" is chosen, and their constraints are dropped
  with a count in the log - Claude, Phase 12.
- Auto-constrain (KA, Constrain menu) works on the selection or, with none, the whole
  drawing: merges end points (0.01 mm), horizontal / vertical (1 deg), tangent at smooth
  line-arc joints (1 deg), equal radius (0.001 mm); each with its own switch and
  tolerance, marks on the canvas while the dialog is open. Constraints the solver finds
  conflicting or redundant are left out and counted - Claude, Phase 12.
- Info codes: IO position, IV position relative to the relative zero, IL polar from the
  origin, IT polar from the relative zero, IP distance, IE entity to point, IN entity to
  entity, IA angle between lines (acute and the other), IS total length of the selection
  (texts, images and points are skipped), IR polygon area (Enter ends), IC circle area or
  an arc's sector and segment areas, II polyline area (an open one is closed by a straight
  line). Results go to the command log - Claude, Phase 12.
- Select codes: TP polygon (entities fully inside), TC contour (click an entity; with a
  selection it extends it, as before), TX intersected (a line by two points), TL layer,
  TF color, TY same type (all from a clicked entity, or from the selection when there is
  one), TS store / TU use selection (for the session, not saved). They add to the
  selection - Claude, Phase 12.
- Layer codes: YZ freeze all / YW thaw all, YK lock all / YN unlock all (the appendix
  lists the codes without the pairing). Freeze all, lock all and show only current keep
  the current layer and its parents usable; hide all hides every layer - Claude, Phase 12.
- Sublayers: hidden, frozen, locked, not exported and construction are inherited from the
  parents; color, linetype and lineweight are not. Deleting a layer moves its sublayers to
  its parent. A new sublayer is named "<parent> sub" and becomes current - Claude, Phase 12.
- Layer states are saved in the drawing (settings.layerStates, .p2d version 4) and
  remember visible, frozen and locked of each layer. Duplicate layer (YY) copies the
  entities too. Purge (YP) keeps layer 0, the current layer and its parents, layers with
  used sublayers and layers whose name a part uses - Claude, Phase 12.

### Phase 13 (owner answers 2026-12-14)

- 2026-12-14 - Closed groups - outside constraints may attach to any member geometry
  (point, line, arc, circle); the closed group is one rigid body (move and rotate, 3 DOF).
  Its inner constraints are hidden but still shape it: a parameter change solves the
  inside first, then the group is placed - owner.
- 2026-12-14 - Display unit (mm / inch) and angle precision are drawing settings, saved in
  the file (.p2d version 5); the preferences dialog has Application, Drawing and
  Shortcuts tabs - owner.
- 2026-12-14 - Inch drawings - everything typed or shown as a length is in inches:
  coordinates, readouts, transform bar, properties, and dimension and parameter values
  used as lengths. Internally all stays mm. Switching the unit converts plain-number
  dimension values so the shapes stay; dimensions that use parameters are listed first,
  because they change size - owner.
- 2026-12-14 - Optional Phase 13 items (parameter sets / CSV) and the appendix items mapped
  to Phase 13 (draft mode, stored views, new from template, box / dovetail joints) are not
  built in this phase: the owner did not choose them - owner (question left unanswered).

### Phase 13 (Claude)

- Shortcuts: a binding is a key combination with Ctrl or Alt, or a function / named key
  (F1..F12, Delete, Insert, Home, End, PageUp, PageDown, Backspace). Single letters,
  digits and Shift+letter stay for two-letter command codes and values. Esc, Enter,
  Space, Tab, the arrows and Ctrl+V are fixed (shown in the editor, not editable). One
  combination runs one command, a command may have several; setting a combination that
  another command has takes it from that command, and the note says so. Menus show the
  first binding - Claude, Phase 13.
- Application preferences (snap radius, join tolerance, nudge, auto-constraints, autosave
  interval, image layer, icon size, theme colors, export defaults, shortcuts) are stored
  in browser storage under `proper2d.prefs.v1`, read field by field so a bad or old value
  falls back to its default alone. They are not in drawings and not undoable. Join
  tolerance and nudge step are in mm whatever the drawing's unit - Claude, Phase 13.
- Drawing preferences (unit, length and angle decimals, grid) are one undoable step. The
  content of parts is always mm; an inch drawing's adaptive grid steps are 1, 2, 5 x 10^n
  inches - Claude, Phase 13.
- Theme: when the background is light, white (ACI 7) entities are drawn black, as other
  CAD programs do; the stored color stays white - Claude, Phase 13.
- Closed groups: the group keeps one number, `rot`, its turn since it was closed. Inner
  constraints are solved in the group's own frame (turned back by `rot`), then the group
  is placed as a rigid body (distance and angle primitives from an anchor point). After
  any move, drag or transform the new `rot` is fitted from the old and new member points.
  A mirror converts the inner horizontal / vertical constraints like any transform, so the
  frame has no mirror flag. A closed group can be moved, rotated, mirrored or scaled
  uniformly; stretching is refused. Opening a turned group converts its inner horizontal /
  vertical constraints to world axes (quarter turns) or disables them, with a message.
  Edit inside (double-click) shows the inner constraints again - Claude, Phase 13.
- Performance: a uniform-grid spatial index (`src/core/spatial.ts`) built from the
  drawing's change log serves hit tests, box selection, snapping and view culling. Time
  budgets (SPEC 17) are checked by `npm run test:perf` (Node: `tests/perf`; browser:
  Playwright tests tagged `@perf`), one test at a time; `npm run ci:full` runs it after
  the other checks. The GitHub workflow runs `npm run ci` without it, because shared CI
  machines are slower than the mid-range PC the budgets are for.
  The unit and e2e suites no longer check times (they run many files in parallel); the
  unit test timeout is 20 s for the tests that start Python - Claude, Phase 13.
- Known limitation: while a part is being edited, autosave keeps the main drawing only;
  the part's unapplied changes are not in the recovery file - Claude, Phase 13.

### Phase 14 (owner answers 2026-12-14)

- 2026-12-14 - Phase 14 builds both owner ideas: the key tree (with the same grouping in
  the palette and option dialogs with live preview) first, then Help > Check for updates
  - owner.
- 2026-12-14 - The roadmap boxes that wait for the owner's manual checks (Phase 3
  installers and file association, Phase 9 DXF in LightBurn) stay open and are not part
  of Phase 14 - owner.
- 2026-12-14 - Key tree: the grouping of `docs/KEYTREE.md` is built as written. On the
  canvas, letters always drive the key tree (no preference to go back to typing codes
  there); two-letter codes still work in the command line. This replaces the pending
  keys of 2026-12-12 (D, K, P listing their codes on the canvas). The tree letters are
  fixed in Phase 14; Ctrl / Alt / function-key shortcuts stay editable - owner.
- 2026-12-14 - Updates are checked only from Help > Check for updates, never on their own
  at start - owner.
- 2026-12-14 - The tool palette's categories and sections are derived from the key tree
  paths (one source); each tool shows its letters. Menu items without a shortcut show
  their key path (M T R) - Claude, Phase 14.
- 2026-12-14 - Option dialogs are not modal: the canvas stays usable (points can still
  be picked) and the dialog fields are the tool's options, so the options bar and the
  dialog show the same values. A valid value goes to the tool at once and the preview
  follows; OK applies. Defaults: move 0, 0; rotate 45 degrees; scale 2; mirror axis 90
  degrees; all about the selection center; circular array center below the selection.
  Copies: delete original = move, keep original = 1 copy, multiple = n copies, each
  repeating the step from the previous one (as QCAD). The preview shows at most 50
  copies. QCAD's "use current layer and attributes" is not built - Claude, Phase 14.
- 2026-12-14 - Updates use the Tauri updater: latest.json of the latest GitHub release,
  installers signed with a key whose private half only the owner holds (GitHub secret
  TAURI_SIGNING_PRIVATE_KEY); the public key goes in tauri.conf.json. Signed versions are
  required (no downgrade by a crafted latest.json). Windows installs in passive mode.
  Without the public key the app says it cannot check, and the release workflow builds
  unsigned installers as before. Unsaved changes are asked about before the restart -
  Claude, Phase 14.

### Phase 15 (owner test notes on 0.1.0, answers 2026-12-15)

- 2026-12-15 - Aim: the user interface is logical, one meaning per key, modifier and
  gesture everywhere - owner.
- 2026-12-15 - Ctrl = snapping off everywhere; Ctrl+click no longer toggles the selection
  (Shift does the same job) - owner.
- 2026-12-15 - Part selection box: a plain drag scales evenly; Alt held changes the
  proportions (non-uniform scale / skew) - owner.
- 2026-12-15 - Double-click edits. Lines, arcs and circles: select the connected chain
  and show its vertices to drag. Polylines, curves, shapes: vertices to drag. Part: part
  editing. Text: a text dialog (text, font, height, alignment) - owner.
- 2026-12-15 - Trim, extend and intersect (as Alibre) are the trim tools. Trim both,
  lengthen / shorten, auto trim (fence), split at intersections and break out are hidden
  (code kept) until the owner decides whether they are needed - owner.
- 2026-12-15 - Every push to GitHub raises the version number, so progress can be
  tracked: the patch number for each push (0.1.1, 0.1.2 ...), the minor number when a
  phase is finished (0.2.0). A release (tag v*) is made only when the owner asks - owner
  (version rule), Claude (numbering).
- 2026-12-15 - Offset: dialog with ghost preview, other side, gap type and "pick distance
  from the drawing"; offset through point dropped for now - owner.
- 2026-12-15 - Fillet by two distances: it starts at distance 1 on the first line and ends
  at distance 2 on the second, an elliptic arc tangent to both; equal distances make the
  normal round fillet - owner.
- 2026-12-15 - Modifiers: Shift+click adds or removes; Shift = 15 degree steps while
  drawing and moving; Shift+wheel and sideways scrolling pan; the "keep circles round"
  key combination is a switch in the transform bar - Claude, Phase 15.
- 2026-12-15 - F5 / F6 stay as the rotate keys and never reload the page. Alt+N / Alt+W are
  new / close keys that also work in a browser tab - Claude, Phase 15.
- 2026-12-15 - Interface size default 115 %. The arrow keys step by the grid - Claude,
  Phase 15.
- 2026-12-15 - .p2d version 6: `distort` of a part instance and the `angx` dimension. A
  skewed part is exploded in DXF, which has no skewed inserts. A part is edited in place
  with its own proportions - Claude, Phase 15.
- 2026-12-15 - The points of an entity show (and can be picked) only after a double-click;
  Esc goes back to the box. Leave group goes one level out, as Esc does - Claude, Phase 15.
- 2026-12-15 - The canvas is dark blue while a group or a part is edited. Deleting a
  library file asks first - Claude, Phase 15.
- 2026-12-15 - Right-click menu: what fits the selection, then the key tree's groups with
  the same letters - Claude, Phase 15.
- 2026-12-15 - Typed values become dimensions however they are confirmed, also for circles
  and rectangles. New dimension "Angle from X axis"; along an axis a horizontal or vertical
  constraint is used instead. When the values contradict the drawing, the geometry is
  drawn without them, with a message - Claude, Phase 15.
- 2026-12-15 - Trim removes an entity without crossings whole; new ends stay on what cut
  them. Extend works on lines, arcs and open polylines, not yet on splines and elliptic
  arcs; a driving length becomes a measured one, else the other end would move. The hidden
  tools still run by their typed codes - Claude, Phase 15.
- 2026-12-15 - Chamfer and two-distance fillet keep the corner as a construction point with
  a distance dimension to each end. In a polyline the elliptic arc is made of Bezier
  segments - Claude, Phase 15.
- 2026-12-15 - Offset: entities that meet end to end are offset as one chain; corner types
  sharp (default), round, flat. OK leaves the tool, as in the other dialogs - Claude,
  Phase 15.

### Phase 16 (owner test notes on 0.2.0, answers 2026-12-15)

- 2026-12-15 - The text input bar goes; a message line stays, without typing and without a
  list of given commands. What is typed in the bar now moves next to the cursor or to a
  dialog - owner.
- 2026-12-15 - One drawing tool for lines, the polyline; a single line is a polyline with
  one segment, and every line tool works on polyline segments - owner.
- 2026-12-15 - `name=value` in a value box only adds a parameter. A name already in use
  turns the text red and Enter gives a message; values are changed in the Parameters
  panel - owner.
- 2026-12-15 - Horizontal, vertical, angle, relative angle, parallel, tangent and
  orthogonal lines are hidden (code kept); the bisector stays - owner.
- 2026-12-15 - Tool options move from the top bar next to the cursor or to a dialog. The
  X, Y, W, H, Angle bar of the selection stays for now - owner.
- 2026-12-15 - A double-click on an image, also a locked one, selects it and opens its
  properties dialog, where it is locked and unlocked - owner.
- 2026-12-15 - Drawing that starts at the open end of a polyline continues it - owner.
- 2026-12-15 - Moving an object does not change the shape of any object - owner. Read as:
  sizes of circles, arcs and ellipses hold; connecting lines turn and change length.
- 2026-12-15 - Tab with a selection: connected objects, then the ones crossing them, then
  the ones connected to those, and so on until nothing new is found; then back to the
  original selection. No selection and no focus: nothing. In a field Tab moves to the
  next field - owner.
- 2026-12-15 - Double-click on a line or curve of any type selects everything connected to
  it and shows the vertices; connected pieces are treated as one polyline - owner.
- 2026-12-15 - Category symbols of the tools pane do not change; groups have symbols that
  open their tools; no horizontal scroll bar anywhere in the pane - owner.
- 2026-12-15 - X and Y axes as infinite construction lines and a selectable origin, with
  switches in the application and drawing preferences - owner.
- 2026-12-15 - Smart dimension stays on until it is ended. Read as: all dimension tools -
  owner.
- 2026-12-15 - Symmetric: the axis, then the object that stays, then the one that becomes
  its mirror image, both of the same type; no symmetry about a point. Afterwards both can
  be moved and changed, the other one follows - owner.
- 2026-12-15 - Smooth joint is no command of its own any more: Tangent makes it where two
  curves share an end point. It can come back if it is missed - owner.
- 2026-12-15 - Layer rows show only the current mark, show / hide and lock; everything else
  is in a dialog (double-click), Delete is beside Add - owner, after QCAD.
- 2026-12-15 - A moved line keeps its length - owner. Read as: and its direction.
- 2026-12-15 - Several files in tabs, with copy and paste between them: a phase of its own
  (17), after Phase 16 - owner.
- 2026-12-15 - The status bar names the selected objects and constraints - owner.
- 2026-12-15 - One Measure tool replaces the 12 Info tools (hidden, code kept) - owner.
- 2026-12-15 - Object numbers: the present ones are shown (short, unique in the file) instead
  of random codes as in Altium; a number is never used twice - Claude's proposal, asked for
  by the owner.

### Phase 16 (Claude)

- 2026-12-16 - Nothing is constrained to the origin or the axes by itself while drawing.
  Axes off: not shown and not usable, constraints on them stay.
- 2026-12-16 - Objects selected first, then a dimension command: it applies once. Started
  without a selection it stays on.
- 2026-12-16 - The bisector constraint has no command of its own; the line is a polyline
  with one segment.
- 2026-12-16 - Images are no snap targets. Image dialog: a locked image is left unselected.
  "Unlock all objects" replaces Unlock images.
- 2026-12-16 - A move keeps connected circles, arcs and ellipses where they are and lets the
  lines follow; they move along only when needed. A move that breaks constraints never asks,
  it stops with a message.
- 2026-12-16 - A locked object's points and sizes are fixed for the solver; a change that
  would move it is refused.
- 2026-12-16 - Tab keeps the vertices shown when they were shown. "Select contour" is called
  Select connected.
- 2026-12-16 - Continuing a polyline from its start turns it around; a click on the first
  point closes it. Free ends attract from 1.5 snap radii, with auto snap only. The kept half
  of a cut segment keeps its constraints.
- 2026-12-16 - Slots are always constrained. Both sides share their center, a circular slot
  follows the cursor both ways, and a typed sweep adds construction lines.
- 2026-12-16 - Digits open the boxes of the step, `@` measures from the last point, a comma
  goes to Y. With no tool a digit asks for an object's number. The snap values that were
  typed are in a dialog (N V).
- 2026-12-16 - T opens the letters of the active tool; they are on its card. A parameter
  made in a box is an undo step of its own.
- 2026-12-16 - Right-click menu: digits 1 to 9 pick the entries for the selection, letters
  the key tree. A press that closes the menu or the key panel does nothing else.
- 2026-12-16 - Polyline editing is a group of Modify in the tools pane (M P), as in the key
  tree.
- 2026-12-16 - Measure: I in the key tree, and in the Dimension menu. The first object shows
  the area of its closed outline as well; parallel lines are measured across.
- 2026-12-16 - The delete button of the Layers panel deletes the current layer (a click on a
  row makes it current). Layer 0 cannot be deleted, renamed or given a parent.
- 2026-12-16 - The area of a selection is shown when the pieces make one closed outline;
  several outlines together give none.
- 2026-12-16 - Fonts of the computer: listed at the start in the desktop app; a browser asks
  when the font list is opened first. A symbol font is written in the normal font. Font
  collections (.ttc) are not read. Load system font is gone.
- 2026-12-16 - A dialog that is higher than the window scrolls between its title and its
  buttons.
- Round line ends and corners are drawn only for lines wider than 2 px on the screen: on thin
  lines they do not show, and they took about a quarter of the frame rate with many part copies.

### Phase 19 (planned)

- 2026-12-17 - The eyes for dimensions and constraints are per layer - owner.
- 2026-12-17 - Menus show the tools' symbols; no picture at the cursor for now - owner.
- 2026-12-17 - In the dimension between two circles "middle" is the middle between their
  centers (Alibre's picture) - owner.
- 2026-12-17 - Typed values become dimensions for all objects by default, the corner radius
  too - owner.
- 2026-12-17 - Enter in a value box does what a left click does: it places the object. A right
  click ends the tool, as now - owner.

### Phase 19 (built; Claude's choices while building)

- 2026-12-17 - Smart dimension: beyond the highest and the side at once, the way the cursor is
  further out wins. Level and plumb lines always give their length. Enter still puts the
  dimension at its usual place, so nobody has to unlearn it.
- 2026-12-17 - A dimension to the edge of a circle keeps the radius where it can: the circle
  moves, it does not grow.
- 2026-12-17 - Around one center (a ring) the dimension goes to the side of its label.
- 2026-12-17 - On a rectangle with round corners the typed width and height go from side to side
  (the straight part of a side is shorter).
- 2026-12-17 - Changing the radius, length or angle in the property editor changes the dimension
  that holds it, if there is one; otherwise typed values could not be changed there any more.
- 2026-12-17 - Auto-constraints leave out new construction lines between points of other new
  objects (the center line of a slot): they would be redundant.
- 2026-12-17 - Eyes of a layer: a dimension between two layers is shown when both show theirs; a
  sublayer follows its parents; a selected one is always shown, so that it can be edited. PDF
  export leaves hidden ones out. File format version 8 (`dims`, `cons` of a layer, and the
  dimensions to circle edges).
- 2026-12-17 - Pattern keeps the letter C (M C G, M C C): letters do not change, and P is
  Polyline. The arrays moved from the Arrange menu to the Modify menu, so that both places agree.
- 2026-12-17 - The menu bar has the symbols too. 83 were drawn new (GPL, as the others). The
  choices of a running tool (T) have no symbols.
- 2026-12-17 - Right pane: near the upper or lower edge of a panel a dropped one gets its own
  place, elsewhere it becomes a tab. The + dialog lists all panels with check marks. The library
  is hidden at first; P L P or + shows it. A panel command shows a panel that is behind a tab,
  and hides it only when it can be seen.
- 2026-12-17 - Constraints are deleted with the bin as well, as parameters are.

### After 0.4.0 (2026-12-17)

- 2026-12-17 - Properties has a color list as in QCAD - owner. "By block" is left out: a part's
  objects on layer 0 that are by layer follow the color of the part already. The colors are those
  of the ACI table, so DXF R12 keeps them. An ACI number from a DXF file is shown by its name.
- 2026-12-17 - Auto snap finds the X and Y axes - owner. A grid point on an axis comes before any
  other place on it, so that round values stay easy. Snapping does not tie anything to the axes
  (decision of 2026-12-16 stays).

### Simplify with an allowance (2026-12-18)

- 2026-12-18 - Modify > Polyline > Simplify (M P M) asks for an allowance and fits the polyline
  again - owner. The fields: allowance (default 0.05 mm), result (lines only / lines and arcs, the
  default / curves), corner angle, smooth joints, keep the original. Allowance 0 does what
  Simplify did before. The new path shows on the canvas while the dialog is open - owner.
- 2026-12-18 - How it is fitted - Claude. Old arcs and curves are cut into points first (a tenth of
  the allowance); the rest of the allowance is for the fit, and the largest difference is measured
  both ways (old to new, new to old) along the shapes. Lines: Douglas-Peucker. Lines and arcs:
  from each point the longest line or arc (through the middle or the farthest point) that stays
  within the allowance. Curves: least-squares cubics, split at the worst point (Schneider).
- 2026-12-18 - A corner is where the path turns more than the corner angle (default 30 deg)
  within twice the allowance - Claude. The window keeps the wobble of a traced outline from
  making corners everywhere. The new path keeps those points; a closed path without corners is
  fitted as one ring.
- 2026-12-18 - Smooth joints make pairs of arcs (biarcs) that leave and arrive the way the old path
  goes there, so the arcs meet without a kink; this gives about twice the pieces of free arcs. A
  pair is not used for one old segment (that would add pieces): a kink stays there. Curves are
  always smooth between corners. Default on - Claude.
- 2026-12-18 - Constraints on the old polyline, its segments or vertices go with it; the note in
  the dialog says how many. With "keep the original" the new polyline is added beside it with the
  same layer, color, line type and weight - owner (the note), Claude (what is kept).
- 2026-12-18 - The values are remembered while the program runs, not in the file or the settings
  - Claude.
- 2026-12-18 - A polyline without constraints is not sent to the solver - Claude, after the owner
  could not move or edit a simplified outline. The solver's memory is fixed at about 21 MB; a
  polyline of about 150 arc segments or more made it run out, and after that it could not be used
  until the program started again. Now a moved vertex takes the centers of its arc segments along,
  each arc keeping its sweep; a moved center slides along the middle line of its chord; nothing else
  moves. A polyline with constraints is solved as before.
- 2026-12-18 - A solver that runs out of memory is loaded again; the change that needed it is not
  made and its message says so - Claude.
- 2026-12-18 - Explode is in the right-click menu of polylines and texts - owner (did not find it).

## File tabs (Phase 17, 2026-12-20)

- 2026-12-20 - Tabs above the drawing, one per file, always shown (also with one file), as in
  VS Code: a click shows a tab, the x or a middle click closes it, + makes a new drawing; a dot
  in place of the x marks unsaved changes - Claude.
- 2026-12-20 - New always makes a new tab. Open makes one too, except that a tab nothing was done
  in (no file, nothing drawn, no undo) takes the file; a file that is open already (the same path,
  case and slashes ignored) is shown in its tab, not opened twice - Claude.
- 2026-12-20 - New drawings are named untitled.p2d, untitled-2.p2d ... (the first name no tab has).
- 2026-12-20 - Each tab keeps its drawing (with its undo), file, view (with Previous view),
  selection and relative zero. A part being edited is finished before another tab is shown, as
  before file actions; the print preview closes.
- 2026-12-20 - Closing a tab with unsaved changes shows it and asks; afterwards the tab that was
  shown before comes back. Closing the last tab leaves an empty untitled drawing (there is always
  one tab). Quit and closing the window ask about each unsaved tab in turn; Cancel stops.
- 2026-12-20 - Ctrl+Tab / Ctrl+Shift+Tab go to the next / previous tab, as fixed keys (Tab
  cannot be bound) - owner, on 0.5.0. A browser keeps these keys for its own tabs, so there the
  tab bar is used. 0.5.0 had Ctrl+PageDown / PageUp and File > Next / Previous tab instead; both
  are gone, and saved shortcuts lose those two keys where they still mean the tabs.
- 2026-12-20 - The tab's close button is always an X; unsaved changes show as a star before the
  name, as in the window title - owner, on 0.5.0 (it had a dot in place of the X).
- 2026-12-20 - The right-click menu has no File, Edit and Help groups - owner, on 0.5.0. They stay
  in the key tree, the key panel and the menu bar.
- 2026-12-20 - File menu: one Import... (DXF, DWG, SVG, PDF; the file's type picks the reader)
  and one Export... (the format first, then its options; the format of the last export is
  offered) in place of one entry per format - owner, on 0.5.0. Details by Claude: the key tree
  keeps the formats (F I D ...) and gets F I A and F E A for the two; a DXF that is not UTF-8 is
  read as Windows-1252 (before, the desktop app refused such files).
- 2026-12-20 - Font list: names of the computer's fonts are written in those fonts again (the
  CSS font list ended in "inherit", which voided it) - owner, on 0.5.0.
- 2026-12-20 - Recovery holds every unsaved tab in one record: the first drawing where the single
  drawing was before (name, text), the others in `more`, so records written before the tabs still
  read. Saving or closing a tab writes the record again with the unsaved ones that are left.
- 2026-12-20 - Paste in another tab than the one copied from uses the Proper2D clipboard text, as
  between two windows (constraints, parameters, layers); in the same tab the internal clipboard
  as before.

## Printing (Phase 17, 2026-12-20)

- 2026-12-20 - Printing goes into Phase 17 with the file tabs, and is built first - owner.
- 2026-12-20 - The print preview works as QCAD's: the canvas shows the paper, a bar above it
  holds Print, paper, orientation, scale, fit, center and color mode; the drawing is dragged on
  the paper - owner (QCAD screenshot).
- 2026-12-20 - A drawing bigger than the paper is printed on overlapping sheets as BigPrint does
  - owner. Details by Claude: the overlap (15 mm by default) has a dashed cut line in its
  middle and alignment crosses (a cross in a ring) about every 40 mm on it, on both sheets at the
  same place; sheets are named like a spreadsheet, rows A, B ... from the top and columns 1, 2
  ... from the left; each sheet has its name and number (A1 (1 / 6)) and its neighbours' names
  at the edges. Marks are gray and thin, and can be switched off. One sheet has no marks.
- 2026-12-20 - The pages are made as SVG at true size (width and height in mm, @page with the
  paper size and no margin) and printed through the system's print dialog of the browser or the
  desktop app's webview, not by a PDF: no new dependency and no file in between. The user must
  print at 100 %; the guide says so.
- 2026-12-20 - Printed as in the PDF export: line weights in mm on paper (at least 0.05 mm), white
  printed black, dimensions only when asked. Grayscale uses the luminance of the color. Images
  are not printed in this version.
- 2026-12-20 - The print settings are kept for the rest of the session, not in the file or the
  preferences (no format change). The first preview of a session is at 1:1 when the drawing fits
  on one sheet, otherwise fitted on one sheet. A changed paper, orientation, scale, margin or
  overlap centers the drawing again; dragging moves it.
- 2026-12-20 - While the preview is open, other commands and tools close it first (it shows the
  drawing as it was opened); zoom, save, preferences and quit leave it open.
- 2026-12-20 - Ctrl+P is the print key (it was switched off in the desktop app); saved shortcuts
  get it unless the key is taken.

## Smart texts (2026-12-21)

- 2026-12-21 - Texts can show the date, last save, file name, time and the like. Typed as `=.date`
  with a list after "=", and put in from a list in the text dialog: both - owner ("Build it", on
  Claude's suggestion).
- 2026-12-21 - The date and time of the last save are written in the file (`saved`, format 9): the
  file's own date can change when it is copied. It is not part of undo and does not count when
  library parts are compared. Autosave does not change it - owner accepted the suggestion.
- 2026-12-21 - `=.date` and `=.time` are renewed on open, tab change, save, print, export and when
  the text dialog opens; they do not tick and do not make a drawing unsaved.
- 2026-12-21 - Claude's choices: dates are yyyy-mm-dd and times hh:mm unless a format is given (the
  same on every computer; d.m.yyyy is in the list). `=.param` takes expressions and decimals.
  `=.scale` is 1:1 except in the print preview, print and PDF. A code without a value (unknown
  parameter, bad format, no author) stays as typed, so that it is seen. "=" alone chooses nothing:
  Enter and Tab keep their meaning until an arrow key picks a row.
- 2026-12-21 - `==.date` shows "=.date". Texts of older files that look like a code are changed to
  that on opening, so they show the same as before.
- 2026-12-21 - Parameters in texts follow a rename; a parameter used in a text is not deleted; parts
  and paste take them along.

## Line tool (2026-12-21)

- 2026-12-21 - Arcs drawn with the line tool have value boxes like lines (arc angle, radius and
  diameter) and show where the angle is measured - owner. Claude's choices: the angle is drawn at the
  center between the lines to both ends of the arc; Arc by radius keeps its radius as an option and has
  a box for the angle; an arc through 3 points refuses values that do not reach its middle point.
- 2026-12-21 - The bisector tool goes; a line that starts where at least two lines end snaps to the
  bisector instead - owner. The code `lb` is kept, hidden like the other line tools. Claude's choices: a ray
  in the middle of each angle between neighbouring lines (two lines: inside and outside), after the
  tangential snap and before "on entity" and the grid; arcs are not sides of an angle; with
  Constraints on the line gets the bisector constraint, as the tool gave it. Also a snap mode of its own (sj, N B).
- 2026-12-21 - "Polyline" is called "Line" everywhere, also a line of many segments - owner. D L starts it
  (was D L L). File formats keep their own names (`polyline` in .p2d, LWPOLYLINE in DXF).
- 2026-12-21 - Backspace takes the last segment back, so Undo segment goes from the tool card; Close goes
  too, a click on the first point closes - owner. For that the first point is found in every snap mode.
- 2026-12-21 - "Segment" on the card is called "Next segment", with tooltips: the owner did not know
  what it does.
- 2026-12-21 - Enter in a value box places the point that the preview shows. Before, it took the direction of
  the bare cursor, without the snap (found with the bisector).

## Modify menu, fixed points, bisector (2026-12-23)

- 2026-12-23 - The Modify menu is grouped, with align and distribute in Align, move, rotate, scale and so
  on in Transform, and the line commands in one submenu - owner. Claude: the groups and their names are
  those of the key tree, so the keys did not change; the rest of the menu is grouped the same way.
- 2026-12-23 - Rotate 90 is out of the Modify menu - owner. F5 / F6, the buttons in the transform bar and
  M T L / M T K stay. "Align..." (a dialog asking for one of the six ways) is out of the menu too, as the
  six are listed now (Claude); M A A stays.
- 2026-12-23 - The Arrange menu is gone; Group, Ungroup, Close / open group and Leave group are buttons in
  the transform bar after rotate, mirror and scale, with lines between them - owner.
- 2026-12-23 - A fixed point stays in every transform (before, scaling moved the point and the
  constraint held the new place) - owner's bug report. Claude's choices: the box is scaled about the
  fixed point, so the handle follows the cursor, unless the point is within a quarter of the box from the
  dragged side; any other transform is moved so that the point keeps its place, and the message line says so;
  several fixed points that cannot all stay, or a fixed circle or ellipse that would change its size, refuse
  the transform; align and distribute leave fixed objects where they are.
- 2026-12-23 - Dragging a corner with a bisector keeps the ends of the lines beside it where the other
  constraints allow - owner. Claude's choices: the end of the bisector turns to the new direction and comes as
  near to its old place as that allows; dragging the end of the bisector itself slides it along the bisector.

## Project folder and VS Code (2026-12-17)

- 2026-12-17 - The program stays in TypeScript with the C++ solver and the Rust shell; no rewrite
  in C++, Rust or Python - Claude's advice, the owner went on with it.
- 2026-12-17 - The project moves out of OneDrive to `C:\Codes\Proper2D` - owner.
- 2026-12-17 - VS Code: four choices in Run and Debug (`.vscode/launch.json`), no tasks besides
  them: one place to look. They call `npm.cmd` on Windows, as PowerShell blocks `npm` by default.
- 2026-12-17 - The browser tests use port 5175 for their dev server, so that they can run while
  the program runs on 5173.

## To verify before use

- `@mlightcad/libredwg-web`: checked 2026-12-13 for version 0.9.11: its package.json
  says GPL-3.0 (no license file in the package), upstream LibreDWG is GPL-3.0-or-later;
  compatible (see THIRD_PARTY.md). Check again when updating the package.
- Icons: confirm the license of every imported icon file (FreeCAD source icons are
  LGPL-2.1-or-later; FreeCAD/Assets repository is CC-BY-SA-4.0; QCAD CE icons are
  CC-BY-3.0 per its LICENSE.txt, checked 2026-12-11, so not used).
- Fonts: confirm license of each bundled font. Liberation 2.x and Relief/Mistral
  SingleLine are stated as OFL-1.1; DejaVu uses the Bitstream Vera license; Hershey
  data needs its use notice shipped. OFL fonts are bundled as separate files with their
  license (aggregation), not merged into GPL code.
