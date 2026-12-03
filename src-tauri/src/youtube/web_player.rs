use crate::youtube::yt_dlp::extract_yt_video_id;
use std::sync::{Mutex, OnceLock};
use tauri::webview::WebviewBuilder;
use tauri::{AppHandle, Emitter, LogicalPosition, LogicalSize, Manager, Url, WebviewUrl, WebviewWindowBuilder, Window};

#[derive(Debug, Clone, Copy)]
struct EmbedLayout {
    left: f64,
    top: f64,
    right: f64,
    bottom: f64,
    expanded: bool,
}

static EMBED_LAYOUT: OnceLock<Mutex<EmbedLayout>> = OnceLock::new();

fn layout_store() -> &'static Mutex<EmbedLayout> {
    EMBED_LAYOUT.get_or_init(|| {
        Mutex::new(EmbedLayout {
            left: 12.0,
            top: 86.0,
            right: 12.0,
            bottom: 72.0,
            expanded: false,
        })
    })
}

#[derive(Debug, Clone, serde::Serialize, serde::Deserialize)]
pub struct PendingDownload {
    pub url: String,
    pub title: String,
}

static PENDING_DOWNLOAD: OnceLock<Mutex<Option<PendingDownload>>> = OnceLock::new();

fn pending_download_store() -> &'static Mutex<Option<PendingDownload>> {
    PENDING_DOWNLOAD.get_or_init(|| Mutex::new(None))
}

pub fn take_pending_download(window: &tauri::Window) -> Option<PendingDownload> {
    if window.label() != "yt_download" {
        return None;
    }
    pending_download_store().lock().ok()?.take()
}

fn compute_bounds(main_win: &Window, layout: EmbedLayout) -> Option<(f64, f64, f64, f64)> {
    let phys = main_win.inner_size().ok()?;
    let scale = main_win.scale_factor().unwrap_or(1.0);
    let logical = phys.to_logical::<f64>(scale);
    if logical.width < 120.0 || logical.height < 120.0 {
        return None;
    }
    let maximized = main_win.is_maximized().unwrap_or(false);
    let min_edge = if maximized { 0.0 } else { 10.0 };
    let left = if maximized && layout.expanded {
        0.0
    } else {
        layout.left.max(min_edge)
    };
    let right = if maximized && layout.expanded {
        0.0
    } else {
        layout.right.max(min_edge)
    };
    let bottom = if maximized && layout.expanded {
        0.0
    } else {
        layout.bottom.max(min_edge)
    };
    let top = layout.top.max(40.0);
    let w = (logical.width - left - right).max(160.0);
    let h = (logical.height - top - bottom).max(120.0);
    Some((left, top, w, h))
}

pub fn sync_web_player_to_window(main_win: &Window) {
    let app = main_win.app_handle();
    let Some(wv) = app.get_webview("yt_embed") else {
        return;
    };
    let layout = *layout_store().lock().unwrap();
    if let Some((x, y, w, h)) = compute_bounds(main_win, layout) {
        let _ = wv.set_position(LogicalPosition::new(x, y));
        let _ = wv.set_size(LogicalSize::new(w, h));
    }
}

fn extract_start_sec(url: &str) -> u64 {
    for marker in ["&t=", "?t=", "#t=", "&start=", "?start="] {
        if let Some(pos) = url.find(marker) {
            let rest = &url[pos + marker.len()..];
            let digits: String = rest.chars().take_while(|c| c.is_ascii_digit()).collect();
            if let Ok(v) = digits.parse::<u64>() {
                return v;
            }
        }
    }
    0
}

