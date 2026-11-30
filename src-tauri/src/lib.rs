mod library;
mod player;

use library::scanner::{
    load_persisted_state, save_persisted_state, scan_local_videos, AppPersistedState,
    LibraryScanResult,
};
use player::controller::{PlayerController, PlayerSnapshot};
use tauri::{State, WebviewWindow};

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
fn win_toggle_maximize(window: WebviewWindow) {
    if window.is_maximized().unwrap_or(false) {
        let _ = window.unmaximize();
    } else {
        let _ = window.maximize();
    }
}

#[tauri::command]
fn win_toggle_fullscreen(window: WebviewWindow) -> bool {
    let next = !window.is_fullscreen().unwrap_or(false);
    let _ = window.set_fullscreen(next);
    next
}

#[tauri::command]
fn win_close(window: WebviewWindow) {
    let _ = window.close();
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .manage(PlayerController::default())
        .invoke_handler(tauri::generate_handler![
            get_app_version,
            load_state,
            save_state,
            scan_library,
            get_video_thumbnail,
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
            win_close
        ])
        .run(tauri::generate_context!())
        .expect("error while running Video Player Pro Desktop");
}