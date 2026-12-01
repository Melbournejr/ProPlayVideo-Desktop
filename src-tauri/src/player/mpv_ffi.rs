use libloading::Library;
use std::ffi::{CStr, CString};
use std::os::raw::{c_char, c_int, c_void};
use std::path::PathBuf;

pub const MPV_FORMAT_FLAG: c_int = 3;
pub const MPV_FORMAT_INT64: c_int = 4;
pub const MPV_FORMAT_DOUBLE: c_int = 5;

type FnMpvCreate = unsafe extern "C" fn() -> *mut c_void;
type FnMpvInitialize = unsafe extern "C" fn(*mut c_void) -> c_int;
type FnMpvTerminateDestroy = unsafe extern "C" fn(*mut c_void);
type FnMpvSetOption = unsafe extern "C" fn(*mut c_void, *const c_char, c_int, *mut c_void) -> c_int;
type FnMpvSetOptionString = unsafe extern "C" fn(*mut c_void, *const c_char, *const c_char) -> c_int;
type FnMpvCommand = unsafe extern "C" fn(*mut c_void, *const *const c_char) -> c_int;
type FnMpvSetProperty = unsafe extern "C" fn(*mut c_void, *const c_char, c_int, *mut c_void) -> c_int;
type FnMpvSetPropertyString = unsafe extern "C" fn(*mut c_void, *const c_char, *const c_char) -> c_int;
type FnMpvGetProperty = unsafe extern "C" fn(*mut c_void, *const c_char, c_int, *mut c_void) -> c_int;
type FnMpvGetPropertyString = unsafe extern "C" fn(*mut c_void, *const c_char) -> *mut c_char;
type FnMpvFree = unsafe extern "C" fn(*mut c_void);

pub struct MpvHandle {
    _lib: Library,
    ctx: *mut c_void,
    mpv_terminate_destroy: FnMpvTerminateDestroy,
    mpv_command: FnMpvCommand,
    mpv_set_property: FnMpvSetProperty,
    mpv_set_property_string: FnMpvSetPropertyString,
    mpv_get_property: FnMpvGetProperty,
    mpv_get_property_string: FnMpvGetPropertyString,
    mpv_free: FnMpvFree,
}

unsafe impl Send for MpvHandle {}

impl MpvHandle {
    fn find_dll_path() -> Result<PathBuf, String> {
        let mut candidates: Vec<PathBuf> = Vec::new();
        if let Ok(exe) = std::env::current_exe() {
            if let Some(dir) = exe.parent() {
                candidates.push(dir.join("libmpv-2.dll"));
                candidates.push(dir.join("resources").join("libmpv-2.dll"));
                candidates.push(dir.join("libs").join("libmpv-2.dll"));
            }
        }
        candidates.push(PathBuf::from("libmpv-2.dll"));
        candidates.push(PathBuf::from("src-tauri/libs/libmpv-2.dll"));

        for path in &candidates {
            if path.exists() {
                return Ok(path.clone());
            }
        }
        Err("Kh\u{00F4}ng t\u{00EC}m th\u{1EA5}y libmpv-2.dll c\u{1EA1}nh t\u{1EC7}p ch\u{1EA1}y".to_string())
    }

    pub fn new(wid: i64, shader_cache_dir: Option<&str>) -> Result<Self, String> {
        let dll_path = Self::find_dll_path()?;
        unsafe {
            let lib = Library::new(&dll_path)
                .map_err(|e| format!("Kh\u{00F4}ng n\u{1EA1}p \u{0111}\u{01B0}\u{1EE3}c libmpv-2.dll: {e}"))?;

            let mpv_create: FnMpvCreate = *lib.get(b"mpv_create\0").map_err(|e| e.to_string())?;
            let mpv_initialize: FnMpvInitialize = *lib.get(b"mpv_initialize\0").map_err(|e| e.to_string())?;
            let mpv_terminate_destroy: FnMpvTerminateDestroy = *lib.get(b"mpv_terminate_destroy\0").map_err(|e| e.to_string())?;
            let mpv_set_option: FnMpvSetOption = *lib.get(b"mpv_set_option\0").map_err(|e| e.to_string())?;
            let mpv_set_option_string: FnMpvSetOptionString = *lib.get(b"mpv_set_option_string\0").map_err(|e| e.to_string())?;
            let mpv_command: FnMpvCommand = *lib.get(b"mpv_command\0").map_err(|e| e.to_string())?;
            let mpv_set_property: FnMpvSetProperty = *lib.get(b"mpv_set_property\0").map_err(|e| e.to_string())?;
            let mpv_set_property_string: FnMpvSetPropertyString = *lib.get(b"mpv_set_property_string\0").map_err(|e| e.to_string())?;
            let mpv_get_property: FnMpvGetProperty = *lib.get(b"mpv_get_property\0").map_err(|e| e.to_string())?;
            let mpv_get_property_string: FnMpvGetPropertyString = *lib.get(b"mpv_get_property_string\0").map_err(|e| e.to_string())?;
            let mpv_free: FnMpvFree = *lib.get(b"mpv_free\0").map_err(|e| e.to_string())?;

            let ctx = mpv_create();
            if ctx.is_null() {
                return Err("mpv_create() tr\u{1EA3} v\u{1EC1} null".to_string());
            }

            let mut wid_val = wid;
            let c_wid = CString::new("wid").unwrap();
            mpv_set_option(ctx, c_wid.as_ptr(), MPV_FORMAT_INT64, (&mut wid_val as *mut i64) as *mut c_void);

            let opts = [
                ("vo", "gpu"),
                ("gpu-api", "d3d11"),
                ("hwdec", "auto-safe"),
                ("ao", "wasapi"),
                ("audio-exclusive", "no"),
                ("audio-spdif", ""),
                ("audio-channels", "stereo"),
                ("audio-normalize-downmix", "yes"),
                ("aid", "auto"),
                ("cache", "auto"),
                ("demuxer-readahead-secs", "10"),
                ("demuxer-max-bytes", "64MiB"),
                ("hr-seek", "yes"),
                ("idle", "yes"),
                ("keep-open", "yes"),
                ("osc", "no"),
                ("osd-level", "0"),
                ("input-default-bindings", "no"),
                ("input-vo-keyboard", "no"),
                ("volume-max", "200"),
                ("sub-auto", "exact"),
            ];
            for (k, v) in opts {
                if let (Ok(ck), Ok(cv)) = (CString::new(k), CString::new(v)) {
                    mpv_set_option_string(ctx, ck.as_ptr(), cv.as_ptr());
                }
            }

            if let Some(cache_dir) = shader_cache_dir {
                if let (Ok(ck), Ok(cv)) = (CString::new("gpu-shader-cache-dir"), CString::new(cache_dir)) {
                    mpv_set_option_string(ctx, ck.as_ptr(), cv.as_ptr());
                }
            }

            let err = mpv_initialize(ctx);
            if err < 0 {
                mpv_terminate_destroy(ctx);
                return Err(format!("mpv_initialize th\u{1EA5}t b\u{1EA1}i (code {err})"));
            }

            Ok(Self {
                _lib: lib,
                ctx,
                mpv_terminate_destroy,
                mpv_command,
                mpv_set_property,
                mpv_set_property_string,
                mpv_get_property,
                mpv_get_property_string,
                mpv_free,
            })
        }
    }

