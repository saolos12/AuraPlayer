use crate::audio::fft::SpectrumAnalyzer;
use crate::config::sub_cache_dir;
use crate::models::{AudioFormatInfo, PlaybackState, Track, TrackSource};
use cpal::traits::{DeviceTrait, HostTrait, StreamTrait};
use cpal::{SampleFormat, Stream, StreamConfig};
use crossbeam_channel::{bounded, unbounded, Receiver, Sender};
use lofty::file::TaggedFileExt;
use sha2::{Digest, Sha256};
use std::collections::VecDeque;
use std::fs::{self, File};
use std::io::{Read, Seek, SeekFrom};
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, AtomicU32, AtomicU64, Ordering};
use std::sync::{Arc, Mutex};
use std::thread;
use std::time::{Duration, Instant};
use symphonia::core::audio::SampleBuffer;
use symphonia::core::codecs::{Decoder, DecoderOptions, CODEC_TYPE_NULL};
use symphonia::core::errors::Error as SymphError;
use symphonia::core::formats::{FormatOptions, FormatReader, SeekMode, SeekTo};
use symphonia::core::io::{MediaSource, MediaSourceStream};
use symphonia::core::meta::MetadataOptions;
use symphonia::core::probe::Hint;
use symphonia::core::units::Time;
use tauri::{AppHandle, Emitter};

enum AudioCmd {
    PlayTrack {
        track: Track,
        resolved_path: Option<PathBuf>,
        live_url: Option<String>,
    },
    PreloadNext(Option<PathBuf>),
    Pause,
    Resume,
    Stop,
    Seek(u64),
    SetVolume(f32),
    SetLufs(bool),
    SetExclusive(bool),
    SetCompanionMode(bool),
    Shutdown,
}

#[derive(Clone)]
pub struct AudioEngineHandle {
    tx: Sender<AudioCmd>,
    state: Arc<Mutex<PlaybackState>>,
}

impl AudioEngineHandle {
    pub fn spawn(
        app: AppHandle,
        initial_volume: f32,
        initial_lufs: bool,
        initial_exclusive: bool,
    ) -> Self {
        let (tx, rx) = unbounded::<AudioCmd>();
        let state = Arc::new(Mutex::new(PlaybackState {
            track: None,
            is_playing: false,
            position_ms: 0,
            duration_ms: 0,
            volume: initial_volume.clamp(0.0, 1.0),
            lufs_enabled: initial_lufs,
            exclusive_mode: initial_exclusive,
            companion_mode: false,
            format_info: None,
            buffering: false,
            error: None,
        }));
        let state_bg = Arc::clone(&state);
        thread::spawn(move || {
            run_audio_thread(app, rx, state_bg);
        });
        Self { tx, state }
    }

    pub fn state_snapshot(&self) -> PlaybackState {
        self.state.lock().map(|s| s.clone()).unwrap_or(PlaybackState {
            track: None,
            is_playing: false,
            position_ms: 0,
            duration_ms: 0,
            volume: 0.85,
            lufs_enabled: true,
            exclusive_mode: false,
            companion_mode: false,
            format_info: None,
            buffering: false,
            error: None,
        })
    }

    pub fn play_local_or_cached(&self, track: Track, resolved_path: Option<PathBuf>, live_url: Option<String>) {
        let _ = self.tx.send(AudioCmd::PlayTrack {
            track,
            resolved_path,
            live_url,
        });
    }

    pub fn preload_next(&self, path: Option<PathBuf>) {
        let _ = self.tx.send(AudioCmd::PreloadNext(path));
    }

    pub fn pause(&self) {
        let _ = self.tx.send(AudioCmd::Pause);
    }

    pub fn resume(&self) {
        let _ = self.tx.send(AudioCmd::Resume);
    }

    pub fn stop(&self) {
        let _ = self.tx.send(AudioCmd::Stop);
    }

    pub fn seek(&self, ms: u64) {
        let _ = self.tx.send(AudioCmd::Seek(ms));
    }

    pub fn set_volume(&self, vol: f32) {
        let _ = self.tx.send(AudioCmd::SetVolume(vol.clamp(0.0, 1.0)));
    }

    pub fn set_lufs(&self, enabled: bool) {
        let _ = self.tx.send(AudioCmd::SetLufs(enabled));
    }

    pub fn set_exclusive(&self, enabled: bool) {
        let _ = self.tx.send(AudioCmd::SetExclusive(enabled));
    }

    pub fn set_companion_mode(&self, enabled: bool) {
        let _ = self.tx.send(AudioCmd::SetCompanionMode(enabled));
    }

    pub fn shutdown(&self) {
        let _ = self.tx.send(AudioCmd::Shutdown);
    }

    pub fn set_buffering_track(&self, track: Track) {
        if let Ok(mut s) = self.state.lock() {
            s.track = Some(track);
            s.buffering = true;
            s.error = None;
            s.is_playing = false;
            s.position_ms = 0;
        }
    }

