$ErrorActionPreference = "Stop"

# FIX V4 - Popup len App root, chan CA 2 duong tai (PlayerView + YouTubeHub).
# Review tu file that (vpv-review.zip):
# - Workflow tu tang version theo run_number: 1.0.$runNum (run #32 => 1.0.32, run tiep => 1.0.33). Khong can tang tay.
# - Rust da dung sau v3: mode_clean dung trong start_download (d.1626), yt_pick_folder o cuoi file cap module (d.1818), build #32 xanh. Khong sua Rust.
# - Loi that: PlayerView chi la 1 trong 2 duong tai. App.tsx:1608 YouTubeHub onStartYtDownload={startYtDownload} goi thang invoke, khong qua popup.
#   Va popup cu nam trong {modal === "tools" && bottom-sheet maxHeight 410} (PlayerView d.1108), chi ton tai khi sheet mo + khi dang play.
# - DownloadPopup.tsx bi mojibake tieng Viet do ghi file UTF-8 khong dung. Ban nay viet lai bang \u escape nhu ca codebase.
# Cach sua: startYtDownload o App chi mo popup (state o App root); confirm moi goi invoke that. Render popup o ca 2 nhanh return cua App.
$repo = "E:\AI_Prorect\ProPlayVideo-Desktop"
if ($PSScriptRoot -and (Test-Path (Join-Path $PSScriptRoot "src/App.tsx"))) { $repo = $PSScriptRoot }
if (-not (Test-Path (Join-Path $repo "src/App.tsx"))) { throw "Khong thay repo o $repo - copy file .ps1 nay vao thu muc repo roi chay lai" }
Set-Location $repo
[Environment]::CurrentDirectory = $repo
Write-Host "Repo: $repo"
git status --short

function Get-Lf([string]$s) { if ($null -eq $s) { return "" }; return $s.Replace("`r`n", "`n") }
function FullPath([string]$Rel) { return [IO.Path]::GetFullPath((Join-Path $repo $Rel)) }
function Write-Utf8NoBom([string]$Path, [string]$Content, [string]$Eol) {
  $c = Get-Lf $Content
  if ($Eol) { $c = $c.Replace("`n", $Eol) }
  $utf8 = New-Object System.Text.UTF8Encoding($false)
  [System.IO.File]::WriteAllText($Path, $c, $utf8)
}
function Read-Lf([string]$Path) {
  if (-not (Test-Path $Path)) { throw "Khong thay file: $Path" }
  $raw = [System.IO.File]::ReadAllText($Path)
  if ([string]::IsNullOrEmpty($raw)) { throw "File rong: $Path" }
  $eol = if ($raw.Contains("`r`n")) { "`r`n" } else { "`n" }
  return @{ Content = (Get-Lf $raw); Eol = $eol }
}
function Replace-Once([string]$Content, [string]$Old, [string]$New, [string]$Where) {
  $Content = Get-Lf $Content; $Old = Get-Lf $Old; $New = Get-Lf $New
  $idx = $Content.IndexOf($Old, [StringComparison]::Ordinal)
  if ($idx -lt 0) { throw "KHONG TIM THAY [$Where]: $Old" }
  return $Content.Substring(0, $idx) + $New + $Content.Substring($idx + $Old.Length)
}
function Insert-After([string]$Content, [string]$Anchor, [string]$New, [string]$Where) {
  $Content = Get-Lf $Content; $Anchor = Get-Lf $Anchor; $New = Get-Lf $New
  $idx = $Content.IndexOf($Anchor, [StringComparison]::Ordinal)
  if ($idx -lt 0) { throw "KHONG TIM THAY [$Where]: $Anchor" }
  $pos = $idx + $Anchor.Length
  return $Content.Substring(0, $pos) + "`n" + $New + $Content.Substring($pos)
}
function Find-LineIndex([string[]]$Lines, [string]$Needle, [int]$From) {
  for ($i = $From; $i -lt $Lines.Count; $i++) {
    if ($Lines[$i].Contains($Needle)) { return $i }
  }
  return -1
}
function Replace-LineRange([string[]]$Lines, [int]$Start, [int]$End, [string[]]$NewLines) {
  $out = @()
  if ($Start -gt 0) { $out += $Lines[0..($Start - 1)] }
  $out += $NewLines
  if ($End + 1 -lt $Lines.Count) { $out += $Lines[($End + 1)..($Lines.Count - 1)] }
  return $out
}
function Insert-LinesAfter([string[]]$Lines, [int]$Idx, [string[]]$NewLines) {
  $out = @()
  $out += $Lines[0..$Idx]
  $out += $NewLines
  if ($Idx + 1 -lt $Lines.Count) { $out += $Lines[($Idx + 1)..($Lines.Count - 1)] }
  return $out
}

