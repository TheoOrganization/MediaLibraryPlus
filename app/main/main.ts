import path from "node:path";
import fs from "node:fs/promises";
import { app, BrowserWindow, dialog, ipcMain, net, protocol, shell } from "electron";
import { DatabaseClient } from "../database/database";
import { moveMovieToMode } from "../services/fileService";
import { DEFAULT_SCAN_OPTIONS, scanLibraries, createCancelToken, type CancelToken } from "../services/libraryScanner";
import { enrichMoviePoster } from "../services/metadataService";
import { extractVideoId, extractVideoIdCandidates } from "../shared/videoId";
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
  ScanSummary,
  SubtitleScanResult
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
    show: false,
    webPreferences: {
      preload: path.join(__dirname, "preload.js"),
      contextIsolation: true,
      nodeIntegration: false
    }
  });

  mainWindow.once("ready-to-show", () => {
    mainWindow?.show();
  });

  const rendererUrl = process.env.ELECTRON_RENDERER_URL;
  if (rendererUrl) {
    void mainWindow.loadURL(rendererUrl);
    // Open DevTools in development when running the renderer server
    if (process.env.ELECTRON_RENDERER_URL || process.env.DEBUG_ELECTRON) {
      mainWindow.webContents.openDevTools();
    }
  } else {
    void mainWindow.loadFile(path.join(__dirname, "../renderer/index.html"));
  }
}

