import React, { useEffect, useRef, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { getCurrentWindow } from "@tauri-apps/api/window";
import {
  ArrowLeft,
  Camera,
  Download,
  FlipHorizontal2,
  Maximize,
  Minimize2,
  Pause,
  PictureInPicture2,
  Play,
  RotateCcw,
  RotateCw,
  SkipBack,
  SkipForward,
  Sliders,
  Sparkles,
  Subtitles,
  Volume2,
  X
} from "lucide-react";
import {
  DesktopVideoItem,
  GlobalPlayerPrefs,
  PerVideoPrefs,
  PlaybackInitOptions,
  PlayerSnapshot,
  ThemeEngineId
} from "../types";
import { formatSec, SeekBar } from "./SeekBar";

interface PlayerViewProps {
  title: string;
  target: string;
  playlist: DesktopVideoItem[];
  currentIndex: number;
  startSec: number;
  themeEngine: ThemeEngineId;
  globalPrefs: GlobalPlayerPrefs;
  perVideoPrefs: PerVideoPrefs;
  onUpdateGlobalPrefs: (patch: Partial<GlobalPlayerPrefs>) => void;
  onUpdatePerVideoPrefs: (target: string, patch: Partial<PerVideoPrefs>) => void;
  onProgressSave: (target: string, posSec: number, durSec: number) => void;
  onSwitchIndex: (newIndex: number) => void;
  onDownloadStream?: (url: string, title: string) => void;
  onBack: () => void;
}

type ModalKind = "none" | "studio" | "tools";

const EQ_LABELS = ["60Hz", "230Hz", "910Hz", "3.6k", "14k"];
const EQ_PRESETS: { name: string; bands: number[] }[] = [
  { name: "M\u1EB7c \u0111\u1ECBnh", bands: [0, 0, 0, 0, 0] },
  { name: "Si\u00EAu tr\u1EA7m", bands: [7, 4, 0, 2, 4] },
  { name: "R\u1EA1p phim", bands: [5, 3, -1, 4, 6] },
  { name: "Gi\u1ECDng n\u00F3i", bands: [-3, 2, 6, 4, 1] }
];

export const PlayerView: React.FC<PlayerViewProps> = ({
  title,
  target,
  playlist,
  currentIndex,
  startSec,
  themeEngine,
  globalPrefs,
  perVideoPrefs,
  onUpdateGlobalPrefs,
  onUpdatePerVideoPrefs,
  onProgressSave,
  onSwitchIndex,
  onDownloadStream,
  onBack
}) => {
  const [snap, setSnap] = useState<PlayerSnapshot | null>(null);
  const [showHud, setShowHud] = useState(true);
  const [modal, setModal] = useState<ModalKind>("none");
  const [studioTab, setStudioTab] = useState<"video" | "audio">("video");
  const [toast, setToast] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const hideTimer = useRef<number | null>(null);
  const hudHoveredRef = useRef(false);
  const lastSavedTick = useRef(0);
  const eofHandledRef = useRef(false);
  const latestSnapRef = useRef<PlayerSnapshot | null>(null);
  const openedAtRef = useRef<number>(Date.now());
  const pollInFlightRef = useRef(false);

  // Luon doc prefs moi nhat ma khong trigger reload video trong useEffect
  const globalPrefsRef = useRef(globalPrefs);
  globalPrefsRef.current = globalPrefs;
  const perVideoPrefsRef = useRef(perVideoPrefs);
  perVideoPrefsRef.current = perVideoPrefs;

  const hasPlaylist = playlist.length > 1 && currentIndex >= 0;
  const hasPrev = hasPlaylist && currentIndex > 0;
  const hasNext = hasPlaylist && currentIndex < playlist.length - 1;
  const isHttpStream = /^https?:\/\//i.test(target);

  const persistIfValid = (overridePos?: number) => {
    const s = latestSnapRef.current;
    if (!s || !s.active || !s.positionValid || s.durationSec <= 5) return;
    const pos = overridePos ?? s.positionSec;
    if (startSec > 2 && Date.now() - openedAtRef.current < 2500 && pos < 2) return;
    onProgressSave(target, pos, s.durationSec);
  };

  const switchWithSave = (nextIdx: number) => {
    persistIfValid();
    onSwitchIndex(nextIdx);
  };

  const flashToast = (msg: string) => {
    setToast(msg);
    window.setTimeout(() => setToast((prev) => (prev === msg ? null : prev)), 1600);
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

  // Nap video & tu dong ap dung cai dat 2 tang (Chung + Rieng tung video)
  useEffect(() => {
    eofHandledRef.current = false;
    openedAtRef.current = Date.now();
    latestSnapRef.current = null;
    setErrorMsg(null);
    const gp = globalPrefsRef.current;
    const vp = perVideoPrefsRef.current;
    const initOpts: PlaybackInitOptions = {
      volume: gp.volume,
      audioDownmixStereo: gp.audioDownmixStereo,
      eqBands: gp.eqBands,
      subVisible: gp.subVisible,
      subScale: gp.subScale,
      subColor: gp.subColor,
      aspectMode: gp.aspectMode,
      speed: vp.speed,
      audioTrackId: vp.audioTrackId,
      externalSubPath: vp.externalSubPath,
      saturation: vp.saturation,
      contrast: vp.contrast,
      brightness: vp.brightness,
      mirror: vp.mirror,
      zoomPercent: vp.zoomPercent
    };
    invoke("mpv_play", { target, startSec, initOpts }).catch((err) => {
      setErrorMsg(String(err));
    });
    if (startSec > 2) {
      flashToast(`Ti\u1EBFp t\u1EE5c t\u1EEB ${formatSec(startSec)}`);
    }
    bumpHud();
  }, [target, startSec]);

  useEffect(() => {
    const onUnload = () => persistIfValid();
    window.addEventListener("beforeunload", onUnload);
    return () => window.removeEventListener("beforeunload", onUnload);
  }, [target, startSec, onProgressSave]);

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
            onProgressSave(target, s.positionSec, s.durationSec);
          }
        }
        if (s.eofReached && !eofHandledRef.current) {
          eofHandledRef.current = true;
          if (s.durationSec > 5) {
            onProgressSave(target, 0, s.durationSec);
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
    setSnap((prev) => (prev ? { ...prev, speed: nextSpeed } : prev));
    invoke("mpv_set_speed", { speed: nextSpeed });
    onUpdatePerVideoPrefs(target, { speed: nextSpeed });
  };

  const applyVideoFilters = (patch: Partial<PlayerSnapshot>) => {
    const cur = snap;
    const saturation = patch.saturation ?? cur?.saturation ?? perVideoPrefs.saturation;
    const contrast = patch.contrast ?? cur?.contrast ?? perVideoPrefs.contrast;
    const brightness = patch.brightness ?? cur?.brightness ?? perVideoPrefs.brightness;
    const mirror = patch.mirror ?? cur?.mirror ?? perVideoPrefs.mirror;
    const zoomPercent = patch.zoomPercent ?? cur?.zoomPercent ?? perVideoPrefs.zoomPercent;
    const aspectMode = patch.aspectMode ?? cur?.aspectMode ?? globalPrefs.aspectMode;

    setSnap((prev) =>
      prev
        ? { ...prev, saturation, contrast, brightness, mirror, zoomPercent, aspectMode }
        : prev
    );
    invoke("mpv_set_video_filters", {
      saturation,
      contrast,
      brightness,
      mirror,
      zoomPercent,
      aspectMode
    });

    if (patch.aspectMode !== undefined) {
      onUpdateGlobalPrefs({ aspectMode });
    }
    if (
      patch.saturation !== undefined ||
      patch.contrast !== undefined ||
      patch.brightness !== undefined ||
      patch.mirror !== undefined ||
      patch.zoomPercent !== undefined
    ) {
      onUpdatePerVideoPrefs(target, { saturation, contrast, brightness, mirror, zoomPercent });
    }
  };

  const applyEqBands = (bands: number[]) => {
    setSnap((prev) => (prev ? { ...prev, eqBands: bands } : prev));
    invoke("mpv_set_eq_bands", { bands });
    onUpdateGlobalPrefs({ eqBands: bands });
  };

  const applySubtitleStyle = (visible: boolean, scale: number, color: string) => {
    setSnap((prev) => (prev ? { ...prev, subVisible: visible, subScale: scale, subColor: color } : prev));
    invoke("mpv_set_subtitle_style", { visible, scale, color });
    onUpdateGlobalPrefs({ subVisible: visible, subScale: scale, subColor: color });
  };

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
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
      } else if (e.code === "ArrowUp") {
        const nextVol = Math.min(200, Math.round((latestSnapRef.current?.volume ?? globalPrefsRef.current.volume) + 10));
        applyVolume(nextVol);
        flashToast(`\u00C2m l\u01B0\u1EE3ng: ${nextVol}%`);
      } else if (e.code === "ArrowDown") {
        const nextVol = Math.max(0, Math.round((latestSnapRef.current?.volume ?? globalPrefsRef.current.volume) - 10));
        applyVolume(nextVol);
        flashToast(`\u00C2m l\u01B0\u1EE3ng: ${nextVol}%`);
      } else if (e.key.toLowerCase() === "f") {
        invoke("win_toggle_fullscreen");
      } else if (e.key.toLowerCase() === "m") {
        invoke("mpv_set_mini_player", { enable: !(latestSnapRef.current?.isMiniPlayer ?? false) });
      } else if (e.code === "Escape") {
        if (modal !== "none") setModal("none");
        else handleExit();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [modal, target]);

  const handleExit = async () => {
    persistIfValid();
    await invoke("mpv_stop").catch(() => {});
    onBack();
  };

  const isMini = snap?.isMiniPlayer ?? false;

  // ===================== MINI PLAYER (PiP) MODE =====================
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

  // ===================== COMPACT FULL PLAYER OVERLAY =====================
  const hudVisible = showHud || modal !== "none" || !(snap?.isPlaying ?? true);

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

      {errorMsg && (
        <div
          className="player-hud-dark"
          style={{
            position: "absolute",
            top: "50%",
            left: "50%",
            transform: "translate(-50%, -50%)",
            padding: "16px 22px",
            borderRadius: 16,
            maxWidth: 440,
            textAlign: "center",
            zIndex: 50
          }}
        >
          <div style={{ fontWeight: 700, color: "#FF5C8A", marginBottom: 8 }}>{"Kh\u00F4ng th\u1EC3 ph\u00E1t video"}</div>
          <div style={{ fontSize: 13, color: "#fff", marginBottom: 12 }}>{errorMsg}</div>
          <button className="pill-btn active" onClick={handleExit}>{"Quay l\u1EA1i"}</button>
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

      {/* Compact Centered Bottom Control Bar */}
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
            <div style={{ display: "flex", alignItems: "center", gap: 8, marginBottom: 4 }}>
              <button className="icon-btn" style={{ width: 28, height: 28 }} onClick={handleExit} title="Quay l\u1EA1i">
                <ArrowLeft size={14} />
              </button>
              <div style={{ flex: 1, fontWeight: 600, fontSize: 12.5, color: "#FFFFFF", whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}>
                {title}
              </div>
              {snap && snap.videoWidth > 0 && (
                <span className="badge mono" style={{ fontSize: 10 }}>{`${snap.videoWidth}x${snap.videoHeight}`}</span>
              )}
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

      {/* Pro Studio Bottom Sheet */}
      {modal === "studio" && (
        <div className="bottom-sheet player-hud-dark">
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
                <button className={`pill-btn ${snap?.abLoopA !== null ? "active" : ""}`} style={{ height: 28 }} onClick={() => invoke("mpv_set_ab_loop", { point: "a" })}>
                  {snap?.abLoopA !== null && snap?.abLoopA !== undefined ? `A: ${formatSec(snap.abLoopA)}` : "\u0110\u1EB7t A"}
                </button>
                <button className={`pill-btn ${snap?.abLoopB !== null ? "active" : ""}`} style={{ height: 28 }} onClick={() => invoke("mpv_set_ab_loop", { point: "b" })}>
                  {snap?.abLoopB !== null && snap?.abLoopB !== undefined ? `B: ${formatSec(snap.abLoopB)}` : "\u0110\u1EB7t B"}
                </button>
                {(snap?.abLoopA !== null || snap?.abLoopB !== null) && (
                  <button className="pill-btn" style={{ height: 28 }} onClick={() => invoke("mpv_set_ab_loop", { point: "clear" })}>{"X\u00F3a A-B"}</button>
                )}
                <button className="pill-btn" style={{ height: 28 }} onClick={() => invoke("mpv_frame_step", { forward: false })}>{"-1 Frame"}</button>
                <button className="pill-btn" style={{ height: 28 }} onClick={() => invoke("mpv_frame_step", { forward: true })}>{"+1 Frame"}</button>
                <button
                  className={`pill-btn ${snap?.mirror ? "active" : ""}`}
                  style={{ height: 28 }}
                  onClick={() => applyVideoFilters({ mirror: !(snap?.mirror ?? false) })}
                >
                  <FlipHorizontal2 size={13} />
                  <span>{"L\u1EADt g\u01B0\u01A1ng"}</span>
                </button>
                <button
                  className="pill-btn"
                  style={{ height: 28 }}
                  onClick={() => applyVideoFilters({ saturation: 0, contrast: 0, brightness: 0, zoomPercent: 100, mirror: false })}
                >
                  {"M\u1EB7c \u0111\u1ECBnh"}
                </button>
              </div>

              {[
                { label: "\u0110\u1ED9 t\u01B0\u01A1i m\u00E0u", min: -100, max: 100, val: snap?.saturation ?? perVideoPrefs.saturation, key: "saturation" as const },
                { label: "T\u01B0\u01A1ng ph\u1EA3n", min: -100, max: 100, val: snap?.contrast ?? perVideoPrefs.contrast, key: "contrast" as const },
                { label: "\u0110\u1ED9 s\u00E1ng", min: -100, max: 100, val: snap?.brightness ?? perVideoPrefs.brightness, key: "brightness" as const },
                { label: "Ph\u00F3ng to (%)", min: 100, max: 400, val: snap?.zoomPercent ?? perVideoPrefs.zoomPercent, key: "zoomPercent" as const }
              ].map((row) => (
                <div key={row.key} style={{ display: "flex", alignItems: "center", gap: 10, fontSize: 12 }}>
                  <span style={{ width: 88 }}>{row.label}</span>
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
            <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
              <div style={{ display: "flex", flexWrap: "wrap", gap: 6 }}>
                {EQ_PRESETS.map((p) => (
                  <button key={p.name} className="pill-btn" style={{ height: 28 }} onClick={() => applyEqBands(p.bands)}>
                    {p.name}
                  </button>
                ))}
              </div>
              {EQ_LABELS.map((lbl, idx) => {
                const val = snap?.eqBands?.[idx] ?? globalPrefs.eqBands[idx] ?? 0;
                return (
                  <div key={lbl} style={{ display: "flex", alignItems: "center", gap: 10, fontSize: 12 }}>
                    <span className="mono" style={{ width: 46 }}>{lbl}</span>
                    <input
                      type="range"
                      min={-12}
                      max={12}
                      step={1}
                      value={val}
                      onChange={(e) => {
                        const next = [...(snap?.eqBands ?? globalPrefs.eqBands ?? [0, 0, 0, 0, 0])];
                        next[idx] = Number(e.target.value);
                        applyEqBands(next);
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

      {/* Tools & Subtitles Bottom Sheet */}
      {modal === "tools" && (
        <div className="bottom-sheet player-hud-dark">
          <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", marginBottom: 10 }}>
            <div style={{ display: "flex", alignItems: "center", gap: 8, fontWeight: 700, fontSize: 13.5 }}>
              <Sliders size={15} color="var(--accent)" />
              <span>{"Ti\u1EC7n \u00EDch & Ph\u1EE5 \u0111\u1EC1"}</span>
            </div>
            <button className="icon-btn" style={{ width: 28, height: 28 }} onClick={() => setModal("none")}><X size={14} /></button>
          </div>

          <div style={{ display: "flex", flexWrap: "wrap", gap: 6, marginBottom: 10 }}>
            <button
              className="pill-btn"
              style={{ height: 30 }}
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
              <span>{"Ch\u1EE5p khung h\u00ECnh"}</span>
            </button>

            <button
              className="pill-btn"
              style={{ height: 30 }}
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
                style={{ height: 30 }}
                onClick={() => {
                  setModal("none");
                  onDownloadStream(target, title);
                  flashToast("\u0110\u00E3 chuy\u1EC3n sang h\u00E0ng \u0111\u1EE3i t\u1EA3i v\u1EC1");
                }}
              >
                <Download size={13} />
                <span>{"T\u1EA3i video n\u00E0y"}</span>
              </button>
            )}

            {(["fit", "zoom", "fill"] as const).map((m) => (
              <button
                key={m}
                className={`pill-btn ${(snap?.aspectMode ?? globalPrefs.aspectMode) === m ? "active" : ""}`}
                style={{ height: 30 }}
                onClick={() => applyVideoFilters({ aspectMode: m })}
              >
                {m === "fit" ? "V\u1EEBa khung" : m === "zoom" ? "C\u1EAFt tr\u00E0n" : "K\u00E9o gi\u00E3n"}
              </button>
            ))}
          </div>

          <div style={{ display: "flex", flexWrap: "wrap", gap: 6, marginBottom: 10 }}>
            <button
              className={`pill-btn ${(snap?.subVisible ?? globalPrefs.subVisible) ? "active" : ""}`}
              style={{ height: 30 }}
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
              style={{ height: 30 }}
              onClick={async () => {
                const subPath = await invoke<string | null>("pick_subtitle_file");
                if (subPath) {
                  await invoke("mpv_add_subtitle", { path: subPath });
                  onUpdatePerVideoPrefs(target, { externalSubPath: subPath });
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
                    onUpdatePerVideoPrefs(target, { audioTrackId: tr.id });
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
                style={{ height: 28 }}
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
                style={{ height: 28, color: (snap?.subColor ?? globalPrefs.subColor) === c.col ? "#fff" : c.col }}
                onClick={() => applySubtitleStyle(true, snap?.subScale ?? globalPrefs.subScale, c.col)}
              >
                {c.lbl}
              </button>
            ))}
          </div>
        </div>
      )}
    </div>
  );
};