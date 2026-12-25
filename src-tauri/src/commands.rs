use crate::audio::engine::{download_stream_to_cache, AudioEngineHandle};
use crate::companion::smtc::CompanionHandle;
use crate::config::{generate_lan_pin, load_config, save_config};
use crate::lan::{build_server_info, fetch_remote_state, send_remote_control};
use crate::library::local::{load_library, save_library, scan_folder};
use crate::metadata::artwork::resolve_artwork_and_palette;
use crate::metadata::lyrics::{fetch_lyrics, translate_lines};
use crate::models::{
    AppConfig, ArtworkResolution, CompanionState, LanRemoteState, LanServerInfo, LyricsPayload,
    PlaybackState, SubsonicConfig, Track, TrackSource, UnifiedFeedResult, UpdateInfo,
};
use crate::providers::{archive, subsonic, unified_featured, unified_search};
use std::path::PathBuf;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};
use tauri::State;

pub struct AppState {
    pub audio: AudioEngineHandle,
    pub companion: CompanionHandle,
    pub config: Mutex<AppConfig>,
    pub loopback_active: Arc<AtomicBool>,
    pub loopback_stop: Arc<AtomicBool>,
}

#[tauri::command]
pub fn get_config(state: State<AppState>) -> AppConfig {
    state.config.lock().map(|c| c.clone()).unwrap_or_else(|_| load_config())
}

#[tauri::command]
pub fn save_app_config(state: State<AppState>, config: AppConfig) -> Result<AppConfig, String> {
    save_config(&config)?;
    state.audio.set_volume(config.volume);
    state.audio.set_lufs(config.lufs_enabled);
    state.audio.set_exclusive(config.exclusive_mode);
    if let Ok(mut guard) = state.config.lock() {
        *guard = config.clone();
    }
    Ok(config)
}

#[tauri::command]
pub fn get_playback_state(state: State<AppState>) -> PlaybackState {
    state.audio.state_snapshot()
}

#[tauri::command]
pub async fn play_track(state: State<'_, AppState>, track: Track) -> Result<PlaybackState, String> {
    state.loopback_active.store(false, Ordering::Relaxed);
    state.audio.set_buffering_track(track.clone());

    if track.source == TrackSource::Local {
        let lp = track
            .local_path
            .clone()
            .ok_or_else(|| "La pista local no tiene ruta.".to_string())?;
        state
            .audio
            .play_local_or_cached(track, Some(PathBuf::from(lp)), None);
        return Ok(state.audio.state_snapshot());
    }

    if track.is_live {
        let url = track
            .stream_url
            .clone()
            .ok_or_else(|| "La emisora no tiene URL de transmisión.".to_string())?;
        state.audio.play_local_or_cached(track, None, Some(url));
        return Ok(state.audio.state_snapshot());
    }

    let mut resolved_track = track.clone();
    if resolved_track.source == TrackSource::InternetArchive && resolved_track.stream_url.is_none() {
        if let Some(ref ident) = resolved_track.archive_identifier {
            let items = archive::resolve_item_tracks(ident).await?;
            if let Some(first) = items.into_iter().next() {
                resolved_track = first;
            }
        }
    }

    let url = resolved_track
        .stream_url
        .clone()
        .ok_or_else(|| "No se encontró URL de audio reproducible.".to_string())?;

    let hint = resolved_track
        .format_info
        .as_ref()
        .map(|f| f.codec.to_lowercase())
        .filter(|c| matches!(c.as_str(), "flac" | "wav" | "ogg" | "mp3" | "m4a"));

    match download_stream_to_cache(&url, hint.as_deref()).await {
        Ok(path) => {
            state
                .audio
                .play_local_or_cached(resolved_track, Some(path), None);
            Ok(state.audio.state_snapshot())
        }
        Err(e) => {
            state.audio.set_error(e.clone());
            Err(e)
        }
    }
}

#[tauri::command]
pub fn preload_next_track(state: State<AppState>, local_path: Option<String>) {
    state.audio.preload_next(local_path.map(PathBuf::from));
}

#[tauri::command]
pub fn toggle_play(state: State<AppState>, is_playing: bool) {
    if is_playing {
        state.audio.pause();
    } else {
        state.audio.resume();
    }
}

#[tauri::command]
pub fn seek_track(state: State<AppState>, position_ms: u64) {
    state.audio.seek(position_ms);
}

