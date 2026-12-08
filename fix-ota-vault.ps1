# fix-ota-vault.ps1
# 1. OTA: bo GitHub API (hay 403 do gioi han 60 req/gio/IP chia se).
#    Cach chinh: GET github.com/.../releases/latest (theo redirect 302 lay tag)
#    + GET .../releases/download/{tag}/version.json (lay version/sha/ten MSI)
#    + ghep link MSI truc tiep. API cu chi lam du phong; 403 thi bao link tai tay.
# 2. An Kho Bao Mat khoi menu: xoa the Cai dat + goi y tooltip tren thanh tieu de.
#    Kho van mo duoc bang Ctrl+Shift+V va nhan giu tieu de 650ms; tu khoa van chay.
# Chi chay 1 lan: kiem tra chuoi that, throw neu khong khop, commit + push 1 lan.

$ErrorActionPreference = "Stop"
$Repo = $PSScriptRoot
if (-not (Test-Path (Join-Path $Repo "src\App.tsx"))) { throw "Khong thay src\App.tsx trong $Repo - chay script trong thu muc du an." }

function Replace-Once([string]$text, [string]$old, [string]$new, [string]$label) {
    $idx = $text.IndexOf($old, [StringComparison]::Ordinal)
    if ($idx -lt 0) { throw "KHONG TIM THAY: $label" }
    if ($text.IndexOf($old, $idx + $old.Length, [StringComparison]::Ordinal) -ge 0) { throw "TRUNG LAP (tim thay 2 lan): $label" }
    return $text.Substring(0, $idx) + $new + $text.Substring($idx + $old.Length)
}

function Count-Occ([string]$text, [string]$needle) {
    $c = 0; $i = 0
    while (($i = $text.IndexOf($needle, $i, [StringComparison]::Ordinal)) -ge 0) { $c++; $i += $needle.Length }
    return $c
}

function Check-Balance([string]$text, [string]$label) {
    $b = 0; $p = 0; $br = 0
    foreach ($ch in $text.ToCharArray()) {
        if ($ch -eq '{') { $b++ } elseif ($ch -eq '}') { $b-- }
        elseif ($ch -eq '(') { $p++ } elseif ($ch -eq ')') { $p-- }
        elseif ($ch -eq '[') { $br++ } elseif ($ch -eq ']') { $br-- }
    }
    if ($b -ne 0 -or $p -ne 0 -or $br -ne 0) { throw "MAT CAN BANG $label : {}=$b ()=$p []=$br" }
}

function Check-NoBareEscape([string]$text, [string]$label) {
    $m = [regex]::Matches($text, '\\u[0-9A-Fa-f]{4}(?!\{)')
    if ($m.Count -ne 0) { throw "$label con $($m.Count) escape tran \uXXXX (Rust bat buoc \u{XXXX})" }
}

# ---------- 1. ota.rs : thay check_update ----------
$otaFiles = Get-ChildItem -Path $Repo -Recurse -Filter "ota.rs" | Where-Object { $_.FullName -notmatch "node_modules" }
if ($otaFiles.Count -ne 1) { throw "Tim thay $($otaFiles.Count) file ota.rs (can dung 1)." }
$otaPath = $otaFiles[0].FullName
$ota = [System.IO.File]::ReadAllText($otaPath)
if ($ota -notmatch "check_update") { throw "ota.rs khong co check_update." }

