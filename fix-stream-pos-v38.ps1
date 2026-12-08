# fix-stream-pos-v38.ps1
# GIU VI TRI KHO STREAM KHI THOAT KENH
# Van de: xem 1 kenh IPTV xong thoat ra thi ve thang dau tab Stream (muc Lich su & URL),
# mat het kho IPTV vua mo, mat luon vi tri kenh vua xem.
# Nguyen nhan: App.tsx co early return "if (playerSession)" chi render PlayerView,
# nen StreamHub bi unmount hoan toan khi phat; luc thoat (setPlayerSession(null))
# StreamHub mount lai tu dau voi state mac dinh (subTab="history", activeM3uId=null).
# Cach sua (chi trong phien lam viec, khong luu vinh vien):
#  - StreamHub luu vi tri hien tai (muc, kho M3U dang mo, nhom, tim kiem, kenh vua
#    phat, vi tri cuon) len App qua prop onPosChange moi khi thay doi va ngay truoc
#    khi phat; App giu trong state streamPos nen song qua luc StreamHub unmount.
#  - Luc StreamHub mount lai, khoi phuc state tu savedPos; neu dang o muc IPTV va
#    co kho da chon thi nap lai kenh cua kho do (kieu quiet: khong doi nhom/tim kiem,
#    khong bao flash, khong ghi lai so kenh), roi cuon lai dung vi tri cu va dua
#    kenh vua xem vao tam nhin + to sang kenh do. Vi tri cuon doc/ghi tu div
#    .main-scroll (noi dung tab cuon trong do, app.css) chu KHONG phai window
#    (window.scrollY luon = 0 trong app nay).
#  - Ap dung chung cho moi kho trong tab Stream (IPTV, Lich su & URL, Kho Mang,
#    Tai xuong), khong rieng IPTV.
# Cong them: quet sua \uXXXX tran trong file .rs (loi build 1.0.36, da sua o v37)
# de phong truong hop may chua chay fix-ffmpeg-v37.ps1 thi build lan nay van xanh.
# Chay 1 lan tu thu muc du an: powershell -ExecutionPolicy Bypass -File .\fix-stream-pos-v38.ps1
# Xong thi push 1 lan (workflow tu tang version). Neu khong co gi de sua thi dung truoc khi commit.
$repo = "E:\AI_Prorect\ProPlayVideo-Desktop"
if ($PSScriptRoot -and (Test-Path (Join-Path $PSScriptRoot "src/App.tsx"))) { $repo = $PSScriptRoot }
if (-not (Test-Path (Join-Path $repo "src/App.tsx"))) { throw "Khong thay repo o $repo - copy file .ps1 nay vao thu muc repo roi chay lai" }
if (-not (Test-Path (Join-Path $repo "src/components/StreamHub.tsx"))) { throw "Khong thay src/components/StreamHub.tsx - repo nay chua co tab Stream, dung lai" }
if (-not (Test-Path (Join-Path $repo "src/types.ts"))) { throw "Khong thay src/types.ts - dung lai" }
Set-Location $repo
[Environment]::CurrentDirectory = $repo
Write-Host "Repo: $repo"
git status --short

$utf8NoBom = New-Object System.Text.UTF8Encoding($false)
function Read-File($p) { return [System.IO.File]::ReadAllText($p, [System.Text.Encoding]::UTF8) }
function Write-File($p, $text) { [System.IO.File]::WriteAllText($p, $text, $utf8NoBom) }
function Find-File($name) {
  $hits = @(Get-ChildItem -Path $repo -Recurse -File -Include $name -ErrorAction SilentlyContinue | Where-Object { $_.FullName -notmatch "\\target\\|\\node_modules\\|\\.git\\" })
  if ($hits.Count -ne 1) { throw "Find-File: tim thay $($hits.Count) file ten '$name' (can dung 1). Cac file: $($hits.FullName -join ', ')" }
  return $hits[0].FullName
}
function Count-Sub([string]$text, [string]$sub) {
  if ([string]::IsNullOrEmpty($sub)) { return 0 }
  return ([regex]::Matches($text, [regex]::Escape($sub))).Count
}
function Brace-Balance([string]$text, [string]$what) {
  $o = Count-Sub $text "{"
  $c = Count-Sub $text "}"
  if ($o -ne $c) { throw "KIEM TRA FAIL: $what lech dau ngoac {=$o }=$c" }
}
# Thay the dung 1 lan; neu noi dung moi da co roi thi bo qua (chay lai an toan).
# Tra ve $true neu co thay doi, $false neu da co roi.
function Replace-Once($path, $old, $new, $label) {
  $t = Read-File $path
  if ($t.Contains($new)) { Write-Host "SKIP [$label]: da co roi"; return $false }
  $c = Count-Sub $t $old
  if ($c -ne 1) { throw "FAIL [$label]: tim thay $c lan doan cu, can dung 1 lan. File: $path" }
  Write-File $path ($t.Replace($old, $new))
  Write-Host "OK [$label]"
  return $true
}
function Count-Bare([string]$text) {
  return ([regex]::Matches($text, '\\u[0-9A-Fa-f]{4}')).Count
}
function Fix-Bare([string]$text) {
  return [regex]::Replace($text, '\\u([0-9A-Fa-f]{4})', { param($m) '\u{' + $m.Groups[1].Value + '}' })
}

