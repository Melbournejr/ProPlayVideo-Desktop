use crate::library::scanner::{load_persisted_state, save_persisted_state, CloudAccount};
use crate::vault::manager::VaultManager;
use axum::body::Body;
use axum::extract::{Path as AxumPath, Query, State as AxumState};
use axum::http::{HeaderMap, StatusCode};
use axum::response::{Html, IntoResponse, Response};
use axum::routing::get;
use axum::Router;
use serde::{Deserialize, Serialize};
use std::collections::{HashMap, VecDeque};
use std::net::{IpAddr, Ipv4Addr};
use std::sync::atomic::{AtomicU16, AtomicU64, Ordering};
use std::sync::{Arc, Mutex};
use std::time::{Duration, SystemTime, UNIX_EPOCH};
use tokio::sync::Semaphore;

#[derive(Debug, Clone)]
pub struct PendingOAuthSession {
    pub state: String,
    pub code_verifier: String,
    pub client_id: String,
    pub client_secret: String,
    pub account_name: String,
    pub redirect_uri: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct OAuthPollResult {
    pub status: String,
    pub message: String,
    pub account: Option<CloudAccount>,
}

#[derive(Debug, Clone)]
pub struct ProxiedYtStream {
    pub url: String,
    pub headers: Vec<(String, String)>,
}

#[derive(Default)]
struct YtStreamRegistry {
    map: HashMap<String, ProxiedYtStream>,
    order: VecDeque<String>,
}

#[derive(Clone)]
pub struct CloudManager {
    pub port: Arc<AtomicU16>,
    pub accounts: Arc<Mutex<Vec<CloudAccount>>>,
    pub pending_oauth: Arc<Mutex<Option<PendingOAuthSession>>>,
    pub oauth_poll: Arc<Mutex<OAuthPollResult>>,
    pub thumb_sem: Arc<Semaphore>,
    yt_streams: Arc<Mutex<YtStreamRegistry>>,
    yt_seq: Arc<AtomicU64>,
    last_yt_error: Arc<Mutex<Option<String>>>,
    pub ipv4_client: reqwest::Client,
}

#[derive(Clone)]
pub struct ProxyState {
    pub cloud: CloudManager,
    pub vault: VaultManager,
}

impl Default for CloudManager {
    fn default() -> Self {
        let ipv4_client = reqwest::Client::builder()
            .local_address(IpAddr::V4(Ipv4Addr::UNSPECIFIED))
            .connect_timeout(Duration::from_secs(15))
            .build()
            .unwrap_or_else(|_| reqwest::Client::new());

        Self {
            port: Arc::new(AtomicU16::new(0)),
            accounts: Arc::new(Mutex::new(Vec::new())),
            pending_oauth: Arc::new(Mutex::new(None)),
            oauth_poll: Arc::new(Mutex::new(OAuthPollResult {
                status: "idle".to_string(),
                message: String::new(),
                account: None,
            })),
            thumb_sem: Arc::new(Semaphore::new(4)),
            yt_streams: Arc::new(Mutex::new(YtStreamRegistry::default())),
            yt_seq: Arc::new(AtomicU64::new(1)),
            last_yt_error: Arc::new(Mutex::new(None)),
            ipv4_client,
        }
    }
}

pub fn now_ms() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .unwrap_or_default()
        .as_millis() as u64
}

pub fn percent_encode(input: &str) -> String {
    let mut out = String::with_capacity(input.len() * 2);
    for b in input.as_bytes() {
        let ch = *b as char;
        if ch.is_ascii_alphanumeric() || matches!(ch, '-' | '_' | '.' | '~') {
            out.push(ch);
        } else {
            out.push_str(&format!("%{:02X}", b));
        }
    }
    out
}