$newOtaBlock = @'
    pub async fn check_update(&self, repo: &str) -> Result<OtaCheckResult, String> {
        let clean_repo = repo.trim().trim_matches('/');
        if !clean_repo.contains('/') || clean_repo.split('/').count() != 2 {
            return Err("\u{0110}\u{1ECB}nh d\u{1EA1}ng Repo ph\u{1EA3}i l\u{00E0} owner/repo".to_string());
        }

        let client = build_http_client()?;

        // Cach chinh: KHONG dung GitHub API (gioi han 60 req/gio/IP chia se
        // nen hay 403). Mo trang releases/latest, GitHub tu chuyen huong 302
        // toi tag moi nhat; doc version/sha/ten MSI tu version.json.
        match Self::check_update_no_api(&client, clean_repo).await {
            Ok(result) => Ok(result),
            Err(_) => Self::check_update_api(&client, clean_repo).await,
        }
    }

    async fn check_update_no_api(
        client: &reqwest::Client,
        repo: &str,
    ) -> Result<OtaCheckResult, String> {
        // 1. Trang releases/latest -> redirect 302 toi /releases/tag/vX.Y.Z
        let latest_page = format!("https://github.com/{repo}/releases/latest");
        let resp = client
            .get(&latest_page)
            .send()
            .await
            .map_err(|e| format!("Kh\u{00F4}ng k\u{1EBF}t n\u{1ED1}i \u{0111}\u{01B0}\u{1EE3}c GitHub: {e}"))?;

        if !resp.status().is_success() {
            return Err(format!("GitHub tr\u{1EA3} l\u{1EDD}i HTTP {}", resp.status().as_u16()));
        }

        let tag = resp
            .url()
            .path_segments()
            .and_then(|mut s| s.next_back())
            .map(|s| s.to_string())
            .filter(|s| !s.is_empty() && s != "latest" && (s.starts_with('v') || s.starts_with('V')))
            .ok_or_else(|| "Kh\u{00F4}ng x\u{00E1}c \u{0111}\u{1ECB}nh \u{0111}\u{01B0}\u{1EE3}c tag b\u{1EA3}n m\u{1EDB}i nh\u{1EA5}t".to_string())?;

        // 2. version.json cua ban do (workflow upload san moi release):
        // versionName, sha256, msiName.
        let meta_url = format!("https://github.com/{repo}/releases/download/{tag}/version.json");
        let meta_resp = client
            .get(&meta_url)
            .send()
            .await
            .map_err(|e| format!("Kh\u{00F4}ng t\u{1EA3}i \u{0111}\u{01B0}\u{1EE3}c version.json: {e}"))?;

        if !meta_resp.status().is_success() {
            return Err(format!("Kh\u{00F4}ng t\u{1EA3}i \u{0111}\u{01B0}\u{1EE3}c version.json: HTTP {}", meta_resp.status().as_u16()));
        }

        let meta = meta_resp
            .json::<VersionMetadata>()
            .await
            .map_err(|e| format!("Kh\u{00F4}ng \u{0111}\u{1ECD}c \u{0111}\u{01B0}\u{1EE3}c version.json: {e}"))?;

        let mut latest_ver = tag.trim_start_matches('v').trim_start_matches('V').to_string();
        if !meta.version_name.is_empty() {
            latest_ver = meta.version_name;
        }
        let expected_sha256 = meta.sha256.trim().to_lowercase();
        let msi_name = match meta.msi_name {
            Some(mn) if !mn.is_empty() => mn,
            _ => return Err("version.json thi\u{1EBF}u t\u{00EA}n file MSI".to_string()),
        };

        // 3. Ghep link MSI truc tiep; HEAD lay dung luong (chi de hien thi).
        let msi_url = format!("https://github.com/{repo}/releases/download/{tag}/{msi_name}");
        let msi_size = match client.head(&msi_url).send().await {
            Ok(r) => r.content_length().unwrap_or(0),
            Err(_) => 0,
        };

        let current_ver = env!("CARGO_PKG_VERSION").to_string();
        let has_update = is_newer_version(&current_ver, &latest_ver);

        Ok(OtaCheckResult {
            current_version: current_ver,
            latest_version: latest_ver,
            has_update,
            msi_url,
            msi_name,
            msi_size,
            expected_sha256,
            release_notes: String::new(),
        })
    }

    async fn check_update_api(
        client: &reqwest::Client,
        repo: &str,
    ) -> Result<OtaCheckResult, String> {
        // Du phong: API cu (chi dung khi duong khong-API loi). Van co the 403
        // neu quota IP het; luc do bao ro link tai tay.
        let api_url = format!("https://api.github.com/repos/{repo}/releases/latest");
        let resp = client
            .get(&api_url)
            .header("Accept", "application/vnd.github+json")
            .send()
            .await
            .map_err(|e| format!("Kh\u{00F4}ng k\u{1EBF}t n\u{1ED1}i \u{0111}\u{01B0}\u{1EE3}c GitHub: {e}"))?;

        if !resp.status().is_success() {
            let code = resp.status().as_u16();
            if code == 403 {
                return Err(format!("GitHub API tr\u{1EA3} l\u{1EDD}i HTTP 403 (gi\u{1EDB}i h\u{1EA1}n l\u{01B0}\u{1EE3}t g\u{1ECD}i \u{0111}\u{00E3} h\u{1EBF}t). T\u{1EA3}i tay t\u{1EA1}i: https://github.com/{repo}/releases/latest"));
            }
            return Err(format!("GitHub API tr\u{1EA3} l\u{1EDD}i HTTP {code}"));
        }

        let release: GhRelease = resp
            .json()
            .await
            .map_err(|e| format!("Kh\u{00F4}ng \u{0111}\u{1ECD}c \u{0111}\u{01B0}\u{1EE3}c d\u{1EEF} li\u{1EC7}u Release: {e}"))?;

        let msi_asset = release
            .assets
            .iter()
            .find(|a| a.name.to_lowercase().ends_with(".msi"))
            .ok_or_else(|| "B\u{1EA3}n ph\u{00E1}t h\u{00E0}nh ch\u{01B0}a c\u{00F3} t\u{1EC7}p .msi".to_string())?;

        let mut latest_ver = release.tag_name.trim_start_matches('v').to_string();
        let mut expected_sha256 = String::new();
        let mut msi_name = msi_asset.name.clone();

        if let Some(meta_asset) = release.assets.iter().find(|a| a.name.eq_ignore_ascii_case("version.json")) {
            if let Ok(meta_resp) = client.get(&meta_asset.browser_download_url).send().await {
                if let Ok(meta) = meta_resp.json::<VersionMetadata>().await {
                    if !meta.version_name.is_empty() {
                        latest_ver = meta.version_name;
                    }
                    expected_sha256 = meta.sha256.trim().to_lowercase();
                    if let Some(mn) = meta.msi_name {
                        if !mn.is_empty() {
                            msi_name = mn;
                        }
                    }
                }
            }
        }

        let current_ver = env!("CARGO_PKG_VERSION").to_string();
        let has_update = is_newer_version(&current_ver, &latest_ver);

        Ok(OtaCheckResult {
            current_version: current_ver,
            latest_version: latest_ver,
            has_update,
            msi_url: msi_asset.browser_download_url.clone(),
            msi_name,
            msi_size: msi_asset.size,
            expected_sha256,
            release_notes: release.body.unwrap_or_default(),
        })
    }

