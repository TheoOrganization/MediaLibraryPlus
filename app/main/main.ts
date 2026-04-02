import path from "node:path";
import { app, BrowserWindow, dialog, ipcMain } from "electron";
import { DatabaseClient } from "../database/database";
import { moveMovieToMode } from "../services/fileService";
import { DEFAULT_SCAN_OPTIONS, scanLibraries } from "../services/libraryScanner";
import { enrichMoviePoster } from "../services/metadataService";
import type {
  AppShellState,
  MetadataSettings,
  LibraryMode,
  LibraryRoots,
  MovieRecord,
  OrganizationSettings,
  PosterBackfillSummary,
  ScanAutomationOptions,
  ScanMode,
  ScanProgress,
  ScanSummary
} from "../shared/contracts";

let mainWindow: BrowserWindow | null = null;
let database: DatabaseClient;
let gentleUnlocked = false;

app.disableHardwareAcceleration();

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

  mainWindow.webContents.on("did-fail-load", (_event, errorCode, errorDescription, validatedURL) => {
    console.error("Renderer failed to load", {
      errorCode,
      errorDescription,
      validatedURL
    });
  });

  mainWindow.webContents.on(
    "console-message",
    (_event, level, message, line, sourceId) => {
      console.log("Renderer console", {
        level,
        message,
        line,
        sourceId
      });
    }
  );

  mainWindow.webContents.on("render-process-gone", (_event, details) => {
    console.error("Renderer process exited", details);
  });

  mainWindow.webContents.on("dom-ready", () => {
    if (rendererUrl) {
      mainWindow?.webContents.openDevTools({ mode: "detach" });
    }
  });

  mainWindow.webContents.on("did-finish-load", () => {
    void mainWindow?.webContents
      .executeJavaScript(
        `({
          href: window.location.href,
          title: document.title,
          readyState: document.readyState,
          bodyText: document.body?.innerText ?? "",
          hasDesktopApi: typeof window.desktopApi !== "undefined",
          rootHtml: document.getElementById("root")?.innerHTML ?? ""
        })`,
        true
      )
      .then((snapshot) => {
        console.log("Renderer snapshot", snapshot);
      })
      .catch((error) => {
        console.error("Renderer snapshot failed", error);
      });

    setTimeout(() => {
      void mainWindow?.webContents
        .executeJavaScript(
          `({
            bodyText: document.body?.innerText ?? "",
            rootHtml: document.getElementById("root")?.innerHTML ?? ""
          })`,
          true
        )
        .then((snapshot) => {
          console.log("Renderer delayed snapshot", snapshot);
        })
        .catch((error) => {
          console.error("Renderer delayed snapshot failed", error);
        });
    }, 3000);
  });
}

function buildShellState(): AppShellState {
  return {
    version: app.getVersion(),
    platform: process.platform,
    gentleUnlocked,
    roots: database.getRoots(),
    starterPinHint: database.getStarterPinHint(),
    usesStarterPin: database.usesStarterPin(),
    metadataSettings: database.getMetadataSettings(),
    organizationSettings: database.getOrganizationSettings()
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

function registerHandlers(): void {
  ipcMain.handle("app:getState", async () => {
    console.log("IPC app:getState start");
    const state = buildShellState();
    console.log("IPC app:getState done", {
      gentleUnlocked: state.gentleUnlocked,
      normalRoots: state.roots.normal.length,
      gentleRoots: state.roots.gentle.length
    });
    return state;
  });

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

  ipcMain.handle("movies:list", async (_event, args?: { query?: string }) => {
    return database.listMovies({
      includeGentle: gentleUnlocked,
      query: args?.query ?? ""
    });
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

    return scanLibraries(database, rootsToScan, {
      mode: targetMode,
      onProgress: emitScanProgress,
      scanOptions
    });
  });

  ipcMain.handle("movies:scan", async (_event, mode?: LibraryMode) => {
    if (!mode) {
      return scanLibraries(database, database.getRoots(), {
        mode: "all",
        onProgress: emitScanProgress,
        scanOptions: DEFAULT_SCAN_OPTIONS
      });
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

    return scanLibraries(database, rootsToScan, {
      mode,
      onProgress: emitScanProgress,
      scanOptions: {
        ...DEFAULT_SCAN_OPTIONS,
        addToNormalModeLibrary: mode === "normal",
        addToGentleModeLibrary: mode === "gentle"
      }
    });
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

  ipcMain.handle("library:removeRoot", async (_event, mode: LibraryMode, rootPath: string) => {
    const roots = database.getRoots();
    database.setRoots({
      ...roots,
      [mode]: roots[mode].filter((r) => r !== rootPath)
    });
    return buildShellState();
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

  ipcMain.handle("auth:setGentlePin", async (_event, pin: string) => {
    const normalizedPin = pin.trim();
    if (!/^\d{4,8}$/.test(normalizedPin)) {
      return {
        ok: false,
        message: "Library PIN must be 4 to 8 digits."
      };
    }

    database.setGentlePin(normalizedPin);
    gentleUnlocked = false;
    return {
      ok: true,
      message: "Library PIN saved. Use it to unlock the gentle library in future sessions."
    };
  });
}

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
