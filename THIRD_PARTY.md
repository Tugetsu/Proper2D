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
| `@preact/signals` | 2.12.0 | MIT | https://github.com/preactjs/signals | UI state; shipped in the app |
| `vite` | 8.4.2 | MIT | https://github.com/vitejs/vite | Build and dev server (dev only) |
| `vitest` | 5.1.2 | MIT | https://github.com/vitest-dev/vitest | Unit tests (dev only) |
| `typescript` | 6.0.3 | Apache-2.0 | https://github.com/microsoft/TypeScript | Type checking (dev only) |
| `eslint` | 10.16.0 | MIT | https://github.com/eslint/eslint | Linting (dev only) |
| `@eslint/js` | 10.0.1 | MIT | https://github.com/eslint/eslint | ESLint recommended rules (dev only) |
| `typescript-eslint` | 8.75.0 | MIT | https://github.com/typescript-eslint/typescript-eslint | ESLint TypeScript rules (dev only) |
| `globals` | 17.15.0 | MIT | https://github.com/sindresorhus/globals | ESLint global names (dev only) |
| `@playwright/test` | 1.66.0 | Apache-2.0 | https://github.com/microsoft/playwright | E2e tests with Chromium (dev only) |
| `ajv` | 8.20.0 | MIT | https://github.com/ajv-validator/ajv | JSON Schema validation of .p2d files in tests (dev only) |
| `@types/node` | 26.6.12 | MIT | https://github.com/DefinitelyTyped/DefinitelyTyped | Node type definitions for tests and scripts (dev only) |

Notes:

- LGPL-2.0-or-later and Apache-2.0 are compatible with GPL-3.0-or-later.
- Dev-only tools are not part of the distributed application.

## Data

| Name | Version | License | URL | Used for |
|---|---|---|---|---|
| ezdxf ACI color table | 1.4.5 | MIT | https://github.com/mozman/ezdxf | ACI palette values in `src/core/colors.ts` (generated) |

## Python tools (dev only)

| Name | Version | License | URL | Used for |
|---|---|---|---|---|
| ezdxf | 1.4.5 | MIT | https://github.com/mozman/ezdxf | Validates exported DXF in tests (`pip install ezdxf`) |

## Icons

All icons in `assets/icons/` are original drawings made for Proper2D (GPL-3.0-or-later).

## Fonts

None yet.
