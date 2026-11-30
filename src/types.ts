export type ThemeEngineId = "liquid_glass" | "cinema_showcase" | "pro_monitor" | "pure_amoled";
export type FolderViewMode = "grid" | "compact" | "list";
export type FolderSortMode = "name_asc" | "newest" | "most_videos" | "largest";
export type VideoViewMode = "grid" | "list";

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
  mirror: boolean;
  zoomPercent: number;
  subVisible: boolean;
  subScale: number;
  subColor: string;
  eqBands: number[];
  aspectMode: string;
  eofReached: boolean;
  audioTracks: AudioTrackInfo[];
  audioDownmixStereo: boolean;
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