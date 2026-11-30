use crate::network::cloud_proxy::ProxyState;
use crate::vault::crypto::{
    build_chunk_nonce, parse_vpv_header_bytes, GCM_TAG_LEN, VPV_HEADER_LEN,
};
use aes_gcm::aead::{Aead, KeyInit};
use aes_gcm::{Aes256Gcm, Nonce};
use axum::body::Body;
use axum::extract::{Path as AxumPath, State as AxumState};
use axum::http::{HeaderMap, StatusCode};
use axum::response::{IntoResponse, Response};
use tokio::io::{AsyncReadExt, AsyncSeekExt};

fn content_type_for_ext(ext: &str) -> &'static str {
    match ext.to_lowercase().as_str() {
        "mp4" | "m4v" => "video/mp4",
        "mkv" => "video/x-matroska",
        "webm" => "video/webm",
        "mov" => "video/quicktime",
        "ts" | "m2ts" => "video/mp2t",
        "avi" => "video/x-msvideo",
        "flv" => "video/x-flv",
        "wmv" => "video/x-ms-wmv",
        _ => "application/octet-stream",
    }
}

fn parse_byte_range(raw: &str, file_size: u64) -> Option<(u64, u64)> {
    if file_size == 0 {
        return None;
    }
    let rest = raw.trim().strip_prefix("bytes=")?;
    let first = rest.split(',').next()?.trim();
    let (start_s, end_s) = first.split_once('-')?;
    if start_s.is_empty() {
        let suffix: u64 = end_s.parse().ok()?;
        if suffix == 0 {
            return None;
        }
        let start = file_size.saturating_sub(suffix);
        return Some((start, file_size - 1));
    }
    let start: u64 = start_s.parse().ok()?;
    let end = if end_s.is_empty() {
        file_size - 1
    } else {
        end_s.parse::<u64>().ok()?.min(file_size - 1)
    };
    if start <= end && start < file_size {
        Some((start, end))
    } else {
        None
    }
}

struct DecryptStreamState {
    file: tokio::fs::File,
    cipher: Aes256Gcm,
    nonce_prefix: [u8; 8],
    chunk_size: u64,
    plain_size: u64,
    range_start: u64,
    range_end: u64,
    current_chunk: u64,
    last_chunk: u64,
}

pub async fn handle_vault_stream(
    AxumState(state): AxumState<ProxyState>,
    AxumPath((token, item_id)): AxumPath<(String, String)>,
    headers: HeaderMap,
) -> Response {
    let Some((dek, blob_path, ext)) = state.vault.get_stream_credentials(&token, &item_id) else {
        return StatusCode::FORBIDDEN.into_response();
    };

    let Ok(mut file) = tokio::fs::File::open(&blob_path).await else {
        return StatusCode::NOT_FOUND.into_response();
    };

    let mut hdr_raw = [0u8; 44];
    if file.read_exact(&mut hdr_raw).await.is_err() {
        return StatusCode::INTERNAL_SERVER_ERROR.into_response();
    }
    let Ok(hdr) = parse_vpv_header_bytes(&hdr_raw) else {
        return StatusCode::INTERNAL_SERVER_ERROR.into_response();
    };

    let mime = content_type_for_ext(&ext);
    if hdr.plain_size == 0 {
        return Response::builder()
            .status(StatusCode::OK)
            .header("Content-Type", mime)
            .header("Content-Length", "0")
            .body(Body::empty())
            .unwrap_or_else(|_| StatusCode::INTERNAL_SERVER_ERROR.into_response());
    }

    let (status, range_start, range_end) =
        if let Some(range_str) = headers.get("range").and_then(|v| v.to_str().ok()) {
            match parse_byte_range(range_str, hdr.plain_size) {
                Some((s, e)) => (StatusCode::PARTIAL_CONTENT, s, e),
                None => {
                    return Response::builder()
                        .status(StatusCode::RANGE_NOT_SATISFIABLE)
                        .header("Content-Range", format!("bytes */{}", hdr.plain_size))
                        .body(Body::empty())
                        .unwrap_or_else(|_| StatusCode::RANGE_NOT_SATISFIABLE.into_response());
                }
            }
        } else {
            (StatusCode::OK, 0, hdr.plain_size - 1)
        };

    let chunk_size = hdr.chunk_size as u64;
    let first_chunk = range_start / chunk_size;
    let last_chunk = range_end / chunk_size;
    let enc_offset = VPV_HEADER_LEN + first_chunk * (chunk_size + GCM_TAG_LEN);

    if file.seek(std::io::SeekFrom::Start(enc_offset)).await.is_err() {
        return StatusCode::INTERNAL_SERVER_ERROR.into_response();
    }

    let Ok(cipher) = Aes256Gcm::new_from_slice(&dek) else {
        return StatusCode::INTERNAL_SERVER_ERROR.into_response();
    };

    let init_state = DecryptStreamState {
        file,
        cipher,
        nonce_prefix: hdr.nonce_prefix,
        chunk_size,
        plain_size: hdr.plain_size,
        range_start,
        range_end,
        current_chunk: first_chunk,
        last_chunk,
    };

    let stream = futures_util::stream::unfold(init_state, |mut st| async move {
        if st.current_chunk > st.last_chunk {
            return None;
        }
        let idx = st.current_chunk;
        st.current_chunk += 1;

        let chunk_plain_start = idx * st.chunk_size;
        let p_len = (st.plain_size - chunk_plain_start).min(st.chunk_size) as usize;
        let enc_len = p_len + GCM_TAG_LEN as usize;

        let mut enc_buf = vec![0u8; enc_len];
        if let Err(e) = st.file.read_exact(&mut enc_buf).await {
            st.current_chunk = st.last_chunk + 1;
            return Some((Err(e), st));
        }

        let nonce_arr = build_chunk_nonce(&st.nonce_prefix, idx);
        let plain = match st
            .cipher
            .decrypt(Nonce::from_slice(&nonce_arr), enc_buf.as_ref())
        {
            Ok(p) => p,
            Err(_) => {
                st.current_chunk = st.last_chunk + 1;
                return Some((
                    Err(std::io::Error::new(
                        std::io::ErrorKind::InvalidData,
                        "Vault chunk decryption failed",
                    )),
                    st,
                ));
            }
        };

        let slice_start = if chunk_plain_start < st.range_start {
            (st.range_start - chunk_plain_start) as usize
        } else {
            0
        };
        let chunk_plain_end = chunk_plain_start + (p_len as u64) - 1;
        let slice_end_incl = chunk_plain_end.min(st.range_end);
        let slice_end = (slice_end_incl - chunk_plain_start) as usize + 1;

        let out = plain[slice_start..slice_end].to_vec();
        Some((Ok::<Vec<u8>, std::io::Error>(out), st))
    });

    let content_len = range_end - range_start + 1;
    let mut builder = Response::builder()
        .status(status)
        .header("Content-Type", mime)
        .header("Accept-Ranges", "bytes")
        .header("Cache-Control", "no-store")
        .header("Content-Length", content_len.to_string());

    if status == StatusCode::PARTIAL_CONTENT {
        builder = builder.header(
            "Content-Range",
            format!("bytes {range_start}-{range_end}/{}", hdr.plain_size),
        );
    }

    builder
        .body(Body::from_stream(stream))
        .unwrap_or_else(|_| StatusCode::INTERNAL_SERVER_ERROR.into_response())
}