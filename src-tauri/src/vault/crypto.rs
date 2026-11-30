use aes_gcm::aead::{Aead, KeyInit};
use aes_gcm::{Aes256Gcm, Nonce};
use argon2::Argon2;
use base64::Engine;
use rand::rngs::OsRng;
use rand::RngCore;
use std::fs::File;
use std::io::{Read, Write};
use std::path::Path;

pub const VPV_MAGIC: &[u8; 8] = b"VPVENC01";
pub const VPV_HEADER_LEN: u64 = 44;
pub const VPV_CHUNK_SIZE: u32 = 1024 * 1024; // 1 MiB plaintext per chunk
pub const GCM_TAG_LEN: u64 = 16;

#[derive(Debug, Clone)]
pub struct VpvHeader {
    pub plain_size: u64,
    pub chunk_size: u32,
    pub nonce_prefix: [u8; 8],
}

pub fn random_bytes<const N: usize>() -> [u8; N] {
    let mut out = [0u8; N];
    OsRng.fill_bytes(&mut out);
    out
}

pub fn random_hex(num_bytes: usize) -> String {
    let mut buf = vec![0u8; num_bytes];
    OsRng.fill_bytes(&mut buf);
    buf.iter().map(|b| format!("{b:02x}")).collect()
}

pub fn encode_hex(bytes: &[u8]) -> String {
    bytes.iter().map(|b| format!("{b:02x}")).collect()
}

pub fn decode_hex(hex_str: &str) -> Result<Vec<u8>, String> {
    let s = hex_str.trim();
    if s.len() % 2 != 0 {
        return Err("Chu\u{1ED7}i hex kh\u{00F4}ng h\u{1EE3}p l\u{1EC7}".to_string());
    }
    let mut out = Vec::with_capacity(s.len() / 2);
    for i in (0..s.len()).step_by(2) {
        let b = u8::from_str_radix(&s[i..i + 2], 16).map_err(|e| e.to_string())?;
        out.push(b);
    }
    Ok(out)
}

pub fn derive_kek(pin: &str, salt: &[u8; 16]) -> Result<[u8; 32], String> {
    let mut out = [0u8; 32];
    Argon2::default()
        .hash_password_into(pin.as_bytes(), salt, &mut out)
        .map_err(|e| format!("L\u{1ED7}i Argon2id: {e}"))?;
    Ok(out)
}

pub fn seal_bytes(key: &[u8; 32], plaintext: &[u8]) -> Result<String, String> {
    let cipher = Aes256Gcm::new_from_slice(key).map_err(|e| e.to_string())?;
    let nonce_arr = random_bytes::<12>();
    let ct = cipher
        .encrypt(Nonce::from_slice(&nonce_arr), plaintext)
        .map_err(|_| "L\u{1ED7}i m\u{00E3} h\u{00F3}a AES-256-GCM".to_string())?;
    let mut combined = Vec::with_capacity(12 + ct.len());
    combined.extend_from_slice(&nonce_arr);
    combined.extend_from_slice(&ct);
    Ok(base64::engine::general_purpose::STANDARD.encode(&combined))
}

pub fn open_bytes(key: &[u8; 32], b64: &str) -> Result<Vec<u8>, String> {
    let raw = base64::engine::general_purpose::STANDARD
        .decode(b64.trim())
        .map_err(|e| e.to_string())?;
    if raw.len() < 12 + 16 {
        return Err("D\u{1EEF} li\u{1EC7}u m\u{00E3} h\u{00F3}a kh\u{00F4}ng h\u{1EE3}p l\u{1EC7}".to_string());
    }
    let cipher = Aes256Gcm::new_from_slice(key).map_err(|e| e.to_string())?;
    cipher
        .decrypt(Nonce::from_slice(&raw[0..12]), &raw[12..])
        .map_err(|_| "Sai m\u{00E3} PIN ho\u{1EB7}c d\u{1EEF} li\u{1EC7}u b\u{1ECB} h\u{1ECF}ng".to_string())
}

pub fn build_chunk_nonce(prefix: &[u8; 8], chunk_index: u64) -> [u8; 12] {
    let mut nonce = [0u8; 12];
    nonce[0..8].copy_from_slice(prefix);
    nonce[8..12].copy_from_slice(&(chunk_index as u32).to_le_bytes());
    nonce
}

fn read_up_to<R: Read>(reader: &mut R, buf: &mut [u8]) -> std::io::Result<usize> {
    let mut total = 0usize;
    while total < buf.len() {
        match reader.read(&mut buf[total..]) {
            Ok(0) => break,
            Ok(n) => total += n,
            Err(ref e) if e.kind() == std::io::ErrorKind::Interrupted => continue,
            Err(e) => return Err(e),
        }
    }
    Ok(total)
}

