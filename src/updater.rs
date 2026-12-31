//! GitHub release updates for the Windows desktop player.
use serde_json::{json, Value};
use sha2::{Digest, Sha256};
use std::{fs, io::{Read, Write}, path::{Path, PathBuf}, process::Command,
    sync::{Mutex, OnceLock}, time::{Duration, Instant, SystemTime, UNIX_EPOCH}};

const RELEASES: &str = "https://api.github.com/repos/mextrim/MP/releases?per_page=100";
const MAX_BYTES: u64 = 300 * 1024 * 1024;
static PREPARED: Mutex<Option<Prepared>> = Mutex::new(None);
static CHECKS: OnceLock<Mutex<std::collections::HashMap<String, (Instant, Value)>>> = OnceLock::new();

struct Prepared {
    path: PathBuf,
    digest: String,
    version: String,
}

fn version(tag: &str) -> Option<(u32, u32, u32)> {
    let tag = tag.trim_start_matches(['v', 'V']).strip_suffix("-windows")
        .unwrap_or(tag.trim_start_matches(['v', 'V']));
    let mut parts = tag.split('.');
    let v = (parts.next()?.parse().ok()?, parts.next()?.parse().ok()?, parts.next()?.parse().ok()?);
    if parts.next().is_some() { None } else { Some(v) }
}

fn valid_url(s: &str) -> bool {
    let Ok(u) = url::Url::parse(s) else { return false; };
    u.scheme() == "https" && u.host_str() == Some("github.com") && u.port().is_none()
        && u.username().is_empty() && u.password().is_none()
        && u.path().get(.."/mextrim/MP/releases/download/".len())
            .map(|p| p.eq_ignore_ascii_case("/mextrim/MP/releases/download/")) == Some(true)
        && u.path().len() > "/mextrim/MP/releases/download/".len()
        && u.query().is_none() && u.fragment().is_none()
}

fn select_release(releases: &Value, current: &str, asset_name: &str) -> Option<Value> {
    let current = version(current)?;
    releases.as_array()?.iter().filter(|r| r["draft"] != true && r["prerelease"] != true)
        .filter_map(|r| {
            let tag = r["tag_name"].as_str()?;
            let v = version(tag)?;
            if v <= current { return None; }
            let asset = r["assets"].as_array()?.iter().find(|a| a["name"] == asset_name)?;
            let url = asset["browser_download_url"].as_str()?;
            let digest = asset["digest"].as_str()?.strip_prefix("sha256:")?;
            if !valid_url(url) || digest.len() != 64 || !digest.bytes().all(|b| b.is_ascii_hexdigit()) { return None; }
            Some((v, json!({"ok":true,"platform":"windows","current_version":current_string(current),
                "latest_version":tag.trim_start_matches(['v','V']).trim_end_matches("-windows"),
                "has_update":true,"download_url":url,"digest":digest.to_ascii_lowercase(),
                "release_url":r["html_url"],"notes":r["body"]})))
        }).max_by_key(|(v, _)| *v).map(|(_, r)| r)
}

fn current_string(v: (u32, u32, u32)) -> String { format!("{}.{}.{}", v.0, v.1, v.2) }

fn missing_checksum(releases: &Value, current: &str, asset_name: &str) -> bool {
    let Some(current) = version(current) else { return false; };
    releases.as_array().into_iter().flatten().any(|r| {
        r["draft"] != true && r["prerelease"] != true
            && r["tag_name"].as_str().and_then(version).is_some_and(|v| v > current)
            && r["assets"].as_array().into_iter().flatten().any(|a| {
                a["name"] == asset_name && a["browser_download_url"].as_str().is_some_and(valid_url)
                    && !a["digest"].as_str().and_then(|d| d.strip_prefix("sha256:"))
                        .is_some_and(|d| d.len() == 64 && d.bytes().all(|b| b.is_ascii_hexdigit()))
            })
    })
}

pub fn check(current: &str) -> Value {
    check_for(current, "MP.exe")
}

