//! Yandex Music HTTP integration. Protocol reference: MarshalX/yandex-music-api.
use base64::{engine::general_purpose::STANDARD, Engine};
use hmac::{Hmac, Mac};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use sha2::Sha256;
use std::{fs, io::{self, Write}, net::TcpStream, path::Path, sync::{Mutex, OnceLock}, time::{Duration, Instant, SystemTime, UNIX_EPOCH}};

const API: &str = "https://api.music.yandex.net";
const DESKTOP_KEY: &str = "kzqU4XhfCaY6B6JTHODeq5";
const DESKTOP_CLIENT: &str = "YandexMusicDesktopAppWindows/5.95.0";
// Defaults used by the referenced library for Yandex Music device authorization.
const OAUTH_CLIENT_ID: &str = "23cabbbdc6cd418abb4b39c32c41195d";
const OAUTH_CLIENT_SECRET: &str = "53bc75238f0c4d08a118e51fe9203300";

struct DeviceFlow {
    device_code: String,
    pending_token: Option<String>,
    verification_url: String,
    deadline: Instant,
    next_poll: Instant,
    interval: Duration,
}

static DEVICE_FLOW: Mutex<Option<DeviceFlow>> = Mutex::new(None);

struct LibraryCache {
    token: String,
    uid: String,
    ids: Vec<String>,
    expires: Instant,
}

static LIBRARY_CACHE: Mutex<Option<LibraryCache>> = Mutex::new(None);
static API_AGENT: OnceLock<ureq::Agent> = OnceLock::new();

fn api_agent() -> &'static ureq::Agent {
    API_AGENT.get_or_init(|| ureq::Agent::config_builder()
        .timeout_global(Some(Duration::from_secs(30)))
        .build().new_agent())
}

fn http_error(status: u16) -> &'static str {
    match status {
        401 => "auth_required",
        403 => "access_denied",
        429 => "rate_limited",
        451 => "legal_restriction",
        500..=599 => "service_unavailable",
        _ => "api_error",
    }
}

fn request_error(error: ureq::Error) -> &'static str {
    match error {
        ureq::Error::StatusCode(status) => http_error(status),
        _ => "network",
    }
}

fn verification_url_allowed(value: &str) -> bool {
    let Ok(url) = url::Url::parse(value) else { return false; };
    let host = url.host_str().unwrap_or("");
    url.scheme() == "https" && url.username().is_empty() && url.password().is_none()
        && url.port().is_none()
        && (host == "ya.ru" || host == "yandex.ru" || host.ends_with(".yandex.ru")
            || host == "yandex.com" || host.ends_with(".yandex.com"))
}

fn oauth_form(url: &str, fields: &[(&str, &str)]) -> Result<Value, &'static str> {
    let agent = ureq::Agent::config_builder()
        .http_status_as_error(false)
        .timeout_global(Some(Duration::from_secs(20)))
        .build().new_agent();
    let response = agent.post(url).send_form(fields.iter().copied()).map_err(|_| "network")?;
    let text = response.into_body().read_to_string().map_err(|_| "network")?;
    serde_json::from_str(&text).map_err(|_| "invalid_response")
}

