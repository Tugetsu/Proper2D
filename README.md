# Proper2D

Proper2D is 2D CAD software with constraints, made for drawing laser and CNC parts.
It combines QCAD-style precise drafting with a parametric constraint solver (FreeCAD's
PlaneGCS) and LightBurn-style object handling. It runs in the browser and as a desktop
app for Windows 11 and Linux.

Status: early development (version 0.5.3). Phases 0 to 17 and 19 of the
[roadmap](docs/ROADMAP.md) are built; a few boxes still wait for manual checks (the
installers and file association of Phase 3, DXF export in LightBurn of Phase 9).

## Download and install (Windows)

1. Open the [latest release](https://github.com/Tugetsu/Proper2D/releases/latest).
2. Under **Assets**, download `Proper2D_<version>_x64-setup.exe`.
3. Run it. It installs for your user account only, so no administrator rights are
   needed.
4. Start **Proper2D** from the Start menu. Double-clicking a `.p2d` file also opens it.

The installer is not code-signed. Windows SmartScreen may therefore show "Windows
protected your PC": click **More info**, then **Run anyway**.

To uninstall, use **Settings > Apps > Installed apps > Proper2D > Uninstall**.

The same release has Linux packages (`.deb`, `.rpm` and `.AppImage`). To build the
installers yourself, see [Desktop app](#desktop-app-windows-and-linux) below.

## Features

- **Drafting:** lines, arcs, circles, ellipses, splines, Bezier curves, polylines,
  rectangles, polygons, text (outline and single-line fonts) and dimensions; snaps,
  value boxes next to the cursor and short key paths for every command (D L L draws a
  line).
- **Constraints:** horizontal, vertical, parallel, perpendicular, tangent, equal,
  midpoint, symmetric, fix, distances, radius, diameter and angle; driving dimensions
  and a named parameter table with expressions.
- **Object handling:** a selection box with scale and rotate handles; numeric position,
  size and angle fields; groups, align, distribute and arrays.
- **Modify tools:** trim, extend, offset, fillet, chamfer, divide, break, stretch and
  more.
- **Parts and library:** reusable parts with exposed parameters, stored in a library.
- **Import:** DXF, DWG, SVG, PDF (vectors) and bitmaps (PNG, JPEG, BMP, WebP), also
  from the clipboard.
- **Export:** DXF (R12 or R2000), SVG, PDF and PNG.
- **Bitmaps:** placing, scaling and adjusting images; manual tracing over a locked,
  faded image; and auto trace to closed polylines (Potrace algorithm, run in the
  background).
- **File format:** its own readable text format, `.p2d`, which stores geometry,
  constraints, parameters and images (see [docs/FILEFORMAT.md](docs/FILEFORMAT.md)).

## Get the source

You need [Git](https://git-scm.com/) and [Node.js](https://nodejs.org/) 20.19 or
newer (Node.js 24 is what the automated build uses).

```
git clone https://github.com/Tugetsu/Proper2D.git
cd Proper2D
npm ci
```

`npm ci` installs the exact package versions from `package-lock.json`.

On Windows, keep the project in a normal folder such as `C:\Codes`. Do not use a OneDrive
folder: builds can fail there, and it would upload gigabytes of build files. If PowerShell says
that running scripts is disabled, type `npm.cmd` instead of `npm`.

## Work in VS Code

Open the project folder in [VS Code](https://code.visualstudio.com/) (File > Open Folder), then
open **Run and Debug** (Ctrl+Shift+D). Choose from the list at the top and press the green arrow
or F5. Shift+F5 stops it.

| Choice | What it does |
|---|---|
| Run in the browser | Starts the program and opens it in the browser. A saved source file shows at once |
| Run as a desktop program | The same in its own window (the first time takes minutes; needs Rust, see below) |
| Run all tests | All checks that GitHub runs on every push |
| Build the installer | Writes the installers to `src-tauri/target/release/bundle/` (needs Rust) |

The choices are in `.vscode/launch.json`. No extensions are needed.

## Run in the browser

```
npm run dev
```

Open http://localhost:5173 in Chrome, Edge or Firefox. In Chrome and Edge, Save writes
back to the file you opened. Other browsers save by downloading a file.

### Build a static web version

```
npm run build
npm run preview
```

`npm run build` writes a static site to `dist/`, and `npm run preview` serves it at
http://localhost:4173. To host it, copy `dist/` to any static web server. Saving in
place needs HTTPS (or localhost), and the server must send `.wasm` files as
`application/wasm`.

## Desktop app (Windows and Linux)

The desktop app is the same program in a [Tauri 2](https://tauri.app/) window. On top
of the browser version it adds:

- native Open and Save dialogs, with real file paths;
- a list of recent files;
- `.p2d` file association, and opening a file given on the command line;
- the Ctrl+N, Ctrl+W and Ctrl+T shortcuts, which browsers keep for themselves;
- linked images.

### Build the installers on your own PC

Install the build tools first:

- **Windows 11:**
  - [Rust](https://rustup.rs/) (stable, 1.77 or newer).
  - Microsoft C++ Build Tools, with the "Desktop development with C++" workload.
  - WebView2 is already part of Windows 11.
- **Linux (Debian or Ubuntu):** [Rust](https://rustup.rs/), then:

  ```
  sudo apt-get install -y libwebkit2gtk-4.1-dev libappindicator3-dev librsvg2-dev patchelf rpm
  ```

  For other distributions, see the
  [Tauri prerequisites](https://tauri.app/start/prerequisites/).

Then build, in the project folder:

```
npm run desktop:build
```

The installers are written to subfolders of `src-tauri/target/release/bundle/`:

| System | Subfolder and file | Install |
|---|---|---|
| Windows | `nsis/` setup `.exe` or `msi/` `.msi` | Run either one |
| Debian / Ubuntu | `deb/` `.deb` | `sudo apt install ./<file>.deb` |
| Fedora / RHEL | `rpm/` `.rpm` | `sudo dnf install ./<file>.rpm` |
| Any Linux | `appimage/` `.AppImage` | `chmod +x <file>.AppImage`, then run it |

To try the desktop app without installing it, run `npm run desktop:dev`.

### Publish a release on GitHub

The workflow [desktop](.github/workflows/desktop.yml) builds the Windows and Linux
installers on GitHub. To publish a new release:

1. Raise the version in `package.json` and `src-tauri/tauri.conf.json` (both must be
   the same), and commit.
2. Tag the commit with the same version and push the tag:

   ```
   git tag v0.5.3
   git push origin v0.5.3
   ```

The workflow builds the installers and publishes them as a GitHub Release. It stops if
the tag does not match the version. You can also start it by hand: open the
**Actions** tab, choose **desktop**, then **Run workflow**. A run started by hand only
attaches the installers to the run; it does not publish a release.

### Updates (Help > Check for updates)

The desktop app updates itself from the latest GitHub release. The installers must be
signed with your own update key, made once:

1. On your own computer, run `npx tauri signer generate -w ~/.tauri/proper2d.key` and
   choose a password. Keep the private key file and the password safe and private: whoever
   has them can publish updates that every installed app accepts. If they are lost,
   installed apps cannot update any more (users must reinstall by hand).
2. In the repository on GitHub: **Settings > Secrets and variables > Actions > New
   repository secret**: `TAURI_SIGNING_PRIVATE_KEY` = the contents of the private key file,
   and `TAURI_SIGNING_PRIVATE_KEY_PASSWORD` = the password.
3. Put the public key (the contents of `~/.tauri/proper2d.key.pub`) in
   `src-tauri/tauri.conf.json` under `plugins.updater.pubkey`, and commit.

From then on, a tagged release also contains `latest.json` and the `.sig` signature
files, and the app finds it. The app checks each download against the public key and
refuses a file that is not signed with your key. Without the key the workflow builds
unsigned installers as before, and Help > Check for updates says this build cannot
update itself. Only versions released after the key was added can update.

### Where the app keeps its data

The recent-files list and the recovery copy of unsaved work are stored here:

- Windows: `%APPDATA%\io.github.tugetsu.proper2d\`
- Linux: `~/.local/share/io.github.tugetsu.proper2d/`

Uninstalling leaves this folder in place.

## Development

| Command | What it does |
|---|---|
| `npm run lint` | ESLint and TypeScript type check |
| `npm run check:ascii` | Checks that sources, tests and docs are ASCII only |
| `npm run test` | Unit tests (Vitest) |
| `npm run test:e2e` | Browser tests (Playwright); run `npx playwright install chromium` once first |
| `npm run test:rust` | Tests of the desktop shell (Rust, needs Rust installed) |
| `npm run test:perf` | Performance budgets (SPEC 17) on a 20 000-segment reference drawing, one test at a time |
| `npm run ci` | Lint, ASCII check, unit tests and browser tests, stopping at the first failure |
| `npm run ci:full` | `npm run ci`, then the performance budgets (on a PC, not on shared CI machines) |

Some unit tests check DXF output with [ezdxf](https://github.com/mozman/ezdxf). Those
need Python 3 and `pip install ezdxf==1.4.5`.

The GitHub workflow [ci](.github/workflows/ci.yml) runs `npm run ci` on every push.

Project documents:

- [docs/USER-GUIDE.md](docs/USER-GUIDE.md): how to use Proper2D.
- [docs/SPEC.md](docs/SPEC.md): what the program should do.
- [docs/ROADMAP.md](docs/ROADMAP.md): the phases and their acceptance criteria.
- [docs/DECISIONS.md](docs/DECISIONS.md): design decisions and their reasons.
- [docs/FILEFORMAT.md](docs/FILEFORMAT.md): the `.p2d` file format.
- [docs/TESTING-desktop.md](docs/TESTING-desktop.md): the manual checklist for the
  desktop app.

## License

Proper2D is free software under the [GNU General Public License v3.0 or later](LICENSE)
(GPL-3.0-or-later). Third-party components and their licenses are listed in
[THIRD_PARTY.md](THIRD_PARTY.md). They include PlaneGCS, LibreDWG, pdf.js and a
TypeScript port of Potrace 1.16 (GPL-2.0-or-later).