#[tauri::command]
pub fn set_volume(state: State<AppState>, volume: f32) {
    state.audio.set_volume(volume);
    if let Ok(mut cfg) = state.config.lock() {
        cfg.volume = volume.clamp(0.0, 1.0);
        let _ = save_config(&cfg);
    }
}

#[tauri::command]
pub fn set_lufs(state: State<AppState>, enabled: bool) {
    state.audio.set_lufs(enabled);
    if let Ok(mut cfg) = state.config.lock() {
        cfg.lufs_enabled = enabled;
        let _ = save_config(&cfg);
    }
}

#[tauri::command]
pub fn set_exclusive_mode(state: State<AppState>, enabled: bool) {
    state.audio.set_exclusive(enabled);
    if let Ok(mut cfg) = state.config.lock() {
        cfg.exclusive_mode = enabled;
        let _ = save_config(&cfg);
    }
}

#[tauri::command]
pub fn get_local_library() -> Vec<Track> {
    load_library()
}

#[tauri::command]
pub fn add_and_scan_folder(state: State<AppState>, folder: String) -> Result<Vec<Track>, String> {
    let mut cfg = state.config.lock().map(|c| c.clone()).unwrap_or_default();
    if !cfg.local_folders.iter().any(|f| f.eq_ignore_ascii_case(&folder)) {
        cfg.local_folders.push(folder);
        save_config(&cfg)?;
        if let Ok(mut guard) = state.config.lock() {
            *guard = cfg.clone();
        }
    }
    rescan_all_folders(&cfg.local_folders)
}

#[tauri::command]
pub fn remove_folder(state: State<AppState>, folder: String) -> Result<Vec<Track>, String> {
    let mut cfg = state.config.lock().map(|c| c.clone()).unwrap_or_default();
    cfg.local_folders.retain(|f| !f.eq_ignore_ascii_case(&folder));
    save_config(&cfg)?;
    if let Ok(mut guard) = state.config.lock() {
        *guard = cfg.clone();
    }
    rescan_all_folders(&cfg.local_folders)
}

#[tauri::command]
pub fn rescan_library(state: State<AppState>) -> Result<Vec<Track>, String> {
    let folders = state
        .config
        .lock()
        .map(|c| c.local_folders.clone())
        .unwrap_or_default();
    rescan_all_folders(&folders)
}

fn rescan_all_folders(folders: &[String]) -> Result<Vec<Track>, String> {
    let mut all = Vec::new();
    for f in folders {
        if let Ok(tracks) = scan_folder(f) {
            all.extend(tracks);
        }
    }
    all.dedup_by(|a, b| a.id == b.id);
    save_library(&all)?;
    Ok(all)
}

#[tauri::command]
pub async fn fetch_unified_featured(state: State<'_, AppState>) -> Result<UnifiedFeedResult, String> {
    let cfg = state.config.lock().map(|c| c.clone()).unwrap_or_default();
    Ok(unified_featured(&cfg).await)
}

#[tauri::command]
pub async fn fetch_unified_search(
    state: State<'_, AppState>,
    query: String,
) -> Result<UnifiedFeedResult, String> {
    let cfg = state.config.lock().map(|c| c.clone()).unwrap_or_default();
    Ok(unified_search(&cfg, &query).await)
}

#[tauri::command]
pub async fn resolve_archive_tracks(identifier: String) -> Result<Vec<Track>, String> {
    archive::resolve_item_tracks(&identifier).await
}

#[tauri::command]
pub async fn test_subsonic(config: SubsonicConfig) -> Result<String, String> {
    subsonic::ping(&config).await
}

#[tauri::command]
pub async fn browse_subsonic(
    state: State<'_, AppState>,
    query: String,
) -> Result<Vec<Track>, String> {
    let sub = state
        .config
        .lock()
        .map(|c| c.subsonic.clone())
        .unwrap_or_default();
    subsonic::browse_or_search(&sub, &query).await
}

#[tauri::command]
pub async fn resolve_artwork(
    state: State<'_, AppState>,
    title: String,
    artist: String,
    artwork_url: Option<String>,
    local_path: Option<String>,
) -> Result<ArtworkResolution, String> {
    let (uhd, anim) = state
        .config
        .lock()
        .map(|c| (c.ultra_hd_covers, c.animated_covers))
        .unwrap_or((true, true));
    Ok(resolve_artwork_and_palette(
        &title,
        &artist,
        artwork_url.as_deref(),
        local_path.as_deref(),
        uhd,
        anim,
    )
    .await)
}