# ---------- 0. Kiem tra Rust van dung (khong sua) ----------
$ytCheck = Read-Lf (FullPath "src-tauri/src/youtube/yt_dlp.rs")
if (-not $ytCheck.Content.Contains("let (mode_clean, out_dir_override)")) { throw "Rust: thieu mode parse trong start_download - dung script lai, khong push" }
if (-not $ytCheck.Content.Contains("pub fn yt_pick_folder")) { throw "Rust: thieu yt_pick_folder - dung script lai, khong push" }
Write-Host "OK Rust: mode parse + yt_pick_folder da dung"

# ---------- 1. DownloadPopup.tsx viet lai bang \u escape (het mojibake) ----------
$popupPath = FullPath "src/components/DownloadPopup.tsx"
$popup = @'
import { useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { Download, FolderOpen, X } from "lucide-react";

type Props = {
  title: string;
  onClose: () => void;
  onConfirm: (mode: string, outDir: string) => void;
};

const RESOLUTIONS = [
  { value: "best", label: "T\u1ED1t nh\u1EA5t" },
  { value: "2160", label: "2160p (4K)" },
  { value: "1440", label: "1440p" },
  { value: "1080", label: "1080p" },
  { value: "720", label: "720p" },
  { value: "480", label: "480p" },
  { value: "360", label: "360p" },
];

export function DownloadPopup({ title, onClose, onConfirm }: Props) {
  const [kind, setKind] = useState<"video" | "audio">("video");
  const [resolution, setResolution] = useState("1080");
  const [videoFormat, setVideoFormat] = useState("mp4");
  const [audioFormat, setAudioFormat] = useState("mp3");
  const [outDir, setOutDir] = useState(() => {
    try {
      return localStorage.getItem("vpv_download_dir") || "";
    } catch {
      return "";
    }
  });
  const [picking, setPicking] = useState(false);

  const mode = kind === "video" ? `video_${resolution}_${videoFormat}` : `audio_${audioFormat}`;
  const audioNote =
    audioFormat === "mp3"
      ? "MP3 320kbps, ch\u1EA5t l\u01B0\u1EE3ng cao"
      : audioFormat === "wav"
        ? "WAV kh\u00F4ng n\u00E9n, ch\u1EA5t l\u01B0\u1EE3ng g\u1ED1c"
        : audioFormat === "flac"
          ? "FLAC lossless, ch\u1EA5t l\u01B0\u1EE3ng g\u1ED1c"
          : audioFormat === "opus"
            ? "Opus ch\u1EA5t l\u01B0\u1EE3ng cao"
            : "M4A g\u1ED1c, kh\u00F4ng convert";

  const btnStyle = (active: boolean) => ({
    padding: "6px 10px",
    borderRadius: 8,
    border: active ? "1px solid #4da3ff" : "1px solid #444",
    background: active ? "#1f3a5f" : "#2a2a2a",
    color: "#eee",
    cursor: "pointer",
    fontSize: 12,
  });
  const labelStyle = { fontSize: 12, color: "#aaa", margin: "12px 0 6px" };

  const pickFolder = async () => {
    setPicking(true);
    try {
      const picked = await invoke<string | null>("yt_pick_folder");
      if (picked) setOutDir(picked);
    } catch {
      // Huy chon hoac dialog loi: giu nguyen thu muc hien tai
    } finally {
      setPicking(false);
    }
  };

  const handleConfirm = () => {
    try {
      if (outDir) localStorage.setItem("vpv_download_dir", outDir);
      else localStorage.removeItem("vpv_download_dir");
    } catch {
      // ignore
    }
    onConfirm(mode, outDir);
  };

  return (
    <div
      style={{ position: "fixed", inset: 0, background: "rgba(0,0,0,0.65)", display: "flex", alignItems: "center", justifyContent: "center", zIndex: 9999 }}
      onClick={onClose}
    >
      <div
        style={{ width: 520, maxWidth: "92vw", background: "#1d1d1d", color: "#eee", borderRadius: 12, padding: 18, border: "1px solid #333", boxShadow: "0 12px 40px rgba(0,0,0,0.5)" }}
        onClick={(e) => e.stopPropagation()}
      >
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-start", gap: 10 }}>
          <div style={{ minWidth: 0 }}>
            <div style={{ fontWeight: 700, fontSize: 15 }}>{"T\u1EA3i xu\u1ED1ng"}</div>
            <div style={{ fontSize: 12, color: "#aaa", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap", maxWidth: 420 }}>{title}</div>
          </div>
          <button style={btnStyle(false)} onClick={onClose}>
            <X size={16} />
          </button>
        </div>

        <div style={labelStyle}>{"Lo\u1EA1i"}</div>
        <div style={{ display: "flex", gap: 8 }}>
          <button style={btnStyle(kind === "video")} onClick={() => setKind("video")}>Video</button>
          <button style={btnStyle(kind === "audio")} onClick={() => setKind("audio")}>{"Ch\u1EC9 audio"}</button>
        </div>

        {kind === "video" && (
          <>
            <div style={labelStyle}>{"\u0110\u1ED9 ph\u00E2n gi\u1EA3i"}</div>
            <div style={{ display: "flex", flexWrap: "wrap", gap: 6 }}>
              {RESOLUTIONS.map((r) => (
                <button key={r.value} style={btnStyle(resolution === r.value)} onClick={() => setResolution(r.value)}>{r.label}</button>
              ))}
            </div>
            <div style={labelStyle}>{"\u0110\u1ECBnh d\u1EA1ng video"}</div>
            <div style={{ display: "flex", gap: 6 }}>
              <button style={btnStyle(videoFormat === "mp4")} onClick={() => setVideoFormat("mp4")}>MP4</button>
              <button style={btnStyle(videoFormat === "webm")} onClick={() => setVideoFormat("webm")}>WebM</button>
            </div>
          </>
        )}

        {kind === "audio" && (
          <>
            <div style={labelStyle}>{"\u0110\u1ECBnh d\u1EA1ng audio \u2014 ch\u1EA5t l\u01B0\u1EE3ng cao"}</div>
            <div style={{ display: "flex", flexWrap: "wrap", gap: 6 }}>
              <button style={btnStyle(audioFormat === "mp3")} onClick={() => setAudioFormat("mp3")}>MP3 320kbps</button>
              <button style={btnStyle(audioFormat === "wav")} onClick={() => setAudioFormat("wav")}>WAV</button>
              <button style={btnStyle(audioFormat === "m4a")} onClick={() => setAudioFormat("m4a")}>M4A</button>
              <button style={btnStyle(audioFormat === "flac")} onClick={() => setAudioFormat("flac")}>FLAC</button>
              <button style={btnStyle(audioFormat === "opus")} onClick={() => setAudioFormat("opus")}>Opus</button>
            </div>
            <div style={{ fontSize: 12, color: "#aaa", marginTop: 6 }}>{audioNote}</div>
          </>
        )}

        <div style={labelStyle}>{"V\u1ECB tr\u00ED l\u01B0u"}</div>
        <div style={{ display: "flex", gap: 8, alignItems: "center" }}>
          <div style={{ flex: 1, minWidth: 0, fontSize: 12, background: "#111", padding: "8px 10px", borderRadius: 8, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
            {outDir || "M\u1EB7c \u0111\u1ECBnh: Videos\\VideoPlayerPro"}
          </div>
          <button style={btnStyle(false)} onClick={pickFolder} disabled={picking}>
            <FolderOpen size={13} /> {picking ? "\u0110ang ch\u1ECDn..." : "Ch\u1ECDn th\u01B0 m\u1EE5c"}
          </button>
          {outDir && (
            <button style={btnStyle(false)} onClick={() => setOutDir("")}>{"M\u1EB7c \u0111\u1ECBnh"}</button>
          )}
        </div>
        <div style={{ fontSize: 11, color: "#888", marginTop: 6 }}>{"Th\u01B0 m\u1EE5c \u0111\u00E3 ch\u1ECDn s\u1EBD \u0111\u01B0\u1EE3c nh\u1EDB cho l\u1EA7n t\u1EA3i sau tr\u00EAn m\u00E1y n\u00E0y."}</div>

        <div style={{ display: "flex", justifyContent: "flex-end", gap: 8, marginTop: 16 }}>
          <button style={btnStyle(false)} onClick={onClose}>{"H\u1EE7y"}</button>
          <button style={{ ...btnStyle(true), background: "#2563eb", border: "1px solid #2563eb", display: "flex", alignItems: "center", gap: 6 }} onClick={handleConfirm}>
            <Download size={14} /> {"T\u1EA3i xu\u1ED1ng"}
          </button>
        </div>
      </div>
    </div>
  );
}
'@
Write-Utf8NoBom $popupPath $popup "`n"
Write-Host "OK DownloadPopup.tsx (viet lai bang \u escape)"

# ---------- 2. App.tsx: startYtDownload chi mo popup, confirm moi tai that ----------
$appPath = FullPath "src/App.tsx"
$appFile = Read-Lf $appPath
$app = $appFile.Content
if ([string]::IsNullOrEmpty($app)) { throw "Doc App.tsx tra ve rong: $appPath" }

if (-not $app.Contains("DownloadPopup")) {
  $app = Insert-After $app 'import { PlayerView } from "./components/PlayerView";' 'import { DownloadPopup } from "./components/DownloadPopup";' 'App import DownloadPopup'
  Write-Host "OK App import DownloadPopup"
} else { Write-Host "Bo qua App import - da co" }

if ($app.Contains("doYtDownload")) {
  Write-Host "Bo qua startYtDownload - da doi sang mo popup"
} else {
  $lines = $app -split "`n"
  $sIdx = Find-LineIndex $lines "const startYtDownload = useCallback(" 0
  if ($sIdx -lt 0) { throw "KHONG TIM THAY [App] const startYtDownload = useCallback(" }
  $eIdx = -1
  for ($i = $sIdx; $i -lt $lines.Count; $i++) {
    if ($lines[$i].Trim() -eq ");") { $eIdx = $i; break }
  }
  if ($eIdx -lt 0) { throw "KHONG TIM THAY [App] ket thuc startYtDownload" }
  $newBlock = @'
  const [downloadPopup, setDownloadPopup] = useState<{ url: string; title: string } | null>(null);
  const doYtDownload = useCallback(
    async (url: string, title: string, mode: string) => {
      await invoke<string>("yt_start_download", {
        url,
        title,
        mode,
        incognito: stateRef.current.ytIncognitoDownload
      });
      refreshYtDownloads();
    },
    [refreshYtDownloads]
  );
  const startYtDownload = useCallback(
    async (url: string, title: string, _mode: string) => {
      void _mode;
      setDownloadPopup({ url, title });
    },
    []
  );
'@
  $newLines = (Get-Lf $newBlock) -split "`n"
  $lines = Replace-LineRange $lines $sIdx $eIdx $newLines
  $app = ($lines -join "`n")
  Write-Host "OK App startYtDownload -> mo popup"
}

# Render popup o ca 2 nhanh return cua App (playerSession + main), ngay sau ResizeHandles dau tien cua moi nhanh
if ($app.Contains("{downloadPopup && (")) {
  Write-Host "Bo qua render popup o App - da co"
} else {
  $popupJsx = @'
        {downloadPopup && (
          <DownloadPopup
            title={downloadPopup.title}
            onClose={() => setDownloadPopup(null)}
            onConfirm={(mode, outDir) => {
              const fullMode = outDir ? `${mode}|${outDir}` : mode;
              const target = downloadPopup;
              setDownloadPopup(null);
              doYtDownload(target.url, target.title, fullMode).catch(() => {});
            }}
          />
        )}
'@
  $popupLines = (Get-Lf $popupJsx) -split "`n"
  $lines = $app -split "`n"
  # Nhanh 2 truoc (de chi so dong nhanh 1 khong lech): ResizeHandles thu 2
  $rAll = @()
  for ($i = 0; $i -lt $lines.Count; $i++) {
    if ($lines[$i].Contains("<ResizeHandles disabled={isMaximized} />")) { $rAll += $i }
  }
  if ($rAll.Count -lt 2) { throw "KHONG TIM THAY [App] 2 cho ResizeHandles, chi thay $($rAll.Count)" }
  $lines = Insert-LinesAfter $lines $rAll[1] $popupLines
  # Nhanh 1: tim ResizeHandles dau tien sau 'if (playerSession)' trong $lines DA CO popup nhanh 2
  # (khong split lai $app, khong thi mat phan vua chen)
  $pIdx = Find-LineIndex $lines "if (playerSession) {" 0
  if ($pIdx -lt 0) { throw "KHONG TIM THAY [App] if (playerSession)" }
  $r1 = Find-LineIndex $lines "<ResizeHandles disabled={isMaximized} />" $pIdx
  if ($r1 -lt 0) { throw "KHONG TIM THAY [App] ResizeHandles nhanh player" }
  $lines = Insert-LinesAfter $lines $r1 $popupLines
  $app = ($lines -join "`n")
  Write-Host "OK App render popup o ca 2 nhanh"
}
Write-Utf8NoBom $appPath $app $appFile.Eol
Write-Host "OK App.tsx"

# ---------- 3. PlayerView.tsx: go popup long trong tools sheet, chi con nut mo popup o App ----------
$pvPath = FullPath "src/components/PlayerView.tsx"
$pvFile = Read-Lf $pvPath
$pv = $pvFile.Content
if ([string]::IsNullOrEmpty($pv)) { throw "Doc PlayerView.tsx tra ve rong: $pvPath" }

$pvLines = $pv -split "`n"
$changed = $false
$impIdx = Find-LineIndex $pvLines 'import { DownloadPopup } from "./DownloadPopup";' 0
if ($impIdx -ge 0) {
  $pvLines = Replace-LineRange $pvLines $impIdx $impIdx @()
  $changed = $true
  Write-Host "OK PlayerView go import DownloadPopup"
}
$stIdx = Find-LineIndex $pvLines "const [showDownloadPopup, setShowDownloadPopup] = useState(false);" 0
if ($stIdx -ge 0) {
  $pvLines = Replace-LineRange $pvLines $stIdx $stIdx @()
  $changed = $true
  Write-Host "OK PlayerView go state showDownloadPopup"
}
$pv = ($pvLines -join "`n")
if ($pv.Contains("{showDownloadPopup &&")) {
  $startMarker = '{onYtDownload && ('
  $si = $pv.IndexOf($startMarker, [StringComparison]::Ordinal)
  if ($si -lt 0) { throw "KHONG TIM THAY [PlayerView] download buttons: $startMarker" }
  $popIdx = $pv.IndexOf('{showDownloadPopup', $si, [StringComparison]::Ordinal)
  if ($popIdx -lt 0) { throw "KHONG TIM THAY [PlayerView] showDownloadPopup block" }
  $ei = $pv.IndexOf(')}', $popIdx, [StringComparison]::Ordinal)
  if ($ei -lt 0) { throw "KHONG TIM THAY [PlayerView] ket thuc khoi DownloadPopup" }
  $newBlock = @'
                {onYtDownload && (
                  <button
                    className="pill-btn"
                    style={{ height: 27, fontSize: 11 }}
                    onClick={() => {
                      onYtDownload(ytSession.webpageUrl, ytSession.title, "video_1080");
                    }}
                  >
                    <Download size={12} />
                    <span>{"T\u1EA3i xu\u1ED1ng"}</span>
                  </button>
                )}
'@
  $pv = $pv.Substring(0, $si) + (Get-Lf $newBlock) + $pv.Substring($ei + 2)
  Write-Host "OK PlayerView nut tai -> goi App mo popup"
} else {
  Write-Host "Bo qua PlayerView nut tai - khong con popup long"
}
Write-Utf8NoBom $pvPath $pv $pvFile.Eol
Write-Host "OK PlayerView.tsx"

# ---------- 4. Kiem tra truoc khi push (khong dat thi dung, khong commit) ----------
$app2 = [System.IO.File]::ReadAllText($appPath)
$pv2 = [System.IO.File]::ReadAllText($pvPath)
$pop2 = [System.IO.File]::ReadAllText($popupPath)
if (-not $app2.Contains("doYtDownload")) { throw "KIEM TRA FAIL: App thieu doYtDownload" }
if (-not $app2.Contains("{downloadPopup && (")) { throw "KIEM TRA FAIL: App thieu render downloadPopup" }
if ($pv2.Contains("showDownloadPopup") -or $pv2.Contains("DownloadPopup")) { throw "KIEM TRA FAIL: PlayerView van con DownloadPopup long" }
if ($pop2.Contains("Tá»")) { throw "KIEM TRA FAIL: DownloadPopup van mojibake" }
if (-not $pop2.Contains("yt_pick_folder")) { throw "KIEM TRA FAIL: DownloadPopup thieu yt_pick_folder" }
Write-Host "KIEM TRA DAT: popup o App root, PlayerView sach, khong mojibake"

# ---------- 5. Push 1 lan (workflow tu tang version theo run_number: lan nay la v1.0.33) ----------
git add -A
git status --short
git commit -m "Download popup len App root: chan ca PlayerView va YouTubeHub, sua mojibake"
if ($LASTEXITCODE -ne 0) { Write-Host "Commit khong co gi moi, tiep tuc push" }
git push origin main
Write-Host "XONG - cho GitHub Actions build (se la v1.0.33) roi OTA len may."
