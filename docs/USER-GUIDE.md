# Proper2D user guide

Proper2D is a 2D CAD program for precise drawings: lines, arcs, curves, text and
dimensions, held in shape by constraints and named parameters. It runs in the browser
and as a desktop app (Windows and Linux). This guide explains how to work with it; the
full list of commands is in the menus and under Help > Key tree.

Letters typed on the canvas open the key tree (see 1a): for example D L draws a line
and M T R rotates. Nothing else needs typing to start a command; there is no
command line. Digits open boxes next to the cursor (see 2).

## 1. The window

- **Menu bar** (top): every command, grouped as File, Edit, View, Select, Draw,
  Constrain, Dimension, Modify, Snap, Layer, Part, Image and Help. A menu
  item shows its shortcut key when it has one, otherwise its letters in the key tree
  (for example M T R).
- **Main toolbar**: new, open, save, undo, redo, cut, copy, paste and the snap modes.
- **Transform bar**: X, Y, W, H and angle of the selection, an anchor grid that picks
  which point X and Y refer to, lock aspect, and buttons to rotate, mirror, scale, group,
  ungroup, close and leave a group.
- **Tools pane** (left): one symbol per category, with its key letters. A click on a
  category of Draw starts its basic tool; the other tools are below. A category with
  several groups (Modify) has a symbol for each group too.
- **File tabs** (above the drawing): one tab per open file. A click shows it, the x or a middle
  click closes it, + makes a new drawing. A star before the name: unsaved changes.
- **Drawing area** (middle): wheel zooms at the cursor; middle drag or Space + drag pans.
- **Right dock**: Layers, Groups, Properties, Constraints, Parameters and Library panels. Drag
  a panel by its title: dropped on another panel it becomes a tab there, dropped at the upper
  or lower edge of one it stands on its own. "-" collapses a panel, "x" hides it, the + button
  at the top opens the list of panels (the Library is hidden at first), ">" folds the dock to
  a strip.
- **Message line** (bottom): what the active tool waits for, and the last message. A click
  opens the older messages. Nothing is typed there.
- **Status bar**: cursor position, what is selected ("Line 59", "3 lines, 1 circle",
  "Parallel: line 59, line 60") with its length, area or angle, degrees of freedom (DOF), snap mode,
  display decimals and the solver state.

The cursor readout (F8) shows the name, length, area, angle, radius and similar values next to the
cursor while you hover, draw or transform.

### 1a. The key tree

Every command has a short letter path. Type the first letter on the drawing area and the
key panel shows that group's entries with their letters; each letter goes one level
down until a command starts. For example M (Modify), T (Transform), R (Rotate):

- D Draw, M Modify, C Constrain and dimension, S Select, N Snap, I Measure, L Layer,
  G Group, P Part, V View, F File, E Edit, H Help.
- T, while a tool is on: what the tool can do now. The letters are on the tool's card.
- Backspace goes one level up; Esc or a press anywhere else closes the panel. Entries can
  also be clicked.
- Help > Key tree opens the panel at the top; the menus and the palette show the same
  letters. The full list is in `docs/KEYTREE.md`.
- A digit with no tool on opens the box **Object number**: every object, point and
  constraint has a number that is never used again in the file. Enter selects the object
  and zooms to it.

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
groups of the key tree as submenus, without File, Edit and Help (those are in the menu bar). The digits 1 to 9 pick an entry for the selection, the
letters are those of the key tree. A press anywhere else closes the menu and does nothing
else.

## 2. Drawing

Start a tool from the tools pane, a menu or with its letters, for example (D L) for a
line, (D C C) for a circle, (D S R) for a rectangle, (D T T) for text. The
message line says what the tool waits for. Esc goes back one step or leaves the tool;
Enter finishes a chain or repeats the last tool.

One tool draws every line: two clicks and Enter make a single line, more clicks a chain of
lines and arcs. **Next segment** on the tool's card says what the next click makes: a straight
line, an arc that goes on smoothly from the segment before (tangent arc), an arc with a given
radius, or an arc through three points. Backspace takes the last segment back. Click the first
point to close the line. A line that starts at the open end of another one continues it; open
ends near the cursor are marked while you draw and the cursor snaps to them before the grid.
Line tools and constraints work on every segment.

A line that starts at a corner, where at least two lines end, snaps to the **bisector**: short
dashed lines show the middle of each angle. The new line then stays in the middle when the
angle changes (not with Constraints off). Snap > Bisector (N B) finds it from farther away.

