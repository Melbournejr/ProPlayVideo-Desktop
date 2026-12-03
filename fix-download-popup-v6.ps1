$ErrorActionPreference = "Stop"

# FIX V6 - Bam tai YouTube thoat ve tab YouTube ban dau.
# NGUYEN NHAN (doc tu YouTubeHub.tsx that):
# - Nut "Tai MP4" khi dang xem video (downloadFromEmbedded) sau await onStartYtDownload
#   goi tiep: await closeEmbeddedWebView() + updateSection("downloads")
#   => dong trinh phat, nhay sang muc Tai YT.
# - Nut tai tren the video (danh sach) cung goi updateSection("downloads") ngay sau do.
# - Tu v4, onStartYtDownload chi MO popup roi tra ve ngay (chua tai that), nen 2 lenh
#   tren chay NGAY LAP TUC, truoc ca khi may bam xac nhan trong popup.
# FIX: chi mo popup, o yen man hinh xem video. Khong dong embed, khong doi section.
# Thong bao tai xong KHONG can them: App san co refreshYtDownloads poll yt_list_downloads
# va showToast "Tai xong video YouTube!" (toast co dinh, zIndex 130, hien ca khi dang xem video).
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

# ---------- 0. App phai dang o trang thai v5 (popup o App root) ----------
$appCheck = [System.IO.File]::ReadAllText((FullPath "src/App.tsx"))
if (-not $appCheck.Contains("doYtDownload")) { throw "App.tsx chua co doYtDownload - chay fix-download-popup-v4.ps1 roi fix-download-popup-v5.ps1 truoc" }
if (-not $appCheck.Contains("{downloadPopup && (")) { throw "App.tsx chua render downloadPopup - chay v4 roi v5 truoc" }
if (-not $appCheck.Contains("T\u1EA3i xong video YouTube")) { throw "App.tsx thieu toast bao tai xong - file App goc da doi, dung chay tiep" }
Write-Host "OK App dang o trang thai v5, co san toast bao tai xong"

# ---------- 1. YouTubeHub: bo dong embed + doi section khi bam tai ----------
$hubPath = FullPath "src/components/YouTubeHub.tsx"
$hubFile = Read-Lf $hubPath
$hub = $hubFile.Content
if ([string]::IsNullOrEmpty($hub)) { throw "Doc YouTubeHub.tsx tra ve rong: $hubPath" }
if (-not $hub.Contains("downloadFromEmbedded")) { throw "YouTubeHub.tsx khong co downloadFromEmbedded - file goc da doi, dung chay tiep" }

# 1a. Nut "Tai MP4" khi dang xem video: chi mo popup, khong dong embed, khong doi section
$oldEmbed = @'
      await onStartYtDownload(liveUrl, embedSession.title, "video_1080");
      await closeEmbeddedWebView();
      updateSection("downloads");
      flashMsg("\u0110\u00E3 th\u00EAm v\u00E0o h\u00E0ng \u0111\u1EE3i t\u1EA3i YouTube");
'@
$newEmbed = @'
      await onStartYtDownload(liveUrl, embedSession.title, "video_1080");
      flashMsg("\u0110\u00E3 m\u1EDF c\u1EEDa s\u1ED5 t\u1EA3i \u2014 video v\u1EABn \u0111ang ph\u00E1t");
'@
$r1 = Replace-ExactOnce $hub $oldEmbed $newEmbed "nut Tai MP4 trong man hinh xem video"
$hub = $r1.Content
if ($r1.Skipped) { Write-Host "Bo qua - nut Tai MP4 da sua roi" } else { Write-Host "OK Nut Tai MP4: khong dong video, khong doi section nua" }

# 1b. Nut tai tren the video (danh sach): chi mo popup, khong doi sang muc Tai YT
$oldCard = @'
                                await onStartYtDownload(v.url, v.title, "video_1080");
                                updateSection("downloads");
                                flashMsg("\u0110\u00E3 th\u00EAm v\u00E0o h\u00E0ng \u0111\u1EE3i t\u1EA3i YouTube");
'@
$newCard = @'
                                await onStartYtDownload(v.url, v.title, "video_1080");
                                flashMsg("\u0110\u00E3 m\u1EDF c\u1EEDa s\u1ED5 t\u1EA3i video");
'@
$r2 = Replace-ExactOnce $hub $oldCard $newCard "nut tai tren the video"
$hub = $r2.Content
if ($r2.Skipped) { Write-Host "Bo qua - nut tai tren the video da sua roi" } else { Write-Host "OK Nut tai tren the video: khong doi sang muc Tai YT nua" }

Write-Utf8NoBom $hubPath $hub $hubFile.Eol

# ---------- 2. Kiem tra truoc khi push ----------
$hub2 = [System.IO.File]::ReadAllText($hubPath)
$app2 = [System.IO.File]::ReadAllText((FullPath "src/App.tsx"))
$dlCount = Count-Occ $hub2 'updateSection("downloads")'
if ($dlCount -ne 1) { throw "KIEM TRA FAIL: updateSection(downloads) con $dlCount lan, phai dung 1 lan (nut tab Tai YT)" }
$closeCount = Count-Occ $hub2 "closeEmbeddedWebView()"
if ($closeCount -ne 1) { throw "KIEM TRA FAIL: closeEmbeddedWebView() con $closeCount lan, phai dung 1 lan (chi sang Pro Studio moi dong embed)" }
$closeRefCount = Count-Occ $hub2 "onClick={closeEmbeddedWebView}"
if ($closeRefCount -ne 2) { throw "KIEM TRA FAIL: nut Quay lai / X mat lenh dong video ($closeRefCount lan, phai 2 lan)" }
if ($hub2.Contains("downloadFromEmbedded") -and ($hub2.Contains("await closeEmbeddedWebView();`n      updateSection"))) { throw "KIEM TRA FAIL: downloadFromEmbedded van dong video" }
if (-not $hub2.Contains("await onStartYtDownload(liveUrl, embedSession.title")) { throw "KIEM TRA FAIL: downloadFromEmbedded mat lenh mo popup" }
if (-not $hub2.Contains("await onStartYtDownload(v.url, v.title")) { throw "KIEM TRA FAIL: nut tai tren the video mat lenh mo popup" }
if (-not $app2.Contains("doYtDownload")) { throw "KIEM TRA FAIL: App thieu doYtDownload" }
if (-not $app2.Contains("{downloadPopup && (")) { throw "KIEM TRA FAIL: App thieu render downloadPopup" }
Write-Host "KIEM TRA DAT: tai xong van o man hinh xem video, toast App bao tai xong"

# ---------- 3. Push 1 lan (workflow tu tang version: lan nay la v1.0.34) ----------
git add -A
git status --short
git commit -m "Tai YouTube khong thoat video: bo close embed + doi tab downloads, bao tai xong bang toast App"
if ($LASTEXITCODE -ne 0) { Write-Host "Commit khong co gi moi, tiep tuc push" }
git push origin main
Write-Host "XONG - cho GitHub Actions build (se la v1.0.34) roi OTA len may."
