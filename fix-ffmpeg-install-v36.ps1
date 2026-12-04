$ErrorActionPreference = "Stop"

# FIX V36 - Cai FFmpeg trong app (phuong an A, Luxc duyet 3/12).
# NGUYEN NHAN (doc tu code that + anh Luxc gui):
# - May Luxc khong co ffmpeg: tai MP3/WAV/FLAC/Opus deu can ffmpeg de convert,
#   backend bao loi dung nhu anh. Chi M4A tai thang duoc.
# - check_ffmpeg_available() (yt_dlp.rs) tim ffmpeg.exe o thu muc bin cua app truoc,
#   roi moi tim ffmpeg tren PATH. Nen chi can tai ffmpeg.exe ve dung thu muc bin
#   la xong, khong can chinh PATH, khong can khoi dong lai app.
# FIX (1 file, 1 push -> v1.0.36):
# - Rust: lenh moi yt_install_ffmpeg, tai ffmpeg-release-essentials.zip cua gyan.dev
#   (~110MB, 1 lan duy nhat) ve bin/, giai nen bang Expand-Archive (giong cach tai
#   Deno san co), tim ffmpeg.exe trong thu muc giai nen (ten thu muc co version nen
#   tim de quy, khong ghi cung), copy ve bin/ffmpeg.exe, chay thu -version de kiem
#   tra. Dung chung co che tien trinh engine.updating/percent/message nen UI san co
#   tu poll tien do, khong can them kenh tien do moi.
# - YouTubeHub: nut "Cai FFmpeg" ngay dong "Che do gon (MP4 truc tiep & am thanh
#   M4A)" o muc Tai YT; sua toast poll de khong bao nham "Da cai xong yt-dlp" khi
#   vua cai FFmpeg.
# - DownloadPopup: tu goi yt_get_engine_status khi mo; neu chon audio khac M4A ma
#   may chua co FFmpeg thi hien canh bao + nut "Cai FFmpeg ngay", poll trang thai
#   den khi cai xong roi moi bao xong.
# KHONG DUNG GITHUB: script nay lam tren code that da co (v1.0.35), chi can chay
# tren may Luxc, khong can keo code tu GitHub.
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
function Count-Occ([string]$Hay, [string]$Needle) {
  if ([string]::IsNullOrEmpty($Needle)) { return 0 }
  return ((($Hay.Split(@($Needle), [System.StringSplitOptions]::None)).Count) - 1)
}
function Replace-ExactOnce([string]$Hay, [string]$Old, [string]$New, [string]$What) {
  $n = Count-Occ $Hay $Old
  if ($n -eq 0) {
    if ((Count-Occ $Hay $New) -ge 1) { return @{ Content = $Hay; Skipped = $true } }
    throw "Khong tim thay khoi can sua ($What) - file goc da doi, dung chay tiep"
  }
  if ($n -gt 1) { throw "Khoi can sua xuat hien $n lan ($What) - khong dam sua mo, dung chay tiep" }
  $i = $Hay.IndexOf($Old, [System.StringComparison]::Ordinal)
  return @{ Content = ($Hay.Substring(0, $i) + $New + $Hay.Substring($i + $Old.Length)); Skipped = $false }
}
function Count-Sub([string]$text, [string]$sub) {
  if ([string]::IsNullOrEmpty($sub)) { return 0 }
  return ([regex]::Matches($text, [regex]::Escape($sub))).Count
}
function Brace-Balance([string]$text, [string]$what) {
  $o = Count-Sub $text "{"
  $c = Count-Sub $text "}"
  if ($o -ne $c) { throw "KIEM TRA FAIL: $what lech dau ngoac {=$o }=$c" }
}

