//! Direct Google Drive access for ZLink Studio (no Tauri types in here, so it unit-tests on any OS).
//!
//! Studio v0.9/v0.10 could only read a Google Drive for Desktop folder. On a PC without Drive for Desktop
//! (or with My Drive mounted somewhere Studio didn't look), the inbox stayed empty and Studio silently
//! showed only the demo trips. This adds Studio's own sign-in as a second inbox source:
//!
//! - OAuth 2.0 for installed apps: loopback redirect on 127.0.0.1 + PKCE (S256). The client is a
//!   "Desktop app" OAuth client in the same Google Cloud project as the phone (zlink-517416), compiled in
//!   from CI secrets (ZLINK_GOOGLE_CLIENT_ID / ZLINK_GOOGLE_CLIENT_SECRET) or pasted once in Studio.
//!   Google documents a Desktop client's secret as not confidential.
//! - Scope `drive.file` by default: per Google Cloud project, so Studio sees the files the phone's
//!   ZLink uploads (same project) and nothing else in the Drive. `drive.readonly` is offered as a fallback.
//! - Folder: the saved folder id, else My Drive/ZLink/trips resolved by name (every match is listed, so a
//!   duplicate "ZLink" folder can't hide trips). Children are listed by parent id, trashed files are
//!   excluded, and every page is followed.

use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use std::io::{BufRead, BufReader, Read, Write};
use std::net::TcpListener;
use std::time::{Duration, Instant};

pub const SCOPE_FILE: &str = "https://www.googleapis.com/auth/drive.file";
pub const SCOPE_READONLY: &str = "https://www.googleapis.com/auth/drive.readonly";
const AUTH: &str = "https://accounts.google.com/o/oauth2/v2/auth";
const TOKEN: &str = "https://oauth2.googleapis.com/token";
const API: &str = "https://www.googleapis.com/drive/v3";
const FOLDER: &str = "application/vnd.google-apps.folder";
/// Largest file Studio downloads (a long track day is ~20 MB of JSON).
const MAX_BYTES: u64 = 200 * 1024 * 1024;

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
pub struct ClientConfig {
    pub client_id: String,
    pub client_secret: String,
}

/// Compiled in by CI, if the secrets exist.
pub fn builtin_client() -> Option<ClientConfig> {
    let id = option_env!("ZLINK_GOOGLE_CLIENT_ID").map(str::trim).filter(|s| !s.is_empty())?;
    let secret = option_env!("ZLINK_GOOGLE_CLIENT_SECRET").map(str::trim).unwrap_or("");
    Some(ClientConfig { client_id: id.to_string(), client_secret: secret.to_string() })
}

pub fn valid_client_id(id: &str) -> bool {
    id.ends_with(".apps.googleusercontent.com") && id.len() < 200 && id.chars().all(|c| c.is_ascii_alphanumeric() || c == '-' || c == '.' || c == '_')
}

/// What Studio keeps between runs (refresh token in Windows Credential Manager, the rest in app data).
#[derive(Debug, Clone, Serialize, Deserialize, Default)]
pub struct Session {
    pub refresh_token: String,
    pub scope: String,
    pub email: Option<String>,
    #[serde(skip)]
    pub access_token: Option<(String, Instant)>,
}

// ---------------------------------------------------------------- PKCE + URLs (pure)

fn b64url(bytes: &[u8]) -> String {
    const A: &[u8; 64] = b"ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_";
    let mut out = String::new();
    for ch in bytes.chunks(3) {
        let n = (ch[0] as u32) << 16 | (*ch.get(1).unwrap_or(&0) as u32) << 8 | *ch.get(2).unwrap_or(&0) as u32;
        out.push(A[(n >> 18 & 63) as usize] as char);
        out.push(A[(n >> 12 & 63) as usize] as char);
        if ch.len() > 1 {
            out.push(A[(n >> 6 & 63) as usize] as char);
        }
        if ch.len() > 2 {
            out.push(A[(n & 63) as usize] as char);
        }
    }
    out
}

