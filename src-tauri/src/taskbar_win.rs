#[cfg(windows)]
use std::sync::atomic::{AtomicBool, Ordering};
#[cfg(windows)]
use std::sync::OnceLock;
#[cfg(windows)]
use tauri::{AppHandle, Emitter};

#[cfg(windows)]
const BTN_PREV: u32 = 4701;
#[cfg(windows)]
const BTN_PLAY_PAUSE: u32 = 4702;
#[cfg(windows)]
const BTN_NEXT: u32 = 4703;
#[cfg(windows)]
const THBN_CLICKED_CODE: u32 = 0x1800;

#[cfg(windows)]
struct TaskbarState {
    app: AppHandle,
    hwnd: isize,
    orig_wndproc: isize,
    icon_prev: isize,
    icon_play: isize,
    icon_pause: isize,
    icon_next: isize,
}

#[cfg(windows)]
static TASKBAR_STATE: OnceLock<TaskbarState> = OnceLock::new();
#[cfg(windows)]
static BUTTONS_ADDED: AtomicBool = AtomicBool::new(false);

#[cfg(windows)]
fn set_pixel(buf: &mut [u32], x: i32, y: i32, argb: u32) {
    if (0..16).contains(&x) && (0..16).contains(&y) {
        buf[(y * 16 + x) as usize] = argb;
    }
}

#[cfg(windows)]
fn make_glyph_icon(kind: &str) -> isize {
    use windows::Win32::Graphics::Gdi::{CreateBitmap, DeleteObject};
    use windows::Win32::UI::WindowsAndMessaging::{CreateIconIndirect, ICONINFO};

    let mut pixels = [0u32; 16 * 16];
    let white = 0xFFFF_FFFFu32;
    match kind {
        "play" => {
            for y in 2..14 {
                let half = (y - 2).min(13 - y);
                let width = (half * 9 / 5) + 1;
                for x in 4..(4 + width) {
                    set_pixel(&mut pixels, x, y, white);
                }
            }
        }
        "pause" => {
            for y in 2..14 {
                for x in 4..7 {
                    set_pixel(&mut pixels, x, y, white);
                }
                for x in 9..12 {
                    set_pixel(&mut pixels, x, y, white);
                }
            }
        }
        "prev" => {
            for y in 3..13 {
                set_pixel(&mut pixels, 3, y, white);
                set_pixel(&mut pixels, 4, y, white);
                let half = (y - 3).min(12 - y);
                let span = (half * 7 / 4) + 1;
                for dx in 0..span {
                    set_pixel(&mut pixels, 12 - dx, y, white);
                }
            }
        }
        "next" => {
            for y in 3..13 {
                set_pixel(&mut pixels, 11, y, white);
                set_pixel(&mut pixels, 12, y, white);
                let half = (y - 3).min(12 - y);
                let span = (half * 7 / 4) + 1;
                for dx in 0..span {
                    set_pixel(&mut pixels, 3 + dx, y, white);
                }
            }
        }
        _ => {}
    }

    let mask = [0u8; 32]; // 16x16 1bpp mask (alpha channel controls transparency)
    unsafe {
        let h_color = CreateBitmap(16, 16, 1, 32, Some(pixels.as_ptr() as *const _));
        let h_mask = CreateBitmap(16, 16, 1, 1, Some(mask.as_ptr() as *const _));
        let info = ICONINFO {
            fIcon: true.into(),
            xHotspot: 0,
            yHotspot: 0,
            hbmMask: h_mask,
            hbmColor: h_color,
        };
        let icon = CreateIconIndirect(&info).ok();
        let _ = DeleteObject(h_color);
        let _ = DeleteObject(h_mask);
        icon.map(|h| h.0 as isize).unwrap_or(0)
    }
}

#[cfg(windows)]
fn build_tooltip(text: &str) -> [u16; 260] {
    let mut arr = [0u16; 260];
    for (i, ch) in text.encode_utf16().take(259).enumerate() {
        arr[i] = ch;
    }
    arr
}

#[cfg(windows)]
unsafe extern "system" fn subclass_wndproc(
    hwnd: windows::Win32::Foundation::HWND,
    msg: u32,
    wparam: windows::Win32::Foundation::WPARAM,
    lparam: windows::Win32::Foundation::LPARAM,
) -> windows::Win32::Foundation::LRESULT {
    use windows::Win32::UI::WindowsAndMessaging::{CallWindowProcW, WM_COMMAND, WNDPROC};

    if msg == WM_COMMAND {
        let code = ((wparam.0 >> 16) & 0xFFFF) as u32;
        let id = (wparam.0 & 0xFFFF) as u32;
        if code == THBN_CLICKED_CODE {
            if let Some(st) = TASKBAR_STATE.get() {
                match id {
                    BTN_PREV => {
                        let _ = st.app.emit("tray:action", "prev");
                    }
                    BTN_PLAY_PAUSE => {
                        let _ = st.app.emit("tray:action", "toggle");
                    }
                    BTN_NEXT => {
                        let _ = st.app.emit("tray:action", "next");
                    }
                    _ => {}
                }
            }
            return windows::Win32::Foundation::LRESULT(0);
        }
    }

    let orig = TASKBAR_STATE
        .get()
        .map(|s| s.orig_wndproc)
        .unwrap_or(0);
    let proc_fn: WNDPROC = if orig != 0 {
        Some(std::mem::transmute(orig))
    } else {
        None
    };
    CallWindowProcW(proc_fn, hwnd, msg, wparam, lparam)
}

