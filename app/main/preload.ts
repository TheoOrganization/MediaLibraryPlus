import { contextBridge, ipcRenderer } from "electron";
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
} from "../shared/contracts";

const api = {
  getAppState: (): Promise<AppShellState> => ipcRenderer.invoke("app:getState"),
  saveMetadataSettings: (settings: MetadataSettings): Promise<AppShellState> =>
    ipcRenderer.invoke("settings:saveMetadata", settings),
  saveOrganizationSettings: (settings: OrganizationSettings): Promise<AppShellState> =>
    ipcRenderer.invoke("settings:saveOrganization", settings),
  pickScanFolder: (options: ScanAutomationOptions): Promise<ScanSummary> =>
    ipcRenderer.invoke("movies:pickScan", options),
  listMovies: (query?: string): Promise<MovieRecord[]> =>
    ipcRenderer.invoke("movies:list", { query }),
  ensureMoviePosters: (movieIds: string[]): Promise<PosterBackfillSummary> =>
    ipcRenderer.invoke("movies:ensurePosters", movieIds),
  refreshMoviePosters: (movieIds: string[]): Promise<PosterBackfillSummary> =>
    ipcRenderer.invoke("movies:refreshPosters", movieIds),
  backfillMissingPosters: (): Promise<PosterBackfillSummary> =>
    ipcRenderer.invoke("movies:backfillPosters"),
  scanLibraries: (mode?: LibraryMode): Promise<ScanSummary> =>
    ipcRenderer.invoke("movies:scan", mode),
  addLibraryRoot: (mode: LibraryMode): Promise<AppShellState> =>
    ipcRenderer.invoke("library:addRoot", mode),
  removeLibraryRoot: (mode: LibraryMode, rootPath: string): Promise<AppShellState> =>
    ipcRenderer.invoke("library:removeRoot", mode, rootPath),
  moveMovie: (movieId: string, mode: LibraryMode): Promise<MovieRecord> =>
    ipcRenderer.invoke("movies:moveMode", movieId, mode),
  moveMovies: (movieIds: string[], mode: LibraryMode): Promise<MovieRecord[]> =>
    ipcRenderer.invoke("movies:batchMoveMode", movieIds, mode),
  unlockGentle: (pin: string): Promise<{ ok: boolean; message: string }> =>
    ipcRenderer.invoke("auth:unlockGentle", pin),
  setGentlePin: (pin: string): Promise<{ ok: boolean; message: string }> =>
    ipcRenderer.invoke("auth:setGentlePin", pin),
  onScanProgress: (handler: (progress: ScanProgress) => void): (() => void) => {
    const listener = (_event: Electron.IpcRendererEvent, progress: ScanProgress) => {
      handler(progress);
    };
    ipcRenderer.on("scan:progress", listener);
    return () => {
      ipcRenderer.removeListener("scan:progress", listener);
    };
  }
};

contextBridge.exposeInMainWorld("desktopApi", api);

export type DesktopApi = typeof api;
