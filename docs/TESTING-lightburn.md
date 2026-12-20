# DXF / SVG export - LightBurn manual checklist

Automated tests check the exported files with ezdxf (`tests/unit/dxf9.test.ts`) and
read SVG and PDF back (`tests/unit/svg9.test.ts`, `tests/unit/pdf9.test.ts`). This list
checks what only LightBurn can tell: that it opens the files and shows the same shapes,
size and layer colors. Run it before a release and after changes to the DXF or SVG
writers. Write the date, LightBurn version, Proper2D version and result at the end.

## Test drawing

Make one drawing with:

- Layer `0` (white), layer `Cut` (red, ACI 1) and layer `Engrave` (true color
  `#123456`), all exportable; one construction line.
- A line, a circle (r 10), an arc, a closed polyline with arc segments (bulges), an
  ellipse, an elliptic arc, a spline, a polyline with Bezier segments, a text in an
  outline font, and two instances of one part (one turned by 30 degrees, one mirrored).
- Overall size about 200 x 100 mm, lower left corner at 0,0.

## DXF R2000 (default options)

- [ ] File > Export..., DXF, version R2000, everything else default; the status bar
      shows the file name, the entity count and 1 skipped (the construction line).
- [ ] LightBurn: File > Import opens it without a warning.
- [ ] Size in LightBurn's numeric edit matches the drawing's extents (mm).
- [ ] Circles and arcs are true circles (LightBurn shows them as circles / arcs, not
      many short lines); the ellipse and spline look smooth.
- [ ] Each Proper2D layer color lands on a LightBurn layer of that color (red stays red,
      `#123456` takes the nearest LightBurn color); white layer `0` lands on black.
- [ ] The text comes in as text (TEXT) or, with "Text: Curves", as closed shapes.
- [ ] Both part instances are where they are in Proper2D (turned / mirrored).

## DXF R2000, part instances as BLOCK / INSERT

- [ ] Export with "Part instances: BLOCK / INSERT"; LightBurn shows the instances at
      the same places (it explodes blocks on import).

## DXF R12

- [ ] Export with version R12; LightBurn opens it; curves are smooth polylines (0.01
      mm); sizes and colors as above.

## Options

- [ ] Selection only: only the selected entities arrive.
- [ ] Layers "All visible layers": a layer with Exportable off is included; a hidden
      layer is not.
- [ ] Splines and ellipses as polylines (0.05 mm): LightBurn shows polylines that follow
      the curves.

## SVG

- [ ] File > Export SVG...; LightBurn imports it at the same size (mm, 1:1) and position;
      layer colors as above.

## Results

| Date | LightBurn | Proper2D | OS | Result / notes |
|---|---|---|---|---|