/// 32 random bytes from the OS (getrandom), base64url: a PKCE verifier or an OAuth state.
pub fn random_token() -> Result<String, String> {
    let mut b = [0u8; 32];
    getrandom::getrandom(&mut b).map_err(|e| format!("no OS randomness: {e}"))?;
    Ok(b64url(&b))
}

pub fn pkce_challenge(verifier: &str) -> String {
    b64url(&Sha256::digest(verifier.as_bytes()))
}

pub fn auth_url(client_id: &str, redirect: &str, scope: &str, state: &str, challenge: &str) -> String {
    let mut u = url::Url::parse(AUTH).unwrap();
    u.query_pairs_mut()
        .append_pair("client_id", client_id)
        .append_pair("redirect_uri", redirect)
        .append_pair("response_type", "code")
        .append_pair("scope", scope)
        .append_pair("state", state)
        .append_pair("code_challenge", challenge)
        .append_pair("code_challenge_method", "S256")
        .append_pair("access_type", "offline")
        .append_pair("prompt", "consent");
    u.to_string()
}

/// `GET /?state=..&code=..` (or `error=..`) from the browser's redirect → the code.
pub fn parse_redirect(request_line: &str, state: &str) -> Result<String, String> {
    let path = request_line.split_whitespace().nth(1).ok_or("empty redirect")?;
    let u = url::Url::parse(&format!("http://127.0.0.1{path}")).map_err(|e| e.to_string())?;
    let q: std::collections::HashMap<_, _> = u.query_pairs().into_owned().collect();
    if let Some(e) = q.get("error") {
        return Err(match e.as_str() {
            "access_denied" => "Google sign-in was cancelled or blocked (access_denied). If it says the app isn't verified, add your Google account as a test user in the Cloud project.".into(),
            _ => format!("Google sign-in failed: {e}"),
        });
    }
    if q.get("state").map(String::as_str) != Some(state) {
        return Err("Sign-in answer didn't match this request (state mismatch). Try again.".into());
    }
    q.get("code").cloned().ok_or_else(|| "Google didn't return a sign-in code".into())
}

/// Drive `q` strings. Quotes and backslashes in names are escaped as the Drive API requires.
pub fn q_escape(s: &str) -> String {
    s.replace('\\', "\\\\").replace('\'', "\\'")
}
pub fn q_children(folder_id: &str) -> String {
    format!("'{}' in parents and trashed = false", q_escape(folder_id))
}
pub fn q_folder(name: &str, parent: &str) -> String {
    format!("name = '{}' and '{}' in parents and mimeType = '{FOLDER}' and trashed = false", q_escape(name), q_escape(parent))
}

pub fn explain(code: u16, body: &str) -> String {
    let msg = serde_json::from_str::<serde_json::Value>(body)
        .ok()
        .and_then(|v| v["error"]["message"].as_str().or(v["error_description"].as_str()).map(String::from))
        .unwrap_or_else(|| body.chars().take(200).collect());
    match code {
        400 if body.contains("invalid_grant") => "Google sign-in expired or was revoked. Connect Google Drive again.".into(),
        401 => "Google sign-in expired. Connect Google Drive again.".into(),
        403 => format!("Google Drive refused access (permission): {msg}"),
        404 => format!("Drive folder or file not found: {msg}"),
        429 => "Google Drive rate limit. Studio will try again on the next sync.".into(),
        _ => format!("Google answered HTTP {code}: {msg}"),
    }
}

// ---------------------------------------------------------------- HTTP

fn agent() -> Result<ureq::Agent, String> {
    let tls = native_tls::TlsConnector::new().map_err(|e| format!("TLS unavailable: {e}"))?;
    Ok(ureq::AgentBuilder::new()
        .tls_connector(std::sync::Arc::new(tls))
        .timeout_connect(Duration::from_secs(15))
        .timeout_read(Duration::from_secs(120))
        .user_agent("ZLink-Studio")
        .try_proxy_from_env(true)
        .build())
}

