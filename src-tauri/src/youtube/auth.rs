use crate::library::scanner::app_data_dir;
use std::collections::HashMap;
use std::path::PathBuf;
use std::time::Duration;
use tauri::{AppHandle, Manager, Url, WebviewUrl, WebviewWindow, WebviewWindowBuilder};

pub fn youtube_data_dir() -> PathBuf {
    let dir = app_data_dir().join("youtube");
    let _ = std::fs::create_dir_all(&dir);
    dir
}

pub fn yt_cookies_path() -> PathBuf {
    youtube_data_dir().join("yt_cookies.txt")
}

pub fn is_logged_in() -> bool {
    let p = yt_cookies_path();
    if let Ok(text) = std::fs::read_to_string(&p) {
        return text.contains("SAPISID")
            || text.contains("__Secure-3PAPISID")
            || text.contains("LOGIN_INFO")
            || text.contains("\tSID\t");
    }
    false
}

pub fn repair_saved_cookies_if_needed() {
    let p = yt_cookies_path();
    let Ok(text) = std::fs::read_to_string(&p) else {
        return;
    };
    let mut changed = false;
    let mut fixed_lines: Vec<String> = Vec::new();

    for line in text.lines() {
        let trimmed = line.trim();
        if trimmed.is_empty() || trimmed.starts_with('#') {
            fixed_lines.push(line.to_string());
            continue;
        }
        let mut parts: Vec<&str> = line.split('\t').collect();
        if parts.len() >= 7 {
            let dom = parts[0].trim();
            if dom == "youtube.com" || dom == "google.com" || dom == "googleusercontent.com" {
                let new_dom = format!(".{dom}");
                parts[1] = "TRUE";
                let rebuilt = format!("{}\t{}", new_dom, parts[1..].join("\t"));
                fixed_lines.push(rebuilt);
                changed = true;
                continue;
            }
            if dom.starts_with('.') && parts[1] != "TRUE" {
                parts[1] = "TRUE";
                fixed_lines.push(parts.join("\t"));
                changed = true;
                continue;
            }
        }
        fixed_lines.push(line.to_string());
    }

    if changed {
        let mut out = fixed_lines.join("\n");
        out.push('\n');
        let _ = std::fs::write(&p, out);
    }
}

pub fn open_login_window(app: &AppHandle) -> Result<(), String> {
    if let Some(existing) = app.get_webview_window("yt_login") {
        let _ = existing.unminimize();
        let _ = existing.set_focus();
        return Ok(());
    }

    let url = Url::parse("https://www.youtube.com/").map_err(|e| e.to_string())?;
    WebviewWindowBuilder::new(app, "yt_login", WebviewUrl::External(url))
        .title("YouTube / Google Login - Video Player Pro")
        .inner_size(980.0, 720.0)
        .center()
        .build()
        .map_err(|e| format!("Kh\u{00F4}ng m\u{1EDF} \u{0111}\u{01B0}\u{1EE3}c c\u{1EED}a s\u{1ED5} \u{0111}\u{0103}ng nh\u{1EAD}p: {e}"))?;
    Ok(())
}

pub fn close_login_window(app: &AppHandle) {
    if let Some(win) = app.get_webview_window("yt_login") {
        let _ = win.destroy();
    }
    if let Some(win) = app.get_webview_window("yt_refresh") {
        let _ = win.destroy();
    }
}

