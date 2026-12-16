# Proper2D user guide

Proper2D is a 2D CAD program for precise drawings: lines, arcs, curves, text and
dimensions, held in shape by constraints and named parameters. It runs in the browser
and as a desktop app (Windows and Linux). This guide explains how to work with it; the
full list of commands is in the menus and under Help > Command codes.

Letters typed on the canvas open the key tree (see 1a): for example D L L draws a line
or polyline and M T R rotates. Codes such as `CI` are typed in the command line (upper or lower
case); they are the QCAD two-letter codes where QCAD has one.

## 1. The window

- **Menu bar** (top): every command, grouped as File, Edit, View, Select, Draw,
  Constrain, Dimension, Modify, Snap, Info, Layer, Arrange, Part, Image and Help. A menu
  item shows its shortcut key when it has one, otherwise its letters in the key tree
  (for example M T R).
- **Main toolbar**: new, open, save, undo, redo, cut, copy, paste and the snap modes.
- **Transform bar**: X, Y, W, H and angle of the selection, an anchor grid that picks
  which point X and Y refer to, lock aspect, rotate and mirror buttons.
- **Tool palette** (left): tool categories; a category shows its tools below it, in the
  same groups as the key tree, each tool with its letters (hover for the full path). The
  Library tab holds the part library.
- **Drawing area** (middle): wheel zooms at the cursor; middle drag or Space + drag pans.
- **Right dock**: Layers, Groups, Properties, Constraints and Parameters panels. Drag a
  panel's title to reorder, "-" collapses it, "x" hides it (View menu shows it again),
  ">" folds the dock to a strip.
- **Command line** (bottom): messages, the prompt of the active tool and the input box.
- **Status bar**: cursor position, selection, degrees of freedom (DOF), snap mode,
  display decimals and the solver state.

The cursor readout (F8) shows length, angle, radius and similar values next to the
cursor while you hover, draw or transform.

### 1a. The key tree

Every command has a short letter path. Type the first letter on the drawing area and the
key panel shows that group's entries with their letters; each letter goes one level
down until a command starts. For example M (Modify), T (Transform), R (Rotate):

- D Draw, M Modify, C Constrain and dimension, S Select, N Snap, I Info, L Layer,
  G Group, P Part, V View, F File, E Edit, H Help.
- Backspace goes one level up; Esc closes the panel. Entries can also be clicked.
- Help > Key tree opens the panel at the top; the menus and the palette show the same
  letters. The full list is in `docs/KEYTREE.md`.
- Digits and other characters typed on the canvas go to the command line, so values
  and two-letter codes can still be typed there.

### 1b. Option dialogs

Move / copy, rotate, rotate two, scale, mirror, offset, grid array and circular array open an
options dialog at the top right of the drawing area, with a picture of what the values
mean. While you type a value the selection's preview follows at once; nothing changes
until OK (or Enter in a field). Cancel leaves the tool; Esc goes one step back, as on the
canvas. You can also keep picking
the points on the canvas as before. **Original** chooses delete original (move),
keep original (one copy) or multiple copies (Copies sets how many; each copy repeats the
step from the previous one).

**Rotate two** turns the selection about center 1 and then about center 2, which has moved
with the first turn. **Align reference points** shows a dashed line from each source point
to its target point while you pick.

### 1c. Right-click menu

A right click with no tool active opens a menu: first what fits the selection, then the
groups of the key tree as submenus. The underlined letter of an entry picks it, and the
same letters work without the menu. The key panel opens next to the cursor.

## 2. Drawing

Start a tool from the palette, a menu or by typing its code, for example `PY` for a
line or polyline, `CI` for a circle, `RE` for a rectangle, `TE` for text. The command line says what the tool waits for. Esc goes back one step or leaves the tool;
Enter finishes a chain or repeats the last tool.

Lines are drawn with the polyline: two clicks and Enter make a single line, more clicks a
chain of lines and arcs. Click the first point to close it. A polyline that starts at the
open end of another one continues it; open ends near the cursor are marked while you draw
and the cursor snaps to them before the grid. Line tools and constraints work on every
segment of a polyline.

