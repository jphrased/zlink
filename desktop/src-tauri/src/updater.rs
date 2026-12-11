//! ZLink Studio's in-app updater (no Tauri types in here, so it unit-tests on any OS).
//!
//! Same scheme as the phone: CI publishes `studio-version.json` next to `ZLink-Studio-Setup.exe` on the
//! private repo's `studio-latest` release, with the build number (= the Studio workflow's run number, also
//! compiled into this binary as ZLINK_BUILD), the commit, and the installer's SHA-256 + size.
//!
//! - Check: GET api.github.com/repos/jphrased/zlink/releases/tags/studio-latest with Jay's read-only token,
//!   then download the manifest asset. The token is only ever sent to api.github.com: asset downloads
//!   redirect to a signed storage URL on another host, and redirects are followed by hand without it.
//! - Install: download the installer to the temp folder, check size + SHA-256, start it with
//!   `/P /UPDATE /R` (Tauri's NSIS installer: passive progress window, update in place, relaunch Studio
//!   when done) and quit, so the installer can replace the running exe.

use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use std::io::{Read, Write};
use std::path::{Path, PathBuf};
use std::time::Duration;

pub const REPO: &str = "jphrased/zlink";
pub const TAG: &str = "studio-latest";
pub const MANIFEST_ASSET: &str = "studio-version.json";
const API: &str = "https://api.github.com";

/// Build number baked in by CI (`ZLINK_BUILD` env at compile time). 0 = a local build: any release is newer.
pub fn current_build() -> u64 {
    option_env!("ZLINK_BUILD").and_then(|s| s.trim().parse().ok()).unwrap_or(0)
}

#[derive(Debug, Clone, Deserialize, Serialize, PartialEq)]
pub struct ManifestFile {
    pub asset: String,
    pub build: u64,
    #[serde(default)]
    pub version: String,
    pub sha256: String,
    pub size: u64,
}

#[derive(Debug, Clone, Deserialize, Serialize)]
pub struct Manifest {
    pub schema: u32,
    pub build: u64,
    #[serde(default)]
    pub commit: String,
    #[serde(default)]
    pub message: String,
    #[serde(default, rename = "builtAt")]
    pub built_at: String,
    pub files: std::collections::BTreeMap<String, ManifestFile>,
}

/// Parses and validates the manifest; the Studio entry must be complete.
pub fn parse_manifest(text: &str) -> Result<Manifest, String> {
    let m: Manifest = serde_json::from_str(text).map_err(|e| format!("release manifest unreadable: {e}"))?;
    if m.schema != 1 {
        return Err("unknown release manifest version".into());
    }
    let f = m.files.get("studio").ok_or("release manifest has no Studio installer")?;
    let hex_ok = f.sha256.len() == 64 && f.sha256.chars().all(|c| c.is_ascii_hexdigit());
    if !hex_ok || f.size == 0 || f.build == 0 || f.asset.is_empty() {
        return Err("release manifest's Studio entry is incomplete".into());
    }
    Ok(m)
}

/// The Studio installer to offer, if the release is newer than this build.
pub fn newer(m: &Manifest, current: u64) -> Option<&ManifestFile> {
    m.files.get("studio").filter(|f| f.build > current)
}

pub fn explain(code: u16, body: &str) -> String {
    match code {
        401 => "GitHub token rejected (expired or mistyped). Paste a new one under Updates.".into(),
        404 => "The token can't see jphrased/zlink (or nothing is published yet). It needs Contents: Read-only on that repo.".into(),
        403 => "GitHub refused the request (token permissions or rate limit). Try again later.".into(),
        _ => format!("GitHub answered HTTP {code}: {}", body.chars().take(200).collect::<String>()),
    }
}

fn agent() -> Result<ureq::Agent, String> {
    let tls = native_tls::TlsConnector::new().map_err(|e| format!("TLS unavailable: {e}"))?;
    Ok(ureq::AgentBuilder::new()
        .tls_connector(std::sync::Arc::new(tls))
        .redirects(0)
        .timeout_connect(Duration::from_secs(15))
        .timeout_read(Duration::from_secs(60))
        .user_agent("ZLink-Studio-Updater")
        .try_proxy_from_env(true)
        .build())
}

/// GET with manual redirects; the token goes to api.github.com only.
fn get(url: &str, token: &str, accept: &str) -> Result<ureq::Response, String> {
    let agent = agent()?;
    let mut url = url::Url::parse(url).map_err(|e| e.to_string())?;
    for _ in 0..6 {
        if url.scheme() != "https" {
            return Err("refusing a non-HTTPS URL".into());
        }
        let mut req = agent.get(url.as_str()).set("Accept", accept);
        if url.host_str() == Some("api.github.com") {
            req = req.set("X-GitHub-Api-Version", "2022-11-28").set("Authorization", &format!("Bearer {token}"));
        }
        match req.call() {
            Ok(r) if (300..400).contains(&r.status()) => {
                let loc = r.header("location").ok_or("redirect without a location")?.to_string();
                url = url.join(&loc).map_err(|e| e.to_string())?;
            }
            Ok(r) => return Ok(r),
            Err(ureq::Error::Status(code, r)) => return Err(explain(code, &r.into_string().unwrap_or_default())),
            Err(e) => return Err(format!("No connection to GitHub ({e}).")),
        }
    }
    Err("too many redirects".into())
}

#[derive(Debug, Clone, Serialize)]
pub struct Check {
    pub current: u64,
    pub latest: u64,
    pub available: bool,
    pub commit: String,
    pub message: String,
    pub size: u64,
    /// API URL of the installer asset (used by install)
    #[serde(skip)]
    pub asset_url: String,
    #[serde(skip)]
    pub file: Option<ManifestFile>,
}

