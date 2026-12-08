export type ThemeEngineId = "liquid_glass" | "cinema_showcase" | "pro_monitor" | "pure_amoled";
export type FolderViewMode = "grid" | "compact" | "list";
export type FolderSortMode = "name_asc" | "newest" | "most_videos" | "largest";
export type VideoViewMode = "grid" | "list";
export type CloudProvider = "gdrive" | "webdav" | "smb";

export interface DesktopVideoItem {
  id: string;
  displayName: string;
  path: string;
  folder: string;
  folderPath: string;
  size: number;
  extension: string;
  modifiedMs: number;
}

export interface DesktopFolderSummary {
  name: string;
  path: string;
  count: number;
  totalSize: number;
  previewPath: string;
  previewModifiedMs: number;
  latestModifiedMs: number;
}

export interface LibraryScanResult {
  videos: DesktopVideoItem[];
  folders: DesktopFolderSummary[];
  scanRoots: string[];
}

export interface WatchProgressEntry {
  positionSec: number;
  durationSec: number;
  updatedAtMs: number;
}

export interface GlobalPlayerPrefs {
  volume: number;
  audioDownmixStereo: boolean;
  eqEnabled: boolean;
  nightMode: boolean;
  eqBands: number[];
  subVisible: boolean;
  subScale: number;
  subColor: string;
  aspectMode: string;
}

export interface PerVideoPrefs {
  speed: number;
  audioTrackId: number | null;
  externalSubPath: string | null;
  saturation: number;
  contrast: number;
  brightness: number;
  gamma: number;
  mirror: boolean;
  zoomPercent: number;
  rotate: number;
  sharpen: number;
  subDelay: number;
  audioDelay: number;
}

export interface PlaybackInitOptions extends GlobalPlayerPrefs, PerVideoPrefs {
  externalAudioUrl?: string | null;
  userAgent?: string | null;
}

export interface StreamEntry {
  id: string;
  url: string;
  title: string;
  pinned: boolean;
  addedAtMs: number;
  lastPlayedAtMs: number;
  group: string;
}

export interface M3uSource {
  id: string;
  name: string;
  sourceType: string;
  location: string;
  channelCount: number;
  updatedAtMs: number;
}

export interface DownloadedStreamRecord {
  url: string;
  filePath: string;
  fileName: string;
  sizeBytes: number;
  downloadedAtMs: number;
}

export interface CloudAccount {
  id: string;
  provider: CloudProvider;
  name: string;
  url: string;
  username: string;
  password: string;
  clientId: string;
  clientSecret: string;
  accessToken: string;
  refreshToken: string;
  tokenExpiryMs: number;
}

export interface VideoBookmark {
  id: string;
  timeSec: number;
  label: string;
  createdAtMs: number;
}

export interface AppPersistedState {
  themeEngine: ThemeEngineId;
  subVariant: string;
  glassAccent: string;
  lightMode: boolean;
  folderViewMode: FolderViewMode;
  folderSort: FolderSortMode;
  videoViewMode: VideoViewMode;
  otaRepo: string;
  customFolders: string[];
  positions: Record<string, WatchProgressEntry>;
  watchLater: string[];
  history: string[];
  globalPrefs: GlobalPlayerPrefs;
  videoPrefs: Record<string, PerVideoPrefs>;
  streamHistory: StreamEntry[];
  streamHistoryLimit: number;
  m3uSources: M3uSource[];
  downloadedStreams: Record<string, DownloadedStreamRecord>;
  cloudAccounts: CloudAccount[];
  lanServerPort: number;
  bookmarks: Record<string, VideoBookmark[]>;
  ytSponsorBlock: boolean;
  ytCornerDownloadBtn?: boolean;
  ytIncognitoDownload: boolean;
  ytPreferredQuality: number;
  ytHistory: YtVideoCard[];
}

export interface AudioTrackInfo {
  id: number;
  title: string;
  lang: string;
  codec: string;
  channels: number;
  selected: boolean;
}

