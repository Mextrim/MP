#![cfg_attr(all(windows, not(debug_assertions)), windows_subsystem = "windows")]
#![allow(dead_code)]
mod discord;
mod native_api;
mod native_audio;
mod native_widget;
mod offline;
mod themes;
mod update_log;
mod updater;
mod yandex;

use eframe::egui::{self, Color32, RichText};
use native_api::Track;
use native_audio::{Command as AudioCommand, Event as AudioEvent};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::{
    collections::{HashMap, HashSet, VecDeque},
    fs,
    path::PathBuf,
    process::Command,
    sync::{
        mpsc::{self, Receiver, Sender},
        Arc, RwLock,
    },
    thread,
    time::{Duration, Instant},
};

fn hidden_command<S: AsRef<std::ffi::OsStr>>(program: S) -> Command {
    let mut cmd = Command::new(program);
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        cmd.creation_flags(0x08000000);
    }
    cmd
}
fn open_url(url: &str) -> bool {
    if !url.starts_with("https://") && !url.starts_with("http://") {
        return false;
    }
    hidden_command("explorer.exe").arg(url).spawn().is_ok()
}

#[derive(Clone, Serialize, Deserialize)]
#[serde(default)]
struct Settings {
    volume: f32,
    theme: usize,
    theme_id: String,
    favorites: Vec<Track>,
    radio_favorites: Vec<String>,
    discord: bool,
    vk_disconnected: bool,
    listen_counts: HashMap<String, u64>,
    equalizer: [f32; 10],
    widget_style: usize,
    output_device: String,
    auto_updates: bool,
    last_log_version: String,
    last_available_log: String,
}
impl Default for Settings {
    fn default() -> Self {
        Self {
            volume: 0.8,
            theme: 0,
            theme_id: String::new(),
            favorites: vec![],
            radio_favorites: vec![],
            discord: false,
            vk_disconnected: false,
            listen_counts: HashMap::new(),
            equalizer: [0.0; 10],
            widget_style: 0,
            output_device: String::new(),
            auto_updates: true,
            last_log_version: String::new(),
            last_available_log: String::new(),
        }
    }
}
enum Message {
    Search(u64, String, Result<Vec<Track>, String>),
    Library(String, Result<Vec<Track>, String>),
    Resolved(u64, Track, Result<String, String>),
    VkLogin(Result<String, String>),
    DeviceStart(Result<Value, String>),
    DevicePoll(Result<Value, String>),
    Like(Result<(), String>),
    YandexLike(Result<(), String>),
    AlbumFavorite(Track, Result<(), String>),
    VkAdd(Result<(), String>),
    Playlists(Result<Vec<native_api::Playlist>, String>),
    YandexCollections(Result<Value, String>),
    YandexCollection(u64, Result<Vec<Track>, String>),
    Update(Result<String, String>),
    UpdateCheck(Value),
    UpdatePrepared(Value),
    Cover(u64, Option<egui::ColorImage>),
    TrackThumbnail(String, Option<egui::ColorImage>),
}
#[derive(Clone, Copy, PartialEq, Eq)]
enum Page {
    Home,
    Search,
    Vk,
    Yandex,
    Radio,
    Favorites,
    Queue,
    Offline,
    Widget,
    Settings,
}
#[derive(Clone, Copy, PartialEq, Eq)]
enum Playback {
    Stopped,
    Loading,
    Playing,
    Paused,
}