fn call(req: ureq::Request, form: Option<&[(&str, &str)]>) -> Result<ureq::Response, String> {
    let r = match form {
        Some(f) => req.send_form(f),
        None => req.call(),
    };
    match r {
        Ok(r) => Ok(r),
        Err(ureq::Error::Status(code, r)) => Err(explain(code, &r.into_string().unwrap_or_default())),
        Err(e) => Err(format!("No connection to Google ({e}). Studio keeps using its cached trips.")),
    }
}

fn read_text(r: ureq::Response) -> Result<String, String> {
    let mut s = String::new();
    r.into_reader().take(MAX_BYTES).read_to_string(&mut s).map_err(|e| format!("download interrupted: {e}"))?;
    Ok(s)
}

fn json(r: ureq::Response) -> Result<serde_json::Value, String> {
    serde_json::from_str(&read_text(r)?).map_err(|e| format!("unexpected answer from Google: {e}"))
}

// ---------------------------------------------------------------- sign-in

pub struct Pending {
    listener: TcpListener,
    pub url: String,
    redirect: String,
    verifier: String,
    state: String,
    scope: String,
}

/// Step 1: listen on a free loopback port and build the consent URL (the caller opens it in the browser).
pub fn begin(client: &ClientConfig, scope: &str) -> Result<Pending, String> {
    let listener = TcpListener::bind("127.0.0.1:0").map_err(|e| format!("couldn't open a local port for sign-in: {e}"))?;
    let port = listener.local_addr().map_err(|e| e.to_string())?.port();
    let redirect = format!("http://127.0.0.1:{port}");
    let verifier = random_token()?;
    let state = random_token()?;
    let url = auth_url(&client.client_id, &redirect, scope, &state, &pkce_challenge(&verifier));
    Ok(Pending { listener, url, redirect, verifier, state, scope: scope.to_string() })
}

const DONE_HTML: &str = "<!doctype html><meta charset=utf-8><title>ZLink Studio</title><body style=\"background:#07090C;color:#e8ecf1;font:16px system-ui;display:grid;place-items:center;height:90vh\"><div><h2 style=\"color:#F5B800\">ZLink Studio</h2><p>MSG</p><p style=\"color:#8a94a3\">You can close this tab.</p></div>";

/// Step 2: wait (up to `timeout`) for the browser's redirect, then trade the code for tokens.
pub fn finish(p: Pending, client: &ClientConfig, timeout: Duration) -> Result<Session, String> {
    p.listener.set_nonblocking(true).map_err(|e| e.to_string())?;
    let until = Instant::now() + timeout;
    let code = loop {
        match p.listener.accept() {
            Ok((mut sock, _)) => {
                sock.set_nonblocking(false).ok();
                sock.set_read_timeout(Some(Duration::from_secs(5))).ok();
                let mut line = String::new();
                let _ = BufReader::new(&sock).read_line(&mut line);
                // browser preconnects / probes (empty line) and stray requests (favicon, no OAuth
                // params) must not end the wait: only Google's redirect carries state= or error=
                if line.trim().is_empty() {
                    continue;
                }
                if !(line.contains("state=") || line.contains("error=")) {
                    let _ = sock.write_all(b"HTTP/1.1 404 Not Found\r\nContent-Length: 0\r\nConnection: close\r\n\r\n");
                    continue;
                }
                let res = parse_redirect(&line, &p.state);
                let msg = match &res {
                    Ok(_) => "Signed in. Studio is checking your ZLink trips folder now.".to_string(),
                    Err(e) => html_escape(e),
                };
                let body = DONE_HTML.replace("MSG", &msg);
                let _ = write!(sock, "HTTP/1.1 200 OK\r\nContent-Type: text/html; charset=utf-8\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{body}", body.len());
                break res?;
            }
            Err(e) if e.kind() == std::io::ErrorKind::WouldBlock => {
                if Instant::now() > until {
                    return Err("Sign-in timed out (no answer from the browser within 5 minutes).".into());
                }
                std::thread::sleep(Duration::from_millis(150));
            }
            Err(e) => return Err(e.to_string()),
        }
    };
    let a = agent()?;
    let v = json(call(
        a.post(TOKEN),
        Some(&[
            ("code", code.as_str()),
            ("client_id", client.client_id.as_str()),
            ("client_secret", client.client_secret.as_str()),
            ("redirect_uri", p.redirect.as_str()),
            ("grant_type", "authorization_code"),
            ("code_verifier", p.verifier.as_str()),
        ]),
    )?)?;
    let refresh = v["refresh_token"].as_str().ok_or("Google didn't return a refresh token; try Connect again")?.to_string();
    let access = v["access_token"].as_str().ok_or("Google didn't return an access token")?.to_string();
    let exp = v["expires_in"].as_u64().unwrap_or(3600);
    let mut s = Session {
        refresh_token: refresh,
        scope: v["scope"].as_str().unwrap_or(&p.scope).to_string(),
        email: None,
        access_token: Some((access, Instant::now() + Duration::from_secs(exp.saturating_sub(60)))),
    };
    s.email = account_email(&mut s, client).ok();
    Ok(s)
}