fn device_api(dir: &Path, path: &str) -> Value {
    if path == "/api/yandex/device/start" {
        *DEVICE_FLOW.lock().unwrap() = None;
        let stamp = SystemTime::now().duration_since(UNIX_EPOCH).unwrap_or_default().as_nanos();
        let device_id = format!("{:010x}", (stamp ^ std::process::id() as u128) & 0xffffffffff);
        let data = match oauth_form("https://oauth.yandex.ru/device/code", &[
            ("client_id", OAUTH_CLIENT_ID), ("device_id", &device_id), ("device_name", "MP (MEX PLAYER)"),
        ]) { Ok(v) => v, Err(e) => return error(e) };
        let code = data["device_code"].as_str().unwrap_or("");
        let user_code = data["user_code"].as_str().unwrap_or("");
        let verification_url = data["verification_url"].as_str().unwrap_or("");
        let expires = data["expires_in"].as_u64().unwrap_or(0).min(3600);
        let interval = data["interval"].as_u64().unwrap_or(5).clamp(1, 60);
        if code.is_empty() || user_code.is_empty() || expires == 0 || !verification_url_allowed(verification_url) {
            return error("oauth_error");
        }
        let now = Instant::now();
        *DEVICE_FLOW.lock().unwrap() = Some(DeviceFlow {
            device_code: code.to_owned(), pending_token: None, verification_url: verification_url.to_owned(),
            deadline: now + Duration::from_secs(expires), next_poll: now + Duration::from_secs(interval),
            interval: Duration::from_secs(interval),
        });
        return json!({"ok":true,"userCode":user_code,"verificationUrl":verification_url,"interval":interval,"expiresIn":expires});
    }
    let mut state = DEVICE_FLOW.lock().unwrap();
    if path == "/api/yandex/device/cancel" {
        *state = None;
        return json!({"ok":true});
    }
    let Some(flow) = state.as_mut() else { return error("expired_token"); };
    if Instant::now() >= flow.deadline {
        *state = None;
        return error("expired_token");
    }
    if path == "/api/yandex/device/open" {
        let result = super::hidden_command("explorer.exe").arg(&flow.verification_url).spawn();
        return if result.is_ok() { json!({"ok":true}) } else { error("open_failed") };
    }
    if path != "/api/yandex/device/poll" { return error("unknown_endpoint"); }
    if Instant::now() < flow.next_poll { return json!({"ok":true,"pending":true}); }
    flow.next_poll = Instant::now() + flow.interval;
    if flow.pending_token.is_none() {
    let data = match oauth_form("https://oauth.yandex.ru/token", &[
        ("grant_type", "device_code"), ("code", &flow.device_code),
        ("client_id", OAUTH_CLIENT_ID), ("client_secret", OAUTH_CLIENT_SECRET),
    ]) { Ok(v) => v, Err(e) => return error(e) };
    if data["error"].as_str() == Some("authorization_pending") {
        return json!({"ok":true,"pending":true});
    }
    if data["error"].as_str() == Some("slow_down") {
        flow.interval += Duration::from_secs(5);
        flow.next_poll = Instant::now() + flow.interval;
        return json!({"ok":true,"pending":true,"interval":flow.interval.as_secs()});
    }
    let token = data["access_token"].as_str().unwrap_or("");
    if token.is_empty() {
        let kind = match data["error"].as_str() {
            Some("expired_token") => "expired_token",
            Some("access_denied") => "access_denied",
            _ => "oauth_error",
        };
        *state = None;
        return error(kind);
    }
    flow.pending_token = Some(token.to_owned());
    }
    let body = json!({"token":flow.pending_token.as_deref().unwrap_or("")}).to_string();
    let result = api(dir, "POST", "/api/yandex/connect", "", &body);
    if result["ok"] == true { *state = None; }
    result
}

#[derive(Default, Serialize, Deserialize)]
struct Session {
    token: String,
    uid: String,
    name: String,
}

fn session_path(dir: &Path) -> std::path::PathBuf { dir.join("yandex_session.json") }

fn load(dir: &Path) -> Session {
    fs::read_to_string(session_path(dir)).ok()
        .and_then(|s| serde_json::from_str(&s).ok()).unwrap_or_default()
}

fn error(kind: &str) -> Value { json!({"ok":false,"error":kind}) }

pub fn allowed_request(request: &str) -> bool {
    let headers = request.split("\r\n\r\n").next().unwrap_or("");
    for line in headers.lines().skip(1) {
        let Some((key, value)) = line.split_once(':') else { continue };
        let value = value.trim();
        if key.eq_ignore_ascii_case("host") &&
            !matches!(value, "127.0.0.1:37456" | "localhost:37456" | "[::1]:37456") { return false; }
        if key.eq_ignore_ascii_case("origin") &&
            !matches!(value, "http://127.0.0.1:37456" | "http://localhost:37456" | "http://[::1]:37456") { return false; }
        if key.eq_ignore_ascii_case("sec-fetch-site") && value == "cross-site" { return false; }
    }
    true
}