struct App {
    dir: PathBuf,
    settings: Settings,
    page: Page,
    offline_items: Vec<offline::Entry>,
    offline_delete: Option<String>,
    query: String,
    search_source: String,
    search_seq: u64,
    play_seq: u64,
    results: Vec<Track>,
    vk_results: Vec<Track>,
    ym_results: Vec<Track>,
    vk_library: Vec<Track>,
    pending_album_favorites: std::collections::HashSet<String>,
    ym_library: Vec<Track>,
    ym_collections: Vec<Value>,
    ym_collection: Option<Value>,
    ym_collection_tracks: Vec<Track>,
    ym_collection_seq: u64,
    ym_collection_loading: bool,
    ym_collections_loaded: bool,
    vk_playlists: Vec<native_api::Playlist>,
    vk_view: String,
    vk_view_tracks: Vec<Track>,
    radio: Vec<Track>,
    queue: Vec<Track>,
    index: usize,
    current: Option<Track>,
    playback: Playback,
    position: f64,
    shuffle: bool,
    repeat: bool,
    vk_token: String,
    vk_input: String,
    vk_form: bool,
    ym_token: String,
    device_code: String,
    device_poll: Option<Instant>,
    device_interval: u64,
    device_deadline: Option<Instant>,
    device_busy: bool,
    notice: String,
    tx: Sender<Message>,
    rx: Receiver<Message>,
    audio_tx: Sender<AudioCommand>,
    audio_rx: Receiver<AudioEvent>,
    discord_state: Arc<RwLock<discord::DiscordActivityState>>,
    discord_config: Arc<RwLock<discord::DiscordConfig>>,
    discord_signal: discord::WakeSignal,
    cover: Option<egui::TextureHandle>,
    pending_cover: Option<egui::ColorImage>,
    thumbnails: HashMap<String, Option<egui::TextureHandle>>,
    thumbnail_order: VecDeque<String>,
    thumbnail_pending: HashSet<String>,
    widget_available: bool,
    output_devices: Vec<String>,
    pending_seek: Option<f64>,
    update_available: bool,
    update_ready: bool,
    update_busy: bool,
    update_deadline: Option<Instant>,
    last_update_check: Instant,
    log_open: bool,
    available_log: Option<update_log::Entry>,
}
impl App {
    fn new(cc: &eframe::CreationContext<'_>) -> Self {
        let dir = native_api::data_dir();
        let mut settings: Settings = fs::read_to_string(dir.join("native_settings.json"))
            .ok()
            .and_then(|s| serde_json::from_str(&s).ok())
            .unwrap_or_default();
        if settings.theme_id.is_empty() {
            let legacy = ["midnight", "ocean", "amethyst", "sunset", "cyberpunk", "ocean", "emerald", "sunset"];
            settings.theme_id = legacy[settings.theme % legacy.len()].into();
        }
        let vk_token = if settings.vk_disconnected {
            String::new()
        } else {
            native_api::read_vk_token(&dir)
        };
        let mut fonts = egui::FontDefinitions::default();
        if let Ok(bytes) = fs::read(r"C:\Windows\Fonts\segoeui.ttf") {
            fonts
                .font_data
                .insert("segoe".into(), Arc::new(egui::FontData::from_owned(bytes)));
            fonts
                .families
                .entry(egui::FontFamily::Proportional)
                .or_default()
                .insert(0, "segoe".into());
        }
        cc.egui_ctx.set_fonts(fonts);
        let (tx, rx) = mpsc::channel();
        let (audio_tx, audio_rx) = native_audio::start();
        let _ = audio_tx.send(AudioCommand::Volume(settings.volume));
        let _ = audio_tx.send(AudioCommand::Equalizer(settings.equalizer));
        if !settings.output_device.is_empty() {
            let _ = audio_tx.send(AudioCommand::Device(settings.output_device.clone()));
        }
        let output_devices = Self::list_devices();
        let discord_state = Arc::new(RwLock::new(discord::DiscordActivityState::default()));
        let discord_config = Arc::new(RwLock::new(discord::DiscordConfig {
            enabled: settings.discord,
        }));
        let discord_signal = discord::new_wake_signal();
        let widget_available = native_widget::start(discord_state.clone());
        discord::start_discord_rpc_worker(
            discord_config.clone(),
            discord_state.clone(),
            discord_signal.clone(),
            Box::new(|_| {}),
        );
        let log_open = settings.last_log_version != env!("CARGO_PKG_VERSION");
        let app = Self {
            dir,
            settings,
            page: Page::Home,
            offline_items: offline::entries(),
            offline_delete: None,
            query: String::new(),
            search_source: "Все".into(),
            search_seq: 0,
            play_seq: 0,
            results: vec![],
            vk_results: vec![],
            ym_results: vec![],
            vk_library: vec![],
            pending_album_favorites: std::collections::HashSet::new(),
            ym_library: vec![],
            ym_collections: vec![],
            ym_collection: None,
            ym_collection_tracks: vec![],
            ym_collection_seq: 0,
            ym_collection_loading: false,
            ym_collections_loaded: false,
            radio: native_api::radio_tracks(),
            vk_playlists: vec![],
            vk_view: "Коллекция".into(),
            vk_view_tracks: vec![],
            queue: vec![],
            index: 0,
            current: None,
            playback: Playback::Stopped,
            position: 0.0,
            shuffle: false,
            repeat: false,
            vk_token,
            vk_input: String::new(),
            vk_form: false,
            ym_token: String::new(),
            device_code: String::new(),
            device_poll: None,
            device_interval: 5,
            device_deadline: None,
            device_busy: false,
            notice: String::new(),
            tx,
            rx,
            audio_tx,
            audio_rx,
            discord_state,
            discord_config,
            discord_signal,
            cover: None,
            pending_cover: None,
            thumbnails: HashMap::new(),
            thumbnail_order: VecDeque::new(),
            thumbnail_pending: HashSet::new(),
            widget_available,
            output_devices,
            pending_seek: None,
            update_available: false,
            update_ready: false,
            update_busy: true,
            update_deadline: None,
            last_update_check: Instant::now(),
            log_open,
            available_log: None,
        };
        app.task(|| Message::UpdateCheck(updater::check_for(env!("CARGO_PKG_VERSION"), "MP-native.exe")));
        if !app.vk_token.is_empty() {
            app.load_library("vk");
        }
        if native_api::yandex_request(&app.dir, "session", Value::Null)
            .map(|v| v["connected"] == true)
            .unwrap_or(false)
        {
            app.load_library("yandex");
        }
        app
    }
    fn list_devices() -> Vec<String> {
        use rodio::cpal::traits::{DeviceTrait, HostTrait};
        rodio::cpal::default_host()
            .output_devices()
            .ok()
            .into_iter()
            .flatten()
            .filter_map(|d| d.name().ok())
            .collect()
    }
    fn save(&self) {
        if let Ok(s) = serde_json::to_string_pretty(&self.settings) {
            if let Err(e) = fs::write(self.dir.join("native_settings.json"), s) {
                eprintln!("Settings: {e}");
            }
        }
    }
    fn task(&self, job: impl FnOnce() -> Message + Send + 'static) {
        let tx = self.tx.clone();
        thread::spawn(move || {
            let _ = tx.send(job());
        });
    }
    fn check_updates(&mut self) {
        if self.update_busy { return; }
        self.last_update_check = Instant::now();
        self.update_busy = true;
        self.notice = "Проверяем обновления…".into();
        self.task(|| Message::UpdateCheck(updater::check_for(env!("CARGO_PKG_VERSION"), "MP-native.exe")));
    }
    fn prepare_update(&mut self) {
        if self.update_busy { return; }
        self.update_busy = true;
        self.notice = "Загружаем обновление…".into();
        self.task(|| Message::UpdatePrepared(updater::prepare_for(env!("CARGO_PKG_VERSION"), "MP-native.exe")));
    }
    fn load_library(&self, source: &str) {
        let source = source.to_owned();
        let token = self.vk_token.clone();
        let dir = self.dir.clone();
        self.task(move || {
            let result = if source == "vk" {
                native_api::vk_library(&token)
            } else {
                native_api::yandex_request(&dir, "library", Value::Null)
                    .map(|v| native_api::yandex_tracks(&v))
            };
            Message::Library(source, result)
        });
    }
    fn load_yandex_collections(&mut self) {
        self.ym_collections_loaded = true;
        let dir = self.dir.clone();
        self.task(move || Message::YandexCollections(native_api::yandex_request(&dir, "collections", Value::Null)));
    }
    fn open_yandex_collection(&mut self, item: Value) {
        self.ym_collection_seq += 1;
        let seq = self.ym_collection_seq;
        let query = url::form_urlencoded::Serializer::new(String::new())
            .append_pair("type", item["type"].as_str().unwrap_or(""))
            .append_pair("id", item["id"].as_str().unwrap_or(""))
            .append_pair("owner", item["owner"].as_str().unwrap_or(""))
            .append_pair("uuid", item["uuid"].as_str().unwrap_or(""))
            .finish();
        self.ym_collection = Some(item);
        self.ym_collection_tracks.clear();
        self.ym_collection_loading = true;
        let dir = self.dir.clone();
        self.task(move || Message::YandexCollection(seq, native_api::yandex_request(&dir, &format!("collection?{query}"), Value::Null)
            .map(|v| native_api::yandex_tracks(&v))));
    }
    fn search(&mut self) {
        let q = self.query.trim().to_owned();
        self.search_seq += 1;
        let seq = self.search_seq;
        self.vk_results.clear();
        self.ym_results.clear();
        self.results.clear();
        self.page = Page::Search;
        if q.len() < 2 {
            self.notice = "Введите минимум два символа".into();
            return;
        }
        let lower = q.to_lowercase();
        self.results = self.radio.iter()
            .filter(|t| {
                format!("{} {}", t.title, t.artist)
                    .to_lowercase()
                    .contains(&lower)
            })
            .cloned()
            .collect();
        self.notice = "Поиск…".into();
        if self.search_source != "Яндекс" && !self.vk_token.is_empty() {
            let token = self.vk_token.clone();
            let q = q.clone();
            self.task(move || Message::Search(seq, "vk".into(), native_api::vk_search(&token, &q)));
        }
        if self.search_source != "VK" {
            let dir = self.dir.clone();
            self.task(move || {
                let query = url::form_urlencoded::Serializer::new(String::new())
                    .append_pair("q", &q)
                    .finish();
                let r = native_api::yandex_request(&dir, &format!("search?{query}"), Value::Null)
                    .map(|v| native_api::yandex_tracks(&v));
                Message::Search(seq, "yandex".into(), r)
            });
        }
        if self.search_source == "VK" && self.vk_token.is_empty() {
            self.notice = "Подключите VK в настройках".into();
        }
    }
    fn play(&mut self, track: Track, list: Vec<Track>) {
        if let Some(i) = list.iter().position(|t| t.id == track.id) {
            self.queue = list;
            self.index = i;
        } else {
            self.queue = vec![track.clone()];
            self.index = 0;
        }
        self.resolve(track);
    }
    fn resolve(&mut self, track: Track) {
        self.play_seq += 1;
        let seq = self.play_seq;
        let _ = self.audio_tx.send(AudioCommand::Stop);
        self.current = Some(track.clone());
        self.position = 0.0;
        self.playback = Playback::Loading;
        self.cover = None;
        self.pending_cover = None;
        if track.cover.starts_with("https://") {
            let url = track.cover.clone();
            self.task(move || {
                let image = (|| {
                    use std::io::Read;
                    let r = ureq::get(&url).call().ok()?;
                    let mut data = Vec::new();
                    r.into_body()
                        .into_reader()
                        .take(4 * 1024 * 1024)
                        .read_to_end(&mut data)
                        .ok()?;
                    let img = image::load_from_memory(&data)
                        .ok()?
                        .thumbnail(320, 320)
                        .to_rgba8();
                    let (w, h) = img.dimensions();
                    Some(egui::ColorImage::from_rgba_unmultiplied(
                        [w as usize, h as usize],
                        img.as_raw(),
                    ))
                })();
                Message::Cover(seq, image)
            });
        }
        self.notice.clear();
        let dir = self.dir.clone();
        let token = self.vk_token.clone();
        self.task(move || {
            let uri = if let Some(path) = offline::lookup(&track) {
                Ok(path.to_string_lossy().into_owned())
            } else { match track.source.as_str() {
                "yandex" => yandex::playback_url(&dir, &track.remote_id, &track.album_id)
                    .map_err(str::to_owned),
                "vk" if !token.is_empty() => {
                    native_api::vk_refresh(&token, &track).or_else(|_| Ok(track.uri.clone()))
                }
                _ => Ok(track.uri.clone()),
            } };
            Message::Resolved(seq, track, uri)
        });
    }
    fn next(&mut self, backwards: bool) {
        if self.queue.is_empty() {
            return;
        }
        let len = self.queue.len();
        self.index = if self.shuffle && len > 1 {
            let n = std::time::SystemTime::now()
                .duration_since(std::time::UNIX_EPOCH)
                .unwrap_or_default()
                .subsec_nanos() as usize;
            (self.index + 1 + n % (len - 1)) % len
        } else if backwards {
            (self.index + len - 1) % len
        } else {
            (self.index + 1) % len
        };
        self.resolve(self.queue[self.index].clone());
    }
    fn toggle(&mut self) {
        match self.playback {
            Playback::Playing => {
                let _ = self.audio_tx.send(AudioCommand::Pause);
                self.playback = Playback::Paused;
            }
            Playback::Paused => {
                let _ = self.audio_tx.send(AudioCommand::Resume);
                self.playback = Playback::Playing;
            }
            Playback::Stopped => {
                if let Some(t) = self.current.clone() {
                    self.resolve(t);
                }
            }
            Playback::Loading => (),
        }
        self.sync_presence();
    }
    fn sync_presence(&self) {
        let mut state = self.discord_state.write().unwrap();
        if let Some(t) = &self.current {
            *state = discord::DiscordActivityState {
                title: t.title.clone(),
                artist: t.artist.clone(),
                album: t.album.clone(),
                cover: t.cover.clone(),
                duration: t.duration,
                current_time: self.position,
                is_playing: self.playback == Playback::Playing,
            };
        } else {
            *state = Default::default();
        }
        drop(state);
        discord::notify_signal(&self.discord_signal);
    }
    fn favorite(&mut self, t: &Track) {
        if let Some(i) = self.settings.favorites.iter().position(|x| x.id == t.id) {
            self.settings.favorites.remove(i);
        } else {
            self.settings.favorites.push(t.clone());
        }
        self.save();
    }
    fn device_start(&mut self) {
        self.device_busy = true;
        let dir = self.dir.clone();
        self.task(move || {
            Message::DeviceStart(native_api::yandex_request(&dir, "device/start", json!({})))
        });
    }
    fn device_cancel(&mut self) {
        self.device_code.clear();
        self.device_poll = None;
        self.device_deadline = None;
        self.device_busy = false;
        let dir = self.dir.clone();
        self.task(move || {
            let _ = native_api::yandex_request(&dir, "device/cancel", json!({}));
            Message::Like(Ok(()))
        });
    }
    fn vk_connect(&mut self) {
        let token = native_api::parse_vk_token(&self.vk_input);
        if token.is_empty() {
            self.notice = "Введите токен или адрес возврата VK".into();
            return;
        }
        self.task(move || {
            let r = native_api::vk_call(&token, "users.get", &[]).map(|_| token);
            Message::VkLogin(r)
        });
    }
    fn handle_messages(&mut self, ctx: &egui::Context) {
        while let Ok(msg) = self.rx.try_recv() {
            match msg {
                Message::Search(seq, src, result) if seq == self.search_seq => match result {
                    Ok(t) => {
                        if src == "vk" {
                            self.vk_results = t;
                        } else {
                            self.ym_results = t;
                        }
                        self.notice.clear();
                    }
                    Err(e) => self.notice = e,
                },
                Message::Library(src, result) => match result {
                    Ok(t) => {
                        if src == "vk" {
                            self.vk_library = t;
                        } else if src == "vk-view" {
                            self.vk_view_tracks = t;
                        } else {
                            self.ym_library = t;
                        }
                    }
                    Err(e) => self.notice = e,
                },
                Message::Resolved(seq, t, result) if seq == self.play_seq => match result {
                    Ok(uri) if !uri.is_empty() => {
                        let _ = self.audio_tx.send(AudioCommand::Play { uri, live: t.live });
                    }
                    Ok(_) => {
                        self.playback = Playback::Stopped;
                        self.notice = "Аудиопоток недоступен".into();
                    }
                    Err(e) => {
                        self.playback = Playback::Stopped;
                        self.notice = format!("Не удалось открыть трек: {e}");
                    }
                },
                Message::VkLogin(result) => match result {
                    Ok(token) => {
                        if fs::write(self.dir.join("native_vk_token.txt"), &token).is_ok() {
                            self.vk_token = token;
                            self.vk_input.clear();
                            self.vk_form = false;
                            self.settings.vk_disconnected = false;
                            self.save();
                            self.load_library("vk");
                            self.notice = "VK подключён".into();
                        } else {
                            self.notice = "Не удалось сохранить токен VK".into();
                        }
                    }
                    Err(e) => self.notice = e,
                },
                Message::DeviceStart(result) => {
                    self.device_busy = false;
                    match result {
                        Ok(v) => {
                            self.device_code = v["userCode"].as_str().unwrap_or("").into();
                            self.device_interval = v["interval"].as_u64().unwrap_or(5).max(1);
                            self.device_poll =
                                Some(Instant::now() + Duration::from_secs(self.device_interval));
                            self.device_deadline = Some(
                                Instant::now()
                                    + Duration::from_secs(v["expiresIn"].as_u64().unwrap_or(300)),
                            );
                            let dir = self.dir.clone();
                            self.task(move || {
                                Message::Like(
                                    native_api::yandex_request(&dir, "device/open", json!({}))
                                        .map(|_| ()),
                                )
                            });
                            self.notice = "Подтвердите код в браузере".into();
                        }
                        Err(e) => self.notice = format!("Ошибка входа Яндекса: {e}"),
                    }
                }
                Message::DevicePoll(result) => {
                    self.device_busy = false;
                    if self.device_code.is_empty() {
                        continue;
                    }
                    match result {
                        Ok(v) if v["pending"] == true => {
                            self.device_interval =
                                v["interval"].as_u64().unwrap_or(self.device_interval);
                            self.device_poll =
                                Some(Instant::now() + Duration::from_secs(self.device_interval));
                        }
                        Ok(_) => {
                            self.device_code.clear();
                            self.device_poll = None;
                            self.device_deadline = None;
                            self.notice = "Яндекс подключён".into();
                            self.load_library("yandex");
                        }
                        Err(e) if e == "network" => {
                            self.device_poll =
                                Some(Instant::now() + Duration::from_secs(self.device_interval));
                        }
                        Err(e) => {
                            self.device_code.clear();
                            self.device_poll = None;
                            self.notice = format!("Вход не выполнен: {e}");
                        }
                    }
                }
                Message::Like(Err(e)) => self.notice = e,
                Message::YandexLike(Ok(())) => {
                    self.notice = "Коллекция Яндекса обновлена".into();
                    self.load_library("yandex");
                }
                Message::YandexLike(Err(e)) => self.notice = format!("Ошибка Яндекса: {e}"),
                Message::AlbumFavorite(t, Ok(())) => {
                    self.pending_album_favorites.remove(&t.id);
                    let source = t.source.clone();
                    if !self.settings.favorites.iter().any(|x| x.id == t.id) {
                        self.settings.favorites.push(t);
                        self.save();
                    }
                    self.notice = "Трек добавлен в избранное".into();
                    if source == "yandex" {
                        self.load_library("yandex");
                    } else {
                        self.load_library("vk");
                    }
                }
                Message::AlbumFavorite(t, Err(e)) => {
                    self.pending_album_favorites.remove(&t.id);
                    self.notice = format!("Не удалось добавить трек: {e}");
                }
                Message::VkAdd(Ok(())) => {
                    self.notice = "Добавлено в VK".into();
                    self.load_library("vk");
                }
                Message::VkAdd(Err(e)) => self.notice = e,
                Message::Playlists(Ok(p)) => self.vk_playlists = p,
                Message::Playlists(Err(e)) => self.notice = e,
                Message::YandexCollections(result) => match result {
                    Ok(v) => {
                        self.ym_collections = v["collections"].as_array().cloned().unwrap_or_default();
                        if v["partial"] == true { self.notice = "Часть коллекции недоступна".into(); }
                    }
                    Err(e) => { self.notice = format!("Ошибка коллекции Яндекса: {e}"); }
                },
                Message::YandexCollection(seq, result) if seq == self.ym_collection_seq => {
                    self.ym_collection_loading = false;
                    match result {
                        Ok(tracks) => self.ym_collection_tracks = tracks,
                        Err(e) => self.notice = format!("Ошибка загрузки треков: {e}"),
                    }
                }
                Message::Update(r) => self.notice = r.unwrap_or_else(|e| e),
                Message::UpdateCheck(info) => {
                    self.update_busy = false;
                    self.update_available = info["has_update"] == true;
                    if self.update_available {
                        let version = info["latest_version"].as_str().unwrap_or("").to_owned();
                        let sections = update_log::parse_notes(info["notes"].as_str().unwrap_or(""));
                        self.available_log = Some(update_log::Entry { version: version.clone(), sections });
                        if !version.is_empty() && self.settings.last_available_log != version {
                            self.settings.last_available_log = version;
                            self.log_open = true;
                            self.save();
                        }
                    }
                    self.notice = if info["ok"] != true {
                        "Не удалось связаться с GitHub. Повторите проверку позже.".into()
                    } else if self.update_available {
                        format!("Доступна версия {}", info["latest_version"].as_str().unwrap_or(""))
                    } else { "Установлена последняя версия".into() };
                    if self.update_available && self.settings.auto_updates { self.prepare_update(); }
                }
                Message::UpdatePrepared(info) => {
                    self.update_busy = false;
                    self.update_ready = info["ok"] == true;
                    self.notice = if self.update_ready { "Обновление готово к установке".into() }
                        else { "Не удалось загрузить обновление".into() };
                    if self.update_ready && self.settings.auto_updates {
                        self.update_deadline = Some(Instant::now() + Duration::from_secs(30));
                    }
                }
                Message::Cover(seq, image) if seq == self.play_seq => {
                    if let Some(img) = image {
                        // Uploaded to the renderer during the next UI frame.
                        self.pending_cover = Some(img);
                    }
                }
                Message::TrackThumbnail(url, image) => {
                    self.thumbnail_pending.remove(&url);
                    let texture = image.map(|img| ctx.load_texture(&url, img, egui::TextureOptions::LINEAR));
                    if self.thumbnails.len() >= 256 {
                        if let Some(old) = self.thumbnail_order.pop_front() { self.thumbnails.remove(&old); }
                    }
                    self.thumbnail_order.push_back(url.clone());
                    self.thumbnails.insert(url, texture);
                }
                _ => (),
            }
        }
        while let Ok(event) = self.audio_rx.try_recv() {
            match event {
                AudioEvent::Loading => self.playback = Playback::Loading,
                AudioEvent::Playing(duration) => {
                    let newly_started = self.playback == Playback::Loading;
                    self.playback = Playback::Playing;
                    if let Some(pos) = self.pending_seek.take() {
                        let _ = self
                            .audio_tx
                            .send(AudioCommand::Seek(Duration::from_secs_f64(pos.max(0.0))));
                    }
                    if let Some(t) = &mut self.current {
                        if t.duration <= 0.0 {
                            if let Some(d) = duration {
                                t.duration = d;
                            }
                        }
                    }
                    if newly_started {
                        if let Some(t) = &self.current {
                            *self.settings.listen_counts.entry(t.id.clone()).or_default() += 1;
                            self.save();
                            let _ = fs::write(
                                self.dir.join("current_track.txt"),
                                format!("{} — {}", t.artist, t.title),
                            );
                        }
                    }
                    self.sync_presence();
                }
                AudioEvent::Paused => {
                    self.playback = Playback::Paused;
                    self.sync_presence();
                }
                AudioEvent::Position(p) => self.position = p,
                AudioEvent::Ended => {
                    if self.playback == Playback::Playing {
                        if self.repeat {
                            if let Some(t) = self.current.clone() {
                                self.resolve(t);
                            }
                        } else if self.index + 1 < self.queue.len() || self.shuffle {
                            self.next(false);
                        } else {
                            self.playback = Playback::Stopped;
                            self.sync_presence();
                        }
                    }
                }
                AudioEvent::Error(e) => {
                    self.playback = Playback::Stopped;
                    self.notice = e;
                    self.sync_presence();
                }
            }
        }
        if let Some(deadline) = self.device_deadline {
            if Instant::now() >= deadline && !self.device_code.is_empty() {
                self.device_code.clear();
                self.device_poll = None;
                self.device_deadline = None;
                self.notice = "Код истёк. Повторите вход.".into();
            }
        }
        if !self.device_busy && self.device_poll.is_some_and(|t| Instant::now() >= t) {
            self.device_busy = true;
            self.device_poll = None;
            let dir = self.dir.clone();
            self.task(move || {
                Message::DevicePoll(native_api::yandex_request(&dir, "device/poll", json!({})))
            });
        }
    }
}

