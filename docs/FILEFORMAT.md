# .p2d file format

Version 9 (smart texts, time of the last save). Every format change
bumps the version and adds a migration (owner decision 2026-12-12). Machine-readable schema:
`src/io/p2d/p2d-v9.schema.json` (JSON Schema 2020-12, checked by `tests/unit/p2d.test.ts`,
`tests/unit/p2d8.test.ts`, `tests/unit/image10.test.ts`, `tests/unit/area12.test.ts`,
`tests/unit/units13.test.ts` and `tests/unit/closed13.test.ts`; the older schemas stay as
`p2d-v1.schema.json` to `p2d-v8.schema.json`). Writer: `src/io/p2d/writer.ts`, reader:
`src/io/p2d/reader.ts`.

## Encoding

- Plain text, ASCII only. Non-ASCII characters in strings are written as `\uXXXX`.
- LF line endings, final newline.
- MIME type `application/x-proper2d`, extension `.p2d`.

## Canonical layout

The writer always produces the same text for the same drawing, so files diff well:

- Top-level keys in this order: `format`, `version`, `units`, `part` (library part
  files only), `saved`, `settings`, `nextId`, `layers`, `params`, `points`, `entities`, `constraints`,
  `groups`, `parts`, `images`.
- Each top-level key starts a line. Arrays put one record per line; an empty array is
  written as `[]` on the key's line.
- Separators are `": "` and `", "`. Keys inside a record have a fixed order (below).
- Numbers are rounded to 9 decimals (1e-9 mm), written as the shortest JSON number
  (no trailing zeros, `-0` becomes `0`).
- `layers` and `points` are sorted by id; `entities` are in draw order (first is drawn
  first); `params` keep the user's order.

## Top level

| Key | Type | Meaning |
|---|---|---|
| `format` | `"proper2d"` | File type marker |
| `version` | integer | Format version, currently `9` |
| `units` | `"mm"` | Unit of all stored lengths; always mm (the display unit is `settings.unit`) |
| `part` | object | Only in a library part file: the part's metadata, see Parts |
| `saved` | string | Time of the last save, UTC: `"2026-12-21T08:30:00Z"`; absent when the drawing was never saved by hand (version 9) |
| `settings` | object | See below |
| `nextId` | integer | Only when needed: the first id never used in this drawing. Written when the newest records were deleted, so their numbers are not used again (version 7) |
| `layers` | array | At least the layer named `"0"` |
| `params` | array | Parameters `{name, expr}` in user order |
| `points` | array | Solver points `{id, x, y}` shared by entities |
| `entities` | array | Geometry, see below |
| `constraints` | array | Constraints and dimensions, sorted by id, see below |
| `groups` | array | Groups, sorted by id, see below |
| `parts` | array | Part definitions, sorted by id, see Parts |
| `images` | array | Bitmap data used by image entities, sorted by id, see Images |

