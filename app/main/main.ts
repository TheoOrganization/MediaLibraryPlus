import path from "node:path";
import fs from "node:fs/promises";
import { app, BrowserWindow, dialog, ipcMain, shell } from "electron";
import { DatabaseClient } from "../database/database";
import { moveMovieToMode } from "../services/fileService";
import { DEFAULT_SCAN_OPTIONS, scanLibraries, createCancelToken, type CancelToken } from "../services/libraryScanner";
import { enrichMoviePoster } from "../services/metadataService";
import type {
  AppShellState,
  MetadataSettings,
  LibraryMode,
  LibraryRoots,
  MovieRecord,
  OnlineSubtitleResult,
  OrganizationSettings,
  PlayerSettings,
  PosterBackfillSummary,
  ScanAutomationOptions,
  ScanMode,
  ScanProgress,
  ScanSummary
} from "../shared/contracts";

let mainWindow: BrowserWindow | null = null;
let database: DatabaseClient;
let gentleUnlocked = false;
let activeScanToken: CancelToken | null = null;

function createWindow(): void {
  mainWindow = new BrowserWindow({
    width: 1480,
    height: 920,
    minWidth: 1180,
    minHeight: 760,
    title: "MLA+",
    backgroundColor: "#0f1217",
    webPreferences: {
      preload: path.join(__dirname, "preload.js"),
      contextIsolation: true,
      nodeIntegration: false
    }
  });

  const rendererUrl = process.env.ELECTRON_RENDERER_URL;
  if (rendererUrl) {
    void mainWindow.loadURL(rendererUrl);
  } else {
    void mainWindow.loadFile(path.join(__dirname, "../renderer/index.html"));
  }

  // Forward renderer console messages to the main process terminal for debugging
  mainWindow.webContents.on("console-message", (_event, level, message, line, sourceId) => {
    const levelName = level === 0 ? "LOG" : level === 1 ? "WARNING" : level === 2 ? "ERROR" : `LVL${level}`;
    // Print a compact log line to terminal
    // eslint-disable-next-line no-console
    console.log(`[renderer:${levelName}] ${message} (${sourceId}:${line})`);
  });

  // Also log unhandled renderer crashes
  mainWindow.webContents.on("render-process-gone", (_event, details) => {
    // eslint-disable-next-line no-console
    console.error(`[renderer:CRASH] Reason=${details.reason} exitCode=${details.exitCode}`);
  });
}

function buildShellState(): AppShellState {
  return {
    version: app.getVersion(),
    platform: process.platform,
    gentleUnlocked,
    roots: database.getRoots(),
    starterPinHint: database.getStarterPinHint(),
    metadataSettings: database.getMetadataSettings(),
    organizationSettings: database.getOrganizationSettings(),
    subtitleDirs: database.getSubtitleDirs()
  };
}

function emitScanProgress(progress: ScanProgress): void {
  mainWindow?.webContents.send("scan:progress", progress);
}

function emptyScanSummary(scannedRoots?: LibraryRoots): ScanSummary {
  return {
    discovered: 0,
    imported: 0,
    skipped: 0,
    errors: [],
    invalidFiles: [],
    scannedRoots: scannedRoots ?? {
      normal: [],
      gentle: []
    },
    duplicateGroups: [],
    cancelled: true
  };
}

function buildCancelledProgress(mode: ScanMode): ScanProgress {
  return {
    stage: "cancelled",
    mode,
    currentRoot: null,
    currentFile: null,
    processedFiles: 0,
    totalFiles: 0,
    imported: 0,
    skipped: 0,
    message: "Folder selection was cancelled."
  };
}

function resolveTargetMode(options: ScanAutomationOptions): LibraryMode {
  if (options.addToNormalModeLibrary === options.addToGentleModeLibrary) {
    throw new Error("Select either Normal Mode library or Gentle Mode library.");
  }

  return options.addToGentleModeLibrary ? "gentle" : "normal";
}

function emptyPosterBackfillSummary(requested: number): PosterBackfillSummary {
  return {
    requested,
    updated: 0,
    skipped: 0,
    errors: []
  };
}