fn theme_color(hex: &str) -> Color32 {
    let value = u32::from_str_radix(hex.trim_start_matches('#'), 16).unwrap_or(0);
    Color32::from_rgb((value >> 16) as u8, (value >> 8) as u8, value as u8)
}
fn clock(seconds: f64) -> String {
    let s = seconds.max(0.0) as u64;
    format!("{}:{:02}", s / 60, s % 60)
}
fn logo(ui: &mut egui::Ui, size: f32, _accent: Color32) {
    let (rect, _) = ui.allocate_exact_size(egui::vec2(size, size), egui::Sense::hover());
    let painter = ui.painter();
    painter.rect_filled(rect, size * 0.23, Color32::from_rgb(39, 35, 62));
    let point = |x: f32, y: f32| egui::pos2(rect.left() + size*x/256.0, rect.top() + size*y/256.0);
    let stroke = egui::Stroke::new(size * 16.0 / 256.0, Color32::from_rgb(239, 232, 255));
    painter.add(egui::Shape::line(vec![point(43.0,174.0), point(43.0,82.0), point(82.0,130.0),
        point(121.0,82.0), point(121.0,174.0)], stroke));
    painter.add(egui::Shape::line(vec![point(148.0,174.0), point(148.0,82.0), point(181.0,82.0),
        point(201.0,88.0), point(210.0,109.0), point(201.0,128.0), point(181.0,136.0), point(148.0,136.0)], stroke));
    painter.circle_filled(point(179.0,109.0), size * 6.0 / 256.0, Color32::from_rgb(217,255,121));
}
enum RowAction {
    Play(usize),
    Favorite(usize),
    Enqueue(usize),
    Like(usize),
    VkAdd(usize),
    Save(usize),
}

