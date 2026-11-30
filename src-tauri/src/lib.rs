mod library;
mod player;
mod updater;

use library::scanner::{
    load_persisted_state, save_persisted_state, scan_local_videos, AppPersistedState,
    LibraryScanResult,
};
use player::controller::{PlayerController, PlayerSnapshot};
use tauri::{AppHandle, Manager, State, WebviewWindow};
use updater::ota::{OtaCheckResult, OtaDownloadStatus, OtaManager};

#[cfg(target_os = "windows")]
fn apply_native_rounded_corners(window: &WebviewWindow) {
    use raw_window_handle::{HasWindowHandle, RawWindowHandle};
    use std::ffi::c_void;

    #[link(name = "dwmapi")]
    extern "system" {
        fn DwmSetWindowAttribute(
            hwnd: *mut c_void,
            dw_attribute: u32,
            pv_attribute: *const c_void,
            cb_attribute: u32,
        ) -> i32;
    }

    if let Ok(handle) = window.window_handle() {
        if let RawWindowHandle::Win32(h) = handle.as_raw() {
            let hwnd = h.hwnd.get() as *mut c_void;
            // DWMWA_WINDOW_CORNER_PREFERENCE = 33, DWMWCP_ROUND = 2
            let pref: u32 = 2;
            unsafe {
                DwmSetWindowAttribute(hwnd, 33, &pref as *const u32 as *const c_void, 4);
            }
        }
    }
}

#[cfg(not(target_os = "windows"))]
fn apply_native_rounded_corners(_window: &WebviewWindow) {}

#[cfg(target_os = "windows")]
fn trigger_native_resize(window: &WebviewWindow, direction: &str) -> Result<(), String> {
    use raw_window_handle::{HasWindowHandle, RawWindowHandle};
    use std::ffi::c_void;

    #[repr(C)]
    struct Point {
        x: i32,
        y: i32,
    }

    #[link(name = "user32")]
    extern "system" {
        fn ReleaseCapture() -> i32;
        fn GetCursorPos(lp_point: *mut Point) -> i32;
        fn PostMessageW(hwnd: *mut c_void, msg: u32, wparam: usize, lparam: isize) -> i32;
    }

    let ht: usize = match direction {
        "w" => 10,  // HTLEFT
        "e" => 11,  // HTRIGHT
        "n" => 12,  // HTTOP
        "nw" => 13, // HTTOPLEFT
        "ne" => 14, // HTTOPRIGHT
        "s" => 15,  // HTBOTTOM
        "sw" => 16, // HTBOTTOMLEFT
        "se" => 17, // HTBOTTOMRIGHT
        _ => return Err("Invalid resize direction".to_string()),
    };

    let handle = window.window_handle().map_err(|e| e.to_string())?;
    let hwnd_val: isize = match handle.as_raw() {
        RawWindowHandle::Win32(h) => h.hwnd.get(),
        _ => return Err("Not a Win32 window".to_string()),
    };

    window
        .run_on_main_thread(move || unsafe {
            let mut pt = Point { x: 0, y: 0 };
            GetCursorPos(&mut pt);
            let lparam = ((pt.y as isize & 0xFFFF) << 16) | (pt.x as isize & 0xFFFF);
            ReleaseCapture();
            // WM_NCLBUTTONDOWN = 0x00A1
            PostMessageW(hwnd_val as *mut c_void, 0x00A1, ht, lparam);
        })
        .map_err(|e| e.to_string())
}

#[cfg(not(target_os = "windows"))]
fn trigger_native_resize(_window: &WebviewWindow, _direction: &str) -> Result<(), String> {
    Ok(())
}

#[tauri::command]
fn get_app_version() -> String {
    env!("CARGO_PKG_VERSION").to_string()
}

#[tauri::command]
fn load_state() -> AppPersistedState {
    load_persisted_state()
}

#[tauri::command]
fn save_state(state: AppPersistedState) -> Result<(), String> {
    save_persisted_state(&state)
}