export interface PlayerSnapshot {
  active: boolean;
  idleActive: boolean;
  isPlaying: boolean;
  positionValid: boolean;
  positionSec: number;
  durationSec: number;
  volume: number;
  speed: number;
  videoWidth: number;
  videoHeight: number;
  isMiniPlayer: boolean;
  abLoopA: number | null;
  abLoopB: number | null;
  saturation: number;
  contrast: number;
  brightness: number;
  gamma: number;
  mirror: boolean;
  zoomPercent: number;
  rotate: number;
  sharpen: number;
  subVisible: boolean;
  subScale: number;
  subColor: string;
  subDelay: number;
  audioDelay: number;
  eqEnabled: boolean;
  nightMode: boolean;
  eqBands: number[];
  aspectMode: string;
  eofReached: boolean;
  audioTracks: AudioTrackInfo[];
  audioDownmixStereo: boolean;
}

export interface VideoNerdStats {
  videoCodec: string;
  audioCodec: string;
  width: number;
  height: number;
  fps: number;
  videoBitrateKbps: number;
  audioBitrateKbps: number;
  hwdecCurrent: string;
  audioChannels: string;
  droppedFrames: number;
}

export interface FileDetails {
  path: string;
  fileName: string;
  folderPath: string;
  size: number;
  extension: string;
  modifiedMs: number;
  exists: boolean;
}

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

export interface M3uFileLoadResult {
  path: string;
  fileName: string;
  channels: IptvChannel[];
}

export interface StreamDownloadTask {
  id: string;
  url: string;
  title: string;
  outputPath: string;
  status: string;
  percent: number;
  downloadedBytes: number;
  totalBytes: number;
  segmentsDone: number;
  segmentsTotal: number;
  speedText: string;
  message: string;
  error: string | null;
}

export interface DuplicateCheckResult {
  isDuplicate: boolean;
  layer: string;
  existingPath: string;
  suggestedName: string;
}

export interface CloudEntry {
  id: string;
  name: string;
  isDir: boolean;
  size: number;
  path: string;
  playUrl: string;
  extension: string;
}

export interface CloudResolvedLink {
  fileId: string;
  streamUrl: string;
  title: string;
}

export interface OAuthPollResult {
  status: "idle" | "pending" | "success" | "error";
  message: string;
  account: CloudAccount | null;
}

export interface LanServerStatus {
  running: boolean;
  port: number;
  lanIp: string;
  webUrl: string;
  m3uUrl: string;
  videoCount: number;
}

export interface OtaCheckResult {
  currentVersion: string;
  latestVersion: string;
  hasUpdate: boolean;
  msiUrl: string;
  msiName: string;
  msiSize: number;
  expectedSha256: string;
  releaseNotes: string;
}

export interface OtaDownloadStatus {
  downloading: boolean;
  percent: number;
  downloadedBytes: number;
  totalBytes: number;
  speedText: string;
  message: string;
  error: string | null;
}
export interface VaultStatus {
  initialized: boolean;
  unlocked: boolean;
  isDecoy: boolean;
  hasDecoy: boolean;
  autoLockOnMinimize: boolean;
  itemCount: number;
}

export interface VaultItemView {
  id: string;
  name: string;
  extension: string;
  size: number;
  addedAtMs: number;
  streamUrl: string;
}

export interface VaultOpProgress {
  active: boolean;
  kind: string;
  currentName: string;
  doneCount: number;
  totalCount: number;
  percent: number;
  message: string;
  error: string | null;
}
export interface YtVideoCard {
  id: string;
  title: string;
  channel: string;
  url: string;
  thumbnail: string;
  durationText: string;
  durationSec: number;
  viewCount: number;
}

export interface YtEngineStatus {
  installed: boolean;
  version: string;
  updating: boolean;
  percent: number;
  message: string;
  loggedIn: boolean;
  hasFfmpeg: boolean;
}

export interface YtQualityOption {
  height: number;
  label: string;
  videoUrl: string;
  audioUrl: string | null;
  userAgent?: string | null;
  fps: number;
  ext: string;
}

export interface YtSubtitleTrack {
  lang: string;
  label: string;
  url: string;
  autoGenerated: boolean;
}

export interface SponsorSegment {
  category: string;
  start: number;
  end: number;
}

export interface YtResolvedVideo {
  id: string;
  title: string;
  channel: string;
  thumbnail: string;
  durationSec: number;
  webpageUrl: string;
  isLive: boolean;
  qualities: YtQualityOption[];
  subtitles: YtSubtitleTrack[];
  sponsorSegments: SponsorSegment[];
}

export interface YtDownloadTask {
  id: string;
  url: string;
  title: string;
  mode: string;
  status: string;
  percent: number;
  speedText: string;
  message: string;
  outputPath: string;
  error: string | null;
}