#[cfg(windows)]
fn apply_thumb_buttons(state: &TaskbarState, is_playing: bool, add: bool) {
    use windows::Win32::Foundation::HWND;
    use windows::Win32::System::Com::{CoCreateInstance, CoInitializeEx, CLSCTX_INPROC_SERVER, COINIT_APARTMENTTHREADED};
    use windows::Win32::UI::Shell::{
        ITaskbarList3, TaskbarList, THBF_ENABLED, THB_FLAGS, THB_ICON, THB_TOOLTIP, THUMBBUTTON,
    };
    use windows::Win32::UI::WindowsAndMessaging::HICON;

    unsafe {
        let _ = CoInitializeEx(None, COINIT_APARTMENTTHREADED);
        let Ok(taskbar) = CoCreateInstance::<_, ITaskbarList3>(&TaskbarList, None, CLSCTX_INPROC_SERVER) else {
            return;
        };
        let _ = taskbar.HrInit();
        let hwnd = HWND(state.hwnd as *mut _);
        let mask = THB_ICON | THB_TOOLTIP | THB_FLAGS;
        let buttons = [
            THUMBBUTTON {
                dwMask: mask,
                iId: BTN_PREV,
                iBitmap: 0,
                hIcon: HICON(state.icon_prev as *mut _),
                szTip: build_tooltip("Anterior"),
                dwFlags: THBF_ENABLED,
            },
            THUMBBUTTON {
                dwMask: mask,
                iId: BTN_PLAY_PAUSE,
                iBitmap: 0,
                hIcon: HICON((if is_playing { state.icon_pause } else { state.icon_play }) as *mut _),
                szTip: build_tooltip(if is_playing { "Pausar" } else { "Reproducir" }),
                dwFlags: THBF_ENABLED,
            },
            THUMBBUTTON {
                dwMask: mask,
                iId: BTN_NEXT,
                iBitmap: 0,
                hIcon: HICON(state.icon_next as *mut _),
                szTip: build_tooltip("Siguiente"),
                dwFlags: THBF_ENABLED,
            },
        ];

        if add {
            if taskbar.ThumbBarAddButtons(hwnd, &buttons).is_ok() {
                BUTTONS_ADDED.store(true, Ordering::Relaxed);
            }
        } else {
            let _ = taskbar.ThumbBarUpdateButtons(hwnd, &buttons);
        }
    }
}

#[cfg(windows)]
pub fn init_taskbar_controls(app: AppHandle, hwnd_raw: isize) {
    if hwnd_raw == 0 || TASKBAR_STATE.get().is_some() {
        return;
    }
    let app_for_main = app.clone();
    let _ = app.run_on_main_thread(move || {
        use windows::Win32::Foundation::HWND;
        use windows::Win32::UI::WindowsAndMessaging::{SetWindowLongPtrW, GWLP_WNDPROC};

        let hwnd = HWND(hwnd_raw as *mut _);
        let orig = unsafe { SetWindowLongPtrW(hwnd, GWLP_WNDPROC, subclass_wndproc as *const () as isize) };
        let st = TaskbarState {
            app: app_for_main,
            hwnd: hwnd_raw,
            orig_wndproc: orig,
            icon_prev: make_glyph_icon("prev"),
            icon_play: make_glyph_icon("play"),
            icon_pause: make_glyph_icon("pause"),
            icon_next: make_glyph_icon("next"),
        };
        if TASKBAR_STATE.set(st).is_ok() {
            if let Some(saved) = TASKBAR_STATE.get() {
                apply_thumb_buttons(saved, false, true);
            }
        }
    });
}

#[cfg(windows)]
pub fn update_taskbar_play_state(is_playing: bool) {
    let Some(st) = TASKBAR_STATE.get() else {
        return;
    };
    let _ = st.app.run_on_main_thread(move || {
        if let Some(saved) = TASKBAR_STATE.get() {
            let add = !BUTTONS_ADDED.load(Ordering::Relaxed);
            apply_thumb_buttons(saved, is_playing, add);
        }
    });
}

#[cfg(not(windows))]
pub fn init_taskbar_controls(_app: tauri::AppHandle, _hwnd_raw: isize) {}

#[cfg(not(windows))]
pub fn update_taskbar_play_state(_is_playing: bool) {}