    pub fn set_error(&self, err: String) {
        if let Ok(mut s) = self.state.lock() {
            s.buffering = false;
            s.error = Some(err);
        }
    }
}

/// Download remote audio into cache so Symphonia can seek cleanly and inspect real codec/FLAC tags.
pub async fn download_stream_to_cache(url: &str, hint_ext: Option<&str>) -> Result<PathBuf, String> {
    let mut hasher = Sha256::new();
    hasher.update(url.as_bytes());
    let key = hex::encode(hasher.finalize());
    let dir = sub_cache_dir("stream-cache");

    // Check existing cached file with any extension.
    if let Ok(entries) = fs::read_dir(&dir) {
        for entry in entries.flatten() {
            let name = entry.file_name().to_string_lossy().to_string();
            if name.starts_with(&key[..24]) {
                let p = entry.path();
                if let Ok(meta) = fs::metadata(&p) {
                    if meta.len() > 16_384 {
                        return Ok(p);
                    }
                }
            }
        }
    }

    let client = reqwest::Client::builder()
        .timeout(Duration::from_secs(90))
        .user_agent("AuraPlayer/0.1 (Windows)")
        .build()
        .map_err(|e| e.to_string())?;

    let resp = client
        .get(url)
        .send()
        .await
        .map_err(|e| format!("Error al conectar con el stream: {e}"))?;

    if !resp.status().is_success() {
        return Err(format!("El servidor respondió HTTP {}", resp.status()));
    }

    let ct = resp
        .headers()
        .get(reqwest::header::CONTENT_TYPE)
        .and_then(|v| v.to_str().ok())
        .unwrap_or("")
        .to_lowercase();

    let ext = hint_ext
        .map(|s| s.trim_start_matches('.').to_lowercase())
        .filter(|s| !s.is_empty())
        .unwrap_or_else(|| {
            if ct.contains("flac") || url.to_lowercase().contains(".flac") {
                "flac".to_string()
            } else if ct.contains("wav") || url.to_lowercase().contains(".wav") {
                "wav".to_string()
            } else if ct.contains("ogg") || ct.contains("vorbis") || url.to_lowercase().contains(".ogg") {
                "ogg".to_string()
            } else if ct.contains("mp4") || ct.contains("m4a") || ct.contains("aac") {
                "m4a".to_string()
            } else {
                "mp3".to_string()
            }
        });

    let target = dir.join(format!("{}.{}", &key[..24], ext));
    let tmp = dir.join(format!("{}.{}.part", &key[..24], ext));
    let bytes = resp.bytes().await.map_err(|e| format!("Error descargando audio: {e}"))?;
    if bytes.len() < 4096 {
        return Err("El stream recibido está vacío o es inválido.".to_string());
    }
    fs::write(&tmp, &bytes).map_err(|e| e.to_string())?;
    let _ = fs::rename(&tmp, &target);
    trim_stream_cache(&dir, 400 * 1024 * 1024);
    Ok(target)
}

fn trim_stream_cache(dir: &Path, max_bytes: u64) {
    let mut files: Vec<(PathBuf, u64, std::time::SystemTime)> = Vec::new();
    let mut total = 0u64;
    if let Ok(rd) = fs::read_dir(dir) {
        for e in rd.flatten() {
            let p = e.path();
            if p.extension().and_then(|x| x.to_str()) == Some("part") {
                continue;
            }
            if let Ok(m) = e.metadata() {
                let len = m.len();
                let t = m.modified().unwrap_or(std::time::UNIX_EPOCH);
                total += len;
                files.push((p, len, t));
            }
        }
    }
    if total <= max_bytes {
        return;
    }
    files.sort_by_key(|f| f.2);
    for (p, len, _) in files {
        if total <= max_bytes {
            break;
        }
        if fs::remove_file(&p).is_ok() {
            total = total.saturating_sub(len);
        }
    }
}

struct LiveStreamReader {
    rx: Receiver<Vec<u8>>,
    buf: Vec<u8>,
    pos: usize,
    eof: bool,
}

impl Read for LiveStreamReader {
    fn read(&mut self, out: &mut [u8]) -> std::io::Result<usize> {
        while self.pos >= self.buf.len() {
            if self.eof {
                return Ok(0);
            }
            match self.rx.recv_timeout(Duration::from_secs(12)) {
                Ok(chunk) if !chunk.is_empty() => {
                    self.buf = chunk;
                    self.pos = 0;
                }
                Ok(_) => {}
                Err(_) => {
                    self.eof = true;
                    return Ok(0);
                }
            }
        }
        let avail = self.buf.len() - self.pos;
        let n = avail.min(out.len());
        out[..n].copy_from_slice(&self.buf[self.pos..self.pos + n]);
        self.pos += n;
        Ok(n)
    }
}

