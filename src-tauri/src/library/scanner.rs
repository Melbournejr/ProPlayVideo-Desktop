use directories::{ProjectDirs, UserDirs};
use serde::{Deserialize, Serialize};
use std::collections::{HashMap, HashSet};
use std::path::{Path, PathBuf};
use std::time::UNIX_EPOCH;
use walkdir::WalkDir;

const VIDEO_EXTS: &[&str] = &[
    "mp4", "mkv", "webm", "mov", "avi", "ts", "m4v", "flv", "wmv", "mpg", "mpeg", "m2ts",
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

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct AppPersistedState {
    pub theme_engine: String,
    pub sub_variant: String,
    pub glass_accent: String,
    pub light_mode: bool,
    pub custom_folders: Vec<String>,
    pub positions: HashMap<String, WatchProgressEntry>,
    pub watch_later: Vec<String>,
    pub history: Vec<String>,
}

impl AppPersistedState {
    pub fn default_state() -> Self {
        Self {
            theme_engine: "liquid_glass".to_string(),
            sub_variant: "cinema_netflix".to_string(),
            glass_accent: "apple_ice".to_string(),
            light_mode: false,
            custom_folders: Vec::new(),
            positions: HashMap::new(),
            watch_later: Vec::new(),
            history: Vec::new(),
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
            if parsed.theme_engine.is_empty() {
                parsed.theme_engine = "liquid_glass".to_string();
            }
            if parsed.glass_accent.is_empty() {
                parsed.glass_accent = "apple_ice".to_string();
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

pub fn scan_local_videos(custom_folders: &[String]) -> LibraryScanResult {
    let mut roots: Vec<PathBuf> = Vec::new();
    if let Some(user_dirs) = UserDirs::new() {
        if let Some(v) = user_dirs.video_dir() {
            roots.push(v.to_path_buf());
        }
        if let Some(d) = user_dirs.download_dir() {
            roots.push(d.to_path_buf());
        }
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
        if !root.exists() {
            continue;
        }
        for entry in WalkDir::new(root).max_depth(4).into_iter().filter_map(|e| e.ok()) {
            let path = entry.path();
            if !path.is_file() {
                continue;
            }
            let ext = path
                .extension()
                .and_then(|e| e.to_str())
                .map(|s| s.to_lowercase())
                .unwrap_or_default();
            if !VIDEO_EXTS.contains(&ext.as_str()) {
                continue;
            }
            let path_str = path.to_string_lossy().to_string();
            let norm_key = path_str.to_lowercase();
            if !seen_paths.insert(norm_key) {
                continue;
            }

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

            let display_name = path
                .file_name()
                .and_then(|n| n.to_str())
                .unwrap_or("Video")
                .to_string();
            let parent = path.parent().unwrap_or_else(|| Path::new(""));
            let folder = parent
                .file_name()
                .and_then(|n| n.to_str())
                .unwrap_or("Videos")
                .to_string();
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
        });
        entry.count += 1;
        entry.total_size += v.size;
    }

    let mut folders: Vec<DesktopFolderSummary> = folder_map.into_values().collect();
    folders.sort_by(|a, b| a.name.to_lowercase().cmp(&b.name.to_lowercase()));

    LibraryScanResult {
        videos,
        folders,
        scan_roots: roots.into_iter().map(|p| p.to_string_lossy().to_string()).collect(),
    }
}