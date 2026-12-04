mod library;
mod network;
mod player;
mod stream;
mod updater;
mod vault;
mod youtube;

use library::file_ops::{
    copy_video_file, create_folder, delete_video_file, get_file_details, move_video_file,
    path_exists, rename_video_file, reveal_in_explorer, FileDetails,
};
use library::scanner::{
    load_library_cache as load_cached_library, load_persisted_state, save_persisted_state,
    scan_local_videos, AppPersistedState, CloudAccount, LibraryScanResult, YtVideoCard,
};
use network::cloud_ops::{
    browse_cloud_account, connect_smb_share, resolve_gdrive_public, start_gdrive_oauth, CloudEntry,
    CloudResolvedLink,
};
use network::cloud_proxy::{CloudManager, OAuthPollResult};
use network::lan_server::{LanServerManager, LanServerStatus};
use player::controller::{PlaybackInitOptions, PlayerController, PlayerSnapshot, VideoNerdStats};
use std::path::Path;
use stream::downloader::{
    check_duplicate_stream, DuplicateCheckResult, StreamDownloadManager, StreamDownloadTask,
};
use stream::m3u::{
    export_json_dialog, fetch_and_parse_m3u_url, import_json_dialog, parse_m3u_file,
    pick_and_parse_m3u_file, IptvChannel, M3uFileLoadResult,
};
use tauri::{AppHandle, Emitter, LogicalSize, Manager, State, WebviewWindow};
use updater::ota::{OtaCheckResult, OtaDownloadStatus, OtaManager};
use vault::manager::{VaultItemView, VaultManager, VaultOpProgress, VaultStatus};
use youtube::auth as yt_auth;
use youtube::web_player as yt_web;
use youtube::yt_dlp::{yt_pick_folder, YouTubeManager, YtDownloadTask, YtEngineStatus, YtResolvedVideo};

fn extract_win32_wid(window: &WebviewWindow) -> Result<i64, String> {
    use raw_window_handle::{HasWindowHandle, RawWindowHandle};
    let handle = window.window_handle().map_err(|e| e.to_string())?;
    match handle.as_raw() {
        RawWindowHandle::Win32(h) => Ok(h.hwnd.get() as i64),
        _ => Err("Ch\u{1EC9} h\u{1ED7} tr\u{1EE3} c\u{1EED}a s\u{1ED5} Windows Win32".to_string()),
    }
}

#[cfg(target_os = "windows")]
fn apply_native_rounded_corners(window: &WebviewWindow) {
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

    if let Ok(wid) = extract_win32_wid(window) {
        let hwnd = wid as *mut c_void;
        let pref: u32 = 2;
        unsafe {
            DwmSetWindowAttribute(hwnd, 33, &pref as *const u32 as *const c_void, 4);
        }
    }
}

#[cfg(not(target_os = "windows"))]
fn apply_native_rounded_corners(_window: &WebviewWindow) {}