fn get(path: &str, token: &str, desktop: bool) -> Result<Value, &'static str> {
    let url = format!("{API}{path}");
    let mut req = api_agent().get(&url).header("User-Agent", "Yandex-Music-API")
        .header("X-Yandex-Music-Client", if desktop { DESKTOP_CLIENT } else { "YandexMusicAndroid/24023621" });
    if !token.is_empty() { req = req.header("Authorization", &format!("OAuth {token}")); }
    let response = req.call().map_err(request_error)?;
    let text = response.into_body().read_to_string().map_err(|_| "invalid_response")?;
    let data: Value = serde_json::from_str(&text).map_err(|_| "invalid_response")?;
    if data["error"].is_object() { return Err("api_error"); }
    data.get("result").cloned().ok_or("invalid_response")
}

fn id_string(v: &Value) -> String {
    v.as_str().map(str::to_owned).or_else(|| v.as_u64().map(|n| n.to_string())).unwrap_or_default()
}

fn valid_id(id: &str) -> bool { !id.is_empty() && id.len() <= 20 && id.bytes().all(|b| b.is_ascii_digit()) }

fn compact(t: &Value) -> Option<Value> {
    let id = id_string(&t["id"]);
    if !valid_id(&id) || t["title"].as_str().unwrap_or("").is_empty() { return None; }
    let artists = t["artists"].as_array().map(|a| a.iter().filter_map(|v| v["name"].as_str()).collect::<Vec<_>>().join(", ")).unwrap_or_default();
    let album = t["albums"].as_array().and_then(|a| a.first()).unwrap_or(&Value::Null);
    let album_id = id_string(&album["id"]);
    let album_id = if valid_id(&album_id) { album_id } else { String::new() };
    let cover = t["coverUri"].as_str().filter(|s| !s.is_empty())
        .or_else(|| album["coverUri"].as_str()).unwrap_or("");
    let cover = cover_url(cover);
    let title = t["title"].as_str().unwrap_or("");
    let version = t["version"].as_str().filter(|v| !v.is_empty() && !title.contains(*v));
    let title = version.map(|v| format!("{title} ({v})")).unwrap_or_else(|| title.to_owned());
    Some(json!({
        "id":format!("ym-{id}"), "yandexId":id, "yandexAlbumId":album_id, "source":"yandex",
        "title":title, "artist":artists, "album":album["title"],
        "cover":cover, "duration":t["durationMs"].as_u64().unwrap_or(0) as f64 / 1000.0,
        "src":format!("/api/yandex/stream?id={id}&album={album_id}")
    }))
}

fn query(pairs: &[(&str, &str)]) -> String {
    url::form_urlencoded::Serializer::new(String::new()).extend_pairs(pairs.iter().copied()).finish()
}

fn tracks_from(items: Option<&Vec<Value>>) -> Vec<Value> {
    items.into_iter().flatten().filter_map(compact).collect()
}

fn cover_url(raw: &str) -> String {
    let raw = raw.trim().trim_start_matches("https://").trim_start_matches("http://").trim_start_matches("//");
    if raw.is_empty() || raw.contains(char::is_whitespace) { return String::new(); }
    let url = format!("https://{}", raw.replace("%%", "400x400"));
    if url::Url::parse(&url).ok().and_then(|u| u.host_str().map(str::to_owned)).is_none() {
        return String::new();
    }
    url
}