#[tauri::command]
pub async fn get_lyrics(
    title: String,
    artist: String,
    album: String,
    duration_ms: u64,
    local_path: Option<String>,
) -> Result<Option<LyricsPayload>, String> {
    Ok(fetch_lyrics(&title, &artist, &album, duration_ms, local_path.as_deref()).await)
}

#[tauri::command]
pub async fn translate_lyrics_lines(
    lines: Vec<String>,
    target_lang: String,
) -> Result<Vec<String>, String> {
    translate_lines(&lines, &target_lang).await
}

#[tauri::command]
pub fn get_companion_state(state: State<AppState>) -> CompanionState {
    state.companion.snapshot()
}

#[tauri::command]
pub fn set_companion_mode(state: State<AppState>, enabled: bool) {
    state.audio.set_companion_mode(enabled);
    state.loopback_active.store(enabled, Ordering::Relaxed);
}

#[tauri::command]
pub fn set_loopback_active(state: State<AppState>, enabled: bool) {
    if enabled {
        state.audio.pause();
    }
    state.loopback_active.store(enabled, Ordering::Relaxed);
}

#[tauri::command]
pub fn companion_control(state: State<AppState>, action: String, seek_ms: Option<u64>) {
    state.companion.control(&action, seek_ms);
}

#[tauri::command]
pub fn get_lan_info(state: State<AppState>) -> LanServerInfo {
    let cfg = state.config.lock().map(|c| c.clone()).unwrap_or_default();
    build_server_info(&cfg)
}

#[tauri::command]
pub fn regenerate_lan_pin(state: State<AppState>) -> Result<LanServerInfo, String> {
    let mut cfg = state.config.lock().map(|c| c.clone()).unwrap_or_default();
    cfg.lan_pin = generate_lan_pin();
    save_config(&cfg)?;
    if let Ok(mut guard) = state.config.lock() {
        *guard = cfg.clone();
    }
    Ok(build_server_info(&cfg))
}

#[tauri::command]
pub async fn lan_fetch_state(host: String, pin: String) -> Result<LanRemoteState, String> {
    fetch_remote_state(&host, &pin).await
}

#[tauri::command]
pub async fn lan_send_control(
    host: String,
    pin: String,
    action: String,
    value: Option<f64>,
) -> Result<(), String> {
    send_remote_control(&host, &pin, &action, value).await
}

#[tauri::command]
pub async fn youtube_fallback_ids(
    state: State<'_, AppState>,
    artist: String,
    title: String,
    exclude_id: String,
) -> Result<Vec<String>, String> {
    let key = state
        .config
        .lock()
        .map(|c| c.youtube_api_key.clone())
        .unwrap_or_default();
    crate::providers::youtube::find_fallback_video_ids(&key, &artist, &title, &exclude_id).await
}

#[tauri::command]
pub async fn check_app_update(platform: String) -> Result<UpdateInfo, String> {
    crate::updater::check_for_update(&platform).await
}

#[tauri::command]
pub fn open_external_url(url: String) -> Result<(), String> {
    let trimmed = url.trim();
    if trimmed.is_empty() || trimmed.chars().any(|c| c.is_control() || c.is_whitespace()) {
        return Err("URL inválida.".to_string());
    }
    const ALLOWED_PREFIXES: &[&str] = &[
        "https://www.youtube.com/",
        "https://music.youtube.com/",
        "https://github.com/saolos12/AuraPlayer",
        "https://console.cloud.google.com/",
    ];
    if !ALLOWED_PREFIXES.iter().any(|p| trimmed.starts_with(p)) {
        return Err("Enlace externo no permitido por seguridad.".to_string());
    }
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        const CREATE_NO_WINDOW: u32 = 0x0800_0000;
        std::process::Command::new("rundll32.exe")
            .args(["url.dll,FileProtocolHandler", trimmed])
            .creation_flags(CREATE_NO_WINDOW)
            .spawn()
            .map_err(|e| e.to_string())?;
        return Ok(());
    }
    #[cfg(not(windows))]
    {
        Err("Abrir enlace externo se maneja desde el navegador.".to_string())
    }
}