    pub fn command(&self, args: &[&str]) -> Result<(), String> {
        let c_strings: Vec<CString> = args
            .iter()
            .map(|s| CString::new(*s).map_err(|e| e.to_string()))
            .collect::<Result<_, _>>()?;
        let mut ptrs: Vec<*const c_char> = c_strings.iter().map(|s| s.as_ptr()).collect();
        ptrs.push(std::ptr::null());
        let rc = unsafe { (self.mpv_command)(self.ctx, ptrs.as_ptr()) };
        if rc < 0 {
            Err(format!("mpv command error {rc}"))
        } else {
            Ok(())
        }
    }

    pub fn set_string(&self, name: &str, val: &str) -> Result<(), String> {
        let cn = CString::new(name).map_err(|e| e.to_string())?;
        let cv = CString::new(val).map_err(|e| e.to_string())?;
        let rc = unsafe { (self.mpv_set_property_string)(self.ctx, cn.as_ptr(), cv.as_ptr()) };
        if rc < 0 { Err(format!("mpv set {name} error {rc}")) } else { Ok(()) }
    }

    pub fn set_double(&self, name: &str, mut val: f64) -> Result<(), String> {
        let cn = CString::new(name).map_err(|e| e.to_string())?;
        let rc = unsafe {
            (self.mpv_set_property)(self.ctx, cn.as_ptr(), MPV_FORMAT_DOUBLE, (&mut val as *mut f64) as *mut c_void)
        };
        if rc < 0 { Err(format!("mpv set {name} error {rc}")) } else { Ok(()) }
    }

    pub fn set_flag(&self, name: &str, val: bool) -> Result<(), String> {
        let cn = CString::new(name).map_err(|e| e.to_string())?;
        let mut flag: c_int = if val { 1 } else { 0 };
        let rc = unsafe {
            (self.mpv_set_property)(self.ctx, cn.as_ptr(), MPV_FORMAT_FLAG, (&mut flag as *mut c_int) as *mut c_void)
        };
        if rc < 0 { Err(format!("mpv set {name} error {rc}")) } else { Ok(()) }
    }

    pub fn get_double(&self, name: &str) -> Option<f64> {
        let cn = CString::new(name).ok()?;
        let mut out: f64 = 0.0;
        let rc = unsafe {
            (self.mpv_get_property)(self.ctx, cn.as_ptr(), MPV_FORMAT_DOUBLE, (&mut out as *mut f64) as *mut c_void)
        };
        if rc >= 0 { Some(out) } else { None }
    }

    pub fn get_i64(&self, name: &str) -> Option<i64> {
        let cn = CString::new(name).ok()?;
        let mut out: i64 = 0;
        let rc = unsafe {
            (self.mpv_get_property)(self.ctx, cn.as_ptr(), MPV_FORMAT_INT64, (&mut out as *mut i64) as *mut c_void)
        };
        if rc >= 0 { Some(out) } else { None }
    }

    pub fn get_flag(&self, name: &str) -> Option<bool> {
        let cn = CString::new(name).ok()?;
        let mut out: c_int = 0;
        let rc = unsafe {
            (self.mpv_get_property)(self.ctx, cn.as_ptr(), MPV_FORMAT_FLAG, (&mut out as *mut c_int) as *mut c_void)
        };
        if rc >= 0 { Some(out != 0) } else { None }
    }

    pub fn get_string(&self, name: &str) -> Option<String> {
        let cn = CString::new(name).ok()?;
        let ptr = unsafe { (self.mpv_get_property_string)(self.ctx, cn.as_ptr()) };
        if ptr.is_null() {
            return None;
        }
        let s = unsafe { CStr::from_ptr(ptr).to_string_lossy().into_owned() };
        unsafe { (self.mpv_free)(ptr as *mut c_void) };
        Some(s)
    }
}

impl Drop for MpvHandle {
    fn drop(&mut self) {
        unsafe {
            (self.mpv_terminate_destroy)(self.ctx);
        }
    }
}