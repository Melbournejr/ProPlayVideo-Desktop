import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import {
  ArrowLeft,
  CheckSquare,
  Clock,
  CloudDownload,
  Columns2,
  Copy,
  Edit3,
  ExternalLink,
  Film,
  Folder,
  FolderOpen,
  FolderPlus,
  Globe,
  History,
  Info,
  LayoutGrid,
  List,
  Maximize2,
  Minus,
  MoreVertical,
  Palette,
  Play,
  RefreshCw,
  Search,
  Server,
  Settings,
  Shield,
  Sun,
  Trash2,
  Wifi,
  X,
  Youtube
} from "lucide-react";
import {
  AppPersistedState,
  DesktopVideoItem,
  FileDetails,
  FolderSortMode,
  FolderViewMode,
  GlobalPlayerPrefs,
  LanServerStatus,
  LibraryScanResult,
  OtaCheckResult,
  OtaDownloadStatus,
  PerVideoPrefs,
  StreamDownloadTask,
  StreamEntry,
  StreamNavPos,
  ThemeEngineId,
  VaultItemView,
  VideoBookmark,
  YtDownloadTask,
  YtResolvedVideo,
  YtVideoCard
} from "./types";
import {
  GLASS_ACCENTS,
  resolveThemeCssVars,
  SUB_VARIANTS,
  THEME_ENGINES
} from "./themes/themeConfig";
import { PlayerView } from "./components/PlayerView";
import { DownloadPopup } from "./components/DownloadPopup";
import { formatSec } from "./components/SeekBar";
import { clearThumbFailureCache, VideoThumb } from "./components/VideoThumb";
import { ResizeHandles } from "./components/ResizeHandles";
import { StreamHub } from "./components/StreamHub";
import { VaultView } from "./components/VaultView";
import { YouTubeHub } from "./components/YouTubeHub";

type MainTab = "library" | "stream" | "youtube" | "settings" | "vault";
type LibraryFilter = "folders" | "watch_later" | "history";

const DEFAULT_GLOBAL_PREFS: GlobalPlayerPrefs = {
  volume: 100,
  audioDownmixStereo: true,
  eqEnabled: true,
  nightMode: false,
  eqBands: [0, 0, 0, 0, 0],
  subVisible: true,
  subScale: 1.0,
  subColor: "#FFFFFF",
  aspectMode: "fit"
};

const DEFAULT_PER_VIDEO_PREFS: PerVideoPrefs = {
  speed: 1.0,
  audioTrackId: null,
  externalSubPath: null,
  saturation: 0,
  contrast: 0,
  brightness: 0,
  gamma: 0,
  mirror: false,
  zoomPercent: 100,
  rotate: 0,
  sharpen: 0,
  subDelay: 0,
  audioDelay: 0
};

function formatBytes(bytes: number): string {
  const mb = bytes / (1024 * 1024);
  return mb >= 1024 ? `${(mb / 1024).toFixed(2)} GB` : `${mb.toFixed(1)} MB`;
}

function normKey(pathOrUrl: string): string {
  return /^https?:\/\//i.test(pathOrUrl) ? pathOrUrl : pathOrUrl.toLowerCase();
}