impl App {
    fn accent(&self) -> Color32 {
        theme_color(&themes::find(&self.settings.theme_id).accent)
    }
    fn nav(&mut self, ui: &mut egui::Ui, page: Page, label: &str) {
        let selected = self.page == page;
        let text = RichText::new(label).size(15.0).color(if selected {
            self.accent()
        } else {
            theme_color(&themes::find(&self.settings.theme_id).text)
        });
        if ui
            .add_sized(
                [ui.available_width(), 36.0],
                egui::Button::new(text)
                    .fill(if selected {
                        theme_color(&themes::find(&self.settings.theme_id).raised)
                    } else {
                        Color32::TRANSPARENT
                    })
                    .stroke(if selected {
                        egui::Stroke::new(1.0_f32, self.accent())
                    } else {
                        egui::Stroke::NONE
                    }),
            )
            .clicked()
        {
            self.page = page;
            self.notice.clear();
        }
    }
    fn sidebar(&mut self, ui: &mut egui::Ui) {
        ui.add_space(12.0);
        ui.horizontal(|ui| {
            logo(ui, 38.0, self.accent());
            ui.vertical(|ui| {
                ui.label(RichText::new("MP (MEX PLAYER)").size(21.0).strong());
                ui.label(
                    RichText::new("Music studio")
                        .size(11.0)
                        .color(Color32::GRAY),
                );
            });
        });
        ui.add_space(22.0);
        ui.label(
            RichText::new("МЕДИАТЕКА")
                .size(11.0)
                .color(Color32::GRAY)
                .strong(),
        );
        for (page, label) in [
            (Page::Home, "Главная"),
            (Page::Search, "Поиск"),
            (Page::Vk, "VK Музыка"),
            (Page::Yandex, "Яндекс Музыка"),
            (Page::Radio, "Радио"),
            (Page::Favorites, "Избранное"),
            (Page::Queue, "Очередь"),
            (Page::Offline, "Музыка на устройстве"),
        ] {
            self.nav(ui, page, label);
        }
        ui.add_space(12.0);
        ui.separator();
        ui.add_space(6.0);
        self.nav(ui, Page::Widget, "Виджет OBS");
        self.nav(ui, Page::Settings, "Настройки");
        ui.add_space(12.0);
        ui.label(
            RichText::new("Нативная версия • Rust")
                .size(11.0)
                .color(Color32::GRAY),
        );
    }
    fn search_bar(&mut self, ui: &mut egui::Ui) {
        ui.horizontal(|ui| {
            let response = ui.add_sized(
                [ui.available_width() - 100.0, 34.0],
                egui::TextEdit::singleline(&mut self.query).hint_text("Найти трек или исполнителя"),
            );
            if (response.lost_focus() && ui.input(|i| i.key_pressed(egui::Key::Enter)))
                || ui
                    .add_sized([88.0, 34.0], egui::Button::new("Найти"))
                    .clicked()
            {
                self.search();
            }
        });
        ui.add_space(10.0);
    }
    fn home(&mut self, ui: &mut egui::Ui) {
        let accent = self.accent();
        egui::Frame::new()
            .fill(Color32::from_rgb(32, 48, 53))
            .corner_radius(16)
            .inner_margin(22)
            .show(ui, |ui| {
                ui.set_min_width(ui.available_width());
                ui.label(
                    RichText::new("ВАША МУЗЫКА")
                        .size(11.0)
                        .strong()
                        .color(accent),
                );
                ui.add_space(8.0);
                ui.label(
                    RichText::new("Добро пожаловать в MP (MEX PLAYER)")
                        .size(27.0)
                        .strong(),
                );
                ui.label(
                    RichText::new("Коллекция, поиск и радиостанции в одном плеере.")
                        .color(Color32::from_gray(190)),
                );
                ui.add_space(12.0);
                ui.horizontal(|ui| {
                    if ui.button("Открыть радио").clicked() {
                        self.page = Page::Radio;
                    }
                    if ui.button("Подключить аккаунты").clicked() {
                        self.page = Page::Settings;
                    }
                });
            });
        ui.add_space(18.0);
        ui.heading("Избранное");
        if self.settings.favorites.is_empty() {
            ui.label(
                RichText::new("Отмечайте треки сердцем, чтобы они появились здесь.")
                    .color(Color32::GRAY),
            );
        } else {
            let list = self.settings.favorites.clone();
            self.track_list(ui, list);
        }
        ui.add_space(14.0);
        ui.heading("Радиостанции");
        let list = self.radio.iter().take(6).cloned().collect();
        self.track_list(ui, list);
        if ui.button("Все 60 станций").clicked() {
            self.page = Page::Radio;
        }
    }
    fn track_thumbnail(&mut self, url: &str) -> Option<egui::TextureHandle> {
        if !url.starts_with("https://") { return None; }
        if let Some(texture) = self.thumbnails.get(url) { return texture.clone(); }
        if self.thumbnail_pending.len() >= 4 || !self.thumbnail_pending.insert(url.to_owned()) {
            return None;
        }
        let url = url.to_owned();
        self.task(move || {
            let image = (|| {
                use std::io::Read;
                let response = ureq::get(&url).config()
                    .timeout_global(Some(Duration::from_secs(8))).build().call().ok()?;
                let mut bytes = Vec::new();
                response.into_body().into_reader().take(4 * 1024 * 1024).read_to_end(&mut bytes).ok()?;
                let image = image::load_from_memory(&bytes).ok()?.thumbnail(88, 88).to_rgba8();
                let (width, height) = image.dimensions();
                Some(egui::ColorImage::from_rgba_unmultiplied([width as usize, height as usize], image.as_raw()))
            })();
            Message::TrackThumbnail(url, image)
        });
        None
    }