The slot tools are in Draw > Shape > Slot (D S L): a straight slot from the centers of its
ends, and circular slots from center, start and end or through three points. The last step
is the width. A slot keeps its shape: the joints stay tangent and the ends equal.

Points can be clicked (with snapping) or typed:

| Input | Meaning |
|---|---|
| `30,20` | absolute X, Y |
| `@10,0` | relative to the relative zero (normally the last point) |
| `50<30` | polar from the origin: length 50 at 30 degrees |
| `@50<30` | polar from the relative zero |
| `25` | a distance along the cursor direction |
| `r=5` | a tool option (radius, length, number of sides...) |

Every number can be an expression with parameters: `@w/2,0`, `@len<30+ang`.

While you draw a line or a polyline its length and angle show beside the segment, with an
arc from the X axis (or from the previous segment: press Tab, then click X
beside the angle). Type in the boxes to set them; Tab goes to the next box, Enter or a click places the point. **What you
typed stays as a dimension**: length, angle, radius or diameter of a circle, width and
height of a rectangle. An angle along an axis becomes a horizontal or vertical constraint.

**Snaps** (Snap menu and toolbar): free, grid, end, middle, center, on entity,
intersection, perpendicular, tangential and auto, plus restrictions (orthogonal,
horizontal, vertical) and manual snaps (distance from end, coordinate, polar...). `RZ`
sets the relative zero.

**Draw menu**: points; lines (2 points, horizontal, vertical, angle, bisector,
parallel, tangent, orthogonal); arcs and circles in many ways; rectangles, polygons,
stars and polylines; ellipses and elliptic arcs; splines (control or fit points) and
the Bezier pen; text with outline or single-line (engraving) fonts.

## 3. Selecting

- Click selects; Shift + click adds, or removes what is selected already.
- Drag from left to right selects what is fully inside the box; right to left also
  selects what the box touches.
- The Select menu adds polygon, contour (connected chain), intersected, by layer, by
  color, same type, invert, and stored selections.
- **Double-click edits.** Lines, arcs and circles: the connected chain is selected and its
  points show, to drag them or to pick them for constraints and dimensions. Polylines,
  curves and shapes show their own points. Text opens the text dialog, a part opens part
  editing, a group opens from the inside. Esc goes back.

## 4. Moving and transforming

- Drag inside the selection box to move; drag a handle to scale. Click the selection
  again for rotate (corners) and skew (sides) handles. Shift keeps the aspect ratio or
  snaps the angle to 15 degrees; Alt works about the center; Ctrl turns snapping off.
- A part scales evenly; with Alt held the handles change its proportions.
- Type values in the transform bar (expressions allowed).
- Arrow keys move the selection by one grid step (Shift: 10 steps).
- F5 / F6 rotate by 90 degrees; the Modify menu has move / copy, rotate, scale, mirror,
  flip, align and more.
- Arrange: align, distribute, grid array and circular array.

Constraints follow a transform where they can. When one cannot (for example a
horizontal constraint after a 30 degree turn, or a dimension that a scale would change),
Proper2D asks whether to drop it or to cancel.

## 5. Modifying

- **Trim** marks the piece under the cursor between its crossings; a click deletes it.
- **Extend** shows, dashed, how the end nearer the cursor runs on to the next object; a
  click extends it. Lines, arcs and open polylines. A length dimension of the object
  becomes a measured one.
- **Intersect**: click two objects at the parts to keep; both are extended or trimmed to
  where they meet.
- **Offset**: click the objects on the side to offset to (or select them first). The dialog
  lists them and the result shows dashed until OK or Enter. Objects that meet end to end
  are offset together; Corners joins them sharp, round or flat. Pick distance from the
  drawing takes a point the offset goes through.
- **Round** (fillet) by a radius, or by two distances from the corner: an elliptic arc that
  touches both lines. **Chamfer** by two distances. The values stay as dimensions you can
  change; for two distances the corner stays as a construction point.