The slot tools are in Draw > Shape > Slot (D S L): a straight slot from the centers of its
ends, and circular slots from center, start and end or through three points. The last step
is the width. A slot keeps its shape: the joints stay tangent and the ends equal.

Points can be clicked (with snapping) or typed. A digit opens the boxes X and Y next to the
cursor (or the length and angle of the next segment); `@` opens X and Y measured from the
last point. Tab goes to the next box, Enter gives the point. An empty box follows the
cursor. Enter in any box places the object with all typed values, as a left click does. Numbers of the tool (radius, corners of a polygon) have boxes there too, and its
choices are on the tool's card: click them, or T and their letter.

Every number can be an expression with parameters: `w/2`, `len*sin(30)`. While you type,
names that fit are suggested: the arrow keys and Enter take one. `L1=10` in a box makes the
parameter L1 and uses it at once. A name that is in use already turns red: change its value
in the Parameters panel.

While you draw a line its length and angle show beside the segment, with an
arc from the X axis (or from the previous segment: press Tab, then click X
beside the angle). For an arc the boxes are radius, diameter and arc angle, and the angle is
drawn at the center of the arc between the lines to its two ends. Type in the boxes to set them; Tab goes to the next box, Enter or a click places the point. **What you
typed stays as a dimension**, for every object: length, angle, radius or diameter, width and
height, the corner radius of a rectangle (on one corner, the others are equal to it). To change
it later, double-click the dimension. An angle along an axis becomes a horizontal or vertical constraint.

**Snaps** (Snap menu and toolbar): free, grid, end, middle, center, on entity,
intersection, perpendicular, tangential, bisector and auto, plus restrictions (orthogonal,
horizontal, vertical) and manual snaps (distance from end, coordinate, polar...). (N Z)
sets the relative zero. A layer can be left out of snapping (see 8).

**Axes**: the dashed X and Y axes are endless construction lines and the origin is a point.
They can be used for dimensions and constraints. Auto snap finds the origin, places on the axes,
the square way to an axis and where an object crosses one; nothing is tied to them by this. They are
never selected, exported or deleted. Drawing preferences switch them off.

**Draw menu**: points; lines; arcs and circles in many ways; rectangles, polygons,
stars and slots; ellipses and elliptic arcs; splines (control or fit points) and
the Bezier pen; text with outline or single-line (engraving) fonts. The font list has the
fonts of the computer too, each name in its own font (a browser asks first).

### 2a. Smart texts

A text can show values that are kept up to date: type `=` in the text dialog and choose from the
list (typing on narrows it; arrow keys and Enter or Tab, or a click), or use **Insert smart text**
under the text box. The text box shows the code, the drawing shows the value.

| Code | Shows |
|---|---|
| `=.date`, `=.time` | Date today, time now |
| `=.saved` | Date and time of the last save |
| `=.filename`, `=.filename(noext)`, `=.path` | File name, without .p2d, full path |
| `=.author` | Your name from Preferences > Application |
| `=.scale` | Scale in the print preview, in print and in a PDF; elsewhere 1:1 |
| `=.param(L)`, `=.param(L/2, 1)` | Value of a parameter or an expression; the number after the comma is its decimals |

- Dates take a format in brackets: `=.date(d.m.yyyy)`, `=.saved(dd.mm.yyyy hh:mm)`. d, dd, m, mm,
  yy, yyyy, h, hh, mm, ss; m is the month, but the minutes after h or before s.
- `=.date` is always today: a drawing printed next year shows next year's date. In a title block
  `=.saved` is usually the right one.
- Date and time are renewed when a file is opened, saved, printed or exported. That is not an
  unsaved change.
- DXF, SVG, PDF and PNG files get the value as plain text, and Explode makes curves of it.
- A code that means nothing stays as typed, and the dialog says why. `==.date` shows `=.date`.

## 3. Selecting

- Click selects; Shift + click adds, or removes what is selected already.
- Drag from left to right selects what is fully inside the box; right to left also
  selects what the box touches.
- The Select menu adds polygon, connected, intersected, by layer, by
  color, same type, invert, and stored selections.
- **Tab grows the selection**: first everything connected to it, then what crosses it, then
  what is connected to those, and so on. When nothing new is found the first selection
  comes back.
- **Double-click edits.** Lines and curves of every kind: all that is connected is selected
  and its points show, to drag them or to pick them for constraints and dimensions. Text
  opens the text dialog, an image its properties, a part opens part editing, a group opens
  from the inside. Esc goes back.