fn collection_item(v: &Value, kind: &str) -> Option<Value> {
    let id = id_string(if kind == "album" { &v["id"] } else { &v["kind"] });
    let owner = {
        let nested = id_string(&v["owner"]["uid"]);
        if valid_id(&nested) { nested } else { id_string(&v["uid"]) }
    };
    let uuid = v["playlistUuid"].as_str().unwrap_or("");
    let uuid = if !uuid.is_empty() && uuid.len() <= 80 && uuid.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'-') { uuid } else { "" };
    if kind == "album" && !valid_id(&id) || kind == "playlist" && !(valid_id(&id) && valid_id(&owner) || !uuid.is_empty()) { return None; }
    let artist = v["artists"].as_array().map(|a| a.iter().filter_map(|x| x["name"].as_str()).collect::<Vec<_>>().join(", "))
        .filter(|s| !s.is_empty()).unwrap_or_else(|| v["owner"]["name"].as_str().unwrap_or("").to_owned());
    let cover = [v["coverUri"].as_str(), v["ogImage"].as_str(),
        v["cover"]["uri"].as_str(), v["cover"]["itemsUri"][0].as_str()]
        .into_iter().flatten().find(|s| !s.trim().is_empty()).unwrap_or("");
    let title = v["title"].as_str().filter(|s| !s.is_empty()).unwrap_or(if kind == "album" { "Альбом" } else { "Плейлист" });
    Some(json!({"type":kind,"id":id,"owner":owner,"uuid":uuid,"title":title,"artist":artist,
        "cover":cover_url(cover),"year":v["year"],"count":v["trackCount"].as_u64().unwrap_or(0)}))
}

fn collections(dir: &Path) -> Value {
    let session = load(dir);
    if session.token.is_empty() || !valid_id(&session.uid) { return error("auth_required"); }
    let paths = [
        (format!("/users/{}/playlists/list", session.uid), "playlist", false),
        (format!("/users/{}/likes/playlists", session.uid), "playlist", true),
        (format!("/users/{}/likes/albums?rich=true", session.uid), "album", true),
    ];
    let mut items = Vec::new();
    let mut seen = std::collections::HashSet::new();
    let mut failures = Vec::new();
    let mut successes = 0;
    for (path, kind, liked) in paths {
        match get(&path, &session.token, false) {
            Ok(data) => {
                let Some(rows) = data.as_array() else { failures.push("invalid_response"); continue; };
                successes += 1;
                for row in rows {
                    let value = if liked { &row[kind] } else { row };
                    if let Some(item) = collection_item(value, kind) {
                        let key = format!("{kind}:{}:{}:{}", item["owner"], item["id"], item["uuid"]);
                        // Owner and kind identify the same playlist even if only one response includes a UUID.
                        let key = if kind == "playlist" && item["owner"].as_str().is_some_and(valid_id) && item["id"].as_str().is_some_and(valid_id) {
                            format!("{kind}:{}:{}", item["owner"], item["id"])
                        } else { key };
                        if seen.insert(key) { items.push(item); }
                    }
                }
            }
            Err(e) => failures.push(e),
        }
    }
    if successes == 0 { return error(failures.first().copied().unwrap_or("api_error")); }
    json!({"ok":true,"collections":items,"partial":!failures.is_empty()})
}