impl Seek for LiveStreamReader {
    fn seek(&mut self, _pos: SeekFrom) -> std::io::Result<u64> {
        Err(std::io::Error::new(std::io::ErrorKind::Unsupported, "live stream"))
    }
}

impl MediaSource for LiveStreamReader {
    fn is_seekable(&self) -> bool {
        false
    }
    fn byte_len(&self) -> Option<u64> {
        None
    }
}

struct DecodedTrack {
    format: Box<dyn FormatReader>,
    decoder: Box<dyn Decoder>,
    track_id: u32,
    src_sr: u32,
    src_ch: usize,
    duration_ms: u64,
    format_info: AudioFormatInfo,
    lufs_gain_db: f32,
    is_live: bool,
    played_frames: u64,
}

struct SharedOutput {
    ring: Arc<Mutex<VecDeque<f32>>>,
    playing: Arc<AtomicBool>,
    volume_bits: Arc<AtomicU32>,
    lufs_gain_bits: Arc<AtomicU32>,
    lufs_enabled: Arc<AtomicBool>,
    out_sr: u32,
    out_ch: usize,
    device_name: String,
    _stream: Stream,
}

struct ResamplerState {
    prev_l: f32,
    prev_r: f32,
    frac: f64,
}

impl Default for ResamplerState {
    fn default() -> Self {
        Self {
            prev_l: 0.0,
            prev_r: 0.0,
            frac: 0.0,
        }
    }
}

fn read_replaygain_db(path: &Path) -> Option<f32> {
    let tagged = lofty::probe::Probe::open(path).ok()?.read().ok()?;
    for tag in tagged.tags() {
        for item in tag.items() {
            let k = format!("{:?}", item.key()).to_uppercase();
            if k.contains("REPLAYGAIN") && k.contains("TRACK") && k.contains("GAIN") {
                if let Some(val) = item.value().text() {
                    let clean = val.trim().trim_end_matches("dB").trim_end_matches("db").trim();
                    if let Ok(db) = clean.parse::<f32>() {
                        // Target -14 LUFS vs ReplayGain's -18 LUFS reference (+4 dB).
                        return Some((db + 4.0).clamp(-12.0, 9.0));
                    }
                }
            }
        }
    }
    None
}

fn codec_display_name(codec_type: symphonia::core::codecs::CodecType, ext: &str) -> (String, bool) {
    use symphonia::core::codecs::*;
    match codec_type {
        CODEC_TYPE_FLAC => ("FLAC".to_string(), true),
        CODEC_TYPE_ALAC => ("ALAC".to_string(), true),
        CODEC_TYPE_PCM_S16LE
        | CODEC_TYPE_PCM_S24LE
        | CODEC_TYPE_PCM_S32LE
        | CODEC_TYPE_PCM_F32LE
        | CODEC_TYPE_PCM_F64LE
        | CODEC_TYPE_PCM_S16BE
        | CODEC_TYPE_PCM_S24BE => ("WAV/PCM".to_string(), true),
        CODEC_TYPE_MP3 => ("MP3".to_string(), false),
        CODEC_TYPE_AAC => ("AAC".to_string(), false),
        CODEC_TYPE_VORBIS => ("OGG Vorbis".to_string(), false),
        CODEC_TYPE_OPUS => ("Opus".to_string(), false),
        _ => {
            let e = ext.to_uppercase();
            let lossless = matches!(e.as_str(), "FLAC" | "WAV" | "ALAC" | "AIFF");
            (if e.is_empty() { "Audio".to_string() } else { e }, lossless)
        }
    }
}

fn open_file_decoder(path: &Path, output_device: &str, exclusive: bool) -> Result<DecodedTrack, String> {
    let file = File::open(path).map_err(|e| format!("No se pudo abrir el archivo: {e}"))?;
    let file_len = file.metadata().ok().map(|m| m.len()).unwrap_or(0);
    let mss = MediaSourceStream::new(Box::new(file), Default::default());
    let mut hint = Hint::new();
    let ext = path
        .extension()
        .and_then(|e| e.to_str())
        .unwrap_or("")
        .to_lowercase();
    if !ext.is_empty() {
        hint.with_extension(&ext);
    }

    let probed = symphonia::default::get_probe()
        .format(
            &hint,
            mss,
            &FormatOptions {
                enable_gapless: true,
                ..Default::default()
            },
            &MetadataOptions::default(),
        )
        .map_err(|e| format!("Formato de audio no compatible: {e}"))?;

    let format = probed.format;
    let track = format
        .tracks()
        .iter()
        .find(|t| t.codec_params.codec != CODEC_TYPE_NULL)
        .ok_or_else(|| "El archivo no contiene pista de audio.".to_string())?;

    let params = &track.codec_params;
    let track_id = track.id;
    let src_sr = params.sample_rate.unwrap_or(44_100);
    let src_ch = params.channels.map(|c| c.count()).unwrap_or(2).max(1);
    let bit_depth = params.bits_per_sample;
    let duration_ms = match (params.n_frames, params.time_base) {
        (Some(frames), Some(_)) => frames.saturating_mul(1000) / (src_sr as u64).max(1),
        (Some(frames), None) => frames.saturating_mul(1000) / (src_sr as u64).max(1),
        _ => 0,
    };

    let (codec_name, lossless) = codec_display_name(params.codec, &ext);
    let bitrate_kbps = if duration_ms > 1000 && file_len > 0 {
        Some(((file_len * 8) / duration_ms) as u32)
    } else {
        None
    };

    let decoder = symphonia::default::get_codecs()
        .make(params, &DecoderOptions::default())
        .map_err(|e| format!("No se pudo inicializar el decodificador: {e}"))?;

    let lufs_gain_db = read_replaygain_db(path).unwrap_or(0.0);

    let format_info = AudioFormatInfo {
        codec: codec_name,
        sample_rate: src_sr,
        bit_depth,
        bitrate_kbps,
        channels: src_ch as u32,
        lossless,
        output_mode: if exclusive {
            "WASAPI Exclusive".to_string()
        } else {
            "WASAPI Shared".to_string()
        },
        lufs_gain_db,
        output_device: output_device.to_string(),
    };

    Ok(DecodedTrack {
        format,
        decoder,
        track_id,
        src_sr,
        src_ch,
        duration_ms,
        format_info,
        lufs_gain_db,
        is_live: false,
        played_frames: 0,
    })
}

