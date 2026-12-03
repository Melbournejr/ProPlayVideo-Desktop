$ErrorActionPreference = "Stop"

# FIX V5 - Sua loi v4 de lai: verification v4 da dung, no chan truoc khi push nen repo chua push ban hong.
# Nguyen nhan: v4 tim ')}' dau tien sau {showDownloadPopup de cat khoi popup,
# nhung ')}' dau tien lai nam trong onClose={() => setShowDownloadPopup(false)}
# nen con sot doan onConfirm... /> )} o PlayerView.tsx.
# Ban nay go sot doan do theo DONG (khong tim ')}' nua), kiem tra lai, roi push 1 lan.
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

# ---------- 0. App + Popup phai da xong tu v4 (anh chup da hien OK) ----------
$appCheck = [System.IO.File]::ReadAllText((FullPath "src/App.tsx"))
if (-not $appCheck.Contains("doYtDownload")) { throw "App.tsx chua co doYtDownload - chay lai fix-download-popup-v4.ps1 truoc roi moi chay file nay" }
if (-not $appCheck.Contains("{downloadPopup && (")) { throw "App.tsx chua render downloadPopup - chay lai fix-download-popup-v4.ps1 truoc" }
$popCheck = [System.IO.File]::ReadAllText((FullPath "src/components/DownloadPopup.tsx"))
if ($popCheck.Contains("Tá»")) { throw "DownloadPopup.tsx van mojibake - chay lai fix-download-popup-v4.ps1 truoc" }
Write-Host "OK App + DownloadPopup da xong tu v4"

# ---------- 1. PlayerView: go doan sot onConfirm... /> )} theo dong ----------
$pvPath = FullPath "src/components/PlayerView.tsx"
$pvFile = Read-Lf $pvPath
$pv = $pvFile.Content
if ([string]::IsNullOrEmpty($pv)) { throw "Doc PlayerView.tsx tra ve rong: $pvPath" }

$lines = $pv -split "`n"
$start = Find-LineIndex $lines "onConfirm={(mode, outDir) => {" 0
if ($start -lt 0) {
  if ($pv.Contains("showDownloadPopup") -or $pv.Contains("DownloadPopup")) {
    Write-Host "Con sot nhung khong thay onConfirm - in cac dong con lai de xem:"
    for ($i = 0; $i -lt $lines.Count; $i++) {
      if ($lines[$i].Contains("showDownloadPopup") -or $lines[$i].Contains("DownloadPopup")) {
        Write-Host "  dong $($i + 1): $($lines[$i].Trim())"
      }
    }
    throw "Khong tim thay doan sot onConfirm de go - gui cac dong tren cho MiO"
  } else {
    Write-Host "Bo qua - PlayerView da sach, khong con doan sot"
  }
} else {
  # Doan sot bat dau o dong onConfirm, ket thuc o dong dau tien sau do co Trim() == ")}"
  # (dong do dong khoi {showDownloadPopup, truoc no la dong "/>")
  $end = -1
  for ($i = $start; $i -lt $lines.Count; $i++) {
    if ($lines[$i].Trim() -eq ")}") { $end = $i; break }
  }
  if ($end -lt 0) { throw "Khong tim thay dong ket thuc ')}' cua doan sot" }
  Write-Host "Go doan sot PlayerView dong $($start + 1)-$($end + 1):"
  for ($i = $start; $i -le $end; $i++) { Write-Host "  - $($lines[$i].Trim())" }
  $lines = Replace-LineRange $lines $start $end @()
  $pv = ($lines -join "`n")
  Write-Utf8NoBom $pvPath $pv $pvFile.Eol
  Write-Host "OK PlayerView da go doan sot"
}

# ---------- 2. Kiem tra truoc khi push ----------
$app2 = [System.IO.File]::ReadAllText((FullPath "src/App.tsx"))
$pv2 = [System.IO.File]::ReadAllText($pvPath)
$pop2 = [System.IO.File]::ReadAllText((FullPath "src/components/DownloadPopup.tsx"))
if (-not $app2.Contains("doYtDownload")) { throw "KIEM TRA FAIL: App thieu doYtDownload" }
if (-not $app2.Contains("{downloadPopup && (")) { throw "KIEM TRA FAIL: App thieu render downloadPopup" }
if ($pv2.Contains("showDownloadPopup") -or $pv2.Contains("DownloadPopup")) { throw "KIEM TRA FAIL: PlayerView van con DownloadPopup long" }
if (-not $pv2.Contains('onYtDownload(ytSession.webpageUrl, ytSession.title, "video_1080")')) { throw "KIEM TRA FAIL: PlayerView thieu nut tai moi" }
if ($pop2.Contains("Tá»")) { throw "KIEM TRA FAIL: DownloadPopup van mojibake" }
if (-not $pop2.Contains("yt_pick_folder")) { throw "KIEM TRA FAIL: DownloadPopup thieu yt_pick_folder" }
Write-Host "KIEM TRA DAT: popup o App root, PlayerView sach, khong mojibake"

# ---------- 3. Push 1 lan (workflow tu tang version: lan nay la v1.0.33) ----------
git add -A
git status --short
git commit -m "Download popup len App root: chan ca PlayerView va YouTubeHub, sua mojibake"
if ($LASTEXITCODE -ne 0) { Write-Host "Commit khong co gi moi, tiep tuc push" }
git push origin main
Write-Host "XONG - cho GitHub Actions build (se la v1.0.33) roi OTA len may."
