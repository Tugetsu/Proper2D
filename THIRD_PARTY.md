# Third-party components

Project license: GPL-3.0-or-later. Every entry must be GPL-3.0 compatible.
Versions are the installed versions; `tests/unit/project.test.ts` checks that every
direct dependency in `package.json` is listed here with its installed version and the
license field of its package.

## npm packages

| Name | Version | License | URL | Used for |
|---|---|---|---|---|
| `@salusoft89/planegcs` | 1.3.0 | LGPL-2.0-or-later | https://github.com/Salusoft89/planegcs | Constraint solver (FreeCAD PlaneGCS, WASM); shipped in the app |
| `preact` | 11.3.0 | MIT | https://github.com/preactjs/preact | UI panels; shipped in the app |
| `@tauri-apps/api` | 2.13.0 | Apache-2.0 OR MIT | https://github.com/tauri-apps/tauri | Desktop app: calls into the Tauri shell; shipped in the app |
| `@tauri-apps/plugin-dialog` | 2.9.0 | MIT OR Apache-2.0 | https://github.com/tauri-apps/plugins-workspace | Desktop app: native open/save dialogs; shipped in the app |
| `@tauri-apps/plugin-updater` | 2.14.1 | MIT OR Apache-2.0 | https://github.com/tauri-apps/plugins-workspace | Desktop app: Help > Check for updates; shipped in the app |
| `@tauri-apps/plugin-process` | 2.4.0 | MIT OR Apache-2.0 | https://github.com/tauri-apps/plugins-workspace | Desktop app: restart after an update; shipped in the app |
| `@tauri-apps/cli` | 2.13.0 | Apache-2.0 OR MIT | https://github.com/tauri-apps/tauri | Builds the desktop app and its installers (dev only) |
| `vite` | 8.4.2 | MIT | https://github.com/vitejs/vite | Build and dev server (dev only) |
| `vitest` | 5.1.2 | MIT | https://github.com/vitest-dev/vitest | Unit tests (dev only) |
| `typescript` | 6.0.3 | Apache-2.0 | https://github.com/microsoft/TypeScript | Type checking (dev only) |
| `eslint` | 10.16.0 | MIT | https://github.com/eslint/eslint | Linting (dev only) |
| `@eslint/js` | 10.0.1 | MIT | https://github.com/eslint/eslint | ESLint recommended rules (dev only) |
| `typescript-eslint` | 8.75.0 | MIT | https://github.com/typescript-eslint/typescript-eslint | ESLint TypeScript rules (dev only) |
| `globals` | 17.15.0 | MIT | https://github.com/sindresorhus/globals | ESLint global names (dev only) |
| `@playwright/test` | 1.66.0 | Apache-2.0 | https://github.com/microsoft/playwright | E2e tests with Chromium (dev only) |
| `ajv` | 8.20.0 | MIT | https://github.com/ajv-validator/ajv | JSON Schema validation of .p2d files in tests (dev only) |
| `opentype.js` | 2.0.2 | MIT | https://github.com/opentypejs/opentype.js | Reads TTF / OTF fonts (outlines, OpenType-SVG table) for text; shipped in the app |
| `@types/node` | 26.6.12 | MIT | https://github.com/DefinitelyTyped/DefinitelyTyped | Node type definitions for tests and scripts (dev only) |
| `@mlightcad/libredwg-web` | 0.9.11 | GPL-3.0 | https://github.com/mlightcad/libredwg-web | DWG import: GNU LibreDWG (GPL-3.0-or-later) compiled to WASM, run in a Web Worker; shipped in the app |
| `pdfjs-dist` | 6.5.438 | Apache-2.0 | https://github.com/mozilla/pdf.js | PDF import (vector paths of one page), loaded on demand; also reads the PDF export back in tests; shipped in the app |

Notes:

- LGPL-2.0-or-later and Apache-2.0 are compatible with GPL-3.0-or-later.
- Dev-only tools are not part of the distributed application.
- `@mlightcad/libredwg-web` gives its license as "GPL-3.0" (GPL-3.0-only) and ships no license file; its
  core, GNU LibreDWG, is GPL-3.0-or-later. Proper2D (GPL-3.0-or-later) may be combined with it; the combined
  application is distributed under GPL-3.0.

## Rust crates (desktop app, `src-tauri/Cargo.toml`)

Direct dependencies below. The exact versions of all compiled crates are pinned in
`src-tauri/Cargo.lock`. Survey of the Windows build (2026-12-12, `cargo metadata`,
normal and build dependencies): 250 crates, licenses MIT and/or Apache-2.0 (most),
Unicode-3.0 (18, ICU data), Unlicense OR MIT, MPL-2.0 (5: cssparser, selectors and
related crates of the webview stack; file-level copyleft, GPL-3.0 compatible),
BSD-3-Clause, Zlib, 0BSD, CC0-1.0 - all compatible with GPL-3.0-or-later. Linux builds
add GTK/WebKitGTK binding crates (MIT). Repeat the survey when Cargo.lock changes.