IDs are positive integers, unique across layers, points, entities, polyline segments,
constraints, groups, parts and images in one file. The content of a part has its own id space
(the ids inside one part's content are unique within it).

### settings

`{"precision": 3, "anglePrecision": 3, "unit": "mm", "grid": 0, "currentLayer": 1, "ltscale": 1}`

- `ltscale`: drawing linetype scale > 0 (DXF `$LTSCALE`); missing means 1.
- `axes` (optional, version 7): `false` when the X / Y axes and the origin are switched off in
  this drawing; missing means on.
- `fonts` (optional, Phase 7): font references `{name, kind, source, path}` loaded again
  on open; `kind` is `"outline"` or `"single"`, `source` `"file"` or `"system"`.
- `layerStates` (optional, Phase 12; written only when not empty): saved layer states
  `{name, layers: [{layer, visible, frozen, locked}]}`. Names are unique; `layer` must be
  the id of a layer in the file.

- `precision`: decimals of lengths on screen, 0..9.
- `anglePrecision` (version 5): decimals of angles on screen, 0..9.
- `unit` (version 5): display unit, `"mm"` or `"in"`. An inch drawing shows and takes
  every length in inches (coordinates, properties, and dimension and parameter values
  used as lengths). Stored numbers stay mm; a dimension's `expr` is in the display unit,
  so a plain-number dimension of 1 in is stored as `"1"` with the geometry 25.4 mm long.
- `grid`: fixed grid spacing in mm, `0` = adaptive grid.
- `currentLayer`: id of the layer new entities go to.

### layers

Key order: `id, name, parent, color, linetype, lineweight, visible, frozen, locked,
export, construction`, and `snap` when it is off.

- `snap`: `false` when nothing snaps to the objects of the layer (version 7); missing means on.
- `dims`, `cons` (version 8): `false` when the dimensions / the constraint symbols of the
  layer's objects are not shown; missing means shown.
- `parent`: `null` for a top-level layer, else the id of its parent layer (Phase 12). No
  cycles. A sublayer is hidden, frozen, locked, not exported or construction when its
  parent is (inherited, not stored); color, linetype and lineweight are its own.
- `color`: `#rrggbb` (lower case).
- `linetype`: one of `CONTINUOUS DASHED HIDDEN CENTER DOT DASHDOT PHANTOM BORDER DIVIDE`.
- `lineweight`: mm, >= 0.
- `export`: included in DXF/SVG/PDF/PNG export; `construction`: never exported, drawn
  dashed.
- Layer `"0"` always exists and cannot be renamed or deleted.

### entities

Key order: `id, type, layer`, the geometry keys of the type, then the attributes that
differ from their defaults, in the order `color, linetype, lineweight, ltscale,
construction, locked`.

| type | Geometry keys | Notes |
|---|---|---|
| `point` | `p` | point id |
| `line` | `p1`, `p2` | point ids |
| `arc` | `c`, `s`, `e` | center, start, end point ids; CCW from `s` to `e`; radius = \|s - c\| |
| `circle` | `c`, `r` | center point id, radius > 0 |
| `polyline` | `v`, `segs`, `closed` | vertex point ids (at least 2); segments; closed flag |
| `ellipse` | `c`, `m`, `ratio` | center and major axis end point ids; minor / major radius in (0, 1] |
| `ellipseArc` | `c`, `m`, `ratio`, `s`, `e` | as `ellipse`, CCW from start `s` to end `e` (point ids on the ellipse) |
| `spline` | `degree`, `poles`, `knots`, `weights`, `fit` | clamped NURBS: pole point ids, knots (poles + degree + 1), weights > 0, fit points `[[x, y], ...]` or `null` |
| `text` | `p`, `text`, `font`, `fontKind`, `height`, `angle`, `spacing`, `lineSpacing`, `halign`, `valign` | insert point id; lines separated by `\n`; cap height mm; angle radians; letter spacing mm; line spacing factor; `left`/`center`/`right`; `baseline`/`middle`/`top` |
| `partRef` | `b`, `d`, `part`, `scale`, `mirror`, `overrides` | part instance, see Parts; optional `distort` |
| `image` | `p`, `image`, `ax`, `ay`, `opacity`, `brightness`, `contrast`, `invert` | bitmap, see Images |

A polyline has `closed ? v.length : v.length - 1` segments; segment `i` runs from
`v[i]` to `v[i + 1]` (the last one of a closed polyline back to `v[0]`). Each segment is
`{"id", "k": "line"}` or `{"id", "k": "arc", "c", "ccw"}`: `c` is the arc's center point
id, `ccw` true when the arc turns counterclockwise from its start vertex to its end
vertex; the radius is the distance from `c` to the start vertex. Segment ids are unique
in the same id space as entities, and constraints refer to a segment by its id as to a
line or an arc. A closed polyline of 2 vertices needs an arc segment.

The string of a `text` may hold smart texts (version 9), which are shown as their values:
`=.date`, `=.time`, `=.saved` (each with an optional format in brackets), `=.filename`,
`=.filename(noext)`, `=.path`, `=.author`, `=.scale` and `=.param(expression)` or
`=.param(expression, decimals)`. The file holds the code, never the value. `==.date` shows
`=.date`. Anything else is shown as it is.

Example: `{"id": 9, "type": "polyline", "layer": 1, "v": [2, 3, 4], "segs": [{"id": 10,
"k": "line"}, {"id": 11, "k": "arc", "c": 5, "ccw": true}], "closed": false}`

Attributes and defaults:

| Key | Default | Values |
|---|---|---|
| `color` | `"bylayer"` | `"bylayer"`, `"#rrggbb"`, or ACI index 1..255 |
| `linetype` | `"bylayer"` | `"bylayer"` or a linetype name |
| `lineweight` | `"bylayer"` | `"bylayer"` or mm >= 0 |
| `ltscale` | `1` | linetype scale > 0 (DXF group 48); dash lengths x this x the drawing's |
| `construction` | `false` | never exported |
| `locked` | `false` | cannot be selected or changed |

Entities that share a point id are connected: moving the point moves both. Coincident
is not a constraint record: it merges the two points into one shared point.

### constraints

Key order: `id, type`, the point references, the entity references, then for `ang`
`sgn`, for dimensions `expr, driving, label`, and last `disabled` when set.

| type | Keys | Meaning |
|---|---|---|
| `hor`, `ver` | `l` | Line horizontal / vertical |
| `horp`, `verp` | `a`, `b` | Two points level / plumb |
| `par`, `perp` | `l1`, `l2` | Lines parallel / perpendicular |
| `tan` | `e1`, `e2` | Tangent (line-circle/arc or circle/arc pairs) |
| `eq` | `e1`, `e2` | Equal length (lines), radius (circles, arcs) or both radii (ellipses, version 7) |
| `on` | `p`, `e` | Point on a line, circle or arc |
| `mid` | `p`, `l` | Point at the middle of a line |
| `sym` | `a`, `b`, `l` | Points symmetric about a line |
| `symp` | `a`, `b`, `p` | Points symmetric about a point |
| `bis` | `l`, `l1`, `l2` | Line `l` halves the angle of `l1` and `l2` and starts at their corner (version 7) |
| `fix` | `p` | Point keeps its coordinates |
| `fixent` | `e` | All points (and a circle's radius) of an entity fixed |
| `dist` | `a`, `b` | Dimension: distance between two points |
| `hdist`, `vdist` | `a`, `b` | Dimension: `b.x - a.x` / `b.y - a.y` (may be negative) |
| `pldist` | `p`, `l` | Dimension: point to line (closest distance) |
| `lldist` | `l1`, `l2` | Dimension: distance of parallel lines (implies parallel) |
| `rad`, `dia` | `e` | Dimension: radius / diameter of a circle or arc |
| `area` | `e` | Dimension: enclosed area (mm^2) of a circle, ellipse or closed polyline (version 4) |
| `arclen` | `e` | Dimension: length of an arc or polyline arc segment (version 4) |
| `angx` | `l` | Dimension: CCW angle of a line from the X axis in degrees (version 6) |
| `minr` | `e` | Dimension: minor radius of an ellipse (version 8) |
| `pcdist` | `p`, `e`, `at`, `dir` | Dimension: point to the edge of a circle or arc (version 8) |
| `lcdist` | `l`, `e`, `at` | Dimension: line to the edge of a circle or arc (version 8) |
| `ccdist` | `e1`, `e2`, `at1`, `at2`, `dir` | Dimension: between two circles or arcs (version 8) |
| `ang` | `l1`, `l2`, `sgn` | Dimension: angle from `l1` to `l2` in degrees, CCW for `sgn` 1, CW for -1 |

Constraints (and only they) can also refer to the axes and the origin of the drawing, which
are not records (version 7): `-1` as a point is the origin, `-4` as a line the X axis and `-5`
the Y axis.

Dimension keys:

- `at`, `at1`, `at2` (version 8): the part of the circle: `in` (nearest edge) or `out`
  (farthest edge); for `ccdist` also `center`, and `mid` for the middle between the two centers.
  At least one of `at1` and `at2` is an edge (two centers are a `dist`).
- `dir` (version 8): `near` (shortest), `hor` or `ver`.
- `expr`: value expression (mm, degrees for `ang` and `angx`), not empty; may use parameters
  (`w / 2`). The formula is kept; the drawing shows its value.
- `driving`: `true` drives the geometry, `false` is a reference dimension (measures
  only, shown in parentheses).
- `label`: `[dx, dy]`, label offset in mm from the dimension's anchor.

`"disabled": true` marks a constraint that a newer one overrode: it is kept but ignored
by the solver until enabled again. The key is absent for enabled constraints.

### groups

`{"id": 40, "name": "Group 1", "members": [12, 13, 41]}`

- `members`: entity ids and group ids (nested groups), in order; at least one.
- A member belongs to at most one group, and a group never contains itself
  (directly or through nested groups).
- Deleting the last member of a group deletes the group.
- `closed` (version 5, optional): `true` for a closed group, which moves as one rigid
  object; constraints among its members are hidden and solved first in the group's own
  frame. Absent for an open group. Only on outermost groups that are closed; a closed
  group inside a closed group is allowed and acts as part of the outer one.
- `rot` (version 5, only with `closed`): the group's turn in radians since it was closed;
  inner horizontal / vertical / angle constraints refer to the group's axes turned by
  `rot`. A file with `rot` but no `closed` is refused.

`{"id": 40, "name": "Bracket", "members": [12, 13], "closed": true, "rot": 0.523598776}`

### Parts

A part definition (SPEC 11.1) in `parts`:

    {"id": 50, "name": "Hole", "description": "", "category": "Holes/Round", "tags": ["m3"], "exposed": ["d"], "source": null, "content": {
    "layers": [...],
    "params": [{"name": "d", "expr": "3.2"}],
    "points": [...],
    "entities": [...],
    "constraints": [...],
    "groups": []
    }}

- Head keys in this order: `id, name, description, category, tags, exposed, source`,
  then `content` with the six body lists written like the top-level ones, one record per
  line.
- `name`: not empty, unique in the drawing. `category`: `/` separated, may be empty.
- `exposed`: names of the content's parameters an instance can override.
- `source`: `null`, or `{library, path, hash}` of the library file the part came from
  (library name, `/` separated path in it, 64-bit FNV-1a hash of the file text as 16
  hex digits). A different hash of the current file marks the part "library version
  newer".
- `content`: the part's own layers (always a layer `"0"`), parameters, points, entities,
  constraints and groups, in part coordinates: the base point (insertion point) is the
  origin. Positions are stored solved for the default parameter values. Content may hold
  `partRef` instances of other parts of the same file (nesting); no part contains itself
  directly or through other parts.

A part instance (SPEC 11.2) is the entity `partRef`:

`{"id": 60, "type": "partRef", "layer": 1, "b": 61, "d": 62, "part": 50, "scale": 2, "mirror": false, "overrides": {"d": "5"}}`

- `b`: base point id (the part's origin goes there); `d`: direction point id, 1 mm from
  `b` (the solver keeps the distance); the part's x axis points from `b` to `d`.
- `scale` > 0: uniform scale; `mirror`: the part is mirrored in its own x axis before
  turning.
- `overrides`: exposed parameter name -> expression (written with the drawing's
  parameters), keys sorted; a missing key uses the part's default.
- Part layers: entities on the part's layer `"0"` take the instance's layer; other part
  layers map to the drawing layer of the same name.

A library part file is an ordinary drawing whose content is the part, plus the `part`
block after `units`: `{"name", "description", "category", "tags", "exposed"}`. Parts it
uses travel in its own `parts` list. A `.p2d` without `part` block imports as a part
named after the file.

### Images

An image entity places a bitmap (SPEC 12):

`{"id": 70, "type": "image", "layer": 1, "p": 71, "image": 72, "ax": [100, 0], "ay": [0, 50], "opacity": 0.5, "brightness": 0, "contrast": 0, "invert": false}`

- `p`: point id of the lower left corner of the picture.
- `ax`, `ay`: vectors `[x, y]` in mm along the picture's bottom edge (its whole width) and
  its left edge (its whole height). Any affine map is exact: rotation, scale, mirror
  (`ay` clockwise from `ax`) and skew.
- `opacity` 0..1; `brightness`, `contrast` -100..100; `invert`. These change only the
  display, never the data.
- `locked` (common attribute): the image cannot be selected (manual tracing).

The `images` array holds the pixel data, one record per line, only records used by
an image entity:

`{"id": 72, "name": "scan.png", "mime": "image/png", "w": 2000, "h": 1000, "data": "iVBORw0K...", "path": null}`

- `mime`: `image/png` or `image/jpeg`; BMP and WebP files are stored as PNG.
- `w`, `h`: size in pixels.
- `data`: base64 of the PNG or JPEG bytes as stored, or `null` for a linked image.
- `path`: file path of a linked image (desktop only; read again on open), else `null`.

## Example

    {
    "format": "proper2d",
    "version": 4,
    "units": "mm",
    "settings": {"precision": 3, "grid": 0, "currentLayer": 1, "ltscale": 1},
    "layers": [
    {"id": 1, "name": "0", "parent": null, "color": "#ffffff", "linetype": "CONTINUOUS", "lineweight": 0.25, "visible": true, "frozen": false, "locked": false, "export": true, "construction": false}
    ],
    "params": [],
    "points": [
    {"id": 2, "x": 0, "y": 0},
    {"id": 3, "x": 120, "y": 0}
    ],
    "entities": [
    {"id": 4, "type": "line", "layer": 1, "p1": 2, "p2": 3}
    ],
    "constraints": [],
    "groups": [],
    "parts": [],
    "images": []
    }

## Clipboard text

Copy and Cut also put the copied entities on the system clipboard as a complete `.p2d`
document (same format and version as files) whose origin is the reference point picked
when copying. It holds only the copied entities, their points, the constraints among
them, the parameters those use, the layers they are on, groups made only of them and the
parts their instances use, and the bitmap data of copied images. Another Proper2D window pastes it with the origin at the
picked position.

## Versions and migrations

- The reader refuses files whose `version` is newer than it supports, with a message
  asking to update Proper2D.
- Older versions are converted step by step by `src/io/p2d/migrations/index.ts`
  (`MIGRATIONS[n]` turns version n into n + 1). Every format change bumps the version and
  adds a migration with a test.
- Unknown keys are rejected, so a file is never silently read with data lost.

## History

- Version 1 (2026-12-11): layers, params, points, point/line/arc/circle entities.
  Groups added 2026-12-12 (Phase 4; the format stays open until Phase 7).
  Polylines added 2026-12-12 (Phase 5). Linetype scale (settings and entities) added
  2026-12-13. Ellipses, elliptic arcs, splines, text and font references added
  2026-12-13 (Phase 7).
- Version 2 (2026-12-13, Phase 8): part definitions in `parts`, the `partRef` entity,
  and the `part` metadata block of library part files. Migration 1 -> 2 keeps the
  drawing as it is (`parts` was always empty in version 1).
- Version 3 (2026-12-13, Phase 10): bitmaps: the `image` entity and the `images` table.
  Migration 2 -> 3 keeps the drawing as it is (`images` was always empty in version 2).
- Version 4 (2026-12-14, Phase 12): `area` and `arclen` dimensions, `settings.layerStates`,
  layer `parent` in use (sublayers). Migration 3 -> 4 keeps the drawing as it is (none of
  these could occur in version 3; `parent` was always `null`).
- Version 5 (2026-12-14, Phase 13): `settings.anglePrecision` and `settings.unit`, groups
  `closed` and `rot`. Migration 4 -> 5 sets `anglePrecision` to the old `precision`
  (angles used the length decimals before) and `unit` to `"mm"`; no group is closed.
- Version 6 (2026-12-15, Phase 15): `distort` of `partRef` (`[shear, height factor]`, only
  when the instance is stretched or skewed) and the `angx` dimension. Migration 5 -> 6
  keeps the drawing as it is (neither could occur in version 5).
- Version 7 (2026-12-16, Phase 16): constraints on the axes and the origin, `bis`, `eq` of
  ellipses, `nextId`, layer `snap`, `settings.axes`. Migration 6 -> 7 keeps the drawing as it
  is (none of these could occur in version 6).
- Version 8 (2026-12-17, Phase 19): `minr`, `pcdist`, `lcdist` and `ccdist` dimensions, layer
  `dims` and `cons`. Migration 7 -> 8 keeps the drawing as it is.
- Version 9 (2026-12-21): smart texts and `saved`. Migration 8 -> 9 writes one more `=` before a
  text that looks like a smart text (`=.date` becomes `==.date`), so it shows what it showed.