'@

if ($ota.Contains("async fn check_update_no_api(")) {
    Write-Host "SKIP [ota.rs]: check_update khong dung API nua (da co roi)"
} else {
    $startMark = "    pub async fn check_update(&self, repo: &str) -> Result<OtaCheckResult, String> {"
    $endMark = "    pub fn get_status(&self) -> OtaDownloadStatus {"
    $s = $ota.IndexOf($startMark, [StringComparison]::Ordinal)
    $e = $ota.IndexOf($endMark, [StringComparison]::Ordinal)
    if ($s -lt 0 -or $e -lt 0 -or $e -le $s) { throw "ota.rs: khong tim thay check_update/get_status" }
    $ota = $ota.Substring(0, $s) + $newOtaBlock + "`n" + $ota.Substring($e)
    # NOTE: here-string bo dong trang cuoi nen them 1 dong xuong tay de giua
    # check_update_api va get_status co dong trang nhu code goc.
    [System.IO.File]::WriteAllText($otaPath, $ota)
    Write-Host "OK [ota.rs]: check_update khong dung API nua (du phong API cu neu loi)"
}

# ---------- 2. App.tsx : an Kho Bao Mat khoi menu ----------
$appPath = Join-Path $Repo "src\App.tsx"
$app = [System.IO.File]::ReadAllText($appPath)

# 2a. Xoa the Kho Bao Mat trong tab Cai dat (khoi div media-card).
$cardOld = @"
            <div className="media-card" style={{ justifyContent: "space-between", flexWrap: "wrap", gap: 10 }} onClick={() => setActiveTab("vault")}>
              <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
                <Shield size={18} color="var(--accent)" />
                <div>
                  <div style={{ fontWeight: 700, fontSize: 14 }}>{"Kho B\u1EA3o M\u1EADt (AES-256-GCM & Decoy PIN)"}</div>
                  <div style={{ fontSize: 11.5, color: "var(--text-secondary)" }}>
                    {"M\u1EDF nhanh: Nh\u1EA5n gi\u1EEF ch\u1EEF 'Video Player Pro' tr\u00EAn thanh ti\u00EAu \u0111\u1EC1 ho\u1EB7c b\u1EA5m Ctrl+Shift+V"}
                  </div>
                </div>
              </div>
              <button className="pill-btn active" style={{ height: 32 }}>{"M\u1EDF Kho"}</button>
            </div>
"@
if ($app.Contains($cardOld)) {
    $app = Replace-Once $app $cardOld "" "[App: xoa the Kho Bao Mat]"
    Write-Host "OK [App: xoa the Kho Bao Mat]"
} elseif ((Count-Occ $app 'setActiveTab("vault")') -eq 2) {
    Write-Host "SKIP [App: the Kho Bao Mat da xoa roi]"
} else {
    throw "KHONG TIM THAY: [App: xoa the Kho Bao Mat] (trang thai file la)"
}

# 2b. Xoa dong chu thich tren the (chua tieng Viet khong dau escape nen dung regex ASCII).
$commentPat = "(?m)^[ ]*\{/\* Th[^\r\n]*\*/\}\r?\n"
$cm = [regex]::Matches($app, $commentPat)
if ($cm.Count -eq 1) {
    $app = [regex]::Replace($app, $commentPat, "")
    Write-Host "OK [App: xoa chu thich the Kho Bao Mat]"
} elseif ($cm.Count -eq 0) {
    Write-Host "SKIP [App: chu thich the Kho Bao Mat da xoa roi]"
} else {
    throw "Chu thich the Kho Bao Mat tim thay $($cm.Count) dong (can dung 1)."
}

