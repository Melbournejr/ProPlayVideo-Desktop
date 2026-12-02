import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import {
  ArrowLeft,
  CheckCircle2,
  Clock,
  Download,
  ExternalLink,
  EyeOff,
  FastForward,
  Flame,
  History,
  LogIn,
  LogOut,
  Maximize,
  Minimize2,
  Play,
  RefreshCw,
  Search,
  Sparkles,
  Trash2,
  Upload,
  UserCheck,
  X,
  Youtube
} from "lucide-react";
import {
  AppPersistedState,
  YtDownloadTask,
  YtEngineStatus,
  YtResolvedVideo,
  YtVideoCard
} from "../types";

interface YouTubeHubProps {
  state: AppPersistedState;
  ytDownloads: YtDownloadTask[];
  isPro: boolean;
  onPersistState: (next: AppPersistedState) => void;
  onRecordYtHistory: (card: YtVideoCard) => void;
  onPlayResolved: (resolved: YtResolvedVideo) => void;
  onPlayLocalPath: (path: string, title: string) => void;
  onStartYtDownload: (url: string, title: string, mode: string) => Promise<void>;
  onRefreshYtDownloads: () => void;
}

type YtSection = "home" | "subs" | "history" | "watchlater" | "search" | "downloads";
type YtPlayMode = "webview" | "mpv";

interface EmbedSession {
  url: string;
  title: string;
  seq: number;
}

let cachedEngineStatus: YtEngineStatus | null = null;
let cachedSection: YtSection = "home";
let cachedPlayMode: YtPlayMode = "webview";
let cachedVideos: YtVideoCard[] = [];
let cachedQuery = "";
let cachedEmbedSession: EmbedSession | null = null;
let lastOpenedEmbedSeq = 0;

function formatViews(v: number): string {
  if (!v || v <= 0) return "";
  if (v >= 1_000_000) return `${(v / 1_000_000).toFixed(1)}M l\u01B0\u1EE3t xem`;
  if (v >= 1_000) return `${(v / 1_000).toFixed(0)}K l\u01B0\u1EE3t xem`;
  return `${v} l\u01B0\u1EE3t xem`;
}