fn collection_tracks(session: &Session, params: &std::collections::HashMap<String, String>) -> Value {
    if session.token.is_empty() || !valid_id(&session.uid) { return error("auth_required"); }
    let get_param = |key: &str| params.get(key).map(String::as_str).unwrap_or("");
    let id = get_param("id");
    let owner = get_param("owner");
    let uuid = get_param("uuid");
    let path = match get_param("type") {
        "album" if valid_id(id) => format!("/albums/{id}/with-tracks"),
        "playlist" if valid_id(id) && valid_id(owner) => format!("/users/{owner}/playlists/{id}"),
        "playlist" if !uuid.is_empty() && uuid.len() <= 80 && uuid.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'-') => format!("/playlist/{uuid}"),
        _ => return error("invalid_id"),
    };
    let data = match get(&path, &session.token, false) { Ok(v) => v, Err(e) => return error(e) };
    let rows: Vec<&Value> = if get_param("type") == "album" {
        data["volumes"].as_array().into_iter().flatten().filter_map(Value::as_array).flatten().collect()
    } else {
        data["tracks"].as_array().into_iter().flatten().collect()
    };
    let mut missing = Vec::new();
    for row in &rows {
        let track = if row["track"].is_object() { &row["track"] } else { row };
        if compact(track).is_none() {
            let id = id_string(&row["id"]);
            let album = id_string(&row["albumId"]);
            if valid_id(&id) { missing.push(if valid_id(&album) { format!("{id}:{album}") } else { id }); }
        }
    }
    let mut resolved = std::collections::HashMap::new();
    for batch in missing.chunks(40) {
        let fields = batch.iter().map(|id| ("track-ids", id.as_str()));
        let response = match api_agent().post(&format!("{API}/tracks"))
            .header("Authorization", &format!("OAuth {}", session.token))
            .header("X-Yandex-Music-Client", "YandexMusicAndroid/24023621").send_form(fields) {
            Ok(r) => r, Err(e) => return error(request_error(e)),
        };
        let Ok(text) = response.into_body().read_to_string() else { return error("invalid_response"); };
        let Ok(data): Result<Value, _> = serde_json::from_str(&text) else { return error("invalid_response"); };
        for track in data["result"].as_array().into_iter().flatten() {
            if let Some(t) = compact(track) { resolved.insert(id_string(&track["id"]), t); }
        }
    }
    let tracks: Vec<Value> = rows.into_iter().filter_map(|row| {
        let track = if row["track"].is_object() { &row["track"] } else { row };
        compact(track).or_else(|| resolved.get(&id_string(&row["id"])).cloned())
    }).collect();
    json!({"ok":true,"tracks":tracks})
}

fn sign(timestamp: &str, id: &str, quality: &str) -> String {
    let mut mac = Hmac::<Sha256>::new_from_slice(DESKTOP_KEY.as_bytes()).expect("HMAC key");
    mac.update(format!("{timestamp}{id}{quality}mp3raw").as_bytes());
    STANDARD.encode(mac.finalize().into_bytes()).trim_end_matches('=').to_owned()
}

fn stream_quality(value: &str) -> &str {
    match value {
        "lq" | "nq" | "hq" => value,
        _ => "hq",
    }
}