function buildShellState(): AppShellState {
  return {
    version: app.getVersion(),
    platform: process.platform,
    gentleUnlocked,
    roots: database.getRoots(),
    subtitleDirs: database.getSubtitleDirs(),
    starterPinHint: database.getStarterPinHint(),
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
    duplicateGroups: [],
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

async function fetchSubtitleCatResults(query: string): Promise<OnlineSubtitleResult[]> {
  const HEADERS = {
    "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/122.0.0.0 Safari/537.36",
    "Accept": "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8",
    "Accept-Language": "en-US,en;q=0.5"
  };

  try {
    // Step 1: search page → collect group detail page links
    const searchUrl = `https://www.subtitlecat.com/index.php?search=${encodeURIComponent(query)}`;
    const searchResp = await fetch(searchUrl, { headers: HEADERS });
    if (!searchResp.ok) return [];
    const searchHtml = await searchResp.text();

    // Each row: <a href="subs/1354/MIAB-603-title.html">Title</a>  downloads count in same <tr>
    const groups: { id: string; path: string; title: string; downloads: number }[] = [];
    // Parse full table rows to capture download counts alongside hrefs
    const rowRegex = /<tr>([\s\S]*?)<\/tr>/gi;
    let row: RegExpExecArray | null;
    while ((row = rowRegex.exec(searchHtml)) !== null) {
      const rowHtml = row[1];
      const linkMatch = /href="subs\/(\d+)\/([^"]+\.html)"/.exec(rowHtml);
      if (!linkMatch) continue;
      const subId = linkMatch[1];
      const filename = linkMatch[2];
      const title = decodeURIComponent(filename.replace(/\.html$/, "").replace(/-/g, " "));
      const dlCountMatch = /(\d+)\s+downloads?/i.exec(rowHtml);
      const downloads = dlCountMatch ? parseInt(dlCountMatch[1], 10) : 0;
      groups.push({ id: subId, path: `/subs/${subId}/${filename}`, title, downloads });
    }

    if (groups.length === 0) return [];

    // Step 2: fetch each detail page in parallel, extract green-link download entries
    const results: OnlineSubtitleResult[] = [];
    await Promise.all(groups.map(async (group) => {
      try {
        const detailResp = await fetch(`https://www.subtitlecat.com${group.path}`, { headers: HEADERS });
        if (!detailResp.ok) return;
        const detailHtml = await detailResp.text();

        // Each language block: <div class="sub-single">...</div>
        const blockRegex = /<div class="sub-single">([\s\S]*?)<\/div>\s*(?:<\/div>|<!--)/gi;
        let bm: RegExpExecArray | null;
        while ((bm = blockRegex.exec(detailHtml)) !== null) {
          const block = bm[1];

          // Only process blocks that have a download link (green-link), not translate buttons
          // href and class are not adjacent — id= and onclick= appear between them
          if (!block.includes("green-link")) continue;
          const dlMatch = block.match(/href="(\/subs\/\d+\/[^"]+\.srt)"/i);
          if (!dlMatch) continue;

          const downloadUrl = `https://www.subtitlecat.com${dlMatch[1]}`;

          // Language code from img alt="..."
          const codeMatch = block.match(/alt="([a-zA-Z-]{2,10})"\s+class="flag"/i);
          const langCode = (codeMatch?.[1] ?? "").toLowerCase();

          // Language name from <span>Name</span>
          const nameMatch = block.match(/<span>([A-Za-z ()[\]/\-]{2,40})<\/span>/);
          const language = nameMatch?.[1]?.trim() ?? langCode;

          const id = `${group.id}-${langCode || results.length}`;
          if (!results.some((r) => r.downloadUrl === downloadUrl)) {
            results.push({ id, title: group.title, language, languageCode: langCode, downloadUrl, downloads: group.downloads });
          }
        }
      } catch { /* skip group */ }
    }));

    return results.sort((a, b) => b.downloads - a.downloads);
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
    "duplicates:resolve",
    async (_event, keepPath: string, deletePaths: string[]) => {
      const fsPromises = await import("node:fs/promises");
      for (const delPath of deletePaths) {
        try {
          await fsPromises.unlink(delPath);
        } catch {
          // file may already be gone — ignore
        }
      }
      // If the kept file isn't in the DB yet (edge case), re-scan will catch it.
      // If the deleted file was imported, remove it from DB.
      for (const delPath of deletePaths) {
        const id = database.findMovieIdBySourcePath(delPath);
        if (id) database.deleteMovie(id);
      }
    }
  );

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

  ipcMain.handle("player:fetchSubtitles", async (_event, dvdId: string): Promise<OnlineSubtitleResult[]> => {
    return fetchSubtitleCatResults(dvdId);
  });

  ipcMain.handle("player:downloadSubtitle", async (_event, url: string): Promise<string | null> => {
    try {
      // Local file — Node fetch doesn't support file:// so use fs directly
      if (url.startsWith("file://")) {
        const filePath = decodeURIComponent(url.replace(/^file:\/{2,3}/, ""));
        return await fs.readFile(filePath, "utf-8");
      }
      const response = await fetch(url, {
        headers: {
          "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/122.0.0.0 Safari/537.36",
          "Referer": "https://www.subtitlecat.com/"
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
    const normalized = filePath.replace(/\\/g, "/");
    return `app-media:///${normalized}`;
  });

  // ── Subtitle directory management ─────────────────────────────────────────

  ipcMain.handle("subtitle:addDir", async (): Promise<AppShellState> => {
    const result = await dialog.showOpenDialog(mainWindow!, {
      title: "Choose subtitle files folder",
      properties: ["openDirectory", "createDirectory"]
    });
    if (!result.canceled && result.filePaths.length > 0) {
      const dirs = database.getSubtitleDirs();
      database.setSubtitleDirs([...dirs, ...result.filePaths]);
    }
    return buildShellState();
  });

  ipcMain.handle("subtitle:removeDir", (_event, dir: string): AppShellState => {
    const dirs = database.getSubtitleDirs().filter((d) => d !== dir);
    database.setSubtitleDirs(dirs);
    return buildShellState();
  });

  ipcMain.handle("subtitle:scan", async (): Promise<SubtitleScanResult> => {
    const dirs = database.getSubtitleDirs();
    const SUB_EXTS = new Set([".srt", ".ass", ".vtt", ".ssa"]);
    let total = 0, matched = 0, skipped = 0, unmatched = 0;

    async function walkDir(dir: string): Promise<void> {
      let entries;
      try {
        entries = await fs.readdir(dir, { withFileTypes: true });
      } catch { return; }

      for (const entry of entries) {
        const fullPath = path.join(dir, entry.name);
        if (entry.isDirectory()) {
          await walkDir(fullPath);
        } else if (entry.isFile() && SUB_EXTS.has(path.extname(entry.name).toLowerCase())) {
          total++;
          const stem = path.basename(entry.name, path.extname(entry.name));
          // Try all videoId candidates from filename stem
          const vidCandidates = extractVideoIdCandidates(stem);
          let movie: { id: string; title: string } | null = null;
          for (const vid of vidCandidates) {
            movie = database.getMovieByVideoId(vid);
            if (movie) break;
          }
          if (!movie) { unmatched++; continue; }
          // Detect language from filename suffix e.g. "MIAB-603.en.srt" → "en"
          const parts = stem.split(".");
          const langPart = parts.length >= 2 ? parts[parts.length - 1] : "";
          const language = langPart.length >= 2 && langPart.length <= 5 ? langPart : "Unknown";
          try {
            database.upsertSubtitle(movie.id, fullPath, language);
            matched++;
          } catch {
            skipped++;
          }
        }
      }
    }

    for (const dir of dirs) {
      await walkDir(dir);
    }

    return { total, matched, skipped, unmatched };
  });
}

app.commandLine.appendSwitch("disable-gpu-shader-disk-cache");
app.commandLine.appendSwitch("disable-http-cache");
app.commandLine.appendSwitch("in-process-gpu");
app.commandLine.appendSwitch("disable-gpu-sandbox");
app.disableHardwareAcceleration();

// Register custom media scheme so the renderer can load local files
// regardless of whether it's served from http:// (dev) or file:// (prod)
protocol.registerSchemesAsPrivileged([
  { scheme: "app-media", privileges: { secure: true, standard: false, stream: true, supportFetchAPI: true } }
]);

app.whenReady().then(() => {
  // Serve local media files via app-media:///path/to/file so the renderer
  // can play them regardless of HTTP vs file origin (Chromium blocks file://)
  protocol.handle("app-media", (request) => {
    const filePath = request.url.slice("app-media:///".length);
    return net.fetch(`file:///${filePath}`);
  });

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