pub fn percent_decode(input: &str) -> String {
    let bytes = input.as_bytes();
    let mut out: Vec<u8> = Vec::with_capacity(bytes.len());
    let mut i = 0;
    while i < bytes.len() {
        if bytes[i] == b'%' && i + 2 < bytes.len() {
            if let Ok(hex_str) = std::str::from_utf8(&bytes[i + 1..i + 3]) {
                if let Ok(val) = u8::from_str_radix(hex_str, 16) {
                    out.push(val);
                    i += 3;
                    continue;
                }
            }
        }
        out.push(bytes[i]);
        i += 1;
    }
    String::from_utf8_lossy(&out).into_owned()
}

impl CloudManager {
    pub fn get_port(&self) -> u16 {
        self.port.load(Ordering::Relaxed)
    }

    pub fn clear_last_yt_error(&self) {
        if let Ok(mut g) = self.last_yt_error.lock() {
            *g = None;
        }
    }

    pub fn set_last_yt_error(&self, msg: String) {
        if let Ok(mut g) = self.last_yt_error.lock() {
            *g = Some(msg);
        }
    }

    pub fn get_last_yt_error(&self) -> Option<String> {
        self.last_yt_error.lock().ok().and_then(|g| g.clone())
    }

    pub fn register_yt_stream(&self, url: String, headers: Vec<(String, String)>, ext: &str) -> String {
        let port = self.get_port();
        if port == 0 {
            return url;
        }
        let clean_ext = ext.trim().trim_start_matches('.');
        let suffix = if clean_ext.is_empty() { "mp4" } else { clean_ext };
        let seq = self.yt_seq.fetch_add(1, Ordering::Relaxed);
        let id = format!("yt_{seq}.{suffix}");
        if let Ok(mut reg) = self.yt_streams.lock() {
            reg.map.insert(id.clone(), ProxiedYtStream { url, headers });
            reg.order.push_back(id.clone());
            while reg.order.len() > 1_500 {
                if let Some(old_id) = reg.order.pop_front() {
                    reg.map.remove(&old_id);
                }
            }
        }
        format!("http://127.0.0.1:{port}/yt/proxy/{id}")
    }

    pub fn get_yt_stream(&self, id: &str) -> Option<ProxiedYtStream> {
        self.yt_streams
            .lock()
            .ok()
            .and_then(|reg| reg.map.get(id).cloned())
    }

    pub fn sync_accounts(&self, list: Vec<CloudAccount>) {
        if let Ok(mut guard) = self.accounts.lock() {
            *guard = list;
        }
    }

    pub fn get_account(&self, id: &str) -> Option<CloudAccount> {
        self.accounts
            .lock()
            .ok()
            .and_then(|g| g.iter().find(|a| a.id == id).cloned())
    }

    pub fn update_account_tokens(&self, account_id: &str, access_token: String, expiry_ms: u64) {
        if let Ok(mut guard) = self.accounts.lock() {
            if let Some(acc) = guard.iter_mut().find(|a| a.id == account_id) {
                acc.access_token = access_token.clone();
                acc.token_expiry_ms = expiry_ms;
            }
        }
        let mut persisted = load_persisted_state();
        if let Some(acc) = persisted.cloud_accounts.iter_mut().find(|a| a.id == account_id) {
            acc.access_token = access_token;
            acc.token_expiry_ms = expiry_ms;
            let _ = save_persisted_state(&persisted);
        }
    }

    pub fn poll_oauth(&self) -> OAuthPollResult {
        let mut guard = self.oauth_poll.lock().unwrap();
        let res = guard.clone();
        if res.status == "success" || res.status == "error" {
            *guard = OAuthPollResult {
                status: "idle".to_string(),
                message: String::new(),
                account: None,
            };
        }
        res
    }

