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

// TTF / OTF files in the system font folders, sorted.
#[tauri::command]
fn system_fonts() -> Vec<String> {
    let mut out = Vec::new();
    for d in font_dirs() {
        collect_fonts(&d, 0, &mut out);
    }
    out.sort();
    out.dedup();
    out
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
pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .invoke_handler(tauri::generate_handler![
            read_text,
            read_bytes,
            system_fonts,
            write_text,
            recent_get,
            recent_set,
            recovery_get,
            recovery_put,
            recovery_clear,
            start_file,
            reveal,
            quit
        ])
        .run(tauri::generate_context!())
        .expect("error while running Proper2D");
}

#[cfg(test)]
mod tests {
    use super::*;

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

    // This machine's font folders exist and hold fonts (Windows, macOS, Linux desktops).
    #[test]
    fn system_fonts_lists_fonts() {
        assert!(!font_dirs().is_empty());
        assert!(system_fonts().iter().any(|p| p.to_lowercase().ends_with(".ttf") || p.to_lowercase().ends_with(".otf")));
    }
}
