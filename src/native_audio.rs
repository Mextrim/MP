use rodio::{Decoder, OutputStream, Sink, Source};
use std::{
    fs::{self, File},
    io::{self, Read, Seek, SeekFrom, Write},
    sync::{
        mpsc::{self, Receiver, Sender},
        Arc, Mutex, RwLock,
    },
    thread,
    time::Duration,
};
use symphonia::core::{
    audio::{SampleBuffer, SignalSpec},
    codecs::{Decoder as Codec, DecoderOptions, CODEC_TYPE_NULL},
    errors::Error as SymError,
    formats::{FormatOptions, FormatReader},
    io::{MediaSource, MediaSourceStream},
    meta::MetadataOptions,
    probe::Hint,
};

pub enum Command {
    Play { uri: String, live: bool },
    Pause,
    Resume,
    Stop,
    Seek(Duration),
    Volume(f32),
    Equalizer([f32; 10]),
    Device(String),
    Ready(u64, Box<dyn Source<Item = f32> + Send>),
    Failed(u64, String),
}
#[derive(Debug)]
pub enum Event {
    Loading,
    Playing(Option<f64>),
    Paused,
    Position(f64),
    Ended,
    Error(String),
}

// A bounded buffer keeps network reads off the audio callback.
struct BufferedStream {
    rx: Receiver<Vec<u8>>,
    chunk: Vec<u8>,
    offset: usize,
}
impl Read for BufferedStream {
    fn read(&mut self, out: &mut [u8]) -> io::Result<usize> {
        while self.offset == self.chunk.len() {
            match self.rx.recv() {
                Ok(chunk) => {
                    self.chunk = chunk;
                    self.offset = 0;
                }
                Err(_) => return Ok(0),
            }
        }
        let n = out.len().min(self.chunk.len() - self.offset);
        out[..n].copy_from_slice(&self.chunk[self.offset..self.offset + n]);
        self.offset += n;
        Ok(n)
    }
}
struct LiveMedia(Mutex<BufferedStream>);
impl Read for LiveMedia {
    fn read(&mut self, b: &mut [u8]) -> io::Result<usize> {
        self.0.get_mut().unwrap().read(b)
    }
}
impl Seek for LiveMedia {
    fn seek(&mut self, _: SeekFrom) -> io::Result<u64> {
        Err(io::Error::new(io::ErrorKind::Unsupported, "live stream"))
    }
}
impl MediaSource for LiveMedia {
    fn is_seekable(&self) -> bool {
        false
    }
    fn byte_len(&self) -> Option<u64> {
        None
    }
}