- **Lock** (M L L, or Properties) keeps an object where it is: it cannot be selected or
  changed and shows a small lock. A double-click unlocks it (an image opens its dialog).
  (M L U) unlocks all.

## 4. Moving and transforming

- Drag inside the selection box to move; drag a handle to scale. Click the selection
  again for rotate (corners) and skew (sides) handles. Shift keeps the aspect ratio or
  snaps the angle to 15 degrees; Alt works about the center; Ctrl turns snapping off.
- A part scales evenly; with Alt held the handles change its proportions.
- Type values in the transform bar (expressions allowed).
- Arrow keys move the selection by one grid step (Shift: 10 steps).
- F5 / F6 rotate by 90 degrees, as the buttons in the transform bar do.
- Modify > Transform (M T): move / copy, rotate, scale, mirror, flip and more. Modify > Align
  (M A): by reference points, left, right, top, bottom, centers, and distribute.
  Modify > Pattern (M C): grid array and circular array.
- A point with a fix constraint stays where it is, whatever you do with its object: scaling and
  distorting go from that point, and turning goes around it. Align leaves fixed objects in place.
- Moving never changes a shape: circles, arcs and ellipses keep their size, a moved line its
  length and direction. Lines connected to them follow. Where that is not possible the
  object stops and the message line tells why.
- Copy and cut ask for a reference point: the cursor is a yellow cross then.

Constraints follow a transform where they can. When one cannot (for example a
horizontal constraint after a 30 degree turn, or a dimension that a scale would change),
Proper2D asks whether to drop it or to cancel.

## 5. Modifying

- **Trim** marks the piece under the cursor between its crossings; a click deletes it.
- **Extend** shows, dashed, how the end nearer the cursor runs on to the next object; a
  click extends it. Open lines and arcs. A length dimension of the object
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

The Modify menu also has divide, break out, clip, stretch, explode, join, line editing (nodes, segments, close / open, reverse, simplify), boolean operations
(union, subtract, intersect, exclude), draw order and the property painter.

**Simplify** (Modify > Edit line > Simplify, M P M) makes a line of many short segments, such as
a traced outline, into a few lines, arcs or curves. Select the lines first, or click one after
M P M. The dialog asks:

- *Allowance*: how far the new path may be from the old one. 0 merges only segments that lie on
  one line or circle.
- *Result*: lines only, lines and arcs, or curves (Bezier).
- *Corner angle*: a sharper bend stays a corner.
- *Smooth joints*: arcs meet without a kink where the old path was smooth (more pieces).
- *Keep the original*: the new line is added beside the old one.

The new path shows on the canvas while you change the values, and the dialog tells how many pieces
it has and the largest difference. Constraints on the old line go with it.

A line without constraints can be as big as you like: when you drag a vertex, only the
segments next to it change, and an arc segment keeps its bend. **Explode** (Modify > Edit line > Explode,
M P X, or the right-click menu) breaks a line of several segments into single lines and arcs.

## 6. Constraints and dimensions

Constraints keep the drawing's intent when something changes.

- **Constrain menu**: coincident, point on object, horizontal, vertical, parallel,
  perpendicular, tangent (smooth where two curves share an end), equal, midpoint,
  symmetric, fix point, fix entity. Pick the geometry (entities or points) after starting
  the command. Symmetric: the axis, the object that stays, then the one that becomes its
  mirror image.
- **Smart dimension** (C D S) covers most needs and stays on until Esc. Click an object; the
  dimension follows the cursor, and a click on an empty place puts it there:
  - a line, or two points: near it the length; above or below it the horizontal distance;
    beside it the vertical distance;
  - a circle: the diameter, an arc: the radius;
  - a second line: the angle, or the distance when they are parallel;
  - a circle or an arc as the second object: a dialog asks which part of it is meant (center,
    inside = nearest edge, outside = farthest edge). Between two circles "middle" is the middle
    between their centers. The picture shows the choice.
- **Dimension menu**: smart dimension, distance,
  horizontal, vertical, point-line, line-line, radius, diameter, angle, angle from the
  X axis, arc length and area. A dimension drives the geometry; a dimension on geometry that is already fixed
  becomes a reference (it only measures). (C D M) switches a dimension between the two.
- Double-click a dimension to type its value; it can be an expression such as `w/2`.
- **Measure** (I, also in the Dimension menu): one object shows its sizes (length, radius,
  area, also of the closed outline it belongs to), a second object or point the distance, or
  the angle of two lines. The distance stands at its dashed line, and everything is at the cursor
  and on the message line; nothing is
  added to the drawing. Esc ends it.
