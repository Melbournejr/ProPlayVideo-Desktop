import React, { useCallback, useEffect, useMemo, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import {
  ArrowLeft,
  Clock,
  Film,
  Folder,
  FolderPlus,
  Globe,
  History,
  LayoutGrid,
  List,
  Maximize2,
  Minus,
  Palette,
  Play,
  RefreshCw,
  Search,
  Settings,
  Sun,
  Trash2,
  X
} from "lucide-react";
import {
  AppPersistedState,
  DesktopVideoItem,
  LibraryScanResult,
  ThemeEngineId
} from "./types";
import {
  GLASS_ACCENTS,
  resolveThemeCssVars,
  SUB_VARIANTS,
  THEME_ENGINES
} from "./themes/themeConfig";
import { PlayerView } from "./components/PlayerView";
import { formatSec } from "./components/SeekBar";

type MainTab = "library" | "stream" | "settings";
type LibraryFilter = "folders" | "watch_later" | "history";

function formatBytes(bytes: number): string {
  const mb = bytes / (1024 * 1024);
  return mb >= 1024 ? `${(mb / 1024).toFixed(2)} GB` : `${mb.toFixed(1)} MB`;
}

export const App: React.FC = () => {
  const [appVersion, setAppVersion] = useState("1.0.0");
  const [state, setState] = useState<AppPersistedState>({
    themeEngine: "liquid_glass",
    subVariant: "cinema_netflix",
    glassAccent: "apple_ice",
    lightMode: false,
    customFolders: [],
    positions: {},
    watchLater: [],
    history: []
  });
  const [library, setLibrary] = useState<LibraryScanResult>({ videos: [], folders: [], scanRoots: [] });
  const [activeTab, setActiveTab] = useState<MainTab>("library");
  const [libFilter, setLibFilter] = useState<LibraryFilter>("folders");
  const [selectedFolderPath, setSelectedFolderPath] = useState<string | null>(null);
  const [searchOpen, setSearchOpen] = useState(false);
  const [searchQuery, setSearchQuery] = useState("");
  const [isGrid, setIsGrid] = useState(false);

  // Stream quick URL state (Phase 2 expands into full Downloader + IPTV + Cloud Hub)
  const [streamUrlInput, setStreamUrlInput] = useState("");
  const [streamTitleInput, setStreamTitleInput] = useState("");

  // Active Player session
  const [playerSession, setPlayerSession] = useState<{
    title: string;
    target: string;
    playlist: DesktopVideoItem[];
    index: number;
    startSec: number;
  } | null>(null);

  const persistState = useCallback((next: AppPersistedState) => {
    setState(next);
    invoke("save_state", { state: next }).catch(() => {});
  }, []);

  const refreshLibrary = useCallback(async (folders: string[]) => {
    try {
      const res = await invoke<LibraryScanResult>("scan_library", { customFolders: folders });
      setLibrary(res);
    } catch {
      // ignore
    }
  }, []);

  useEffect(() => {
    invoke<string>("get_app_version").then(setAppVersion).catch(() => {});
    invoke<AppPersistedState>("load_state")
      .then((loaded) => {
        setState(loaded);
        refreshLibrary(loaded.customFolders);
      })
      .catch(() => refreshLibrary([]));
  }, [refreshLibrary]);

  const cssVars = useMemo(
    () => resolveThemeCssVars(state.themeEngine, state.subVariant, state.glassAccent, state.lightMode),
    [state.themeEngine, state.subVariant, state.glassAccent, state.lightMode]
  );

  const openVideo = (vid: DesktopVideoItem, playlist: DesktopVideoItem[]) => {
    const idx = playlist.findIndex((v) => v.id === vid.id);
    const saved = state.positions[vid.path]?.positionSec ?? 0;
    const nextHistory = [vid.path, ...state.history.filter((p) => p !== vid.path)].slice(0, 100);
    persistState({ ...state, history: nextHistory });
    setPlayerSession({
      title: vid.displayName,
      target: vid.path,
      playlist,
      index: idx >= 0 ? idx : 0,
      startSec: saved
    });
  };

  const handleProgressSave = useCallback(
    (targetPath: string, posSec: number, durSec: number) => {
      setState((prev) => {
        const finalPos = durSec > 10 && posSec >= durSec - 4 ? 0 : posSec;
        const next: AppPersistedState = {
          ...prev,
          positions: {
            ...prev.positions,
            [targetPath]: {
              positionSec: finalPos,
              durationSec: durSec,
              updatedAtMs: Date.now()
            }
          }
        };
        invoke("save_state", { state: next }).catch(() => {});
        return next;
      });
    },
    []
  );

  const toggleWatchLater = (path: string) => {
    const exists = state.watchLater.includes(path);
    const nextList = exists ? state.watchLater.filter((p) => p !== path) : [path, ...state.watchLater];
    persistState({ ...state, watchLater: nextList });
  };

  const continueWatching = useMemo(() => {
    const map = new Map(library.videos.map((v) => [v.path, v]));
    return Object.entries(state.positions)
      .filter(([, p]) => p.durationSec > 10 && p.positionSec > 2 && p.positionSec < p.durationSec - 4)
      .sort((a, b) => b[1].updatedAtMs - a[1].updatedAtMs)
      .map(([path, p]) => {
        const v = map.get(path);
        return v ? { video: v, progress: p } : null;
      })
      .filter((x): x is { video: DesktopVideoItem; progress: { positionSec: number; durationSec: number; updatedAtMs: number } } => x !== null)
      .slice(0, 10);
  }, [library.videos, state.positions]);

  const displayedVideos = useMemo(() => {
    const map = new Map(library.videos.map((v) => [v.path, v]));
    let base: DesktopVideoItem[] = library.videos;
    if (selectedFolderPath) {
      base = library.videos.filter((v) => v.folderPath === selectedFolderPath);
    } else if (libFilter === "watch_later") {
      base = state.watchLater.map((p) => map.get(p)).filter((x): x is DesktopVideoItem => !!x);
    } else if (libFilter === "history") {
      base = state.history.map((p) => map.get(p)).filter((x): x is DesktopVideoItem => !!x);
    }
    if (searchQuery.trim()) {
      const q = searchQuery.toLowerCase();
      base = base.filter((v) => v.displayName.toLowerCase().includes(q) || v.folder.toLowerCase().includes(q));
    }
    return base;
  }, [library.videos, selectedFolderPath, libFilter, state.watchLater, state.history, searchQuery]);

  const isCinema = state.themeEngine === "cinema_showcase";
  const isPro = state.themeEngine === "pro_monitor";

  if (playerSession) {
    return (
      <div className={`app-shell theme-${state.themeEngine} player-transparent`} style={cssVars as React.CSSProperties}>
        <PlayerView
          title={playerSession.title}
          target={playerSession.target}
          playlist={playerSession.playlist}
          currentIndex={playerSession.index}
          startSec={playerSession.startSec}
          themeEngine={state.themeEngine}
          onProgressSave={handleProgressSave}
          onSwitchIndex={(nextIdx) => {
            const nextVid = playerSession.playlist[nextIdx];
            if (nextVid) openVideo(nextVid, playerSession.playlist);
          }}
          onBack={() => setPlayerSession(null)}
        />
      </div>
    );
  }

  const headerTitle =
    activeTab === "stream"
      ? "Stream M\u1EA1ng"
      : activeTab === "settings"
      ? "C\u00E0i \u0111\u1EB7t"
      : selectedFolderPath
      ? library.folders.find((f) => f.path === selectedFolderPath)?.name ?? "Th\u01B0 m\u1EE5c"
      : "Video Player Pro";

  return (
    <div className={`app-shell theme-${state.themeEngine}`} style={cssVars as React.CSSProperties}>
      {/* Custom 1-Line TitleBar */}
      <div className="titlebar optical-glass" data-tauri-drag-region>
        {activeTab === "library" && selectedFolderPath && (
          <button className="icon-btn" onClick={() => setSelectedFolderPath(null)} title="Quay l\u1EA1i">
            <ArrowLeft size={16} />
          </button>
        )}

        {searchOpen && activeTab === "library" ? (
          <div style={{ flex: 1, display: "flex", alignItems: "center", gap: 8 }}>
            <input
              autoFocus
              className="glass-input"
              style={{ height: 34 }}
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder={"T\u00ECm video ho\u1EB7c th\u01B0 m\u1EE5c..."}
            />
            <button
              className="icon-btn"
              onClick={() => {
                setSearchQuery("");
                setSearchOpen(false);
              }}
            >
              <X size={15} />
            </button>
          </div>
        ) : (
          <div className={`titlebar-title ${isPro ? "mono" : ""}`} data-tauri-drag-region>
            {headerTitle}
          </div>
        )}

        <div style={{ display: "flex", alignItems: "center", gap: 6 }}>
          {activeTab === "library" && !searchOpen && (
            <>
              <button
                className="pill-btn"
                onClick={async () => {
                  const file = await invoke<string | null>("pick_video_file");
                  if (file) {
                    const name = file.split("\\").pop() ?? "Video";
                    setPlayerSession({
                      title: name,
                      target: file,
                      playlist: [],
                      index: -1,
                      startSec: state.positions[file]?.positionSec ?? 0
                    });
                  }
                }}
              >
                <Play size={14} />
                <span>{"M\u1EDF file"}</span>
              </button>
              <button className="icon-btn" onClick={() => setSearchOpen(true)} title="T\u00ECm ki\u1EBFm">
                <Search size={15} />
              </button>
              <button className="icon-btn" onClick={() => refreshLibrary(state.customFolders)} title="Qu\u00E9t l\u1EA1i">
                <RefreshCw size={15} />
              </button>
            </>
          )}
          <button className="icon-btn" onClick={() => invoke("win_minimize")}><Minus size={15} /></button>
          <button className="icon-btn" onClick={() => invoke("win_toggle_maximize")}><Maximize2 size={14} /></button>
          <button className="icon-btn danger" onClick={() => invoke("win_close")}><X size={15} /></button>
        </div>
      </div>

      {/* Main Content */}
      <div className="main-scroll">
        {activeTab === "library" && (
          <div>
            {/* Filter bar when at root */}
            {!selectedFolderPath && !searchQuery && (
              <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", marginBottom: 14, flexWrap: "wrap", gap: 10 }}>
                <div className="segmented-bar">
                  <button className={`segmented-item ${libFilter === "folders" ? "active" : ""}`} onClick={() => setLibFilter("folders")}>
                    <Folder size={14} />
                    <span>{"Th\u01B0 m\u1EE5c"}</span>
                  </button>
                  <button className={`segmented-item ${libFilter === "watch_later" ? "active" : ""}`} onClick={() => setLibFilter("watch_later")}>
                    <Clock size={14} />
                    <span>{`Xem sau (${state.watchLater.length})`}</span>
                  </button>
                  <button className={`segmented-item ${libFilter === "history" ? "active" : ""}`} onClick={() => setLibFilter("history")}>
                    <History size={14} />
                    <span>{`L\u1ECBch s\u1EED (${state.history.length})`}</span>
                  </button>
                </div>

                <button
                  className="pill-btn"
                  onClick={async () => {
                    const folder = await invoke<string | null>("pick_folder");
                    if (folder && !state.customFolders.includes(folder)) {
                      const nextFolders = [...state.customFolders, folder];
                      persistState({ ...state, customFolders: nextFolders });
                      refreshLibrary(nextFolders);
                    }
                  }}
                >
                  <FolderPlus size={14} />
                  <span>{"Th\u00EAm th\u01B0 m\u1EE5c"}</span>
                </button>
              </div>
            )}

            {/* Cinema Hero Banner or Continue Watching Strip */}
            {!selectedFolderPath && !searchQuery && libFilter === "folders" && continueWatching.length > 0 && (
              isCinema ? (
                <div
                  className="cinema-hero"
                  onClick={() => openVideo(continueWatching[0].video, library.videos.filter(v => v.folderPath === continueWatching[0].video.folderPath))}
                >
                  <span style={{ fontSize: 11.5, fontWeight: 800, color: "var(--accent)", letterSpacing: 0.6 }}>
                    {`TI\u1EBEP T\u1EE4C XEM \u2022 ${Math.round((continueWatching[0].progress.positionSec / continueWatching[0].progress.durationSec) * 100)}%`}
                  </span>
                  <div style={{ fontSize: 22, fontWeight: 800, color: "#fff" }}>{continueWatching[0].video.displayName}</div>
                  <div style={{ display: "flex", alignItems: "center", gap: 12 }}>
                    <span className="pill-btn active"><Play size={14} />{"Ph\u00E1t ti\u1EBFp"}</span>
                    <span style={{ fontSize: 12.5, color: "rgba(255,255,255,0.72)" }}>
                      {`${formatSec(continueWatching[0].progress.positionSec)} / ${formatSec(continueWatching[0].progress.durationSec)} \u2022 ${continueWatching[0].video.folder}`}
                    </span>
                  </div>
                </div>
              ) : (
                <div style={{ marginBottom: 16 }}>
                  <div style={{ fontSize: 13.5, fontWeight: 700, marginBottom: 8 }}>{"Ti\u1EBFp t\u1EE5c xem"}</div>
                  <div style={{ display: "flex", gap: 10, overflowX: "auto", paddingBottom: 4 }}>
                    {continueWatching.map(({ video, progress }) => {
                      const pct = Math.round((progress.positionSec / progress.durationSec) * 100);
                      return (
                        <div
                          key={video.id}
                          className="media-card"
                          style={{ minWidth: 230, flexDirection: "column", alignItems: "flex-start", gap: 6 }}
                          onClick={() => openVideo(video, library.videos.filter(v => v.folderPath === video.folderPath))}
                        >
                          <div style={{ fontWeight: 600, fontSize: 13, width: "100%", whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}>
                            {video.displayName}
                          </div>
                          <div className={isPro ? "mono" : ""} style={{ fontSize: 11.5, color: "var(--accent)" }}>
                            {`${pct}% \u2022 ${formatSec(progress.positionSec)}`}
                          </div>
                          <div style={{ width: "100%", height: 3, background: "rgba(148,163,184,0.22)", borderRadius: 99 }}>
                            <div style={{ width: `${pct}%`, height: "100%", background: "var(--accent)", borderRadius: 99 }} />
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </div>
              )
            )}

            {/* Folder List */}
            {!selectedFolderPath && !searchQuery && libFilter === "folders" ? (
              <div>
                <div className={isPro ? "mono" : ""} style={{ fontSize: 13.5, fontWeight: 700, marginBottom: 10, color: isPro ? "var(--accent)" : "var(--text-primary)" }}>
                  {isPro ? `DIRECTORIES [${library.folders.length}]` : `Th\u01B0 m\u1EE5c (${library.folders.length})`}
                </div>
                {library.folders.length === 0 ? (
                  <div className="media-card" style={{ justifyContent: "center", padding: 36, color: "var(--text-secondary)" }}>
                    {"Ch\u01B0a c\u00F3 video trong Videos / Downloads. B\u1EA5m 'Th\u00EAm th\u01B0 m\u1EE5c' ho\u1EB7c 'M\u1EDF file' \u0111\u1EC3 ph\u00E1t ngay."}
                  </div>
                ) : (
                  <div style={{ display: "flex", flexDirection: "column", gap: state.themeEngine === "pure_amoled" ? 0 : 9 }}>
                    {library.folders.map((f) => (
                      <div key={f.path} className="media-card" onClick={() => setSelectedFolderPath(f.path)}>
                        <div className="icon-btn active" style={{ width: 40, height: 40 }}>
                          <Folder size={18} />
                        </div>
                        <div style={{ flex: 1, minWidth: 0 }}>
                          <div style={{ fontWeight: 600, fontSize: 14, whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}>{f.name}</div>
                          <div className={isPro ? "mono" : ""} style={{ fontSize: 12, color: "var(--text-secondary)", marginTop: 2 }}>
                            {`${f.count} video \u2022 ${formatBytes(f.totalSize)}`}
                          </div>
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            ) : (
              /* Video Collection */
              <div>
                <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 10 }}>
                  <span className={isPro ? "mono" : ""} style={{ fontSize: 12.5, color: "var(--text-secondary)" }}>
                    {`${displayedVideos.length} video`}
                  </span>
                  {!isCinema && (
                    <button className="icon-btn" onClick={() => setIsGrid(!isGrid)} title="\u0110\u1ED5i ki\u1EC3u xem">
                      {isGrid ? <List size={15} /> : <LayoutGrid size={15} />}
                    </button>
                  )}
                </div>

                {isCinema ? (
                  <div className="cinema-grid">
                    {displayedVideos.map((v) => {
                      const saved = state.positions[v.path];
                      const pct = saved && saved.durationSec > 10 ? Math.round((saved.positionSec / saved.durationSec) * 100) : 0;
                      return (
                        <div key={v.id} className="cinema-poster-card" onClick={() => openVideo(v, displayedVideos)}>
                          <span className="badge" style={{ position: "absolute", top: 12, left: 12 }}>{v.extension}</span>
                          <div style={{ fontWeight: 700, fontSize: 14, color: "#fff", marginBottom: 4, whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}>
                            {v.displayName}
                          </div>
                          <div style={{ fontSize: 11.5, color: "rgba(255,255,255,0.72)" }}>
                            {`${formatBytes(v.size)}${pct > 0 ? ` \u2022 ${pct}%` : ""}`}
                          </div>
                        </div>
                      );
                    })}
                  </div>
                ) : (
                  <div
                    style={
                      isGrid
                        ? { display: "grid", gridTemplateColumns: "repeat(auto-fill, minmax(220px, 1fr))", gap: 10 }
                        : { display: "flex", flexDirection: "column", gap: state.themeEngine === "pure_amoled" ? 0 : isPro ? 6 : 9 }
                    }
                  >
                    {displayedVideos.map((v) => {
                      const saved = state.positions[v.path];
                      const pct = saved && saved.durationSec > 10 ? Math.round((saved.positionSec / saved.durationSec) * 100) : 0;
                      const inLater = state.watchLater.includes(v.path);
                      return (
                        <div key={v.id} className="media-card" onClick={() => openVideo(v, displayedVideos)}>
                          <div className="icon-btn active" style={{ width: 38, height: 38, flexShrink: 0 }}>
                            <Film size={17} />
                          </div>
                          <div style={{ flex: 1, minWidth: 0 }}>
                            <div style={{ fontWeight: 600, fontSize: 13.5, whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}>
                              {v.displayName}
                            </div>
                            <div className={isPro ? "mono" : ""} style={{ display: "flex", alignItems: "center", gap: 8, marginTop: 3, fontSize: 11.5, color: "var(--text-secondary)" }}>
                              {isPro && <span className="badge">{v.extension}</span>}
                              <span>{formatBytes(v.size)}</span>
                              {pct > 0 && <span style={{ color: "var(--accent)", fontWeight: 600 }}>{`${pct}%`}</span>}
                            </div>
                          </div>
                          <button
                            className={`icon-btn ${inLater ? "active" : ""}`}
                            title="Xem sau"
                            onClick={(e) => {
                              e.stopPropagation();
                              toggleWatchLater(v.path);
                            }}
                          >
                            <Clock size={15} />
                          </button>
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            )}
          </div>
        )}

        {/* TAB 2: STREAM MẠNG (Đợt 1 phát URL trực tiếp, Đợt 2 mở rộng Downloader/IPTV/Cloud) */}
        {activeTab === "stream" && (
          <div style={{ maxWidth: 680, margin: "0 auto", display: "flex", flexDirection: "column", gap: 12 }}>
            <div className="media-card" style={{ flexDirection: "column", alignItems: "stretch", gap: 12, cursor: "default" }}>
              <div style={{ fontWeight: 700, fontSize: 15 }}>{"Ph\u00E1t lu\u1ED3ng Stream M\u1EA1ng (MP4, MKV, HLS .m3u8)"}</div>
              <input
                className="glass-input"
                value={streamUrlInput}
                onChange={(e) => setStreamUrlInput(e.target.value)}
                placeholder={"D\u00E1n URL video (https://...)"}
              />
              <input
                className="glass-input"
                value={streamTitleInput}
                onChange={(e) => setStreamTitleInput(e.target.value)}
                placeholder={"T\u00EAn g\u1EE3i nh\u1EDB (t\u00F9y ch\u1ECDn)"}
              />
              <button
                className="pill-btn active"
                style={{ justifyContent: "center", height: 40 }}
                onClick={() => {
                  const u = streamUrlInput.trim();
                  if (!u) return;
                  setPlayerSession({
                    title: streamTitleInput.trim() || u,
                    target: u,
                    playlist: [],
                    index: -1,
                    startSec: state.positions[u]?.positionSec ?? 0
                  });
                }}
              >
                <Play size={15} />
                <span>{"B\u1EAFt \u0111\u1EA7u ph\u00E1t Stream"}</span>
              </button>
            </div>
          </div>
        )}

        {/* TAB 3: CÀI ĐẶT (4 BỘ THEME + LIGHT MODE + THƯ MỤC) */}
        {activeTab === "settings" && (
          <div style={{ maxWidth: 780, margin: "0 auto", display: "flex", flexDirection: "column", gap: 16 }}>
            <div className="media-card" style={{ flexDirection: "column", alignItems: "stretch", gap: 14, cursor: "default" }}>
              <div style={{ display: "flex", alignItems: "center", gap: 8, fontWeight: 700 }}>
                <Palette size={18} color="var(--accent)" />
                <span>{"Giao di\u1EC7n & Phong c\u00E1ch (4 B\u1ED9 Theme)"}</span>
              </div>

              <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(165px, 1fr))", gap: 10 }}>
                {THEME_ENGINES.map((eng) => {
                  const selected = state.themeEngine === eng.id;
                  return (
                    <div
                      key={eng.id}
                      onClick={() => {
                        const firstSub = SUB_VARIANTS.find((v) => v.engineId === eng.id)?.id ?? state.subVariant;
                        persistState({ ...state, themeEngine: eng.id as ThemeEngineId, subVariant: firstSub });
                      }}
                      style={{
                        padding: 12,
                        borderRadius: eng.id === "pro_monitor" ? 6 : 14,
                        border: selected ? "1.5px solid var(--accent)" : "1px solid var(--card-border)",
                        background: selected ? "color-mix(in srgb, var(--accent) 18%, transparent)" : "rgba(148,163,184,0.06)",
                        cursor: "pointer"
                      }}
                    >
                      <div style={{ fontWeight: 700, fontSize: 13.5, color: selected ? "var(--accent)" : "var(--text-primary)" }}>
                        {eng.title}
                      </div>
                      <div style={{ fontSize: 11.5, color: "var(--text-secondary)", marginTop: 4 }}>{eng.subtitle}</div>
                    </div>
                  );
                })}
              </div>

              {state.themeEngine === "liquid_glass" ? (
                <div style={{ display: "flex", flexDirection: "column", gap: 12 }}>
                  <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between" }}>
                    <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
                      <Sun size={16} color="var(--accent)" />
                      <span style={{ fontSize: 13, fontWeight: 600 }}>{"Ch\u1EBF \u0111\u1ED9 S\u00E1ng (Daylight Glass)"}</span>
                    </div>
                    <button
                      className={`pill-btn ${state.lightMode ? "active" : ""}`}
                      onClick={() => persistState({ ...state, lightMode: !state.lightMode })}
                    >
                      {state.lightMode ? "\u0110ang b\u1EADt" : "\u0110ang t\u1EAFt"}
                    </button>
                  </div>

                  <div style={{ display: "flex", flexWrap: "wrap", gap: 8 }}>
                    {GLASS_ACCENTS.map((acc) => (
                      <button
                        key={acc.id}
                        className={`pill-btn ${state.glassAccent === acc.id ? "active" : ""}`}
                        onClick={() => persistState({ ...state, glassAccent: acc.id })}
                      >
                        <span style={{ width: 10, height: 10, borderRadius: "50%", background: acc.primary }} />
                        <span>{acc.name}</span>
                      </button>
                    ))}
                  </div>
                </div>
              ) : (
                <div style={{ display: "flex", flexWrap: "wrap", gap: 8 }}>
                  {SUB_VARIANTS.filter((v) => v.engineId === state.themeEngine).map((v) => (
                    <button
                      key={v.id}
                      className={`pill-btn ${state.subVariant === v.id ? "active" : ""}`}
                      onClick={() => persistState({ ...state, subVariant: v.id })}
                    >
                      <span style={{ width: 10, height: 10, borderRadius: "50%", background: v.primary }} />
                      <span>{v.name}</span>
                    </button>
                  ))}
                </div>
              )}
            </div>

            <div className="media-card" style={{ flexDirection: "column", alignItems: "stretch", gap: 10, cursor: "default" }}>
              <div style={{ fontWeight: 700, fontSize: 14 }}>{"Th\u01B0 m\u1EE5c qu\u00E9t t\u00F9y ch\u1ECDn"}</div>
              {state.customFolders.length === 0 ? (
                <div style={{ fontSize: 12.5, color: "var(--text-secondary)" }}>{"M\u1EB7c \u0111\u1ECBnh qu\u00E9t Videos v\u00E0 Downloads."}</div>
              ) : (
                state.customFolders.map((cf) => (
                  <div key={cf} style={{ display: "flex", alignItems: "center", justifyContent: "space-between", fontSize: 12.5 }}>
                    <span className="mono">{cf}</span>
                    <button
                      className="icon-btn danger"
                      onClick={() => {
                        const next = state.customFolders.filter((x) => x !== cf);
                        persistState({ ...state, customFolders: next });
                        refreshLibrary(next);
                      }}
                    >
                      <Trash2 size={14} />
                    </button>
                  </div>
                ))
              )}
            </div>

            <div style={{ textAlign: "center", fontSize: 12, color: "var(--text-secondary)" }}>
              {`Video Player Pro Desktop v${appVersion} \u2022 Rust + Tauri v2 + libmpv D3D11`}
            </div>
          </div>
        )}
      </div>

      {/* Floating Bottom Dock (3 Tabs) */}
      <div className="floating-dock optical-glass">
        <button className={`dock-item ${activeTab === "library" ? "active" : ""}`} onClick={() => setActiveTab("library")}>
          <Film size={16} />
          <span>{"Th\u01B0 vi\u1EC7n"}</span>
        </button>
        <button className={`dock-item ${activeTab === "stream" ? "active" : ""}`} onClick={() => setActiveTab("stream")}>
          <Globe size={16} />
          <span>{"Stream"}</span>
        </button>
        <button className={`dock-item ${activeTab === "settings" ? "active" : ""}`} onClick={() => setActiveTab("settings")}>
          <Settings size={16} />
          <span>{"C\u00E0i \u0111\u1EB7t"}</span>
        </button>
      </div>
    </div>
  );
};