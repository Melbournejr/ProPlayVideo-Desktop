use crate::library::scanner::{scan_local_videos, DesktopVideoItem};
use axum::body::Body;
use axum::extract::{Path as AxumPath, State as AxumState};
use axum::http::{HeaderMap, StatusCode};
use axum::response::{Html, IntoResponse, Response};
use axum::routing::get;
use axum::{Json, Router};
use serde::{Deserialize, Serialize};
use std::net::UdpSocket;
use std::sync::atomic::{AtomicBool, AtomicU16, Ordering};
use std::sync::{Arc, Mutex};
use tokio::io::{AsyncReadExt, AsyncSeekExt};
use tokio::sync::oneshot;
use tokio_util::io::ReaderStream;

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct LanServerStatus {
    pub running: bool,
    pub port: u16,
    pub lan_ip: String,
    pub web_url: String,
    pub m3u_url: String,
    pub video_count: usize,
}

#[derive(Clone, Default)]
pub struct LanServerManager {
    running: Arc<AtomicBool>,
    port: Arc<AtomicU16>,
    shutdown_tx: Arc<Mutex<Option<oneshot::Sender<()>>>>,
    videos: Arc<Mutex<Vec<DesktopVideoItem>>>,
}

fn detect_lan_ip() -> String {
    for target in ["8.8.8.8:80", "192.168.1.1:80", "10.0.0.1:80"] {
        if let Ok(sock) = UdpSocket::bind("0.0.0.0:0") {
            if sock.connect(target).is_ok() {
                if let Ok(local) = sock.local_addr() {
                    let ip = local.ip().to_string();
                    if !ip.starts_with("127.") && !ip.starts_with("0.") {
                        return ip;
                    }
                }
            }
        }
    }
    "127.0.0.1".to_string()
}

fn content_type_for_ext(ext: &str) -> &'static str {
    match ext.to_lowercase().as_str() {
        "mp4" | "m4v" => "video/mp4",
        "mkv" => "video/x-matroska",
        "webm" => "video/webm",
        "mov" => "video/quicktime",
        "ts" | "m2ts" => "video/mp2t",
        "avi" => "video/x-msvideo",
        "flv" => "video/x-flv",
        "wmv" => "video/x-ms-wmv",
        _ => "application/octet-stream",
    }
}

fn parse_byte_range(raw: &str, file_size: u64) -> Option<(u64, u64)> {
    if file_size == 0 {
        return None;
    }
    let rest = raw.trim().strip_prefix("bytes=")?;
    let first = rest.split(',').next()?.trim();
    let (start_s, end_s) = first.split_once('-')?;
    if start_s.is_empty() {
        let suffix: u64 = end_s.parse().ok()?;
        if suffix == 0 {
            return None;
        }
        let start = file_size.saturating_sub(suffix);
        return Some((start, file_size - 1));
    }
    let start: u64 = start_s.parse().ok()?;
    let end = if end_s.is_empty() {
        file_size - 1
    } else {
        end_s.parse::<u64>().ok()?.min(file_size - 1)
    };
    if start <= end && start < file_size {
        Some((start, end))
    } else {
        None
    }
}

fn html_escape(s: &str) -> String {
    s.replace('&', "&amp;")
        .replace('<', "&lt;")
        .replace('>', "&gt;")
        .replace('"', "&quot;")
}

impl LanServerManager {
    pub fn status(&self) -> LanServerStatus {
        let running = self.running.load(Ordering::Relaxed);
        let port = self.port.load(Ordering::Relaxed);
        let ip = detect_lan_ip();
        let count = self.videos.lock().map(|v| v.len()).unwrap_or(0);
        let (web_url, m3u_url) = if running && port > 0 {
            (
                format!("http://{ip}:{port}"),
                format!("http://{ip}:{port}/playlist.m3u"),
            )
        } else {
            (String::new(), String::new())
        };
        LanServerStatus {
            running,
            port,
            lan_ip: ip,
            web_url,
            m3u_url,
            video_count: count,
        }
    }

    pub fn stop(&self) -> LanServerStatus {
        if let Ok(mut tx) = self.shutdown_tx.lock() {
            if let Some(sender) = tx.take() {
                let _ = sender.send(());
            }
        }
        self.running.store(false, Ordering::Relaxed);
        self.status()
    }

    pub async fn refresh_videos(&self, custom_folders: Vec<String>) -> Result<LanServerStatus, String> {
        let scanned = tauri::async_runtime::spawn_blocking(move || scan_local_videos(&custom_folders))
            .await
            .map_err(|e| e.to_string())?;
        if let Ok(mut guard) = self.videos.lock() {
            *guard = scanned.videos;
        }
        Ok(self.status())
    }