/// Handles JSON endpoints only. Never returns the OAuth token to the UI.
pub fn api(dir: &Path, method: &str, path: &str, raw_query: &str, body: &str) -> Value {
    let session = load(dir);
    let params: std::collections::HashMap<String, String> = url::form_urlencoded::parse(raw_query.as_bytes()).into_owned().collect();
    match (method, path) {
        ("POST", p) if p.starts_with("/api/yandex/device/") => device_api(dir, p),
        ("GET", "/api/yandex/session") => json!({"ok":true,"connected":!session.token.is_empty(),"name":session.name}),
        ("POST", "/api/yandex/connect") => {
            let value: Value = serde_json::from_str(body).unwrap_or(Value::Null);
            let token = value["token"].as_str().unwrap_or("").trim().trim_start_matches("OAuth ").trim();
            if token.is_empty() || token.len() > 4096 || token.chars().any(|c| c.is_whitespace() || c.is_control()) {
                return error("invalid_token");
            }
            let status = match get("/account/status", token, false) { Ok(v) => v, Err(e) => return error(e) };
            let account = &status["account"];
            let uid = id_string(&account["uid"]);
            if !valid_id(&uid) { return error("auth_required"); }
            let name = account["displayName"].as_str().or_else(|| account["fullName"].as_str()).or_else(|| account["login"].as_str()).unwrap_or("Яндекс Музыка").to_owned();
            let new_session = Session { token: token.to_owned(), uid, name: name.clone() };
            let Ok(data) = serde_json::to_string(&new_session) else { return error("storage"); };
            if fs::write(session_path(dir), data).is_err() { return error("storage"); }
            json!({"ok":true,"connected":true,"name":name})
        }
        ("POST", "/api/yandex/disconnect") => {
            if let Err(e) = fs::remove_file(session_path(dir)) {
                if e.kind() != io::ErrorKind::NotFound { return error("storage"); }
            }
            *LIBRARY_CACHE.lock().unwrap() = None;
            json!({"ok":true})
        }
        ("GET", "/api/yandex/search") => {
            let q = params.get("q").map(String::as_str).unwrap_or("").trim();
            if q.len() < 2 { return json!({"ok":true,"tracks":[]}); }
            let path = format!("/search?{}", query(&[("text", q), ("type", "track"), ("page", "0")]));
            match get(&path, &session.token, false) {
                Ok(v) => json!({"ok":true,"tracks":tracks_from(v["tracks"]["results"].as_array())}),
                Err(e) => error(e),
            }
        }
        ("GET", "/api/yandex/collections") => collections(dir),
        ("GET", "/api/yandex/collection") => collection_tracks(&session, &params),
        ("GET", "/api/yandex/library") => {
            if !valid_id(&session.uid) || session.token.is_empty() { return error("auth_required"); }
            let offset = match params.get("offset") {
                Some(s) => match s.parse::<usize>() { Ok(n) => n, Err(_) => return error("invalid_offset") },
                None => 0,
            };
            let cached = LIBRARY_CACHE.lock().unwrap().as_ref()
                .filter(|_| offset != 0)
                .filter(|c| c.token == session.token && c.uid == session.uid && Instant::now() < c.expires)
                .map(|c| c.ids.clone());
            let ids = if let Some(ids) = cached { ids } else {
                let likes = match get(&format!("/users/{}/likes/tracks?if-modified-since-revision=0", session.uid), &session.token, false) {
                    Ok(v) => v, Err(e) => {
                        if e == "auth_required" && load(dir).token == session.token {
                            let _ = fs::remove_file(session_path(dir));
                        }
                        return error(e);
                    }
                };
                let Some(refs) = likes["library"]["tracks"].as_array() else { return error("invalid_response"); };
                let ids: Vec<String> = refs.iter().filter_map(|t| {
                    let id = id_string(&t["id"]);
                    let album = id_string(&t["albumId"]);
                    if !valid_id(&id) { None }
                    else if valid_id(&album) { Some(format!("{id}:{album}")) }
                    else { Some(id) }
                }).collect();
                *LIBRARY_CACHE.lock().unwrap() = Some(LibraryCache {
                    token: session.token.clone(), uid: session.uid.clone(), ids: ids.clone(),
                    expires: Instant::now() + Duration::from_secs(60),
                });
                ids
            };
            if offset > ids.len() { return error("invalid_offset"); }
            let end = offset.saturating_add(40).min(ids.len());
            let mut tracks = Vec::new();
            if end > offset {
                let fields = std::iter::once(("with-positions", "True"))
                    .chain(ids[offset..end].iter().map(|id| ("track-ids", id.as_str())));
                let response = match api_agent().post(&format!("{API}/tracks"))
                    .header("Authorization", &format!("OAuth {}", session.token))
                    .header("User-Agent", "Yandex-Music-API")
                    .header("X-Yandex-Music-Client", "YandexMusicAndroid/24023621")
                    .send_form(fields) {
                        Ok(r) => r, Err(e) => {
                            let kind = request_error(e);
                            if kind == "auth_required" && load(dir).token == session.token {
                                let _ = fs::remove_file(session_path(dir));
                                *LIBRARY_CACHE.lock().unwrap() = None;
                            }
                            return error(kind);
                        }
                    };
                let Ok(text) = response.into_body().read_to_string() else { return error("invalid_response"); };
                let Ok(data): Result<Value, _> = serde_json::from_str(&text) else { return error("invalid_response"); };
                if !data["result"].is_array() { return error("invalid_response"); }
                tracks.extend(tracks_from(data["result"].as_array()));
            }
            let next = if end < ids.len() { end as i64 } else { -1 };
            let liked_ids: Vec<&str> = if offset == 0 {
                ids.iter().map(|id| id.split(':').next().unwrap_or(id)).collect()
            } else { Vec::new() };
            json!({"ok":true,"tracks":tracks,"total":ids.len(),"nextOffset":next,"likedIds":liked_ids})
        }
        ("POST", "/api/yandex/like") => {
            if session.token.is_empty() || !valid_id(&session.uid) { return error("auth_required"); }
            let v: Value = serde_json::from_str(body).unwrap_or(Value::Null);
            let id = v["id"].as_str().unwrap_or("");
            if !valid_id(id) { return error("invalid_id"); }
            let album = v["albumId"].as_str().unwrap_or("");
            let track_id = if valid_id(album) { format!("{id}:{album}") } else { id.to_owned() };
            let action = if v["liked"].as_bool().unwrap_or(true) { "add-multiple" } else { "remove" };
            let url = format!("{API}/users/{}/likes/tracks/{action}", session.uid);
            match api_agent().post(&url).header("Authorization", &format!("OAuth {}", session.token))
                .header("X-Yandex-Music-Client", "YandexMusicAndroid/24023621")
                .send_form([("track-ids", track_id.as_str())]) {
                Ok(_) => {
                    *LIBRARY_CACHE.lock().unwrap() = None;
                    json!({"ok":true})
                },
                Err(e) => error(request_error(e)),
            }
        }
        _ => error("unknown_endpoint"),
    }
}

