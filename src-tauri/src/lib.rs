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