    pub async fn start(
        &self,
        port: u16,
        custom_folders: Vec<String>,
    ) -> Result<LanServerStatus, String> {
        self.stop();
        let target_port = if port < 1024 { 8080 } else { port };
        let scanned = tauri::async_runtime::spawn_blocking(move || scan_local_videos(&custom_folders))
            .await
            .map_err(|e| e.to_string())?;
        if let Ok(mut guard) = self.videos.lock() {
            *guard = scanned.videos;
        }

        let bind_addr = format!("0.0.0.0:{target_port}");
        let listener = tokio::net::TcpListener::bind(&bind_addr)
            .await
            .map_err(|e| format!("Kh\u{00F4}ng m\u{1EDF} \u{0111}\u{01B0}\u{1EE3}c c\u{1ED5}ng {target_port}: {e}"))?;

        let (tx, rx) = oneshot::channel::<()>();
        if let Ok(mut slot) = self.shutdown_tx.lock() {
            *slot = Some(tx);
        }
        self.port.store(target_port, Ordering::Relaxed);
        self.running.store(true, Ordering::Relaxed);

        let mgr = self.clone();
        let app = Router::new()
            .route("/", get(handle_index_html))
            .route("/api/library", get(handle_api_library))
            .route("/playlist.m3u", get(handle_playlist_m3u))
            .route("/stream/:idx", get(handle_stream_video))
            .with_state(mgr.clone());

        tauri::async_runtime::spawn(async move {
            let _ = axum::serve(listener, app)
                .with_graceful_shutdown(async move {
                    let _ = rx.await;
                })
                .await;
            mgr.running.store(false, Ordering::Relaxed);
        });

        Ok(self.status())
    }
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct LanApiVideo {
    index: usize,
    name: String,
    folder: String,
    size: u64,
    extension: String,
    stream_path: String,
}

async fn handle_api_library(AxumState(mgr): AxumState<LanServerManager>) -> Json<Vec<LanApiVideo>> {
    let list = mgr.videos.lock().map(|v| v.clone()).unwrap_or_default();
    let out = list
        .into_iter()
        .enumerate()
        .map(|(i, v)| LanApiVideo {
            index: i,
            name: v.display_name,
            folder: v.folder,
            size: v.size,
            extension: v.extension,
            stream_path: format!("/stream/{i}"),
        })
        .collect();
    Json(out)
}

async fn handle_playlist_m3u(
    AxumState(mgr): AxumState<LanServerManager>,
    headers: HeaderMap,
) -> Response {
    let host = headers
        .get("host")
        .and_then(|v| v.to_str().ok())
        .map(|s| s.to_string())
        .unwrap_or_else(|| format!("{}:{}", detect_lan_ip(), mgr.port.load(Ordering::Relaxed)));

    let list = mgr.videos.lock().map(|v| v.clone()).unwrap_or_default();
    let mut m3u = String::from("#EXTM3U\n");
    for (i, v) in list.iter().enumerate() {
        let safe_group = v.folder.replace('"', "'");
        let safe_name = v.display_name.replace(['\r', '\n'], " ");
        m3u.push_str(&format!("#EXTINF:-1 group-title=\"{safe_group}\",{safe_name}\n"));
        m3u.push_str(&format!("http://{host}/stream/{i}\n"));
    }

    Response::builder()
        .status(StatusCode::OK)
        .header("Content-Type", "audio/x-mpegurl; charset=utf-8")
        .header("Content-Disposition", "inline; filename=\"VideoPlayerPro_LAN.m3u\"")
        .body(Body::from(m3u))
        .unwrap_or_else(|_| StatusCode::INTERNAL_SERVER_ERROR.into_response())
}

async fn handle_index_html(AxumState(mgr): AxumState<LanServerManager>) -> Html<String> {
    let list = mgr.videos.lock().map(|v| v.clone()).unwrap_or_default();
    let mut rows = String::new();
    for (i, v) in list.iter().enumerate() {
        let mb = v.size as f64 / (1024.0 * 1024.0);
        let sz = if mb >= 1024.0 {
            format!("{:.2} GB", mb / 1024.0)
        } else {
            format!("{:.1} MB", mb)
        };
        let safe_name = html_escape(&v.display_name);
        let safe_folder = html_escape(&v.folder);
        let safe_ext = html_escape(&v.extension);
        rows.push_str(&format!(
            "<div class='card' data-q='{} {}' onclick=\"playIdx({}, '{}')\"><div><div class='t'>{}</div><div class='m'>{} &bull; {} &bull; {}</div></div><a class='btn' href='/stream/{}' download onclick='event.stopPropagation()'>Tai</a></div>",
            safe_name.to_lowercase(),
            safe_folder.to_lowercase(),
            i,
            safe_name.replace('\'', "\\'"),
            safe_name,
            safe_folder,
            safe_ext,
            sz,
            i
        ));
    }

    let html = format!(
        r#"<!doctype html><html lang="vi"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Video Player Pro LAN</title>
<style>
body{{margin:0;background:#070b14;color:#f8fafc;font-family:system-ui,-apple-system,sans-serif;padding:16px}}
.wrap{{max-width:920px;margin:0 auto}}
.top{{display:flex;gap:10px;align-items:center;justify-content:space-between;flex-wrap:wrap;margin-bottom:14px}}
input{{width:100%;max-width:340px;padding:10px 14px;border-radius:12px;border:1px solid #1e293b;background:#0f172a;color:#fff;outline:none}}
.card{{display:flex;align-items:center;justify-content:space-between;gap:12px;padding:12px 14px;margin-bottom:8px;border-radius:14px;background:#111827;border:1px solid #1f2937;cursor:pointer}}
.card:hover{{border-color:#0ea5e9}}
.t{{font-weight:600;font-size:14px;word-break:break-word}}.m{{font-size:12px;color:#94a3b8;margin-top:3px}}
.btn{{padding:6px 12px;border-radius:99px;background:#0ea5e9;color:#fff;text-decoration:none;font-size:12px;font-weight:600;flex-shrink:0}}
#playerBox{{display:none;position:sticky;top:10px;z-index:20;background:#0b1220;padding:12px;border-radius:16px;border:1px solid #334155;margin-bottom:14px}}
video{{width:100%;max-height:60vh;border-radius:10px;background:#000}}
</style></head><body><div class="wrap">
<div class="top"><div><h2 style="margin:0">Video Player Pro LAN</h2><div style="font-size:12px;color:#94a3b8">{} video &bull; <a href="/playlist.m3u" style="color:#38bdf8">Tai / Copy Playlist M3U cho Android</a></div></div>
<input id="q" placeholder="Tim video hoac thu muc..." oninput="flt(this.value)"></div>
<div id="playerBox"><div style="display:flex;justify-content:space-between;margin-bottom:8px"><strong id="pTitle"></strong><button class="btn" style="border:none;cursor:pointer" onclick="closeP()">Dong</button></div><video id="vid" controls autoplay playsinline></video></div>
<div id="list">{}</div></div>
<script>
function playIdx(i,n){{const b=document.getElementById('playerBox'),v=document.getElementById('vid');document.getElementById('pTitle').textContent=n;v.src='/stream/'+i;b.style.display='block';v.play().catch(()=>{{}});window.scrollTo({{top:0,behavior:'smooth'}});}}
function closeP(){{const v=document.getElementById('vid');v.pause();v.removeAttribute('src');v.load();document.getElementById('playerBox').style.display='none';}}
function flt(val){{const k=val.toLowerCase();document.querySelectorAll('.card').forEach(c=>{{c.style.display=c.dataset.q.includes(k)?'flex':'none';}});}}
</script></body></html>"#,
        list.len(),
        rows
    );
    Html(html)
}

async fn handle_stream_video(
    AxumState(mgr): AxumState<LanServerManager>,
    AxumPath(idx): AxumPath<usize>,
    headers: HeaderMap,
) -> Response {
    let video = {
        mgr.videos
            .lock()
            .ok()
            .and_then(|list| list.get(idx).cloned())
    };
    let Some(v) = video else {
        return StatusCode::NOT_FOUND.into_response();
    };

    let Ok(mut file) = tokio::fs::File::open(&v.path).await else {
        return StatusCode::NOT_FOUND.into_response();
    };
    let Ok(meta) = file.metadata().await else {
        return StatusCode::INTERNAL_SERVER_ERROR.into_response();
    };
    let file_size = meta.len();
    let mime = content_type_for_ext(&v.extension);

    if let Some(range_str) = headers.get("range").and_then(|h| h.to_str().ok()) {
        if let Some((start, end)) = parse_byte_range(range_str, file_size) {
            if file.seek(std::io::SeekFrom::Start(start)).await.is_err() {
                return StatusCode::INTERNAL_SERVER_ERROR.into_response();
            }
            let len = end - start + 1;
            let stream = ReaderStream::new(file.take(len));
            return Response::builder()
                .status(StatusCode::PARTIAL_CONTENT)
                .header("Content-Type", mime)
                .header("Accept-Ranges", "bytes")
                .header("Content-Length", len.to_string())
                .header("Content-Range", format!("bytes {start}-{end}/{file_size}"))
                .body(Body::from_stream(stream))
                .unwrap_or_else(|_| StatusCode::INTERNAL_SERVER_ERROR.into_response());
        } else {
            return Response::builder()
                .status(StatusCode::RANGE_NOT_SATISFIABLE)
                .header("Content-Range", format!("bytes */{file_size}"))
                .body(Body::empty())
                .unwrap_or_else(|_| StatusCode::RANGE_NOT_SATISFIABLE.into_response());
        }
    }

    let stream = ReaderStream::new(file);
    Response::builder()
        .status(StatusCode::OK)
        .header("Content-Type", mime)
        .header("Accept-Ranges", "bytes")
        .header("Content-Length", file_size.to_string())
        .body(Body::from_stream(stream))
        .unwrap_or_else(|_| StatusCode::INTERNAL_SERVER_ERROR.into_response())
}