const YT_ENHANCER_INIT_JS: &str = r###"
(function() {
  if (window.__VPP_YT_INIT__) return;
  window.__VPP_YT_INIT__ = true;

  const isYouTubeHost = /(^|\.)youtube(?:-nocookie)?\.com$/i.test(window.location.hostname || '');
  if (!isYouTubeHost) return;

  const isEmbedPage = window.location.pathname.startsWith('/embed/');

  const injectStyle = () => {
    if (document.getElementById('vpp-yt-adblock-css')) return;
    const style = document.createElement('style');
    style.id = 'vpp-yt-adblock-css';
    style.textContent = `
      #player-ads, #masthead-ad, ytd-ad-slot-renderer,
      ytd-in-feed-ad-layout-renderer, ytd-promoted-sparkles-web-renderer,
      ytd-promoted-video-renderer, ytd-compact-promoted-video-renderer,
      ytd-banner-promo-renderer, ytd-action-companion-ad-renderer,
      ytd-merch-shelf-renderer, .ytp-ad-overlay-container,
      .ytp-ad-text-overlay, .ytp-ad-image-overlay, .ytp-ad-message-container,
      ytd-enforcement-message-view-model, tp-yt-paper-dialog:has(ytd-enforcement-message-view-model),
      #cinematics, #cinematics-container, .ytp-pause-overlay, .ytp-pause-overlay-container {
        display: none !important;
      }
      #vpp-sb-toast {
        position: fixed;
        top: 16px;
        left: 50%;
        transform: translateX(-50%);
        z-index: 2147483647;
        background: rgba(15, 23, 42, 0.88);
        color: #f8fafc;
        border: 1px solid rgba(56, 189, 248, 0.45);
        backdrop-filter: blur(10px);
        padding: 7px 15px;
        border-radius: 999px;
        font-family: "Segoe UI", sans-serif;
        font-size: 12.5px;
        font-weight: 600;
        pointer-events: none;
        opacity: 0;
        transition: opacity 0.2s ease;
        box-shadow: 0 8px 24px rgba(0, 0, 0, 0.45);
      }
      #vpp-sb-toast.show { opacity: 1; }
      #vpp-dl-btn {
        position: absolute;
        top: 10px;
        right: 10px;
        z-index: 2147483647;
        width: 34px;
        height: 34px;
        border-radius: 50%;
        border: 1px solid rgba(255, 255, 255, 0.35);
        background: rgba(15, 23, 42, 0.82);
        color: #f8fafc;
        font-size: 17px;
        line-height: 1;
        cursor: pointer;
        display: flex;
        align-items: center;
        justify-content: center;
        opacity: 0;
        transition: opacity 0.2s ease;
      }
      .html5-video-player:hover #vpp-dl-btn { opacity: 1; }
    `;
    (document.head || document.documentElement).appendChild(style);
  };

  let toastTimer = null;
  const showToast = (msg) => {
    try {
      let el = document.getElementById('vpp-sb-toast');
      if (!el) {
        el = document.createElement('div');
        el.id = 'vpp-sb-toast';
        (document.body || document.documentElement).appendChild(el);
      }
      el.textContent = msg;
      el.classList.add('show');
      if (toastTimer) clearTimeout(toastTimer);
      toastTimer = setTimeout(() => el.classList.remove('show'), 2200);
    } catch (_) {}
  };

  const isDlBtnOn = () => {
    if (typeof window.__VPP_DL_BTN__ === 'boolean') return window.__VPP_DL_BTN__;
    try {
      const saved = localStorage.getItem('vpp_dl_btn');
      return saved === null ? true : saved === '1';
    } catch (_) {
      return true;
    }
  };

  const ensureDlButton = () => {
    try {
      const player = document.querySelector('.html5-video-player');
      const vid = getVideoIdFromUrl();
      let btn = document.getElementById('vpp-dl-btn');
      if (!isDlBtnOn() || !player || !vid) {
        if (btn) btn.remove();
        return;
      }
      if (btn) return;
      btn = document.createElement('button');
      btn.id = 'vpp-dl-btn';
      btn.type = 'button';
      btn.title = 'T\u1EA3i video';
      btn.textContent = '\u2B07';
      btn.onclick = (ev) => {
        ev.preventDefault();
        ev.stopPropagation();
        const title = (document.title || '').replace(/ - YouTube$/, '');
        if (window.top && window.top !== window) {
          window.top.postMessage({ type: 'vpp-download', videoId: vid, title }, '*');
        } else {
          window.location.assign('https://vpv.download/request?vid=' + encodeURIComponent(vid) + '&title=' + encodeURIComponent(title));
        }
      };
      player.appendChild(btn);
    } catch (_) {}
  };

  let adActive = false;
  let prevMuted = false;
  let prevRate = 1;

  const handleAds = () => {
    try {
      const player = document.querySelector('.html5-video-player');
      const video = document.querySelector('video.html5-main-video');
      if (!player || !video) return;

      const isAd =
        player.classList.contains('ad-showing') ||
        player.classList.contains('ad-interrupting') ||
        !!document.querySelector('.ytp-ad-player-overlay, .ytp-ad-player-overlay-layout');

      if (isAd) {
        if (!adActive) {
          adActive = true;
          prevMuted = video.muted;
          prevRate = video.playbackRate > 0 && video.playbackRate <= 4 ? video.playbackRate : 1;
        }
        video.muted = true;
        if (Number.isFinite(video.duration) && video.duration > 0.3 && video.currentTime < video.duration - 0.1) {
          video.currentTime = video.duration;
        }
        if (video.playbackRate < 16) {
          try { video.playbackRate = 16; } catch (_) {}
        }
        const skipBtns = document.querySelectorAll(
          '.ytp-skip-ad-button, .ytp-ad-skip-button, .ytp-ad-skip-button-modern, .ytp-ad-skip-button-slot button, button[id^="skip-button"]'
        );
        skipBtns.forEach((b) => { try { b.click(); } catch (_) {} });
      } else if (adActive) {
        adActive = false;
        video.muted = prevMuted;
        try { video.playbackRate = prevRate || 1; } catch (_) {}
      }

      const enforcement = document.querySelector('ytd-enforcement-message-view-model');
      if (enforcement) {
        const dlg = enforcement.closest('tp-yt-paper-dialog');
        if (dlg) dlg.remove();
        const backdrop = document.querySelector('tp-yt-iron-overlay-backdrop');
        if (backdrop) backdrop.remove();
        if (video.paused) {
          video.play().catch(() => {});
        }
      }
    } catch (_) {}
  };

  let currentVidId = '';
  let segments = [];
  const skippedIds = new Set();
  let fallbackSent = false;
  let lastReportedSec = 0;

  const getVideoIdFromUrl = () => {
    try {
      const u = new URL(window.location.href);
      const v = u.searchParams.get('v');
      if (v && v.length === 11) return v;
      const m = u.pathname.match(/\/(?:shorts|live|embed)\/([A-Za-z0-9_-]{11})/);
      return m ? m[1] : '';
    } catch (_) {
      return '';
    }
  };

  const isSponsorBlockOn = () => {
    if (typeof window.__VPP_SB_ENABLED__ === 'boolean') return window.__VPP_SB_ENABLED__;
    try {
      const saved = localStorage.getItem('vpp_sb_enabled');
      return saved === null ? true : saved === '1';
    } catch (_) {
      return true;
    }
  };

  const loadSponsorSegments = async (vid) => {
    if (!vid || vid === currentVidId) return;
    currentVidId = vid;
    segments = [];
    skippedIds.clear();
    if (!isSponsorBlockOn()) return;
    try {
      const api = 'https://sponsor.ajay.app/api/skipSegments?videoID=' + encodeURIComponent(vid) +
        '&categories=%5B%22sponsor%22%2C%22intro%22%2C%22outro%22%2C%22selfpromo%22%2C%22interaction%22%5D';
      const resp = await fetch(api);
      if (!resp.ok) return;
      const data = await resp.json();
      if (vid !== currentVidId || !Array.isArray(data)) return;
      segments = data
        .filter((x) => Array.isArray(x.segment) && x.segment.length === 2 && x.segment[1] > x.segment[0] + 1)
        .map((x) => ({ cat: x.category || 'sponsor', start: x.segment[0], end: x.segment[1] }));
    } catch (_) {}
  };

  const checkEmbedState = () => {
    if (!isEmbedPage) return;
    try {
      const vid = getVideoIdFromUrl();
      if (!fallbackSent && vid) {
        const errEl = document.querySelector('.ytp-error, .ytp-error-content-wrap');
        const hasErr = errEl && window.getComputedStyle(errEl).display !== 'none' && (errEl.textContent || '').trim().length > 4;
        if (hasErr) {
          fallbackSent = true;
          if (window.top && window.top !== window) {
            window.top.postMessage({ type: 'vpp-embed-fallback', videoId: vid }, '*');
          } else {
            window.location.replace('https://www.youtube.com/watch?v=' + encodeURIComponent(vid));
          }
          return;
        }
      }
      const video = document.querySelector('video.html5-main-video');
      if (video && Number.isFinite(video.currentTime) && !adActive) {
        const sec = Math.floor(video.currentTime);
        if (sec > 0 && Math.abs(sec - lastReportedSec) >= 2) {
          lastReportedSec = sec;
          if (window.top && window.top !== window) {
            window.top.postMessage({ type: 'vpp-embed-time', sec }, '*');
          }
        }
      }
    } catch (_) {}
  };

  const checkSponsorSkip = () => {
    try {
      const vid = getVideoIdFromUrl();
      if (vid && vid !== currentVidId) {
        loadSponsorSegments(vid);
      }
      if (!isSponsorBlockOn() || adActive || segments.length === 0) return;
      const video = document.querySelector('video.html5-main-video');
      if (!video || video.paused) return;
      const t = video.currentTime;
      for (const seg of segments) {
        const key = currentVidId + ':' + seg.start.toFixed(1) + '-' + seg.end.toFixed(1);
        if (!skippedIds.has(key) && t >= seg.start && t < seg.end - 0.8) {
          skippedIds.add(key);
          video.currentTime = seg.end;
          showToast('SponsorBlock: B\u1ECF qua ' + seg.cat);
          break;
        }
      }
    } catch (_) {}
  };

  const boot = () => {
    injectStyle();
    handleAds();
    checkSponsorSkip();
    checkEmbedState();
    ensureDlButton();
  };

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', boot);
  } else {
    boot();
  }
  window.addEventListener('yt-navigate-finish', () => {
    injectStyle();
    const vid = getVideoIdFromUrl();
    if (vid) loadSponsorSegments(vid);
  });

  setInterval(() => {
    injectStyle();
    handleAds();
    checkSponsorSkip();
    checkEmbedState();
    ensureDlButton();
  }, 300);
})();
"###;

