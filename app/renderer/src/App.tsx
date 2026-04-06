import {
  startTransition,
  useDeferredValue,
  useEffect,
  useMemo,
  useRef,
  useState
} from "react";
import type {
  AppPage,
  AppShellState,
  DuplicateGroup,
  LibraryMode,
  MovieRecord,
  ScanAutomationOptions,
  ScanProgress,
  ScanSummary,
  SubtitleScanResult
} from "../../shared/contracts";
import {
  DEFAULT_ORGANIZATION_SETTINGS,
  ORGANIZATION_TEMPLATE_TOKENS,
} from "../../shared/organizationTemplates";
import { ActressesPage } from "./components/ActressesPage";
import { ContextMenu } from "./components/ContextMenu";
import { HomePage } from "./components/HomePage";
import { LibraryPage } from "./components/LibraryPage";
import { SearchPage } from "./components/SearchPage";
import { DuplicateResolutionModal } from "./components/DuplicateResolutionModal";
import { MovieTile } from "./components/MovieTile";
import { PinPromptDialog } from "./components/PinPromptDialog";
import { PlayerPage } from "./components/PlayerPage";
import { ScanOptionsDialog } from "./components/ScanOptionsDialog";
import { ScanToast } from "./components/ScanToast";
import { SettingsPage } from "./components/SettingsPage";
import { usePlayer } from "./hooks/usePlayer";
import { useSettings } from "./hooks/useSettings";
import {
  buildOrganizationPreview,
  buildPosterBackfillMessage,
  buildPosterRefreshMessage,
  buildScanStatusMessage,
  getProgressPercent,
  getRejectedStatusLabel,
  getScanStageLabel,
  inferActressFromPath,
} from "./utils";

const pages: { id: AppPage; label: string }[] = [
  { id: "home", label: "Home" },
  { id: "library", label: "Library" },
  { id: "search", label: "Search" },
  { id: "actresses", label: "Actresses" },
  { id: "player", label: "▶ Player" },
  { id: "settings", label: "Settings" }
];

const activeScanStages = new Set(["preparing", "discovering", "processing"]);

const MIN_DRAG_THRESHOLD = 5;