    pub async fn start_proxy_server(&self, vault: VaultManager) {
        let listener = match tokio::net::TcpListener::bind("127.0.0.1:18765").await {
            Ok(l) => l,
            Err(_) => match tokio::net::TcpListener::bind("127.0.0.1:0").await {
                Ok(l) => l,
                Err(_) => return,
            },
        };
        if let Ok(addr) = listener.local_addr() {
            self.port.store(addr.port(), Ordering::Relaxed);
        }

        let state = ProxyState {
            cloud: self.clone(),
            vault,
        };

        let app = Router::new()
            .route("/oauth2/callback", get(handle_oauth_callback))
            .route("/cloud/gdrive-public/:file_id", get(handle_gdrive_public))
            .route("/cloud/gdrive/:account_id/:file_id", get(handle_gdrive_private))
            .route("/cloud/webdav/:account_id", get(handle_webdav_stream))
            .route("/yt/proxy/:stream_id", get(handle_yt_proxy))
            .route("/yt/embed/:video_id", get(handle_yt_embed_page))
            .route("/thumb", get(handle_thumbnail))
            .route(
                "/vault/stream/:token/:item_id",
                get(crate::vault::stream::handle_vault_stream),
            )
            .with_state(state);

        let _ = axum::serve(listener, app).await;
    }
}

#[derive(Deserialize)]
struct TokenExchangeResponse {
    access_token: String,
    #[serde(default)]
    refresh_token: Option<String>,
    #[serde(default)]
    expires_in: Option<u64>,
}

pub async fn refresh_gdrive_token(mgr: &CloudManager, acc: &CloudAccount) -> Result<String, String> {
    if acc.refresh_token.is_empty() || acc.client_id.is_empty() {
        return Err("Thi\u{1EBF}u refresh_token ho\u{1EB7}c client_id \u{0111}\u{1EC3} l\u{00E0}m m\u{1EDB}i phi\u{00EA}n Google Drive".to_string());
    }
    let client = reqwest::Client::builder()
        .timeout(Duration::from_secs(20))
        .build()
        .map_err(|e| e.to_string())?;

    let mut form: Vec<(&str, &str)> = vec![
        ("client_id", &acc.client_id),
        ("refresh_token", &acc.refresh_token),
        ("grant_type", "refresh_token"),
    ];
    if !acc.client_secret.trim().is_empty() {
        form.push(("client_secret", acc.client_secret.trim()));
    }

    let resp = client
        .post("https://oauth2.googleapis.com/token")
        .form(&form)
        .send()
        .await
        .map_err(|e| e.to_string())?;

    if !resp.status().is_success() {
        let txt = resp.text().await.unwrap_or_default();
        return Err(format!("L\u{1ED7}i l\u{00E0}m m\u{1EDB}i token Google Drive: {txt}"));
    }

    let tok: TokenExchangeResponse = resp.json().await.map_err(|e| e.to_string())?;
    let expiry_ms = now_ms() + tok.expires_in.unwrap_or(3500) * 1000;
    mgr.update_account_tokens(&acc.id, tok.access_token.clone(), expiry_ms);
    Ok(tok.access_token)
}

#[derive(Deserialize)]
struct OAuthCallbackQuery {
    code: Option<String>,
    state: Option<String>,
    error: Option<String>,
}

