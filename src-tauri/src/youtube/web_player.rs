use tauri::{AppHandle, Manager, Url, WebviewUrl, WebviewWindowBuilder};

const YT_ENHANCER_INIT_JS: &str = r###"
(function() {
  if (window.__VPP_YT_INIT__) return;
  window.__VPP_YT_INIT__ = true;

  // 1. An toan bo quang cao banner / popup chong adblock bang CSS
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

  // 2. Tu dong tat tieng, tua het va bam Bo qua quang cao trong khung video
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

      // Dong hop thoai canh bao adblock neu xuat hien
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

  // 3. SponsorBlock tu dong tua qua doan tai tro / intro / outro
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
    title: Option<String>,
    sponsor_block: bool,
) -> Result<(), String> {
    let clean_url = if url.trim().is_empty() {
        "https://www.youtube.com/".to_string()
    } else {
        url.trim().to_string()
    };
    let parsed = Url::parse(&clean_url)
        .map_err(|e| format!("Li\u{00EA}n k\u{1EBF}t YouTube kh\u{00F4}ng h\u{1EE3}p l\u{1EC7}: {e}"))?;

    let win_title = title
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(|t| format!("{t} - Video Player Pro"))
        .unwrap_or_else(|| "YouTube Pro - Video Player Pro".to_string());

    let sb_flag = if sponsor_block { "true" } else { "false" };
    let sb_store = if sponsor_block { "1" } else { "0" };

    if let Some(existing) = app.get_webview_window("yt_player") {
        let url_json = serde_json::to_string(&clean_url).map_err(|e| e.to_string())?;
        let nav_js = format!(
            "window.__VPP_SB_ENABLED__ = {sb_flag}; try {{ localStorage.setItem('vpp_sb_enabled', '{sb_store}'); }} catch(_){{}} window.location.assign({url_json});"
        );
        let _ = existing.eval(&nav_js);
        let _ = existing.set_title(&win_title);
        let _ = existing.unminimize();
        let _ = existing.set_focus();
        return Ok(());
    }

    let init_script = format!(
        "window.__VPP_SB_ENABLED__ = {sb_flag}; try {{ localStorage.setItem('vpp_sb_enabled', '{sb_store}'); }} catch(_){{}}\n{YT_ENHANCER_INIT_JS}"
    );

    WebviewWindowBuilder::new(app, "yt_player", WebviewUrl::External(parsed))
        .title(&win_title)
        .inner_size(1240.0, 740.0)
        .center()
        .initialization_script(&init_script)
        .build()
        .map_err(|e| format!("Kh\u{00F4}ng m\u{1EDF} \u{0111}\u{01B0}\u{1EE3}c tr\u{00EC}nh ph\u00E1t YouTube WebView2: {e}"))?;

    Ok(())
}

pub fn close_web_player(app: &AppHandle) {
    if let Some(win) = app.get_webview_window("yt_player") {
        let _ = win.destroy();
    }
}