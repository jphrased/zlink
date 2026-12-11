//! ZLink Studio's native side: only plain file access. Everything else (validation, maths, charts) runs in
//! the web view from the shared telemetry-core package.
//!
//! - Inbox: the Google Drive for Desktop folder `ZLink/trips` (found automatically, or picked by path).
//!   Studio polls it every few seconds instead of using OS file events, which are unreliable on Drive's
//!   virtual drive. Drive for Desktop must be set to keep that folder available offline or stream it;
//!   either way the files read like normal files.
//! - Cache: validated bundles are copied into the app's own data folder so trips stay available offline
//!   and after they are removed from Drive.
//! - Reads are limited to `.zlink-trip` files (plus the cache); writes only go to the cache and to the
//!   user's Downloads folder (exports).

mod updater;

use serde::Serialize;
use std::fs;
use std::path::{Path, PathBuf};
use std::time::UNIX_EPOCH;
use tauri::Manager;

const EXT: &str = "zlink-trip";

#[derive(Serialize)]
struct FileInfo {
    path: String,
    name: String,
    size: u64,
    modified_ms: u64,
}

fn is_bundle(p: &Path) -> bool {
    p.extension().and_then(|e| e.to_str()).map(|e| e.eq_ignore_ascii_case(EXT)).unwrap_or(false)
}

fn info(p: &Path) -> Option<FileInfo> {
    let m = fs::metadata(p).ok()?;
    if !m.is_file() {
        return None;
    }
    let modified_ms = m
        .modified()
        .ok()
        .and_then(|t| t.duration_since(UNIX_EPOCH).ok())
        .map(|d| d.as_millis() as u64)
        .unwrap_or(0);
    Some(FileInfo {
        path: p.to_string_lossy().into_owned(),
        name: p.file_name()?.to_string_lossy().into_owned(),
        size: m.len(),
        modified_ms,
    })
}

fn cache_dir(app: &tauri::AppHandle) -> Result<PathBuf, String> {
    let d = app.path().app_data_dir().map_err(|e| e.to_string())?.join("trip-cache");
    fs::create_dir_all(&d).map_err(|e| e.to_string())?;
    Ok(d)
}

/// Only plain file names inside the cache (no separators, no "..").
fn safe_name(name: &str) -> Result<&str, String> {
    let ok = !name.is_empty()
        && name.len() < 200
        && name.chars().all(|c| c.is_ascii_alphanumeric() || c == '-' || c == '_' || c == '.')
        && !name.starts_with('.');
    if ok { Ok(name) } else { Err(format!("bad file name: {name}")) }
}

/// Folders where Google Drive for Desktop usually puts "My Drive", with ZLink/trips appended. Only existing ones.
#[tauri::command]
fn inbox_candidates() -> Vec<String> {
    let mut roots: Vec<PathBuf> = Vec::new();
    if cfg!(windows) {
        for letter in b'D'..=b'Z' {
            roots.push(PathBuf::from(format!("{}:\\My Drive", letter as char)));
        }
    }
    if let Some(home) = std::env::var_os(if cfg!(windows) { "USERPROFILE" } else { "HOME" }) {
        let home = PathBuf::from(home);
        roots.push(home.join("Google Drive").join("My Drive"));
        roots.push(home.join("My Drive"));
        roots.push(home.join("Google Drive"));
        if let Ok(rd) = fs::read_dir(home.join("Library").join("CloudStorage")) {
            for e in rd.flatten() {
                if e.file_name().to_string_lossy().starts_with("GoogleDrive") {
                    roots.push(e.path().join("My Drive"));
                }
            }
        }
    }
    roots
        .into_iter()
        .map(|r| r.join("ZLink").join("trips"))
        .filter(|p| p.is_dir())
        .map(|p| p.to_string_lossy().into_owned())
        .collect()
}

#[tauri::command]
fn scan_folder(dir: String) -> Result<Vec<FileInfo>, String> {
    let rd = fs::read_dir(&dir).map_err(|e| format!("{dir}: {e}"))?;
    let mut out: Vec<FileInfo> = rd.flatten().map(|e| e.path()).filter(|p| is_bundle(p)).filter_map(|p| info(&p)).collect();
    out.sort_by(|a, b| b.modified_ms.cmp(&a.modified_ms));
    Ok(out)
}

/// Read a dropped or inbox `.zlink-trip` file.
#[tauri::command]
fn read_bundle(path: String) -> Result<String, String> {
    let p = PathBuf::from(&path);
    if !is_bundle(&p) {
        return Err("Only .zlink-trip files can be opened".into());
    }
    fs::read_to_string(&p).map_err(|e| format!("{path}: {e}"))
}

#[tauri::command]
fn cache_list(app: tauri::AppHandle) -> Result<Vec<FileInfo>, String> {
    scan_folder(cache_dir(&app)?.to_string_lossy().into_owned())
}

#[tauri::command]
fn cache_read(app: tauri::AppHandle, name: String) -> Result<String, String> {
    let p = cache_dir(&app)?.join(safe_name(&name)?);
    fs::read_to_string(&p).map_err(|e| e.to_string())
}

/// Write to a temp file then rename, so a crash never leaves half a bundle in the cache.
#[tauri::command]
fn cache_put(app: tauri::AppHandle, name: String, text: String) -> Result<(), String> {
    let name = safe_name(&name)?;
    if !is_bundle(Path::new(name)) {
        return Err("cache only holds .zlink-trip files".into());
    }
    let dir = cache_dir(&app)?;
    let tmp = dir.join(format!("{name}.part"));
    fs::write(&tmp, text).map_err(|e| e.to_string())?;
    fs::rename(&tmp, dir.join(name)).map_err(|e| e.to_string())
}