$changed = $false

# ---------- 0. Quet sua \uXXXX tran trong file .rs (phong khi chua chay v37) ----------
$ytPath = Find-File "yt_dlp.rs"
$libPath = Find-File "lib.rs"
$rsFixed = 0
foreach ($pair in @( @{ Path = $ytPath; Name = "yt_dlp.rs" }, @{ Path = $libPath; Name = "lib.rs" } )) {
  $before = Read-File $pair.Path
  $nBefore = Count-Bare $before
  $after = Fix-Bare $before
  $nAfter = Count-Bare $after
  if ($nAfter -ne 0) { throw "KIEM TRA FAIL: $($pair.Name) van con $nAfter cho \uXXXX tran sau khi sua" }
  if ($nBefore -gt 0) {
    Write-File $pair.Path $after
    Write-Host "OK [Rust]: $($pair.Name) da sua $nBefore cho \uXXXX tran -> \u{XXXX}"
    $rsFixed += $nBefore
    $changed = $true
  } else {
    Write-Host "SKIP [Rust]: $($pair.Name) khong co \uXXXX tran"
  }
}

# ---------- 1. types.ts: them kieu StreamNavPos ----------
$typesPath = Join-Path $repo "src/types.ts"
$oldTypes = @'
export interface IptvChannel {
  id: string;
  name: string;
  url: string;
  group: string;
  logo: string;
}
'@
$newTypes = @'
export interface IptvChannel {
  id: string;
  name: string;
  url: string;
  group: string;
  logo: string;
}

export interface StreamNavPos {
  subTab: "history" | "iptv" | "cloud" | "downloads";
  activeM3uId: string | null;
  iptvGroup: string;
  iptvSearch: string;
  historySearch: string;
  lastPlayedUrl: string | null;
  scrollY: number;
}
'@
if (Replace-Once $typesPath $oldTypes $newTypes "types: StreamNavPos") { $changed = $true }

# ---------- 2. App.tsx: giu streamPos + truyen xuong StreamHub ----------
$appPath = Join-Path $repo "src/App.tsx"
$oldAppImport = @'
  StreamDownloadTask,
  StreamEntry,
  ThemeEngineId,
'@
$newAppImport = @'
  StreamDownloadTask,
  StreamEntry,
  StreamNavPos,
  ThemeEngineId,
'@
if (Replace-Once $appPath $oldAppImport $newAppImport "App: import StreamNavPos") { $changed = $true }

$oldAppState = '  const [activeTab, setActiveTab] = useState<MainTab>("library");'
$newAppState = @'
  const [activeTab, setActiveTab] = useState<MainTab>("library");
  const [streamPos, setStreamPos] = useState<StreamNavPos | null>(null);
'@
if (Replace-Once $appPath $oldAppState $newAppState "App: state streamPos") { $changed = $true }

$oldAppProps = @'
          <StreamHub
            state={state}
            downloadTasks={downloadTasks}
'@
$newAppProps = @'
          <StreamHub
            state={state}
            savedPos={streamPos}
            onPosChange={setStreamPos}
            downloadTasks={downloadTasks}
'@
if (Replace-Once $appPath $oldAppProps $newAppProps "App: truyen savedPos/onPosChange") { $changed = $true }

# ---------- 3. StreamHub.tsx ----------
$streamPath = Join-Path $repo "src/components/StreamHub.tsx"