# ---------- 0. Repo phai dang o trang thai v1.0.35 (da chay fix-download-corner-v35) ----------
$hubCheck = [System.IO.File]::ReadAllText((FullPath "src/components/YouTubeHub.tsx"))
if (-not $hubCheck.Contains("N\u00FAt t\u1EA3i")) { throw "Repo chua o trang thai v1.0.35 (thieu cong tac Nut tai goc video) - chay fix-download-corner-v35.ps1 truoc" }
$libCheck = [System.IO.File]::ReadAllText((FullPath "src-tauri/src/lib.rs"))
if (-not $libCheck.Contains("yt_open_download_window,")) { throw "Repo chua o trang thai v1.0.35 (thieu lenh cua so tai rieng) - chay fix-download-corner-v35.ps1 truoc" }
if ($libCheck.Contains("yt_install_ffmpeg")) { throw "Repo da co yt_install_ffmpeg roi - khong chay lai file nay" }
Write-Host "OK Repo dang o v1.0.35, chua co cai FFmpeg"

# ---------- 1. Rust: yt_dlp.rs - ham tim file + install_ffmpeg ----------
$ytPath = FullPath "src-tauri/src/youtube/yt_dlp.rs"
$ytFile = Read-Lf $ytPath
$yt = $ytFile.Content

