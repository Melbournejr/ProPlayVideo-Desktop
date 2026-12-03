param(
  [string]$Repo = "E:\AI_Prorect\ProPlayVideo-Desktop"
)
Set-StrictMode -Version Latest
$ErrorActionPreference = "Stop"
[Console]::OutputEncoding = [System.Text.Encoding]::UTF8

$utf8NoBom = New-Object System.Text.UTF8Encoding($false)

function Read-File($p) {
  return [System.IO.File]::ReadAllText($p, [System.Text.Encoding]::UTF8)
}
function Write-File($p, $text) {
  [System.IO.File]::WriteAllText($p, $text, $utf8NoBom)
}
function Find-File($name) {
  $hits = @(Get-ChildItem -Path $Repo -Recurse -File -Include $name -ErrorAction SilentlyContinue | Where-Object { $_.FullName -notmatch "\\target\\|\\node_modules\\|\\.git\\" })
  if ($hits.Count -ne 1) { throw "Find-File: tim thay $($hits.Count) file ten '$name' (can dung 1). Cac file: $($hits.FullName -join ', ')" }
  return $hits[0].FullName
}
function Replace-Exact($text, $old, $new, $what) {
  if (-not $text.Contains($old)) { throw "KHONG TIM THAY anchor: $what" }
  return $text.Replace($old, $new)
}
function Replace-ExactOrSkip($text, $old, $new, $what) {
  if (-not $text.Contains($old)) { Write-Host "SKIP (da ap dung hoac khong co): $what"; return $text }
  return $text.Replace($old, $new)
}
function Count-Sub($text, $sub) {
  if ([string]::IsNullOrEmpty($sub)) { return 0 }
  return ([regex]::Matches($text, [regex]::Escape($sub))).Count
}
function Assert-True($cond, $msg) {
  if (-not $cond) { throw "KIEM TRA FAIL: $msg" }
}
function Assert-Count($text, $sub, $expected, $msg) {
  $c = Count-Sub $text $sub
  if ($c -ne $expected) { throw "KIEM TRA FAIL: $msg (tim thay $c, can $expected) [tim: $sub]" }
}
function Assert-CountMin($text, $sub, $min, $msg) {
  $c = Count-Sub $text $sub
  if ($c -lt $min) { throw "KIEM TRA FAIL: $msg (tim thay $c, can it nhat $min) [tim: $sub]" }
}
function Brace-Balance($text, $what) {
  $o = Count-Sub $text "{"
  $c = Count-Sub $text "}"
  if ($o -ne $c) { throw "KIEM TRA FAIL: $what lech dau ngoac {=$o }=$c" }
}

Set-Location $Repo
Write-Output "Repo: $Repo"

# ---- Tim file (khong doan duong dan) ----
$appTsx = Find-File "App.tsx"
$ytHub = Find-File "YouTubeHub.tsx"
$dlPopup = Find-File "DownloadPopup.tsx"
$playerView = Find-File "PlayerView.tsx"
$libRs = Find-File "lib.rs"
$webPlayerRs = Find-File "web_player.rs"
$cloudProxyRs = Find-File "cloud_proxy.rs"
$authRs = Find-File "auth.rs"
$ytDlpRs = Find-File "yt_dlp.rs"
# File types: tim theo ten, neu khong co thi tim theo noi dung interface
$typesHits = @(Get-ChildItem -Path $Repo -Recurse -File -Include "types.ts" -ErrorAction SilentlyContinue | Where-Object { $_.FullName -notmatch "\\target\\|\\node_modules\\|\\.git\\" })
if ($typesHits.Count -eq 1) { $typesTs = $typesHits[0].FullName }
else {
  $cand = @(Get-ChildItem -Path (Join-Path $Repo "src") -Recurse -File -Include "*.ts" -ErrorAction SilentlyContinue | Where-Object { (Select-String -Path $_.FullName -Pattern "interface AppPersistedState" -Quiet) })
  if ($cand.Count -ne 1) { throw "Tim file types: tim thay $($cand.Count) file chua 'interface AppPersistedState'" }
  $typesTs = $cand[0].FullName
}
Write-Output "App.tsx: $appTsx"
Write-Output "YouTubeHub.tsx: $ytHub"
Write-Output "lib.rs: $libRs"
Write-Output "web_player.rs: $webPlayerRs"
Write-Output "cloud_proxy.rs: $cloudProxyRs"
Write-Output "types: $typesTs"