    fn track_list(&mut self, ui: &mut egui::Ui, tracks: Vec<Track>) {
        if tracks.is_empty() {
            ui.label(RichText::new("Список пуст").color(Color32::GRAY));
            return;
        }
        let mut action = None;
        let accent = self.accent();
        for (i, t) in tracks.iter().enumerate() {
            let rect =
                egui::Rect::from_min_size(ui.cursor().min, egui::vec2(ui.available_width(), 48.0));
            if !ui.is_rect_visible(rect) {
                ui.add_space(48.0 + ui.spacing().item_spacing.y);
                continue;
            }
            let current = self.current.as_ref().is_some_and(|c| c.id == t.id);
            let fav = self.settings.favorites.iter().any(|f| f.id == t.id);
            let thumbnail = self.track_thumbnail(&t.cover);
            let palette = themes::find(&self.settings.theme_id);
            let fill = theme_color(if current { &palette.raised } else if i % 2 == 0 { &palette.surface } else { &palette.sidebar });
            ui.push_id(i, |ui| {
                egui::Frame::new()
                    .fill(fill)
                    .corner_radius(8)
                    .inner_margin(8)
                    .show(ui, |ui| {
                        ui.horizontal(|ui| {
                            if let Some(texture) = thumbnail {
                                ui.image((texture.id(), egui::vec2(36.0, 36.0)));
                            } else {
                                let (rect, _) = ui.allocate_exact_size(egui::vec2(36.0, 36.0), egui::Sense::hover());
                                ui.painter().rect_filled(rect, 6, Color32::from_rgb(44, 58, 68));
                                ui.painter().text(rect.center(), egui::Align2::CENTER_CENTER, "♪",
                                    egui::FontId::proportional(17.0), accent);
                            }
                            if ui
                                .add_sized(
                                    [32.0, 32.0],
                                    egui::Button::new(
                                        RichText::new(
                                            if current && self.playback == Playback::Playing {
                                                "Ⅱ"
                                            } else {
                                                "▶"
                                            },
                                        )
                                        .color(accent),
                                    ),
                                )
                                .clicked()
                            {
                                action = Some(RowAction::Play(i));
                            }
                            ui.vertical(|ui| {
                                let title = ui.label(
                                    RichText::new(&t.title)
                                        .size(15.0)
                                        .strong()
                                        .color(if current { accent } else { theme_color(&palette.text) }),
                                );
                                if title.double_clicked() {
                                    action = Some(RowAction::Play(i));
                                }
                                ui.label(RichText::new(format!("{} · {}", t.artist,
                                    if t.source == "yandex" { "Яндекс" } else if t.source == "vk" { "VK" } else { "Радио" }))
                                    .size(12.0).color(theme_color(&palette.muted)));
                            });
                            ui.with_layout(
                                egui::Layout::right_to_left(egui::Align::Center),
                                |ui| {
                                    if ui
                                        .small_button(if fav { "♥" } else { "♡" })
                                        .on_hover_text("Избранное")
                                        .clicked()
                                    {
                                        action = Some(RowAction::Favorite(i));
                                    }
                                    if ui.small_button("+").on_hover_text("В очередь").clicked()
                                    {
                                        action = Some(RowAction::Enqueue(i));
                                    }
                                    if t.source == "yandex"
                                        && ui
                                            .small_button("Я")
                                            .on_hover_text("Лайк в Яндекс Музыке")
                                            .clicked()
                                    {
                                        action = Some(RowAction::Like(i));
                                    }
                                    if t.source == "vk" {
                                        if ui
                                            .small_button("VK")
                                            .on_hover_text("Добавить в музыку VK")
                                            .clicked()
                                        {
                                            action = Some(RowAction::VkAdd(i));
                                        }
                                        if ui
                                            .small_button("↓")
                                            .on_hover_text("Сохранить аудио")
                                            .clicked()
                                        {
                                            action = Some(RowAction::Save(i));
                                        }
                                    }
                                    ui.label(
                                        RichText::new(if t.live {
                                            "LIVE".into()
                                        } else if t.duration > 0.0 {
                                            clock(t.duration)
                                        } else {
                                            String::new()
                                        })
                                        .color(Color32::GRAY)
                                        .size(12.0),
                                    );
                                },
                            );
                        });
                    });
            });
        }
        match action {
            Some(RowAction::Play(i)) => {
                if self.current.as_ref().is_some_and(|t| t.id == tracks[i].id) {
                    self.toggle();
                } else {
                    self.play(tracks[i].clone(), tracks);
                }
            }
            Some(RowAction::Favorite(i)) => {
                let t = tracks[i].clone();
                let saved = self.settings.favorites.iter().any(|x| x.id == t.id);
                let in_library = if t.source == "yandex" {
                    self.ym_library.iter().any(|x| x.id == t.id)
                } else {
                    self.vk_library.iter().any(|x| x.id == t.id)
                };
                if saved || in_library || !matches!(t.source.as_str(), "vk" | "yandex") {
                    self.favorite(&t);
                } else if !self.pending_album_favorites.insert(t.id.clone()) {
                    return;
                } else if t.source == "yandex" {
                    let dir = self.dir.clone();
                    self.task(move || {
                        let r = native_api::yandex_request(&dir, "like", json!({
                            "id": t.remote_id, "albumId": t.album_id, "liked": true
                        })).map(|_| ());
                        Message::AlbumFavorite(t, r)
                    });
                } else {
                    let token = self.vk_token.clone();
                    self.task(move || {
                        let r = native_api::vk_call(&token, "audio.add",
                            &[("audio_id", &t.remote_id), ("owner_id", &t.owner)]).map(|_| ());
                        Message::AlbumFavorite(t, r)
                    });
                }
            }
            Some(RowAction::Enqueue(i)) => {
                self.queue.push(tracks[i].clone());
                self.notice = "Добавлено в очередь".into();
            }
            Some(RowAction::Like(i)) => {
                let t = tracks[i].clone();
                let dir = self.dir.clone();
                let liked = !self.ym_library.iter().any(|x| x.id == t.id);
                self.task(move || {
                    Message::YandexLike(
                        native_api::yandex_request(
                            &dir,
                            "like",
                            json!({"id":t.remote_id,"albumId":t.album_id,"liked":liked}),
                        )
                        .map(|_| ()),
                    )
                });
            }
            Some(RowAction::VkAdd(i)) => {
                let t = tracks[i].clone();
                let token = self.vk_token.clone();
                self.task(move || {
                    let r = native_api::vk_call(
                        &token,
                        "audio.add",
                        &[("audio_id", &t.remote_id), ("owner_id", &t.owner)],
                    )
                    .map(|_| ());
                    Message::VkAdd(r)
                });
            }
            Some(RowAction::Save(i)) => {
                let t = tracks[i].clone();
                let token = self.vk_token.clone();
                let ext = if t.uri.contains(".m3u8") {
                    "aac"
                } else {
                    "mp3"
                };
                let name: String = format!("{} - {}.{ext}", t.artist, t.title)
                    .chars()
                    .map(|c| if "<>:\"/\\|?*".contains(c) { '_' } else { c })
                    .collect();
                if let Some(path) = rfd::FileDialog::new().set_file_name(name).save_file() {
                    self.task(move || {
                        let r = native_api::vk_refresh(&token, &t)
                            .or(Ok::<String, String>(t.uri.clone()))
                            .and_then(|uri| native_audio::save_audio(&uri, &path))
                            .map(|_| "Аудио сохранено".to_owned());
                        Message::Update(r)
                    });
                }
            }
            None => (),
        }
    }
    fn offline_page(&mut self, ui: &mut egui::Ui) {
        ui.heading("Музыка на устройстве");
        ui.label("Добавьте свой MP3 или привяжите его к текущему треку VK или Яндекса.");
        let current = self.current.clone().filter(|t| matches!(t.source.as_str(), "vk" | "yandex"));
        ui.horizontal(|ui| {
            let import = ui.button("Добавить MP3").clicked();
            let link = ui.add_enabled(current.is_some(), egui::Button::new("Привязать к треку")).clicked();
            if import || link {
                if let Some(path) = rfd::FileDialog::new().add_filter("MP3", &["mp3"]).pick_file() {
                    let result = offline::import(&path, if link { current.as_ref() } else { None });
                    self.notice = result.err().unwrap_or_else(|| "MP3 сохранён на устройстве".into());
                    self.offline_items = offline::entries();
                }
            }
        });
        ui.separator();
        let items = self.offline_items.clone();
        let tracks: Vec<_> = items.iter().filter_map(offline::as_track).collect();
        for item in &items {
            ui.horizontal(|ui| {
                ui.label(format!("{}{}", item.artist, if item.artist.is_empty() { item.title.clone() } else { format!(" — {}", item.title) }));
                if ui.button("Слушать").clicked() {
                    if let Some(t) = offline::as_track(item) { self.play(t, tracks.clone()); }
                }
                if ui.button("Экспорт MP3").clicked() {
                    let name: String = format!("{} - {}.mp3", item.artist, item.title).chars()
                        .map(|c| if "<>:\"/\\|?*".contains(c) { '_' } else { c }).collect();
                    if let Some(dest) = rfd::FileDialog::new().set_file_name(name).save_file() {
                        self.notice = match offline::file(item).and_then(|src| fs::copy(src, dest).map_err(|e| e.to_string())) {
                            Ok(_) => "MP3 экспортирован".into(), Err(e) => format!("Ошибка экспорта: {e}"),
                        };
                    }
                }
                let confirming = self.offline_delete.as_deref() == Some(&item.key);
                if ui.button(if confirming { "Подтвердить удаление" } else { "Удалить" }).clicked() {
                    if confirming {
                        self.notice = offline::remove(item).err().unwrap_or_else(|| "Файл удалён".into());
                        self.offline_items = offline::entries();
                        self.offline_delete = None;
                    } else { self.offline_delete = Some(item.key.clone()); }
                }
            });
        }
    }

