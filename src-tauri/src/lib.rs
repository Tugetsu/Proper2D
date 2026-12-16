// Proper2D desktop shell (Tauri 2, SPEC 2). The web UI does all CAD work; this side only
// reads and writes files, keeps the recent-files list and the recovery record in the
// app data folder, reports the file given on the command line, reveals a file in the
// file manager and quits.

use std::fs;
use std::path::{Path, PathBuf};
use tauri::{AppHandle, Manager};

const RECENT_FILE: &str = "recent.json";
const RECOVERY_FILE: &str = "recovery.json";

fn data_dir(app: &AppHandle) -> Result<PathBuf, String> {
    let dir = app.path().app_data_dir().map_err(|e| e.to_string())?;
    fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    Ok(dir)
}

// Write via a temporary file and rename, so a crash never leaves a half-written file.
fn write_atomic(path: &Path, text: &str) -> Result<(), String> {
    let tmp = path.with_extension("p2d-tmp");
    fs::write(&tmp, text).map_err(|e| format!("{}: {}", tmp.display(), e))?;
    fs::rename(&tmp, path).map_err(|e| {
        let _ = fs::remove_file(&tmp);
        format!("{}: {}", path.display(), e)
    })
}

#[tauri::command]
fn read_text(path: String) -> Result<String, String> {
    fs::read_to_string(&path).map_err(|e| format!("{}: {}", path, e))
}

#[tauri::command]
fn write_text(path: String, text: String) -> Result<(), String> {
    write_atomic(Path::new(&path), &text)
}

#[tauri::command]
fn recent_get(app: AppHandle) -> Result<Vec<String>, String> {
    let p = data_dir(&app)?.join(RECENT_FILE);
    let Ok(t) = fs::read_to_string(p) else { return Ok(vec![]) };
    Ok(serde_json::from_str::<Vec<String>>(&t).unwrap_or_default())
}

#[tauri::command]
fn recent_set(app: AppHandle, list: Vec<String>) -> Result<(), String> {
    let t = serde_json::to_string(&list).map_err(|e| e.to_string())?;
    write_atomic(&data_dir(&app)?.join(RECENT_FILE), &t)
}

#[tauri::command]
fn recovery_get(app: AppHandle) -> Result<Option<String>, String> {
    Ok(fs::read_to_string(data_dir(&app)?.join(RECOVERY_FILE)).ok())
}

#[tauri::command]
fn recovery_put(app: AppHandle, text: String) -> Result<(), String> {
    write_atomic(&data_dir(&app)?.join(RECOVERY_FILE), &text)
}

#[tauri::command]
fn recovery_clear(app: AppHandle) -> Result<(), String> {
    let p = data_dir(&app)?.join(RECOVERY_FILE);
    if p.exists() {
        fs::remove_file(p).map_err(|e| e.to_string())?;
    }
    Ok(())
}

#[tauri::command]
fn read_bytes(path: String) -> Result<tauri::ipc::Response, String> {
    fs::read(&path).map(tauri::ipc::Response::new).map_err(|e| format!("{}: {}", path, e))
}

// Font folders of the operating system (SPEC 4.2: system font list on the desktop).
fn font_dirs() -> Vec<PathBuf> {
    let mut v = Vec::new();
    if cfg!(windows) {
        let win = std::env::var("WINDIR").unwrap_or_else(|_| "C:\\Windows".into());
        v.push(PathBuf::from(win).join("Fonts"));
        if let Ok(l) = std::env::var("LOCALAPPDATA") {
            v.push(PathBuf::from(l).join("Microsoft").join("Windows").join("Fonts"));
        }
    } else if cfg!(target_os = "macos") {
        v.push(PathBuf::from("/System/Library/Fonts"));
        v.push(PathBuf::from("/Library/Fonts"));
        if let Ok(h) = std::env::var("HOME") {
            v.push(PathBuf::from(h).join("Library").join("Fonts"));
        }
    } else {
        v.push(PathBuf::from("/usr/share/fonts"));
        v.push(PathBuf::from("/usr/local/share/fonts"));
        if let Ok(h) = std::env::var("HOME") {
            v.push(PathBuf::from(&h).join(".local").join("share").join("fonts"));
            v.push(PathBuf::from(h).join(".fonts"));
        }
    }
    v
}

fn collect_fonts(dir: &Path, depth: u32, out: &mut Vec<String>) {
    let Ok(rd) = fs::read_dir(dir) else { return };
    for ent in rd.flatten() {
        let p = ent.path();
        if p.is_dir() {
            if depth < 4 {
                collect_fonts(&p, depth + 1, out);
            }
            continue;
        }
        let ext = p.extension().map(|e| e.to_string_lossy().to_lowercase()).unwrap_or_default();
        if ext == "ttf" || ext == "otf" {
            out.push(p.to_string_lossy().to_string());
        }
    }
}

