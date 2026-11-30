use crate::library::file_ops::delete_video_file;
use crate::library::scanner::app_data_dir;
use crate::vault::crypto::{
    decode_hex, decrypt_file_chunked, derive_kek, encode_hex, encrypt_file_chunked, open_bytes,
    random_bytes, random_hex, seal_bytes,
};
use serde::{Deserialize, Serialize};
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex};
use std::time::{SystemTime, UNIX_EPOCH};

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum VaultMode {
    Locked,
    Real,
    Decoy,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct VaultItem {
    pub id: String,
    pub name: String,
    pub extension: String,
    pub size: u64,
    pub added_at_ms: u64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct VaultItemView {
    pub id: String,
    pub name: String,
    pub extension: String,
    pub size: u64,
    pub added_at_ms: u64,
    pub stream_url: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct VaultStatus {
    pub initialized: bool,
    pub unlocked: bool,
    pub is_decoy: bool,
    pub has_decoy: bool,
    pub auto_lock_on_minimize: bool,
    pub item_count: usize,
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct VaultOpProgress {
    pub active: bool,
    pub kind: String, // idle | import | export
    pub current_name: String,
    pub done_count: usize,
    pub total_count: usize,
    pub percent: f64,
    pub message: String,
    pub error: Option<String>,
}

fn default_true() -> bool {
    true
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase")]
struct VaultMetaDisk {
    #[serde(default)]
    real_salt_hex: String,
    #[serde(default)]
    real_dek_enc: String,
    #[serde(default)]
    real_items_enc: String,
    #[serde(default)]
    decoy_salt_hex: Option<String>,
    #[serde(default)]
    decoy_dek_enc: Option<String>,
    #[serde(default)]
    decoy_items_enc: Option<String>,
    #[serde(default = "default_true")]
    auto_lock_on_minimize: bool,
}

struct VaultSession {
    mode: VaultMode,
    dek: Option<[u8; 32]>,
    session_token: String,
    items: Vec<VaultItem>,
}

impl Default for VaultSession {
    fn default() -> Self {
        Self {
            mode: VaultMode::Locked,
            dek: None,
            session_token: String::new(),
            items: Vec::new(),
        }
    }
}

#[derive(Clone, Default)]
pub struct VaultManager {
    session: Arc<Mutex<VaultSession>>,
    progress: Arc<Mutex<VaultOpProgress>>,
}

fn now_ms() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .unwrap_or_default()
        .as_millis() as u64
}

fn vault_root_dir() -> PathBuf {
    let dir = app_data_dir().join("vault");
    let _ = std::fs::create_dir_all(&dir);
    dir
}

fn vault_blobs_dir() -> PathBuf {
    let dir = vault_root_dir().join("blobs");
    let _ = std::fs::create_dir_all(&dir);
    dir
}

fn vault_meta_path() -> PathBuf {
    vault_root_dir().join("meta.json")
}

fn load_meta() -> Option<VaultMetaDisk> {
    let text = std::fs::read_to_string(vault_meta_path()).ok()?;
    let meta: VaultMetaDisk = serde_json::from_str(&text).ok()?;
    if meta.real_salt_hex.is_empty() || meta.real_dek_enc.is_empty() {
        return None;
    }
    Some(meta)
}

fn save_meta(meta: &VaultMetaDisk) -> Result<(), String> {
    let _ = vault_root_dir();
    let json = serde_json::to_string_pretty(meta).map_err(|e| e.to_string())?;
    std::fs::write(vault_meta_path(), json).map_err(|e| e.to_string())
}

fn parse_salt16(hex_str: &str) -> Result<[u8; 16], String> {
    let v = decode_hex(hex_str)?;
    if v.len() != 16 {
        return Err("Salt kh\u{00F4}ng h\u{1EE3}p l\u{1EC7}".to_string());
    }
    let mut arr = [0u8; 16];
    arr.copy_from_slice(&v);
    Ok(arr)
}

fn try_unwrap_dek(pin: &str, salt_hex: &str, dek_enc: &str) -> Option<[u8; 32]> {
    let salt = parse_salt16(salt_hex).ok()?;
    let kek = derive_kek(pin, &salt).ok()?;
    let raw = open_bytes(&kek, dek_enc).ok()?;
    if raw.len() != 32 {
        return None;
    }
    let mut dek = [0u8; 32];
    dek.copy_from_slice(&raw);
    Some(dek)
}

fn unique_dest_file(dest_dir: &Path, name: &str) -> PathBuf {
    let first = dest_dir.join(name);
    if !first.exists() {
        return first;
    }
    let stem = Path::new(name)
        .file_stem()
        .and_then(|s| s.to_str())
        .unwrap_or("video");
    let ext = Path::new(name)
        .extension()
        .and_then(|e| e.to_str())
        .unwrap_or("");
    for i in 2..=999 {
        let cand = if ext.is_empty() {
            dest_dir.join(format!("{stem} ({i})"))
        } else {
            dest_dir.join(format!("{stem} ({i}).{ext}"))
        };
        if !cand.exists() {
            return cand;
        }
    }
    first
}

impl VaultManager {
    pub fn get_status(&self) -> VaultStatus {
        let meta = load_meta();
        let sess = self.session.lock().unwrap();
        VaultStatus {
            initialized: meta.is_some(),
            unlocked: sess.mode != VaultMode::Locked,
            is_decoy: sess.mode == VaultMode::Decoy,
            has_decoy: meta
                .as_ref()
                .map(|m| m.decoy_dek_enc.as_ref().map(|s| !s.is_empty()).unwrap_or(false))
                .unwrap_or(false),
            auto_lock_on_minimize: meta.as_ref().map(|m| m.auto_lock_on_minimize).unwrap_or(true),
            item_count: if sess.mode != VaultMode::Locked {
                sess.items.len()
            } else {
                0
            },
        }
    }

    pub fn should_auto_lock_on_minimize(&self) -> bool {
        let unlocked = self
            .session
            .lock()
            .map(|s| s.mode != VaultMode::Locked)
            .unwrap_or(false);
        if !unlocked {
            return false;
        }
        load_meta().map(|m| m.auto_lock_on_minimize).unwrap_or(true)
    }

    pub fn lock(&self) -> bool {
        let mut sess = self.session.lock().unwrap();
        let was_unlocked = sess.mode != VaultMode::Locked;
        if let Some(ref mut k) = sess.dek {
            for b in k.iter_mut() {
                *b = 0;
            }
        }
        sess.dek = None;
        sess.mode = VaultMode::Locked;
        sess.session_token.clear();
        sess.items.clear();
        was_unlocked
    }

    pub fn setup(&self, real_pin: String, decoy_pin: Option<String>) -> Result<VaultStatus, String> {
        let rpin = real_pin.trim();
        if rpin.len() < 4 {
            return Err("M\u{00E3} PIN ph\u{1EA3}i c\u{00F3} \u{00ED}t nh\u{1EA5}t 4 k\u{00FD} t\u{1EF1}".to_string());
        }
        if load_meta().is_some() {
            return Err("Kho B\u{1EA3}o M\u{1EAD}t \u{0111}\u{00E3} \u{0111}\u{01B0}\u{1EE3}c thi\u{1EBF}t l\u{1EAD}p tr\u{01B0}\u{1EDB}c \u{0111}\u{00F3}".to_string());
        }

        let dpin_opt = decoy_pin
            .map(|s| s.trim().to_string())
            .filter(|s| !s.is_empty());
        if let Some(ref dp) = dpin_opt {
            if dp.len() < 4 {
                return Err("M\u{00E3} PIN gi\u{1EA3} (Decoy) ph\u{1EA3}i c\u{00F3} \u{00ED}t nh\u{1EA5}t 4 k\u{00FD} t\u{1EF1}".to_string());
            }
            if dp == rpin {
                return Err("M\u{00E3} PIN gi\u{1EA3} kh\u{00F4}ng \u{0111}\u{01B0}\u{1EE3}c tr\u{00F9}ng v\u{1EDB}i PIN th\u{1EAD}t".to_string());
            }
        }

        let real_salt = random_bytes::<16>();
        let real_kek = derive_kek(rpin, &real_salt)?;
        let real_dek = random_bytes::<32>();
        let real_dek_enc = seal_bytes(&real_kek, &real_dek)?;
        let empty_items_json = "[]";
        let real_items_enc = seal_bytes(&real_dek, empty_items_json.as_bytes())?;

        let (decoy_salt_hex, decoy_dek_enc, decoy_items_enc) = if let Some(ref dp) = dpin_opt {
            let dsalt = random_bytes::<16>();
            let dkek = derive_kek(dp, &dsalt)?;
            let ddek = random_bytes::<32>();
            let ddek_enc = seal_bytes(&dkek, &ddek)?;
            let ditems_enc = seal_bytes(&ddek, empty_items_json.as_bytes())?;
            (Some(encode_hex(&dsalt)), Some(ddek_enc), Some(ditems_enc))
        } else {
            (None, None, None)
        };

        let meta = VaultMetaDisk {
            real_salt_hex: encode_hex(&real_salt),
            real_dek_enc,
            real_items_enc,
            decoy_salt_hex,
            decoy_dek_enc,
            decoy_items_enc,
            auto_lock_on_minimize: true,
        };
        save_meta(&meta)?;

        {
            let mut sess = self.session.lock().unwrap();
            sess.mode = VaultMode::Real;
            sess.dek = Some(real_dek);
            sess.session_token = random_hex(16);
            sess.items = Vec::new();
        }
        Ok(self.get_status())
    }

    pub fn unlock(&self, pin: String) -> Result<VaultStatus, String> {
        let p = pin.trim();
        let meta = load_meta()
            .ok_or_else(|| "Kho B\u{1EA3}o M\u{1EAD}t ch\u{01B0}a \u{0111}\u{01B0}\u{1EE3}c thi\u{1EBF}t l\u{1EAD}p".to_string())?;

        if let Some(dek) = try_unwrap_dek(p, &meta.real_salt_hex, &meta.real_dek_enc) {
            let items: Vec<VaultItem> = open_bytes(&dek, &meta.real_items_enc)
                .ok()
                .and_then(|b| serde_json::from_slice(&b).ok())
                .unwrap_or_default();
            let mut sess = self.session.lock().unwrap();
            sess.mode = VaultMode::Real;
            sess.dek = Some(dek);
            sess.session_token = random_hex(16);
            sess.items = items;
            drop(sess);
            return Ok(self.get_status());
        }

        if let (Some(dsalt), Some(ddek_enc)) = (&meta.decoy_salt_hex, &meta.decoy_dek_enc) {
            if let Some(dek) = try_unwrap_dek(p, dsalt, ddek_enc) {
                let items: Vec<VaultItem> = meta
                    .decoy_items_enc
                    .as_deref()
                    .and_then(|enc| open_bytes(&dek, enc).ok())
                    .and_then(|b| serde_json::from_slice(&b).ok())
                    .unwrap_or_default();
                let mut sess = self.session.lock().unwrap();
                sess.mode = VaultMode::Decoy;
                sess.dek = Some(dek);
                sess.session_token = random_hex(16);
                sess.items = items;
                drop(sess);
                return Ok(self.get_status());
            }
        }

        Err("M\u{00E3} PIN kh\u{00F4}ng \u{0111}\u{00FA}ng".to_string())
    }

    pub fn set_auto_lock(&self, enabled: bool) -> Result<VaultStatus, String> {
        let mut meta = load_meta().ok_or("Kho ch\u{01B0}a kh\u{1EDF}i t\u{1EA1}o")?;
        meta.auto_lock_on_minimize = enabled;
        save_meta(&meta)?;
        Ok(self.get_status())
    }

    pub fn change_real_pin(&self, old_pin: String, new_pin: String) -> Result<(), String> {
        let np = new_pin.trim();
        if np.len() < 4 {
            return Err("M\u{00E3} PIN m\u{1EDB}i ph\u{1EA3}i c\u{00F3} \u{00ED}t nh\u{1EA5}t 4 k\u{00FD} t\u{1EF1}".to_string());
        }
        let mut meta = load_meta().ok_or("Kho ch\u{01B0}a kh\u{1EDF}i t\u{1EA1}o")?;
        {
            let sess = self.session.lock().unwrap();
            if sess.mode != VaultMode::Real {
                return Err("Kh\u{00F4}ng th\u{1EC3} \u{0111}\u{1ED5}i PIN trong tr\u{1EA1}ng th\u{00E1}i hi\u{1EC7}n t\u{1EA1}i".to_string());
            }
        }
        let Some(dek) = try_unwrap_dek(old_pin.trim(), &meta.real_salt_hex, &meta.real_dek_enc) else {
            return Err("M\u{00E3} PIN hi\u{1EC7}n t\u{1EA1}i kh\u{00F4}ng \u{0111}\u{00FA}ng".to_string());
        };
        // Khong cho phep trung voi Decoy PIN dang dung
        if let (Some(dsalt), Some(ddek_enc)) = (&meta.decoy_salt_hex, &meta.decoy_dek_enc) {
            if try_unwrap_dek(np, dsalt, ddek_enc).is_some() {
                return Err("M\u{00E3} PIN m\u{1EDB}i kh\u{00F4}ng \u{0111}\u{01B0}\u{1EE3}c tr\u{00F9}ng PIN gi\u{1EA3} (Decoy)".to_string());
            }
        }
        let new_salt = random_bytes::<16>();
        let new_kek = derive_kek(np, &new_salt)?;
        meta.real_salt_hex = encode_hex(&new_salt);
        meta.real_dek_enc = seal_bytes(&new_kek, &dek)?;
        save_meta(&meta)?;
        Ok(())
    }

    pub fn set_decoy_pin(&self, new_decoy_pin: Option<String>) -> Result<VaultStatus, String> {
        let mut meta = load_meta().ok_or("Kho ch\u{01B0}a kh\u{1EDF}i t\u{1EA1}o")?;
        {
            let sess = self.session.lock().unwrap();
            if sess.mode != VaultMode::Real {
                return Err("Ch\u{1EC9} h\u{1ED7} tr\u{1EE3} c\u{1EA5}u h\u{00EC}nh trong Kho ch\u{00ED}nh".to_string());
            }
        }
        let clean = new_decoy_pin
            .map(|s| s.trim().to_string())
            .filter(|s| !s.is_empty());

        if let Some(dp) = clean {
            if dp.len() < 4 {
                return Err("M\u{00E3} PIN gi\u{1EA3} ph\u{1EA3}i c\u{00F3} \u{00ED}t nh\u{1EA5}t 4 k\u{00FD} t\u{1EF1}".to_string());
            }
            if try_unwrap_dek(&dp, &meta.real_salt_hex, &meta.real_dek_enc).is_some() {
                return Err("M\u{00E3} PIN gi\u{1EA3} kh\u{00F4}ng \u{0111}\u{01B0}\u{1EE3}c tr\u{00F9}ng v\u{1EDB}i PIN th\u{1EAD}t".to_string());
            }
            let dsalt = random_bytes::<16>();
            let dkek = derive_kek(&dp, &dsalt)?;
            let ddek = random_bytes::<32>();
            meta.decoy_salt_hex = Some(encode_hex(&dsalt));
            meta.decoy_dek_enc = Some(seal_bytes(&dkek, &ddek)?);
            meta.decoy_items_enc = Some(seal_bytes(&ddek, b"[]")?);
        } else {
            meta.decoy_salt_hex = None;
            meta.decoy_dek_enc = None;
            meta.decoy_items_enc = None;
        }
        save_meta(&meta)?;
        Ok(self.get_status())
    }

    fn persist_active_items_locked(sess: &VaultSession) -> Result<(), String> {
        let Some(dek) = sess.dek else {
            return Err("Kho \u{0111}ang kh\u{00F3}a".to_string());
        };
        let mut meta = load_meta().ok_or("Kh\u{00F4}ng t\u{00EC}m th\u{1EA5}y meta.json")?;
        let json = serde_json::to_vec(&sess.items).map_err(|e| e.to_string())?;
        let enc = seal_bytes(&dek, &json)?;
        match sess.mode {
            VaultMode::Real => meta.real_items_enc = enc,
            VaultMode::Decoy => meta.decoy_items_enc = Some(enc),
            VaultMode::Locked => return Err("Kho \u{0111}ang kh\u{00F3}a".to_string()),
        }
        save_meta(&meta)
    }

    pub fn list_items(&self, proxy_port: u16) -> Result<Vec<VaultItemView>, String> {
        let sess = self.session.lock().unwrap();
        if sess.mode == VaultMode::Locked {
            return Err("Kho \u{0111}ang kh\u{00F3}a".to_string());
        }
        let token = &sess.session_token;
        Ok(sess
            .items
            .iter()
            .map(|it| VaultItemView {
                id: it.id.clone(),
                name: it.name.clone(),
                extension: it.extension.clone(),
                size: it.size,
                added_at_ms: it.added_at_ms,
                stream_url: format!("http://127.0.0.1:{proxy_port}/vault/stream/{token}/{}", it.id),
            })
            .collect())
    }

    pub fn get_stream_credentials(
        &self,
        token: &str,
        item_id: &str,
    ) -> Option<([u8; 32], PathBuf, String)> {
        let sess = self.session.lock().ok()?;
        if sess.mode == VaultMode::Locked || sess.session_token.is_empty() || sess.session_token != token {
            return None;
        }
        let dek = sess.dek?;
        let item = sess.items.iter().find(|i| i.id == item_id)?;
        let blob = vault_blobs_dir().join(format!("{}.vpv", item.id));
        if !blob.exists() {
            return None;
        }
        Some((dek, blob, item.extension.clone()))
    }

    pub fn get_op_progress(&self) -> VaultOpProgress {
        self.progress.lock().unwrap().clone()
    }

    pub fn start_import_files(
        &self,
        paths: Vec<String>,
        delete_original: bool,
    ) -> Result<(), String> {
        if paths.is_empty() {
            return Ok(());
        }
        let (dek, token_snapshot) = {
            let sess = self.session.lock().unwrap();
            if sess.mode == VaultMode::Locked {
                return Err("Kho B\u{1EA3}o M\u{1EAD}t \u{0111}ang kh\u{00F3}a".to_string());
            }
            let Some(k) = sess.dek else {
                return Err("Kh\u{00F4}ng c\u{00F3} kh\u{00F3}a m\u{00E3} h\u{00F3}a".to_string());
            };
            (k, sess.session_token.clone())
        };

        {
            let mut p = self.progress.lock().unwrap();
            if p.active {
                return Err("\u{0110}ang x\u{1EED} l\u{00FD} m\u{00E3} h\u{00F3}a/gi\u{1EA3}i m\u{00E3} t\u{1EC7}p kh\u{00E1}c...".to_string());
            }
            *p = VaultOpProgress {
                active: true,
                kind: "import".to_string(),
                current_name: String::new(),
                done_count: 0,
                total_count: paths.len(),
                percent: 0.0,
                message: "\u{0110}ang chu\u{1EA9}n b\u{1ECB} m\u{00E3} h\u{00F3}a AES-256-GCM...".to_string(),
                error: None,
            };
        }

        let mgr = self.clone();
        tauri::async_runtime::spawn_blocking(move || {
            let blobs = vault_blobs_dir();
            let total_files = paths.len();
            let mut ok_count = 0usize;
            let mut last_err: Option<String> = None;

            for (idx, src_str) in paths.iter().enumerate() {
                // Neu kho bi khoa giua chung -> dung ngay
                let still_valid = mgr
                    .session
                    .lock()
                    .map(|s| s.session_token == token_snapshot && s.mode != VaultMode::Locked)
                    .unwrap_or(false);
                if !still_valid {
                    last_err = Some("Kho \u{0111}\u{00E3} b\u{1ECB} kh\u{00F3}a trong qu\u{00E1} tr\u{00EC}nh nh\u{1EAD}p".to_string());
                    break;
                }

                let src = Path::new(src_str);
                let file_name = src
                    .file_name()
                    .and_then(|n| n.to_str())
                    .unwrap_or("Video.mp4")
                    .to_string();
                let ext = src
                    .extension()
                    .and_then(|e| e.to_str())
                    .map(|s| s.to_uppercase())
                    .unwrap_or_else(|| "MP4".to_string());

                let item_id = format!("v_{}_{}", now_ms(), random_hex(4));
                let dst = blobs.join(format!("{item_id}.vpv"));

                {
                    let mut p = mgr.progress.lock().unwrap();
                    p.current_name = file_name.clone();
                    p.done_count = idx;
                    p.message = format!(
                        "\u{0110}ang m\u{00E3} h\u{00F3}a ({}/{total_files}): {file_name}",
                        idx + 1
                    );
                }

                let prog_arc = Arc::clone(&mgr.progress);
                match encrypt_file_chunked(&dek, src, &dst, |done_b, total_b| {
                    let file_frac = if total_b > 0 {
                        done_b as f64 / total_b as f64
                    } else {
                        1.0
                    };
                    let overall = ((idx as f64 + file_frac) / total_files as f64 * 100.0).min(99.5);
                    if let Ok(mut p) = prog_arc.lock() {
                        p.percent = overall;
                    }
                }) {
                    Ok(plain_size) => {
                        let new_item = VaultItem {
                            id: item_id,
                            name: file_name,
                            extension: ext,
                            size: plain_size,
                            added_at_ms: now_ms(),
                        };
                        let saved = {
                            let mut sess = mgr.session.lock().unwrap();
                            if sess.session_token == token_snapshot && sess.mode != VaultMode::Locked {
                                sess.items.insert(0, new_item);
                                Self::persist_active_items_locked(&sess).is_ok()
                            } else {
                                false
                            }
                        };
                        if saved {
                            ok_count += 1;
                            if delete_original {
                                let _ = delete_video_file(src_str, true);
                            }
                        } else {
                            let _ = std::fs::remove_file(&dst);
                        }
                    }
                    Err(e) => {
                        let _ = std::fs::remove_file(&dst);
                        last_err = Some(e);
                    }
                }
            }

            let mut p = mgr.progress.lock().unwrap();
            p.active = false;
            p.done_count = ok_count;
            p.percent = 100.0;
            p.error = last_err.clone();
            p.message = if let Some(err) = last_err {
                format!("\u{0110}\u{00E3} m\u{00E3} h\u{00F3}a {ok_count}/{total_files} t\u{1EC7}p (L\u{1ED7}i: {err})")
            } else {
                format!("\u{0110}\u{00E3} m\u{00E3} h\u{00F3}a xong {ok_count} video v\u{00E0}o Kho B\u{1EA3}o M\u{1EAD}t")
            };
        });

        Ok(())
    }

    pub fn start_export_item(
        &self,
        item_id: String,
        dest_dir: String,
        remove_from_vault: bool,
    ) -> Result<(), String> {
        let (dek, token_snapshot, item) = {
            let sess = self.session.lock().unwrap();
            if sess.mode == VaultMode::Locked {
                return Err("Kho B\u{1EA3}o M\u{1EAD}t \u{0111}ang kh\u{00F3}a".to_string());
            }
            let dek = sess.dek.ok_or("Kh\u{00F4}ng c\u{00F3} kh\u{00F3}a")?;
            let it = sess
                .items
                .iter()
                .find(|x| x.id == item_id)
                .cloned()
                .ok_or("Kh\u{00F4}ng t\u{00EC}m th\u{1EA5}y video trong Kho")?;
            (dek, sess.session_token.clone(), it)
        };

        {
            let mut p = self.progress.lock().unwrap();
            if p.active {
                return Err("\u{0110}ang c\u{00F3} t\u{00E1}c v\u{1EE5} kh\u{00E1}c ch\u{1EA1}y...".to_string());
            }
            *p = VaultOpProgress {
                active: true,
                kind: "export".to_string(),
                current_name: item.name.clone(),
                done_count: 0,
                total_count: 1,
                percent: 0.0,
                message: format!("\u{0110}ang gi\u{1EA3}i m\u{00E3} xu\u{1EA5}t: {}", item.name),
                error: None,
            };
        }

        let mgr = self.clone();
        tauri::async_runtime::spawn_blocking(move || {
            let blob = vault_blobs_dir().join(format!("{}.vpv", item.id));
            let dst = unique_dest_file(Path::new(&dest_dir), &item.name);
            let prog_arc = Arc::clone(&mgr.progress);

            let res = decrypt_file_chunked(&dek, &blob, &dst, |done_b, total_b| {
                if let Ok(mut p) = prog_arc.lock() {
                    p.percent = if total_b > 0 {
                        (done_b as f64 / total_b as f64 * 100.0).min(99.5)
                    } else {
                        100.0
                    };
                }
            });

            match res {
                Ok(_) => {
                    if remove_from_vault {
                        let mut sess = mgr.session.lock().unwrap();
                        if sess.session_token == token_snapshot && sess.mode != VaultMode::Locked {
                            sess.items.retain(|x| x.id != item.id);
                            let _ = Self::persist_active_items_locked(&sess);
                            let _ = std::fs::remove_file(&blob);
                        }
                    }
                    let mut p = mgr.progress.lock().unwrap();
                    p.active = false;
                    p.done_count = 1;
                    p.percent = 100.0;
                    p.error = None;
                    p.message = format!("\u{0110}\u{00E3} gi\u{1EA3}i m\u{00E3} ra: {}", dst.to_string_lossy());
                }
                Err(err) => {
                    let _ = std::fs::remove_file(&dst);
                    let mut p = mgr.progress.lock().unwrap();
                    p.active = false;
                    p.error = Some(err.clone());
                    p.message = format!("L\u{1ED7}i gi\u{1EA3}i m\u{00E3}: {err}");
                }
            }
        });

        Ok(())
    }

    pub fn delete_item(&self, item_id: &str) -> Result<(), String> {
        let mut sess = self.session.lock().unwrap();
        if sess.mode == VaultMode::Locked {
            return Err("Kho B\u{1EA3}o M\u{1EAD}t \u{0111}ang kh\u{00F3}a".to_string());
        }
        sess.items.retain(|x| x.id != item_id);
        Self::persist_active_items_locked(&sess)?;
        let blob = vault_blobs_dir().join(format!("{item_id}.vpv"));
        let _ = std::fs::remove_file(blob);
        Ok(())
    }
}