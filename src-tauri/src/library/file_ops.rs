use serde::{Deserialize, Serialize};
use std::path::{Path, PathBuf};
use std::thread;
use std::time::{Duration, UNIX_EPOCH};

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct FileDetails {
    pub path: String,
    pub file_name: String,
    pub folder_path: String,
    pub size: u64,
    pub extension: String,
    pub modified_ms: u64,
    pub exists: bool,
}

fn sanitize_name(raw: &str) -> String {
    let invalid = ['<', '>', ':', '"', '/', '\\', '|', '?', '*'];
    raw.trim()
        .chars()
        .map(|c| if invalid.contains(&c) || c.is_control() { '_' } else { c })
        .collect::<String>()
        .trim_end_matches('.')
        .trim()
        .to_string()
}

fn unique_path_in_dir(dest_dir: &Path, file_name: &str) -> PathBuf {
    let candidate = dest_dir.join(file_name);
    if !candidate.exists() {
        return candidate;
    }
    let stem = Path::new(file_name)
        .file_stem()
        .and_then(|s| s.to_str())
        .unwrap_or("video");
    let ext = Path::new(file_name)
        .extension()
        .and_then(|e| e.to_str())
        .unwrap_or("");
    for i in 2..=999 {
        let next_name = if ext.is_empty() {
            format!("{stem} ({i})")
        } else {
            format!("{stem} ({i}).{ext}")
        };
        let p = dest_dir.join(next_name);
        if !p.exists() {
            return p;
        }
    }
    candidate
}

fn retry_fs<T, F>(mut op: F) -> Result<T, String>
where
    F: FnMut() -> std::io::Result<T>,
{
    let mut last_err = String::new();
    for attempt in 0..6 {
        match op() {
            Ok(v) => return Ok(v),
            Err(e) => {
                last_err = e.to_string();
                if attempt < 5 {
                    thread::sleep(Duration::from_millis(120));
                }
            }
        }
    }
    Err(last_err)
}

pub fn rename_video_file(old_path: &str, new_name_input: &str) -> Result<String, String> {
    let src = PathBuf::from(old_path);
    if !src.exists() {
        return Err("Kh\u{00F4}ng t\u{00EC}m th\u{1EA5}y t\u{1EC7}p g\u{1ED1}c".to_string());
    }
    let clean = sanitize_name(new_name_input);
    if clean.is_empty() {
        return Err("T\u{00EA}n t\u{1EC7}p kh\u{00F4}ng h\u{1EE3}p l\u{1EC7}".to_string());
    }
    let final_name = if Path::new(&clean).extension().is_none() {
        if let Some(orig_ext) = src.extension().and_then(|e| e.to_str()) {
            format!("{clean}.{orig_ext}")
        } else {
            clean
        }
    } else {
        clean
    };

    let parent = src.parent().ok_or("Kh\u{00F4}ng x\u{00E1}c \u{0111}\u{1ECB}nh \u{0111}\u{01B0}\u{1EE3}c th\u{01B0} m\u{1EE5}c ch\u{1EE9}a t\u{1EC7}p")?;
    let dest = parent.join(&final_name);
    if dest.to_string_lossy().eq_ignore_ascii_case(old_path) {
        return Ok(old_path.to_string());
    }
    if dest.exists() {
        return Err("T\u{00EA}n t\u{1EC7}p \u{0111}\u{00E3} t\u{1ED3}n t\u{1EA1}i trong th\u{01B0} m\u{1EE5}c n\u{00E0}y".to_string());
    }

    retry_fs(|| std::fs::rename(&src, &dest))?;
    Ok(dest.to_string_lossy().to_string())
}

pub fn move_video_file(src_path: &str, dest_dir: &str) -> Result<String, String> {
    let src = PathBuf::from(src_path);
    let dir = PathBuf::from(dest_dir);
    if !src.exists() {
        return Err("Kh\u{00F4}ng t\u{00EC}m th\u{1EA5}y t\u{1EC7}p ngu\u{1ED3}n".to_string());
    }
    if !dir.exists() || !dir.is_dir() {
        return Err("Th\u{01B0} m\u{1EE5}c \u{0111}\u{00ED}ch kh\u{00F4}ng t\u{1ED3}n t\u{1EA1}i".to_string());
    }
    if let Some(parent) = src.parent() {
        if parent.to_string_lossy().eq_ignore_ascii_case(dest_dir) {
            return Ok(src_path.to_string());
        }
    }

    let file_name = src
        .file_name()
        .and_then(|n| n.to_str())
        .ok_or("Kh\u{00F4}ng \u{0111}\u{1ECD}c \u{0111}\u{01B0}\u{1EE3}c t\u{00EA}n t\u{1EC7}p")?;
    let dest = unique_path_in_dir(&dir, file_name);

    if retry_fs(|| std::fs::rename(&src, &dest)).is_err() {
        // Fallback cho di chuyen khac o dia (vd C:\ -> D:\)
        std::fs::copy(&src, &dest).map_err(|e| format!("L\u{1ED7}i sao ch\u{00E9}p: {e}"))?;
        if let Err(e) = retry_fs(|| std::fs::remove_file(&src)) {
            let _ = std::fs::remove_file(&dest);
            return Err(format!("Kh\u{00F4}ng x\u{00F3}a \u{0111}\u{01B0}\u{1EE3}c t\u{1EC7}p g\u{1ED1}c sau khi ch\u{00E9}p: {e}"));
        }
    }
    Ok(dest.to_string_lossy().to_string())
}

