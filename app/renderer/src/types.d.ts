import type {
  AppShellState,
  MetadataSettings,
  LibraryMode,
  MovieRecord,
  OrganizationSettings,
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
      listMovies: (query?: string) => Promise<MovieRecord[]>;
      ensureMoviePosters: (movieIds: string[]) => Promise<PosterBackfillSummary>;
      refreshMoviePosters: (movieIds: string[]) => Promise<PosterBackfillSummary>;
      backfillMissingPosters: () => Promise<PosterBackfillSummary>;
      scanLibraries: (mode?: LibraryMode) => Promise<ScanSummary>;
      addLibraryRoot: (mode: LibraryMode) => Promise<AppShellState>;
      removeLibraryRoot: (mode: LibraryMode, rootPath: string) => Promise<AppShellState>;
      moveMovie: (movieId: string, mode: LibraryMode) => Promise<MovieRecord>;
      moveMovies: (movieIds: string[], mode: LibraryMode) => Promise<MovieRecord[]>;
      unlockGentle: (pin: string) => Promise<{ ok: boolean; message: string }>;
      setGentlePin: (pin: string) => Promise<{ ok: boolean; message: string }>;
      onScanProgress: (handler: (progress: ScanProgress) => void) => () => void;
    };
  }
}

export {};
