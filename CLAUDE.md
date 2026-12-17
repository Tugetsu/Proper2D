# CLAUDE.md - Proper2D

Proper2D is a 2D CAD program for laser and CNC parts. It works like QCAD (precise
drafting, snaps, layers) and adds a geometric constraint solver,
driving dimensions and a named parameter table. Transform handling (selection box
with scale/rotate handles, numeric X/Y/W/H/angle) follows LightBurn.

Read these before working:

- `docs/SPEC.md`     - what the program does (functional specification)
- `docs/ROADMAP.md`  - phases, acceptance criteria, QCAD feature mapping
- `docs/DECISIONS.md` - decisions made during development (append-only log)

## Working rules

1. Work only on the current phase in `docs/ROADMAP.md`. Do not start features from
   later phases unless the current phase needs a minimal stub of them.
2. Do not guess. If the spec is unclear, contradictory or silent on something that
   changes behaviour, data format or UI, stop and ask the user. Record the answer in
   `docs/DECISIONS.md` (date, question, decision, reason).
3. Every acceptance criterion in the roadmap needs an automated test (unit or e2e).
   Tick the checkbox in `docs/ROADMAP.md` only when its test passes.
4. Be strict and honest in reports: say what was tested, what was not, and what is
   known to be broken. No "should work".
5. When a task changes the file format, bump the format version and add a migration
   (see SPEC section "File format").
6. Keep the reference prototype in `prototype/` untouched. Port code from it; do not
   import from it.

## Code conventions

- TypeScript, `strict: true`, ES2022 modules. No `any` without a comment explaining why.
- ASCII only in all source files, comments, test data and docs. No Unicode arrows,
  dashes, degree signs, diameter signs or smart quotes. Where the UI must show such a
  symbol, write it as an escape in code (`'\u00B0'`, `'\u00D8'`).
- Comments: `//` for single-line comments, also at the end of a code line.
  Use `/* */` only for blocks where no code shares the lines.
  Good: `let n = 0; // Segment count`
  Bad:  `let n = 0; /* segment count */`
- 4-space indent, single quotes, semicolons, max line length 120.
- Units: internal length unit is mm, internal angles are radians. UI angles are
  degrees. Convert only at the UI / file boundary.
- All tolerances live in `src/core/tolerance.ts`. No magic epsilons elsewhere.
- Pure geometry code (`src/core`, `src/solver`, `src/io`) must not touch the DOM so it
  can run in unit tests and Web Workers.

## Architecture (summary, details in SPEC)

    src/
      core/      geometry math, entity types, document model, layers, transactions/undo
      solver/    PlaneGCS bridge, subsystem partitioning, diagnostics
      io/        .p2d text format, DXF, DWG (worker), SVG, PDF, PNG, clipboard
      snap/      snap engine and restrictions
      tools/     interactive tools as state machines (draw, modify, select, transform)
      render/    canvas renderer, hit testing, overlays (cursor readout, handles)
      ui/        layout, docks, tool palette, property editor, layer list, value boxes
      app/       startup, wiring, settings
    tests/unit/  vitest
    tests/e2e/   Playwright (drives the real UI, takes screenshots)
    src-tauri/   desktop shell (from the desktop phase on)
    assets/icons/ SVG icons (see THIRD_PARTY.md for origin and license of each)
    prototype/   earlier single-file prototype, reference only

Key rules:

- The document model is the single source of truth. Every change goes through a
  transaction (`doc.transact(label, fn)`) that records the before/after state of the
  touched records for undo/redo. Tools never mutate entities directly.
- Only entities connected through constraints are sent to the solver, partitioned into
  independent subsystems. Unconstrained geometry never goes to the solver.
- A transaction whose solve fails (conflict, non-convergence, new redundancy) is rolled
  back and reported. Destructive operations (delete, boolean, explode) may drop
  constraints but must report how many.
- Renderer reads the model; it never owns state.
- UI layout: only the tool palette (draw tools and constraint tools) on the LEFT, property
  editor, layer list, library and the other panels on the RIGHT, message line and status bar at
  the bottom (owner decision 2026-12-11, replaces palette right / panels left). Panels
  in the right dock can be reordered by drag, put together as tabs, hidden and collapsed;
  the dock can be minimized.

## Stack and dependencies

- Build: Vite. Tests: vitest (unit), Playwright with Chromium (e2e).
- UI panels: Preact with signals. Drawing area: Canvas 2D (WebGL only if a phase
  requires it for performance).
- Solver: `@salusoft89/planegcs` (FreeCAD PlaneGCS in WASM, LGPL-2.0-or-later).
- Project license: GPL-3.0-or-later. Every dependency must be GPL-3.0 compatible.
  Before adding any dependency or icon file: check its license, add it to
  `THIRD_PARTY.md` (name, version, license, URL, what it is used for).
- Desktop: Tauri 2 (Windows 11 and Linux). The web build must keep working in Chrome,
  Edge and Firefox without the desktop shell.

## Commands

    npm install
    npm run dev          # Vite dev server
    npm run build        # production web build -> dist/
    npm run test         # vitest unit tests
    npm run test:e2e     # Playwright e2e tests (headless Chromium)
    npm run lint         # eslint + tsc --noEmit
    npm run check:ascii  # fails on any non-ASCII byte in src/, tests/, docs/
    npm run tauri dev    # desktop shell (desktop phase on)
    npm run tauri build  # desktop installers

Run `npm run lint && npm run check:ascii && npm run test` before reporting a task
done. Run `npm run test:e2e` when UI or tools changed.

## Testing rules

- Geometry and file-format code: unit tests with exact expected values (tolerance from
  `tolerance.ts`). File formats: round-trip tests (write -> read -> compare).
- DXF/DWG import: keep small sample files in `tests/fixtures/`. Exported DXF must be
  re-read by the importer and by `ezdxf` (Python) in CI.
- Tools: e2e tests drive the mouse and keyboard like a user, then assert on the
  document model through the test hook `window.__proper2d` (exposed only in dev/test
  builds) and save a screenshot to `tests/e2e/screenshots/`.
- Look at the screenshots of changed UI before reporting done.
- Performance tests: see SPEC section "Performance". A regression beyond budget fails
  the test.