async fn handle_oauth_callback(
    AxumState(state): AxumState<ProxyState>,
    Query(q): Query<OAuthCallbackQuery>,
) -> Html<String> {
    let mgr = state.cloud;
    if let Some(err) = q.error {
        if let Ok(mut p) = mgr.oauth_poll.lock() {
            *p = OAuthPollResult {
                status: "error".to_string(),
                message: format!("Google OAuth2 t\u{1EEB} ch\u{1ED1}i: {err}"),
                account: None,
            };
        }
        return Html("<html><body style='background:#0b101b;color:#f8fafc;font-family:sans-serif;padding:40px;text-align:center'><h2>Dang nhap bi huy</h2><p>Ban co the dong tab nay va quay lai Video Player Pro.</p></body></html>".to_string());
    }

    let pending = { mgr.pending_oauth.lock().unwrap().take() };
    let Some(sess) = pending else {
        return Html("<html><body style='background:#0b101b;color:#f8fafc;font-family:sans-serif;padding:40px;text-align:center'><h2>Phien OAuth2 da het han</h2></body></html>".to_string());
    };

    if q.state.as_deref() != Some(sess.state.as_str()) {
        if let Ok(mut p) = mgr.oauth_poll.lock() {
            *p = OAuthPollResult {
                status: "error".to_string(),
                message: "Sai m\u{00E3} state OAuth2".to_string(),
                account: None,
            };
        }
        return Html("<html><body style='background:#0b101b;color:#f87171;font-family:sans-serif;padding:40px;text-align:center'><h2>Loi xac thuc state OAuth2</h2></body></html>".to_string());
    }

    let Some(code) = q.code else {
        return Html("<html><body style='background:#0b101b;color:#f87171;font-family:sans-serif;padding:40px;text-align:center'><h2>Khong nhan duoc ma code</h2></body></html>".to_string());
    };

    let client = match reqwest::Client::builder().timeout(Duration::from_secs(20)).build() {
        Ok(c) => c,
        Err(e) => {
            if let Ok(mut p) = mgr.oauth_poll.lock() {
                *p = OAuthPollResult {
                    status: "error".to_string(),
                    message: e.to_string(),
                    account: None,
                };
            }
            return Html("<html><body>Error</body></html>".to_string());
        }
    };

    let mut form: Vec<(&str, &str)> = vec![
        ("code", &code),
        ("client_id", &sess.client_id),
        ("redirect_uri", &sess.redirect_uri),
        ("grant_type", "authorization_code"),
        ("code_verifier", &sess.code_verifier),
    ];
    if !sess.client_secret.trim().is_empty() {
        form.push(("client_secret", sess.client_secret.trim()));
    }

    let resp = client
        .post("https://oauth2.googleapis.com/token")
        .form(&form)
        .send()
        .await;

    match resp {
        Ok(r) if r.status().is_success() => match r.json::<TokenExchangeResponse>().await {
            Ok(tok) => {
                let expiry_ms = now_ms() + tok.expires_in.unwrap_or(3500) * 1000;
                let acc = CloudAccount {
                    id: format!("gdrive_{}", now_ms()),
                    provider: "gdrive".to_string(),
                    name: if sess.account_name.trim().is_empty() {
                        "Google Drive".to_string()
                    } else {
                        sess.account_name
                    },
                    url: String::new(),
                    username: String::new(),
                    password: String::new(),
                    client_id: sess.client_id,
                    client_secret: sess.client_secret,
                    access_token: tok.access_token,
                    refresh_token: tok.refresh_token.unwrap_or_default(),
                    token_expiry_ms: expiry_ms,
                };
                if let Ok(mut list) = mgr.accounts.lock() {
                    list.push(acc.clone());
                }
                if let Ok(mut p) = mgr.oauth_poll.lock() {
                    *p = OAuthPollResult {
                        status: "success".to_string(),
                        message: "\u{0110}\u{0103}ng nh\u{1EAD}p Google Drive th\u{00E0}nh c\u{00F4}ng!".to_string(),
                        account: Some(acc),
                    };
                }
                Html("<html><body style='background:#0b101b;color:#34d399;font-family:Segoe UI,sans-serif;padding:48px;text-align:center'><h2>Ket noi Google Drive thanh cong!</h2><p style='color:#cbd5e1'>Ban co the dong tab trinh duyet nay va quay lai ung dung Video Player Pro.</p></body></html>".to_string())
            }
            Err(e) => {
                if let Ok(mut p) = mgr.oauth_poll.lock() {
                    *p = OAuthPollResult {
                        status: "error".to_string(),
                        message: format!("L\u{1ED7}i \u{0111}\u{1ECD}c token: {e}"),
                        account: None,
                    };
                }
                Html(format!("<html><body>Loi doc token: {e}</body></html>"))
            }
        },
        Ok(r) => {
            let txt = r.text().await.unwrap_or_default();
            if let Ok(mut p) = mgr.oauth_poll.lock() {
                *p = OAuthPollResult {
                    status: "error".to_string(),
                    message: format!("\u{0110}\u{1ED5}i token th\u{1EA5}t b\u{1EA1}i: {txt}"),
                    account: None,
                };
            }
            Html("<html><body style='background:#0b101b;color:#f87171;font-family:sans-serif;padding:40px;text-align:center'><h2>Doi token OAuth2 that bai</h2><p>Kiem tra lai Client ID / Client Secret trong Google Cloud Console.</p></body></html>".to_string())
        }
        Err(e) => {
            if let Ok(mut p) = mgr.oauth_poll.lock() {
                *p = OAuthPollResult {
                    status: "error".to_string(),
                    message: e.to_string(),
                    account: None,
                };
            }
            Html(format!("<html><body>Loi mang: {e}</body></html>"))
        }
    }
}

