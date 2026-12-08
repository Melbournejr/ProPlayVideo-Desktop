use crate::library::scanner::app_data_dir;
use futures_util::StreamExt;
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use std::io::Write;
use std::sync::{Arc, Mutex};
use std::time::Instant;
use tauri::AppHandle;

#[derive(Debug, Deserialize)]
struct GhAsset {
    name: String,
    size: u64,
    browser_download_url: String,
}

#[derive(Debug, Deserialize)]
struct GhRelease {
    tag_name: String,
    body: Option<String>,
    assets: Vec<GhAsset>,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
struct VersionMetadata {
    #[allow(dead_code)]
    version_code: Option<u64>,
    version_name: String,
    sha256: String,
    msi_name: Option<String>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct OtaCheckResult {
    pub current_version: String,
    pub latest_version: String,
    pub has_update: bool,
    pub msi_url: String,
    pub msi_name: String,
    pub msi_size: u64,
    pub expected_sha256: String,
    pub release_notes: String,
}

#[derive(Debug, Clone, Serialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct OtaDownloadStatus {
    pub downloading: bool,
    pub percent: i32,
    pub downloaded_bytes: u64,
    pub total_bytes: u64,
    pub speed_text: String,
    pub message: String,
    pub error: Option<String>,
}

#[derive(Default)]
pub struct OtaManager {
    pub status: Arc<Mutex<OtaDownloadStatus>>,
}

fn parse_semver(ver: &str) -> (u32, u32, u32) {
    let clean = ver.trim().trim_start_matches('v').trim_start_matches('V');
    let mut parts = clean.split('.').map(|s| s.parse::<u32>().unwrap_or(0));
    (
        parts.next().unwrap_or(0),
        parts.next().unwrap_or(0),
        parts.next().unwrap_or(0),
    )
}

fn is_newer_version(current: &str, remote: &str) -> bool {
    parse_semver(remote) > parse_semver(current)
}

fn format_speed(bytes_per_sec: f64) -> String {
    if bytes_per_sec >= 1024.0 * 1024.0 {
        format!("{:.1} MB/s", bytes_per_sec / (1024.0 * 1024.0))
    } else if bytes_per_sec >= 1024.0 {
        format!("{:.0} KB/s", bytes_per_sec / 1024.0)
    } else {
        format!("{:.0} B/s", bytes_per_sec)
    }
}

fn apply_mirror(url: &str, mirror_index: u8) -> String {
    match mirror_index {
        1 => format!("https://gh-proxy.com/{url}"),
        2 => format!("https://ghfast.top/{url}"),
        _ => url.to_string(),
    }
}

fn build_http_client() -> Result<reqwest::Client, String> {
    reqwest::Client::builder()
        .user_agent("VideoPlayerPro-Desktop-OTA")
        .build()
        .map_err(|e| e.to_string())
}

impl OtaManager {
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

    pub fn get_status(&self) -> OtaDownloadStatus {
        self.status.lock().unwrap().clone()
    }

    pub fn start_download_and_install(
        &self,
        app: AppHandle,
        msi_url: String,
        msi_name: String,
        expected_sha256: String,
        mirror_index: u8,
    ) -> Result<(), String> {
        {
            let mut st = self.status.lock().unwrap();
            if st.downloading {
                return Err("\u{0110}ang t\u{1EA3}i b\u{1EA3}n c\u{1EAD}p nh\u{1EAD}t...".to_string());
            }
            *st = OtaDownloadStatus {
                downloading: true,
                percent: 0,
                downloaded_bytes: 0,
                total_bytes: 0,
                speed_text: String::new(),
                message: "\u{0110}ang k\u{1EBF}t n\u{1ED1}i m\u{00E1}y ch\u{1EE7} t\u{1EA3}i...".to_string(),
                error: None,
            };
        }

        let status_arc = Arc::clone(&self.status);
        tauri::async_runtime::spawn(async move {
            let result = run_download_and_launch(
                &app,
                &status_arc,
                &msi_url,
                &msi_name,
                &expected_sha256,
                mirror_index,
            )
            .await;

            if let Err(err) = result {
                let mut st = status_arc.lock().unwrap();
                st.downloading = false;
                st.error = Some(err.clone());
                st.message = err;
            }
        });

        Ok(())
    }