fn html_escape(s: &str) -> String {
    s.replace('&', "&amp;").replace('<', "&lt;").replace('>', "&gt;")
}

pub fn access_token(s: &mut Session, client: &ClientConfig) -> Result<String, String> {
    if let Some((t, until)) = &s.access_token {
        if Instant::now() < *until {
            return Ok(t.clone());
        }
    }
    let v = json(call(
        agent()?.post(TOKEN),
        Some(&[
            ("client_id", client.client_id.as_str()),
            ("client_secret", client.client_secret.as_str()),
            ("refresh_token", s.refresh_token.as_str()),
            ("grant_type", "refresh_token"),
        ]),
    )?)?;
    let t = v["access_token"].as_str().ok_or("Google didn't return an access token")?.to_string();
    let exp = v["expires_in"].as_u64().unwrap_or(3600);
    s.access_token = Some((t.clone(), Instant::now() + Duration::from_secs(exp.saturating_sub(60))));
    Ok(t)
}

fn get(s: &mut Session, client: &ClientConfig, path: &str, params: &[(&str, &str)]) -> Result<ureq::Response, String> {
    let tok = access_token(s, client)?;
    let mut u = url::Url::parse(&format!("{API}{path}")).map_err(|e| e.to_string())?;
    {
        let mut q = u.query_pairs_mut();
        for (k, v) in params {
            q.append_pair(k, v);
        }
    }
    call(agent()?.get(u.as_str()).set("Authorization", &format!("Bearer {tok}")), None)
}

pub fn account_email(s: &mut Session, client: &ClientConfig) -> Result<String, String> {
    let v = json(get(s, client, "/about", &[("fields", "user(emailAddress)")])?)?;
    v["user"]["emailAddress"].as_str().map(String::from).ok_or_else(|| "no account email".into())
}

// ---------------------------------------------------------------- listing

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
pub struct DriveFile {
    pub id: String,
    pub name: String,
    #[serde(rename = "mimeType", default)]
    pub mime_type: String,
    #[serde(default, deserialize_with = "num_str")]
    pub size: u64,
    #[serde(rename = "modifiedTime", default)]
    pub modified_time: String,
    #[serde(rename = "md5Checksum", default)]
    pub md5: String,
}

fn num_str<'de, D: serde::Deserializer<'de>>(d: D) -> Result<u64, D::Error> {
    let v = serde_json::Value::deserialize(d)?;
    Ok(match v {
        serde_json::Value::String(s) => s.parse().unwrap_or(0),
        serde_json::Value::Number(n) => n.as_u64().unwrap_or(0),
        _ => 0,
    })
}

/// Every page of a `files.list` query.
fn list_all(s: &mut Session, client: &ClientConfig, q: &str) -> Result<Vec<DriveFile>, String> {
    let mut out = Vec::new();
    let mut page: Option<String> = None;
    for _ in 0..50 {
        let mut params = vec![
            ("q", q),
            ("fields", "nextPageToken,files(id,name,mimeType,size,modifiedTime,md5Checksum)"),
            ("pageSize", "1000"),
            ("spaces", "drive"),
            ("orderBy", "modifiedTime desc"),
        ];
        if let Some(p) = page.as_deref() {
            params.push(("pageToken", p));
        }
        let v = json(get(s, client, "/files", &params)?)?;
        let files: Vec<DriveFile> = serde_json::from_value(v["files"].clone()).unwrap_or_default();
        out.extend(files);
        match v["nextPageToken"].as_str() {
            Some(t) if !t.is_empty() => page = Some(t.to_string()),
            _ => return Ok(out),
        }
    }
    Ok(out)
}

