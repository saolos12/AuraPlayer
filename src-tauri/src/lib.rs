mod audio;
mod commands;
mod companion;
mod config;
mod lan;
mod library;
mod metadata;
mod models;
mod providers;
mod taskbar_win;
mod updater;

use audio::engine::AudioEngineHandle;
use audio::loopback::start_loopback_thread;
use commands::AppState;
use companion::smtc::CompanionHandle;
use config::{init_dirs, load_config};
use library::user_data::load_user_data;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};
use tauri::Manager;

#[cfg(not(target_os = "android"))]
fn setup_desktop_tray_and_taskbar(app: &tauri::AppHandle, force_quit: Arc<AtomicBool>) {
    use tauri::menu::{Menu, MenuItem, PredefinedMenuItem};
    use tauri::tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent};
    use tauri::Emitter;

    let show_item = MenuItem::with_id(app, "show", "Mostrar AuraPlayer", true, None::<&str>).ok();
    let toggle_item = MenuItem::with_id(app, "toggle", "Reproducir / Pausar", true, None::<&str>).ok();
    let prev_item = MenuItem::with_id(app, "prev", "Anterior", true, None::<&str>).ok();
    let next_item = MenuItem::with_id(app, "next", "Siguiente", true, None::<&str>).ok();
    let mini_item = MenuItem::with_id(app, "mini", "Mini-Player flotante", true, None::<&str>).ok();
    let sep = PredefinedMenuItem::separator(app).ok();
    let quit_item = MenuItem::with_id(app, "quit", "Salir", true, None::<&str>).ok();

    let mut items: Vec<&dyn tauri::menu::IsMenuItem<tauri::Wry>> = Vec::new();
    if let Some(ref i) = show_item { items.push(i); }
    if let Some(ref i) = toggle_item { items.push(i); }
    if let Some(ref i) = prev_item { items.push(i); }
    if let Some(ref i) = next_item { items.push(i); }
    if let Some(ref i) = mini_item { items.push(i); }
    if let Some(ref s) = sep { items.push(s); }
    if let Some(ref i) = quit_item { items.push(i); }

    if let Ok(menu) = Menu::with_items(app, &items) {
        let mut builder = TrayIconBuilder::with_id("aura-tray")
            .tooltip("AuraPlayer")
            .menu(&menu)
            .show_menu_on_left_click(false)
            .on_menu_event(move |app, event| {
                match event.id().as_ref() {
                    "show" => {
                        if let Some(win) = app.get_webview_window("main") {
                            let _ = win.show();
                            let _ = win.unminimize();
                            let _ = win.set_focus();
                        }
                    }
                    "toggle" => {
                        let _ = app.emit("tray:action", "toggle");
                    }
                    "prev" => {
                        let _ = app.emit("tray:action", "prev");
                    }
                    "next" => {
                        let _ = app.emit("tray:action", "next");
                    }
                    "mini" => {
                        if let Some(win) = app.get_webview_window("main") {
                            let _ = win.show();
                            let _ = win.unminimize();
                            let _ = win.set_focus();
                        }
                        let _ = app.emit("tray:action", "mini");
                    }
                    "quit" => {
                        force_quit.store(true, Ordering::Relaxed);
                        if let Some(state) = app.try_state::<AppState>() {
                            state.loopback_stop.store(true, Ordering::Relaxed);
                            state.audio.shutdown();
                            state.companion.shutdown();
                        }
                        app.exit(0);
                    }
                    _ => {}
                }
            })
            .on_tray_icon_event(|tray, event| {
                if let TrayIconEvent::Click {
                    button: MouseButton::Left,
                    button_state: MouseButtonState::Up,
                    ..
                } = event
                {
                    if let Some(win) = tray.app_handle().get_webview_window("main") {
                        let _ = win.show();
                        let _ = win.unminimize();
                        let _ = win.set_focus();
                    }
                }
            });

        if let Some(icon) = app.default_window_icon().cloned() {
            builder = builder.icon(icon);
        }
        let _ = builder.build(app);
    }

    #[cfg(windows)]
    if let Some(win) = app.get_webview_window("main") {
        if let Ok(hwnd) = win.hwnd() {
            taskbar_win::init_taskbar_controls(app.clone(), hwnd.0 as isize);
        }
    }
}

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
            let user_data = load_user_data();
            let audio = AudioEngineHandle::spawn(
                app.handle().clone(),
                cfg.volume,
                cfg.lufs_enabled,
                cfg.exclusive_mode,
            );
            let companion = CompanionHandle::spawn(app.handle().clone());
            let loopback_active = Arc::new(AtomicBool::new(false));
            let loopback_stop = Arc::new(AtomicBool::new(false));

            #[cfg(not(target_os = "android"))]
            let force_quit = Arc::new(AtomicBool::new(false));

            start_loopback_thread(
                app.handle().clone(),
                Arc::clone(&loopback_active),
                Arc::clone(&loopback_stop),
            );

            lan::spawn_lan_server(app.handle().clone());

            #[cfg(not(target_os = "android"))]
            setup_desktop_tray_and_taskbar(app.handle(), Arc::clone(&force_quit));

            app.manage(AppState {
                audio,
                companion,
                config: Mutex::new(cfg),
                user_data: Mutex::new(user_data),
                loopback_active,
                loopback_stop,
                #[cfg(not(target_os = "android"))]
                force_quit,
            });
            Ok(())
        })
        .on_window_event(|window, event| {
            if let tauri::WindowEvent::CloseRequested { api, .. } = event {
                if let Some(state) = window.try_state::<AppState>() {
                    #[cfg(not(target_os = "android"))]
                    {
                        let close_to_tray = state
                            .config
                            .lock()
                            .map(|c| c.close_to_tray)
                            .unwrap_or(true);
                        if close_to_tray && !state.force_quit.load(Ordering::Relaxed) {
                            api.prevent_close();
                            let _ = window.hide();
                            return;
                        }
                    }
                    let _ = api;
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
            commands::get_user_library_data,
            commands::record_track_play,
            commands::toggle_favorite_track,
            commands::create_playlist,
            commands::rename_playlist,
            commands::delete_playlist,
            commands::add_track_to_playlist,
            commands::add_tracks_to_playlist,
            commands::remove_track_from_playlist,
            commands::sync_desktop_media_state,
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
            commands::search_youtube_playlists,
            commands::fetch_youtube_playlist,
            commands::import_youtube_playlist,
            commands::refresh_youtube_playlist,
            commands::replace_user_library_data,
            commands::check_app_update,
            commands::open_external_url,
            commands::wait_google_oauth_token,
        ])
        .run(tauri::generate_context!())
        .expect("Error al iniciar AuraPlayer");
}