#[tauri::command]
async fn get_video_thumbnail(path: String, modified_ms: u64) -> Option<String> {
    tauri::async_runtime::spawn_blocking(move || {
        library::thumbnail::get_or_create_thumbnail_data_url(&path, modified_ms)
    })
    .await
    .ok()
    .flatten()
}

#[tauri::command]
fn scan_library(custom_folders: Vec<String>) -> LibraryScanResult {
    scan_local_videos(&custom_folders)
}

#[tauri::command]
fn pick_video_file() -> Option<String> {
    rfd::FileDialog::new()
        .add_filter(
            "Video",
            &["mp4", "mkv", "webm", "mov", "avi", "ts", "m4v", "flv", "wmv"],
        )
        .pick_file()
        .map(|p| p.to_string_lossy().to_string())
}

#[tauri::command]
fn pick_subtitle_file() -> Option<String> {
    rfd::FileDialog::new()
        .add_filter("Subtitle", &["srt", "ass", "ssa", "vtt", "sub"])
        .pick_file()
        .map(|p| p.to_string_lossy().to_string())
}

#[tauri::command]
fn pick_folder() -> Option<String> {
    rfd::FileDialog::new()
        .pick_folder()
        .map(|p| p.to_string_lossy().to_string())
}

#[tauri::command]
fn mpv_play(
    window: WebviewWindow,
    ctrl: State<'_, PlayerController>,
    target: String,
    start_sec: f64,
) -> Result<(), String> {
    ctrl.play(&window, &target, start_sec)
}

#[tauri::command]
fn mpv_stop(window: WebviewWindow, ctrl: State<'_, PlayerController>) -> Result<(), String> {
    ctrl.stop(&window)
}

#[tauri::command]
fn mpv_toggle_pause(ctrl: State<'_, PlayerController>) -> Result<bool, String> {
    ctrl.toggle_pause()
}

#[tauri::command]
fn mpv_seek_absolute(ctrl: State<'_, PlayerController>, sec: f64) -> Result<(), String> {
    ctrl.seek_absolute(sec)
}

#[tauri::command]
fn mpv_seek_relative(ctrl: State<'_, PlayerController>, delta_sec: f64) -> Result<(), String> {
    ctrl.seek_relative(delta_sec)
}

#[tauri::command]
fn mpv_frame_step(ctrl: State<'_, PlayerController>, forward: bool) -> Result<(), String> {
    ctrl.frame_step(forward)
}

#[tauri::command]
fn mpv_set_volume(ctrl: State<'_, PlayerController>, volume: f64) -> Result<(), String> {
    ctrl.set_volume(volume)
}

#[tauri::command]
fn mpv_set_speed(ctrl: State<'_, PlayerController>, speed: f64) -> Result<(), String> {
    ctrl.set_speed(speed)
}

#[tauri::command]
fn mpv_set_audio_track(ctrl: State<'_, PlayerController>, aid: i64) -> Result<(), String> {
    ctrl.set_audio_track(aid)
}

#[tauri::command]
fn mpv_set_audio_downmix(ctrl: State<'_, PlayerController>, stereo: bool) -> Result<(), String> {
    ctrl.set_audio_downmix(stereo)
}

#[tauri::command]
fn mpv_set_ab_loop(ctrl: State<'_, PlayerController>, point: String) -> Result<(), String> {
    ctrl.set_ab_loop(&point)
}

#[tauri::command]
fn mpv_set_video_filters(
    ctrl: State<'_, PlayerController>,
    saturation: i32,
    contrast: i32,
    brightness: i32,
    mirror: bool,
    zoom_percent: i32,
    aspect_mode: String,
) -> Result<(), String> {
    ctrl.set_video_filters(saturation, contrast, brightness, mirror, zoom_percent, &aspect_mode)
}

#[tauri::command]
fn mpv_set_eq_bands(ctrl: State<'_, PlayerController>, bands: Vec<f32>) -> Result<(), String> {
    ctrl.set_eq_bands(bands)
}

#[tauri::command]
fn mpv_set_subtitle_style(
    ctrl: State<'_, PlayerController>,
    visible: bool,
    scale: f64,
    color: String,
) -> Result<(), String> {
    ctrl.set_subtitle_style(visible, scale, &color)
}

