import type {
  AppShellState,
  MetadataSettings,
  LibraryMode,
  MovieRecord,
  OnlineSubtitleResult,
  OrganizationSettings,
  PlayerSettings,
  PosterBackfillSummary,
  ScanAutomationOptions,
  ScanProgress,
  ScanSummary
} from "../../shared/contracts";

declare global {
  interface Window {
    desktopApi: {
      getAppState: () => Promise<AppShellState>;
      saveMetadataSettings: (settings: MetadataSettings) => Promise<AppShellState>;
      saveOrganizationSettings: (settings: OrganizationSettings) => Promise<AppShellState>;
      pickScanFolder: (options: ScanAutomationOptions) => Promise<ScanSummary>;
      listMovies: (query?: string, limit?: number, offset?: number) => Promise<MovieRecord[]>;
      countMovies: (query?: string) => Promise<number>;
      listAllMovies: () => Promise<MovieRecord[]>;
      ensureMoviePosters: (movieIds: string[]) => Promise<PosterBackfillSummary>;
      refreshMoviePosters: (movieIds: string[]) => Promise<PosterBackfillSummary>;
      backfillMissingPosters: () => Promise<PosterBackfillSummary>;
      scanLibraries: (mode?: LibraryMode) => Promise<ScanSummary>;
      cancelScan: () => Promise<void>;
      addLibraryRoot: (mode: LibraryMode) => Promise<AppShellState>;
      moveMovie: (movieId: string, mode: LibraryMode) => Promise<MovieRecord>;
      moveMovies: (movieIds: string[], mode: LibraryMode) => Promise<MovieRecord[]>;
      unlockGentle: (pin: string) => Promise<{ ok: boolean; message: string }>;
      getActressPhotos: () => Promise<Record<string, string>>;
      refreshActressPhotos: () => Promise<Record<string, string>>;
      playerFetchSubtitles: (dvdId: string) => Promise<OnlineSubtitleResult[]>;
      playerDownloadSubtitle: (url: string) => Promise<string>;
      playerGetSettings: () => Promise<PlayerSettings>;
      playerSaveSettings: (settings: PlayerSettings) => Promise<void>;
      playerGetFileUrl: (filePath: string) => Promise<string>;
      onScanProgress: (handler: (progress: ScanProgress) => void) => () => void;
    };
  }
}

export {};
