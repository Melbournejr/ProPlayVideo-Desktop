# fix-ffmpeg-v37.ps1
# SUA LOI BUILD 1.0.36: 10 loi "incorrect unicode escape sequence" trong yt_dlp.rs
# Nguyen nhan: code Rust moi cua v36 viet \uXXXX kieu JS (vi du \u00E3); Rust bat buoc
# \u{XXXX} co ngoac nhon (vi du \u{00E3}). Build Actions bao dung 10 loi, dung 10 cho
# viet sai trong yt_dlp.rs. Script nay chi doi dang \uXXXX tran -> \u{XXXX} trong 2
# file .rs (yt_dlp.rs, lib.rs). KHONG dung toi file .tsx: trong TypeScript thi \uXXXX
# la dung, doi sang \u{XXXX} moi la sai.
# Chay 1 lan tu thu muc du an: powershell -ExecutionPolicy Bypass -File .\fix-ffmpeg-v37.ps1
# Xong thi push len 1.0.37. Neu khong co gi de sua thi dung truoc khi commit.
$repo = "E:\AI_Prorect\ProPlayVideo-Desktop"
if ($PSScriptRoot -and (Test-Path (Join-Path $PSScriptRoot "src/App.tsx"))) { $repo = $PSScriptRoot }
if (-not (Test-Path (Join-Path $repo "src/App.tsx"))) { throw "Khong thay repo o $repo - copy file .ps1 nay vao thu muc repo roi chay lai" }
Set-Location $repo
[Environment]::CurrentDirectory = $repo
Write-Host "Repo: $repo"
git status --short

$utf8NoBom = New-Object System.Text.UTF8Encoding($false)
function Read-File($p) { return [System.IO.File]::ReadAllText($p, [System.Text.Encoding]::UTF8) }
function Write-File($p, $text) { [System.IO.File]::WriteAllText($p, $text, $utf8NoBom) }
function Find-File($name) {
  $hits = @(Get-ChildItem -Path $repo -Recurse -File -Include $name -ErrorAction SilentlyContinue | Where-Object { $_.FullName -notmatch "\\target\\|\\node_modules\\|\\.git\\" })
  if ($hits.Count -ne 1) { throw "Find-File: tim thay $($hits.Count) file ten '$name' (can dung 1). Cac file: $($hits.FullName -join ', ')" }
  return $hits[0].FullName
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
function Count-Bare([string]$text) {
  return ([regex]::Matches($text, '\\u[0-9A-Fa-f]{4}')).Count
}
function Fix-Bare([string]$text) {
  return [regex]::Replace($text, '\\u([0-9A-Fa-f]{4})', { param($m) '\u{' + $m.Groups[1].Value + '}' })
}

# ---------- 0. Repo phai dang o trang thai v1.0.36 (da chay fix-ffmpeg-install-v36) ----------
$ytPath = Find-File "yt_dlp.rs"
$libPath = Find-File "lib.rs"
$yt0 = Read-File $ytPath
if (-not $yt0.Contains("install_ffmpeg")) { throw "Repo chua co install_ffmpeg - chay fix-ffmpeg-install-v36.ps1 truoc roi moi chay file nay" }
Write-Host "OK Repo dang o v1.0.36 (da co install_ffmpeg)"

# ---------- 1. Ghi lai so \uXXXX tran trong file .tsx TRUOC khi sua (de chung minh khong dung toi) ----------
$tsxFiles = @("src/components/DownloadPopup.tsx", "src/components/YouTubeHub.tsx", "src/App.tsx")
$tsxBefore = @{}
foreach ($rel in $tsxFiles) {
  $p = Join-Path $repo $rel
  $tsxBefore[$rel] = Count-Bare (Read-File $p)
  Write-Host "TSX truoc: $rel co $($tsxBefore[$rel]) cho \uXXXX tran (dung trong TSX, se giu nguyen)"
}

# ---------- 2. Sua 2 file .rs: \uXXXX tran -> \u{XXXX} ----------
$totalFixed = 0
foreach ($pair in @( @{ Path = $ytPath; Name = "yt_dlp.rs" }, @{ Path = $libPath; Name = "lib.rs" } )) {
  $before = Read-File $pair.Path
  $nBefore = Count-Bare $before
  $after = Fix-Bare $before
  $nAfter = Count-Bare $after
  if ($nAfter -ne 0) { throw "KIEM TRA FAIL: $($pair.Name) van con $nAfter cho \uXXXX tran sau khi sua" }
  if ($nBefore -gt 0) {
    Write-File $pair.Path $after
    Write-Host "OK: $($pair.Name) da sua $nBefore cho \uXXXX tran -> \u{XXXX}"
    $totalFixed += $nBefore
  } else {
    Write-Host "SKIP: $($pair.Name) khong co \uXXXX tran"
  }
}
Write-Host "Tong so cho da sua: $totalFixed"
if ($totalFixed -eq 0) {
  Write-Host "KHONG CO THAY DOI MOI - repo da dung roi, khong commit, khong push."
  exit 0
}

# ---------- 3. KIEM TRA ----------
$yt2 = Read-File $ytPath
$lib2 = Read-File $libPath
if ((Count-Bare $yt2) -ne 0) { throw "KIEM TRA FAIL: yt_dlp.rs van con \uXXXX tran" }
if ((Count-Bare $lib2) -ne 0) { throw "KIEM TRA FAIL: lib.rs van con \uXXXX tran" }
if (-not $yt2.Contains("install_ffmpeg")) { throw "KIEM TRA FAIL: yt_dlp.rs mat install_ffmpeg" }
if (-not $lib2.Contains("yt_install_ffmpeg")) { throw "KIEM TRA FAIL: lib.rs mat yt_install_ffmpeg" }
foreach ($rel in $tsxFiles) {
  $p = Join-Path $repo $rel
  $n = Count-Bare (Read-File $p)
  if ($n -ne $tsxBefore[$rel]) { throw "KIEM TRA FAIL: $rel bi doi so \uXXXX tran ($($tsxBefore[$rel]) -> $n) - script khong duoc dung toi .tsx" }
}
Brace-Balance $yt2 "yt_dlp.rs"
Brace-Balance $lib2 "lib.rs"
Write-Host "KIEM TRA DAT: $totalFixed cho \uXXXX tran trong .rs da thanh \u{XXXX}, file .tsx giu nguyen"

# ---------- 4. Push 1 lan (workflow tu tang version: lan nay la v1.0.37) ----------
git add -A
git status --short
git commit -m "Sua unicode escape Rust trong yt_dlp.rs (build 1.0.36 loi 10 cho: them ngoac nhon cho escape)"
if ($LASTEXITCODE -ne 0) { Write-Host "Commit khong co gi moi, tiep tuc push" }
git push origin main
Write-Host "XONG - cho GitHub Actions build (se la v1.0.37) roi OTA len may."