async function backfillMoviePosters(
  movieIds: string[],
  options?: {
    forceRefresh?: boolean;
  }
): Promise<PosterBackfillSummary> {
  const summary = emptyPosterBackfillSummary(movieIds.length);
  const metadataSettings = database.getMetadataSettings();
  const forceRefresh = options?.forceRefresh ?? false;

  for (let index = 0; index < movieIds.length; index += 1) {
    const movieId = movieIds[index];
    const movie = database.getMovie(movieId);
    if (!movie) {
      summary.skipped += 1;
      summary.errors.push(`${movieId} - Movie not found.`);
      continue;
    }

    if (movie.posterUrl && !forceRefresh) {
      summary.skipped += 1;
      continue;
    }

    emitScanProgress({
      stage: "processing",
      mode: "all",
      currentRoot: movie.folderPath,
      currentFile: movie.sourcePath,
      processedFiles: index,
      totalFiles: movieIds.length,
      imported: 0,
      skipped: summary.skipped,
      message: `Generating poster for ${movie.title}`
    });

    try {
      const posterUrl = await enrichMoviePoster(database, movie.id, metadataSettings, {
        forceRefresh,
        onProgress: emitScanProgress,
        progress: {
          stage: "processing",
          mode: "all",
          currentRoot: movie.folderPath,
          currentFile: movie.sourcePath,
          processedFiles: index,
          totalFiles: movieIds.length,
          imported: 0,
          skipped: summary.skipped,
          message: `Generating poster for ${movie.title}`
        }
      });

      if (posterUrl) {
        summary.updated += 1;
      } else {
        summary.skipped += 1;
      }
    } catch (error) {
      summary.skipped += 1;
      summary.errors.push(
        `${movie.sourcePath} - ${error instanceof Error ? error.message : "Poster backfill failed."}`
      );
    }
  }

  emitScanProgress({
    stage: "completed",
    mode: "all",
    currentRoot: null,
    currentFile: null,
    processedFiles: movieIds.length,
    totalFiles: movieIds.length,
    imported: summary.updated,
    skipped: summary.skipped,
    message: summary.updated > 0 ? "Poster backfill completed." : "Poster backfill finished."
  });

  return summary;
}

