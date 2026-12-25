use crate::models::CompanionState;
use crossbeam_channel::{unbounded, Sender};
use std::sync::{Arc, Mutex};
use tauri::{AppHandle, Emitter};

#[derive(Clone)]
pub struct CompanionHandle {
    tx: Sender<CompanionCmd>,
    state: Arc<Mutex<CompanionState>>,
}

enum CompanionCmd {
    Play,
    Pause,
    Toggle,
    Next,
    Prev,
    Seek(u64),
    Shutdown,
}

impl CompanionHandle {
    pub fn spawn(app: AppHandle) -> Self {
        let (tx, rx) = unbounded::<CompanionCmd>();
        let state = Arc::new(Mutex::new(CompanionState::default()));
        let state_bg = Arc::clone(&state);

        #[cfg(windows)]
        std::thread::spawn(move || {
            run_smtc_windows(app, rx, state_bg);
        });

        #[cfg(not(windows))]
        let _ = (app, rx, state_bg);

        Self { tx, state }
    }

    pub fn snapshot(&self) -> CompanionState {
        self.state.lock().map(|s| s.clone()).unwrap_or_default()
    }

    pub fn control(&self, action: &str, seek_ms: Option<u64>) {
        let cmd = match action {
            "play" => CompanionCmd::Play,
            "pause" => CompanionCmd::Pause,
            "toggle" => CompanionCmd::Toggle,
            "next" => CompanionCmd::Next,
            "prev" => CompanionCmd::Prev,
            "seek" => CompanionCmd::Seek(seek_ms.unwrap_or(0)),
            _ => return,
        };
        let _ = self.tx.send(cmd);
    }

    pub fn shutdown(&self) {
        let _ = self.tx.send(CompanionCmd::Shutdown);
    }
}

#[cfg(windows)]
fn run_smtc_windows(
    app: AppHandle,
    rx: crossbeam_channel::Receiver<CompanionCmd>,
    state: Arc<Mutex<CompanionState>>,
) {
    use base64::Engine;
    use std::time::Duration;
    use windows::Media::Control::{
        GlobalSystemMediaTransportControlsSessionManager,
        GlobalSystemMediaTransportControlsSessionPlaybackStatus,
    };
    use windows::Storage::Streams::DataReader;
    use windows::Win32::System::Com::{CoInitializeEx, CoUninitialize, COINIT_MULTITHREADED};

    unsafe {
        let _ = CoInitializeEx(None, COINIT_MULTITHREADED);
    }

    let manager = match GlobalSystemMediaTransportControlsSessionManager::RequestAsync()
        .and_then(|op| op.get())
    {
        Ok(m) => m,
        Err(_) => {
            unsafe { CoUninitialize() };
            return;
        }
    };

    let mut last_track_key = String::new();
    let mut cached_art: Option<String> = None;

    loop {
        while let Ok(cmd) = rx.try_recv() {
            if matches!(cmd, CompanionCmd::Shutdown) {
                unsafe { CoUninitialize() };
                return;
            }
            if let Ok(session) = manager.GetCurrentSession() {
                match cmd {
                    CompanionCmd::Play => {
                        let _ = session.TryPlayAsync();
                    }
                    CompanionCmd::Pause => {
                        let _ = session.TryPauseAsync();
                    }
                    CompanionCmd::Toggle => {
                        let _ = session.TryTogglePlayPauseAsync();
                    }
                    CompanionCmd::Next => {
                        let _ = session.TrySkipNextAsync();
                    }
                    CompanionCmd::Prev => {
                        let _ = session.TrySkipPreviousAsync();
                    }
                    CompanionCmd::Seek(ms) => {
                        // Windows TimeSpan ticks are 100 nanoseconds.
                        let ticks = (ms as i64) * 10_000;
                        let _ = session.TryChangePlaybackPositionAsync(ticks);
                    }
                    CompanionCmd::Shutdown => {}
                }
            }
        }

        let new_state = match manager.GetCurrentSession() {
            Ok(session) => {
                let app_id = session
                    .SourceAppUserModelId()
                    .map(|s| s.to_string_lossy())
                    .unwrap_or_default();

                if app_id.to_lowercase().contains("auraplayer") {
                    CompanionState::default()
                } else {
                    let props = session.TryGetMediaPropertiesAsync().and_then(|op| op.get()).ok();
                    let title = props
                        .as_ref()
                        .and_then(|p| p.Title().ok())
                        .map(|s| s.to_string_lossy())
                        .unwrap_or_default();
                    let artist = props
                        .as_ref()
                        .and_then(|p| p.Artist().ok())
                        .map(|s| s.to_string_lossy())
                        .unwrap_or_default();
                    let album = props
                        .as_ref()
                        .and_then(|p| p.AlbumTitle().ok())
                        .map(|s| s.to_string_lossy())
                        .unwrap_or_default();

                    let pb_info = session.GetPlaybackInfo().ok();
                    let is_playing = pb_info
                        .and_then(|i| i.PlaybackStatus().ok())
                        .map(|st| st == GlobalSystemMediaTransportControlsSessionPlaybackStatus::Playing)
                        .unwrap_or(false);

                    let timeline = session.GetTimelineProperties().ok();
                    let duration_ms = timeline
                        .as_ref()
                        .and_then(|t| t.EndTime().ok())
                        .map(|ts| (ts.Duration / 10_000).max(0) as u64)
                        .unwrap_or(0);
                    let position_ms = timeline
                        .as_ref()
                        .and_then(|t| t.Position().ok())
                        .map(|ts| (ts.Duration / 10_000).max(0) as u64)
                        .unwrap_or(0);

                    let track_key = format!("{app_id}|{artist}|{title}");
                    if track_key != last_track_key {
                        last_track_key = track_key;
                        cached_art = props.as_ref().and_then(|p| {
                            let thumb = p.Thumbnail().ok()?;
                            let stream = thumb.OpenReadAsync().ok()?.get().ok()?;
                            let size = stream.Size().ok()? as u32;
                            if size == 0 || size > 4 * 1024 * 1024 {
                                return None;
                            }
                            let reader = DataReader::CreateDataReader(&stream).ok()?;
                            reader.LoadAsync(size).ok()?.get().ok()?;
                            let mut buf = vec![0u8; size as usize];
                            reader.ReadBytes(&mut buf).ok()?;
                            let b64 = base64::engine::general_purpose::STANDARD.encode(&buf);
                            Some(format!("data:image/png;base64,{b64}"))
                        });
                    }

                    CompanionState {
                        available: !title.trim().is_empty(),
                        app_id,
                        title,
                        artist,
                        album,
                        is_playing,
                        position_ms,
                        duration_ms,
                        artwork_url: cached_art.clone(),
                    }
                }
            }
            Err(_) => {
                last_track_key.clear();
                cached_art = None;
                CompanionState::default()
            }
        };

        if let Ok(mut guard) = state.lock() {
            *guard = new_state.clone();
        }
        let _ = app.emit("companion:update", &new_state);

        std::thread::sleep(Duration::from_millis(650));
    }
}