| Name | Version | License | URL | Used for |
|---|---|---|---|---|
| `tauri` | 2 | Apache-2.0 OR MIT | https://github.com/tauri-apps/tauri | Desktop shell (window, webview, IPC) |
| `tauri-build` | 2 | Apache-2.0 OR MIT | https://github.com/tauri-apps/tauri | Build script of the desktop app |
| `tauri-plugin-dialog` | 2 | Apache-2.0 OR MIT | https://github.com/tauri-apps/plugins-workspace | Native open/save dialogs |
| `tauri-plugin-updater` | 2 | Apache-2.0 OR MIT | https://github.com/tauri-apps/plugins-workspace | Update check, download and signature check |
| `tauri-plugin-process` | 2 | Apache-2.0 OR MIT | https://github.com/tauri-apps/plugins-workspace | Restart after an update |
| `serde_json` | 1 | MIT OR Apache-2.0 | https://github.com/serde-rs/json | Recent-files list in the app data folder |

## Ported source code

| Name | Version | License | URL | Used for |
|---|---|---|---|---|
| Potrace (Peter Selinger) | 1.16 | GPL-2.0-or-later | https://potrace.sourceforge.net | Bitmap tracing algorithm, ported to TypeScript in `src/trace/potrace.ts` (auto trace, Phase 10) |

## Platform components (not bundled)

| Name | License | Used for |
|---|---|---|
| Microsoft Edge WebView2 Runtime (Windows) | Microsoft software license (system component) | Desktop app web view on Windows; installed by the NSIS/MSI installer bootstrapper when missing |
| WebKitGTK (Linux) | LGPL-2.1-or-later | Desktop app web view on Linux; a package dependency |

## Data

| Name | Version | License | URL | Used for |
|---|---|---|---|---|
| ezdxf ACI color table | 1.4.5 | MIT | https://github.com/mozman/ezdxf | ACI palette values in `src/core/colors.ts` (generated) |
| LibreDWG test data (10 DWG files) | 0.13.3 | GPL-3.0-or-later | https://github.com/LibreDWG/libredwg/tree/master/test/test-data | DWG import test fixtures in `tests/fixtures/dwg/` (not shipped) |

## Python tools (dev only)

| Name | Version | License | URL | Used for |
|---|---|---|---|---|
| ezdxf | 1.4.5 | MIT | https://github.com/mozman/ezdxf | Validates exported DXF in tests (`pip install ezdxf`) |

## Icons

All icons in `assets/icons/` are original drawings made for Proper2D (GPL-3.0-or-later).

## Fonts

Shipped in `assets/fonts/`, each set with its license / attribution files beside it
(copied unchanged from the upstream release; the build emits them next to the fonts).
Downloaded 2026-12-13 (owner decision 2026-12-12).

| Name | Version | License | URL | Files |
|---|---|---|---|---|
| Liberation Sans, Serif, Mono (Regular) | 2.1.5 | OFL-1.1 | https://github.com/liberationfonts/liberation-fonts (release 2.1.5, liberation-fonts-ttf-2.1.5.tar.gz) | `liberation/*.ttf`, `LICENSE`, `AUTHORS` |
| DejaVu Sans (Book) | 2.37 | Bitstream Vera / Arev font license (permissive; DejaVu changes public domain) | https://github.com/dejavu-fonts/dejavu-fonts (release version_2_37, dejavu-fonts-ttf-2.37.zip) | `dejavu/DejaVuSans.ttf`, `LICENSE`, `AUTHORS` |
| Hershey fonts (.jhf: Roman simplex/duplex/triplex, script simplex/complex, italic, Gothic English/German/Italian, Greek, Greek simplex, Cyrillic, Futura light) | Usenet distribution, as packaged by hershey-fonts (master, 2026-12-13) | Hershey use notice (free use; the acknowledgements in `hershey.txt` must be shipped) | https://github.com/kamalmostafa/hershey-fonts | `hershey/*.jhf`, `hershey.txt` |

Notes:

- OFL-1.1 fonts may be bundled with GPL software; the fonts keep their own license.
- The Bitstream Vera license allows redistribution with other software; the font names
  must not be used for modified fonts (the fonts are not modified).
- The Hershey notice asks that the acknowledgements (Dr. A. V. Hershey, U.S. National
  Bureau of Standards; data format by James Hurt, Cognition, Inc.) ship with the font
  data; `hershey/hershey.txt` holds them. The hershey-fonts packaging code (GPL-2.0) is
  not used; only the .jhf data and the notice are copied.
