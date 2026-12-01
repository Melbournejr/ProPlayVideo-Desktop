import React, { useEffect, useRef, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { getCurrentWindow } from "@tauri-apps/api/window";
import {
  Activity,
  ArrowLeft,
  Bookmark,
  Camera,
  Clock,
  Download,
  FastForward,
  FlipHorizontal2,
  HelpCircle,
  Maximize,
  Minimize2,
  Moon,
  Pause,
  PictureInPicture2,
  Play,
  Plus,
  Power,
  RotateCcw,
  RotateCw,
  SkipBack,
  SkipForward,
  Sliders,
  Sparkles,
  Subtitles,
  Trash2,
  Volume2,
  X
} from "lucide-react";
import {
  DesktopVideoItem,
  GlobalPlayerPrefs,
  PerVideoPrefs,
  PlaybackInitOptions,
  PlayerSnapshot,
  ThemeEngineId,
  VideoBookmark,
  VideoNerdStats,
  YtResolvedVideo
} from "../types";
import { formatSec, SeekBar } from "./SeekBar";

interface PlayerViewProps {
  title: string;
  target: string;
  storageKey?: string;
  externalAudioUrl?: string | null;
  externalSubUrl?: string | null;
  userAgent?: string | null;
  ytSession?: YtResolvedVideo | null;
  ytQuality?: number;
  ytSponsorBlock?: boolean;
  playlist: DesktopVideoItem[];
  currentIndex: number;
  startSec: number;
  themeEngine: ThemeEngineId;
  globalPrefs: GlobalPlayerPrefs;
  perVideoPrefs: PerVideoPrefs;
  bookmarks: VideoBookmark[];
  onUpdateGlobalPrefs: (patch: Partial<GlobalPlayerPrefs>) => void;
  onUpdatePerVideoPrefs: (target: string, patch: Partial<PerVideoPrefs>) => void;
  onUpdateBookmarks: (target: string, nextList: VideoBookmark[]) => void;
  onProgressSave: (target: string, posSec: number, durSec: number) => void;
  onSwitchIndex: (newIndex: number) => void;
  onDownloadStream?: (url: string, title: string) => void;
  onYtSwitchQuality?: (height: number, currentSec: number) => void;
  onYtToggleSponsorBlock?: (enabled: boolean) => void;
  onYtDownload?: (url: string, title: string, mode: string) => void;
  onRetryYouTube?: () => void;
  onBack: () => void;
}

type ModalKind = "none" | "studio" | "tools" | "bookmarks" | "shortcuts";

const EQ_LABELS = ["60Hz", "230Hz", "910Hz", "3.6k", "14k"];
const EQ_PRESETS: { name: string; bands: number[] }[] = [
  { name: "M\u1EB7c \u0111\u1ECBnh", bands: [0, 0, 0, 0, 0] },
  { name: "Si\u00EAu tr\u1EA7m", bands: [7, 4, 0, 2, 4] },
  { name: "R\u1EA1p phim", bands: [5, 3, -1, 4, 6] },
  { name: "Gi\u1ECDng n\u00F3i", bands: [-3, 2, 6, 4, 1] }
];

const COLOR_PRESETS: {
  name: string;
  saturation: number;
  contrast: number;
  brightness: number;
  gamma: number;
  sharpen: number;
}[] = [
  { name: "M\u1EB7c \u0111\u1ECBnh", saturation: 0, contrast: 0, brightness: 0, gamma: 0, sharpen: 0 },
  { name: "R\u1EF1c r\u1EE1", saturation: 28, contrast: 12, brightness: 2, gamma: 5, sharpen: 20 },
  { name: "\u0110i\u1EC7n \u1EA3nh", saturation: 10, contrast: 18, brightness: -4, gamma: -6, sharpen: 15 },
  { name: "C\u1EA3nh t\u1ED1i", saturation: 6, contrast: 6, brightness: 4, gamma: 22, sharpen: 10 }
];

const SHORTCUT_LIST: Array<[string, string]> = [
  ["Space", "Ph\u00E1t / T\u1EA1m d\u1EEBng"],
  ["\u2190 / \u2192", "Tua l\u00F9i / t\u1EDBi 5 gi\u00E2y"],
  ["J / L", "Tua l\u00F9i / t\u1EDBi 10 gi\u00E2y"],
  ["\u2191 / \u2193", "T\u0103ng / Gi\u1EA3m \u00E2m l\u01B0\u1EE3ng 10%"],
  [", / .", "Tua t\u1EEBng khung h\u00ECnh (-/+1 Frame)"],
  ["[ / ]", "Gi\u1EA3m / T\u0103ng t\u1ED1c \u0111\u1ED9 ph\u00E1t"],
  ["N / P", "Video ti\u1EBFp theo / tr\u01B0\u1EDBc \u0111\u00F3"],
  ["V", "B\u1EADt / T\u1EAFt ph\u1EE5 \u0111\u1EC1"],
  ["S", "Ch\u1EE5p \u1EA3nh khung h\u00ECnh g\u1ED1c"],
  ["B", "\u0110\u00E1nh d\u1EA5u nhanh (Bookmark)"],
  ["I", "B\u1EADt / T\u1EAFt Nerd Stats"],
  ["F / M", "To\u00E0n m\u00E0n h\u00ECnh / Mini Player"]
];

export const PlayerView: React.FC<PlayerViewProps> = ({
  title,
  target,
  storageKey,
  externalAudioUrl,
  externalSubUrl,
  userAgent,
  ytSession,
  ytQuality,
  ytSponsorBlock = true,
  playlist,
  currentIndex,
  startSec,
  themeEngine,
  globalPrefs,
  perVideoPrefs,
  bookmarks,
  onUpdateGlobalPrefs,
  onUpdatePerVideoPrefs,
  onUpdateBookmarks,
  onProgressSave,
  onSwitchIndex,
  onDownloadStream,
  onYtSwitchQuality,
  onYtToggleSponsorBlock,
  onYtDownload,
  onRetryYouTube,
  onBack
}) => {
  const [snap, setSnap] = useState<PlayerSnapshot | null>(null);
  const [showHud, setShowHud] = useState(true);
  const [modal, setModal] = useState<ModalKind>("none");
  const [studioTab, setStudioTab] = useState<"video" | "audio">("video");
  const [toast, setToast] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const [showNerdStats, setShowNerdStats] = useState(false);
  const [nerdStats, setNerdStats] = useState<VideoNerdStats | null>(null);
  const [sleepRemainingSec, setSleepRemainingSec] = useState(0);
  const [bookmarkLabel, setBookmarkLabel] = useState("");

  const hideTimer = useRef<number | null>(null);
  const hudHoveredRef = useRef(false);
  const lastSavedTick = useRef(0);
  const eofHandledRef = useRef(false);
  const latestSnapRef = useRef<PlayerSnapshot | null>(null);
  const openedAtRef = useRef<number>(Date.now());
  const pollInFlightRef = useRef(false);
  const skippedSegsRef = useRef<Set<string>>(new Set());
  const effectiveKey = storageKey || target;

  const globalPrefsRef = useRef(globalPrefs);
  globalPrefsRef.current = globalPrefs;
  const perVideoPrefsRef = useRef(perVideoPrefs);
  perVideoPrefsRef.current = perVideoPrefs;
  const bookmarksRef = useRef(bookmarks);
  bookmarksRef.current = bookmarks;

  const hasPlaylist = playlist.length > 1 && currentIndex >= 0;
  const hasPrev = hasPlaylist && currentIndex > 0;
  const hasNext = hasPlaylist && currentIndex < playlist.length - 1;
  const isHttpStream = /^https?:\/\//i.test(target) && !ytSession;

  const persistIfValid = (overridePos?: number) => {
    const s = latestSnapRef.current;
    if (!s || !s.active || !s.positionValid || s.durationSec <= 5) return;
    const pos = overridePos ?? s.positionSec;
    if (startSec > 2 && Date.now() - openedAtRef.current < 2500 && pos < 2) return;
    onProgressSave(effectiveKey, pos, s.durationSec);
  };

  const switchWithSave = (nextIdx: number) => {
    persistIfValid();
    onSwitchIndex(nextIdx);
  };

  const flashToast = (msg: string) => {
    setToast(msg);
    window.setTimeout(() => setToast((prev) => (prev === msg ? null : prev)), 1700);
  };

  const scheduleHide = (delayMs = 1300) => {
    if (hideTimer.current) window.clearTimeout(hideTimer.current);
    hideTimer.current = window.setTimeout(() => {
      if (!hudHoveredRef.current) {
        setShowHud(false);
      }
    }, delayMs);
  };

  const bumpHud = () => {
    setShowHud(true);
    scheduleHide(1300);
  };

  useEffect(() => {
    eofHandledRef.current = false;
    skippedSegsRef.current.clear();
    openedAtRef.current = Date.now();
    latestSnapRef.current = null;
    setErrorMsg(null);
    const gp = globalPrefsRef.current;
    const vp = perVideoPrefsRef.current;
    const initOpts: PlaybackInitOptions = {
      volume: gp.volume,
      audioDownmixStereo: gp.audioDownmixStereo,
      eqEnabled: gp.eqEnabled ?? true,
      nightMode: gp.nightMode ?? false,
      eqBands: gp.eqBands,
      subVisible: gp.subVisible,
      subScale: gp.subScale,
      subColor: gp.subColor,
      aspectMode: gp.aspectMode,
      speed: vp.speed,
      audioTrackId: vp.audioTrackId,
      externalSubPath: externalSubUrl || vp.externalSubPath,
      externalAudioUrl: externalAudioUrl || null,
      userAgent: userAgent || null,
      saturation: vp.saturation,
      contrast: vp.contrast,
      brightness: vp.brightness,
      gamma: vp.gamma ?? 0,
      mirror: vp.mirror,
      zoomPercent: vp.zoomPercent,
      rotate: vp.rotate ?? 0,
      sharpen: vp.sharpen ?? 0,
      subDelay: vp.subDelay ?? 0,
      audioDelay: vp.audioDelay ?? 0
    };
    invoke("mpv_play", { target, startSec, initOpts }).catch((err) => {
      setErrorMsg(String(err));
    });
    if (startSec > 2) {
      flashToast(`Ti\u1EBFp t\u1EE5c t\u1EEB ${formatSec(startSec)}`);
    }
    bumpHud();
  }, [target, externalAudioUrl, userAgent, startSec]);

  useEffect(() => {
    const onUnload = () => persistIfValid();
    window.addEventListener("beforeunload", onUnload);
    return () => window.removeEventListener("beforeunload", onUnload);
  }, [target, startSec, onProgressSave]);

  useEffect(() => {
    if (sleepRemainingSec <= 0) return;
    const id = window.setInterval(() => {
      setSleepRemainingSec((prev) => {
        if (prev <= 1) {
          invoke("mpv_set_pause", { paused: true }).catch(() => {});
          persistIfValid();
          flashToast("\u0110\u00E3 t\u1EA1m d\u1EEBng theo H\u1EB9n gi\u1EDD t\u1EAFt");
          return 0;
        }
        return prev - 1;
      });
    }, 1000);
    return () => window.clearInterval(id);
  }, [sleepRemainingSec > 0]);

  useEffect(() => {
    if (!showNerdStats) return;
    const fetchStats = () => {
      invoke<VideoNerdStats>("mpv_get_nerd_stats").then(setNerdStats).catch(() => {});
    };
    fetchStats();
    const id = window.setInterval(fetchStats, 1000);
    return () => window.clearInterval(id);
  }, [showNerdStats]);

  useEffect(() => {
    const id = window.setInterval(async () => {
      if (pollInFlightRef.current) return;
      pollInFlightRef.current = true;
      try {
        const s = await invoke<PlayerSnapshot>("mpv_get_snapshot");
        latestSnapRef.current = s;
        setSnap(s);
        lastSavedTick.current += 1;
        if (s.active && s.positionValid && s.durationSec > 5 && lastSavedTick.current % 6 === 0) {
          if (!(startSec > 2 && Date.now() - openedAtRef.current < 2500 && s.positionSec < 2)) {
            onProgressSave(effectiveKey, s.positionSec, s.durationSec);
          }
        }
        if (ytSession && ytSponsorBlock && s.active && s.isPlaying && ytSession.sponsorSegments.length > 0) {
          for (const seg of ytSession.sponsorSegments) {
            const segId = `${seg.start.toFixed(1)}_${seg.end.toFixed(1)}`;
            if (!skippedSegsRef.current.has(segId) && s.positionSec >= seg.start && s.positionSec < seg.end - 0.8) {
              skippedSegsRef.current.add(segId);
              invoke("mpv_seek_absolute", { sec: seg.end }).catch(() => {});
              flashToast(`SponsorBlock: B\u1ECF qua ${seg.category} (${formatSec(seg.start)} \u2192 ${formatSec(seg.end)})`);
              break;
            }
          }
        }
        if (s.active && s.idleActive && !s.positionValid && s.durationSec <= 0 && Date.now() - openedAtRef.current > 5000) {
          const proxyErr = await invoke<string | null>("yt_get_last_proxy_error").catch(() => null);
          setErrorMsg(
            proxyErr
              ? `Kh\u00F4ng th\u1EC3 ph\u00E1t lu\u1ED3ng video n\u00E0y (${proxyErr}).`
              : "Kh\u00F4ng th\u1EC3 ph\u00E1t lu\u1ED3ng video n\u00E0y (m\u00E1y ch\u1EE7 t\u1EEB ch\u1ED1i ho\u1EB7c li\u00EAn k\u1EBFt h\u1EBFt h\u1EA1n)."
          );
        }
        if (s.eofReached && !eofHandledRef.current) {
          eofHandledRef.current = true;
          if (s.durationSec > 5) {
            onProgressSave(effectiveKey, 0, s.durationSec);
          }
          if (hasNext) {
            onSwitchIndex(currentIndex + 1);
          }
        }
      } catch {
        // ignore polling error
      } finally {
        pollInFlightRef.current = false;
      }
    }, 250);
    return () => window.clearInterval(id);
  }, [target, startSec, hasNext, currentIndex, onProgressSave, onSwitchIndex]);

  const applyVolume = (nextVol: number) => {
    const clamped = Math.min(200, Math.max(0, Math.round(nextVol)));
    setSnap((prev) => (prev ? { ...prev, volume: clamped } : prev));
    invoke("mpv_set_volume", { volume: clamped });
    onUpdateGlobalPrefs({ volume: clamped });
  };

  const applySpeed = (nextSpeed: number) => {
    const clamped = Math.round(Math.min(4.0, Math.max(0.25, nextSpeed)) * 100) / 100;
    setSnap((prev) => (prev ? { ...prev, speed: clamped } : prev));
    invoke("mpv_set_speed", { speed: clamped });
    onUpdatePerVideoPrefs(effectiveKey, { speed: clamped });
  };

  const applySubDelay = (nextSec: number) => {
    const clamped = Math.round(Math.min(30, Math.max(-30, nextSec)) * 100) / 100;
    setSnap((prev) => (prev ? { ...prev, subDelay: clamped } : prev));
    invoke("mpv_set_sub_delay", { delaySec: clamped });
    onUpdatePerVideoPrefs(effectiveKey, { subDelay: clamped });
    flashToast(`\u0110\u1ED9 tr\u1EC5 ph\u1EE5 \u0111\u1EC1: ${clamped >= 0 ? "+" : ""}${clamped.toFixed(1)}s`);
  };

  const applyAudioDelay = (nextSec: number) => {
    const clamped = Math.round(Math.min(10, Math.max(-10, nextSec)) * 100) / 100;
    setSnap((prev) => (prev ? { ...prev, audioDelay: clamped } : prev));
    invoke("mpv_set_audio_delay", { delaySec: clamped });
    onUpdatePerVideoPrefs(effectiveKey, { audioDelay: clamped });
    flashToast(`\u0110\u1ED9 tr\u1EC5 \u00E2m thanh: ${clamped >= 0 ? "+" : ""}${clamped.toFixed(1)}s`);
  };

  const applyVideoFilters = (patch: Partial<PlayerSnapshot>) => {
    const cur = snap;
    const saturation = patch.saturation ?? cur?.saturation ?? perVideoPrefs.saturation;
    const contrast = patch.contrast ?? cur?.contrast ?? perVideoPrefs.contrast;
    const brightness = patch.brightness ?? cur?.brightness ?? perVideoPrefs.brightness;
    const gamma = patch.gamma ?? cur?.gamma ?? perVideoPrefs.gamma ?? 0;
    const mirror = patch.mirror ?? cur?.mirror ?? perVideoPrefs.mirror;
    const zoomPercent = patch.zoomPercent ?? cur?.zoomPercent ?? perVideoPrefs.zoomPercent;
    const rotate = patch.rotate ?? cur?.rotate ?? perVideoPrefs.rotate ?? 0;
    const sharpen = patch.sharpen ?? cur?.sharpen ?? perVideoPrefs.sharpen ?? 0;
    const aspectMode = patch.aspectMode ?? cur?.aspectMode ?? globalPrefs.aspectMode;

    setSnap((prev) =>
      prev
        ? {
            ...prev,
            saturation,
            contrast,
            brightness,
            gamma,
            mirror,
            zoomPercent,
            rotate,
            sharpen,
            aspectMode
          }
        : prev
    );
    invoke("mpv_set_video_filters", {
      saturation,
      contrast,
      brightness,
      gamma,
      mirror,
      zoomPercent,
      rotate,
      sharpen,
      aspectMode
    });

    if (patch.aspectMode !== undefined) {
      onUpdateGlobalPrefs({ aspectMode });
    }
    if (
      patch.saturation !== undefined ||
      patch.contrast !== undefined ||
      patch.brightness !== undefined ||
      patch.gamma !== undefined ||
      patch.mirror !== undefined ||
      patch.zoomPercent !== undefined ||
      patch.rotate !== undefined ||
      patch.sharpen !== undefined
    ) {
      onUpdatePerVideoPrefs(effectiveKey, {
        saturation,
        contrast,
        brightness,
        gamma,
        mirror,
        zoomPercent,
        rotate,
        sharpen
      });
    }
  };

  const applyAudioFilters = (patch: { eqEnabled?: boolean; bands?: number[]; nightMode?: boolean }) => {
    const eqEnabled = patch.eqEnabled ?? snap?.eqEnabled ?? globalPrefs.eqEnabled ?? true;
    const bands = patch.bands ?? snap?.eqBands ?? globalPrefs.eqBands ?? [0, 0, 0, 0, 0];
    const nightMode = patch.nightMode ?? snap?.nightMode ?? globalPrefs.nightMode ?? false;

    setSnap((prev) => (prev ? { ...prev, eqEnabled, eqBands: bands, nightMode } : prev));
    invoke("mpv_set_audio_filters", { eqEnabled, bands, nightMode });
    onUpdateGlobalPrefs({ eqEnabled, eqBands: bands, nightMode });
  };

  const applySubtitleStyle = (visible: boolean, scale: number, color: string) => {
    setSnap((prev) => (prev ? { ...prev, subVisible: visible, subScale: scale, subColor: color } : prev));
    invoke("mpv_set_subtitle_style", { visible, scale, color });
    onUpdateGlobalPrefs({ subVisible: visible, subScale: scale, subColor: color });
  };

  const addBookmarkAtCurrent = (customLabel?: string) => {
    const pos = latestSnapRef.current?.positionSec ?? 0;
    const lbl = (customLabel ?? "").trim() || `M\u1ED1c ${formatSec(pos)}`;
    const nextItem: VideoBookmark = {
      id: `bm_${Date.now()}`,
      timeSec: pos,
      label: lbl,
      createdAtMs: Date.now()
    };
    const nextList = [...bookmarksRef.current, nextItem].sort((a, b) => a.timeSec - b.timeSec);
    onUpdateBookmarks(effectiveKey, nextList);
    setBookmarkLabel("");
    flashToast(`\u0110\u00E3 \u0111\u00E1nh d\u1EA5u: ${lbl}`);
  };

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const tag = (e.target as HTMLElement | null)?.tagName;
      if (tag === "INPUT" || tag === "TEXTAREA") return;

      const k = e.key.toLowerCase();
      if (e.code === "Space") {
        e.preventDefault();
        invoke("mpv_toggle_pause").then(() => persistIfValid());
        bumpHud();
      } else if (e.code === "ArrowRight") {
        invoke("mpv_seek_relative", { deltaSec: 5 });
        flashToast("+5s");
      } else if (e.code === "ArrowLeft") {
        invoke("mpv_seek_relative", { deltaSec: -5 });
        flashToast("-5s");
      } else if (k === "l") {
        invoke("mpv_seek_relative", { deltaSec: 10 });
        flashToast("+10s");
      } else if (k === "j") {
        invoke("mpv_seek_relative", { deltaSec: -10 });
        flashToast("-10s");
      } else if (e.key === ".") {
        invoke("mpv_frame_step", { forward: true });
        flashToast("+1 Frame");
      } else if (e.key === ",") {
        invoke("mpv_frame_step", { forward: false });
        flashToast("-1 Frame");
      } else if (e.key === "]") {
        const next = Math.min(4.0, (latestSnapRef.current?.speed ?? perVideoPrefsRef.current.speed) + 0.25);
        applySpeed(next);
        flashToast(`T\u1ED1c \u0111\u1ED9: ${next}x`);
      } else if (e.key === "[") {
        const next = Math.max(0.25, (latestSnapRef.current?.speed ?? perVideoPrefsRef.current.speed) - 0.25);
        applySpeed(next);
        flashToast(`T\u1ED1c \u0111\u1ED9: ${next}x`);
      } else if (k === "n" && hasNext) {
        switchWithSave(currentIndex + 1);
      } else if (k === "p" && hasPrev) {
        switchWithSave(currentIndex - 1);
      } else if (k === "v") {
        const gp = globalPrefsRef.current;
        const nextVis = !(latestSnapRef.current?.subVisible ?? gp.subVisible);
        applySubtitleStyle(nextVis, latestSnapRef.current?.subScale ?? gp.subScale, latestSnapRef.current?.subColor ?? gp.subColor);
        flashToast(nextVis ? "Ph\u1EE5 \u0111\u1EC1: B\u1EACT" : "Ph\u1EE5 \u0111\u1EC1: T\u1EAET");
      } else if (k === "s") {
        invoke<string>("mpv_screenshot")
          .then((saved) => flashToast(`\u0110\u00E3 ch\u1EE5p \u1EA3nh: ${saved.split("\\").pop()}`))
          .catch((err) => flashToast(`L\u1ED7i: ${String(err)}`));
      } else if (k === "b") {
        addBookmarkAtCurrent();
      } else if (k === "i") {
        setShowNerdStats((prev) => !prev);
      } else if (e.key === "?" || k === "h") {
        setModal((prev) => (prev === "shortcuts" ? "none" : "shortcuts"));
      } else if (e.code === "ArrowUp") {
        const nextVol = Math.min(200, Math.round((latestSnapRef.current?.volume ?? globalPrefsRef.current.volume) + 10));
        applyVolume(nextVol);
        flashToast(`\u00C2m l\u01B0\u1EE3ng: ${nextVol}%`);
      } else if (e.code === "ArrowDown") {
        const nextVol = Math.max(0, Math.round((latestSnapRef.current?.volume ?? globalPrefsRef.current.volume) - 10));
        applyVolume(nextVol);
        flashToast(`\u00C2m l\u01B0\u1EE3ng: ${nextVol}%`);
      } else if (k === "f") {
        invoke("win_toggle_fullscreen");
      } else if (k === "m") {
        invoke("mpv_set_mini_player", { enable: !(latestSnapRef.current?.isMiniPlayer ?? false) });
      } else if (e.code === "Escape") {
        if (modal !== "none") setModal("none");
        else handleExit();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [modal, target, hasNext, hasPrev, currentIndex]);

  const handleExit = async () => {
    persistIfValid();
    await invoke("mpv_stop").catch(() => {});
    onBack();
  };

  const isMini = snap?.isMiniPlayer ?? false;

  if (isMini) {
    return (
      <div
        className={`player-root ${!showHud ? "cursor-hidden" : ""}`}
        onMouseMove={bumpHud}
        onMouseLeave={() => {
          hudHoveredRef.current = false;
          setShowHud(false);
        }}
        onMouseDown={(e) => {
          if ((e.target as HTMLElement).closest("button")) return;
          getCurrentWindow().startDragging().catch(() => {});
        }}
      >
        <div className={`mini-hud ${showHud ? "" : "hidden"}`}>
          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 6 }}>
            <span style={{ fontSize: 11.5, fontWeight: 600, color: "#fff", whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}>
              {title}
            </span>
            <div style={{ display: "flex", gap: 5 }}>
              <button
                className="icon-btn"
                style={{ width: 28, height: 28 }}
                title="M\u1EDF r\u1ED9ng"
                onClick={() => invoke("mpv_set_mini_player", { enable: false })}
              >
                <Maximize size={13} />
              </button>
              <button className="icon-btn danger" style={{ width: 28, height: 28 }} title="\u0110\u00F3ng" onClick={handleExit}>
                <X size={13} />
              </button>
            </div>
          </div>

          <div style={{ display: "flex", justifyContent: "center", alignItems: "center", gap: 12 }}>
            <button
              className="icon-btn"
              style={{ width: 32, height: 32, opacity: hasPlaylist && !hasPrev ? 0.35 : 1 }}
              disabled={hasPlaylist && !hasPrev}
              onClick={() => {
                if (hasPlaylist) {
                  if (hasPrev) switchWithSave(currentIndex - 1);
                } else {
                  invoke("mpv_seek_relative", { deltaSec: -10 });
                }
              }}
            >
              {hasPlaylist ? <SkipBack size={15} /> : <RotateCcw size={15} />}
            </button>

            <button
              className="icon-btn active"
              style={{ width: 38, height: 38 }}
              onClick={() => invoke("mpv_toggle_pause").then(() => persistIfValid())}
            >
              {snap?.isPlaying ? <Pause size={18} /> : <Play size={18} />}
            </button>

            <button
              className="icon-btn"
              style={{ width: 32, height: 32, opacity: hasPlaylist && !hasNext ? 0.35 : 1 }}
              disabled={hasPlaylist && !hasNext}
              onClick={() => {
                if (hasPlaylist) {
                  if (hasNext) switchWithSave(currentIndex + 1);
                } else {
                  invoke("mpv_seek_relative", { deltaSec: 10 });
                }
              }}
            >
              {hasPlaylist ? <SkipForward size={15} /> : <RotateCw size={15} />}
            </button>
          </div>

          <SeekBar
            positionSec={snap?.positionSec ?? 0}
            durationSec={snap?.durationSec ?? 1}
            themeEngine={themeEngine}
            onSeek={(sec) => {
              invoke("mpv_seek_absolute", { sec });
              persistIfValid(sec);
            }}
          />
        </div>
      </div>
    );
  }

  const hudVisible = showHud || modal !== "none" || !(snap?.isPlaying ?? true);
  const currentEqEnabled = snap?.eqEnabled ?? globalPrefs.eqEnabled ?? true;
  const currentNightMode = snap?.nightMode ?? globalPrefs.nightMode ?? false;
  const currentRotate = snap?.rotate ?? perVideoPrefs.rotate ?? 0;

  return (
    <div
      className={`player-root ${!hudVisible ? "cursor-hidden" : ""}`}
      onMouseMove={bumpHud}
      onMouseLeave={() => {
        hudHoveredRef.current = false;
        if (modal === "none" && snap?.isPlaying) {
          scheduleHide(250);
        }
      }}
      onWheel={(e) => {
        const delta = e.deltaY < 0 ? 5 : -5;
        const nextVol = Math.min(200, Math.max(0, Math.round((snap?.volume ?? globalPrefs.volume) + delta)));
        applyVolume(nextVol);
        flashToast(`\u00C2m l\u01B0\u1EE3ng: ${nextVol}%`);
      }}
      onDoubleClick={(e) => {
        if ((e.target as HTMLElement).closest(".player-hud-wrap, .bottom-sheet, button, input")) return;
        invoke("win_toggle_fullscreen");
      }}
      onClick={(e) => {
        if ((e.target as HTMLElement).closest(".player-hud-wrap, .bottom-sheet, button, input")) return;
        if (modal !== "none") {
          setModal("none");
        } else {
          invoke("mpv_toggle_pause").then(() => persistIfValid());
          bumpHud();
        }
      }}
    >
      <div
        data-tauri-drag-region
        style={{ position: "absolute", top: 0, left: 0, right: 0, height: 32, zIndex: 10 }}
      />

      {showNerdStats && nerdStats && (
        <div className="nerd-stats-box mono">
          <div style={{ fontWeight: 700, color: "var(--accent)", marginBottom: 4 }}>{"NERD STATS (libmpv D3D11)"}</div>
          <div>{`Video: ${nerdStats.videoCodec}`}</div>
          <div>{`Res/FPS: ${nerdStats.width}x${nerdStats.height} @ ${nerdStats.fps.toFixed(2)} fps`}</div>
          <div>{`HWDEC: ${nerdStats.hwdecCurrent || "software"}`}</div>
          <div>{`Audio: ${nerdStats.audioCodec} (${nerdStats.audioChannels})`}</div>
          <div>{`Bitrate: V ${Math.round(nerdStats.videoBitrateKbps)}k / A ${Math.round(nerdStats.audioBitrateKbps)}k`}</div>
          <div>{`Dropped frames: ${nerdStats.droppedFrames}`}</div>
        </div>
      )}

      {!errorMsg && (!snap || (!snap.positionValid && snap.videoWidth === 0)) && (
        <div
          style={{
            position: "absolute",
            inset: 0,
            background: "rgba(8, 12, 20, 0.90)",
            display: "flex",
            flexDirection: "column",
            alignItems: "center",
            justifyContent: "center",
            gap: 10,
            zIndex: 25,
            pointerEvents: "none"
          }}
        >
          <div style={{ fontSize: 14, fontWeight: 700, color: "#fff" }}>{"\u0110ang n\u1EA1p lu\u1ED3ng video..."}</div>
          <div style={{ fontSize: 12, color: "rgba(255,255,255,0.68)", maxWidth: 420, textAlign: "center", padding: "0 16px" }}>
            {title}
          </div>
        </div>
      )}

      {errorMsg && (
        <div
          style={{
            position: "absolute",
            inset: 0,
            background: "rgba(8, 12, 20, 0.92)",
            display: "flex",
            alignItems: "center",
            justifyContent: "center",
            zIndex: 50
          }}
        >
          <div
            className="player-hud-dark"
            style={{
              padding: "18px 24px",
              borderRadius: 16,
              maxWidth: 460,
              textAlign: "center"
            }}
          >
            <div style={{ fontWeight: 700, color: "#FF5C8A", marginBottom: 8 }}>{"Kh\u00F4ng th\u1EC3 ph\u00E1t video"}</div>
            <div style={{ fontSize: 13, color: "#fff", marginBottom: 14, lineHeight: 1.45 }}>{errorMsg}</div>
            <div style={{ display: "flex", justifyContent: "center", gap: 8 }}>
              {ytSession && onRetryYouTube && (
                <button className="pill-btn active" onClick={() => { setErrorMsg(null); onRetryYouTube(); }}>
                  {"Th\u1EED l\u1EA1i (t\u1EA3i link m\u1EDBi)"}
                </button>
              )}
              <button className="pill-btn" onClick={handleExit}>{"Quay l\u1EA1i"}</button>
            </div>
          </div>
        </div>
      )}

      {toast && (
        <div
          className="player-hud-dark"
          style={{
            position: "absolute",
            top: 22,
            left: "50%",
            transform: "translateX(-50%)",
            padding: "6px 14px",
            borderRadius: 99,
            fontSize: 12,
            fontWeight: 700,
            color: "#fff",
            zIndex: 45
          }}
        >
          {toast}
        </div>
      )}

      {modal === "none" && (
        <div
          className={`player-hud-wrap ${themeEngine === "cinema_showcase" ? "cinema-hud" : "player-hud-dark"} ${hudVisible ? "" : "hidden"}`}
          onMouseEnter={() => {
            hudHoveredRef.current = true;
            if (hideTimer.current) window.clearTimeout(hideTimer.current);
          }}
          onMouseLeave={() => {
            hudHoveredRef.current = false;
            scheduleHide(800);
          }}
        >
          <div className="cinema-hud-inner">
            <div style={{ display: "flex", alignItems: "center", gap: 7, marginBottom: 4 }}>
              <button className="icon-btn" style={{ width: 28, height: 28 }} onClick={handleExit} title="Quay l\u1EA1i (Esc)">
                <ArrowLeft size={14} />
              </button>
              <div style={{ flex: 1, fontWeight: 600, fontSize: 12.5, color: "#FFFFFF", whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}>
                {title}
              </div>
              {sleepRemainingSec > 0 && (
                <span className="badge mono" style={{ fontSize: 10 }}>{`Ng\u1EE7 ${formatSec(sleepRemainingSec)}`}</span>
              )}
              {ytSession && ytQuality && (
                <button
                  className="pill-btn active"
                  style={{ height: 24, padding: "0 8px", fontSize: 10.5 }}
                  title="\u0110\u1ED5i ch\u1EA5t l\u01B0\u1EE3ng YouTube"
                  onClick={() => setModal("tools")}
                >
                  {ytQuality >= 2160 ? "4K" : ytQuality >= 1440 ? "2K" : `${ytQuality}p`}
                </button>
              )}
              {snap && snap.videoWidth > 0 && (
                <span className="badge mono" style={{ fontSize: 10 }}>{`${snap.videoWidth}x${snap.videoHeight}`}</span>
              )}
              <button
                className={`icon-btn ${bookmarks.length > 0 ? "active" : ""}`}
                style={{ width: 28, height: 28 }}
                title="Bookmarks (B)"
                onClick={() => setModal("bookmarks")}
              >
                <Bookmark size={13} />
              </button>
              <button
                className="icon-btn"
                style={{ width: 28, height: 28 }}
                title="Ph\u00EDm t\u1EAFt (?)"
                onClick={() => setModal("shortcuts")}
              >
                <HelpCircle size={13} />
              </button>
              <button
                className="icon-btn"
                style={{ width: 28, height: 28 }}
                title="Mini Player (M)"
                onClick={() => invoke("mpv_set_mini_player", { enable: true })}
              >
                <PictureInPicture2 size={14} />
              </button>
              <button
                className="icon-btn"
                style={{ width: 28, height: 28 }}
                title="To\u00E0n m\u00E0n h\u00ECnh (F)"
                onClick={() => invoke("win_toggle_fullscreen")}
              >
                <Maximize size={14} />
              </button>
            </div>

            <SeekBar
              positionSec={snap?.positionSec ?? 0}
              durationSec={snap?.durationSec ?? 1}
              themeEngine={themeEngine}
              onSeek={(sec) => {
                invoke("mpv_seek_absolute", { sec });
                persistIfValid(sec);
              }}
            />

            <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", marginTop: 6, gap: 8 }}>
              <div style={{ display: "flex", alignItems: "center", gap: 7 }}>
                <button
                  className={`pill-btn ${(snap?.speed ?? perVideoPrefs.speed) !== 1 ? "active" : ""}`}
                  style={{ height: 28, padding: "0 10px", fontSize: 11.5 }}
                  onClick={() => {
                    const speeds = [0.5, 0.75, 1, 1.25, 1.5, 2];
                    const cur = snap?.speed ?? perVideoPrefs.speed;
                    const idx = speeds.findIndex((v) => Math.abs(v - cur) < 0.05);
                    const next = speeds[(idx + 1) % speeds.length];
                    applySpeed(next);
                    flashToast(`T\u1ED1c \u0111\u1ED9: ${next}x (\u0111\u00E3 l\u01B0u ri\u00EAng)`);
                  }}
                >
                  {`${(snap?.speed ?? perVideoPrefs.speed).toFixed(2).replace(/\.00$/, "")}x`}
                </button>

                <div style={{ display: "flex", alignItems: "center", gap: 5, color: "#fff" }}>
                  <Volume2 size={14} />
                  <input
                    type="range"
                    min={0}
                    max={200}
                    value={Math.round(snap?.volume ?? globalPrefs.volume)}
                    onChange={(e) => applyVolume(Number(e.target.value))}
                    style={{ width: 64, accentColor: "var(--accent)" }}
                  />
                  <span className="mono" style={{ fontSize: 11, minWidth: 32 }}>{`${Math.round(snap?.volume ?? globalPrefs.volume)}%`}</span>
                </div>
              </div>

              <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
                <button
                  className="icon-btn"
                  disabled={hasPlaylist && !hasPrev}
                  style={{ width: 30, height: 30, opacity: hasPlaylist && !hasPrev ? 0.35 : 1 }}
                  onClick={() => {
                    if (hasPlaylist) {
                      if (hasPrev) switchWithSave(currentIndex - 1);
                    } else {
                      invoke("mpv_seek_relative", { deltaSec: -10 });
                    }
                  }}
                >
                  {hasPlaylist ? <SkipBack size={15} /> : <RotateCcw size={15} />}
                </button>

                <button
                  className="icon-btn active"
                  style={{ width: 38, height: 38 }}
                  onClick={() => invoke("mpv_toggle_pause").then(() => persistIfValid())}
                >
                  {snap?.isPlaying ? <Pause size={18} /> : <Play size={18} />}
                </button>

                <button
                  className="icon-btn"
                  disabled={hasPlaylist && !hasNext}
                  style={{ width: 30, height: 30, opacity: hasPlaylist && !hasNext ? 0.35 : 1 }}
                  onClick={() => {
                    if (hasPlaylist) {
                      if (hasNext) switchWithSave(currentIndex + 1);
                    } else {
                      invoke("mpv_seek_relative", { deltaSec: 10 });
                    }
                  }}
                >
                  {hasPlaylist ? <SkipForward size={15} /> : <RotateCw size={15} />}
                </button>
              </div>

              <div style={{ display: "flex", alignItems: "center", gap: 6 }}>
                <button className="pill-btn" style={{ height: 28, padding: "0 10px", fontSize: 11.5 }} onClick={() => setModal("studio")}>
                  <Sparkles size={13} />
                  <span>{"Studio"}</span>
                </button>
                <button className="icon-btn" style={{ width: 30, height: 30 }} onClick={() => setModal("tools")} title="Ti\u1EC7n \u00EDch & Ph\u1EE5 \u0111\u1EC1">
                  <Sliders size={14} />
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Pro Studio Bottom Sheet (Expanded: Gamma, Sharpen, Rotate 90, Color Presets, EQ Bypass, Night Mode) */}
      {modal === "studio" && (
        <div className="bottom-sheet player-hud-dark" style={{ maxHeight: 440 }}>
          <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", marginBottom: 10 }}>
            <div style={{ display: "flex", alignItems: "center", gap: 8, fontWeight: 700, fontSize: 13.5 }}>
              <Sparkles size={15} color="var(--accent)" />
              <span>{"Pro Studio"}</span>
              <span style={{ fontSize: 10.5, fontWeight: 500, color: "rgba(255,255,255,0.62)" }}>
                {studioTab === "video" ? "(L\u01B0u ri\u00EAng video n\u00E0y)" : "(L\u01B0u chung to\u00E0n app)"}
              </span>
            </div>
            <button className="icon-btn" style={{ width: 28, height: 28 }} onClick={() => setModal("none")}><X size={14} /></button>
          </div>

          <div style={{ display: "flex", gap: 8, marginBottom: 10 }}>
            <button className={`pill-btn ${studioTab === "video" ? "active" : ""}`} style={{ flex: 1, justifyContent: "center", height: 30 }} onClick={() => setStudioTab("video")}>
              {"H\u00ECnh \u1EA3nh & A-B"}
            </button>
            <button className={`pill-btn ${studioTab === "audio" ? "active" : ""}`} style={{ flex: 1, justifyContent: "center", height: 30 }} onClick={() => setStudioTab("audio")}>
              {"\u00C2m thanh & EQ"}
            </button>
          </div>

          {studioTab === "video" ? (
            <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
              <div style={{ display: "flex", flexWrap: "wrap", gap: 6 }}>
                <button className={`pill-btn ${snap?.abLoopA !== null ? "active" : ""}`} style={{ height: 27, fontSize: 11.5 }} onClick={() => invoke("mpv_set_ab_loop", { point: "a" })}>
                  {snap?.abLoopA !== null && snap?.abLoopA !== undefined ? `A: ${formatSec(snap.abLoopA)}` : "\u0110\u1EB7t A"}
                </button>
                <button className={`pill-btn ${snap?.abLoopB !== null ? "active" : ""}`} style={{ height: 27, fontSize: 11.5 }} onClick={() => invoke("mpv_set_ab_loop", { point: "b" })}>
                  {snap?.abLoopB !== null && snap?.abLoopB !== undefined ? `B: ${formatSec(snap.abLoopB)}` : "\u0110\u1EB7t B"}
                </button>
                {(snap?.abLoopA !== null || snap?.abLoopB !== null) && (
                  <button className="pill-btn" style={{ height: 27, fontSize: 11.5 }} onClick={() => invoke("mpv_set_ab_loop", { point: "clear" })}>{"X\u00F3a A-B"}</button>
                )}
                <button className="pill-btn" style={{ height: 27, fontSize: 11.5 }} onClick={() => invoke("mpv_frame_step", { forward: false })}>{"-1 Frame"}</button>
                <button className="pill-btn" style={{ height: 27, fontSize: 11.5 }} onClick={() => invoke("mpv_frame_step", { forward: true })}>{"+1 Frame"}</button>
                <button
                  className={`pill-btn ${snap?.mirror ? "active" : ""}`}
                  style={{ height: 27, fontSize: 11.5 }}
                  onClick={() => applyVideoFilters({ mirror: !(snap?.mirror ?? false) })}
                >
                  <FlipHorizontal2 size={13} />
                  <span>{"L\u1EADt g\u01B0\u01A1ng"}</span>
                </button>
                <button
                  className={`pill-btn ${currentRotate !== 0 ? "active" : ""}`}
                  style={{ height: 27, fontSize: 11.5 }}
                  onClick={() => {
                    const nextRot = (currentRotate + 90) % 360;
                    applyVideoFilters({ rotate: nextRot });
                    flashToast(`Xoay khung: ${nextRot}\u00B0`);
                  }}
                >
                  <RotateCw size={12} />
                  <span>{`Xoay ${currentRotate}\u00B0`}</span>
                </button>
              </div>

              {/* 1-Click Color Presets */}
              <div style={{ display: "flex", alignItems: "center", flexWrap: "wrap", gap: 6, paddingTop: 4, borderTop: "1px solid rgba(255,255,255,0.10)" }}>
                <span style={{ fontSize: 11.5, color: "rgba(255,255,255,0.72)" }}>{"Preset m\u00E0u:"}</span>
                {COLOR_PRESETS.map((cp) => (
                  <button
                    key={cp.name}
                    className="pill-btn"
                    style={{ height: 26, padding: "0 10px", fontSize: 11 }}
                    onClick={() => {
                      applyVideoFilters({
                        saturation: cp.saturation,
                        contrast: cp.contrast,
                        brightness: cp.brightness,
                        gamma: cp.gamma,
                        sharpen: cp.sharpen,
                        ...(cp.name === COLOR_PRESETS[0].name ? { zoomPercent: 100, mirror: false, rotate: 0 } : {})
                      });
                    }}
                  >
                    {cp.name}
                  </button>
                ))}
              </div>

              {[
                { label: "\u0110\u1ED9 t\u01B0\u01A1i m\u00E0u", min: -100, max: 100, val: snap?.saturation ?? perVideoPrefs.saturation, key: "saturation" as const },
                { label: "T\u01B0\u01A1ng ph\u1EA3n", min: -100, max: 100, val: snap?.contrast ?? perVideoPrefs.contrast, key: "contrast" as const },
                { label: "\u0110\u1ED9 s\u00E1ng", min: -100, max: 100, val: snap?.brightness ?? perVideoPrefs.brightness, key: "brightness" as const },
                { label: "Gamma (V\u00F9ng t\u1ED1i)", min: -100, max: 100, val: snap?.gamma ?? perVideoPrefs.gamma ?? 0, key: "gamma" as const },
                { label: "\u0110\u1ED9 n\u00E9t (GPU)", min: 0, max: 100, val: snap?.sharpen ?? perVideoPrefs.sharpen ?? 0, key: "sharpen" as const },
                { label: "Ph\u00F3ng to (%)", min: 100, max: 400, val: snap?.zoomPercent ?? perVideoPrefs.zoomPercent, key: "zoomPercent" as const }
              ].map((row) => (
                <div key={row.key} style={{ display: "flex", alignItems: "center", gap: 10, fontSize: 12 }}>
                  <span style={{ width: 104 }}>{row.label}</span>
                  <input
                    type="range"
                    min={row.min}
                    max={row.max}
                    value={row.val}
                    onChange={(e) => applyVideoFilters({ [row.key]: Number(e.target.value) })}
                    style={{ flex: 1, accentColor: "var(--accent)" }}
                  />
                  <span className="mono" style={{ width: 38, textAlign: "right", color: "var(--accent)" }}>{row.val}</span>
                </div>
              ))}
            </div>
          ) : (
            <div style={{ display: "flex", flexDirection: "column", gap: 9 }}>
              {/* Bypass EQ & Night Mode Toggles */}
              <div style={{ display: "flex", flexWrap: "wrap", gap: 7 }}>
                <button
                  className={`pill-btn ${currentEqEnabled ? "active" : ""}`}
                  style={{ height: 29, fontSize: 11.5 }}
                  onClick={() => {
                    const next = !currentEqEnabled;
                    applyAudioFilters({ eqEnabled: next });
                    flashToast(next ? "\u0110\u00E3 b\u1EADt b\u1ED9 ch\u1EC9nh EQ" : "\u0110\u00E3 t\u1EAFt t\u1EA1m EQ (Bypass)");
                  }}
                >
                  <Power size={13} />
                  <span>{currentEqEnabled ? "EQ: \u0110ang b\u1EADt" : "EQ: \u0110ang t\u1EAFt (G\u1ED1c)"}</span>
                </button>
                <button
                  className={`pill-btn ${currentNightMode ? "active" : ""}`}
                  style={{ height: 29, fontSize: 11.5 }}
                  onClick={() => {
                    const next = !currentNightMode;
                    applyAudioFilters({ nightMode: next });
                    flashToast(next ? "B\u1EADt Ch\u1EBF \u0111\u1ED9 ban \u0111\u00EAm (R\u00F5 l\u1EDDi tho\u1EA1i)" : "T\u1EAFt Ch\u1EBF \u0111\u1ED9 ban \u0111\u00EAm");
                  }}
                >
                  <Moon size={13} />
                  <span>{currentNightMode ? "Ban \u0111\u00EAm (Tho\u1EA1i r\u00F5): B\u1EACT" : "Ban \u0111\u00EAm (Tho\u1EA1i r\u00F5): T\u1EAET"}</span>
                </button>
              </div>

              <div style={{ display: "flex", flexWrap: "wrap", gap: 6, opacity: currentEqEnabled ? 1 : 0.48 }}>
                {EQ_PRESETS.map((p) => (
                  <button
                    key={p.name}
                    className="pill-btn"
                    style={{ height: 27, fontSize: 11.5 }}
                    onClick={() => applyAudioFilters({ eqEnabled: true, bands: p.bands })}
                  >
                    {p.name}
                  </button>
                ))}
              </div>
              {EQ_LABELS.map((lbl, idx) => {
                const val = snap?.eqBands?.[idx] ?? globalPrefs.eqBands[idx] ?? 0;
                return (
                  <div key={lbl} style={{ display: "flex", alignItems: "center", gap: 10, fontSize: 12, opacity: currentEqEnabled ? 1 : 0.45 }}>
                    <span className="mono" style={{ width: 46 }}>{lbl}</span>
                    <input
                      type="range"
                      min={-12}
                      max={12}
                      step={1}
                      disabled={!currentEqEnabled}
                      value={val}
                      onChange={(e) => {
                        const next = [...(snap?.eqBands ?? globalPrefs.eqBands ?? [0, 0, 0, 0, 0])];
                        next[idx] = Number(e.target.value);
                        applyAudioFilters({ bands: next });
                      }}
                      style={{ flex: 1, accentColor: "var(--accent)" }}
                    />
                    <span className="mono" style={{ width: 40, textAlign: "right", color: "var(--accent)" }}>{`${val >= 0 ? "+" : ""}${val}dB`}</span>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      )}

      {/* Tools, Delays, Sleep Timer & Subtitles Sheet */}
      {modal === "tools" && (
        <div className="bottom-sheet player-hud-dark" style={{ maxHeight: 410 }}>
          <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", marginBottom: 10 }}>
            <div style={{ display: "flex", alignItems: "center", gap: 8, fontWeight: 700, fontSize: 13.5 }}>
              <Sliders size={15} color="var(--accent)" />
              <span>{"Ti\u1EC7n \u00EDch, \u0110\u1ED3ng b\u1ED9 & Ph\u1EE5 \u0111\u1EC1"}</span>
            </div>
            <button className="icon-btn" style={{ width: 28, height: 28 }} onClick={() => setModal("none")}><X size={14} /></button>
          </div>

          {ytSession && (
            <div style={{ display: "flex", flexDirection: "column", gap: 8, marginBottom: 10, paddingBottom: 8, borderBottom: "1px solid rgba(255,255,255,0.12)" }}>
              <div style={{ display: "flex", alignItems: "center", flexWrap: "wrap", gap: 6, fontSize: 12 }}>
                <span style={{ color: "var(--accent)", fontWeight: 700 }}>{"Ch\u1EA5t l\u01B0\u1EE3ng YT:"}</span>
                {ytSession.qualities.map((q) => (
                  <button
                    key={q.height}
                    className={`pill-btn ${ytQuality === q.height ? "active" : ""}`}
                    style={{ height: 26, padding: "0 9px", fontSize: 11 }}
                    onClick={() => {
                      if (onYtSwitchQuality && ytQuality !== q.height) {
                        onYtSwitchQuality(q.height, snap?.positionSec ?? 0);
                        setModal("none");
                        flashToast(`\u0110\u1ED5i ch\u1EA5t l\u01B0\u1EE3ng: ${q.label}`);
                      }
                    }}
                  >
                    {q.label}
                  </button>
                ))}
              </div>

              {ytSession.subtitles.length > 0 && (
                <div style={{ display: "flex", alignItems: "center", flexWrap: "wrap", gap: 6, fontSize: 12 }}>
                  <span>{"Ph\u1EE5 \u0111\u1EC1 YT:"}</span>
                  {ytSession.subtitles.map((sub) => (
                    <button
                      key={sub.lang}
                      className="pill-btn"
                      style={{ height: 26, padding: "0 9px", fontSize: 11 }}
                      onClick={async () => {
                        await invoke("mpv_add_subtitle", { path: sub.url }).catch(() => {});
                        onUpdateGlobalPrefs({ subVisible: true });
                        flashToast(`Ph\u1EE5 \u0111\u1EC1: ${sub.label}`);
                      }}
                    >
                      {sub.label}
                    </button>
                  ))}
                </div>
              )}

              <div style={{ display: "flex", flexWrap: "wrap", gap: 6 }}>
                {onYtToggleSponsorBlock && (
                  <button
                    className={`pill-btn ${ytSponsorBlock ? "active" : ""}`}
                    style={{ height: 27, fontSize: 11 }}
                    onClick={() => onYtToggleSponsorBlock(!ytSponsorBlock)}
                  >
                    <FastForward size={12} />
                    <span>{`SponsorBlock (${ytSession.sponsorSegments.length}): ${ytSponsorBlock ? "B\u1EACT" : "T\u1EAET"}`}</span>
                  </button>
                )}
                {onYtDownload && (
                  <>
                    <button
                      className="pill-btn"
                      style={{ height: 27, fontSize: 11 }}
                      onClick={() => {
                        onYtDownload(ytSession.webpageUrl, ytSession.title, "video_1080");
                        setModal("none");
                        flashToast("\u0110\u00E3 b\u1EAFt \u0111\u1EA7u t\u1EA3i Video YouTube");
                      }}
                    >
                      <Download size={12} />
                      <span>{"T\u1EA3i MP4"}</span>
                    </button>
                    <button
                      className="pill-btn"
                      style={{ height: 27, fontSize: 11 }}
                      onClick={() => {
                        onYtDownload(ytSession.webpageUrl, ytSession.title, "audio_m4a");
                        setModal("none");
                        flashToast("\u0110\u00E3 b\u1EAFt \u0111\u1EA7u t\u1EA3i Nh\u1EA1c M4A");
                      }}
                    >
                      <Download size={12} />
                      <span>{"T\u1EA3i M4A"}</span>
                    </button>
                  </>
                )}
              </div>
            </div>
          )}

          <div style={{ display: "flex", flexWrap: "wrap", gap: 6, marginBottom: 10 }}>
            <button
              className="pill-btn"
              style={{ height: 29 }}
              onClick={async () => {
                setModal("none");
                try {
                  const saved = await invoke<string>("mpv_screenshot");
                  flashToast(`\u0110\u00E3 ch\u1EE5p \u1EA3nh: ${saved.split("\\").pop()}`);
                } catch (e) {
                  flashToast(`L\u1ED7i: ${String(e)}`);
                }
              }}
            >
              <Camera size={13} />
              <span>{"Ch\u1EE5p khung"}</span>
            </button>

            <button
              className={`pill-btn ${showNerdStats ? "active" : ""}`}
              style={{ height: 29 }}
              onClick={() => setShowNerdStats((v) => !v)}
            >
              <Activity size={13} />
              <span>{"Nerd Stats"}</span>
            </button>

            <button
              className="pill-btn"
              style={{ height: 29 }}
              onClick={() => {
                setModal("none");
                invoke("mpv_set_mini_player", { enable: true });
              }}
            >
              <Minimize2 size={13} />
              <span>{"Mini Player"}</span>
            </button>

            {isHttpStream && onDownloadStream && (
              <button
                className="pill-btn active"
                style={{ height: 29 }}
                onClick={() => {
                  setModal("none");
                  onDownloadStream(target, title);
                  flashToast("\u0110\u00E3 chuy\u1EC3n sang h\u00E0ng \u0111\u1EE3i t\u1EA3i v\u1EC1");
                }}
              >
                <Download size={13} />
                <span>{"T\u1EA3i video"}</span>
              </button>
            )}

            {(["fit", "zoom", "fill"] as const).map((m) => (
              <button
                key={m}
                className={`pill-btn ${(snap?.aspectMode ?? globalPrefs.aspectMode) === m ? "active" : ""}`}
                style={{ height: 29 }}
                onClick={() => applyVideoFilters({ aspectMode: m })}
              >
                {m === "fit" ? "V\u1EEBa khung" : m === "zoom" ? "C\u1EAFt tr\u00E0n" : "K\u00E9o gi\u00E3n"}
              </button>
            ))}
          </div>

          <div style={{ display: "flex", alignItems: "center", flexWrap: "wrap", gap: 6, marginBottom: 10, paddingTop: 8, borderTop: "1px solid rgba(255,255,255,0.12)", fontSize: 12 }}>
            <Clock size={13} color="var(--accent)" />
            <span>{"H\u1EB9n gi\u1EDD t\u1EAFt:"}</span>
            {[0, 15, 30, 45, 60].map((mins) => {
              const active = (mins === 0 && sleepRemainingSec === 0) || (mins > 0 && Math.ceil(sleepRemainingSec / 60) === mins);
              return (
                <button
                  key={mins}
                  className={`pill-btn ${active ? "active" : ""}`}
                  style={{ height: 26, padding: "0 9px", fontSize: 11 }}
                  onClick={() => {
                    setSleepRemainingSec(mins * 60);
                    flashToast(mins === 0 ? "\u0110\u00E3 t\u1EAFt h\u1EB9n gi\u1EDD" : `H\u1EB9n t\u1EA1m d\u1EEBng sau ${mins} ph\u00FAt`);
                  }}
                >
                  {mins === 0 ? "T\u1EAFt" : `${mins}p`}
                </button>
              );
            })}
          </div>

          <div style={{ display: "flex", flexDirection: "column", gap: 6, marginBottom: 10, paddingTop: 8, borderTop: "1px solid rgba(255,255,255,0.12)", fontSize: 12 }}>
            <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 6, flexWrap: "wrap" }}>
              <span>{`Tr\u1EC5 ph\u1EE5 \u0111\u1EC1: ${(snap?.subDelay ?? perVideoPrefs.subDelay ?? 0).toFixed(1)}s`}</span>
              <div style={{ display: "flex", gap: 5 }}>
                <button className="pill-btn" style={{ height: 26, padding: "0 9px", fontSize: 11 }} onClick={() => applySubDelay((snap?.subDelay ?? perVideoPrefs.subDelay ?? 0) - 0.5)}>{"-0.5s"}</button>
                <button className="pill-btn" style={{ height: 26, padding: "0 9px", fontSize: 11 }} onClick={() => applySubDelay(0)}>{"0s"}</button>
                <button className="pill-btn" style={{ height: 26, padding: "0 9px", fontSize: 11 }} onClick={() => applySubDelay((snap?.subDelay ?? perVideoPrefs.subDelay ?? 0) + 0.5)}>{"+0.5s"}</button>
              </div>
            </div>
            <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 6, flexWrap: "wrap" }}>
              <span>{`Tr\u1EC5 \u00E2m thanh: ${(snap?.audioDelay ?? perVideoPrefs.audioDelay ?? 0).toFixed(1)}s`}</span>
              <div style={{ display: "flex", gap: 5 }}>
                <button className="pill-btn" style={{ height: 26, padding: "0 9px", fontSize: 11 }} onClick={() => applyAudioDelay((snap?.audioDelay ?? perVideoPrefs.audioDelay ?? 0) - 0.1)}>{"-0.1s"}</button>
                <button className="pill-btn" style={{ height: 26, padding: "0 9px", fontSize: 11 }} onClick={() => applyAudioDelay(0)}>{"0s"}</button>
                <button className="pill-btn" style={{ height: 26, padding: "0 9px", fontSize: 11 }} onClick={() => applyAudioDelay((snap?.audioDelay ?? perVideoPrefs.audioDelay ?? 0) + 0.1)}>{"+0.1s"}</button>
              </div>
            </div>
          </div>

          {ytSession && (
            <div style={{ display: "flex", flexDirection: "column", gap: 8, marginBottom: 10, paddingBottom: 8, borderBottom: "1px solid rgba(255,255,255,0.12)" }}>
              <div style={{ display: "flex", alignItems: "center", flexWrap: "wrap", gap: 6, fontSize: 12 }}>
                <span style={{ color: "var(--accent)", fontWeight: 700 }}>{"Ch\u1EA5t l\u01B0\u1EE3ng YT:"}</span>
                {ytSession.qualities.map((q) => (
                  <button
                    key={q.height}
                    className={`pill-btn ${ytQuality === q.height ? "active" : ""}`}
                    style={{ height: 26, padding: "0 9px", fontSize: 11 }}
                    onClick={() => {
                      if (onYtSwitchQuality && ytQuality !== q.height) {
                        onYtSwitchQuality(q.height, snap?.positionSec ?? 0);
                        setModal("none");
                        flashToast(`\u0110\u1ED5i ch\u1EA5t l\u01B0\u1EE3ng: ${q.label}`);
                      }
                    }}
                  >
                    {q.label}
                  </button>
                ))}
              </div>

              {ytSession.subtitles.length > 0 && (
                <div style={{ display: "flex", alignItems: "center", flexWrap: "wrap", gap: 6, fontSize: 12 }}>
                  <span>{"Ph\u1EE5 \u0111\u1EC1 YT:"}</span>
                  {ytSession.subtitles.map((sub) => (
                    <button
                      key={sub.lang}
                      className="pill-btn"
                      style={{ height: 26, padding: "0 9px", fontSize: 11 }}
                      onClick={async () => {
                        await invoke("mpv_add_subtitle", { path: sub.url }).catch(() => {});
                        onUpdateGlobalPrefs({ subVisible: true });
                        flashToast(`Ph\u1EE5 \u0111\u1EC1: ${sub.label}`);
                      }}
                    >
                      {sub.label}
                    </button>
                  ))}
                </div>
              )}

              <div style={{ display: "flex", flexWrap: "wrap", gap: 6 }}>
                {onYtToggleSponsorBlock && (
                  <button
                    className={`pill-btn ${ytSponsorBlock ? "active" : ""}`}
                    style={{ height: 27, fontSize: 11 }}
                    onClick={() => onYtToggleSponsorBlock(!ytSponsorBlock)}
                  >
                    <FastForward size={12} />
                    <span>{`SponsorBlock (${ytSession.sponsorSegments.length}): ${ytSponsorBlock ? "B\u1EACT" : "T\u1EAET"}`}</span>
                  </button>
                )}
                {onYtDownload && (
                  <>
                    <button
                      className="pill-btn"
                      style={{ height: 27, fontSize: 11 }}
                      onClick={() => {
                        onYtDownload(ytSession.webpageUrl, ytSession.title, "video_1080");
                        setModal("none");
                        flashToast("\u0110\u00E3 b\u1EAFt \u0111\u1EA7u t\u1EA3i Video YouTube");
                      }}
                    >
                      <Download size={12} />
                      <span>{"T\u1EA3i MP4"}</span>
                    </button>
                    <button
                      className="pill-btn"
                      style={{ height: 27, fontSize: 11 }}
                      onClick={() => {
                        onYtDownload(ytSession.webpageUrl, ytSession.title, "audio_m4a");
                        setModal("none");
                        flashToast("\u0110\u00E3 b\u1EAFt \u0111\u1EA7u t\u1EA3i Nh\u1EA1c M4A");
                      }}
                    >
                      <Download size={12} />
                      <span>{"T\u1EA3i M4A"}</span>
                    </button>
                  </>
                )}
              </div>
            </div>
          )}

          <div style={{ display: "flex", flexWrap: "wrap", gap: 6, marginBottom: 10 }}>
            <button
              className={`pill-btn ${(snap?.subVisible ?? globalPrefs.subVisible) ? "active" : ""}`}
              style={{ height: 29 }}
              onClick={() =>
                applySubtitleStyle(
                  !(snap?.subVisible ?? globalPrefs.subVisible),
                  snap?.subScale ?? globalPrefs.subScale,
                  snap?.subColor ?? globalPrefs.subColor
                )
              }
            >
              <Subtitles size={13} />
              <span>{(snap?.subVisible ?? globalPrefs.subVisible) ? "Ph\u1EE5 \u0111\u1EC1: B\u1EACT" : "Ph\u1EE5 \u0111\u1EC1: T\u1EAET"}</span>
            </button>

            <button
              className="pill-btn"
              style={{ height: 29 }}
              onClick={async () => {
                const subPath = await invoke<string | null>("pick_subtitle_file");
                if (subPath) {
                  await invoke("mpv_add_subtitle", { path: subPath });
                  onUpdatePerVideoPrefs(effectiveKey, { externalSubPath: subPath });
                  onUpdateGlobalPrefs({ subVisible: true });
                  flashToast("\u0110\u00E3 n\u1EA1p & l\u01B0u ph\u1EE5 \u0111\u1EC1 ngo\u00E0i");
                }
              }}
            >
              {"M\u1EDF file .SRT / .ASS"}
            </button>
          </div>

          <div style={{ display: "flex", flexWrap: "wrap", gap: 6, marginBottom: 10, paddingTop: 8, borderTop: "1px solid rgba(255,255,255,0.12)" }}>
            <button
              className={`pill-btn ${(snap?.audioDownmixStereo ?? globalPrefs.audioDownmixStereo) ? "active" : ""}`}
              style={{ height: 28, fontSize: 11.5 }}
              onClick={() => {
                const next = !(snap?.audioDownmixStereo ?? globalPrefs.audioDownmixStereo);
                setSnap((prev) => (prev ? { ...prev, audioDownmixStereo: next } : prev));
                invoke("mpv_set_audio_downmix", { stereo: next });
                onUpdateGlobalPrefs({ audioDownmixStereo: next });
                flashToast(next ? "\u0110\u00E3 b\u1EADt tr\u1ED9n Stereo 2.0" : "\u00C2m thanh g\u1ED1c \u0111a k\u00EAnh");
              }}
            >
              <Volume2 size={13} />
              <span>{(snap?.audioDownmixStereo ?? globalPrefs.audioDownmixStereo) ? "Tr\u1ED9n Stereo 2.0: B\u1EACT" : "Tr\u1ED9n Stereo 2.0: T\u1EAET"}</span>
            </button>

            {(snap?.audioTracks ?? []).map((tr) => {
              const labelParts = [
                tr.title || (tr.lang ? tr.lang.toUpperCase() : `Track ${tr.id}`),
                tr.codec ? tr.codec.toUpperCase() : "",
                tr.channels > 0 ? `${tr.channels}ch` : ""
              ].filter(Boolean);
              return (
                <button
                  key={tr.id}
                  className={`pill-btn ${tr.selected ? "active" : ""}`}
                  style={{ height: 28, fontSize: 11.5 }}
                  onClick={() => {
                    invoke("mpv_set_audio_track", { aid: tr.id });
                    onUpdatePerVideoPrefs(effectiveKey, { audioTrackId: tr.id });
                    flashToast(`\u00C2m thanh: ${labelParts.join(" ")}`);
                  }}
                >
                  {labelParts.join(" \u2022 ")}
                </button>
              );
            })}
          </div>

          <div style={{ display: "flex", alignItems: "center", gap: 6, flexWrap: "wrap", fontSize: 12 }}>
            <span>{"C\u1EE1 & M\u00E0u:"}</span>
            {[
              { lbl: "Nh\u1ECF", val: 0.75 },
              { lbl: "V\u1EEBa", val: 1.0 },
              { lbl: "L\u1EDBn", val: 1.35 }
            ].map((sz) => (
              <button
                key={sz.lbl}
                className={`pill-btn ${Math.abs((snap?.subScale ?? globalPrefs.subScale) - sz.val) < 0.05 ? "active" : ""}`}
                style={{ height: 27 }}
                onClick={() => applySubtitleStyle(true, sz.val, snap?.subColor ?? globalPrefs.subColor)}
              >
                {sz.lbl}
              </button>
            ))}
            {[
              { lbl: "Tr\u1EAFng", col: "#FFFFFF" },
              { lbl: "V\u00E0ng", col: "#FFEA00" },
              { lbl: "Cyan", col: "#00F0FF" }
            ].map((c) => (
              <button
                key={c.col}
                className={`pill-btn ${(snap?.subColor ?? globalPrefs.subColor) === c.col ? "active" : ""}`}
                style={{ height: 27, color: (snap?.subColor ?? globalPrefs.subColor) === c.col ? "#fff" : c.col }}
                onClick={() => applySubtitleStyle(true, snap?.subScale ?? globalPrefs.subScale, c.col)}
              >
                {c.lbl}
              </button>
            ))}
          </div>
        </div>
      )}

      {modal === "bookmarks" && (
        <div className="bottom-sheet player-hud-dark">
          <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", marginBottom: 10 }}>
            <div style={{ display: "flex", alignItems: "center", gap: 8, fontWeight: 700, fontSize: 13.5 }}>
              <Bookmark size={15} color="var(--accent)" />
              <span>{`\u0110\u00E1nh d\u1EA5u \u0111o\u1EA1n hay (${bookmarks.length})`}</span>
            </div>
            <button className="icon-btn" style={{ width: 28, height: 28 }} onClick={() => setModal("none")}><X size={14} /></button>
          </div>

          <div style={{ display: "flex", gap: 8, marginBottom: 10 }}>
            <input
              className="glass-input"
              style={{ height: 34, color: "#fff" }}
              value={bookmarkLabel}
              onChange={(e) => setBookmarkLabel(e.target.value)}
              placeholder={`Ghi ch\u00FA t\u1EA1i ${formatSec(snap?.positionSec ?? 0)}...`}
              onKeyDown={(e) => {
                if (e.key === "Enter") addBookmarkAtCurrent(bookmarkLabel);
              }}
            />
            <button className="pill-btn active" style={{ height: 34 }} onClick={() => addBookmarkAtCurrent(bookmarkLabel)}>
              <Plus size={14} />
              <span>{"L\u01B0u m\u1ED1c"}</span>
            </button>
          </div>

          {bookmarks.length === 0 ? (
            <div style={{ fontSize: 12.5, color: "rgba(255,255,255,0.65)", textAlign: "center", padding: 14 }}>
              {"Ch\u01B0a c\u00F3 \u0111\u00E1nh d\u1EA5u n\u00E0o. Nh\u1EA5n ph\u00EDm B b\u1EA5t k\u1EF3 l\u00FAc n\u00E0o \u0111\u1EC3 l\u01B0u nhanh."}
            </div>
          ) : (
            <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
              {bookmarks.map((bm) => (
                <div
                  key={bm.id}
                  style={{
                    display: "flex",
                    alignItems: "center",
                    justifyContent: "space-between",
                    gap: 8,
                    padding: "7px 10px",
                    borderRadius: 10,
                    background: "rgba(255,255,255,0.07)",
                    cursor: "pointer"
                  }}
                  onClick={() => {
                    invoke("mpv_seek_absolute", { sec: bm.timeSec });
                    persistIfValid(bm.timeSec);
                    setModal("none");
                    flashToast(`Nh\u1EA3y t\u1EDBi ${formatSec(bm.timeSec)}`);
                  }}
                >
                  <div style={{ display: "flex", alignItems: "center", gap: 8, minWidth: 0 }}>
                    <span className="badge mono">{formatSec(bm.timeSec)}</span>
                    <span style={{ fontSize: 12.5, whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}>{bm.label}</span>
                  </div>
                  <button
                    className="icon-btn danger"
                    style={{ width: 26, height: 26 }}
                    onClick={(e) => {
                      e.stopPropagation();
                      onUpdateBookmarks(effectiveKey, bookmarks.filter((x) => x.id !== bm.id));
                    }}
                  >
                    <Trash2 size={12} />
                  </button>
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {modal === "shortcuts" && (
        <div className="bottom-sheet player-hud-dark">
          <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", marginBottom: 12 }}>
            <div style={{ display: "flex", alignItems: "center", gap: 8, fontWeight: 700, fontSize: 13.5 }}>
              <HelpCircle size={15} color="var(--accent)" />
              <span>{"Ph\u00EDm t\u1EAFt nhanh tr\u00EAn m\u00E1y t\u00EDnh"}</span>
            </div>
            <button className="icon-btn" style={{ width: 28, height: 28 }} onClick={() => setModal("none")}><X size={14} /></button>
          </div>
          <div className="shortcut-grid">
            {SHORTCUT_LIST.map(([keyLbl, desc]) => (
              <div key={keyLbl} style={{ display: "flex", alignItems: "center", gap: 8 }}>
                <span className="kbd-chip mono">{keyLbl}</span>
                <span style={{ color: "rgba(255,255,255,0.86)" }}>{desc}</span>
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
};