    pub fn cleanup_old_installers(&self) -> u64 {
        let dir = app_data_dir().join("updates");
        let mut freed = 0u64;
        if let Ok(entries) = std::fs::read_dir(&dir) {
            for entry in entries.flatten() {
                if let Ok(meta) = entry.metadata() {
                    if meta.is_file() && std::fs::remove_file(entry.path()).is_ok() {
                        freed += meta.len();
                    }
                }
            }
        }
        freed
    }
}

async fn run_download_and_launch(
    app: &AppHandle,
    status_arc: &Arc<Mutex<OtaDownloadStatus>>,
    raw_url: &str,
    msi_name: &str,
    expected_sha256: &str,
    mirror_index: u8,
) -> Result<(), String> {
    let client = build_http_client()?;
    let dl_url = apply_mirror(raw_url, mirror_index);
    let resp = client
        .get(&dl_url)
        .send()
        .await
        .map_err(|e| format!("L\u{1ED7}i k\u{1EBF}t n\u{1ED1}i t\u{1EA3}i: {e}"))?;

    if !resp.status().is_success() {
        return Err(format!("L\u{1ED7}i t\u{1EA3}i t\u{1EC7}p HTTP {}", resp.status().as_u16()));
    }

    let total_bytes = resp.content_length().unwrap_or(0);
    let updates_dir = app_data_dir().join("updates");
    std::fs::create_dir_all(&updates_dir).map_err(|e| e.to_string())?;

    let safe_name: String = msi_name
        .chars()
        .map(|c| if c.is_ascii_alphanumeric() || c == '.' || c == '-' || c == '_' { c } else { '_' })
        .collect();
    let final_name = if safe_name.to_lowercase().ends_with(".msi") {
        safe_name
    } else {
        "VideoPlayerPro-Update.msi".to_string()
    };
    let target_file = updates_dir.join(final_name);

    let mut file = std::fs::File::create(&target_file).map_err(|e| e.to_string())?;
    let mut hasher = Sha256::new();
    let mut downloaded = 0u64;
    let mut last_tick = Instant::now();
    let mut last_bytes = 0u64;

    let mut stream = resp.bytes_stream();
    while let Some(chunk_res) = stream.next().await {
        let chunk = chunk_res.map_err(|e| format!("L\u{1ED7}i lu\u{1ED3}ng t\u{1EA3}i: {e}"))?;
        file.write_all(&chunk).map_err(|e| e.to_string())?;
        hasher.update(&chunk);
        downloaded += chunk.len() as u64;

        let elapsed = last_tick.elapsed().as_secs_f64();
        if elapsed >= 0.25 {
            let speed = (downloaded - last_bytes) as f64 / elapsed;
            last_tick = Instant::now();
            last_bytes = downloaded;
            let pct = if total_bytes > 0 {
                ((downloaded * 100) / total_bytes).min(99) as i32
            } else {
                -1
            };
            let mut st = status_arc.lock().unwrap();
            st.percent = pct;
            st.downloaded_bytes = downloaded;
            st.total_bytes = total_bytes;
            st.speed_text = format_speed(speed);
            st.message = format!(
                "\u{0110}ang t\u{1EA3}i: {:.1} MB{}",
                downloaded as f64 / (1024.0 * 1024.0),
                if total_bytes > 0 {
                    format!(" / {:.1} MB", total_bytes as f64 / (1024.0 * 1024.0))
                } else {
                    String::new()
                }
            );
        }
    }
    file.flush().map_err(|e| e.to_string())?;
    drop(file);

    // Xac minh SHA-256
    {
        let mut st = status_arc.lock().unwrap();
        st.percent = 99;
        st.speed_text.clear();
        st.message = "\u{0110}ang x\u{00E1}c minh m\u{00E3} b\u{0103}m SHA-256...".to_string();
    }

    let actual_hash: String = hasher.finalize().iter().map(|b| format!("{b:02x}")).collect();
    if !expected_sha256.is_empty() && !actual_hash.eq_ignore_ascii_case(expected_sha256.trim()) {
        let _ = std::fs::remove_file(&target_file);
        return Err("M\u{00E3} b\u{0103}m SHA-256 kh\u{00F4}ng kh\u{1EDB}p! T\u{1EC7}p t\u{1EA3}i b\u{1ECB} h\u{1ECF}ng.".to_string());
    }

    {
        let mut st = status_arc.lock().unwrap();
        st.percent = 100;
        st.downloading = false;
        st.message = "\u{0110}\u{00E3} x\u{00E1}c minh SHA-256. \u{0110}ang m\u{1EDF} b\u{1ED9} c\u{00E0}i MSI...".to_string();
    }

    // Mo bo cai MSI va thoat app de giai phong khoa tep libmpv-2.dll
    std::process::Command::new("msiexec")
        .arg("/i")
        .arg(&target_file)
        .spawn()
        .map_err(|e| format!("Kh\u{00F4}ng m\u{1EDF} \u{0111}\u{01B0}\u{1EE3}c msiexec: {e}"))?;

    std::thread::sleep(std::time::Duration::from_millis(250));
    app.exit(0);
    Ok(())
}