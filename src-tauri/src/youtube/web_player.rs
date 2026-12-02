use tauri::webview::WebviewBuilder;
use tauri::{AppHandle, LogicalPosition, LogicalSize, Manager, Url, WebviewUrl};

const YT_ENHANCER_INIT_JS: &str = r###"
(function() {
  if (window.__VPP_YT_INIT__) return;
  window.__VPP_YT_INIT__ = true;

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
      ytd-enforcement-message-view-model, tp-yt-paper-dialog:has(ytd-enforcement-message-view-model) {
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
    const saved = localStorage.getItem('vpp_sb_enabled');
    return saved === null ? true : saved === '1';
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
  }, 250);
})();
"###;

pub fn open_web_player(
    app: &AppHandle,
    url: String,
    x: f64,
    y: f64,
    width: f64,
    height: f64,
    sponsor_block: bool,
) -> Result<(), String> {
    let clean_url = if url.trim().is_empty() {
        "https://www.youtube.com/".to_string()
    } else {
        url.trim().to_string()
    };
    let parsed = Url::parse(&clean_url)
        .map_err(|e| format!("Li\u{00EA}n k\u{1EBF}t YouTube kh\u{00F4}ng h\u{1EE3}p l\u{1EC7}: {e}"))?;

    let w = width.max(200.0);
    let h = height.max(160.0);
    let sb_flag = if sponsor_block { "true" } else { "false" };
    let sb_store = if sponsor_block { "1" } else { "0" };

    if let Some(existing) = app.get_webview("yt_embed") {
        let _ = existing.set_position(LogicalPosition::new(x, y));
        let _ = existing.set_size(LogicalSize::new(w, h));
        let _ = existing.show();
        let url_json = serde_json::to_string(&clean_url).map_err(|e| e.to_string())?;
        let nav_js = format!(
            "window.__VPP_SB_ENABLED__ = {sb_flag}; try {{ localStorage.setItem('vpp_sb_enabled', '{sb_store}'); }} catch(_){{}} window.location.assign({url_json});"
        );
        let _ = existing.eval(&nav_js);
        let _ = existing.set_focus();
        return Ok(());
    }

    let main_win = if let Some(win) = app.get_window("main") {
        win
    } else if let Some(wv) = app.get_webview_window("main") {
        wv.as_window().clone()
    } else {
        return Err("Kh\u{00F4}ng t\u{00EC}m th\u{1EA5}y c\u{1EED}a s\u{1ED5} ch\u{00ED}nh".to_string());
    };

    let init_script = format!(
        "window.__VPP_SB_ENABLED__ = {sb_flag}; try {{ localStorage.setItem('vpp_sb_enabled', '{sb_store}'); }} catch(_){{}}\n{YT_ENHANCER_INIT_JS}"
    );

    let builder = WebviewBuilder::new("yt_embed", WebviewUrl::External(parsed))
        .initialization_script(&init_script);

    let child = main_win
        .add_child(builder, LogicalPosition::new(x, y), LogicalSize::new(w, h))
        .map_err(|e| format!("Kh\u{00F4}ng nh\u{00FA}ng \u{0111}\u{01B0}\u{1EE3}c YouTube WebView2: {e}"))?;

    let _ = child.set_focus();
    Ok(())
}

pub fn resize_web_player(app: &AppHandle, x: f64, y: f64, width: f64, height: f64) {
    if let Some(wv) = app.get_webview("yt_embed") {
        if width >= 40.0 && height >= 40.0 {
            let _ = wv.set_position(LogicalPosition::new(x, y));
            let _ = wv.set_size(LogicalSize::new(width, height));
        }
    }
}

pub fn set_web_player_visible(app: &AppHandle, visible: bool, pause_on_hide: bool) {
    if let Some(wv) = app.get_webview("yt_embed") {
        if visible {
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
    app.get_webview("yt_embed")
        .and_then(|wv| wv.url().ok())
        .map(|u| u.to_string())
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