fn proxy_reqwest_response(resp: reqwest::Response) -> Response {
    let status = StatusCode::from_u16(resp.status().as_u16()).unwrap_or(StatusCode::OK);
    let mut builder = Response::builder().status(status);
    for name in [
        "content-type",
        "content-length",
        "content-range",
        "accept-ranges",
        "content-disposition",
    ] {
        if let Some(val) = resp.headers().get(name).and_then(|v| v.to_str().ok()) {
            builder = builder.header(name, val);
        }
    }
    if resp.headers().get("accept-ranges").is_none() {
        builder = builder.header("accept-ranges", "bytes");
    }
    let body = Body::from_stream(resp.bytes_stream());
    builder
        .body(body)
        .unwrap_or_else(|_| StatusCode::INTERNAL_SERVER_ERROR.into_response())
}

fn rewrite_uri_attr(cm: &CloudManager, line: &str, headers: &[(String, String)]) -> String {
    let Some(start_key) = line.find("URI=\"") else {
        return line.to_string();
    };
    let url_start = start_key + 5;
    let rest = &line[url_start..];
    let Some(rel_end) = rest.find('"') else {
        return line.to_string();
    };
    let orig_url = &rest[..rel_end];
    if !orig_url.starts_with("http://") && !orig_url.starts_with("https://") {
        return line.to_string();
    }
    let ext = if orig_url.contains(".m3u8") || orig_url.contains("manifest/hls") { "m3u8" } else { "mp4" }; let proxied = cm.register_yt_stream(orig_url.to_string(), headers.to_vec(), ext);
    format!("{}{}{}", &line[..url_start], proxied, &rest[rel_end..])
}

fn rewrite_m3u8_playlist(cm: &CloudManager, text: &str, headers: &[(String, String)]) -> String {
    let mut out = String::with_capacity(text.len() + 2048);
    for raw_line in text.lines() {
        let trimmed = raw_line.trim();
        if trimmed.is_empty() {
            out.push('\n');
            continue;
        }
        if trimmed.starts_with('#') {
            if trimmed.contains("URI=\"http") {
                out.push_str(&rewrite_uri_attr(cm, trimmed, headers));
            } else {
                out.push_str(trimmed);
            }
            out.push('\n');
        } else if trimmed.starts_with("http://") || trimmed.starts_with("https://") {
            let ext = if trimmed.contains(".m3u8") || trimmed.contains("manifest/hls") { "m3u8" } else if trimmed.contains("mp4") { "m4s" } else { "ts" }; let proxied = cm.register_yt_stream(trimmed.to_string(), headers.to_vec(), ext);
            out.push_str(&proxied);
            out.push('\n');
        } else {
            out.push_str(trimmed);
            out.push('\n');
        }
    }
    out
}

#[derive(Deserialize)]
struct YtEmbedQuery {
    #[serde(default)]
    start: u64,
}

