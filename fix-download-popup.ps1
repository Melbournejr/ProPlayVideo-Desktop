$ErrorActionPreference = "Stop"

# --- Ly do loi truoc: paste truc tiep vao console lam bien $pv bi null,
# --- va .NET (ReadAllText/WriteAllText) dung thu muc C:\Users\luong thay vi repo.
# --- Ban nay chay duoi dang FILE .ps1, dung duong dan TUYET DOI, chay lai duoc
# --- (da sua roi thi tu bo qua, khong chen trung, khong throw vo co).
$repo = "E:\AI_Prorect\ProPlayVideo-Desktop"
if ($PSScriptRoot -and (Test-Path (Join-Path $PSScriptRoot "src-tauri/src/youtube/yt_dlp.rs"))) { $repo = $PSScriptRoot }
if (-not (Test-Path (Join-Path $repo "src-tauri/src/youtube/yt_dlp.rs"))) { throw "Khong thay repo o $repo - copy file .ps1 nay vao thu muc repo roi chay lai" }
Set-Location $repo
[Environment]::CurrentDirectory = $repo
Write-Host "Repo: $repo"
Write-Host "PS location: $(Get-Location)"
Write-Host ".NET cwd: $([Environment]::CurrentDirectory)"
git rev-parse --show-toplevel
git status --short