struct LiveSource {
    format: Box<dyn FormatReader>,
    codec: Box<dyn Codec>,
    track: u32,
    spec: SignalSpec,
    samples: SampleBuffer<f32>,
    offset: usize,
}
impl LiveSource {
    fn new(media: LiveMedia, ext: &str) -> Result<Self, String> {
        let stream = MediaSourceStream::new(Box::new(media), Default::default());
        let mut hint = Hint::new();
        if !ext.is_empty() {
            hint.with_extension(ext);
        }
        let mut format = symphonia::default::get_probe()
            .format(
                &hint,
                stream,
                &FormatOptions::default(),
                &MetadataOptions::default(),
            )
            .map_err(|e| e.to_string())?
            .format;
        let track = format
            .tracks()
            .iter()
            .find(|t| t.codec_params.codec != CODEC_TYPE_NULL)
            .ok_or("Аудиодорожка не найдена")?;
        let id = track.id;
        let mut codec = symphonia::default::get_codecs()
            .make(&track.codec_params, &DecoderOptions::default())
            .map_err(|e| e.to_string())?;
        loop {
            let packet = format.next_packet().map_err(|e| e.to_string())?;
            if packet.track_id() != id {
                continue;
            }
            if let Ok(decoded) = codec.decode(&packet) {
                let spec = *decoded.spec();
                let mut samples = SampleBuffer::<f32>::new(decoded.capacity() as u64, spec);
                samples.copy_interleaved_ref(decoded);
                return Ok(Self {
                    format,
                    codec,
                    track: id,
                    spec,
                    samples,
                    offset: 0,
                });
            }
        }
    }
}
impl Iterator for LiveSource {
    type Item = f32;
    fn next(&mut self) -> Option<f32> {
        while self.offset >= self.samples.samples().len() {
            let packet = self.format.next_packet().ok()?;
            if packet.track_id() != self.track {
                continue;
            }
            match self.codec.decode(&packet) {
                Ok(decoded) => {
                    if *decoded.spec() != self.spec || decoded.capacity() > self.samples.capacity()
                    {
                        self.spec = *decoded.spec();
                        self.samples = SampleBuffer::new(decoded.capacity() as u64, self.spec);
                    }
                    self.samples.copy_interleaved_ref(decoded);
                    self.offset = 0;
                }
                Err(SymError::DecodeError(_)) => continue,
                Err(_) => return None,
            }
        }
        let value = self.samples.samples()[self.offset];
        self.offset += 1;
        Some(value)
    }
}
impl Source for LiveSource {
    fn current_frame_len(&self) -> Option<usize> {
        None
    }
    fn channels(&self) -> u16 {
        self.spec.channels.count() as u16
    }
    fn sample_rate(&self) -> u32 {
        self.spec.rate
    }
    fn total_duration(&self) -> Option<Duration> {
        None
    }
}

fn network_reader(uri: &str) -> Result<Box<dyn Read + Send>, String> {
    if uri.contains(".m3u8") {
        return Ok(Box::new(HlsReader::new(uri)?));
    }
    let response = ureq::get(uri)
        .header("User-Agent", "MexPlayer/2.0")
        .call()
        .map_err(|e| e.to_string())?;
    Ok(Box::new(response.into_body().into_reader()))
}
pub fn save_audio(uri: &str, path: &std::path::Path) -> Result<(), String> {
    let mut reader = network_reader(uri)?;
    let mut output = File::create(path).map_err(|e| e.to_string())?;
    let bytes = io::copy(&mut reader, &mut output).map_err(|e| e.to_string())?;
    if bytes == 0 {
        return Err("Пустой аудиопоток".into());
    }
    Ok(())
}

fn prepare(uri: &str, live: bool) -> Result<Box<dyn Source<Item = f32> + Send>, String> {
    if live && (uri.starts_with("https://") || uri.starts_with("http://")) {
        let (tx, rx) = mpsc::sync_channel(24);
        let uri_owned = uri.to_owned();
        thread::spawn(move || {
            if let Ok(mut reader) = network_reader(&uri_owned) {
                let mut buf = vec![0; 8192];
                loop {
                    match reader.read(&mut buf) {
                        Ok(0) | Err(_) => break,
                        Ok(n) => {
                            if tx.send(buf[..n].to_vec()).is_err() {
                                break;
                            }
                        }
                    }
                }
            }
        });
        let ext = if uri.contains(".m3u8") || uri.contains(".aac") {
            "aac"
        } else {
            "mp3"
        };
        let media = LiveMedia(Mutex::new(BufferedStream {
            rx,
            chunk: Vec::new(),
            offset: 0,
        }));
        return Ok(Box::new(LiveSource::new(media, ext)?));
    }
    let file = if uri.starts_with("https://") || uri.starts_with("http://") {
        use std::hash::{Hash, Hasher};
        let mut hash = std::collections::hash_map::DefaultHasher::new();
        uri.hash(&mut hash);
        let dir = std::env::temp_dir().join("mexplayer-native-cache");
        fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
        let path = dir.join(format!("{:016x}.audio", hash.finish()));
        if !path.is_file() {
            let part = dir.join(format!(
                "{:016x}-{}.part",
                hash.finish(),
                std::process::id()
            ));
            let mut reader = network_reader(uri)?.take(256 * 1024 * 1024);
            let mut output = File::create(&part).map_err(|e| e.to_string())?;
            let size = io::copy(&mut reader, &mut output).map_err(|e| e.to_string())?;
            output.flush().map_err(|e| e.to_string())?;
            drop(output);
            if size < 128 {
                let _ = fs::remove_file(&part);
                return Err("Пустой аудиопоток".into());
            }
            fs::rename(&part, &path).map_err(|e| e.to_string())?;
        }
        File::open(path).map_err(|e| e.to_string())?
    } else {
        File::open(uri).map_err(|e| e.to_string())?
    };
    let decoder = if uri.contains(".m3u8") {
        Decoder::new_aac(io::BufReader::new(file))
    } else {
        Decoder::new(io::BufReader::new(file))
    }
    .map_err(|e| e.to_string())?;
    Ok(Box::new(decoder.convert_samples::<f32>()))
}

