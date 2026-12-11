# pCAD - parametric 2D constraint CAD (prototype)

Browser-based 2D CAD for laser / CNC parts: QCAD-style drawing plus geometric
constraints, driving dimensions and a named parameter table. Solver is FreeCAD's
PlaneGCS compiled to WASM (`@salusoft89/planegcs`, LGPL-2.0-or-later).

## Build

    npm install
    node build.mjs            # -> dist/pcad.html (single file, WASM embedded)
    node build.mjs --minify

Open `dist/pcad.html` directly in a browser. No server needed.

## Source layout

    src/expr.js     expression parser/evaluator, parameter dependency evaluation
    src/model.js    document model (points, entities, constraints, params), merge/delete
    src/solver.js   model -> PlaneGCS primitives, solve + diagnosis, drag solve
    src/render.js   canvas rendering, view transform, dimension/glyph drawing
    src/dxf.js      DXF export (R12 LINE/CIRCLE/ARC) and import
    src/main.js     state, tools, mouse/keyboard, command line, panels, files
    src/index.html  page template (build inlines CSS, JS and WASM)
    src/style.css
    build.mjs       esbuild bundle -> dist/pcad.html
    test/*.py       Playwright smoke tests

## Usage

Drawing tools (key / command):

    L  li   line / polyline chain (Esc or right click ends chain, Enter too)
    R  re   rectangle (adds H/V constraints)
    C  ci   circle (center, radius point; typed number = diameter)
    A  ar   arc (center, start, end; direction follows the mouse sweep)
    P  po   point
    Esc     cancel step / back to select / clear selection

Coordinate input in the command line while drawing (typing a digit, '@', '-'
or '.' on the canvas jumps to the command line):

    x,y         absolute
    @dx,dy      relative to the last point
    @len<ang    polar relative (degrees)
    len         line tool: length along the current mouse direction

Values can be expressions using parameters: `@w,0`, `@w/2<30`.

Constraints (select geometry first, then button or command):

    Coinc  co   2 points -> merged; point + line/circle/arc -> point on object
    H / V  ho/ve  lines, or 2 points (keys H, V)
    Par    pa   2+ lines
    Perp   pe   2 lines
    Tan    ta   line/circle/arc pair (endpoint tangency handled when they share a point)
    Equal  eq   2+ lines (length) or 2+ circles/arcs (radius)
    Mid    mi   point + line
    Sym    sy   2 points + line, or 3 points (3rd = center)
    Fix    fx   lock point coordinates (editable X/Y expressions in the list)

Dimensions (D = smart dimension):

    line or 2 points -> distance      point + line -> perpendicular distance
    2 lines -> angle                  circle -> diameter, arc -> radius
    HDim dh / VDim dv  horizontal / vertical distance (line or 2 points)
    Rad ra / Dia dd

A new dimension takes the current measured value and opens an editor; type a
number or expression (`w`, `w/2 - 3`, `thk + 0.1`). Double-click a dimension
label to edit it, drag the label to move it.

Parameters: right panel or command line `name = expr`. Renaming a parameter
updates all references. Trig functions use degrees: sin cos tan asin acos atan
atan2 sqrt abs min max round floor ceil, constant pi.

Select tool: click, Shift/Ctrl+click to add, drag on empty area for box
selection (entities fully inside). Drag a point/line to move it under the
constraints; drag a circle/arc edge to change its radius. Middle mouse or
Alt+drag pans, wheel zooms, F fits. Del deletes, Ctrl+Z / Ctrl+Y undo/redo,
Ctrl+S saves. "Constr" toggles construction geometry (not exported to DXF).

The origin (red cross) is a fixed point: snap to it or make points coincident
with it to anchor the part.

Every operation is solved immediately. If a change makes the sketch
conflicting, non-convergent or adds a redundant constraint, it is rejected and
the involved constraints flash red. Status bar shows remaining DOF; geometry
turns green when fully constrained.

## Files

- Save / Open: `.pcad.json` (geometry + constraints + parameters). This is the
  source file. The page also autosaves to browser storage.
- Export DXF: R12 ASCII, LINE / CIRCLE / ARC, layer 0, mm, $INSUNITS = 4.
  Construction geometry excluded. Verified with ezdxf.
- Import DXF: LINE, CIRCLE, ARC, LWPOLYLINE and POLYLINE (bulges -> arcs).
  Endpoints within 1e-4 mm are merged. No constraints are created. Units
  assumed mm. Other entity types are skipped and reported.

## Known limitations (prototype)

- No trim / extend / fillet / offset / mirror / copy tools yet.
- No auto-constrain for imported geometry.
- Redundancy check runs at the solved state; a constraint that only becomes
  redundant at a special configuration can be rejected even if it is not
  structurally redundant.
- DOF is global only (no per-entity coloring of under-constrained geometry).
- Drag uses temporary constraints (SQP); large drags of heavily constrained
  sketches can jump between solution branches. Undo restores.
- No layers, no ellipses/splines, no annotation dimensions in the DXF.
- Angle constraint keeps the rotation direction it was created with.