#[cfg(target_os = "windows")]
fn trigger_native_resize(window: &WebviewWindow, direction: &str) -> Result<(), String> {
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
        "w" => 10,
        "e" => 11,
        "n" => 12,
        "nw" => 13,
        "ne" => 14,
        "s" => 15,
        "sw" => 16,
        "se" => 17,
        _ => return Err("Invalid resize direction".to_string()),
    };

    let hwnd_val = extract_win32_wid(window)? as isize;
    window
        .run_on_main_thread(move || unsafe {
            let mut pt = Point { x: 0, y: 0 };
            GetCursorPos(&mut pt);
            let lparam = ((pt.y as isize & 0xFFFF) << 16) | (pt.x as isize & 0xFFFF);
            ReleaseCapture();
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
fn get_launch_file() -> Option<String> {
    for arg in std::env::args().skip(1) {
        if !arg.starts_with('-') && Path::new(&arg).is_file() {
            return Some(arg);
        }
    }
    None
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
async fn clear_thumbnail_cache() -> u64 {
    tauri::async_runtime::spawn_blocking(library::thumbnail::clear_thumbnail_cache)
        .await
        .unwrap_or(0)
}

#[tauri::command]
async fn load_library_cache() -> Option<LibraryScanResult> {
    tauri::async_runtime::spawn_blocking(load_cached_library)
        .await
        .ok()
        .flatten()
}

#[tauri::command]
async fn scan_library(custom_folders: Vec<String>) -> Result<LibraryScanResult, String> {
    tauri::async_runtime::spawn_blocking(move || scan_local_videos(&custom_folders))
        .await
        .map_err(|e| e.to_string())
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
fn pick_video_files() -> Vec<String> {
    rfd::FileDialog::new()
        .add_filter(
            "Video",
            &["mp4", "mkv", "webm", "mov", "avi", "ts", "m4v", "flv", "wmv"],
        )
        .pick_files()
        .unwrap_or_default()
        .into_iter()
        .map(|p| p.to_string_lossy().to_string())
        .collect()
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

// --- File Manager Commands ---
#[tauri::command]
async fn fs_rename_file(old_path: String, new_name: String) -> Result<String, String> {
    tauri::async_runtime::spawn_blocking(move || rename_video_file(&old_path, &new_name))
        .await
        .map_err(|e| e.to_string())?
}

#[tauri::command]
async fn fs_move_file(src_path: String, dest_dir: String) -> Result<String, String> {
    tauri::async_runtime::spawn_blocking(move || move_video_file(&src_path, &dest_dir))
        .await
        .map_err(|e| e.to_string())?
}

#[tauri::command]
async fn fs_copy_file(src_path: String, dest_dir: String) -> Result<String, String> {
    tauri::async_runtime::spawn_blocking(move || copy_video_file(&src_path, &dest_dir))
        .await
        .map_err(|e| e.to_string())?
}

#[tauri::command]
async fn fs_delete_file(path: String, permanent: bool) -> Result<(), String> {
    tauri::async_runtime::spawn_blocking(move || delete_video_file(&path, permanent))
        .await
        .map_err(|e| e.to_string())?
}

#[tauri::command]
async fn fs_create_folder(parent_dir: String, folder_name: String) -> Result<String, String> {
    tauri::async_runtime::spawn_blocking(move || create_folder(&parent_dir, &folder_name))
        .await
        .map_err(|e| e.to_string())?
}

#[tauri::command]
fn fs_reveal_in_explorer(path: String) -> Result<(), String> {
    reveal_in_explorer(&path)
}

#[tauri::command]
async fn fs_get_file_details(path: String) -> Result<FileDetails, String> {
    tauri::async_runtime::spawn_blocking(move || get_file_details(&path))
        .await
        .map_err(|e| e.to_string())?
}

#[tauri::command]
fn fs_path_exists(path: String) -> bool {
    path_exists(&path)
}

// --- Stream & IPTV M3U Commands ---
#[tauri::command]
async fn stream_fetch_m3u_url(url: String) -> Result<Vec<IptvChannel>, String> {
    fetch_and_parse_m3u_url(&url).await
}

#[tauri::command]
async fn stream_pick_and_parse_m3u() -> Result<Option<M3uFileLoadResult>, String> {
    tauri::async_runtime::spawn_blocking(pick_and_parse_m3u_file)
        .await
        .map_err(|e| e.to_string())?
}

#[tauri::command]
async fn stream_parse_m3u_file(path: String) -> Result<Vec<IptvChannel>, String> {
    tauri::async_runtime::spawn_blocking(move || parse_m3u_file(&path))
        .await
        .map_err(|e| e.to_string())?
}

#[tauri::command]
async fn stream_export_json(
    default_name: String,
    json_content: String,
) -> Result<Option<String>, String> {
    tauri::async_runtime::spawn_blocking(move || export_json_dialog(&default_name, &json_content))
        .await
        .map_err(|e| e.to_string())?
}

#[tauri::command]
async fn stream_import_json() -> Result<Option<String>, String> {
    tauri::async_runtime::spawn_blocking(import_json_dialog)
        .await
        .map_err(|e| e.to_string())?
}

// --- Stream Downloader Commands ---
#[tauri::command]
fn stream_check_duplicate(
    url: String,
    title: String,
    known_path: Option<String>,
) -> DuplicateCheckResult {
    check_duplicate_stream(&url, &title, known_path)
}

#[tauri::command]
fn stream_start_download(
    mgr: State<'_, StreamDownloadManager>,
    url: String,
    title: String,
    mode: String,
) -> Result<String, String> {
    mgr.start_download(url, title, mode)
}

#[tauri::command]
fn stream_cancel_download(mgr: State<'_, StreamDownloadManager>, task_id: String) {
    mgr.cancel_task(&task_id);
}

#[tauri::command]
fn stream_list_downloads(mgr: State<'_, StreamDownloadManager>) -> Vec<StreamDownloadTask> {
    mgr.list_tasks()
}

#[tauri::command]
fn stream_clear_downloads(mgr: State<'_, StreamDownloadManager>) {
    mgr.clear_finished();
}

// --- Cloud Hub Commands ---
#[tauri::command]
fn cloud_sync_accounts(mgr: State<'_, CloudManager>, accounts: Vec<CloudAccount>) {
    mgr.sync_accounts(accounts);
}

#[tauri::command]
fn cloud_get_proxy_port(mgr: State<'_, CloudManager>) -> u16 {
    mgr.get_port()
}

#[tauri::command]
fn cloud_resolve_gdrive_public(
    mgr: State<'_, CloudManager>,
    url_or_id: String,
) -> Result<CloudResolvedLink, String> {
    resolve_gdrive_public(mgr.get_port(), &url_or_id)
}

#[tauri::command]
fn cloud_gdrive_start_oauth(
    mgr: State<'_, CloudManager>,
    account_name: String,
    client_id: String,
    client_secret: String,
) -> Result<String, String> {
    start_gdrive_oauth(&mgr, account_name, client_id, client_secret)
}

#[tauri::command]
fn cloud_gdrive_poll_oauth(mgr: State<'_, CloudManager>) -> OAuthPollResult {
    mgr.poll_oauth()
}

#[tauri::command]
async fn cloud_browse(
    mgr: State<'_, CloudManager>,
    account_id: String,
    folder_path: String,
) -> Result<Vec<CloudEntry>, String> {
    browse_cloud_account(&mgr, &account_id, &folder_path).await
}

#[tauri::command]
async fn cloud_smb_connect(
    unc_path: String,
    username: String,
    password: String,
) -> Result<String, String> {
    tauri::async_runtime::spawn_blocking(move || connect_smb_share(&unc_path, &username, &password))
        .await
        .map_err(|e| e.to_string())?
}

// --- Local LAN Server Commands ---
#[tauri::command]
async fn lan_start_server(
    lan: State<'_, LanServerManager>,
    port: u16,
    custom_folders: Vec<String>,
) -> Result<LanServerStatus, String> {
    lan.start(port, custom_folders).await
}

#[tauri::command]
fn lan_stop_server(lan: State<'_, LanServerManager>) -> LanServerStatus {
    lan.stop()
}

#[tauri::command]
fn lan_get_status(lan: State<'_, LanServerManager>) -> LanServerStatus {
    lan.status()
}

#[tauri::command]
async fn lan_refresh_library(
    lan: State<'_, LanServerManager>,
    custom_folders: Vec<String>,
) -> Result<LanServerStatus, String> {
    lan.refresh_videos(custom_folders).await
}

// --- Encrypted Vault Commands ---
#[tauri::command]
fn vault_get_status(vm: State<'_, VaultManager>) -> VaultStatus {
    vm.get_status()
}

#[tauri::command]
async fn vault_setup(
    vm: State<'_, VaultManager>,
    real_pin: String,
    decoy_pin: Option<String>,
) -> Result<VaultStatus, String> {
    let v = vm.inner().clone();
    tauri::async_runtime::spawn_blocking(move || v.setup(real_pin, decoy_pin))
        .await
        .map_err(|e| e.to_string())?
}

#[tauri::command]
async fn vault_unlock(vm: State<'_, VaultManager>, pin: String) -> Result<VaultStatus, String> {
    let v = vm.inner().clone();
    tauri::async_runtime::spawn_blocking(move || v.unlock(pin))
        .await
        .map_err(|e| e.to_string())?
}

#[tauri::command]
async fn vault_lock(
    vm: State<'_, VaultManager>,
    ctrl: State<'_, PlayerController>,
) -> Result<VaultStatus, String> {
    vm.lock();
    let c = ctrl.inner().clone();
    let _ = tauri::async_runtime::spawn_blocking(move || c.stop_if_vault()).await;
    Ok(vm.get_status())
}

#[tauri::command]
fn vault_set_auto_lock(vm: State<'_, VaultManager>, enabled: bool) -> Result<VaultStatus, String> {
    vm.set_auto_lock(enabled)
}

#[tauri::command]
async fn vault_change_real_pin(
    vm: State<'_, VaultManager>,
    old_pin: String,
    new_pin: String,
) -> Result<(), String> {
    let v = vm.inner().clone();
    tauri::async_runtime::spawn_blocking(move || v.change_real_pin(old_pin, new_pin))
        .await
        .map_err(|e| e.to_string())?
}

#[tauri::command]
async fn vault_set_decoy_pin(
    vm: State<'_, VaultManager>,
    new_decoy_pin: Option<String>,
) -> Result<VaultStatus, String> {
    let v = vm.inner().clone();
    tauri::async_runtime::spawn_blocking(move || v.set_decoy_pin(new_decoy_pin))
        .await
        .map_err(|e| e.to_string())?
}

#[tauri::command]
fn vault_list_items(
    vm: State<'_, VaultManager>,
    cm: State<'_, CloudManager>,
) -> Result<Vec<VaultItemView>, String> {
    vm.list_items(cm.get_port())
}

#[tauri::command]
fn vault_import_files(
    vm: State<'_, VaultManager>,
    paths: Vec<String>,
    delete_original: bool,
) -> Result<(), String> {
    vm.start_import_files(paths, delete_original)
}

#[tauri::command]
fn vault_export_item(
    vm: State<'_, VaultManager>,
    item_id: String,
    dest_dir: String,
    remove_from_vault: bool,
) -> Result<(), String> {
    vm.start_export_item(item_id, dest_dir, remove_from_vault)
}

#[tauri::command]
fn vault_delete_item(vm: State<'_, VaultManager>, item_id: String) -> Result<(), String> {
    vm.delete_item(&item_id)
}

#[tauri::command]
fn vault_get_op_progress(vm: State<'_, VaultManager>) -> VaultOpProgress {
    vm.get_op_progress()
}

// --- YouTube Commands (yt-dlp + WebView2 Login + SponsorBlock) ---
#[tauri::command]
async fn yt_get_engine_status(yt: State<'_, YouTubeManager>) -> Result<YtEngineStatus, String> {
    let mgr = yt.inner().clone();
    tauri::async_runtime::spawn_blocking(move || mgr.get_engine_status())
        .await
        .map_err(|e| e.to_string())
}

#[tauri::command]
fn yt_install_or_update_engine(
    yt: State<'_, YouTubeManager>,
    mirror_index: u8,
) -> Result<(), String> {
    yt.install_or_update_engine(mirror_index)
}

#[tauri::command]
fn yt_install_ffmpeg(yt: State<'_, YouTubeManager>) -> Result<(), String> {
    yt.install_ffmpeg()
}

#[tauri::command]
async fn yt_open_web_player(
    app: AppHandle,
    cm: State<'_, CloudManager>,
    url: String,
    left: f64,
    top: f64,
    right: f64,
    bottom: f64,
    expanded: Option<bool>,
    sponsor_block: Option<bool>,
    lite_mode: Option<bool>,
    dl_btn: Option<bool>,
) -> Result<(), String> {
    let port = cm.get_port();
    yt_web::open_web_player(
        &app,
        url,
        port,
        left,
        top,
        right,
        bottom,
        expanded.unwrap_or(false),
        sponsor_block.unwrap_or(true),
        lite_mode.unwrap_or(true),
        dl_btn.unwrap_or(true),
    )
}

#[tauri::command]
async fn yt_resize_web_player(
    app: AppHandle,
    left: f64,
    top: f64,
    right: f64,
    bottom: f64,
    expanded: Option<bool>,
) -> Result<(), String> {
    yt_web::resize_web_player(&app, left, top, right, bottom, expanded.unwrap_or(false));
    Ok(())
}

#[tauri::command]
async fn yt_set_web_player_visible(
    app: AppHandle,
    visible: bool,
    pause_on_hide: Option<bool>,
) -> Result<(), String> {
    yt_web::set_web_player_visible(&app, visible, pause_on_hide.unwrap_or(false));
    Ok(())
}

#[tauri::command]
async fn yt_get_web_player_url(app: AppHandle) -> Option<String> {
    yt_web::get_web_player_url(&app)
}

#[tauri::command]
async fn yt_close_web_player(app: AppHandle) -> Result<(), String> {
    yt_web::close_web_player(&app);
    Ok(())
}

#[tauri::command]
async fn yt_open_login_window(app: AppHandle) -> Result<(), String> {
    yt_auth::open_login_window(&app)
}

#[tauri::command]
async fn yt_close_login_window(app: AppHandle) -> Result<(), String> {
    yt_auth::close_login_window(&app);
    yt_web::close_web_player(&app);
    Ok(())
}

#[tauri::command]
async fn yt_open_download_window(app: AppHandle) -> Result<(), String> {
    yt_web::open_download_window(&app)
}

#[tauri::command]
async fn yt_get_pending_download(window: tauri::Window) -> Option<yt_web::PendingDownload> {
    yt_web::take_pending_download(&window)
}

#[tauri::command]
async fn yt_close_download_window(app: AppHandle) -> Result<(), String> {
    yt_web::close_download_window(&app);
    Ok(())
}

#[tauri::command]
async fn yt_set_dl_btn(app: AppHandle, enabled: bool) -> Result<(), String> {
    yt_web::set_dl_btn(&app, enabled);
    Ok(())
}

#[tauri::command]
async fn yt_capture_login_cookies(app: AppHandle) -> Result<usize, String> {
    yt_auth::capture_login_cookies(&app)
}

#[tauri::command]
async fn yt_import_cookies_file() -> Result<Option<usize>, String> {
    tauri::async_runtime::spawn_blocking(yt_auth::import_cookies_file)
        .await
        .map_err(|e| e.to_string())?
}

#[tauri::command]
fn yt_logout(app: AppHandle) -> Result<(), String> {
    yt_auth::logout(&app)
}

#[tauri::command]
async fn yt_search(
    yt: State<'_, YouTubeManager>,
    query: String,
) -> Result<Vec<YtVideoCard>, String> {
    yt.search(query).await
}

#[tauri::command]
async fn yt_fetch_feed(
    yt: State<'_, YouTubeManager>,
    feed_kind: String,
) -> Result<Vec<YtVideoCard>, String> {
    yt.fetch_feed(feed_kind).await
}

#[tauri::command]
async fn yt_refresh_session(app: AppHandle) -> Result<usize, String> {
    yt_auth::silent_refresh_cookies(app).await
}

#[tauri::command]
async fn yt_resolve_video(
    app: AppHandle,
    yt: State<'_, YouTubeManager>,
    cm: State<'_, CloudManager>,
    url: String,
    force_refresh: Option<bool>,
) -> Result<YtResolvedVideo, String> {
    let yt_mgr = yt.inner().clone();
    let cm_mgr = cm.inner().clone();
    yt_mgr
        .resolve_video(&app, &cm_mgr, url, force_refresh.unwrap_or(false))
        .await
}

#[tauri::command]
fn yt_get_last_proxy_error(cm: State<'_, CloudManager>) -> Option<String> {
    cm.get_last_yt_error()
}

#[tauri::command]
fn yt_start_download(
    yt: State<'_, YouTubeManager>,
    url: String,
    title: String,
    mode: String,
    incognito: bool,
) -> Result<String, String> {
    yt.start_download(url, title, mode, incognito)
}

#[tauri::command]
fn yt_list_downloads(yt: State<'_, YouTubeManager>) -> Vec<YtDownloadTask> {
    yt.list_downloads()
}

#[tauri::command]
fn yt_cancel_download(yt: State<'_, YouTubeManager>, task_id: String) {
    yt.cancel_download(&task_id);
}

#[tauri::command]
fn yt_clear_downloads(yt: State<'_, YouTubeManager>) {
    yt.clear_downloads();
}

// --- Player Commands ---
#[tauri::command]
async fn mpv_play(
    window: WebviewWindow,
    ctrl: State<'_, PlayerController>,
    target: String,
    start_sec: f64,
    init_opts: Option<PlaybackInitOptions>,
) -> Result<(), String> {
    let wid = extract_win32_wid(&window)?;
    let c = ctrl.inner().clone();
    tauri::async_runtime::spawn_blocking(move || c.play_by_wid(wid, &target, start_sec, init_opts))
        .await
        .map_err(|e| e.to_string())?
}

#[tauri::command]
async fn mpv_stop(window: WebviewWindow, ctrl: State<'_, PlayerController>) -> Result<(), String> {
    let c = ctrl.inner().clone();
    let restore_size = tauri::async_runtime::spawn_blocking(move || c.stop_playback())
        .await
        .map_err(|e| e.to_string())??;
    if let Some((w, h)) = restore_size {
        let _ = window.set_always_on_top(false);
        let _ = window.set_size(LogicalSize::new(w, h));
    }
    Ok(())
}

#[tauri::command]
async fn mpv_toggle_pause(ctrl: State<'_, PlayerController>) -> Result<bool, String> {
    let c = ctrl.inner().clone();
    tauri::async_runtime::spawn_blocking(move || c.toggle_pause())
        .await
        .map_err(|e| e.to_string())?
}

#[tauri::command]
async fn mpv_set_pause(ctrl: State<'_, PlayerController>, paused: bool) -> Result<(), String> {
    let c = ctrl.inner().clone();
    tauri::async_runtime::spawn_blocking(move || c.set_pause(paused))
        .await
        .map_err(|e| e.to_string())?
}

#[tauri::command]
async fn mpv_seek_absolute(ctrl: State<'_, PlayerController>, sec: f64) -> Result<(), String> {
    let c = ctrl.inner().clone();
    tauri::async_runtime::spawn_blocking(move || c.seek_absolute(sec))
        .await
        .map_err(|e| e.to_string())?
}

#[tauri::command]
async fn mpv_seek_relative(ctrl: State<'_, PlayerController>, delta_sec: f64) -> Result<(), String> {
    let c = ctrl.inner().clone();
    tauri::async_runtime::spawn_blocking(move || c.seek_relative(delta_sec))
        .await
        .map_err(|e| e.to_string())?
}

#[tauri::command]
async fn mpv_frame_step(ctrl: State<'_, PlayerController>, forward: bool) -> Result<(), String> {
    let c = ctrl.inner().clone();
    tauri::async_runtime::spawn_blocking(move || c.frame_step(forward))
        .await
        .map_err(|e| e.to_string())?
}

#[tauri::command]
async fn mpv_set_volume(ctrl: State<'_, PlayerController>, volume: f64) -> Result<(), String> {
    let c = ctrl.inner().clone();
    tauri::async_runtime::spawn_blocking(move || c.set_volume(volume))
        .await
        .map_err(|e| e.to_string())?
}

#[tauri::command]
async fn mpv_set_speed(ctrl: State<'_, PlayerController>, speed: f64) -> Result<(), String> {
    let c = ctrl.inner().clone();
    tauri::async_runtime::spawn_blocking(move || c.set_speed(speed))
        .await
        .map_err(|e| e.to_string())?
}

#[tauri::command]
async fn mpv_set_sub_delay(ctrl: State<'_, PlayerController>, delay_sec: f64) -> Result<(), String> {
    let c = ctrl.inner().clone();
    tauri::async_runtime::spawn_blocking(move || c.set_sub_delay(delay_sec))
        .await
        .map_err(|e| e.to_string())?
}

#[tauri::command]
async fn mpv_set_audio_delay(
    ctrl: State<'_, PlayerController>,
    delay_sec: f64,
) -> Result<(), String> {
    let c = ctrl.inner().clone();
    tauri::async_runtime::spawn_blocking(move || c.set_audio_delay(delay_sec))
        .await
        .map_err(|e| e.to_string())?
}

#[tauri::command]
async fn mpv_set_audio_track(ctrl: State<'_, PlayerController>, aid: i64) -> Result<(), String> {
    let c = ctrl.inner().clone();
    tauri::async_runtime::spawn_blocking(move || c.set_audio_track(aid))
        .await
        .map_err(|e| e.to_string())?
}

#[tauri::command]
async fn mpv_set_audio_downmix(ctrl: State<'_, PlayerController>, stereo: bool) -> Result<(), String> {
    let c = ctrl.inner().clone();
    tauri::async_runtime::spawn_blocking(move || c.set_audio_downmix(stereo))
        .await
        .map_err(|e| e.to_string())?
}

#[tauri::command]
async fn mpv_set_ab_loop(ctrl: State<'_, PlayerController>, point: String) -> Result<(), String> {
    let c = ctrl.inner().clone();
    tauri::async_runtime::spawn_blocking(move || c.set_ab_loop(&point))
        .await
        .map_err(|e| e.to_string())?
}

#[tauri::command]
#[allow(clippy::too_many_arguments)]
async fn mpv_set_video_filters(
    ctrl: State<'_, PlayerController>,
    saturation: i32,
    contrast: i32,
    brightness: i32,
    gamma: i32,
    mirror: bool,
    zoom_percent: i32,
    rotate: i32,
    sharpen: i32,
    aspect_mode: String,
) -> Result<(), String> {
    let c = ctrl.inner().clone();
    tauri::async_runtime::spawn_blocking(move || {
        c.set_video_filters(
            saturation,
            contrast,
            brightness,
            gamma,
            mirror,
            zoom_percent,
            rotate,
            sharpen,
            &aspect_mode,
        )
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
async fn mpv_set_audio_filters(
    ctrl: State<'_, PlayerController>,
    eq_enabled: bool,
    bands: Vec<f32>,
    night_mode: bool,
) -> Result<(), String> {
    let c = ctrl.inner().clone();
    tauri::async_runtime::spawn_blocking(move || c.set_audio_filters(eq_enabled, bands, night_mode))
        .await
        .map_err(|e| e.to_string())?
}

#[tauri::command]
async fn mpv_set_eq_bands(ctrl: State<'_, PlayerController>, bands: Vec<f32>) -> Result<(), String> {
    let c = ctrl.inner().clone();
    tauri::async_runtime::spawn_blocking(move || c.set_eq_bands(bands))
        .await
        .map_err(|e| e.to_string())?
}

#[tauri::command]
async fn mpv_set_subtitle_style(
    ctrl: State<'_, PlayerController>,
    visible: bool,
    scale: f64,
    color: String,
) -> Result<(), String> {
    let c = ctrl.inner().clone();
    tauri::async_runtime::spawn_blocking(move || c.set_subtitle_style(visible, scale, &color))
        .await
        .map_err(|e| e.to_string())?
}

#[tauri::command]
async fn mpv_add_subtitle(ctrl: State<'_, PlayerController>, path: String) -> Result<(), String> {
    let c = ctrl.inner().clone();
    tauri::async_runtime::spawn_blocking(move || c.add_subtitle_file(&path))
        .await
        .map_err(|e| e.to_string())?
}

#[tauri::command]
async fn mpv_screenshot(ctrl: State<'_, PlayerController>) -> Result<String, String> {
    let c = ctrl.inner().clone();
    tauri::async_runtime::spawn_blocking(move || c.take_screenshot())
        .await
        .map_err(|e| e.to_string())?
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
async fn mpv_get_snapshot(ctrl: State<'_, PlayerController>) -> Result<PlayerSnapshot, String> {
    let c = ctrl.inner().clone();
    tauri::async_runtime::spawn_blocking(move || c.snapshot())
        .await
        .map_err(|e| e.to_string())
}

#[tauri::command]
async fn mpv_get_nerd_stats(ctrl: State<'_, PlayerController>) -> Result<VideoNerdStats, String> {
    let c = ctrl.inner().clone();
    tauri::async_runtime::spawn_blocking(move || c.get_nerd_stats())
        .await
        .map_err(|e| e.to_string())
}

// --- Window Commands ---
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
fn win_close(app: AppHandle) {
    let vm = app.state::<VaultManager>();
    vm.lock();
    let lan = app.state::<LanServerManager>();
    lan.stop();
    yt_auth::close_login_window(&app);
    yt_web::close_web_player(&app);
    app.exit(0);
}

// --- OTA Commands ---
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
    let cloud_mgr = CloudManager::default();
    let vault_mgr = VaultManager::default();
    let initial_state = load_persisted_state();
    cloud_mgr.sync_accounts(initial_state.cloud_accounts);

    tauri::Builder::default()
        .manage(PlayerController::default())
        .manage(OtaManager::default())
        .manage(StreamDownloadManager::default())
        .manage(cloud_mgr.clone())
        .manage(vault_mgr.clone())
        .manage(LanServerManager::default())
        .manage(YouTubeManager::default())
        .on_window_event(|window, event| match event {
            tauri::WindowEvent::DragDrop(tauri::DragDropEvent::Drop { paths, .. }) => {
                let list: Vec<String> = paths
                    .iter()
                    .map(|p| p.to_string_lossy().to_string())
                    .collect();
                if !list.is_empty() {
                    let _ = window.emit("native-file-drop", list);
                }
            }
            tauri::WindowEvent::CloseRequested { .. } => {
                if window.label() == "main" {
                    let app_h = window.app_handle();
                    app_h.state::<VaultManager>().lock();
                    app_h.state::<LanServerManager>().stop();
                    yt_auth::close_login_window(app_h);
                    yt_web::close_web_player(app_h);
                    app_h.exit(0);
                } else if window.label() == "yt_login" || window.label() == "yt_player" {
                    let app_h = window.app_handle();
                    if let Some(wv) = app_h.get_webview_window(window.label()) {
                        if yt_auth::capture_login_cookies_from_window(&wv, false).is_ok() {
                            let _ = app_h.emit("yt-login-updated", ());
                        }
                    }
                }
            }
            tauri::WindowEvent::Resized(_) => {
                if window.label() == "main" {
                    yt_web::sync_web_player_to_window(window);
                    let _ = window.app_handle().emit("main-window-resized", ());
                }
                if window.is_minimized().unwrap_or(false) {
                    let vm = window.state::<VaultManager>();
                    if vm.should_auto_lock_on_minimize() && vm.lock() {
                        let ctrl = window.state::<PlayerController>().inner().clone();
                        tauri::async_runtime::spawn_blocking(move || {
                            ctrl.stop_if_vault();
                        });
                        let _ = window.emit("vault-auto-locked", ());
                    }
                }
            }
            _ => {}
        })
        .setup(move |app| {
            let cm = cloud_mgr.clone();
            let vm = vault_mgr.clone();
            tauri::async_runtime::spawn(async move {
                cm.start_proxy_server(vm).await;
            });

            if let Some(win) = app.get_webview_window("main") {
                apply_native_rounded_corners(&win);
                if let Ok(wid) = extract_win32_wid(&win) {
                    let ctrl = app.state::<PlayerController>().inner().clone();
                    tauri::async_runtime::spawn_blocking(move || {
                        let _ = ctrl.prewarm(wid);
                    });
                }
            }
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            get_app_version,
            get_launch_file,
            load_state,
            save_state,
            get_video_thumbnail,
            clear_thumbnail_cache,
            load_library_cache,
            scan_library,
            pick_video_file,
            pick_video_files,
            pick_subtitle_file,
            pick_folder,
            fs_rename_file,
            fs_move_file,
            fs_copy_file,
            fs_delete_file,
            fs_create_folder,
            fs_reveal_in_explorer,
            fs_get_file_details,
            fs_path_exists,
            stream_fetch_m3u_url,
            stream_pick_and_parse_m3u,
            stream_parse_m3u_file,
            stream_export_json,
            stream_import_json,
            stream_check_duplicate,
            stream_start_download,
            stream_cancel_download,
            stream_list_downloads,
            stream_clear_downloads,
            cloud_sync_accounts,
            cloud_get_proxy_port,
            cloud_resolve_gdrive_public,
            cloud_gdrive_start_oauth,
            cloud_gdrive_poll_oauth,
            cloud_browse,
            cloud_smb_connect,
            lan_start_server,
            lan_stop_server,
            lan_get_status,
            lan_refresh_library,
            vault_get_status,
            vault_setup,
            vault_unlock,
            vault_lock,
            vault_set_auto_lock,
            vault_change_real_pin,
            vault_set_decoy_pin,
            vault_list_items,
            vault_import_files,
            vault_export_item,
            vault_delete_item,
            vault_get_op_progress,
            yt_get_engine_status,
            yt_install_or_update_engine,
            yt_install_ffmpeg,
            yt_open_web_player,
            yt_resize_web_player,
            yt_set_web_player_visible,
            yt_get_web_player_url,
            yt_close_web_player,
            yt_open_login_window,
            yt_open_download_window,
            yt_get_pending_download,
            yt_close_download_window,
            yt_set_dl_btn,
            yt_close_login_window,
            yt_capture_login_cookies,
            yt_import_cookies_file,
            yt_refresh_session,
            yt_logout,
            yt_search,
            yt_fetch_feed,
            yt_resolve_video,
            yt_get_last_proxy_error,
            yt_pick_folder,
        yt_start_download,
            yt_list_downloads,
            yt_cancel_download,
            yt_clear_downloads,
            mpv_play,
            mpv_stop,
            mpv_toggle_pause,
            mpv_set_pause,
            mpv_seek_absolute,
            mpv_seek_relative,
            mpv_frame_step,
            mpv_set_volume,
            mpv_set_speed,
            mpv_set_sub_delay,
            mpv_set_audio_delay,
            mpv_set_audio_track,
            mpv_set_audio_downmix,
            mpv_set_ab_loop,
            mpv_set_video_filters,
            mpv_set_audio_filters,
            mpv_set_eq_bands,
            mpv_set_subtitle_style,
            mpv_add_subtitle,
            mpv_screenshot,
            mpv_set_mini_player,
            mpv_get_snapshot,
            mpv_get_nerd_stats,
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