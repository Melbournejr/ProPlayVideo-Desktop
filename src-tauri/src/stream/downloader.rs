use aes::Aes128;
use cbc::Decryptor;
use cipher::{block_padding::Pkcs7, BlockDecryptMut, KeyIvInit};
use directories::UserDirs;
use futures_util::StreamExt;
use serde::{Deserialize, Serialize};
use std::collections::HashMap;
use std::fs::File;
use std::io::Write;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant, SystemTime, UNIX_EPOCH};

type Aes128CbcDec = Decryptor<Aes128>;

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct StreamDownloadTask {
    pub id: String,
    pub url: String,
    pub title: String,
    pub output_path: String,
    pub status: String, // downloading | completed | failed | cancelled
    pub percent: f64,
    pub downloaded_bytes: u64,
    pub total_bytes: u64,
    pub segments_done: usize,
    pub segments_total: usize,
    pub speed_text: String,
    pub message: String,
    pub error: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DuplicateCheckResult {
    pub is_duplicate: bool,
    pub layer: String, // none | url | filename
    pub existing_path: String,
    pub suggested_name: String,
}

#[derive(Clone, Default)]
pub struct StreamDownloadManager {
    tasks: Arc<Mutex<Vec<StreamDownloadTask>>>,
    cancels: Arc<Mutex<HashMap<String, Arc<AtomicBool>>>>,
}

pub fn download_dir() -> PathBuf {
    let base = UserDirs::new()
        .and_then(|u| u.video_dir().map(|p| p.to_path_buf()))
        .unwrap_or_else(std::env::temp_dir)
        .join("VideoPlayerPro");
    let _ = std::fs::create_dir_all(&base);
    base
}

fn sanitize_filename(raw: &str) -> String {
    let invalid = ['<', '>', ':', '"', '/', '\\', '|', '?', '*'];
    let mut s: String = raw
        .trim()
        .chars()
        .map(|c| if invalid.contains(&c) || c.is_control() { '_' } else { c })
        .collect();
    while s.ends_with('.') || s.ends_with(' ') {
        s.pop();
    }
    if s.len() > 110 {
        s = s.chars().take(110).collect();
    }
    if s.is_empty() {
        let ts = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .unwrap_or_default()
            .as_secs();
        format!("Stream_{ts}")
    } else {
        s
    }
}

fn guess_base_name_and_ext(url: &str, title: &str) -> (String, String) {
    let clean_url = url.split('?').next().unwrap_or(url).split('#').next().unwrap_or(url);
    let url_ext = Path::new(clean_url)
        .extension()
        .and_then(|e| e.to_str())
        .map(|s| s.to_lowercase())
        .unwrap_or_default();

    let default_ext = match url_ext.as_str() {
        "mp4" | "mkv" | "webm" | "mov" | "ts" | "m4v" | "flv" => url_ext,
        "m3u8" => "ts".to_string(),
        _ => "mp4".to_string(),
    };

    let raw_name = if !title.trim().is_empty() && !title.starts_with("http") {
        title.trim().to_string()
    } else {
        Path::new(clean_url)
            .file_stem()
            .and_then(|s| s.to_str())
            .unwrap_or("StreamVideo")
            .to_string()
    };

    let mut stem = sanitize_filename(&raw_name);
    for ext in [".mp4", ".mkv", ".webm", ".mov", ".ts", ".m3u8"] {
        if stem.to_lowercase().ends_with(ext) {
            stem = stem[..stem.len() - ext.len()].to_string();
            break;
        }
    }
    if stem.is_empty() {
        stem = "StreamVideo".to_string();
    }
    (stem, default_ext)
}

fn unique_file_path(dir: &Path, stem: &str, ext: &str, overwrite: bool) -> PathBuf {
    let first = dir.join(format!("{stem}.{ext}"));
    if overwrite || !first.exists() {
        return first;
    }
    for i in 2..=999 {
        let cand = dir.join(format!("{stem} ({i}).{ext}"));
        if !cand.exists() {
            return cand;
        }
    }
    first
}

pub fn check_duplicate_stream(
    url: &str,
    title: &str,
    known_path: Option<String>,
) -> DuplicateCheckResult {
    let dir = download_dir();
    let (stem, ext) = guess_base_name_and_ext(url, title);

    // Lop 1: Kiem tra lich su URL da tai + file con ton tai tren o dia
    if let Some(kp) = known_path {
        if !kp.is_empty() && Path::new(&kp).exists() {
            return DuplicateCheckResult {
                is_duplicate: true,
                layer: "url".to_string(),
                existing_path: kp,
                suggested_name: format!("{stem}.{ext}"),
            };
        }
    }

    // Lop 2: Kiem tra ten tep trung tren Videos\VideoPlayerPro (.mp4 / .ts / .mkv)
    for try_ext in [ext.as_str(), "mp4", "ts", "mkv"] {
        let p = dir.join(format!("{stem}.{try_ext}"));
        if p.exists() {
            return DuplicateCheckResult {
                is_duplicate: true,
                layer: "filename".to_string(),
                existing_path: p.to_string_lossy().to_string(),
                suggested_name: format!("{stem}.{try_ext}"),
            };
        }
    }

    DuplicateCheckResult {
        is_duplicate: false,
        layer: "none".to_string(),
        existing_path: String::new(),
        suggested_name: format!("{stem}.{ext}"),
    }
}

fn resolve_url(base: &str, rel: &str) -> String {
    let r = rel.trim();
    if r.starts_with("http://") || r.starts_with("https://") {
        return r.to_string();
    }
    if r.starts_with("//") {
        let scheme = if base.starts_with("http://") { "http:" } else { "https:" };
        return format!("{scheme}{r}");
    }
    if r.starts_with('/') {
        if let Some(pos) = base.find("://") {
            let after_scheme = &base[pos + 3..];
            let host_end = after_scheme.find('/').unwrap_or(after_scheme.len());
            return format!("{}{r}", &base[..pos + 3 + host_end]);
        }
    }
    let no_query = base.split('?').next().unwrap_or(base).split('#').next().unwrap_or(base);
    if let Some(slash) = no_query.rfind('/') {
        format!("{}{r}", &no_query[..=slash])
    } else {
        format!("{no_query}/{r}")
    }
}

fn parse_hls_attrs(attr_str: &str) -> HashMap<String, String> {
    let mut map = HashMap::new();
    let bytes = attr_str.as_bytes();
    let mut i = 0;
    while i < bytes.len() {
        while i < bytes.len() && (bytes[i] == b' ' || bytes[i] == b',') {
            i += 1;
        }
        let key_start = i;
        while i < bytes.len() && bytes[i] != b'=' && bytes[i] != b',' {
            i += 1;
        }
        let key = attr_str[key_start..i].trim().to_uppercase();
        if i >= bytes.len() || bytes[i] != b'=' {
            continue;
        }
        i += 1; // skip '='
        let val = if i < bytes.len() && bytes[i] == b'"' {
            i += 1;
            let val_start = i;
            while i < bytes.len() && bytes[i] != b'"' {
                i += 1;
            }
            let v = attr_str[val_start..i].to_string();
            if i < bytes.len() && bytes[i] == b'"' {
                i += 1;
            }
            v
        } else {
            let val_start = i;
            while i < bytes.len() && bytes[i] != b',' {
                i += 1;
            }
            attr_str[val_start..i].trim().to_string()
        };
        if !key.is_empty() {
            map.insert(key, val);
        }
    }
    map
}

fn parse_hex_iv(hex_str: &str) -> Option<[u8; 16]> {
    let clean = hex_str
        .trim()
        .trim_start_matches("0x")
        .trim_start_matches("0X");
    let padded = if clean.len() < 32 {
        format!("{:0>32}", clean)
    } else {
        clean[clean.len() - 32..].to_string()
    };
    let mut iv = [0u8; 16];
    for idx in 0..16 {
        let byte = u8::from_str_radix(&padded[idx * 2..idx * 2 + 2], 16).ok()?;
        iv[idx] = byte;
    }
    Some(iv)
}

fn seq_to_iv(seq: u64) -> [u8; 16] {
    let mut iv = [0u8; 16];
    iv[8..16].copy_from_slice(&seq.to_be_bytes());
    iv
}

fn decrypt_aes128_cbc(data: &[u8], key: &[u8], iv: &[u8; 16]) -> Result<Vec<u8>, String> {
    if data.is_empty() {
        return Ok(Vec::new());
    }
    if key.len() != 16 {
        return Err(format!("AES-128 key kh\u{00F4}ng h\u{1EE3}p l\u{1EC7} ({} bytes)", key.len()));
    }
    let mut buf = data.to_vec();
    let dec = Aes128CbcDec::new_from_slices(key, iv)
        .map_err(|e| format!("L\u{1ED7}i kh\u{1EDF}i t\u{1EA1}o AES-128: {e:?}"))?;
    let pt = dec
        .decrypt_padded_mut::<Pkcs7>(&mut buf)
        .map_err(|e| format!("L\u{1ED7}i gi\u{1EA3}i m\u{00E3} AES-128: {e:?}"))?;
    Ok(pt.to_vec())
}

#[derive(Clone)]
struct HlsKeySpec {
    uri: String,
    explicit_iv: Option<[u8; 16]>,
}

#[derive(Clone)]
struct HlsSegment {
    url: String,
    seq: u64,
    key: Option<HlsKeySpec>,
}

async fn fetch_bytes_retry(client: &reqwest::Client, url: &str) -> Result<Vec<u8>, String> {
    let mut last_err = String::new();
    for attempt in 0..3 {
        match client.get(url).send().await {
            Ok(resp) if resp.status().is_success() => match resp.bytes().await {
                Ok(b) => return Ok(b.to_vec()),
                Err(e) => last_err = e.to_string(),
            },
            Ok(resp) => last_err = format!("HTTP {}", resp.status()),
            Err(e) => last_err = e.to_string(),
        }
        if attempt < 2 {
            tokio::time::sleep(Duration::from_millis(350)).await;
        }
    }
    Err(last_err)
}

fn format_speed(bytes_per_sec: f64) -> String {
    if bytes_per_sec >= 1024.0 * 1024.0 {
        format!("{:.2} MB/s", bytes_per_sec / (1024.0 * 1024.0))
    } else if bytes_per_sec >= 1024.0 {
        format!("{:.0} KB/s", bytes_per_sec / 1024.0)
    } else {
        "0 KB/s".to_string()
    }
}

impl StreamDownloadManager {
    fn update_task<F>(&self, id: &str, f: F)
    where
        F: FnOnce(&mut StreamDownloadTask),
    {
        if let Ok(mut list) = self.tasks.lock() {
            if let Some(t) = list.iter_mut().find(|x| x.id == id) {
                f(t);
            }
        }
    }

    pub fn list_tasks(&self) -> Vec<StreamDownloadTask> {
        self.tasks.lock().map(|v| v.clone()).unwrap_or_default()
    }

    pub fn cancel_task(&self, id: &str) {
        if let Ok(map) = self.cancels.lock() {
            if let Some(flag) = map.get(id) {
                flag.store(true, Ordering::Relaxed);
            }
        }
    }

    pub fn clear_finished(&self) {
        if let Ok(mut list) = self.tasks.lock() {
            list.retain(|t| t.status == "downloading");
        }
    }

    pub fn start_download(
        &self,
        url: String,
        title: String,
        mode: String,
    ) -> Result<String, String> {
        let ts = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .unwrap_or_default()
            .as_millis();
        let task_id = format!("dl_{ts}");
        let cancel_flag = Arc::new(AtomicBool::new(false));

        let initial = StreamDownloadTask {
            id: task_id.clone(),
            url: url.clone(),
            title: if title.trim().is_empty() {
                url.clone()
            } else {
                title.clone()
            },
            output_path: String::new(),
            status: "downloading".to_string(),
            percent: 0.0,
            downloaded_bytes: 0,
            total_bytes: 0,
            segments_done: 0,
            segments_total: 0,
            speed_text: String::new(),
            message: "\u{0110}ang k\u{1EBF}t n\u{1ED1}i...".to_string(),
            error: None,
        };

        if let Ok(mut list) = self.tasks.lock() {
            list.insert(0, initial);
            if list.len() > 40 {
                list.truncate(40);
            }
        }
        if let Ok(mut map) = self.cancels.lock() {
            map.insert(task_id.clone(), cancel_flag.clone());
        }

        let mgr = self.clone();
        let id_clone = task_id.clone();
        let overwrite = mode == "overwrite";

        tauri::async_runtime::spawn(async move {
            let res = mgr
                .run_download_task(&id_clone, &url, &title, overwrite, cancel_flag.clone())
                .await;
            match res {
                Ok(final_path) => {
                    let size = std::fs::metadata(&final_path).map(|m| m.len()).unwrap_or(0);
                    mgr.update_task(&id_clone, |t| {
                        t.status = "completed".to_string();
                        t.percent = 100.0;
                        t.output_path = final_path;
                        t.downloaded_bytes = size;
                        t.total_bytes = size;
                        t.speed_text.clear();
                        t.message = "T\u{1EA3}i xong".to_string();
                        t.error = None;
                    });
                }
                Err(err) => {
                    let cancelled = cancel_flag.load(Ordering::Relaxed);
                    mgr.update_task(&id_clone, |t| {
                        t.status = if cancelled {
                            "cancelled".to_string()
                        } else {
                            "failed".to_string()
                        };
                        t.speed_text.clear();
                        t.message = if cancelled {
                            "\u{0110}\u{00E3} h\u{1EE7}y".to_string()
                        } else {
                            format!("L\u{1ED7}i: {err}")
                        };
                        t.error = Some(err);
                    });
                }
            }
            if let Ok(mut map) = mgr.cancels.lock() {
                map.remove(&id_clone);
            }
        });

        Ok(task_id)
    }

    async fn run_download_task(
        &self,
        id: &str,
        url: &str,
        title: &str,
        overwrite: bool,
        cancel: Arc<AtomicBool>,
    ) -> Result<String, String> {
        let client = reqwest::Client::builder()
            .user_agent("VideoPlayerProDesktop/1.0")
            .connect_timeout(Duration::from_secs(20))
            .build()
            .map_err(|e| e.to_string())?;

        let lower_url = url.split('?').next().unwrap_or(url).to_lowercase();
        let mut is_hls = lower_url.ends_with(".m3u8");

        if !is_hls {
            // Kiem tra Content-Type cho cac link HLS khong co duoi .m3u8
            if let Ok(head) = client.head(url).send().await {
                let ct = head
                    .headers()
                    .get(reqwest::header::CONTENT_TYPE)
                    .and_then(|v| v.to_str().ok())
                    .unwrap_or("")
                    .to_lowercase();
                if ct.contains("mpegurl") || ct.contains("m3u8") {
                    is_hls = true;
                }
            }
        }

        if is_hls {
            self.download_hls(&client, id, url, title, overwrite, cancel)
                .await
        } else {
            self.download_direct(&client, id, url, title, overwrite, cancel)
                .await
        }
    }

    async fn download_direct(
        &self,
        client: &reqwest::Client,
        id: &str,
        url: &str,
        title: &str,
        overwrite: bool,
        cancel: Arc<AtomicBool>,
    ) -> Result<String, String> {
        let dir = download_dir();
        let (stem, ext) = guess_base_name_and_ext(url, title);
        let final_path = unique_file_path(&dir, &stem, &ext, overwrite);
        let part_path = PathBuf::from(format!("{}.part", final_path.to_string_lossy()));

        let resp = client.get(url).send().await.map_err(|e| e.to_string())?;
        if !resp.status().is_success() {
            return Err(format!("HTTP {}", resp.status()));
        }
        let total = resp.content_length().unwrap_or(0);
        let mut file = File::create(&part_path).map_err(|e| e.to_string())?;
        let mut stream = resp.bytes_stream();
        let mut downloaded: u64 = 0;
        let started = Instant::now();
        let mut last_ui = Instant::now();

        self.update_task(id, |t| {
            t.total_bytes = total;
            t.output_path = final_path.to_string_lossy().to_string();
            t.message = "\u{0110}ang t\u{1EA3}i tr\u{1EF1}c ti\u{1EBF}p...".to_string();
        });

        while let Some(chunk_res) = stream.next().await {
            if cancel.load(Ordering::Relaxed) {
                drop(file);
                let _ = std::fs::remove_file(&part_path);
                return Err("\u{0110}\u{00E3} h\u{1EE7}y t\u{1EA3}i".to_string());
            }
            let chunk = chunk_res.map_err(|e| e.to_string())?;
            file.write_all(&chunk).map_err(|e| e.to_string())?;
            downloaded += chunk.len() as u64;

            if last_ui.elapsed() >= Duration::from_millis(200) {
                last_ui = Instant::now();
                let secs = started.elapsed().as_secs_f64().max(0.1);
                let speed = format_speed(downloaded as f64 / secs);
                let pct = if total > 0 {
                    (downloaded as f64 / total as f64 * 100.0).min(99.5)
                } else {
                    0.0
                };
                self.update_task(id, |t| {
                    t.downloaded_bytes = downloaded;
                    t.percent = pct;
                    t.speed_text = speed;
                });
            }
        }

        file.flush().map_err(|e| e.to_string())?;
        drop(file);
        if final_path.exists() {
            let _ = std::fs::remove_file(&final_path);
        }
        std::fs::rename(&part_path, &final_path).map_err(|e| e.to_string())?;
        Ok(final_path.to_string_lossy().to_string())
    }

    async fn download_hls(
        &self,
        client: &reqwest::Client,
        id: &str,
        url: &str,
        title: &str,
        overwrite: bool,
        cancel: Arc<AtomicBool>,
    ) -> Result<String, String> {
        self.update_task(id, |t| {
            t.message = "\u{0110}ang ph\u{00E2}n t\u{00ED}ch HLS .m3u8...".to_string();
        });

        let mut playlist_url = url.to_string();
        let mut playlist_text = String::from_utf8(fetch_bytes_retry(client, &playlist_url).await?)
            .map_err(|e| e.to_string())?;

        // Neu la Master Playlist -> chon bien the co BANDWIDTH cao nhat
        if playlist_text.contains("#EXT-X-STREAM-INF") {
            let mut best_bw: u64 = 0;
            let mut best_uri: Option<String> = None;
            let mut expect_uri = false;
            let mut cur_bw: u64 = 0;

            for raw in playlist_text.lines() {
                let line = raw.trim();
                if line.starts_with("#EXT-X-STREAM-INF:") {
                    let attrs = parse_hls_attrs(&line["#EXT-X-STREAM-INF:".len()..]);
                    cur_bw = attrs
                        .get("BANDWIDTH")
                        .and_then(|v| v.parse::<u64>().ok())
                        .unwrap_or(0);
                    expect_uri = true;
                } else if expect_uri && !line.is_empty() && !line.starts_with('#') {
                    if best_uri.is_none() || cur_bw >= best_bw {
                        best_bw = cur_bw;
                        best_uri = Some(resolve_url(&playlist_url, line));
                    }
                    expect_uri = false;
                }
            }
            if let Some(sub_url) = best_uri {
                playlist_url = sub_url;
                playlist_text = String::from_utf8(fetch_bytes_retry(client, &playlist_url).await?)
                    .map_err(|e| e.to_string())?;
            }
        }

        let mut media_seq: u64 = 0;
        let mut current_key: Option<HlsKeySpec> = None;
        let mut init_map_url: Option<String> = None;
        let mut segments: Vec<HlsSegment> = Vec::new();

        for raw in playlist_text.lines() {
            let line = raw.trim().trim_start_matches('\u{FEFF}');
            if line.is_empty() {
                continue;
            }
            if let Some(rest) = line.strip_prefix("#EXT-X-MEDIA-SEQUENCE:") {
                media_seq = rest.trim().parse::<u64>().unwrap_or(0);
            } else if let Some(rest) = line.strip_prefix("#EXT-X-KEY:") {
                let attrs = parse_hls_attrs(rest);
                let method = attrs.get("METHOD").map(|s| s.to_uppercase()).unwrap_or_default();
                if method == "NONE" {
                    current_key = None;
                } else if method == "AES-128" {
                    if let Some(uri) = attrs.get("URI") {
                        let resolved = resolve_url(&playlist_url, uri);
                        let explicit_iv = attrs.get("IV").and_then(|v| parse_hex_iv(v));
                        current_key = Some(HlsKeySpec {
                            uri: resolved,
                            explicit_iv,
                        });
                    }
                } else if !method.is_empty() {
                    return Err(format!("Ch\u{01B0}a h\u{1ED7} tr\u{1EE3} m\u{00E3} h\u{00F3}a HLS: {method}"));
                }
            } else if let Some(rest) = line.strip_prefix("#EXT-X-MAP:") {
                let attrs = parse_hls_attrs(rest);
                if let Some(uri) = attrs.get("URI") {
                    init_map_url = Some(resolve_url(&playlist_url, uri));
                }
            } else if !line.starts_with('#') {
                let seg_url = resolve_url(&playlist_url, line);
                segments.push(HlsSegment {
                    url: seg_url,
                    seq: media_seq + segments.len() as u64,
                    key: current_key.clone(),
                });
            }
        }

        if segments.is_empty() {
            return Err("Playlist HLS kh\u{00F4}ng c\u{00F3} ph\u{00E2}n \u{0111}o\u{1EA1}n video n\u{00E0}o".to_string());
        }

        let dir = download_dir();
        let (stem, _) = guess_base_name_and_ext(url, title);
        let is_fmp4 = init_map_url.is_some()
            || segments
                .first()
                .map(|s| {
                    let l = s.url.split('?').next().unwrap_or(&s.url).to_lowercase();
                    l.ends_with(".m4s") || l.ends_with(".mp4")
                })
                .unwrap_or(false);
        let ext = if is_fmp4 { "mp4" } else { "ts" };
        let final_path = unique_file_path(&dir, &stem, ext, overwrite);
        let part_path = PathBuf::from(format!("{}.part", final_path.to_string_lossy()));

        let mut out_file = File::create(&part_path).map_err(|e| e.to_string())?;
        let mut key_cache: HashMap<String, Vec<u8>> = HashMap::new();
        let mut downloaded_bytes: u64 = 0;
        let total_segs = segments.len();
        let started = Instant::now();

        self.update_task(id, |t| {
            t.output_path = final_path.to_string_lossy().to_string();
            t.segments_total = total_segs;
            t.message = format!("\u{0110}ang t\u{1EA3}i HLS (0/{total_segs})...");
        });

        // Tai fMP4 init segment (#EXT-X-MAP) neu co
        if let Some(ref map_url) = init_map_url {
            let init_bytes = fetch_bytes_retry(client, map_url).await?;
            out_file.write_all(&init_bytes).map_err(|e| e.to_string())?;
            downloaded_bytes += init_bytes.len() as u64;
        }

        // Tai song song theo lo 6 segment de giu dung thu tu va tiet kiem RAM
        let mut done_segs: usize = 0;
        for chunk in segments.chunks(6) {
            if cancel.load(Ordering::Relaxed) {
                drop(out_file);
                let _ = std::fs::remove_file(&part_path);
                return Err("\u{0110}\u{00E3} h\u{1EE7}y t\u{1EA3}i".to_string());
            }

            let futs = chunk.iter().map(|seg| {
                let c = client.clone();
                let u = seg.url.clone();
                async move { fetch_bytes_retry(&c, &u).await }
            });
            let results = futures_util::future::join_all(futs).await;

            for (seg, res) in chunk.iter().zip(results.into_iter()) {
                let raw_data = res?;
                let final_data = if let Some(ref ks) = seg.key {
                    let key_bytes = if let Some(cached) = key_cache.get(&ks.uri) {
                        cached.clone()
                    } else {
                        let fetched = fetch_bytes_retry(client, &ks.uri).await?;
                        key_cache.insert(ks.uri.clone(), fetched.clone());
                        fetched
                    };
                    let iv = ks.explicit_iv.unwrap_or_else(|| seq_to_iv(seg.seq));
                    decrypt_aes128_cbc(&raw_data, &key_bytes, &iv)?
                } else {
                    raw_data
                };

                out_file.write_all(&final_data).map_err(|e| e.to_string())?;
                downloaded_bytes += final_data.len() as u64;
                done_segs += 1;
            }

            let secs = started.elapsed().as_secs_f64().max(0.1);
            let speed = format_speed(downloaded_bytes as f64 / secs);
            let pct = (done_segs as f64 / total_segs as f64 * 100.0).min(99.5);
            self.update_task(id, |t| {
                t.segments_done = done_segs;
                t.downloaded_bytes = downloaded_bytes;
                t.percent = pct;
                t.speed_text = speed;
                t.message = format!("\u{0110}ang t\u{1EA3}i HLS ({done_segs}/{total_segs})");
            });
        }

        out_file.flush().map_err(|e| e.to_string())?;
        drop(out_file);
        if final_path.exists() {
            let _ = std::fs::remove_file(&final_path);
        }
        std::fs::rename(&part_path, &final_path).map_err(|e| e.to_string())?;
        Ok(final_path.to_string_lossy().to_string())
    }
}