$app = Read-File $appTsx
$hub = Read-File $ytHub
$lib = Read-File $libRs
$wp = Read-File $webPlayerRs
$cp = Read-File $cloudProxyRs
$types = Read-File $typesTs

# ============================================================
# 1. web_player.rs - nut tai goc video + cau noi + cua so tai
# ============================================================

# R1. Imports: them WebviewWindowBuilder + Emitter
$wp = Replace-ExactOrSkip $wp @'
use tauri::webview::WebviewBuilder;
use tauri::{AppHandle, LogicalPosition, LogicalSize, Manager, Url, WebviewUrl, Window};
'@ @'
use tauri::webview::WebviewBuilder;
use tauri::{AppHandle, Emitter, LogicalPosition, LogicalSize, Manager, Url, WebviewUrl, WebviewWindowBuilder, Window};
'@ "web_player imports"

# R2. PendingDownload struct + static + take (chi tra cho cua so yt_download)
$wp = Replace-ExactOrSkip $wp @'
        })
    })
}

fn compute_bounds(main_win: &Window, layout: EmbedLayout) -> Option<(f64, f64, f64, f64)> {
'@ @'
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
'@ "web_player PendingDownload"

# R3. Them tham so dl_btn vao open_web_player
$wp = Replace-ExactOrSkip $wp @'
    sponsor_block: bool,
    lite_mode: bool,
) -> Result<(), String> {
'@ @'
    sponsor_block: bool,
    lite_mode: bool,
    dl_btn: bool,
) -> Result<(), String> {
'@ "web_player open_web_player signature"

# R4a. Tinh dl_flag / dl_store sau sb_flag
if (-not $wp.Contains("let dl_flag = if dl_btn")) {
  $wp = Replace-Exact $wp @'
    let sb_flag = if sponsor_block { "true" } else { "false" };
    let sb_store = if sponsor_block { "1" } else { "0" };
'@ @'
    let sb_flag = if sponsor_block { "true" } else { "false" };
    let sb_store = if sponsor_block { "1" } else { "0" };
    let dl_flag = if dl_btn { "true" } else { "false" };
    let dl_store = if dl_btn { "1" } else { "0" };
'@ "web_player dl_flag"
} else { Write-Output "SKIP (da ap dung): web_player dl_flag" }

# R4b. nav_js (duong dung lai): gan ca __VPP_DL_BTN__
$wp = Replace-ExactOrSkip $wp @'
            "window.__VPP_SB_ENABLED__ = {sb_flag}; try {{ localStorage.setItem('vpp_sb_enabled', '{sb_store}'); }} catch(_){{}} window.location.assign({url_json});"
'@ @'
            "window.__VPP_SB_ENABLED__ = {sb_flag}; try {{ localStorage.setItem('vpp_sb_enabled', '{sb_store}'); }} catch(_){{}} window.__VPP_DL_BTN__ = {dl_flag}; try {{ localStorage.setItem('vpp_dl_btn', '{dl_store}'); }} catch(_){{}} window.location.assign({url_json});"
'@ "web_player nav_js dl flag"

# R4c. init_script (lan mo dau): gan ca __VPP_DL_BTN__
$wp = Replace-ExactOrSkip $wp @'
        "window.__VPP_SB_ENABLED__ = {sb_flag}; try {{ localStorage.setItem('vpp_sb_enabled', '{sb_store}'); }} catch(_){{}}\n{YT_ENHANCER_INIT_JS}"
'@ @'
        "window.__VPP_SB_ENABLED__ = {sb_flag}; try {{ localStorage.setItem('vpp_sb_enabled', '{sb_store}'); }} catch(_){{}}\nwindow.__VPP_DL_BTN__ = {dl_flag}; try {{ localStorage.setItem('vpp_dl_btn', '{dl_store}'); }} catch(_){{}}\n{YT_ENHANCER_INIT_JS}"
'@ "web_player init_script dl flag"

# R5. on_navigation: chan dia chi gia vpv.download -> luu pending + bao event -> tra false
$wp = Replace-ExactOrSkip $wp @'
    let builder = WebviewBuilder::new("yt_embed", WebviewUrl::External(parsed))
        .initialization_script(&init_script);
'@ @'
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
'@ "web_player on_navigation"

# R6. Them ham mo/dong cua so tai + set_dl_btn (ghep cuoi file, chi them 1 lan)
if ($wp -notmatch "pub fn open_download_window") {
  $wp = $wp.TrimEnd() + @'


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
'@
  Write-Output "OK: web_player them open/close/set_dl_btn"
} else {
  Write-Output "SKIP (da ap dung): web_player open_download_window"
}

# R7a. CSS nut tai trong injectStyle (sau dong #vpp-sb-toast.show)
if (-not $wp.Contains("#vpp-dl-btn {")) {
  $wp = Replace-Exact $wp @'
      #vpp-sb-toast.show { opacity: 1; }
'@ @'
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
'@ "web_player CSS nut tai"
} else { Write-Output "SKIP (da ap dung): web_player CSS nut tai" }

# R7b. Ham isDlBtnOn + ensureDlButton (chen truoc 'let adActive')
$wp = Replace-ExactOrSkip $wp @'
      if (toastTimer) clearTimeout(toastTimer);
      toastTimer = setTimeout(() => el.classList.remove('show'), 2200);
    } catch (_) {}
  };

  let adActive = false;
