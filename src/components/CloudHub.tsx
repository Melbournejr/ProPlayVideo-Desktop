import React, { useEffect, useMemo, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import {
  ArrowLeft,
  Cloud,
  Download,
  Film,
  Folder,
  HardDrive,
  Link2,
  Play,
  Plus,
  RefreshCw,
  Search,
  Server,
  Trash2,
  X
} from "lucide-react";
import {
  AppPersistedState,
  CloudAccount,
  CloudEntry,
  CloudProvider,
  CloudResolvedLink,
  OAuthPollResult
} from "../types";

interface CloudHubProps {
  state: AppPersistedState;
  isPro: boolean;
  onPersistState: (next: AppPersistedState) => void;
  onPlayTarget: (targetUrlOrPath: string, title: string) => void;
  onDownloadUrl: (url: string, title: string) => void;
}

function formatBytes(bytes: number): string {
  if (!bytes || bytes <= 0) return "";
  const mb = bytes / (1024 * 1024);
  return mb >= 1024 ? `${(mb / 1024).toFixed(2)} GB` : `${mb.toFixed(1)} MB`;
}

export const CloudHub: React.FC<CloudHubProps> = ({
  state,
  isPro,
  onPersistState,
  onPlayTarget,
  onDownloadUrl
}) => {
  const [publicDriveInput, setPublicDriveInput] = useState("");
  const [statusMsg, setStatusMsg] = useState<string | null>(null);
  const [proxyPort, setProxyPort] = useState<number>(18765);

  const [selectedAccId, setSelectedAccId] = useState<string | null>(
    state.cloudAccounts[0]?.id ?? null
  );
  const [pathStack, setPathStack] = useState<Array<{ label: string; path: string }>>([]);
  const [entries, setEntries] = useState<CloudEntry[]>([]);
  const [loading, setLoading] = useState(false);
  const [filterText, setFilterText] = useState("");

  // Add Account Modal
  const [showAddModal, setShowAddModal] = useState(false);
  const [addProvider, setAddProvider] = useState<CloudProvider>("webdav");
  const [accName, setAccName] = useState("");
  const [accUrl, setAccUrl] = useState("");
  const [accUser, setAccUser] = useState("");
  const [accPass, setAccPass] = useState("");
  const [gdClientId, setGdClientId] = useState("");
  const [gdClientSecret, setGdClientSecret] = useState("");
  const [oauthWaiting, setOauthWaiting] = useState(false);
  const [addingBusy, setAddingBusy] = useState(false);

  const flashMsg = (msg: string) => {
    setStatusMsg(msg);
    window.setTimeout(() => setStatusMsg((p) => (p === msg ? null : p)), 3400);
  };

  useEffect(() => {
    invoke<number>("cloud_get_proxy_port").then((p) => {
      if (p > 0) setProxyPort(p);
    }).catch(() => {});
  }, []);

  const selectedAccount = useMemo(
    () => state.cloudAccounts.find((a) => a.id === selectedAccId) ?? null,
    [state.cloudAccounts, selectedAccId]
  );

  // Poll OAuth2 callback when waiting for Google Drive login
  useEffect(() => {
    if (!oauthWaiting) return;
    const id = window.setInterval(async () => {
      try {
        const res = await invoke<OAuthPollResult>("cloud_gdrive_poll_oauth");
        if (res.status === "success" && res.account) {
          setOauthWaiting(false);
          setShowAddModal(false);
          const nextAccounts = [...state.cloudAccounts, res.account];
          onPersistState({ ...state, cloudAccounts: nextAccounts });
          await invoke("cloud_sync_accounts", { accounts: nextAccounts }).catch(() => {});
          setSelectedAccId(res.account.id);
          setPathStack([]);
          flashMsg(res.message);
        } else if (res.status === "error") {
          setOauthWaiting(false);
          flashMsg(res.message);
        }
      } catch {
        // ignore
      }
    }, 1000);
    return () => window.clearInterval(id);
  }, [oauthWaiting, state, onPersistState]);

  const loadFolder = async (acc: CloudAccount, folderPath: string) => {
    setLoading(true);
    try {
      const list = await invoke<CloudEntry[]>("cloud_browse", {
        accountId: acc.id,
        folderPath
      });
      setEntries(list);
    } catch (e) {
      setEntries([]);
      flashMsg(`L\u1ED7i duy\u1EC7t Kho M\u1EA1ng: ${String(e)}`);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    if (!selectedAccount) {
      setEntries([]);
      return;
    }
    const currentPath = pathStack.length > 0 ? pathStack[pathStack.length - 1].path : "";
    loadFolder(selectedAccount, currentPath);
  }, [selectedAccount?.id, pathStack]);

  const filteredEntries = useMemo(() => {
    if (!filterText.trim()) return entries;
    const q = filterText.toLowerCase();
    return entries.filter((e) => e.name.toLowerCase().includes(q));
  }, [entries, filterText]);

  const handlePublicDriveAction = async (download: boolean) => {
    const raw = publicDriveInput.trim();
    if (!raw) return;
    try {
      const res = await invoke<CloudResolvedLink>("cloud_resolve_gdrive_public", { urlOrId: raw });
      if (download) {
        onDownloadUrl(res.streamUrl, res.title);
        flashMsg("\u0110\u00E3 chuy\u1EC3n link Google Drive sang h\u00E0ng \u0111\u1EE3i t\u1EA3i");
      } else {
        onPlayTarget(res.streamUrl, res.title);
      }
    } catch (e) {
      flashMsg(String(e));
    }
  };

  const handleSaveAccount = async () => {
    if (addProvider === "gdrive") {
      try {
        const redirectUri = await invoke<string>("cloud_gdrive_start_oauth", {
          accountName: accName.trim() || "Google Drive",
          clientId: gdClientId.trim(),
          clientSecret: gdClientSecret.trim()
        });
        setOauthWaiting(true);
        flashMsg(`\u0110\u00E3 m\u1EDF tr\u00ECnh duy\u1EC7t \u0111\u0103ng nh\u1EADp (Callback: ${redirectUri})`);
      } catch (e) {
        flashMsg(String(e));
      }
      return;
    }

    if (!accUrl.trim()) {
      flashMsg(
        addProvider === "smb"
          ? "Vui l\u00F2ng nh\u1EADp \u0111\u01B0\u1EDDng d\u1EABn SMB (vd: \\\\192.168.1.10\\Movies)"
          : "Vui l\u00F2ng nh\u1EADp URL WebDAV (https://...)"
      );
      return;
    }

    setAddingBusy(true);
    try {
      let finalUrl = accUrl.trim();
      if (addProvider === "smb") {
        finalUrl = await invoke<string>("cloud_smb_connect", {
          uncPath: finalUrl,
          username: accUser.trim(),
          password: accPass
        });
      }

      const newAcc: CloudAccount = {
        id: `${addProvider}_${Date.now()}`,
        provider: addProvider,
        name: accName.trim() || (addProvider === "smb" ? finalUrl : new URL(finalUrl).host),
        url: finalUrl,
        username: accUser.trim(),
        password: accPass,
        clientId: "",
        clientSecret: "",
        accessToken: "",
        refreshToken: "",
        tokenExpiryMs: 0
      };
      const nextAccounts = [...state.cloudAccounts, newAcc];
      onPersistState({ ...state, cloudAccounts: nextAccounts });
      await invoke("cloud_sync_accounts", { accounts: nextAccounts }).catch(() => {});
      setSelectedAccId(newAcc.id);
      setPathStack([]);
      setShowAddModal(false);
      setAccName("");
      setAccUrl("");
      setAccUser("");
      setAccPass("");
      flashMsg(`\u0110\u00E3 th\u00EAm k\u1EBFt n\u1ED1i "${newAcc.name}"`);
    } catch (e) {
      flashMsg(`Kh\u00F4ng k\u1EBFt n\u1ED1i \u0111\u01B0\u1EE3c: ${String(e)}`);
    } finally {
      setAddingBusy(false);
    }
  };

  const removeAccount = async (id: string) => {
    const next = state.cloudAccounts.filter((a) => a.id !== id);
    onPersistState({ ...state, cloudAccounts: next });
    await invoke("cloud_sync_accounts", { accounts: next }).catch(() => {});
    if (selectedAccId === id) {
      setSelectedAccId(next[0]?.id ?? null);
      setPathStack([]);
    }
  };

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 12 }}>
      {/* Quick Public Google Drive Link Box */}
      <div className="media-card" style={{ flexDirection: "column", alignItems: "stretch", gap: 10, cursor: "default" }}>
        <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 8, flexWrap: "wrap" }}>
          <div style={{ display: "flex", alignItems: "center", gap: 7, fontWeight: 700, fontSize: 13.5 }}>
            <Link2 size={15} color="var(--accent)" />
            <span>{"Ph\u00E1t / T\u1EA3i nhanh link Google Drive c\u00F4ng khai"}</span>
          </div>
          {statusMsg && <span className="badge">{statusMsg}</span>}
        </div>
        <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
          <input
            className="glass-input"
            style={{ flex: 1, minWidth: 240 }}
            value={publicDriveInput}
            onChange={(e) => setPublicDriveInput(e.target.value)}
            placeholder={"D\u00E1n link drive.google.com/file/d/... ho\u1EB7c File ID"}
          />
          <button className="pill-btn active" onClick={() => handlePublicDriveAction(false)}>
            <Play size={14} />
            <span>{"Ph\u00E1t ngay"}</span>
          </button>
          <button className="pill-btn" onClick={() => handlePublicDriveAction(true)}>
            <Download size={14} />
            <span>{"T\u1EA3i v\u1EC1"}</span>
          </button>
        </div>
      </div>

      {/* Saved Cloud / Network Accounts Bar */}
      <div className="media-card" style={{ flexDirection: "column", alignItems: "stretch", gap: 10, cursor: "default" }}>
        <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 8, flexWrap: "wrap" }}>
          <div style={{ display: "flex", alignItems: "center", gap: 7, fontWeight: 700, fontSize: 14 }}>
            <Cloud size={16} color="var(--accent)" />
            <span>{`Kho M\u1EA1ng \u0111\u00E3 k\u1EBFt n\u1ED1i (${state.cloudAccounts.length})`}</span>
          </div>
          <button
            className="pill-btn active"
            style={{ height: 32 }}
            onClick={() => {
              setOauthWaiting(false);
              setShowAddModal(true);
            }}
          >
            <Plus size={14} />
            <span>{"Th\u00EAm k\u1EBFt n\u1ED1i"}</span>
          </button>
        </div>

        {state.cloudAccounts.length === 0 ? (
          <div style={{ fontSize: 12.5, color: "var(--text-secondary)" }}>
            {"H\u1ED7 tr\u1EE3 Google Drive OAuth2, WebDAV (PikPak / Nextcloud / NAS / OpenList) v\u00E0 SMB LAN (\\\\IP\\Share). B\u1EA5m 'Th\u00EAm k\u1EBFt n\u1ED1i' \u0111\u1EC3 b\u1EAFt \u0111\u1EA7u."}
          </div>
        ) : (
          <div style={{ display: "flex", flexWrap: "wrap", gap: 8 }}>
            {state.cloudAccounts.map((acc) => (
              <div
                key={acc.id}
                className={`pill-btn ${selectedAccId === acc.id ? "active" : ""}`}
                onClick={() => {
                  setSelectedAccId(acc.id);
                  setPathStack([]);
                  setFilterText("");
                }}
              >
                {acc.provider === "smb" ? (
                  <HardDrive size={13} />
                ) : acc.provider === "webdav" ? (
                  <Server size={13} />
                ) : (
                  <Cloud size={13} />
                )}
                <span>{`${acc.name} [${acc.provider.toUpperCase()}]`}</span>
                <span
                  style={{ marginLeft: 4, display: "inline-flex", opacity: 0.8 }}
                  title="X\u00F3a k\u1EBFt n\u1ED1i"
                  onClick={(e) => {
                    e.stopPropagation();
                    removeAccount(acc.id);
                  }}
                >
                  <Trash2 size={12} />
                </span>
              </div>
            ))}
          </div>
        )}
      </div>

      {/* Browser Panel */}
      {selectedAccount && (
        <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
          <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
            <button
              className="icon-btn"
              disabled={pathStack.length === 0}
              style={{ opacity: pathStack.length === 0 ? 0.4 : 1 }}
              title="L\u00EAn th\u01B0 m\u1EE5c cha"
              onClick={() => setPathStack((prev) => prev.slice(0, -1))}
            >
              <ArrowLeft size={15} />
            </button>

            <div className="mono" style={{ fontSize: 12, color: "var(--text-secondary)", flex: 1, minWidth: 160, whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}>
              {`${selectedAccount.name}${pathStack.length > 0 ? " / " + pathStack.map((s) => s.label).join(" / ") : " /"}`}
            </div>

            <div style={{ position: "relative", width: 210 }}>
              <Search size={13} style={{ position: "absolute", left: 10, top: "50%", transform: "translateY(-50%)", color: "var(--text-secondary)" }} />
              <input
                className="glass-input"
                style={{ height: 32, paddingLeft: 28, fontSize: 12.5 }}
                value={filterText}
                onChange={(e) => setFilterText(e.target.value)}
                placeholder={"L\u1ECDc t\u00EAn t\u1EC7p..."}
              />
            </div>

            <button
              className="icon-btn"
              title="L\u00E0m m\u1EDBi"
              onClick={() => {
                const cur = pathStack.length > 0 ? pathStack[pathStack.length - 1].path : "";
                loadFolder(selectedAccount, cur);
              }}
            >
              <RefreshCw size={14} />
            </button>
          </div>

          {loading ? (
            <div className="media-card" style={{ justifyContent: "center", padding: 28, color: "var(--text-secondary)", cursor: "default" }}>
              {"\u0110ang t\u1EA3i danh s\u00E1ch t\u1EEB Kho M\u1EA1ng..."}
            </div>
          ) : filteredEntries.length === 0 ? (
            <div className="media-card" style={{ justifyContent: "center", padding: 28, color: "var(--text-secondary)", cursor: "default" }}>
              {"Kh\u00F4ng c\u00F3 th\u01B0 m\u1EE5c ho\u1EB7c video n\u00E0o \u1EDF \u0111\u00E2y."}
            </div>
          ) : (
            <div style={{ display: "flex", flexDirection: "column", gap: 7 }}>
              {filteredEntries.map((item) => (
                <div
                  key={item.id}
                  className="media-card"
                  onClick={() => {
                    if (item.isDir) {
                      setPathStack((prev) => [...prev, { label: item.name, path: item.path }]);
                      setFilterText("");
                    } else if (item.playUrl) {
                      onPlayTarget(item.playUrl, item.name);
                    }
                  }}
                >
                  <div className={`icon-btn ${item.isDir ? "active" : ""}`} style={{ width: 38, height: 38, flexShrink: 0 }}>
                    {item.isDir ? <Folder size={17} /> : <Film size={16} />}
                  </div>
                  <div style={{ flex: 1, minWidth: 0 }}>
                    <div style={{ fontWeight: 600, fontSize: 13.5, whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}>
                      {item.name}
                    </div>
                    <div className={isPro ? "mono" : ""} style={{ display: "flex", gap: 8, marginTop: 2, fontSize: 11.5, color: "var(--text-secondary)" }}>
                      <span>{item.isDir ? "Th\u01B0 m\u1EE5c" : item.extension || "VIDEO"}</span>
                      {item.size > 0 && <span>{formatBytes(item.size)}</span>}
                    </div>
                  </div>
                  {!item.isDir && item.playUrl && (
                    <div style={{ display: "flex", gap: 6 }} onClick={(e) => e.stopPropagation()}>
                      {selectedAccount.provider !== "smb" && (
                        <button
                          className="icon-btn"
                          title="T\u1EA3i v\u1EC1 m\u00E1y"
                          onClick={() => onDownloadUrl(item.playUrl, item.name)}
                        >
                          <Download size={14} />
                        </button>
                      )}
                      <button
                        className="pill-btn active"
                        style={{ height: 30 }}
                        onClick={() => onPlayTarget(item.playUrl, item.name)}
                      >
                        <Play size={13} />
                        <span>{"Ph\u00E1t"}</span>
                      </button>
                    </div>
                  )}
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {/* Add Cloud/Network Connection Modal */}
      {showAddModal && (
        <div className="modal-backdrop" onClick={() => { if (!oauthWaiting) setShowAddModal(false); }}>
          <div className="modal-card optical-glass" onClick={(e) => e.stopPropagation()}>
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
              <div style={{ fontWeight: 700, fontSize: 15 }}>{"Th\u00EAm Kho M\u1EA1ng m\u1EDBi"}</div>
              <button className="icon-btn" style={{ width: 28, height: 28 }} onClick={() => { setOauthWaiting(false); setShowAddModal(false); }}>
                <X size={14} />
              </button>
            </div>

            <div className="segmented-bar" style={{ width: "100%" }}>
              <button className={`segmented-item ${addProvider === "webdav" ? "active" : ""}`} style={{ flex: 1, justifyContent: "center" }} onClick={() => setAddProvider("webdav")}>
                {"WebDAV"}
              </button>
              <button className={`segmented-item ${addProvider === "smb" ? "active" : ""}`} style={{ flex: 1, justifyContent: "center" }} onClick={() => setAddProvider("smb")}>
                {"SMB LAN"}
              </button>
              <button className={`segmented-item ${addProvider === "gdrive" ? "active" : ""}`} style={{ flex: 1, justifyContent: "center" }} onClick={() => setAddProvider("gdrive")}>
                {"Google Drive"}
              </button>
            </div>

            <input
              className="glass-input"
              value={accName}
              onChange={(e) => setAccName(e.target.value)}
              placeholder={"T\u00EAn g\u1EE3i nh\u1EDB (vd: NAS Ph\u00F2ng Kh\u00E1ch, PikPak...)"}
            />

            {addProvider === "gdrive" ? (
              <>
                <input
                  className="glass-input"
                  value={gdClientId}
                  onChange={(e) => setGdClientId(e.target.value)}
                  placeholder={"Google OAuth2 Client ID (Desktop App)"}
                />
                <input
                  className="glass-input"
                  type="password"
                  value={gdClientSecret}
                  onChange={(e) => setGdClientSecret(e.target.value)}
                  placeholder={"Client Secret (b\u1EAFt bu\u1ED9c n\u1EBFu Google y\u00EAu c\u1EA7u)"}
                />
                <div className="mono" style={{ fontSize: 11, color: "var(--text-secondary)", lineHeight: 1.45 }}>
                  {`Redirect URI: http://127.0.0.1:${proxyPort}/oauth2/callback`}
                </div>
              </>
            ) : (
              <>
                <input
                  className="glass-input"
                  value={accUrl}
                  onChange={(e) => setAccUrl(e.target.value)}
                  placeholder={
                    addProvider === "smb"
                      ? "\\\\192.168.1.10\\Movies"
                      : "https://dav.example.com/dav/"
                  }
                />
                <input
                  className="glass-input"
                  value={accUser}
                  onChange={(e) => setAccUser(e.target.value)}
                  placeholder={"T\u00EAn \u0111\u0103ng nh\u1EADp (b\u1ECF tr\u1ED1ng n\u1EBFu kh\u00F4ng c\u1EA7n)"}
                />
                <input
                  className="glass-input"
                  type="password"
                  value={accPass}
                  onChange={(e) => setAccPass(e.target.value)}
                  placeholder={"M\u1EADt kh\u1EA9u"}
                />
              </>
            )}

            <div style={{ display: "flex", justifyContent: "flex-end", gap: 8, marginTop: 4 }}>
              <button className="pill-btn" onClick={() => { setOauthWaiting(false); setShowAddModal(false); }}>
                {"H\u1EE7y"}
              </button>
              <button
                className="pill-btn active"
                disabled={addingBusy || oauthWaiting}
                onClick={handleSaveAccount}
              >
                {oauthWaiting
                  ? "\u0110ang ch\u1EDD tr\u00ECnh duy\u1EC7t..."
                  : addingBusy
                  ? "\u0110ang k\u1EBFt n\u1ED1i..."
                  : addProvider === "gdrive"
                  ? "\u0110\u0103ng nh\u1EADp Google"
                  : "K\u1EBFt n\u1ED1i & L\u01B0u"}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};