pub fn start() -> (Sender<Command>, Receiver<Event>) {
    let (tx, rx) = mpsc::channel::<Command>();
    let (events, event_rx) = mpsc::channel();
    let worker_tx = tx.clone();
    thread::spawn(move || {
        let stream = OutputStream::try_default();
        let Ok((mut output, mut handle)) = stream else {
            let _ = events.send(Event::Error("Не найдено устройство вывода звука".into()));
            return;
        };
        let mut sink: Option<Sink> = None;
        let mut generation = 0u64;
        let mut volume = 0.8;
        let equalizer = Arc::new(RwLock::new([0.0; 10]));
        let mut tick = 0;
        loop {
            match rx.recv_timeout(Duration::from_millis(100)) {
                Ok(Command::Play { uri, live }) => {
                    generation = generation.wrapping_add(1);
                    if let Some(s) = sink.take() {
                        s.stop();
                    }
                    let _ = events.send(Event::Loading);
                    let tx = worker_tx.clone();
                    let id = generation;
                    thread::spawn(move || {
                        let cmd = match prepare(&uri, live) {
                            Ok(source) => Command::Ready(id, source),
                            Err(e) => Command::Failed(id, e),
                        };
                        let _ = tx.send(cmd);
                    });
                }
                Ok(Command::Ready(id, source)) if id == generation => {
                    match Sink::try_new(&handle) {
                        Ok(s) => {
                            s.set_volume(volume);
                            let duration = source.total_duration().map(|d| d.as_secs_f64());
                            s.append(Equalized::new(source, equalizer.clone()));
                            sink = Some(s);
                            let _ = events.send(Event::Playing(duration));
                        }
                        Err(e) => {
                            let _ = events.send(Event::Error(e.to_string()));
                        }
                    }
                }
                Ok(Command::Failed(id, e)) if id == generation => {
                    let _ = events.send(Event::Error(e));
                }
                Ok(Command::Pause) => {
                    if let Some(s) = &sink {
                        s.pause();
                        let _ = events.send(Event::Paused);
                    }
                }
                Ok(Command::Resume) => {
                    if let Some(s) = &sink {
                        s.play();
                        let _ = events.send(Event::Playing(None));
                    }
                }
                Ok(Command::Stop) => {
                    generation = generation.wrapping_add(1);
                    if let Some(s) = sink.take() {
                        s.stop();
                    }
                }
                Ok(Command::Seek(pos)) => {
                    if let Some(s) = &sink {
                        let _ = s.try_seek(pos);
                    }
                }
                Ok(Command::Volume(v)) => {
                    volume = v.clamp(0.0, 1.0);
                    if let Some(s) = &sink {
                        s.set_volume(volume);
                    }
                }
                Ok(Command::Equalizer(gains)) => {
                    *equalizer.write().unwrap() = gains;
                }
                Ok(Command::Device(name)) => {
                    use rodio::cpal::traits::{DeviceTrait, HostTrait};
                    let new_stream = if name.is_empty() {
                        OutputStream::try_default()
                    } else {
                        let host = rodio::cpal::default_host();
                        let device = host.output_devices().ok().and_then(|mut ds| {
                            ds.find(|d| d.name().ok().as_deref() == Some(&name))
                        });
                        match device {
                            Some(d) => OutputStream::try_from_device(&d),
                            None => {
                                let _ = events
                                    .send(Event::Error("Устройство вывода не найдено".into()));
                                continue;
                            }
                        }
                    };
                    match new_stream {
                        Ok((new_output, new_handle)) => {
                            if let Some(s) = sink.take() {
                                s.stop();
                            }
                            handle = new_handle;
                            output = new_output;
                        }
                        Err(e) => {
                            let _ = events.send(Event::Error(e.to_string()));
                        }
                    }
                }
                Ok(_) | Err(mpsc::RecvTimeoutError::Timeout) => (),
                Err(mpsc::RecvTimeoutError::Disconnected) => break,
            }
            tick += 1;
            if tick >= 5 {
                tick = 0;
                if let Some(s) = &sink {
                    if s.empty() {
                        sink = None;
                        let _ = events.send(Event::Ended);
                    } else {
                        let _ = events.send(Event::Position(s.get_pos().as_secs_f64()));
                    }
                }
            }
        }
        drop(output);
    });
    (tx, event_rx)
}

