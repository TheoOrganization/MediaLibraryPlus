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
  MetadataSettings,
  MovieRecord,
  OnlineSubtitleResult,
  OrganizationSettings,
  PlayerSettings,
  PosterBackfillSummary,
  ScanAutomationOptions,
  ScanProgress,
  ScanRejectedFile,
  ScanSummary,
  SubtitleScanResult
} from "../../shared/contracts";
import {
  DEFAULT_ORGANIZATION_SETTINGS,
  ORGANIZATION_TEMPLATE_TOKENS,
  renderOrganizationFileTemplate,
  renderOrganizationPathTemplate,
  resolveOrganizationTemplateValues
} from "../../shared/organizationTemplates";

const pages: { id: AppPage; label: string }[] = [
  { id: "home", label: "Home" },
  { id: "library", label: "Library" },
  { id: "search", label: "Search" },
  { id: "actresses", label: "Actresses" },
  { id: "player", label: "▶ Player" },
  { id: "settings", label: "Settings" }
];

const popularSamples = [
  { title: "Spider-Man", year: "2018", accent: "linear-gradient(180deg, #f44336, #102c61)" },
  { title: "Iron Man", year: "2008", accent: "linear-gradient(180deg, #ff8a00, #661d00)" },
  { title: "Batman", year: "2022", accent: "linear-gradient(180deg, #1a1d24, #48546a)" },
  { title: "Avengers", year: "2019", accent: "linear-gradient(180deg, #4f46e5, #090b24)" },
  { title: "Avatar", year: "2022", accent: "linear-gradient(180deg, #00bcd4, #0a2147)" },
  { title: "Interstellar", year: "2014", accent: "linear-gradient(180deg, #263238, #090c1a)" }
] as const;

const activeScanStages = new Set(["preparing", "discovering", "processing"]);

const MIN_DRAG_THRESHOLD = 5;

const defaultMetadataDraft: MetadataSettings = {
  tmdbReadAccessToken: "",
  language: "en-US",
  region: "US",
  autoFetchWebPosters: true
};

const defaultOrganizationDraft: OrganizationSettings = {
  ...DEFAULT_ORGANIZATION_SETTINGS
};

