use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::{
    fs,
    path::{Path, PathBuf},
    time::Duration,
};

#[derive(Clone, Debug, Default, Serialize, Deserialize)]
pub struct Track {
    pub id: String,
    pub title: String,
    pub artist: String,
    pub album: String,
    pub uri: String,
    pub source: String,
    pub duration: f64,
    #[serde(default)]
    pub cover: String,
    #[serde(default)]
    pub owner: String,
    #[serde(default)]
    pub remote_id: String,
    #[serde(default)]
    pub album_id: String,
    #[serde(default)]
    pub live: bool,
}

fn string(v: &Value) -> String {
    v.as_str()
        .map(str::to_owned)
        .or_else(|| v.as_i64().map(|n| n.to_string()))
        .unwrap_or_default()
}
pub fn vk_call(token: &str, method: &str, params: &[(&str, &str)]) -> Result<Value, String> {
    if token.is_empty() {
        return Err("Подключите VK".into());
    }
    let mut pairs = vec![("v", "5.131"), ("access_token", token)];
    pairs.extend_from_slice(params);
    let query = url::form_urlencoded::Serializer::new(String::new())
        .extend_pairs(pairs)
        .finish();
    let failure = "Нет связи с VK".to_owned();
    for host in ["https://api.vk.com", "https://api.vk.ru"] {
        let url = format!("{host}/method/{method}?{query}");
        let result = ureq::get(&url)
            .header("User-Agent", "Marusia/1.76.1 (Android 14; ru)")
            .config()
            .timeout_global(Some(Duration::from_secs(25)))
            .build()
            .call();
        let Ok(response) = result else {
            continue;
        };
        let Ok(body) = response.into_body().read_to_string() else {
            continue;
        };
        let Ok(data): Result<Value, _> = serde_json::from_str(&body) else {
            continue;
        };
        if let Some(err) = data.get("error") {
            return Err(err["error_msg"].as_str().unwrap_or("Ошибка VK").to_owned());
        }
        return data
            .get("response")
            .cloned()
            .ok_or_else(|| "Некорректный ответ VK".into());
    }
    Err(failure)
}
pub fn vk_tracks(data: &Value) -> Vec<Track> {
    let items = data.as_array().or_else(|| data["items"].as_array());
    items
        .into_iter()
        .flatten()
        .filter_map(|v| {
            let uri = v["url"].as_str()?.to_owned();
            if uri.is_empty() {
                return None;
            }
            let id = string(&v["id"]);
            let owner = string(&v["owner_id"]);
            Some(Track {
                id: format!("vk-{owner}-{id}"),
                title: string(&v["title"]),
                artist: string(&v["artist"]),
                album: v["album"]["title"].as_str().unwrap_or("VK Музыка").into(),
                cover: v["album"]["thumb"]["photo_300"]
                    .as_str()
                    .or_else(|| v["album"]["thumb"]["photo_68"].as_str())
                    .unwrap_or("")
                    .into(),
                duration: v["duration"].as_f64().unwrap_or(0.0),
                uri,
                source: "vk".into(),
                owner,
                remote_id: id,
                ..Default::default()
            })
        })
        .collect()
}
pub fn vk_library(token: &str) -> Result<Vec<Track>, String> {
    let mut tracks = Vec::new();
    for offset in (0..100_000).step_by(1000) {
        let data = vk_call(
            token,
            "audio.get",
            &[("count", "1000"), ("offset", &offset.to_string())],
        )?;
        let page = vk_tracks(&data);
        let count = data["count"].as_u64().unwrap_or(0) as usize;
        let n = page.len();
        tracks.extend(page);
        if n < 1000 || offset + 1000 >= count {
            break;
        }
    }
    Ok(tracks)
}
pub fn vk_search(token: &str, query: &str) -> Result<Vec<Track>, String> {
    Ok(vk_tracks(&vk_call(
        token,
        "audio.search",
        &[("q", query), ("count", "100"), ("auto_complete", "1")],
    )?))
}
pub fn vk_chart(token: &str) -> Result<Vec<Track>, String> {
    Ok(vk_tracks(&vk_call(
        token,
        "audio.getPopular",
        &[("count", "100"), ("only_eng", "0")],
    )?))
}
#[derive(Clone, Debug)]
pub struct Playlist {
    pub id: String,
    pub owner: String,
    pub key: String,
    pub title: String,
    pub count: u64,
}
pub fn vk_playlists(token: &str) -> Result<Vec<Playlist>, String> {
    let data = vk_call(
        token,
        "audio.getPlaylists",
        &[("count", "100"), ("extended", "1")],
    )?;
    Ok(data["items"]
        .as_array()
        .into_iter()
        .flatten()
        .filter_map(|v| {
            let id = string(&v["id"]);
            if id.is_empty() {
                return None;
            }
            Some(Playlist {
                id,
                owner: string(&v["owner_id"]),
                key: string(&v["access_key"]),
                title: v["title"].as_str().unwrap_or("Плейлист").into(),
                count: v["count"].as_u64().unwrap_or(0),
            })
        })
        .collect())
}
pub fn vk_playlist_tracks(token: &str, p: &Playlist) -> Result<Vec<Track>, String> {
    let mut result = Vec::new();
    for offset in (0..100_000).step_by(100) {
        let offset_str = offset.to_string();
        let data = vk_call(
            token,
            "audio.get",
            &[
                ("count", "100"),
                ("offset", &offset_str),
                ("owner_id", &p.owner),
                ("album_id", &p.id),
                ("access_key", &p.key),
            ],
        )?;
        let count = data["count"].as_u64().unwrap_or(0) as usize;
        result.extend(vk_tracks(&data));
        if offset + 100 >= count {
            break;
        }
    }
    Ok(result)
}
pub fn vk_refresh(token: &str, t: &Track) -> Result<String, String> {
    let key = format!("{}_{}", t.owner, t.remote_id);
    let data = vk_call(token, "audio.getById", &[("audios", &key)])?;
    Ok(vk_tracks(&data)
        .first()
        .map(|t| t.uri.clone())
        .unwrap_or_else(|| t.uri.clone()))
}
pub fn yandex_tracks(data: &Value) -> Vec<Track> {
    data["tracks"]
        .as_array()
        .into_iter()
        .flatten()
        .filter_map(|v| {
            let id = v["yandexId"].as_str()?.to_owned();
            Some(Track {
                id: format!("ym-{id}"),
                title: string(&v["title"]),
                artist: string(&v["artist"]),
                album: string(&v["album"]),
                duration: v["duration"].as_f64().unwrap_or(0.0),
                source: "yandex".into(),
                remote_id: id,
                album_id: string(&v["yandexAlbumId"]),
                cover: string(&v["cover"]),
                ..Default::default()
            })
        })
        .collect()
}
pub fn radio_tracks() -> Vec<Track> {
    #[derive(Deserialize)]
    struct Station {
        id: String,
        title: String,
        subtitle: String,
        src: String,
    }
    serde_json::from_str::<Vec<Station>>(include_str!("radio_stations.json"))
        .unwrap_or_default()
        .into_iter()
        .map(|s| Track {
            id: format!("radio-{}", s.id),
            title: s.title,
            artist: s.subtitle,
            album: "Радио".into(),
            uri: s.src,
            source: "radio".into(),
            live: true,
            ..Default::default()
        })
        .collect()
}
pub fn scan_files(root: &Path) -> Vec<Track> {
    fn visit(path: &Path, out: &mut Vec<Track>, depth: usize) {
        if depth > 8 {
            return;
        }
        let Ok(entries) = fs::read_dir(path) else {
            return;
        };
        for entry in entries.flatten() {
            let p = entry.path();
            if entry.file_type().map(|t| t.is_symlink()).unwrap_or(true) {
                continue;
            }
            if p.is_dir() {
                visit(&p, out, depth + 1);
                continue;
            }
            let ext = p
                .extension()
                .and_then(|e| e.to_str())
                .unwrap_or("")
                .to_ascii_lowercase();
            if !matches!(
                ext.as_str(),
                "mp3" | "flac" | "wav" | "ogg" | "m4a" | "aac" | "opus"
            ) {
                continue;
            }
            let stem = p
                .file_stem()
                .unwrap_or_default()
                .to_string_lossy()
                .into_owned();
            let (artist, title) = stem
                .split_once(" - ")
                .map(|(a, t)| (a.to_owned(), t.to_owned()))
                .unwrap_or_else(|| ("Локальная музыка".into(), stem.clone()));
            let uri = p.to_string_lossy().into_owned();
            out.push(Track {
                id: format!("local-{uri}"),
                title,
                artist,
                album: "Локальные треки".into(),
                uri,
                source: "local".into(),
                ..Default::default()
            });
        }
    }
    let mut tracks = Vec::new();
    visit(root, &mut tracks, 0);
    tracks.sort_by(|a, b| a.artist.cmp(&b.artist).then(a.title.cmp(&b.title)));
    tracks
}
pub fn data_dir() -> PathBuf {
    let exe = std::env::current_exe()
        .ok()
        .and_then(|p| p.parent().map(Path::to_owned))
        .unwrap_or_else(|| ".".into());
    if exe.join("vk_session.json").exists() || exe.join("yandex_session.json").exists() {
        return exe;
    }
    let cwd = std::env::current_dir().unwrap_or_else(|_| exe.clone());
    if cwd.join("vk_session.json").exists() || cwd.join("yandex_session.json").exists() {
        cwd
    } else {
        exe
    }
}
pub fn read_vk_token(dir: &Path) -> String {
    fs::read_to_string(dir.join("native_vk_token.txt"))
        .ok()
        .or_else(|| {
            fs::read_to_string(dir.join("vk_session.json"))
                .ok()
                .and_then(|s| serde_json::from_str::<Value>(&s).ok())
                .and_then(|v| v["token"].as_str().map(str::to_owned))
        })
        .or_else(|| fs::read_to_string(dir.join("vk_token.txt")).ok())
        .unwrap_or_default()
        .trim()
        .to_owned()
}
pub fn parse_vk_token(input: &str) -> String {
    let s = input.trim();
    if let Some(i) = s.find("access_token=") {
        return s[i + 13..]
            .split(['&', '#'])
            .next()
            .unwrap_or("")
            .to_owned();
    }
    s.to_owned()
}
pub fn yandex_request(dir: &Path, path: &str, body: Value) -> Result<Value, String> {
    let (path, query) = path.split_once('?').unwrap_or((path, ""));
    let method = if body.is_null() { "GET" } else { "POST" };
    let result = super::yandex::api(
        dir,
        method,
        &format!("/api/yandex/{path}"),
        query,
        &body.to_string(),
    );
    if result["ok"] == true {
        Ok(result)
    } else {
        Err(result["error"].as_str().unwrap_or("Ошибка Яндекса").into())
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn radio_and_tokens() {
        assert_eq!(radio_tracks().len(), 61);
        assert_eq!(
            parse_vk_token("https://example.test/#access_token=abc&user_id=1"),
            "abc"
        );
    }
}
