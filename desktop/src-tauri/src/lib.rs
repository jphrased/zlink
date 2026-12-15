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

mod live;
mod gdrive;
mod updater;

use serde::Serialize;
use std::fs;
use std::path::{Path, PathBuf};
use std::sync::Mutex;
use std::time::{Duration, UNIX_EPOCH};
use tauri::Manager;

const EXT: &str = "zlink-trip";

#[derive(Serialize)]
struct FileInfo {
    path: String,
    name: String,
    size: u64,
    modified_ms: u64,
    /// "bundle" (.zlink-trip), "report" (-report.md, the Engineer Report) or "csv" (companion export)
    kind: &'static str,
    /// Drive for Desktop placeholder that isn't downloaded yet (Windows cloud-file attributes)
    online_only: bool,
}

fn is_bundle(p: &Path) -> bool {
    p.extension().and_then(|e| e.to_str()).map(|e| e.eq_ignore_ascii_case(EXT)).unwrap_or(false)
}

/// Which ZLink file this is, by name. Anything else in the folder is ignored.
fn kind_of(p: &Path) -> Option<&'static str> {
    let n = p.file_name()?.to_str()?.to_ascii_lowercase();
    if n.starts_with('~') || n.starts_with('.') {
        return None; // Office/Drive temp files
    }
    if n.ends_with(".zlink-trip") {
        Some("bundle")
    } else if n.ends_with("-report.md") {
        Some("report")
    } else if n.ends_with(".csv") {
        Some("csv")
    } else {
        None
    }
}

#[cfg(windows)]
fn online_only(m: &fs::Metadata) -> bool {
    use std::os::windows::fs::MetadataExt;
    // RECALL_ON_DATA_ACCESS | RECALL_ON_OPEN | OFFLINE: a cloud placeholder whose bytes aren't local yet
    m.file_attributes() & (0x0040_0000 | 0x0004_0000 | 0x0000_1000) != 0
}
#[cfg(not(windows))]
fn online_only(_m: &fs::Metadata) -> bool {
    false
}

/// Turns a read error on a Drive for Desktop file into something actionable.
fn read_error(path: &str, e: std::io::Error) -> String {
    let cloud = matches!(e.raw_os_error(), Some(362) | Some(358..=399));
    let placeholder = fs::metadata(path).map(|m| online_only(&m)).unwrap_or(false);
    if cloud || placeholder {
        format!("Google Drive hasn't downloaded this file yet ({e}). Make sure Google Drive for Desktop is running and signed in, or right-click the ZLink folder → Offline access → Available offline.")
    } else {
        format!("{path}: {e}")
    }
}

