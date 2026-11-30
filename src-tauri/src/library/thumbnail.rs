use crate::library::scanner::app_data_dir;
use base64::Engine;
use std::collections::hash_map::DefaultHasher;
use std::hash::{Hash, Hasher};

pub fn get_or_create_thumbnail_data_url(path: &str, modified_ms: u64) -> Option<String> {
    if path.is_empty() {
        return None;
    }

    let thumbs_dir = app_data_dir().join("thumbs");
    let _ = std::fs::create_dir_all(&thumbs_dir);

    let mut hasher = DefaultHasher::new();
    path.to_lowercase().hash(&mut hasher);
    modified_ms.hash(&mut hasher);
    let cache_file = thumbs_dir.join(format!("{:016x}.jpg", hasher.finish()));

    if let Ok(bytes) = std::fs::read(&cache_file) {
        if !bytes.is_empty() {
            let b64 = base64::engine::general_purpose::STANDARD.encode(&bytes);
            return Some(format!("data:image/jpeg;base64,{b64}"));
        }
    }

    let jpeg_bytes = extract_platform_jpeg(path)?;
    let _ = std::fs::write(&cache_file, &jpeg_bytes);
    let b64 = base64::engine::general_purpose::STANDARD.encode(&jpeg_bytes);
    Some(format!("data:image/jpeg;base64,{b64}"))
}

#[cfg(not(target_os = "windows"))]
fn extract_platform_jpeg(_path: &str) -> Option<Vec<u8>> {
    None
}