$oldReactImport = 'import React, { useMemo, useState } from "react";'
$newReactImport = 'import React, { useEffect, useMemo, useRef, useState } from "react";'
if (Replace-Once $streamPath $oldReactImport $newReactImport "StreamHub: import useEffect/useRef") { $changed = $true }

$oldTypesImport = @'
  StreamDownloadTask,
  StreamEntry
} from "../types";
'@
$newTypesImport = @'
  StreamDownloadTask,
  StreamEntry,
  StreamNavPos
} from "../types";
'@
if (Replace-Once $streamPath $oldTypesImport $newTypesImport "StreamHub: import StreamNavPos") { $changed = $true }

$oldPropsIf = @'
interface StreamHubProps {
  state: AppPersistedState;
  downloadTasks: StreamDownloadTask[];
'@
$newPropsIf = @'
interface StreamHubProps {
  state: AppPersistedState;
  savedPos: StreamNavPos | null;
  onPosChange: (pos: StreamNavPos) => void;
  downloadTasks: StreamDownloadTask[];
'@
if (Replace-Once $streamPath $oldPropsIf $newPropsIf "StreamHub: props interface") { $changed = $true }

$oldDestructure = @'
export const StreamHub: React.FC<StreamHubProps> = ({
  state,
  downloadTasks,
'@
$newDestructure = @'
export const StreamHub: React.FC<StreamHubProps> = ({
  state,
  savedPos,
  onPosChange,
  downloadTasks,
'@
if (Replace-Once $streamPath $oldDestructure $newDestructure "StreamHub: nhan props") { $changed = $true }

# 3a. Khoi phuc state tu savedPos luc mount lai (lam TRUOC 3b vi 3b neo vao dong iptvSearch moi)
$stateInits = @(
  @{ Old = '  const [subTab, setSubTab] = useState<StreamSubTab>("history");'; New = '  const [subTab, setSubTab] = useState<StreamSubTab>(savedPos?.subTab ?? "history");'; Label = "StreamHub: khoi phuc subTab" },
  @{ Old = '  const [historySearch, setHistorySearch] = useState("");'; New = '  const [historySearch, setHistorySearch] = useState(savedPos?.historySearch ?? "");'; Label = "StreamHub: khoi phuc historySearch" },
  @{ Old = '  const [activeM3uId, setActiveM3uId] = useState<string | null>(null);'; New = '  const [activeM3uId, setActiveM3uId] = useState<string | null>(savedPos?.activeM3uId ?? null);'; Label = "StreamHub: khoi phuc activeM3uId" },
  @{ Old = '  const [iptvGroup, setIptvGroup] = useState<string>("ALL");'; New = '  const [iptvGroup, setIptvGroup] = useState<string>(savedPos?.iptvGroup ?? "ALL");'; Label = "StreamHub: khoi phuc iptvGroup" },
  @{ Old = '  const [iptvSearch, setIptvSearch] = useState("");'; New = '  const [iptvSearch, setIptvSearch] = useState(savedPos?.iptvSearch ?? "");'; Label = "StreamHub: khoi phuc iptvSearch" }
)
foreach ($e in $stateInits) {
  if (Replace-Once $streamPath $e.Old $e.New $e.Label) { $changed = $true }
}

# 3b. Luu vi tri + ham phat co luu vi tri (dat ngay sau dong state iptvSearch)
$oldIptvSearchState = '  const [iptvSearch, setIptvSearch] = useState(savedPos?.iptvSearch ?? "");'
$newIptvSearchState = @'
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
'@
if (Replace-Once $streamPath $oldIptvSearchState $newIptvSearchState "StreamHub: savePos + playStream/playIptv") { $changed = $true }

# 3c. Nap lai kho IPTV + cuon ve vi tri cu (dat truoc addM3uFromUrl)
$oldAddM3u = '  const addM3uFromUrl = async () => {'
$newAddM3u = @'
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
'@
if (Replace-Once $streamPath $oldAddM3u $newAddM3u "StreamHub: khoi phuc kho + cuon") { $changed = $true }

# 3d. loadM3uSource: them che do quiet (khoi phuc khong doi nhom, khong bao, khong ghi)
$oldLoadSig = '  const loadM3uSource = async (src: M3uSource) => {'
$newLoadSig = '  const loadM3uSource = async (src: M3uSource, opts?: { quiet?: boolean }) => {'
if (Replace-Once $streamPath $oldLoadSig $newLoadSig "StreamHub: loadM3uSource quiet param") { $changed = $true }

$oldLoadGroup = @'
      setActiveM3uId(src.id);
      setIptvChannels(channels);
      setIptvGroup("ALL");
'@
$newLoadGroup = @'
      setActiveM3uId(src.id);
      setIptvChannels(channels);
      if (!opts?.quiet) setIptvGroup("ALL");
'@
if (Replace-Once $streamPath $oldLoadGroup $newLoadGroup "StreamHub: quiet giu nhom") { $changed = $true }

$oldLoadPersist = @'
      const updatedSources = state.m3uSources.map((s) =>
        s.id === src.id ? { ...s, channelCount: channels.length, updatedAtMs: Date.now() } : s
      );
      onPersistState({ ...state, m3uSources: updatedSources });
      flashMsg(`\u0110\u00E3 n\u1EA1p ${channels.length} k\u00EAnh t\u1EEB "${src.name}"`);
'@
$newLoadPersist = @'
      if (!opts?.quiet) {
        const updatedSources = state.m3uSources.map((s) =>
          s.id === src.id ? { ...s, channelCount: channels.length, updatedAtMs: Date.now() } : s
        );
        onPersistState({ ...state, m3uSources: updatedSources });
        flashMsg(`\u0110\u00E3 n\u1EA1p ${channels.length} k\u00EAnh t\u1EEB "${src.name}"`);
      }
'@
if (Replace-Once $streamPath $oldLoadPersist $newLoadPersist "StreamHub: quiet khong bao/khong ghi") { $changed = $true }

# 3e. Cac diem phat: luu vi tri truoc khi mo PlayerView
$oldUrlPlay = '                  onPlayStream(u, titleInput.trim() || u);'
$newUrlPlay = '                  playStream(u, titleInput.trim() || u);'
if (Replace-Once $streamPath $oldUrlPlay $newUrlPlay "StreamHub: phat tu URL input") { $changed = $true }

$oldHistPlay = '                    onClick={() => onPlayStream(item.url, item.title, item.group)}'
$newHistPlay = '                    onClick={() => playStream(item.url, item.title, item.group)}'
if (Replace-Once $streamPath $oldHistPlay $newHistPlay "StreamHub: phat tu lich su") { $changed = $true }

$oldCloudPlay = @'
          onPlayTarget={(target, title) => {
            if (/^https?:\/\//i.test(target)) {
'@
$newCloudPlay = @'
          onPlayTarget={(target, title) => {
            savePos({ scrollY: readScrollY() });
            if (/^https?:\/\//i.test(target)) {
'@
if (Replace-Once $streamPath $oldCloudPlay $newCloudPlay "StreamHub: phat tu Kho Mang") { $changed = $true }

$oldDlPlay = 'onClick={() => onPlayLocalPath(t.outputPath, t.title)}'
$newDlPlay = 'onClick={() => { savePos({ scrollY: readScrollY() }); onPlayLocalPath(t.outputPath, t.title); }}'
if (Replace-Once $streamPath $oldDlPlay $newDlPlay "StreamHub: phat tu Tai xuong") { $changed = $true }

$oldDupPlay = @'
                  setDupModal(null);
                  onPlayLocalPath(p, t);
'@
$newDupPlay = @'
                  setDupModal(null);
                  savePos({ scrollY: readScrollY() });
                  onPlayLocalPath(p, t);
'@
if (Replace-Once $streamPath $oldDupPlay $newDupPlay "StreamHub: phat file da co") { $changed = $true }

# 3f. The kenh IPTV: danh dau data-ch-url + to sang kenh vua xem + phat qua playIptv
$oldCard = @'
                  <div
                    key={ch.id}
                    className="media-card"
                    style={{ padding: "8px 10px" }}
                    onClick={() => onPlayStream(ch.url, ch.name, ch.group)}
                  >
'@
$newCard = @'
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
'@
if (Replace-Once $streamPath $oldCard $newCard "StreamHub: the kenh data-ch-url + highlight") { $changed = $true }

if (-not $changed) {
  Write-Host "KHONG CO THAY DOI MOI - repo da co day du sua doi, khong commit, khong push."
  exit 0
}

# ---------- 4. KIEM TRA ----------
$types2 = Read-File $typesPath
$app2 = Read-File $appPath
$stream2 = Read-File $streamPath
$yt2 = Read-File $ytPath
$lib2 = Read-File $libPath
if ((Count-Sub $types2 "interface StreamNavPos") -ne 1) { throw "KIEM TRA FAIL: types.ts thieu StreamNavPos" }
if ((Count-Sub $app2 "savedPos={streamPos}") -ne 1) { throw "KIEM TRA FAIL: App.tsx thieu savedPos={streamPos}" }
if ((Count-Sub $app2 "onPosChange={setStreamPos}") -ne 1) { throw "KIEM TRA FAIL: App.tsx thieu onPosChange={setStreamPos}" }
if ((Count-Sub $stream2 "savedPos") -lt 8) { throw "KIEM TRA FAIL: StreamHub.tsx thieu savedPos" }
if ((Count-Sub $stream2 "data-ch-url") -ne 3) { throw "KIEM TRA FAIL: StreamHub.tsx data-ch-url phai xuat hien 3 lan (the + querySelector + getAttribute)" }
if ((Count-Sub $stream2 "scrollIntoView") -ne 1) { throw "KIEM TRA FAIL: StreamHub.tsx thieu scrollIntoView" }
if ((Count-Sub $stream2 "quiet: true") -ne 1) { throw "KIEM TRA FAIL: StreamHub.tsx thieu quiet: true" }
if ((Count-Sub $stream2 "opts?.quiet") -ne 2) { throw "KIEM TRA FAIL: StreamHub.tsx opts?.quiet phai xuat hien 2 lan" }
if ((Count-Sub $stream2 "playIptv(ch)") -ne 1) { throw "KIEM TRA FAIL: StreamHub.tsx thieu playIptv(ch)" }
if ((Count-Sub $stream2 "const playStream = ") -ne 1) { throw "KIEM TRA FAIL: StreamHub.tsx thieu playStream" }
if ((Count-Sub $stream2 "useEffect") -lt 3) { throw "KIEM TRA FAIL: StreamHub.tsx thieu useEffect khoi phuc" }
if ((Count-Sub $stream2 "readScrollY") -ne 6) { throw "KIEM TRA FAIL: StreamHub.tsx readScrollY phai xuat hien 6 lan (dinh nghia + 5 cho dung)" }
if ((Count-Sub $stream2 'document.querySelector<HTMLElement>(".main-scroll")') -ne 2) { throw "KIEM TRA FAIL: StreamHub.tsx phai doc/ghi .main-scroll 2 cho" }
if ((Count-Sub $stream2 "? window.scrollY") -ne 0) { throw "KIEM TRA FAIL: StreamHub.tsx van con code doc window.scrollY (luon = 0 trong app nay)" }
if ((Count-Sub $stream2 "window.scrollTo(0, ") -ne 0) { throw "KIEM TRA FAIL: StreamHub.tsx van con window.scrollTo (khong co tac dung trong app nay)" }
if ((Count-Bare $yt2) -ne 0) { throw "KIEM TRA FAIL: yt_dlp.rs van con \uXXXX tran" }
if ((Count-Bare $lib2) -ne 0) { throw "KIEM TRA FAIL: lib.rs van con \uXXXX tran" }
foreach ($f in @(@{ P = $typesPath; N = "types.ts" }, @{ P = $appPath; N = "App.tsx" }, @{ P = $streamPath; N = "StreamHub.tsx" })) {
  $t = Read-File $f.P
  if ((Count-Sub $t '\u{') -ne 0) { throw "KIEM TRA FAIL: $($f.N) co \u{...} kieu Rust (sai trong TSX)" }
  Brace-Balance $t $f.N
}
Brace-Balance $yt2 "yt_dlp.rs"
Brace-Balance $lib2 "lib.rs"
Write-Host "KIEM TRA DAT: StreamNavPos + savedPos/onPosChange + khoi phuc kho/cuon/highlight + Rust 0 escape tran (da sua $rsFixed cho neu co)"

# ---------- 5. Push 1 lan (workflow tu tang version) ----------
git add -A
git status --short
git commit -m "Giu vi tri kho Stream khi thoat kenh; sua unicode escape Rust neu con"
if ($LASTEXITCODE -ne 0) { Write-Host "Commit khong co gi moi, tiep tuc push" }
git push origin main
Write-Host "XONG - cho GitHub Actions build roi OTA len may."