// ---- part library folders (SPEC 11.3) ----

const LIB_MAX_DEPTH: u32 = 8;

// A library path relative to the library folder: '/' separated parts, none empty, '.',
// '..', or holding characters file systems refuse. Returns the joined full path.
fn lib_join(root: &str, rel: &str) -> Result<PathBuf, String> {
    let mut p = PathBuf::from(root);
    for part in rel.split('/') {
        let bad = part.is_empty()
            || part == "."
            || part == ".."
            || part.chars().any(|c| c < ' ' || "<>:\"|?*\\".contains(c));
        if bad {
            return Err(format!("Bad library path \"{}\"", rel));
        }
        p.push(part);
    }
    Ok(p)
}

fn collect_parts(dir: &Path, pre: &str, depth: u32, out: &mut Vec<String>) {
    let Ok(rd) = fs::read_dir(dir) else { return };
    for ent in rd.flatten() {
        let name = ent.file_name().to_string_lossy().to_string();
        let p = ent.path();
        if p.is_dir() {
            if depth < LIB_MAX_DEPTH {
                collect_parts(&p, &format!("{}{}/", pre, name), depth + 1, out);
            }
        } else if name.to_lowercase().ends_with(".p2d") {
            out.push(format!("{}{}", pre, name));
        }
    }
}

// Part files (.p2d) in a library folder and its sub-folders, as relative '/' paths, sorted.
#[tauri::command]
fn lib_list(root: String) -> Result<Vec<String>, String> {
    if !Path::new(&root).is_dir() {
        return Err(format!("{}: not a folder", root));
    }
    let mut out = Vec::new();
    collect_parts(Path::new(&root), "", 0, &mut out);
    out.sort();
    Ok(out)
}

#[tauri::command]
fn lib_read(root: String, path: String) -> Result<String, String> {
    let p = lib_join(&root, &path)?;
    fs::read_to_string(&p).map_err(|e| format!("{}: {}", p.display(), e))
}

// Write a part file; category folders are made as needed.
#[tauri::command]
fn lib_write(root: String, path: String, text: String) -> Result<(), String> {
    let p = lib_join(&root, &path)?;
    if let Some(dir) = p.parent() {
        fs::create_dir_all(dir).map_err(|e| format!("{}: {}", dir.display(), e))?;
    }
    write_atomic(&p, &text)
}

// Delete a part file from the library folder (the window asks first).
#[tauri::command]
fn lib_remove(root: String, path: String) -> Result<(), String> {
    let p = lib_join(&root, &path)?;
    if !path.to_lowercase().ends_with(".p2d") {
        return Err(format!("{}: not a part file", path));
    }
    fs::remove_file(&p).map_err(|e| format!("{}: {}", p.display(), e))
}

#[tauri::command]
fn write_bytes(path: String, bytes: Vec<u8>) -> Result<(), String> {
    fs::write(&path, bytes).map_err(|e| format!("{}: {}", path, e))
}

// Full name of a font ("Arial Bold") and whether it is a symbol font, from its name and
// cmap tables; the rest of the file is not read.
fn font_name(path: &Path) -> Option<(String, bool)> {
    use std::io::{Read, Seek, SeekFrom};
    let mut f = fs::File::open(path).ok()?;
    let mut part = |at: u64, len: usize| -> Option<Vec<u8>> {
        let mut b = vec![0u8; len];
        f.seek(SeekFrom::Start(at)).ok()?;
        f.read_exact(&mut b).ok()?;
        Some(b)
    };
    let u16_at = |b: &[u8], i: usize| -> Option<usize> { Some(usize::from(u16::from_be_bytes([*b.get(i)?, *b.get(i + 1)?]))) };
    let u32_at = |b: &[u8], i: usize| -> Option<usize> { Some((u16_at(b, i)? << 16) | u16_at(b, i + 2)?) };
    let head = part(0, 12)?;
    let n = u16_at(&head, 4)?;
    let dir = part(12, n * 16)?;
    let table = |tag: &[u8]| -> Option<(u64, usize)> {
        (0..n).find(|i| dir[i * 16..i * 16 + 4] == *tag).and_then(|i| Some((u32_at(&dir, i * 16 + 8)? as u64, u32_at(&dir, i * 16 + 12)?)))
    };
    let (at, len) = table(b"name")?;
    if len > 4_000_000 {
        return None; // Not a real font
    }
    let names = part(at, len)?;
    let text = u16_at(&names, 4)?;
    let mut best: Option<(u8, String)> = None;
    for i in 0..u16_at(&names, 2)? {
        let r = 6 + i * 12;
        let (platform, lang) = (u16_at(&names, r)?, u16_at(&names, r + 4)?);
        if u16_at(&names, r + 6)? != 4 {
            continue;
        }
        let start = text + u16_at(&names, r + 10)?;
        let Some(raw) = names.get(start..start + u16_at(&names, r + 8)?) else { continue };
        let (rank, name) = if platform == 1 {
            (1, raw.iter().map(|c| char::from(*c)).collect::<String>())
        } else {
            let units: Vec<u16> = raw.chunks_exact(2).map(|c| u16::from_be_bytes([c[0], c[1]])).collect();
            (if platform == 3 && lang == 0x409 { 3 } else { 2 }, String::from_utf16_lossy(&units))
        };
        let name = name.trim().to_string();
        if !name.is_empty() && best.as_ref().map_or(true, |b| rank > b.0) {
            best = Some((rank, name));
        }
    }
    let symbol = table(b"cmap")
        .and_then(|(at, _)| {
            let count = u16_at(&part(at, 4)?, 2)?;
            let subs = part(at, 4 + count * 8)?;
            Some((0..count).any(|i| u16_at(&subs, 4 + i * 8) == Some(3) && u16_at(&subs, 6 + i * 8) == Some(0)))
        })
        .unwrap_or(false);
    Some((best?.1, symbol))
}

