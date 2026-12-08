import React, { useEffect, useMemo, useRef, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import {
  CheckCircle2,
  Cloud,
  Download,
  Edit3,
  ExternalLink,
  FolderOpen,
  Globe,
  Pin,
  Play,
  RefreshCw,
  Search,
  Trash2,
  Tv,
  Upload,
  X
} from "lucide-react";
import {
  AppPersistedState,
  DuplicateCheckResult,
  IptvChannel,
  M3uFileLoadResult,
  M3uSource,
  StreamDownloadTask,
  StreamEntry,
  StreamNavPos
} from "../types";
import { formatSec } from "./SeekBar";
import { CloudHub } from "./CloudHub";

interface StreamHubProps {
  state: AppPersistedState;
  savedPos: StreamNavPos | null;
  onPosChange: (pos: StreamNavPos) => void;
  downloadTasks: StreamDownloadTask[];
  isPro: boolean;
  onPersistState: (next: AppPersistedState) => void;
  onPlayStream: (url: string, title: string, group?: string) => void;
  onPlayLocalPath: (path: string, title: string) => void;
  onRequestDownload: (url: string, title: string, mode?: "rename" | "overwrite") => Promise<void>;
  onRefreshDownloads: () => void;
}

type StreamSubTab = "history" | "iptv" | "cloud" | "downloads";

function formatBytes(bytes: number): string {
  if (!bytes || bytes <= 0) return "0 MB";
  const mb = bytes / (1024 * 1024);
  return mb >= 1024 ? `${(mb / 1024).toFixed(2)} GB` : `${mb.toFixed(1)} MB`;
}

export const StreamHub: React.FC<StreamHubProps> = ({
  state,
  savedPos,
  onPosChange,
  downloadTasks,
  isPro,
  onPersistState,
  onPlayStream,
  onPlayLocalPath,
  onRequestDownload,
  onRefreshDownloads
}) => {
  const [subTab, setSubTab] = useState<StreamSubTab>(savedPos?.subTab ?? "history");
  const [urlInput, setUrlInput] = useState("");
  const [titleInput, setTitleInput] = useState("");
  const [historySearch, setHistorySearch] = useState(savedPos?.historySearch ?? "");
  const [statusMsg, setStatusMsg] = useState<string | null>(null);

  // Rename stream modal
  const [renamingEntry, setRenamingEntry] = useState<StreamEntry | null>(null);
  const [renameText, setRenameText] = useState("");

  // IPTV M3U state
  const [m3uUrlInput, setM3uUrlInput] = useState("");
  const [m3uNameInput, setM3uNameInput] = useState("");
  const [m3uLoading, setM3uLoading] = useState(false);
  const [activeM3uId, setActiveM3uId] = useState<string | null>(savedPos?.activeM3uId ?? null);
  const [iptvChannels, setIptvChannels] = useState<IptvChannel[]>([]);
  const [iptvGroup, setIptvGroup] = useState<string>(savedPos?.iptvGroup ?? "ALL");
  const [iptvSearch, setIptvSearch] = useState(savedPos?.iptvSearch ?? "");

  // Giu vi tri kho Stream khi thoat kenh: PlayerView mo len thi App unmount
  // StreamHub nen moi state cuc bo deu mat. Luu vi tri len App (song qua luc
  // unmount), luc mount lai thi khoi phuc tu savedPos (chi trong phien lam viec).
  const lastPlayedUrlRef = useRef<string | null>(savedPos?.lastPlayedUrl ?? null);
  const scrollYRef = useRef<number>(savedPos?.scrollY ?? 0);
  const scrollRestoredRef = useRef(false);
  // CHU Y: cua so chinh KHONG cuon (html/body overflow hidden); noi dung tab
  // cuon trong div .main-scroll (app.css) nen phai doc/ghi scrollTop cua no,
  // window.scrollY luon = 0 va window.scrollTo khong co tac dung o day.
  const readScrollY = () => {
    if (typeof document === "undefined") return 0;
    const sc = document.querySelector<HTMLElement>(".main-scroll");
    return sc ? sc.scrollTop : 0;
  };
  const savePos = (next?: { lastPlayedUrl?: string | null; scrollY?: number }) => {
    if (next && "lastPlayedUrl" in next) lastPlayedUrlRef.current = next.lastPlayedUrl ?? null;
    if (next && typeof next.scrollY === "number") scrollYRef.current = next.scrollY;
    onPosChange({
      subTab,
      activeM3uId,
      iptvGroup,
      iptvSearch,
      historySearch,
      lastPlayedUrl: lastPlayedUrlRef.current,
      scrollY: scrollYRef.current
    });
  };
  const playStream = (url: string, title: string, group?: string) => {
    savePos({ scrollY: readScrollY() });
    onPlayStream(url, title, group);
  };
  const playIptv = (ch: IptvChannel) => {
    savePos({ lastPlayedUrl: ch.url, scrollY: readScrollY() });
    onPlayStream(ch.url, ch.name, ch.group);
  };
  // Luu lien tuc moi khi doi muc/kho/nhom/tim kiem (ca khi doi tab ma khong phat).
  useEffect(() => {
    savePos();
  }, [subTab, activeM3uId, iptvGroup, iptvSearch, historySearch]);

  // 2-Layer duplicate warning modal
  const [dupModal, setDupModal] = useState<{
    url: string;
    title: string;
    check: DuplicateCheckResult;
  } | null>(null);

  const flashMsg = (msg: string) => {
    setStatusMsg(msg);
    window.setTimeout(() => setStatusMsg((prev) => (prev === msg ? null : prev)), 3200);
  };

  const activeDlCount = useMemo(
    () => downloadTasks.filter((t) => t.status === "downloading").length,
    [downloadTasks]
  );

  const triggerDownloadWithCheck = async (rawUrl: string, rawTitle: string) => {
    const url = rawUrl.trim();
    if (!url) return;
    const title = rawTitle.trim() || url;
    const known = state.downloadedStreams[url]?.filePath ?? null;
    try {
      const check = await invoke<DuplicateCheckResult>("stream_check_duplicate", {
        url,
        title,
        knownPath: known
      });
      if (check.isDuplicate) {
        setDupModal({ url, title, check });
        return;
      }
      await onRequestDownload(url, title, "rename");
      setSubTab("downloads");
      flashMsg("\u0110\u00E3 th\u00EAm v\u00E0o h\u00E0ng \u0111\u1EE3i t\u1EA3i xu\u1ED1ng");
    } catch (e) {
      flashMsg(`L\u1ED7i t\u1EA3i xu\u1ED1ng: ${String(e)}`);
    }
  };

  const sortedHistory = useMemo(() => {
    let list = [...state.streamHistory];
    if (historySearch.trim()) {
      const q = historySearch.toLowerCase();
      list = list.filter(
        (x) =>
          x.title.toLowerCase().includes(q) ||
          x.url.toLowerCase().includes(q) ||
          (x.group && x.group.toLowerCase().includes(q))
      );
    }
    return list.sort((a, b) => {
      if (a.pinned !== b.pinned) return a.pinned ? -1 : 1;
      return (b.lastPlayedAtMs || b.addedAtMs) - (a.lastPlayedAtMs || a.addedAtMs);
    });
  }, [state.streamHistory, historySearch]);

  const iptvGroups = useMemo(() => {
    const set = new Set<string>();
    iptvChannels.forEach((c) => set.add(c.group || "Chung"));
    return ["ALL", ...Array.from(set).sort((a, b) => a.localeCompare(b))];
  }, [iptvChannels]);

  const filteredChannels = useMemo(() => {
    let list = iptvChannels;
    if (iptvGroup !== "ALL") {
      list = list.filter((c) => (c.group || "Chung") === iptvGroup);
    }
    if (iptvSearch.trim()) {
      const q = iptvSearch.toLowerCase();
      list = list.filter(
        (c) => c.name.toLowerCase().includes(q) || c.group.toLowerCase().includes(q)
      );
    }
    return list;
  }, [iptvChannels, iptvGroup, iptvSearch]);

  const loadM3uSource = async (src: M3uSource, opts?: { quiet?: boolean }) => {
    setM3uLoading(true);
    try {
      const channels =
        src.sourceType === "file"
          ? await invoke<IptvChannel[]>("stream_parse_m3u_file", { path: src.location })
          : await invoke<IptvChannel[]>("stream_fetch_m3u_url", { url: src.location });
      setActiveM3uId(src.id);
      setIptvChannels(channels);
      if (!opts?.quiet) setIptvGroup("ALL");
      if (!opts?.quiet) {
        const updatedSources = state.m3uSources.map((s) =>
          s.id === src.id ? { ...s, channelCount: channels.length, updatedAtMs: Date.now() } : s
        );
        onPersistState({ ...state, m3uSources: updatedSources });
        flashMsg(`\u0110\u00E3 n\u1EA1p ${channels.length} k\u00EAnh t\u1EEB "${src.name}"`);
      }
    } catch (e) {
      flashMsg(`L\u1ED7i n\u1EA1p M3U: ${String(e)}`);
    } finally {
      setM3uLoading(false);
    }
  };

  // Mo lai kho IPTV da chon khi can (sau khi mount lai): nap kenh nhung khong
  // doi nhom/tim kiem da luu, khong bao flash, khong ghi lai so kenh.
  useEffect(() => {
    if (subTab !== "iptv" || !activeM3uId || iptvChannels.length > 0 || m3uLoading) return;
    const src = state.m3uSources.find((s) => s.id === activeM3uId);
    if (src) loadM3uSource(src, { quiet: true });
  }, [subTab, activeM3uId]);
  // Sau khi nap xong kenh: cuon lai dung vi tri cu, dua kenh vua xem vao tam nhin.
  useEffect(() => {
    if (scrollRestoredRef.current) return;
    if (savedPos?.subTab !== "iptv" || iptvChannels.length === 0) return;
    scrollRestoredRef.current = true;
    if (typeof document !== "undefined" && savedPos.scrollY > 0) {
      const sc = document.querySelector<HTMLElement>(".main-scroll");
      if (sc) sc.scrollTop = savedPos.scrollY;
    }
    if (savedPos.lastPlayedUrl) {
      const cards = document.querySelectorAll("[data-ch-url]");
      for (let i = 0; i < cards.length; i++) {
        if (cards[i].getAttribute("data-ch-url") === savedPos.lastPlayedUrl) {
          cards[i].scrollIntoView({ block: "nearest" });
          break;
        }
      }
    }
  }, [iptvChannels]);

  const addM3uFromUrl = async () => {
    const u = m3uUrlInput.trim();
    if (!u) return;
    setM3uLoading(true);
    try {
      const channels = await invoke<IptvChannel[]>("stream_fetch_m3u_url", { url: u });
      const name = m3uNameInput.trim() || u.split("/").pop()?.split("?")[0] || "IPTV Playlist";
      const existing = state.m3uSources.find((s) => s.location === u);
      const entry: M3uSource = existing
        ? { ...existing, name, channelCount: channels.length, updatedAtMs: Date.now() }
        : {
            id: `m3u_${Date.now()}`,
            name,
            sourceType: "url",
            location: u,
            channelCount: channels.length,
            updatedAtMs: Date.now()
          };
      const nextSources = [entry, ...state.m3uSources.filter((s) => s.id !== entry.id)];
      onPersistState({ ...state, m3uSources: nextSources });
      setActiveM3uId(entry.id);
      setIptvChannels(channels);
      setIptvGroup("ALL");
      setM3uUrlInput("");
      setM3uNameInput("");
      flashMsg(`\u0110\u00E3 th\u00EAm ${channels.length} k\u00EAnh IPTV`);
    } catch (e) {
      flashMsg(`L\u1ED7i n\u1EA1p URL M3U: ${String(e)}`);
    } finally {
      setM3uLoading(false);
    }
  };

  const addM3uFromFile = async () => {
    setM3uLoading(true);
    try {
      const res = await invoke<M3uFileLoadResult | null>("stream_pick_and_parse_m3u");
      if (!res) return;
      const existing = state.m3uSources.find((s) => s.location === res.path);
      const entry: M3uSource = existing
        ? { ...existing, channelCount: res.channels.length, updatedAtMs: Date.now() }
        : {
            id: `m3u_${Date.now()}`,
            name: res.fileName,
            sourceType: "file",
            location: res.path,
            channelCount: res.channels.length,
            updatedAtMs: Date.now()
          };
      const nextSources = [entry, ...state.m3uSources.filter((s) => s.id !== entry.id)];
      onPersistState({ ...state, m3uSources: nextSources });
      setActiveM3uId(entry.id);
      setIptvChannels(res.channels);
      setIptvGroup("ALL");
      flashMsg(`\u0110\u00E3 m\u1EDF ${res.channels.length} k\u00EAnh t\u1EEB ${res.fileName}`);
    } catch (e) {
      flashMsg(`L\u1ED7i \u0111\u1ECDc t\u1EC7p M3U: ${String(e)}`);
    } finally {
      setM3uLoading(false);
    }
  };

  const exportStreamJson = async () => {
    const payload = JSON.stringify(
      {
        version: 1,
        exportedAt: Date.now(),
        streamHistory: state.streamHistory,
        m3uSources: state.m3uSources
      },
      null,
      2
    );
    try {
      const saved = await invoke<string | null>("stream_export_json", {
        defaultName: "VideoPlayerPro_Streams.json",
        jsonContent: payload
      });
      if (saved) flashMsg(`\u0110\u00E3 xu\u1EA5t sao l\u01B0u: ${saved.split("\\").pop()}`);
    } catch (e) {
      flashMsg(`L\u1ED7i xu\u1EA5t JSON: ${String(e)}`);
    }
  };

  const importStreamJson = async () => {
    try {
      const raw = await invoke<string | null>("stream_import_json");
      if (!raw) return;
      const parsed = JSON.parse(raw) as { streamHistory?: StreamEntry[]; m3uSources?: M3uSource[] };
      const incomingHistory = Array.isArray(parsed.streamHistory) ? parsed.streamHistory : [];
      const incomingM3u = Array.isArray(parsed.m3uSources) ? parsed.m3uSources : [];

      const historyMap = new Map<string, StreamEntry>();
      state.streamHistory.forEach((h) => historyMap.set(h.url, h));
      incomingHistory.forEach((h) => {
        if (h.url) historyMap.set(h.url, h);
      });

      const m3uMap = new Map<string, M3uSource>();
      state.m3uSources.forEach((m) => m3uMap.set(m.location, m));
      incomingM3u.forEach((m) => {
        if (m.location) m3uMap.set(m.location, m);
      });

      onPersistState({
        ...state,
        streamHistory: Array.from(historyMap.values()),
        m3uSources: Array.from(m3uMap.values())
      });
      flashMsg(`\u0110\u00E3 nh\u1EADp ${incomingHistory.length} link & ${incomingM3u.length} ngu\u1ED3n M3U`);
    } catch (e) {
      flashMsg(`T\u1EC7p JSON kh\u00F4ng h\u1EE3p l\u1EC7: ${String(e)}`);
    }
  };

  return (
    <div style={{ maxWidth: 960, margin: "0 auto", display: "flex", flexDirection: "column", gap: 14 }}>
      {/* Sub-tab header */}
      <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", flexWrap: "wrap", gap: 10 }}>
        <div className="segmented-bar">
          <button className={`segmented-item ${subTab === "history" ? "active" : ""}`} onClick={() => setSubTab("history")}>
            <Globe size={13} />
            <span>{`L\u1ECBch s\u1EED & URL (${state.streamHistory.length})`}</span>
          </button>
          <button className={`segmented-item ${subTab === "iptv" ? "active" : ""}`} onClick={() => setSubTab("iptv")}>
            <Tv size={13} />
            <span>{`IPTV M3U (${state.m3uSources.length})`}</span>
          </button>
          <button className={`segmented-item ${subTab === "cloud" ? "active" : ""}`} onClick={() => setSubTab("cloud")}>
            <Cloud size={13} />
            <span>{`Kho M\u1EA1ng (${state.cloudAccounts.length})`}</span>
          </button>
          <button className={`segmented-item ${subTab === "downloads" ? "active" : ""}`} onClick={() => setSubTab("downloads")}>
            <Download size={13} />
            <span>{`T\u1EA3i xu\u1ED1ng${activeDlCount > 0 ? ` (${activeDlCount})` : ""}`}</span>
          </button>
        </div>

        {statusMsg && <span className="badge">{statusMsg}</span>}
      </div>

      {/* ===================== SUB-TAB 1: URL & HISTORY ===================== */}
      {subTab === "history" && (
        <div style={{ display: "flex", flexDirection: "column", gap: 12 }}>
          <div className="media-card" style={{ flexDirection: "column", alignItems: "stretch", gap: 10, cursor: "default" }}>
            <div style={{ fontWeight: 700, fontSize: 14 }}>{"Ph\u00E1t ho\u1EB7c T\u1EA3i lu\u1ED3ng Stream (MP4, MKV, HLS .m3u8)"}</div>
            <div style={{ display: "grid", gridTemplateColumns: "2fr 1fr", gap: 8 }}>
              <input
                className="glass-input"
                value={urlInput}
                onChange={(e) => setUrlInput(e.target.value)}
                placeholder={"D\u00E1n URL video / lu\u1ED3ng .m3u8 (https://...)"}
              />
              <input
                className="glass-input"
                value={titleInput}
                onChange={(e) => setTitleInput(e.target.value)}
                placeholder={"T\u00EAn g\u1EE3i nh\u1EDB (t\u00F9y ch\u1ECDn)"}
              />
            </div>
            <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
              <button
                className="pill-btn active"
                style={{ flex: 1, justifyContent: "center", height: 36 }}
                onClick={() => {
                  const u = urlInput.trim();
                  if (!u) return;
                  playStream(u, titleInput.trim() || u);
                  setUrlInput("");
                  setTitleInput("");
                }}
              >
                <Play size={14} />
                <span>{"Ph\u00E1t ngay"}</span>
              </button>
              <button
                className="pill-btn"
                style={{ flex: 1, justifyContent: "center", height: 36 }}
                onClick={() => triggerDownloadWithCheck(urlInput, titleInput)}
              >
                <Download size={14} />
                <span>{"T\u1EA3i v\u1EC1 m\u00E1y"}</span>
              </button>
            </div>
          </div>

          {/* Search + History Limit + Backup/Restore */}
          <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
            <div style={{ position: "relative", flex: 1, minWidth: 200 }}>
              <Search size={14} style={{ position: "absolute", left: 11, top: "50%", transform: "translateY(-50%)", color: "var(--text-secondary)" }} />
              <input
                className="glass-input"
                style={{ height: 34, paddingLeft: 32 }}
                value={historySearch}
                onChange={(e) => setHistorySearch(e.target.value)}
                placeholder={"T\u00ECm trong l\u1ECBch s\u1EED Stream..."}
              />
            </div>

            <select
              className="glass-select"
              value={state.streamHistoryLimit}
              onChange={(e) => {
                const limit = Number(e.target.value);
                let trimmed = [...state.streamHistory];
                if (limit > 0) {
                  const pinned = trimmed.filter((x) => x.pinned);
                  const unpinned = trimmed.filter((x) => !x.pinned).slice(0, limit);
                  trimmed = [...pinned, ...unpinned];
                }
                onPersistState({ ...state, streamHistoryLimit: limit, streamHistory: trimmed });
              }}
              title="Gi\u1EDBi h\u1EA1n l\u01B0u l\u1ECBch s\u1EED"
            >
              <option value={100}>{"L\u01B0u t\u1ED1i \u0111a 100"}</option>
              <option value={500}>{"L\u01B0u t\u1ED1i \u0111a 500"}</option>
              <option value={1000}>{"L\u01B0u t\u1ED1i \u0111a 1.000"}</option>
              <option value={0}>{"Kh\u00F4ng gi\u1EDBi h\u1EA1n"}</option>
            </select>

            <button className="pill-btn" onClick={exportStreamJson} title="Sao l\u01B0u JSON">
              <Download size={13} />
              <span>{"Xu\u1EA5t JSON"}</span>
            </button>
            <button className="pill-btn" onClick={importStreamJson} title="Kh\u00F4i ph\u1EE5c JSON">
              <Upload size={13} />
              <span>{"Nh\u1EADp JSON"}</span>
            </button>
            {state.streamHistory.length > 0 && (
              <button
                className="pill-btn danger"
                title="X\u00F3a l\u1ECBch s\u1EED Stream"
                onClick={() => {
                  const hasPinned = state.streamHistory.some((x) => x.pinned);
                  const msg = hasPinned
                    ? "X\u00F3a to\u00E0n b\u1ED9 l\u1ECBch s\u1EED Stream ch\u01B0a ghim? (C\u00E1c m\u1EE5c \u0111\u00E3 Ghim s\u1EBD \u0111\u01B0\u1EE3c gi\u1EEF l\u1EA1i)"
                    : "X\u00F3a to\u00E0n b\u1ED9 l\u1ECBch s\u1EED Stream?";
                  if (!window.confirm(msg)) return;
                  const kept = hasPinned ? state.streamHistory.filter((x) => x.pinned) : [];
                  onPersistState({ ...state, streamHistory: kept });
                  flashMsg("\u0110\u00E3 d\u1ECDn s\u1EA1ch l\u1ECBch s\u1EED Stream");
                }}
              >
                <Trash2 size={13} />
                <span>{"X\u00F3a l\u1ECBch s\u1EED"}</span>
              </button>
            )}
          </div>

          {/* Stream History List */}
          {sortedHistory.length === 0 ? (
            <div className="media-card" style={{ justifyContent: "center", padding: 30, color: "var(--text-secondary)", cursor: "default" }}>
              {"Ch\u01B0a c\u00F3 li\u00EAn k\u1EBFt Stream n\u00E0o \u0111\u01B0\u1EE3c l\u01B0u."}
            </div>
          ) : (
            <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
              {sortedHistory.map((item) => {
                const prog = state.positions[item.url];
                const pct = prog && prog.durationSec > 10 ? Math.round((prog.positionSec / prog.durationSec) * 100) : 0;
                const dlRec = state.downloadedStreams[item.url];
                return (
                  <div
                    key={item.id}
                    className="media-card"
                    onClick={() => playStream(item.url, item.title, item.group)}
                  >
                    <div className={`icon-btn ${item.pinned ? "active" : ""}`} style={{ width: 38, height: 38, flexShrink: 0 }}>
                      <Play size={16} />
                    </div>
                    <div style={{ flex: 1, minWidth: 0 }}>
                      <div style={{ display: "flex", alignItems: "center", gap: 6, flexWrap: "wrap" }}>
                        <span style={{ fontWeight: 600, fontSize: 13.5, whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis", maxWidth: 420 }}>
                          {item.title}
                        </span>
                        {item.pinned && <span className="badge">{"Ghim"}</span>}
                        {dlRec && (
                          <span
                            className="badge-success"
                            title={`\u0110\u00E3 t\u1EA3i: ${dlRec.filePath}`}
                            onClick={(e) => {
                              e.stopPropagation();
                              onPlayLocalPath(dlRec.filePath, dlRec.fileName || item.title);
                            }}
                          >
                            <CheckCircle2 size={11} />
                            <span>{"\u0110\u00E3 t\u1EA3i"}</span>
                          </span>
                        )}
                      </div>
                      <div className={isPro ? "mono" : ""} style={{ fontSize: 11.5, color: "var(--text-secondary)", whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis", marginTop: 2 }}>
                        {item.url}
                      </div>
                      {pct > 0 && prog && (
                        <div style={{ display: "flex", alignItems: "center", gap: 8, marginTop: 4 }}>
                          <div style={{ flex: 1, maxWidth: 220, height: 3, background: "rgba(148,163,184,0.22)", borderRadius: 99 }}>
                            <div style={{ width: `${pct}%`, height: "100%", background: "var(--accent)", borderRadius: 99 }} />
                          </div>
                          <span className="mono" style={{ fontSize: 10.5, color: "var(--accent)" }}>
                            {`${formatSec(prog.positionSec)} / ${formatSec(prog.durationSec)}`}
                          </span>
                        </div>
                      )}
                    </div>

                    <div style={{ display: "flex", gap: 5 }} onClick={(e) => e.stopPropagation()}>
                      <button
                        className="icon-btn"
                        title="T\u1EA3i v\u1EC1"
                        onClick={() => triggerDownloadWithCheck(item.url, item.title)}
                      >
                        <Download size={14} />
                      </button>
                      <button
                        className={`icon-btn ${item.pinned ? "active" : ""}`}
                        title={item.pinned ? "B\u1ECF ghim" : "Ghim l\u00EAn \u0111\u1EA7u"}
                        onClick={() => {
                          const next = state.streamHistory.map((h) =>
                            h.id === item.id ? { ...h, pinned: !h.pinned } : h
                          );
                          onPersistState({ ...state, streamHistory: next });
                        }}
                      >
                        <Pin size={14} />
                      </button>
                      <button
                        className="icon-btn"
                        title="\u0110\u1ED5i t\u00EAn"
                        onClick={() => {
                          setRenamingEntry(item);
                          setRenameText(item.title);
                        }}
                      >
                        <Edit3 size={14} />
                      </button>
                      <button
                        className="icon-btn danger"
                        title="X\u00F3a kh\u1ECFi l\u1ECBch s\u1EED"
                        onClick={() => {
                          onPersistState({
                            ...state,
                            streamHistory: state.streamHistory.filter((h) => h.id !== item.id)
                          });
                        }}
                      >
                        <Trash2 size={14} />
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      )}

      {/* ===================== SUB-TAB 2: IPTV M3U ===================== */}
      {subTab === "iptv" && (
        <div style={{ display: "flex", flexDirection: "column", gap: 12 }}>
          <div className="media-card" style={{ flexDirection: "column", alignItems: "stretch", gap: 10, cursor: "default" }}>
            <div style={{ fontWeight: 700, fontSize: 14 }}>{"Ngu\u1ED3n danh s\u00E1ch k\u00EAnh IPTV (.m3u / .m3u8)"}</div>
            <div style={{ display: "grid", gridTemplateColumns: "2fr 1fr", gap: 8 }}>
              <input
                className="glass-input"
                value={m3uUrlInput}
                onChange={(e) => setM3uUrlInput(e.target.value)}
                placeholder={"URL danh s\u00E1ch M3U (https://.../playlist.m3u)"}
              />
              <input
                className="glass-input"
                value={m3uNameInput}
                onChange={(e) => setM3uNameInput(e.target.value)}
                placeholder={"T\u00EAn danh s\u00E1ch (t\u00F9y ch\u1ECDn)"}
              />
            </div>
            <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
              <button
                className="pill-btn active"
                style={{ flex: 1, justifyContent: "center", height: 35 }}
                disabled={m3uLoading}
                onClick={addM3uFromUrl}
              >
                <Globe size={14} />
                <span>{m3uLoading ? "\u0110ang n\u1EA1p..." : "N\u1EA1p t\u1EEB URL M3U"}</span>
              </button>
              <button
                className="pill-btn"
                style={{ flex: 1, justifyContent: "center", height: 35 }}
                disabled={m3uLoading}
                onClick={addM3uFromFile}
              >
                <FolderOpen size={14} />
                <span>{"M\u1EDF file .M3U tr\u00EAn m\u00E1y"}</span>
              </button>
            </div>

            {state.m3uSources.length > 0 && (
              <div style={{ display: "flex", flexWrap: "wrap", gap: 8, paddingTop: 6, borderTop: "1px solid var(--card-border)" }}>
                {state.m3uSources.map((src) => (
                  <div
                    key={src.id}
                    className={`pill-btn ${activeM3uId === src.id ? "active" : ""}`}
                    onClick={() => loadM3uSource(src)}
                  >
                    <Tv size={13} />
                    <span>{`${src.name} (${src.channelCount})`}</span>
                    <span
                      style={{ marginLeft: 4, display: "inline-flex", opacity: 0.78 }}
                      title="X\u00F3a ngu\u1ED3n n\u00E0y"
                      onClick={(e) => {
                        e.stopPropagation();
                        onPersistState({
                          ...state,
                          m3uSources: state.m3uSources.filter((s) => s.id !== src.id)
                        });
                        if (activeM3uId === src.id) {
                          setActiveM3uId(null);
                          setIptvChannels([]);
                        }
                      }}
                    >
                      <X size={13} />
                    </span>
                  </div>
                ))}
              </div>
            )}
          </div>

          {iptvChannels.length > 0 && (
            <>
              <div style={{ display: "flex", gap: 8, alignItems: "center", flexWrap: "wrap" }}>
                <div style={{ position: "relative", flex: 1, minWidth: 200 }}>
                  <Search size={14} style={{ position: "absolute", left: 11, top: "50%", transform: "translateY(-50%)", color: "var(--text-secondary)" }} />
                  <input
                    className="glass-input"
                    style={{ height: 34, paddingLeft: 32 }}
                    value={iptvSearch}
                    onChange={(e) => setIptvSearch(e.target.value)}
                    placeholder={`T\u00ECm trong ${iptvChannels.length} k\u00EAnh IPTV...`}
                  />
                </div>
                <select
                  className="glass-select"
                  value={iptvGroup}
                  onChange={(e) => setIptvGroup(e.target.value)}
                >
                  {iptvGroups.map((g) => (
                    <option key={g} value={g}>
                      {g === "ALL" ? `T\u1EA5t c\u1EA3 nh\u00F3m (${iptvChannels.length})` : g}
                    </option>
                  ))}
                </select>
              </div>

              <div className="folder-compact-grid">
                {filteredChannels.slice(0, 300).map((ch) => (
                  <div
                    key={ch.id}
                    className="media-card"
                    data-ch-url={ch.url}
                    style={{
                      padding: "8px 10px",
                      ...(savedPos?.lastPlayedUrl === ch.url
                        ? { outline: "2px solid var(--accent)", outlineOffset: -2 }
                        : null)
                    }}
                    onClick={() => playIptv(ch)}
                  >
                    {ch.logo ? (
                      <img
                        src={ch.logo}
                        alt=""
                        style={{ width: 40, height: 40, borderRadius: 8, objectFit: "contain", background: "rgba(0,0,0,0.3)", flexShrink: 0 }}
                        onError={(e) => {
                          (e.currentTarget as HTMLImageElement).style.display = "none";
                        }}
                      />
                    ) : (
                      <div className="icon-btn active" style={{ width: 38, height: 38, flexShrink: 0 }}>
                        <Tv size={16} />
                      </div>
                    )}
                    <div style={{ flex: 1, minWidth: 0 }}>
                      <div style={{ fontWeight: 600, fontSize: 13, whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}>
                        {ch.name}
                      </div>
                      <div style={{ fontSize: 11, color: "var(--text-secondary)", marginTop: 2 }}>
                        {ch.group || "Chung"}
                      </div>
                    </div>
                    <button
                      className="icon-btn"
                      title="T\u1EA3i lu\u1ED3ng"
                      onClick={(e) => {
                        e.stopPropagation();
                        triggerDownloadWithCheck(ch.url, ch.name);
                      }}
                    >
                      <Download size={14} />
                    </button>
                  </div>
                ))}
              </div>
            </>
          )}
        </div>
      )}

      {/* ===================== SUB-TAB 3: KHO MẠNG (CLOUD / SMB) ===================== */}
      {subTab === "cloud" && (
        <CloudHub
          state={state}
          isPro={isPro}
          onPersistState={onPersistState}
          onPlayTarget={(target, title) => {
            savePos({ scrollY: readScrollY() });
            if (/^https?:\/\//i.test(target)) {
              onPlayStream(target, title, "Cloud");
            } else {
              onPlayLocalPath(target, title);
            }
          }}
          onDownloadUrl={(u, t) => {
            triggerDownloadWithCheck(u, t);
          }}
        />
      )}

      {/* ===================== SUB-TAB 3: DOWNLOADS ===================== */}
      {subTab === "downloads" && (
        <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 8 }}>
            <span style={{ fontSize: 12.5, color: "var(--text-secondary)" }}>
              {"L\u01B0u t\u1EA1i: Videos\\VideoPlayerPro (H\u1ED7 tr\u1EE3 t\u1EA3i tr\u1EF1c ti\u1EBFp & gh\u00E9p HLS .m3u8 / AES-128 / fMP4)"}
            </span>
            <div style={{ display: "flex", gap: 6 }}>
              <button className="icon-btn" onClick={onRefreshDownloads} title="L\u00E0m m\u1EDBi">
                <RefreshCw size={14} />
              </button>
              <button
                className="pill-btn"
                style={{ height: 32 }}
                onClick={async () => {
                  await invoke("stream_clear_downloads").catch(() => {});
                  onRefreshDownloads();
                }}
              >
                {"D\u1ECDn t\u00E1c v\u1EE5 xong"}
              </button>
            </div>
          </div>

          {downloadTasks.length === 0 ? (
            <div className="media-card" style={{ justifyContent: "center", padding: 30, color: "var(--text-secondary)", cursor: "default" }}>
              {"Ch\u01B0a c\u00F3 t\u00E1c v\u1EE5 t\u1EA3i xu\u1ED1ng n\u00E0o."}
            </div>
          ) : (
            downloadTasks.map((t) => (
              <div key={t.id} className="media-card" style={{ flexDirection: "column", alignItems: "stretch", gap: 8, cursor: "default" }}>
                <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 10 }}>
                  <div style={{ flex: 1, minWidth: 0 }}>
                    <div style={{ fontWeight: 600, fontSize: 13.5, whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}>
                      {t.title}
                    </div>
                    <div className={isPro ? "mono" : ""} style={{ fontSize: 11.5, color: "var(--text-secondary)", marginTop: 2 }}>
                      {`${t.message}${t.speedText ? ` \u2022 ${t.speedText}` : ""}${t.downloadedBytes > 0 ? ` \u2022 ${formatBytes(t.downloadedBytes)}` : ""}${t.totalBytes > 0 ? ` / ${formatBytes(t.totalBytes)}` : ""}`}
                    </div>
                  </div>

                  <div style={{ display: "flex", alignItems: "center", gap: 6 }}>
                    {t.status === "downloading" && (
                      <button
                        className="pill-btn danger"
                        style={{ height: 30 }}
                        onClick={() => invoke("stream_cancel_download", { taskId: t.id })}
                      >
                        <X size={13} />
                        <span>{"H\u1EE7y"}</span>
                      </button>
                    )}
                    {t.status === "completed" && t.outputPath && (
                      <>
                        <span className="badge-success">{"Ho\u00E0n t\u1EA5t"}</span>
                        <button
                          className="pill-btn active"
                          style={{ height: 30 }}
                          onClick={() => { savePos({ scrollY: readScrollY() }); onPlayLocalPath(t.outputPath, t.title); }}
                        >
                          <Play size={13} />
                          <span>{"Ph\u00E1t"}</span>
                        </button>
                        <button
                          className="icon-btn"
                          style={{ width: 30, height: 30 }}
                          title="M\u1EDF trong Explorer"
                          onClick={() => invoke("fs_reveal_in_explorer", { path: t.outputPath }).catch(() => {})}
                        >
                          <ExternalLink size={13} />
                        </button>
                      </>
                    )}
                    {t.status === "failed" && <span className="badge-danger">{"L\u1ED7i"}</span>}
                    {t.status === "cancelled" && <span className="badge">{"\u0110\u00E3 h\u1EE7y"}</span>}
                  </div>
                </div>

                <div style={{ width: "100%", height: 5, background: "rgba(148,163,184,0.22)", borderRadius: 99, overflow: "hidden" }}>
                  <div
                    style={{
                      width: `${Math.min(100, Math.max(t.status === "downloading" ? 4 : 0, t.percent))}%`,
                      height: "100%",
                      background: t.status === "completed" ? "#10B981" : t.status === "failed" ? "#EF4444" : "var(--accent)",
                      transition: "width 0.2s ease"
                    }}
                  />
                </div>
              </div>
            ))
          )}
        </div>
      )}

      {/* Rename Stream Entry Modal */}
      {renamingEntry && (
        <div className="modal-backdrop" onClick={() => setRenamingEntry(null)}>
          <div className="modal-card optical-glass" onClick={(e) => e.stopPropagation()}>
            <div style={{ fontWeight: 700, fontSize: 15 }}>{"\u0110\u1ED5i t\u00EAn g\u1EE3i nh\u1EDB Stream"}</div>
            <input
              autoFocus
              className="glass-input"
              value={renameText}
              onChange={(e) => setRenameText(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter" && renameText.trim()) {
                  const next = state.streamHistory.map((h) =>
                    h.id === renamingEntry.id ? { ...h, title: renameText.trim() } : h
                  );
                  onPersistState({ ...state, streamHistory: next });
                  setRenamingEntry(null);
                }
              }}
            />
            <div style={{ display: "flex", justifyContent: "flex-end", gap: 8 }}>
              <button className="pill-btn" onClick={() => setRenamingEntry(null)}>{"H\u1EE7y"}</button>
              <button
                className="pill-btn active"
                onClick={() => {
                  if (!renameText.trim()) return;
                  const next = state.streamHistory.map((h) =>
                    h.id === renamingEntry.id ? { ...h, title: renameText.trim() } : h
                  );
                  onPersistState({ ...state, streamHistory: next });
                  setRenamingEntry(null);
                }}
              >
                {"L\u01B0u"}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* 2-Layer Duplicate Download Confirmation Modal */}
      {dupModal && (
        <div className="modal-backdrop" onClick={() => setDupModal(null)}>
          <div className="modal-card optical-glass" onClick={(e) => e.stopPropagation()}>
            <div style={{ fontWeight: 700, fontSize: 15, color: "var(--accent)" }}>
              {"C\u1EA3nh b\u00E1o t\u1EA3i tr\u00F9ng video"}
            </div>
            <div style={{ fontSize: 13, lineHeight: 1.5, color: "var(--text-secondary)" }}>
              {dupModal.check.layer === "url"
                ? "Li\u00EAn k\u1EBFt n\u00E0y \u0111\u00E3 \u0111\u01B0\u1EE3c t\u1EA3i tr\u01B0\u1EDBc \u0111\u00F3 v\u00E0 t\u1EC7p v\u1EABn c\u00F2n tr\u00EAn \u1ED5 \u0111\u0129a:"
                : "\u0110\u00E3 c\u00F3 t\u1EC7p tr\u00F9ng t\u00EAn trong th\u01B0 m\u1EE5c Videos\\VideoPlayerPro:"}
            </div>
            <div className="mono" style={{ fontSize: 11.5, padding: "8px 10px", borderRadius: 10, background: "rgba(0,0,0,0.28)", wordBreak: "break-all" }}>
              {dupModal.check.existingPath}
            </div>
            <div style={{ display: "flex", flexWrap: "wrap", gap: 8, justifyContent: "flex-end" }}>
              <button
                className="pill-btn active"
                onClick={() => {
                  const p = dupModal.check.existingPath;
                  const t = dupModal.title;
                  setDupModal(null);
                  savePos({ scrollY: readScrollY() });
                  onPlayLocalPath(p, t);
                }}
              >
                <Play size={13} />
                <span>{"Ph\u00E1t file \u0111\u00E3 c\u00F3"}</span>
              </button>
              <button
                className="pill-btn"
                onClick={async () => {
                  const { url, title } = dupModal;
                  setDupModal(null);
                  await onRequestDownload(url, title, "rename");
                  setSubTab("downloads");
                }}
              >
                {"T\u1EA3i th\u00EAm (b\u1EA3n m\u1EDBi)"}
              </button>
              <button
                className="pill-btn danger"
                onClick={async () => {
                  const { url, title } = dupModal;
                  setDupModal(null);
                  await onRequestDownload(url, title, "overwrite");
                  setSubTab("downloads");
                }}
              >
                {"Ghi \u0111\u00E8 file c\u0169"}
              </button>
              <button className="pill-btn" onClick={() => setDupModal(null)}>{"H\u1EE7y"}</button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};