pub fn check_for(current: &str, asset_name: &str) -> Value {
    let cache = CHECKS.get_or_init(Default::default);
    let key = format!("{current}:{asset_name}");
    if let Ok(entries) = cache.lock() {
        if let Some((at, value)) = entries.get(&key) {
            if at.elapsed() < Duration::from_secs(120) { return value.clone(); }
        }
    }
    let result = (|| {
        let response = ureq::Agent::config_builder().timeout_global(Some(Duration::from_secs(20)))
            .build().new_agent().get(RELEASES).header("User-Agent", "MexPlayer-Windows")
            .header("Accept", "application/vnd.github+json").call().ok()?;
        let body = response.into_body().read_to_string().ok()?;
        let releases: Value = serde_json::from_str(&body).ok()?;
        Some(select_release(&releases, current, asset_name).unwrap_or_else(|| {
            if missing_checksum(&releases, current, asset_name) {
                json!({"ok":false,"current_version":current,"error":"missing_checksum"})
            } else {
                json!({"ok":true,"platform":"windows","current_version":current,"latest_version":current,"has_update":false})
            }
        }))
    })();
    let result = result.unwrap_or_else(|| json!({"ok":false,"current_version":current,"error":"network"}));
    if result["ok"] == true {
        if let Ok(mut entries) = cache.lock() { entries.insert(key, (Instant::now(), result.clone())); }
    }
    result
}

fn unique() -> String {
    let now = SystemTime::now().duration_since(UNIX_EPOCH).unwrap_or_default().as_nanos();
    format!("{}-{now}", std::process::id())
}

pub fn clean_old_updates() {
    let Ok(exe) = std::env::current_exe() else { return; };
    let Some(dir) = exe.parent() else { return; };
    let Ok(entries) = fs::read_dir(dir) else { return; };
    for entry in entries.flatten() {
        let name = entry.file_name().to_string_lossy().into_owned();
        let suffix = name.strip_prefix(".mexplayer-update-helper-")
            .or_else(|| name.strip_prefix(".mexplayer-update-"))
            .and_then(|s| s.strip_suffix(".exe"));
        let Some(suffix) = suffix else { continue; };
        let parts: Vec<_> = suffix.split('-').collect();
        if parts.len() != 2 || parts.iter().any(|p| p.is_empty() || !p.bytes().all(|b| b.is_ascii_digit())) { continue; }
        let old = entry.metadata().and_then(|m| m.modified()).ok()
            .and_then(|t| t.elapsed().ok()).map(|age| age > Duration::from_secs(86400)).unwrap_or(false);
        if old { let _ = fs::remove_file(entry.path()); }
    }
}

fn hash_file(path: &Path) -> Result<String, &'static str> {
    let mut input = fs::File::open(path).map_err(|_| "storage")?;
    let mut hash = Sha256::new();
    let mut buf = [0u8; 16384];
    loop {
        let n = input.read(&mut buf).map_err(|_| "storage")?;
        if n == 0 { break; }
        hash.update(&buf[..n]);
    }
    Ok(format!("{:x}", hash.finalize()))
}

pub fn prepare(current: &str) -> Value {
    prepare_for(current, "MP.exe")
}