const BANDS: [f32; 10] = [
    31.25, 62.5, 125.0, 250.0, 500.0, 1000.0, 2000.0, 4000.0, 8000.0, 16000.0,
];
#[derive(Clone, Copy, Default)]
struct Filter {
    b0: f32,
    b1: f32,
    b2: f32,
    a1: f32,
    a2: f32,
}
fn peaking_filter(freq: f32, gain: f32, rate: u32) -> Filter {
    let a = 10.0_f32.powf(gain.clamp(-12.0, 12.0) / 40.0);
    let w = 2.0 * std::f32::consts::PI * freq.min(rate as f32 * 0.45) / rate.max(1) as f32;
    let alpha = w.sin() / 2.0;
    let a0 = 1.0 + alpha / a;
    Filter {
        b0: (1.0 + alpha * a) / a0,
        b1: -2.0 * w.cos() / a0,
        b2: (1.0 - alpha * a) / a0,
        a1: -2.0 * w.cos() / a0,
        a2: (1.0 - alpha / a) / a0,
    }
}
struct Equalized {
    source: Box<dyn Source<Item = f32> + Send>,
    gains: Arc<RwLock<[f32; 10]>>,
    last: [f32; 10],
    filters: [Filter; 10],
    state: Vec<[[f32; 2]; 10]>,
    channel: usize,
    check: usize,
    bypass: bool,
}
impl Equalized {
    fn new(source: Box<dyn Source<Item = f32> + Send>, gains: Arc<RwLock<[f32; 10]>>) -> Self {
        let channels = source.channels().max(1) as usize;
        Self {
            source,
            gains,
            last: [f32::NAN; 10],
            filters: [Filter::default(); 10],
            state: vec![[[0.0; 2]; 10]; channels],
            channel: 0,
            check: 0,
            bypass: true,
        }
    }
}
impl Iterator for Equalized {
    type Item = f32;
    fn next(&mut self) -> Option<f32> {
        let mut sample = self.source.next()?;
        if self.check == 0 {
            let gains = *self.gains.read().unwrap();
            if gains != self.last {
                self.last = gains;
                self.bypass = gains.iter().all(|g| g.abs() < 0.01);
                for i in 0..10 {
                    self.filters[i] = peaking_filter(BANDS[i], gains[i], self.source.sample_rate());
                }
                self.state.fill([[0.0; 2]; 10]);
            }
        }
        self.check = (self.check + 1) % 1024;
        let ch = self.channel % self.state.len();
        self.channel = (ch + 1) % self.state.len();
        if !self.bypass {
            for i in 0..10 {
                let f = self.filters[i];
                let s = &mut self.state[ch][i];
                let y = f.b0 * sample + s[0];
                s[0] = f.b1 * sample - f.a1 * y + s[1];
                s[1] = f.b2 * sample - f.a2 * y;
                sample = y;
            }
        }
        Some(sample.clamp(-1.0, 1.0))
    }
}
impl Source for Equalized {
    fn current_frame_len(&self) -> Option<usize> {
        self.source.current_frame_len()
    }
    fn channels(&self) -> u16 {
        self.source.channels()
    }
    fn sample_rate(&self) -> u32 {
        self.source.sample_rate()
    }
    fn total_duration(&self) -> Option<Duration> {
        self.source.total_duration()
    }
    fn try_seek(&mut self, pos: Duration) -> Result<(), rodio::source::SeekError> {
        self.state.fill([[0.0; 2]; 10]);
        self.source.try_seek(pos)
    }
}

