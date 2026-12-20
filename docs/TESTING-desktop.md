# Desktop app - manual test checklist

Run this list on Windows 11 and on Linux (x86_64) before a release. Automated tests
cover the actions behind these steps (`tests/unit/desktop.test.ts`) and the browser
build (`npm run test:e2e`); this list checks what only the real desktop shell does:
native dialogs, real paths, the file association, the window close and the app data
folder.

Build: `npm run desktop:build` (Windows: NSIS `.exe` and `.msi`; Linux: `.AppImage`,
`.deb`, `.rpm`; GitHub Actions workflow `desktop` builds all of them). Installers are
in `src-tauri/target/release/bundle/`. Development run: `npm run desktop:dev`.

App data folder (recent files `recent.json`, recovery `recovery.json`):

- Windows: `%APPDATA%\io.github.tugetsu.proper2d\`
- Linux: `~/.local/share/io.github.tugetsu.proper2d/`

Write the date, OS, package and result for each run at the end of this file.

## Install

- [ ] Installer runs without errors (Windows: NSIS and MSI both; Linux: .deb with
      `sudo apt install ./file.deb`, .rpm with `sudo dnf install ./file.rpm`; AppImage
      after `chmod +x` starts directly).
- [ ] Start menu / application menu entry "Proper2D" with the app icon.
- [ ] Window opens at about 1400 x 900, title `untitled.p2d - Proper2D`, the solver
      status becomes ready, no error message.
- [ ] Uninstall removes the program (the app data folder may stay).

## Files

- [ ] Ctrl+O shows the native Open dialog filtered to `.p2d`; opening a file shows it
      and the title shows its name.
- [ ] Draw a line: title gets a `*`. Ctrl+S saves without a dialog to the same path
      (check the file's modified time in the file manager); the `*` goes away.
- [ ] Ctrl+Shift+S shows the native Save dialog in the file's folder; a name without
      `.p2d` gets the extension added.
- [ ] Save on a new drawing asks for a path.
- [ ] Save to a read-only folder shows an error message and keeps the drawing dirty.
- [ ] File > Revert after changes asks, then reloads the file from disk.
- [ ] File > Recent files lists the opened and saved files, newest first, at most 10;
      choosing one opens it. The list survives a restart.
- [ ] File > Show in file manager opens Explorer with the file selected (Windows) or
      the file's folder (Linux).
- [ ] File > Import... (a DXF) and Export... (DXF) use the native dialogs.

## File association and command line

- [ ] Double-clicking a `.p2d` file in Explorer / the file manager starts Proper2D with
      that file open (title shows its name; it is added to Recent files).
- [ ] `.p2d` files show the Proper2D icon / type name "Proper2D drawing".
- [ ] Command line: `Proper2D.exe C:\path\part.p2d` (Windows) or
      `proper2d ~/part.p2d` (Linux) opens the file; a relative path also works.
- [ ] A path that does not exist starts with an empty drawing, no error dialog.
- [ ] A broken `.p2d` given on the command line shows "Cannot open ..." in the
      messages and starts with an empty drawing.

## Shortcuts

- [ ] Ctrl+N new, Ctrl+O open, Ctrl+S save, Ctrl+Shift+S save as, Ctrl+W close the
      drawing (asks to save when dirty), Ctrl+Q quit (asks to save when dirty).
- [ ] Ctrl+Z / Ctrl+Y / Ctrl+Shift+Z, Ctrl+C / Ctrl+X / Ctrl+V, Ctrl+A work.
- [ ] Browser keys do nothing: F5 and Ctrl+R (reload), Ctrl+P (print), Ctrl+F (find),
      Ctrl+T, Ctrl+plus / Ctrl+minus / Ctrl+0 (page zoom), Ctrl+Shift+I.
- [ ] Two-letter codes (LI, CI, KH ...) and F8 work as in the browser.
- [ ] Ctrl+wheel zooms the drawing, not the page.

## Close and recovery

- [ ] Closing the window (X button, Alt+F4) with unsaved changes asks Save / Don't
      save / Cancel; Cancel keeps the window open; Save saves then closes.
- [ ] Closing with no changes closes at once.
- [ ] Recovery: draw something, wait more than 2 minutes, end the process in Task
      Manager (`kill -9` on Linux). `recovery.json` exists in the app data folder.
      Start again: the app offers to recover; Recover shows the drawing with `*`.
- [ ] Discard on the recovery prompt removes `recovery.json`.
- [ ] Saving the drawing removes `recovery.json`.

## Display

- [ ] Window resizes smoothly; panels and the canvas fill the window.
- [ ] High-DPI screen (150 %): lines and text are sharp.
- [ ] Two monitors with different scaling: moving the window keeps the drawing sharp.

## Results

| Date | OS | Package | Tester | Result / notes |
|---|---|---|---|---|
