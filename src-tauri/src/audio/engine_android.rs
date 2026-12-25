use crate::models::{PlaybackState, Track};
use std::path::PathBuf;
use std::sync::{Arc, Mutex};
use tauri::AppHandle;

/// Lightweight state-only handle on Android where native playback + FFT run in Kotlin Media3 ExoPlayer.
#[derive(Clone)]
pub struct AudioEngineHandle {
    state: Arc<Mutex<PlaybackState>>,
}

impl AudioEngineHandle {
    pub fn spawn(
        _app: AppHandle,
        initial_volume: f32,
        initial_lufs: bool,
        initial_exclusive: bool,
    ) -> Self {
        Self {
            state: Arc::new(Mutex::new(PlaybackState {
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
            })),
        }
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

    pub fn play_local_or_cached(
        &self,
        _track: Track,
        _resolved_path: Option<PathBuf>,
        _live_url: Option<String>,
    ) {
    }

    pub fn preload_next(&self, _path: Option<PathBuf>) {}
    pub fn pause(&self) {}
    pub fn resume(&self) {}
    pub fn seek(&self, _ms: u64) {}

    pub fn set_volume(&self, vol: f32) {
        if let Ok(mut s) = self.state.lock() {
            s.volume = vol.clamp(0.0, 1.0);
        }
    }

    pub fn set_lufs(&self, enabled: bool) {
        if let Ok(mut s) = self.state.lock() {
            s.lufs_enabled = enabled;
        }
    }

    pub fn set_exclusive(&self, enabled: bool) {
        if let Ok(mut s) = self.state.lock() {
            s.exclusive_mode = enabled;
        }
    }

    pub fn set_companion_mode(&self, enabled: bool) {
        if let Ok(mut s) = self.state.lock() {
            s.companion_mode = enabled;
        }
    }

    pub fn shutdown(&self) {}

    pub fn set_buffering_track(&self, track: Track) {
        if let Ok(mut s) = self.state.lock() {
            s.track = Some(track);
            s.buffering = false;
            s.error = None;
        }
    }

    pub fn set_error(&self, err: String) {
        if let Ok(mut s) = self.state.lock() {
            s.buffering = false;
            s.error = Some(err);
        }
    }
}

pub async fn download_stream_to_cache(
    _url: &str,
    _hint_ext: Option<&str>,
) -> Result<PathBuf, String> {
    Err("En Android la reproducción usa Media3 ExoPlayer nativo.".to_string())
}