The Modify menu also has divide, break out, clip, stretch, explode, join, polyline editing (nodes, segments, close / open, reverse, simplify), boolean operations
(union, subtract, intersect, exclude), draw order and the property painter.

## 6. Constraints and dimensions

Constraints keep the drawing's intent when something changes.

- **Constrain menu**: coincident, point on object, horizontal, vertical, parallel,
  perpendicular, tangent, smooth joint, equal, midpoint, symmetric, fix point, fix
  entity. Pick the geometry (entities or points) after starting the command.
- **Dimension menu**: smart dimension `D` (adapts to what you pick), distance,
  horizontal, vertical, point-line, line-line, radius, diameter, angle, angle from the
  X axis, arc length and area. A dimension drives the geometry; a dimension on geometry that is already fixed
  becomes a reference (it only measures). `KD` switches a dimension between the two.
- Double-click a dimension to type its value; it can be an expression such as `w/2`.
- Colors: green = fully constrained, red = conflict, orange = redundant. The status bar
  shows the degrees of freedom left.
- A change that the constraints cannot follow is undone, and the constraints involved
  flash red. A new constraint wins over older ones that it contradicts: those are
  disabled, and the Constraints panel can enable or delete them.
- Auto-constraints while drawing (coincident, point on entity, midpoint, horizontal /
  vertical) are switched in Constrain menu or in Application preferences.
- Auto-constrain `KA` adds constraints to imported geometry, with a preview.

## 7. Parameters

The Parameters panel holds named values: `width = 120`, `hole = width / 10`. Use them in
any number field, in dimensions and in typed coordinates. Expressions know + - * / ^,
parentheses, sin cos tan asin acos atan atan2 (degrees), sqrt abs min max round floor
ceil and pi. Renaming a parameter updates every use. You can also type `name = expr` in
the command line.

## 8. Layers

The Layers panel sets the current layer and each layer's color, linetype, lineweight,
visibility, freeze, lock, export and construction flags. Layers can have sublayers
(they inherit visible, frozen, locked, export and construction). The Layer menu shows
only the current layer, hides, freezes or locks all others, duplicates and purges
layers, and saves layer states.

## 9. Groups and closed groups

- `Ctrl+G` groups the selection; `Ctrl+Shift+G` ungroups. Clicking a member selects
  the whole group; double-click a group to edit inside it: the drawing area turns
  dark blue and a bar at the top says what is edited. Esc or Leave group goes one level out.
- The Groups panel lists the groups: click to select, double-click to edit inside,
  Ren renames, x ungroups.
- **Closed groups**: Arrange > Close / open group, or the Cls button in the Groups panel.
  A closed group moves as one rigid object. Its own constraints are hidden (the
  Constraints panel says how many) but still hold its shape. It can be moved, rotated,
  mirrored and scaled uniformly, and constrained to other geometry through any of its
  members, like a single part. Stretching it is refused. Edit inside (double-click)
  to see and change its constraints; Opn opens it again.

## 10. Parts and the library

A part is a reusable drawing with its own parameters. Part > Create part from selection
makes a part from the selection; Insert part places instances of it. Instances have
their own values for the part's exposed parameters. Edit part changes the part, and so
every instance; the Library tab then has an **Exit part editing** button. Delete removes a
part from the drawing or a file from the library (it asks first). The Library tab lists library parts; the Part menu exports and imports
part files and whole libraries as a zip.

## 11. Images

Image > Insert image places a bitmap (PNG, JPEG, BMP, WebP; also pasted from the
clipboard). Scale by two points sets its real size. Set up manual tracing locks and
fades it so you can draw over it; Trace image makes closed polylines from it
automatically.

## 12. Files

- `.p2d` is Proper2D's own text format: geometry, constraints, parameters, parts and
  images (see FILEFORMAT.md). Save with Ctrl+S.
- Import: DXF, DWG, SVG and the vectors of a PDF. Export: DXF (R12 or R2000), SVG, PDF
  and PNG. The export dialogs start from the defaults set in Application preferences.
