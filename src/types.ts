export type ThemeEngineId = "liquid_glass" | "cinema_showcase" | "pro_monitor" | "pure_amoled";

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
  customFolders: string[];
  positions: Record<string, WatchProgressEntry>;
  watchLater: string[];
  history: string[];
}

export interface PlayerSnapshot {
  active: boolean;
  isPlaying: boolean;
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
}