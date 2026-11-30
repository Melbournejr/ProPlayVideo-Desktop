import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import {
  ArrowLeft,
  Clock,
  CloudDownload,
  Columns2,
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
  FolderSortMode,
  FolderViewMode,
  LibraryScanResult,
  OtaCheckResult,
  OtaDownloadStatus,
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
import { VideoThumb } from "./components/VideoThumb";
import { ResizeHandles } from "./components/ResizeHandles";

type MainTab = "library" | "stream" | "settings";
type LibraryFilter = "folders" | "watch_later" | "history";

function formatBytes(bytes: number): string {
  const mb = bytes / (1024 * 1024);
  return mb >= 1024 ? `${(mb / 1024).toFixed(2)} GB` : `${mb.toFixed(1)} MB`;
}

export const App: React.FC = () => {
  const [appVersion, setAppVersion] = useState("1.0.2");
  const [state, setState] = useState<AppPersistedState>({
    themeEngine: "liquid_glass",
    subVariant: "cinema_netflix",
    glassAccent: "apple_ice",
    lightMode: false,
    folderViewMode: "grid",
    folderSort: "name_asc",
    videoViewMode: "grid",
    otaRepo: "Melbournejr/ProPlayVideo-Desktop",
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

  const [streamUrlInput, setStreamUrlInput] = useState("");
  const [streamTitleInput, setStreamTitleInput] = useState("");
  const [isMaximized, setIsMaximized] = useState(false);
  const [otaChecking, setOtaChecking] = useState(false);
  const [otaResult, setOtaResult] = useState<OtaCheckResult | null>(null);
  const [otaStatusText, setOtaStatusText] = useState("");
  const [otaDlStatus, setOtaDlStatus] = useState<OtaDownloadStatus | null>(null);
  const [otaMirror, setOtaMirror] = useState(0);
  const [showOtaAdvanced, setShowOtaAdvanced] = useState(false);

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
        const merged: AppPersistedState = {
          ...loaded,
          folderViewMode: loaded.folderViewMode || "grid",
          folderSort: loaded.folderSort || "name_asc",
          videoViewMode: loaded.videoViewMode || "grid",
          otaRepo: loaded.otaRepo || "Melbournejr/ProPlayVideo-Desktop"
        };
        setState(merged);
        refreshLibrary(merged.customFolders);
      })
      .catch(() => refreshLibrary([]));
  }, [refreshLibrary]);

  // Sync maximized/fullscreen state to toggle rounded corners & resize handles
  useEffect(() => {
    const syncMax = () => {
      invoke<boolean>("win_is_maximized").then(setIsMaximized).catch(() => {});
    };
    syncMax();
    window.addEventListener("resize", syncMax);
    return () => window.removeEventListener("resize", syncMax);
  }, []);

  // Poll OTA download progress while active
  useEffect(() => {
    if (!otaDlStatus?.downloading) return;
    const id = window.setInterval(async () => {
      try {
        const st = await invoke<OtaDownloadStatus>("ota_get_status");
        setOtaDlStatus(st);
        if (st.message) setOtaStatusText(st.message);
      } catch {
        // ignore
      }
    }, 250);
    return () => window.clearInterval(id);
  }, [otaDlStatus?.downloading]);

  const cssVars = useMemo(
    () => resolveThemeCssVars(state.themeEngine, state.subVariant, state.glassAccent, state.lightMode),
    [state.themeEngine, state.subVariant, state.glassAccent, state.lightMode]
  );

  // Sync CSS vars onto :root so every element inherits exact Dark/Light text color
  useEffect(() => {
    const root = document.documentElement;
    Object.entries(cssVars).forEach(([k, v]) => root.style.setProperty(k, v));
  }, [cssVars]);

  const stateRef = useRef(state);
  stateRef.current = state;

  const findSavedPosSec = (positions: Record<string, { positionSec: number; durationSec: number }>, path: string): number => {
    const direct = positions[path];
    if (direct) return direct.positionSec ?? 0;
    const lower = path.toLowerCase();
    for (const [k, v] of Object.entries(positions)) {
      if (k.toLowerCase() === lower) return v.positionSec ?? 0;
    }
    return 0;
  };

  const openVideo = (vid: DesktopVideoItem, playlist: DesktopVideoItem[]) => {
    const latest = stateRef.current;
    const idx = playlist.findIndex((v) => v.id === vid.id);
    const saved = findSavedPosSec(latest.positions, vid.path);
    const nextHistory = [vid.path, ...latest.history.filter((p) => p.toLowerCase() !== vid.path.toLowerCase())].slice(0, 100);
    const nextState = { ...latest, history: nextHistory };
    stateRef.current = nextState;
    persistState(nextState);
    setPlayerSession({
      title: vid.displayName,
      target: vid.path,
      playlist,
      index: idx >= 0 ? idx : 0,
      startSec: saved
    });
  };

  const handleProgressSave = useCallback((targetPath: string, posSec: number, durSec: number) => {
    setState((prev) => {
      const finalPos = durSec > 10 && posSec >= durSec - 4 ? 0 : Math.max(0, posSec);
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
      stateRef.current = next;
      invoke("save_state", { state: next }).catch(() => {});
      return next;
    });
  }, []);

  const toggleWatchLater = (path: string) => {
    const exists = state.watchLater.includes(path);
    const nextList = exists ? state.watchLater.filter((p) => p !== path) : [path, ...state.watchLater];
    persistState({ ...state, watchLater: nextList });
  };

  const sortedFolders = useMemo(() => {
    const list = [...library.folders];
    switch (state.folderSort) {
      case "newest":
        return list.sort((a, b) => (b.latestModifiedMs || 0) - (a.latestModifiedMs || 0));
      case "most_videos":
        return list.sort((a, b) => b.count - a.count);
      case "largest":
        return list.sort((a, b) => b.totalSize - a.totalSize);
      default:
        return list.sort((a, b) => a.name.toLowerCase().localeCompare(b.name.toLowerCase()));
    }
  }, [library.folders, state.folderSort]);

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
  const isVideoGrid = state.videoViewMode === "grid";

  if (playerSession) {
    return (
      <div className={`app-shell theme-${state.themeEngine} player-transparent ${isMaximized ? "" : "windowed-frame"}`} style={cssVars as React.CSSProperties}>
        <ResizeHandles disabled={isMaximized} />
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
    <div className={`app-shell theme-${state.themeEngine} ${isMaximized ? "" : "windowed-frame"}`} style={cssVars as React.CSSProperties}>
      <ResizeHandles disabled={isMaximized} />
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
          <button className="icon-btn" onClick={() => invoke<boolean>("win_toggle_maximize").then(setIsMaximized).catch(() => {})}><Maximize2 size={14} /></button>
          <button className="icon-btn danger" onClick={() => invoke("win_close")}><X size={15} /></button>
        </div>
      </div>

      {/* Main Content */}
      <div className="main-scroll">
        {activeTab === "library" && (
          <div>
            {/* Filter + Folder View Controls */}
            {!selectedFolderPath && !searchQuery && (
              <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", marginBottom: 14, flexWrap: "wrap", gap: 10 }}>
                <div className="segmented-bar">
                  <button className={`segmented-item ${libFilter === "folders" ? "active" : ""}`} onClick={() => setLibFilter("folders")}>
                    <Folder size={13} />
                    <span>{"Th\u01B0 m\u1EE5c"}</span>
                  </button>
                  <button className={`segmented-item ${libFilter === "watch_later" ? "active" : ""}`} onClick={() => setLibFilter("watch_later")}>
                    <Clock size={13} />
                    <span>{`Xem sau (${state.watchLater.length})`}</span>
                  </button>
                  <button className={`segmented-item ${libFilter === "history" ? "active" : ""}`} onClick={() => setLibFilter("history")}>
                    <History size={13} />
                    <span>{`L\u1ECBch s\u1EED (${state.history.length})`}</span>
                  </button>
                </div>

                <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
                  {libFilter === "folders" && (
                    <>
                      <select
                        className="glass-select"
                        value={state.folderSort}
                        onChange={(e) => persistState({ ...state, folderSort: e.target.value as FolderSortMode })}
                        title="S\u1EAFp x\u1EBFp th\u01B0 m\u1EE5c"
                      >
                        <option value="name_asc">{"T\u00EAn: A \u2192 Z"}</option>
                        <option value="newest">{"M\u1EDBi nh\u1EA5t"}</option>
                        <option value="most_videos">{"Nhi\u1EC1u video nh\u1EA5t"}</option>
                        <option value="largest">{"Dung l\u01B0\u1EE3ng l\u1EDBn nh\u1EA5t"}</option>
                      </select>

                      <div className="segmented-bar">
                        <button
                          className={`segmented-item ${state.folderViewMode === "grid" ? "active" : ""}`}
                          title="L\u01B0\u1EDBi th\u1EBB \u1EA3nh l\u1EDBn"
                          onClick={() => persistState({ ...state, folderViewMode: "grid" })}
                        >
                          <LayoutGrid size={13} />
                        </button>
                        <button
                          className={`segmented-item ${state.folderViewMode === "compact" ? "active" : ""}`}
                          title="L\u01B0\u1EDBi g\u1ECDn nhi\u1EC1u c\u1ED9t"
                          onClick={() => persistState({ ...state, folderViewMode: "compact" })}
                        >
                          <Columns2 size={13} />
                        </button>
                        <button
                          className={`segmented-item ${state.folderViewMode === "list" ? "active" : ""}`}
                          title="Danh s\u00E1ch chi ti\u1EBFt"
                          onClick={() => persistState({ ...state, folderViewMode: "list" })}
                        >
                          <List size={13} />
                        </button>
                      </div>
                    </>
                  )}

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
              </div>
            )}

            {/* Continue Watching Strip / Cinema Hero Banner */}
            {!selectedFolderPath && !searchQuery && libFilter === "folders" && continueWatching.length > 0 && (
              isCinema ? (
                <div
                  className="cinema-hero"
                  onClick={() => openVideo(continueWatching[0].video, library.videos.filter(v => v.folderPath === continueWatching[0].video.folderPath))}
                >
                  <VideoThumb
                    path={continueWatching[0].video.path}
                    modifiedMs={continueWatching[0].video.modifiedMs}
                    style={{ position: "absolute", inset: 0, width: "100%", height: "100%", borderRadius: 0 }}
                  />
                  <div
                    style={{
                      position: "absolute",
                      inset: 0,
                      background: "linear-gradient(180deg, rgba(0,0,0,0.12) 0%, rgba(0,0,0,0.55) 50%, rgba(0,0,0,0.92) 100%)"
                    }}
                  />
                  <div style={{ position: "relative", zIndex: 2, display: "flex", flexDirection: "column", gap: 6 }}>
                    <span style={{ fontSize: 11.5, fontWeight: 800, color: "var(--accent)", letterSpacing: 0.6 }}>
                      {`TI\u1EBEP T\u1EE4C XEM \u2022 ${Math.round((continueWatching[0].progress.positionSec / continueWatching[0].progress.durationSec) * 100)}%`}
                    </span>
                    <div style={{ fontSize: 21, fontWeight: 800, color: "#fff" }}>{continueWatching[0].video.displayName}</div>
                    <div style={{ display: "flex", alignItems: "center", gap: 12 }}>
                      <span className="pill-btn active"><Play size={14} />{"Ph\u00E1t ti\u1EBFp"}</span>
                      <span style={{ fontSize: 12.5, color: "rgba(255,255,255,0.80)" }}>
                        {`${formatSec(continueWatching[0].progress.positionSec)} / ${formatSec(continueWatching[0].progress.durationSec)} \u2022 ${continueWatching[0].video.folder}`}
                      </span>
                    </div>
                  </div>
                </div>
              ) : (
                <div style={{ marginBottom: 16 }}>
                  <div style={{ fontSize: 13.5, fontWeight: 700, marginBottom: 8 }}>{"Ti\u1EBFp t\u1EE5c xem"}</div>
                  <div style={{ display: "flex", gap: 12, overflowX: "auto", paddingBottom: 4 }}>
                    {continueWatching.map(({ video, progress }) => {
                      const pct = Math.round((progress.positionSec / progress.durationSec) * 100);
                      return (
                        <div
                          key={video.id}
                          className="folder-tile"
                          style={{ minWidth: 210, maxWidth: 210 }}
                          onClick={() => openVideo(video, library.videos.filter(v => v.folderPath === video.folderPath))}
                        >
                          <VideoThumb
                            path={video.path}
                            modifiedMs={video.modifiedMs}
                            badgeText={`${pct}%`}
                            progressPercent={pct}
                            style={{ width: "100%", height: 108, borderRadius: 0 }}
                          />
                          <div style={{ padding: "8px 10px" }}>
                            <div style={{ fontWeight: 600, fontSize: 12.5, whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}>
                              {video.displayName}
                            </div>
                            <div className={isPro ? "mono" : ""} style={{ fontSize: 11, color: "var(--accent)", marginTop: 2 }}>
                              {`${formatSec(progress.positionSec)} / ${formatSec(progress.durationSec)}`}
                            </div>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </div>
              )
            )}

            {/* FOLDERS SECTION (3 selectable display modes) */}
            {!selectedFolderPath && !searchQuery && libFilter === "folders" ? (
              <div>
                <div className={isPro ? "mono" : ""} style={{ fontSize: 13.5, fontWeight: 700, marginBottom: 10, color: isPro ? "var(--accent)" : "var(--text-primary)" }}>
                  {isPro ? `DIRECTORIES [${sortedFolders.length}]` : `Th\u01B0 m\u1EE5c (${sortedFolders.length})`}
                </div>
                {sortedFolders.length === 0 ? (
                  <div className="media-card" style={{ justifyContent: "center", padding: 36, color: "var(--text-secondary)" }}>
                    {"Ch\u01B0a c\u00F3 video trong Videos / Downloads. B\u1EA5m 'Th\u00EAm th\u01B0 m\u1EE5c' ho\u1EB7c 'M\u1EDF file' \u0111\u1EC3 ph\u00E1t ngay."}
                  </div>
                ) : state.folderViewMode === "grid" ? (
                  <div className="folder-grid">
                    {sortedFolders.map((f) => (
                      <div key={f.path} className="folder-tile" onClick={() => setSelectedFolderPath(f.path)}>
                        <VideoThumb
                          path={f.previewPath}
                          modifiedMs={f.previewModifiedMs}
                          kind="folder"
                          badgeText={`${f.count} video`}
                          style={{ width: "100%", aspectRatio: "16 / 9", borderRadius: 0 }}
                        />
                        <div style={{ padding: "10px 12px" }}>
                          <div style={{ fontWeight: 600, fontSize: 13.5, whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}>
                            {f.name}
                          </div>
                          <div className={isPro ? "mono" : ""} style={{ fontSize: 11.5, color: "var(--text-secondary)", marginTop: 3 }}>
                            {formatBytes(f.totalSize)}
                          </div>
                        </div>
                      </div>
                    ))}
                  </div>
                ) : state.folderViewMode === "compact" ? (
                  <div className="folder-compact-grid">
                    {sortedFolders.map((f) => (
                      <div key={f.path} className="media-card" style={{ padding: 8 }} onClick={() => setSelectedFolderPath(f.path)}>
                        <VideoThumb
                          path={f.previewPath}
                          modifiedMs={f.previewModifiedMs}
                          kind="folder"
                          style={{ width: 88, height: 52 }}
                        />
                        <div style={{ flex: 1, minWidth: 0 }}>
                          <div style={{ fontWeight: 600, fontSize: 13, whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}>
                            {f.name}
                          </div>
                          <div className={isPro ? "mono" : ""} style={{ fontSize: 11.5, color: "var(--text-secondary)", marginTop: 2 }}>
                            {`${f.count} video \u2022 ${formatBytes(f.totalSize)}`}
                          </div>
                        </div>
                      </div>
                    ))}
                  </div>
                ) : (
                  <div style={{ display: "flex", flexDirection: "column", gap: state.themeEngine === "pure_amoled" ? 0 : 8 }}>
                    {sortedFolders.map((f) => (
                      <div key={f.path} className="media-card" onClick={() => setSelectedFolderPath(f.path)}>
                        <VideoThumb
                          path={f.previewPath}
                          modifiedMs={f.previewModifiedMs}
                          kind="folder"
                          style={{ width: 104, height: 60 }}
                        />
                        <div style={{ flex: 1, minWidth: 0 }}>
                          <div style={{ fontWeight: 600, fontSize: 14, whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}>{f.name}</div>
                          <div className={isPro ? "mono" : ""} style={{ fontSize: 12, color: "var(--text-secondary)", marginTop: 3 }}>
                            {`${f.count} video \u2022 ${formatBytes(f.totalSize)}`}
                          </div>
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            ) : (
              /* VIDEO COLLECTION WITH REAL THUMBNAILS */
              <div>
                <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 10 }}>
                  <span className={isPro ? "mono" : ""} style={{ fontSize: 12.5, color: "var(--text-secondary)" }}>
                    {`${displayedVideos.length} video`}
                  </span>
                  {!isCinema && (
                    <div className="segmented-bar">
                      <button
                        className={`segmented-item ${isVideoGrid ? "active" : ""}`}
                        title="L\u01B0\u1EDBi \u1EA3nh"
                        onClick={() => persistState({ ...state, videoViewMode: "grid" })}
                      >
                        <LayoutGrid size={13} />
                      </button>
                      <button
                        className={`segmented-item ${!isVideoGrid ? "active" : ""}`}
                        title="Danh s\u00E1ch"
                        onClick={() => persistState({ ...state, videoViewMode: "list" })}
                      >
                        <List size={13} />
                      </button>
                    </div>
                  )}
                </div>

                {isCinema ? (
                  <div className="video-grid">
                    {displayedVideos.map((v) => {
                      const saved = state.positions[v.path];
                      const pct = saved && saved.durationSec > 10 ? Math.round((saved.positionSec / saved.durationSec) * 100) : 0;
                      return (
                        <div key={v.id} className="cinema-poster-card" onClick={() => openVideo(v, displayedVideos)}>
                          <VideoThumb
                            path={v.path}
                            modifiedMs={v.modifiedMs}
                            progressPercent={pct}
                            style={{ position: "absolute", inset: 0, width: "100%", height: "100%", borderRadius: 0 }}
                          />
                          <div
                            style={{
                              position: "absolute",
                              inset: 0,
                              background: "linear-gradient(180deg, transparent 30%, rgba(0,0,0,0.88) 100%)"
                            }}
                          />
                          <span className="badge" style={{ position: "absolute", top: 10, left: 10, background: "rgba(0,0,0,0.68)" }}>{v.extension}</span>
                          <div style={{ position: "absolute", left: 12, right: 12, bottom: 10 }}>
                            <div style={{ fontWeight: 700, fontSize: 13.5, color: "#fff", whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}>
                              {v.displayName}
                            </div>
                            <div style={{ fontSize: 11.5, color: "rgba(255,255,255,0.78)", marginTop: 2 }}>
                              {`${formatBytes(v.size)}${pct > 0 ? ` \u2022 ${pct}%` : ""}`}
                            </div>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                ) : isVideoGrid ? (
                  <div className="video-grid">
                    {displayedVideos.map((v) => {
                      const saved = state.positions[v.path];
                      const pct = saved && saved.durationSec > 10 ? Math.round((saved.positionSec / saved.durationSec) * 100) : 0;
                      const inLater = state.watchLater.includes(v.path);
                      return (
                        <div key={v.id} className="folder-tile" onClick={() => openVideo(v, displayedVideos)}>
                          <VideoThumb
                            path={v.path}
                            modifiedMs={v.modifiedMs}
                            badgeText={v.extension}
                            progressPercent={pct}
                            style={{ width: "100%", aspectRatio: "16 / 9", borderRadius: 0 }}
                          />
                          <div style={{ padding: "9px 11px", display: "flex", alignItems: "center", gap: 8 }}>
                            <div style={{ flex: 1, minWidth: 0 }}>
                              <div style={{ fontWeight: 600, fontSize: 13, whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}>
                                {v.displayName}
                              </div>
                              <div className={isPro ? "mono" : ""} style={{ fontSize: 11.5, color: "var(--text-secondary)", marginTop: 2 }}>
                                {`${formatBytes(v.size)}${pct > 0 ? ` \u2022 ${pct}%` : ""}`}
                              </div>
                            </div>
                            <button
                              className={`icon-btn ${inLater ? "active" : ""}`}
                              style={{ width: 30, height: 30 }}
                              title="Xem sau"
                              onClick={(e) => {
                                e.stopPropagation();
                                toggleWatchLater(v.path);
                              }}
                            >
                              <Clock size={14} />
                            </button>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                ) : (
                  <div style={{ display: "flex", flexDirection: "column", gap: state.themeEngine === "pure_amoled" ? 0 : isPro ? 6 : 8 }}>
                    {displayedVideos.map((v) => {
                      const saved = state.positions[v.path];
                      const pct = saved && saved.durationSec > 10 ? Math.round((saved.positionSec / saved.durationSec) * 100) : 0;
                      const inLater = state.watchLater.includes(v.path);
                      return (
                        <div key={v.id} className="media-card" onClick={() => openVideo(v, displayedVideos)}>
                          <VideoThumb
                            path={v.path}
                            modifiedMs={v.modifiedMs}
                            progressPercent={pct}
                            style={{ width: 114, height: 64 }}
                          />
                          <div style={{ flex: 1, minWidth: 0 }}>
                            <div style={{ fontWeight: 600, fontSize: 13.5, whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}>
                              {v.displayName}
                            </div>
                            <div className={isPro ? "mono" : ""} style={{ display: "flex", alignItems: "center", gap: 8, marginTop: 4, fontSize: 11.5, color: "var(--text-secondary)" }}>
                              <span className="badge">{v.extension}</span>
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

        {/* TAB 2: STREAM MẠNG */}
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

        {/* TAB 3: CÀI ĐẶT */}
        {activeTab === "settings" && (
          <div style={{ maxWidth: 780, margin: "0 auto", display: "flex", flexDirection: "column", gap: 14 }}>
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
                        background: selected ? "color-mix(in srgb, var(--accent) 18%, transparent)" : "rgba(148,163,184,0.08)",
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

            {/* Tùy chọn kiểu hiển thị thư mục */}
            <div className="media-card" style={{ flexDirection: "column", alignItems: "stretch", gap: 10, cursor: "default" }}>
              <div style={{ fontWeight: 700, fontSize: 14 }}>{"Ki\u1EC3u hi\u1EC3n th\u1ECB Th\u01B0 m\u1EE5c"}</div>
              <div style={{ display: "flex", flexWrap: "wrap", gap: 8 }}>
                {([
                  ["grid", "L\u01B0\u1EDBi th\u1EBB \u1EA3nh l\u1EDBn"],
                  ["compact", "L\u01B0\u1EDBi g\u1ECDn nhi\u1EC1u c\u1ED9t"],
                  ["list", "Danh s\u00E1ch chi ti\u1EBFt"]
                ] as [FolderViewMode, string][]).map(([mode, label]) => (
                  <button
                    key={mode}
                    className={`pill-btn ${state.folderViewMode === mode ? "active" : ""}`}
                    onClick={() => persistState({ ...state, folderViewMode: mode })}
                  >
                    {label}
                  </button>
                ))}
              </div>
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

            {/* Thẻ Cập nhật phần mềm tự động (OTA) */}
            <div className="media-card" style={{ flexDirection: "column", alignItems: "stretch", gap: 10, cursor: "default" }}>
              <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 8 }}>
                <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
                  <CloudDownload size={18} color="var(--accent)" />
                  <div>
                    <div style={{ fontWeight: 700, fontSize: 14 }}>{"C\u1EADp nh\u1EADt ph\u1EA7n m\u1EC1m (OTA)"}</div>
                    <div style={{ fontSize: 11.5, color: otaResult?.hasUpdate ? "var(--accent)" : "var(--text-secondary)" }}>
                      {otaStatusText || `Hi\u1EC7n t\u1EA1i: v${appVersion}`}
                    </div>
                  </div>
                </div>
                <button
                  className="pill-btn"
                  style={{ height: 28, fontSize: 11.5 }}
                  onClick={() => setShowOtaAdvanced(!showOtaAdvanced)}
                >
                  {showOtaAdvanced ? "\u1EA8n" : "N\u00E2ng cao"}
                </button>
              </div>

              <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
                <button
                  className="pill-btn active"
                  style={{ flex: 1, justifyContent: "center", height: 36 }}
                  disabled={otaChecking || otaDlStatus?.downloading}
                  onClick={async () => {
                    setOtaChecking(true);
                    setOtaStatusText("\u0110ang ki\u1EC3m tra b\u1EA3n m\u1EDBi t\u1EEB GitHub...");
                    try {
                      const res = await invoke<OtaCheckResult>("ota_check_update", { repo: state.otaRepo });
                      setOtaResult(res);
                      if (res.hasUpdate) {
                        setOtaStatusText(`C\u00F3 b\u1EA3n m\u1EDBi: v${res.latestVersion} (${formatBytes(res.msiSize)})`);
                      } else {
                        setOtaStatusText(`\u0110ang d\u00F9ng b\u1EA3n m\u1EDBi nh\u1EA5t (v${res.currentVersion})`);
                      }
                    } catch (e) {
                      setOtaStatusText(`L\u1ED7i: ${String(e)}`);
                    } finally {
                      setOtaChecking(false);
                    }
                  }}
                >
                  {otaChecking ? "\u0110ang ki\u1EC3m tra..." : "Ki\u1EC3m tra c\u1EADp nh\u1EADt"}
                </button>

                {otaResult?.hasUpdate && (
                  <button
                    className="pill-btn active"
                    style={{ flex: 1, justifyContent: "center", height: 36 }}
                    disabled={otaDlStatus?.downloading}
                    onClick={async () => {
                      setOtaDlStatus({
                        downloading: true,
                        percent: 0,
                        downloadedBytes: 0,
                        totalBytes: otaResult.msiSize,
                        speedText: "",
                        message: "\u0110ang b\u1EAFt \u0111\u1EA7u t\u1EA3i...",
                        error: null
                      });
                      try {
                        await invoke("ota_download_and_install", {
                          msiUrl: otaResult.msiUrl,
                          msiName: otaResult.msiName,
                          expectedSha256: otaResult.expectedSha256,
                          mirrorIndex: otaMirror
                        });
                      } catch (e) {
                        setOtaDlStatus(null);
                        setOtaStatusText(`L\u1ED7i: ${String(e)}`);
                      }
                    }}
                  >
                    {otaDlStatus?.downloading
                      ? `\u0110ang t\u1EA3i ${otaDlStatus.percent >= 0 ? `${otaDlStatus.percent}%` : ""}`
                      : `T\u1EA3i & C\u00E0i v${otaResult.latestVersion}`}
                  </button>
                )}
              </div>

              {otaDlStatus?.downloading && (
                <div style={{ display: "flex", flexDirection: "column", gap: 4 }}>
                  <div style={{ width: "100%", height: 5, background: "rgba(148,163,184,0.22)", borderRadius: 99, overflow: "hidden" }}>
                    <div
                      style={{
                        width: `${Math.max(4, otaDlStatus.percent)}%`,
                        height: "100%",
                        background: "var(--accent)",
                        transition: "width 0.2s ease"
                      }}
                    />
                  </div>
                  <div className="mono" style={{ fontSize: 11, color: "var(--accent)", display: "flex", justifyContent: "space-between" }}>
                    <span>{otaDlStatus.message}</span>
                    <span>{otaDlStatus.speedText}</span>
                  </div>
                </div>
              )}

              {showOtaAdvanced && (
                <div style={{ display: "flex", flexDirection: "column", gap: 8, paddingTop: 6, borderTop: "1px solid var(--card-border)" }}>
                  <input
                    className="glass-input"
                    value={state.otaRepo}
                    onChange={(e) => persistState({ ...state, otaRepo: e.target.value })}
                    placeholder="owner/repo (vd: Melbournejr/ProPlayVideo-Desktop)"
                  />
                  <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", flexWrap: "wrap", gap: 6 }}>
                    <div style={{ display: "flex", gap: 6 }}>
                      {["GitHub", "CDN 1", "CDN 2"].map((lbl, idx) => (
                        <button
                          key={lbl}
                          className={`pill-btn ${otaMirror === idx ? "active" : ""}`}
                          style={{ height: 28, fontSize: 11.5 }}
                          onClick={() => setOtaMirror(idx)}
                        >
                          {lbl}
                        </button>
                      ))}
                    </div>
                    <button
                      className="pill-btn"
                      style={{ height: 28, fontSize: 11.5 }}
                      onClick={async () => {
                        const freed = await invoke<number>("ota_cleanup_old").catch(() => 0);
                        setOtaStatusText(`\u0110\u00E3 d\u1ECDn ${formatBytes(freed)} g\u00F3i c\u00E0i MSI c\u0169`);
                      }}
                    >
                      {"D\u1ECDn g\u00F3i MSI c\u0169"}
                    </button>
                  </div>
                </div>
              )}
            </div>

            <div style={{ textAlign: "center", fontSize: 12, color: "var(--text-secondary)" }}>
              {`Video Player Pro Desktop v${appVersion} \u2022 Rust + Tauri v2 + libmpv D3D11`}
            </div>
          </div>
        )}
      </div>

      {/* Floating Bottom Dock */}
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