async fn handle_yt_embed_page(
    AxumPath(video_id): AxumPath<String>,
    Query(q): Query<YtEmbedQuery>,
) -> Html<String> {
    let safe_id: String = video_id
        .chars()
        .filter(|c| c.is_ascii_alphanumeric() || *c == '-' || *c == '_')
        .take(16)
        .collect();
    if safe_id.len() != 11 {
        return Html("<html><body style='background:#000;color:#fff;font-family:sans-serif;display:flex;align-items:center;justify-content:center;height:100vh;margin:0'>Invalid YouTube Video ID</body></html>".to_string());
    }
    let start_q = if q.start > 2 {
        format!("&start={}", q.start)
    } else {
        String::new()
    };
    let iframe_src = format!(
        "https://www.youtube.com/embed/{safe_id}?autoplay=1&rel=0&modestbranding=1&iv_load_policy=3&playsinline=1{start_q}"
    );
    let html = format!(
        r#"<!doctype html>
<html>
<head>
<meta charset="utf-8">
<style>html,body,iframe{{margin:0;padding:0;width:100%;height:100%;background:#000;border:0;overflow:hidden;}}</style>
</head>
<body>
<iframe id="ytf" src="{iframe_src}" referrerpolicy="strict-origin-when-cross-origin" allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture; fullscreen" allowfullscreen></iframe>
<script>
(function(){{
  let curSec = {start_init};
  window.addEventListener('message', function(ev) {{
    const d = ev.data;
    if (!d || typeof d !== 'object') return;
    if (d.type === 'vpp-embed-time' && typeof d.sec === 'number' && d.sec > 0) {{
      curSec = Math.floor(d.sec);
      try {{ history.replaceState(null, '', '#t=' + curSec); }} catch(_) {{}}
    }} else if (d.type === 'vpp-embed-fallback') {{
      const vid = encodeURIComponent(d.videoId || '{safe_id}');
      const tParam = curSec > 2 ? ('&t=' + curSec + 's') : '';
      window.location.replace('https://www.youtube.com/watch?v=' + vid + tParam);
    }} else if (d.type === 'vpp-download') {{
      const vid = encodeURIComponent(d.videoId || '');
      const ttl = encodeURIComponent(d.title || '');
      window.location.assign('https://vpv.download/request?vid=' + vid + '&title=' + ttl);
    }}
  }});
}})();
</script>
</body>
</html>"#,
        iframe_src = iframe_src,
        start_init = q.start,
        safe_id = safe_id
    );
    Html(html)
}

async fn handle_yt_proxy(
    AxumState(state): AxumState<ProxyState>,
    AxumPath(stream_id): AxumPath<String>,
    headers: HeaderMap,
) -> Response {
    let Some(entry) = state.cloud.get_yt_stream(&stream_id) else {
        state
            .cloud
            .set_last_yt_error(format!("Local proxy: kh\u{00F4}ng t\u{00EC}m th\u{1EA5}y lu\u{1ED3}ng {stream_id}"));
        return StatusCode::NOT_FOUND.into_response();
    };

    let mut req = state.cloud.ipv4_client.get(&entry.url);
    for (k, v) in &entry.headers {
        if k.eq_ignore_ascii_case("range")
            || k.eq_ignore_ascii_case("host")
            || k.eq_ignore_ascii_case("content-length")
            || k.eq_ignore_ascii_case("accept-encoding")
        {
            continue;
        }
        req = req.header(k.as_str(), v.as_str());
    }
    if let Some(r) = headers.get("range").and_then(|v| v.to_str().ok()) {
        req = req.header("Range", r);
    }

    match req.send().await {
        Ok(resp) => {
            if !resp.status().is_success() && resp.status().as_u16() != 206 {
                state
                    .cloud
                    .set_last_yt_error(format!("YouTube stream t\u{1EEB} ch\u{1ED1}i: HTTP {}", resp.status().as_u16()));
                return proxy_reqwest_response(resp);
            }

            let is_m3u8 = entry.url.contains(".m3u8")
                || entry.url.contains("manifest/hls")
                || resp
                    .headers()
                    .get("content-type")
                    .and_then(|v| v.to_str().ok())
                    .map(|ct| ct.to_lowercase().contains("mpegurl"))
                    .unwrap_or(false);

            if is_m3u8 {
                let text = resp.text().await.unwrap_or_default();
                let rewritten = rewrite_m3u8_playlist(&state.cloud, &text, &entry.headers);
                return Response::builder()
                    .status(StatusCode::OK)
                    .header("Content-Type", "application/vnd.apple.mpegurl")
                    .header("Cache-Control", "no-store")
                    .body(Body::from(rewritten))
                    .unwrap_or_else(|_| StatusCode::INTERNAL_SERVER_ERROR.into_response());
            }

            proxy_reqwest_response(resp)
        }
        Err(e) => {
            state
                .cloud
                .set_last_yt_error(format!("L\u{1ED7}i k\u{1EBF}t n\u{1ED1}i proxy YouTube: {e}"));
            StatusCode::BAD_GATEWAY.into_response()
        }
    }
}

fn extract_html_input_value(html: &str, name: &str) -> Option<String> {
    let needle = format!("name=\"{name}\"");
    let pos = html.find(&needle)?;
    let slice = &html[pos..html.len().min(pos + 240)];
    let v_pos = slice.find("value=\"")?;
    let rest = &slice[v_pos + 7..];
    let end = rest.find('"')?;
    Some(rest[..end].to_string())
}

async fn handle_gdrive_public(
    AxumPath(file_id): AxumPath<String>,
    headers: HeaderMap,
) -> Response {
    let client = match reqwest::Client::builder()
        .cookie_store(true)
        .user_agent("Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36")
        .connect_timeout(Duration::from_secs(20))
        .build()
    {
        Ok(c) => c,
        Err(_) => return StatusCode::INTERNAL_SERVER_ERROR.into_response(),
    };

    let range_val = headers
        .get("range")
        .and_then(|v| v.to_str().ok())
        .map(|s| s.to_string());

    let url1 = format!(
        "https://drive.usercontent.google.com/download?id={file_id}&export=download&confirm=t"
    );
    let mut req1 = client.get(&url1);
    if let Some(ref r) = range_val {
        req1 = req1.header("Range", r);
    }

    let Ok(resp1) = req1.send().await else {
        return StatusCode::BAD_GATEWAY.into_response();
    };

    let is_html = resp1
        .headers()
        .get("content-type")
        .and_then(|v| v.to_str().ok())
        .map(|ct| ct.to_lowercase().contains("text/html"))
        .unwrap_or(false);

    if !is_html {
        return proxy_reqwest_response(resp1);
    }

    let html = resp1.text().await.unwrap_or_default();
    let confirm = extract_html_input_value(&html, "confirm").unwrap_or_else(|| "t".to_string());
    let uuid = extract_html_input_value(&html, "uuid");
    let mut url2 = format!(
        "https://drive.usercontent.google.com/download?id={file_id}&export=download&confirm={confirm}"
    );
    if let Some(u) = uuid {
        url2.push_str(&format!("&uuid={u}"));
    }

    let mut req2 = client.get(&url2);
    if let Some(ref r) = range_val {
        req2 = req2.header("Range", r);
    }
    match req2.send().await {
        Ok(resp2) => proxy_reqwest_response(resp2),
        Err(_) => StatusCode::BAD_GATEWAY.into_response(),
    }
}

async fn handle_gdrive_private(
    AxumState(state): AxumState<ProxyState>,
    AxumPath((account_id, file_id)): AxumPath<(String, String)>,
    headers: HeaderMap,
) -> Response {
    let mgr = state.cloud;
    let Some(acc) = mgr.get_account(&account_id) else {
        return StatusCode::NOT_FOUND.into_response();
    };
    let client = match reqwest::Client::builder()
        .connect_timeout(Duration::from_secs(20))
        .build()
    {
        Ok(c) => c,
        Err(_) => return StatusCode::INTERNAL_SERVER_ERROR.into_response(),
    };

    let mut token = acc.access_token.clone();
    if (token.is_empty() || (acc.token_expiry_ms > 0 && now_ms() + 60_000 >= acc.token_expiry_ms))
        && !acc.refresh_token.is_empty()
    {
        if let Ok(fresh) = refresh_gdrive_token(&mgr, &acc).await {
            token = fresh;
        }
    }

    let range_val = headers
        .get("range")
        .and_then(|v| v.to_str().ok())
        .map(|s| s.to_string());
    let media_url = format!("https://www.googleapis.com/drive/v3/files/{file_id}?alt=media");

    let mut req = client.get(&media_url).bearer_auth(&token);
    if let Some(ref r) = range_val {
        req = req.header("Range", r);
    }

    let Ok(resp) = req.send().await else {
        return StatusCode::BAD_GATEWAY.into_response();
    };

    if resp.status().as_u16() == 401 && !acc.refresh_token.is_empty() {
        if let Ok(fresh) = refresh_gdrive_token(&mgr, &acc).await {
            let mut retry = client.get(&media_url).bearer_auth(&fresh);
            if let Some(ref r) = range_val {
                retry = retry.header("Range", r);
            }
            if let Ok(resp2) = retry.send().await {
                return proxy_reqwest_response(resp2);
            }
        }
    }

    proxy_reqwest_response(resp)
}

#[derive(Deserialize)]
struct WebDavStreamQuery {
    url: String,
}

async fn handle_webdav_stream(
    AxumState(state): AxumState<ProxyState>,
    AxumPath(account_id): AxumPath<String>,
    Query(q): Query<WebDavStreamQuery>,
    headers: HeaderMap,
) -> Response {
    let Some(acc) = state.cloud.get_account(&account_id) else {
        return StatusCode::NOT_FOUND.into_response();
    };
    let client = match reqwest::Client::builder()
        .connect_timeout(Duration::from_secs(20))
        .build()
    {
        Ok(c) => c,
        Err(_) => return StatusCode::INTERNAL_SERVER_ERROR.into_response(),
    };

    let mut req = client.get(&q.url);
    if !acc.username.is_empty() {
        req = req.basic_auth(&acc.username, Some(&acc.password));
    }
    if let Some(r) = headers.get("range").and_then(|v| v.to_str().ok()) {
        req = req.header("Range", r);
    }
    match req.send().await {
        Ok(resp) => proxy_reqwest_response(resp),
        Err(_) => StatusCode::BAD_GATEWAY.into_response(),
    }
}

#[derive(Deserialize)]
struct ThumbQuery {
    path: String,
    #[serde(default)]
    m: u64,
}

async fn handle_thumbnail(
    AxumState(state): AxumState<ProxyState>,
    Query(q): Query<ThumbQuery>,
) -> Response {
    if q.path.is_empty() {
        return StatusCode::BAD_REQUEST.into_response();
    }
    let Ok(_permit) = state.cloud.thumb_sem.acquire().await else {
        return StatusCode::SERVICE_UNAVAILABLE.into_response();
    };
    let path = q.path;
    let mod_ms = q.m;
    let bytes = tauri::async_runtime::spawn_blocking(move || {
        crate::library::thumbnail::get_or_create_thumbnail_bytes(&path, mod_ms)
    })
    .await
    .ok()
    .flatten();

    match bytes {
        Some(data) => Response::builder()
            .status(StatusCode::OK)
            .header("Content-Type", "image/jpeg")
            .header("Cache-Control", "public, max-age=31536000, immutable")
            .body(Body::from(data))
            .unwrap_or_else(|_| StatusCode::INTERNAL_SERVER_ERROR.into_response()),
        None => StatusCode::NOT_FOUND.into_response(),
    }
}