fn open_live_decoder(url: &str, output_device: &str, stop_flag: Arc<AtomicBool>) -> Result<DecodedTrack, String> {
    let (tx, rx) = bounded::<Vec<u8>>(48);
    let url_owned = url.to_string();

    thread::spawn(move || {
        let rt = match tokio::runtime::Builder::new_current_thread()
            .enable_all()
            .build()
        {
            Ok(r) => r,
            Err(_) => return,
        };
        rt.block_on(async move {
            use futures_util::StreamExt;
            let client = match reqwest::Client::builder()
                .user_agent("AuraPlayer/0.1")
                .timeout(Duration::from_secs(3600))
                .build()
            {
                Ok(c) => c,
                Err(_) => return,
            };
            let resp = match client.get(&url_owned).send().await {
                Ok(r) if r.status().is_success() => r,
                _ => return,
            };
            let mut stream = resp.bytes_stream();
            while let Some(item) = stream.next().await {
                if stop_flag.load(Ordering::Relaxed) {
                    break;
                }
                match item {
                    Ok(chunk) => {
                        if tx.send(chunk.to_vec()).is_err() {
                            break;
                        }
                    }
                    Err(_) => break,
                }
            }
        });
    });

    let reader = LiveStreamReader {
        rx,
        buf: Vec::new(),
        pos: 0,
        eof: false,
    };
    let mss = MediaSourceStream::new(Box::new(reader), Default::default());
    let mut hint = Hint::new();
    let lower = url.to_lowercase();
    if lower.contains(".ogg") || lower.contains("ogg") {
        hint.with_extension("ogg");
    } else if lower.contains("aac") {
        hint.with_extension("aac");
    } else {
        hint.with_extension("mp3");
    }

    let probed = symphonia::default::get_probe()
        .format(&hint, mss, &FormatOptions::default(), &MetadataOptions::default())
        .map_err(|e| format!("No se pudo abrir radio en vivo: {e}"))?;
    let format = probed.format;
    let track = format
        .tracks()
        .iter()
        .find(|t| t.codec_params.codec != CODEC_TYPE_NULL)
        .ok_or_else(|| "La emisora no envió stream de audio válido.".to_string())?;
    let params = &track.codec_params;
    let track_id = track.id;
    let src_sr = params.sample_rate.unwrap_or(44_100);
    let src_ch = params.channels.map(|c| c.count()).unwrap_or(2).max(1);
    let bit_depth = params.bits_per_sample;
    let (codec_name, lossless) = codec_display_name(params.codec, "");
    let decoder = symphonia::default::get_codecs()
        .make(params, &DecoderOptions::default())
        .map_err(|e| format!("Error iniciando decodificador de radio: {e}"))?;

    Ok(DecodedTrack {
        format,
        decoder,
        track_id,
        src_sr,
        src_ch,
        duration_ms: 0,
        format_info: AudioFormatInfo {
            codec: codec_name,
            sample_rate: src_sr,
            bit_depth,
            bitrate_kbps: None,
            channels: src_ch as u32,
            lossless,
            output_mode: "WASAPI Shared".to_string(),
            lufs_gain_db: 0.0,
            output_device: output_device.to_string(),
        },
        lufs_gain_db: 0.0,
        is_live: true,
        played_frames: 0,
    })
}