pub fn check(token: &str) -> Result<Check, String> {
    let rel: serde_json::Value = serde_json::from_str(
        &get(&format!("{API}/repos/{REPO}/releases/tags/{TAG}"), token, "application/vnd.github+json")?
            .into_string()
            .map_err(|e| e.to_string())?,
    )
    .map_err(|e| e.to_string())?;
    let assets = rel["assets"].as_array().cloned().unwrap_or_default();
    let url_of = |name: &str| assets.iter().find(|a| a["name"] == name).and_then(|a| a["url"].as_str()).map(str::to_string);
    let murl = url_of(MANIFEST_ASSET).ok_or("The Studio release has no version manifest yet (it appears after the next Studio build).")?;
    let m = parse_manifest(&get(&murl, token, "application/octet-stream")?.into_string().map_err(|e| e.to_string())?)?;
    let current = current_build();
    let f = newer(&m, current).cloned();
    let asset_url = match &f {
        Some(f) => url_of(&f.asset).ok_or(format!("{} is missing from the release", f.asset))?,
        None => String::new(),
    };
    Ok(Check {
        current,
        latest: m.build,
        available: f.is_some(),
        commit: m.commit.clone(),
        message: m.message.lines().next().unwrap_or("").to_string(),
        size: f.as_ref().map(|f| f.size).unwrap_or(0),
        asset_url,
        file: f,
    })
}

#[cfg(test)]
pub fn sha256_hex(bytes: &[u8]) -> String {
    Sha256::digest(bytes).iter().map(|b| format!("{b:02x}")).collect()
}

/// Download the installer into `dir`, verify it, and return its path.
pub fn download(c: &Check, token: &str, dir: &Path, mut progress: impl FnMut(u64, u64)) -> Result<PathBuf, String> {
    let f = c.file.as_ref().ok_or("no update to download")?;
    std::fs::create_dir_all(dir).map_err(|e| e.to_string())?;
    let dest = dir.join(format!("ZLink-Studio-Setup-{}.exe", f.build));
    let part = dir.join(format!("ZLink-Studio-Setup-{}.part", f.build));
    let mut reader = get(&c.asset_url, token, "application/octet-stream")?.into_reader();
    let mut out = std::fs::File::create(&part).map_err(|e| e.to_string())?;
    let mut hash = Sha256::new();
    let mut buf = vec![0u8; 64 * 1024];
    let (mut n, mut next) = (0u64, 0u64);
    loop {
        let r = reader.read(&mut buf).map_err(|e| format!("download interrupted: {e}"))?;
        if r == 0 {
            break;
        }
        out.write_all(&buf[..r]).map_err(|e| e.to_string())?;
        hash.update(&buf[..r]);
        n += r as u64;
        if n >= next {
            progress(n, f.size);
            next = n + 512 * 1024;
        }
    }
    drop(out);
    let hex: String = hash.finalize().iter().map(|b| format!("{b:02x}")).collect();
    if n != f.size || !hex.eq_ignore_ascii_case(&f.sha256) {
        let _ = std::fs::remove_file(&part);
        return Err("The download didn't match the release manifest. A new build may be publishing right now: try again in a few minutes.".into());
    }
    progress(n, f.size);
    let _ = std::fs::remove_file(&dest);
    std::fs::rename(&part, &dest).map_err(|e| e.to_string())?;
    Ok(dest)
}

/// Arguments for Tauri's NSIS installer: passive window, update in place, relaunch Studio afterwards.
pub const INSTALLER_ARGS: [&str; 3] = ["/P", "/UPDATE", "/R"];

#[cfg(test)]
mod tests {
    use super::*;

    fn manifest(build: u64, sha: &str) -> String {
        format!(
            r#"{{"schema":1,"channel":"studio-latest","build":{build},"commit":"abc","message":"Studio: updater\nmore","builtAt":"2026-12-11T00:00:00Z",
            "files":{{"studio":{{"asset":"ZLink-Studio-Setup.exe","build":{build},"version":"0.9.0","sha256":"{sha}","size":1234}}}}}}"#
        )
    }
    const SHA: &str = "98ea6e4f216f2fb4b69fff9b3a44842c38686ca685f3f55dc48c5d3fb1107be4";

    #[test]
    fn parses_ci_manifest() {
        let m = parse_manifest(&manifest(7, SHA)).unwrap();
        assert_eq!(m.build, 7);
        assert_eq!(m.files["studio"].size, 1234);
    }

    #[test]
    fn rejects_bad_manifests() {
        assert!(parse_manifest("nope").is_err());
        assert!(parse_manifest(&manifest(7, "xyz")).is_err());
        assert!(parse_manifest(&manifest(7, SHA).replace("\"schema\":1", "\"schema\":2")).is_err());
        assert!(parse_manifest(&manifest(7, SHA).replace("\"studio\"", "\"phone\"")).is_err());
    }

    #[test]
    fn only_newer_builds_are_offered() {
        let m = parse_manifest(&manifest(7, SHA)).unwrap();
        assert!(newer(&m, 6).is_some());
        assert!(newer(&m, 7).is_none());
        assert!(newer(&m, 8).is_none());
        assert!(newer(&m, 0).is_some()); // local dev build
    }

    #[test]
    fn sha_matches_node_crypto() {
        assert_eq!(sha256_hex(b"hi\n"), SHA); // same value scripts/release-manifest.mjs printed for "hi\n"
    }

    #[test]
    fn friendly_errors() {
        assert!(explain(401, "").contains("token"));
        assert!(explain(404, "").contains("Contents: Read-only"));
    }
}