'@ @'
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
'@ "web_player ensureDlButton"

# R7c. Goi ensureDlButton trong boot()
$wp = Replace-ExactOrSkip $wp @'
  const boot = () => {
    injectStyle();
    handleAds();
    checkSponsorSkip();
    checkEmbedState();
  };
'@ @'
  const boot = () => {
    injectStyle();
    handleAds();
    checkSponsorSkip();
    checkEmbedState();
    ensureDlButton();
  };
'@ "web_player boot ensureDlButton"

# R7d. Goi ensureDlButton trong interval 300ms
$wp = Replace-ExactOrSkip $wp @'
  setInterval(() => {
    injectStyle();
    handleAds();
    checkSponsorSkip();
    checkEmbedState();
  }, 300);
'@ @'
  setInterval(() => {
    injectStyle();
    handleAds();
    checkSponsorSkip();
    checkEmbedState();
    ensureDlButton();
  }, 300);
'@ "web_player interval ensureDlButton"

Write-File $webPlayerRs $wp
Write-Output "OK: web_player.rs"

# ============================================================
# 2. cloud_proxy.rs - trang proxy nhan tin vpp-download
# ============================================================
if (-not $cp.Contains("vpp-download")) {
$cp = Replace-Exact $cp @'
      window.location.replace('https://www.youtube.com/watch?v=' + vid + tParam);
    }}
  }});
'@ @'
      window.location.replace('https://www.youtube.com/watch?v=' + vid + tParam);
    }} else if (d.type === 'vpp-download') {{
      const vid = encodeURIComponent(d.videoId || '');
      const ttl = encodeURIComponent(d.title || '');
      window.location.assign('https://vpv.download/request?vid=' + vid + '&title=' + ttl);
    }}
  }});
'@ "cloud_proxy vpp-download"
} else { Write-Output "SKIP (da ap dung): cloud_proxy vpp-download" }
Write-File $cloudProxyRs $cp
Write-Output "OK: cloud_proxy.rs"

# ============================================================
# 3. lib.rs - lenh moi + tham so dl_btn
# ============================================================

