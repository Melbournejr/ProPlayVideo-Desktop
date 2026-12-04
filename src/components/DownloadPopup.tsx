import { useEffect, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { Download, FolderOpen, X } from "lucide-react";

type Props = {
  title: string;
  onClose: () => void;
  onConfirm: (mode: string, outDir: string) => void;
};

const RESOLUTIONS = [
  { value: "best", label: "T\u1ED1t nh\u1EA5t" },
  { value: "2160", label: "2160p (4K)" },
  { value: "1440", label: "1440p" },
  { value: "1080", label: "1080p" },
  { value: "720", label: "720p" },
  { value: "480", label: "480p" },
  { value: "360", label: "360p" },
];

export function DownloadPopup({ title, onClose, onConfirm }: Props) {
  const [kind, setKind] = useState<"video" | "audio">("video");
  const [resolution, setResolution] = useState("1080");
  const [videoFormat, setVideoFormat] = useState("mp4");
  const [audioFormat, setAudioFormat] = useState("mp3");
  const [outDir, setOutDir] = useState(() => {
    try {
      return localStorage.getItem("vpv_download_dir") || "";
    } catch {
      return "";
    }
  });
  const [picking, setPicking] = useState(false);
  const [hasFfmpeg, setHasFfmpeg] = useState<boolean | null>(null);
  const [installingFfmpeg, setInstallingFfmpeg] = useState(false);
  const [ffmpegMsg, setFfmpegMsg] = useState("");
  const needsFfmpeg = kind === "audio" && audioFormat !== "m4a";

  useEffect(() => {
    invoke<{ hasFfmpeg: boolean }>("yt_get_engine_status")
      .then((st) => setHasFfmpeg(st.hasFfmpeg))
      .catch(() => setHasFfmpeg(null));
  }, []);

  useEffect(() => {
    if (!installingFfmpeg) return;
    const id = window.setInterval(async () => {
      try {
        const st = await invoke<{ hasFfmpeg: boolean; updating: boolean }>("yt_get_engine_status");
        if (!st.updating) {
          window.clearInterval(id);
          setHasFfmpeg(st.hasFfmpeg);
          setInstallingFfmpeg(false);
          setFfmpegMsg(
            st.hasFfmpeg
              ? "\u0110\u00E3 c\u00E0i FFmpeg xong \u2014 ch\u1ECDn MP3/WAV/FLAC/Opus t\u1EA3i lu\u00F4n \u0111\u01B0\u1EE3c."
              : "C\u00E0i xong nh\u01B0ng ch\u01B0a th\u1EA5y FFmpeg \u2014 th\u1EED \u0111\u00F3ng popup m\u1EDF l\u1EA1i."
          );
        }
      } catch {
        // \u0110ang c\u00E0i, c\u1EE9 poll ti\u1EBFp
      }
    }, 1000);
    return () => window.clearInterval(id);
  }, [installingFfmpeg]);

  const mode = kind === "video" ? `video_${resolution}_${videoFormat}` : `audio_${audioFormat}`;
  const audioNote =
    audioFormat === "mp3"
      ? "MP3 320kbps, ch\u1EA5t l\u01B0\u1EE3ng cao"
      : audioFormat === "wav"
        ? "WAV kh\u00F4ng n\u00E9n, ch\u1EA5t l\u01B0\u1EE3ng g\u1ED1c"
        : audioFormat === "flac"
          ? "FLAC lossless, ch\u1EA5t l\u01B0\u1EE3ng g\u1ED1c"
          : audioFormat === "opus"
            ? "Opus ch\u1EA5t l\u01B0\u1EE3ng cao"
            : "M4A g\u1ED1c, kh\u00F4ng convert";

  const btnStyle = (active: boolean) => ({
    padding: "6px 10px",
    borderRadius: 8,
    border: active ? "1px solid #4da3ff" : "1px solid #444",
    background: active ? "#1f3a5f" : "#2a2a2a",
    color: "#eee",
    cursor: "pointer",
    fontSize: 12,
  });
  const labelStyle = { fontSize: 12, color: "#aaa", margin: "12px 0 6px" };

  const pickFolder = async () => {
    setPicking(true);
    try {
      const picked = await invoke<string | null>("yt_pick_folder");
      if (picked) setOutDir(picked);
    } catch {
      // Huy chon hoac dialog loi: giu nguyen thu muc hien tai
    } finally {
      setPicking(false);
    }
  };

  const handleConfirm = () => {
    try {
      if (outDir) localStorage.setItem("vpv_download_dir", outDir);
      else localStorage.removeItem("vpv_download_dir");
    } catch {
      // ignore
    }
    onConfirm(mode, outDir);
  };

  return (
    <div
      style={{ position: "fixed", inset: 0, background: "rgba(0,0,0,0.65)", display: "flex", alignItems: "center", justifyContent: "center", zIndex: 9999 }}
      onClick={onClose}
    >
      <div
        style={{ width: 520, maxWidth: "92vw", background: "#1d1d1d", color: "#eee", borderRadius: 12, padding: 18, border: "1px solid #333", boxShadow: "0 12px 40px rgba(0,0,0,0.5)" }}
        onClick={(e) => e.stopPropagation()}
      >
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-start", gap: 10 }}>
          <div style={{ minWidth: 0 }}>
            <div style={{ fontWeight: 700, fontSize: 15 }}>{"T\u1EA3i xu\u1ED1ng"}</div>
            <div style={{ fontSize: 12, color: "#aaa", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap", maxWidth: 420 }}>{title}</div>
          </div>
          <button style={btnStyle(false)} onClick={onClose}>
            <X size={16} />
          </button>
        </div>

        <div style={labelStyle}>{"Lo\u1EA1i"}</div>
        <div style={{ display: "flex", gap: 8 }}>
          <button style={btnStyle(kind === "video")} onClick={() => setKind("video")}>Video</button>
          <button style={btnStyle(kind === "audio")} onClick={() => setKind("audio")}>{"Ch\u1EC9 audio"}</button>
        </div>

        {kind === "video" && (
          <>
            <div style={labelStyle}>{"\u0110\u1ED9 ph\u00E2n gi\u1EA3i"}</div>
            <div style={{ display: "flex", flexWrap: "wrap", gap: 6 }}>
              {RESOLUTIONS.map((r) => (
                <button key={r.value} style={btnStyle(resolution === r.value)} onClick={() => setResolution(r.value)}>{r.label}</button>
              ))}
            </div>
            <div style={labelStyle}>{"\u0110\u1ECBnh d\u1EA1ng video"}</div>
            <div style={{ display: "flex", gap: 6 }}>
              <button style={btnStyle(videoFormat === "mp4")} onClick={() => setVideoFormat("mp4")}>MP4</button>
              <button style={btnStyle(videoFormat === "webm")} onClick={() => setVideoFormat("webm")}>WebM</button>
            </div>
          </>
        )}

        {kind === "audio" && (
          <>
            <div style={labelStyle}>{"\u0110\u1ECBnh d\u1EA1ng audio \u2014 ch\u1EA5t l\u01B0\u1EE3ng cao"}</div>
            <div style={{ display: "flex", flexWrap: "wrap", gap: 6 }}>
              <button style={btnStyle(audioFormat === "mp3")} onClick={() => setAudioFormat("mp3")}>MP3 320kbps</button>
              <button style={btnStyle(audioFormat === "wav")} onClick={() => setAudioFormat("wav")}>WAV</button>
              <button style={btnStyle(audioFormat === "m4a")} onClick={() => setAudioFormat("m4a")}>M4A</button>
              <button style={btnStyle(audioFormat === "flac")} onClick={() => setAudioFormat("flac")}>FLAC</button>
              <button style={btnStyle(audioFormat === "opus")} onClick={() => setAudioFormat("opus")}>Opus</button>
            </div>
            <div style={{ fontSize: 12, color: "#aaa", marginTop: 6 }}>{audioNote}</div>
            {needsFfmpeg && hasFfmpeg === false && (
              <div style={{ marginTop: 8, padding: "10px 12px", borderRadius: 8, background: "#3a2a12", border: "1px solid #8a6d1b", fontSize: 12 }}>
                <div>{"M\u00E1y ch\u01B0a c\u00F3 FFmpeg n\u00EAn ch\u01B0a t\u1EA3i \u0111\u01B0\u1EE3c MP3/WAV/FLAC/Opus (ch\u1EC9 M4A t\u1EA3i th\u1EB3ng \u0111\u01B0\u1EE3c)."}</div>
                <button
                  style={{ ...btnStyle(true), marginTop: 8, background: "#2563eb", border: "1px solid #2563eb" }}
                  disabled={installingFfmpeg}
                  onClick={async () => {
                    setFfmpegMsg("");
                    try {
                      await invoke("yt_install_ffmpeg");
                      setInstallingFfmpeg(true);
                    } catch (e) {
                      setFfmpegMsg(`L\u1ED7i c\u00E0i FFmpeg: ${String(e)}`);
                    }
                  }}
                >
                  {installingFfmpeg ? "\u0110ang t\u1EA3i FFmpeg (~110MB, 1 l\u1EA7n duy nh\u1EA5t)... \u0111\u1EC3 popup m\u1EDF, xong s\u1EBD b\u00E1o." : "C\u00E0i FFmpeg ngay (~110MB, 1 l\u1EA7n)"}
                </button>
                {ffmpegMsg && <div style={{ marginTop: 6, color: "#aaa" }}>{ffmpegMsg}</div>}
              </div>
            )}
          </>
        )}

        <div style={labelStyle}>{"V\u1ECB tr\u00ED l\u01B0u"}</div>
        <div style={{ display: "flex", gap: 8, alignItems: "center" }}>
          <div style={{ flex: 1, minWidth: 0, fontSize: 12, background: "#111", padding: "8px 10px", borderRadius: 8, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
            {outDir || "M\u1EB7c \u0111\u1ECBnh: Videos\\VideoPlayerPro"}
          </div>
          <button style={btnStyle(false)} onClick={pickFolder} disabled={picking}>
            <FolderOpen size={13} /> {picking ? "\u0110ang ch\u1ECDn..." : "Ch\u1ECDn th\u01B0 m\u1EE5c"}
          </button>
          {outDir && (
            <button style={btnStyle(false)} onClick={() => setOutDir("")}>{"M\u1EB7c \u0111\u1ECBnh"}</button>
          )}
        </div>
        <div style={{ fontSize: 11, color: "#888", marginTop: 6 }}>{"Th\u01B0 m\u1EE5c \u0111\u00E3 ch\u1ECDn s\u1EBD \u0111\u01B0\u1EE3c nh\u1EDB cho l\u1EA7n t\u1EA3i sau tr\u00EAn m\u00E1y n\u00E0y."}</div>

        <div style={{ display: "flex", justifyContent: "flex-end", gap: 8, marginTop: 16 }}>
          <button style={btnStyle(false)} onClick={onClose}>{"H\u1EE7y"}</button>
          <button style={{ ...btnStyle(true), background: "#2563eb", border: "1px solid #2563eb", display: "flex", alignItems: "center", gap: 6 }} onClick={handleConfirm}>
            <Download size={14} /> {"T\u1EA3i xu\u1ED1ng"}
          </button>
        </div>
      </div>
    </div>
  );
}