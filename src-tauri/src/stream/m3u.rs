use serde::{Deserialize, Serialize};
use std::path::Path;

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct IptvChannel {
    pub id: String,
    pub name: String,
    pub url: String,
    pub group: String,
    pub logo: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct M3uFileLoadResult {
    pub path: String,
    pub file_name: String,
    pub channels: Vec<IptvChannel>,
}

fn extract_attr(line: &str, key: &str) -> String {
    let needle = format!("{key}=\"");
    if let Some(start) = line.find(&needle) {
        let rest = &line[start + needle.len()..];
        if let Some(end) = rest.find('"') {
            return rest[..end].trim().to_string();
        }
    }
    String::new()
}

pub fn parse_m3u_content(content: &str) -> Vec<IptvChannel> {
    let mut channels: Vec<IptvChannel> = Vec::new();
    let mut pending_name = String::new();
    let mut pending_group = String::new();
    let mut pending_logo = String::new();

    for raw_line in content.lines() {
        let line = raw_line.trim().trim_start_matches('\u{FEFF}');
        if line.is_empty() {
            continue;
        }
        if line.starts_with("#EXTINF:") {
            pending_group = extract_attr(line, "group-title");
            pending_logo = extract_attr(line, "tvg-logo");
            if let Some(comma_idx) = line.rfind(',') {
                pending_name = line[comma_idx + 1..].trim().to_string();
            } else {
                pending_name.clear();
            }
        } else if line.starts_with('#') {
            continue;
        } else if line.starts_with("http://")
            || line.starts_with("https://")
            || line.starts_with("rtmp://")
            || line.starts_with("rtsp://")
        {
            let idx = channels.len() + 1;
            let name = if pending_name.is_empty() {
                format!("K\u{00EA}nh #{idx}")
            } else {
                pending_name.clone()
            };
            let group = if pending_group.is_empty() {
                "Chung".to_string()
            } else {
                pending_group.clone()
            };
            channels.push(IptvChannel {
                id: format!("m3u_{idx}_{}", line.len()),
                name,
                url: line.to_string(),
                group,
                logo: pending_logo.clone(),
            });
            pending_name.clear();
            pending_group.clear();
            pending_logo.clear();
        }
    }
    channels
}

pub async fn fetch_and_parse_m3u_url(url: &str) -> Result<Vec<IptvChannel>, String> {
    let client = reqwest::Client::builder()
        .user_agent("VideoPlayerProDesktop/1.0")
        .timeout(std::time::Duration::from_secs(25))
        .build()
        .map_err(|e| e.to_string())?;
    let resp = client.get(url).send().await.map_err(|e| e.to_string())?;
    if !resp.status().is_success() {
        return Err(format!("HTTP {}", resp.status()));
    }
    let text = resp.text().await.map_err(|e| e.to_string())?;
    let list = parse_m3u_content(&text);
    if list.is_empty() {
        return Err("Kh\u{00F4}ng t\u{00EC}m th\u{1EA5}y k\u{00EA}nh n\u{00E0}o trong danh s\u{00E1}ch M3U".to_string());
    }
    Ok(list)
}

pub fn parse_m3u_file(path: &str) -> Result<Vec<IptvChannel>, String> {
    let text = std::fs::read_to_string(path).map_err(|e| e.to_string())?;
    let list = parse_m3u_content(&text);
    if list.is_empty() {
        return Err("Kh\u{00F4}ng t\u{00EC}m th\u{1EA5}y k\u{00EA}nh h\u{1EE3}p l\u{1EC7} trong t\u{1EC7}p M3U".to_string());
    }
    Ok(list)
}

pub fn pick_and_parse_m3u_file() -> Result<Option<M3uFileLoadResult>, String> {
    let Some(path_buf) = rfd::FileDialog::new()
        .add_filter("IPTV Playlist", &["m3u", "m3u8", "txt"])
        .pick_file()
    else {
        return Ok(None);
    };
    let path_str = path_buf.to_string_lossy().to_string();
    let file_name = Path::new(&path_str)
        .file_name()
        .and_then(|n| n.to_str())
        .unwrap_or("Playlist.m3u")
        .to_string();
    let channels = parse_m3u_file(&path_str)?;
    Ok(Some(M3uFileLoadResult {
        path: path_str,
        file_name,
        channels,
    }))
}

pub fn export_json_dialog(default_name: &str, json_content: &str) -> Result<Option<String>, String> {
    let Some(path) = rfd::FileDialog::new()
        .set_file_name(default_name)
        .add_filter("JSON", &["json"])
        .save_file()
    else {
        return Ok(None);
    };
    std::fs::write(&path, json_content).map_err(|e| e.to_string())?;
    Ok(Some(path.to_string_lossy().to_string()))
}

pub fn import_json_dialog() -> Result<Option<String>, String> {
    let Some(path) = rfd::FileDialog::new()
        .add_filter("JSON", &["json"])
        .pick_file()
    else {
        return Ok(None);
    };
    let content = std::fs::read_to_string(&path).map_err(|e| e.to_string())?;
    Ok(Some(content))
}