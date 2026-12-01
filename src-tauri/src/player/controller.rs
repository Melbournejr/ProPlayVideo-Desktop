use crate::library::scanner::app_data_dir;
use crate::player::mpv_ffi::MpvHandle;
use directories::UserDirs;
use serde::{Deserialize, Serialize};
use std::path::Path;
use std::sync::{Arc, Mutex};
use std::time::{SystemTime, UNIX_EPOCH};
use tauri::{LogicalSize, WebviewWindow};

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AudioTrackInfo {
    pub id: i64,
    pub title: String,
    pub lang: String,
    pub codec: String,
    pub channels: i64,
    pub selected: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct VideoNerdStats {
    pub video_codec: String,
    pub audio_codec: String,
    pub width: i64,
    pub height: i64,
    pub fps: f64,
    pub video_bitrate_kbps: f64,
    pub audio_bitrate_kbps: f64,
    pub hwdec_current: String,
    pub audio_channels: String,
    pub dropped_frames: i64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PlaybackInitOptions {
    #[serde(default = "def_vol")]
    pub volume: f64,
    #[serde(default = "def_true")]
    pub audio_downmix_stereo: bool,
    #[serde(default = "def_true")]
    pub eq_enabled: bool,
    #[serde(default)]
    pub night_mode: bool,
    #[serde(default = "def_eq")]
    pub eq_bands: Vec<f32>,
    #[serde(default = "def_true")]
    pub sub_visible: bool,
    #[serde(default = "def_one")]
    pub sub_scale: f64,
    #[serde(default = "def_color")]
    pub sub_color: String,
    #[serde(default = "def_aspect")]
    pub aspect_mode: String,
    #[serde(default = "def_one")]
    pub speed: f64,
    #[serde(default)]
    pub audio_track_id: Option<i64>,
    #[serde(default)]
    pub external_sub_path: Option<String>,
    #[serde(default)]
    pub external_audio_url: Option<String>,
    #[serde(default)]
    pub user_agent: Option<String>,
    #[serde(default)]
    pub saturation: i32,
    #[serde(default)]
    pub contrast: i32,
    #[serde(default)]
    pub brightness: i32,
    #[serde(default)]
    pub gamma: i32,
    #[serde(default)]
    pub mirror: bool,
    #[serde(default = "def_zoom")]
    pub zoom_percent: i32,
    #[serde(default)]
    pub rotate: i32,
    #[serde(default)]
    pub sharpen: i32,
    #[serde(default)]
    pub sub_delay: f64,
    #[serde(default)]
    pub audio_delay: f64,
}

fn def_vol() -> f64 { 100.0 }
fn def_true() -> bool { true }
fn def_eq() -> Vec<f32> { vec![0.0; 5] }
fn def_one() -> f64 { 1.0 }
fn def_color() -> String { "#FFFFFF".to_string() }
fn def_aspect() -> String { "fit".to_string() }
fn def_zoom() -> i32 { 100 }

impl Default for PlaybackInitOptions {
    fn default() -> Self {
        Self {
            volume: 100.0,
            audio_downmix_stereo: true,
            eq_enabled: true,
            night_mode: false,
            eq_bands: vec![0.0; 5],
            sub_visible: true,
            sub_scale: 1.0,
            sub_color: "#FFFFFF".to_string(),
            aspect_mode: "fit".to_string(),
            speed: 1.0,
            audio_track_id: None,
            external_sub_path: None,
            external_audio_url: None,
            user_agent: None,
            saturation: 0,
            contrast: 0,
            brightness: 0,
            gamma: 0,
            mirror: false,
            zoom_percent: 100,
            rotate: 0,
            sharpen: 0,
            sub_delay: 0.0,
            audio_delay: 0.0,
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PlayerSnapshot {
    pub active: bool,
    pub idle_active: bool,
    pub is_playing: bool,
    pub position_valid: bool,
    pub position_sec: f64,
    pub duration_sec: f64,
    pub volume: f64,
    pub speed: f64,
    pub video_width: i64,
    pub video_height: i64,
    pub is_mini_player: bool,
    pub ab_loop_a: Option<f64>,
    pub ab_loop_b: Option<f64>,
    pub saturation: i32,
    pub contrast: i32,
    pub brightness: i32,
    pub gamma: i32,
    pub mirror: bool,
    pub zoom_percent: i32,
    pub rotate: i32,
    pub sharpen: i32,
    pub sub_visible: bool,
    pub sub_scale: f64,
    pub sub_color: String,
    pub sub_delay: f64,
    pub audio_delay: f64,
    pub eq_enabled: bool,
    pub night_mode: bool,
    pub eq_bands: Vec<f32>,
    pub aspect_mode: String,
    pub eof_reached: bool,
    pub audio_tracks: Vec<AudioTrackInfo>,
    pub audio_downmix_stereo: bool,
}

impl Default for PlayerSnapshot {
    fn default() -> Self {
        Self {
            active: false,
            idle_active: true,
            is_playing: false,
            position_valid: false,
            position_sec: 0.0,
            duration_sec: 0.0,
            volume: 100.0,
            speed: 1.0,
            video_width: 0,
            video_height: 0,
            is_mini_player: false,
            ab_loop_a: None,
            ab_loop_b: None,
            saturation: 0,
            contrast: 0,
            brightness: 0,
            gamma: 0,
            mirror: false,
            zoom_percent: 100,
            rotate: 0,
            sharpen: 0,
            sub_visible: true,
            sub_scale: 1.0,
            sub_color: "#FFFFFF".to_string(),
            sub_delay: 0.0,
            audio_delay: 0.0,
            eq_enabled: true,
            night_mode: false,
            eq_bands: vec![0.0; 5],
            aspect_mode: "fit".to_string(),
            eof_reached: false,
            audio_tracks: Vec::new(),
            audio_downmix_stereo: true,
        }
    }
}

struct MpvStateInner {
    mpv: Option<MpvHandle>,
    applied_once: bool,
    active: bool,
    is_mini_player: bool,
    saved_normal_size: (f64, f64),
    volume: f64,
    speed: f64,
    ab_loop_a: Option<f64>,
    ab_loop_b: Option<f64>,
    saturation: i32,
    contrast: i32,
    brightness: i32,
    gamma: i32,
    mirror: bool,
    zoom_percent: i32,
    rotate: i32,
    sharpen: i32,
    sub_visible: bool,
    sub_scale: f64,
    sub_color: String,
    sub_delay: f64,
    audio_delay: f64,
    eq_enabled: bool,
    night_mode: bool,
    eq_bands: Vec<f32>,
    aspect_mode: String,
    audio_downmix_stereo: bool,
    cached_audio_tracks: Vec<AudioTrackInfo>,
    track_refresh_ticks: u32,
    pending_resume_sec: Option<f64>,
    pending_external_sub: Option<String>,
    current_target: String,
}

impl Default for MpvStateInner {
    fn default() -> Self {
        Self {
            mpv: None,
            applied_once: false,
            active: false,
            is_mini_player: false,
            saved_normal_size: (1220.0, 760.0),
            volume: 100.0,
            speed: 1.0,
            ab_loop_a: None,
            ab_loop_b: None,
            saturation: 0,
            contrast: 0,
            brightness: 0,
            gamma: 0,
            mirror: false,
            zoom_percent: 100,
            rotate: 0,
            sharpen: 0,
            sub_visible: true,
            sub_scale: 1.0,
            sub_color: "#FFFFFF".to_string(),
            sub_delay: 0.0,
            audio_delay: 0.0,
            eq_enabled: true,
            night_mode: false,
            eq_bands: vec![0.0, 0.0, 0.0, 0.0, 0.0],
            aspect_mode: "fit".to_string(),
            audio_downmix_stereo: true,
            cached_audio_tracks: Vec::new(),
            track_refresh_ticks: 0,
            pending_resume_sec: None,
            pending_external_sub: None,
            current_target: String::new(),
        }
    }
}

#[derive(Clone)]
pub struct PlayerController {
    inner: Arc<Mutex<MpvStateInner>>,
    last_snapshot: Arc<Mutex<PlayerSnapshot>>,
}

impl Default for PlayerController {
    fn default() -> Self {
        Self {
            inner: Arc::new(Mutex::new(MpvStateInner::default())),
            last_snapshot: Arc::new(Mutex::new(PlayerSnapshot::default())),
        }
    }
}

fn collect_audio_tracks(mpv: &MpvHandle) -> Vec<AudioTrackInfo> {
    let count = mpv.get_i64("track-list/count").unwrap_or(0).clamp(0, 64);
    let mut out = Vec::new();
    for i in 0..count {
        let t_type = mpv.get_string(&format!("track-list/{i}/type")).unwrap_or_default();
        if t_type != "audio" {
            continue;
        }
        out.push(AudioTrackInfo {
            id: mpv.get_i64(&format!("track-list/{i}/id")).unwrap_or(0),
            title: mpv.get_string(&format!("track-list/{i}/title")).unwrap_or_default(),
            lang: mpv.get_string(&format!("track-list/{i}/lang")).unwrap_or_default(),
            codec: mpv.get_string(&format!("track-list/{i}/codec")).unwrap_or_default(),
            channels: mpv.get_i64(&format!("track-list/{i}/demux-channel-count")).unwrap_or(0),
            selected: mpv.get_flag(&format!("track-list/{i}/selected")).unwrap_or(false),
        });
    }
    out
}

fn normalize_rotate(deg: i32) -> i32 {
    let m = ((deg % 360) + 360) % 360;
    match m {
        90 | 180 | 270 => m,
        _ => 0,
    }
}

fn apply_audio_filters_to_mpv(mpv: &MpvHandle, eq_enabled: bool, norm: &[f32], night_mode: bool) {
    let freqs = [60, 230, 910, 3600, 14000];
    let mut chain: Vec<String> = Vec::new();
    let eq_active = eq_enabled && !norm.iter().all(|g| g.abs() < 0.2);
    if eq_active {
        for (f, g) in freqs.iter().zip(norm.iter()) {
            if g.abs() >= 0.2 {
                chain.push(format!("equalizer=f={f}:width_type=o:w=1:g={g:.1}"));
            }
        }
    }
    if night_mode {
        chain.push("dynaudnorm=f=150:g=15:p=0.9:m=10".to_string());
    }
    if chain.is_empty() {
        let _ = mpv.set_string("af", "");
    } else {
        let af = format!("lavfi=[{}]", chain.join(","));
        let _ = mpv.set_string("af", &af);
    }
}

#[allow(clippy::too_many_arguments)]
fn apply_video_filters_to_mpv(
    mpv: &MpvHandle,
    sat: i32,
    con: i32,
    bri: i32,
    gamma: i32,
    mirror: bool,
    zoom: i32,
    rotate: i32,
    sharpen: i32,
    aspect_mode: &str,
) {
    let _ = mpv.set_double("saturation", sat as f64);
    let _ = mpv.set_double("contrast", con as f64);
    let _ = mpv.set_double("brightness", bri as f64);
    let _ = mpv.set_double("gamma", gamma as f64);
    let _ = mpv.set_string("vf", if mirror { "hflip" } else { "" });
    let log2_zoom = (zoom as f64 / 100.0).log2();
    let _ = mpv.set_double("video-zoom", log2_zoom);
    let _ = mpv.set_string("video-rotate", &rotate.to_string());
    let _ = mpv.set_double("sharpen", (sharpen as f64) / 50.0);

    match aspect_mode {
        "zoom" => {
            let _ = mpv.set_double("panscan", 1.0);
            let _ = mpv.set_string("keepaspect", "yes");
        }
        "fill" => {
            let _ = mpv.set_double("panscan", 0.0);
            let _ = mpv.set_string("keepaspect", "no");
        }
        _ => {
            let _ = mpv.set_double("panscan", 0.0);
            let _ = mpv.set_string("keepaspect", "yes");
        }
    }
}

impl PlayerController {
    fn ensure_mpv_by_wid(inner: &mut MpvStateInner, wid: i64) -> Result<&MpvHandle, String> {
        if inner.mpv.is_none() {
            let shader_dir = app_data_dir().join("shader_cache");
            let _ = std::fs::create_dir_all(&shader_dir);
            let shader_str = shader_dir.to_string_lossy().to_string();
            inner.mpv = Some(MpvHandle::new(wid, Some(&shader_str))?);
            inner.applied_once = false;
        }
        Ok(inner.mpv.as_ref().unwrap())
    }

    pub fn prewarm(&self, wid: i64) -> Result<(), String> {
        let mut inner = self.inner.lock().map_err(|e| e.to_string())?;
        let _ = Self::ensure_mpv_by_wid(&mut inner, wid)?;
        Ok(())
    }

    pub fn play_by_wid(
        &self,
        wid: i64,
        target: &str,
        start_sec: f64,
        init_opts: Option<PlaybackInitOptions>,
    ) -> Result<(), String> {
        let mut inner = self.inner.lock().map_err(|e| e.to_string())?;
        let opts = init_opts.unwrap_or_default();

        let vol = opts.volume.clamp(0.0, 200.0);
        let spd = opts.speed.clamp(0.25, 4.0);
        let downmix = opts.audio_downmix_stereo;
        let eq_enabled = opts.eq_enabled;
        let night_mode = opts.night_mode;
        let eq_norm: Vec<f32> = (0..5)
            .map(|i| opts.eq_bands.get(i).copied().unwrap_or(0.0).clamp(-12.0, 12.0))
            .collect();
        let sub_vis = opts.sub_visible;
        let sub_sc = opts.sub_scale.clamp(0.5, 2.5);
        let sub_col = if opts.sub_color.is_empty() {
            "#FFFFFF".to_string()
        } else {
            opts.sub_color.clone()
        };
        let aspect = if opts.aspect_mode.is_empty() {
            "fit".to_string()
        } else {
            opts.aspect_mode.clone()
        };
        let sat = opts.saturation.clamp(-100, 100);
        let con = opts.contrast.clamp(-100, 100);
        let bri = opts.brightness.clamp(-100, 100);
        let gamma = opts.gamma.clamp(-100, 100);
        let mirror = opts.mirror;
        let zoom = opts.zoom_percent.clamp(100, 400);
        let rotate = normalize_rotate(opts.rotate);
        let sharpen = opts.sharpen.clamp(0, 100);
        let sub_delay = opts.sub_delay.clamp(-30.0, 30.0);
        let audio_delay = opts.audio_delay.clamp(-10.0, 10.0);
        let aid_str = match opts.audio_track_id {
            Some(aid) if aid > 0 => aid.to_string(),
            _ => "auto".to_string(),
        };
        let resume_val = if start_sec > 2.0 { Some(start_sec) } else { None };

        // Chi gui cac property thay doi de tranh dung lai bo loc lavfi/vf gay tre khi chuyen video
        let fresh = !inner.applied_once || inner.mpv.is_none();
        let need_vol = fresh || (inner.volume - vol).abs() > 0.1;
        let need_spd = fresh || (inner.speed - spd).abs() > 0.005;
        let need_downmix = fresh || inner.audio_downmix_stereo != downmix;
        let need_af = fresh
            || inner.eq_enabled != eq_enabled
            || inner.night_mode != night_mode
            || inner.eq_bands != eq_norm;
        let need_sub = fresh
            || inner.sub_visible != sub_vis
            || (inner.sub_scale - sub_sc).abs() > 0.01
            || inner.sub_color != sub_col;
        let need_sub_delay = fresh || (inner.sub_delay - sub_delay).abs() > 0.005;
        let need_audio_delay = fresh || (inner.audio_delay - audio_delay).abs() > 0.005;
        let need_vf = fresh
            || inner.saturation != sat
            || inner.contrast != con
            || inner.brightness != bri
            || inner.gamma != gamma
            || inner.mirror != mirror
            || inner.zoom_percent != zoom
            || inner.rotate != rotate
            || inner.sharpen != sharpen
            || inner.aspect_mode != aspect;

        {
            let mpv = Self::ensure_mpv_by_wid(&mut inner, wid)?;
            if need_vol {
                let _ = mpv.set_double("volume", vol);
            }
            if need_spd {
                let _ = mpv.set_double("speed", spd);
            }
            let _ = mpv.set_string("aid", &aid_str);
            if need_downmix {
                let _ = mpv.set_string("audio-channels", if downmix { "stereo" } else { "auto-safe" });
            }
            if need_af {
                apply_audio_filters_to_mpv(mpv, eq_enabled, &eq_norm, night_mode);
            }
            if need_sub {
                let _ = mpv.set_flag("sub-visibility", sub_vis);
                let _ = mpv.set_double("sub-scale", sub_sc);
                let _ = mpv.set_string("sub-color", &sub_col);
            }
            if need_sub_delay {
                let _ = mpv.set_double("sub-delay", sub_delay);
            }
            if need_audio_delay {
                let _ = mpv.set_double("audio-delay", audio_delay);
            }
            if need_vf {
                apply_video_filters_to_mpv(
                    mpv, sat, con, bri, gamma, mirror, zoom, rotate, sharpen, &aspect,
                );
            }
            let _ = mpv.set_string("ab-loop-a", "no");
            let _ = mpv.set_string("ab-loop-b", "no");
            if let Some(sec) = resume_val {
                let _ = mpv.set_string("start", &format!("{sec:.2}"));
            } else {
                let _ = mpv.set_string("start", "none");
            }
            let _ = mpv.set_string("audio-files", "");
            if let Some(ref aurl) = opts.external_audio_url.as_deref().filter(|s| !s.trim().is_empty()) {
                let _ = mpv.command(&["change-list", "audio-files", "append", aurl]);
            }
            let ua_str = opts.user_agent.as_deref().map(str::trim).filter(|s| !s.is_empty()).unwrap_or("libmpv");
            let _ = mpv.set_string("user-agent", ua_str);
            if target.starts_with("http://") || target.starts_with("https://") {
                let _ = mpv.set_string("demuxer-lavf-o", "allowed_extensions=ALL");
            }
            mpv.command(&["loadfile", target, "replace"])?;
            let _ = mpv.set_flag("pause", false);
        }

        inner.applied_once = true;
        inner.active = true;
        inner.current_target = target.to_string();
        inner.volume = vol;
        inner.speed = spd;
        inner.ab_loop_a = None;
        inner.ab_loop_b = None;
        inner.saturation = sat;
        inner.contrast = con;
        inner.brightness = bri;
        inner.gamma = gamma;
        inner.mirror = mirror;
        inner.zoom_percent = zoom;
        inner.rotate = rotate;
        inner.sharpen = sharpen;
        inner.sub_visible = sub_vis;
        inner.sub_scale = sub_sc;
        inner.sub_color = sub_col;
        inner.sub_delay = sub_delay;
        inner.audio_delay = audio_delay;
        inner.eq_enabled = eq_enabled;
        inner.night_mode = night_mode;
        inner.eq_bands = eq_norm;
        inner.aspect_mode = aspect;
        inner.audio_downmix_stereo = downmix;
        inner.cached_audio_tracks.clear();
        inner.track_refresh_ticks = 0;
        inner.pending_resume_sec = resume_val;
        inner.pending_external_sub = opts.external_sub_path.filter(|s| !s.trim().is_empty());

        if let Ok(mut cached) = self.last_snapshot.lock() {
            cached.active = true;
            cached.idle_active = false;
            cached.position_valid = false;
            cached.position_sec = resume_val.unwrap_or(0.0);
            cached.volume = vol;
            cached.speed = spd;
            cached.saturation = sat;
            cached.contrast = con;
            cached.brightness = bri;
            cached.gamma = gamma;
            cached.mirror = mirror;
            cached.zoom_percent = zoom;
            cached.rotate = rotate;
            cached.sharpen = sharpen;
            cached.sub_visible = sub_vis;
            cached.sub_scale = sub_sc;
            cached.sub_color = inner.sub_color.clone();
            cached.sub_delay = sub_delay;
            cached.audio_delay = audio_delay;
            cached.eq_enabled = eq_enabled;
            cached.night_mode = night_mode;
            cached.eq_bands = inner.eq_bands.clone();
            cached.aspect_mode = inner.aspect_mode.clone();
            cached.audio_downmix_stereo = downmix;
            cached.eof_reached = false;
        }
        Ok(())
    }

    pub fn stop_playback(&self) -> Result<Option<(f64, f64)>, String> {
        let mut inner = self.inner.lock().map_err(|e| e.to_string())?;
        if let Some(mpv) = &inner.mpv {
            let _ = mpv.command(&["stop"]);
            let _ = mpv.set_string("start", "none");
            let _ = mpv.set_string("audio-files", "");
        }
        inner.active = false;
        inner.current_target.clear();
        inner.pending_resume_sec = None;
        inner.pending_external_sub = None;
        inner.cached_audio_tracks.clear();
        let restore_size = if inner.is_mini_player {
            inner.is_mini_player = false;
            Some(inner.saved_normal_size)
        } else {
            None
        };
        if let Ok(mut cached) = self.last_snapshot.lock() {
            cached.active = false;
            cached.is_playing = false;
            cached.position_valid = false;
            cached.is_mini_player = false;
        }
        Ok(restore_size)
    }

    pub fn stop_if_vault(&self) -> bool {
        let mut inner = match self.inner.lock() {
            Ok(g) => g,
            Err(_) => return false,
        };
        if !inner.active || !inner.current_target.contains("/vault/stream/") {
            return false;
        }
        if let Some(mpv) = &inner.mpv {
            let _ = mpv.command(&["stop"]);
            let _ = mpv.set_string("start", "none");
            let _ = mpv.set_string("audio-files", "");
        }
        inner.active = false;
        inner.current_target.clear();
        inner.pending_resume_sec = None;
        inner.pending_external_sub = None;
        if let Ok(mut cached) = self.last_snapshot.lock() {
            cached.active = false;
            cached.is_playing = false;
            cached.position_valid = false;
        }
        true
    }

    pub fn toggle_pause(&self) -> Result<bool, String> {
        let inner = self.inner.lock().map_err(|e| e.to_string())?;
        let mpv = inner.mpv.as_ref().ok_or("Player ch\u{01B0}a kh\u{1EDF}i t\u{1EA1}o")?;
        let paused = mpv.get_flag("pause").unwrap_or(false);
        mpv.set_flag("pause", !paused)?;
        Ok(paused)
    }

    pub fn set_pause(&self, paused: bool) -> Result<(), String> {
        let inner = self.inner.lock().map_err(|e| e.to_string())?;
        let mpv = inner.mpv.as_ref().ok_or("Player ch\u{01B0}a kh\u{1EDF}i t\u{1EA1}o")?;
        mpv.set_flag("pause", paused)
    }

    pub fn seek_absolute(&self, sec: f64) -> Result<(), String> {
        let mut inner = self.inner.lock().map_err(|e| e.to_string())?;
        let clamped = sec.max(0.0);
        {
            let mpv = inner.mpv.as_ref().ok_or("Player ch\u{01B0}a kh\u{1EDF}i t\u{1EA1}o")?;
            let s = format!("{clamped:.2}");
            mpv.command(&["seek", &s, "absolute"])?;
        }
        inner.pending_resume_sec = None;
        Ok(())
    }

    pub fn seek_relative(&self, delta_sec: f64) -> Result<(), String> {
        let mut inner = self.inner.lock().map_err(|e| e.to_string())?;
        {
            let mpv = inner.mpv.as_ref().ok_or("Player ch\u{01B0}a kh\u{1EDF}i t\u{1EA1}o")?;
            let s = format!("{delta_sec:.2}");
            mpv.command(&["seek", &s, "relative"])?;
        }
        inner.pending_resume_sec = None;
        Ok(())
    }

    pub fn frame_step(&self, forward: bool) -> Result<(), String> {
        let inner = self.inner.lock().map_err(|e| e.to_string())?;
        let mpv = inner.mpv.as_ref().ok_or("Player ch\u{01B0}a kh\u{1EDF}i t\u{1EA1}o")?;
        mpv.command(&[if forward { "frame-step" } else { "frame-back-step" }])
    }

    pub fn set_volume(&self, vol: f64) -> Result<(), String> {
        let mut inner = self.inner.lock().map_err(|e| e.to_string())?;
        let clamped = vol.clamp(0.0, 200.0);
        {
            let mpv = inner.mpv.as_ref().ok_or("Player ch\u{01B0}a kh\u{1EDF}i t\u{1EA1}o")?;
            mpv.set_double("volume", clamped)?;
        }
        inner.volume = clamped;
        Ok(())
    }

    pub fn set_speed(&self, speed: f64) -> Result<(), String> {
        let mut inner = self.inner.lock().map_err(|e| e.to_string())?;
        let clamped = speed.clamp(0.25, 4.0);
        {
            let mpv = inner.mpv.as_ref().ok_or("Player ch\u{01B0}a kh\u{1EDF}i t\u{1EA1}o")?;
            mpv.set_double("speed", clamped)?;
        }
        inner.speed = clamped;
        Ok(())
    }

    pub fn set_sub_delay(&self, delay_sec: f64) -> Result<(), String> {
        let mut inner = self.inner.lock().map_err(|e| e.to_string())?;
        let clamped = (delay_sec.clamp(-30.0, 30.0) * 100.0).round() / 100.0;
        {
            let mpv = inner.mpv.as_ref().ok_or("Player ch\u{01B0}a kh\u{1EDF}i t\u{1EA1}o")?;
            mpv.set_double("sub-delay", clamped)?;
        }
        inner.sub_delay = clamped;
        Ok(())
    }

    pub fn set_audio_delay(&self, delay_sec: f64) -> Result<(), String> {
        let mut inner = self.inner.lock().map_err(|e| e.to_string())?;
        let clamped = (delay_sec.clamp(-10.0, 10.0) * 100.0).round() / 100.0;
        {
            let mpv = inner.mpv.as_ref().ok_or("Player ch\u{01B0}a kh\u{1EDF}i t\u{1EA1}o")?;
            mpv.set_double("audio-delay", clamped)?;
        }
        inner.audio_delay = clamped;
        Ok(())
    }

    pub fn set_audio_track(&self, aid: i64) -> Result<(), String> {
        let mut inner = self.inner.lock().map_err(|e| e.to_string())?;
        let tracks = {
            let mpv = inner.mpv.as_ref().ok_or("Player ch\u{01B0}a kh\u{1EDF}i t\u{1EA1}o")?;
            mpv.set_string("aid", &aid.to_string())?;
            collect_audio_tracks(mpv)
        };
        inner.cached_audio_tracks = tracks;
        Ok(())
    }

    pub fn set_audio_downmix(&self, stereo: bool) -> Result<(), String> {
        let mut inner = self.inner.lock().map_err(|e| e.to_string())?;
        {
            let mpv = inner.mpv.as_ref().ok_or("Player ch\u{01B0}a kh\u{1EDF}i t\u{1EA1}o")?;
            mpv.set_string("audio-channels", if stereo { "stereo" } else { "auto-safe" })?;
        }
        inner.audio_downmix_stereo = stereo;
        Ok(())
    }

    pub fn set_ab_loop(&self, point: &str) -> Result<(), String> {
        let mut inner = self.inner.lock().map_err(|e| e.to_string())?;
        let need_a = inner.ab_loop_a.is_none();
        let now = {
            let mpv = inner.mpv.as_ref().ok_or("Player ch\u{01B0}a kh\u{1EDF}i t\u{1EA1}o")?;
            let pos = mpv.get_double("time-pos").unwrap_or(0.0);
            match point {
                "a" => {
                    mpv.set_double("ab-loop-a", pos)?;
                }
                "b" => {
                    if need_a {
                        let _ = mpv.set_double("ab-loop-a", 0.0);
                    }
                    mpv.set_double("ab-loop-b", pos)?;
                }
                _ => {
                    let _ = mpv.set_string("ab-loop-a", "no");
                    let _ = mpv.set_string("ab-loop-b", "no");
                }
            }
            pos
        };
        match point {
            "a" => inner.ab_loop_a = Some(now),
            "b" => {
                if need_a {
                    inner.ab_loop_a = Some(0.0);
                }
                inner.ab_loop_b = Some(now);
            }
            _ => {
                inner.ab_loop_a = None;
                inner.ab_loop_b = None;
            }
        }
        Ok(())
    }

    #[allow(clippy::too_many_arguments)]
    pub fn set_video_filters(
        &self,
        saturation: i32,
        contrast: i32,
        brightness: i32,
        gamma: i32,
        mirror: bool,
        zoom_percent: i32,
        rotate: i32,
        sharpen: i32,
        aspect_mode: &str,
    ) -> Result<(), String> {
        let mut inner = self.inner.lock().map_err(|e| e.to_string())?;
        let sat = saturation.clamp(-100, 100);
        let con = contrast.clamp(-100, 100);
        let bri = brightness.clamp(-100, 100);
        let gam = gamma.clamp(-100, 100);
        let z = zoom_percent.clamp(100, 400);
        let rot = normalize_rotate(rotate);
        let shp = sharpen.clamp(0, 100);
        {
            let mpv = inner.mpv.as_ref().ok_or("Player ch\u{01B0}a kh\u{1EDF}i t\u{1EA1}o")?;
            apply_video_filters_to_mpv(mpv, sat, con, bri, gam, mirror, z, rot, shp, aspect_mode);
        }
        inner.saturation = sat;
        inner.contrast = con;
        inner.brightness = bri;
        inner.gamma = gam;
        inner.mirror = mirror;
        inner.zoom_percent = z;
        inner.rotate = rot;
        inner.sharpen = shp;
        inner.aspect_mode = aspect_mode.to_string();
        Ok(())
    }

    pub fn set_audio_filters(
        &self,
        eq_enabled: bool,
        bands: Vec<f32>,
        night_mode: bool,
    ) -> Result<(), String> {
        let mut inner = self.inner.lock().map_err(|e| e.to_string())?;
        let norm: Vec<f32> = (0..5)
            .map(|i| bands.get(i).copied().unwrap_or(0.0).clamp(-12.0, 12.0))
            .collect();
        {
            let mpv = inner.mpv.as_ref().ok_or("Player ch\u{01B0}a kh\u{1EDF}i t\u{1EA1}o")?;
            apply_audio_filters_to_mpv(mpv, eq_enabled, &norm, night_mode);
        }
        inner.eq_enabled = eq_enabled;
        inner.eq_bands = norm;
        inner.night_mode = night_mode;
        Ok(())
    }

    pub fn set_eq_bands(&self, bands: Vec<f32>) -> Result<(), String> {
        let (eq_enabled, night_mode) = {
            let inner = self.inner.lock().map_err(|e| e.to_string())?;
            (inner.eq_enabled, inner.night_mode)
        };
        self.set_audio_filters(eq_enabled, bands, night_mode)
    }

    pub fn set_subtitle_style(&self, visible: bool, scale: f64, color: &str) -> Result<(), String> {
        let mut inner = self.inner.lock().map_err(|e| e.to_string())?;
        let sc = scale.clamp(0.5, 2.5);
        {
            let mpv = inner.mpv.as_ref().ok_or("Player ch\u{01B0}a kh\u{1EDF}i t\u{1EA1}o")?;
            let _ = mpv.set_flag("sub-visibility", visible);
            let _ = mpv.set_double("sub-scale", sc);
            let _ = mpv.set_string("sub-color", color);
        }
        inner.sub_visible = visible;
        inner.sub_scale = sc;
        inner.sub_color = color.to_string();
        Ok(())
    }

    pub fn add_subtitle_file(&self, path: &str) -> Result<(), String> {
        let mut inner = self.inner.lock().map_err(|e| e.to_string())?;
        {
            let mpv = inner.mpv.as_ref().ok_or("Player ch\u{01B0}a kh\u{1EDF}i t\u{1EA1}o")?;
            mpv.command(&["sub-add", path, "select"])?;
            let _ = mpv.set_flag("sub-visibility", true);
        }
        inner.sub_visible = true;
        inner.pending_external_sub = None;
        Ok(())
    }

    pub fn take_screenshot(&self) -> Result<String, String> {
        let inner = self.inner.lock().map_err(|e| e.to_string())?;
        let mpv = inner.mpv.as_ref().ok_or("Player ch\u{01B0}a kh\u{1EDF}i t\u{1EA1}o")?;
        let pic_dir = UserDirs::new()
            .and_then(|u| u.picture_dir().map(|p| p.to_path_buf()))
            .unwrap_or_else(std::env::temp_dir)
            .join("VideoPlayerPro");
        std::fs::create_dir_all(&pic_dir).map_err(|e| e.to_string())?;
        let ts = SystemTime::now().duration_since(UNIX_EPOCH).unwrap_or_default().as_secs();
        let out_file = pic_dir.join(format!("Snapshot_{ts}.png"));
        let out_str = out_file.to_string_lossy().to_string();
        mpv.command(&["screenshot-to-file", &out_str, "video"])?;
        Ok(out_str)
    }

    pub fn get_nerd_stats(&self) -> VideoNerdStats {
        let Ok(inner) = self.inner.try_lock() else {
            return VideoNerdStats::default();
        };
        let Some(mpv) = &inner.mpv else {
            return VideoNerdStats::default();
        };
        VideoNerdStats {
            video_codec: mpv.get_string("video-codec").unwrap_or_else(|| "N/A".to_string()),
            audio_codec: mpv.get_string("audio-codec-name").unwrap_or_else(|| "N/A".to_string()),
            width: mpv.get_i64("dwidth").unwrap_or(0),
            height: mpv.get_i64("dheight").unwrap_or(0),
            fps: mpv
                .get_double("estimated-vf-fps")
                .or_else(|| mpv.get_double("container-fps"))
                .unwrap_or(0.0),
            video_bitrate_kbps: mpv.get_double("video-bitrate").unwrap_or(0.0) / 1000.0,
            audio_bitrate_kbps: mpv.get_double("audio-bitrate").unwrap_or(0.0) / 1000.0,
            hwdec_current: mpv.get_string("hwdec-current").unwrap_or_else(|| "software".to_string()),
            audio_channels: mpv.get_string("audio-params/channels").unwrap_or_else(|| "stereo".to_string()),
            dropped_frames: mpv.get_i64("frame-drop-count").unwrap_or(0),
        }
    }

    pub fn set_mini_player(&self, window: &WebviewWindow, enable: bool) -> Result<bool, String> {
        let mut inner = self.inner.lock().map_err(|e| e.to_string())?;
        let (vw, vh) = if let Some(mpv) = &inner.mpv {
            (mpv.get_i64("dwidth").unwrap_or(16), mpv.get_i64("dheight").unwrap_or(9))
        } else {
            (16, 9)
        };

        if enable {
            if !inner.is_mini_player {
                if let Ok(sz) = window.outer_size() {
                    let sf = window.scale_factor().unwrap_or(1.0);
                    inner.saved_normal_size = (
                        (sz.width as f64 / sf).max(800.0),
                        (sz.height as f64 / sf).max(520.0),
                    );
                }
            }
            let _ = window.set_fullscreen(false);
            let _ = window.unmaximize();
            let _ = window.set_always_on_top(true);

            let ratio = if vw > 0 && vh > 0 {
                (vw as f64 / vh as f64).clamp(0.45, 2.35)
            } else {
                16.0 / 9.0
            };
            let (target_w, target_h) = if ratio < 0.9 {
                let h = 460.0;
                ((h * ratio).clamp(260.0, 420.0), h)
            } else {
                let w = 440.0;
                (w, (w / ratio).clamp(200.0, 360.0))
            };
            let _ = window.set_size(LogicalSize::new(target_w, target_h));
            inner.is_mini_player = true;
        } else {
            let _ = window.set_always_on_top(false);
            let (w, h) = inner.saved_normal_size;
            let _ = window.set_size(LogicalSize::new(w, h));
            inner.is_mini_player = false;
        }
        Ok(inner.is_mini_player)
    }

    pub fn snapshot(&self) -> PlayerSnapshot {
        let Ok(mut inner) = self.inner.try_lock() else {
            return self.last_snapshot.lock().unwrap().clone();
        };

        let need_tracks = inner.active
            && (inner.cached_audio_tracks.is_empty() || inner.track_refresh_ticks % 12 == 0);
        inner.track_refresh_ticks = inner.track_refresh_ticks.wrapping_add(1);

        let (has_mpv, idle_act, paused, pos_opt, dur, vol, spd, vw, vh, eof, new_tracks) =
            if let Some(mpv) = &inner.mpv {
                let tracks = if need_tracks {
                    Some(collect_audio_tracks(mpv))
                } else {
                    None
                };
                (
                    true,
                    mpv.get_flag("idle-active").unwrap_or(false),
                    mpv.get_flag("pause").unwrap_or(true),
                    mpv.get_double("time-pos"),
                    mpv.get_double("duration").unwrap_or(0.0),
                    mpv.get_double("volume").unwrap_or(100.0),
                    mpv.get_double("speed").unwrap_or(1.0),
                    mpv.get_i64("dwidth").unwrap_or(0),
                    mpv.get_i64("dheight").unwrap_or(0),
                    mpv.get_flag("eof-reached").unwrap_or(false),
                    tracks,
                )
            } else {
                (false, true, true, None, 0.0, 100.0, 1.0, 0, 0, false, None)
            };

        if let Some(t) = new_tracks {
            inner.cached_audio_tracks = t;
        }

        let pos_valid = has_mpv && inner.active && pos_opt.is_some() && dur > 1.0;
        let mut sub_to_apply: Option<String> = None;
        if pos_valid {
            inner.pending_resume_sec = None;
            if inner.pending_external_sub.is_some() {
                sub_to_apply = inner.pending_external_sub.take();
            }
        }
        if let Some(ref sub_path) = sub_to_apply {
            let is_http_sub = sub_path.starts_with("http://") || sub_path.starts_with("https://");
            if is_http_sub || Path::new(sub_path).exists() {
                let vis = inner.sub_visible;
                if let Some(mpv) = &inner.mpv {
                    let _ = mpv.command(&["sub-add", sub_path, "select"]);
                    let _ = mpv.set_flag("sub-visibility", vis);
                }
            }
        }

        let position_sec = pos_opt.unwrap_or_else(|| inner.pending_resume_sec.unwrap_or(0.0));

        let snap = PlayerSnapshot {
            active: inner.active,
            idle_active: idle_act,
            is_playing: has_mpv && inner.active && !paused,
            position_valid: pos_valid,
            position_sec,
            duration_sec: dur,
            volume: vol,
            speed: spd,
            video_width: vw,
            video_height: vh,
            is_mini_player: inner.is_mini_player,
            ab_loop_a: inner.ab_loop_a,
            ab_loop_b: inner.ab_loop_b,
            saturation: inner.saturation,
            contrast: inner.contrast,
            brightness: inner.brightness,
            gamma: inner.gamma,
            mirror: inner.mirror,
            zoom_percent: inner.zoom_percent,
            rotate: inner.rotate,
            sharpen: inner.sharpen,
            sub_visible: inner.sub_visible,
            sub_scale: inner.sub_scale,
            sub_color: inner.sub_color.clone(),
            sub_delay: inner.sub_delay,
            audio_delay: inner.audio_delay,
            eq_enabled: inner.eq_enabled,
            night_mode: inner.night_mode,
            eq_bands: inner.eq_bands.clone(),
            aspect_mode: inner.aspect_mode.clone(),
            eof_reached: eof,
            audio_tracks: inner.cached_audio_tracks.clone(),
            audio_downmix_stereo: inner.audio_downmix_stereo,
        };

        if let Ok(mut cached) = self.last_snapshot.lock() {
            *cached = snap.clone();
        }
        snap
    }
}