use crate::library::scanner::app_data_dir;
use std::collections::HashMap;
use std::path::PathBuf;
use tauri::{AppHandle, Manager, Url, WebviewUrl, WebviewWindowBuilder};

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
        .user_agent(
            "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36",
        )
        .build()
        .map_err(|e| format!("Kh\u{00F4}ng m\u{1EDF} \u{0111}\u{01B0}\u{1EE3}c c\u{1EED}a s\u{1ED5} \u{0111}\u{0103}ng nh\u{1EAD}p: {e}"))?;
    Ok(())
}

pub fn capture_login_cookies(app: &AppHandle) -> Result<usize, String> {
    let win = app.get_webview_window("yt_login").ok_or_else(|| {
        "C\u{1EED}a s\u{1ED5} \u{0111}\u{0103}ng nh\u{1EAD}p Google ch\u{01B0}a \u{0111}\u{01B0}\u{1EE3}c m\u{1EDF}. H\u{00E3}y b\u{1EA5}m '\u{0110}\u{0103}ng nh\u{1EAD}p Google' tr\u{01B0}\u{1EDB}c.".to_string()
    })?;

    let target_urls = [
        "https://www.youtube.com/",
        "https://music.youtube.com/",
        "https://accounts.google.com/",
        "https://www.google.com/",
    ];

    let mut dedup: HashMap<(String, String), (String, String, bool, String)> = HashMap::new();
    for raw_url in target_urls {
        let Ok(parsed) = Url::parse(raw_url) else {
            continue;
        };
        if let Ok(cookies) = win.cookies_for_url(parsed) {
            for c in cookies {
                let domain = c.domain().unwrap_or(".youtube.com").to_string();
                let path = c.path().unwrap_or("/").to_string();
                let secure = c.secure().unwrap_or(true);
                let name = c.name().to_string();
                let value = c.value().to_string();
                if name.is_empty() || value.is_empty() {
                    continue;
                }
                dedup.insert((domain.clone(), name), (domain, path, secure, value));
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
            "Ch\u{01B0}a ph\u{00E1}t hi\u{1EC7}n phi\u{00EA}n \u{0111}\u{0103}ng nh\u{1EAD}p Google. H\u{00E3}y b\u{1EA5}m '\u{0110}\u{0103}ng nh\u{1EAD}p' \u{1EDF} g\u{00F3}c tr\u{00EA}n ph\u{1EA3}i YouTube trong c\u{1EED}a s\u{1ED5} v\u{1EEB}a m\u{1EDF}, \u{0111}\u{0103}ng nh\u{1EAD}p xong r\u{1ED3}i b\u{1EA5}m 'L\u{01B0}u phi\u{00EA}n'.".to_string(),
        );
    }

    let mut out = String::from("# Netscape HTTP Cookie File\n");
    for ((_, name), (domain, path, secure, value)) in &dedup {
        let include_sub = if domain.starts_with('.') { "TRUE" } else { "FALSE" };
        let sec_str = if *secure { "TRUE" } else { "FALSE" };
        out.push_str(&format!(
            "{domain}\t{include_sub}\t{path}\t{sec_str}\t2147483647\t{name}\t{value}\n"
        ));
    }

    std::fs::write(yt_cookies_path(), out).map_err(|e| e.to_string())?;
    let _ = win.close();
    Ok(dedup.len())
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
    Ok(Some(count))
}

pub fn logout(app: &AppHandle) -> Result<(), String> {
    let p = yt_cookies_path();
    if p.exists() {
        let _ = std::fs::remove_file(&p);
    }
    if let Some(win) = app.get_webview_window("yt_login") {
        let _ = win.clear_all_browsing_data();
        let _ = win.close();
    }
    Ok(())
}