fn audio_url(dir: &Path, id: &str, album: &str, quality: &str) -> Result<String, &'static str> {
    if !valid_id(id) { return Err("invalid_id"); }
    let session = load(dir);
    if session.token.is_empty() { return Err("auth_required"); }
    let track_id = if valid_id(album) { format!("{id}:{album}") } else { id.to_owned() };
    let ts = SystemTime::now().duration_since(UNIX_EPOCH).map_err(|_| "clock")?.as_secs().to_string();
    let quality = stream_quality(quality);
    let signature = sign(&ts, &track_id, quality);
    let path = format!("/get-file-info?{}", query(&[
        ("ts", &ts), ("trackId", &track_id), ("quality", quality), ("codecs", "mp3"),
        ("transports", "raw"), ("sign", &signature),
    ]));
    let info = get(&path, &session.token, true)?;
    let url = info["downloadInfo"]["url"].as_str().or_else(|| info["downloadInfo"]["urls"][0].as_str()).ok_or("unavailable")?;
    let parsed = url::Url::parse(url).map_err(|_| "unavailable")?;
    if parsed.scheme() != "https" || parsed.host_str().is_none() { return Err("unavailable"); }
    Ok(url.to_owned())
}

pub fn download_url(dir: &Path, id: &str, album: &str, quality: &str) -> Result<String, &'static str> {
    audio_url(dir, id, album, quality)
}