#[derive(Debug, Clone, Serialize)]
pub struct Folder {
    pub id: String,
    /// "My Drive/ZLink/trips" when resolved by name; "folder <id>" when picked by id
    pub label: String,
}

#[derive(Debug, Clone, Serialize)]
pub struct Listing {
    pub account: Option<String>,
    pub folders: Vec<Folder>,
    pub files: Vec<DriveFile>,
}

/// My Drive/ZLink/trips, all matches (Drive allows two folders with the same name).
pub fn resolve_trips(s: &mut Session, client: &ClientConfig) -> Result<Vec<Folder>, String> {
    let mut out = Vec::new();
    for z in list_all(s, client, &q_folder("ZLink", "root"))? {
        for t in list_all(s, client, &q_folder("trips", &z.id))? {
            out.push(Folder { id: t.id, label: "My Drive/ZLink/trips".into() });
        }
    }
    Ok(out)
}

pub fn list(s: &mut Session, client: &ClientConfig, folder_id: Option<&str>) -> Result<Listing, String> {
    let folders = match folder_id.map(str::trim).filter(|f| !f.is_empty()) {
        Some(id) => vec![Folder { id: id.to_string(), label: format!("folder {id}") }],
        None => resolve_trips(s, client)?,
    };
    let mut files = Vec::new();
    for f in &folders {
        files.extend(list_all(s, client, &q_children(&f.id))?.into_iter().filter(|x| x.mime_type != FOLDER));
    }
    Ok(Listing { account: s.email.clone(), folders, files })
}

pub fn download(s: &mut Session, client: &ClientConfig, id: &str) -> Result<String, String> {
    if !id.chars().all(|c| c.is_ascii_alphanumeric() || c == '-' || c == '_') {
        return Err("bad Drive file id".into());
    }
    read_text(get(s, client, &format!("/files/{id}"), &[("alt", "media")])?)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn pkce_matches_rfc7636_example() {
        // RFC 7636 appendix B
        assert_eq!(pkce_challenge("dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk"), "E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM");
        assert_eq!(random_token().unwrap().len(), 43);
    }

    #[test]
    fn redirect_parsing() {
        assert_eq!(parse_redirect("GET /?state=abc&code=4%2F0Ax HTTP/1.1", "abc").unwrap(), "4/0Ax");
        assert!(parse_redirect("GET /?state=zzz&code=x HTTP/1.1", "abc").unwrap_err().contains("state"));
        assert!(parse_redirect("GET /?error=access_denied&state=abc HTTP/1.1", "abc").unwrap_err().contains("test user"));
    }

    #[test]
    fn queries_exclude_trash_and_escape() {
        assert_eq!(q_children("1YyA"), "'1YyA' in parents and trashed = false");
        assert!(q_folder("Jay's", "root").contains("name = 'Jay\\'s'"));
        assert!(q_folder("trips", "abc").contains("trashed = false"));
        let u = auth_url("x.apps.googleusercontent.com", "http://127.0.0.1:5000", SCOPE_FILE, "s", "c");
        assert!(u.contains("code_challenge_method=S256") && u.contains("access_type=offline") && u.contains("drive.file"));
    }

    #[test]
    fn drive_file_sizes_are_strings() {
        let f: DriveFile = serde_json::from_str(r#"{"id":"a","name":"x.zlink-trip","mimeType":"application/json","size":"3312654","modifiedTime":"2026-12-14T00:20:37.269Z"}"#).unwrap();
        assert_eq!(f.size, 3312654);
        assert!(valid_client_id("123-abc.apps.googleusercontent.com"));
        assert!(!valid_client_id("evil.com"));
        assert!(explain(400, r#"{"error":"invalid_grant"}"#).contains("again"));
    }
}
