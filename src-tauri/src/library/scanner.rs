use directories::{ProjectDirs, UserDirs};
use serde::{Deserialize, Serialize};
use std::collections::{HashMap, HashSet};
use std::path::{Path, PathBuf};
use std::time::UNIX_EPOCH;
use walkdir::{DirEntry, WalkDir};

const VIDEO_EXTS: &[&str] = &[
    "mp4", "mkv", "webm", "mov", "avi", "ts", "m4v", "flv", "wmv", "mpg", "mpeg", "m2ts",
];

const IGNORED_DIRS: &[&str] = &[
    "$recycle.bin",
    "system volume information",
    "windows",
    "program files",
    "program files (x86)",
    "programdata",
    "appdata",
    "node_modules",
    ".git",
    "target",
    "recovery",
    "perflogs",
    "msocache",
    "config.msi",
    "__pycache__",
];

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DesktopVideoItem {
    pub id: String,
    pub display_name: String,
    pub path: String,
    pub folder: String,
    pub folder_path: String,
    pub size: u64,
    pub extension: String,
    pub modified_ms: u64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DesktopFolderSummary {
    pub name: String,
    pub path: String,
    pub count: usize,
    pub total_size: u64,
    pub preview_path: String,
    pub preview_modified_ms: u64,
    pub latest_modified_ms: u64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct LibraryScanResult {
    pub videos: Vec<DesktopVideoItem>,
    pub folders: Vec<DesktopFolderSummary>,
    pub scan_roots: Vec<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct WatchProgressEntry {
    pub position_sec: f64,
    pub duration_sec: f64,
    pub updated_at_ms: u64,
}

fn default_volume() -> f64 { 100.0 }
fn default_true() -> bool { true }
fn default_eq_bands() -> Vec<f32> { vec![0.0, 0.0, 0.0, 0.0, 0.0] }
fn default_sub_scale() -> f64 { 1.0 }
fn default_sub_color() -> String { "#FFFFFF".to_string() }
fn default_aspect_mode() -> String { "fit".to_string() }
fn default_speed() -> f64 { 1.0 }
fn default_zoom_percent() -> i32 { 100 }
fn default_stream_limit() -> u32 { 500 }

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct GlobalPlayerPrefs {
    #[serde(default = "default_volume")]
    pub volume: f64,
    #[serde(default = "default_true")]
    pub audio_downmix_stereo: bool,
    #[serde(default = "default_true")]
    pub eq_enabled: bool,
    #[serde(default)]
    pub night_mode: bool,
    #[serde(default = "default_eq_bands")]
    pub eq_bands: Vec<f32>,
    #[serde(default = "default_true")]
    pub sub_visible: bool,
    #[serde(default = "default_sub_scale")]
    pub sub_scale: f64,
    #[serde(default = "default_sub_color")]
    pub sub_color: String,
    #[serde(default = "default_aspect_mode")]
    pub aspect_mode: String,
}

impl Default for GlobalPlayerPrefs {
    fn default() -> Self {
        Self {
            volume: default_volume(),
            audio_downmix_stereo: true,
            eq_enabled: true,
            night_mode: false,
            eq_bands: default_eq_bands(),
            sub_visible: true,
            sub_scale: default_sub_scale(),
            sub_color: default_sub_color(),
            aspect_mode: default_aspect_mode(),
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PerVideoPrefs {
    #[serde(default = "default_speed")]
    pub speed: f64,
    #[serde(default)]
    pub audio_track_id: Option<i64>,
    #[serde(default)]
    pub external_sub_path: Option<String>,
    #[serde(default)]
    pub saturation: i32,
    #[serde(default)]
    pub contrast: i32,
    #[serde(default)]
    pub brightness: i32,
    #[serde(default)]
    pub gamma: i32,
    #[serde(default)]
    pub mirror: bool,
    #[serde(default = "default_zoom_percent")]
    pub zoom_percent: i32,
    #[serde(default)]
    pub rotate: i32,
    #[serde(default)]
    pub sharpen: i32,
    #[serde(default)]
    pub sub_delay: f64,
    #[serde(default)]
    pub audio_delay: f64,
}

impl Default for PerVideoPrefs {
    fn default() -> Self {
        Self {
            speed: 1.0,
            audio_track_id: None,
            external_sub_path: None,
            saturation: 0,
            contrast: 0,
            brightness: 0,
            gamma: 0,
            mirror: false,
            zoom_percent: 100,
            rotate: 0,
            sharpen: 0,
            sub_delay: 0.0,
            audio_delay: 0.0,
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct StreamEntry {
    pub id: String,
    pub url: String,
    pub title: String,
    #[serde(default)]
    pub pinned: bool,
    #[serde(default)]
    pub added_at_ms: u64,
    #[serde(default)]
    pub last_played_at_ms: u64,
    #[serde(default)]
    pub group: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct M3uSource {
    pub id: String,
    pub name: String,
    pub source_type: String,
    pub location: String,
    #[serde(default)]
    pub channel_count: usize,
    #[serde(default)]
    pub updated_at_ms: u64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DownloadedStreamRecord {
    pub url: String,
    pub file_path: String,
    pub file_name: String,
    #[serde(default)]
    pub size_bytes: u64,
    #[serde(default)]
    pub downloaded_at_ms: u64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CloudAccount {
    pub id: String,
    pub provider: String,
    pub name: String,
    #[serde(default)]
    pub url: String,
    #[serde(default)]
    pub username: String,
    #[serde(default)]
    pub password: String,
    #[serde(default)]
    pub client_id: String,
    #[serde(default)]
    pub client_secret: String,
    #[serde(default)]
    pub access_token: String,
    #[serde(default)]
    pub refresh_token: String,
    #[serde(default)]
    pub token_expiry_ms: u64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct VideoBookmark {
    pub id: String,
    pub time_sec: f64,
    pub label: String,
    #[serde(default)]
    pub created_at_ms: u64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct YtVideoCard {
    pub id: String,
    pub title: String,
    #[serde(default)]
    pub channel: String,
    pub url: String,
    #[serde(default)]
    pub thumbnail: String,
    #[serde(default)]
    pub duration_text: String,
    #[serde(default)]
    pub duration_sec: f64,
    #[serde(default)]
    pub view_count: u64,
}

fn default_yt_quality() -> u32 { 1080 }

fn default_lan_port() -> u16 { 8080 }
fn default_theme_engine() -> String { "liquid_glass".to_string() }
fn default_sub_variant() -> String { "cinema_netflix".to_string() }
fn default_glass_accent() -> String { "apple_ice".to_string() }
fn default_view_mode() -> String { "grid".to_string() }
fn default_folder_sort() -> String { "name_asc".to_string() }
fn default_ota_repo() -> String { "Melbournejr/ProPlayVideo-Desktop".to_string() }

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct AppPersistedState {
    #[serde(default = "default_theme_engine")]
    pub theme_engine: String,
    #[serde(default = "default_sub_variant")]
    pub sub_variant: String,
    #[serde(default = "default_glass_accent")]
    pub glass_accent: String,
    #[serde(default)]
    pub light_mode: bool,
    #[serde(default = "default_view_mode")]
    pub folder_view_mode: String,
    #[serde(default = "default_folder_sort")]
    pub folder_sort: String,
    #[serde(default = "default_view_mode")]
    pub video_view_mode: String,
    #[serde(default = "default_ota_repo")]
    pub ota_repo: String,
    #[serde(default)]
    pub custom_folders: Vec<String>,
    #[serde(default)]
    pub positions: HashMap<String, WatchProgressEntry>,
    #[serde(default)]
    pub watch_later: Vec<String>,
    #[serde(default)]
    pub history: Vec<String>,
    #[serde(default)]
    pub global_prefs: GlobalPlayerPrefs,
    #[serde(default)]
    pub video_prefs: HashMap<String, PerVideoPrefs>,
    #[serde(default)]
    pub stream_history: Vec<StreamEntry>,
    #[serde(default = "default_stream_limit")]
    pub stream_history_limit: u32,
    #[serde(default)]
    pub m3u_sources: Vec<M3uSource>,
    #[serde(default)]
    pub downloaded_streams: HashMap<String, DownloadedStreamRecord>,
    #[serde(default)]
    pub cloud_accounts: Vec<CloudAccount>,
    #[serde(default = "default_lan_port")]
    pub lan_server_port: u16,
    #[serde(default)]
    pub bookmarks: HashMap<String, Vec<VideoBookmark>>,
    #[serde(default = "default_true")]
    pub yt_sponsor_block: bool,
    #[serde(default = "default_true")]
    pub yt_incognito_download: bool,
    #[serde(default = "default_yt_quality")]
    pub yt_preferred_quality: u32,
    #[serde(default)]
    pub yt_history: Vec<YtVideoCard>,
}

impl AppPersistedState {
    pub fn default_state() -> Self {
        Self {
            theme_engine: default_theme_engine(),
            sub_variant: default_sub_variant(),
            glass_accent: default_glass_accent(),
            light_mode: false,
            folder_view_mode: default_view_mode(),
            folder_sort: default_folder_sort(),
            video_view_mode: default_view_mode(),
            ota_repo: default_ota_repo(),
            custom_folders: Vec::new(),
            positions: HashMap::new(),
            watch_later: Vec::new(),
            history: Vec::new(),
            global_prefs: GlobalPlayerPrefs::default(),
            video_prefs: HashMap::new(),
            stream_history: Vec::new(),
            stream_history_limit: default_stream_limit(),
            m3u_sources: Vec::new(),
            downloaded_streams: HashMap::new(),
            cloud_accounts: Vec::new(),
            lan_server_port: default_lan_port(),
            bookmarks: HashMap::new(),
            yt_sponsor_block: true,
            yt_incognito_download: true,
            yt_preferred_quality: default_yt_quality(),
            yt_history: Vec::new(),
        }
    }
}

pub fn app_data_dir() -> PathBuf {
    if let Some(proj) = ProjectDirs::from("com", "videoplayer", "ProPlayVideoDesktop") {
        let dir = proj.data_local_dir().to_path_buf();
        let _ = std::fs::create_dir_all(&dir);
        dir
    } else {
        std::env::temp_dir()
    }
}

pub fn load_persisted_state() -> AppPersistedState {
    let file = app_data_dir().join("desktop_state.json");
    if let Ok(text) = std::fs::read_to_string(&file) {
        if let Ok(mut parsed) = serde_json::from_str::<AppPersistedState>(&text) {
            if parsed.theme_engine.is_empty() { parsed.theme_engine = default_theme_engine(); }
            if parsed.glass_accent.is_empty() { parsed.glass_accent = default_glass_accent(); }
            if parsed.folder_view_mode.is_empty() { parsed.folder_view_mode = default_view_mode(); }
            if parsed.folder_sort.is_empty() { parsed.folder_sort = default_folder_sort(); }
            if parsed.video_view_mode.is_empty() { parsed.video_view_mode = default_view_mode(); }
            if parsed.ota_repo.is_empty() { parsed.ota_repo = default_ota_repo(); }
            if parsed.lan_server_port == 0 { parsed.lan_server_port = default_lan_port(); }
            if parsed.yt_preferred_quality == 0 { parsed.yt_preferred_quality = default_yt_quality(); }
            if parsed.global_prefs.eq_bands.len() != 5 {
                parsed.global_prefs.eq_bands = default_eq_bands();
            }
            if parsed.global_prefs.sub_color.is_empty() {
                parsed.global_prefs.sub_color = default_sub_color();
            }
            if parsed.global_prefs.aspect_mode.is_empty() {
                parsed.global_prefs.aspect_mode = default_aspect_mode();
            }
            return parsed;
        }
    }
    AppPersistedState::default_state()
}

pub fn save_persisted_state(state: &AppPersistedState) -> Result<(), String> {
    let file = app_data_dir().join("desktop_state.json");
    let json = serde_json::to_string_pretty(state).map_err(|e| e.to_string())?;
    std::fs::write(file, json).map_err(|e| e.to_string())
}

pub fn load_library_cache() -> Option<LibraryScanResult> {
    let file = app_data_dir().join("library_cache.json");
    let text = std::fs::read_to_string(file).ok()?;
    serde_json::from_str::<LibraryScanResult>(&text).ok()
}

fn save_library_cache(res: &LibraryScanResult) {
    let file = app_data_dir().join("library_cache.json");
    if let Ok(json) = serde_json::to_string(res) {
        let _ = std::fs::write(file, json);
    }
}

fn should_skip_dir(entry: &DirEntry) -> bool {
    if entry.depth() == 0 || !entry.file_type().is_dir() {
        return false;
    }
    let Some(name) = entry.file_name().to_str() else {
        return false;
    };
    let lower = name.to_lowercase();
    if lower.starts_with('.') || lower.starts_with('$') {
        return true;
    }
    IGNORED_DIRS.contains(&lower.as_str())
}

pub fn scan_local_videos(custom_folders: &[String]) -> LibraryScanResult {
    let mut roots: Vec<PathBuf> = Vec::new();
    if let Some(user_dirs) = UserDirs::new() {
        if let Some(v) = user_dirs.video_dir() { roots.push(v.to_path_buf()); }
        if let Some(d) = user_dirs.download_dir() { roots.push(d.to_path_buf()); }
    }
    for cf in custom_folders {
        let p = PathBuf::from(cf);
        if p.exists() && !roots.iter().any(|r| r == &p) {
            roots.push(p);
        }
    }

    let mut seen_paths: HashSet<String> = HashSet::new();
    let mut videos: Vec<DesktopVideoItem> = Vec::new();

    for root in &roots {
        if !root.exists() { continue; }
        let iter = WalkDir::new(root)
            .max_depth(4)
            .into_iter()
            .filter_entry(|e| !should_skip_dir(e));

        for entry in iter.filter_map(|e| e.ok()) {
            let path = entry.path();
            if !path.is_file() { continue; }
            let ext = path
                .extension()
                .and_then(|e| e.to_str())
                .map(|s| s.to_lowercase())
                .unwrap_or_default();
            if !VIDEO_EXTS.contains(&ext.as_str()) { continue; }

            let path_str = path.to_string_lossy().to_string();
            if !seen_paths.insert(path_str.to_lowercase()) { continue; }

            let meta = match entry.metadata() {
                Ok(m) => m,
                Err(_) => continue,
            };
            let modified_ms = meta
                .modified()
                .ok()
                .and_then(|t| t.duration_since(UNIX_EPOCH).ok())
                .map(|d| d.as_millis() as u64)
                .unwrap_or(0);

            let display_name = path.file_name().and_then(|n| n.to_str()).unwrap_or("Video").to_string();
            let parent = path.parent().unwrap_or_else(|| Path::new(""));
            let folder = parent.file_name().and_then(|n| n.to_str()).unwrap_or("Videos").to_string();
            let folder_path = parent.to_string_lossy().to_string();

            videos.push(DesktopVideoItem {
                id: path_str.clone(),
                display_name,
                path: path_str,
                folder,
                folder_path,
                size: meta.len(),
                extension: ext.to_uppercase(),
                modified_ms,
            });
        }
    }

    videos.sort_by(|a, b| b.modified_ms.cmp(&a.modified_ms));

    let mut folder_map: HashMap<String, DesktopFolderSummary> = HashMap::new();
    for v in &videos {
        let entry = folder_map.entry(v.folder_path.clone()).or_insert_with(|| DesktopFolderSummary {
            name: v.folder.clone(),
            path: v.folder_path.clone(),
            count: 0,
            total_size: 0,
            preview_path: v.path.clone(),
            preview_modified_ms: v.modified_ms,
            latest_modified_ms: v.modified_ms,
        });
        entry.count += 1;
        entry.total_size += v.size;
        if v.modified_ms > entry.latest_modified_ms {
            entry.latest_modified_ms = v.modified_ms;
            entry.preview_path = v.path.clone();
            entry.preview_modified_ms = v.modified_ms;
        }
    }

    let mut folders: Vec<DesktopFolderSummary> = folder_map.into_values().collect();
    folders.sort_by(|a, b| a.name.to_lowercase().cmp(&b.name.to_lowercase()));

    let res = LibraryScanResult {
        videos,
        folders,
        scan_roots: roots.into_iter().map(|p| p.to_string_lossy().to_string()).collect(),
    };
    save_library_cache(&res);
    res
}