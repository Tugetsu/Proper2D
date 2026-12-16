# Key tree (Phase 14, approved by the owner 2026-12-14)

Owner idea 2026-12-14: a letter opens a small key panel with the groups of a category,
each with its letter; the next letter goes one level down until a tool starts. Example:
M (Modify), T (Transform), R (Rotate) starts rotate. The tool palette and toolbar use the
same groups, and show the same letters.

How it works:

- On the canvas a letter of the top level opens the key panel at that group. The panel
  lists the letters of the next level; Backspace goes up one level, Esc closes it.
  Clicking an entry in the panel works too. Help > Key tree opens it at the top level.
  Other characters typed on the canvas (other letters, `=`, digits) go to the command
  line, as before.
- A leaf starts the command at once. Where a tool has options (rotate: angle, center,
  keep / delete original, copies) it opens its options dialog and the selection updates
  live while the values change (section "Option dialogs").
- There is no command line (owner 2026-12-15, Phase 16): the letters are the only way to
  start a command by typing. The codes in brackets are the names used in the code.
- T, while a tool is on: what the tool can do at this step (polyline: T C closes, T S T
  makes the next segment a tangent arc). The letters are on the tool's card.
- A digit on the canvas opens the boxes for a point's X and Y (or the values of the
  step); with no tool on, the number of an object to select.
- The letters are fixed (this table, `src/app/keytree.ts`); Ctrl / Alt / function-key
  shortcuts stay editable in Edit > Keyboard shortcuts.

Letters are chosen from the name where possible. In brackets: the command code it runs.

## D - Draw

- P Point (po)
- L Line: L polyline (py), B bisector (lb)
- A Arc: C center, point, angles (ar), 3 three points (a3), R 2 points and radius (ad),
  A 2 points and angle (a2), L 2 points and length (al), H 2 points and height (ah),
  D concentric with distance (ao), P concentric through point (ag),
  N tangentially connected (an), T tangent, point, radius (at)
- C Circle: C center, point (ci), R center, radius (cr), D center, diameter (ca),
  2 two points (c2), 3 three points (c3), A 2 points and radius (cd),
  O concentric with distance (cc), P concentric through point (cg),
  T Tangent: P tangent and 2 points (ct1), R tangent, point, radius (ctp),
  T 2 tangents and point (ct2), D 2 tangents and radius (ctr), 3 three tangents (ct3)
- S Shape: R rectangle (re), S rectangle with size (rs), 3 rectangle 3 points (r3),
  P polygon center, corner (pg1), C polygon 2 corners of a side (pg2),
  E polygon center, side (pg3), D polygon side, side (pg4), T star (pt),
  L Slot: S straight (sl1), C center, start, end (sl2), 3 three points (sl3)
- E Ellipse: P center, point, ratio (ep), A ellipse arc (ea), R with radii (ei),
  D with diameters (ed)
- U Curve: C spline control points (sp), F spline fit points (sl), B Bezier pen (bp),
  I insert fit point (ni), A append fit point (na), R remove fit point (nr),
  S simplify spline (np)
- T Text: T text (te), E edit text (mt), C text to curves (xp), F load font file (lf),
  S load system font (fy)
- I Image: I insert image (im), S scale by two points (imagescale), T trace image
  (imagetrace), M set up manual tracing (imagetracing)

## M - Modify

- T Transform: M move / copy (mv), R rotate (ro), S scale (sz), F scale by factors
  (scaleby), I mirror (mi), H flip horizontal (fh), V flip vertical (fv),
  L rotate 90 counterclockwise (rot+), K rotate 90 clockwise (rot-),
  O move and rotate (mr), 2 rotate two (r2)
- A Align: L left (align-left), C horizontal centers (align-hcenter), R right
  (align-right), T top (align-top), M vertical centers (align-vcenter), B bottom
  (align-bottom), S to last selected on / off (alignlast), H distribute horizontally
  (dist-h), V distribute vertically (dist-v), E align reference points (ae),
  A align... (ma)
- C Copy: D duplicate (duplicate), G grid array (ay), C circular array (ac)
- O Offset (of)
- K Cut: T trim (rm), E extend (ex), I intersect (ix), D divide (di),
  M break out manual (b2), P break out gap (d3), C clip to rectangle (clr),
  H stretch (ss)
- F Fillet: R round (rn), C chamfer (ch)
- P Polyline: J join / weld (oc), F from segments (og), X explode (xp), R reverse (rv),
  I insert node (oa), A append node (op), D delete node (od), B delete nodes between
  (ob), T trim segments (ot), S relocate start point (or), C change segment type (ox),
  L arc segments to lines (arclines), M simplify (os), O close (oe), N open (oj)
- B Boolean operations (ow)
- R Draw order: F bring to front (mf), B send to back (mb)
- Y Property painter (pi)
- L Lock: L lock (lock), U unlock all objects (unlockall)
- U Clean up: D detect duplicates (md), Z detect zero-length (mz)
- E Erase (er)

