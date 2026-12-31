//! Device library for MP3 files explicitly selected by the user.
use crate::native_api::Track;
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use std::{fs, path::{Path, PathBuf}};

#[derive(Clone, Serialize, Deserialize)]
pub struct Entry {
    pub key: String,
    pub title: String,
    pub artist: String,
}

fn root() -> Result<PathBuf, String> {
    let base = std::env::var_os("LOCALAPPDATA").map(PathBuf::from)
        .unwrap_or_else(crate::native_api::data_dir);
    let dir = base.join("MP").join("offline");
    fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    Ok(dir)
}
fn path(dir: &Path, key: &str) -> PathBuf {
    dir.join(format!("{:x}.mp3", Sha256::digest(key.as_bytes())))
}
pub fn entries() -> Vec<Entry> {
    root().ok().and_then(|d| fs::read(d.join("library.json")).ok())
        .and_then(|b| serde_json::from_slice(&b).ok()).unwrap_or_default()
}
fn save(items: &[Entry]) -> Result<(), String> {
    fs::write(root()?.join("library.json"), serde_json::to_vec(items).map_err(|e| e.to_string())?)
        .map_err(|e| e.to_string())
}
pub fn import(file: &Path, track: Option<&Track>) -> Result<(), String> {
    let meta = fs::metadata(file).map_err(|e| e.to_string())?;
    if meta.len() < 4 || meta.len() > 50 * 1024 * 1024 ||
        !file.extension().is_some_and(|s| s.eq_ignore_ascii_case("mp3")) {
        return Err("Выберите MP3 размером до 50 МБ".into());
    }
    let bytes = fs::read(file).map_err(|e| e.to_string())?;
    if bytes.len() < 4 || !(bytes.starts_with(b"ID3") || (bytes[0] == 255 && bytes[1] & 224 == 224)) {
        return Err("Файл не похож на MP3".into());
    }
    let linked = track.filter(|t| matches!(t.source.as_str(), "vk" | "yandex"));
    let key = linked.map(|t| t.id.clone()).unwrap_or_else(|| format!("offline-{:x}", Sha256::digest(&bytes)));
    let entry = Entry {
        key: key.clone(),
        title: linked.map(|t| t.title.clone()).unwrap_or_else(|| file.file_stem().unwrap_or_default().to_string_lossy().into_owned()),
        artist: linked.map(|t| t.artist.clone()).unwrap_or_default(),
    };
    let dir = root()?;
    fs::write(path(&dir, &key), bytes).map_err(|e| e.to_string())?;
    let mut items = entries();
    items.retain(|e| e.key != key);
    items.push(entry);
    save(&items)
}
pub fn lookup(track: &Track) -> Option<PathBuf> {
    if !matches!(track.source.as_str(), "vk" | "yandex") { return None; }
    let p = path(&root().ok()?, &track.id);
    p.is_file().then_some(p)
}
pub fn file(entry: &Entry) -> Result<PathBuf, String> { Ok(path(&root()?, &entry.key)) }
pub fn remove(entry: &Entry) -> Result<(), String> {
    let mut items = entries();
    items.retain(|e| e.key != entry.key);
    save(&items)?;
    let _ = fs::remove_file(file(entry)?);
    Ok(())
}
pub fn as_track(entry: &Entry) -> Option<Track> {
    let p = file(entry).ok()?;
    if !p.is_file() { return None; }
    Some(Track { id: entry.key.clone(), title: entry.title.clone(), artist: entry.artist.clone(),
        source: "offline".into(), uri: p.to_string_lossy().into_owned(), ..Default::default() })
}