fn build_output_stream(
    preferred_sr: Option<u32>,
    _exclusive: bool,
    playing: Arc<AtomicBool>,
    volume_bits: Arc<AtomicU32>,
    lufs_gain_bits: Arc<AtomicU32>,
    lufs_enabled: Arc<AtomicBool>,
) -> Result<SharedOutput, String> {
    let host = cpal::default_host();
    let device = host
        .default_output_device()
        .ok_or_else(|| "No hay dispositivo de salida de audio disponible.".to_string())?;
    let device_name = device.name().unwrap_or_else(|_| "Default Output".to_string());
    let supported = device
        .default_output_config()
        .map_err(|e| format!("Error leyendo configuración de salida: {e}"))?;

    let sample_format = supported.sample_format();
    let mut cfg: StreamConfig = supported.config();
    if let Some(sr) = preferred_sr {
        // Match sample rate if supported by device configs.
        if let Ok(configs) = device.supported_output_configs() {
            for c in configs {
                if c.channels() == cfg.channels
                    && c.min_sample_rate().0 <= sr
                    && c.max_sample_rate().0 >= sr
                {
                    cfg.sample_rate = cpal::SampleRate(sr);
                    break;
                }
            }
        }
    }

    let out_sr = cfg.sample_rate.0;
    let out_ch = cfg.channels as usize;
    let ring: Arc<Mutex<VecDeque<f32>>> = Arc::new(Mutex::new(VecDeque::with_capacity(out_sr as usize * out_ch * 2)));
    let ring_cb = Arc::clone(&ring);
    let playing_cb = Arc::clone(&playing);
    let vol_cb = Arc::clone(&volume_bits);
    let lufs_cb = Arc::clone(&lufs_gain_bits);
    let lufs_on_cb = Arc::clone(&lufs_enabled);

    let err_fn = |err| {
        eprintln!("AuraPlayer audio output error: {err}");
    };

    let apply_gain = move |sample: f32| -> f32 {
        let vol = f32::from_bits(vol_cb.load(Ordering::Relaxed));
        let lufs_lin = if lufs_on_cb.load(Ordering::Relaxed) {
            10.0_f32.powf(f32::from_bits(lufs_cb.load(Ordering::Relaxed)) / 20.0)
        } else {
            1.0
        };
        let s = sample * vol * lufs_lin;
        // Soft-knee limiter prevents harsh digital clipping.
        if s.abs() > 0.92 {
            s.signum() * (0.92 + 0.08 * ((s.abs() - 0.92) / 0.25).tanh())
        } else {
            s
        }
    };

    let stream = match sample_format {
        SampleFormat::F32 => device.build_output_stream(
            &cfg,
            move |data: &mut [f32], _| {
                if !playing_cb.load(Ordering::Relaxed) {
                    data.fill(0.0);
                    return;
                }
                if let Ok(mut q) = ring_cb.lock() {
                    for s in data.iter_mut() {
                        *s = q.pop_front().map(&apply_gain).unwrap_or(0.0);
                    }
                } else {
                    data.fill(0.0);
                }
            },
            err_fn,
            None,
        ),
        SampleFormat::I16 => device.build_output_stream(
            &cfg,
            move |data: &mut [i16], _| {
                if !playing_cb.load(Ordering::Relaxed) {
                    data.fill(0);
                    return;
                }
                if let Ok(mut q) = ring_cb.lock() {
                    for s in data.iter_mut() {
                        let v = q.pop_front().map(&apply_gain).unwrap_or(0.0).clamp(-1.0, 1.0);
                        *s = (v * i16::MAX as f32) as i16;
                    }
                } else {
                    data.fill(0);
                }
            },
            err_fn,
            None,
        ),
        SampleFormat::U16 => device.build_output_stream(
            &cfg,
            move |data: &mut [u16], _| {
                if !playing_cb.load(Ordering::Relaxed) {
                    data.fill(u16::MAX / 2);
                    return;
                }
                if let Ok(mut q) = ring_cb.lock() {
                    for s in data.iter_mut() {
                        let v = q.pop_front().map(&apply_gain).unwrap_or(0.0).clamp(-1.0, 1.0);
                        *s = ((v * 0.5 + 0.5) * u16::MAX as f32) as u16;
                    }
                } else {
                    data.fill(u16::MAX / 2);
                }
            },
            err_fn,
            None,
        ),
        _ => return Err("Formato de muestra de salida no soportado.".to_string()),
    }
    .map_err(|e| format!("Error abriendo stream de salida: {e}"))?;

    stream.play().map_err(|e| format!("Error iniciando salida de audio: {e}"))?;

    Ok(SharedOutput {
        ring,
        playing,
        volume_bits,
        lufs_gain_bits,
        lufs_enabled,
        out_sr,
        out_ch,
        device_name,
        _stream: stream,
    })
}

