mod audio;
mod commands;
mod companion;
mod config;
mod lan;
mod library;
mod metadata;
mod models;
mod providers;
mod updater;

use audio::engine::AudioEngineHandle;
use audio::loopback::start_loopback_thread;
use commands::AppState;
use companion::smtc::CompanionHandle;
use config::{init_dirs, load_config};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};
use tauri::Manager;

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .setup(|app| {
            if let (Ok(cfg_dir), Ok(cache_dir)) =
                (app.path().app_config_dir(), app.path().app_cache_dir())
            {
                init_dirs(cfg_dir, cache_dir);
            }
            let cfg = load_config();
            let audio = AudioEngineHandle::spawn(
                app.handle().clone(),
                cfg.volume,
                cfg.lufs_enabled,
                cfg.exclusive_mode,
            );
            let companion = CompanionHandle::spawn(app.handle().clone());
            let loopback_active = Arc::new(AtomicBool::new(false));
            let loopback_stop = Arc::new(AtomicBool::new(false));

            start_loopback_thread(
                app.handle().clone(),
                Arc::clone(&loopback_active),
                Arc::clone(&loopback_stop),
            );

            lan::spawn_lan_server(app.handle().clone());

            app.manage(AppState {
                audio,
                companion,
                config: Mutex::new(cfg),
                loopback_active,
                loopback_stop,
            });
            Ok(())
        })
        .on_window_event(|window, event| {
            if let tauri::WindowEvent::CloseRequested { .. } = event {
                if let Some(state) = window.try_state::<AppState>() {
                    state.loopback_stop.store(true, Ordering::Relaxed);
                    state.audio.shutdown();
                    state.companion.shutdown();
                }
            }
        })
        .invoke_handler(tauri::generate_handler![
            commands::get_config,
            commands::save_app_config,
            commands::get_playback_state,
            commands::play_track,
            commands::preload_next_track,
            commands::toggle_play,
            commands::seek_track,
            commands::set_volume,
            commands::set_lufs,
            commands::set_exclusive_mode,
            commands::get_local_library,
            commands::add_and_scan_folder,
            commands::remove_folder,
            commands::rescan_library,
            commands::fetch_unified_featured,
            commands::fetch_unified_search,
            commands::resolve_archive_tracks,
            commands::test_subsonic,
            commands::browse_subsonic,
            commands::resolve_artwork,
            commands::get_lyrics,
            commands::translate_lyrics_lines,
            commands::get_companion_state,
            commands::set_companion_mode,
            commands::set_loopback_active,
            commands::companion_control,
            commands::get_lan_info,
            commands::regenerate_lan_pin,
            commands::lan_fetch_state,
            commands::lan_send_control,
            commands::youtube_fallback_ids,
            commands::check_app_update,
            commands::open_external_url,
        ])
        .run(tauri::generate_context!())
        .expect("Error al iniciar AuraPlayer");
}