- Colors: green = fully constrained, red = conflict, orange = redundant. The status bar
  shows the degrees of freedom left.
- A change that the constraints cannot follow is undone, and the constraints involved
  flash red. A new constraint wins over older ones that it contradicts: those are
  disabled, and the Constraints panel can enable or delete them.
- Auto-constraints while drawing (coincident, point on entity, midpoint, horizontal /
  vertical) are switched in Constrain menu or in Application preferences.
- Auto-constrain (C A) adds constraints to imported geometry, with a preview.

## 7. Parameters

The Parameters panel holds named values: `width = 120`, `hole = width / 10`. Use them in
any number field, in dimensions and in typed coordinates. Expressions know + - * / ^,
parentheses, sin cos tan asin acos atan atan2 (degrees), sqrt abs min max round floor
ceil and pi. Renaming a parameter updates every use, in texts too (`=.param(L)`, section 2a). A new one can also be made where a
value is typed: `name=10`. In the panel, type the name and the value in the empty row: Enter
adds it, and so does leaving the row. The bin deletes one.

## 8. Layers

The Layers panel shows each layer with its color, three eyes and a lock. The white eye shows
the layer, the blue one the dimensions of its objects, the green one their constraint symbols. A click makes a
layer the current one (blue dot); + adds a layer and - deletes the current one. A
double-click opens its dialog: name, parent layer, color, line weight, line type,
exportable, snappable, frozen and construction. Construction lines are always one pixel wide
and a darker shade of their color. Layers can have sublayers
(they inherit visible, frozen, locked, export and construction). The Layer menu shows
only the current layer, hides, freezes or locks all others, duplicates and purges
layers, and saves layer states.

An object has the color of its layer. To give it a color of its own, select it and choose one from
the **Color** list in Properties ("Others..." takes any color, "By layer" goes back). While
constraint colors are shown, a fully constrained object is drawn green whatever its color is: State
colors (V Y C) switches them off.

## 9. Groups and closed groups

- `Ctrl+G` groups the selection; `Ctrl+Shift+G` ungroups. Clicking a member selects
  the whole group; double-click a group to edit inside it: the drawing area turns
  dark blue and a bar at the top says what is edited. Esc or Leave group goes one level out.
- The Groups panel lists the groups: click to select, double-click to edit inside,
  Ren renames, x ungroups.
- **Closed groups**: the Close / open group button in the transform bar (G C), or the Cls button
  in the Groups panel.
  A closed group moves as one rigid object. Its own constraints are hidden (the
  Constraints panel says how many) but still hold its shape. It can be moved, rotated,
  mirrored and scaled uniformly, and constrained to other geometry through any of its
  members, like a single part. Stretching it is refused. Edit inside (double-click)
  to see and change its constraints; Opn opens it again.

## 10. Parts and the library

A part is a reusable drawing with its own parameters. Part > Create part from selection
makes a part from the selection; Insert part places instances of it. Instances have
their own values for the part's exposed parameters. Edit part changes the part, and so
every instance; the Library panel then has an **Exit part editing** button. Delete removes a
part from the drawing or a file from the library (it asks first). The Library panel (P L P) lists library parts; the Part menu exports and imports
part files and whole libraries as a zip.

## 11. Images

Image > Insert image places a bitmap (PNG, JPEG, BMP, WebP; also pasted from the
clipboard). A double-click, also on a locked image, opens its properties: transparency and
lock. Scale by two points sets its real size. Set up manual tracing locks and
fades it so you can draw over it; Trace image makes closed lines from it
automatically.

## 12. Files

- `.p2d` is Proper2D's own text format: geometry, constraints, parameters, parts and
  images (see FILEFORMAT.md). Save with Ctrl+S.
- **File > Import...** reads DXF, DWG, SVG and the vectors of a PDF: the file's type picks the
  reader. **File > Export...** asks for the format first (DXF R12 or R2000, SVG, PDF, PNG), then
  its options. The export dialogs start from the defaults set in Application preferences. The
  key tree has each format of its own too (F I D, F E P ...).
- **File tabs**: several drawings can be open at once, each in its own tab with its own undo,
  view and selection. New and Open make a new tab; a file opened into an empty tab nothing was
  done in takes that tab, and a file that is open already is shown in its tab. Ctrl+Tab and
  Ctrl+Shift+Tab go to the next and the previous tab. Copy in one tab and paste in
  another brings constraints, parameters and layers along, as between two windows.