function Get-Lf([string]$s) { if ($null -eq $s) { return "" }; return $s.Replace("`r`n", "`n") }
function FullPath([string]$Rel) { return [IO.Path]::GetFullPath((Join-Path $repo $Rel)) }
function Write-Utf8NoBom([string]$Path, [string]$Content, [string]$Eol) {
  $c = Get-Lf $Content
  if ($Eol) { $c = $c.Replace("`n", $Eol) }
  $dir = [IO.Path]::GetDirectoryName($Path)
  if (-not (Test-Path $dir)) { throw "Khong co thu muc: $dir (file: $Path)" }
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
function Replace-Span([string]$Content, [string]$Start, [string]$End, [string]$New, [string]$Where) {
  $Content = Get-Lf $Content; $Start = Get-Lf $Start; $End = Get-Lf $End; $New = Get-Lf $New
  $si = $Content.IndexOf($Start, [StringComparison]::Ordinal)
  if ($si -lt 0) { throw "KHONG TIM THAY [$Where] start: $Start" }
  $ei = $Content.IndexOf($End, $si + $Start.Length, [StringComparison]::Ordinal)
  if ($ei -lt 0) { throw "KHONG TIM THAY [$Where] end: $End" }
  return $Content.Substring(0, $si) + $New + $Content.Substring($ei + $End.Length)
}
function Insert-After([string]$Content, [string]$Anchor, [string]$New, [string]$Where) {
  $Content = Get-Lf $Content; $Anchor = Get-Lf $Anchor; $New = Get-Lf $New
  $idx = $Content.IndexOf($Anchor, [StringComparison]::Ordinal)
  if ($idx -lt 0) { throw "KHONG TIM THAY [$Where]: $Anchor" }
  $pos = $idx + $Anchor.Length
  return $Content.Substring(0, $pos) + "`n" + $New + $Content.Substring($pos)
}
function Insert-Before([string]$Content, [string]$Anchor, [string]$New, [string]$Where) {
  $Content = Get-Lf $Content; $Anchor = Get-Lf $Anchor; $New = Get-Lf $New
  $idx = $Content.IndexOf($Anchor, [StringComparison]::Ordinal)
  if ($idx -lt 0) { throw "KHONG TIM THAY [$Where]: $Anchor" }
  return $Content.Substring(0, $idx) + $New + "`n" + $Content.Substring($idx)
}

# ---------- 1. Rust: yt_dlp.rs ----------
$ytPath = FullPath "src-tauri/src/youtube/yt_dlp.rs"
$ytFile = Read-Lf $ytPath
$yt = $ytFile.Content
if ([string]::IsNullOrEmpty($yt)) { throw "Doc yt_dlp.rs tra ve rong: $ytPath" }

if ($yt.Contains("out_dir_override")) {
  Write-Host "Bo qua mode parse - da co"
} else {
  $modeParse = @'
        let (mode_clean, out_dir_override) = match mode.split_once('|') {
            Some((m, d)) if !d.trim().is_empty() => (m.to_string(), Some(d.trim().to_string())),
            _ => (mode.clone(), None),
        };
        let mode = mode_clean;
'@
  $yt = Insert-After $yt '        let bin = yt_dlp_bin_path();' $modeParse 'yt_dlp mode parse'
}

if ($yt.Contains("pub fn yt_pick_folder")) {
  Write-Host "Bo qua yt_pick_folder - da co"
} else {
  $pickFolder = @'
#[tauri::command]
pub fn yt_pick_folder() -> Option<String> {
    use std::os::windows::process::CommandExt;
    let script = "Add-Type -AssemblyName System.Windows.Forms; $d = New-Object System.Windows.Forms.FolderBrowserDialog; $d.Description = 'Chon thu muc luu'; $d.ShowDialog() | Out-Null; $d.SelectedPath";
    let out = std::process::Command::new("powershell")
        .arg("-NoProfile")
        .arg("-Command")
        .arg(script)
        .creation_flags(0x08000000)
        .output()
        .ok()?;
    let s = String::from_utf8_lossy(&out.stdout).trim().to_string();
    if s.is_empty() {
        None
    } else {
        Some(s)
    }
}

'@
  $yt = Insert-Before $yt '    pub fn start_download(' $pickFolder 'yt_dlp yt_pick_folder'
}

if ($yt.Contains("let out_dir = out_dir_override")) {
  Write-Host "Bo qua out_dir - da co"
} else {
  $newOutDir = @'
            let out_dir = out_dir_override
                .filter(|s| !s.trim().is_empty())
                .map(std::path::PathBuf::from)
                .unwrap_or_else(download_dir);
            let _ = std::fs::create_dir_all(&out_dir);
'@
  $yt = Replace-Once $yt '            let out_dir = download_dir();' $newOutDir 'yt_dlp out_dir'
}

if ($yt.Contains("needs_ffmpeg_convert")) {
  Write-Host "Bo qua fmt_spec - da co"
} else {
  $newFmt = @'
            let mode_norm: &str = if mode.as_str() == "video_1080" { "video_1080_mp4" } else { mode.as_str() };
            let is_audio = mode_norm.starts_with("audio_");
            let audio_fmt = mode_norm.strip_prefix("audio_").unwrap_or("m4a");
            let needs_ffmpeg_convert = is_audio && audio_fmt != "m4a";
            if needs_ffmpeg_convert && !has_ff {
                mgr.update_dl(&id_clone, |t| {
                    t.status = "failed".to_string();
                    t.message = "Can ffmpeg de chuyen sang MP3/WAV/FLAC/Opus".to_string();
                    t.error = Some("ffmpeg missing".to_string());
                });
                return;
            }
            let mut extra_args: Vec<String> = Vec::new();
            let fmt_spec: String = if is_audio {
                if needs_ffmpeg_convert {
                    extra_args.push("--extract-audio".to_string());
                    extra_args.push("--audio-format".to_string());
                    extra_args.push(audio_fmt.to_string());
                    extra_args.push("--audio-quality".to_string());
                    extra_args.push(if audio_fmt == "mp3" { "320K".to_string() } else { "0".to_string() });
                    "bestaudio/bestaudio[ext=m4a]".to_string()
                } else {
                    "bestaudio[ext=m4a]/bestaudio".to_string()
                }
            } else {
                let rest = mode_norm.strip_prefix("video_").unwrap_or("best_mp4");
                let mut parts = rest.split('_');
                let res = parts.next().unwrap_or("best");
                let vext = parts.next().unwrap_or("mp4");
                let aext = if vext == "webm" { "webm" } else { "m4a" };
                if has_ff {
                    extra_args.push("--merge-output-format".to_string());
                    extra_args.push(vext.to_string());
                    if res == "best" {
                        format!("bestvideo[ext={vext}]+bestaudio[ext={aext}]/best[ext={vext}]/best")
                    } else {
                        format!("bestvideo[height<={res}][ext={vext}]+bestaudio[ext={aext}]/best[height<={res}][ext={vext}]/best")
                    }
                } else if res == "best" {
                    "best[ext=mp4]/best".to_string()
                } else {
                    format!("best[height<={res}][ext={vext}]/best[ext={vext}]/best")
                }
            };
'@
  $yt = Replace-Span $yt '            let fmt_spec = match mode.as_str() {' '            };' $newFmt 'yt_dlp fmt_spec'
}

if ($yt.Contains("fmt_spec.as_str()")) {
  Write-Host "Bo qua fmt arg - da co"
} else {
  $yt = Replace-Once $yt '                fmt_spec,' '                fmt_spec.as_str(),' 'yt_dlp fmt arg'
}

if ($yt.Contains("for a in &extra_args")) {
  Write-Host "Bo qua extra_args - da co"
} else {
  $yt = Insert-Before $yt '            if let Some(ref tmp_cookie) = cookie_guard.path {' '            for a in &extra_args { cmd.arg(a); }' 'yt_dlp extra_args'
}

if ($yt.Contains("out_dir.display()")) {
  Write-Host "Bo qua completed msg - da co"
} else {
  $vidIdx = $yt.IndexOf('Videos\\VideoPlayerPro', [StringComparison]::Ordinal)
  if ($vidIdx -lt 0) { throw "KHONG TIM THAY [yt_dlp completed msg]: Videos\\VideoPlayerPro" }
  $lineStart = $yt.LastIndexOf("`n", $vidIdx) + 1
  $lineEnd = $yt.IndexOf("`n", $vidIdx)
  if ($lineEnd -lt 0) { $lineEnd = $yt.Length }
  $newLine = '                    t.message = format!("T\u{1EA3}i xong v\u{00E0}o {}", out_dir.display());'
  $yt = $yt.Substring(0, $lineStart) + $newLine + $yt.Substring($lineEnd)
}
Write-Utf8NoBom $ytPath $yt $ytFile.Eol
Write-Host "OK yt_dlp.rs"

# ---------- 2. Rust: lib.rs ----------
$libPath = FullPath "src-tauri/src/lib.rs"
$libFile = Read-Lf $libPath
$lib = $libFile.Content
if ($lib.Contains("yt_pick_folder")) {
  Write-Host "Bo qua lib.rs - da co yt_pick_folder"
} else {
  $lib = Replace-Once $lib 'use youtube::yt_dlp::{YouTubeManager, YtDownloadTask, YtEngineStatus, YtResolvedVideo};' 'use youtube::yt_dlp::{yt_pick_folder, YouTubeManager, YtDownloadTask, YtEngineStatus, YtResolvedVideo};' 'lib import yt_pick_folder'
  $lib = Insert-Before $lib '        yt_start_download,' '        yt_pick_folder,' 'lib invoke yt_pick_folder'
  Write-Utf8NoBom $libPath $lib $libFile.Eol
}
Write-Host "OK lib.rs"

# ---------- 3. Frontend: DownloadPopup.tsx (ghi de moi lan, an toan) ----------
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
  { value: "best", label: "Tốt nhất" },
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
      ? "MP3 320kbps, chất lượng cao"
      : audioFormat === "wav"
        ? "WAV không nén, chất lượng gốc"
        : audioFormat === "flac"
          ? "FLAC lossless, chất lượng gốc"
          : audioFormat === "opus"
            ? "Opus chất lượng cao"
            : "M4A gốc, không convert";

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
            <div style={{ fontWeight: 700, fontSize: 15 }}>Tải xuống</div>
            <div style={{ fontSize: 12, color: "#aaa", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap", maxWidth: 420 }}>{title}</div>
          </div>
          <button style={btnStyle(false)} onClick={onClose}>
            <X size={16} />
          </button>
        </div>

        <div style={labelStyle}>Loại</div>
        <div style={{ display: "flex", gap: 8 }}>
          <button style={btnStyle(kind === "video")} onClick={() => setKind("video")}>Video</button>
          <button style={btnStyle(kind === "audio")} onClick={() => setKind("audio")}>Chỉ audio</button>
        </div>

        {kind === "video" && (
          <>
            <div style={labelStyle}>Độ phân giải</div>
            <div style={{ display: "flex", flexWrap: "wrap", gap: 6 }}>
              {RESOLUTIONS.map((r) => (
                <button key={r.value} style={btnStyle(resolution === r.value)} onClick={() => setResolution(r.value)}>{r.label}</button>
              ))}
            </div>
            <div style={labelStyle}>Định dạng video</div>
            <div style={{ display: "flex", gap: 6 }}>
              <button style={btnStyle(videoFormat === "mp4")} onClick={() => setVideoFormat("mp4")}>MP4</button>
              <button style={btnStyle(videoFormat === "webm")} onClick={() => setVideoFormat("webm")}>WebM</button>
            </div>
          </>
        )}

        {kind === "audio" && (
          <>
            <div style={labelStyle}>Định dạng audio — chất lượng cao</div>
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

        <div style={labelStyle}>Vị trí lưu</div>
        <div style={{ display: "flex", gap: 8, alignItems: "center" }}>
          <div style={{ flex: 1, minWidth: 0, fontSize: 12, background: "#111", padding: "8px 10px", borderRadius: 8, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
            {outDir || "Mặc định: Videos\\VideoPlayerPro"}
          </div>
          <button style={btnStyle(false)} onClick={pickFolder} disabled={picking}>
            <FolderOpen size={13} /> {picking ? "Đang chọn..." : "Chọn thư mục"}
          </button>
          {outDir && (
            <button style={btnStyle(false)} onClick={() => setOutDir("")}>Mặc định</button>
          )}
        </div>
        <div style={{ fontSize: 11, color: "#888", marginTop: 6 }}>Thư mục đã chọn sẽ được nhớ cho lần tải sau trên máy này.</div>

        <div style={{ display: "flex", justifyContent: "flex-end", gap: 8, marginTop: 16 }}>
          <button style={btnStyle(false)} onClick={onClose}>Hủy</button>
          <button style={{ ...btnStyle(true), background: "#2563eb", border: "1px solid #2563eb", display: "flex", alignItems: "center", gap: 6 }} onClick={handleConfirm}>
            <Download size={14} /> Tải xuống
          </button>
        </div>
      </div>
    </div>
  );
}
'@
Write-Utf8NoBom $popupPath $popup "`n"
Write-Host "OK DownloadPopup.tsx"

# ---------- 4. Frontend: PlayerView.tsx ----------
$pvPath = FullPath "src/components/PlayerView.tsx"
$pvFile = Read-Lf $pvPath
$pv = $pvFile.Content
if ([string]::IsNullOrEmpty($pv)) { throw "Doc PlayerView.tsx tra ve rong: $pvPath" }

if ($pv.Contains("DownloadPopup")) {
  Write-Host "Bo qua import DownloadPopup - da co"
} else {
  $pv = Insert-After $pv 'import { formatSec, SeekBar } from "./SeekBar";' 'import { DownloadPopup } from "./DownloadPopup";' 'PlayerView import popup'
}

if ($pv.Contains("showDownloadPopup")) {
  Write-Host "Bo qua popup state - da co"
} else {
  $pv = Insert-After $pv 'const lastSavedTick = useRef(0);' '  const [showDownloadPopup, setShowDownloadPopup] = useState(false);' 'PlayerView popup state'
}

if ($pv.Contains("setShowDownloadPopup(true)")) {
  Write-Host "Bo qua nut tai - da doi sang popup"
} else {
  $startMarker = '{onYtDownload && ('
  $si = $pv.IndexOf($startMarker, [StringComparison]::Ordinal)
  if ($si -lt 0) { throw "KHONG TIM THAY [PlayerView] download buttons: $startMarker" }
  $audioIdx = $pv.IndexOf('audio_m4a', $si, [StringComparison]::Ordinal)
  if ($audioIdx -lt 0) { throw "KHONG TIM THAY [PlayerView] audio_m4a" }
  $ei = $pv.IndexOf(')}', $audioIdx, [StringComparison]::Ordinal)
  if ($ei -lt 0) { throw "KHONG TIM THAY [PlayerView] ket thuc khoi download buttons" }
  $newBlock = @'
                {onYtDownload && (
                  <button
                    className="pill-btn"
                    style={{ height: 27, fontSize: 11 }}
                    onClick={() => {
                      setShowDownloadPopup(true);
                    }}
                  >
                    <Download size={12} />
                    <span>{"Tải xuống"}</span>
                  </button>
                )}
                {showDownloadPopup && ytSession && (
                  <DownloadPopup
                    title={ytSession.title}
                    onClose={() => setShowDownloadPopup(false)}
                    onConfirm={(mode, outDir) => {
                      const fullMode = outDir ? `${mode}|${outDir}` : mode;
                      onYtDownload?.(ytSession.webpageUrl, ytSession.title, fullMode);
                      setShowDownloadPopup(false);
                      setModal("none");
                      flashToast("Đã bắt đầu tải");
                    }}
                  />
                )}
'@
  $pv = $pv.Substring(0, $si) + (Get-Lf $newBlock) + $pv.Substring($ei + 2)
}
Write-Utf8NoBom $pvPath $pv $pvFile.Eol
Write-Host "OK PlayerView.tsx"

# ---------- 5. Commit + push ----------
git add -A
git status --short
git commit -m "Download popup: chon do phan giai, dinh dang MP4 WebM MP3 WAV M4A FLAC Opus, chon thu muc luu"
if ($LASTEXITCODE -ne 0) { Write-Host "Commit khong co gi moi (co the da commit truoc do), tiep tuc push" }
git push origin main
Write-Host "XONG - cho GitHub Actions build MSI + OTA roi test."