pub fn copy_video_file(src_path: &str, dest_dir: &str) -> Result<String, String> {
    let src = PathBuf::from(src_path);
    let dir = PathBuf::from(dest_dir);
    if !src.exists() {
        return Err("Kh\u{00F4}ng t\u{00EC}m th\u{1EA5}y t\u{1EC7}p ngu\u{1ED3}n".to_string());
    }
    if !dir.exists() || !dir.is_dir() {
        return Err("Th\u{01B0} m\u{1EE5}c \u{0111}\u{00ED}ch kh\u{00F4}ng t\u{1ED3}n t\u{1EA1}i".to_string());
    }
    let file_name = src
        .file_name()
        .and_then(|n| n.to_str())
        .ok_or("Kh\u{00F4}ng \u{0111}\u{1ECD}c \u{0111}\u{01B0}\u{1EE3}c t\u{00EA}n t\u{1EC7}p")?;
    let dest = unique_path_in_dir(&dir, file_name);
    std::fs::copy(&src, &dest).map_err(|e| e.to_string())?;
    Ok(dest.to_string_lossy().to_string())
}

#[cfg(target_os = "windows")]
fn move_to_recycle_bin(path: &str) -> Result<(), String> {
    use std::ffi::c_void;
    use std::os::windows::ffi::OsStrExt;

    #[repr(C)]
    struct ShFileOpStructW {
        hwnd: *mut c_void,
        w_func: u32,
        p_from: *const u16,
        p_to: *const u16,
        f_flags: u16,
        f_any_operations_aborted: i32,
        h_name_mappings: *mut c_void,
        lpsz_progress_title: *const u16,
    }

    #[link(name = "shell32")]
    extern "system" {
        fn SHFileOperationW(lp_file_op: *mut ShFileOpStructW) -> i32;
    }

    let clean = path.replace('/', "\\").trim_start_matches("\\\\?\\").to_string();
    let mut wide: Vec<u16> = std::ffi::OsStr::new(&clean).encode_wide().collect();
    wide.push(0);
    wide.push(0);

    for attempt in 0..5 {
        let mut op = ShFileOpStructW {
            hwnd: std::ptr::null_mut(),
            w_func: 3, // FO_DELETE
            p_from: wide.as_ptr(),
            p_to: std::ptr::null(),
            f_flags: 0x0040 | 0x0010 | 0x0004 | 0x0400, // ALLOWUNDO | NOCONFIRMATION | SILENT | NOERRORUI
            f_any_operations_aborted: 0,
            h_name_mappings: std::ptr::null_mut(),
            lpsz_progress_title: std::ptr::null(),
        };
        let ret = unsafe { SHFileOperationW(&mut op) };
        if ret == 0 && op.f_any_operations_aborted == 0 {
            return Ok(());
        }
        if attempt < 4 {
            thread::sleep(Duration::from_millis(140));
        } else {
            return Err(format!("Kh\u{00F4}ng th\u{1EC3} chuy\u{1EC3}n v\u{00E0}o Th\u{00F9}ng r\u{00E1}c (m\u{00E3} {ret})"));
        }
    }
    Ok(())
}

#[cfg(not(target_os = "windows"))]
fn move_to_recycle_bin(path: &str) -> Result<(), String> {
    std::fs::remove_file(path).map_err(|e| e.to_string())
}

pub fn delete_video_file(path: &str, permanent: bool) -> Result<(), String> {
    if !Path::new(path).exists() {
        return Ok(());
    }
    if permanent {
        retry_fs(|| std::fs::remove_file(path))
    } else {
        move_to_recycle_bin(path)
    }
}

pub fn create_folder(parent_dir: &str, folder_name: &str) -> Result<String, String> {
    let clean = sanitize_name(folder_name);
    if clean.is_empty() {
        return Err("T\u{00EA}n th\u{01B0} m\u{1EE5}c kh\u{00F4}ng h\u{1EE3}p l\u{1EC7}".to_string());
    }
    let target = PathBuf::from(parent_dir).join(&clean);
    std::fs::create_dir_all(&target).map_err(|e| e.to_string())?;
    Ok(target.to_string_lossy().to_string())
}

#[cfg(target_os = "windows")]
pub fn reveal_in_explorer(path: &str) -> Result<(), String> {
    use std::os::windows::process::CommandExt;
    let clean = path.replace('/', "\\");
    std::process::Command::new("explorer.exe")
        .raw_arg(format!("/select,\"{clean}\""))
        .spawn()
        .map_err(|e| e.to_string())?;
    Ok(())
}

#[cfg(not(target_os = "windows"))]
pub fn reveal_in_explorer(_path: &str) -> Result<(), String> {
    Ok(())
}

pub fn get_file_details(path: &str) -> Result<FileDetails, String> {
    let p = Path::new(path);
    if !p.exists() {
        return Ok(FileDetails {
            path: path.to_string(),
            file_name: p.file_name().and_then(|n| n.to_str()).unwrap_or("").to_string(),
            folder_path: p.parent().map(|x| x.to_string_lossy().to_string()).unwrap_or_default(),
            size: 0,
            extension: String::new(),
            modified_ms: 0,
            exists: false,
        });
    }
    let meta = std::fs::metadata(p).map_err(|e| e.to_string())?;
    let modified_ms = meta
        .modified()
        .ok()
        .and_then(|t| t.duration_since(UNIX_EPOCH).ok())
        .map(|d| d.as_millis() as u64)
        .unwrap_or(0);
    Ok(FileDetails {
        path: path.to_string(),
        file_name: p.file_name().and_then(|n| n.to_str()).unwrap_or("Video").to_string(),
        folder_path: p.parent().map(|x| x.to_string_lossy().to_string()).unwrap_or_default(),
        size: meta.len(),
        extension: p
            .extension()
            .and_then(|e| e.to_str())
            .map(|s| s.to_uppercase())
            .unwrap_or_default(),
        modified_ms,
        exists: true,
    })
}

pub fn path_exists(path: &str) -> bool {
    Path::new(path).exists()
}