#[cfg(target_os = "windows")]
fn extract_platform_jpeg(path: &str) -> Option<Vec<u8>> {
    use image::codecs::jpeg::JpegEncoder;
    use image::ExtendedColorType;
    use std::ffi::c_void;

    #[repr(C)]
    struct Guid {
        data1: u32,
        data2: u16,
        data3: u16,
        data4: [u8; 8],
    }

    #[repr(C)]
    struct IShellItemImageFactoryVtbl {
        query_interface: usize,
        add_ref: usize,
        release: unsafe extern "system" fn(*mut c_void) -> u32,
        get_image: unsafe extern "system" fn(*mut c_void, u64, u32, *mut *mut c_void) -> i32,
    }

    #[repr(C)]
    struct IShellItemImageFactoryRaw {
        vtbl: *const IShellItemImageFactoryVtbl,
    }

    #[repr(C)]
    struct Bitmap {
        bm_type: i32,
        bm_width: i32,
        bm_height: i32,
        bm_width_bytes: i32,
        bm_planes: u16,
        bm_bits_pixel: u16,
        bm_bits: *mut c_void,
    }

    #[repr(C)]
    struct BitmapInfoHeader {
        bi_size: u32,
        bi_width: i32,
        bi_height: i32,
        bi_planes: u16,
        bi_bit_count: u16,
        bi_compression: u32,
        bi_size_image: u32,
        bi_x_pels_per_meter: i32,
        bi_y_pels_per_meter: i32,
        bi_clr_used: u32,
        bi_clr_important: u32,
    }

    #[repr(C)]
    struct BitmapInfo {
        bmi_header: BitmapInfoHeader,
        bmi_colors: [u32; 3],
    }

    const IID_ISHELL_ITEM_IMAGE_FACTORY: Guid = Guid {
        data1: 0xbcc18b79,
        data2: 0xba16,
        data3: 0x442f,
        data4: [0x80, 0xc4, 0x8a, 0x59, 0xc3, 0x0c, 0x46, 0x3b],
    };

    #[link(name = "ole32")]
    extern "system" {
        fn CoInitializeEx(pv_reserved: *mut c_void, dw_co_init: u32) -> i32;
        fn CoUninitialize();
    }

    #[link(name = "shell32")]
    extern "system" {
        fn SHCreateItemFromParsingName(
            psz_path: *const u16,
            pbc: *mut c_void,
            riid: *const Guid,
            ppv: *mut *mut c_void,
        ) -> i32;
    }

    #[link(name = "gdi32")]
    extern "system" {
        fn GetObjectW(h: *mut c_void, c: i32, pv: *mut c_void) -> i32;
        fn CreateCompatibleDC(hdc: *mut c_void) -> *mut c_void;
        fn DeleteDC(hdc: *mut c_void) -> i32;
        fn DeleteObject(ho: *mut c_void) -> i32;
        fn GetDIBits(
            hdc: *mut c_void,
            hbm: *mut c_void,
            start: u32,
            c_lines: u32,
            lpv_bits: *mut c_void,
            lpbmi: *mut BitmapInfo,
            usage: u32,
        ) -> i32;
    }

    let wide: Vec<u16> = path.encode_utf16().chain(std::iter::once(0)).collect();

    unsafe {
        // COINIT_APARTMENTTHREADED = 0x2
        let co_hr = CoInitializeEx(std::ptr::null_mut(), 0x2);
        let should_uninit = co_hr == 0 || co_hr == 1;

        let res = (|| -> Option<Vec<u8>> {
            let mut factory_ptr: *mut c_void = std::ptr::null_mut();
            let hr = SHCreateItemFromParsingName(
                wide.as_ptr(),
                std::ptr::null_mut(),
                &IID_ISHELL_ITEM_IMAGE_FACTORY,
                &mut factory_ptr,
            );
            if hr < 0 || factory_ptr.is_null() {
                return None;
            }

            let raw = factory_ptr as *mut IShellItemImageFactoryRaw;
            let vtbl = (*raw).vtbl;
            // SIZE { cx: 360, cy: 360 } packed into u64 for x64 Win32 ABI
            let size_packed: u64 = (360u32 as u64) | ((360u32 as u64) << 32);
            let mut hbmp: *mut c_void = std::ptr::null_mut();
            // SIIGBF_THUMBNAILONLY (0x08) | SIIGBF_BIGGERSIZEOK (0x01) = 0x09
            let hr_img = ((*vtbl).get_image)(factory_ptr, size_packed, 0x09, &mut hbmp);
            ((*vtbl).release)(factory_ptr);

            if hr_img < 0 || hbmp.is_null() {
                return None;
            }

            let mut bmp: Bitmap = std::mem::zeroed();
            if GetObjectW(
                hbmp,
                std::mem::size_of::<Bitmap>() as i32,
                &mut bmp as *mut Bitmap as *mut c_void,
            ) == 0
            {
                DeleteObject(hbmp);
                return None;
            }

            let w = bmp.bm_width;
            let h = bmp.bm_height.abs();
            if w <= 0 || h <= 0 || w > 2048 || h > 2048 {
                DeleteObject(hbmp);
                return None;
            }

            let hdc = CreateCompatibleDC(std::ptr::null_mut());
            if hdc.is_null() {
                DeleteObject(hbmp);
                return None;
            }

            let mut bmi: BitmapInfo = std::mem::zeroed();
            bmi.bmi_header.bi_size = std::mem::size_of::<BitmapInfoHeader>() as u32;
            bmi.bmi_header.bi_width = w;
            bmi.bmi_header.bi_height = -h; // top-down DIB
            bmi.bmi_header.bi_planes = 1;
            bmi.bmi_header.bi_bit_count = 32;
            bmi.bmi_header.bi_compression = 0; // BI_RGB

            let mut bgra = vec![0u8; (w as usize) * (h as usize) * 4];
            let lines = GetDIBits(
                hdc,
                hbmp,
                0,
                h as u32,
                bgra.as_mut_ptr() as *mut c_void,
                &mut bmi,
                0,
            );
            DeleteDC(hdc);
            DeleteObject(hbmp);

            if lines == 0 {
                return None;
            }

            let mut rgb = Vec::with_capacity((w as usize) * (h as usize) * 3);
            for px in bgra.chunks_exact(4) {
                rgb.push(px[2]);
                rgb.push(px[1]);
                rgb.push(px[0]);
            }

            let mut jpeg_buf = Vec::new();
            let mut encoder = JpegEncoder::new_with_quality(&mut jpeg_buf, 78);
            encoder
                .encode(&rgb, w as u32, h as u32, ExtendedColorType::Rgb8)
                .ok()?;
            Some(jpeg_buf)
        })();

        if should_uninit {
            CoUninitialize();
        }
        res
    }
}
pub fn clear_thumbnail_cache() -> u64 {
    let thumbs_dir = app_data_dir().join("thumbs");
    let mut freed: u64 = 0;
    if let Ok(entries) = std::fs::read_dir(&thumbs_dir) {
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