# L1a. Them tham so dl_btn vao lenh yt_open_web_player
$lib = Replace-ExactOrSkip $lib @'
    sponsor_block: Option<bool>,
    lite_mode: Option<bool>,
) -> Result<(), String> {
    let port = cm.get_port();
'@ @'
    sponsor_block: Option<bool>,
    lite_mode: Option<bool>,
    dl_btn: Option<bool>,
) -> Result<(), String> {
    let port = cm.get_port();
'@ "lib yt_open_web_player param"

# L1b. Truyen dl_btn xuong open_web_player
$lib = Replace-ExactOrSkip $lib @'
        sponsor_block.unwrap_or(true),
        lite_mode.unwrap_or(true),
    )
'@ @'
        sponsor_block.unwrap_or(true),
        lite_mode.unwrap_or(true),
        dl_btn.unwrap_or(true),
    )
'@ "lib yt_open_web_player call"

# L2. Them 4 lenh moi sau yt_close_login_window
if (-not $lib.Contains("async fn yt_open_download_window")) {
$lib = Replace-Exact $lib @'
#[tauri::command]
async fn yt_capture_login_cookies(app: AppHandle) -> Result<usize, String> {
'@ @'
#[tauri::command]
async fn yt_open_download_window(app: AppHandle) -> Result<(), String> {
    yt_web::open_download_window(&app)
}

#[tauri::command]
async fn yt_get_pending_download(window: tauri::Window) -> Option<yt_web::PendingDownload> {
    yt_web::take_pending_download(&window)
}

#[tauri::command]
async fn yt_close_download_window(app: AppHandle) -> Result<(), String> {
    yt_web::close_download_window(&app);
    Ok(())
}

#[tauri::command]
async fn yt_set_dl_btn(app: AppHandle, enabled: bool) -> Result<(), String> {
    yt_web::set_dl_btn(&app, enabled);
    Ok(())
}

#[tauri::command]
async fn yt_capture_login_cookies(app: AppHandle) -> Result<usize, String> {
'@ "lib lenh tai moi"
} else { Write-Output "SKIP (da ap dung): lib lenh tai moi" }

# L3. Dang ky 4 lenh trong generate_handler
if (-not $lib.Contains("yt_open_download_window,")) {
$lib = Replace-Exact $lib @'
            yt_open_login_window,
'@ @'
            yt_open_login_window,
            yt_open_download_window,
            yt_get_pending_download,
            yt_close_download_window,
            yt_set_dl_btn,
'@ "lib generate_handler"
} else { Write-Output "SKIP (da ap dung): lib generate_handler" }
Write-File $libRs $lib
Write-Output "OK: lib.rs"

# ============================================================
# 4. App.tsx - trang thai nut tai + cua so tai rieng
# ============================================================

# A1. Them ytCornerDownloadBtn vao state mac dinh
$app = Replace-ExactOrSkip $app @'
    ytSponsorBlock: true,
    ytIncognitoDownload: true,
'@ @'
    ytSponsorBlock: true,
    ytCornerDownloadBtn: true,
    ytIncognitoDownload: true,
'@ "App state mac dinh"

# A2. Them ytCornerDownloadBtn vao load state
if (-not $app.Contains("loaded.ytCornerDownloadBtn")) {
$app = Replace-Exact $app @'
          ytSponsorBlock: loaded.ytSponsorBlock ?? true,
'@ @'
          ytSponsorBlock: loaded.ytSponsorBlock ?? true,
          ytCornerDownloadBtn: loaded.ytCornerDownloadBtn ?? true,
'@ "App load state"
} else { Write-Output "SKIP (da ap dung): App load state" }

# A3. Go bo code an video cu (fix-popup-tai-v35) neu co - khong an video nua
if ($app.Contains('await invoke("yt_set_web_player_visible", { visible: false, pauseOnHide: false })')) {
  $app = $app.Replace("      await invoke(`"yt_set_web_player_visible`", { visible: false, pauseOnHide: false }).catch(() => {});`n", "")
  Write-Output "OK: App go dong an video trong startYtDownload"
}
$hideCloseOld = 'onClose={() => { setDownloadPopup(null); invoke("yt_set_web_player_visible", { visible: true, pauseOnHide: false }).catch(() => {}); }}'
$hideCloseNew = 'onClose={() => setDownloadPopup(null)}'
if ($app.Contains($hideCloseOld)) {
  $app = $app.Replace($hideCloseOld, $hideCloseNew)
  Write-Output "OK: App go dong hien video trong onClose popup"
}
$hideConfirmOld = "              invoke(`"yt_set_web_player_visible`", { visible: true, pauseOnHide: false }).catch(() => {});`n"
if ($app.Contains($hideConfirmOld)) {
  $app = $app.Replace($hideConfirmOld, "")
  Write-Output "OK: App go dong hien video trong onConfirm popup"
}

# A4+A5. State dlWindowInfo + lang nghe event + return rieng cho cua so tai
if (-not $app.Contains("dlWindowInfo")) {
$app = Replace-Exact $app @'
  if (playerSession) {
    return (
'@ @'
  const [dlWindowInfo, setDlWindowInfo] = useState<{ url: string; title: string } | null>(null);
  useEffect(() => {
    invoke<{ url: string; title: string } | null>("yt_get_pending_download")
      .then((info) => {
        if (info) setDlWindowInfo(info);
      })
      .catch(() => {});
  }, []);
  useEffect(() => {
    let unlisten: (() => void) | null = null;
    listen("vpv-download-request", () => {
      invoke("yt_open_download_window").catch(() => {});
      invoke<{ url: string; title: string } | null>("yt_get_pending_download")
        .then((info) => {
          if (info) setDlWindowInfo(info);
        })
        .catch(() => {});
    })
      .then((fn) => {
        unlisten = fn;
      })
      .catch(() => {});
    return () => {
      if (unlisten) unlisten();
    };
  }, []);

  if (dlWindowInfo) {
    return (
      <div style={{ width: "100vw", height: "100vh", background: "#0b101b" }}>
        <DownloadPopup
          title={dlWindowInfo.title}
          onClose={() => {
            invoke("yt_close_download_window").catch(() => {});
          }}
          onConfirm={(mode, outDir) => {
            const fullMode = outDir ? `${mode}|${outDir}` : mode;
            const target = dlWindowInfo;
            setDlWindowInfo(null);
            doYtDownload(target.url, target.title, fullMode)
              .then(() => {
                invoke("yt_close_download_window").catch(() => {});
              })
              .catch(() => {});
          }}
        />
      </div>
    );
  }

  if (playerSession) {
    return (
'@ "App dlWindow branch"
} else { Write-Output "SKIP (da ap dung): App dlWindow branch" }
Write-File $appTsx $app
Write-Output "OK: App.tsx"

# ============================================================
# 5. types - them truong ytCornerDownloadBtn (optional)
# ============================================================
if ($types -notmatch "ytCornerDownloadBtn") {
  $tLines = $types -split "`r?`n"
  $done = $false
  for ($i = 0; $i -lt $tLines.Count; $i++) {
    if ($tLines[$i] -match "ytSponsorBlock") {
      $indent = ($tLines[$i] -replace "^(\s*).*", '$1')
      $before = $tLines[0..$i]
      $after = $tLines[($i + 1)..($tLines.Count - 1)]
      $types = ($before + @("${indent}ytCornerDownloadBtn?: boolean;") + $after) -join "`n"
      $done = $true
      break
    }
  }
  if (-not $done) { throw "KHONG TIM THAY anchor: types ytSponsorBlock" }
  Write-File $typesTs $types
  Write-Output "OK: types"
} else {
  Write-Output "SKIP (da ap dung): types ytCornerDownloadBtn"
}

# ============================================================
# 6. YouTubeHub.tsx - chi con 1 nut tai (goc video) + cong tac
# ============================================================

# Y1. Xoa nut "Tai MP4" tren thanh tren
$hub = Replace-ExactOrSkip $hub @'
            <button
              className="pill-btn"
              style={{ height: 28, fontSize: 11.5 }}
              title="T\u1EA3i video hi\u1EC7n t\u1EA1i v\u1EC1 m\u00E1y"
              onClick={downloadFromEmbedded}
            >
              <Download size={12} />
              <span>{"T\u1EA3i MP4"}</span>
            </button>
'@ '' "YouTubeHub xoa nut Tai MP4"

# Y2. Xoa nut tai tren the video
$hub = Replace-ExactOrSkip $hub @'
                          <button
                            className="icon-btn"
                            style={{ width: 26, height: 26 }}
                            title="T\u1EA3i Video MP4"
                            onClick={async () => {
                              try {
                                await onStartYtDownload(v.url, v.title, "video_1080");
                                flashMsg("\u0110\u00E3 m\u1EDF c\u1EEDa s\u1ED5 t\u1EA3i video");
                              } catch (e) {
                                setErrMsg(String(e));
                              }
                            }}
                          >
                            <Download size={13} />
                          </button>
'@ '' "YouTubeHub xoa nut tai the video"

# Y3. Xoa ham downloadFromEmbedded (khong con cho nao dung)
$hub = Replace-ExactOrSkip $hub @'
  const downloadFromEmbedded = async () => {
    if (!embedSession) return;
    try {
      const liveUrl = (await invoke<string | null>("yt_get_web_player_url").catch(() => null)) || embedSession.url;
      await onStartYtDownload(liveUrl, embedSession.title, "video_1080");
      flashMsg("\u0110\u00E3 m\u1EDF c\u1EEDa s\u1ED5 t\u1EA3i \u2014 video v\u1EABn \u0111ang ph\u00E1t");
    } catch (e) {
      setErrMsg(String(e));
    }
  };

'@ '' "YouTubeHub xoa downloadFromEmbedded"

# Y4. Xoa prop onStartYtDownload khoi interface + destructure
$hub = Replace-ExactOrSkip $hub @'
  onStartYtDownload: (url: string, title: string, mode: string) => Promise<void>;
'@ '' "YouTubeHub xoa prop interface"
$hub = Replace-ExactOrSkip $hub @'
  onStartYtDownload,
'@ '' "YouTubeHub xoa prop destructure"

# Y5. Truyen dlBtn khi mo web player
if (-not $hub.Contains("dlBtn: state.ytCornerDownloadBtn")) {
$hub = Replace-Exact $hub @'
          sponsorBlock: state.ytSponsorBlock,
'@ @'
          sponsorBlock: state.ytSponsorBlock,
          dlBtn: state.ytCornerDownloadBtn ?? true,
'@ "YouTubeHub dlBtn param"
} else { Write-Output "SKIP (da ap dung): YouTubeHub dlBtn param" }

# Y6. Them cong tac nut tai ngay sau nut SponsorBlock
if (-not $hub.Contains('N\u00FAt t\u1EA3i')) {
$hub = Replace-Exact $hub @'
              <span>{state.ytSponsorBlock ? "SponsorBlock: B\u1EACT" : "SponsorBlock: T\u1EAET"}</span>
            </button>
'@ @'
              <span>{state.ytSponsorBlock ? "SponsorBlock: B\u1EACT" : "SponsorBlock: T\u1EAET"}</span>
            </button>

            <button
              className={`pill-btn ${(state.ytCornerDownloadBtn ?? true) ? "active" : ""}`}
              style={{ height: 30, fontSize: 11.5 }}
              title="Hi\u1EC7n n\u00FAt t\u1EA3i nh\u1ECF \u1EDF g\u00F3c tr\u00EAn b\u00EAn ph\u1EA3i video"
              onClick={() => {
                const next = !(state.ytCornerDownloadBtn ?? true);
                onPersistState({ ...state, ytCornerDownloadBtn: next });
                invoke("yt_set_dl_btn", { enabled: next }).catch(() => {});
              }}
            >
              <Download size={12} />
              <span>{(state.ytCornerDownloadBtn ?? true) ? "N\u00FAt t\u1EA3i: B\u1EACT" : "N\u00FAt t\u1EA3i: T\u1EAET"}</span>
            </button>
'@ "YouTubeHub cong tac nut tai"
} else { Write-Output "SKIP (da ap dung): YouTubeHub cong tac nut tai" }
Write-File $ytHub $hub
Write-Output "OK: YouTubeHub.tsx"

# Y4b. Xoa prop onStartYtDownload o App.tsx (cho YouTubeHub)
$app2 = Read-File $appTsx
$app2 = Replace-ExactOrSkip $app2 @'
            onStartYtDownload={startYtDownload}
'@ '' "App xoa prop onStartYtDownload"
Write-File $appTsx $app2
Write-Output "OK: App.tsx (xoa prop)"

# ============================================================
# 7. KIEM TRA - fail thi dung truoc commit/push
# ============================================================
$app = Read-File $appTsx
$hub = Read-File $ytHub
$lib = Read-File $libRs
$wp = Read-File $webPlayerRs
$cp = Read-File $cloudProxyRs
$types = Read-File $typesTs

# web_player.rs
Assert-CountMin $wp "on_navigation" 1 "web_player thieu on_navigation"
Assert-Count $wp "vpv.download" 2 "web_player dia chi gia (1 cho on_navigation + 1 cho nut o che do day du)"
Assert-CountMin $wp "PendingDownload" 3 "web_player thieu PendingDownload"
Assert-CountMin $wp "open_download_window" 1 "web_player thieu open_download_window"
Assert-CountMin $wp "yt_download" 3 "web_player thieu label yt_download"
Assert-CountMin $wp "__VPP_DL_BTN__" 4 "web_player thieu co __VPP_DL_BTN__"
Assert-CountMin $wp "ensureDlButton" 3 "web_player thieu ensureDlButton"
Assert-CountMin $wp "vpp-dl-btn" 4 "web_player thieu nut vpp-dl-btn"
Assert-Count $wp "vpp-download" 1 "web_player thieu postMessage vpp-download"
Assert-CountMin $wp "window.location.assign({url_json})" 1 "web_player mat duong dung lai"
Assert-CountMin $wp "pub fn set_dl_btn" 1 "web_player thieu set_dl_btn"
Assert-CountMin $wp "pub fn close_download_window" 1 "web_player thieu close_download_window"
Brace-Balance $wp "web_player.rs"

# cloud_proxy.rs
Assert-Count $cp "vpp-download" 1 "cloud_proxy thieu nhanh vpp-download"
Assert-Count $cp "vpv.download/request" 1 "cloud_proxy thieu dia chi gia"
Assert-Count $cp "vpp-embed-fallback" 1 "cloud_proxy mat nhanh fallback"
Assert-Count $cp "vpp-embed-time" 1 "cloud_proxy mat nhanh bao gio"
Brace-Balance $cp "cloud_proxy.rs"

# lib.rs
Assert-CountMin $lib "yt_open_download_window" 2 "lib thieu yt_open_download_window (ham + dang ky)"
Assert-CountMin $lib "yt_get_pending_download" 2 "lib thieu yt_get_pending_download (ham + dang ky)"
Assert-CountMin $lib "yt_close_download_window" 2 "lib thieu yt_close_download_window (ham + dang ky)"
Assert-CountMin $lib "yt_set_dl_btn" 2 "lib thieu yt_set_dl_btn (ham + dang ky)"
Assert-Count $lib "dl_btn: Option<bool>" 1 "lib thieu tham so dl_btn"
Assert-Count $lib "dl_btn.unwrap_or(true)" 1 "lib thieu truyen dl_btn"
Brace-Balance $lib "lib.rs"

# App.tsx
Assert-CountMin $app "ytCornerDownloadBtn" 2 "App thieu ytCornerDownloadBtn"
Assert-Count $app "yt_get_pending_download" 2 "App phai goi yt_get_pending_download 2 cho (mount + event)"
Assert-Count $app "vpv-download-request" 1 "App thieu lang nghe vpv-download-request"
Assert-Count $app "yt_open_download_window" 1 "App thieu mo cua so tai"
Assert-Count $app "yt_close_download_window" 2 "App phai dong cua so tai 2 cho (dong + xac nhan)"
Assert-CountMin $app "dlWindowInfo" 4 "App thieu nhanh cua so tai"
Assert-Count $app "setDlWindowInfo" 4 "App phai set dlWindowInfo 4 cho (khai bao + mount + event + xac nhan)"
Assert-Count $app "onStartYtDownload" 0 "App van con prop onStartYtDownload"
Assert-Count $app "yt_set_web_player_visible" 1 "App phai chi con 1 cho goi yt_set_web_player_visible (Pro Studio cu)"
Assert-Count $app "{downloadPopup && (" 2 "App phai giu 2 cho ve popup HTML (cho Pro Studio)"
Brace-Balance $app "App.tsx"

# YouTubeHub.tsx
Assert-Count $hub "onStartYtDownload" 0 "YouTubeHub van con onStartYtDownload"
Assert-Count $hub "downloadFromEmbedded" 0 "YouTubeHub van con downloadFromEmbedded"
Assert-Count $hub "T\u1EA3i MP4" 0 "YouTubeHub van con nut Tai MP4"
Assert-Count $hub "T\u1EA3i Video MP4" 0 "YouTubeHub van con nut tai the video"
Assert-CountMin $hub "ytCornerDownloadBtn" 3 "YouTubeHub thieu ytCornerDownloadBtn"
Assert-Count $hub "yt_set_dl_btn" 1 "YouTubeHub thieu goi yt_set_dl_btn"
Assert-CountMin $hub "N\u00FAt t\u1EA3i" 1 "YouTubeHub thieu nut cong tac Nut tai"
Assert-Count $hub 'updateSection("downloads")' 1 "YouTubeHub doi so lan updateSection downloads"
Brace-Balance $hub "YouTubeHub.tsx"

# types
Assert-CountMin $types "ytCornerDownloadBtn" 1 "types thieu ytCornerDownloadBtn"

# Rust: khong duoc lam hong ham cu
Assert-CountMin $wp "pub fn open_web_player" 1 "web_player mat open_web_player"
Assert-CountMin $wp "pub fn close_web_player" 1 "web_player mat close_web_player"
Assert-CountMin $wp "pub fn set_web_player_visible" 1 "web_player mat set_web_player_visible"
Assert-CountMin $lib "yt_open_login_window" 2 "lib mat yt_open_login_window"
Assert-CountMin (Read-File $ytDlpRs) "yt_pick_folder" 1 "yt_dlp mat yt_pick_folder"
Assert-CountMin (Read-File $authRs) "open_login_window" 1 "auth mat open_login_window"

Write-Output "KIEM TRA DAT"

# ============================================================
# 8. Commit + push 1 lan (len 1.0.35)
# ============================================================
git add -A
git diff --cached --quiet
if ($LASTEXITCODE -eq 0) {
  Write-Output "KHONG CO THAY DOI MOI - bo qua commit/push (chay lai an toan)"
} else {
  git -c user.email="mio@local" -c user.name="MiO" commit -m "Nut tai goc video kieu Coc Coc: 1 nut duy nhat, tat duoc, mo cua so tai rieng" | Out-Null
  if ($LASTEXITCODE -ne 0) { throw "COMMIT THAT BAI" }
  git push origin main
  if ($LASTEXITCODE -ne 0) { throw "PUSH THAT BAI - kiem tra git remote / xung dot roi chay lai" }
  Write-Output "DA PUSH - ban tiep theo se la 1.0.35"
}