export function App() {
  const desktopApi = window.desktopApi;
  const [appState, setAppState] = useState<AppShellState | null>(null);
  const [movies, setMovies] = useState<MovieRecord[]>([]);
  const [movieTotalCount, setMovieTotalCount] = useState(0);
  const [movieLoadOffset, setMovieLoadOffset] = useState(0);
  const PAGE_SIZE = 200;
  const [activePage, setActivePage] = useState<AppPage>("home");
  const [selectedMovieId, setSelectedMovieId] = useState<string | null>(null);
  const [sortMode, setSortMode] = useState<
    "actress" | "import-date" | "dvd-id" | "actress-age" | "recent-add" | "oldest" | "newest"
  >("recent-add");
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [searchInput, setSearchInput] = useState("");
  const [statusMessage, setStatusMessage] = useState("Preparing local library...");
  const [showPinPrompt, setShowPinPrompt] = useState(false);
  const [showScanOptionsPrompt, setShowScanOptionsPrompt] = useState(false);
  const [pendingScanMode, setPendingScanMode] = useState<LibraryMode>("normal");
  const [pinInput, setPinInput] = useState("");
  const [scanProgress, setScanProgress] = useState<ScanProgress | null>(null);
  const [lastScanSummary, setLastScanSummary] = useState<ScanSummary | null>(null);
  const [duplicateGroups, setDuplicateGroups] = useState<DuplicateGroup[]>([]);
  // per-group user selection: groupKey → chosen file path
  const [duplicateSelections, setDuplicateSelections] = useState<Record<string, string>>({});
  const [recentProcessedFiles, setRecentProcessedFiles] = useState<string[]>([]);
  const [subtitleScanRunning, setSubtitleScanRunning] = useState(false);
  const [subtitleScanResult, setSubtitleScanResult] = useState<SubtitleScanResult | null>(null);
  const [allMoviesPool, setAllMoviesPool] = useState<MovieRecord[]>([]);

  // ── Custom hooks ──────────────────────────────────────────────────────────
  const settings = useSettings({
    desktopApi,
    onStateChange: (state) => {
      setAppState(state);
    },
    onStatus: setStatusMessage,
  });
  const {
    metadataDraft, setMetadataDraft,
    organizationDraft, setOrganizationDraft,
    focusedOrganizationField, setFocusedOrganizationField,
    scanOptionsDraft, setScanOptionsDraft,
    initFromAppState,
    handleSaveMetadataSettings,
    handleSaveOrganizationSettings,
    insertOrganizationToken,
    applyOrganizationPreset,
  } = settings;

  const player = usePlayer({ desktopApi, movies, allMoviesPool });
  const {
    videoRef,
    playerContainerRef,
    playerConfigRef,
    playerMovieIdRef,
    playerMovieId, setPlayerMovieId,
    playerFileUrl, setPlayerFileUrl,
    playerPlaying, setPlayerPlaying,
    playerVolume, setPlayerVolume,
    playerMuted, setPlayerMuted,
    playerCurrentTime, setPlayerCurrentTime,
    playerDuration, setPlayerDuration,
    playerSubtitles, setPlayerSubtitles,
    playerSubTrackUrl, setPlayerSubTrackUrl,
    playerSubTrackLang, setPlayerSubTrackLang,
    playerSubLoading,
    playerSubSearching, setPlayerSubSearching,
    playerShowSubPanel, setPlayerShowSubPanel,
    playerSubLangFilter, setPlayerSubLangFilter,
    playerSubTargetLang, setPlayerSubTargetLang,
    playerSubDownloadingId,
    playerSubHasSearched, setPlayerSubHasSearched,
    playerSettings, setPlayerSettings,
    playerShowMovieList, setPlayerShowMovieList,
    playerHoveredMovieId, setPlayerHoveredMovieId,
    playerRate, setPlayerRate,
    playerShowConfig, setPlayerShowConfig,
    playerIsFullscreen,
    loadMovieIntoPlayer,
    applySubtitle,
    handleDownloadSubtitle,
    handleSearchSubtitles,
    navigatePlaylist,
  } = player;

  const posterWarmupRef = useRef<Set<string>>(new Set());
  const deferredSearch = useDeferredValue(searchInput);
  const [contextMenu, setContextMenu] = useState<{
    movie: MovieRecord;
    x: number;
    y: number;
  } | null>(null);
  const [selectedActress, setSelectedActress] = useState<string | null>(null);
  const [actressPhotos, setActressPhotos] = useState<Record<string, string>>({});
  const [isRefreshingActressPhotos, setIsRefreshingActressPhotos] = useState(false);
  const [actressModeFilter, setActressModeFilter] = useState<"all" | "normal" | "gentle">("all");

  // ── Player state ──────────────────────────────────────────────────────────
  const selectedMovie = movies.find((movie) => movie.id === selectedMovieId) ?? null;
  const sortedMovies = useMemo(() => [...movies].sort((a, b) => {
    switch (sortMode) {
      case "actress":
        return (a.actresses[0] ?? "").localeCompare(b.actresses[0] ?? "");
      case "actress-age":
        return (b.actresses[0] ?? "").localeCompare(a.actresses[0] ?? "");
      case "import-date":
        return a.updatedAt.localeCompare(b.updatedAt);
      case "recent-add":
        return b.updatedAt.localeCompare(a.updatedAt);
      case "dvd-id":
        return (a.videoId ?? "").localeCompare(b.videoId ?? "");
      case "oldest":
        return (a.year ?? 9999) - (b.year ?? 9999);
      case "newest":
        return (b.year ?? 0) - (a.year ?? 0);
      default:
        return 0;
    }
  }), [movies, sortMode]);
  // Track last imported count for real-time scan refresh
  const lastScanImportedRef = useRef(0);
  const scanRefreshTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const isScanningRef = useRef(false);

  const isScanning = Boolean(scanProgress && activeScanStages.has(scanProgress.stage));
  isScanningRef.current = isScanning;
  const progressPercent = getProgressPercent(scanProgress);
  const scanStageLabel = getScanStageLabel(scanProgress);

  // Multi-select and workspace state
  const [gridColumns, setGridColumns] = useState(() => {
    const saved = localStorage.getItem("mla-grid-cols");
    return saved ? Math.max(3, Math.min(8, Number(saved))) : 4;
  });
  const [actressGridCols, setActressGridCols] = useState(() => {
    const saved = localStorage.getItem("mla-actress-cols");
    return saved ? Math.max(2, Math.min(9, Number(saved))) : 5;
  });
  const [sidebarCollapsed, setSidebarCollapsed] = useState(false);
  const [sidebarWidth, setSidebarWidth] = useState(320);
  const sidebarDragRef = useRef<{ startX: number; startWidth: number } | null>(null);

  function handleSidebarDragStart(event: React.MouseEvent) {
    if (sidebarCollapsed) return;
    sidebarDragRef.current = { startX: event.clientX, startWidth: sidebarWidth };
    document.body.style.cursor = "col-resize";
    document.body.style.userSelect = "none";

    function onMove(e: MouseEvent) {
      if (!sidebarDragRef.current) return;
      const delta = e.clientX - sidebarDragRef.current.startX;
      const next = Math.max(180, Math.min(560, sidebarDragRef.current.startWidth + delta));
      setSidebarWidth(next);
    }

    function onUp() {
      sidebarDragRef.current = null;
      document.body.style.cursor = "";
      document.body.style.userSelect = "";
      window.removeEventListener("mousemove", onMove);
      window.removeEventListener("mouseup", onUp);
    }

    window.addEventListener("mousemove", onMove);
    window.addEventListener("mouseup", onUp);
  }
  const lastClickedIdRef = useRef<string | null>(null);
  const gridRef = useRef<HTMLDivElement>(null);
  const dragStartRef = useRef<{
    clientX: number;
    clientY: number;
    hasModifier: boolean;
  } | null>(null);
  const hasDraggedRef = useRef(false);
  const [selectionBox, setSelectionBox] = useState<{
    left: number;
    top: number;
    width: number;
    height: number;
  } | null>(null);
  const moviesRef = useRef(movies);
  moviesRef.current = movies;
  const activePageRef = useRef(activePage);
  activePageRef.current = activePage;
  const selectedMovieIdRef = useRef(selectedMovieId);
  selectedMovieIdRef.current = selectedMovieId;
  const gridColumnsRef = useRef(gridColumns);
  gridColumnsRef.current = gridColumns;
  const selectedIdSet = new Set(selectedIds);
  const organizationPreview = buildOrganizationPreview(
    organizationDraft,
    selectedMovie
  );

  useEffect(() => {
    if (!desktopApi) {
      setStatusMessage("Desktop bridge unavailable. Restart MLA+ to reconnect preload APIs.");
      return;
    }

    void bootstrap();
  }, [desktopApi]);

  useEffect(() => {
    if (!desktopApi) {
      return;
    }

    const unsubscribe = window.desktopApi.onScanProgress((progress) => {
      setScanProgress(progress);

      if (progress.stage === "preparing") {
        setRecentProcessedFiles([]);
        setLastScanSummary(null);
        lastScanImportedRef.current = 0;
      }

      if (progress.currentFile) {
        setRecentProcessedFiles((current) =>
          [progress.currentFile as string, ...current.filter((file) => file !== progress.currentFile)].slice(
            0,
            8
          )
        );
      }

      // Real-time movie list refresh: whenever new movies are imported, refresh (throttled to every 3s)
      const newImported = progress.imported ?? 0;
      if (newImported > lastScanImportedRef.current) {
        lastScanImportedRef.current = newImported;
        if (scanRefreshTimerRef.current) clearTimeout(scanRefreshTimerRef.current);
        scanRefreshTimerRef.current = setTimeout(() => {
          void refreshMovies();
        }, 3000);
      }

      // On scan end, do a final immediate refresh
      if (progress.stage === "completed" || progress.stage === "cancelled") {
        if (scanRefreshTimerRef.current) clearTimeout(scanRefreshTimerRef.current);
        void refreshMovies();
      }
    });

    return () => {
      unsubscribe();
    };
  }, [desktopApi]);

  useEffect(() => {
    if (!desktopApi || !appState) {
      return;
    }

    // Reset to page 0 whenever search or gentle-lock changes
    setMovieLoadOffset(0);
    void refreshMovies(deferredSearch);
  }, [desktopApi, appState?.gentleUnlocked, deferredSearch]);

  // ── Keyboard shortcuts ───────────────────────────────────────────────────
  useEffect(() => {
    function handleKeyDown(e: KeyboardEvent): void {
      // Ignore when typing in an input/textarea
      const tag = (e.target as HTMLElement).tagName;
      if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT") return;

      // F5 or Ctrl+R → Scan saved folders
      if (e.key === "F5" || (e.ctrlKey && e.key === "r")) {
        e.preventDefault();
        void handleScanSaved();
        return;
      }
      // Ctrl+Shift+N → Scan new Normal folder
      if (e.ctrlKey && e.shiftKey && e.key === "N") {
        e.preventDefault();
        openScanOptions("normal");
        return;
      }
      // Ctrl+Shift+G → Scan new Gentle folder
      if (e.ctrlKey && e.shiftKey && e.key === "G") {
        e.preventDefault();
        openScanOptions("gentle");
        return;
      }
      // Escape → close modals / context menu
      if (e.key === "Escape") {
        setContextMenu(null);
        setShowScanOptionsPrompt(false);
        setShowPinPrompt(false);
        setPlayerShowSubPanel(false);
        setPlayerShowMovieList(false);
        return;
      }
      // Number keys 1–5 → switch pages
      if (!e.ctrlKey && !e.altKey && !e.shiftKey) {
        const pageMap: Record<string, AppPage> = {
          "1": "home", "2": "library", "3": "search",
          "4": "actresses", "5": "player", "6": "settings"
        };
        if (pageMap[e.key]) {
          setActivePage(pageMap[e.key]);
          return;
        }
      }

      // ── Player shortcuts (VLC-style) ─────────────────────────────────────
      if (activePageRef.current === "player" && videoRef.current) {
        const video = videoRef.current;

        // Space → play/pause
        if (e.key === " ") {
          e.preventDefault();
          if (video.paused) { void video.play(); setPlayerPlaying(true); }
          else { video.pause(); setPlayerPlaying(false); }
          return;
        }
        // M → mute toggle
        if (e.key === "m" || e.key === "M") {
          e.preventDefault();
          const next = !video.muted;
          video.muted = next;
          setPlayerMuted(next);
          return;
        }
        // F / F11 → fullscreen toggle
        if (e.key === "f" || e.key === "F" || e.key === "F11") {
          e.preventDefault();
          if (document.fullscreenElement) void document.exitFullscreen();
          else void (playerContainerRef.current ?? video).requestFullscreen?.();
          return;
        }
        // Escape → exit fullscreen (if in fullscreen)
        if (e.key === "Escape" && document.fullscreenElement) {
          e.preventDefault();
          void document.exitFullscreen();
          return;
        }
        // Left/Right → seek (Ctrl: ±60s, Shift: ±3s, plain: ±10s)
        if (e.key === "ArrowLeft" || e.key === "ArrowRight") {
          e.preventDefault();
          const dir = e.key === "ArrowRight" ? 1 : -1;
          const step = e.ctrlKey ? 60 : e.shiftKey ? 3 : 10;
          video.currentTime = Math.max(0, Math.min(video.duration || 0, video.currentTime + dir * step));
          setPlayerCurrentTime(video.currentTime);
          return;
        }
        // Up/Down → volume ±5%
        if (e.key === "ArrowUp" || e.key === "ArrowDown") {
          e.preventDefault();
          const next = Math.max(0, Math.min(1, Math.round((video.volume + (e.key === "ArrowUp" ? 0.05 : -0.05)) * 100) / 100));
          video.volume = next;
          video.muted = next === 0;
          setPlayerVolume(next);
          setPlayerMuted(next === 0);
          return;
        }
        // [ → slower, ] → faster, = → normal speed
        if (e.key === "[") {
          e.preventDefault();
          const next = Math.max(0.25, Math.round((video.playbackRate - 0.25) * 100) / 100);
          video.playbackRate = next;
          setPlayerRate(next);
          return;
        }
        if (e.key === "]") {
          e.preventDefault();
          const next = Math.min(4, Math.round((video.playbackRate + 0.25) * 100) / 100);
          video.playbackRate = next;
          setPlayerRate(next);
          return;
        }
        if (e.key === "=") {
          e.preventDefault();
          video.playbackRate = 1;
          setPlayerRate(1);
          return;
        }
        // S → stop (go to start + pause)
        if (e.key === "s" || e.key === "S") {
          e.preventDefault();
          video.pause();
          video.currentTime = 0;
          setPlayerPlaying(false);
          setPlayerCurrentTime(0);
          return;
        }
        // E → step one frame forward (~1/25s)
        if (e.key === "e" || e.key === "E") {
          e.preventDefault();
          video.pause();
          setPlayerPlaying(false);
          video.currentTime = Math.min(video.duration || 0, video.currentTime + 1 / 25);
          setPlayerCurrentTime(video.currentTime);
          return;
        }
        // N → next movie, P → previous movie
        if (e.key === "n" || e.key === "N") {
          e.preventDefault();
          navigatePlaylist(1);
          return;
        }
        if (e.key === "p" || e.key === "P") {
          e.preventDefault();
          navigatePlaylist(-1);
          return;
        }
      }
    }

    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [desktopApi, appState, isScanning]);

  useEffect(() => {
    if (!desktopApi || isScanning) {
      return;
    }

    const all = moviesRef.current;
    if (all.length === 0) return;

    const missingPosterIds = all
      .filter((movie) => !movie.posterUrl && !posterWarmupRef.current.has(movie.id))
      .map((movie) => movie.id);

    if (missingPosterIds.length === 0) {
      return;
    }

    for (const movieId of missingPosterIds) {
      posterWarmupRef.current.add(movieId);
    }

    void desktopApi
      .ensureMoviePosters(missingPosterIds)
      .then(async (summary) => {
        if (summary.updated > 0) {
          await refreshPostersOnly();
        }
      })
      .catch(() => undefined);
  }, [desktopApi, isScanning]);

  const actressDirectory= (() => {
    const pool = allMoviesPool.length > 0 ? allMoviesPool : movies;
    const filtered = actressModeFilter === "all"
      ? pool
      : pool.filter((m) => m.libraryMode === actressModeFilter);
    const data = new Map<string, { count: number; posterUrl: string | null; movieIds: string[]; inferred: boolean; modes: Set<LibraryMode> }>();
    for (const movie of filtered) {
      const actresses =
        movie.actresses.length > 0
          ? movie.actresses
          : (() => {
              const inferred = inferActressFromPath(movie.sourcePath);
              return inferred ? [inferred] : [];
            })();
      const inferred = movie.actresses.length === 0;
      for (const actress of actresses) {
        const entry = data.get(actress) ?? { count: 0, posterUrl: null, movieIds: [], inferred, modes: new Set() };
        entry.count += 1;
        entry.movieIds.push(movie.id);
        entry.modes.add(movie.libraryMode);
        const dedicatedPhoto = actressPhotos[actress] ?? null;
        if (!entry.posterUrl) {
          entry.posterUrl = dedicatedPhoto ?? movie.posterUrl ?? null;
        } else if (dedicatedPhoto) {
          entry.posterUrl = dedicatedPhoto;
        }
        data.set(actress, entry);
      }
    }
    return Array.from(data.entries())
      .map(([name, info]) => ({
        name,
        count: info.count,
        posterUrl: actressPhotos[name] ?? info.posterUrl,
        movieIds: info.movieIds,
        inferred: info.inferred,
        modes: Array.from(info.modes) as LibraryMode[]
      }))
      .sort((a, b) => b.count - a.count);
  })();

  async function bootstrap(): Promise<void> {
    if (!desktopApi) return;

    const shellState = await desktopApi.getAppState();
    setAppState(shellState);
    initFromAppState(shellState);

    // Load first page of movies immediately
    try {
      const [firstPage, total] = await Promise.all([
        desktopApi.listMovies(undefined, PAGE_SIZE, 0),
        desktopApi.countMovies()
      ]);
      startTransition(() => {
        setMovies(firstPage);
        setMovieTotalCount(total);
        setMovieLoadOffset(firstPage.length);
        if (firstPage.length > 0) setSelectedMovieId(firstPage[0].id);
      });
      setStatusMessage(
        total > 0
          ? `Library ready — ${total} movie${total === 1 ? "" : "s"} total, showing first ${firstPage.length}.`
          : "Desktop shell ready. Choose a media folder and scan it."
      );
    } catch {
      setStatusMessage("Desktop shell ready. Choose a media folder and scan it.");
    }

    // Load all movies pool for actress directory in background
    try {
      const allMovies = await desktopApi.listAllMovies();
      setAllMoviesPool(allMovies);
    } catch { /* not critical */ }

    // Load cached actress photos
    try {
      const photos = await desktopApi.getActressPhotos();
      setActressPhotos(photos);
    } catch { /* not critical */ }

    // Load player settings
    try {
      const ps = await desktopApi.playerGetSettings();
      player.setPlayerSettings(ps);
      player.setPlayerVolume(ps.defaultVolume);
    } catch { /* not critical */ }
  }

  async function refreshMovies(query?: string, append = false): Promise<void> {
    if (!desktopApi) return;

    const offset = append ? movieLoadOffset : 0;
    const [nextMovies, total] = await Promise.all([
      desktopApi.listMovies(query, PAGE_SIZE, offset),
      append ? Promise.resolve(movieTotalCount) : desktopApi.countMovies(query)
    ]);

    startTransition(() => {
      setMovies((prev) => (append ? [...prev, ...nextMovies] : nextMovies));
      if (!append) {
        setMovieTotalCount(total);
        setMovieLoadOffset(nextMovies.length);
      } else {
        setMovieLoadOffset((prev) => prev + nextMovies.length);
      }
      if (!selectedMovieIdRef.current && nextMovies.length > 0) {
        setSelectedMovieId(nextMovies[0].id);
      }
      if (!append && nextMovies.length === 0 && !isScanningRef.current) {
        const libraryPages = new Set(["library", "search"]);
        setActivePage((current) => (libraryPages.has(current) ? "home" : current));
      }
    });
  }

  async function loadMoreMovies(): Promise<void> {
    if (!desktopApi) return;
    await refreshMovies(deferredSearch, true);
  }

  async function refreshPostersOnly(): Promise<void> {
    if (!desktopApi) {
      return;
    }

    // Only fetch posters for movies currently in view (current page)
    const movieIds = moviesRef.current.map((m) => m.id);
    if (movieIds.length === 0) return;

    const nextMovies = await desktopApi.listMovies(deferredSearch, movieIds.length, 0);
    startTransition(() => {
      setMovies((current) => {
        const posterMap = new Map(nextMovies.map((m) => [m.id, m.posterUrl]));
        return current.map((movie) =>
          posterMap.has(movie.id) ? { ...movie, posterUrl: posterMap.get(movie.id) ?? null } : movie
        );
      });
    });
  }

  async function autoResolveDuplicateGroups(
    groups: DuplicateGroup[],
    gentleUnlocked: boolean
  ): Promise<number> {
    if (!desktopApi) return 0;
    let blocked = 0;
    for (const g of groups) {
      const keepPath = g.files.find((f) => f.autoSelected)?.path ?? g.files[0].path;
      const deletePaths = g.files.map((f) => f.path).filter((p) => p !== keepPath);
      const result = await desktopApi.resolveDuplicate(keepPath, deletePaths, gentleUnlocked);
      blocked += result.blocked;
    }
    return blocked;
  }

  async function handleScanSaved(): Promise<void> {
    if (!desktopApi || !appState) {
      return;
    }

    if (isScanning) {
      setStatusMessage("A scan is already running.");
      return;
    }

    if (appState.roots.normal.length + appState.roots.gentle.length === 0) {
      setStatusMessage("Choose a media folder first, then scan it.");
      return;
    }

    setStatusMessage("Scanning saved media folders and syncing SQLite catalog...");
    setLastScanSummary(null);

    try {
      const summary = await desktopApi.scanLibraries(scanOptionsDraft);
      setLastScanSummary(summary);
      let autoResolveBlocked = 0;
      if (summary.duplicateGroups.length > 0) {
        if (scanOptionsDraft.autoResolveDuplicates) {
          autoResolveBlocked = await autoResolveDuplicateGroups(summary.duplicateGroups, appState?.gentleUnlocked ?? false);
        } else {
          const selections: Record<string, string> = {};
          for (const g of summary.duplicateGroups) {
            selections[g.key] = g.files[0].path;
          }
          setDuplicateGroups(summary.duplicateGroups);
          setDuplicateSelections(selections);
        }
      }
      const nextState = await desktopApi.getAppState();
      setAppState(nextState);
      initFromAppState(nextState);

      await refreshMovies(deferredSearch);
      const blockedNote = autoResolveBlocked > 0
        ? ` · ${autoResolveBlocked} gentle-library duplicate(s) kept on disk (unlock to delete).`
        : "";
      setStatusMessage(buildScanStatusMessage(summary) + blockedNote);
    } catch (error) {
      setStatusMessage(
        error instanceof Error ? error.message : "The scan failed unexpectedly."
      );
    }
  }

  function openScanOptions(mode: LibraryMode): void {
    if (isScanning) {
      setStatusMessage("A scan is already running.");
      return;
    }

    setPendingScanMode(mode);
    setScanOptionsDraft((current) => ({
      ...current,
      addToNormalModeLibrary: mode === "normal",
      addToGentleModeLibrary: mode === "gentle"
    }));
    setShowScanOptionsPrompt(true);
  }

  async function handleConfirmScanOptions(): Promise<void> {
    if (!desktopApi) {
      setStatusMessage("Desktop bridge unavailable. Restart MLA+ and try again.");
      return;
    }

    if (scanOptionsDraft.addToNormalModeLibrary === scanOptionsDraft.addToGentleModeLibrary) {
      setStatusMessage("Select either Normal Mode library or Gentle Mode library.");
      return;
    }

    setShowScanOptionsPrompt(false);
    setStatusMessage("Choose the folder that contains your videos or media...");
    setLastScanSummary(null);

    try {
      const summary = await desktopApi.pickScanFolder(scanOptionsDraft);
      setLastScanSummary(summary);
      let autoResolveBlocked = 0;
      if (summary.duplicateGroups.length > 0) {
        if (scanOptionsDraft.autoResolveDuplicates) {
          autoResolveBlocked = await autoResolveDuplicateGroups(summary.duplicateGroups, appState?.gentleUnlocked ?? false);
        } else {
          const selections: Record<string, string> = {};
          for (const g of summary.duplicateGroups) {
            selections[g.key] = g.files[0].path;
          }
          setDuplicateGroups(summary.duplicateGroups);
          setDuplicateSelections(selections);
        }
      }
      const nextState = await desktopApi.getAppState();
      setAppState(nextState);
      initFromAppState(nextState);

      await refreshMovies(deferredSearch);
      const blockedNote = autoResolveBlocked > 0
        ? ` · ${autoResolveBlocked} gentle-library duplicate(s) kept on disk (unlock to delete).`
        : "";
      setStatusMessage(buildScanStatusMessage(summary) + blockedNote);
    } catch (error) {
      setStatusMessage(
        error instanceof Error ? error.message : "The scan failed unexpectedly."
      );
    }
  }

  async function handleBackfillPosters(): Promise<void> {
    if (!desktopApi) {
      setStatusMessage("Desktop bridge unavailable. Restart MLA+ and try again.");
      return;
    }

    setStatusMessage("Generating posters for movies that do not have one yet...");

    try {
      const summary = await desktopApi.backfillMissingPosters();
      if (summary.updated > 0) {
        await refreshMovies(deferredSearch);
      }

      setStatusMessage(buildPosterBackfillMessage(summary));
    } catch (error) {
      setStatusMessage(
        error instanceof Error ? error.message : "Poster backfill failed unexpectedly."
      );
    }
  }

  async function handleAddSubtitleDir(): Promise<void> {
    if (!desktopApi) return;
    const next = await desktopApi.addSubtitleDir();
    setAppState(next);
  }

  async function handleRemoveSubtitleDir(dir: string): Promise<void> {
    if (!desktopApi) return;
    const next = await desktopApi.removeSubtitleDir(dir);
    setAppState(next);
  }

  async function handleRunSubtitleScan(): Promise<void> {
    if (!desktopApi) return;
    setSubtitleScanRunning(true);
    setSubtitleScanResult(null);
    try {
      const result = await desktopApi.scanSubtitleDirs();
      setSubtitleScanResult(result);
      if (result.matched > 0) {
        await refreshMovies(deferredSearch);
        try {
          const allMovies = await desktopApi.listAllMovies();
          setAllMoviesPool(allMovies);
        } catch { /* not critical */ }
      }
    } catch { /* ignore */ }
    setSubtitleScanRunning(false);
  }

  async function handleSavePlayerSettings(): Promise<void> {
    if (!desktopApi) return;
    await desktopApi.playerSaveSettings(playerSettings);
  }

  async function handlePickLibraryFolder(): Promise<string | undefined> {
    if (!desktopApi) return undefined;
    const result = await desktopApi.pickLibraryFolder();
    return result ?? undefined;
  }

  async function handleRefreshActressPhotos(): Promise<void> {
    if (!desktopApi) return;
    setIsRefreshingActressPhotos(true);
    try {
      const photos = await desktopApi.refreshActressPhotos();
      setActressPhotos(photos);
    } finally {
      setIsRefreshingActressPhotos(false);
    }
  }

  async function handleRefreshSelectedPosters(movieIds?: string[]): Promise<void> {
    if (!desktopApi) {
      setStatusMessage("Desktop bridge unavailable. Restart MLA+ and try again.");
      return;
    }

    const targetIds = Array.from(new Set(movieIds ?? selectedIds)).filter(Boolean);
    if (targetIds.length === 0) {
      setStatusMessage("Select at least one movie before regenerating posters.");
      return;
    }

    setStatusMessage(`Regenerating posters for ${targetIds.length} selected title${targetIds.length === 1 ? "" : "s"}...`);

    try {
      const summary = await desktopApi.refreshMoviePosters(targetIds);
      if (summary.updated > 0) {
        await refreshPostersOnly();
      }

      setStatusMessage(buildPosterRefreshMessage(summary));
    } catch (error) {
      setStatusMessage(
        error instanceof Error ? error.message : "Poster regeneration failed unexpectedly."
      );
    }
  }

  async function handleMoveOne(movieId: string, mode: LibraryMode): Promise<void> {
    if (!desktopApi) {
      setStatusMessage("Desktop bridge unavailable. Restart MLA+ and try again.");
      return;
    }

    setStatusMessage(`Moving title into ${mode} library...`);
    await desktopApi.moveMovie(movieId, mode);
    await refreshMovies(deferredSearch);
    setStatusMessage(`Movie moved into ${mode} library.`);
  }

  async function handleBatchMove(mode: LibraryMode): Promise<void> {
    if (!desktopApi) {
      setStatusMessage("Desktop bridge unavailable. Restart MLA+ and try again.");
      return;
    }

    if (selectedIds.length === 0) {
      setStatusMessage("Select at least one movie before running a batch move.");
      return;
    }

    const moveCount = selectedIds.length;
    setStatusMessage(`Moving ${moveCount} movies into ${mode} library...`);
    await desktopApi.moveMovies(selectedIds, mode);
    setSelectedIds([]);
    await refreshMovies(deferredSearch);
    setStatusMessage(`Batch move complete for ${moveCount} titles.`);
  }

  async function handleUnlock(): Promise<void> {
    if (!desktopApi) {
      setStatusMessage("Desktop bridge unavailable. Restart MLA+ and try again.");
      return;
    }

    const result = await desktopApi.unlockGentle(pinInput);
    setStatusMessage(result.message);
    if (!result.ok) {
      return;
    }

    const nextState = await desktopApi.getAppState();
    setAppState(nextState);
    initFromAppState(nextState);
    setShowPinPrompt(false);
    setPinInput("");
  }

  function toggleSelected(movieId: string): void {
    setSelectedIds((current) =>
      current.includes(movieId)
        ? current.filter((id) => id !== movieId)
        : [...current, movieId]
    );
  }

  function selectMissingPosterTitles(): void {
    const missingIds = movies.filter((movie) => !movie.posterUrl).map((movie) => movie.id);
    setSelectedIds(missingIds);
    setStatusMessage(
      missingIds.length > 0
        ? `${missingIds.length} title${missingIds.length === 1 ? "" : "s"} without posters selected.`
        : "Every visible title already has a poster."
    );
  }

  function changeGridColumns(cols: number): void {
    const clamped = Math.max(3, Math.min(8, cols));
    setGridColumns(clamped);
    localStorage.setItem("mla-grid-cols", String(clamped));
  }

  function changeActressGridCols(cols: number): void {
    const clamped = Math.max(2, Math.min(9, cols));
    setActressGridCols(clamped);
    localStorage.setItem("mla-actress-cols", String(clamped));
  }

  // Drag-selection window listeners
  useEffect(() => {
    function onMouseMove(event: MouseEvent) {
      if (!dragStartRef.current) return;

      const start = dragStartRef.current;
      const minX = Math.min(start.clientX, event.clientX);
      const minY = Math.min(start.clientY, event.clientY);
      const maxX = Math.max(start.clientX, event.clientX);
      const maxY = Math.max(start.clientY, event.clientY);

      if (maxX - minX < MIN_DRAG_THRESHOLD && maxY - minY < MIN_DRAG_THRESHOLD) return;

      hasDraggedRef.current = true;
      setSelectionBox({ left: minX, top: minY, width: maxX - minX, height: maxY - minY });

      if (!gridRef.current) return;
      const tiles = gridRef.current.querySelectorAll<HTMLElement>("[data-movie-id]");
      const nextIds: string[] = [];
      tiles.forEach((tile) => {
        const rect = tile.getBoundingClientRect();
        if (rect.left < maxX && rect.right > minX && rect.top < maxY && rect.bottom > minY) {
          const movieId = tile.dataset.movieId;
          if (movieId) nextIds.push(movieId);
        }
      });
      setSelectedIds(nextIds);
    }

    function onMouseUp() {
      if (dragStartRef.current && !hasDraggedRef.current && !dragStartRef.current.hasModifier) {
        setSelectedIds([]);
      }
      dragStartRef.current = null;
      hasDraggedRef.current = false;
      setSelectionBox(null);
    }

    window.addEventListener("mousemove", onMouseMove);
    window.addEventListener("mouseup", onMouseUp);
    return () => {
      window.removeEventListener("mousemove", onMouseMove);
      window.removeEventListener("mouseup", onMouseUp);
    };
  }, []);

  // Keyboard shortcuts
  useEffect(() => {
    function onKeyDown(event: KeyboardEvent) {
      const focused = document.activeElement;
      const isTyping =
        focused instanceof HTMLInputElement || focused instanceof HTMLTextAreaElement;
      if (isTyping) return;

      const onLibrary = activePageRef.current === "library";

      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "a") {
        if (onLibrary && moviesRef.current.length > 0) {
          event.preventDefault();
          setSelectedIds(moviesRef.current.map((m) => m.id));
        }
        return;
      }

      if (event.key === "Escape" && onLibrary) {
        event.preventDefault();
        setSelectedIds([]);
        return;
      }

      if (onLibrary && ["ArrowUp", "ArrowDown"].includes(event.key)) {
        event.preventDefault();
      }
    }

    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, []);

  function handleGridMouseDown(event: React.MouseEvent<HTMLDivElement>): void {
    const target = event.target as HTMLElement;
    if (target.closest("button") || target.closest("label") || target.closest("input")) return;
    event.preventDefault();
    hasDraggedRef.current = false;
    dragStartRef.current = {
      clientX: event.clientX,
      clientY: event.clientY,
      hasModifier: event.shiftKey || event.ctrlKey || event.metaKey
    };
  }

  function handleTileClick(movie: MovieRecord, event: React.MouseEvent): void {
    if (event.ctrlKey || event.metaKey) {
      toggleSelected(movie.id);
      lastClickedIdRef.current = movie.id;
    } else if (event.shiftKey && lastClickedIdRef.current) {
      const lastIdx = moviesRef.current.findIndex((m) => m.id === lastClickedIdRef.current);
      const thisIdx = moviesRef.current.findIndex((m) => m.id === movie.id);
      if (lastIdx !== -1 && thisIdx !== -1) {
        const [start, end] =
          lastIdx < thisIdx ? [lastIdx, thisIdx] : [thisIdx, lastIdx];
        const rangeIds = moviesRef.current.slice(start, end + 1).map((m) => m.id);
        setSelectedIds((prev) => Array.from(new Set([...prev, ...rangeIds])));
      }
    } else {
      setSelectedIds([movie.id]);
      lastClickedIdRef.current = movie.id;
    }
  }

  if (!desktopApi) {
    return (
      <div className="loading-shell">
        MLA+ is waiting for the Electron desktop bridge. Restart the app window if this screen stays here.
      </div>
    );
  }

  if (!appState) {
    return <div className="loading-shell">Booting MLA+ desktop shell...</div>;
  }

  return (
    <div className="app-shell">
      <aside
        className={sidebarCollapsed ? "sidebar collapsed" : "sidebar"}
        style={sidebarCollapsed ? undefined : { width: sidebarWidth }}
      >
        <button
          aria-label={sidebarCollapsed ? "Expand sidebar" : "Collapse sidebar"}
          className="sidebar-toggle"
          onClick={() => setSidebarCollapsed((v) => !v)}
          type="button"
        >
          {sidebarCollapsed ? "›" : "‹"}
        </button>
        <div className="sidebar-inner">
          <div>
            <p className="eyebrow">Electron Desktop</p>
            <h1>MLA+</h1>
            <p className="sidebar-copy">
              Local-first media management with Electron main process logic, React
              renderer pages, SQLite storage, and room for FFmpeg automation.
            </p>
          </div>

          <nav className="nav">
            {pages.map((page) => {
              const requiresLibrary = page.id === "library" || page.id === "search";
              const isDisabled = requiresLibrary && movies.length === 0;
              return (
                <button
                  key={page.id}
                  className={page.id === activePage ? "nav-link active" : "nav-link"}
                  onClick={() => { if (!isDisabled) { setActivePage(page.id); if (page.id !== "actresses") setSelectedActress(null); } }}
                  disabled={isDisabled}
                  title={isDisabled ? "Scan your library first to access this page" : undefined}
                  type="button"
                >
                  {page.label}
                </button>
              );
            })}
          </nav>

          <div className="sidebar-footer">
            <button
              className="ghost-button"
              onClick={() => setShowPinPrompt(true)}
              type="button"
            >
              Gentle vault
            </button>
            <div className="hotkey-legend">
              <div className="hotkey-row"><kbd>F5</kbd><span>Scan saved folders</span></div>
              <div className="hotkey-row"><kbd>Ctrl+⇧+N</kbd><span>Scan new Normal</span></div>
              <div className="hotkey-row"><kbd>Ctrl+⇧+G</kbd><span>Scan new Gentle</span></div>
              <div className="hotkey-row"><kbd>1–6</kbd><span>Switch page</span></div>
              <div className="hotkey-row"><kbd>Esc</kbd><span>Close panel</span></div>
              <div className="hotkey-row hotkey-section"><span>Player (VLC keys)</span></div>
              <div className="hotkey-row"><kbd>Space</kbd><span>Play / Pause</span></div>
              <div className="hotkey-row"><kbd>S</kbd><span>Stop</span></div>
              <div className="hotkey-row"><kbd>← →</kbd><span>Seek ±10s</span></div>
              <div className="hotkey-row"><kbd>⇧ ← →</kbd><span>Seek ±3s</span></div>
              <div className="hotkey-row"><kbd>Ctrl ← →</kbd><span>Seek ±60s</span></div>
              <div className="hotkey-row"><kbd>↑ ↓</kbd><span>Volume ±5%</span></div>
              <div className="hotkey-row"><kbd>M</kbd><span>Mute</span></div>
              <div className="hotkey-row"><kbd>[ ]</kbd><span>Speed ±0.25×</span></div>
              <div className="hotkey-row"><kbd>=</kbd><span>Normal speed</span></div>
              <div className="hotkey-row"><kbd>F / F11</kbd><span>Fullscreen</span></div>
              <div className="hotkey-row"><kbd>E</kbd><span>Next frame</span></div>
              <div className="hotkey-row"><kbd>N / P</kbd><span>Next / Prev movie</span></div>
            </div>
            <p className="status-note">{statusMessage}</p>
          </div>
        </div>
      </aside>

      <div
        className={`sidebar-resize-handle${sidebarCollapsed ? " hidden" : ""}`}
        onMouseDown={handleSidebarDragStart}
        title="Drag to resize sidebar"
      />

      <main className="content">
        <header className="topbar">
          <div>
            <p className="eyebrow">Local only</p>
            <h2>No external API server</h2>
          </div>
          <div className="topbar-actions">
            <input
              className="search-input"
              placeholder="Search titles, video IDs, filenames, keywords..."
              value={searchInput}
              onChange={(event) => setSearchInput(event.target.value)}
            />
            <button
              className="primary-button"
              disabled={isScanning}
              onClick={() => openScanOptions("normal")}
              type="button"
            >
              {isScanning ? "Scanning..." : "Choose folder and import"}
            </button>
            <button
              className="ghost-button"
              disabled={isScanning}
              onClick={async () => {
                if (!desktopApi) return;
                const result = await desktopApi.addVideoFiles();
                if (result.added > 0) {
                  await refreshMovies(deferredSearch);
                  setStatusMessage(`Added ${result.added} video file${result.added !== 1 ? "s" : ""} to library.`);
                } else if (result.skipped > 0) {
                  setStatusMessage(`No new files added — ${result.skipped} file${result.skipped !== 1 ? "s were" : " was"} already in the library.`);
                }
              }}
              title="Add individual video files without moving them"
              type="button"
            >
              ➕ Add video files
            </button>
            {isScanning ? (
              <button
                className="scan-stop-btn"
                onClick={() => void desktopApi?.cancelScan()}
                title="Stop the running scan (Esc)"
                type="button"
              >
                ⏹ Stop scan
              </button>
            ) : (
              <button
                className="ghost-button"
                onClick={() => void handleScanSaved()}
                title="Scan saved folders (F5)"
                type="button"
              >
                ▶ Scan saved folders
              </button>
            )}
          </div>
        </header>

        {scanProgress && (
          <section className="panel scan-inline-summary">
            <div className="scan-inline-row">
              <span className={isScanning ? "monitor-status active" : "monitor-status"}>{scanStageLabel}</span>
              <span>{scanProgress.imported} imported · {scanProgress.skipped} skipped · {scanProgress.totalFiles} total</span>
              {scanProgress.currentFile && <code className="scan-inline-file">{scanProgress.currentFile}</code>}
            </div>
          </section>
        )}

        {lastScanSummary && lastScanSummary.invalidFiles.length > 0 && (
          <section className="panel scan-report-panel">
            <div className="scan-monitor-header">
              <div>
                <p className="eyebrow">Skipped file report</p>
                <h3>Incomplete or corrupt videos were held back from the library.</h3>
              </div>
              <span className="monitor-status">
                {lastScanSummary.invalidFiles.length} blocked
              </span>
            </div>
            <div className="scan-report-grid">
              {lastScanSummary.invalidFiles.map((item) => (
                <article className="report-item" key={`${item.path}:${item.reason}`}>
                  <span className={`report-pill ${item.status}`}>
                    {getRejectedStatusLabel(item.status)}
                  </span>
                  <strong className="report-reason">{item.reason}</strong>
                  <code>{item.path}</code>
                </article>
              ))}
            </div>
          </section>
        )}

        {activePage === "home" && (
          <HomePage movies={movies} appState={appState} />
        )}

        {activePage === "library" && (
          <LibraryPage
            movies={movies}
            sortedMovies={sortedMovies}
            movieTotalCount={movieTotalCount}
            sortMode={sortMode}
            setSortMode={setSortMode}
            gridColumns={gridColumns}
            changeGridColumns={changeGridColumns}
            selectedMovieId={selectedMovieId}
            selectedIdSet={selectedIdSet}
            isScanning={isScanning}
            gridRef={gridRef}
            handleGridMouseDown={handleGridMouseDown}
            handleTileClick={handleTileClick}
            toggleSelected={toggleSelected}
            setContextMenu={setContextMenu}
            openScanOptions={openScanOptions}
            selectMissingPosterTitles={selectMissingPosterTitles}
            handleRefreshSelectedPosters={handleRefreshSelectedPosters}
            handleBatchMove={handleBatchMove}
            loadMoreMovies={loadMoreMovies}
            PAGE_SIZE={PAGE_SIZE}
          />
        )}

        {activePage === "search" && (
          <SearchPage
            movies={movies}
            setSelectedMovieId={setSelectedMovieId}
            setActivePage={setActivePage}
          />
        )}

        {activePage === "actresses" && (
          <ActressesPage
            actressDirectory={actressDirectory}
            selectedActress={selectedActress}
            setSelectedActress={setSelectedActress}
            actressGridCols={actressGridCols}
            changeActressGridCols={changeActressGridCols}
            actressModeFilter={actressModeFilter}
            setActressModeFilter={setActressModeFilter}
            isRefreshingActressPhotos={isRefreshingActressPhotos}
            setIsRefreshingActressPhotos={setIsRefreshingActressPhotos}
            actressPhotos={actressPhotos}
            setActressPhotos={setActressPhotos}
            allMoviesPool={allMoviesPool}
            movies={movies}
            selectedMovieId={selectedMovieId}
            setSelectedMovieId={setSelectedMovieId}
            setActivePage={setActivePage}
            setContextMenu={setContextMenu}
            onRefreshActressPhotos={handleRefreshActressPhotos}
          />
        )}

        {activePage === "player" && (
          <PlayerPage
            movies={movies}
            allMoviesPool={allMoviesPool}
            playerMovieId={playerMovieId}
            videoRef={videoRef}
            playerContainerRef={playerContainerRef}
            playerConfigRef={playerConfigRef}
            playerFileUrl={playerFileUrl}
            playerPlaying={playerPlaying}
            playerMuted={playerMuted}
            playerVolume={playerVolume}
            playerRate={playerRate}
            playerCurrentTime={playerCurrentTime}
            playerDuration={playerDuration}
            playerIsFullscreen={playerIsFullscreen}
            playerSettings={playerSettings}
            playerShowConfig={playerShowConfig}
            playerShowMovieList={playerShowMovieList}
            playerHoveredMovieId={playerHoveredMovieId}
            playerShowSubPanel={playerShowSubPanel}
            playerSubTrackUrl={playerSubTrackUrl}
            playerSubTrackLang={playerSubTrackLang}
            playerSubTargetLang={playerSubTargetLang}
            playerSubtitles={playerSubtitles}
            playerSubSearching={playerSubSearching}
            playerSubHasSearched={playerSubHasSearched}
            playerSubDownloadingId={playerSubDownloadingId}
            setPlayerPlaying={setPlayerPlaying}
            setPlayerMuted={setPlayerMuted}
            setPlayerVolume={setPlayerVolume}
            setPlayerRate={setPlayerRate}
            setPlayerCurrentTime={setPlayerCurrentTime}
            setPlayerDuration={setPlayerDuration}
            setPlayerSettings={setPlayerSettings}
            setPlayerShowConfig={setPlayerShowConfig}
            setPlayerShowMovieList={setPlayerShowMovieList}
            setPlayerHoveredMovieId={setPlayerHoveredMovieId}
            setPlayerShowSubPanel={setPlayerShowSubPanel}
            setPlayerSubTrackUrl={setPlayerSubTrackUrl}
            setPlayerSubTargetLang={setPlayerSubTargetLang}
            setPlayerSubtitles={setPlayerSubtitles}
            setPlayerSubHasSearched={setPlayerSubHasSearched}
            loadMovieIntoPlayer={loadMovieIntoPlayer}
            navigatePlaylist={navigatePlaylist}
            applySubtitle={applySubtitle}
            handleSearchSubtitles={handleSearchSubtitles}
            handleDownloadSubtitle={handleDownloadSubtitle}
            playerSaveSettings={async (s) => { await desktopApi?.playerSaveSettings(s); }}
            playerDownloadSubtitleFile={async (url) => desktopApi?.playerDownloadSubtitle(url) ?? null}
          />
        )}

        {activePage === "settings" && (
          <SettingsPage
            appState={appState}
            metadataDraft={metadataDraft}
            setMetadataDraft={setMetadataDraft}
            onSaveMetadataSettings={handleSaveMetadataSettings}
            onBackfillPosters={handleBackfillPosters}
            organizationDraft={organizationDraft}
            setOrganizationDraft={setOrganizationDraft}
            organizationPreview={organizationPreview}
            onSaveOrganizationSettings={handleSaveOrganizationSettings}
            applyOrganizationPreset={applyOrganizationPreset}
            insertOrganizationToken={insertOrganizationToken}
            setFocusedOrganizationField={setFocusedOrganizationField}
            playerSettings={playerSettings}
            setPlayerSettings={setPlayerSettings}
            setPlayerVolume={setPlayerVolume}
            onSavePlayerSettings={handleSavePlayerSettings}
            subtitleScanRunning={subtitleScanRunning}
            subtitleScanResult={subtitleScanResult}
            onAddSubtitleDir={handleAddSubtitleDir}
            onRemoveSubtitleDir={handleRemoveSubtitleDir}
            onRunSubtitleScan={handleRunSubtitleScan}
            onPickLibraryFolder={handlePickLibraryFolder}
          />
        )}
      </main>

      {showScanOptionsPrompt && (
        <ScanOptionsDialog
          pendingScanMode={pendingScanMode}
          organizationDraft={organizationDraft}
          scanOptionsDraft={scanOptionsDraft}
          onChangeScanOption={(key, value) => {
            setScanOptionsDraft((current) => {
              const next = { ...current, [key]: value };
              // mutual exclusion for library mode
              if (key === "addToNormalModeLibrary" && value === true) next.addToGentleModeLibrary = false;
              if (key === "addToGentleModeLibrary" && value === true) next.addToNormalModeLibrary = false;
              return next;
            });
          }}
          onConfirm={() => void handleConfirmScanOptions()}
          onClose={() => setShowScanOptionsPrompt(false)}
        />
      )}

      {showPinPrompt && (
        <PinPromptDialog
          pinInput={pinInput}
          onPinChange={setPinInput}
          onUnlock={() => void handleUnlock()}
          onClose={() => setShowPinPrompt(false)}
        />
      )}

      {selectionBox && (
        <div
          className="selection-box"
          style={{
            height: selectionBox.height,
            left: selectionBox.left,
            top: selectionBox.top,
            width: selectionBox.width
          }}
        />
      )}

      {contextMenu && (
        <ContextMenu
          contextMenu={contextMenu}
          isSelected={selectedIdSet.has(contextMenu.movie.id)}
          onClose={() => setContextMenu(null)}
          onOpenInPlayer={() => {
            void loadMovieIntoPlayer(contextMenu.movie);
            setActivePage("player");
            setContextMenu(null);
          }}
          onOpenExternal={() => { void desktopApi?.openFile(contextMenu.movie.sourcePath); setContextMenu(null); }}
          onShowInFolder={() => { void desktopApi?.showInFolder(contextMenu.movie.sourcePath); setContextMenu(null); }}
          onRefreshPoster={() => { void handleRefreshSelectedPosters([contextMenu.movie.id]); setContextMenu(null); }}
          onMove={() => {
            const target = contextMenu.movie.libraryMode === "normal" ? "gentle" : "normal";
            void handleMoveOne(contextMenu.movie.id, target);
            setContextMenu(null);
          }}
          onToggleSelect={() => { toggleSelected(contextMenu.movie.id); setContextMenu(null); }}
          onCopyPath={() => { void navigator.clipboard.writeText(contextMenu.movie.sourcePath); setContextMenu(null); }}
          onCopyVideoId={contextMenu.movie.videoId ? () => { void navigator.clipboard.writeText(contextMenu.movie.videoId!); setContextMenu(null); } : undefined}
        />
      )}

      {/* Floating scan progress bar — bottom-left corner */}
      {scanProgress && (
        <ScanToast
          scanProgress={scanProgress}
          isScanning={isScanning}
          progressPercent={progressPercent}
          scanStageLabel={scanStageLabel}
          onCancel={() => void desktopApi?.cancelScan()}
          onDismiss={() => setScanProgress(null)}
        />
      )}

      {/* Duplicate resolution modal */}
      {duplicateGroups.length > 0 && !isScanning && (
        <DuplicateResolutionModal
          duplicateGroups={duplicateGroups}
          duplicateSelections={duplicateSelections}
          onSelectFile={(groupKey, filePath) =>
            setDuplicateSelections((s) => ({ ...s, [groupKey]: filePath }))
          }
          onResolveGroup={async (groupKey) => {
            if (!desktopApi) return;
            const group = duplicateGroups.find((g) => g.key === groupKey);
            if (!group) return;
            const keepPath = duplicateSelections[groupKey] ?? group.files[0].path;
            const deletePaths = group.files.map((f) => f.path).filter((p) => p !== keepPath);
            const result = await desktopApi.resolveDuplicate(keepPath, deletePaths, appState?.gentleUnlocked);
            if (result.blocked > 0) setStatusMessage(`${result.blocked} gentle-library file(s) removed from library but not deleted (unlock to delete).`);
            setDuplicateGroups((prev) => prev.filter((g) => g.key !== groupKey));
          }}
          onResolveAll={async () => {
            if (!desktopApi) return;
            let totalBlocked = 0;
            for (const group of duplicateGroups) {
              const keepPath = duplicateSelections[group.key] ?? group.files[0].path;
              const deletePaths = group.files.map((f) => f.path).filter((p) => p !== keepPath);
              const result = await desktopApi.resolveDuplicate(keepPath, deletePaths, appState?.gentleUnlocked);
              totalBlocked += result.blocked;
            }
            if (totalBlocked > 0) setStatusMessage(`${totalBlocked} gentle-library file(s) removed from library but not deleted (unlock to delete).`);
            setDuplicateGroups([]);
          }}
          onSkipAll={() => setDuplicateGroups([])}
        />
      )}
    </div>
  );
}