pub fn open_web_player(
    app: &AppHandle,
    url: String,
    proxy_port: u16,
    left: f64,
    top: f64,
    right: f64,
    bottom: f64,
    expanded: bool,
    sponsor_block: bool,
    lite_mode: bool,
    dl_btn: bool,
) -> Result<(), String> {
    let raw_url = if url.trim().is_empty() {
        "https://www.youtube.com/".to_string()
    } else {
        url.trim().to_string()
    };

    let target_url = if lite_mode && proxy_port > 0 && !raw_url.contains("/playlist?list=") {
        if let Some(vid_id) = extract_yt_video_id(&raw_url) {
            let start = extract_start_sec(&raw_url);
            if start > 2 {
                format!("http://127.0.0.1:{proxy_port}/yt/embed/{vid_id}?start={start}")
            } else {
                format!("http://127.0.0.1:{proxy_port}/yt/embed/{vid_id}")
            }
        } else {
            raw_url
        }
    } else {
        raw_url
    };

    let parsed = Url::parse(&target_url)
        .map_err(|e| format!("Li\u{00EA}n k\u{1EBF}t YouTube kh\u{00F4}ng h\u{1EE3}p l\u{1EC7}: {e}"))?;

    let layout = EmbedLayout {
        left,
        top,
        right,
        bottom,
        expanded,
    };
    *layout_store().lock().unwrap() = layout;

    let main_win = app
        .get_window("main")
        .ok_or_else(|| "Kh\u{00F4}ng t\u{00EC}m th\u{1EA5}y c\u{1EED}a s\u{1ED5} ch\u{00ED}nh".to_string())?;

    let (x, y, w, h) = compute_bounds(&main_win, layout).unwrap_or((12.0, 86.0, 960.0, 540.0));
    let sb_flag = if sponsor_block { "true" } else { "false" };
    let sb_store = if sponsor_block { "1" } else { "0" };
    let dl_flag = if dl_btn { "true" } else { "false" };
    let dl_store = if dl_btn { "1" } else { "0" };

    if let Some(existing) = app.get_webview("yt_embed") {
        let _ = existing.set_position(LogicalPosition::new(x, y));
        let _ = existing.set_size(LogicalSize::new(w, h));
        let _ = existing.show();
        let url_json = serde_json::to_string(&target_url).map_err(|e| e.to_string())?;
        let nav_js = format!(
            "window.__VPP_SB_ENABLED__ = {sb_flag}; try {{ localStorage.setItem('vpp_sb_enabled', '{sb_store}'); }} catch(_){{}} window.__VPP_DL_BTN__ = {dl_flag}; try {{ localStorage.setItem('vpp_dl_btn', '{dl_store}'); }} catch(_){{}} window.location.assign({url_json});"
        );
        let _ = existing.eval(&nav_js);
        let _ = existing.set_focus();
        return Ok(());
    }

    let init_script = format!(
        "window.__VPP_SB_ENABLED__ = {sb_flag}; try {{ localStorage.setItem('vpp_sb_enabled', '{sb_store}'); }} catch(_){{}}\nwindow.__VPP_DL_BTN__ = {dl_flag}; try {{ localStorage.setItem('vpp_dl_btn', '{dl_store}'); }} catch(_){{}}\n{YT_ENHANCER_INIT_JS}"
    );

    let app_h = app.clone();
    let builder = WebviewBuilder::new("yt_embed", WebviewUrl::External(parsed))
        .initialization_script(&init_script)
        .on_navigation(move |url| {
            if url.host_str() == Some("vpv.download") {
                let mut vid = String::new();
                let mut title = String::new();
                for (k, v) in url.query_pairs() {
                    if k == "vid" {
                        vid = v.into_owned();
                    } else if k == "title" {
                        title = v.into_owned();
                    }
                }
                if !vid.is_empty() {
                    let dl_url = format!("https://www.youtube.com/watch?v={vid}");
                    if let Ok(mut g) = pending_download_store().lock() {
                        *g = Some(PendingDownload { url: dl_url, title });
                    }
                    let _ = app_h.emit("vpv-download-request", ());
                }
                return false;
            }
            true
        });

    let child = main_win
        .add_child(builder, LogicalPosition::new(x, y), LogicalSize::new(w, h))
        .map_err(|e| format!("Kh\u{00F4}ng nh\u{00FA}ng \u{0111}\u{01B0}\u{1EE3}c YouTube WebView2: {e}"))?;

    let _ = child.set_focus();
    Ok(())
}