fn push_resampled(
    interleaved: &[f32],
    src_ch: usize,
    src_sr: u32,
    out_ch: usize,
    out_sr: u32,
    rs: &mut ResamplerState,
    dst: &mut Vec<f32>,
    mono_fft: &mut Vec<f32>,
) {
    let frames = interleaved.len() / src_ch.max(1);
    if frames == 0 {
        return;
    }
    let ratio = src_sr as f64 / out_sr.max(1) as f64;
    let get_lr = |f: usize| -> (f32, f32) {
        let base = f * src_ch;
        let l = interleaved[base];
        let r = if src_ch >= 2 { interleaved[base + 1] } else { l };
        (l, r)
    };

    if src_sr == out_sr {
        for f in 0..frames {
            let (l, r) = get_lr(f);
            mono_fft.push((l + r) * 0.5);
            if out_ch == 1 {
                dst.push((l + r) * 0.5);
            } else {
                dst.push(l);
                dst.push(r);
                for _ in 2..out_ch {
                    dst.push(0.0);
                }
            }
            rs.prev_l = l;
            rs.prev_r = r;
        }
        rs.frac = 0.0;
        return;
    }

    let mut pos = rs.frac;
    while pos < frames as f64 {
        let i0 = pos.floor() as isize;
        let t = (pos - pos.floor()) as f32;
        let (l0, r0) = if i0 < 0 {
            (rs.prev_l, rs.prev_r)
        } else {
            get_lr(i0 as usize)
        };
        let i1 = (i0 + 1).clamp(0, frames as isize - 1) as usize;
        let (l1, r1) = get_lr(i1);
        let l = l0 + (l1 - l0) * t;
        let r = r0 + (r1 - r0) * t;
        mono_fft.push((l + r) * 0.5);
        if out_ch == 1 {
            dst.push((l + r) * 0.5);
        } else {
            dst.push(l);
            dst.push(r);
            for _ in 2..out_ch {
                dst.push(0.0);
            }
        }
        pos += ratio;
    }
    rs.frac = pos - frames as f64;
    let (pl, pr) = get_lr(frames - 1);
    rs.prev_l = pl;
    rs.prev_r = pr;
}

