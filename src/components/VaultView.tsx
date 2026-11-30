import React, { useCallback, useEffect, useMemo, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import {
  ArrowLeft,
  Download,
  Film,
  KeyRound,
  Lock,
  Play,
  Plus,
  Search,
  Settings,
  Shield,
  ShieldAlert,
  Trash2,
  Unlock,
  X
} from "lucide-react";
import { VaultItemView, VaultOpProgress, VaultStatus } from "../types";

interface VaultViewProps {
  isPro: boolean;
  onPlayVaultVideo: (item: VaultItemView, allItems: VaultItemView[]) => void;
  onLibraryChanged: () => void;
  onClose: () => void;
}

function formatBytes(bytes: number): string {
  if (!bytes || bytes <= 0) return "0 MB";
  const mb = bytes / (1024 * 1024);
  return mb >= 1024 ? `${(mb / 1024).toFixed(2)} GB` : `${mb.toFixed(1)} MB`;
}

export const VaultView: React.FC<VaultViewProps> = ({
  isPro,
  onPlayVaultVideo,
  onLibraryChanged,
  onClose
}) => {
  const [status, setStatus] = useState<VaultStatus | null>(null);
  const [items, setItems] = useState<VaultItemView[]>([]);
  const [opProgress, setOpProgress] = useState<VaultOpProgress | null>(null);
  const [searchQuery, setSearchQuery] = useState("");
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);
  const [errMsg, setErrMsg] = useState<string | null>(null);

  // Setup inputs
  const [setupPin, setSetupPin] = useState("");
  const [setupConfirm, setSetupConfirm] = useState("");
  const [setupDecoy, setSetupDecoy] = useState("");

  // Unlock input
  const [unlockPin, setUnlockPin] = useState("");

  // Settings panel inside unlocked Vault
  const [showVaultSettings, setShowVaultSettings] = useState(false);
  const [oldPinInput, setOldPinInput] = useState("");
  const [newPinInput, setNewPinInput] = useState("");
  const [decoyPinInput, setDecoyPinInput] = useState("");

  const flashMsg = (text: string) => {
    setErrMsg(null);
    setMsg(text);
    window.setTimeout(() => setMsg((p) => (p === text ? null : p)), 3200);
  };

  const refreshVault = useCallback(async () => {
    try {
      const st = await invoke<VaultStatus>("vault_get_status");
      setStatus(st);
      if (st.unlocked) {
        const list = await invoke<VaultItemView[]>("vault_list_items");
        setItems(list);
      } else {
        setItems([]);
      }
    } catch (e) {
      setErrMsg(String(e));
    }
  }, []);

  useEffect(() => {
    refreshVault();
  }, [refreshVault]);

  // Shortcut Ctrl+L to quick-lock inside Vault
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "l") {
        e.preventDefault();
        handleLockAndExit();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  // Poll encryption / decryption progress
  useEffect(() => {
    if (!opProgress?.active) return;
    const id = window.setInterval(async () => {
      try {
        const p = await invoke<VaultOpProgress>("vault_get_op_progress");
        setOpProgress(p);
        if (!p.active) {
          refreshVault();
          onLibraryChanged();
          if (p.error) setErrMsg(p.message);
          else if (p.message) flashMsg(p.message);
        }
      } catch {
        // ignore
      }
    }, 300);
    return () => window.clearInterval(id);
  }, [opProgress?.active, refreshVault, onLibraryChanged]);

  const handleLockAndExit = async () => {
    await invoke("vault_lock").catch(() => {});
    onClose();
  };

  const handleSetup = async () => {
    setErrMsg(null);
    if (setupPin.trim().length < 4) {
      setErrMsg("M\u00E3 PIN th\u1EADt ph\u1EA3i c\u00F3 \u00EDt nh\u1EA5t 4 k\u00FD t\u1EF1");
      return;
    }
    if (setupPin.trim() !== setupConfirm.trim()) {
      setErrMsg("X\u00E1c nh\u1EADn m\u00E3 PIN kh\u00F4ng kh\u1EDBp");
      return;
    }
    setBusy(true);
    try {
      const st = await invoke<VaultStatus>("vault_setup", {
        realPin: setupPin.trim(),
        decoyPin: setupDecoy.trim() ? setupDecoy.trim() : null
      });
      setStatus(st);
      setSetupPin("");
      setSetupConfirm("");
      setSetupDecoy("");
      flashMsg("\u0110\u00E3 kh\u1EDF\u0069 t\u1EA1o Kho B\u1EA3o M\u1EADt AES-256-GCM th\u00E0nh c\u00F4ng");
      refreshVault();
    } catch (e) {
      setErrMsg(String(e));
    } finally {
      setBusy(false);
    }
  };

  const handleUnlock = async () => {
    setErrMsg(null);
    if (!unlockPin.trim()) return;
    setBusy(true);
    try {
      const st = await invoke<VaultStatus>("vault_unlock", { pin: unlockPin.trim() });
      setStatus(st);
      setUnlockPin("");
      const list = await invoke<VaultItemView[]>("vault_list_items");
      setItems(list);
    } catch (e) {
      setErrMsg(String(e));
    } finally {
      setBusy(false);
    }
  };

  const handleImport = async (deleteOriginal: boolean) => {
    const files = await invoke<string[]>("pick_video_files").catch(() => []);
    if (!files || files.length === 0) return;
    if (
      deleteOriginal &&
      !window.confirm(
        `M\u00E3 h\u00F3a ${files.length} video v\u00E0o Kho v\u00E0 X\u00D3A H\u1EB2N t\u1EC7p g\u1ED1c ngo\u00E0i \u1ED5 \u0111\u0129a?`
      )
    ) {
      return;
    }
    try {
      await invoke("vault_import_files", { paths: files, deleteOriginal });
      setOpProgress({
        active: true,
        kind: "import",
        currentName: "",
        doneCount: 0,
        totalCount: files.length,
        percent: 2,
        message: "\u{0110}ang b\u{1EAF}t \u{0111}\u{1EA7}u m\u{00E3} h\u{00F3}a...",
        error: null
      });
    } catch (e) {
      setErrMsg(String(e));
    }
  };

  const handleExport = async (item: VaultItemView, removeFromVault: boolean) => {
    const dest = await invoke<string | null>("pick_folder").catch(() => null);
    if (!dest) return;
    try {
      await invoke("vault_export_item", {
        itemId: item.id,
        destDir: dest,
        removeFromVault
      });
      setOpProgress({
        active: true,
        kind: "export",
        currentName: item.name,
        doneCount: 0,
        totalCount: 1,
        percent: 2,
        message: `\u{0110}ang gi\u{1EA3}i m\u{00E3}: ${item.name}`,
        error: null
      });
    } catch (e) {
      setErrMsg(String(e));
    }
  };

  const filteredItems = useMemo(() => {
    if (!searchQuery.trim()) return items;
    const q = searchQuery.toLowerCase();
    return items.filter((i) => i.name.toLowerCase().includes(q));
  }, [items, searchQuery]);

  if (!status) {
    return (
      <div style={{ maxWidth: 480, margin: "40px auto", textAlign: "center", color: "var(--text-secondary)" }}>
        {"\u0110ang t\u1EA3i Kho B\u1EA3o M\u1EADt..."}
      </div>
    );
  }

  // ===================== 1. FIRST-TIME VAULT SETUP =====================
  if (!status.initialized) {
    return (
      <div style={{ maxWidth: 460, margin: "24px auto", display: "flex", flexDirection: "column", gap: 14 }}>
        <div className="media-card" style={{ flexDirection: "column", alignItems: "stretch", gap: 12, cursor: "default", padding: 20 }}>
          <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between" }}>
            <div style={{ display: "flex", alignItems: "center", gap: 9 }}>
              <Shield size={20} color="var(--accent)" />
              <span style={{ fontWeight: 700, fontSize: 16 }}>{"Thi\u1EBFt l\u1EADp Kho B\u1EA3o M\u1EADt"}</span>
            </div>
            <button className="icon-btn" onClick={onClose}><X size={15} /></button>
          </div>

          <div style={{ fontSize: 12.5, lineHeight: 1.5, color: "var(--text-secondary)" }}>
            {"Video trong Kho \u0111\u01B0\u1EE3c m\u00E3 h\u00F3a th\u1EADt b\u1EB1ng AES-256-GCM + Argon2id, ph\u00E1t tr\u1EF1c ti\u1EBFp kh\u00F4ng t\u1EA1o t\u1EC7p t\u1EA1m. Qu\u00EAn m\u00E3 PIN s\u1EBD kh\u00F4ng th\u1EC3 gi\u1EA3i m\u00E3 l\u1EA1i."}
          </div>

          <input
            autoFocus
            type="password"
            className="glass-input"
            value={setupPin}
            onChange={(e) => setSetupPin(e.target.value)}
            placeholder={"Nh\u1EADp m\u00E3 PIN th\u1EADt (t\u1ED1i thi\u1EC3u 4 k\u00FD t\u1EF1)"}
          />
          <input
            type="password"
            className="glass-input"
            value={setupConfirm}
            onChange={(e) => setSetupConfirm(e.target.value)}
            placeholder={"Nh\u1EADp l\u1EA1i m\u00E3 PIN th\u1EADt"}
          />
          <input
            type="password"
            className="glass-input"
            value={setupDecoy}
            onChange={(e) => setSetupDecoy(e.target.value)}
            placeholder={"M\u00E3 PIN gi\u1EA3 ng\u1EE5y trang - Decoy PIN (t\u00F9y ch\u1ECDn)"}
            onKeyDown={(e) => {
              if (e.key === "Enter") handleSetup();
            }}
          />

          {errMsg && <div className="badge-danger" style={{ padding: "6px 10px" }}>{errMsg}</div>}

          <div style={{ display: "flex", gap: 8, marginTop: 4 }}>
            <button className="pill-btn" style={{ flex: 1, justifyContent: "center", height: 38 }} onClick={onClose}>
              {"Quay l\u1EA1i"}
            </button>
            <button
              className="pill-btn active"
              style={{ flex: 2, justifyContent: "center", height: 38 }}
              disabled={busy}
              onClick={handleSetup}
            >
              <Lock size={14} />
              <span>{busy ? "\u0110ang t\u1EA1o kh\u00F3a Argon2id..." : "T\u1EA1o Kho B\u1EA3o M\u1EADt"}</span>
            </button>
          </div>
        </div>
      </div>
    );
  }

  // ===================== 2. UNLOCK SCREEN =====================
  if (!status.unlocked) {
    return (
      <div style={{ maxWidth: 420, margin: "44px auto" }}>
        <div className="media-card" style={{ flexDirection: "column", alignItems: "stretch", gap: 13, cursor: "default", padding: 22 }}>
          <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between" }}>
            <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
              <Lock size={19} color="var(--accent)" />
              <span style={{ fontWeight: 700, fontSize: 16 }}>{"M\u1EDF kh\u00F3a Kho B\u1EA3o M\u1EADt"}</span>
            </div>
            <button className="icon-btn" onClick={onClose}><X size={15} /></button>
          </div>

          <input
            autoFocus
            type="password"
            className="glass-input"
            style={{ textAlign: "center", fontSize: 16, letterSpacing: 4 }}
            value={unlockPin}
            onChange={(e) => setUnlockPin(e.target.value)}
            placeholder={"Nh\u1EADp m\u00E3 PIN..."}
            onKeyDown={(e) => {
              if (e.key === "Enter") handleUnlock();
            }}
          />

          {errMsg && <div className="badge-danger" style={{ padding: "6px 10px", justifyContent: "center" }}>{errMsg}</div>}

          <div style={{ display: "flex", gap: 8 }}>
            <button className="pill-btn" style={{ flex: 1, justifyContent: "center", height: 38 }} onClick={onClose}>
              {"H\u1EE7y"}
            </button>
            <button
              className="pill-btn active"
              style={{ flex: 2, justifyContent: "center", height: 38 }}
              disabled={busy}
              onClick={handleUnlock}
            >
              <Unlock size={14} />
              <span>{busy ? "\u0110ang x\u00E1c minh..." : "M\u1EDF kh\u00F3a"}</span>
            </button>
          </div>
        </div>
      </div>
    );
  }

  // ===================== 3. UNLOCKED VAULT GALLERY =====================
  return (
    <div style={{ maxWidth: 940, margin: "0 auto", display: "flex", flexDirection: "column", gap: 12 }}>
      {/* Top Toolbar */}
      <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", flexWrap: "wrap", gap: 8 }}>
        <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
          <button className="icon-btn" onClick={handleLockAndExit} title="Kh\u00F3a & Tho\u00E1t">
            <ArrowLeft size={16} />
          </button>
          <Shield size={18} color="var(--accent)" />
          <span style={{ fontWeight: 700, fontSize: 15 }}>
            {`Kho B\u1EA3o M\u1EADt (${items.length} video)`}
          </span>
          <span className="badge mono">{"AES-256-GCM"}</span>
        </div>

        <div style={{ display: "flex", alignItems: "center", gap: 7, flexWrap: "wrap" }}>
          <button
            className="pill-btn active"
            style={{ height: 33 }}
            disabled={opProgress?.active}
            onClick={() => handleImport(true)}
            title="M\u00E3 h\u00F3a v\u00E0 x\u00F3a h\u1EB3n t\u1EC7p g\u1ED1c"
          >
            <Plus size={14} />
            <span>{"Di chuy\u1EC3n v\u00E0o Kho"}</span>
          </button>
          <button
            className="pill-btn"
            style={{ height: 33 }}
            disabled={opProgress?.active}
            onClick={() => handleImport(false)}
            title="M\u00E3 h\u00F3a b\u1EA3n sao, gi\u1EEF t\u1EC7p g\u1ED1c"
          >
            <Plus size={14} />
            <span>{"Sao ch\u00E9p v\u00E0o Kho"}</span>
          </button>
          <button
            className={`icon-btn ${showVaultSettings ? "active" : ""}`}
            title="C\u00E0i \u0111\u1EB7t Kho"
            onClick={() => setShowVaultSettings(!showVaultSettings)}
          >
            <Settings size={15} />
          </button>
          <button className="pill-btn danger" style={{ height: 33 }} onClick={handleLockAndExit} title="Kh\u00F3a ngay (Ctrl+L)">
            <Lock size={13} />
            <span>{"Kh\u00F3a ngay"}</span>
          </button>
        </div>
      </div>

      {msg && <div className="badge-success" style={{ padding: "7px 12px" }}>{msg}</div>}
      {errMsg && <div className="badge-danger" style={{ padding: "7px 12px" }}>{errMsg}</div>}

      {/* Progress Bar for Import / Export */}
      {opProgress?.active && (
        <div className="media-card" style={{ flexDirection: "column", alignItems: "stretch", gap: 6, cursor: "default" }}>
          <div style={{ display: "flex", justifyContent: "space-between", fontSize: 12.5 }}>
            <span>{opProgress.message}</span>
            <span className="mono" style={{ color: "var(--accent)" }}>{`${Math.round(opProgress.percent)}%`}</span>
          </div>
          <div style={{ width: "100%", height: 5, background: "rgba(148,163,184,0.22)", borderRadius: 99, overflow: "hidden" }}>
            <div style={{ width: `${Math.max(4, opProgress.percent)}%`, height: "100%", background: "var(--accent)", transition: "width 0.2s ease" }} />
          </div>
        </div>
      )}

      {/* Vault Settings Panel */}
      {showVaultSettings && (
        <div className="media-card" style={{ flexDirection: "column", alignItems: "stretch", gap: 12, cursor: "default" }}>
          <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", flexWrap: "wrap", gap: 8 }}>
            <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
              <ShieldAlert size={16} color="var(--accent)" />
              <span style={{ fontSize: 13, fontWeight: 600 }}>{"T\u1EF1 \u0111\u1ED9ng kh\u00F3a & d\u1EEBng ph\u00E1t khi thu nh\u1ECF c\u1EEDa s\u1ED5"}</span>
            </div>
            <button
              className={`pill-btn ${status.autoLockOnMinimize ? "active" : ""}`}
              style={{ height: 30 }}
              onClick={async () => {
                try {
                  const st = await invoke<VaultStatus>("vault_set_auto_lock", { enabled: !status.autoLockOnMinimize });
                  setStatus(st);
                  flashMsg(st.autoLockOnMinimize ? "\u0110\u00E3 b\u1EADt t\u1EF1 \u0111\u1ED9ng kh\u00F3a khi thu nh\u1ECF" : "\u0110\u00E3 t\u1EAFt t\u1EF1 \u0111\u1ED9ng kh\u00F3a");
                } catch (e) {
                  setErrMsg(String(e));
                }
              }}
            >
              {status.autoLockOnMinimize ? "\u0110ang b\u1EADt" : "\u0110ang t\u1EAFt"}
            </button>
          </div>

          {/* Only expose PIN & Decoy management in Real Vault so Decoy stays plausible */}
          {!status.isDecoy && (
            <>
              <div style={{ paddingTop: 10, borderTop: "1px solid var(--card-border)", display: "flex", flexDirection: "column", gap: 8 }}>
                <div style={{ display: "flex", alignItems: "center", gap: 6, fontSize: 13, fontWeight: 600 }}>
                  <KeyRound size={14} color="var(--accent)" />
                  <span>{"\u0110\u1ED5i m\u00E3 PIN ch\u00EDnh"}</span>
                </div>
                <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
                  <input
                    type="password"
                    className="glass-input"
                    style={{ flex: 1, minWidth: 160, height: 34 }}
                    value={oldPinInput}
                    onChange={(e) => setOldPinInput(e.target.value)}
                    placeholder={"PIN hi\u1EC7n t\u1EA1i"}
                  />
                  <input
                    type="password"
                    className="glass-input"
                    style={{ flex: 1, minWidth: 160, height: 34 }}
                    value={newPinInput}
                    onChange={(e) => setNewPinInput(e.target.value)}
                    placeholder={"PIN m\u1EDBi (\u22654 k\u00FD t\u1EF1)"}
                  />
                  <button
                    className="pill-btn active"
                    style={{ height: 34 }}
                    onClick={async () => {
                      try {
                        await invoke("vault_change_real_pin", { oldPin: oldPinInput, newPin: newPinInput });
                        setOldPinInput("");
                        setNewPinInput("");
                        flashMsg("\u0110\u00E3 \u0111\u1ED5i m\u00E3 PIN ch\u00EDnh th\u00E0nh c\u00F4ng");
                      } catch (e) {
                        setErrMsg(String(e));
                      }
                    }}
                  >
                    {"C\u1EADp nh\u1EADt PIN"}
                  </button>
                </div>
              </div>

              <div style={{ paddingTop: 10, borderTop: "1px solid var(--card-border)", display: "flex", flexDirection: "column", gap: 8 }}>
                <div style={{ fontSize: 13, fontWeight: 600 }}>
                  {status.hasDecoy
                    ? "M\u00E3 PIN gi\u1EA3 ng\u1EE5y trang (Decoy PIN): \u0110ang b\u1EADt"
                    : "M\u00E3 PIN gi\u1EA3 ng\u1EE5y trang (Decoy PIN): Ch\u01B0a thi\u1EBFt l\u1EADp"}
                </div>
                <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
                  <input
                    type="password"
                    className="glass-input"
                    style={{ flex: 1, minWidth: 180, height: 34 }}
                    value={decoyPinInput}
                    onChange={(e) => setDecoyPinInput(e.target.value)}
                    placeholder={"Nh\u1EADp PIN gi\u1EA3 m\u1EDBi (\u22654 k\u00FD t\u1EF1)"}
                  />
                  <button
                    className="pill-btn active"
                    style={{ height: 34 }}
                    onClick={async () => {
                      try {
                        const st = await invoke<VaultStatus>("vault_set_decoy_pin", { newDecoyPin: decoyPinInput });
                        setStatus(st);
                        setDecoyPinInput("");
                        flashMsg("\u0110\u00E3 l\u01B0u m\u00E3 PIN gi\u1EA3 ng\u1EE5y trang");
                      } catch (e) {
                        setErrMsg(String(e));
                      }
                    }}
                  >
                    {"L\u01B0u Decoy PIN"}
                  </button>
                  {status.hasDecoy && (
                    <button
                      className="pill-btn danger"
                      style={{ height: 34 }}
                      onClick={async () => {
                        if (!window.confirm("T\u1EAFt v\u00E0 x\u00F3a danh s\u00E1ch Kho gi\u1EA3 (Decoy PIN)?")) return;
                        try {
                          const st = await invoke<VaultStatus>("vault_set_decoy_pin", { newDecoyPin: null });
                          setStatus(st);
                          flashMsg("\u0110\u00E3 t\u1EAFt Decoy PIN");
                        } catch (e) {
                          setErrMsg(String(e));
                        }
                      }}
                    >
                      {"T\u1EAFt Decoy"}
                    </button>
                  )}
                </div>
              </div>
            </>
          )}
        </div>
      )}

      {/* Search bar inside Vault */}
      {items.length > 0 && (
        <div style={{ position: "relative" }}>
          <Search size={14} style={{ position: "absolute", left: 11, top: "50%", transform: "translateY(-50%)", color: "var(--text-secondary)" }} />
          <input
            className="glass-input"
            style={{ height: 34, paddingLeft: 32 }}
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder={"T\u00ECm video trong Kho B\u1EA3o M\u1EADt..."}
          />
        </div>
      )}

      {/* Vault Video List */}
      {filteredItems.length === 0 ? (
        <div className="media-card" style={{ justifyContent: "center", padding: 36, color: "var(--text-secondary)", cursor: "default" }}>
          {"Kho \u0111ang tr\u1ED1ng. B\u1EA5m 'Di chuy\u1EC3n v\u00E0o Kho' ho\u1EB7c 'Sao ch\u00E9p v\u00E0o Kho' \u0111\u1EC3 m\u00E3 h\u00F3a video b\u1EB1ng AES-256-GCM."}
        </div>
      ) : (
        <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
          {filteredItems.map((item) => (
            <div
              key={item.id}
              className="media-card"
              onClick={() => onPlayVaultVideo(item, filteredItems)}
            >
              <div className="icon-btn active" style={{ width: 40, height: 40, flexShrink: 0 }}>
                <Film size={17} />
              </div>
              <div style={{ flex: 1, minWidth: 0 }}>
                <div style={{ fontWeight: 600, fontSize: 13.5, whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}>
                  {item.name}
                </div>
                <div className={isPro ? "mono" : ""} style={{ display: "flex", gap: 8, marginTop: 3, fontSize: 11.5, color: "var(--text-secondary)" }}>
                  <span className="badge">{item.extension}</span>
                  <span>{formatBytes(item.size)}</span>
                </div>
              </div>
              <div style={{ display: "flex", gap: 6 }} onClick={(e) => e.stopPropagation()}>
                <button
                  className="pill-btn active"
                  style={{ height: 30 }}
                  onClick={() => onPlayVaultVideo(item, filteredItems)}
                >
                  <Play size={13} />
                  <span>{"Ph\u00E1t"}</span>
                </button>
                <button
                  className="icon-btn"
                  style={{ width: 30, height: 30 }}
                  title="Gi\u1EA3i m\u00E3 xu\u1EA5t ra th\u01B0 m\u1EE5c ngo\u00E0i"
                  onClick={() => handleExport(item, false)}
                >
                  <Download size={14} />
                </button>
                <button
                  className="icon-btn danger"
                  style={{ width: 30, height: 30 }}
                  title="X\u00F3a v\u0129nh vi\u1EC5n kh\u1ECFi Kho"
                  onClick={async () => {
                    if (!window.confirm(`X\u00F3a v\u0129nh vi\u1EC5n "${item.name}" kh\u1ECFi Kho B\u1EA3o M\u1EADt?`)) return;
                    try {
                      await invoke("vault_delete_item", { itemId: item.id });
                      refreshVault();
                      flashMsg("\u0110\u00E3 x\u00F3a kh\u1ECFi Kho B\u1EA3o M\u1EADt");
                    } catch (e) {
                      setErrMsg(String(e));
                    }
                  }}
                >
                  <Trash2 size={14} />
                </button>
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
};