$oldR1 = @'
fn apply_mirror(url: &str, mirror_index: u8) -> String {
'@
$newR1 = @'
fn find_file_recursive(dir: &Path, name: &str) -> Option<PathBuf> {
    let entries = std::fs::read_dir(dir).ok()?;
    for entry in entries.flatten() {
        let path = entry.path();
        if path.is_dir() {
            if let Some(found) = find_file_recursive(&path, name) {
                return Some(found);
            }
        } else if path.file_name().and_then(|n| n.to_str()) == Some(name) {
            return Some(path);
        }
    }
    None
}

fn apply_mirror(url: &str, mirror_index: u8) -> String {
'@
$r = Replace-ExactOnce $yt $oldR1 $newR1 "yt_dlp ham tim file de quy"
$yt = $r.Content
if ($r.Skipped) { Write-Host "Bo qua - da co ham find_file_recursive" } else { Write-Host "OK yt_dlp: ham find_file_recursive" }

$oldR2 = @'
        Ok(())
    }

    async fn download_to_file(
'@
$newR2 = @'
        Ok(())
    }

    pub fn install_ffmpeg(&self) -> Result<(), String> {
        {
            let mut eng = self.engine.lock().unwrap();
            if eng.updating {
                return Err("\u{0110}ang t\u{1EA3}i yt-dlp / FFmpeg, \u{0111}\u{1EE3}i xong r\u{1ED3}i th\u{1EED} l\u{1EA1}i".to_string());
            }
            eng.updating = true;
            eng.percent = 0;
            eng.cached_ffmpeg = None;
            eng.message = "\u{0110}ang t\u{1EA3}i FFmpeg (~110MB, 1 l\u{1EA7}n duy nh\u{1EA5}t)...".to_string();
        }

        let mgr = self.clone();
        tauri::async_runtime::spawn(async move {
            let res = mgr.run_install_ffmpeg().await;
            let mut eng = mgr.engine.lock().unwrap();
            eng.updating = false;
            match res {
                Ok(()) => {
                    eng.percent = 100;
                    eng.cached_ffmpeg = Some(true);
                    eng.message = "\u{0110}\u00E3 c\u00E0i FFmpeg xong \u{2014} t\u{1EA3}i MP3/WAV/FLAC/Opus \u{0111}\u01B0\u{1EE3}c r\u{1ED3}i".to_string();
                }
                Err(err) => {
                    eng.cached_ffmpeg = None;
                    eng.message = format!("L\u{1ED7}i c\u00E0i FFmpeg: {err}");
                }
            }
        });
        Ok(())
    }

    async fn run_install_ffmpeg(&self) -> Result<(), String> {
        #[cfg(not(target_os = "windows"))]
        return Err("Ch\u{1EC9} h\u{1ED7} tr\u{1EE3} c\u00E0i FFmpeg t\u{1EF1} \u{0111}\u{1ED9}ng tr\u00EAn Windows".to_string());
        #[cfg(target_os = "windows")]
        {
            let bin_dir = app_data_dir().join("bin");
            let _ = std::fs::create_dir_all(&bin_dir);
            let zip_path = bin_dir.join("ffmpeg.zip");
            let url = "https://www.gyan.dev/ffmpeg/builds/ffmpeg-release-essentials.zip";
            self.download_to_file(url, &zip_path, "FFmpeg", 0, 80)
                .await?;

            if let Ok(mut eng) = self.engine.lock() {
                eng.percent = 85;
                eng.message = "\u{0110}ang gi\u{1EA3}i n\u00E9n FFmpeg...".to_string();
            }

            let extract_dir = bin_dir.join("ffmpeg_tmp");
            let _ = std::fs::remove_dir_all(&extract_dir);
            let _ = std::fs::create_dir_all(&extract_dir);
            let z_esc = zip_path.to_string_lossy().replace('\'', "''");
            let d_esc = extract_dir.to_string_lossy().replace('\'', "''");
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
            if !unzip_ok {
                let _ = std::fs::remove_dir_all(&extract_dir);
                return Err("Gi\u{1EA3}i n\u00E9n ffmpeg.zip th\u{1EA5}t b\u{1EA1}i".to_string());
            }
            let found = find_file_recursive(&extract_dir, "ffmpeg.exe").ok_or_else(|| {
                let _ = std::fs::remove_dir_all(&extract_dir);
                "Kh\u00F4ng t\u00ECm th\u{1EA5}y ffmpeg.exe trong file t\u{1EA3}i v\u{1EC1}".to_string()
            })?;
            let target = bin_dir.join("ffmpeg.exe");
            std::fs::copy(&found, &target).map_err(|e| e.to_string())?;
            let _ = std::fs::remove_dir_all(&extract_dir);

            if let Ok(mut eng) = self.engine.lock() {
                eng.percent = 95;
                eng.message = "\u{0110}ang ki\u{1EC3}m tra FFmpeg...".to_string();
            }
            let target_check = target.clone();
            let ok = tauri::async_runtime::spawn_blocking(move || {
                new_hidden_command(&target_check)
                    .arg("-version")
                    .stdout(Stdio::null())
                    .stderr(Stdio::null())
                    .status()
                    .map(|s| s.success())
                    .unwrap_or(false)
            })
            .await
            .unwrap_or(false);
            if !ok {
                return Err("ffmpeg.exe t\u{1EA3}i v\u{1EC1} nh\u{01B0}ng ch\u{1EA1}y th\u{1EED} th\u{1EA5}t b\u{1EA1}i".to_string());
            }
            Ok(())
        }
    }

    async fn download_to_file(
'@
$r = Replace-ExactOnce $yt $oldR2 $newR2 "yt_dlp install_ffmpeg + run_install_ffmpeg"
$yt = $r.Content
if ($r.Skipped) { Write-Host "Bo qua - da co install_ffmpeg" } else { Write-Host "OK yt_dlp: install_ffmpeg + run_install_ffmpeg" }

Write-Utf8NoBom $ytPath $yt $ytFile.Eol

# ---------- 2. Rust: lib.rs - lenh yt_install_ffmpeg + dang ky ----------
$libPath = FullPath "src-tauri/src/lib.rs"
$libFile = Read-Lf $libPath
$lib = $libFile.Content

$oldL1 = @'
#[tauri::command]
fn yt_install_or_update_engine(
    yt: State<'_, YouTubeManager>,
    mirror_index: u8,
) -> Result<(), String> {
    yt.install_or_update_engine(mirror_index)
}
'@
$newL1 = @'
#[tauri::command]
fn yt_install_or_update_engine(
    yt: State<'_, YouTubeManager>,
    mirror_index: u8,
) -> Result<(), String> {
    yt.install_or_update_engine(mirror_index)
}

#[tauri::command]
fn yt_install_ffmpeg(yt: State<'_, YouTubeManager>) -> Result<(), String> {
    yt.install_ffmpeg()
}
'@
$r = Replace-ExactOnce $lib $oldL1 $newL1 "lib lenh yt_install_ffmpeg"
$lib = $r.Content
if ($r.Skipped) { Write-Host "Bo qua - da co lenh yt_install_ffmpeg" } else { Write-Host "OK lib: lenh yt_install_ffmpeg" }

$oldL2 = @'
            yt_install_or_update_engine,
'@
$newL2 = @'
            yt_install_or_update_engine,
            yt_install_ffmpeg,
'@
$r = Replace-ExactOnce $lib $oldL2 $newL2 "lib dang ky yt_install_ffmpeg"
$lib = $r.Content
if ($r.Skipped) { Write-Host "Bo qua - da dang ky yt_install_ffmpeg" } else { Write-Host "OK lib: dang ky yt_install_ffmpeg" }

Write-Utf8NoBom $libPath $lib $libFile.Eol

# ---------- 3. YouTubeHub.tsx - nut Cai FFmpeg + sua toast poll ----------
$hubPath = FullPath "src/components/YouTubeHub.tsx"
$hubFile = Read-Lf $hubPath
$hub = $hubFile.Content

$oldH1 = @'
      if (st && !st.updating && st.installed) {
        flashMsg(`\u0110\u00E3 c\u00E0i xong yt-dlp ${st.version}`);
      }
'@
$newH1 = @'
      if (st && !st.updating && st.installed) {
        if (st.message.includes("FFmpeg")) {
          flashMsg("\u0110\u00E3 c\u00E0i xong FFmpeg \u2014 t\u1EA3i MP3/WAV/FLAC/Opus \u0111\u01B0\u1EE3c r\u1ED3i");
        } else {
          flashMsg(`\u0110\u00E3 c\u00E0i xong yt-dlp ${st.version}`);
        }
      }
'@
$r = Replace-ExactOnce $hub $oldH1 $newH1 "hub toast phan biet cai FFmpeg / cai yt-dlp"
$hub = $r.Content
if ($r.Skipped) { Write-Host "Bo qua - toast hub da sua roi" } else { Write-Host "OK hub: toast phan biet FFmpeg" }

$oldH2 = @'
            <span style={{ fontSize: 12, color: "var(--text-secondary)" }}>
              {`L\u01B0u t\u1EA1i Videos\\VideoPlayerPro \u2022 ${engine?.hasFfmpeg ? "C\u00F3 FFmpeg (H\u1ED7 tr\u1EE3 gh\u00E9p 1080p/4K)" : "Ch\u1EBF \u0111\u1ED9 g\u1ECDn (MP4 tr\u1EF1c ti\u1EBFp & \u00E2m thanh M4A)"}`}
            </span>
'@
$newH2 = @'
            <span style={{ fontSize: 12, color: "var(--text-secondary)" }}>
              {`L\u01B0u t\u1EA1i Videos\\VideoPlayerPro \u2022 ${engine?.hasFfmpeg ? "C\u00F3 FFmpeg (H\u1ED7 tr\u1EE3 gh\u00E9p 1080p/4K)" : "Ch\u1EBF \u0111\u1ED9 g\u1ECDn (MP4 tr\u1EF1c ti\u1EBFp & \u00E2m thanh M4A)"}`}
            </span>
            {engine && !engine.hasFfmpeg && (
              <button
                className="pill-btn"
                style={{ height: 30, fontSize: 11.5 }}
                disabled={engine.updating}
                title="T\u1EA3i FFmpeg (~110MB, 1 l\u1EA7n duy nh\u1EA5t) v\u1EC1 m\u00E1y \u0111\u1EC3 t\u1EA3i MP3/WAV/FLAC/Opus v\u00E0 gh\u00E9p 1080p/4K"
                onClick={async () => {
                  try {
                    await invoke("yt_install_ffmpeg");
                    await refreshEngine();
                  } catch (e) {
                    setErrMsg(String(e));
                  }
                }}
              >
                <Download size={12} />
                <span>{engine.updating ? `T\u1EA3i ${engine.percent}%` : "C\u00E0i FFmpeg (~110MB)"}</span>
              </button>
            )}
'@
$r = Replace-ExactOnce $hub $oldH2 $newH2 "hub nut Cai FFmpeg o muc Tai YT"
$hub = $r.Content
if ($r.Skipped) { Write-Host "Bo qua - da co nut Cai FFmpeg o hub" } else { Write-Host "OK hub: nut Cai FFmpeg" }

Write-Utf8NoBom $hubPath $hub $hubFile.Eol

# ---------- 4. DownloadPopup.tsx - canh bao + cai FFmpeg ngay trong popup ----------
$popPath = FullPath "src/components/DownloadPopup.tsx"
$popFile = Read-Lf $popPath
$pop = $popFile.Content

$oldP1 = @'
import { useState } from "react";
'@
$newP1 = @'
import { useEffect, useState } from "react";
'@
$r = Replace-ExactOnce $pop $oldP1 $newP1 "popup import useEffect"
$pop = $r.Content
if ($r.Skipped) { Write-Host "Bo qua - popup da import useEffect" } else { Write-Host "OK popup: import useEffect" }

$oldP2 = @'
  const [picking, setPicking] = useState(false);
'@
$newP2 = @'
  const [picking, setPicking] = useState(false);
  const [hasFfmpeg, setHasFfmpeg] = useState<boolean | null>(null);
  const [installingFfmpeg, setInstallingFfmpeg] = useState(false);
  const [ffmpegMsg, setFfmpegMsg] = useState("");
  const needsFfmpeg = kind === "audio" && audioFormat !== "m4a";

  useEffect(() => {
    invoke<{ hasFfmpeg: boolean }>("yt_get_engine_status")
      .then((st) => setHasFfmpeg(st.hasFfmpeg))
      .catch(() => setHasFfmpeg(null));
  }, []);

  useEffect(() => {
    if (!installingFfmpeg) return;
    const id = window.setInterval(async () => {
      try {
        const st = await invoke<{ hasFfmpeg: boolean; updating: boolean }>("yt_get_engine_status");
        if (!st.updating) {
          window.clearInterval(id);
          setHasFfmpeg(st.hasFfmpeg);
          setInstallingFfmpeg(false);
          setFfmpegMsg(
            st.hasFfmpeg
              ? "\u0110\u00E3 c\u00E0i FFmpeg xong \u2014 ch\u1ECDn MP3/WAV/FLAC/Opus t\u1EA3i lu\u00F4n \u0111\u01B0\u1EE3c."
              : "C\u00E0i xong nh\u01B0ng ch\u01B0a th\u1EA5y FFmpeg \u2014 th\u1EED \u0111\u00F3ng popup m\u1EDF l\u1EA1i."
          );
        }
      } catch {
        // \u0110ang c\u00E0i, c\u1EE9 poll ti\u1EBFp
      }
    }, 1000);
    return () => window.clearInterval(id);
  }, [installingFfmpeg]);
'@
$r = Replace-ExactOnce $pop $oldP2 $newP2 "popup state + poll trang thai FFmpeg"
$pop = $r.Content
if ($r.Skipped) { Write-Host "Bo qua - popup da co state FFmpeg" } else { Write-Host "OK popup: state + poll FFmpeg" }

$oldP3 = @'
            <div style={{ fontSize: 12, color: "#aaa", marginTop: 6 }}>{audioNote}</div>
'@
$newP3 = @'
            <div style={{ fontSize: 12, color: "#aaa", marginTop: 6 }}>{audioNote}</div>
            {needsFfmpeg && hasFfmpeg === false && (
              <div style={{ marginTop: 8, padding: "10px 12px", borderRadius: 8, background: "#3a2a12", border: "1px solid #8a6d1b", fontSize: 12 }}>
                <div>{"M\u00E1y ch\u01B0a c\u00F3 FFmpeg n\u00EAn ch\u01B0a t\u1EA3i \u0111\u01B0\u1EE3c MP3/WAV/FLAC/Opus (ch\u1EC9 M4A t\u1EA3i th\u1EB3ng \u0111\u01B0\u1EE3c)."}</div>
                <button
                  style={{ ...btnStyle(true), marginTop: 8, background: "#2563eb", border: "1px solid #2563eb" }}
                  disabled={installingFfmpeg}
                  onClick={async () => {
                    setFfmpegMsg("");
                    try {
                      await invoke("yt_install_ffmpeg");
                      setInstallingFfmpeg(true);
                    } catch (e) {
                      setFfmpegMsg(`L\u1ED7i c\u00E0i FFmpeg: ${String(e)}`);
                    }
                  }}
                >
                  {installingFfmpeg ? "\u0110ang t\u1EA3i FFmpeg (~110MB, 1 l\u1EA7n duy nh\u1EA5t)... \u0111\u1EC3 popup m\u1EDF, xong s\u1EBD b\u00E1o." : "C\u00E0i FFmpeg ngay (~110MB, 1 l\u1EA7n)"}
                </button>
                {ffmpegMsg && <div style={{ marginTop: 6, color: "#aaa" }}>{ffmpegMsg}</div>}
              </div>
            )}
'@
$r = Replace-ExactOnce $pop $oldP3 $newP3 "popup canh bao + nut Cai FFmpeg"
$pop = $r.Content
if ($r.Skipped) { Write-Host "Bo qua - popup da co canh bao FFmpeg" } else { Write-Host "OK popup: canh bao + nut Cai FFmpeg" }

Write-Utf8NoBom $popPath $pop $popFile.Eol

# ---------- 5. Kiem tra truoc khi push ----------
$yt2 = [System.IO.File]::ReadAllText($ytPath)
$lib2 = [System.IO.File]::ReadAllText($libPath)
$hub2 = [System.IO.File]::ReadAllText($hubPath)
$pop2 = [System.IO.File]::ReadAllText($popPath)
if ((Count-Occ $yt2 "pub fn install_ffmpeg") -ne 1) { throw "KIEM TRA FAIL: yt_dlp thieu install_ffmpeg" }
if ((Count-Occ $yt2 "async fn run_install_ffmpeg") -ne 1) { throw "KIEM TRA FAIL: yt_dlp thieu run_install_ffmpeg" }
if ((Count-Occ $yt2 "ffmpeg-release-essentials.zip") -ne 1) { throw "KIEM TRA FAIL: yt_dlp thieu URL gyan.dev" }
if ((Count-Occ $yt2 "find_file_recursive") -ne 3) { throw "KIEM TRA FAIL: yt_dlp find_file_recursive phai 3 lan (dinh nghia + de quy + goi)" }
if ((Count-Occ $lib2 "fn yt_install_ffmpeg") -ne 1) { throw "KIEM TRA FAIL: lib thieu fn yt_install_ffmpeg" }
if ((Count-Occ $lib2 "yt_install_ffmpeg,") -ne 1) { throw "KIEM TRA FAIL: lib chua dang ky yt_install_ffmpeg" }
if ((Count-Occ $hub2 "yt_install_ffmpeg") -ne 1) { throw "KIEM TRA FAIL: hub phai goi yt_install_ffmpeg dung 1 lan" }
if ((Count-Occ $pop2 "yt_install_ffmpeg") -ne 1) { throw "KIEM TRA FAIL: popup phai goi yt_install_ffmpeg dung 1 lan" }
if ((Count-Occ $pop2 "needsFfmpeg") -ne 2) { throw "KIEM TRA FAIL: popup needsFfmpeg phai 2 lan (dinh nghia + canh bao)" }
if (-not $pop2.Contains("useEffect, useState")) { throw "KIEM TRA FAIL: popup thieu import useEffect" }
if (-not $hub2.Contains("st.message.includes")) { throw "KIEM TRA FAIL: hub thieu sua toast phan biet FFmpeg" }
Brace-Balance $yt2 "yt_dlp.rs"
Brace-Balance $lib2 "lib.rs"
Brace-Balance $hub2 "YouTubeHub.tsx"
Brace-Balance $pop2 "DownloadPopup.tsx"
Write-Host "KIEM TRA DAT: cai FFmpeg trong app - nut o muc Tai YT + canh bao trong popup, tai 1 lan ~110MB"

# ---------- 6. Push 1 lan (workflow tu tang version: lan nay la v1.0.36) ----------
git add -A
git status --short
git commit -m "Cai FFmpeg trong app: nut Cai FFmpeg o muc Tai YT + canh bao trong popup, tai gyan essentials 1 lan"
if ($LASTEXITCODE -ne 0) { Write-Host "Commit khong co gi moi, tiep tuc push" }
git push origin main
Write-Host "XONG - cho GitHub Actions build (se la v1.0.36) roi OTA len may."