pub fn resize_web_player(
    app: &AppHandle,
    left: f64,
    top: f64,
    right: f64,
    bottom: f64,
    expanded: bool,
) {
    *layout_store().lock().unwrap() = EmbedLayout {
        left,
        top,
        right,
        bottom,
        expanded,
    };
    if let Some(main_win) = app.get_window("main") {
        sync_web_player_to_window(&main_win);
    }
}

pub fn set_web_player_visible(app: &AppHandle, visible: bool, pause_on_hide: bool) {
    if let Some(wv) = app.get_webview("yt_embed") {
        if visible {
            if let Some(main_win) = app.get_window("main") {
                sync_web_player_to_window(&main_win);
            }
            let _ = wv.show();
        } else {
            if pause_on_hide {
                let _ = wv.eval("document.querySelectorAll('video').forEach(v => v.pause());");
            }
            let _ = wv.hide();
        }
    }
}

pub fn get_web_player_url(app: &AppHandle) -> Option<String> {
    let raw = app
        .get_webview("yt_embed")
        .and_then(|wv| wv.url().ok())
        .map(|u| u.to_string())?;
    if raw.contains("/yt/embed/") {
        if let Some(vid) = extract_yt_video_id(&raw) {
            let sec = extract_start_sec(&raw);
            if sec > 2 {
                return Some(format!("https://www.youtube.com/watch?v={vid}&t={sec}s"));
            }
            return Some(format!("https://www.youtube.com/watch?v={vid}"));
        }
    }
    Some(raw)
}

