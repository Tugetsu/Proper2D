# .p2d file format

Version 1. The format may still change until Phase 7 ends (owner decision 2026-12-12);
after that every change bumps the version and adds a migration. Machine-readable schema: `src/io/p2d/p2d-v1.schema.json` (JSON Schema 2020-12,
checked by `tests/unit/p2d.test.ts`). Writer: `src/io/p2d/writer.ts`, reader:
`src/io/p2d/reader.ts`.

## Encoding

- Plain text, ASCII only. Non-ASCII characters in strings are written as `\uXXXX`.
- LF line endings, final newline.
- MIME type `application/x-proper2d`, extension `.p2d`.

## Canonical layout

The writer always produces the same text for the same drawing, so files diff well:

- Top-level keys in this order: `format`, `version`, `units`, `settings`, `layers`,
  `params`, `points`, `entities`, `constraints`, `groups`, `parts`, `images`.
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
| `version` | integer | Format version, currently `1` |
| `units` | `"mm"` | Drawing unit; always mm in version 1 |
| `settings` | object | See below |
| `layers` | array | At least the layer named `"0"` |
| `params` | array | Parameters `{name, expr}` in user order |
| `points` | array | Solver points `{id, x, y}` shared by entities |
| `entities` | array | Geometry, see below |
| `constraints` | array | Constraints and dimensions, sorted by id, see below |
| `groups` | array | Groups, sorted by id, see below |
| `parts`, `images` | array | Empty in version 1 (later phases) |

IDs are positive integers, unique across layers, points, entities, polyline segments,
constraints and groups in one file.

### settings

`{"precision": 3, "grid": 0, "currentLayer": 1, "ltscale": 1}`

- `ltscale`: drawing linetype scale > 0 (DXF `$LTSCALE`); missing means 1.

- `precision`: display decimals, 0..9.
- `grid`: fixed grid spacing in mm, `0` = adaptive grid.
- `currentLayer`: id of the layer new entities go to.

### layers

Key order: `id, name, parent, color, linetype, lineweight, visible, frozen, locked,
export, construction`.

- `parent`: `null` (sublayers come in a later phase).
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

A polyline has `closed ? v.length : v.length - 1` segments; segment `i` runs from
`v[i]` to `v[i + 1]` (the last one of a closed polyline back to `v[0]`). Each segment is
`{"id", "k": "line"}` or `{"id", "k": "arc", "c", "ccw"}`: `c` is the arc's center point
id, `ccw` true when the arc turns counterclockwise from its start vertex to its end
vertex; the radius is the distance from `c` to the start vertex. Segment ids are unique
in the same id space as entities, and constraints refer to a segment by its id as to a
line or an arc. A closed polyline of 2 vertices needs an arc segment.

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
| `eq` | `e1`, `e2` | Equal length (lines) or radius (circles, arcs) |
| `on` | `p`, `e` | Point on a line, circle or arc |
| `mid` | `p`, `l` | Point at the middle of a line |
| `sym` | `a`, `b`, `l` | Points symmetric about a line |
| `symp` | `a`, `b`, `p` | Points symmetric about a point |
| `fix` | `p` | Point keeps its coordinates |
| `fixent` | `e` | All points (and a circle's radius) of an entity fixed |
| `dist` | `a`, `b` | Dimension: distance between two points |
| `hdist`, `vdist` | `a`, `b` | Dimension: `b.x - a.x` / `b.y - a.y` (may be negative) |
| `pldist` | `p`, `l` | Dimension: point to line (closest distance) |
| `lldist` | `l1`, `l2` | Dimension: distance of parallel lines (implies parallel) |
| `rad`, `dia` | `e` | Dimension: radius / diameter of a circle or arc |
| `ang` | `l1`, `l2`, `sgn` | Dimension: angle from `l1` to `l2` in degrees, CCW for `sgn` 1, CW for -1 |

Dimension keys:

- `expr`: value expression (mm, degrees for `ang`), not empty; may use parameters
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

## Example

    {
    "format": "proper2d",
    "version": 1,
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
  2026-12-13.
