use crate::library::scanner::{app_data_dir, YtVideoCard};
use crate::network::cloud_proxy::CloudManager;
use crate::stream::downloader::download_dir;
use crate::youtube::auth::{is_logged_in, repair_saved_cookies_if_needed, yt_cookies_path};
use futures_util::StreamExt;
use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::collections::{BTreeMap, HashMap, HashSet};
use std::io::{BufRead, BufReader, Write};
use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant, SystemTime, UNIX_EPOCH};

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct YtEngineStatus {
    pub installed: bool,
    pub version: String,
    pub updating: bool,
    pub percent: i32,
    pub message: String,
    pub logged_in: bool,
    pub has_ffmpeg: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct YtQualityOption {
    pub height: u32,
    pub label: String,
    pub video_url: String,
    pub audio_url: Option<String>,
    pub user_agent: Option<String>,
    pub fps: u32,
    pub ext: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct YtSubtitleTrack {
    pub lang: String,
    pub label: String,
    pub url: String,
    pub auto_generated: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SponsorSegment {
    pub category: String,
    pub start: f64,
    pub end: f64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct YtResolvedVideo {
    pub id: String,
    pub title: String,
    pub channel: String,
    pub thumbnail: String,
    pub duration_sec: f64,
    pub webpage_url: String,
    pub is_live: bool,
    pub qualities: Vec<YtQualityOption>,
    pub subtitles: Vec<YtSubtitleTrack>,
    pub sponsor_segments: Vec<SponsorSegment>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct YtDownloadTask {
    pub id: String,
    pub url: String,
    pub title: String,
    pub mode: String,
    pub status: String,
    pub percent: f64,
    pub speed_text: String,
    pub message: String,
    pub output_path: String,
    pub error: Option<String>,
}

#[derive(Default)]
struct EngineProgressInner {
    updating: bool,
    percent: i32,
    message: String,
    cached_version: String,
    cached_ffmpeg: Option<bool>,
}

#[derive(Clone, Default)]
pub struct YouTubeManager {
    engine: Arc<Mutex<EngineProgressInner>>,
    downloads: Arc<Mutex<Vec<YtDownloadTask>>>,
    cancels: Arc<Mutex<HashMap<String, Arc<AtomicBool>>>>,
    resolve_cache: Arc<Mutex<HashMap<String, (Instant, YtResolvedVideo)>>>,
}

struct TempCookieGuard {
    path: Option<PathBuf>,
}

impl TempCookieGuard {
    fn new(use_cookies: bool) -> Self {
        if !use_cookies {
            return Self { path: None };
        }
        repair_saved_cookies_if_needed();
        let src = yt_cookies_path();
        if !src.exists() {
            return Self { path: None };
        }
        let ts = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .unwrap_or_default()
            .as_nanos();
        let tmp = std::env::temp_dir().join(format!("vpv_yt_cookies_{ts}.txt"));
        if std::fs::copy(&src, &tmp).is_ok() {
            Self { path: Some(tmp) }
        } else {
            Self { path: None }
        }
    }
}

impl Drop for TempCookieGuard {
    fn drop(&mut self) {
        if let Some(ref p) = self.path {
            let _ = std::fs::remove_file(p);
        }
    }
}

pub fn yt_dlp_bin_path() -> PathBuf {
    let dir = app_data_dir().join("bin");
    let _ = std::fs::create_dir_all(&dir);
    #[cfg(target_os = "windows")]
    {
        dir.join("yt-dlp.exe")
    }
    #[cfg(not(target_os = "windows"))]
    {
        dir.join("yt-dlp")
    }
}

pub fn deno_bin_path() -> PathBuf {
    let dir = app_data_dir().join("bin");
    let _ = std::fs::create_dir_all(&dir);
    #[cfg(target_os = "windows")]
    {
        dir.join("deno.exe")
    }
    #[cfg(not(target_os = "windows"))]
    {
        dir.join("deno")
    }
}

fn new_hidden_command(program: &Path) -> Command {
    let mut cmd = Command::new(program);
    cmd.env("PYTHONUTF8", "1").env("PYTHONIOENCODING", "utf-8");
    #[cfg(target_os = "windows")]
    {
        use std::os::windows::process::CommandExt;
        cmd.creation_flags(0x08000000);
    }
    cmd
}

fn resolve_js_runtime_arg() -> Option<String> {
    let local_deno = deno_bin_path();
    if local_deno.exists() {
        return Some(format!("deno:{}", local_deno.to_string_lossy()));
    }
    for (name, bin) in [("deno", "deno"), ("node", "node")] {
        let ok = new_hidden_command(Path::new(bin))
            .arg("--version")
            .stdout(Stdio::null())
            .stderr(Stdio::null())
            .status()
            .map(|s| s.success())
            .unwrap_or(false);
        if ok {
            return Some(name.to_string());
        }
    }
    None
}

fn attach_bin_path_and_js_runtime(cmd: &mut Command) {
    if let Some(bin_dir) = yt_dlp_bin_path().parent() {
        let cur_path = std::env::var_os("PATH").unwrap_or_default();
        let mut paths = vec![bin_dir.to_path_buf()];
        paths.extend(std::env::split_paths(&cur_path));
        if let Ok(joined) = std::env::join_paths(paths) {
            cmd.env("PATH", joined);
        }
    }
    if let Some(js_rt) = resolve_js_runtime_arg() {
        cmd.args(["--js-runtimes", &js_rt, "--remote-components", "ejs:github"]);
    }
}

fn check_ffmpeg_available() -> bool {
    let local_ff = app_data_dir().join("bin").join("ffmpeg.exe");
    if local_ff.exists() {
        return true;
    }
    new_hidden_command(Path::new("ffmpeg"))
        .arg("-version")
        .stdout(Stdio::null())
        .stderr(Stdio::null())
        .status()
        .map(|s| s.success())
        .unwrap_or(false)
}

fn apply_mirror(url: &str, mirror_index: u8) -> String {
    match mirror_index {
        1 => format!("https://gh-proxy.com/{url}"),
        2 => format!("https://ghfast.top/{url}"),
        _ => url.to_string(),
    }
}

fn read_yt_dlp_version() -> String {
    let bin = yt_dlp_bin_path();
    if !bin.exists() {
        return String::new();
    }
    new_hidden_command(&bin)
        .arg("--version")
        .output()
        .ok()
        .filter(|o| o.status.success())
        .map(|o| String::from_utf8_lossy(&o.stdout).trim().to_string())
        .unwrap_or_default()
}

pub fn extract_yt_video_id(input: &str) -> Option<String> {
    let s = input.trim();
    for marker in ["v=", "youtu.be/", "/shorts/", "/live/", "/embed/"] {
        if let Some(pos) = s.find(marker) {
            let rest = &s[pos + marker.len()..];
            let id: String = rest
                .chars()
                .take_while(|c| c.is_ascii_alphanumeric() || *c == '-' || *c == '_')
                .collect();
            if id.len() == 11 {
                return Some(id);
            }
        }
    }
    if s.len() == 11 && s.chars().all(|c| c.is_ascii_alphanumeric() || c == '-' || c == '_') {
        return Some(s.to_string());
    }
    None
}

fn extract_text_field(val: &Value) -> String {
    if let Some(s) = val.get("simpleText").and_then(|v| v.as_str()) {
        return s.trim().to_string();
    }
    if let Some(runs) = val.get("runs").and_then(|v| v.as_array()) {
        let joined: String = runs
            .iter()
            .filter_map(|r| r.get("text").and_then(|t| t.as_str()))
            .collect();
        return joined.trim().to_string();
    }
    String::new()
}

fn parse_view_count_text(s: &str) -> u64 {
    let digits: String = s.chars().filter(|c| c.is_ascii_digit()).collect();
    digits.parse::<u64>().unwrap_or(0)
}

fn parse_duration_text_to_sec(s: &str) -> f64 {
    let parts: Vec<u64> = s
        .trim()
        .split(':')
        .filter_map(|p| p.parse::<u64>().ok())
        .collect();
    match parts.as_slice() {
        [m, s] => (*m * 60 + *s) as f64,
        [h, m, s] => (*h * 3600 + *m * 60 + *s) as f64,
        _ => 0.0,
    }
}

fn collect_innertube_videos(val: &Value, out: &mut Vec<YtVideoCard>, seen: &mut HashSet<String>) {
    if out.len() >= 24 {
        return;
    }
    match val {
        Value::Object(map) => {
            if let Some(vr) = map.get("videoRenderer").and_then(|v| v.as_object()) {
                let id = vr.get("videoId").and_then(|v| v.as_str()).unwrap_or("").trim();
                if id.len() == 11 && seen.insert(id.to_string()) {
                    let title = vr.get("title").map(extract_text_field).unwrap_or_default();
                    if !title.is_empty() {
                        let channel = vr
                            .get("ownerText")
                            .or_else(|| vr.get("longBylineText"))
                            .or_else(|| vr.get("shortBylineText"))
                            .map(extract_text_field)
                            .unwrap_or_default();
                        let duration_text = vr
                            .get("lengthText")
                            .map(extract_text_field)
                            .unwrap_or_default();
                        let duration_sec = parse_duration_text_to_sec(&duration_text);
                        let view_text = vr
                            .get("viewCountText")
                            .map(extract_text_field)
                            .unwrap_or_default();
                        let view_count = parse_view_count_text(&view_text);
                        let thumbnail = vr
                            .get("thumbnail")
                            .and_then(|t| t.get("thumbnails"))
                            .and_then(|a| a.as_array())
                            .and_then(|arr| arr.last())
                            .and_then(|t| t.get("url"))
                            .and_then(|u| u.as_str())
                            .filter(|u| u.starts_with("http"))
                            .map(|s| s.to_string())
                            .unwrap_or_else(|| format!("https://i.ytimg.com/vi/{id}/hqdefault.jpg"));

                        out.push(YtVideoCard {
                            id: id.to_string(),
                            title,
                            channel,
                            url: format!("https://www.youtube.com/watch?v={id}"),
                            thumbnail,
                            duration_text,
                            duration_sec,
                            view_count,
                        });
                    }
                }
                return;
            }
            for v in map.values() {
                collect_innertube_videos(v, out, seen);
            }
        }
        Value::Array(arr) => {
            for v in arr {
                collect_innertube_videos(v, out, seen);
            }
        }
        _ => {}
    }
}

async fn innertube_search(query: &str) -> Result<Vec<YtVideoCard>, String> {
    let client = reqwest::Client::builder()
        .timeout(Duration::from_secs(12))
        .user_agent("Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36")
        .build()
        .map_err(|e| e.to_string())?;

    let payload = serde_json::json!({
        "context": {
            "client": {
                "clientName": "WEB",
                "clientVersion": "2.20250101.00.00",
                "hl": "vi",
                "gl": "VN"
            }
        },
        "query": query
    });

    let resp = client
        .post("https://www.youtube.com/youtubei/v1/search?prettyPrint=false")
        .json(&payload)
        .send()
        .await
        .map_err(|e| e.to_string())?;

    if !resp.status().is_success() {
        return Err(format!("InnerTube HTTP {}", resp.status()));
    }
    let root: Value = resp.json().await.map_err(|e| e.to_string())?;
    let mut out = Vec::new();
    let mut seen = HashSet::new();
    collect_innertube_videos(&root, &mut out, &mut seen);
    Ok(out)
}

fn format_quality_label(height: u32, is_live: bool) -> String {
    if is_live {
        return format!("LIVE {height}p");
    }
    if height >= 2160 {
        "4K (2160p)".to_string()
    } else if height >= 1440 {
        "2K (1440p)".to_string()
    } else {
        format!("{height}p")
    }
}

fn parse_innertube_player(root: &Value, video_id: &str, client_ua: &str) -> Option<YtResolvedVideo> {
    let status = root
        .get("playabilityStatus")
        .and_then(|p| p.get("status"))
        .and_then(|s| s.as_str())
        .unwrap_or("");
    if status != "OK" {
        return None;
    }

    let details = root.get("videoDetails")?;
    let title = details
        .get("title")
        .and_then(|v| v.as_str())
        .unwrap_or("YouTube Video")
        .to_string();
    let channel = details
        .get("author")
        .and_then(|v| v.as_str())
        .unwrap_or("")
        .to_string();
    let duration_sec = details
        .get("lengthSeconds")
        .and_then(|v| v.as_str())
        .and_then(|s| s.parse::<f64>().ok())
        .unwrap_or(0.0);
    let is_live = details
        .get("isLive")
        .and_then(|v| v.as_bool())
        .unwrap_or(false)
        || (details
            .get("isLiveContent")
            .and_then(|v| v.as_bool())
            .unwrap_or(false)
            && duration_sec <= 0.0);
    let thumbnail = details
        .get("thumbnail")
        .and_then(|t| t.get("thumbnails"))
        .and_then(|a| a.as_array())
        .and_then(|arr| arr.last())
        .and_then(|t| t.get("url"))
        .and_then(|u| u.as_str())
        .filter(|u| u.starts_with("http"))
        .map(|s| s.to_string())
        .unwrap_or_else(|| format!("https://i.ytimg.com/vi/{video_id}/hqdefault.jpg"));

    let sd = root.get("streamingData")?;
    let mut best_audio_url: Option<String> = None;
    let mut best_audio_score: f64 = -1_000_000_000.0;
    let mut video_only_map: BTreeMap<u32, (f64, YtQualityOption)> = BTreeMap::new();
    let mut muxed_map: BTreeMap<u32, (f64, YtQualityOption)> = BTreeMap::new();

    if let Some(adaptive) = sd.get("adaptiveFormats").and_then(|v| v.as_array()) {
        for f in adaptive {
            let Some(url) = f.get("url").and_then(|v| v.as_str()).filter(|u| u.starts_with("http")) else {
                continue;
            };
            let mime = f
                .get("mimeType")
                .and_then(|v| v.as_str())
                .unwrap_or("")
                .to_lowercase();
            let bitrate = f
                .get("averageBitrate")
                .or_else(|| f.get("bitrate"))
                .and_then(|v| v.as_f64())
                .unwrap_or(0.0);

            if mime.starts_with("audio/") {
                let mut score = bitrate / 1000.0;
                if mime.contains("audio/mp4") || mime.contains("mp4a") {
                    score += 40.0;
                } else if mime.contains("opus") {
                    score += 25.0;
                }
                if let Some(track) = f.get("audioTrack") {
                    let is_def = track
                        .get("audioIsDefault")
                        .and_then(|b| b.as_bool())
                        .unwrap_or(true);
                    if !is_def {
                        score -= 500_000.0;
                    }
                }
                if score > best_audio_score {
                    best_audio_score = score;
                    best_audio_url = Some(url.to_string());
                }
            } else if mime.starts_with("video/") && !is_live {
                let height = f.get("height").and_then(|v| v.as_u64()).unwrap_or(0) as u32;
                if height < 240 {
                    continue;
                }
                let fps = f.get("fps").and_then(|v| v.as_f64()).unwrap_or(30.0).round() as u32;
                let ext = if mime.contains("webm") {
                    "webm".to_string()
                } else {
                    "mp4".to_string()
                };
                let mut score = bitrate / 1000.0;
                if mime.contains("avc1") || mime.contains("vp9") {
                    score += 1500.0;
                }
                if fps >= 50 {
                    score += 300.0;
                }
                let entry = YtQualityOption {
                    height,
                    label: format_quality_label(height, false),
                    video_url: url.to_string(),
                    audio_url: None,
                    user_agent: Some(client_ua.to_string()),
                    fps,
                    ext,
                };
                match video_only_map.get(&height) {
                    Some((old_s, _)) if *old_s >= score => {}
                    _ => {
                        video_only_map.insert(height, (score, entry));
                    }
                }
            }
        }
    }

    if let Some(muxed) = sd.get("formats").and_then(|v| v.as_array()) {
        for f in muxed {
            let Some(url) = f.get("url").and_then(|v| v.as_str()).filter(|u| u.starts_with("http")) else {
                continue;
            };
            let height = f.get("height").and_then(|v| v.as_u64()).unwrap_or(720) as u32;
            let fps = f.get("fps").and_then(|v| v.as_f64()).unwrap_or(30.0).round() as u32;
            let bitrate = f.get("bitrate").and_then(|v| v.as_f64()).unwrap_or(0.0);
            let entry = YtQualityOption {
                height,
                label: format_quality_label(height, is_live),
                video_url: url.to_string(),
                audio_url: None,
                user_agent: Some(client_ua.to_string()),
                fps,
                ext: "mp4".to_string(),
            };
            match muxed_map.get(&height) {
                Some((old_s, _)) if *old_s >= bitrate => {}
                _ => {
                    muxed_map.insert(height, (bitrate, entry));
                }
            }
        }
    }

    let mut qualities: Vec<YtQualityOption> = Vec::new();
    if let Some(ref aurl) = best_audio_url {
        for (_, (_, mut q)) in video_only_map.into_iter().rev() {
            q.audio_url = Some(aurl.clone());
            qualities.push(q);
        }
    }
    for (h, (_, q)) in muxed_map.into_iter().rev() {
        if !qualities.iter().any(|x| x.height == h) {
            qualities.push(q);
        }
    }
    qualities.sort_by(|a, b| b.height.cmp(&a.height));

    if qualities.is_empty() {
        if let Some(hls) = sd
            .get("hlsManifestUrl")
            .and_then(|v| v.as_str())
            .filter(|u| u.starts_with("http"))
        {
            qualities.push(YtQualityOption {
                height: 1080,
                label: if is_live {
                    "LIVE Auto".to_string()
                } else {
                    "Auto (HLS)".to_string()
                },
                video_url: hls.to_string(),
                audio_url: None,
                user_agent: Some(client_ua.to_string()),
                fps: 30,
                ext: "m3u8".to_string(),
            });
        }
    }

    if qualities.is_empty() {
        return None;
    }

    let mut subtitles: Vec<YtSubtitleTrack> = Vec::new();
    if let Some(tracks) = root
        .get("captions")
        .and_then(|c| c.get("playerCaptionsTracklistRenderer"))
        .and_then(|r| r.get("captionTracks"))
        .and_then(|t| t.as_array())
    {
        for tr in tracks {
            let lang = tr.get("languageCode").and_then(|v| v.as_str()).unwrap_or("");
            if !matches!(lang, "vi" | "en" | "en-US" | "en-GB") {
                continue;
            }
            let Some(base) = tr.get("baseUrl").and_then(|v| v.as_str()).filter(|u| u.starts_with("http")) else {
                continue;
            };
            let is_auto = tr.get("kind").and_then(|v| v.as_str()) == Some("asr");
            let vtt_url = if base.contains("fmt=") {
                base.to_string()
            } else {
                format!("{base}&fmt=vtt")
            };
            let lbl = tr
                .get("name")
                .map(extract_text_field)
                .filter(|s| !s.is_empty())
                .unwrap_or_else(|| lang.to_uppercase());
            subtitles.push(YtSubtitleTrack {
                lang: if is_auto { format!("{lang}-auto") } else { lang.to_string() },
                label: lbl,
                url: vtt_url,
                auto_generated: is_auto,
            });
        }
    }

    Some(YtResolvedVideo {
        id: video_id.to_string(),
        title,
        channel,
        thumbnail,
        duration_sec,
        webpage_url: format!("https://www.youtube.com/watch?v={video_id}"),
        is_live,
        qualities,
        subtitles,
        sponsor_segments: Vec::new(),
    })
}

async fn probe_stream_bytes(client: &reqwest::Client, url: &str, ua: &str) -> bool {
    let is_hls = url.contains(".m3u8") || url.contains("manifest/hls");
    let mut req = client
        .get(url)
        .header("User-Agent", ua)
        .timeout(Duration::from_secs(6));
    if !is_hls {
        req = req.header("Range", "bytes=0-16383");
    }
    let Ok(resp) = req.send().await else {
        return false;
    };
    let code = resp.status().as_u16();
    if code != 200 && code != 206 {
        return false;
    }
    match resp.bytes().await {
        Ok(b) if !b.is_empty() => {
            if is_hls {
                std::str::from_utf8(&b)
                    .map(|s| s.contains("#EXTM3U"))
                    .unwrap_or(false)
            } else {
                true
            }
        }
        _ => false,
    }
}

async fn innertube_resolve_player(
    ipv4_client: &reqwest::Client,
    video_id: &str,
) -> Option<YtResolvedVideo> {
    if video_id.len() != 11 {
        return None;
    }

    let profiles = [
        (
            "com.google.android.apps.youtube.vr.oculus/1.61.48 (Linux; U; Android 12L; eureka-user Build/SQ3A.220605.009.A1) gzip",
            "28",
            "1.61.48",
            serde_json::json!({
                "context": {
                    "client": {
                        "clientName": "ANDROID_VR",
                        "clientVersion": "1.61.48",
                        "deviceMake": "Oculus",
                        "deviceModel": "Quest 3",
                        "androidSdkVersion": 32,
                        "osName": "Android",
                        "osVersion": "12L",
                        "hl": "vi",
                        "gl": "VN"
                    }
                },
                "videoId": video_id,
                "contentCheckOk": true,
                "racyCheckOk": true
            }),
        ),
        (
            "com.google.ios.youtube/20.10.4 (iPhone16,2; U; CPU iOS 18_3_2 like Mac OS X;)",
            "5",
            "20.10.4",
            serde_json::json!({
                "context": {
                    "client": {
                        "clientName": "IOS",
                        "clientVersion": "20.10.4",
                        "deviceMake": "Apple",
                        "deviceModel": "iPhone16,2",
                        "osName": "iPhone",
                        "osVersion": "18.3.2.22D82",
                        "hl": "vi",
                        "gl": "VN"
                    }
                },
                "videoId": video_id,
                "contentCheckOk": true,
                "racyCheckOk": true
            }),
        ),
    ];

    for (ua, cname, cver, payload) in profiles {
        let Ok(resp) = ipv4_client
            .post("https://www.youtube.com/youtubei/v1/player?prettyPrint=false")
            .header("User-Agent", ua)
            .header("X-YouTube-Client-Name", cname)
            .header("X-YouTube-Client-Version", cver)
            .timeout(Duration::from_secs(8))
            .json(&payload)
            .send()
            .await
        else {
            continue;
        };
        if !resp.status().is_success() {
            continue;
        }
        let Ok(root) = resp.json::<Value>().await else {
            continue;
        };
        let Some(resolved) = parse_innertube_player(&root, video_id, ua) else {
            continue;
        };

        let sample = resolved
            .qualities
            .iter()
            .find(|q| q.height <= 1080)
            .or_else(|| resolved.qualities.first());

        if let Some(q) = sample {
            if probe_stream_bytes(ipv4_client, &q.video_url, ua).await {
                if let Some(ref aurl) = q.audio_url {
                    if probe_stream_bytes(ipv4_client, aurl, ua).await {
                        return Some(resolved);
                    }
                } else {
                    return Some(resolved);
                }
            }
        }
    }
    None
}

fn rewrite_urls_through_local_proxy(cm: &CloudManager, resolved: &mut YtResolvedVideo) {
    if cm.get_port() == 0 {
        return;
    }
    let default_ua = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36";
    let mut audio_map: HashMap<String, String> = HashMap::new();

    for q in &mut resolved.qualities {
        let ua = q
            .user_agent
            .as_deref()
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .unwrap_or(default_ua)
            .to_string();

        if !q.video_url.contains(".m3u8") && !q.video_url.contains("manifest/hls") {
            q.video_url = cm.register_yt_stream(q.video_url.clone(), ua.clone(), None);
        }
        if let Some(ref aurl) = q.audio_url {
            if !aurl.contains(".m3u8") && !aurl.contains("manifest/hls") {
                let proxied = audio_map
                    .entry(aurl.clone())
                    .or_insert_with(|| cm.register_yt_stream(aurl.clone(), ua.clone(), None))
                    .clone();
                q.audio_url = Some(proxied);
            }
        }
    }
}

async fn fetch_sponsor_segments(video_id: &str) -> Vec<SponsorSegment> {
    if video_id.len() != 11 {
        return Vec::new();
    }
    let client = match reqwest::Client::builder()
        .timeout(Duration::from_secs(3))
        .user_agent("VideoPlayerProDesktop/1.0")
        .build()
    {
        Ok(c) => c,
        Err(_) => return Vec::new(),
    };

    let url = format!(
        "https://sponsor.ajay.app/api/skipSegments?videoID={video_id}&categories=%5B%22sponsor%22%2C%22intro%22%2C%22outro%22%2C%22selfpromo%22%2C%22interaction%22%5D"
    );
    let Ok(resp) = client.get(&url).send().await else {
        return Vec::new();
    };
    if !resp.status().is_success() {
        return Vec::new();
    }
    let Ok(val) = resp.json::<Value>().await else {
        return Vec::new();
    };
    let Some(arr) = val.as_array() else {
        return Vec::new();
    };

    let mut segs = Vec::new();
    for item in arr {
        let cat = item
            .get("category")
            .and_then(|v| v.as_str())
            .unwrap_or("sponsor")
            .to_string();
        if let Some(pair) = item.get("segment").and_then(|v| v.as_array()) {
            if pair.len() == 2 {
                if let (Some(st), Some(en)) = (pair[0].as_f64(), pair[1].as_f64()) {
                    if en > st + 1.0 {
                        segs.push(SponsorSegment {
                            category: cat,
                            start: st,
                            end: en,
                        });
                    }
                }
            }
        }
    }
    segs.sort_by(|a, b| a.start.partial_cmp(&b.start).unwrap_or(std::cmp::Ordering::Equal));
    segs
}

fn format_duration_text(sec: f64) -> String {
    if !sec.is_finite() || sec <= 0.0 {
        return String::new();
    }
    let total = sec as u64;
    let h = total / 3600;
    let m = (total % 3600) / 60;
    let s = total % 60;
    if h > 0 {
        format!("{h}:{m:02}:{s:02}")
    } else {
        format!("{m:02}:{s:02}")
    }
}

fn parse_flat_entries(json_text: &str) -> Vec<YtVideoCard> {
    let Ok(root) = serde_json::from_str::<Value>(json_text) else {
        return Vec::new();
    };
    let entries = if let Some(arr) = root.get("entries").and_then(|v| v.as_array()) {
        arr.clone()
    } else if root.get("id").is_some() {
        vec![root]
    } else {
        Vec::new()
    };

    let mut out = Vec::new();
    for e in entries {
        let id = e.get("id").and_then(|v| v.as_str()).unwrap_or("").trim();
        let title = e.get("title").and_then(|v| v.as_str()).unwrap_or("").trim();
        if id.is_empty() || title.is_empty() || title == "[Private video]" || title == "[Deleted video]" {
            continue;
        }
        let raw_url = e
            .get("url")
            .or_else(|| e.get("webpage_url"))
            .and_then(|v| v.as_str())
            .unwrap_or("");
        let url = if raw_url.starts_with("http://") || raw_url.starts_with("https://") {
            raw_url.to_string()
        } else {
            format!("https://www.youtube.com/watch?v={id}")
        };
        if !url.contains("watch?v=") && !url.contains("youtu.be/") && !url.contains("/shorts/") && !url.contains("/live/") {
            continue;
        }
        let channel = e
            .get("channel")
            .or_else(|| e.get("uploader"))
            .and_then(|v| v.as_str())
            .unwrap_or("")
            .to_string();
        let duration_sec = e.get("duration").and_then(|v| v.as_f64()).unwrap_or(0.0);
        let view_count = e.get("view_count").and_then(|v| v.as_u64()).unwrap_or(0);
        let thumb = e
            .get("thumbnails")
            .and_then(|v| v.as_array())
            .and_then(|arr| arr.last())
            .and_then(|t| t.get("url"))
            .and_then(|u| u.as_str())
            .map(|s| s.to_string())
            .filter(|s| s.starts_with("http"))
            .unwrap_or_else(|| format!("https://i.ytimg.com/vi/{id}/hqdefault.jpg"));

        out.push(YtVideoCard {
            id: id.to_string(),
            title: title.to_string(),
            channel,
            url,
            thumbnail: thumb,
            duration_text: format_duration_text(duration_sec),
            duration_sec,
            view_count,
        });
    }
    out
}

fn run_yt_dlp_json(args: &[&str], use_cookies: bool) -> Result<String, String> {
    let bin = yt_dlp_bin_path();
    if !bin.exists() {
        return Err(
            "Ch\u{01B0}a c\u{00E0}i b\u{1ED9} gi\u{1EA3}i m\u{00E3} yt-dlp. H\u{00E3}y b\u{1EA5}m n\u{00FA}t 'T\u{1EA3}i yt-dlp.exe' \u{1EDF} g\u{00F3}c tr\u{00EA}n.".to_string(),
        );
    }

    let cookie_guard = TempCookieGuard::new(use_cookies);
    let mut cmd = new_hidden_command(&bin);
    attach_bin_path_and_js_runtime(&mut cmd);
    cmd.args(["--no-warnings", "--force-ipv4", "--socket-timeout", "15"]);
    if let Some(ref tmp_cookie) = cookie_guard.path {
        cmd.arg("--cookies").arg(tmp_cookie);
    }
    cmd.args(args);

    let out = cmd.output().map_err(|e| format!("Kh\u{00F4}ng ch\u{1EA1}y \u{0111}\u{01B0}\u{1EE3}c yt-dlp: {e}"))?;
    if !out.status.success() {
        let stderr = String::from_utf8_lossy(&out.stderr).trim().to_string();
        let short_err: String = stderr.lines().last().unwrap_or(&stderr).chars().take(240).collect();
        return Err(if short_err.is_empty() {
            "yt-dlp tr\u{1EA3} l\u{1ED7}i kh\u{00F4}ng x\u{00E1}c \u{0111}\u{1ECB}nh".to_string()
        } else {
            short_err
        });
    }
    Ok(String::from_utf8_lossy(&out.stdout).into_owned())
}

fn pick_subtitle_vtt(val: &Value) -> Option<String> {
    let arr = val.as_array()?;
    for fmt in arr {
        let ext = fmt.get("ext").and_then(|v| v.as_str()).unwrap_or("");
        let url = fmt.get("url").and_then(|v| v.as_str()).unwrap_or("");
        if ext.eq_ignore_ascii_case("vtt") && url.starts_with("http") {
            return Some(url.to_string());
        }
    }
    None
}

fn extract_ua(obj: &Value) -> Option<String> {
    obj.get("http_headers")
        .and_then(|h| h.get("User-Agent"))
        .and_then(|v| v.as_str())
        .map(|s| s.trim().to_string())
        .filter(|s| !s.is_empty())
}

fn parse_resolved_video(json_text: &str, sponsor_segments: Vec<SponsorSegment>) -> Result<YtResolvedVideo, String> {
    let root: Value = serde_json::from_str(json_text)
        .map_err(|e| format!("Kh\u{00F4}ng \u{0111}\u{1ECD}c \u{0111}\u{01B0}\u{1EE3}c th\u{00F4}ng tin video YouTube: {e}"))?;

    let root_ua = extract_ua(&root);
    let id = root.get("id").and_then(|v| v.as_str()).unwrap_or("").to_string();
    let title = root
        .get("title")
        .and_then(|v| v.as_str())
        .unwrap_or("YouTube Video")
        .to_string();
    let channel = root
        .get("channel")
        .or_else(|| root.get("uploader"))
        .and_then(|v| v.as_str())
        .unwrap_or("")
        .to_string();
    let duration_sec = root.get("duration").and_then(|v| v.as_f64()).unwrap_or(0.0);
    let is_live = root.get("is_live").and_then(|v| v.as_bool()).unwrap_or(false);
    let webpage_url = root
        .get("webpage_url")
        .and_then(|v| v.as_str())
        .map(|s| s.to_string())
        .unwrap_or_else(|| format!("https://www.youtube.com/watch?v={id}"));
    let thumbnail = root
        .get("thumbnail")
        .and_then(|v| v.as_str())
        .map(|s| s.to_string())
        .unwrap_or_else(|| format!("https://i.ytimg.com/vi/{id}/hqdefault.jpg"));

    let mut best_audio_url: Option<String> = None;
    let mut best_audio_score: f64 = -1.0;

    let mut video_only_map: BTreeMap<u32, (f64, YtQualityOption)> = BTreeMap::new();
    let mut muxed_map: BTreeMap<u32, (f64, YtQualityOption)> = BTreeMap::new();

    if let Some(formats) = root.get("formats").and_then(|v| v.as_array()) {
        for f in formats {
            let url = f.get("url").and_then(|v| v.as_str()).unwrap_or("");
            if !url.starts_with("http") {
                continue;
            }
            let ext = f.get("ext").and_then(|v| v.as_str()).unwrap_or("").to_lowercase();
            let vcodec = f.get("vcodec").and_then(|v| v.as_str()).unwrap_or("none");
            let acodec = f.get("acodec").and_then(|v| v.as_str()).unwrap_or("none");
            let protocol = f.get("protocol").and_then(|v| v.as_str()).unwrap_or("");
            if ext == "mhtml" || protocol == "mhtml" || protocol.contains("storyboard") {
                continue;
            }

            let has_v = !vcodec.is_empty() && vcodec != "none";
            let has_a = !acodec.is_empty() && acodec != "none";
            let height = f.get("height").and_then(|v| v.as_u64()).unwrap_or(0) as u32;
            let fps = f.get("fps").and_then(|v| v.as_f64()).unwrap_or(30.0).round() as u32;
            let tbr = f.get("tbr").and_then(|v| v.as_f64()).unwrap_or(0.0);
            let abr = f.get("abr").and_then(|v| v.as_f64()).unwrap_or(tbr);
            let fmt_ua = extract_ua(f).or_else(|| root_ua.clone());

            if !has_v && has_a {
                let mut score = abr;
                if ext == "m4a" || acodec.contains("mp4a") {
                    score += 40.0;
                } else if acodec.contains("opus") {
                    score += 25.0;
                }
                if protocol == "https" {
                    score += 500.0;
                }
                if score > best_audio_score {
                    best_audio_score = score;
                    best_audio_url = Some(url.to_string());
                }
            } else if has_v && !has_a && height >= 240 && !is_live {
                let mut score = tbr;
                if protocol == "https" {
                    score += 5000.0;
                }
                if vcodec.starts_with("avc1") || vcodec.starts_with("vp9") {
                    score += 1500.0;
                }
                if fps >= 50 {
                    score += 300.0;
                }
                let entry = YtQualityOption {
                    height,
                    label: format_quality_label(height, false),
                    video_url: url.to_string(),
                    audio_url: None,
                    user_agent: fmt_ua,
                    fps,
                    ext,
                };
                match video_only_map.get(&height) {
                    Some((old_score, _)) if *old_score >= score => {}
                    _ => {
                        video_only_map.insert(height, (score, entry));
                    }
                }
            } else if has_v && has_a {
                let h_key = if height > 0 { height } else { 720 };
                let mut score = tbr + if ext == "mp4" { 500.0 } else { 0.0 };
                if protocol == "https" {
                    score += 1000.0;
                }
                let entry = YtQualityOption {
                    height: h_key,
                    label: format_quality_label(h_key, is_live),
                    video_url: url.to_string(),
                    audio_url: None,
                    user_agent: fmt_ua,
                    fps,
                    ext,
                };
                match muxed_map.get(&h_key) {
                    Some((old_score, _)) if *old_score >= score => {}
                    _ => {
                        muxed_map.insert(h_key, (score, entry));
                    }
                }
            }
        }
    }

    let mut qualities: Vec<YtQualityOption> = Vec::new();
    if let Some(ref aurl) = best_audio_url {
        for (_, (_, mut q)) in video_only_map.into_iter().rev() {
            q.audio_url = Some(aurl.clone());
            qualities.push(q);
        }
    }
    for (h, (_, q)) in muxed_map.into_iter().rev() {
        if !qualities.iter().any(|x| x.height == h) {
            qualities.push(q);
        }
    }
    qualities.sort_by(|a, b| b.height.cmp(&a.height));

    if qualities.is_empty() {
        if let Some(direct) = root
            .get("url")
            .or_else(|| root.get("manifest_url"))
            .and_then(|v| v.as_str())
            .filter(|u| u.starts_with("http") && !u.contains("storyboard"))
        {
            qualities.push(YtQualityOption {
                height: 720,
                label: if is_live { "LIVE Auto".to_string() } else { "Auto".to_string() },
                video_url: direct.to_string(),
                audio_url: None,
                user_agent: root_ua,
                fps: 30,
                ext: "mp4".to_string(),
            });
        }
    }

    if qualities.is_empty() {
        let hint = if resolve_js_runtime_arg().is_none() {
            " (Thi\u{1EBF}u Deno JS runtime - h\u{00E3}y b\u{1EA5}m 'C\u{1EAD}p nh\u{1EAD}t yt-dlp' \u{0111}\u{1EC3} t\u{1EF1} c\u{00E0}i Deno)"
        } else {
            ""
        };
        return Err(format!(
            "Kh\u{00F4}ng t\u{00EC}m th\u{1EA5}y lu\u{1ED3}ng video kh\u{1EA3} d\u{1EE5}ng cho li\u{00EA}n k\u{1EBF}t n\u{00E0}y{hint}"
        ));
    }

    let mut subtitles: Vec<YtSubtitleTrack> = Vec::new();
    let lang_specs = [
        ("vi", "Ti\u{1EBF}ng Vi\u{1EC7}t"),
        ("en", "English"),
        ("en-orig", "English (Original)"),
    ];
    if let Some(subs_obj) = root.get("subtitles").and_then(|v| v.as_object()) {
        for (code, lbl) in lang_specs {
            if let Some(val) = subs_obj.get(code) {
                if let Some(u) = pick_subtitle_vtt(val) {
                    subtitles.push(YtSubtitleTrack {
                        lang: code.to_string(),
                        label: lbl.to_string(),
                        url: u,
                        auto_generated: false,
                    });
                }
            }
        }
    }
    if let Some(auto_obj) = root.get("automatic_captions").and_then(|v| v.as_object()) {
        for (code, lbl) in [("vi", "Ti\u{1EBF}ng Vi\u{1EC7}t (T\u{1EF1} \u{0111}\u{1ED9}ng)"), ("en", "English (Auto)")] {
            if subtitles.iter().any(|s| s.lang == code) {
                continue;
            }
            if let Some(val) = auto_obj.get(code) {
                if let Some(u) = pick_subtitle_vtt(val) {
                    subtitles.push(YtSubtitleTrack {
                        lang: format!("{code}-auto"),
                        label: lbl.to_string(),
                        url: u,
                        auto_generated: true,
                    });
                }
            }
        }
    }

    Ok(YtResolvedVideo {
        id,
        title,
        channel,
        thumbnail,
        duration_sec,
        webpage_url,
        is_live,
        qualities,
        subtitles,
        sponsor_segments,
    })
}

fn parse_yt_dlp_progress_line(line: &str) -> Option<(f64, String)> {
    if !line.contains("[download]") || !line.contains('%') {
        return None;
    }
    let pct_pos = line.find('%')?;
    let before = line[..pct_pos].trim_end();
    let num_str = before.split_whitespace().next_back()?;
    let pct = num_str.parse::<f64>().ok()?;
    let speed = if let Some(at_pos) = line.find(" at ") {
        let rest = &line[at_pos + 4..];
        rest.split_whitespace().next().unwrap_or("").to_string()
    } else {
        String::new()
    };
    Some((pct.clamp(0.0, 100.0), speed))
}

impl YouTubeManager {
    pub fn get_engine_status(&self) -> YtEngineStatus {
        let bin = yt_dlp_bin_path();
        let installed = bin.exists();
        let (need_ver, need_ff, updating, percent, message, cached_ver, cached_ff) = {
            let eng = self.engine.lock().unwrap();
            (
                installed && eng.cached_version.is_empty() && !eng.updating,
                eng.cached_ffmpeg.is_none(),
                eng.updating,
                eng.percent,
                eng.message.clone(),
                eng.cached_version.clone(),
                eng.cached_ffmpeg.unwrap_or(false),
            )
        };

        let version = if !installed {
            String::new()
        } else if need_ver {
            let v = read_yt_dlp_version();
            if let Ok(mut eng) = self.engine.lock() {
                eng.cached_version = v.clone();
            }
            v
        } else {
            cached_ver
        };

        let has_ffmpeg = if need_ff {
            let ff = check_ffmpeg_available();
            if let Ok(mut eng) = self.engine.lock() {
                eng.cached_ffmpeg = Some(ff);
            }
            ff
        } else {
            cached_ff
        };

        let display_version = if version.is_empty() {
            String::new()
        } else if deno_bin_path().exists() {
            format!("{version} + Deno")
        } else {
            version
        };

        YtEngineStatus {
            installed,
            version: display_version,
            updating,
            percent,
            message,
            logged_in: is_logged_in(),
            has_ffmpeg,
        }
    }

    pub fn install_or_update_engine(&self, mirror_index: u8) -> Result<(), String> {
        {
            let mut eng = self.engine.lock().unwrap();
            if eng.updating {
                return Err("\u{0110}ang t\u{1EA3}i yt-dlp & Deno...".to_string());
            }
            eng.updating = true;
            eng.percent = 0;
            eng.message = "\u{0110}ang k\u{1EBF}t n\u{1ED1}i t\u{1EA3}i yt-dlp.exe...".to_string();
        }

        let mgr = self.clone();
        tauri::async_runtime::spawn(async move {
            let res = mgr.run_download_yt_dlp_and_deno(mirror_index).await;
            let mut eng = mgr.engine.lock().unwrap();
            eng.updating = false;
            match res {
                Ok(ver) => {
                    eng.percent = 100;
                    eng.cached_version = ver.clone();
                    eng.message = format!("\u{0110}\u{00E3} s\u{1EB5}n s\u{00E0}ng yt-dlp {ver} + Deno");
                }
                Err(err) => {
                    eng.message = format!("L\u{1ED7}i t\u{1EA3}i yt-dlp: {err}");
                }
            }
        });
        Ok(())
    }

    async fn download_to_file(
        &self,
        url: &str,
        dest: &Path,
        label: &str,
        pct_base: i32,
        pct_span: i32,
    ) -> Result<(), String> {
        let client = reqwest::Client::builder()
            .user_agent("VideoPlayerProDesktop/1.0")
            .connect_timeout(Duration::from_secs(20))
            .build()
            .map_err(|e| e.to_string())?;

        let resp = client.get(url).send().await.map_err(|e| e.to_string())?;
        if !resp.status().is_success() {
            return Err(format!("HTTP {}", resp.status()));
        }

        let total = resp.content_length().unwrap_or(0);
        let part = PathBuf::from(format!("{}.part", dest.to_string_lossy()));
        let mut file = std::fs::File::create(&part).map_err(|e| e.to_string())?;
        let mut stream = resp.bytes_stream();
        let mut downloaded: u64 = 0;
        let mut last_tick = Instant::now();

        while let Some(chunk_res) = stream.next().await {
            let chunk = chunk_res.map_err(|e| e.to_string())?;
            file.write_all(&chunk).map_err(|e| e.to_string())?;
            downloaded += chunk.len() as u64;

            if last_tick.elapsed() >= Duration::from_millis(200) {
                last_tick = Instant::now();
                let frac = if total > 0 {
                    (downloaded as f64 / total as f64).min(0.99)
                } else {
                    0.5
                };
                let pct = pct_base + (frac * pct_span as f64) as i32;
                if let Ok(mut eng) = self.engine.lock() {
                    eng.percent = pct.min(99);
                    eng.message = format!(
                        "\u{0110}ang t\u{1EA3}i {label}: {:.1} MB{}",
                        downloaded as f64 / (1024.0 * 1024.0),
                        if total > 0 {
                            format!(" / {:.1} MB", total as f64 / (1024.0 * 1024.0))
                        } else {
                            String::new()
                        }
                    );
                }
            }
        }
        file.flush().map_err(|e| e.to_string())?;
        drop(file);

        if dest.exists() {
            let _ = std::fs::remove_file(dest);
        }
        std::fs::rename(&part, dest).map_err(|e| e.to_string())?;
        Ok(())
    }

    async fn run_download_yt_dlp_and_deno(&self, mirror_index: u8) -> Result<String, String> {
        let need_deno = !deno_bin_path().exists();
        let raw_yt = "https://github.com/yt-dlp/yt-dlp/releases/latest/download/yt-dlp.exe";
        let dl_yt = apply_mirror(raw_yt, mirror_index);
        let yt_target = yt_dlp_bin_path();
        self.download_to_file(
            &dl_yt,
            &yt_target,
            "yt-dlp.exe",
            0,
            if need_deno { 45 } else { 95 },
        )
        .await?;

        #[cfg(target_os = "windows")]
        if need_deno {
            let raw_deno =
                "https://github.com/denoland/deno/releases/latest/download/deno-x86_64-pc-windows-msvc.zip";
            let dl_deno = apply_mirror(raw_deno, mirror_index);
            let bin_dir = app_data_dir().join("bin");
            let zip_path = bin_dir.join("deno.zip");
            self.download_to_file(&dl_deno, &zip_path, "Deno JS Runtime", 45, 48)
                .await?;

            if let Ok(mut eng) = self.engine.lock() {
                eng.percent = 95;
                eng.message = "\u{0110}ang gi\u{1EA3}i n\u{00E9}n Deno JS Runtime...".to_string();
            }

            let z_esc = zip_path.to_string_lossy().replace('\'', "''");
            let d_esc = bin_dir.to_string_lossy().replace('\'', "''");
            let unzip_ok = tauri::async_runtime::spawn_blocking(move || {
                new_hidden_command(Path::new("powershell.exe"))
                    .args([
                        "-NoProfile",
                        "-Command",
                        &format!(
                            "Expand-Archive -LiteralPath '{z_esc}' -DestinationPath '{d_esc}' -Force"
                        ),
                    ])
                    .status()
                    .map(|s| s.success())
                    .unwrap_or(false)
            })
            .await
            .unwrap_or(false);
            let _ = std::fs::remove_file(&zip_path);
            if !unzip_ok || !deno_bin_path().exists() {
                return Err("Gi\u{1EA3}i n\u{00E9}n deno.zip th\u{1EA5}t b\u{1EA1}i".to_string());
            }
        }

        let ver = tauri::async_runtime::spawn_blocking(read_yt_dlp_version)
            .await
            .unwrap_or_default();
        Ok(ver)
    }

    pub async fn search(&self, query: String) -> Result<Vec<YtVideoCard>, String> {
        let q = query.trim().to_string();
        if q.is_empty() {
            return Ok(Vec::new());
        }
        let is_url = q.starts_with("http://") || q.starts_with("https://");

        if !is_url {
            if let Ok(items) = innertube_search(&q).await {
                if !items.is_empty() {
                    return Ok(items);
                }
            }
        }

        let use_cookies = is_logged_in();
        tauri::async_runtime::spawn_blocking(move || {
            let target = if is_url { q } else { format!("ytsearch16:{q}") };
            let json = run_yt_dlp_json(
                &[
                    "--flat-playlist",
                    "--playlist-end",
                    "25",
                    "--dump-single-json",
                    "--ignore-errors",
                    &target,
                ],
                use_cookies,
            )
            .or_else(|_| {
                run_yt_dlp_json(
                    &[
                        "--flat-playlist",
                        "--playlist-end",
                        "25",
                        "--dump-single-json",
                        "--ignore-errors",
                        &target,
                    ],
                    false,
                )
            })?;
            Ok(parse_flat_entries(&json))
        })
        .await
        .map_err(|e| e.to_string())?
    }

    pub async fn fetch_feed(&self, feed_kind: String) -> Result<Vec<YtVideoCard>, String> {
        let logged = is_logged_in();
        if matches!(feed_kind.as_str(), "subs" | "history" | "watchlater") && !logged {
            return Err(
                "H\u{00E3}y \u{0111}\u{0103}ng nh\u{1EAD}p t\u{00E0}i kho\u{1EA3}n Google \u{0111}\u{1EC3} xem m\u{1EE5}c n\u{00E0}y.".to_string(),
            );
        }

        if feed_kind == "home" && !logged {
            if let Ok(items) = innertube_search("4K HDR cinema music highlights").await {
                if !items.is_empty() {
                    return Ok(items);
                }
            }
        }

        tauri::async_runtime::spawn_blocking(move || {
            let target = match feed_kind.as_str() {
                "home" => {
                    if logged {
                        ":ytrecommended".to_string()
                    } else {
                        "ytsearch16:4K HDR cinema music highlights".to_string()
                    }
                }
                "subs" => "https://www.youtube.com/feed/subscriptions".to_string(),
                "history" => "https://www.youtube.com/feed/history".to_string(),
                "watchlater" => "https://www.youtube.com/playlist?list=WL".to_string(),
                _ => "ytsearch16:4K HDR cinema".to_string(),
            };

            let json = run_yt_dlp_json(
                &[
                    "--flat-playlist",
                    "--playlist-end",
                    "25",
                    "--dump-single-json",
                    "--ignore-errors",
                    &target,
                ],
                logged,
            )?;
            let items = parse_flat_entries(&json);
            if items.is_empty() && feed_kind == "home" && logged {
                let fb = run_yt_dlp_json(
                    &[
                        "--flat-playlist",
                        "--playlist-end",
                        "24",
                        "--dump-single-json",
                        "--ignore-errors",
                        "https://www.youtube.com/feed/subscriptions",
                    ],
                    true,
                )?;
                return Ok(parse_flat_entries(&fb));
            }
            Ok(items)
        })
        .await
        .map_err(|e| e.to_string())?
    }

    pub async fn resolve_video(
        &self,
        cm: &CloudManager,
        url: String,
        force_refresh: bool,
    ) -> Result<YtResolvedVideo, String> {
        let clean = url.trim().to_string();
        if clean.is_empty() {
            return Err("Thi\u{1EBF}u \u{0111}\u{01B0}\u{1EDD}ng d\u{1EAB}n YouTube".to_string());
        }
        let vid_id = extract_yt_video_id(&clean).unwrap_or_default();

        // 1. Kiem tra cache RAM (2 gio) -> mo lai tuc thi 0ms
        if !force_refresh && !vid_id.is_empty() {
            if let Ok(cache) = self.resolve_cache.lock() {
                if let Some((saved_at, cached_video)) = cache.get(&vid_id) {
                    if saved_at.elapsed() < Duration::from_secs(7200) {
                        return Ok(cached_video.clone());
                    }
                }
            }
        }

        let use_cookies = is_logged_in();

        // 2. Neu da dang nhap Google -> uu tien yt-dlp + TempCookieGuard + Deno (EJS) song song SponsorBlock
        if use_cookies {
            let clean_for_dlp = clean.clone();
            let dlp_fut = tauri::async_runtime::spawn_blocking(move || {
                let first = run_yt_dlp_json(
                    &[
                        "-J",
                        "--skip-download",
                        "--no-playlist",
                        "--extractor-args",
                        "youtube:player_client=web,tv,web_safari;skip=translated_subs",
                        &clean_for_dlp,
                    ],
                    true,
                );
                match first {
                    Ok(json_str) => match parse_resolved_video(&json_str, Vec::new()) {
                        Ok(res) => Ok(res),
                        Err(e1) => {
                            let second = run_yt_dlp_json(
                                &[
                                    "-J",
                                    "--skip-download",
                                    "--no-playlist",
                                    "--extractor-args",
                                    "youtube:skip=translated_subs",
                                    &clean_for_dlp,
                                ],
                                true,
                            )?;
                            parse_resolved_video(&second, Vec::new()).map_err(|_| e1)
                        }
                    },
                    Err(e1) => Err(e1),
                }
            });
            let sb_fut = fetch_sponsor_segments(&vid_id);
            let (dlp_res, sponsor_segs) = tokio::join!(dlp_fut, sb_fut);

            if let Ok(Ok(mut resolved)) = dlp_res {
                resolved.sponsor_segments = sponsor_segs;
                rewrite_urls_through_local_proxy(cm, &mut resolved);
                if !resolved.is_live && !resolved.id.is_empty() {
                    if let Ok(mut cache) = self.resolve_cache.lock() {
                        if cache.len() > 80 {
                            cache.clear();
                        }
                        cache.insert(resolved.id.clone(), (Instant::now(), resolved.clone()));
                    }
                }
                return Ok(resolved);
            } else if let Ok(Err(auth_err)) = dlp_res {
                // Thu cuu bang InnerTube co xac thuc that truoc khi bao loi goc
                if let Some(mut resolved) = innertube_resolve_player(&cm.ipv4_client, &vid_id).await {
                    resolved.sponsor_segments = sponsor_segs;
                    rewrite_urls_through_local_proxy(cm, &mut resolved);
                    return Ok(resolved);
                }
                return Err(auth_err);
            }
        }

        // 3. Che do khach: InnerTube co probe that -> fallback yt-dlp + Deno
        let (it_res, sponsor_segs) = tokio::join!(
            innertube_resolve_player(&cm.ipv4_client, &vid_id),
            fetch_sponsor_segments(&vid_id)
        );
        if let Some(mut resolved) = it_res {
            resolved.sponsor_segments = sponsor_segs;
            rewrite_urls_through_local_proxy(cm, &mut resolved);
            if !resolved.is_live && !resolved.id.is_empty() {
                if let Ok(mut cache) = self.resolve_cache.lock() {
                    if cache.len() > 80 {
                        cache.clear();
                    }
                    cache.insert(resolved.id.clone(), (Instant::now(), resolved.clone()));
                }
            }
            return Ok(resolved);
        }

        let clean_for_dlp = clean.clone();
        let json_text = tauri::async_runtime::spawn_blocking(move || {
            run_yt_dlp_json(
                &[
                    "-J",
                    "--skip-download",
                    "--no-playlist",
                    "--extractor-args",
                    "youtube:skip=translated_subs",
                    &clean_for_dlp,
                ],
                false,
            )
        })
        .await
        .map_err(|e| e.to_string())??;

        let mut resolved = parse_resolved_video(&json_text, sponsor_segs)?;
        rewrite_urls_through_local_proxy(cm, &mut resolved);
        if !resolved.is_live && !resolved.id.is_empty() {
            if let Ok(mut cache) = self.resolve_cache.lock() {
                if cache.len() > 80 {
                    cache.clear();
                }
                cache.insert(resolved.id.clone(), (Instant::now(), resolved.clone()));
            }
        }
        Ok(resolved)
    }

    fn update_dl<F>(&self, id: &str, f: F)
    where
        F: FnOnce(&mut YtDownloadTask),
    {
        if let Ok(mut list) = self.downloads.lock() {
            if let Some(t) = list.iter_mut().find(|x| x.id == id) {
                f(t);
            }
        }
    }

    pub fn list_downloads(&self) -> Vec<YtDownloadTask> {
        self.downloads.lock().map(|v| v.clone()).unwrap_or_default()
    }

    pub fn cancel_download(&self, id: &str) {
        if let Ok(map) = self.cancels.lock() {
            if let Some(flag) = map.get(id) {
                flag.store(true, Ordering::Relaxed);
            }
        }
    }

    pub fn clear_downloads(&self) {
        if let Ok(mut list) = self.downloads.lock() {
            list.retain(|t| t.status == "downloading");
        }
    }

    pub fn start_download(
        &self,
        url: String,
        title: String,
        mode: String,
        incognito: bool,
    ) -> Result<String, String> {
        let bin = yt_dlp_bin_path();
        if !bin.exists() {
            return Err("Ch\u{01B0}a c\u{00E0}i yt-dlp.exe".to_string());
        }

        let ts = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .unwrap_or_default()
            .as_millis();
        let task_id = format!("ytdl_{ts}");
        let cancel_flag = Arc::new(AtomicBool::new(false));

        let initial = YtDownloadTask {
            id: task_id.clone(),
            url: url.clone(),
            title: if title.trim().is_empty() {
                url.clone()
            } else {
                title.clone()
            },
            mode: mode.clone(),
            status: "downloading".to_string(),
            percent: 0.0,
            speed_text: String::new(),
            message: "\u{0110}ang kh\u{1EDF}i ch\u{1EA1}y yt-dlp...".to_string(),
            output_path: String::new(),
            error: None,
        };

        if let Ok(mut list) = self.downloads.lock() {
            list.insert(0, initial);
            if list.len() > 30 {
                list.truncate(30);
            }
        }
        if let Ok(mut map) = self.cancels.lock() {
            map.insert(task_id.clone(), cancel_flag.clone());
        }

        let mgr = self.clone();
        let id_clone = task_id.clone();

        tauri::async_runtime::spawn_blocking(move || {
            let out_dir = download_dir();
            let out_template = out_dir
                .join("%(title).95B.%(ext)s")
                .to_string_lossy()
                .to_string();
            let has_ff = check_ffmpeg_available();

            let fmt_spec = match mode.as_str() {
                "audio_m4a" => "bestaudio[ext=m4a]/bestaudio",
                "video_1080" => {
                    if has_ff {
                        "bestvideo[height<=1080][ext=mp4]+bestaudio[ext=m4a]/best[height<=1080][ext=mp4]/best"
                    } else {
                        "best[height<=1080][ext=mp4]/best[ext=mp4]/best"
                    }
                }
                _ => {
                    if has_ff {
                        "bestvideo[ext=mp4]+bestaudio[ext=m4a]/best[ext=mp4]/best"
                    } else {
                        "best[ext=mp4]/best"
                    }
                }
            };

            let cookie_guard = TempCookieGuard::new(!incognito);
            let mut cmd = new_hidden_command(&bin);
            attach_bin_path_and_js_runtime(&mut cmd);
            cmd.args([
                "--no-playlist",
                "--newline",
                "--no-warnings",
                "--force-ipv4",
                "--socket-timeout",
                "20",
                "-f",
                fmt_spec,
                "-o",
                &out_template,
                "--print",
                "after_move:FINAL_PATH:%(filepath)s",
            ]);
            if let Some(ref tmp_cookie) = cookie_guard.path {
                cmd.arg("--cookies").arg(tmp_cookie);
            }
            cmd.arg(&url).stdout(Stdio::piped()).stderr(Stdio::piped());

            let spawn_res = cmd.spawn();
            let mut child = match spawn_res {
                Ok(c) => c,
                Err(e) => {
                    mgr.update_dl(&id_clone, |t| {
                        t.status = "failed".to_string();
                        t.message = format!("L\u{1ED7}i ch\u{1EA1}y yt-dlp: {e}");
                        t.error = Some(e.to_string());
                    });
                    return;
                }
            };

            let mut final_path = String::new();
            if let Some(stdout) = child.stdout.take() {
                let reader = BufReader::new(stdout);
                for line_res in reader.lines() {
                    if cancel_flag.load(Ordering::Relaxed) {
                        let _ = child.kill();
                        break;
                    }
                    let Ok(line) = line_res else {
                        break;
                    };
                    if let Some(fp) = line.strip_prefix("FINAL_PATH:") {
                        final_path = fp.trim().to_string();
                    } else if let Some((pct, speed)) = parse_yt_dlp_progress_line(&line) {
                        mgr.update_dl(&id_clone, |t| {
                            t.percent = pct;
                            t.speed_text = speed;
                            t.message = format!("\u{0110}ang t\u{1EA3}i {pct:.1}%");
                        });
                    }
                }
            }

            let status_ok = child.wait().map(|s| s.success()).unwrap_or(false);
            let cancelled = cancel_flag.load(Ordering::Relaxed);

            mgr.update_dl(&id_clone, |t| {
                t.speed_text.clear();
                if cancelled {
                    t.status = "cancelled".to_string();
                    t.message = "\u{0110}\u{00E3} h\u{1EE7}y t\u{1EA3}i".to_string();
                } else if status_ok {
                    t.status = "completed".to_string();
                    t.percent = 100.0;
                    t.output_path = final_path;
                    t.message = "T\u{1EA3}i xong v\u{00E0}o Videos\\VideoPlayerPro".to_string();
                } else {
                    t.status = "failed".to_string();
                    t.message = "T\u{1EA3}i th\u{1EA5}t b\u{1EA1}i (th\u{1EED} c\u{1EAD}p nh\u{1EAD}t yt-dlp ho\u{1EB7}c t\u{1EAF}t \u{1EA9}n danh)".to_string();
                    t.error = Some("yt-dlp exited with error".to_string());
                }
            });

            if let Ok(mut map) = mgr.cancels.lock() {
                map.remove(&id_clone);
            }
        });

        Ok(task_id)
    }
}