const defaultScanOptions: ScanAutomationOptions = {
  importOnlyCompleteVideos: true,
  importBetterQuality: true,
  autoResolveDuplicates: false,
  moveRename: false,
  copyToLibrary: false,
  scanAllSubfolders: true,
  resolveLongPath: true,
  autoConvertToMp4: false,
  autoMatchSubtitle: true,
  addToNormalModeLibrary: true,
  addToGentleModeLibrary: false
};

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
  const [metadataDraft, setMetadataDraft] = useState<MetadataSettings>(defaultMetadataDraft);
  const [organizationDraft, setOrganizationDraft] = useState<OrganizationSettings>(
    defaultOrganizationDraft
  );
  const [focusedOrganizationField, setFocusedOrganizationField] =
    useState<keyof OrganizationSettings>("gentlePathTemplate");
  const [scanOptionsDraft, setScanOptionsDraft] = useState<ScanAutomationOptions>(
    defaultScanOptions
  );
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
  const [allMoviesPool, setAllMoviesPool] = useState<MovieRecord[]>([]);
  const [actressModeFilter, setActressModeFilter] = useState<"all" | "normal" | "gentle">("all");

  // ── Player state ──────────────────────────────────────────────────────────
  const videoRef = useRef<HTMLVideoElement>(null);
  const [playerMovieId, setPlayerMovieId] = useState<string | null>(null);
  const [playerFileUrl, setPlayerFileUrl] = useState<string | null>(null);
  const [playerPlaying, setPlayerPlaying] = useState(false);
  const [playerVolume, setPlayerVolume] = useState(1);
  const [playerMuted, setPlayerMuted] = useState(false);
  const [playerCurrentTime, setPlayerCurrentTime] = useState(0);
  const [playerDuration, setPlayerDuration] = useState(0);
  const [playerSubtitles, setPlayerSubtitles] = useState<OnlineSubtitleResult[]>([]);
  const [playerSubTrackUrl, setPlayerSubTrackUrl] = useState<string | null>(null);
  const [playerSubTrackLang, setPlayerSubTrackLang] = useState<string>("und");
  const [playerSubLoading, setPlayerSubLoading] = useState(false);
  const [playerSubSearching, setPlayerSubSearching] = useState(false);
  const [playerShowSubPanel, setPlayerShowSubPanel] = useState(false);
  const [playerSubLangFilter, setPlayerSubLangFilter] = useState<string>("all");
  const [playerSubTargetLang, setPlayerSubTargetLang] = useState<string>("en");
  const [playerSubDownloadingId, setPlayerSubDownloadingId] = useState<string | null>(null);
  const [playerSubHasSearched, setPlayerSubHasSearched] = useState(false);
  const [playerSettings, setPlayerSettings] = useState<PlayerSettings>({
    defaultVolume: 1, subtitleFontSize: 20, subtitleColor: "#ffffff",
    autoPlayNext: false, rememberPosition: true
  });
  const [playerShowMovieList, setPlayerShowMovieList] = useState(false);
  const [playerHoveredMovieId, setPlayerHoveredMovieId] = useState<string | null>(null);
  const [playerRate, setPlayerRate] = useState(1);
  const [playerShowConfig, setPlayerShowConfig] = useState(false);
  const [playerIsFullscreen, setPlayerIsFullscreen] = useState(false);
  const playerContainerRef = useRef<HTMLDivElement>(null);
  const playerConfigRef = useRef<HTMLDivElement>(null);
  const positionMemoryRef = useRef<Map<string, number>>(new Map());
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
  const playerMovieIdRef = useRef<string | null>(null);
  playerMovieIdRef.current = playerMovieId;
  const allMoviesPoolRef = useRef<MovieRecord[]>([]);
  allMoviesPoolRef.current = allMoviesPool;
  const playerSettingsRef = useRef(playerSettings);
  playerSettingsRef.current = playerSettings;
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
          const pool = allMoviesPoolRef.current.length > 0 ? allMoviesPoolRef.current : moviesRef.current;
          const idx = pool.findIndex((m) => m.id === playerMovieIdRef.current);
          if (idx >= 0 && idx < pool.length - 1) void loadMovieIntoPlayer(pool[idx + 1]);
          return;
        }
        if (e.key === "p" || e.key === "P") {
          e.preventDefault();
          const pool = allMoviesPoolRef.current.length > 0 ? allMoviesPoolRef.current : moviesRef.current;
          const idx = pool.findIndex((m) => m.id === playerMovieIdRef.current);
          if (idx > 0) void loadMovieIntoPlayer(pool[idx - 1]);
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

  // Enable subtitle track programmatically — `default` attr is unreliable for dynamically-added tracks
  useEffect(() => {
    if (!playerSubTrackUrl || !videoRef.current) return;
    const video = videoRef.current;
    const enable = () => {
      for (let i = 0; i < video.textTracks.length; i++) {
        video.textTracks[i].mode = "showing";
      }
    };
    enable();
    const t = setTimeout(enable, 300);
    return () => clearTimeout(t);
  }, [playerSubTrackUrl]);

  // Revoke previous blob URL when subtitle track changes to avoid memory leaks
  useEffect(() => {
    return () => {
      if (playerSubTrackUrl) URL.revokeObjectURL(playerSubTrackUrl);
    };
  }, [playerSubTrackUrl]);

  // Sync volume & mute to video imperatively (React doesn't support `volume` as a prop)
  useEffect(() => {
    if (!videoRef.current) return;
    videoRef.current.volume = playerVolume;
    videoRef.current.muted = playerMuted;
  }, [playerVolume, playerMuted]);

  // Sync playback rate to video element
  useEffect(() => {
    if (videoRef.current) videoRef.current.playbackRate = playerRate;
  }, [playerRate]);

  // Track OS-level fullscreen changes (e.g. Esc key)
  useEffect(() => {
    const handler = () => setPlayerIsFullscreen(Boolean(document.fullscreenElement));
    document.addEventListener("fullscreenchange", handler);
    return () => document.removeEventListener("fullscreenchange", handler);
  }, []);

  // Close player config panel when clicking outside both the panel and ⚙ button
  useEffect(() => {
    if (!playerShowConfig) return;
    function handleClickOutside(e: MouseEvent): void {
      const target = e.target as Node;
      const insideBtn = playerConfigRef.current?.contains(target);
      const insidePanel = (target as Element).closest?.(".player-config-panel");
      if (!insideBtn && !insidePanel) {
        setPlayerShowConfig(false);
      }
    }
    document.addEventListener("mousedown", handleClickOutside);
    return () => document.removeEventListener("mousedown", handleClickOutside);
  }, [playerShowConfig]);

  function inferActressFromPath(sourcePath: string): string | null {
    const parts = sourcePath.replace(/\\/g, "/").split("/").filter(Boolean);
    if (parts.length < 2) return null;
    const parent = parts[parts.length - 2];
    // Skip generic/drive root names
    const generic = new Set([
      "movies", "videos", "media", "library", "normal", "gentle",
      "downloads", "desktop", "users", "documents", "c:", "d:", "e:", "f:"
    ]);
    if (generic.has(parent.toLowerCase())) return null;
    // Skip if it looks like a drive letter or very short segment
    if (parent.length <= 2) return null;
    return parent;
  }

  function srtToVtt(srt: string): string {
    return "WEBVTT\n\n" + srt
      .replace(/\r\n/g, "\n")
      .replace(/^\d+\n/gm, "")
      .replace(/(\d{2}:\d{2}:\d{2}),(\d{3})/g, "$1.$2")
      .trim();
  }

  function formatTime(seconds: number): string {
    const h = Math.floor(seconds / 3600);
    const m = Math.floor((seconds % 3600) / 60);
    const s = Math.floor(seconds % 60);
    return h > 0
      ? `${h}:${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}`
      : `${m}:${String(s).padStart(2, "0")}`;
  }

  const actressDirectory = (() => {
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
    setMetadataDraft(shellState.metadataSettings);
    setOrganizationDraft(shellState.organizationSettings);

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
      setPlayerSettings(ps);
      setPlayerVolume(ps.defaultVolume);
    } catch { /* not critical */ }
  }

  async function loadMovieIntoPlayer(movie: MovieRecord): Promise<void> {
    if (!desktopApi) return;
    // Save current position before switching movies
    if (playerMovieIdRef.current && playerSettingsRef.current.rememberPosition && videoRef.current) {
      const t = videoRef.current.currentTime;
      if (t > 5) positionMemoryRef.current.set(playerMovieIdRef.current, t);
    }
    setPlayerMovieId(movie.id);
    setPlayerSubTrackUrl(null);
    setPlayerSubTrackLang("und");
    setPlayerSubLangFilter("all");
    setPlayerSubTargetLang("en");
    setPlayerSubDownloadingId(null);
    setPlayerSubHasSearched(false);
    setPlayerCurrentTime(0);
    setPlayerDuration(0);
    setPlayerPlaying(false);
    const fileUrl = await desktopApi.playerGetFileUrl(movie.sourcePath);
    setPlayerFileUrl(fileUrl);
    // Auto-load first local subtitle if available
    if (movie.subtitles.length > 0 && desktopApi) {
      const localSub = movie.subtitles[0];
      try {
        const content = await desktopApi.playerDownloadSubtitle(`file:///${localSub.path.replace(/\\/g, "/")}`);
        if (content) applySubtitle(content, localSub.language || "und");
      } catch { /* ignore */ }
    }
  }

  function applySubtitle(srtContent: string, lang = "und"): void {
    const vtt = srtToVtt(srtContent);
    const blob = new Blob([vtt], { type: "text/vtt" });
    const url = URL.createObjectURL(blob);
    setPlayerSubTrackLang(lang);
    setPlayerSubTrackUrl(url);
  }

  async function handleDownloadSubtitle(sub: OnlineSubtitleResult): Promise<void> {
    if (!desktopApi) return;
    setPlayerSubDownloadingId(sub.id);
    setPlayerSubLoading(true);
    try {
      const content = await desktopApi.playerDownloadSubtitle(sub.downloadUrl);
      if (content) {
        applySubtitle(content, sub.languageCode || "und");
        setPlayerShowSubPanel(false);
      }
    } catch { /* ignore */ }
    setPlayerSubDownloadingId(null);
    setPlayerSubLoading(false);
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
      setMetadataDraft(nextState.metadataSettings);
      setOrganizationDraft(nextState.organizationSettings);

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
      setMetadataDraft(nextState.metadataSettings);
      setOrganizationDraft(nextState.organizationSettings);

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

  async function handleSaveMetadataSettings(): Promise<void> {
    if (!desktopApi) {
      setStatusMessage("Desktop bridge unavailable. Restart MLA+ and try again.");
      return;
    }

    const normalized: MetadataSettings = {
      tmdbReadAccessToken: metadataDraft.tmdbReadAccessToken.trim(),
      language: metadataDraft.language.trim() || "en-US",
      region: metadataDraft.region.trim() || "US",
      autoFetchWebPosters: metadataDraft.autoFetchWebPosters
    };

    const nextState = await desktopApi.saveMetadataSettings(normalized);
    setAppState(nextState);
    setMetadataDraft(nextState.metadataSettings);
    setOrganizationDraft(nextState.organizationSettings);
    setStatusMessage(
      normalized.tmdbReadAccessToken
        ? "Poster settings saved. Video-ID lookup is active, and TMDB title fallback is enabled."
        : "Poster settings saved. Video-ID lookup is active, and TMDB title fallback is off."
    );
  }

  async function handleSaveOrganizationSettings(): Promise<void> {
    if (!desktopApi) {
      setStatusMessage("Desktop bridge unavailable. Restart MLA+ and try again.");
      return;
    }

    const normalized: OrganizationSettings = {
      normalPathTemplate:
        organizationDraft.normalPathTemplate.trim() ||
        DEFAULT_ORGANIZATION_SETTINGS.normalPathTemplate,
      gentlePathTemplate:
        organizationDraft.gentlePathTemplate.trim() ||
        DEFAULT_ORGANIZATION_SETTINGS.gentlePathTemplate,
      fileNameTemplate:
        organizationDraft.fileNameTemplate.trim() ||
        DEFAULT_ORGANIZATION_SETTINGS.fileNameTemplate,
      normalLibraryPath: organizationDraft.normalLibraryPath,
      gentleLibraryPath: organizationDraft.gentleLibraryPath
    };

    const nextState = await desktopApi.saveOrganizationSettings(normalized);
    setAppState(nextState);
    setOrganizationDraft(nextState.organizationSettings);
    setMetadataDraft(nextState.metadataSettings);
    setStatusMessage("Naming setup saved. New imports and library moves will use this structure.");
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
    setMetadataDraft(nextState.metadataSettings);
    setOrganizationDraft(nextState.organizationSettings);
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

  function insertOrganizationToken(token: string): void {
    setOrganizationDraft((current) => {
      const currentValue = current[focusedOrganizationField];
      const spacer =
        currentValue.length > 0 && !/[\\/ ]$/.test(currentValue) ? " " : "";

      return {
        ...current,
        [focusedOrganizationField]: `${currentValue}${spacer}${token}`.trimStart()
      };
    });
  }

  function applyOrganizationPreset(preset: OrganizationSettings): void {
    setOrganizationDraft(preset);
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
          <section className="page">
            <div className="hero-card">
              <div>
                <p className="eyebrow">Pipeline</p>
                <h3>Scan, classify, organize, then act from one desktop shell.</h3>
                <p>
                  The renderer talks to Electron through IPC, while the main process
                  owns file access, database writes, and future FFmpeg jobs.
                </p>
              </div>
              <div className="hero-metrics">
                <div className="metric">
                  <strong>{movies.length}</strong>
                  <span>Visible titles</span>
                </div>
                <div className="metric">
                  <strong>{appState.roots.normal.length}</strong>
                  <span>Normal roots</span>
                </div>
                <div className="metric">
                  <strong>{appState.gentleUnlocked ? appState.roots.gentle.length : 0}</strong>
                  <span>Gentle roots</span>
                </div>
              </div>
            </div>

            <section className="row-block">
              <div className="row-header">
                <h3>Popular picks</h3>
                <span>Built-in sample posters</span>
              </div>
              <div className="poster-row">
                {popularSamples.map((sample) => (
                  <SamplePosterCard key={sample.title} sample={sample} />
                ))}
              </div>
            </section>

            <section className="panel">
              <p className="eyebrow">Dashboard</p>
              <h3>Imported media stays in Library</h3>
              <p className="subtle">
                Home now shows only featured content and app status. Your imported titles
                are available in the Library page and Search page, not on the dashboard.
              </p>
            </section>
          </section>
        )}

        {activePage === "library" && (
          <section className="page">
            <div className="panel">
              <div className="panel-header">
                <div>
                  <p className="eyebrow">Library management</p>
                  <h3>
                    Batch-safe local file control
                    {movieTotalCount > 0 && (
                      <span className="movie-count-badge"> — {movieTotalCount.toLocaleString()} movies</span>
                    )}
                  </h3>
                </div>
                <div className="inline-actions">
                  <div className="columns-control">
                    <span>Sort</span>
                    <select
                      className="filter-select"
                      value={sortMode}
                      onChange={(e) => setSortMode(e.target.value as typeof sortMode)}
                    >
                      <option value="actress">1. Actress A–Z</option>
                      <option value="import-date">2. Import Date</option>
                      <option value="dvd-id">3. DVD ID</option>
                      <option value="actress-age">4. Actress Age</option>
                      <option value="recent-add">5. Recent Add</option>
                      <option value="oldest">6. Oldest</option>
                      <option value="newest">7. Newest</option>
                    </select>
                  </div>
                  <div className="zoom-control">
                    <button
                      className="zoom-btn"
                      disabled={gridColumns <= 3}
                      onClick={() => changeGridColumns(gridColumns - 1)}
                      title="Zoom in"
                      type="button"
                    >
                      +
                    </button>
                    <span className="zoom-pct">{Math.round(300 / gridColumns)}%</span>
                    <button
                      className="zoom-btn"
                      disabled={gridColumns >= 8}
                      onClick={() => changeGridColumns(gridColumns + 1)}
                      title="Zoom out"
                      type="button"
                    >
                      −
                    </button>
                  </div>
                  <button
                    className="secondary-button"
                    disabled={isScanning}
                    onClick={() => openScanOptions("normal")}
                    type="button"
                  >
                    Scan normal media folder
                  </button>
                  <button
                    className="secondary-button"
                    disabled={isScanning}
                    onClick={() => openScanOptions("gentle")}
                    type="button"
                  >
                    Scan gentle media folder
                  </button>
                  <button
                    className="ghost-button"
                    disabled={isScanning}
                    onClick={selectMissingPosterTitles}
                    type="button"
                  >
                    Select missing posters
                  </button>
                  <button
                    className="ghost-button"
                    disabled={isScanning || selectedIds.length === 0}
                    onClick={() => void handleRefreshSelectedPosters()}
                    type="button"
                  >
                    Regenerate selected posters
                  </button>
                  <button
                    className="ghost-button"
                    onClick={() => void handleBatchMove("normal")}
                    type="button"
                  >
                    Move selected to normal
                  </button>
                  <button
                    className="ghost-button"
                    onClick={() => void handleBatchMove("gentle")}
                    type="button"
                  >
                    Move selected to gentle
                  </button>
                </div>
              </div>

              <div
                  className="movie-grid"
                  onMouseDown={handleGridMouseDown}
                  ref={gridRef}
                  style={{ "--cols": gridColumns, marginTop: "1rem" } as React.CSSProperties}
                >
                  {sortedMovies.map((movie) => (
                    <article
                      className={[
                        "movie-tile",
                        movie.id === selectedMovieId ? "active" : "",
                        selectedIdSet.has(movie.id) ? "selected" : ""
                      ]
                        .filter(Boolean)
                        .join(" ")}
                      data-movie-id={movie.id}
                      key={movie.id}
                      onContextMenu={(e) => {
                        e.preventDefault();
                        setContextMenu({ movie, x: e.clientX, y: e.clientY });
                      }}
                    >
                      <label className="tile-check">
                        <input
                          checked={selectedIdSet.has(movie.id)}
                          onChange={() => toggleSelected(movie.id)}
                          type="checkbox"
                        />
                        <span />
                      </label>
                      <button
                        className="tile-body"
                        onClick={(event) => handleTileClick(movie, event)}
                        type="button"
                      >
                        <PosterVisual movie={movie} />
                        <div className="poster-content">
                          <span className="mode-pill">{movie.libraryMode}</span>
                          <strong>{movie.title}</strong>
                          <small>
                            {movie.year ?? "Unknown year"} - {movie.resolution}
                          </small>
                          <small className="muted-path">{movie.sourcePath}</small>
                        </div>
                      </button>
                    </article>
                  ))}
                </div>
                {movies.length < movieTotalCount && (
                  <div className="load-more-bar">
                    <span className="load-more-count">{movies.length} of {movieTotalCount} movies</span>
                    <button
                      className="ghost-button"
                      onClick={() => void loadMoreMovies()}
                      type="button"
                    >
                      Load {Math.min(PAGE_SIZE, movieTotalCount - movies.length)} more
                    </button>
                  </div>
                )}
            </div>
          </section>
        )}

        {activePage === "search" && (
          <section className="page">
            <div className="panel">
              <p className="eyebrow">Search</p>
              <h3>Real-time local lookup</h3>
              <p className="subtle">
                Search is backed by SQLite fields, stored video IDs, and file names, not a remote service.
              </p>
              <div className="search-results">
                {movies.map((movie) => (
                  <button
                    className="search-result"
                    key={movie.id}
                    onClick={() => {
                      setSelectedMovieId(movie.id);
                      setActivePage("library");
                    }}
                    type="button"
                  >
                    <strong>{movie.title}</strong>
                    <span>
                      {movie.videoId ? `${movie.videoId} - ` : ""}
                      {movie.libraryMode} - {movie.sourcePath}
                    </span>
                    {movie.subtitles.length > 0 && (
                      <span className="subtitle-badge">
                        💬 {movie.subtitles.length} sub{movie.subtitles.length !== 1 ? "s" : ""}
                      </span>
                    )}
                  </button>
                ))}
              </div>
            </div>
          </section>
        )}

        {activePage === "actresses" && (() => {
          const activeActressEntry = selectedActress
            ? actressDirectory.find((a) => a.name === selectedActress)
            : null;
          const actressMovies = activeActressEntry
            ? (allMoviesPool.length > 0 ? allMoviesPool : movies).filter((m) => activeActressEntry.movieIds.includes(m.id))
            : [];

          if (selectedActress && activeActressEntry) {
            return (
              <section className="page">
                <div className="panel">
                  <div className="panel-header">
                    <div style={{ display: "flex", alignItems: "center", gap: "1rem" }}>
                      <button
                        className="ghost-button"
                        onClick={() => setSelectedActress(null)}
                        style={{ fontSize: "1.2rem", padding: "0.25rem 0.6rem" }}
                        type="button"
                      >
                        ← Back
                      </button>
                      <div className="actress-avatar" style={{ width: 64, height: 64, flexShrink: 0, position: "relative" }}>
                        {activeActressEntry.posterUrl ? (
                          <img
                            alt={activeActressEntry.name}
                            className="actress-avatar-img"
                            src={activeActressEntry.posterUrl}
                          />
                        ) : (
                          <div className="actress-avatar-fallback" style={{ fontSize: "1.4rem" }}>
                            {activeActressEntry.name.split(" ").map((w) => w[0]).slice(0, 2).join("").toUpperCase()}
                          </div>
                        )}
                      </div>
                      <div>
                        <p className="eyebrow">Actress</p>
                        <h3 style={{ margin: 0 }}>{activeActressEntry.name}</h3>
                        <span className="actress-count">{activeActressEntry.count} title{activeActressEntry.count !== 1 ? "s" : ""} in library</span>
                      </div>
                    </div>
                  </div>
                  <div
                    className="movie-grid"
                    style={{ "--cols": 4, marginTop: "1rem" } as React.CSSProperties}
                  >
                    {actressMovies.map((movie) => (
                      <article
                        className={["movie-tile", movie.id === selectedMovieId ? "active" : ""].filter(Boolean).join(" ")}
                        key={movie.id}
                        onContextMenu={(e) => {
                          e.preventDefault();
                          setContextMenu({ movie, x: e.clientX, y: e.clientY });
                        }}
                      >
                        <button
                          className="tile-body"
                          onClick={() => {
                            setSelectedMovieId(movie.id);
                            setActivePage("library");
                          }}
                          type="button"
                        >
                          <PosterVisual movie={movie} />
                          <div className="poster-content">
                            <span className="mode-pill">{movie.libraryMode}</span>
                            <strong>{movie.title}</strong>
                            <small>{movie.year ?? "Unknown year"} · {movie.resolution}</small>
                          </div>
                        </button>
                      </article>
                    ))}
                  </div>
                </div>
              </section>
            );
          }

          return (
            <section className="page">
              <div className="panel">
                <div className="panel-header">
                  <div>
                    <p className="eyebrow">Actress profiles</p>
                    <h3>{actressDirectory.length} actress{actressDirectory.length !== 1 ? "es" : ""} in your library</h3>
                  </div>
                  <div className="actress-zoom-bar">
                    <button
                      className="actress-zoom-btn"
                      disabled={actressGridCols >= 9}
                      onClick={() => changeActressGridCols(actressGridCols + 1)}
                      title="Zoom out"
                      type="button"
                    >−</button>
                    <span className="actress-zoom-label">{actressGridCols}</span>
                    <button
                      className="actress-zoom-btn"
                      disabled={actressGridCols <= 2}
                      onClick={() => changeActressGridCols(actressGridCols - 1)}
                      title="Zoom in"
                      type="button"
                    >+</button>
                  </div>
                  <button
                    className="ghost-button"
                    disabled={isRefreshingActressPhotos}
                    onClick={async () => {
                      if (!desktopApi) return;
                      setIsRefreshingActressPhotos(true);
                      try {
                        const photos = await desktopApi.refreshActressPhotos();
                        setActressPhotos(photos);
                      } finally {
                        setIsRefreshingActressPhotos(false);
                      }
                    }}
                    type="button"
                  >
                    {isRefreshingActressPhotos ? "Fetching photos…" : "🔄 Refresh photos"}
                  </button>
                </div>
                {/* Mode filter tabs */}
                <div className="actress-mode-tabs">
                  {(["all", "normal", "gentle"] as const).map((mode) => (
                    <button
                      key={mode}
                      className={`actress-mode-tab${actressModeFilter === mode ? " active" : ""}`}
                      onClick={() => { setActressModeFilter(mode); setSelectedActress(null); }}
                      type="button"
                    >
                      {mode === "all" ? "All" : mode === "normal" ? "📂 Normal" : "🔒 Gentle"}
                      <span className="actress-mode-count">
                        {mode === "all"
                          ? allMoviesPool.length || movies.length
                          : (allMoviesPool.length > 0 ? allMoviesPool : movies).filter((m) => m.libraryMode === mode).length} titles
                      </span>
                    </button>
                  ))}
                </div>
                {actressDirectory.length > 0 ? (
                  <div
                    className="actress-grid"
                    style={{ "--actress-cols": actressGridCols } as React.CSSProperties}
                  >
                    {actressDirectory.map((actress) => (
                      <button
                        className="actress-card"
                        key={actress.name}
                        onClick={() => setSelectedActress(actress.name)}
                        title={`View ${actress.name}'s titles`}
                        type="button"
                      >
                        <div className="actress-photo">
                          <div className="actress-avatar">
                            {actress.posterUrl ? (
                              <img
                                alt={actress.name}
                                className="actress-avatar-img"
                                src={actress.posterUrl}
                              />
                            ) : (
                              <div className="actress-avatar-fallback">
                                {actress.name
                                  .split(" ")
                                  .map((w) => w[0])
                                  .slice(0, 2)
                                  .join("")
                                  .toUpperCase()}
                              </div>
                            )}
                          </div>
                          <div className="actress-overlay">
                            <strong className="actress-name">{actress.name}</strong>
                            <span className="actress-count">
                              {actress.count} title{actress.count !== 1 ? "s" : ""}
                              {actress.inferred ? " · 📁" : ""}
                            </span>
                          </div>
                        </div>
                      </button>
                    ))}
                  </div>
                ) : (
                  <p className="subtle">
                    {allMoviesPool.length === 0 && movies.length === 0
                      ? "Scan your library first to see actresses here."
                      : `No actresses found in ${actressModeFilter === "all" ? "your library" : `${actressModeFilter} mode`}.`}
                  </p>
                )}
              </div>
            </section>
          );
        })()}

        {activePage === "player" && (() => {
          const playerMovie = movies.find((m) => m.id === playerMovieId) ?? null;
          const allPlayerMovies = allMoviesPool.length > 0 ? allMoviesPool : movies;
          return (
            <section className="page player-page" ref={playerContainerRef}>
              {/* Top bar: now-playing title + actions */}
              <div className="player-topbar">
                <div className="player-now-playing">
                  {playerMovie?.posterUrl && (
                    <img src={playerMovie.posterUrl} alt="" className="player-pick-thumb" />
                  )}
                  <span className="player-pick-title">
                    {playerMovie ? playerMovie.title : "No movie selected"}
                  </span>
                </div>
                <div className="player-topbar-actions">
                  <button
                    className={`ghost-button${playerShowSubPanel ? " active" : ""}`}
                    onClick={() => setPlayerShowSubPanel((v) => !v)}
                    title="Subtitles"
                    type="button"
                  >
                    CC {playerSubSearching ? "…" : playerSubtitles.length > 0 ? `(${playerSubtitles.length})` : ""}
                  </button>
                  {/* Compact movie picker next to CC */}
                  <div className="player-movie-selector">
                    <button
                      className={`ghost-button${playerShowMovieList ? " active" : ""}`}
                      onClick={() => setPlayerShowMovieList((v) => !v)}
                      type="button"
                      title="Pick movie"
                    >
                      ≡ Movies
                    </button>
                    {playerShowMovieList && (
                      <div className="player-movie-dropdown">
                        {/* Large poster preview on hover */}
                        {playerHoveredMovieId && (() => {
                          const hm = allPlayerMovies.find((x) => x.id === playerHoveredMovieId);
                          return hm?.posterUrl ? (
                            <div className="player-poster-preview">
                              <img src={hm.posterUrl} alt={hm.title} />
                            </div>
                          ) : null;
                        })()}
                        {allPlayerMovies.length === 0 ? (
                          <p className="subtle" style={{ padding: "1rem" }}>No movies in library</p>
                        ) : allPlayerMovies.map((m) => (
                          <button
                            key={m.id}
                            className={`player-movie-item${m.id === playerMovieId ? " active" : ""}`}
                            onClick={() => { void loadMovieIntoPlayer(m); setPlayerShowMovieList(false); setPlayerHoveredMovieId(null); }}
                            onMouseEnter={() => setPlayerHoveredMovieId(m.id)}
                            onMouseLeave={() => setPlayerHoveredMovieId(null)}
                            type="button"
                          >
                            <div className="player-dropdown-info">
                              <strong>{m.title}</strong>
                              <small>{m.videoId ?? m.libraryMode} · {m.year ?? "?"}</small>
                            </div>
                          </button>
                        ))}
                      </div>
                    )}
                  </div>
                </div>
              </div>

              <div className="player-body">
                {/* Video */}
                <div className="player-video-wrap" onClick={() => {
                  if (!videoRef.current) return;
                  if (playerPlaying) { videoRef.current.pause(); setPlayerPlaying(false); }
                  else { void videoRef.current.play(); setPlayerPlaying(true); }
                }}>
                  {playerFileUrl ? (
                    <video
                      ref={videoRef}
                      className="player-video"
                      src={playerFileUrl}
                      muted={playerMuted}
                      onPlay={() => setPlayerPlaying(true)}
                      onPause={() => setPlayerPlaying(false)}
                      onTimeUpdate={() => setPlayerCurrentTime(videoRef.current?.currentTime ?? 0)}
                      onDurationChange={() => setPlayerDuration(videoRef.current?.duration ?? 0)}
                      onLoadedMetadata={() => {
                        if (!videoRef.current) return;
                        if (playerSettingsRef.current.rememberPosition) {
                          const saved = positionMemoryRef.current.get(playerMovieId ?? "");
                          if (saved && saved > 5) videoRef.current.currentTime = saved;
                        }
                        void videoRef.current.play().catch(() => {});
                      }}
                      onEnded={() => {
                        setPlayerPlaying(false);
                        if (playerSettingsRef.current.autoPlayNext) {
                          const pool = allMoviesPoolRef.current.length > 0 ? allMoviesPoolRef.current : moviesRef.current;
                          const idx = pool.findIndex((m) => m.id === playerMovieIdRef.current);
                          if (idx >= 0 && idx < pool.length - 1) void loadMovieIntoPlayer(pool[idx + 1]);
                        }
                      }}
                      style={{ "--sub-size": `${playerSettings.subtitleFontSize}px`, "--sub-color": playerSettings.subtitleColor } as React.CSSProperties}
                    >
                      {playerSubTrackUrl && (
                        <track
                          key={playerSubTrackUrl}
                          kind="subtitles"
                          src={playerSubTrackUrl}
                          srcLang={playerSubTrackLang}
                          label="Subtitle"
                          default
                        />
                      )}
                    </video>
                  ) : (
                    <div className="player-empty">
                      <p>▶ Select a movie to start playing</p>
                    </div>
                  )}
                </div>

                {/* Controls */}
                <div className="player-controls" onClick={(e) => e.stopPropagation()}>
                  {/* Config popover — ref container for click-outside close */}
                  {playerShowConfig && (
                    <div className="player-config-panel">
                      <div className="player-config-section">
                        <label>Speed</label>
                        <div className="player-speed-grid">
                          {[0.25, 0.5, 0.75, 1, 1.25, 1.5, 2, 3].map((s) => (
                            <button
                              key={s}
                              className={`player-speed-item${playerRate === s ? " active" : ""}`}
                              onClick={() => { setPlayerRate(s); if (videoRef.current) videoRef.current.playbackRate = s; }}
                              type="button"
                            >{s}×</button>
                          ))}
                        </div>
                      </div>
                      <div className="player-config-section">
                        <label>Subtitle size: {playerSettings.subtitleFontSize}px</label>
                        <input type="range" min={12} max={48}
                          value={playerSettings.subtitleFontSize}
                          onChange={(e) => setPlayerSettings((s) => ({ ...s, subtitleFontSize: Number(e.target.value) }))}
                        />
                      </div>
                      <div className="player-config-section">
                        <label>Subtitle color</label>
                        <input type="color" value={playerSettings.subtitleColor}
                          onChange={(e) => setPlayerSettings((s) => ({ ...s, subtitleColor: e.target.value }))}
                        />
                      </div>
                      <div className="player-config-section player-config-row">
                        <label>Auto-play next</label>
                        <input type="checkbox" checked={playerSettings.autoPlayNext}
                          onChange={(e) => setPlayerSettings((s) => ({ ...s, autoPlayNext: e.target.checked }))}
                        />
                      </div>
                      <div className="player-config-section player-config-row">
                        <label>Remember position</label>
                        <input type="checkbox" checked={playerSettings.rememberPosition}
                          onChange={(e) => setPlayerSettings((s) => ({ ...s, rememberPosition: e.target.checked }))}
                        />
                      </div>
                      <div className="player-config-section">
                        <button className="player-btn" type="button" style={{ width: "100%" }}
                          onClick={async () => {
                            if (desktopApi) {
                              await desktopApi.playerSaveSettings(playerSettings);
                              setPlayerVolume(playerSettings.defaultVolume);
                              setPlayerShowConfig(false);
                            }
                          }}>
                          Save settings
                        </button>
                      </div>
                    </div>
                  )}
                  {/* Seek bar */}
                  <input
                    className="player-seek"
                    type="range"
                    min={0}
                    max={playerDuration || 100}
                    value={playerCurrentTime}
                    onChange={(e) => {
                      const t = Number(e.target.value);
                      if (videoRef.current) videoRef.current.currentTime = t;
                      setPlayerCurrentTime(t);
                    }}
                    style={{ "--pct": `${(playerCurrentTime / (playerDuration || 1)) * 100}%` } as React.CSSProperties}
                  />
                  <div className="player-controls-row">
                    <div className="player-controls-left">
                      <button className="player-btn" title="Previous (P)" type="button" onClick={() => {
                        const idx = allPlayerMovies.findIndex((m) => m.id === playerMovieId);
                        if (idx > 0) void loadMovieIntoPlayer(allPlayerMovies[idx - 1]);
                      }}>⏮</button>
                      <button className="player-btn" title="Seek -10s (←)" type="button" onClick={() => {
                        if (!videoRef.current) return;
                        videoRef.current.currentTime = Math.max(0, videoRef.current.currentTime - 10);
                        setPlayerCurrentTime(videoRef.current.currentTime);
                      }}>⏪</button>
                      <button className="player-btn player-btn-main" type="button" title="Play / Pause (Space)" onClick={() => {
                        if (!videoRef.current) return;
                        if (playerPlaying) { videoRef.current.pause(); }
                        else { void videoRef.current.play(); }
                      }}>
                        {playerPlaying ? "⏸" : "▶"}
                      </button>
                      <button className="player-btn" title="Seek +10s (→)" type="button" onClick={() => {
                        if (!videoRef.current) return;
                        videoRef.current.currentTime = Math.min(videoRef.current.duration || 0, videoRef.current.currentTime + 10);
                        setPlayerCurrentTime(videoRef.current.currentTime);
                      }}>⏩</button>
                      <button className="player-btn" title="Next (N)" type="button" onClick={() => {
                        const idx = allPlayerMovies.findIndex((m) => m.id === playerMovieId);
                        if (idx < allPlayerMovies.length - 1) void loadMovieIntoPlayer(allPlayerMovies[idx + 1]);
                      }}>⏭</button>
                      <span className="player-time">{formatTime(playerCurrentTime)} / {formatTime(playerDuration)}</span>
                    </div>
                    <div className="player-controls-right">
                      <button className="player-btn" title="Mute (M)" onClick={() => {
                        const next = !playerMuted;
                        setPlayerMuted(next);
                        if (videoRef.current) videoRef.current.muted = next;
                      }} type="button">
                        {playerMuted || playerVolume === 0 ? "🔇" : playerVolume > 0.5 ? "🔊" : "🔉"}
                      </button>
                      <input
                        className="player-volume"
                        type="range" min={0} max={1} step={0.05}
                        value={playerMuted ? 0 : playerVolume}
                        onChange={(e) => {
                          const v = Number(e.target.value);
                          setPlayerVolume(v);
                          setPlayerMuted(v === 0);
                          if (videoRef.current) { videoRef.current.volume = v; videoRef.current.muted = v === 0; }
                        }}
                      />
                      <button
                        className="player-btn"
                        title="Speed — click to cycle  [ slower  ] faster  = normal"
                        type="button"
                        onClick={() => {
                          const speeds = [0.25, 0.5, 0.75, 1, 1.25, 1.5, 2, 3];
                          const next = speeds[(speeds.indexOf(playerRate) + 1) % speeds.length];
                          setPlayerRate(next);
                        }}
                      >
                        {playerRate}×
                      </button>
                      <button
                        className={`player-btn${playerSubTrackUrl ? " active" : ""}`}
                        onClick={() => { if (playerSubTrackUrl) setPlayerSubTrackUrl(null); else setPlayerShowSubPanel(true); }}
                        title="Subtitles (CC)"
                        type="button"
                      >CC</button>
                      <button className="player-btn" title="Fullscreen (F)" type="button"
                        onClick={() => {
                          if (document.fullscreenElement) void document.exitFullscreen();
                          else void (playerContainerRef.current ?? videoRef.current)?.requestFullscreen?.();
                        }}>
                        {playerIsFullscreen ? "⊡" : "⛶"}
                      </button>
                      <div ref={playerConfigRef} style={{ position: "relative", display: "inline-block" }}>
                        <button
                          className={`player-btn${playerShowConfig ? " active" : ""}`}
                          title="Player settings"
                          type="button"
                          onClick={() => setPlayerShowConfig((v) => !v)}
                        >⚙</button>
                      </div>
                    </div>
                  </div>
                </div>

                {/* Subtitle panel */}
                {playerShowSubPanel && (
                  <div className="player-sub-panel">
                    <div className="player-sub-header">
                      <strong>Subtitles</strong>
                      <button className="ghost-button" onClick={() => setPlayerShowSubPanel(false)} type="button">✕</button>
                    </div>

                    {/* Active subtitle indicator */}
                    {playerSubTrackUrl && (
                      <button className="player-sub-item active" onClick={() => { setPlayerSubTrackUrl(null); }} type="button">
                        ✓ Subtitle active — click to remove
                      </button>
                    )}

                    {/* Local subtitles */}
                    {playerMovie?.subtitles.map((sub) => (
                      <button key={sub.id} className="player-sub-item" type="button"
                        onClick={async () => {
                          if (!desktopApi) return;
                          const content = await desktopApi.playerDownloadSubtitle(`file:///${sub.path.replace(/\\/g, "/")}`);
                          if (content) { applySubtitle(content, sub.language || "und"); setPlayerShowSubPanel(false); }
                        }}>
                        📄 {sub.language || sub.path.split(/[\\/]/).pop()}
                      </button>
                    ))}

                    {/* Online — SubtitleCat */}
                    <div className="player-sub-divider">Online — SubtitleCat</div>

                    {/* Language selector + Search button */}
                    <div className="player-sub-search-row">
                      <select
                        className="player-sub-lang-select"
                        value={playerSubTargetLang}
                        onChange={(e) => { setPlayerSubTargetLang(e.target.value); setPlayerSubtitles([]); setPlayerSubHasSearched(false); }}
                      >
                        <option value="en">English</option>
                        <option value="ja">Japanese</option>
                        <option value="zh">Chinese</option>
                        <option value="ko">Korean</option>
                        <option value="fr">French</option>
                        <option value="es">Spanish</option>
                        <option value="de">German</option>
                        <option value="pt">Portuguese</option>
                        <option value="th">Thai</option>
                        <option value="vi">Vietnamese</option>
                        <option value="id">Indonesian</option>
                        <option value="ar">Arabic</option>
                        <option value="ru">Russian</option>
                        <option value="it">Italian</option>
                        <option value="all">All languages</option>
                      </select>
                      <button
                        className="player-sub-search-btn"
                        type="button"
                        disabled={playerSubSearching || !playerMovie?.videoId}
                        onClick={async () => {
                          if (!desktopApi || !playerMovie?.videoId) return;
                          setPlayerSubSearching(true);
                          setPlayerSubtitles([]);
                          setPlayerSubHasSearched(false);
                          try {
                            const all = await desktopApi.playerFetchSubtitles(playerMovie.videoId);
                            const filtered = playerSubTargetLang === "all"
                              ? all
                              : all.filter((s) =>
                                  s.languageCode === playerSubTargetLang ||
                                  s.languageCode.startsWith(playerSubTargetLang + "-") ||
                                  s.language.toLowerCase() === playerSubTargetLang ||
                                  s.language.toLowerCase().startsWith(playerSubTargetLang + " ")
                                );
                            setPlayerSubtitles(filtered);
                          } catch { /* ignore */ }
                          setPlayerSubHasSearched(true);
                          setPlayerSubSearching(false);
                        }}
                      >
                        {playerSubSearching ? "Searching…" : "🔍 Search"}
                      </button>
                    </div>

                    {/* No DVD ID */}
                    {!playerMovie?.videoId && (
                      <p className="player-sub-hint">No DVD ID detected for this movie.</p>
                    )}

                    {/* Searching spinner */}
                    {playerSubSearching && (
                      <p className="player-sub-hint">Searching SubtitleCat…</p>
                    )}

                    {/* No results after search */}
                    {!playerSubSearching && playerSubtitles.length === 0 && playerMovie?.videoId && (
                      <p className="player-sub-hint">
                        {playerSubHasSearched
                          ? `No results for "${playerMovie.videoId}".`
                          : "Press Search to find subtitles."}
                      </p>
                    )}

                    {/* Results list */}
                    {playerSubtitles.map((sub) => (
                      <div key={sub.id} className="player-sub-result">
                        <div className="player-sub-result-info">
                          <span className="player-sub-result-title">{sub.title}</span>
                          <span className="player-sub-result-lang">{sub.language}</span>
                          {sub.downloads > 0 && (
                            <span className="player-sub-result-downloads">⬇ {sub.downloads}</span>
                          )}
                        </div>
                        <button
                          className="player-sub-download-btn"
                          type="button"
                          disabled={playerSubDownloadingId === sub.id}
                          onClick={() => void handleDownloadSubtitle(sub)}
                        >
                          {playerSubDownloadingId === sub.id ? "…" : "⬇ Download"}
                        </button>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </section>
          );
        })()}

        {activePage === "settings" && (
          <section className="page">
            <div className="settings-grid">
              <div className="panel">
                <p className="eyebrow">Web posters</p>
                <h3>Online metadata</h3>
                <p className="subtle">
                  The app now generates local poster frames from your video files first,
                  then tries online poster lookup by detected video ID. Add a TMDB v4
                  read access token only if you also want title-based fallback for files
                  that do not have a usable video ID. Existing titles can be backfilled by
                  running Scan saved folders.
                </p>
                <div className="settings-form">
                  <label className="form-field">
                    <span>TMDB read access token</span>
                    <input
                      className="search-input"
                      onChange={(event) =>
                        setMetadataDraft((current) => ({
                          ...current,
                          tmdbReadAccessToken: event.target.value
                        }))
                      }
                      placeholder="Paste TMDB token"
                      type="password"
                      value={metadataDraft.tmdbReadAccessToken}
                    />
                  </label>
                  <label className="form-field">
                    <span>Language</span>
                    <input
                      className="search-input"
                      onChange={(event) =>
                        setMetadataDraft((current) => ({
                          ...current,
                          language: event.target.value
                        }))
                      }
                      placeholder="en-US"
                      type="text"
                      value={metadataDraft.language}
                    />
                  </label>
                  <label className="form-field">
                    <span>Region</span>
                    <input
                      className="search-input"
                      onChange={(event) =>
                        setMetadataDraft((current) => ({
                          ...current,
                          region: event.target.value
                        }))
                      }
                      placeholder="US"
                      type="text"
                      value={metadataDraft.region}
                    />
                  </label>
                  <label className="toggle-field">
                    <input
                      checked={metadataDraft.autoFetchWebPosters}
                      onChange={(event) =>
                        setMetadataDraft((current) => ({
                          ...current,
                          autoFetchWebPosters: event.target.checked
                        }))
                      }
                      type="checkbox"
                    />
                    <span>Auto-fetch web posters after each file import</span>
                  </label>
                  <div className="inline-actions">
                    <button
                      className="primary-button"
                      onClick={() => void handleSaveMetadataSettings()}
                      type="button"
                    >
                      Save metadata settings
                    </button>
                    <button
                      className="secondary-button"
                      onClick={() => void handleBackfillPosters()}
                      type="button"
                    >
                      Backfill missing posters
                    </button>
                  </div>
                </div>
                <p className="subtle">
                  TMDB is used only for the optional title-based fallback and is not endorsed
                  or certified by TMDB. Use TMDB only for content that complies with their
                  terms and attribution requirements.
                </p>
              </div>

              <div className="panel">
                <p className="eyebrow">Naming setup</p>
                <h3>Choose your folder and file structure</h3>
                <p className="subtle">
                  Use the tokens below to build your own layout. Save once, then
                  new imports and future library moves will follow it automatically.
                </p>
                <div className="settings-form">
                  <div className="inline-actions">
                    <button
                      className="secondary-button"
                      onClick={() =>
                        applyOrganizationPreset({
                          ...DEFAULT_ORGANIZATION_SETTINGS
                        })
                      }
                      type="button"
                    >
                      Use default
                    </button>
                    <button
                      className="ghost-button"
                      onClick={() =>
                        applyOrganizationPreset({
                          normalPathTemplate: "{dvdId} {title}",
                          gentlePathTemplate: "{studio}/{actress}/{dvdId} {title}",
                          fileNameTemplate: "{dvdId} {title}",
                          normalLibraryPath: organizationDraft.normalLibraryPath,
                          gentleLibraryPath: organizationDraft.gentleLibraryPath
                        })
                      }
                      type="button"
                    >
                      ID + title preset
                    </button>
                  </div>

                  <div className="token-bank">
                    {ORGANIZATION_TEMPLATE_TOKENS.map((item) => (
                      <button
                        className="token-chip"
                        key={item.token}
                        onClick={() => insertOrganizationToken(item.token)}
                        type="button"
                      >
                        {item.label}
                      </button>
                    ))}
                  </div>

                  <p className="subtle">
                    Click a token to insert it into the field you last selected.
                  </p>

                  <label className="form-field">
                    <span>Normal path template</span>
                    <input
                      className="search-input template-input"
                      onChange={(event) =>
                        setOrganizationDraft((current) => ({
                          ...current,
                          normalPathTemplate: event.target.value
                        }))
                      }
                      onFocus={() => setFocusedOrganizationField("normalPathTemplate")}
                      placeholder="{title} ({year})"
                      type="text"
                      value={organizationDraft.normalPathTemplate}
                    />
                  </label>

                  <label className="form-field">
                    <span>Gentle path template</span>
                    <input
                      className="search-input template-input"
                      onChange={(event) =>
                        setOrganizationDraft((current) => ({
                          ...current,
                          gentlePathTemplate: event.target.value
                        }))
                      }
                      onFocus={() => setFocusedOrganizationField("gentlePathTemplate")}
                      placeholder="{studio}/{actress}/{dvdId}"
                      type="text"
                      value={organizationDraft.gentlePathTemplate}
                    />
                  </label>

                  <label className="form-field">
                    <span>File name template</span>
                    <input
                      className="search-input template-input"
                      onChange={(event) =>
                        setOrganizationDraft((current) => ({
                          ...current,
                          fileNameTemplate: event.target.value
                        }))
                      }
                      onFocus={() => setFocusedOrganizationField("fileNameTemplate")}
                      placeholder="{dvdId}"
                      type="text"
                      value={organizationDraft.fileNameTemplate}
                    />
                  </label>

                  <div className="template-preview-card">
                    <span className="label">Preview with the current selected title</span>
                    <code>Normal: {organizationPreview.normalPath}</code>
                    <code>Gentle: {organizationPreview.gentlePath}</code>
                    <code>Files: {organizationPreview.fileName}.mp4 / {organizationPreview.fileName}.nfo / {organizationPreview.fileName}.srt</code>
                  </div>

                  <div className="inline-actions">
                    <button
                      className="primary-button"
                      onClick={() => void handleSaveOrganizationSettings()}
                      type="button"
                    >
                      Save naming setup
                    </button>
                  </div>
                </div>
              </div>

              <div className="panel">
                <p className="eyebrow">Library storage</p>
                <h3>Where files are kept</h3>
                <p className="subtle">
                  Set a base folder for each library. Files will be moved here when "Move / Rename"
                  is enabled during scan. Supports internal drives and external drives.
                  Leave blank to keep files in their original location.
                </p>
                <div className="settings-form">
                  <div className="form-field">
                    <span>Normal library base path</span>
                    <div className="path-picker-row">
                      <input
                        className="search-input"
                        onChange={(event) =>
                          setOrganizationDraft((current) => ({
                            ...current,
                            normalLibraryPath: event.target.value
                          }))
                        }
                        placeholder="e.g. D:\Library\Normal or leave blank"
                        type="text"
                        value={organizationDraft.normalLibraryPath}
                      />
                      <button
                        className="secondary-button"
                        onClick={async () => {
                          const picked = await desktopApi.pickLibraryFolder();
                          if (picked) {
                            setOrganizationDraft((current) => ({
                              ...current,
                              normalLibraryPath: picked
                            }));
                          }
                        }}
                        type="button"
                      >
                        Browse…
                      </button>
                      {organizationDraft.normalLibraryPath && (
                        <button
                          className="ghost-button"
                          onClick={() =>
                            setOrganizationDraft((current) => ({
                              ...current,
                              normalLibraryPath: ""
                            }))
                          }
                          type="button"
                        >
                          Clear
                        </button>
                      )}
                    </div>
                  </div>
                  <div className="form-field">
                    <span>Gentle library base path</span>
                    <div className="path-picker-row">
                      <input
                        className="search-input"
                        onChange={(event) =>
                          setOrganizationDraft((current) => ({
                            ...current,
                            gentleLibraryPath: event.target.value
                          }))
                        }
                        placeholder="e.g. E:\Library\Gentle or leave blank"
                        type="text"
                        value={organizationDraft.gentleLibraryPath}
                      />
                      <button
                        className="secondary-button"
                        onClick={async () => {
                          const picked = await desktopApi.pickLibraryFolder();
                          if (picked) {
                            setOrganizationDraft((current) => ({
                              ...current,
                              gentleLibraryPath: picked
                            }));
                          }
                        }}
                        type="button"
                      >
                        Browse…
                      </button>
                      {organizationDraft.gentleLibraryPath && (
                        <button
                          className="ghost-button"
                          onClick={() =>
                            setOrganizationDraft((current) => ({
                              ...current,
                              gentleLibraryPath: ""
                            }))
                          }
                          type="button"
                        >
                          Clear
                        </button>
                      )}
                    </div>
                  </div>
                  <div className="inline-actions">
                    <button
                      className="primary-button"
                      onClick={() => void handleSaveOrganizationSettings()}
                      type="button"
                    >
                      Save library paths
                    </button>
                  </div>
                </div>
              </div>

              <div className="panel">
                <p className="eyebrow">Built-in player</p>
                <h3>Player settings</h3>
                <div className="settings-form">
                  <label>
                    Default volume ({Math.round(playerSettings.defaultVolume * 100)}%)
                    <input type="range" min={0} max={1} step={0.05}
                      value={playerSettings.defaultVolume}
                      onChange={(e) => setPlayerSettings((s) => ({ ...s, defaultVolume: Number(e.target.value) }))}
                    />
                  </label>
                  <label>
                    Subtitle font size ({playerSettings.subtitleFontSize}px)
                    <input type="range" min={12} max={48} step={1}
                      value={playerSettings.subtitleFontSize}
                      onChange={(e) => setPlayerSettings((s) => ({ ...s, subtitleFontSize: Number(e.target.value) }))}
                    />
                  </label>
                  <label>
                    Subtitle colour
                    <input type="color" value={playerSettings.subtitleColor}
                      onChange={(e) => setPlayerSettings((s) => ({ ...s, subtitleColor: e.target.value }))}
                    />
                  </label>
                  <label style={{ display: "flex", gap: "0.5rem", alignItems: "center" }}>
                    <input type="checkbox" checked={playerSettings.autoPlayNext}
                      onChange={(e) => setPlayerSettings((s) => ({ ...s, autoPlayNext: e.target.checked }))}
                    />
                    Auto-play next movie
                  </label>
                  <label style={{ display: "flex", gap: "0.5rem", alignItems: "center" }}>
                    <input type="checkbox" checked={playerSettings.rememberPosition}
                      onChange={(e) => setPlayerSettings((s) => ({ ...s, rememberPosition: e.target.checked }))}
                    />
                    Remember playback position
                  </label>
                  <div className="inline-actions">
                    <button className="primary-button" type="button"
                      onClick={async () => {
                        if (!desktopApi) return;
                        await desktopApi.playerSaveSettings(playerSettings);
                        setPlayerVolume(playerSettings.defaultVolume);
                      }}>
                      Save player settings
                    </button>
                  </div>
                </div>
              </div>

              <div className="panel">
                <p className="eyebrow">System</p>
                <h3>App state</h3>
                <ul className="plain-list">
                  <li>Platform: {appState.platform}</li>
                  <li>Version: {appState.version}</li>
                  <li>Gentle unlocked: {appState.gentleUnlocked ? "Yes" : "No"}</li>
                  <li>Starter PIN: {appState.starterPinHint}</li>
                </ul>
              </div>

              <div className="panel">
                <p className="eyebrow">Library roots</p>
                <h3>Normal</h3>
                <ul className="plain-list">
                  {appState.roots.normal.length > 0 ? (
                    appState.roots.normal.map((root) => <li key={root}>{root}</li>)
                  ) : (
                    <li>No normal roots configured.</li>
                  )}
                </ul>
                <h3>Gentle</h3>
                <ul className="plain-list">
                  {appState.roots.gentle.length > 0 ? (
                    appState.roots.gentle.map((root) => <li key={root}>{root}</li>)
                  ) : (
                    <li>No gentle roots configured.</li>
                  )}
                </ul>
              </div>

              <div className="panel">
                <p className="eyebrow">Subtitle Directories</p>
                <p className="subtle" style={{ marginBottom: "0.75rem" }}>
                  Add folders that contain .srt / .ass / .vtt files. "Subtitle Scan" will match them
                  to movies in your library by video ID and import them automatically.
                </p>
                <ul className="plain-list" style={{ marginBottom: "0.75rem" }}>
                  {appState.subtitleDirs.length > 0 ? (
                    appState.subtitleDirs.map((dir) => (
                      <li key={dir} style={{ display: "flex", alignItems: "center", gap: "0.5rem" }}>
                        <span style={{ flex: 1, wordBreak: "break-all" }}>{dir}</span>
                        <button
                          className="ghost-button"
                          type="button"
                          onClick={async () => {
                            if (!desktopApi) return;
                            const next = await desktopApi.removeSubtitleDir(dir);
                            setAppState(next);
                          }}
                        >✕</button>
                      </li>
                    ))
                  ) : (
                    <li className="muted-inline">No subtitle directories configured.</li>
                  )}
                </ul>
                <div style={{ display: "flex", gap: "0.5rem", flexWrap: "wrap", alignItems: "center" }}>
                  <button
                    className="secondary-button"
                    type="button"
                    onClick={async () => {
                      if (!desktopApi) return;
                      const next = await desktopApi.addSubtitleDir();
                      setAppState(next);
                    }}
                  >
                    + Add Directory
                  </button>
                  <button
                    className="primary-button"
                    type="button"
                    disabled={subtitleScanRunning || appState.subtitleDirs.length === 0}
                    onClick={async () => {
                      if (!desktopApi) return;
                      setSubtitleScanRunning(true);
                      setSubtitleScanResult(null);
                      try {
                        const result = await desktopApi.scanSubtitleDirs();
                        setSubtitleScanResult(result);
                        if (result.matched > 0) {
                          // Refresh movie data so newly linked subtitles appear immediately
                          await refreshMovies(deferredSearch);
                          try {
                            const allMovies = await desktopApi.listAllMovies();
                            setAllMoviesPool(allMovies);
                          } catch { /* not critical */ }
                        }
                      } catch { /* ignore */ }
                      setSubtitleScanRunning(false);
                    }}
                  >
                    {subtitleScanRunning ? "Scanning…" : "🔍 Subtitle Scan"}
                  </button>
                </div>
                {subtitleScanResult && (
                  <div className="subtitle-scan-result">
                    <strong>Scan complete</strong> — {subtitleScanResult.total} files found ·{" "}
                    <span style={{ color: "var(--success, #4caf50)" }}>{subtitleScanResult.matched} matched</span> ·{" "}
                    {subtitleScanResult.unmatched} unmatched · {subtitleScanResult.skipped} skipped
                  </div>
                )}
              </div>

              <div className="panel">
                <p className="eyebrow">Architecture</p>
                <h3>Main process responsibilities</h3>
                <ul className="plain-list">
                  <li>Scan folders, rename, and move files</li>
                  <li>Own SQLite source-of-truth records</li>
                  <li>Fetch poster metadata from the web as a second step</li>
                  <li>Expose only secure IPC methods through preload</li>
                </ul>
              </div>
            </div>
          </section>
        )}
      </main>

      {showScanOptionsPrompt && (
        <div className="modal-backdrop">
          <div className="modal-card scan-modal">
            <p className="eyebrow">Scan — {pendingScanMode} library</p>
            <h3>Set up your scan</h3>

            {/* ── SECTION 1: Library destination ── */}
            <div className="scan-section">
              <p className="scan-section-label">📁 Library folder (destination)</p>
              <div className="scan-library-path">
                {(pendingScanMode === "normal"
                  ? organizationDraft.normalLibraryPath
                  : organizationDraft.gentleLibraryPath) || (
                  <span className="muted-inline">
                    Not set — files will stay in their original location
                    <br />
                    <small>Set a library path in Settings → Library storage</small>
                  </span>
                )}
                {(pendingScanMode === "normal"
                  ? organizationDraft.normalLibraryPath
                  : organizationDraft.gentleLibraryPath) && (
                  <span className="path-chip">
                    {pendingScanMode === "normal"
                      ? organizationDraft.normalLibraryPath
                      : organizationDraft.gentleLibraryPath}
                  </span>
                )}
              </div>
            </div>

            {/* ── SECTION 2: File handling ── */}
            <div className="scan-section">
              <p className="scan-section-label">📂 File handling</p>
              <p className="subtle" style={{ margin: "0.25rem 0 0" }}>
                Files stay exactly where they are. MLA+ only registers their location — nothing is moved or copied during a scan.
              </p>
            </div>

            {/* ── SECTION 3: Scan options ── */}
            <div className="scan-section">
              <p className="scan-section-label">⚙️ Scan options</p>
              <div className="options-grid">
                <label className="toggle-field">
                  <input
                    checked={scanOptionsDraft.importOnlyCompleteVideos}
                    onChange={(event) =>
                      setScanOptionsDraft((current) => ({
                        ...current,
                        importOnlyCompleteVideos: event.target.checked
                      }))
                    }
                    type="checkbox"
                  />
                  <span>Import only complete videos</span>
                </label>
                <label className="toggle-field">
                  <input
                    checked={scanOptionsDraft.importBetterQuality}
                    onChange={(event) =>
                      setScanOptionsDraft((current) => ({
                        ...current,
                        importBetterQuality: event.target.checked
                      }))
                    }
                    type="checkbox"
                  />
                  <span>Import better quality</span>
                </label>
                <label className="toggle-field">
                  <input
                    checked={scanOptionsDraft.autoResolveDuplicates}
                    onChange={(event) =>
                      setScanOptionsDraft((current) => ({
                        ...current,
                        autoResolveDuplicates: event.target.checked
                      }))
                    }
                    type="checkbox"
                  />
                  <span>Auto-resolve duplicates (keep best, delete rest)</span>
                </label>
                <label className="toggle-field">
                  <input
                    checked={scanOptionsDraft.scanAllSubfolders}
                    onChange={(event) =>
                      setScanOptionsDraft((current) => ({
                        ...current,
                        scanAllSubfolders: event.target.checked
                      }))
                    }
                    type="checkbox"
                  />
                  <span>Auto scan all sub folders</span>
                </label>
                <label className="toggle-field">
                  <input
                    checked={scanOptionsDraft.resolveLongPath}
                    onChange={(event) =>
                      setScanOptionsDraft((current) => ({
                        ...current,
                        resolveLongPath: event.target.checked
                      }))
                    }
                    type="checkbox"
                  />
                  <span>Resolve files long path</span>
                </label>
                <label className="toggle-field">
                  <input
                    checked={scanOptionsDraft.autoConvertToMp4}
                    onChange={(event) =>
                      setScanOptionsDraft((current) => ({
                        ...current,
                        autoConvertToMp4: event.target.checked
                      }))
                    }
                    type="checkbox"
                  />
                  <span>Auto convert to mp4</span>
                </label>
                <label className="toggle-field">
                  <input
                    checked={scanOptionsDraft.autoMatchSubtitle}
                    onChange={(event) =>
                      setScanOptionsDraft((current) => ({
                        ...current,
                        autoMatchSubtitle: event.target.checked
                      }))
                    }
                    type="checkbox"
                  />
                  <span>Auto matching subtitle</span>
                </label>
                <label className="toggle-field">
                  <input
                    checked={scanOptionsDraft.addToNormalModeLibrary}
                    onChange={(event) =>
                      setScanOptionsDraft((current) => ({
                        ...current,
                        addToNormalModeLibrary: event.target.checked,
                        addToGentleModeLibrary: event.target.checked
                          ? false
                          : current.addToGentleModeLibrary
                      }))
                    }
                    type="checkbox"
                  />
                  <span>Add to Normal Mode library</span>
                </label>
                <label className="toggle-field">
                  <input
                    checked={scanOptionsDraft.addToGentleModeLibrary}
                    onChange={(event) =>
                      setScanOptionsDraft((current) => ({
                        ...current,
                        addToGentleModeLibrary: event.target.checked,
                        addToNormalModeLibrary: event.target.checked
                          ? false
                          : current.addToNormalModeLibrary
                      }))
                    }
                    type="checkbox"
                  />
                  <span>Add to Gentle Mode library</span>
                </label>
              </div>
            </div>

            <div className="inline-actions">
              <button
                className="primary-button"
                onClick={() => void handleConfirmScanOptions()}
                type="button"
              >
                Choose folder to scan
              </button>
              <button
                className="ghost-button"
                onClick={() => setShowScanOptionsPrompt(false)}
                type="button"
              >
                Cancel
              </button>
            </div>
          </div>
        </div>
      )}

      {showPinPrompt && (
        <div className="modal-backdrop">
          <div className="modal-card">
            <p className="eyebrow">Hidden unlock</p>
            <h3>Open gentle mode for this session</h3>
            <input
              className="search-input"
              inputMode="numeric"
              maxLength={8}
              onChange={(event) => setPinInput(event.target.value)}
              placeholder="Enter PIN"
              type="password"
              value={pinInput}
            />
            <div className="inline-actions">
              <button
                className="primary-button"
                onClick={() => void handleUnlock()}
                type="button"
              >
                Unlock
              </button>
              <button
                className="ghost-button"
                onClick={() => setShowPinPrompt(false)}
                type="button"
              >
                Cancel
              </button>
            </div>
          </div>
        </div>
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
        <div
          className="ctx-backdrop"
          onClick={() => setContextMenu(null)}
          onContextMenu={(e) => { e.preventDefault(); setContextMenu(null); }}
        >
          <ul
            className="ctx-menu"
            onClick={(e) => e.stopPropagation()}
            style={{ left: contextMenu.x, top: contextMenu.y }}
          >
            <li className="ctx-title">{contextMenu.movie.title}</li>
            <li className="ctx-sep" />
            <li>
              <button
                className="ctx-item"
                onClick={() => {
                  void loadMovieIntoPlayer(contextMenu.movie);
                  setActivePage("player");
                  setContextMenu(null);
                }}
                type="button"
              >
                ▶ Open in built-in player
              </button>
            </li>
            <li>
              <button
                className="ctx-item"
                onClick={() => { void desktopApi?.openFile(contextMenu.movie.sourcePath); setContextMenu(null); }}
                type="button"
              >
                ↗ Play with external app
              </button>
            </li>
            <li>
              <button
                className="ctx-item"
                onClick={() => { void desktopApi?.showInFolder(contextMenu.movie.sourcePath); setContextMenu(null); }}
                type="button"
              >
                📂 Show in File Explorer
              </button>
            </li>
            <li className="ctx-sep" />
            <li>
              <button
                className="ctx-item"
                onClick={() => { void handleRefreshSelectedPosters([contextMenu.movie.id]); setContextMenu(null); }}
                type="button"
              >
                🔄 Regenerate poster
              </button>
            </li>
            <li className="ctx-sep" />
            <li>
              <button
                className="ctx-item"
                onClick={() => {
                  const target = contextMenu.movie.libraryMode === "normal" ? "gentle" : "normal";
                  void handleMoveOne(contextMenu.movie.id, target);
                  setContextMenu(null);
                }}
                type="button"
              >
                → Move to {contextMenu.movie.libraryMode === "normal" ? "gentle" : "normal"}
              </button>
            </li>
            <li className="ctx-sep" />
            <li>
              <button
                className="ctx-item"
                onClick={() => { toggleSelected(contextMenu.movie.id); setContextMenu(null); }}
                type="button"
              >
                {selectedIdSet.has(contextMenu.movie.id) ? "✓ Deselect" : "☐ Select"}
              </button>
            </li>
            <li className="ctx-sep" />
            <li>
              <button
                className="ctx-item"
                onClick={() => { void navigator.clipboard.writeText(contextMenu.movie.sourcePath); setContextMenu(null); }}
                type="button"
              >
                📋 Copy file path
              </button>
            </li>
            {contextMenu.movie.videoId && (
              <li>
                <button
                  className="ctx-item"
                  onClick={() => { void navigator.clipboard.writeText(contextMenu.movie.videoId!); setContextMenu(null); }}
                  type="button"
                >
                  🆔 Copy DVD ID
                </button>
              </li>
            )}
          </ul>
        </div>
      )}

      {/* Floating scan progress bar — bottom-left corner */}
      {scanProgress && (
        <div className={`scan-toast${isScanning ? " active" : " done"}`}>
          <div className="scan-toast-top">
            <span className="scan-toast-label">
              {isScanning ? "⏳ Scanning…" : "✅ Scan complete"}
            </span>
            <div style={{ display: "flex", gap: "0.4rem", alignItems: "center" }}>
              {isScanning && (
                <button
                  className="scan-toast-stop"
                  onClick={() => void desktopApi?.cancelScan()}
                  title="Stop scan (Esc)"
                  type="button"
                >⏹</button>
              )}
              {!isScanning && (
                <button
                  className="scan-toast-stop"
                  onClick={() => setScanProgress(null)}
                  title="Dismiss"
                  type="button"
                >✕</button>
              )}
            </div>
          </div>
          <div className="scan-toast-bar-track">
            <div className="scan-toast-bar-fill" style={{ width: `${progressPercent}%` }} />
          </div>
          <div className="scan-toast-info">
            <span className="scan-toast-pct">{progressPercent}%</span>
            <span className="scan-toast-count">
              {scanProgress.imported}/{scanProgress.totalFiles} movies
            </span>
            <span className="scan-toast-msg">{scanStageLabel}</span>
          </div>
        </div>
      )}

      {/* Duplicate resolution modal */}
      {duplicateGroups.length > 0 && !isScanning && (
        <div className="dup-modal-overlay">
          <div className="dup-modal">
            <div className="dup-modal-header">
              <div>
                <p className="eyebrow">Duplicates found</p>
                <h3>{duplicateGroups.length} group{duplicateGroups.length !== 1 ? "s" : ""} need your decision</h3>
              </div>
              <button
                className="ghost-button"
                onClick={() => setDuplicateGroups([])}
                type="button"
              >✕ Skip all</button>
            </div>
            <div className="dup-modal-body">
              {duplicateGroups.map((group) => (
                <div className="dup-group" key={group.key}>
                  <div className="dup-group-title">
                    {group.videoId && <span className="mode-pill">{group.videoId}</span>}
                    <strong>{group.title}</strong>
                  </div>
                  <div className="dup-files">
                    {group.files.filter((f, i, arr) => arr.findIndex((x) => x.path === f.path) === i).map((file) => {
                      const selected = (duplicateSelections[group.key] ?? group.files[0].path) === file.path;
                      return (
                        <button
                          key={file.path}
                          className={`dup-file${selected ? " selected" : ""}`}
                          onClick={() => setDuplicateSelections((s) => ({ ...s, [group.key]: file.path }))}
                          type="button"
                        >
                          <div className="dup-file-check">{selected ? "●" : "○"}</div>
                          <div className="dup-file-info">
                            <span className="dup-file-name">{file.path.split(/[\\/]/).pop()}</span>
                            <span className="dup-file-meta">
                              {file.resolution} · {(file.fileSize / 1024 / 1024).toFixed(0)} MB
                              {file.autoSelected && <span className="dup-badge">auto-picked</span>}
                            </span>
                            <span className="dup-file-path">{file.path}</span>
                          </div>
                        </button>
                      );
                    })}
                  </div>
                  <button
                    className="dup-resolve-btn"
                    onClick={async () => {
                      if (!desktopApi) return;
                      const keepPath = duplicateSelections[group.key] ?? group.files[0].path;
                      const deletePaths = group.files.map((f) => f.path).filter((p) => p !== keepPath);
                      const result = await desktopApi.resolveDuplicate(keepPath, deletePaths, appState?.gentleUnlocked);
                      if (result.blocked > 0) setStatusMessage(`${result.blocked} gentle-library file(s) removed from library but not deleted (unlock to delete).`);
                      setDuplicateGroups((prev) => prev.filter((g) => g.key !== group.key));
                    }}
                    type="button"
                  >
                    ✓ Keep selected · delete {group.files.length - 1} other{group.files.length - 1 !== 1 ? "s" : ""}
                  </button>
                </div>
              ))}
            </div>
            {duplicateGroups.length > 1 && (
              <div className="dup-modal-footer">
                <button
                  className="primary-button"
                  onClick={async () => {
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
                  type="button"
                >
                  ✓ Resolve all {duplicateGroups.length} groups
                </button>
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}

function SamplePosterCard(props: {
  sample: (typeof popularSamples)[number];
  small?: boolean;
}) {
  const { sample, small = false } = props;
  const className = small ? "sample-poster small" : "sample-poster";

  return (
    <div className={className} style={{ background: sample.accent }}>
      <div className="sample-poster-shade" />
      <div className="sample-poster-content">
        <span>Featured</span>
        <strong>{sample.title}</strong>
        <small>{sample.year}</small>
      </div>
    </div>
  );
}

function PosterVisual(props: {
  movie: MovieRecord;
  compact?: boolean;
  detail?: boolean;
}) {
  const { movie, compact = false, detail = false } = props;
  const className = detail
    ? "poster-visual detail"
    : compact
      ? "poster-visual compact"
      : "poster-visual";

  return (
    <div className={className}>
      {movie.posterUrl ? (
        <img alt={movie.title} className="poster-image" loading="lazy" src={movie.posterUrl} />
      ) : (
        <div
          className="poster-fallback"
          style={{ background: getPosterFallbackBackground(movie.title) }}
        >
          <div className="poster-fallback-content">
            <span>{movie.libraryMode}</span>
            <strong>{movie.title}</strong>
            <small>
              {movie.year ?? "Unknown year"} · {movie.resolution}
            </small>
          </div>
        </div>
      )}
      <div className="poster-shade" />
    </div>
  );
}

function getProgressPercent(progress: ScanProgress | null): number {
  if (!progress) {
    return 0;
  }

  if (progress.totalFiles === 0) {
    return progress.stage === "completed" ? 100 : progress.stage === "cancelled" ? 0 : 5;
  }

  return Math.min(100, Math.round((progress.processedFiles / progress.totalFiles) * 100));
}

function buildScanStatusMessage(summary: ScanSummary): string {
  if (summary.cancelled) {
    return "Folder selection was cancelled.";
  }

  if (summary.discovered === 0) {
    const errorSuffix =
      summary.errors.length > 0 ? ` First issue: ${summary.errors[0]}` : "";
    return `Scan finished, but no video files were found in the selected folder.${errorSuffix}`;
  }

  const scannedFolders = [
    ...summary.scannedRoots.normal,
    ...summary.scannedRoots.gentle
  ].length;
  const blockedSuffix =
    summary.invalidFiles.length > 0
      ? ` ${summary.invalidFiles.length} incomplete or corrupt file${summary.invalidFiles.length === 1 ? "" : "s"} were not imported.`
      : "";
  const additionalIssues = Math.max(
    summary.errors.length - summary.invalidFiles.length,
    0
  );
  const issueSuffix =
    additionalIssues > 0
      ? ` ${additionalIssues} additional issue${additionalIssues === 1 ? "" : "s"} were logged.`
      : "";

  return `Scan complete. ${summary.imported} entries synced across ${summary.discovered} discovered file${summary.discovered === 1 ? "" : "s"} from ${scannedFolders} folder${scannedFolders === 1 ? "" : "s"}.${blockedSuffix}${issueSuffix}`;
}

function getRejectedStatusLabel(status: ScanRejectedFile["status"]): string {
  switch (status) {
    case "incomplete":
      return "Unfinished";
    case "corrupt":
      return "Corrupt";
    default:
      return "Invalid";
  }
}

function buildPosterBackfillMessage(summary: PosterBackfillSummary): string {
  if (summary.requested === 0) {
    return "Every movie in the library already has a poster.";
  }

  const errorSuffix =
    summary.errors.length > 0
      ? ` ${summary.errors.length} file${summary.errors.length === 1 ? "" : "s"} still could not be turned into posters.`
      : "";

  return `Poster backfill finished. ${summary.updated} poster${summary.updated === 1 ? "" : "s"} added, ${summary.skipped} skipped.${errorSuffix}`;
}

function buildPosterRefreshMessage(summary: PosterBackfillSummary): string {
  if (summary.requested === 0) {
    return "No posters were selected for regeneration.";
  }

  const errorSuffix =
    summary.errors.length > 0
      ? ` ${summary.errors.length} title${summary.errors.length === 1 ? "" : "s"} still could not be refreshed.`
      : "";

  return `Poster regeneration finished. ${summary.updated} poster${summary.updated === 1 ? "" : "s"} refreshed, ${summary.skipped} skipped.${errorSuffix}`;
}

function buildOrganizationPreview(
  settings: OrganizationSettings,
  movie: MovieRecord | null
): {
  normalPath: string;
  gentlePath: string;
  fileName: string;
} {
  const values = resolveOrganizationTemplateValues({
    title: movie?.title ?? "Sample Title",
    year: movie?.year ?? 2024,
    videoId: movie?.videoId ?? "FSDSS-799",
    actresses: movie?.actresses.length ? movie.actresses : ["Chiharu Mitsuha"],
    studio: movie?.videoId?.split("-")[0] ?? "FSDSS"
  });
  const fallbackMovieName = values.dvdId || values.title;

  return {
    normalPath: renderOrganizationPathTemplate(
      settings.normalPathTemplate,
      values,
      [fallbackMovieName]
    ).join("/"),
    gentlePath: renderOrganizationPathTemplate(
      settings.gentlePathTemplate,
      values,
      [values.studio, values.actress, fallbackMovieName]
    ).join("/"),
    fileName: renderOrganizationFileTemplate(
      settings.fileNameTemplate,
      values,
      fallbackMovieName
    )
  };
}

function getPosterSourceLabel(source: MovieRecord["posterSource"]): string {
  switch (source) {
    case "local":
      return "Local video frame";
    case "web":
      return "Web metadata";
    default:
      return "No poster yet";
  }
}

function getPosterFallbackBackground(title: string): string {
  const palette = [
    ["#ff7a3d", "#3b1d11"],
    ["#00bcd4", "#10203a"],
    ["#8bc34a", "#1c2615"],
    ["#f44336", "#2b1120"],
    ["#ffb300", "#31240b"],
    ["#6cc6bb", "#15262b"]
  ];
  const hash = Array.from(title).reduce((total, character) => total + character.charCodeAt(0), 0);
  const [startColor, endColor] = palette[hash % palette.length];

  return `linear-gradient(180deg, ${startColor}, ${endColor})`;
}

function getScanStageLabel(progress: ScanProgress | null): string {
  if (!progress) {
    return "Idle";
  }

  switch (progress.stage) {
    case "preparing":
      return "Preparing";
    case "discovering":
      return "Discovering";
    case "processing":
      return "Processing";
    case "completed":
      return "Completed";
    case "cancelled":
      return "Cancelled";
    case "error":
      return "Error";
    default:
      return "Idle";
  }
}