#[tauri::command]
fn cache_remove(app: tauri::AppHandle, name: String) -> Result<(), String> {
    let p = cache_dir(&app)?.join(safe_name(&name)?);
    if p.exists() {
        fs::remove_file(p).map_err(|e| e.to_string())?;
    }
    Ok(())
}

#[tauri::command]
fn cache_path(app: tauri::AppHandle) -> Result<String, String> {
    Ok(cache_dir(&app)?.to_string_lossy().into_owned())
}

/// Save an export (channel JSON, CSV) to Downloads; returns the full path. Never overwrites: adds " (n)".
#[tauri::command]
fn export_file(app: tauri::AppHandle, name: String, text: String) -> Result<String, String> {
    let name = safe_name(&name)?;
    let dir = app.path().download_dir().map_err(|e| e.to_string())?;
    let (stem, ext) = match name.rsplit_once('.') {
        Some((s, e)) => (s.to_string(), format!(".{e}")),
        None => (name.to_string(), String::new()),
    };
    let mut p = dir.join(name);
    let mut n = 1;
    while p.exists() {
        p = dir.join(format!("{stem} ({n}){ext}"));
        n += 1;
    }
    fs::write(&p, text).map_err(|e| e.to_string())?;
    Ok(p.to_string_lossy().into_owned())
}

// ---------------------------------------------------------------- in-app updates (see updater.rs)

#[cfg(windows)]
fn token_entry() -> Result<keyring::Entry, String> {
    keyring::Entry::new("ZLink Studio", "github-update-token").map_err(|e| e.to_string())
}
#[cfg(windows)]
fn token_get(_app: &tauri::AppHandle) -> Option<String> {
    token_entry().ok()?.get_password().ok().filter(|t| !t.is_empty())
}
#[cfg(windows)]
fn token_set(_app: &tauri::AppHandle, token: Option<&str>) -> Result<(), String> {
    let e = token_entry()?;
    match token {
        Some(t) => e.set_password(t).map_err(|e| e.to_string()),
        None => match e.delete_credential() {
            Ok(()) | Err(keyring::Error::NoEntry) => Ok(()),
            Err(err) => Err(err.to_string()),
        },
    }
}
// Non-Windows dev builds only: a file in the app data folder.
#[cfg(not(windows))]
fn token_file(app: &tauri::AppHandle) -> Result<PathBuf, String> {
    Ok(app.path().app_data_dir().map_err(|e| e.to_string())?.join("update-token"))
}
#[cfg(not(windows))]
fn token_get(app: &tauri::AppHandle) -> Option<String> {
    fs::read_to_string(token_file(app).ok()?).ok().map(|t| t.trim().to_string()).filter(|t| !t.is_empty())
}
#[cfg(not(windows))]
fn token_set(app: &tauri::AppHandle, token: Option<&str>) -> Result<(), String> {
    let f = token_file(app)?;
    match token {
        Some(t) => {
            fs::create_dir_all(f.parent().unwrap()).map_err(|e| e.to_string())?;
            fs::write(f, t).map_err(|e| e.to_string())
        }
        None => {
            let _ = fs::remove_file(f);
            Ok(())
        }
    }
}

#[derive(Serialize)]
struct UpdateInfo {
    build: u64,
    version: String,
    has_token: bool,
}

#[tauri::command]
fn update_info(app: tauri::AppHandle) -> UpdateInfo {
    UpdateInfo { build: updater::current_build(), version: app.package_info().version.to_string(), has_token: token_get(&app).is_some() }
}

#[tauri::command]
fn update_set_token(app: tauri::AppHandle, token: Option<String>) -> Result<(), String> {
    let t = token.as_deref().map(str::trim).filter(|t| !t.is_empty());
    token_set(&app, t)
}

#[tauri::command(async)]
fn update_check(app: tauri::AppHandle) -> Result<updater::Check, String> {
    let token = token_get(&app).ok_or("Add a GitHub token under Updates to turn on update checks.")?;
    updater::check(&token)
}

/// Download + verify the newer installer, start it (passive, update in place, relaunch) and quit.
#[tauri::command(async)]
fn update_install(app: tauri::AppHandle) -> Result<(), String> {
    use tauri::Emitter;
    let token = token_get(&app).ok_or("No GitHub token")?;
    let c = updater::check(&token)?;
    if !c.available {
        return Err("Already up to date".into());
    }
    let dir = std::env::temp_dir().join("zlink-studio-update");
    let exe = updater::download(&c, &token, &dir, |n, total| {
        let _ = app.emit("update-progress", (n, total));
    })?;
    std::process::Command::new(&exe).args(updater::INSTALLER_ARGS).spawn().map_err(|e| format!("couldn't start the installer: {e}"))?;
    app.exit(0);
    Ok(())
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .invoke_handler(tauri::generate_handler![
            inbox_candidates,
            scan_folder,
            read_bundle,
            cache_list,
            cache_read,
            cache_put,
            cache_remove,
            cache_path,
            export_file,
            update_info,
            update_set_token,
            update_check,
            update_install
        ])
        .run(tauri::generate_context!())
        .expect("error while running ZLink Studio");
}