export const YouTubeHub: React.FC<YouTubeHubProps> = ({
  state,
  ytDownloads,
  isPro,
  onPersistState,
  onRecordYtHistory,
  onPlayResolved,
  onPlayLocalPath,
  onStartYtDownload,
  onRefreshYtDownloads
}) => {
  const [engine, setEngine] = useState<YtEngineStatus | null>(cachedEngineStatus);
  const [mirrorIdx, setMirrorIdx] = useState(0);
  const [section, setSection] = useState<YtSection>(cachedSection);
  const [playMode, setPlayMode] = useState<YtPlayMode>(cachedPlayMode);
  const [queryInput, setQueryInput] = useState(cachedQuery);
  const [videos, setVideos] = useState<YtVideoCard[]>(cachedVideos);
  const [loadingList, setLoadingList] = useState(false);
  const [resolvingId, setResolvingId] = useState<string | null>(null);
  const [loginWindowOpened, setLoginWindowOpened] = useState(false);
  const [statusMsg, setStatusMsg] = useState<string | null>(null);
  const [errMsg, setErrMsg] = useState<string | null>(null);

  const [embedSession, setEmbedSession] = useState<EmbedSession | null>(cachedEmbedSession);
  const [embedExpanded, setEmbedExpanded] = useState(false);
  const [switchingToPro, setSwitchingToPro] = useState(false);
  const embedBoxRef = useRef<HTMLDivElement>(null);
  const reqSeqRef = useRef(0);

  const updateSection = (next: YtSection) => {
    cachedSection = next;
    setSection(next);
  };

  const updatePlayMode = (next: YtPlayMode) => {
    cachedPlayMode = next;
    setPlayMode(next);
  };

  const updateVideos = (next: YtVideoCard[]) => {
    cachedVideos = next;
    setVideos(next);
  };

  const flashMsg = (text: string) => {
    setErrMsg(null);
    setStatusMsg(text);
    window.setTimeout(() => setStatusMsg((p) => (p === text ? null : p)), 3400);
  };

  const refreshEngine = useCallback(async () => {
    try {
      const st = await invoke<YtEngineStatus>("yt_get_engine_status");
      cachedEngineStatus = st;
      setEngine(st);
      return st;
    } catch {
      return null;
    }
  }, []);

  useEffect(() => {
    refreshEngine();
    let unlisten: (() => void) | null = null;
    listen("yt-login-updated", () => {
      setLoginWindowOpened(false);
      refreshEngine();
      flashMsg("\u0110\u00E3 t\u1EF1 \u0111\u1ED9ng l\u01B0u phi\u00EAn \u0111\u0103ng nh\u1EADp Google!");
    })
      .then((fn) => {
        unlisten = fn;
      })
      .catch(() => {});
    return () => {
      if (unlisten) unlisten();
    };
  }, [refreshEngine]);

  // Ẩn khung nhúng chỉ khi rời tab YouTube (unmount), không gây nháy khi bấm mở rộng/thu gọn
  useEffect(() => {
    return () => {
      if (cachedEmbedSession) {
        invoke("yt_set_web_player_visible", { visible: false, pauseOnHide: false }).catch(() => {});
      }
    };
  }, []);

  // Đồng bộ vị trí và kích thước Child WebView theo khung giữ chỗ
  useEffect(() => {
    if (!embedSession) return;

    const getBounds = () => {
      const el = embedBoxRef.current;
      if (!el) return null;
      const r = el.getBoundingClientRect();
      if (r.width < 80 || r.height < 80) return null;
      return { x: r.left, y: r.top, width: r.width, height: r.height };
    };

    const ensureOpenedOrSynced = () => {
      const b = getBounds();
      if (!b) return;
      if (lastOpenedEmbedSeq !== embedSession.seq) {
        lastOpenedEmbedSeq = embedSession.seq;
        invoke("yt_open_web_player", {
          url: embedSession.url,
          x: b.x,
          y: b.y,
          width: b.width,
          height: b.height,
          sponsorBlock: state.ytSponsorBlock
        }).catch((e) => {
          lastOpenedEmbedSeq = 0;
          setErrMsg(String(e));
          cachedEmbedSession = null;
          setEmbedSession(null);
        });
      } else {
        invoke("yt_resize_web_player", b).catch(() => {});
        invoke("yt_set_web_player_visible", { visible: true, pauseOnHide: false }).catch(() => {});
      }
    };

    let followUpTimer: number | null = null;
    const syncWithFollowUp = () => {
      ensureOpenedOrSynced();
      if (followUpTimer !== null) window.clearTimeout(followUpTimer);
      followUpTimer = window.setTimeout(() => ensureOpenedOrSynced(), 80);
    };

    const rafId = window.requestAnimationFrame(ensureOpenedOrSynced);
    const el = embedBoxRef.current;
    const ro = el ? new ResizeObserver(() => ensureOpenedOrSynced()) : null;
    if (el && ro) ro.observe(el);
    window.addEventListener("resize", syncWithFollowUp);

    let unlistenWinResize: (() => void) | null = null;
    listen("main-window-resized", () => syncWithFollowUp())
      .then((fn) => {
        unlistenWinResize = fn;
      })
      .catch(() => {});

    return () => {
      window.cancelAnimationFrame(rafId);
      if (followUpTimer !== null) window.clearTimeout(followUpTimer);
      if (ro) ro.disconnect();
      if (unlistenWinResize) unlistenWinResize();
      window.removeEventListener("resize", syncWithFollowUp);
    };
  }, [embedSession, embedExpanded, state.ytSponsorBlock]);

  useEffect(() => {
    if (!engine?.updating) return;
    const id = window.setInterval(async () => {
      const st = await refreshEngine();
      if (st && !st.updating && st.installed) {
        flashMsg(`\u0110\u00E3 c\u00E0i xong yt-dlp ${st.version}`);
      }
    }, 300);
    return () => window.clearInterval(id);
  }, [engine?.updating, refreshEngine]);

  const loadFeed = useCallback(async (kind: "home" | "subs" | "history" | "watchlater") => {
    const seq = ++reqSeqRef.current;
    setLoadingList(true);
    setErrMsg(null);
    try {
      const list = await invoke<YtVideoCard[]>("yt_fetch_feed", { feedKind: kind });
      if (reqSeqRef.current !== seq) return;
      updateVideos(list);
    } catch (e) {
      if (reqSeqRef.current !== seq) return;
      updateVideos([]);
      setErrMsg(String(e));
    } finally {
      if (reqSeqRef.current === seq) setLoadingList(false);
    }
  }, []);

  useEffect(() => {
    if (section === "home" && videos.length === 0 && !loadingList) {
      loadFeed("home");
    }
  }, []);

  const openInEmbeddedWebView = (url: string, title?: string, card?: YtVideoCard) => {
    setErrMsg(null);
    if (card) onRecordYtHistory(card);
    const next: EmbedSession = {
      url,
      title: title || "YouTube",
      seq: Date.now()
    };
    cachedEmbedSession = next;
    setEmbedSession(next);
  };

  const closeEmbeddedWebView = async () => {
    cachedEmbedSession = null;
    lastOpenedEmbedSeq = 0;
    setEmbedExpanded(false);
    setEmbedSession(null);
    await invoke("yt_close_web_player").catch(() => {});
  };

  const openInProStudioMpv = async (url: string, cardId: string) => {
    if (engine && !engine.installed) {
      setErrMsg("Ch\u1EBF \u0111\u1ED9 Pro Studio (libmpv) c\u1EA7n t\u1EA3i yt-dlp.exe \u1EDF g\u00F3c tr\u00EAn.");
      return;
    }
    setResolvingId(cardId);
    setErrMsg(null);
    try {
      const resolved = await invoke<YtResolvedVideo>("yt_resolve_video", { url });
      onPlayResolved(resolved);
    } catch (e) {
      setErrMsg(`Kh\u00F4ng m\u1EDF \u0111\u01B0\u1EE3c b\u1EB1ng Pro Studio: ${String(e)}`);
    } finally {
      setResolvingId(null);
    }
  };

  const switchEmbeddedToProStudio = async () => {
    if (!embedSession) return;
    setSwitchingToPro(true);
    try {
      const liveUrl = (await invoke<string | null>("yt_get_web_player_url").catch(() => null)) || embedSession.url;
      await closeEmbeddedWebView();
      await openInProStudioMpv(liveUrl, "embed_pro");
    } finally {
      setSwitchingToPro(false);
    }
  };

  const downloadFromEmbedded = async () => {
    if (!embedSession) return;
    try {
      const liveUrl = (await invoke<string | null>("yt_get_web_player_url").catch(() => null)) || embedSession.url;
      await onStartYtDownload(liveUrl, embedSession.title, "video_1080");
      await closeEmbeddedWebView();
      updateSection("downloads");
      flashMsg("\u0110\u00E3 th\u00EAm v\u00E0o h\u00E0ng \u0111\u1EE3i t\u1EA3i YouTube");
    } catch (e) {
      setErrMsg(String(e));
    }
  };

  const handleCardPlay = async (v: YtVideoCard) => {
    if (playMode === "webview") {
      openInEmbeddedWebView(v.url, v.title, v);
    } else {
      await openInProStudioMpv(v.url, v.id);
    }
  };

  const handleSearchOrOpenUrl = async () => {
    const q = queryInput.trim();
    if (!q) return;
    cachedQuery = q;

    const isDirectVideo =
      /^https?:\/\//i.test(q) &&
      (q.includes("watch?v=") || q.includes("youtu.be/") || q.includes("/shorts/") || q.includes("/live/")) &&
      !q.includes("/playlist?list=");

    if (isDirectVideo) {
      if (playMode === "webview") {
        openInEmbeddedWebView(q, "YouTube");
      } else {
        await openInProStudioMpv(q, "direct");
      }
      return;
    }

    const seq = ++reqSeqRef.current;
    updateSection("search");
    setLoadingList(true);
    setErrMsg(null);
    try {
      const list = await invoke<YtVideoCard[]>("yt_search", { query: q });
      if (reqSeqRef.current !== seq) return;
      updateVideos(list);
      if (list.length === 0) {
        flashMsg("Kh\u00F4ng t\u00ECm th\u1EA5y video ph\u00F9 h\u1EE3p");
      }
    } catch (e) {
      if (reqSeqRef.current !== seq) return;
      setErrMsg(String(e));
    } finally {
      if (reqSeqRef.current === seq) setLoadingList(false);
    }
  };

  const activeDlCount = useMemo(
    () => ytDownloads.filter((t) => t.status === "downloading").length,
    [ytDownloads]
  );

  const displayList = useMemo(() => {
    if (section === "history" && !engine?.loggedIn) {
      return state.ytHistory;
    }
    return videos;
  }, [section, engine?.loggedIn, state.ytHistory, videos]);

  if (embedSession) {
    return (
      <div
        style={{
          position: "fixed",
          top: 42,
          left: embedExpanded ? 6 : 12,
          right: embedExpanded ? 6 : 12,
          bottom: embedExpanded ? 6 : 72,
          zIndex: 25,
          display: "flex",
          flexDirection: "column",
          gap: 6,
          background: "var(--bg-primary)"
        }}
      >
        <div
          className="media-card"
          style={{
            padding: "6px 10px",
            justifyContent: "space-between",
            alignItems: "center",
            gap: 8,
            borderRadius: embedExpanded ? 0 : 12,
            cursor: "default",
            flexShrink: 0
          }}
        >
          <div style={{ display: "flex", alignItems: "center", gap: 8, minWidth: 0, flex: 1 }}>
            <button
              className="pill-btn"
              style={{ height: 28, fontSize: 11.5 }}
              onClick={closeEmbeddedWebView}
            >
              <ArrowLeft size={13} />
              <span>{"Danh s\u00E1ch"}</span>
            </button>
            <Youtube size={16} color="#FF3B30" style={{ flexShrink: 0 }} />
            <span
              style={{
                fontWeight: 600,
                fontSize: 12.5,
                whiteSpace: "nowrap",
                overflow: "hidden",
                textOverflow: "ellipsis"
              }}
            >
              {embedSession.title}
            </span>
          </div>

          <div style={{ display: "flex", alignItems: "center", gap: 6, flexShrink: 0 }}>
            <button
              className="pill-btn"
              style={{ height: 28, fontSize: 11.5 }}
              disabled={switchingToPro}
              title="Chuy\u1EC3n video \u0111ang xem sang Pro Studio (libmpv) \u0111\u1EC3 ch\u1EC9nh m\u00E0u/EQ/Ban \u0111\u00EAm"
              onClick={switchEmbeddedToProStudio}
            >
              <Sparkles size={12} color="var(--accent)" />
              <span>{switchingToPro ? "\u0110ang m\u1EDF..." : "Pro Studio"}</span>
            </button>
            <button
              className="pill-btn"
              style={{ height: 28, fontSize: 11.5 }}
              title="T\u1EA3i video hi\u1EC7n t\u1EA1i v\u1EC1 m\u00E1y"
              onClick={downloadFromEmbedded}
            >
              <Download size={12} />
              <span>{"T\u1EA3i MP4"}</span>
            </button>
            <button
              className={`icon-btn ${embedExpanded ? "active" : ""}`}
              style={{ width: 28, height: 28 }}
              title={embedExpanded ? "Hi\u1EC7n l\u1EA1i thanh Dock" : "M\u1EDF r\u1ED9ng tr\u00E0n khung"}
              onClick={() => setEmbedExpanded((v) => !v)}
            >
              {embedExpanded ? <Minimize2 size={13} /> : <Maximize size={13} />}
            </button>
            <button
              className="icon-btn danger"
              style={{ width: 28, height: 28 }}
              title="\u0110\u00F3ng tr\u00ECnh ph\u00E1t YouTube"
              onClick={closeEmbeddedWebView}
            >
              <X size={13} />
            </button>
          </div>
        </div>

        <div
          ref={embedBoxRef}
          style={{
            flex: 1,
            width: "100%",
            borderRadius: embedExpanded ? 0 : 12,
            overflow: "hidden",
            background: "#000",
            display: "flex",
            alignItems: "center",
            justifyContent: "center",
            color: "rgba(255,255,255,0.65)",
            fontSize: 12.5
          }}
        >
          {"\u0110ang n\u1EA1p YouTube trong c\u1EEDa s\u1ED5 ch\u00EDnh..."}
        </div>
      </div>
    );
  }

  return (
    <div style={{ maxWidth: 1040, margin: "0 auto", display: "flex", flexDirection: "column", gap: 12 }}>
      <div className="media-card" style={{ flexDirection: "column", alignItems: "stretch", gap: 10, cursor: "default" }}>
        <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", flexWrap: "wrap", gap: 8 }}>
          <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
            <Youtube size={19} color="#FF3B30" />
            <span style={{ fontWeight: 700, fontSize: 14.5 }}>{"YouTube Pro (Kh\u00F4ng qu\u1EA3ng c\u00E1o)"}</span>
            {!engine ? (
              <span className="badge">{"\u0110ang ki\u1EC3m tra..."}</span>
            ) : engine.installed ? (
              <span className="badge-success mono">{`yt-dlp ${engine.version || "OK"}`}</span>
            ) : (
              <span className="badge-danger">{"Ch\u01B0a c\u00E0i yt-dlp"}</span>
            )}
            {engine?.loggedIn ? (
              <span className="badge-success">
                <UserCheck size={11} />
                <span>{"\u0110\u00E3 \u0111\u0103ng nh\u1EADp Google"}</span>
              </span>
            ) : (
              <span className="badge">{"Ch\u1EBF \u0111\u1ED9 kh\u00E1ch"}</span>
            )}
          </div>

          <div style={{ display: "flex", alignItems: "center", gap: 6, flexWrap: "wrap" }}>
            <button
              className="pill-btn active"
              style={{ height: 30, fontSize: 11.5 }}
              title="M\u1EDF trang ch\u1EE7 YouTube nh\u00FAng tr\u1EF1c ti\u1EBFp trong c\u1EEDa s\u1ED5 ch\u00EDnh"
              onClick={() => openInEmbeddedWebView("https://www.youtube.com/", "YouTube")}
            >
              <ExternalLink size={12} />
              <span>{"M\u1EDF YouTube"}</span>
            </button>

            <select
              className="glass-select"
              style={{ height: 30, fontSize: 11.5 }}
              value={state.ytPreferredQuality}
              onChange={(e) => onPersistState({ ...state, ytPreferredQuality: Number(e.target.value) })}
              title="\u0110\u1ED9 ph\u00E2n gi\u1EA3i \u01B0u ti\u00EAn (Pro Studio)"
            >
              <option value={2160}>{"\u01AFu ti\u00EAn 4K"}</option>
              <option value={1440}>{"\u01AFu ti\u00EAn 2K"}</option>
              <option value={1080}>{"\u01AFu ti\u00EAn 1080p"}</option>
              <option value={720}>{"\u01AFu ti\u00EAn 720p"}</option>
              <option value={480}>{"\u01AFu ti\u00EAn 480p"}</option>
            </select>

            <button
              className={`pill-btn ${state.ytSponsorBlock ? "active" : ""}`}
              style={{ height: 30, fontSize: 11.5 }}
              title="T\u1EF1 \u0111\u1ED9ng tua qua qu\u1EA3ng c\u00E1o nh\u00E0 t\u00E0i tr\u1EE3 trong video"
              onClick={() => onPersistState({ ...state, ytSponsorBlock: !state.ytSponsorBlock })}
            >
              <FastForward size={12} />
              <span>{state.ytSponsorBlock ? "SponsorBlock: B\u1EACT" : "SponsorBlock: T\u1EAET"}</span>
            </button>

            <button
              className={`pill-btn ${state.ytIncognitoDownload ? "active" : ""}`}
              style={{ height: 30, fontSize: 11.5 }}
              title="Kh\u00F4ng g\u1EEDi cookie Google khi t\u1EA3i video \u0111\u1EC3 b\u1EA3o v\u1EC7 t\u00E0i kho\u1EA3n"
              onClick={() => onPersistState({ ...state, ytIncognitoDownload: !state.ytIncognitoDownload })}
            >
              <EyeOff size={12} />
              <span>{state.ytIncognitoDownload ? "T\u1EA3i \u1EA9n danh: B\u1EACT" : "T\u1EA3i \u1EA9n danh: T\u1EAET"}</span>
            </button>

            {engine?.loggedIn ? (
              <>
                <button
                  className="pill-btn"
                  style={{ height: 30, fontSize: 11.5 }}
                  title="L\u00E0m m\u1EDBi cookie Google t\u1EEB WebView2 kh\u00F4ng c\u1EA7n \u0111\u0103ng nh\u1EADp l\u1EA1i"
                  onClick={async () => {
                    try {
                      flashMsg("\u0110ang l\u00E0m m\u1EDBi phi\u00EAn Google...");
                      const cnt = await invoke<number>("yt_refresh_session");
                      await refreshEngine();
                      flashMsg(`\u0110\u00E3 l\u00E0m m\u1EDBi phi\u00EAn Google (${cnt} cookies)`);
                    } catch (e) {
                      setErrMsg(String(e));
                    }
                  }}
                >
                  <RefreshCw size={12} />
                  <span>{"L\u00E0m m\u1EDBi phi\u00EAn"}</span>
                </button>
                <button
                  className="pill-btn danger"
                  style={{ height: 30, fontSize: 11.5 }}
                  onClick={async () => {
                    await invoke("yt_logout").catch(() => {});
                    setLoginWindowOpened(false);
                    await refreshEngine();
                    flashMsg("\u0110\u00E3 \u0111\u0103ng xu\u1EA5t kh\u1ECFi t\u00E0i kho\u1EA3n Google");
                  }}
                >
                  <LogOut size={12} />
                  <span>{"\u0110\u0103ng xu\u1EA5t"}</span>
                </button>
              </>
            ) : (
              <>
                <button
                  className="pill-btn active"
                  style={{ height: 30, fontSize: 11.5 }}
                  onClick={async () => {
                    try {
                      await invoke("yt_open_login_window");
                      setLoginWindowOpened(true);
                      flashMsg("\u0110\u00E3 m\u1EDF c\u1EEDa s\u1ED5 YouTube. \u0110\u0103ng nh\u1EADp xong b\u1EA5m 'L\u01B0u phi\u00EAn Google'!");
                    } catch (e) {
                      setErrMsg(String(e));
                    }
                  }}
                >
                  <LogIn size={12} />
                  <span>{"\u0110\u0103ng nh\u1EADp Google"}</span>
                </button>
                {loginWindowOpened && (
                  <>
                    <button
                      className="pill-btn active"
                      style={{ height: 30, fontSize: 11.5, background: "#10B981", borderColor: "transparent" }}
                      onClick={async () => {
                        try {
                          const count = await invoke<number>("yt_capture_login_cookies");
                          setLoginWindowOpened(false);
                          await refreshEngine();
                          flashMsg(`\u0110\u00E3 l\u01B0u phi\u00EAn Google (${count} cookies)!`);
                          updateSection("home");
                          loadFeed("home");
                        } catch (e) {
                          setErrMsg(String(e));
                        }
                      }}
                    >
                      <CheckCircle2 size={12} />
                      <span>{"L\u01B0u phi\u00EAn Google"}</span>
                    </button>
                    <button
                      className="icon-btn danger"
                      style={{ width: 28, height: 28 }}
                      title="\u0110\u00F3ng c\u1EEDa s\u1ED5 \u0111\u0103ng nh\u1EADp"
                      onClick={async () => {
                        await invoke("yt_close_login_window").catch(() => {});
                        setLoginWindowOpened(false);
                      }}
                    >
                      <X size={13} />
                    </button>
                  </>
                )}
                <button
                  className="pill-btn"
                  style={{ height: 30, fontSize: 11.5 }}
                  title="Nh\u1EADp t\u1EC7p cookies.txt d\u1EF1 ph\u00F2ng"
                  onClick={async () => {
                    try {
                      const cnt = await invoke<number | null>("yt_import_cookies_file");
                      if (cnt !== null) {
                        await refreshEngine();
                        flashMsg(`\u0110\u00E3 nh\u1EADp ${cnt} d\u00F2ng cookies YouTube`);
                        loadFeed("home");
                      }
                    } catch (e) {
                      setErrMsg(String(e));
                    }
                  }}
                >
                  <Upload size={12} />
                  <span>{"cookies.txt"}</span>
                </button>
              </>
            )}

            <button
              className="pill-btn"
              style={{ height: 30, fontSize: 11.5 }}
              disabled={!engine || engine.updating}
              onClick={async () => {
                try {
                  await invoke("yt_install_or_update_engine", { mirrorIndex: mirrorIdx });
                  refreshEngine();
                } catch (e) {
                  setErrMsg(String(e));
                }
              }}
            >
              <RefreshCw size={12} />
              <span>{engine?.updating ? `T\u1EA3i ${engine.percent}%` : engine?.installed ? "C\u1EADp nh\u1EADt yt-dlp" : "T\u1EA3i yt-dlp.exe"}</span>
            </button>
          </div>
        </div>

        <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", flexWrap: "wrap", gap: 8, paddingTop: 6, borderTop: "1px solid var(--card-border)" }}>
          <div style={{ display: "flex", alignItems: "center", gap: 6, flexWrap: "wrap" }}>
            <span style={{ fontSize: 12, color: "var(--text-secondary)", fontWeight: 600 }}>{"Ch\u1EBF \u0111\u1ED9 ph\u00E1t m\u1EB7c \u0111\u1ECBnh:"}</span>
            <button
              className={`pill-btn ${playMode === "webview" ? "active" : ""}`}
              style={{ height: 28, fontSize: 11.5 }}
              onClick={() => updatePlayMode("webview")}
            >
              <Play size={12} />
              <span>{"Nh\u00FAng trong app (T\u1EE9c th\u00EC \u2022 4K HDR)"}</span>
            </button>
            <button
              className={`pill-btn ${playMode === "mpv" ? "active" : ""}`}
              style={{ height: 28, fontSize: 11.5 }}
              onClick={() => updatePlayMode("mpv")}
            >
              <Sparkles size={12} />
              <span>{"Pro Studio (libmpv \u2022 M\u00E0u & EQ)"}</span>
            </button>
          </div>
          <span style={{ fontSize: 11.5, color: "var(--text-secondary)" }}>
            {"M\u1EB9o: B\u1EA5m icon \u2728 tr\u00EAn th\u1EBB video \u0111\u1EC3 m\u1EDF nhanh b\u1EB1ng Pro Studio (libmpv)"}
          </span>
        </div>

        {engine && (!engine.installed || engine.updating) && (
          <div style={{ display: "flex", flexDirection: "column", gap: 6, paddingTop: 6, borderTop: "1px solid var(--card-border)" }}>
            <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", flexWrap: "wrap", gap: 8, fontSize: 12 }}>
              <span style={{ color: "var(--text-secondary)" }}>
                {engine.updating
                  ? engine.message
                  : "Ch\u1EBF \u0111\u1ED9 Nh\u00FAng trong app ch\u1EA1y ngay kh\u00F4ng c\u1EA7n t\u1EA3i g\u00EC. T\u1EA3i yt-dlp + Deno n\u1EBFu mu\u1ED1n d\u00F9ng Pro Studio (libmpv) ho\u1EB7c T\u1EA3i video v\u1EC1 m\u00E1y."}
              </span>
              <div style={{ display: "flex", gap: 5 }}>
                {["GitHub", "CDN 1", "CDN 2"].map((lbl, idx) => (
                  <button
                    key={lbl}
                    className={`pill-btn ${mirrorIdx === idx ? "active" : ""}`}
                    style={{ height: 26, fontSize: 11, padding: "0 9px" }}
                    onClick={() => setMirrorIdx(idx)}
                  >
                    {lbl}
                  </button>
                ))}
              </div>
            </div>
            {engine.updating && (
              <div style={{ width: "100%", height: 5, background: "rgba(148,163,184,0.22)", borderRadius: 99, overflow: "hidden" }}>
                <div style={{ width: `${Math.max(5, engine.percent)}%`, height: "100%", background: "var(--accent)", transition: "width 0.2s ease" }} />
              </div>
            )}
          </div>
        )}

        <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
          <div style={{ position: "relative", flex: 1, minWidth: 240 }}>
            <Search size={14} style={{ position: "absolute", left: 11, top: "50%", transform: "translateY(-50%)", color: "var(--text-secondary)" }} />
            <input
              className="glass-input"
              style={{ height: 36, paddingLeft: 32 }}
              value={queryInput}
              onChange={(e) => {
                cachedQuery = e.target.value;
                setQueryInput(e.target.value);
              }}
              placeholder={"T\u00ECm video YouTube ho\u1EB7c d\u00E1n link Video / Shorts / Playlist / Live..."}
              onKeyDown={(e) => {
                if (e.key === "Enter") handleSearchOrOpenUrl();
              }}
            />
          </div>
          <button
            className="pill-btn active"
            style={{ height: 36 }}
            disabled={loadingList || resolvingId === "direct"}
            onClick={handleSearchOrOpenUrl}
          >
            <Search size={14} />
            <span>{resolvingId === "direct" ? "\u0110ang m\u1EDF..." : "T\u00ECm / Ph\u00E1t"}</span>
          </button>
        </div>
      </div>

      <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", flexWrap: "wrap", gap: 8 }}>
        <div className="segmented-bar">
          <button
            className={`segmented-item ${section === "home" ? "active" : ""}`}
            onClick={() => {
              updateSection("home");
              loadFeed("home");
            }}
          >
            <Flame size={13} />
            <span>{engine?.loggedIn ? "\u0110\u1EC1 xu\u1EA5t" : "Kh\u00E1m ph\u00E1"}</span>
          </button>
          <button
            className={`segmented-item ${section === "subs" ? "active" : ""}`}
            onClick={() => {
              updateSection("subs");
              loadFeed("subs");
            }}
          >
            <UserCheck size={13} />
            <span>{"K\u00EAnh \u0111\u0103ng k\u00FD"}</span>
          </button>
          <button
            className={`segmented-item ${section === "watchlater" ? "active" : ""}`}
            onClick={() => {
              updateSection("watchlater");
              loadFeed("watchlater");
            }}
          >
            <Clock size={13} />
            <span>{"Xem sau"}</span>
          </button>
          <button
            className={`segmented-item ${section === "history" ? "active" : ""}`}
            onClick={() => {
              updateSection("history");
              if (engine?.loggedIn) loadFeed("history");
            }}
          >
            <History size={13} />
            <span>{"L\u1ECBch s\u1EED"}</span>
          </button>
          <button
            className={`segmented-item ${section === "downloads" ? "active" : ""}`}
            onClick={() => {
              updateSection("downloads");
              onRefreshYtDownloads();
            }}
          >
            <Download size={13} />
            <span>{`T\u1EA3i YT${activeDlCount > 0 ? ` (${activeDlCount})` : ""}`}</span>
          </button>
        </div>

        {statusMsg && <span className="badge-success">{statusMsg}</span>}
        {errMsg && <span className="badge-danger" style={{ maxWidth: 500, whiteSpace: "normal" }}>{errMsg}</span>}
      </div>

      {section === "downloads" ? (
        <div style={{ display: "flex", flexDirection: "column", gap: 9 }}>
          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
            <span style={{ fontSize: 12, color: "var(--text-secondary)" }}>
              {`L\u01B0u t\u1EA1i Videos\\VideoPlayerPro \u2022 ${engine?.hasFfmpeg ? "C\u00F3 FFmpeg (H\u1ED7 tr\u1EE3 gh\u00E9p 1080p/4K)" : "Ch\u1EBF \u0111\u1ED9 g\u1ECDn (MP4 tr\u1EF1c ti\u1EBFp & \u00E2m thanh M4A)"}`}
            </span>
            <div style={{ display: "flex", gap: 6 }}>
              <button className="icon-btn" onClick={onRefreshYtDownloads} title="L\u00E0m m\u1EDBi">
                <RefreshCw size={14} />
              </button>
              <button
                className="pill-btn"
                style={{ height: 30 }}
                onClick={async () => {
                  await invoke("yt_clear_downloads").catch(() => {});
                  onRefreshYtDownloads();
                }}
              >
                {"D\u1ECDn t\u00E1c v\u1EE5 xong"}
              </button>
            </div>
          </div>

          {ytDownloads.length === 0 ? (
            <div className="media-card" style={{ justifyContent: "center", padding: 30, color: "var(--text-secondary)", cursor: "default" }}>
              {"Ch\u01B0a c\u00F3 t\u00E1c v\u1EE5 t\u1EA3i YouTube n\u00E0o."}
            </div>
          ) : (
            ytDownloads.map((t) => (
              <div key={t.id} className="media-card" style={{ flexDirection: "column", alignItems: "stretch", gap: 8, cursor: "default" }}>
                <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 10 }}>
                  <div style={{ flex: 1, minWidth: 0 }}>
                    <div style={{ fontWeight: 600, fontSize: 13.5, whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}>
                      {t.title}
                    </div>
                    <div className={isPro ? "mono" : ""} style={{ fontSize: 11.5, color: "var(--text-secondary)", marginTop: 2 }}>
                      {`${t.message}${t.speedText ? ` \u2022 ${t.speedText}` : ""}`}
                    </div>
                  </div>
                  <div style={{ display: "flex", gap: 6, alignItems: "center" }}>
                    {t.status === "downloading" && (
                      <button className="pill-btn danger" style={{ height: 29 }} onClick={() => invoke("yt_cancel_download", { taskId: t.id })}>
                        <X size={13} />
                        <span>{"H\u1EE7y"}</span>
                      </button>
                    )}
                    {t.status === "completed" && t.outputPath && (
                      <>
                        <span className="badge-success">{"Xong"}</span>
                        <button className="pill-btn active" style={{ height: 29 }} onClick={() => onPlayLocalPath(t.outputPath, t.title)}>
                          <Play size={13} />
                          <span>{"Ph\u00E1t"}</span>
                        </button>
                        <button className="icon-btn" style={{ width: 29, height: 29 }} onClick={() => invoke("fs_reveal_in_explorer", { path: t.outputPath }).catch(() => {})}>
                          <ExternalLink size={13} />
                        </button>
                      </>
                    )}
                    {t.status === "failed" && <span className="badge-danger">{"L\u1ED7i"}</span>}
                  </div>
                </div>
                <div style={{ width: "100%", height: 5, background: "rgba(148,163,184,0.22)", borderRadius: 99, overflow: "hidden" }}>
                  <div style={{ width: `${Math.min(100, Math.max(t.status === "downloading" ? 4 : 0, t.percent))}%`, height: "100%", background: t.status === "completed" ? "#10B981" : t.status === "failed" ? "#EF4444" : "var(--accent)", transition: "width 0.2s ease" }} />
                </div>
              </div>
            ))
          )}
        </div>
      ) : (
        <div>
          {section === "history" && !engine?.loggedIn && state.ytHistory.length > 0 && (
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 8 }}>
              <span style={{ fontSize: 12, color: "var(--text-secondary)" }}>{"L\u1ECBch s\u1EED YouTube c\u1EE5c b\u1ED9 tr\u00EAn m\u00E1y"}</span>
              <button
                className="pill-btn danger"
                style={{ height: 27, fontSize: 11.5 }}
                onClick={() => {
                  if (!window.confirm("X\u00F3a l\u1ECBch s\u1EED xem YouTube c\u1EE5c b\u1ED9?")) return;
                  onPersistState({ ...state, ytHistory: [] });
                }}
              >
                <Trash2 size={12} />
                <span>{"X\u00F3a l\u1ECBch s\u1EED"}</span>
              </button>
            </div>
          )}

          {loadingList ? (
            <div className="media-card" style={{ justifyContent: "center", padding: 36, color: "var(--text-secondary)", cursor: "default" }}>
              {"\u0110ang t\u1EA3i danh s\u00E1ch video t\u1EEB YouTube..."}
            </div>
          ) : displayList.length === 0 ? (
            <div className="media-card" style={{ justifyContent: "center", padding: 36, color: "var(--text-secondary)", cursor: "default" }}>
              {"Kh\u00F4ng c\u00F3 video n\u00E0o \u1EDF m\u1EE5c n\u00E0y. H\u00E3y t\u00ECm ki\u1EBFm ho\u1EB7c b\u1EA5m 'M\u1EDF YouTube' \u1EDF tr\u00EAn."}
            </div>
          ) : (
            <div className="video-grid">
              {displayList.map((v) => {
                const isResolving = resolvingId === v.id;
                const saved = state.positions[v.url];
                const pct = saved && saved.durationSec > 10 ? Math.round((saved.positionSec / saved.durationSec) * 100) : 0;
                return (
                  <div
                    key={`${v.id}_${v.url}`}
                    className="folder-tile"
                    style={{ opacity: isResolving ? 0.72 : 1 }}
                    onClick={() => handleCardPlay(v)}
                  >
                    <div className="thumb-box" style={{ width: "100%", aspectRatio: "16 / 9", borderRadius: 0 }}>
                      <img
                        src={v.thumbnail}
                        alt=""
                        className="thumb-img"
                        loading="lazy"
                        decoding="async"
                        draggable={false}
                      />
                      {v.durationText && <span className="thumb-badge">{v.durationText}</span>}
                      {isResolving && (
                        <div
                          style={{
                            position: "absolute",
                            inset: 0,
                            background: "rgba(0,0,0,0.58)",
                            display: "flex",
                            alignItems: "center",
                            justifyContent: "center",
                            color: "#fff",
                            fontSize: 12,
                            fontWeight: 700
                          }}
                        >
                          {"\u0110ang m\u1EDF Pro Studio..."}
                        </div>
                      )}
                      {pct > 0 && (
                        <div className="thumb-progress-track">
                          <div className="thumb-progress-fill" style={{ width: `${pct}%` }} />
                        </div>
                      )}
                    </div>

                    <div style={{ padding: "9px 11px", display: "flex", flexDirection: "column", gap: 4 }}>
                      <div
                        style={{
                          fontWeight: 600,
                          fontSize: 13,
                          lineHeight: 1.35,
                          display: "-webkit-box",
                          WebkitLineClamp: 2,
                          WebkitBoxOrient: "vertical",
                          overflow: "hidden"
                        }}
                      >
                        {v.title}
                      </div>
                      <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 6, marginTop: 2 }}>
                        <div className={isPro ? "mono" : ""} style={{ fontSize: 11.5, color: "var(--text-secondary)", whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}>
                          {[v.channel, formatViews(v.viewCount)].filter(Boolean).join(" \u2022 ") || "YouTube"}
                        </div>
                        <div style={{ display: "flex", gap: 4 }} onClick={(e) => e.stopPropagation()}>
                          <button
                            className="icon-btn"
                            style={{ width: 26, height: 26 }}
                            title="M\u1EDF b\u1EB1ng Pro Studio (libmpv \u2022 Ch\u1EC9nh m\u00E0u/EQ/Ban \u0111\u00EAm)"
                            onClick={() => openInProStudioMpv(v.url, v.id)}
                          >
                            <Sparkles size={13} color="var(--accent)" />
                          </button>
                          <button
                            className="icon-btn"
                            style={{ width: 26, height: 26 }}
                            title="T\u1EA3i Video MP4"
                            onClick={async () => {
                              try {
                                await onStartYtDownload(v.url, v.title, "video_1080");
                                updateSection("downloads");
                                flashMsg("\u0110\u00E3 th\u00EAm v\u00E0o h\u00E0ng \u0111\u1EE3i t\u1EA3i YouTube");
                              } catch (e) {
                                setErrMsg(String(e));
                              }
                            }}
                          >
                            <Download size={13} />
                          </button>
                        </div>
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      )}
    </div>
  );
};