## C - Constrain and dimension

- G Geometric: C coincident (kc), O point on object (ko), H horizontal (kh),
  V vertical (kv), P parallel (kp), N perpendicular (kn), T tangent (kt),
  E equal (ke), M midpoint (km), Y symmetric (ks),
  F fix point (kf), X fix entity (kx)
- D Dimension: S smart (d), D distance (da), H horizontal (dh), V vertical (dv),
  P point-line (dp), L line-line (dl), R radius (dr), I diameter (dd), A angle (dn),
  X angle from x axis (dx), C arc length (dc), Q area (dq), M measure only on / off (kd), Z reset label (dz)
- A Auto-constrain... (ka)
- W While drawing: C coincident (xac), O point on object (xao), M midpoint (xam),
  H horizontal / vertical (xah)

## S - Select

A all (ta), N none (tn), I invert (ti), R rectangular area (tr), P polygon (tp),
C connected (tc), X intersected (tx), L by layer (tl), F by color (tf), T same type (ty),
S store (ts), U use stored (tu)

## N - Snap

- F free (sf), G grid (sg), E end (se), M middle (sm), C center (sc), O on entity (st),
  I intersection (si), P perpendicular (su), T tangential (sb), A auto (sa)
- R Restriction: N off (en), O orthogonal (eo), H horizontal (eh), V vertical (ev),
  A angle / length (el)
- U Manual: R reference points (sr), D distance from end (sd), M middle manual (sn),
  H distance manual (sh), I intersection manual (sy), C coordinate (sx), P polar (so),
  X X/Y from points (px), L lock snap (sq), S selection reference points (sk)
- Z set relative zero (rz), K lock relative zero (rl), S snap radius (snapradius),
  V snap values (snapvalues)

## I - Info

P position (io), R position relative (iv), O polar position (il), Q polar relative (it),
D distance point-point (ip), E distance entity-point (ie), N distance entity-entity (in),
A angle (ia), L total length (is), G polygon area (ir), C circle / arc area (ic),
Y polyline area (ii)

## L - Layer

A add layer (ya), U add sublayer (yu), V toggle visibility (yv), F toggle freeze (yf),
K toggle lock (yl), O show only current (yo), S show all (ys), H hide all (yh),
Z freeze others (yz), T thaw all (yw), L lock others (yk), N unlock all (yn),
X set parent (yx), D duplicate (yy), C from selection (yt), P purge (yp),
M layer states (ym), J move selection here (yj), B activate layer of entity (yb),
E select entities of current layer (yc), R deselect them (yd)

## G - Group

G group (group), U ungroup (ungroup), C close / open (closegroup), L leave (leavegroup)

## P - Part

- C create from selection (bc), I insert (bi), E edit (be), O edit in own view (partown),
  F finish editing (partfinish), X explode instance (xp), R properties / rename (br),
  D duplicate (bd), K delete part (bx), U purge unused (bu)
- L Library: P panel (bl), E export part (libexport), I import part file (libimport),
  U update from library (libupdate), F folders (libfolders), Z export zip (libzipexport),
  Y import zip (libzipimport)

## V - View

- I zoom in (zoomin), O zoom out (zoomout), E extents (za), S selection (zs),
  W window (zw), P previous (zv), G grid (gr), R cursor readout (readout)
- A Panels: L layers (gy), P properties (gp), C constraints (gc), V parameters (gv),
  G groups (groupspanel), M message line (gm), S status bar (gs), B library (bl)
- Y Overlays: G constraint glyphs (gg), C state colors (gd), D direction (vd),
  S start point (vs), O draw order (vo)

## F - File

- N new (new), O open (open), S save (save), A save as (saveas), R revert (revert),
  C recent files (recent), F show in file manager (reveal), W close (close), Q quit (quit)
- I Import: D DXF (importdxf), W DWG (importdwg), S SVG (importsvg), P PDF (importpdf)
- E Export: D DXF (exportdxf), S SVG (exportsvg), P PDF (exportpdf), N PNG (exportpng)

## E - Edit

- U undo (oo), R redo (uu), X cut (cut), C copy (cp), V paste (ps), D duplicate
  (duplicate), E delete (er), N convert drawing unit (cu), L linetype scale (ltscale)
- P Preferences: D drawing (drawprefs), A application (prefs), K shortcuts (shortcuts)

## H - Help

K key tree (keytree), U check for updates (update), A about (about)

## Option dialogs

A tool that needs numbers shows a dialog like QCAD's options dialogs, with a picture of
what the values mean. The selection previews the result live while a value changes;
OK applies, Esc cancels. First tools: move / copy, rotate, scale, mirror, offset, grid
array and circular array. Common fields: number of copies (delete original, keep
original, multiple copies with a count) and "use current layer and attributes".