pub fn prepare_for(current: &str, asset_name: &str) -> Value {
    let mut state = match PREPARED.try_lock() {
        Ok(s) => s, Err(_) => return json!({"ok":false,"error":"busy"}),
    };
    let info = check_for(current, asset_name);
    if info["has_update"] != true { return json!({"ok":false,"error":"no_update"}); }
    let url = info["download_url"].as_str().unwrap_or("");
    let digest = info["digest"].as_str().unwrap_or("");
    let latest = info["latest_version"].as_str().unwrap_or("");
    if let Some(p) = state.as_ref() {
        if p.digest == digest && hash_file(&p.path).as_deref() == Ok(digest) {
            return json!({"ok":true,"version":p.version});
        }
    }
    let result = (|| -> Result<Prepared, &'static str> {
        let exe = std::env::current_exe().map_err(|_| "storage")?;
        let path = exe.parent().ok_or("storage")?.join(format!(".mexplayer-update-{}.exe", unique()));
        if !valid_url(url) { return Err("invalid_url"); }
        let result = (|| {
            let response = ureq::Agent::config_builder().timeout_global(Some(Duration::from_secs(180)))
                .build().new_agent().get(url).call().map_err(|_| "network")?;
            let mut input = response.into_body().into_reader().take(MAX_BYTES + 1);
            let mut out = fs::OpenOptions::new().write(true).create_new(true).open(&path).map_err(|_| "storage")?;
            let n = std::io::copy(&mut input, &mut out).map_err(|_| "network")?;
            out.flush().map_err(|_| "storage")?;
            drop(out);
            if n < 100_000 || n > MAX_BYTES || hash_file(&path)? != digest { return Err("checksum"); }
            let mut magic = [0u8; 2];
            fs::File::open(&path).and_then(|mut f| f.read_exact(&mut magic)).map_err(|_| "storage")?;
            if &magic != b"MZ" { return Err("invalid_binary"); }
            Ok(())
        })();
        if let Err(e) = result { let _ = fs::remove_file(&path); return Err(e); }
        Ok(Prepared { path, digest: digest.to_owned(), version: latest.to_owned() })
    })();
    match result {
        Ok(p) => {
            if let Some(old) = state.take() { let _ = fs::remove_file(old.path); }
            let version = p.version.clone();
            *state = Some(p);
            json!({"ok":true,"version":version})
        }
        Err(e) => json!({"ok":false,"error":e}),
    }
}

pub fn install() -> Result<(), &'static str> {
    let mut state = PREPARED.lock().map_err(|_| "busy")?;
    let p = state.as_ref().ok_or("not_ready")?;
    if hash_file(&p.path)? != p.digest { return Err("checksum"); }
    let exe = std::env::current_exe().map_err(|_| "storage")?;
    let helper = exe.parent().ok_or("storage")?.join(format!(".mexplayer-update-helper-{}.exe", unique()));
    fs::copy(&exe, &helper).map_err(|_| "storage")?;
    let spawn = Command::new(&helper).arg("--apply-update").arg(std::process::id().to_string())
        .arg(&exe).arg(&p.path).spawn();
    if spawn.is_err() { let _ = fs::remove_file(helper); return Err("spawn"); }
    *state = None;
    std::thread::spawn(|| { std::thread::sleep(Duration::from_millis(700)); std::process::exit(0); });
    Ok(())
}

#[cfg(windows)]
fn wait_for_parent(pid: u32) -> bool {
    #[link(name = "kernel32")]
    extern "system" {
        fn OpenProcess(access: u32, inherit: i32, pid: u32) -> *mut std::ffi::c_void;
        fn WaitForSingleObject(handle: *mut std::ffi::c_void, ms: u32) -> u32;
        fn CloseHandle(handle: *mut std::ffi::c_void) -> i32;
    }
    unsafe {
        let handle = OpenProcess(0x00100000, 0, pid);
        if handle.is_null() { return false; }
        let result = WaitForSingleObject(handle, 60_000) == 0;
        CloseHandle(handle);
        result
    }
}
#[cfg(not(windows))]
fn wait_for_parent(_: u32) -> bool { false }

/// Called before UI initialization in the copied helper executable.
pub fn handle_helper() -> bool {
    let args: Vec<_> = std::env::args_os().collect();
    if args.get(1).map(|s| s == "--apply-update") != Some(true) { return false; }
    if args.len() != 5 { return true; }
    let Some(pid) = args[2].to_str().and_then(|s| s.parse::<u32>().ok()) else { return true; };
    let target = PathBuf::from(&args[3]);
    let staged = PathBuf::from(&args[4]);
    let Ok(helper) = std::env::current_exe() else { return true; };
    let parent = helper.parent();
    let name = staged.file_name().and_then(|s| s.to_str()).unwrap_or("");
    if parent.is_none() || target.parent() != parent || staged.parent() != parent
        || !name.starts_with(".mexplayer-update-") || name.starts_with(".mexplayer-update-helper-")
        || !helper.file_name().and_then(|s| s.to_str()).unwrap_or("").starts_with(".mexplayer-update-helper-")
        || !wait_for_parent(pid) { return true; }
    let backup = target.with_file_name(format!(".mexplayer-backup-{}.exe", unique()));
    if fs::rename(&target, &backup).is_ok() {
        if fs::rename(&staged, &target).is_ok() {
            if Command::new(&target).spawn().is_ok() {
                let _ = fs::remove_file(&backup);
                return true;
            } else {
                let _ = fs::rename(&target, &staged);
                let _ = fs::rename(&backup, &target);
            }
        } else { let _ = fs::rename(&backup, &target); }
    }
    if target.is_file() { let _ = Command::new(&target).spawn(); }
    true
}