    fn settings_page(&mut self, ui: &mut egui::Ui) {
        ui.heading("Настройки");
        ui.add_space(12.0);
        ui.label(RichText::new("Аккаунты").strong().size(18.0));
        egui::Frame::group(ui.style()).show(ui, |ui| {
            ui.horizontal(|ui| {
                ui.label(if self.vk_token.is_empty() { "VK • не подключён" } else { "VK • подключён" });
                if self.vk_token.is_empty() {
                    if ui.button("Подключить VK").clicked() { self.vk_form = !self.vk_form; }
                } else if ui.button("Отключить VK").clicked() {
                    self.vk_token.clear(); self.vk_library.clear(); self.settings.vk_disconnected = true;
                    let _ = fs::remove_file(self.dir.join("native_vk_token.txt")); self.save();
                }
            });
            if self.vk_form {
                ui.label("Войдите в VK и вставьте адрес возврата или токен.");
                if ui.button("Открыть вход VK").clicked() {
                    open_url("https://oauth.vk.com/authorize?client_id=6463690&scope=1073737727&redirect_uri=https://oauth.vk.com/blank.html&display=page&response_type=token&revoke=1");
                }
                ui.horizontal(|ui| {
                    ui.add(egui::TextEdit::singleline(&mut self.vk_input).password(true).hint_text("Адрес или токен"));
                    if ui.button("Подключить").clicked() { self.vk_connect(); }
                });
            }
            ui.separator();
            let connected = native_api::yandex_request(&self.dir,"session",Value::Null).map(|v| v["connected"] == true).unwrap_or(false);
            ui.horizontal(|ui| {
                ui.label(if connected { "Яндекс Музыка • подключена" } else { "Яндекс Музыка • не подключена" });
                if connected {
                    if ui.button("Отключить").clicked() {
                        let _ = native_api::yandex_request(&self.dir,"disconnect",json!({}));
                        self.ym_library.clear();
                        self.ym_collections.clear();
                        self.ym_collection = None;
                        self.ym_collection_tracks.clear();
                        self.ym_collections_loaded = false;
                        self.ym_collection_seq += 1;
                    }
                } else if ui.button("Войти через Яндекс").clicked() && !self.device_busy { self.device_start(); }
            });
            if !self.device_code.is_empty() {
                ui.label(RichText::new(format!("Код подтверждения  {}",self.device_code)).size(20.0).strong());
                ui.horizontal(|ui| {
                    if ui.button("Открыть браузер").clicked() {
                        let dir = self.dir.clone(); self.task(move || Message::Like(native_api::yandex_request(&dir,"device/open",json!({})).map(|_| ())));
                    }
                    if ui.button("Отмена").clicked() { self.device_cancel(); }
                });
            }
        });
        ui.add_space(16.0);
        ui.label(RichText::new("Внешний вид").strong().size(18.0));
        ui.label("Выберите палитру. Оформление применяется сразу.");
        ui.add_space(6.0);
        ui.horizontal_wrapped(|ui| {
            for palette in themes::palettes() {
                let selected = self.settings.theme_id == palette.id;
                let label = RichText::new(format!("●  {}\n    {}", palette.name, palette.description))
                    .color(theme_color(&palette.accent));
                let button = egui::Button::new(label).min_size(egui::vec2(144.0, 48.0))
                    .fill(theme_color(if selected { &palette.raised } else { &palette.surface }))
                    .stroke(egui::Stroke::new(1.0_f32, theme_color(if selected { &palette.accent } else { &palette.raised })));
                if ui.add(button).clicked() {
                    self.settings.theme_id = palette.id.clone();
                    self.save();
                }
            }
        });
        ui.add_space(16.0);
        ui.label(RichText::new("Эквалайзер").strong().size(18.0));
        let mut eq_changed = false;
        ui.horizontal(|ui| {
            if ui.button("Сброс").clicked() {
                self.settings.equalizer = [0.0; 10];
                eq_changed = true;
            }
            if ui.button("Бас").clicked() {
                self.settings.equalizer = [6.0, 5.0, 4.0, 2.0, 0.0, 0.0, 0.0, 0.0, 1.0, 1.0];
                eq_changed = true;
            }
            if ui.button("Рок").clicked() {
                self.settings.equalizer = [4.0, 3.0, 1.0, -1.0, -2.0, 0.0, 2.0, 4.0, 4.0, 3.0];
                eq_changed = true;
            }
            if ui.button("Вокал").clicked() {
                self.settings.equalizer = [-2.0, -1.0, 0.0, 2.0, 4.0, 4.0, 3.0, 1.0, 0.0, -1.0];
                eq_changed = true;
            }
        });
        ui.horizontal(|ui| {
            for (i, label) in [
                "31", "63", "125", "250", "500", "1k", "2k", "4k", "8k", "16k",
            ]
            .iter()
            .enumerate()
            {
                ui.vertical(|ui| {
                    if ui
                        .add(
                            egui::Slider::new(&mut self.settings.equalizer[i], -12.0..=12.0)
                                .vertical()
                                .show_value(false),
                        )
                        .changed()
                    {
                        eq_changed = true;
                    }
                    ui.label(*label);
                });
            }
        });
        if eq_changed {
            let _ = self
                .audio_tx
                .send(AudioCommand::Equalizer(self.settings.equalizer));
            self.save();
        }
        ui.add_space(12.0);
        ui.label(RichText::new("Устройство вывода").strong().size(18.0));
        let old_device = self.settings.output_device.clone();
        egui::ComboBox::from_id_salt("output-device")
            .selected_text(if old_device.is_empty() {
                "По умолчанию"
            } else {
                &old_device
            })
            .show_ui(ui, |ui| {
                ui.selectable_value(
                    &mut self.settings.output_device,
                    String::new(),
                    "По умолчанию",
                );
                for d in &self.output_devices {
                    ui.selectable_value(&mut self.settings.output_device, d.clone(), d);
                }
            });
        if old_device != self.settings.output_device {
            let _ = self
                .audio_tx
                .send(AudioCommand::Device(self.settings.output_device.clone()));
            if self.playback == Playback::Playing {
                self.pending_seek = Some(self.position);
                if let Some(t) = self.current.clone() {
                    self.resolve(t);
                }
            }
            self.save();
        }
        if ui.small_button("Обновить устройства").clicked() {
            self.output_devices = Self::list_devices();
        }
        ui.add_space(14.0);
        if ui
            .checkbox(&mut self.settings.discord, "Показывать музыку в Discord")
            .changed()
        {
            self.discord_config.write().unwrap().enabled = self.settings.discord;
            discord::notify_signal(&self.discord_signal);
            self.save();
        }
        ui.separator();
        ui.heading("Обновления MP (MEX PLAYER)");
        if ui.button("История изменений").clicked() { self.log_open = true; }
        if ui.checkbox(&mut self.settings.auto_updates, "Загружать и устанавливать автоматически").changed() {
            if !self.settings.auto_updates { self.update_deadline = None; }
            else if self.update_ready { self.update_deadline = Some(Instant::now() + Duration::from_secs(30)); }
            else if self.update_available && !self.update_busy { self.prepare_update(); }
            self.save();
        }
        ui.label("Автоустановка начнётся после остановки воспроизведения.");
        if ui.add_enabled(!self.update_busy, egui::Button::new("Проверить обновления")).clicked() {
            self.check_updates();
        }
        if self.update_available && !self.update_ready &&
            ui.add_enabled(!self.update_busy, egui::Button::new("Загрузить обновление")).clicked() {
            self.prepare_update();
        }
        if self.update_ready && ui.button("Установить и перезапустить").clicked() {
            self.update_deadline = Some(Instant::now());
        }
        if self.update_deadline.is_some() && ui.button("Отложить установку").clicked() {
            self.update_deadline = None;
        }
        if ui.button("Открыть релизы на GitHub").clicked() {
            open_url("https://github.com/Mextrim/MP/releases");
        }
        ui.label(format!(
            "Прослушиваний в этой версии: {}",
            self.settings.listen_counts.values().sum::<u64>()
        ));
    }
    fn footer(&mut self, ui: &mut egui::Ui) {
        let accent = self.accent();
        ui.horizontal(|ui| {
            if let Some(texture) = &self.cover {
                ui.image((texture.id(), egui::vec2(62.0, 62.0)));
            } else {
                logo(ui, 62.0, accent);
            }
            ui.vertical(|ui| {
                ui.set_min_width(180.0);
                if let Some(t) = &self.current {
                    ui.label(RichText::new(&t.title).size(17.0).strong());
                    ui.label(RichText::new(&t.artist).color(Color32::GRAY));
                } else {
                    ui.label(RichText::new("Ничего не играет").strong());
                }
            });
            ui.separator();
            if ui
                .button(if self.shuffle {
                    "Перемешать ✓"
                } else {
                    "Перемешать"
                })
                .clicked()
            {
                self.shuffle = !self.shuffle;
            }
            if ui.button("◀").clicked() {
                self.next(true);
            }
            if ui
                .add_sized(
                    [42.0, 32.0],
                    egui::Button::new(
                        RichText::new(if self.playback == Playback::Playing {
                            "Ⅱ"
                        } else {
                            "▶"
                        })
                        .color(accent),
                    ),
                )
                .clicked()
            {
                self.toggle();
            }
            if ui.button("▶|").clicked() {
                self.next(false);
            }
            if ui
                .button(if self.repeat {
                    "Повтор ✓"
                } else {
                    "Повтор"
                })
                .clicked()
            {
                self.repeat = !self.repeat;
            }
            ui.with_layout(egui::Layout::right_to_left(egui::Align::Center), |ui| {
                if ui
                    .add(
                        egui::Slider::new(&mut self.settings.volume, 0.0..=1.0)
                            .show_value(false)
                            .text("Громкость"),
                    )
                    .changed()
                {
                    let _ = self
                        .audio_tx
                        .send(AudioCommand::Volume(self.settings.volume));
                    self.save();
                }
            });
        });
        let duration = self.current.as_ref().map(|t| t.duration).unwrap_or(0.0);
        ui.horizontal(|ui| {
            ui.label(clock(self.position));
            let mut pos = self.position;
            let slider = ui
                .add_enabled_ui(duration > 0.0, |ui| {
                    ui.add_sized(
                        [(ui.available_width() - 55.0).max(80.0), 18.0],
                        egui::Slider::new(&mut pos, 0.0..=duration.max(0.01)).show_value(false),
                    )
                })
                .inner;
            if slider.changed() && duration > 0.0 {
                self.position = pos;
                let _ = self
                    .audio_tx
                    .send(AudioCommand::Seek(Duration::from_secs_f64(pos.max(0.0))));
            }
            ui.label(clock(duration));
        });
    }
    fn widget_page(&mut self, ui: &mut egui::Ui) {
        ui.heading("Виджет для OBS");
        ui.label("Добавьте источник «Браузер» в OBS и вставьте адрес виджета.");
        if !self.widget_available {
            ui.colored_label(
                Color32::LIGHT_RED,
                "Порт 37457 занят. Перезапустите плеер после освобождения порта.",
            );
        }
        ui.add_space(12.0);
        ui.horizontal_wrapped(|ui| {
            for (i, name) in native_widget::STYLES.iter().enumerate() {
                if ui
                    .selectable_label(self.settings.widget_style == i, *name)
                    .clicked()
                {
                    self.settings.widget_style = i;
                    self.save();
                }
            }
        });
        let url = format!(
            "http://127.0.0.1:37457/widget?style={}",
            self.settings.widget_style.min(9)
        );
        ui.add_space(10.0);
        ui.monospace(&url);
        if ui.button("Скопировать адрес").clicked() {
            ui.ctx().copy_text(url);
        }
        ui.label("Размер источника в OBS — 480 × 110.");
    }
}