fn info(p: &Path) -> Option<FileInfo> {
    let kind = kind_of(p)?;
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
        kind,
        online_only: online_only(&m),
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

#[derive(Serialize)]
struct Probe {
    /// every path Studio looked at, in order (shown in the sidebar so a miss is visible)
    checked: Vec<String>,
    /// the ones that exist
    found: Vec<String>,
    /// Google Drive for Desktop's program folder exists (Windows only; None elsewhere)
    drive_desktop_installed: Option<bool>,
}

/// Folders where Google Drive for Desktop usually puts "My Drive", with ZLink/trips appended.
fn candidate_paths() -> Vec<PathBuf> {
    let mut roots: Vec<PathBuf> = Vec::new();
    if cfg!(windows) {
        // G: is Drive for Desktop's default letter; check it first, then every other letter
        roots.push(PathBuf::from("G:\\My Drive"));
        for letter in (b'D'..=b'Z').filter(|l| *l != b'G') {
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
    let mut out: Vec<PathBuf> = roots.into_iter().map(|r| r.join("ZLink").join("trips")).collect();
    // My Drive under a translated name ("Meine Ablage", "Mi unidad"…): any top-level folder of a
    // drive letter that holds ZLink\trips
    if cfg!(windows) {
        for letter in b'D'..=b'Z' {
            let root = PathBuf::from(format!("{}:\\", letter as char));
            if let Ok(rd) = fs::read_dir(&root) {
                for e in rd.flatten().take(64) {
                    let p = e.path().join("ZLink").join("trips");
                    if !out.contains(&p) && p.is_dir() {
                        out.push(p);
                    }
                }
            }
        }
    }
    out
}

fn drive_desktop_installed() -> Option<bool> {
    if !cfg!(windows) {
        return None;
    }
    let pf = std::env::var_os("ProgramFiles").map(PathBuf::from).unwrap_or_else(|| PathBuf::from("C:\\Program Files"));
    Some(pf.join("Google").join("Drive File Stream").is_dir())
}

#[tauri::command]
fn inbox_probe() -> Probe {
    let all = candidate_paths();
    let found = all.iter().filter(|p| p.is_dir()).map(|p| p.to_string_lossy().into_owned()).collect();
    // keep the list short: the drive letters that don't exist at all collapse into one line
    let checked = all
        .iter()
        .filter(|p| !cfg!(windows) || p.ancestors().last().map(|r| r.exists()).unwrap_or(false) || p.starts_with("G:\\"))
        .map(|p| p.to_string_lossy().into_owned())
        .collect();
    Probe { checked, found, drive_desktop_installed: drive_desktop_installed() }
}

#[tauri::command]
fn inbox_candidates() -> Vec<String> {
    inbox_probe().found
}

/// Bundles, Engineer Reports and CSV companions in a folder, newest first.
#[tauri::command]
fn scan_folder(dir: String) -> Result<Vec<FileInfo>, String> {
    let p = Path::new(&dir);
    if !p.exists() {
        return Err(format!("Folder not found: {dir}. Is Google Drive for Desktop running and signed in to the same account as the phone?"));
    }
    let rd = fs::read_dir(&dir).map_err(|e| format!("Can't list {dir}: {e}"))?;
    let mut out: Vec<FileInfo> = rd.flatten().map(|e| e.path()).filter_map(|p| info(&p)).collect();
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
    fs::read_to_string(&p).map_err(|e| read_error(&path, e))
}

/// Read an Engineer Report (`*-report.md`) next to a bundle.
#[tauri::command]
fn read_report(path: String) -> Result<String, String> {
    if kind_of(Path::new(&path)) != Some("report") {
        return Err("Only -report.md files can be read here".into());
    }
    fs::read_to_string(&path).map_err(|e| read_error(&path, e))
}

/// Copy a companion CSV from the inbox folder to Downloads (never overwrites); returns the new path.
#[tauri::command]
fn export_copy(app: tauri::AppHandle, path: String) -> Result<String, String> {
    let src = PathBuf::from(&path);
    if kind_of(&src) != Some("csv") {
        return Err("Only .csv companions can be copied".into());
    }
    let text = fs::read_to_string(&src).map_err(|e| read_error(&path, e))?;
    let name: String = src.file_name().and_then(|n| n.to_str()).unwrap_or("trip.csv").chars().map(|c| if c.is_ascii_alphanumeric() || c == '-' || c == '_' || c == '.' { c } else { '_' }).collect();
    export_file(app, name, text)
}

#[tauri::command]
fn cache_list(app: tauri::AppHandle) -> Result<Vec<FileInfo>, String> {
    Ok(scan_folder(cache_dir(&app)?.to_string_lossy().into_owned())?.into_iter().filter(|f| f.kind == "bundle").collect())
}

#[tauri::command]
fn cache_read(app: tauri::AppHandle, name: String) -> Result<String, String> {
    let p = cache_dir(&app)?.join(safe_name(&name)?);
    fs::read_to_string(&p).map_err(|e| e.to_string())
}

/// Write to a temp file, flush it, read it back and compare, then rename. An Err means the new copy is not in
/// the cache (the caller keeps the previous revision); a crash never leaves half a bundle under the real name.
#[tauri::command]
fn cache_put(app: tauri::AppHandle, name: String, text: String) -> Result<(), String> {
    let name = safe_name(&name)?;
    if !is_bundle(Path::new(name)) && !name.ends_with(".report.md") {
        return Err("cache only holds .zlink-trip bundles and their reports".into());
    }
    let dir = cache_dir(&app)?;
    write_verified(&dir.join(format!("{name}.part")), &dir.join(name), text.as_bytes())
}

fn write_verified(tmp: &Path, dest: &Path, bytes: &[u8]) -> Result<(), String> {
    use std::io::Write;
    let result = (|| -> Result<(), String> {
        let mut f = fs::File::create(tmp).map_err(|e| e.to_string())?;
        f.write_all(bytes).map_err(|e| e.to_string())?;
        f.sync_all().map_err(|e| e.to_string())?;
        drop(f);
        let back = fs::read(tmp).map_err(|e| e.to_string())?;
        if back != bytes {
            return Err("offline copy failed verification (read-back differs)".into());
        }
        fs::rename(tmp, dest).map_err(|e| e.to_string())
    })();
    if result.is_err() {
        let _ = fs::remove_file(tmp);
    }
    result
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

// ---------------------------------------------------------------- direct Google Drive (see gdrive.rs)

/// Studio's Google session, if signed in. The lock is held across Drive calls (they run one at a time).
#[derive(Default)]
struct DriveState(Mutex<Option<gdrive::Session>>);

fn drive_client_file(app: &tauri::AppHandle) -> Result<PathBuf, String> {
    Ok(app.path().app_data_dir().map_err(|e| e.to_string())?.join("google-client.json"))
}
/// CI-built client first, else the one pasted in Studio.
fn drive_client(app: &tauri::AppHandle) -> Option<(gdrive::ClientConfig, bool)> {
    if let Some(c) = gdrive::builtin_client() {
        return Some((c, true));
    }
    let t = fs::read_to_string(drive_client_file(app).ok()?).ok()?;
    serde_json::from_str(&t).ok().map(|c| (c, false))
}

#[cfg(windows)]
fn drive_entry() -> Result<keyring::Entry, String> {
    keyring::Entry::new("ZLink Studio", "google-drive").map_err(|e| e.to_string())
}
#[cfg(windows)]
fn drive_session_load(_app: &tauri::AppHandle) -> Option<gdrive::Session> {
    serde_json::from_str(&drive_entry().ok()?.get_password().ok()?).ok()
}
#[cfg(windows)]
fn drive_session_save(_app: &tauri::AppHandle, s: Option<&gdrive::Session>) -> Result<(), String> {
    let e = drive_entry()?;
    match s {
        Some(s) => e.set_password(&serde_json::to_string(s).map_err(|e| e.to_string())?).map_err(|e| e.to_string()),
        None => match e.delete_credential() {
            Ok(()) | Err(keyring::Error::NoEntry) => Ok(()),
            Err(err) => Err(err.to_string()),
        },
    }
}
#[cfg(not(windows))]
fn drive_session_file(app: &tauri::AppHandle) -> Result<PathBuf, String> {
    Ok(app.path().app_data_dir().map_err(|e| e.to_string())?.join("google-session.json"))
}
#[cfg(not(windows))]
fn drive_session_load(app: &tauri::AppHandle) -> Option<gdrive::Session> {
    serde_json::from_str(&fs::read_to_string(drive_session_file(app).ok()?).ok()?).ok()
}
#[cfg(not(windows))]
fn drive_session_save(app: &tauri::AppHandle, s: Option<&gdrive::Session>) -> Result<(), String> {
    let f = drive_session_file(app)?;
    match s {
        Some(s) => {
            fs::create_dir_all(f.parent().unwrap()).map_err(|e| e.to_string())?;
            fs::write(f, serde_json::to_string(s).map_err(|e| e.to_string())?).map_err(|e| e.to_string())
        }
        None => {
            let _ = fs::remove_file(f);
            Ok(())
        }
    }
}

#[derive(Serialize)]
struct DriveStatus {
    /// an OAuth client is available (compiled in, or pasted)
    configured: bool,
    builtin: bool,
    connected: bool,
    email: Option<String>,
    /// "file" (drive.file) or "readonly"
    scope: Option<String>,
}

fn drive_status_of(app: &tauri::AppHandle, st: &DriveState) -> DriveStatus {
    let mut g = st.0.lock().unwrap();
    if g.is_none() {
        *g = drive_session_load(app);
    }
    let c = drive_client(app);
    DriveStatus {
        configured: c.is_some(),
        builtin: c.map(|x| x.1).unwrap_or(false),
        connected: g.is_some(),
        email: g.as_ref().and_then(|s| s.email.clone()),
        scope: g.as_ref().map(|s| if s.scope.contains("drive.readonly") { "readonly".into() } else { "file".into() }),
    }
}

#[tauri::command]
fn drive_status(app: tauri::AppHandle, st: tauri::State<DriveState>) -> DriveStatus {
    drive_status_of(&app, &st)
}

#[tauri::command]
fn drive_set_client(app: tauri::AppHandle, client_id: String, client_secret: String) -> Result<(), String> {
    let id = client_id.trim();
    if !gdrive::valid_client_id(id) {
        return Err("That doesn't look like a Google OAuth client ID (…apps.googleusercontent.com).".into());
    }
    let f = drive_client_file(&app)?;
    fs::create_dir_all(f.parent().unwrap()).map_err(|e| e.to_string())?;
    let c = gdrive::ClientConfig { client_id: id.into(), client_secret: client_secret.trim().into() };
    fs::write(f, serde_json::to_string(&c).map_err(|e| e.to_string())?).map_err(|e| e.to_string())
}

fn open_in_browser(url: &str) -> bool {
    #[cfg(windows)]
    let r = std::process::Command::new("rundll32").args(["url.dll,FileProtocolHandler", url]).spawn();
    #[cfg(target_os = "macos")]
    let r = std::process::Command::new("open").arg(url).spawn();
    #[cfg(all(unix, not(target_os = "macos")))]
    let r = std::process::Command::new("xdg-open").arg(url).spawn();
    r.is_ok()
}

/// Opens Google's consent page in the default browser and waits for the answer (up to 5 minutes).
/// Emits "drive-auth-url" with the URL so Studio can show it if the browser didn't open.
#[tauri::command(async)]
fn drive_connect(app: tauri::AppHandle, st: tauri::State<'_, DriveState>, readonly: bool) -> Result<DriveStatus, String> {
    use tauri::Emitter;
    let (client, _) = drive_client(&app).ok_or("No Google OAuth client yet: paste the Desktop client ID under Connect Google Drive.")?;
    let pending = gdrive::begin(&client, if readonly { gdrive::SCOPE_READONLY } else { gdrive::SCOPE_FILE })?;
    let _ = app.emit("drive-auth-url", pending.url.clone());
    open_in_browser(&pending.url);
    let s = gdrive::finish(pending, &client, Duration::from_secs(300))?;
    drive_session_save(&app, Some(&s))?;
    *st.0.lock().unwrap() = Some(s);
    Ok(drive_status_of(&app, &st))
}

#[tauri::command]
fn drive_disconnect(app: tauri::AppHandle, st: tauri::State<DriveState>) -> Result<(), String> {
    *st.0.lock().unwrap() = None;
    drive_session_save(&app, None)
}

fn with_session<T>(app: &tauri::AppHandle, st: &DriveState, f: impl FnOnce(&mut gdrive::Session, &gdrive::ClientConfig) -> Result<T, String>) -> Result<T, String> {
    let (client, _) = drive_client(app).ok_or("Google Drive isn't set up in Studio")?;
    let mut g = st.0.lock().unwrap();
    if g.is_none() {
        *g = drive_session_load(app);
    }
    let s = g.as_mut().ok_or("Not signed in to Google Drive")?;
    let r = f(s, &client);
    if let Err(e) = &r {
        if e.contains("Connect Google Drive again") {
            // revoked or expired for good: forget it so the sidebar offers Connect again
            *g = None;
            let _ = drive_session_save(app, None);
        }
    }
    r
}

/// Lists the trips folder (saved id, else My Drive/ZLink/trips by name): every page, no trashed files.
#[tauri::command(async)]
fn drive_list(app: tauri::AppHandle, st: tauri::State<'_, DriveState>, folder_id: Option<String>) -> Result<gdrive::Listing, String> {
    with_session(&app, &st, |s, c| {
        if s.email.is_none() {
            s.email = gdrive::account_email(s, c).ok();
        }
        gdrive::list(s, c, folder_id.as_deref())
    })
}

#[tauri::command(async)]
fn drive_download(app: tauri::AppHandle, st: tauri::State<'_, DriveState>, id: String) -> Result<String, String> {
    with_session(&app, &st, |s, c| gdrive::download(s, c, &id))
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .manage(DriveState::default())
        .invoke_handler(tauri::generate_handler![
            live::obd_frame,
            inbox_probe,
            inbox_candidates,
            scan_folder,
            read_bundle,
            read_report,
            export_copy,
            drive_status,
            drive_set_client,
            drive_connect,
            drive_disconnect,
            drive_list,
            drive_download,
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

#[cfg(test)]
mod cache_tests {
    use super::write_verified;
    use std::fs;

    #[test]
    fn verified_write_lands_and_leaves_no_temp() {
        let dir = std::env::temp_dir().join(format!("zlink-cache-{}", std::process::id()));
        fs::create_dir_all(&dir).unwrap();
        let (tmp, dest) = (dir.join("a.zlink-trip.part"), dir.join("a.zlink-trip"));
        write_verified(&tmp, &dest, b"{\"ok\":1}").unwrap();
        assert_eq!(fs::read(&dest).unwrap(), b"{\"ok\":1}");
        assert!(!tmp.exists());
        // a destination that can't be replaced (a directory) fails and cleans up the temp file
        let blocked = dir.join("b.zlink-trip");
        fs::create_dir_all(blocked.join("x")).unwrap();
        assert!(write_verified(&dir.join("b.part"), &blocked, b"x").is_err());
        assert!(!dir.join("b.part").exists());
        let _ = fs::remove_dir_all(&dir);
    }
}