# 2c. Xoa goi y tooltip tren thanh tieu de.
$titleOld = @"
              title={activeTab === "library" && !selectedFolderPath ? "Nh\u1EA5n gi\u1EEF \u0111\u1EC3 m\u1EDF Kho B\u1EA3o M\u1EADt (Ctrl+Shift+V)" : undefined}
"@
if ($app.Contains($titleOld)) {
    $app = Replace-Once $app $titleOld "" "[App: xoa tooltip tieu de]"
    Write-Host "OK [App: xoa tooltip tieu de]"
} elseif ((Count-Occ $app 'Nh\u1EA5n gi\u1EEF \u0111\u1EC3 m\u1EDF Kho B\u1EA3o M\u1EADt') -eq 0) {
    Write-Host "SKIP [App: tooltip tieu de da xoa roi]"
} else {
    throw "KHONG TIM THAY: [App: xoa tooltip tieu de] (trang thai file la)"
}

# 2d. Xoa import Shield (chi dung o the vua xoa).
if ($app.Contains("  Shield,`n")) {
    $app = Replace-Once $app "  Shield,`n" "" "[App: xoa import Shield]"
    Write-Host "OK [App: xoa import Shield]"
} elseif ((Count-Occ $app 'Shield') -eq 0) {
    Write-Host "SKIP [App: import Shield da xoa roi]"
} else {
    throw "KHONG TIM THAY: [App: xoa import Shield] (trang thai file la)"
}

[System.IO.File]::WriteAllText($appPath, $app)

# ---------- Kiem tra ----------
$ota = [System.IO.File]::ReadAllText($otaPath)
$app = [System.IO.File]::ReadAllText($appPath)

if ((Count-Occ $ota "check_update_no_api") -ne 2) { throw "KIEM TRA LOI: check_update_no_api phai xuat hien 2 lan (dinh nghia + goi)." }
if ((Count-Occ $ota "check_update_api") -ne 2) { throw "KIEM TRA LOI: check_update_api phai xuat hien 2 lan (dinh nghia + goi)." }
if ((Count-Occ $ota "api.github.com") -ne 1) { throw "KIEM TRA LOI: api.github.com phai con dung 1 lan (chi o du phong)." }
if ((Count-Occ $ota "releases/latest") -lt 2) { throw "KIEM TRA LOI: thieu duong releases/latest." }
if ((Count-Occ $ota "version.json") -lt 2) { throw "KIEM TRA LOI: thieu version.json." }
if (-not $ota.Contains("`n`n    pub fn get_status")) { throw "KIEM TRA LOI: thieu dong trang truoc get_status." }
Check-NoBareEscape $ota "ota.rs"
Check-Balance $ota "ota.rs"

if ((Count-Occ $app 'Kho B\u1EA3o M\u1EADt') -ne 2) { throw "KIEM TRA LOI: 'Kho Bao Mat' trong App.tsx phai con dung 2 lan (toast tu khoa + tieu de tab vault)." }
if ((Count-Occ $app 'setActiveTab("vault")') -ne 2) { throw "KIEM TRA LOI: setActiveTab(vault) phai con dung 2 lan (Ctrl+Shift+V + nhan giu tieu de)." }
if ((Count-Occ $app 'vault_lock') -ne 4) { throw "KIEM TRA LOI: vault_lock phai con 4 lan (nut dock)." }
if ((Count-Occ $app 'Shield') -ne 0) { throw "KIEM TRA LOI: Shield phai het." }
if ((Count-Occ $app 'activeTab === "vault"') -ne 6) { throw "KIEM TRA LOI: activeTab === vault phai con 6 lan (tab vault van ton tai)." }
if ($app -notmatch 'e\.key\.toLowerCase\(\) === "v"') { throw "KIEM TRA LOI: mat shortcut Ctrl+Shift+V." }
Check-Balance $app "App.tsx"

Write-Host "KIEM TRA DAT: OTA khong dung API + Kho Bao Mat an khoi menu (van mo duoc bang Ctrl+Shift+V / nhan giu tieu de)"

# ---------- Commit + push 1 lan ----------
Set-Location $Repo
git add -A
$st = git status --porcelain
if (-not $st) {
    Write-Host "KHONG CO THAY DOI MOI - repo da co day du sua doi, khong commit, khong push."
    exit 0
}
git commit -m "OTA khong dung GitHub API nua; an Kho Bao Mat khoi menu" | Out-Null
git push origin main
if ($LASTEXITCODE -ne 0) { throw "Push that bai (exit $LASTEXITCODE)." }
Write-Host "XONG - cho GitHub Actions build roi OTA len may."