- **Unsaved changes**: closing a tab (Close, Ctrl+W, the x on the tab), Quit and closing the
  window ask whether to save first (Save, Don't save, Cancel), tab by tab. If saving fails,
  nothing is closed. Closing the last tab leaves an empty drawing.
- **Recovery**: every drawing with unsaved changes is saved to a recovery copy every few
  minutes (Application preferences: autosave). If Proper2D was closed without saving, the next
  start offers to recover them, each in its own tab. While a part is being edited, the recovery copy holds the
  main drawing only.

## 12a. Printing

- **File > Print preview** (key tree F P V) shows the paper and the drawing on it as it will be
  printed. **Ctrl+P** (File > Print...) opens the preview, and in the preview prints.
- The bar above the drawing: **Print...**, the paper size, portrait or landscape, the
  **scale** (pick one from the list or type 1:2, 2:1 or 0.5), **Fit to page** (the drawing on
  one sheet, as big as it goes), **Center**, the color mode (color, grayscale, black), the
  margin and the overlap in mm, **Marks** and **Dimensions**. On the right it says how many
  sheets the print takes.
- Drag with the left button to move the drawing on the paper; the wheel and the middle button
  zoom and pan as usual. A new paper, orientation, scale, margin or overlap puts the drawing in
  the middle again. Esc or Close ends the preview; any tool or other command ends it too.
- **Big prints on small paper**: at a scale where the drawing does not fit on one sheet it is
  printed on several. The sheets overlap by the overlap width. On each sheet the overlap has a
  dashed cut line and alignment crosses at the same places as on its neighbour; the sheet's name
  (A1 is the top left sheet, rows A, B ... from the top, columns 1, 2 ... from the left) is in
  its corner and the neighbours' names are at its edges. Cut one sheet along the cut line, lay
  it on its neighbour so that the crosses meet, and tape it.
- The pages are vectors at true size: in the print dialog choose **100 %** or **Actual size**,
  not "Fit to page", or 1:1 will not be 1:1 on paper. Line weights are in mm on paper; white is
  printed black. Images are not printed.

## 13. Preferences

Edit > Application preferences, Edit > Drawing preferences and Edit > Keyboard
shortcuts open one dialog with three tabs. OK applies, Cancel or Esc closes without
changes.

**Application** (kept by the program, for every drawing): axes in new drawings, snap radius, join tolerance,
auto-constraints, your name for the smart text `=.author`, autosave interval (or off), where inserted images go,
interface size (text, buttons and icons), icon size, the canvas colors (background, grid, selection, highlight, preview, snap
marker; Default colors goes back), and the default DXF, SVG, PDF and PNG export options.
On a light background, white entities are drawn black.

**Drawing** (saved in the drawing, undoable): display unit (mm or inch), decimals of
lengths and of angles, grid spacing, and the axes. In an inch drawing everything you type or read
as a length is in inches. Switching the unit keeps the shapes: plain-number dimension
values are converted; dimensions that use parameters are listed first, because those
would change size.

**Shortcuts**: type in the filter to find a command, click Set, then press the keys
(Esc cancels). A shortcut needs Ctrl or Alt, or a function key, Delete, Insert, Home,
End, Page Up, Page Down or Backspace: plain letters and digits stay for the key tree.
Taking a combination that another command has moves it to this command; the note says
which command had it. Clear
removes a command's shortcut, Defaults restores all. Esc, Enter, Space, Tab, the arrow
keys and Ctrl+V are fixed and listed at the bottom.

## 14. Keys

| Key | Action |
|---|---|
| Tab | Grow the selection; in a field, the next field |
| Esc | Cancel the step, leave the tool, leave the group, clear the selection |
| Enter | Finish a chain; repeat the last tool |
| Delete | Delete the selection |
| Ctrl+Z, Ctrl+Y (Ctrl+Shift+Z) | Undo, redo |
| Ctrl+C, Ctrl+X, Ctrl+V, Ctrl+D | Copy, cut, paste, duplicate |
| Ctrl+A | Select all |
| Ctrl+G, Ctrl+Shift+G | Group, ungroup |
| Ctrl+N, Ctrl+O, Ctrl+S, Ctrl+Shift+S | New, open, save, save as |
| Ctrl+W, Ctrl+Q | Close the drawing, quit (desktop app) |
| Ctrl+P | Print preview; in the preview: print |
| Ctrl+Tab, Ctrl+Shift+Tab | Next, previous file tab (desktop app; a browser keeps these keys for its own tabs) |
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