pub fn encrypt_file_chunked<F>(
    key: &[u8; 32],
    src: &Path,
    dst: &Path,
    mut on_progress: F,
) -> Result<u64, String>
where
    F: FnMut(u64, u64),
{
    let mut reader = File::open(src).map_err(|e| format!("Kh\u{00F4}ng m\u{1EDF} \u{0111}\u{01B0}\u{1EE3}c t\u{1EC7}p ngu\u{1ED3}n: {e}"))?;
    let plain_size = reader.metadata().map_err(|e| e.to_string())?.len();
    let mut writer = File::create(dst).map_err(|e| format!("Kh\u{00F4}ng t\u{1EA1}o \u{0111}\u{01B0}\u{1EE3}c t\u{1EC7}p kho: {e}"))?;

    let nonce_prefix = random_bytes::<8>();
    let mut header = [0u8; 44];
    header[0..8].copy_from_slice(VPV_MAGIC);
    header[8..16].copy_from_slice(&plain_size.to_le_bytes());
    header[16..20].copy_from_slice(&VPV_CHUNK_SIZE.to_le_bytes());
    header[20..28].copy_from_slice(&nonce_prefix);
    writer.write_all(&header).map_err(|e| e.to_string())?;

    let cipher = Aes256Gcm::new_from_slice(key).map_err(|e| e.to_string())?;
    let mut buf = vec![0u8; VPV_CHUNK_SIZE as usize];
    let mut chunk_idx: u64 = 0;
    let mut processed: u64 = 0;

    loop {
        let n = read_up_to(&mut reader, &mut buf).map_err(|e| e.to_string())?;
        if n == 0 {
            break;
        }
        let nonce_arr = build_chunk_nonce(&nonce_prefix, chunk_idx);
        let ct = cipher
            .encrypt(Nonce::from_slice(&nonce_arr), &buf[..n])
            .map_err(|_| "L\u{1ED7}i m\u{00E3} h\u{00F3}a kh\u{1ED1}i video".to_string())?;
        writer.write_all(&ct).map_err(|e| e.to_string())?;
        chunk_idx += 1;
        processed += n as u64;
        on_progress(processed, plain_size);
    }

    writer.flush().map_err(|e| e.to_string())?;
    Ok(plain_size)
}

pub fn parse_vpv_header_bytes(header: &[u8; 44]) -> Result<VpvHeader, String> {
    if &header[0..8] != VPV_MAGIC {
        return Err("T\u{1EC7}p kh\u{00F4}ng \u{0111}\u{00FA}ng \u{0111}\u{1ECB}nh d\u{1EA1}ng Kho B\u{1EA3}o M\u{1EAD}t (.vpv)".to_string());
    }
    let mut sz_b = [0u8; 8];
    sz_b.copy_from_slice(&header[8..16]);
    let plain_size = u64::from_le_bytes(sz_b);

    let mut cs_b = [0u8; 4];
    cs_b.copy_from_slice(&header[16..20]);
    let chunk_size = u32::from_le_bytes(cs_b);
    if chunk_size == 0 || chunk_size > 16 * 1024 * 1024 {
        return Err("K\u{00ED}ch th\u{01B0}\u{1EDB}c kh\u{1ED1}i m\u{00E3} h\u{00F3}a kh\u{00F4}ng h\u{1EE3}p l\u{1EC7}".to_string());
    }

    let mut prefix = [0u8; 8];
    prefix.copy_from_slice(&header[20..28]);

    Ok(VpvHeader {
        plain_size,
        chunk_size,
        nonce_prefix: prefix,
    })
}

pub fn decrypt_file_chunked<F>(
    key: &[u8; 32],
    src: &Path,
    dst: &Path,
    mut on_progress: F,
) -> Result<u64, String>
where
    F: FnMut(u64, u64),
{
    let mut reader = File::open(src).map_err(|e| e.to_string())?;
    let mut header_raw = [0u8; 44];
    reader
        .read_exact(&mut header_raw)
        .map_err(|e| format!("L\u{1ED7}i \u{0111}\u{1ECD}c header .vpv: {e}"))?;
    let hdr = parse_vpv_header_bytes(&header_raw)?;

    let mut writer = File::create(dst).map_err(|e| e.to_string())?;
    let cipher = Aes256Gcm::new_from_slice(key).map_err(|e| e.to_string())?;

    let mut remaining = hdr.plain_size;
    let mut chunk_idx: u64 = 0;
    let mut written: u64 = 0;

    while remaining > 0 {
        let p_len = remaining.min(hdr.chunk_size as u64) as usize;
        let enc_len = p_len + GCM_TAG_LEN as usize;
        let mut enc_buf = vec![0u8; enc_len];
        reader
            .read_exact(&mut enc_buf)
            .map_err(|e| format!("L\u{1ED7}i \u{0111}\u{1ECD}c d\u{1EEF} li\u{1EC7}u m\u{00E3} h\u{00F3}a: {e}"))?;
        let nonce_arr = build_chunk_nonce(&hdr.nonce_prefix, chunk_idx);
        let plain = cipher
            .decrypt(Nonce::from_slice(&nonce_arr), enc_buf.as_ref())
            .map_err(|_| "Gi\u{1EA3}i m\u{00E3} th\u{1EA5}t b\u{1EA1}i (sai kh\u{00F3}a ho\u{1EB7}c t\u{1EC7}p b\u{1ECB} h\u{1ECF}ng)".to_string())?;
        writer.write_all(&plain).map_err(|e| e.to_string())?;
        remaining -= p_len as u64;
        written += p_len as u64;
        chunk_idx += 1;
        on_progress(written, hdr.plain_size);
    }

    writer.flush().map_err(|e| e.to_string())?;
    Ok(written)
}