/// Streams only a URL obtained from the authenticated API. OAuth is never sent to the CDN.
pub fn stream(dir: &Path, raw_query: &str, range: Option<&str>, output: &mut TcpStream) {
    let params: std::collections::HashMap<String, String> = url::form_urlencoded::parse(raw_query.as_bytes()).into_owned().collect();
    let result = (|| {
        let url = audio_url(dir, params.get("id").map(String::as_str).unwrap_or(""),
            params.get("album").map(String::as_str).unwrap_or(""),
            params.get("quality").map(String::as_str).unwrap_or("hq"))?;
        let mut req = ureq::get(&url);
        if let Some(range) = range.filter(|s| s.starts_with("bytes=") && s.bytes().all(|b| b.is_ascii_digit() || b"=bytes-,".contains(&b))) {
            req = req.header("Range", range);
        }
        let response = req.call().map_err(|_| "stream_unavailable")?;
        let status = response.status().as_u16();
        let headers = response.headers();
        let mut head = format!("HTTP/1.1 {status} Stream\r\nAccess-Control-Allow-Origin: *\r\nCache-Control: no-store\r\nConnection: close\r\n");
        for key in ["content-type", "content-length", "content-range", "accept-ranges"] {
            if let Some(value) = headers.get(key).and_then(|v| v.to_str().ok()) {
                head.push_str(&format!("{key}: {value}\r\n"));
            }
        }
        head.push_str("\r\n");
        output.write_all(head.as_bytes()).map_err(|_| "write")?;
        let _ = io::copy(&mut response.into_body().into_reader(), output);
        Ok::<(), &'static str>(())
    })();
    if let Err(err) = result {
        if err != "write" {
            let _ = output.write_all(b"HTTP/1.1 503 Service Unavailable\r\nContent-Length: 0\r\nAccess-Control-Allow-Origin: *\r\nConnection: close\r\n\r\n");
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn normalizes_album_and_playlist_cards() {
        let album = collection_item(&json!({"id":123,"title":"Album","artists":[{"name":"Artist"}],
            "coverUri":"img.example/%%","year":2024}), "album").unwrap();
        assert_eq!(album["id"], "123");
        assert_eq!(album["cover"], "https://img.example/400x400");
        assert_eq!(album["artist"], "Artist");
        let playlist = collection_item(&json!({"kind":7,"owner":{"uid":42,"name":"Owner"},
            "title":"Mix","cover":{"uri":"img.example/%%"}}), "playlist").unwrap();
        assert_eq!(playlist["owner"], "42");
        assert_eq!(playlist["id"], "7");
        let owner_only = collection_item(&json!({"kind":8,"uid":42,"title":"Mix"}), "playlist").unwrap();
        assert_eq!(owner_only["owner"], "42");
        assert!(collection_item(&json!({"kind":7}), "playlist").is_none());
    }
    #[test]
    fn classifies_http_failures() {
        assert_eq!(http_error(401), "auth_required");
        assert_eq!(http_error(403), "access_denied");
        assert_eq!(http_error(429), "rate_limited");
        assert_eq!(http_error(451), "legal_restriction");
        assert_eq!(http_error(503), "service_unavailable");
        assert_eq!(http_error(400), "api_error");
    }
    #[test]
    fn normalize_track() {
        let t = json!({"id":123,"title":"Test","artists":[{"name":"A"},{"name":"B"}],"durationMs":123000,"albums":[{"title":"Album","coverUri":"example.test/%%"}]});
        let c = compact(&t).unwrap();
        assert_eq!(c["artist"], "A, B");
        assert_eq!(c["duration"], 123.0);
        assert_eq!(c["src"], "/api/yandex/stream?id=123&album=");
        assert_eq!(c["cover"], "https://example.test/400x400");
        let versioned = compact(&json!({"id":124,"title":"Test","version":"Live",
            "coverUri":"http://example.test/%%"})).unwrap();
        assert_eq!(versioned["title"], "Test (Live)");
        assert_eq!(versioned["cover"], "https://example.test/400x400");
        assert_eq!(compact(&json!({"id":125,"title":"Test (Live)","version":"Live"})).unwrap()["title"], "Test (Live)");
        assert!(compact(&json!({"id":"../x","title":"Test"})).is_none());
    }
    #[test]
    fn query_and_signature() {
        assert_eq!(query(&[("text", "a & b")]), "text=a+%26+b");
        assert_eq!(sign("123", "456", "hq").len(), 43);
        assert_ne!(sign("123", "456", "hq"), sign("123", "456", "lq"));
        assert_eq!(stream_quality("nq"), "nq");
        assert_eq!(stream_quality("unexpected"), "hq");
        assert!(!valid_id("1\r\n"));
    }
    #[test]
    fn rejects_external_origins() {
        assert!(allowed_request("GET / HTTP/1.1\r\nHost: 127.0.0.1:37456\r\n\r\n"));
        assert!(!allowed_request("POST / HTTP/1.1\r\nOrigin: https://example.org\r\n\r\n"));
    }
    #[test]
    fn validates_login_url() {
        assert!(verification_url_allowed("https://ya.ru/device"));
        assert!(verification_url_allowed("https://passport.yandex.ru/device"));
        assert!(!verification_url_allowed("https://yandex.ru.example.org/device"));
        assert!(!verification_url_allowed("https://yandex.ru@example.org/device"));
        assert!(!verification_url_allowed("http://ya.ru/device"));
    }
}