pub fn capture_login_cookies_from_window(
    win: &WebviewWindow,
    close_after: bool,
) -> Result<usize, String> {
    let target_urls = [
        "https://www.youtube.com/",
        "https://m.youtube.com/",
        "https://music.youtube.com/",
        "https://accounts.google.com/",
        "https://www.google.com/",
    ];

    let mut dedup: HashMap<(String, String), (String, String, String, bool, String)> =
        HashMap::new();

    for raw_url in target_urls {
        let Ok(parsed) = Url::parse(raw_url) else {
            continue;
        };
        let fallback_host = parsed.host_str().unwrap_or("youtube.com").to_string();
        if let Ok(cookies) = win.cookies_for_url(parsed) {
            for c in cookies {
                let raw_dom = c
                    .domain()
                    .unwrap_or(fallback_host.as_str())
                    .trim()
                    .trim_start_matches('.');
                if raw_dom.is_empty() {
                    continue;
                }
                let (domain, include_sub) = if raw_dom == "youtube.com"
                    || raw_dom == "google.com"
                    || raw_dom == "googleusercontent.com"
                {
                    (format!(".{raw_dom}"), "TRUE".to_string())
                } else if raw_dom.starts_with("www.")
                    || raw_dom.starts_with("accounts.")
                    || raw_dom.starts_with("music.")
                    || raw_dom.starts_with("studio.")
                {
                    (raw_dom.to_string(), "FALSE".to_string())
                } else {
                    (format!(".{raw_dom}"), "TRUE".to_string())
                };

                let path = c.path().unwrap_or("/").to_string();
                let secure = c.secure().unwrap_or(true);
                let name = c.name().to_string();
                let value = c.value().to_string();
                if name.is_empty() || value.is_empty() {
                    continue;
                }
                dedup.insert(
                    (domain.clone(), name),
                    (domain, include_sub, path, secure, value),
                );
            }
        }
    }

    let has_auth = dedup.keys().any(|(_, n)| {
        matches!(
            n.as_str(),
            "SAPISID" | "__Secure-3PAPISID" | "SID" | "__Secure-3PSID" | "LOGIN_INFO"
        )
    });

    if !has_auth {
        return Err(
            "Ch\u{01B0}a ph\u{00E1}t hi\u{1EC7}n phi\u{00EA}n \u{0111}\u{0103}ng nh\u{1EAD}p Google. H\u{00E3}y \u{0111}\u{0103}ng nh\u{1EAD}p YouTube trong c\u{1EED}a s\u{1ED5} v\u{1EEB}a m\u{1EDF} r\u{1ED3}i b\u{1EA5}m 'L\u{01B0}u phi\u{00EA}n Google'."
                .to_string(),
        );
    }

    let mut out = String::from("# Netscape HTTP Cookie File\n");
    for ((_, name), (domain, include_sub, path, secure, value)) in &dedup {
        let sec_str = if *secure { "TRUE" } else { "FALSE" };
        out.push_str(&format!(
            "{domain}\t{include_sub}\t{path}\t{sec_str}\t2147483647\t{name}\t{value}\n"
        ));
    }

    std::fs::write(yt_cookies_path(), out).map_err(|e| e.to_string())?;
    if close_after {
        let _ = win.destroy();
    }
    Ok(dedup.len())
}

/// Tu dong lam moi cookie YouTube ngam tu ho so WebView2 da dang nhap san
pub async fn silent_refresh_cookies(app: AppHandle) -> Result<usize, String> {
    if let Some(old) = app.get_webview_window("yt_refresh") {
        let _ = old.destroy();
    }
    let url = Url::parse("https://www.youtube.com/").map_err(|e| e.to_string())?;
    {
        let _win = WebviewWindowBuilder::new(&app, "yt_refresh", WebviewUrl::External(url))
            .title("Refreshing YouTube Session")
            .inner_size(800.0, 600.0)
            .visible(false)
            .skip_taskbar(true)
            .build()
            .map_err(|e| e.to_string())?;
    }
    tokio::time::sleep(Duration::from_secs(4)).await;
    if let Some(win) = app.get_webview_window("yt_refresh") {
        let res = capture_login_cookies_from_window(&win, true);
        if res.is_err() {
            let _ = win.destroy();
        }
        res
    } else {
        Err("Kh\u{00F4}ng th\u{1EC3} l\u{00E0}m m\u{1EDB}i phi\u{00EA}n Google".to_string())
    }
}

pub fn capture_login_cookies(app: &AppHandle) -> Result<usize, String> {
    let win = app.get_webview_window("yt_login").ok_or_else(|| {
        "C\u{1EED}a s\u{1ED5} \u{0111}\u{0103}ng nh\u{1EAD}p Google ch\u{01B0}a \u{0111}\u{01B0}\u{1EE3}c m\u{1EDF}. H\u{00E3}y b\u{1EA5}m '\u{0110}\u{0103}ng nh\u{1EAD}p Google' tr\u{01B0}\u{1EDB}c.".to_string()
    })?;
    capture_login_cookies_from_window(&win, true)
}

pub fn import_cookies_file() -> Result<Option<usize>, String> {
    let Some(path) = rfd::FileDialog::new()
        .add_filter("Cookies TXT", &["txt"])
        .pick_file()
    else {
        return Ok(None);
    };
    let text = std::fs::read_to_string(&path).map_err(|e| e.to_string())?;
    if !text.contains("youtube.com") && !text.contains("google.com") {
        return Err("T\u{1EC7}p cookies.txt kh\u{00F4}ng ch\u{1EE9}a d\u{1EEF} li\u{1EC7}u YouTube/Google".to_string());
    }
    let count = text
        .lines()
        .filter(|l| !l.trim().is_empty() && !l.trim_start().starts_with('#'))
        .count();
    std::fs::write(yt_cookies_path(), text).map_err(|e| e.to_string())?;
    repair_saved_cookies_if_needed();
    Ok(Some(count))
}

pub fn logout(app: &AppHandle) -> Result<(), String> {
    let p = yt_cookies_path();
    if p.exists() {
        let _ = std::fs::remove_file(&p);
    }
    close_login_window(app);
    Ok(())
}