impl eframe::App for App {
    fn update(&mut self, ctx: &egui::Context, _: &mut eframe::Frame) {
        self.handle_messages(ctx);
        if self.settings.auto_updates && self.last_update_check.elapsed() >= Duration::from_secs(6 * 60 * 60) {
            self.check_updates();
        }
        if self.update_deadline.is_some_and(|at| Instant::now() >= at)
            && matches!(self.playback, Playback::Stopped | Playback::Paused) {
            self.update_deadline = None;
            if let Err(error) = updater::install() {
                self.notice = format!("Не удалось установить обновление: {error}");
            }
        }
        if let Some(img) = self.pending_cover.take() {
            self.cover = Some(ctx.load_texture("current-cover", img, egui::TextureOptions::LINEAR));
        }
        let mut style = (*ctx.style()).clone();
        let palette = themes::find(&self.settings.theme_id);
        style.visuals = if palette.light { egui::Visuals::light() } else { egui::Visuals::dark() };
        style.visuals.panel_fill = theme_color(&palette.bg);
        style.visuals.window_fill = theme_color(&palette.surface);
        style.visuals.extreme_bg_color = theme_color(&palette.input);
        style.visuals.faint_bg_color = theme_color(&palette.sidebar);
        style.visuals.override_text_color = Some(theme_color(&palette.text));
        style.visuals.hyperlink_color = theme_color(&palette.accent);
        style.visuals.selection.bg_fill = theme_color(&palette.raised);
        for widget in [&mut style.visuals.widgets.inactive, &mut style.visuals.widgets.hovered,
            &mut style.visuals.widgets.active, &mut style.visuals.widgets.open] {
            widget.bg_fill = theme_color(&palette.surface);
            widget.weak_bg_fill = theme_color(&palette.raised);
            widget.bg_stroke = egui::Stroke::new(1.0_f32, theme_color(&palette.raised));
            widget.fg_stroke = egui::Stroke::new(1.0_f32, theme_color(&palette.text));
        }
        style.visuals.selection.stroke = egui::Stroke::new(1.0_f32, self.accent());
        style.spacing.item_spacing = egui::vec2(8.0, 7.0);
        ctx.set_style(style);
        if self.log_open {
            let mut open = true;
            let mut done = false;
            egui::Window::new("Журнал изменений").open(&mut open).collapsible(false)
                .default_width(420.0).show(ctx, |ui| {
                    ui.colored_label(Color32::from_rgb(140, 164, 255), "MP · MEX PLAYER");
                    egui::ScrollArea::vertical().max_height(380.0).show(ui, |ui| {
                        let mut entries = update_log::history();
                        if let Some(entry) = self.available_log.clone() {
                            entries.retain(|e| e.version != entry.version);
                            entries.insert(0, entry);
                        }
                        for entry in entries {
                            egui::Frame::group(ui.style()).show(ui, |ui| {
                                ui.heading(format!("v{}", entry.version));
                                if entry.sections.is_empty() { ui.label("Описание не опубликовано."); }
                                for section in entry.sections {
                                    ui.colored_label(self.accent(), section.title);
                                    for item in section.items { ui.label(format!("• {item}")); }
                                }
                            });
                            ui.add_space(8.0);
                        }
                    });
                    done = ui.button("Понятно").clicked();
                });
            if !open || done {
                self.log_open = false;
                self.settings.last_log_version = env!("CARGO_PKG_VERSION").into();
                App::save(self);
            }
        }
        if !ctx.wants_keyboard_input() {
            if ctx.input(|i| i.key_pressed(egui::Key::Space)) {
                self.toggle();
            }
            if ctx.input(|i| i.key_pressed(egui::Key::ArrowRight)) {
                self.next(false);
            }
            if ctx.input(|i| i.key_pressed(egui::Key::ArrowLeft)) {
                self.next(true);
            }
            if ctx.input(|i| i.modifiers.ctrl && i.key_pressed(egui::Key::F)) {
                self.page = Page::Search;
            }
        }
        egui::TopBottomPanel::bottom("player")
            .min_height(104.0)
            .show(ctx, |ui| {
                ui.add_space(8.0);
                self.footer(ui);
            });
        egui::SidePanel::left("sidebar")
            .exact_width(212.0)
            .show(ctx, |ui| self.sidebar(ui));
        egui::CentralPanel::default().show(ctx, |ui| {
            ui.add_space(8.0);
            self.search_bar(ui);
            if !self.notice.is_empty() {
                ui.horizontal(|ui| {
                    ui.label(RichText::new(&self.notice).color(self.accent()));
                    if ui.small_button("×").clicked() {
                        self.notice.clear();
                    }
                });
            }
            egui::ScrollArea::vertical()
                .id_salt(self.page as u8)
                .show(ui, |ui| match self.page {
                    Page::Home => self.home(ui),
                    Page::Search => {
                        ui.heading("Результаты поиска");
                        ui.horizontal(|ui| {
                            for source in ["Все", "VK", "Яндекс"] {
                                if ui
                                    .selectable_label(self.search_source == source, source)
                                    .clicked()
                                {
                                    self.search_source = source.into();
                                    self.search();
                                }
                            }
                        });
                        let mut list = self.results.clone();
                        list.extend(self.vk_results.clone());
                        list.extend(self.ym_results.clone());
                        self.track_list(ui, list);
                    }
                    Page::Vk | Page::Yandex => {
                        let vk = self.page == Page::Vk;
                        ui.heading(if vk {
                            "VK Музыка"
                        } else {
                            "Яндекс Музыка"
                        });
                        let connected = if vk {
                            !self.vk_token.is_empty()
                        } else {
                            native_api::yandex_request(&self.dir, "session", Value::Null)
                                .map(|v| v["connected"] == true)
                                .unwrap_or(false)
                        };
                        if !connected {
                            ui.label("Подключите аккаунт в настройках.");
                            if ui.button("Настройки входа").clicked() {
                                self.page = Page::Settings;
                            }
                        } else {
                            if vk {
                                ui.horizontal(|ui| {
                                    for view in ["Коллекция", "Плейлисты"]
                                    {
                                        if ui.selectable_label(self.vk_view == view, view).clicked()
                                        {
                                            self.vk_view = view.into();
                                            let token = self.vk_token.clone();
                                            if view == "Плейлисты" {
                                                self.task(move || {
                                                    Message::Playlists(native_api::vk_playlists(
                                                        &token,
                                                    ))
                                                });
                                            }
                                        }
                                    }
                                });
                                if self.vk_view == "Плейлисты" {
                                    for p in self.vk_playlists.clone() {
                                        if ui
                                            .button(format!("{}  ·  {} треков", p.title, p.count))
                                            .clicked()
                                        {
                                            self.vk_view = p.title.clone();
                                            let token = self.vk_token.clone();
                                            self.task(move || {
                                                Message::Library(
                                                    "vk-view".into(),
                                                    native_api::vk_playlist_tracks(&token, &p),
                                                )
                                            });
                                        }
                                    }
                                } else {
                                    if ui.button("Обновить").clicked() {
                                        if self.vk_view == "Коллекция" {
                                            self.load_library("vk");
                                        }
                                    }
                                    self.track_list(
                                        ui,
                                        if self.vk_view == "Коллекция" {
                                            self.vk_library.clone()
                                        } else {
                                            self.vk_view_tracks.clone()
                                        },
                                    );
                                }
                            } else {
                                if !self.ym_collections_loaded { self.load_yandex_collections(); }
                                if let Some(item) = self.ym_collection.clone() {
                                    if ui.button("← К коллекции").clicked() {
                                        self.ym_collection_seq += 1;
                                        self.ym_collection = None;
                                        self.ym_collection_loading = false;
                                    } else {
                                        ui.heading(item["title"].as_str().unwrap_or("Коллекция"));
                                        ui.label(item["artist"].as_str().unwrap_or(""));
                                        ui.horizontal(|ui| {
                                            let play = ui.button("Слушать").clicked();
                                            let shuffle = ui.button("Перемешать").clicked();
                                            if play || shuffle {
                                                let list = self.ym_collection_tracks.clone();
                                                self.shuffle = shuffle;
                                                let index = if shuffle && !list.is_empty() {
                                                    (std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH)
                                                        .unwrap_or_default().subsec_nanos() as usize) % list.len()
                                                } else { 0 };
                                                if let Some(first) = list.get(index).cloned() { self.play(first, list); }
                                            }
                                        });
                                        if self.ym_collection_loading { ui.spinner(); }
                                        else { self.track_list(ui, self.ym_collection_tracks.clone()); }
                                    }
                                } else {
                                    if ui.button("Обновить коллекцию").clicked() {
                                        self.load_library("yandex");
                                        self.load_yandex_collections();
                                    }
                                    ui.heading("Альбомы и плейлисты");
                                    ui.horizontal_wrapped(|ui| {
                                        for item in self.ym_collections.clone() {
                                            let kind = if item["type"] == "album" { "Альбом" } else { "Плейлист" };
                                            let title = item["title"].as_str().unwrap_or(kind);
                                            if ui.button(format!("{title} · {kind}")).clicked() {
                                                self.open_yandex_collection(item);
                                            }
                                        }
                                    });
                                    ui.separator();
                                    ui.heading("Мне нравится");
                                    self.track_list(ui, self.ym_library.clone());
                                }
                            }
                        }
                    }
                    Page::Radio => {
                        ui.heading("Радио и миксы");
                        self.track_list(ui, self.radio.clone());
                    }
                    Page::Favorites => {
                        ui.heading("Избранное");
                        self.track_list(ui, self.settings.favorites.clone());
                    }
                    Page::Queue => {
                        ui.heading("Очередь");
                        if ui.button("Очистить очередь").clicked() {
                            self.queue = self.current.clone().into_iter().collect();
                            self.index = 0;
                        }
                        self.track_list(ui, self.queue.clone());
                    }
                    Page::Offline => self.offline_page(ui),
                    Page::Widget => self.widget_page(ui),
                    Page::Settings => self.settings_page(ui),
                });
        });
        ctx.request_repaint_after(Duration::from_millis(100));
    }
}

fn main() -> eframe::Result<()> {
    if updater::handle_helper() { return Ok(()); }
    updater::clean_old_updates();
    let options = eframe::NativeOptions {
        viewport: egui::ViewportBuilder::default()
            .with_inner_size([1100.0, 740.0])
            .with_min_inner_size([760.0, 500.0]),
        ..Default::default()
    };
    eframe::run_native(
        "MP (MEX PLAYER)",
        options,
        Box::new(|cc| Ok(Box::new(App::new(cc)))),
    )
}