// HLS media playlists, including AES-128 encrypted audio segments.
struct HlsReader {
    url: url::Url,
    segments: Vec<(String, Option<(String, [u8; 16])>)>,
    index: usize,
    data: io::Cursor<Vec<u8>>,
    ended: bool,
    audio_pid: Option<u16>,
}
impl HlsReader {
    fn new(uri: &str) -> Result<Self, String> {
        let url = url::Url::parse(uri).map_err(|e| e.to_string())?;
        let mut h = Self {
            url,
            segments: vec![],
            index: 0,
            data: io::Cursor::new(vec![]),
            ended: false,
            audio_pid: None,
        };
        h.reload()?;
        Ok(h)
    }
    fn reload(&mut self) -> Result<(), String> {
        let text = ureq::get(self.url.as_str())
            .call()
            .map_err(|e| e.to_string())?
            .into_body()
            .read_to_string()
            .map_err(|e| e.to_string())?;
        let lines: Vec<&str> = text.lines().map(str::trim).collect();
        if lines.iter().any(|l| l.starts_with("#EXT-X-STREAM-INF")) {
            let next = lines
                .iter()
                .find(|l| !l.is_empty() && !l.starts_with('#'))
                .ok_or("Пустой HLS")?;
            self.url = self.url.join(next).map_err(|e| e.to_string())?;
            return self.reload();
        }
        let mut seq = lines
            .iter()
            .find_map(|l| {
                l.strip_prefix("#EXT-X-MEDIA-SEQUENCE:")?
                    .parse::<u64>()
                    .ok()
            })
            .unwrap_or(0);
        let mut key: Option<String> = None;
        let mut iv: Option<[u8; 16]> = None;
        let mut segments = Vec::new();
        for line in lines {
            if let Some(attrs) = line.strip_prefix("#EXT-X-KEY:") {
                if attrs.contains("METHOD=NONE") {
                    key = None;
                    iv = None;
                } else if attrs.contains("METHOD=AES-128") {
                    let uri = attrs
                        .split("URI=\"")
                        .nth(1)
                        .and_then(|s| s.split('"').next())
                        .ok_or("Нет ключа HLS")?;
                    key = Some(self.url.join(uri).map_err(|e| e.to_string())?.to_string());
                    iv = attrs
                        .split("IV=0x")
                        .nth(1)
                        .and_then(|s| hex_iv(s.split(',').next().unwrap_or("")));
                } else {
                    return Err("Неподдерживаемое шифрование HLS".into());
                }
            } else if line == "#EXT-X-ENDLIST" {
                self.ended = true;
            } else if !line.is_empty() && !line.starts_with('#') {
                let uri = self.url.join(line).map_err(|e| e.to_string())?.to_string();
                let encryption = key.as_ref().map(|k| {
                    let mut implicit = [0u8; 16];
                    implicit[8..].copy_from_slice(&seq.to_be_bytes());
                    (k.clone(), iv.unwrap_or(implicit))
                });
                segments.push((uri, encryption));
                seq += 1;
            }
        }
        self.segments = segments;
        Ok(())
    }
}
fn hex_iv(s: &str) -> Option<[u8; 16]> {
    if s.len() != 32 || !s.bytes().all(|b| b.is_ascii_hexdigit()) {
        return None;
    }
    let mut out = [0; 16];
    for (i, b) in out.iter_mut().enumerate() {
        *b = u8::from_str_radix(&s[i * 2..i * 2 + 2], 16).ok()?;
    }
    Some(out)
}
#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn iv_validation() {
        assert_eq!(hex_iv("00000000000000000000000000000001").unwrap()[15], 1);
        assert!(hex_iv("неверный ключ").is_none());
    }
    #[test]
    fn flat_eq_is_unity() {
        let f = peaking_filter(1000.0, 0.0, 44100);
        assert!((f.b0 - 1.0).abs() < 0.00001);
        assert!((f.b1 - f.a1).abs() < 0.00001);
        assert!((f.b2 - f.a2).abs() < 0.00001);
    }
    #[test]
    fn ignores_non_ts_data() {
        assert!(extract_ts_audio(&[0; 188], &mut None).is_empty());
    }
}
fn fetch_bytes(uri: &str) -> io::Result<Vec<u8>> {
    let r = ureq::get(uri).call().map_err(io::Error::other)?;
    let mut data = Vec::new();
    r.into_body()
        .into_reader()
        .take(32 * 1024 * 1024)
        .read_to_end(&mut data)?;
    Ok(data)
}
impl Read for HlsReader {
    fn read(&mut self, buf: &mut [u8]) -> io::Result<usize> {
        loop {
            let n = self.data.read(buf)?;
            if n > 0 {
                return Ok(n);
            }
            if self.index >= self.segments.len() {
                if self.ended {
                    return Ok(0);
                }
                thread::sleep(Duration::from_secs(3));
                let last = self.segments.last().map(|s| s.0.clone());
                self.reload().map_err(io::Error::other)?;
                self.index = last
                    .and_then(|uri| self.segments.iter().position(|s| s.0 == uri))
                    .map(|i| i + 1)
                    .unwrap_or(0);
                continue;
            }
            let (uri, key) = &self.segments[self.index];
            let mut data = fetch_bytes(uri)?;
            if let Some((key_url, iv)) = key {
                use cbc::cipher::{block_padding::Pkcs7, BlockDecryptMut, KeyIvInit};
                let key = fetch_bytes(key_url)?;
                let decryptor = cbc::Decryptor::<aes::Aes128>::new_from_slices(&key, iv)
                    .map_err(io::Error::other)?;
                data = decryptor
                    .decrypt_padded_vec_mut::<Pkcs7>(&data)
                    .map_err(|_| io::Error::other("HLS decryption failed"))?;
            }
            if data.first() == Some(&0x47) && data.len() >= 188 {
                data = extract_ts_audio(&data, &mut self.audio_pid);
            }
            self.index += 1;
            self.data = io::Cursor::new(data);
        }
    }
}
fn extract_ts_audio(data: &[u8], audio_pid: &mut Option<u16>) -> Vec<u8> {
    let mut out = Vec::new();
    for packet in data.chunks_exact(188) {
        if packet[0] != 0x47 {
            continue;
        }
        let pid = ((packet[1] as u16 & 0x1f) << 8) | packet[2] as u16;
        let start = packet[1] & 0x40 != 0;
        let control = (packet[3] >> 4) & 3;
        if control == 0 || control == 2 {
            continue;
        }
        let mut offset = 4;
        if control == 3 {
            offset += 1 + packet[4] as usize;
        }
        if offset >= 188 {
            continue;
        }
        let payload = &packet[offset..];
        if start
            && payload.len() >= 9
            && payload[..3] == [0, 0, 1]
            && ((0xc0..=0xdf).contains(&payload[3]) || payload[3] == 0xbd)
        {
            *audio_pid = Some(pid);
            let header = 9 + payload[8] as usize;
            if header < payload.len() {
                out.extend_from_slice(&payload[header..]);
            }
        } else if *audio_pid == Some(pid) && !start {
            out.extend_from_slice(payload);
        }
    }
    out
}