- **Unsaved changes**: New, Open, Open recent, Close, Quit and closing the window ask
  whether to save first (Save, Don't save, Cancel). If saving fails, nothing is closed.
- **Recovery**: the drawing is saved to a recovery copy every few minutes (Application
  preferences: autosave). If Proper2D was closed without saving, the next start offers
  to recover the drawing. While a part is being edited, the recovery copy holds the
  main drawing only.

## 13. Preferences

Edit > Application preferences, Edit > Drawing preferences and Edit > Keyboard
shortcuts open one dialog with three tabs. OK applies, Cancel or Esc closes without
changes.

**Application** (kept by the program, for every drawing): snap radius, join tolerance,
auto-constraints, autosave interval (or off), where inserted images go,
interface size (text, buttons and icons), icon size, the canvas colors (background, grid, selection, highlight, preview, snap
marker; Default colors goes back), and the default DXF, SVG, PDF and PNG export options.
On a light background, white entities are drawn black.

**Drawing** (saved in the drawing, undoable): display unit (mm or inch), decimals of
lengths and of angles, and grid spacing. In an inch drawing everything you type or read
as a length is in inches. Switching the unit keeps the shapes: plain-number dimension
values are converted; dimensions that use parameters are listed first, because those
would change size.

**Shortcuts**: type in the filter to find a command, click Set, then press the keys
(Esc cancels). A shortcut needs Ctrl or Alt, or a function key, Delete, Insert, Home,
End, Page Up, Page Down or Backspace: plain letters and digits stay for command codes.
Taking a combination that another command has moves it to this command; the note says
which command had it. Clear
removes a command's shortcut, Defaults restores all. Esc, Enter, Space, Tab, the arrow
keys and Ctrl+V are fixed and listed at the bottom.

## 14. Keys

| Key | Action |
|---|---|
| Esc | Cancel the step, leave the tool, leave the group, clear the selection |
| Enter | Finish a chain; repeat the last tool |
| Delete | Delete the selection |
| Ctrl+Z, Ctrl+Y (Ctrl+Shift+Z) | Undo, redo |
| Ctrl+C, Ctrl+X, Ctrl+V, Ctrl+D | Copy, cut, paste, duplicate |
| Ctrl+A | Select all |
| Ctrl+G, Ctrl+Shift+G | Group, ungroup |
| Ctrl+N, Ctrl+O, Ctrl+S, Ctrl+Shift+S | New, open, save, save as |
| Ctrl+W, Ctrl+Q | Close the drawing, quit (desktop app) |
| Alt+N, Alt+W | New, close; also in a browser tab, which keeps Ctrl+N and Ctrl+W for itself |
| Ctrl+Plus, Ctrl+Minus, Ctrl+0 | Zoom in, zoom out, zoom extents |
| F5, F6 | Rotate the selection 90 degrees counterclockwise, clockwise |
| F8 | Cursor readout on / off |
| Arrows (Shift) | Move the selection by one grid step (10 steps) |
| Space + drag, middle drag | Pan |
| Middle double-click | Zoom extents |
| Wheel | Zoom at the cursor (Shift, or sideways on a touchpad: pan sideways) |
| Ctrl held | No snapping, whatever you draw, drag, scale or rotate |
| Shift held | Click or box: add to the selection (a click on a selected object removes it). Drawing, moving, rotating: steps of 15 degrees. Scaling: keep the proportions |
| Alt held | Selection box: about the center. Parts: change the proportions or skew |

All of these except Esc, Enter, the arrows, Space and Ctrl+V can be changed in Edit >
Keyboard shortcuts. The key tree letters (see 1a) are fixed; in the key panel Backspace
goes up a level and Esc closes it.

## 15. Updates

Help > Check for updates (desktop app) looks for the latest release on GitHub. When a
newer version exists it shows its number and notes; **Download and install** fetches it,
checks its signature, asks about unsaved changes and restarts Proper2D with the new
version. Proper2D never checks on its own. The web version is always the latest: reload
the page.