#[tauri::command]
fn mpv_add_subtitle(ctrl: State<'_, PlayerController>, path: String) -> Result<(), String> {
    ctrl.add_subtitle_file(&path)
}

#[tauri::command]
fn mpv_screenshot(ctrl: State<'_, PlayerController>) -> Result<String, String> {
    ctrl.take_screenshot()
}

#[tauri::command]
fn mpv_set_mini_player(
    window: WebviewWindow,
    ctrl: State<'_, PlayerController>,
    enable: bool,
) -> Result<bool, String> {
    ctrl.set_mini_player(&window, enable)
}

#[tauri::command]
fn mpv_get_snapshot(ctrl: State<'_, PlayerController>) -> PlayerSnapshot {
    ctrl.snapshot()
}

#[tauri::command]
fn win_minimize(window: WebviewWindow) {
    let _ = window.minimize();
}

#[tauri::command]
fn win_toggle_maximize(window: WebviewWindow) -> bool {
    let is_max = window.is_maximized().unwrap_or(false);
    if is_max {
        let _ = window.unmaximize();
        false
    } else {
        let _ = window.maximize();
        true
    }
}

#[tauri::command]
fn win_toggle_fullscreen(window: WebviewWindow) -> bool {
    let next = !window.is_fullscreen().unwrap_or(false);
    let _ = window.set_fullscreen(next);
    next
}

#[tauri::command]
fn win_is_maximized(window: WebviewWindow) -> bool {
    window.is_maximized().unwrap_or(false) || window.is_fullscreen().unwrap_or(false)
}

#[tauri::command]
fn win_start_resize(window: WebviewWindow, direction: String) -> Result<(), String> {
    trigger_native_resize(&window, &direction)
}

#[tauri::command]
fn win_close(window: WebviewWindow) {
    let _ = window.close();
}

#[tauri::command]
async fn ota_check_update(
    ota: State<'_, OtaManager>,
    repo: String,
) -> Result<OtaCheckResult, String> {
    ota.check_update(&repo).await
}

#[tauri::command]
fn ota_download_and_install(
    app: AppHandle,
    ota: State<'_, OtaManager>,
    msi_url: String,
    msi_name: String,
    expected_sha256: String,
    mirror_index: u8,
) -> Result<(), String> {
    ota.start_download_and_install(app, msi_url, msi_name, expected_sha256, mirror_index)
}

#[tauri::command]
fn ota_get_status(ota: State<'_, OtaManager>) -> OtaDownloadStatus {
    ota.get_status()
}

#[tauri::command]
fn ota_cleanup_old(ota: State<'_, OtaManager>) -> u64 {
    ota.cleanup_old_installers()
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .manage(PlayerController::default())
        .manage(OtaManager::default())
        .setup(|app| {
            if let Some(win) = app.get_webview_window("main") {
                apply_native_rounded_corners(&win);
            }
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            get_app_version,
            load_state,
            save_state,
            get_video_thumbnail,
            scan_library,
            pick_video_file,
            pick_subtitle_file,
            pick_folder,
            mpv_play,
            mpv_stop,
            mpv_toggle_pause,
            mpv_seek_absolute,
            mpv_seek_relative,
            mpv_frame_step,
            mpv_set_volume,
            mpv_set_speed,
            mpv_set_audio_track,
            mpv_set_audio_downmix,
            mpv_set_ab_loop,
            mpv_set_video_filters,
            mpv_set_eq_bands,
            mpv_set_subtitle_style,
            mpv_add_subtitle,
            mpv_screenshot,
            mpv_set_mini_player,
            mpv_get_snapshot,
            win_minimize,
            win_toggle_maximize,
            win_toggle_fullscreen,
            win_is_maximized,
            win_start_resize,
            win_close,
            ota_check_update,
            ota_download_and_install,
            ota_get_status,
            ota_cleanup_old
        ])
        .run(tauri::generate_context!())
        .expect("error while running Video Player Pro Desktop");
}