async function fetchSubtitleCatResults(query: string): Promise<OnlineSubtitleResult[]> {
  async function searchOnce(q: string): Promise<OnlineSubtitleResult[]> {
    const url = `https://www.subtitlecat.com/index.php?search=${encodeURIComponent(q)}`;
    const response = await fetch(url, {
      headers: {
        "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/122.0.0.0 Safari/537.36",
        "Accept": "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8",
        "Accept-Language": "en-US,en;q=0.5"
      }
    });
    if (!response.ok) return [];
    const html = await response.text();
    const results: OnlineSubtitleResult[] = [];

    // New: Match subtitle rows by looking for lines with SONE-184 and a download link
    // Each row is a | delimited line, so split by lines and look for download links
    const lines = html.split(/\r?\n/);
    for (const line of lines) {
      // Look for download link (e.g. href="/sub/xxxxxx/filename.srt")
      const linkMatch = line.match(/href=\"(\/sub\/[^\"]+\.srt)\"/i);
      if (!linkMatch) continue;
      const rawUrl = linkMatch[1];
      const downloadUrl = `https://www.subtitlecat.com${rawUrl}`;

      // Extract title (e.g. SONE-184-xxx)
      const titleMatch = line.match(/>(SONE-[^<]+)</i) || line.match(/>([^<]{3,})<\/a>/i);
      const title = titleMatch?.[1]?.trim() ?? q;

      // Extract language (look for e.g. translated from English, or flag alt)
      const langMatch = line.match(/translated from ([A-Za-z]+)/i) || line.match(/alt=\"([A-Za-z ]{2,30})\"/i);
      const language = langMatch?.[1]?.trim() ?? "Unknown";
      const langCode = language.toLowerCase().slice(0, 2);

      const id = `${langCode}-${results.length}`;
      if (!results.some((r) => r.downloadUrl === downloadUrl)) {
        results.push({ id, title, language, languageCode: langCode, downloadUrl, downloads: 0 });
      }
    }
    return results.slice(0, 30);
  }
  try {
    let results = await searchOnce(query);
    if (results.length === 0 && query !== query.toUpperCase()) {
      results = await searchOnce(query.toUpperCase());
    }
    return results;
  } catch {
    return [];
  }
}

function registerHandlers(): void {
  ipcMain.handle("app:getState", async () => buildShellState());

  ipcMain.handle("settings:saveMetadata", async (_event, settings: MetadataSettings) => {
    database.setMetadataSettings(settings);
    return buildShellState();
  });

  ipcMain.handle(
    "settings:saveOrganization",
    async (_event, settings: OrganizationSettings) => {
      database.setOrganizationSettings(settings);
      return buildShellState();
    }
  );

  ipcMain.handle("movies:list", async (_event, args?: { query?: string; limit?: number; offset?: number }) => {
    return database.listMovies({
      includeGentle: gentleUnlocked,
      query: args?.query ?? "",
      limit: args?.limit ?? 200,
      offset: args?.offset ?? 0
    });
  });

  ipcMain.handle("movies:count", async (_event, args?: { query?: string }) => {
    return database.countMovies({
      includeGentle: gentleUnlocked,
      query: args?.query ?? ""
    });
  });

  // Always returns all movies from both modes — used for actress directory
  ipcMain.handle("movies:listAll", async () => {
    return database.listMovies({ includeGentle: true, query: "", limit: 99999, offset: 0 });
  });

  ipcMain.handle("movies:ensurePosters", async (_event, movieIds: string[]) => {
    const dedupedIds = Array.from(new Set(movieIds)).filter(Boolean);
    return backfillMoviePosters(dedupedIds);
  });

  ipcMain.handle("movies:refreshPosters", async (_event, movieIds: string[]) => {
    const dedupedIds = Array.from(new Set(movieIds)).filter(Boolean);
    return backfillMoviePosters(dedupedIds, {
      forceRefresh: true
    });
  });

  ipcMain.handle("movies:backfillPosters", async () => {
    const movieIds = database
      .listMovies({
        includeGentle: true,
        query: ""
      })
      .filter((movie) => !movie.posterUrl)
      .map((movie) => movie.id);

    return backfillMoviePosters(movieIds);
  });

  ipcMain.handle("movies:pickScan", async (_event, scanOptions: ScanAutomationOptions) => {
    const targetMode = resolveTargetMode(scanOptions);
    const result = await dialog.showOpenDialog(mainWindow!, {
      properties: ["openDirectory", "createDirectory"]
    });

    if (result.canceled || result.filePaths.length === 0) {
      emitScanProgress(buildCancelledProgress(targetMode));
      return emptyScanSummary();
    }

    const currentRoots = database.getRoots();
    const nextRoots = {
      ...currentRoots,
      [targetMode]: Array.from(new Set([...currentRoots[targetMode], ...result.filePaths]))
    };
    database.setRoots(nextRoots);

    const rootsToScan: LibraryRoots =
      targetMode === "normal"
        ? { normal: result.filePaths, gentle: [] }
        : { normal: [], gentle: result.filePaths };

    activeScanToken = createCancelToken();
    try {
      return await scanLibraries(database, rootsToScan, {
        mode: targetMode,
        onProgress: emitScanProgress,
        scanOptions,
        cancelToken: activeScanToken
      });
    } finally {
      activeScanToken = null;
    }
  });

  ipcMain.handle("movies:scan", async (_event, mode?: LibraryMode) => {
    if (!mode) {
      activeScanToken = createCancelToken();
      try {
        return await scanLibraries(database, database.getRoots(), {
          mode: "all",
          onProgress: emitScanProgress,
          scanOptions: DEFAULT_SCAN_OPTIONS,
          cancelToken: activeScanToken
        });
      } finally {
        activeScanToken = null;
      }
    }

    const result = await dialog.showOpenDialog(mainWindow!, {
      properties: ["openDirectory", "createDirectory"]
    });

    if (result.canceled || result.filePaths.length === 0) {
      emitScanProgress(buildCancelledProgress(mode));
      return emptyScanSummary();
    }

    const currentRoots = database.getRoots();
    const nextRoots = {
      ...currentRoots,
      [mode]: Array.from(new Set([...currentRoots[mode], ...result.filePaths]))
    };
    database.setRoots(nextRoots);

    const rootsToScan: LibraryRoots =
      mode === "normal"
        ? { normal: result.filePaths, gentle: [] }
        : { normal: [], gentle: result.filePaths };

    activeScanToken = createCancelToken();
    try {
      return await scanLibraries(database, rootsToScan, {
        mode,
        onProgress: emitScanProgress,
        scanOptions: {
          ...DEFAULT_SCAN_OPTIONS,
          addToNormalModeLibrary: mode === "normal",
          addToGentleModeLibrary: mode === "gentle"
        },
        cancelToken: activeScanToken
      });
    } finally {
      activeScanToken = null;
    }
  });

  ipcMain.handle("scan:cancel", () => {
    if (activeScanToken) {
      activeScanToken.cancelled = true;
    }
  });

  ipcMain.handle("library:addRoot", async (_event, mode: LibraryMode) => {
    const result = await dialog.showOpenDialog(mainWindow!, {
      properties: ["openDirectory", "createDirectory"]
    });

    if (!result.canceled && result.filePaths.length > 0) {
      const roots = database.getRoots();
      database.setRoots({
        ...roots,
        [mode]: [...roots[mode], ...result.filePaths]
      });
    }

    return buildShellState();
  });

  ipcMain.handle("settings:pickLibraryFolder", async () => {
    const result = await dialog.showOpenDialog(mainWindow!, {
      title: "Choose library storage folder",
      properties: ["openDirectory", "createDirectory"]
    });

    if (result.canceled || result.filePaths.length === 0) {
      return null;
    }

    return result.filePaths[0];
  });

  ipcMain.handle("shell:openFile", async (_event, filePath: string) => {
    await shell.openPath(filePath);
  });

  ipcMain.handle("shell:showInFolder", (_event, filePath: string) => {
    shell.showItemInFolder(filePath);
  });

  ipcMain.handle(
    "movies:moveMode",
    async (_event, movieId: string, mode: LibraryMode) => {
      return moveMovieToMode(database, movieId, mode);
    }
  );

  ipcMain.handle(
    "movies:batchMoveMode",
    async (_event, movieIds: string[], mode: LibraryMode) => {
      const moved: MovieRecord[] = [];
      for (const movieId of movieIds) {
        moved.push(await moveMovieToMode(database, movieId, mode));
      }
      return moved;
    }
  );

  ipcMain.handle(
    "duplicates:resolve",
    async (_event, keepPath: string, deletePaths: string[], gentleUnlocked?: boolean) => {
      let deleted = 0;
      let blocked = 0;
      for (const p of deletePaths) {
        try {
          const movieId = database.findMovieIdBySourcePath(p);
          const movie = movieId ? database.getMovie(movieId) : null;

          if (movie && movie.libraryMode === "gentle" && !gentleUnlocked) {
            blocked += 1;
            continue;
          }

          await fs.unlink(p).catch(() => undefined);

          if (movieId) {
            database.deleteMovie(movieId);
          }

          deleted += 1;
        } catch (error) {
          // ignore individual delete errors but proceed
          // eslint-disable-next-line no-console
          console.error(`Failed to delete duplicate ${p}: ${error instanceof Error ? error.message : String(error)}`);
        }
      }

      return { deleted, blocked };
    }
  );

  ipcMain.handle("auth:unlockGentle", async (_event, pin: string) => {
    if (!database.verifyGentlePin(pin)) {
      return {
        ok: false,
        message: "Incorrect PIN."
      };
    }

    gentleUnlocked = true;
    return {
      ok: true,
      message: "Gentle library unlocked for this session."
    };
  });

  ipcMain.handle("actress:getPhotos", async () => {
    return database.getAllActressPhotos();
  });

  ipcMain.handle("actress:refreshPhotos", async () => {
    const { enrichActressPhotos } = await import("../services/metadataService");
    const allMovies = database.listMovies({ includeGentle: true, query: "" });
    const names = new Set<string>();
    for (const movie of allMovies) {
      for (const name of movie.actresses) {
        if (name.trim()) names.add(name);
      }
    }
    await enrichActressPhotos(database, Array.from(names));
    return database.getAllActressPhotos();
  });

  ipcMain.handle("actress:setPhoto", async (_event, name: string) => {
    // Let the user pick an image file and store a file:// URL in DB
    const result = await dialog.showOpenDialog(mainWindow!, {
      title: `Choose photo for ${name}`,
      properties: ["openFile"],
      filters: [
        { name: "Images", extensions: ["png", "jpg", "jpeg", "webp", "gif"] },
      ],
    });

    if (result.canceled || result.filePaths.length === 0) {
      return database.getAllActressPhotos();
    }

    const picked = result.filePaths[0];
    const normalized = picked.replace(/\\/g, "/");
    const url = `file:///${normalized}`;
    database.setActressPhoto(name, url);
    return database.getAllActressPhotos();
  });

  ipcMain.handle("actress:removePhoto", async (_event, name: string) => {
    database.deleteActressPhoto(name);
    return database.getAllActressPhotos();
  });

  ipcMain.handle("player:fetchSubtitles", async (_event, dvdId: string): Promise<OnlineSubtitleResult[]> => {
    return fetchSubtitleCatResults(dvdId);
  });

  ipcMain.handle("player:downloadSubtitle", async (_event, url: string): Promise<string | null> => {
    try {
      const response = await fetch(url, {
        headers: {
          "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36"
        }
      });
      if (!response.ok) return null;
      return await response.text();
    } catch {
      return null;
    }
  });

  ipcMain.handle("player:getSettings", () => {
    return database.getPlayerSettings();
  });

  ipcMain.handle("player:saveSettings", (_event, settings: PlayerSettings) => {
    database.setPlayerSettings(settings);
    return settings;
  });

  ipcMain.handle("player:getFileUrl", (_event, filePath: string): string => {
    // Convert Windows backslashes and return file:// URL for the renderer
    const normalized = filePath.replace(/\\/g, "/");
    return `file:///${normalized}`;
  });
}

app.commandLine.appendSwitch("disable-gpu-shader-disk-cache");
app.commandLine.appendSwitch("disable-http-cache");

app.whenReady().then(() => {
  const databasePath = path.join(app.getPath("userData"), "mla-plus.db");
  database = new DatabaseClient(databasePath);
  registerHandlers();
  createWindow();

  app.on("activate", () => {
    if (BrowserWindow.getAllWindows().length === 0) {
      createWindow();
    }
  });
});

app.on("window-all-closed", () => {
  if (process.platform !== "darwin") {
    app.quit();
  }
});

app.on("before-quit", () => {
  database?.close();
});