pub fn allowed_post(request: &str, port: u16) -> bool {
    let mut host = false;
    let mut origin = false;
    for line in request.split("\r\n\r\n").next().unwrap_or("").lines().skip(1) {
        let Some((key, value)) = line.split_once(':') else { continue; };
        let value = value.trim();
        if key.eq_ignore_ascii_case("host") {
            host = value == format!("127.0.0.1:{port}") || value == format!("localhost:{port}");
        } else if key.eq_ignore_ascii_case("origin") {
            origin = value == format!("http://127.0.0.1:{port}") || value == format!("http://localhost:{port}");
        } else if key.eq_ignore_ascii_case("sec-fetch-site") && value == "cross-site" { return false; }
    }
    host && origin
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    #[ignore = "requires access to GitHub"]
    fn live_github_release() {
        let info = check("0.0.0");
        assert_eq!(info["ok"], true, "{info}");
        assert_eq!(info["has_update"], true, "{info}");
        assert!(valid_url(info["download_url"].as_str().unwrap_or("")));
    }
    #[test]
    #[ignore = "downloads the public Windows release from GitHub"]
    fn live_prepare_verifies_download() {
        let result = prepare("0.0.0");
        let prepared = PREPARED.lock().unwrap().take();
        if let Some(p) = prepared { let _ = fs::remove_file(p.path); }
        assert_eq!(result["ok"], true, "{result}");
    }
    #[test] fn versions_and_urls() {
        assert!(version("v2.0.3-windows") > version("2.0.2"));
        assert!(version("v3.0.10-preview").is_none());
        assert!(!valid_url("https://github.com.evil.test/Mextrim/MP/releases/download/x"));
        assert!(valid_url("https://github.com/Mextrim/MP/releases/download/v2.0.3/MP.exe"));
        assert!(valid_url("https://github.com/mextrim/MP/releases/download/v2.0.3/MP.exe"));
        assert!(!valid_url("https://github.com/mextrim/MP-other/releases/download/v2.0.3/MP.exe"));
    }
    #[test] fn origin_required() {
        assert!(allowed_post("POST / HTTP/1.1\r\nHost: 127.0.0.1:37456\r\nOrigin: http://127.0.0.1:37456\r\n\r\n", 37456));
        assert!(!allowed_post("POST / HTTP/1.1\r\nHost: 127.0.0.1:37456\r\nOrigin: https://evil.test\r\n\r\n", 37456));
    }
    #[test] fn selects_only_windows_assets() {
        let releases = json!([
            {"tag_name":"v3.0.10","assets":[{"name":"MexPlayer-Android.apk"}]},
            {"tag_name":"v2.0.3","assets":[{"name":"MP.exe","digest":format!("sha256:{}", "a".repeat(64)),
             "browser_download_url":"https://github.com/Mextrim/MP/releases/download/v2.0.3/MP.exe"}]}
        ]);
        assert_eq!(select_release(&releases, "2.0.2", "MP.exe").unwrap()["latest_version"], "2.0.3");
    }
    #[test] fn missing_checksum_is_reported() {
        let releases = json!([{"tag_name":"v2.0.3-windows","assets":[{
            "name":"MP.exe","browser_download_url":"https://github.com/Mextrim/MP/releases/download/v2.0.3-windows/MP.exe"
        }]}]);
        assert!(select_release(&releases, "2.0.2", "MP.exe").is_none());
        assert!(missing_checksum(&releases, "2.0.2", "MP.exe"));
        assert!(!missing_checksum(&releases, "2.0.3", "MP.exe"));
    }
}