// TTF / OTF files in the system font folders with the names of the fonts, sorted by name
// (Phase 16). Read outside the main thread: there can be a thousand.
#[tauri::command(async)]
fn system_fonts() -> Vec<serde_json::Value> {
    let mut files = Vec::new();
    for d in font_dirs() {
        collect_fonts(&d, 0, &mut files);
    }
    let mut out: Vec<(String, bool, String)> =
        files.into_iter().filter_map(|p| font_name(Path::new(&p)).map(|(name, symbol)| (name, symbol, p))).collect();
    out.sort();
    out.dedup_by(|a, b| a.0 == b.0);
    out.into_iter().map(|(name, symbol, path)| serde_json::json!({ "name": name, "symbol": symbol, "path": path })).collect()
}

// First command-line argument that is an existing file (file association: the OS
// passes the double-clicked file).
#[tauri::command]
fn start_file() -> Option<String> {
    std::env::args().skip(1).find(|a| !a.starts_with('-') && Path::new(a).is_file()).map(|a| {
        fs::canonicalize(&a)
            .map(|p| p.to_string_lossy().trim_start_matches(r"\\?\").to_string())
            .unwrap_or(a)
    })
}

#[tauri::command]
fn reveal(path: String) -> Result<(), String> {
    #[cfg(target_os = "windows")]
    let r = std::process::Command::new("explorer").arg(format!("/select,{}", path)).spawn();
    #[cfg(not(target_os = "windows"))]
    let r = {
        let dir = Path::new(&path).parent().map(|p| p.to_path_buf()).unwrap_or_else(|| PathBuf::from("."));
        std::process::Command::new("xdg-open").arg(dir).spawn()
    };
    r.map(|_| ()).map_err(|e| e.to_string())
}

#[tauri::command]
fn quit(app: AppHandle) {
    app.exit(0);
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
// Help > Check for updates (Phase 14): true when this build has the public key of the
// release signing key (plugins.updater.pubkey in tauri.conf.json). Without it no update is
// ever installed, because none could be verified.
fn key_set(config: &serde_json::Value) -> bool {
    config
        .get("updater")
        .and_then(|u| u.get("pubkey"))
        .and_then(|k| k.as_str())
        .is_some_and(|k| !k.trim().is_empty())
}

#[tauri::command]
fn update_key_set(app: AppHandle) -> bool {
    let plugins = serde_json::to_value(&app.config().plugins).unwrap_or_default();
    key_set(&plugins)
}

pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_updater::Builder::new().build())
        .plugin(tauri_plugin_process::init())
        .invoke_handler(tauri::generate_handler![
            read_text,
            read_bytes,
            write_bytes,
            lib_list,
            lib_read,
            lib_write,
            lib_remove,
            system_fonts,
            write_text,
            recent_get,
            recent_set,
            recovery_get,
            recovery_put,
            recovery_clear,
            start_file,
            reveal,
            quit,
            update_key_set
        ])
        .run(tauri::generate_context!())
        .expect("error while running Proper2D");
}

#[cfg(test)]
mod tests {
    use super::*;

    // Updates need the public key: an empty or missing key means no update check.
    #[test]
    fn update_key_needs_a_public_key() {
        assert!(!key_set(&serde_json::json!({})));
        assert!(!key_set(&serde_json::json!({"updater": {"pubkey": "  "}})));
        assert!(key_set(&serde_json::json!({"updater": {"pubkey": "dW50cnVzdGVkIGNvbW1lbnQ="}})));
    }

    // The font scan finds TTF / OTF files in sub-folders (any case), nothing else.
    #[test]
    fn collect_fonts_finds_ttf_and_otf() {
        let dir = std::env::temp_dir().join(format!("p2d-fonts-{}", std::process::id()));
        let sub = dir.join("sub");
        fs::create_dir_all(&sub).unwrap();
        for f in ["a.ttf", "b.TXT", "c.OTF"] {
            fs::write(dir.join(f), b"x").unwrap();
        }
        fs::write(sub.join("d.ttf"), b"x").unwrap();
        let mut out = Vec::new();
        collect_fonts(&dir, 0, &mut out);
        out.sort();
        let names: Vec<String> = out
            .iter()
            .map(|p| Path::new(p).file_name().unwrap().to_string_lossy().to_string())
            .collect();
        fs::remove_dir_all(&dir).unwrap();
        assert_eq!(names.len(), 3);
        assert!(names.contains(&"a.ttf".to_string()));
        assert!(names.contains(&"c.OTF".to_string()));
        assert!(names.contains(&"d.ttf".to_string()));
    }

    // Library paths stay inside the library folder.
    #[test]
    fn lib_join_refuses_paths_outside() {
        assert!(lib_join("/lib", "Holes/Round/M3.p2d").is_ok());
        for bad in ["../x.p2d", "a//b.p2d", "/abs.p2d", "a/./b.p2d", "C:/x.p2d", "a\\b.p2d", "a/b?.p2d", ""] {
            assert!(lib_join("/lib", bad).is_err(), "{}", bad);
        }
    }

    // Listing finds .p2d files in sub-folders (relative '/' paths, sorted); writing makes
    // the category folders; reading gives the text back.
    #[test]
    fn lib_list_write_read() {
        let dir = std::env::temp_dir().join(format!("p2d-lib-{}", std::process::id()));
        let root = dir.to_string_lossy().to_string();
        fs::create_dir_all(&dir).unwrap();
        lib_write(root.clone(), "Holes/Round/M3.p2d".into(), "a".into()).unwrap();
        lib_write(root.clone(), "Top.P2D".into(), "b".into()).unwrap();
        fs::write(dir.join("notes.txt"), "x").unwrap();
        let list = lib_list(root.clone()).unwrap();
        let text = lib_read(root.clone(), "Holes/Round/M3.p2d".into()).unwrap();
        let bad = lib_write(root.clone(), "../escape.p2d".into(), "c".into());
        lib_remove(root.clone(), "Top.P2D".into()).unwrap();
        let after = lib_list(root.clone()).unwrap();
        let not_part = lib_remove(root.clone(), "notes.txt".into());
        let outside = lib_remove(root.clone(), "../escape.p2d".into());
        let missing = lib_list(dir.join("nope").to_string_lossy().to_string());
        fs::remove_dir_all(&dir).unwrap();
        assert_eq!(list, vec!["Holes/Round/M3.p2d".to_string(), "Top.P2D".to_string()]);
        assert_eq!(text, "a");
        assert_eq!(after, vec!["Holes/Round/M3.p2d".to_string()]);
        assert!(not_part.is_err() && outside.is_err());
        assert!(bad.is_err());
        assert!(missing.is_err());
    }

    // This machine's font folders exist and hold fonts (Windows, macOS, Linux desktops),
    // listed by their names, not by their files.
    #[test]
    fn system_fonts_lists_fonts() {
        assert!(!font_dirs().is_empty());
        let list = system_fonts();
        assert!(!list.is_empty());
        assert!(list.iter().all(|f| f["name"].as_str().is_some_and(|n| !n.is_empty() && !n.to_lowercase().ends_with(".ttf"))));
        if cfg!(windows) {
            assert!(list.iter().any(|f| f["name"] == "Arial") && list.iter().any(|f| f["name"] == "Arial Bold"));
            assert!(list.iter().any(|f| f["name"] == "Wingdings" && f["symbol"] == true));
        }
    }

    #[test]
    fn font_name_of_bundled_fonts() {
        let dir = Path::new(env!("CARGO_MANIFEST_DIR")).join("../assets/fonts");
        assert_eq!(font_name(&dir.join("liberation/LiberationSans-Regular.ttf")), Some(("Liberation Sans".into(), false)));
        assert_eq!(font_name(&dir.join("hershey/rowmans.jhf")), None);
    }
}
