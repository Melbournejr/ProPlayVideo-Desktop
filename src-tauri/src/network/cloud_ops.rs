use crate::library::scanner::CloudAccount;
use crate::network::cloud_proxy::{
    now_ms, percent_decode, percent_encode, refresh_gdrive_token, CloudManager, OAuthPollResult,
    PendingOAuthSession,
};
use base64::Engine;
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use std::path::Path;
use std::time::Duration;

const VIDEO_EXTS: &[&str] = &[
    "mp4", "mkv", "webm", "mov", "avi", "ts", "m4v", "flv", "wmv", "mpg", "mpeg", "m2ts", "m3u8",
];

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CloudEntry {
    pub id: String,
    pub name: String,
    pub is_dir: bool,
    pub size: u64,
    pub path: String,
    pub play_url: String,
    pub extension: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CloudResolvedLink {
    pub file_id: String,
    pub stream_url: String,
    pub title: String,
}

fn is_video_name(name: &str) -> Option<String> {
    let ext = Path::new(name)
        .extension()
        .and_then(|e| e.to_str())
        .map(|s| s.to_lowercase())?;
    if VIDEO_EXTS.contains(&ext.as_str()) {
        Some(ext.to_uppercase())
    } else {
        None
    }
}

pub fn extract_gdrive_file_id(input: &str) -> Option<String> {
    let trimmed = input.trim();
    if trimmed.is_empty() {
        return None;
    }
    if let Some(pos) = trimmed.find("/file/d/") {
        let rest = &trimmed[pos + 8..];
        let id: String = rest
            .chars()
            .take_while(|c| c.is_ascii_alphanumeric() || *c == '-' || *c == '_')
            .collect();
        if id.len() >= 10 {
            return Some(id);
        }
    }
    for key in ["?id=", "&id="] {
        if let Some(pos) = trimmed.find(key) {
            let rest = &trimmed[pos + key.len()..];
            let id: String = rest
                .chars()
                .take_while(|c| c.is_ascii_alphanumeric() || *c == '-' || *c == '_')
                .collect();
            if id.len() >= 10 {
                return Some(id);
            }
        }
    }
    if !trimmed.contains('/')
        && trimmed.len() >= 16
        && trimmed
            .chars()
            .all(|c| c.is_ascii_alphanumeric() || c == '-' || c == '_')
    {
        return Some(trimmed.to_string());
    }
    None
}

pub fn resolve_gdrive_public(port: u16, url_or_id: &str) -> Result<CloudResolvedLink, String> {
    if port == 0 {
        return Err("Local Cloud Proxy ch\u{01B0}a s\u{1EB5}n s\u{00E0}ng".to_string());
    }
    let file_id = extract_gdrive_file_id(url_or_id)
        .ok_or_else(|| "Kh\u{00F4}ng nh\u{1EAD}n di\u{1EC7}n \u{0111}\u{01B0}\u{1EE3}c File ID Google Drive h\u{1EE3}p l\u{1EC7}".to_string())?;
    Ok(CloudResolvedLink {
        stream_url: format!("http://127.0.0.1:{port}/cloud/gdrive-public/{file_id}"),
        title: format!("Google Drive ({})", &file_id[..file_id.len().min(10)]),
        file_id,
    })
}

fn open_browser_url(url: &str) -> Result<(), String> {
    #[cfg(target_os = "windows")]
    {
        use std::os::windows::process::CommandExt;
        std::process::Command::new("cmd")
            .args(["/C", "start", "", url])
            .creation_flags(0x08000000)
            .spawn()
            .map_err(|e| e.to_string())?;
    }
    Ok(())
}

pub fn start_gdrive_oauth(
    mgr: &CloudManager,
    account_name: String,
    client_id: String,
    client_secret: String,
) -> Result<String, String> {
    let cid = client_id.trim().to_string();
    if cid.is_empty() {
        return Err("Vui l\u{00F2}ng nh\u{1EAD}p Google OAuth Client ID".to_string());
    }
    let port = mgr.get_port();
    if port == 0 {
        return Err("Local Proxy ch\u{01B0}a kh\u{1EDF}i \u{0111}\u{1ED9}ng".to_string());
    }

    let redirect_uri = format!("http://127.0.0.1:{port}/oauth2/callback");
    let seed = format!("{}_{}_{}", now_ms(), std::process::id(), cid);
    let verifier_hash = Sha256::digest(seed.as_bytes());
    let code_verifier = base64::engine::general_purpose::URL_SAFE_NO_PAD.encode(verifier_hash);
    let challenge_hash = Sha256::digest(code_verifier.as_bytes());
    let code_challenge = base64::engine::general_purpose::URL_SAFE_NO_PAD.encode(challenge_hash);
    let state_token = format!("st_{}", now_ms());

    {
        let mut p = mgr.pending_oauth.lock().unwrap();
        *p = Some(PendingOAuthSession {
            state: state_token.clone(),
            code_verifier,
            client_id: cid.clone(),
            client_secret: client_secret.trim().to_string(),
            account_name,
            redirect_uri: redirect_uri.clone(),
        });
    }
    {
        let mut poll = mgr.oauth_poll.lock().unwrap();
        *poll = OAuthPollResult {
            status: "pending".to_string(),
            message: "\u{0110}ang ch\u{1EDD} x\u{00E1}c nh\u{1EAD}n \u{0111}\u{0103}ng nh\u{1EAD}p tr\u{00EA}n tr\u{00EC}nh duy\u{1EC7}t...".to_string(),
            account: None,
        };
    }

    let auth_url = format!(
        "https://accounts.google.com/o/oauth2/v2/auth?client_id={}&redirect_uri={}&response_type=code&scope={}&access_type=offline&prompt=consent&code_challenge={}&code_challenge_method=S256&state={}",
        percent_encode(&cid),
        percent_encode(&redirect_uri),
        percent_encode("https://www.googleapis.com/auth/drive.readonly"),
        percent_encode(&code_challenge),
        percent_encode(&state_token)
    );
    open_browser_url(&auth_url)?;
    Ok(redirect_uri)
}

#[derive(Deserialize)]
struct DriveFileObj {
    id: String,
    name: String,
    #[serde(rename = "mimeType", default)]
    mime_type: String,
    #[serde(default)]
    size: Option<String>,
}

#[derive(Deserialize)]
struct DriveListResponse {
    #[serde(default)]
    files: Vec<DriveFileObj>,
}

async fn browse_gdrive(
    mgr: &CloudManager,
    acc: &CloudAccount,
    folder_id: &str,
) -> Result<Vec<CloudEntry>, String> {
    let client = reqwest::Client::builder()
        .timeout(Duration::from_secs(25))
        .build()
        .map_err(|e| e.to_string())?;

    let mut token = acc.access_token.clone();
    if (token.is_empty() || (acc.token_expiry_ms > 0 && now_ms() + 60_000 >= acc.token_expiry_ms))
        && !acc.refresh_token.is_empty()
    {
        token = refresh_gdrive_token(mgr, acc).await?;
    }

    let fid = if folder_id.trim().is_empty() {
        "root"
    } else {
        folder_id.trim()
    };
    let q = format!(
        "'{fid}' in parents and trashed = false and (mimeType = 'application/vnd.google-apps.folder' or mimeType contains 'video/')"
    );
    let url = format!(
        "https://www.googleapis.com/drive/v3/files?q={}&fields={}&orderBy={}&pageSize=200",
        percent_encode(&q),
        percent_encode("files(id,name,mimeType,size)"),
        percent_encode("folder,name")
    );

    let mut resp = client
        .get(&url)
        .bearer_auth(&token)
        .send()
        .await
        .map_err(|e| e.to_string())?;

    if resp.status().as_u16() == 401 && !acc.refresh_token.is_empty() {
        token = refresh_gdrive_token(mgr, acc).await?;
        resp = client
            .get(&url)
            .bearer_auth(&token)
            .send()
            .await
            .map_err(|e| e.to_string())?;
    }

    if !resp.status().is_success() {
        let code = resp.status();
        let body = resp.text().await.unwrap_or_default();
        return Err(format!("Google Drive API {code}: {body}"));
    }

    let parsed: DriveListResponse = resp.json().await.map_err(|e| e.to_string())?;
    let port = mgr.get_port();
    let mut entries: Vec<CloudEntry> = parsed
        .files
        .into_iter()
        .map(|f| {
            let is_dir = f.mime_type == "application/vnd.google-apps.folder";
            let size = f.size.and_then(|s| s.parse::<u64>().ok()).unwrap_or(0);
            let ext = if is_dir {
                String::new()
            } else {
                is_video_name(&f.name).unwrap_or_else(|| "VIDEO".to_string())
            };
            CloudEntry {
                id: f.id.clone(),
                name: f.name,
                is_dir,
                size,
                path: f.id.clone(),
                play_url: if is_dir {
                    String::new()
                } else {
                    format!("http://127.0.0.1:{port}/cloud/gdrive/{}/{}", acc.id, f.id)
                },
                extension: ext,
            }
        })
        .collect();

    entries.sort_by(|a, b| {
        b.is_dir
            .cmp(&a.is_dir)
            .then_with(|| a.name.to_lowercase().cmp(&b.name.to_lowercase()))
    });
    Ok(entries)
}

fn xml_unescape(s: &str) -> String {
    s.replace("&amp;", "&")
        .replace("&lt;", "<")
        .replace("&gt;", ">")
        .replace("&quot;", "\"")
        .replace("&apos;", "'")
}

fn extract_xml_tag_text(block: &str, local_name: &str) -> Option<String> {
    let lower = block.to_lowercase();
    let target = local_name.to_lowercase();
    let bytes = lower.as_bytes();
    let mut idx = 0;

    while let Some(rel) = lower[idx..].find('<') {
        let start = idx + rel;
        let rest = &lower[start + 1..];
        if rest.starts_with('/') || rest.starts_with('!') || rest.starts_with('?') {
            idx = start + 1;
            continue;
        }
        let Some(gt_rel) = rest.find('>') else {
            break;
        };
        let tag_header = &rest[..gt_rel];
        let tag_name = tag_header.split_whitespace().next().unwrap_or("");
        let clean_local = tag_name
            .trim_end_matches('/')
            .rsplit(':')
            .next()
            .unwrap_or("");

        if clean_local == target {
            if tag_header.ends_with('/') {
                return Some(String::new());
            }
            let content_start = start + 1 + gt_rel + 1;
            // Find matching closing tag </...:local_name> or </local_name>
            let mut close_search = content_start;
            while let Some(c_rel) = lower[close_search..].find("</") {
                let c_pos = close_search + c_rel;
                if let Some(c_gt) = lower[c_pos + 2..].find('>') {
                    let close_name = lower[c_pos + 2..c_pos + 2 + c_gt].trim();
                    let close_local = close_name.rsplit(':').next().unwrap_or("");
                    if close_local == target {
                        return Some(xml_unescape(block[content_start..c_pos].trim()));
                    }
                    close_search = c_pos + 2 + c_gt + 1;
                } else {
                    break;
                }
            }
            return None;
        }
        idx = start + 1 + gt_rel + 1;
        if idx >= bytes.len() {
            break;
        }
    }
    None
}

fn split_xml_responses(xml: &str) -> Vec<&str> {
    let lower = xml.to_lowercase();
    let mut starts: Vec<usize> = Vec::new();
    let mut idx = 0;
    while let Some(rel) = lower[idx..].find('<') {
        let pos = idx + rel;
        let rest = &lower[pos + 1..];
        if let Some(gt) = rest.find('>') {
            let head = &rest[..gt];
            let first = head.split_whitespace().next().unwrap_or("");
            if !first.starts_with('/') && first.rsplit(':').next() == Some("response") {
                starts.push(pos);
            }
            idx = pos + 1 + gt + 1;
        } else {
            break;
        }
    }
    let mut out = Vec::new();
    for i in 0..starts.len() {
        let s = starts[i];
        let e = if i + 1 < starts.len() { starts[i + 1] } else { xml.len() };
        out.push(&xml[s..e]);
    }
    out
}

fn origin_of_url(url: &str) -> String {
    if let Some(pos) = url.find("://") {
        let after = &url[pos + 3..];
        let end = after.find('/').unwrap_or(after.len());
        url[..pos + 3 + end].to_string()
    } else {
        url.to_string()
    }
}

fn norm_url_path(url: &str) -> String {
    let no_q = url.split('?').next().unwrap_or(url);
    let path_part = if let Some(pos) = no_q.find("://") {
        let after = &no_q[pos + 3..];
        after.find('/').map(|i| &after[i..]).unwrap_or("/")
    } else {
        no_q
    };
    percent_decode(path_part).trim_end_matches('/').to_lowercase()
}

async fn browse_webdav(
    port: u16,
    acc: &CloudAccount,
    folder_url: &str,
) -> Result<Vec<CloudEntry>, String> {
    let base = if folder_url.trim().is_empty() {
        acc.url.trim().to_string()
    } else {
        folder_url.trim().to_string()
    };
    if base.is_empty() {
        return Err("Thi\u{1EBF}u URL m\u{00E1}y ch\u{1EE7} WebDAV".to_string());
    }

    let client = reqwest::Client::builder()
        .timeout(Duration::from_secs(25))
        .build()
        .map_err(|e| e.to_string())?;

    let method = reqwest::Method::from_bytes(b"PROPFIND").map_err(|e| e.to_string())?;
    let mut req = client
        .request(method, &base)
        .header("Depth", "1")
        .header("Content-Type", "application/xml; charset=utf-8")
        .body("<?xml version=\"1.0\" encoding=\"utf-8\"?><propfind xmlns=\"DAV:\"><allprop/></propfind>");
    if !acc.username.is_empty() {
        req = req.basic_auth(&acc.username, Some(&acc.password));
    }

    let resp = req.send().await.map_err(|e| e.to_string())?;
    if !resp.status().is_success() && resp.status().as_u16() != 207 {
        return Err(format!("WebDAV tr\u{1EA3} v\u{1EC1} m\u{00E3} HTTP {}", resp.status()));
    }

    let xml = resp.text().await.map_err(|e| e.to_string())?;
    let origin = origin_of_url(&base);
    let req_norm = norm_url_path(&base);
    let mut entries: Vec<CloudEntry> = Vec::new();

    for block in split_xml_responses(&xml) {
        let Some(href_raw) = extract_xml_tag_text(block, "href") else {
            continue;
        };
        let abs_url = if href_raw.starts_with("http://") || href_raw.starts_with("https://") {
            href_raw.clone()
        } else if href_raw.starts_with('/') {
            format!("{origin}{href_raw}")
        } else {
            format!("{}/{}", base.trim_end_matches('/'), href_raw)
        };

        if norm_url_path(&abs_url) == req_norm {
            continue;
        }

        let res_type = extract_xml_tag_text(block, "resourcetype").unwrap_or_default();
        let is_dir = res_type.to_lowercase().contains("collection") || href_raw.ends_with('/');
        let size = extract_xml_tag_text(block, "getcontentlength")
            .and_then(|s| s.trim().parse::<u64>().ok())
            .unwrap_or(0);

        let clean_seg = abs_url
            .trim_end_matches('/')
            .rsplit('/')
            .next()
            .unwrap_or("Item");
        let display = extract_xml_tag_text(block, "displayname")
            .filter(|s| !s.trim().is_empty())
            .unwrap_or_else(|| percent_decode(clean_seg));

        if !is_dir && is_video_name(&display).is_none() && is_video_name(clean_seg).is_none() {
            continue;
        }

        let ext = if is_dir {
            String::new()
        } else {
            is_video_name(&display)
                .or_else(|| is_video_name(clean_seg))
                .unwrap_or_else(|| "VIDEO".to_string())
        };

        let play_url = if is_dir {
            String::new()
        } else {
            format!(
                "http://127.0.0.1:{port}/cloud/webdav/{}?url={}",
                acc.id,
                percent_encode(&abs_url)
            )
        };

        entries.push(CloudEntry {
            id: abs_url.clone(),
            name: display,
            is_dir,
            size,
            path: abs_url,
            play_url,
            extension: ext,
        });
    }

    entries.sort_by(|a, b| {
        b.is_dir
            .cmp(&a.is_dir)
            .then_with(|| a.name.to_lowercase().cmp(&b.name.to_lowercase()))
    });
    Ok(entries)
}

fn normalize_unc_path(raw: &str) -> String {
    let mut s = raw.trim().replace('/', "\\");
    if !s.starts_with("\\\\") {
        s = format!("\\\\{}", s.trim_start_matches('\\'));
    }
    s.trim_end_matches('\\').to_string()
}

fn extract_smb_share_root(unc: &str) -> String {
    let trimmed = unc.trim_start_matches('\\');
    let parts: Vec<&str> = trimmed.split('\\').filter(|x| !x.is_empty()).collect();
    if parts.len() >= 2 {
        format!("\\\\{}\\{}", parts[0], parts[1])
    } else {
        unc.to_string()
    }
}

pub fn connect_smb_share(unc_path: &str, username: &str, password: &str) -> Result<String, String> {
    let norm = normalize_unc_path(unc_path);
    #[cfg(target_os = "windows")]
    if !username.trim().is_empty() {
        use std::os::windows::process::CommandExt;
        let share_root = extract_smb_share_root(&norm);
        let mut cmd = std::process::Command::new("net");
        cmd.arg("use").arg(&share_root);
        if !password.is_empty() {
            cmd.arg(password);
        }
        cmd.arg(format!("/user:{}", username.trim()))
            .arg("/persistent:no")
            .creation_flags(0x08000000);
        let out = cmd.output().map_err(|e| e.to_string())?;
        if !out.status.success() {
            let err_txt = String::from_utf8_lossy(&out.stderr).trim().to_string();
            // Ma 1219 nghia la da dang nhap san toi may chu nay -> van tiep tuc thu doc thu muc
            if !err_txt.contains("1219") && !Path::new(&norm).exists() {
                return Err(if err_txt.is_empty() {
                    "Kh\u{00F4}ng th\u{1EC3} x\u{00E1}c th\u{1EF1}c SMB".to_string()
                } else {
                    err_txt
                });
            }
        }
    }
    if !Path::new(&norm).exists() {
        return Err(format!("Kh\u{00F4}ng truy c\u{1EAD}p \u{0111}\u{01B0}\u{1EE3}c \u{0111}\u{01B0}\u{1EDD}ng d\u{1EAB}n m\u{1EA1}ng: {norm}"));
    }
    Ok(norm)
}

fn browse_smb(acc: &CloudAccount, folder_path: &str) -> Result<Vec<CloudEntry>, String> {
    let target = if folder_path.trim().is_empty() {
        normalize_unc_path(&acc.url)
    } else {
        normalize_unc_path(folder_path)
    };
    if !Path::new(&target).exists() && !acc.username.is_empty() {
        let _ = connect_smb_share(&acc.url, &acc.username, &acc.password);
    }

    let read = std::fs::read_dir(&target)
        .map_err(|e| format!("Kh\u{00F4}ng \u{0111}\u{1ECD}c \u{0111}\u{01B0}\u{1EE3}c th\u{01B0} m\u{1EE5}c SMB ({target}): {e}"))?;

    let mut entries: Vec<CloudEntry> = Vec::new();
    for item in read.flatten() {
        let p = item.path();
        let Ok(meta) = item.metadata() else {
            continue;
        };
        let name = p
            .file_name()
            .and_then(|n| n.to_str())
            .unwrap_or("")
            .to_string();
        if name.is_empty() || name.starts_with('.') {
            continue;
        }
        let is_dir = meta.is_dir();
        if !is_dir && is_video_name(&name).is_none() {
            continue;
        }
        let full_str = p.to_string_lossy().to_string();
        entries.push(CloudEntry {
            id: full_str.clone(),
            name: name.clone(),
            is_dir,
            size: if is_dir { 0 } else { meta.len() },
            path: full_str.clone(),
            play_url: if is_dir { String::new() } else { full_str },
            extension: if is_dir {
                String::new()
            } else {
                is_video_name(&name).unwrap_or_default()
            },
        });
    }

    entries.sort_by(|a, b| {
        b.is_dir
            .cmp(&a.is_dir)
            .then_with(|| a.name.to_lowercase().cmp(&b.name.to_lowercase()))
    });
    Ok(entries)
}

pub async fn browse_cloud_account(
    mgr: &CloudManager,
    account_id: &str,
    folder_path: &str,
) -> Result<Vec<CloudEntry>, String> {
    let acc = mgr
        .get_account(account_id)
        .ok_or_else(|| "Kh\u{00F4}ng t\u{00EC}m th\u{1EA5}y t\u{00E0}i kho\u{1EA3}n Kho M\u{1EA1}ng".to_string())?;
    match acc.provider.as_str() {
        "gdrive" => browse_gdrive(mgr, &acc, folder_path).await,
        "webdav" => browse_webdav(mgr.get_port(), &acc, folder_path).await,
        "smb" => {
            let acc_clone = acc.clone();
            let fp = folder_path.to_string();
            tauri::async_runtime::spawn_blocking(move || browse_smb(&acc_clone, &fp))
                .await
                .map_err(|e| e.to_string())?
        }
        other => Err(format!("Ch\u{01B0}a h\u{1ED7} tr\u{1EE3} giao th\u{1EE9}c: {other}")),
    }
}