fn run_audio_thread(app: AppHandle, rx: Receiver<AudioCmd>, state: Arc<Mutex<PlaybackState>>) {
    let playing = Arc::new(AtomicBool::new(false));
    let volume_bits = Arc::new(AtomicU32::new(
        state.lock().map(|s| s.volume).unwrap_or(0.85).to_bits(),
    ));
    let lufs_gain_bits = Arc::new(AtomicU32::new(0.0_f32.to_bits()));
    let lufs_enabled = Arc::new(AtomicBool::new(
        state.lock().map(|s| s.lufs_enabled).unwrap_or(true),
    ));
    let mut exclusive_mode = state.lock().map(|s| s.exclusive_mode).unwrap_or(false);
    let mut companion_mode = false;
    let mut live_stop_flag: Option<Arc<AtomicBool>> = None;

    let mut output: Option<SharedOutput> = build_output_stream(
        None,
        exclusive_mode,
        Arc::clone(&playing),
        Arc::clone(&volume_bits),
        Arc::clone(&lufs_gain_bits),
        Arc::clone(&lufs_enabled),
    )
    .ok();

    let mut current: Option<DecodedTrack> = None;
    let mut preloaded_path: Option<PathBuf> = None;
    let mut rs = ResamplerState::default();
    let mut analyzer = SpectrumAnalyzer::new(output.as_ref().map(|o| o.out_sr).unwrap_or(48_000));
    let mut last_state_emit = Instant::now();
    let mut last_spec_emit = Instant::now();
    let mut out_tmp: Vec<f32> = Vec::with_capacity(8192);
    let mut mono_tmp: Vec<f32> = Vec::with_capacity(4096);
    let mut eof_sent = false;
    let _played_counter = Arc::new(AtomicU64::new(0));

    let emit_state = |s: &Arc<Mutex<PlaybackState>>| {
        if let Ok(guard) = s.lock() {
            let _ = app.emit("audio:state", &*guard);
        }
    };

    loop {
        while let Ok(cmd) = rx.try_recv() {
            match cmd {
                AudioCmd::Shutdown => {
                    if let Some(f) = live_stop_flag.take() {
                        f.store(true, Ordering::Relaxed);
                    }
                    playing.store(false, Ordering::Relaxed);
                    return;
                }
                AudioCmd::PreloadNext(p) => {
                    preloaded_path = p;
                }
                AudioCmd::SetVolume(v) => {
                    volume_bits.store(v.to_bits(), Ordering::Relaxed);
                    if let Ok(mut s) = state.lock() {
                        s.volume = v;
                    }
                    emit_state(&state);
                }
                AudioCmd::SetLufs(en) => {
                    lufs_enabled.store(en, Ordering::Relaxed);
                    if let Ok(mut s) = state.lock() {
                        s.lufs_enabled = en;
                    }
                    emit_state(&state);
                }
                AudioCmd::SetExclusive(en) => {
                    exclusive_mode = en;
                    if let Ok(mut s) = state.lock() {
                        s.exclusive_mode = en;
                        let is_companion = s.companion_mode;
                        if let Some(ref mut fi) = s.format_info {
                            if !is_companion {
                                fi.output_mode = if en {
                                    "WASAPI Exclusive".to_string()
                                } else {
                                    "WASAPI Shared".to_string()
                                };
                            }
                        }
                    }
                    emit_state(&state);
                }
                AudioCmd::SetCompanionMode(en) => {
                    companion_mode = en;
                    if en {
                        if let Some(f) = live_stop_flag.take() {
                            f.store(true, Ordering::Relaxed);
                        }
                        playing.store(false, Ordering::Relaxed);
                        current = None;
                        if let Some(ref o) = output {
                            if let Ok(mut q) = o.ring.lock() {
                                q.clear();
                            }
                        }
                    }
                    if let Ok(mut s) = state.lock() {
                        s.companion_mode = en;
                        if en {
                            s.is_playing = false;
                        }
                    }
                    emit_state(&state);
                }
                AudioCmd::Pause => {
                    playing.store(false, Ordering::Relaxed);
                    if let Ok(mut s) = state.lock() {
                        s.is_playing = false;
                    }
                    emit_state(&state);
                }
                AudioCmd::Resume => {
                    if current.is_some() && !companion_mode {
                        playing.store(true, Ordering::Relaxed);
                        if let Ok(mut s) = state.lock() {
                            s.is_playing = true;
                        }
                        emit_state(&state);
                    }
                }
                AudioCmd::Stop => {
                    if let Some(f) = live_stop_flag.take() {
                        f.store(true, Ordering::Relaxed);
                    }
                    playing.store(false, Ordering::Relaxed);
                    current = None;
                    if let Some(ref o) = output {
                        if let Ok(mut q) = o.ring.lock() {
                            q.clear();
                        }
                    }
                    if let Ok(mut s) = state.lock() {
                        s.is_playing = false;
                        s.position_ms = 0;
                        s.buffering = false;
                    }
                    emit_state(&state);
                }
                AudioCmd::Seek(ms) => {
                    if let Some(ref mut dec) = current {
                        if !dec.is_live {
                            let secs = ms / 1000;
                            let frac = (ms % 1000) as f64 / 1000.0;
                            let time = Time::new(secs, frac);
                            if dec
                                .format
                                .seek(
                                    SeekMode::Accurate,
                                    SeekTo::Time {
                                        time,
                                        track_id: Some(dec.track_id),
                                    },
                                )
                                .is_ok()
                            {
                                dec.decoder.reset();
                                dec.played_frames = (ms as u128 * dec.src_sr as u128 / 1000) as u64;
                                if let Some(ref o) = output {
                                    if let Ok(mut q) = o.ring.lock() {
                                        q.clear();
                                    }
                                }
                                rs = ResamplerState::default();
                                if let Ok(mut s) = state.lock() {
                                    s.position_ms = ms;
                                }
                                emit_state(&state);
                            }
                        }
                    }
                }
                AudioCmd::PlayTrack {
                    track,
                    resolved_path,
                    live_url,
                } => {
                    if let Some(f) = live_stop_flag.take() {
                        f.store(true, Ordering::Relaxed);
                    }
                    playing.store(false, Ordering::Relaxed);
                    eof_sent = false;
                    companion_mode = false;
                    rs = ResamplerState::default();

                    let dev_name = output
                        .as_ref()
                        .map(|o| o.device_name.clone())
                        .unwrap_or_else(|| "Default Output".to_string());

                    let decoded_res = if let Some(url) = live_url {
                        let flag = Arc::new(AtomicBool::new(false));
                        live_stop_flag = Some(Arc::clone(&flag));
                        open_live_decoder(&url, &dev_name, flag)
                    } else if let Some(p) = resolved_path {
                        open_file_decoder(&p, &dev_name, exclusive_mode)
                    } else {
                        Err("No se encontró ruta de audio válida.".to_string())
                    };

                    match decoded_res {
                        Ok(dec) => {
                            // Rebuild output stream to match source sample rate when possible for cleaner fidelity.
                            let need_rebuild = output
                                .as_ref()
                                .map(|o| o.out_sr != dec.src_sr && !dec.is_live)
                                .unwrap_or(true);
                            if need_rebuild {
                                if let Ok(new_out) = build_output_stream(
                                    Some(dec.src_sr),
                                    exclusive_mode,
                                    Arc::clone(&playing),
                                    Arc::clone(&volume_bits),
                                    Arc::clone(&lufs_gain_bits),
                                    Arc::clone(&lufs_enabled),
                                ) {
                                    analyzer.set_sample_rate(new_out.out_sr);
                                    output = Some(new_out);
                                }
                            }
                            if let Some(ref o) = output {
                                if let Ok(mut q) = o.ring.lock() {
                                    q.clear();
                                }
                            }
                            lufs_gain_bits.store(dec.lufs_gain_db.to_bits(), Ordering::Relaxed);
                            let mut fi = dec.format_info.clone();
                            if let Some(ref o) = output {
                                fi.output_device = o.device_name.clone();
                            }
                            let dur = if dec.duration_ms > 0 {
                                dec.duration_ms
                            } else {
                                track.duration_ms
                            };
                            let mut updated_track = track.clone();
                            updated_track.duration_ms = dur;
                            updated_track.format_info = Some(fi.clone());
                            if updated_track.source == TrackSource::InternetArchive && fi.lossless {
                                updated_track.provider_label = "Archive Hi-Res".to_string();
                            }

                            current = Some(dec);
                            playing.store(true, Ordering::Relaxed);
                            if let Ok(mut s) = state.lock() {
                                s.track = Some(updated_track);
                                s.is_playing = true;
                                s.position_ms = 0;
                                s.duration_ms = dur;
                                s.companion_mode = false;
                                s.format_info = Some(fi);
                                s.buffering = false;
                                s.error = None;
                            }
                            emit_state(&state);
                        }
                        Err(err) => {
                            current = None;
                            if let Ok(mut s) = state.lock() {
                                s.is_playing = false;
                                s.buffering = false;
                                s.error = Some(err);
                            }
                            emit_state(&state);
                        }
                    }
                }
            }
        }

        // Decode loop when playing
        let is_playing = playing.load(Ordering::Relaxed);
        if is_playing {
            if let (Some(ref mut dec), Some(ref out)) = (&mut current, &output) {
                let target_ring_len = out.out_sr as usize * out.out_ch / 2; // 0.5s buffer
                let cur_len = out.ring.lock().map(|q| q.len()).unwrap_or(0);
                if cur_len < target_ring_len {
                    match dec.format.next_packet() {
                        Ok(packet) => {
                            if packet.track_id() == dec.track_id {
                                match dec.decoder.decode(&packet) {
                                    Ok(audio_buf) => {
                                        let spec = *audio_buf.spec();
                                        let frames = audio_buf.frames();
                                        if frames > 0 {
                                            let mut sample_buf = SampleBuffer::<f32>::new(frames as u64, spec);
                                            sample_buf.copy_interleaved_ref(audio_buf);
                                            let samples = sample_buf.samples();
                                            out_tmp.clear();
                                            mono_tmp.clear();
                                            push_resampled(
                                                samples,
                                                dec.src_ch,
                                                dec.src_sr,
                                                out.out_ch,
                                                out.out_sr,
                                                &mut rs,
                                                &mut out_tmp,
                                                &mut mono_tmp,
                                            );
                                            analyzer.push_mono(&mono_tmp);
                                            if let Ok(mut q) = out.ring.lock() {
                                                for s in out_tmp.drain(..) {
                                                    q.push_back(s);
                                                }
                                            }
                                            dec.played_frames = dec.played_frames.saturating_add(frames as u64);
                                        }
                                    }
                                    Err(SymphError::DecodeError(_)) => {}
                                    Err(_) => {}
                                }
                            }
                        }
                        Err(_) => {
                            // End of track — wait until ring drains before emitting ended.
                            if cur_len < out.out_ch * 1024 && !eof_sent {
                                if let Some(ref next_p) = preloaded_path {
                                    // Gapless handover hint only; UI advances queue seamlessly.
                                    let _ = next_p;
                                }
                                eof_sent = true;
                                playing.store(false, Ordering::Relaxed);
                                if let Ok(mut s) = state.lock() {
                                    s.is_playing = false;
                                }
                                emit_state(&state);
                                let _ = app.emit("audio:track-ended", ());
                            }
                        }
                    }
                }

                // Update position estimate subtracting queued buffer latency.
                let queued_frames = out.ring.lock().map(|q| q.len() / out.out_ch.max(1)).unwrap_or(0);
                let queued_ms = (queued_frames as u128 * 1000 / out.out_sr.max(1) as u128) as u64;
                let decoded_ms = (dec.played_frames as u128 * 1000 / dec.src_sr.max(1) as u128) as u64;
                let pos_ms = decoded_ms.saturating_sub(queued_ms);
                if let Ok(mut s) = state.lock() {
                    s.position_ms = pos_ms;
                }

                if last_spec_emit.elapsed() >= Duration::from_millis(22) {
                    let frame = analyzer.compute();
                    let _ = app.emit("audio:spectrum", &frame);
                    last_spec_emit = Instant::now();
                }
                if last_state_emit.elapsed() >= Duration::from_millis(50) {
                    emit_state(&state);
                    last_state_emit = Instant::now();
                }
            }
            thread::sleep(Duration::from_millis(4));
        } else {
            if !companion_mode && last_spec_emit.elapsed() >= Duration::from_millis(40) {
                let frame = analyzer.decay_frame();
                let _ = app.emit("audio:spectrum", &frame);
                last_spec_emit = Instant::now();
            }
            thread::sleep(Duration::from_millis(16));
        }
    }
}