pub fn close_web_player(app: &AppHandle) {
    if let Some(wv) = app.get_webview("yt_embed") {
        let _ = wv.eval("document.querySelectorAll('video').forEach(v => v.pause());");
        let _ = wv.close();
    }
    if let Some(win) = app.get_webview_window("yt_player") {
        let _ = win.destroy();
    }
}

pub fn open_download_window(app: &AppHandle) -> Result<(), String> {
    if let Some(existing) = app.get_webview_window("yt_download") {
        let _ = existing.unminimize();
        let _ = existing.set_focus();
        return Ok(());
    }
    WebviewWindowBuilder::new(app, "yt_download", WebviewUrl::App("index.html".into()))
        .title("T\u{1EA3}i video YouTube - Video Player Pro")
        .inner_size(480.0, 620.0)
        .center()
        .build()
        .map_err(|e| format!("Kh\u{00F4}ng m\u{1EDF} \u{0111}\u{1EE3}c c\u{1EED}a s\u{1ED5} t\u{1EA3}i: {e}"))?;
    Ok(())
}

pub fn close_download_window(app: &AppHandle) {
    if let Some(win) = app.get_webview_window("yt_download") {
        let _ = win.destroy();
    }
}

pub fn set_dl_btn(app: &AppHandle, enabled: bool) {
    if let Some(wv) = app.get_webview("yt_embed") {
        let flag = if enabled { "true" } else { "false" };
        let store = if enabled { "1" } else { "0" };
        let js = format!("window.__VPP_DL_BTN__ = {flag}; try {{ localStorage.setItem('vpp_dl_btn', '{store}'); }} catch(_){{}}");
        let _ = wv.eval(&js);
    }
}