export const App: React.FC = () => {
  const [appVersion, setAppVersion] = useState("1.0.5");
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
    history: [],
    globalPrefs: DEFAULT_GLOBAL_PREFS,
    videoPrefs: {},
    streamHistory: [],
    streamHistoryLimit: 500,
    m3uSources: [],
    downloadedStreams: {},
    cloudAccounts: [],
    lanServerPort: 8080,
    bookmarks: {},
    ytSponsorBlock: true,
    ytCornerDownloadBtn: true,
    ytIncognitoDownload: true,
    ytPreferredQuality: 1080,
    ytHistory: []
  });
  const [library, setLibrary] = useState<LibraryScanResult>({ videos: [], folders: [], scanRoots: [] });
  const [activeTab, setActiveTab] = useState<MainTab>("library");
  const [streamPos, setStreamPos] = useState<StreamNavPos | null>(null);
  const [libFilter, setLibFilter] = useState<LibraryFilter>("folders");
  const [selectedFolderPath, setSelectedFolderPath] = useState<string | null>(null);
  const [searchOpen, setSearchOpen] = useState(false);
  const [searchQuery, setSearchQuery] = useState("");
  const [isMaximized, setIsMaximized] = useState(false);

  // OTA states
  const [otaChecking, setOtaChecking] = useState(false);
  const [otaResult, setOtaResult] = useState<OtaCheckResult | null>(null);
  const [otaStatusText, setOtaStatusText] = useState("");
  const [otaDlStatus, setOtaDlStatus] = useState<OtaDownloadStatus | null>(null);
  const [otaMirror, setOtaMirror] = useState(0);
  const [showOtaAdvanced, setShowOtaAdvanced] = useState(false);

  // LAN Server states
  const [lanStatus, setLanStatus] = useState<LanServerStatus>({
    running: false,
    port: 8080,
    lanIp: "",
    webUrl: "",
    m3uUrl: "",
    videoCount: 0
  });
  const [lanBusy, setLanBusy] = useState(false);

  // Multi-select states
  const [multiSelectMode, setMultiSelectMode] = useState(false);
  const [selectedPaths, setSelectedPaths] = useState<string[]>([]);
  const longPressTimerRef = useRef<number | null>(null);

  // Download tasks & completion tracking
  const [downloadTasks, setDownloadTasks] = useState<StreamDownloadTask[]>([]);
  const completedTaskIdsRef = useRef<Set<string>>(new Set());
  const [ytDownloads, setYtDownloads] = useState<YtDownloadTask[]>([]);
  const completedYtIdsRef = useRef<Set<string>>(new Set());

  // File operations modals
  const [fileMenuVideo, setFileMenuVideo] = useState<DesktopVideoItem | null>(null);
  const [fileRenameInput, setFileRenameInput] = useState("");
  const [showRenameBox, setShowRenameBox] = useState(false);
  const [fileDetails, setFileDetails] = useState<FileDetails | null>(null);
  const [newSubFolderOpen, setNewSubFolderOpen] = useState(false);
  const [newSubFolderName, setNewSubFolderName] = useState("");
  const [appToast, setAppToast] = useState<string | null>(null);

  const [playerSession, setPlayerSession] = useState<{
    title: string;
    target: string;
    playlist: DesktopVideoItem[];
    index: number;
    startSec: number;
    isVault?: boolean;
    storageKey?: string;
    externalAudioUrl?: string | null;
    externalSubUrl?: string | null;
    userAgent?: string | null;
    ytSession?: YtResolvedVideo | null;
    ytQuality?: number;
  } | null>(null);

  const stateRef = useRef(state);
  stateRef.current = state;
  const playerSessionRef = useRef<{ title: string; target: string } | null>(null);
  playerSessionRef.current = playerSession ? { title: playerSession.title, target: playerSession.target } : null;

  const showToast = useCallback((msg: string) => {
    setAppToast(msg);
    window.setTimeout(() => setAppToast((prev) => (prev === msg ? null : prev)), 2400);
  }, []);

  const persistState = useCallback((next: AppPersistedState) => {
    stateRef.current = next;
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

  const refreshDownloads = useCallback(async () => {
    try {
      const list = await invoke<StreamDownloadTask[]>("stream_list_downloads");
      setDownloadTasks(list);

      let newlyCompleted = false;
      const nextDownloaded = { ...stateRef.current.downloadedStreams };
      for (const task of list) {
        if (task.status === "completed" && task.outputPath && !completedTaskIdsRef.current.has(task.id)) {
          completedTaskIdsRef.current.add(task.id);
          newlyCompleted = true;
          nextDownloaded[task.url] = {
            url: task.url,
            filePath: task.outputPath,
            fileName: task.outputPath.split("\\").pop() || task.title,
            sizeBytes: task.downloadedBytes || task.totalBytes || 0,
            downloadedAtMs: Date.now()
          };
        }
      }
      if (newlyCompleted) {
        persistState({ ...stateRef.current, downloadedStreams: nextDownloaded });
        refreshLibrary(stateRef.current.customFolders);
        showToast("T\u1EA3i xong video! \u0110\u00E3 c\u1EADp nh\u1EADt Th\u01B0 vi\u1EC7n.");
      }
    } catch {
      // ignore
    }
  }, [persistState, refreshLibrary, showToast]);

  const findSavedPosSec = useCallback(
    (positions: Record<string, { positionSec: number; durationSec: number }>, path: string): number => {
      const direct = positions[path];
      if (direct) return direct.positionSec ?? 0;
      const lower = path.toLowerCase();
      for (const [k, v] of Object.entries(positions)) {
        if (k.toLowerCase() === lower) return v.positionSec ?? 0;
      }
      return 0;
    },
    []
  );

  const handleUpdateGlobalPrefs = useCallback((patch: Partial<GlobalPlayerPrefs>) => {
    setState((prev) => {
      const next: AppPersistedState = {
        ...prev,
        globalPrefs: { ...prev.globalPrefs, ...patch }
      };
      stateRef.current = next;
      invoke("save_state", { state: next }).catch(() => {});
      return next;
    });
  }, []);

  const handleUpdatePerVideoPrefs = useCallback((target: string, patch: Partial<PerVideoPrefs>) => {
    setState((prev) => {
      const key = normKey(target);
      const existing = prev.videoPrefs[key] || prev.videoPrefs[target] || DEFAULT_PER_VIDEO_PREFS;
      const nextMap = { ...prev.videoPrefs };
      if (key !== target) delete nextMap[target];
      nextMap[key] = { ...existing, ...patch };
      const next: AppPersistedState = { ...prev, videoPrefs: nextMap };
      stateRef.current = next;
      invoke("save_state", { state: next }).catch(() => {});
      return next;
    });
  }, []);

  const handleUpdateBookmarks = useCallback((target: string, nextList: VideoBookmark[]) => {
    setState((prev) => {
      const k = normKey(target);
      const nextMap = { ...(prev.bookmarks || {}) };
      if (k !== target) delete nextMap[target];
      nextMap[k] = nextList;
      const next: AppPersistedState = { ...prev, bookmarks: nextMap };
      stateRef.current = next;
      invoke("save_state", { state: next }).catch(() => {});
      return next;
    });
  }, []);

  // Load initial persisted state, version, downloads & LAN server status
  useEffect(() => {
    invoke<string>("get_app_version").then(setAppVersion).catch(() => {});
    invoke<LibraryScanResult | null>("load_library_cache")
      .then((cached) => {
        if (cached && cached.videos.length > 0) {
          setLibrary((prev) => (prev.videos.length === 0 ? cached : prev));
        }
      })
      .catch(() => {});
    invoke<AppPersistedState>("load_state")
      .then((loaded) => {
        const merged: AppPersistedState = {
          ...loaded,
          folderViewMode: loaded.folderViewMode || "grid",
          folderSort: loaded.folderSort || "name_asc",
          videoViewMode: loaded.videoViewMode || "grid",
          otaRepo: loaded.otaRepo || "Melbournejr/ProPlayVideo-Desktop",
          globalPrefs: { ...DEFAULT_GLOBAL_PREFS, ...(loaded.globalPrefs || {}) },
          videoPrefs: loaded.videoPrefs || {},
          streamHistory: loaded.streamHistory || [],
          streamHistoryLimit: loaded.streamHistoryLimit ?? 500,
          m3uSources: loaded.m3uSources || [],
          downloadedStreams: loaded.downloadedStreams || {},
          cloudAccounts: loaded.cloudAccounts || [],
          lanServerPort: loaded.lanServerPort || 8080,
          bookmarks: loaded.bookmarks || {},
          ytSponsorBlock: loaded.ytSponsorBlock ?? true,
          ytCornerDownloadBtn: loaded.ytCornerDownloadBtn ?? true,
          ytIncognitoDownload: loaded.ytIncognitoDownload ?? true,
          ytPreferredQuality: loaded.ytPreferredQuality || 1080,
          ytHistory: loaded.ytHistory || []
        };
        stateRef.current = merged;
        setState(merged);
        invoke("cloud_sync_accounts", { accounts: merged.cloudAccounts }).catch(() => {});
        refreshLibrary(merged.customFolders);
      })
      .catch(() => refreshLibrary([]));
    refreshDownloads();
    invoke<LanServerStatus>("lan_get_status").then(setLanStatus).catch(() => {});
  }, [refreshLibrary, refreshDownloads]);

  // Check Windows "Open with" CLI launch argument
  useEffect(() => {
    invoke<string | null>("get_launch_file")
      .then((filePath) => {
        if (!filePath) return;
        const name = filePath.split("\\").pop() ?? "Video";
        setPlayerSession({
          title: name,
          target: filePath,
          playlist: [],
          index: -1,
          startSec: findSavedPosSec(stateRef.current.positions, filePath)
        });
      })
      .catch(() => {});
  }, [findSavedPosSec]);

  // Native Drag & Drop for video files and external subtitles
  useEffect(() => {
    let unlisten: (() => void) | null = null;
    listen<string[]>("native-file-drop", (ev) => {
      const paths = ev.payload || [];
      if (paths.length === 0) return;
      const first = paths[0];
      const ext = first.split(".").pop()?.toLowerCase() ?? "";
      if (["srt", "ass", "ssa", "vtt", "sub"].includes(ext)) {
        const cur = playerSessionRef.current;
        if (cur) {
          invoke("mpv_add_subtitle", { path: first })
            .then(() => {
              handleUpdatePerVideoPrefs(cur.target, { externalSubPath: first });
              handleUpdateGlobalPrefs({ subVisible: true });
              showToast(`\u0110\u00E3 n\u1EA1p ph\u1EE5 \u0111\u1EC1: ${first.split("\\").pop()}`);
            })
            .catch(() => {});
        } else {
          showToast("H\u00E3y m\u1EDF video tr\u01B0\u1EDBc khi k\u00E9o th\u1EA3 file ph\u1EE5 \u0111\u1EC1");
        }
        return;
      }
      if (["mp4", "mkv", "webm", "mov", "avi", "ts", "m4v", "flv", "wmv", "mpg", "mpeg", "m2ts"].includes(ext)) {
        const name = first.split("\\").pop() ?? "Video";
        setPlayerSession({
          title: name,
          target: first,
          playlist: [],
          index: -1,
          startSec: findSavedPosSec(stateRef.current.positions, first)
        });
      }
    })
      .then((fn) => {
        unlisten = fn;
      })
      .catch(() => {});
    return () => {
      if (unlisten) unlisten();
    };
  }, [findSavedPosSec, handleUpdateGlobalPrefs, handleUpdatePerVideoPrefs, showToast]);

  // Listen for auto-lock from Rust when window is minimized
  useEffect(() => {
    let unlisten: (() => void) | null = null;
    listen("vault-auto-locked", () => {
      setPlayerSession((cur) => (cur?.isVault ? null : cur));
      setActiveTab((tab) => (tab === "vault" ? "library" : tab));
      showToast("Kho B\u1EA3o M\u1EADt \u0111\u00E3 t\u1EF1 \u0111\u1ED9ng kh\u00F3a");
    })
      .then((fn) => {
        unlisten = fn;
      })
      .catch(() => {});
    return () => {
      if (unlisten) unlisten();
    };
  }, [showToast]);

  // Global Ctrl+F search & Ctrl+Shift+V hidden Vault shortcut
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (playerSessionRef.current) return;
      if ((e.ctrlKey || e.metaKey) && e.shiftKey && e.key.toLowerCase() === "v") {
        e.preventDefault();
        setActiveTab("vault");
        return;
      }
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "f") {
        e.preventDefault();
        setActiveTab("library");
        setSearchOpen(true);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  const refreshYtDownloads = useCallback(async () => {
    try {
      const list = await invoke<YtDownloadTask[]>("yt_list_downloads");
      setYtDownloads(list);
      let doneNew = false;
      for (const t of list) {
        if (t.status === "completed" && !completedYtIdsRef.current.has(t.id)) {
          completedYtIdsRef.current.add(t.id);
          doneNew = true;
        }
      }
      if (doneNew) {
        refreshLibrary(stateRef.current.customFolders);
        showToast("T\u1EA3i xong video YouTube! \u0110\u00E3 c\u1EADp nh\u1EADt Th\u01B0 vi\u1EC7n.");
      }
    } catch {
      // ignore
    }
  }, [refreshLibrary, showToast]);

  const [downloadPopup, setDownloadPopup] = useState<{ url: string; title: string } | null>(null);
  const doYtDownload = useCallback(
    async (url: string, title: string, mode: string) => {
      await invoke<string>("yt_start_download", {
        url,
        title,
        mode,
        incognito: stateRef.current.ytIncognitoDownload
      });
      refreshYtDownloads();
    },
    [refreshYtDownloads]
  );
  const startYtDownload = useCallback(
    async (url: string, title: string, _mode: string) => {
      void _mode;
      setDownloadPopup({ url, title });
    },
    []
  );

  const openYouTubeResolved = useCallback(
    (resolved: YtResolvedVideo, forceHeight?: number, forceStartSec?: number) => {
      const latest = stateRef.current;
      const targetHeight = forceHeight ?? latest.ytPreferredQuality ?? 1080;
      const chosen =
        resolved.qualities.find((q) => q.height <= targetHeight) ||
        resolved.qualities[resolved.qualities.length - 1];
      if (!chosen) return;

      const autoSub = resolved.subtitles.find((s) => s.lang === "vi" && !s.autoGenerated)?.url ?? null;
      const card: YtVideoCard = {
        id: resolved.id,
        title: resolved.title,
        channel: resolved.channel,
        url: resolved.webpageUrl,
        thumbnail: resolved.thumbnail,
        durationText: resolved.durationSec > 0 ? formatSec(resolved.durationSec) : "",
        durationSec: resolved.durationSec,
        viewCount: 0
      };
      const nextYtHist = [card, ...latest.ytHistory.filter((x) => x.id !== resolved.id)].slice(0, 60);
      persistState({ ...latest, ytHistory: nextYtHist });

      setPlayerSession({
        title: resolved.title,
        target: chosen.videoUrl,
        storageKey: resolved.webpageUrl,
        externalAudioUrl: chosen.audioUrl,
        externalSubUrl: autoSub,
        userAgent: chosen.userAgent || null,
        ytSession: resolved,
        ytQuality: chosen.height,
        playlist: [],
        index: -1,
        startSec: forceStartSec ?? findSavedPosSec(latest.positions, resolved.webpageUrl)
      });
    },
    [findSavedPosSec, persistState]
  );

  const hasActiveDownloads = useMemo(
    () => downloadTasks.some((t) => t.status === "downloading"),
    [downloadTasks]
  );

  useEffect(() => {
    if (!hasActiveDownloads && activeTab !== "stream") return;
    const id = window.setInterval(refreshDownloads, hasActiveDownloads ? 500 : 2000);
    return () => window.clearInterval(id);
  }, [hasActiveDownloads, activeTab, refreshDownloads]);

  const hasActiveYtDownloads = useMemo(
    () => ytDownloads.some((t) => t.status === "downloading"),
    [ytDownloads]
  );

  useEffect(() => {
    if (!hasActiveYtDownloads && activeTab !== "youtube") return;
    refreshYtDownloads();
    const id = window.setInterval(refreshYtDownloads, hasActiveYtDownloads ? 500 : 2500);
    return () => window.clearInterval(id);
  }, [hasActiveYtDownloads, activeTab, refreshYtDownloads]);

  useEffect(() => {
    if (playerSession) {
      invoke("yt_set_web_player_visible", { visible: false, pauseOnHide: true }).catch(() => {});
    }
  }, [playerSession]);

  useEffect(() => {
    const syncMax = () => {
      invoke<boolean>("win_is_maximized").then(setIsMaximized).catch(() => {});
    };
    syncMax();
    window.addEventListener("resize", syncMax);
    return () => window.removeEventListener("resize", syncMax);
  }, []);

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

  useEffect(() => {
    const root = document.documentElement;
    Object.entries(cssVars).forEach(([k, v]) => root.style.setProperty(k, v));
  }, [cssVars]);

  const getPerVideoPrefs = (target: string): PerVideoPrefs => {
    const map = stateRef.current.videoPrefs || {};
    const k = normKey(target);
    const direct = map[target] || map[k];
    if (direct) return { ...DEFAULT_PER_VIDEO_PREFS, ...direct };
    for (const [entryKey, val] of Object.entries(map)) {
      if (normKey(entryKey) === k) return { ...DEFAULT_PER_VIDEO_PREFS, ...val };
    }
    return { ...DEFAULT_PER_VIDEO_PREFS };
  };

  const getBookmarksFor = (target: string): VideoBookmark[] => {
    const map = stateRef.current.bookmarks || {};
    const k = normKey(target);
    return map[k] || map[target] || [];
  };

  const openVideo = (vid: DesktopVideoItem, playlist: DesktopVideoItem[]) => {
    const latest = stateRef.current;
    const idx = playlist.findIndex((v) => v.id === vid.id);
    const saved = findSavedPosSec(latest.positions, vid.path);
    const nextHistory = [
      vid.path,
      ...latest.history.filter((p) => p.toLowerCase() !== vid.path.toLowerCase())
    ].slice(0, 100);
    persistState({ ...latest, history: nextHistory });
    setPlayerSession({
      title: vid.displayName,
      target: vid.path,
      playlist,
      index: idx >= 0 ? idx : 0,
      startSec: saved
    });
  };

  const toggleSelectPath = (path: string) => {
    setSelectedPaths((prev) =>
      prev.includes(path) ? prev.filter((p) => p !== path) : [...prev, path]
    );
  };

  const handleVideoCardClick = (e: React.MouseEvent, v: DesktopVideoItem, list: DesktopVideoItem[]) => {
    if (multiSelectMode || e.ctrlKey) {
      e.preventDefault();
      if (!multiSelectMode) setMultiSelectMode(true);
      toggleSelectPath(v.path);
    } else {
      openVideo(v, list);
    }
  };

  const openStreamUrl = (url: string, title: string, group = "") => {
    const latest = stateRef.current;
    const now = Date.now();
    const existing = latest.streamHistory.find((h) => h.url === url);
    const entry: StreamEntry = existing
      ? {
          ...existing,
          title: title && title !== url ? title : existing.title,
          group: group || existing.group,
          lastPlayedAtMs: now
        }
      : {
          id: `st_${now}`,
          url,
          title: title || url,
          pinned: false,
          addedAtMs: now,
          lastPlayedAtMs: now,
          group
        };
    let merged = [entry, ...latest.streamHistory.filter((h) => h.url !== url)];
    if (latest.streamHistoryLimit > 0) {
      const pinned = merged.filter((x) => x.pinned);
      const unpinned = merged.filter((x) => !x.pinned).slice(0, latest.streamHistoryLimit);
      merged = [...pinned, ...unpinned];
    }
    persistState({ ...latest, streamHistory: merged });
    setPlayerSession({
      title: entry.title,
      target: url,
      playlist: [],
      index: -1,
      startSec: findSavedPosSec(latest.positions, url)
    });
  };

  const requestDownload = useCallback(
    async (url: string, title: string, mode: "rename" | "overwrite" = "rename") => {
      await invoke<string>("stream_start_download", { url, title, mode });
      refreshDownloads();
    },
    [refreshDownloads]
  );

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

  const migrateVideoPathInState = (oldPath: string, newPath: string | null) => {
    const latest = stateRef.current;
    const oldLow = oldPath.toLowerCase();

    const nextPositions = { ...latest.positions };
    const oldPosKey = Object.keys(nextPositions).find((k) => k.toLowerCase() === oldLow);
    if (oldPosKey) {
      const val = nextPositions[oldPosKey];
      delete nextPositions[oldPosKey];
      if (newPath) nextPositions[newPath] = val;
    }

    const nextVideoPrefs = { ...latest.videoPrefs };
    const oldPrefKey = Object.keys(nextVideoPrefs).find((k) => k.toLowerCase() === oldLow);
    if (oldPrefKey) {
      const val = nextVideoPrefs[oldPrefKey];
      delete nextVideoPrefs[oldPrefKey];
      if (newPath) nextVideoPrefs[newPath.toLowerCase()] = val;
    }

    const nextBookmarks = { ...(latest.bookmarks || {}) };
    const oldBmKey = Object.keys(nextBookmarks).find((k) => k.toLowerCase() === oldLow);
    if (oldBmKey) {
      const val = nextBookmarks[oldBmKey];
      delete nextBookmarks[oldBmKey];
      if (newPath) nextBookmarks[newPath.toLowerCase()] = val;
    }

    const nextWatchLater = newPath
      ? latest.watchLater.map((p) => (p.toLowerCase() === oldLow ? newPath : p))
      : latest.watchLater.filter((p) => p.toLowerCase() !== oldLow);

    const nextHistory = newPath
      ? latest.history.map((p) => (p.toLowerCase() === oldLow ? newPath : p))
      : latest.history.filter((p) => p.toLowerCase() !== oldLow);

    persistState({
      ...latest,
      positions: nextPositions,
      videoPrefs: nextVideoPrefs,
      bookmarks: nextBookmarks,
      watchLater: nextWatchLater,
      history: nextHistory
    });
  };

  const toggleWatchLater = (path: string) => {
    const exists = state.watchLater.includes(path);
    const nextList = exists ? state.watchLater.filter((p) => p !== path) : [path, ...state.watchLater];
    persistState({ ...state, watchLater: nextList });
  };

  const removeHistoryItem = (path: string) => {
    const latest = stateRef.current;
    const low = path.toLowerCase();
    persistState({ ...latest, history: latest.history.filter((p) => p.toLowerCase() !== low) });
  };

  const removeContinueWatching = (path: string) => {
    const latest = stateRef.current;
    const nextPos = { ...latest.positions };
    const low = path.toLowerCase();
    for (const k of Object.keys(nextPos)) {
      if (k.toLowerCase() === low) delete nextPos[k];
    }
    persistState({ ...latest, positions: nextPos });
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

  const clearAllContinueWatching = () => {
    if (!window.confirm("X\u00F3a to\u00E0n b\u1ED9 m\u1EE5c Ti\u1EBFp t\u1EE5c xem? (Kh\u00F4ng x\u00F3a file video g\u1ED1c)")) return;
    const latest = stateRef.current;
    const nextPos = { ...latest.positions };
    for (const item of continueWatching) {
      delete nextPos[item.video.path];
    }
    persistState({ ...latest, positions: nextPos });
    showToast("\u0110\u00E3 x\u00F3a danh s\u00E1ch Ti\u1EBFp t\u1EE5c xem");
  };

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

  const activeYtDlCount = useMemo(() => ytDownloads.filter((t) => t.status === "downloading").length, [ytDownloads]);

  const activeDlCount = useMemo(
    () => downloadTasks.filter((t) => t.status === "downloading").length,
    [downloadTasks]
  );

  const [dlWindowInfo, setDlWindowInfo] = useState<{ url: string; title: string } | null>(null);
  useEffect(() => {
    invoke<{ url: string; title: string } | null>("yt_get_pending_download")
      .then((info) => {
        if (info) setDlWindowInfo(info);
      })
      .catch(() => {});
  }, []);
  useEffect(() => {
    let unlisten: (() => void) | null = null;
    listen("vpv-download-request", () => {
      invoke("yt_open_download_window").catch(() => {});
      invoke<{ url: string; title: string } | null>("yt_get_pending_download")
        .then((info) => {
          if (info) setDlWindowInfo(info);
        })
        .catch(() => {});
    })
      .then((fn) => {
        unlisten = fn;
      })
      .catch(() => {});
    return () => {
      if (unlisten) unlisten();
    };
  }, []);

  if (dlWindowInfo) {
    return (
      <div style={{ width: "100vw", height: "100vh", background: "#0b101b" }}>
        <DownloadPopup
          title={dlWindowInfo.title}
          onClose={() => {
            invoke("yt_close_download_window").catch(() => {});
          }}
          onConfirm={(mode, outDir) => {
            const fullMode = outDir ? `${mode}|${outDir}` : mode;
            const target = dlWindowInfo;
            setDlWindowInfo(null);
            doYtDownload(target.url, target.title, fullMode)
              .then(() => {
                invoke("yt_close_download_window").catch(() => {});
              })
              .catch(() => {});
          }}
        />
      </div>
    );
  }

  if (playerSession) {
    return (
      <div
        className={`app-shell theme-${state.themeEngine} player-transparent ${isMaximized ? "" : "windowed-frame"}`}
        style={cssVars as React.CSSProperties}
      >
        <ResizeHandles disabled={isMaximized} />
        {downloadPopup && (
          <DownloadPopup
            title={downloadPopup.title}
            onClose={() => setDownloadPopup(null)}
            onConfirm={(mode, outDir) => {
              const fullMode = outDir ? `${mode}|${outDir}` : mode;
              const target = downloadPopup;
              setDownloadPopup(null);
              doYtDownload(target.url, target.title, fullMode).catch(() => {});
            }}
          />
        )}
        <PlayerView
          title={playerSession.title}
          target={playerSession.target}
          storageKey={playerSession.storageKey}
          externalAudioUrl={playerSession.externalAudioUrl}
          externalSubUrl={playerSession.externalSubUrl}
          userAgent={playerSession.userAgent}
          ytSession={playerSession.ytSession}
          ytQuality={playerSession.ytQuality}
          ytSponsorBlock={state.ytSponsorBlock}
          playlist={playerSession.playlist}
          currentIndex={playerSession.index}
          startSec={playerSession.startSec}
          themeEngine={state.themeEngine}
          globalPrefs={state.globalPrefs}
          perVideoPrefs={getPerVideoPrefs(playerSession.storageKey || playerSession.target)}
          bookmarks={getBookmarksFor(playerSession.storageKey || playerSession.target)}
          onUpdateGlobalPrefs={handleUpdateGlobalPrefs}
          onUpdatePerVideoPrefs={(t, patch) => { if (!playerSession.isVault) handleUpdatePerVideoPrefs(t, patch); }}
          onUpdateBookmarks={(t, nextList) => { if (!playerSession.isVault) handleUpdateBookmarks(t, nextList); }}
          onProgressSave={(t, pos, dur) => { if (!playerSession.isVault) handleProgressSave(t, pos, dur); }}
          onSwitchIndex={(nextIdx) => {
            const nextVid = playerSession.playlist[nextIdx];
            if (!nextVid) return;
            if (playerSession.isVault) {
              setPlayerSession({ title: nextVid.displayName, target: nextVid.path, playlist: playerSession.playlist, index: nextIdx, startSec: 0, isVault: true });
            } else {
              openVideo(nextVid, playerSession.playlist);
            }
          }}
          onDownloadStream={(u, t) => {
            requestDownload(u, t, "rename").catch(() => {});
          }}
          onYtSwitchQuality={(h, curSec) => { if (playerSession.ytSession) openYouTubeResolved(playerSession.ytSession, h, curSec); }}
          onYtToggleSponsorBlock={(en) => persistState({ ...stateRef.current, ytSponsorBlock: en })}
          onYtDownload={(u, t, m) => { startYtDownload(u, t, m).catch(() => {}); }}
          onRetryYouTube={() => { if (playerSession.ytSession) { const u = playerSession.ytSession.webpageUrl; invoke<YtResolvedVideo>("yt_resolve_video", { url: u, forceRefresh: true }).then((r) => openYouTubeResolved(r, playerSession.ytQuality)).catch((e) => showToast(String(e))); } }}
          onBack={() => setPlayerSession(null)}
        />
      </div>
    );
  }

  const headerTitle =
    activeTab === "stream"
      ? "Stream & Kho M\u1EA1ng"
      : activeTab === "youtube"
      ? "YouTube"
      : activeTab === "settings"
      ? "C\u00E0i \u0111\u1EB7t"
      : activeTab === "vault"
      ? "Kho B\u1EA3o M\u1EADt"
      : selectedFolderPath
      ? library.folders.find((f) => f.path === selectedFolderPath)?.name ?? "Th\u01B0 m\u1EE5c"
      : "Video Player Pro";

  return (
    <div
      className={`app-shell theme-${state.themeEngine} ${isMaximized ? "" : "windowed-frame"}`}
      style={cssVars as React.CSSProperties}
    >
      <ResizeHandles disabled={isMaximized} />
        {downloadPopup && (
          <DownloadPopup
            title={downloadPopup.title}
            onClose={() => setDownloadPopup(null)}
            onConfirm={(mode, outDir) => {
              const fullMode = outDir ? `${mode}|${outDir}` : mode;
              const target = downloadPopup;
              setDownloadPopup(null);
              doYtDownload(target.url, target.title, fullMode).catch(() => {});
            }}
          />
        )}

      {/* Custom 1-Line TitleBar */}
      <div className="titlebar optical-glass" data-tauri-drag-region>
        {activeTab === "library" && selectedFolderPath && (
          <button
            className="icon-btn"
            onClick={() => {
              setSelectedFolderPath(null);
              setMultiSelectMode(false);
              setSelectedPaths([]);
            }}
            title="Quay l\u1EA1i"
          >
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
              placeholder={"T\u00ECm video ho\u1EB7c th\u01B0 m\u1EE5c... (Ctrl+F)"}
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
            <span
              style={{ cursor: activeTab === "library" && !selectedFolderPath ? "pointer" : "default", display: "inline-block" }}
              title={activeTab === "library" && !selectedFolderPath ? "Nh\u1EA5n gi\u1EEF \u0111\u1EC3 m\u1EDF Kho B\u1EA3o M\u1EADt (Ctrl+Shift+V)" : undefined}
              onMouseDown={(e) => {
                if (activeTab !== "library" || selectedFolderPath) return;
                e.stopPropagation();
                if (longPressTimerRef.current) window.clearTimeout(longPressTimerRef.current);
                longPressTimerRef.current = window.setTimeout(() => {
                  setActiveTab("vault");
                }, 650);
              }}
              onMouseUp={() => {
                if (longPressTimerRef.current) {
                  window.clearTimeout(longPressTimerRef.current);
                  longPressTimerRef.current = null;
                }
              }}
              onMouseLeave={() => {
                if (longPressTimerRef.current) {
                  window.clearTimeout(longPressTimerRef.current);
                  longPressTimerRef.current = null;
                }
              }}
            >
              {headerTitle}
            </span>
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
                      startSec: findSavedPosSec(stateRef.current.positions, file)
                    });
                  }
                }}
              >
                <Play size={14} />
                <span>{"M\u1EDF file"}</span>
              </button>
              <button className="icon-btn" onClick={() => setSearchOpen(true)} title="T\u00ECm ki\u1EBFm (Ctrl+F)">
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

      {appToast && (
        <div
          className="optical-glass"
          style={{
            position: "fixed",
            top: 68,
            left: "50%",
            transform: "translateX(-50%)",
            padding: "7px 16px",
            borderRadius: 99,
            fontSize: 12.5,
            fontWeight: 600,
            zIndex: 130
          }}
        >
          {appToast}
        </div>
      )}

      {/* Main Content */}
      <div className="main-scroll">
        {activeTab === "library" && (
          <div>
            {!selectedFolderPath && !searchQuery && (
              <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", marginBottom: 14, flexWrap: "wrap", gap: 10 }}>
                <div className="segmented-bar">
                  <button className={`segmented-item ${libFilter === "folders" ? "active" : ""}`} onClick={() => { setLibFilter("folders"); setMultiSelectMode(false); setSelectedPaths([]); }}>
                    <Folder size={13} />
                    <span>{"Th\u01B0 m\u1EE5c"}</span>
                  </button>
                  <button className={`segmented-item ${libFilter === "watch_later" ? "active" : ""}`} onClick={() => { setLibFilter("watch_later"); setMultiSelectMode(false); setSelectedPaths([]); }}>
                    <Clock size={13} />
                    <span>{`Xem sau (${state.watchLater.length})`}</span>
                  </button>
                  <button className={`segmented-item ${libFilter === "history" ? "active" : ""}`} onClick={() => { setLibFilter("history"); setMultiSelectMode(false); setSelectedPaths([]); }}>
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

            {/* Continue Watching / Cinema Hero */}
            {!selectedFolderPath && !searchQuery && libFilter === "folders" && continueWatching.length > 0 && (
              isCinema ? (
                <div
                  className="cinema-hero"
                  onClick={() => openVideo(continueWatching[0].video, library.videos.filter((v) => v.folderPath === continueWatching[0].video.folderPath))}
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
                  <button
                    className="icon-btn danger"
                    style={{ position: "absolute", top: 12, right: 12, width: 28, height: 28, zIndex: 3, background: "rgba(0,0,0,0.62)", color: "#fff" }}
                    title="X\u00F3a m\u1EE5c Ti\u1EBFp t\u1EE5c xem n\u00E0y"
                    onClick={(e) => {
                      e.stopPropagation();
                      removeContinueWatching(continueWatching[0].video.path);
                    }}
                  >
                    <X size={13} />
                  </button>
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
                  <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", marginBottom: 8 }}>
                    <span style={{ fontSize: 13.5, fontWeight: 700 }}>{"Ti\u1EBFp t\u1EE5c xem"}</span>
                    <button className="pill-btn danger" style={{ height: 26, fontSize: 11, padding: "0 10px" }} onClick={clearAllContinueWatching}>
                      {"X\u00F3a t\u1EA5t c\u1EA3"}
                    </button>
                  </div>
                  <div style={{ display: "flex", gap: 12, overflowX: "auto", paddingBottom: 4 }}>
                    {continueWatching.map(({ video, progress }) => {
                      const pct = Math.round((progress.positionSec / progress.durationSec) * 100);
                      return (
                        <div
                          key={video.id}
                          className="folder-tile"
                          style={{ minWidth: 210, maxWidth: 210, position: "relative" }}
                          onClick={() => openVideo(video, library.videos.filter((v) => v.folderPath === video.folderPath))}
                        >
                          <VideoThumb
                            path={video.path}
                            modifiedMs={video.modifiedMs}
                            badgeText={`${pct}%`}
                            progressPercent={pct}
                            style={{ width: "100%", height: 108, borderRadius: 0 }}
                          />
                          <button
                            className="icon-btn danger"
                            style={{ position: "absolute", top: 6, right: 6, width: 24, height: 24, background: "rgba(0,0,0,0.62)", color: "#fff" }}
                            title="X\u00F3a kh\u1ECFi Ti\u1EBFp t\u1EE5c xem"
                            onClick={(e) => {
                              e.stopPropagation();
                              removeContinueWatching(video.path);
                            }}
                          >
                            <X size={12} />
                          </button>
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

            {/* FOLDERS SECTION */}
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
              /* VIDEO COLLECTION WITH MULTI-SELECT & CLEAR HISTORY */
              <div>
                <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 10, gap: 8, flexWrap: "wrap" }}>
                  <span className={isPro ? "mono" : ""} style={{ fontSize: 12.5, color: "var(--text-secondary)" }}>
                    {`${displayedVideos.length} video`}
                  </span>
                  <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
                    {!selectedFolderPath && libFilter === "watch_later" && state.watchLater.length > 0 && (
                      <button
                        className="pill-btn danger"
                        style={{ height: 30, fontSize: 11.5 }}
                        onClick={() => {
                          if (!window.confirm("X\u00F3a to\u00E0n b\u1ED9 danh s\u00E1ch Xem sau?")) return;
                          persistState({ ...state, watchLater: [] });
                          showToast("\u0110\u00E3 x\u00F3a danh s\u00E1ch Xem sau");
                        }}
                      >
                        <Trash2 size={13} />
                        <span>{"X\u00F3a t\u1EA5t c\u1EA3"}</span>
                      </button>
                    )}
                    {!selectedFolderPath && libFilter === "history" && state.history.length > 0 && (
                      <button
                        className="pill-btn danger"
                        style={{ height: 30, fontSize: 11.5 }}
                        onClick={() => {
                          if (!window.confirm("X\u00F3a to\u00E0n b\u1ED9 L\u1ECBch s\u1EED xem? (Kh\u00F4ng x\u00F3a file video g\u1ED1c)")) return;
                          persistState({ ...state, history: [] });
                          showToast("\u0110\u00E3 x\u00F3a L\u1ECBch s\u1EED xem");
                        }}
                      >
                        <Trash2 size={13} />
                        <span>{"X\u00F3a l\u1ECBch s\u1EED"}</span>
                      </button>
                    )}
                    {displayedVideos.length > 0 && (
                      <button
                        className={`pill-btn ${multiSelectMode ? "active" : ""}`}
                        style={{ height: 30, fontSize: 11.5 }}
                        onClick={() => {
                          if (multiSelectMode) {
                            setMultiSelectMode(false);
                            setSelectedPaths([]);
                          } else {
                            setMultiSelectMode(true);
                          }
                        }}
                      >
                        <CheckSquare size={13} />
                        <span>{multiSelectMode ? `H\u1EE7y ch\u1ECDn (${selectedPaths.length})` : "Ch\u1ECDn nhi\u1EC1u"}</span>
                      </button>
                    )}
                    {selectedFolderPath && (
                      <button
                        className="pill-btn"
                        style={{ height: 30, fontSize: 11.5 }}
                        onClick={() => {
                          setNewSubFolderName("");
                          setNewSubFolderOpen(true);
                        }}
                      >
                        <FolderPlus size={13} />
                        <span>{"T\u1EA1o th\u01B0 m\u1EE5c con"}</span>
                      </button>
                    )}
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
                </div>

                {isCinema ? (
                  <div className="video-grid">
                    {displayedVideos.map((v) => {
                      const saved = state.positions[v.path];
                      const pct = saved && saved.durationSec > 10 ? Math.round((saved.positionSec / saved.durationSec) * 100) : 0;
                      return (
                        <div
                          key={v.id}
                          className={`cinema-poster-card ${selectedPaths.includes(v.path) ? "selected-card" : ""}`}
                          onClick={(e) => handleVideoCardClick(e, v, displayedVideos)}
                        >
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
                          <div style={{ position: "absolute", top: 8, right: 8, display: "flex", gap: 5 }}>
                            {!selectedFolderPath && libFilter === "history" && (
                              <button
                                className="icon-btn danger"
                                style={{ width: 28, height: 28, background: "rgba(0,0,0,0.55)", color: "#fff" }}
                                title="X\u00F3a kh\u1ECFi l\u1ECBch s\u1EED"
                                onClick={(e) => {
                                  e.stopPropagation();
                                  removeHistoryItem(v.path);
                                }}
                              >
                                <X size={13} />
                              </button>
                            )}
                            <button
                              className="icon-btn"
                              style={{ width: 28, height: 28, background: "rgba(0,0,0,0.55)", color: "#fff" }}
                              title="T\u00F9y ch\u1ECDn t\u1EC7p"
                              onClick={(e) => {
                                e.stopPropagation();
                                setFileMenuVideo(v);
                                setShowRenameBox(false);
                                setFileDetails(null);
                              }}
                            >
                              <MoreVertical size={14} />
                            </button>
                          </div>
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
                        <div
                          key={v.id}
                          className={`folder-tile ${selectedPaths.includes(v.path) ? "selected-card" : ""}`}
                          onClick={(e) => handleVideoCardClick(e, v, displayedVideos)}
                        >
                          <VideoThumb
                            path={v.path}
                            modifiedMs={v.modifiedMs}
                            badgeText={v.extension}
                            progressPercent={pct}
                            style={{ width: "100%", aspectRatio: "16 / 9", borderRadius: 0 }}
                          />
                          <div style={{ padding: "9px 11px", display: "flex", alignItems: "center", gap: 6 }}>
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
                              style={{ width: 28, height: 28 }}
                              title="Xem sau"
                              onClick={(e) => {
                                e.stopPropagation();
                                toggleWatchLater(v.path);
                              }}
                            >
                              <Clock size={13} />
                            </button>
                            {!selectedFolderPath && libFilter === "history" && (
                              <button
                                className="icon-btn danger"
                                style={{ width: 28, height: 28 }}
                                title="X\u00F3a kh\u1ECFi l\u1ECBch s\u1EED"
                                onClick={(e) => {
                                  e.stopPropagation();
                                  removeHistoryItem(v.path);
                                }}
                              >
                                <X size={13} />
                              </button>
                            )}
                            <button
                              className="icon-btn"
                              style={{ width: 28, height: 28 }}
                              title="T\u00F9y ch\u1ECDn t\u1EC7p"
                              onClick={(e) => {
                                e.stopPropagation();
                                setFileMenuVideo(v);
                                setShowRenameBox(false);
                                setFileDetails(null);
                              }}
                            >
                              <MoreVertical size={13} />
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
                        <div
                          key={v.id}
                          className={`media-card ${selectedPaths.includes(v.path) ? "selected-card" : ""}`}
                          onClick={(e) => handleVideoCardClick(e, v, displayedVideos)}
                        >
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
                          {!selectedFolderPath && libFilter === "history" && (
                            <button
                              className="icon-btn danger"
                              title="X\u00F3a kh\u1ECFi l\u1ECBch s\u1EED"
                              onClick={(e) => {
                                e.stopPropagation();
                                removeHistoryItem(v.path);
                              }}
                            >
                              <X size={14} />
                            </button>
                          )}
                          <button
                            className="icon-btn"
                            title="T\u00F9y ch\u1ECDn t\u1EC7p"
                            onClick={(e) => {
                              e.stopPropagation();
                              setFileMenuVideo(v);
                              setShowRenameBox(false);
                              setFileDetails(null);
                            }}
                          >
                            <MoreVertical size={15} />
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

        {/* TAB 2: STREAM, IPTV M3U, KHO MẠNG & DOWNLOADER */}
        {activeTab === "stream" && (
          <StreamHub
            state={state}
            savedPos={streamPos}
            onPosChange={setStreamPos}
            downloadTasks={downloadTasks}
            isPro={isPro}
            onPersistState={persistState}
            onPlayStream={openStreamUrl}
            onPlayLocalPath={(path, title) => {
              setPlayerSession({
                title,
                target: path,
                playlist: [],
                index: -1,
                startSec: findSavedPosSec(stateRef.current.positions, path)
              });
            }}
            onRequestDownload={requestDownload}
            onRefreshDownloads={refreshDownloads}
          />
        )}

        {/* TAB 3: YOUTUBE PRO (yt-dlp + WebView2 Google Login + SponsorBlock) */}
        {activeTab === "youtube" && (
          <YouTubeHub
            state={state}
            ytDownloads={ytDownloads}
            isPro={isPro}
            onPersistState={persistState}
            onRecordYtHistory={(card) => { const cur = stateRef.current; persistState({ ...cur, ytHistory: [card, ...cur.ytHistory.filter((x) => x.id !== card.id)].slice(0, 60) }); }}
            onPlayResolved={(resolved) => openYouTubeResolved(resolved)}
            onPlayLocalPath={(path, title) => {
              setPlayerSession({
                title,
                target: path,
                playlist: [],
                index: -1,
                startSec: findSavedPosSec(stateRef.current.positions, path)
              });
            }}

            onRefreshYtDownloads={refreshYtDownloads}
          />
        )}

        {/* TAB 4 (HIDDEN): KHO BẢO MẬT (AES-256-GCM + DECOY PIN) */}
        {activeTab === "vault" && (
          <VaultView
            isPro={isPro}
            onPlayVaultVideo={(item: VaultItemView, allItems: VaultItemView[]) => {
              const playlist: DesktopVideoItem[] = allItems.map((it) => ({
                id: it.id,
                displayName: it.name,
                path: it.streamUrl,
                folder: "Vault",
                folderPath: "Vault",
                size: it.size,
                extension: it.extension,
                modifiedMs: it.addedAtMs
              }));
              const idx = playlist.findIndex((p) => p.id === item.id);
              setPlayerSession({
                title: item.name,
                target: item.streamUrl,
                playlist,
                index: idx >= 0 ? idx : 0,
                startSec: 0,
                isVault: true
              });
            }}
            onLibraryChanged={() => refreshLibrary(state.customFolders)}
            onClose={() => setActiveTab("library")}
          />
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
              <div style={{ fontWeight: 700, fontSize: 14 }}>{"Th\u01B0 m\u1EE5c qu\u00E9t & B\u1ED9 nh\u1EDB \u0111\u1EC7m"}</div>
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

              <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", paddingTop: 8, borderTop: "1px solid var(--card-border)", gap: 8, flexWrap: "wrap" }}>
                <span style={{ fontSize: 12.5, color: "var(--text-secondary)" }}>{"B\u1ED9 nh\u1EDB \u0111\u1EC7m \u1EA3nh thu nh\u1ECF (Thumbnail Cache)"}</span>
                <button
                  className="pill-btn"
                  style={{ height: 30, fontSize: 11.5 }}
                  onClick={async () => {
                    const freed = await invoke<number>("clear_thumbnail_cache").catch(() => 0); clearThumbFailureCache();
                    showToast(`\u0110\u00E3 d\u1ECDn ${formatBytes(freed)} cache Thumbnail`);
                  }}
                >
                  <Trash2 size={13} />
                  <span>{"D\u1ECDn cache Thumbnail"}</span>
                </button>
              </div>
            </div>

            {/* Thẻ Kho Bảo Mật (AES-256-GCM + Decoy PIN) */}
            <div className="media-card" style={{ justifyContent: "space-between", flexWrap: "wrap", gap: 10 }} onClick={() => setActiveTab("vault")}>
              <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
                <Shield size={18} color="var(--accent)" />
                <div>
                  <div style={{ fontWeight: 700, fontSize: 14 }}>{"Kho B\u1EA3o M\u1EADt (AES-256-GCM & Decoy PIN)"}</div>
                  <div style={{ fontSize: 11.5, color: "var(--text-secondary)" }}>
                    {"M\u1EDF nhanh: Nh\u1EA5n gi\u1EEF ch\u1EEF 'Video Player Pro' tr\u00EAn thanh ti\u00EAu \u0111\u1EC1 ho\u1EB7c b\u1EA5m Ctrl+Shift+V"}
                  </div>
                </div>
              </div>
              <button className="pill-btn active" style={{ height: 32 }}>{"M\u1EDF Kho"}</button>
            </div>

            {/* Local LAN Server Card */}
            <div className="media-card" style={{ flexDirection: "column", alignItems: "stretch", gap: 10, cursor: "default" }}>
              <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 8, flexWrap: "wrap" }}>
                <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
                  <Wifi size={18} color={lanStatus.running ? "#10B981" : "var(--accent)"} />
                  <div>
                    <div style={{ fontWeight: 700, fontSize: 14 }}>{"Local LAN Server (Chia s\u1EBB Wi-Fi v\u1EDBi Android)"}</div>
                    <div style={{ fontSize: 11.5, color: lanStatus.running ? "#10B981" : "var(--text-secondary)" }}>
                      {lanStatus.running
                        ? `\u0110ang ch\u1EA1y t\u1EA1i ${lanStatus.webUrl} (${lanStatus.videoCount} video)`
                        : "\u0110ang t\u1EAFt \u2022 B\u1EADt \u0111\u1EC3 xem phim t\u1EEB PC tr\u00EAn \u0111i\u1EC7n tho\u1EA1i c\u00F9ng m\u1EA1ng LAN"}
                    </div>
                  </div>
                </div>
                {lanStatus.running && <span className="badge-success">{"ONLINE"}</span>}
              </div>

              <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
                <span style={{ fontSize: 12.5 }}>{"C\u1ED5ng (Port):"}</span>
                <input
                  className="glass-input mono"
                  type="number"
                  min={1024}
                  max={65535}
                  disabled={lanStatus.running}
                  value={state.lanServerPort}
                  onChange={(e) => persistState({ ...state, lanServerPort: Math.max(1024, Math.min(65535, Number(e.target.value) || 8080)) })}
                  style={{ width: 96, height: 34 }}
                />

                {lanStatus.running ? (
                  <>
                    <button
                      className="pill-btn danger"
                      disabled={lanBusy}
                      onClick={async () => {
                        setLanBusy(true);
                        try {
                          const st = await invoke<LanServerStatus>("lan_stop_server");
                          setLanStatus(st);
                          showToast("\u0110\u00E3 d\u1EEBng Local LAN Server");
                        } finally {
                          setLanBusy(false);
                        }
                      }}
                    >
                      {"D\u1EEBng Server"}
                    </button>
                    <button
                      className="pill-btn"
                      disabled={lanBusy}
                      onClick={async () => {
                        setLanBusy(true);
                        try {
                          const st = await invoke<LanServerStatus>("lan_refresh_library", { customFolders: state.customFolders });
                          setLanStatus(st);
                          showToast(`\u0110\u00E3 c\u1EADp nh\u1EADt ${st.videoCount} video l\u00EAn LAN Server`);
                        } finally {
                          setLanBusy(false);
                        }
                      }}
                    >
                      <RefreshCw size={13} />
                      <span>{"L\u00E0m m\u1EDBi danh s\u00E1ch"}</span>
                    </button>
                  </>
                ) : (
                  <button
                    className="pill-btn active"
                    disabled={lanBusy}
                    onClick={async () => {
                      setLanBusy(true);
                      try {
                        const st = await invoke<LanServerStatus>("lan_start_server", {
                          port: state.lanServerPort,
                          customFolders: state.customFolders
                        });
                        setLanStatus(st);
                        showToast(`\u0110\u00E3 b\u1EADt LAN Server: ${st.webUrl}`);
                      } catch (e) {
                        showToast(`L\u1ED7i LAN Server: ${String(e)}`);
                      } finally {
                        setLanBusy(false);
                      }
                    }}
                  >
                    <Server size={14} />
                    <span>{lanBusy ? "\u0110ang kh\u1EDF\u0069 ch\u1EA1y..." : "B\u1EADt LAN Server"}</span>
                  </button>
                )}
              </div>

              {lanStatus.running && (
                <div style={{ display: "flex", flexDirection: "column", gap: 6, paddingTop: 6, borderTop: "1px solid var(--card-border)" }}>
                  <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 8 }}>
                    <span className="mono" style={{ fontSize: 12, color: "var(--accent)", wordBreak: "break-all" }}>
                      {`Web UI: ${lanStatus.webUrl}`}
                    </span>
                    <button
                      className="pill-btn"
                      style={{ height: 28, fontSize: 11.5 }}
                      onClick={() => {
                        navigator.clipboard?.writeText(lanStatus.webUrl);
                        showToast("\u0110\u00E3 ch\u00E9p \u0111\u1ECBa ch\u1EC9 Web LAN");
                      }}
                    >
                      <Copy size={12} />
                      <span>{"Copy Web"}</span>
                    </button>
                  </div>
                  <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 8 }}>
                    <span className="mono" style={{ fontSize: 12, color: "var(--text-secondary)", wordBreak: "break-all" }}>
                      {`Playlist Android M3U: ${lanStatus.m3uUrl}`}
                    </span>
                    <button
                      className="pill-btn active"
                      style={{ height: 28, fontSize: 11.5 }}
                      onClick={() => {
                        navigator.clipboard?.writeText(lanStatus.m3uUrl);
                        showToast("\u0110\u00E3 ch\u00E9p link M3U cho \u0111i\u1EC7n tho\u1EA1i Android");
                      }}
                    >
                      <Copy size={12} />
                      <span>{"Copy M3U"}</span>
                    </button>
                  </div>
                </div>
              )}
            </div>

            {/* OTA Updater Card */}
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
                <button className="pill-btn" style={{ height: 28, fontSize: 11.5 }} onClick={() => setShowOtaAdvanced(!showOtaAdvanced)}>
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

      {/* Video File Manager Modal */}
      {fileMenuVideo && (
        <div className="modal-backdrop" onClick={() => setFileMenuVideo(null)}>
          <div className="modal-card optical-glass" onClick={(e) => e.stopPropagation()}>
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 8 }}>
              <div style={{ fontWeight: 700, fontSize: 14, whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}>
                {fileMenuVideo.displayName}
              </div>
              <button className="icon-btn" style={{ width: 28, height: 28 }} onClick={() => setFileMenuVideo(null)}>
                <X size={14} />
              </button>
            </div>

            {showRenameBox ? (
              <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
                <input
                  autoFocus
                  className="glass-input"
                  value={fileRenameInput}
                  onChange={(e) => setFileRenameInput(e.target.value)}
                />
                <div style={{ display: "flex", justifyContent: "flex-end", gap: 8 }}>
                  <button className="pill-btn" onClick={() => setShowRenameBox(false)}>{"Quay l\u1EA1i"}</button>
                  <button
                    className="pill-btn active"
                    onClick={async () => {
                      try {
                        const newPath = await invoke<string>("fs_rename_file", {
                          oldPath: fileMenuVideo.path,
                          newName: fileRenameInput
                        });
                        migrateVideoPathInState(fileMenuVideo.path, newPath);
                        setFileMenuVideo(null);
                        refreshLibrary(state.customFolders);
                        showToast("\u0110\u00E3 \u0111\u1ED5i t\u00EAn t\u1EC7p th\u00E0nh c\u00F4ng");
                      } catch (e) {
                        showToast(`L\u1ED7i \u0111\u1ED5i t\u00EAn: ${String(e)}`);
                      }
                    }}
                  >
                    {"X\u00E1c nh\u1EADn \u0111\u1ED5i t\u00EAn"}
                  </button>
                </div>
              </div>
            ) : fileDetails ? (
              <div style={{ display: "flex", flexDirection: "column", gap: 6, fontSize: 12.5 }}>
                <div><strong>{"T\u00EAn: "}</strong>{fileDetails.fileName}</div>
                <div><strong>{"Dung l\u01B0\u1EE3ng: "}</strong>{formatBytes(fileDetails.size)}</div>
                <div><strong>{"\u0110\u1ECBnh d\u1EA1ng: "}</strong>{fileDetails.extension}</div>
                <div className="mono" style={{ fontSize: 11, color: "var(--text-secondary)", wordBreak: "break-all" }}>
                  {fileDetails.path}
                </div>
                <div style={{ display: "flex", justifyContent: "flex-end", marginTop: 6 }}>
                  <button className="pill-btn" onClick={() => setFileDetails(null)}>{"\u0110\u00F3ng chi ti\u1EBFt"}</button>
                </div>
              </div>
            ) : (
              <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
                <button
                  className="pill-btn"
                  style={{ justifyContent: "flex-start" }}
                  onClick={() => {
                    setFileRenameInput(fileMenuVideo.displayName);
                    setShowRenameBox(true);
                  }}
                >
                  <Edit3 size={14} />
                  <span>{"\u0110\u1ED5i t\u00EAn t\u1EC7p"}</span>
                </button>
                <button
                  className="pill-btn"
                  style={{ justifyContent: "flex-start" }}
                  onClick={async () => {
                    const dest = await invoke<string | null>("pick_folder");
                    if (!dest) return;
                    try {
                      const newPath = await invoke<string>("fs_move_file", { srcPath: fileMenuVideo.path, destDir: dest });
                      migrateVideoPathInState(fileMenuVideo.path, newPath);
                      setFileMenuVideo(null);
                      refreshLibrary(state.customFolders);
                      showToast("\u0110\u00E3 di chuy\u1EC3n t\u1EC7p");
                    } catch (e) {
                      showToast(`L\u1ED7i di chuy\u1EC3n: ${String(e)}`);
                    }
                  }}
                >
                  <FolderOpen size={14} />
                  <span>{"Di chuy\u1EC3n \u0111\u1EBFn th\u01B0 m\u1EE5c..."}</span>
                </button>
                <button
                  className="pill-btn"
                  style={{ justifyContent: "flex-start" }}
                  onClick={async () => {
                    const dest = await invoke<string | null>("pick_folder");
                    if (!dest) return;
                    try {
                      await invoke<string>("fs_copy_file", { srcPath: fileMenuVideo.path, destDir: dest });
                      setFileMenuVideo(null);
                      refreshLibrary(state.customFolders);
                      showToast("\u0110\u00E3 sao ch\u00E9p t\u1EC7p");
                    } catch (e) {
                      showToast(`L\u1ED7i sao ch\u00E9p: ${String(e)}`);
                    }
                  }}
                >
                  <Copy size={14} />
                  <span>{"Sao ch\u00E9p \u0111\u1EBFn th\u01B0 m\u1EE5c..."}</span>
                </button>
                <button
                  className="pill-btn"
                  style={{ justifyContent: "flex-start" }}
                  onClick={() => {
                    invoke("fs_reveal_in_explorer", { path: fileMenuVideo.path }).catch(() => {});
                    setFileMenuVideo(null);
                  }}
                >
                  <ExternalLink size={14} />
                  <span>{"M\u1EDF trong Windows Explorer"}</span>
                </button>
                <button
                  className="pill-btn"
                  style={{ justifyContent: "flex-start" }}
                  onClick={async () => {
                    try {
                      const det = await invoke<FileDetails>("fs_get_file_details", { path: fileMenuVideo.path });
                      setFileDetails(det);
                    } catch (e) {
                      showToast(`L\u1ED7i: ${String(e)}`);
                    }
                  }}
                >
                  <Info size={14} />
                  <span>{"Xem chi ti\u1EBFt t\u1EC7p"}</span>
                </button>
                <div style={{ display: "flex", gap: 8, marginTop: 4 }}>
                  <button
                    className="pill-btn danger"
                    style={{ flex: 1, justifyContent: "center" }}
                    onClick={async () => {
                      try {
                        await invoke("fs_delete_file", { path: fileMenuVideo.path, permanent: false });
                        migrateVideoPathInState(fileMenuVideo.path, null);
                        setFileMenuVideo(null);
                        refreshLibrary(state.customFolders);
                        showToast("\u0110\u00E3 chuy\u1EC3n v\u00E0o Th\u00F9ng r\u00E1c");
                      } catch (e) {
                        showToast(`L\u1ED7i x\u00F3a: ${String(e)}`);
                      }
                    }}
                  >
                    <Trash2 size={14} />
                    <span>{"X\u00F3a v\u00E0o Th\u00F9ng r\u00E1c"}</span>
                  </button>
                  <button
                    className="pill-btn danger"
                    style={{ justifyContent: "center" }}
                    onClick={async () => {
                      if (!window.confirm(`X\u00F3a v\u0129nh vi\u1EC5n "${fileMenuVideo.displayName}"? Kh\u00F4ng th\u1EC3 kh\u00F4i ph\u1EE5c.`)) return;
                      try {
                        await invoke("fs_delete_file", { path: fileMenuVideo.path, permanent: true });
                        migrateVideoPathInState(fileMenuVideo.path, null);
                        setFileMenuVideo(null);
                        refreshLibrary(state.customFolders);
                        showToast("\u0110\u00E3 x\u00F3a v\u0129nh vi\u1EC5n");
                      } catch (e) {
                        showToast(`L\u1ED7i x\u00F3a: ${String(e)}`);
                      }
                    }}
                  >
                    {"X\u00F3a v\u0129nh vi\u1EC5n"}
                  </button>
                </div>
              </div>
            )}
          </div>
        </div>
      )}

      {/* Create Subfolder Modal */}
      {newSubFolderOpen && selectedFolderPath && (
        <div className="modal-backdrop" onClick={() => setNewSubFolderOpen(false)}>
          <div className="modal-card optical-glass" onClick={(e) => e.stopPropagation()}>
            <div style={{ fontWeight: 700, fontSize: 15 }}>{"T\u1EA1o th\u01B0 m\u1EE5c con m\u1EDBi"}</div>
            <input
              autoFocus
              className="glass-input"
              value={newSubFolderName}
              onChange={(e) => setNewSubFolderName(e.target.value)}
              placeholder={"Nh\u1EADp t\u00EAn th\u01B0 m\u1EE5c..."}
            />
            <div style={{ display: "flex", justifyContent: "flex-end", gap: 8 }}>
              <button className="pill-btn" onClick={() => setNewSubFolderOpen(false)}>{"H\u1EE7y"}</button>
              <button
                className="pill-btn active"
                onClick={async () => {
                  try {
                    await invoke<string>("fs_create_folder", {
                      parentDir: selectedFolderPath,
                      folderName: newSubFolderName
                    });
                    setNewSubFolderOpen(false);
                    showToast("\u0110\u00E3 t\u1EA1o th\u01B0 m\u1EE5c con");
                  } catch (e) {
                    showToast(`L\u1ED7i: ${String(e)}`);
                  }
                }}
              >
                {"T\u1EA1o"}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Multi-Select Floating Action Bar */}
      {activeTab === "library" && multiSelectMode && selectedPaths.length > 0 && (
        <div className="multiselect-bar optical-glass">
          <span className="badge">{`\u0110\u00E3 ch\u1ECDn ${selectedPaths.length}`}</span>
          <button
            className="pill-btn"
            style={{ height: 30, fontSize: 11.5 }}
            onClick={() => setSelectedPaths(displayedVideos.map((v) => v.path))}
          >
            {"Ch\u1ECDn t\u1EA5t c\u1EA3"}
          </button>
          <button
            className="pill-btn"
            style={{ height: 30, fontSize: 11.5 }}
            onClick={() => {
              const merged = Array.from(new Set([...selectedPaths, ...state.watchLater]));
              persistState({ ...state, watchLater: merged });
              setMultiSelectMode(false);
              setSelectedPaths([]);
              showToast(`\u0110\u00E3 th\u00EAm ${selectedPaths.length} video v\u00E0o Xem sau`);
            }}
          >
            <Clock size={13} />
            <span>{"Xem sau"}</span>
          </button>
          <button
            className="pill-btn"
            style={{ height: 30, fontSize: 11.5 }}
            onClick={async () => {
              const dest = await invoke<string | null>("pick_folder");
              if (!dest) return;
              let okCount = 0;
              for (const p of selectedPaths) {
                try {
                  const np = await invoke<string>("fs_move_file", { srcPath: p, destDir: dest });
                  migrateVideoPathInState(p, np);
                  okCount++;
                } catch {}
              }
              setMultiSelectMode(false);
              setSelectedPaths([]);
              refreshLibrary(state.customFolders);
              showToast(`\u0110\u00E3 di chuy\u1EC3n ${okCount} video`);
            }}
          >
            <FolderOpen size={13} />
            <span>{"Di chuy\u1EC3n"}</span>
          </button>
          <button
            className="pill-btn"
            style={{ height: 30, fontSize: 11.5 }}
            onClick={async () => {
              const dest = await invoke<string | null>("pick_folder");
              if (!dest) return;
              let okCount = 0;
              for (const p of selectedPaths) {
                try {
                  await invoke<string>("fs_copy_file", { srcPath: p, destDir: dest });
                  okCount++;
                } catch {}
              }
              setMultiSelectMode(false);
              setSelectedPaths([]);
              refreshLibrary(state.customFolders);
              showToast(`\u0110\u00E3 sao ch\u00E9p ${okCount} video`);
            }}
          >
            <Copy size={13} />
            <span>{"Sao ch\u00E9p"}</span>
          </button>
          <button
            className="pill-btn danger"
            style={{ height: 30, fontSize: 11.5 }}
            onClick={async () => {
              if (!window.confirm(`Chuy\u1EC3n ${selectedPaths.length} video v\u00E0o Th\u00F9ng r\u00E1c?`)) return;
              let okCount = 0;
              for (const p of selectedPaths) {
                try {
                  await invoke("fs_delete_file", { path: p, permanent: false });
                  migrateVideoPathInState(p, null);
                  okCount++;
                } catch {}
              }
              setMultiSelectMode(false);
              setSelectedPaths([]);
              refreshLibrary(state.customFolders);
              showToast(`\u0110\u00E3 chuy\u1EC3n ${okCount} video v\u00E0o Th\u00F9ng r\u00E1c`);
            }}
          >
            <Trash2 size={13} />
            <span>{"X\u00F3a"}</span>
          </button>
          <button
            className="icon-btn"
            style={{ width: 28, height: 28 }}
            onClick={() => {
              setMultiSelectMode(false);
              setSelectedPaths([]);
            }}
          >
            <X size={13} />
          </button>
        </div>
      )}

      {/* Floating Bottom Dock */}
      <div className="floating-dock optical-glass">
        <button className={`dock-item ${activeTab === "library" ? "active" : ""}`} onClick={() => { if (activeTab === "vault") invoke("vault_lock").catch(() => {}); setActiveTab("library"); }}>
          <Film size={16} />
          <span>{"Th\u01B0 vi\u1EC7n"}</span>
        </button>
        <button className={`dock-item ${activeTab === "stream" ? "active" : ""}`} onClick={() => { if (activeTab === "vault") invoke("vault_lock").catch(() => {}); setActiveTab("stream"); }}>
          <Globe size={16} />
          <span>{"Stream"}</span>
          {activeDlCount > 0 && <span className="dock-badge">{activeDlCount}</span>}
        </button>
        <button className={`dock-item ${activeTab === "youtube" ? "active" : ""}`} onClick={() => { if (activeTab === "vault") invoke("vault_lock").catch(() => {}); setActiveTab("youtube"); }}>
          <Youtube size={16} />
          <span>{"YouTube"}</span>
          {activeYtDlCount > 0 && <span className="dock-badge">{activeYtDlCount}</span>}
        </button>
        <button className={`dock-item ${activeTab === "settings" ? "active" : ""}`} onClick={() => { if (activeTab === "vault") invoke("vault_lock").catch(() => {}); setActiveTab("settings"); }}>
          <Settings size={16} />
          <span>{"C\u00E0i \u0111\u1EB7t"}</span>
        </button>
      </div>
    </div>
  );
};