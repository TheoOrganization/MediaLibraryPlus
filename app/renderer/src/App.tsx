import {
  startTransition,
  useDeferredValue,
  useEffect,
  useRef,
  useState
} from "react";
import type {
  AppPage,
  AppShellState,
  LibraryMode,
  MetadataSettings,
  MovieRecord,
  OrganizationSettings,
  PosterBackfillSummary,
  ScanAutomationOptions,
  ScanProgress,
  ScanRejectedFile,
  ScanSummary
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
  moveRename: true,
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
  const [activePage, setActivePage] = useState<AppPage>("home");
  const [selectedMovieId, setSelectedMovieId] = useState<string | null>(null);
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [searchInput, setSearchInput] = useState("");
  const [statusMessage, setStatusMessage] = useState("Preparing local library...");
  const [showPinPrompt, setShowPinPrompt] = useState(false);
  const [showScanOptionsPrompt, setShowScanOptionsPrompt] = useState(false);
  const [pinInput, setPinInput] = useState("");
  const [scanProgress, setScanProgress] = useState<ScanProgress | null>(null);
  const [lastScanSummary, setLastScanSummary] = useState<ScanSummary | null>(null);
  const [recentProcessedFiles, setRecentProcessedFiles] = useState<string[]>([]);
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
  const selectedMovie = movies.find((movie) => movie.id === selectedMovieId) ?? null;
  const isScanning = Boolean(scanProgress && activeScanStages.has(scanProgress.stage));
  const progressPercent = getProgressPercent(scanProgress);
  const scanStageLabel = getScanStageLabel(scanProgress);

  // Multi-select and workspace state
  const [gridColumns, setGridColumns] = useState(() => {
    const saved = localStorage.getItem("mla-grid-cols");
    return saved ? Math.max(2, Math.min(6, Number(saved))) : 4;
  });
  const [sidebarCollapsed, setSidebarCollapsed] = useState(false);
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
      }

      if (progress.currentFile) {
        setRecentProcessedFiles((current) =>
          [progress.currentFile, ...current.filter((file) => file !== progress.currentFile)].slice(
            0,
            8
          )
        );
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

    void refreshMovies(deferredSearch);
  }, [desktopApi, appState?.gentleUnlocked, deferredSearch]);

  useEffect(() => {
    if (!desktopApi || isScanning || movies.length === 0) {
      return;
    }

    const missingPosterIds = movies
      .filter((movie) => !movie.posterUrl && !posterWarmupRef.current.has(movie.id))
      .slice(0, 12)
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
          await refreshMovies(deferredSearch);
        }
      })
      .catch(() => undefined);
  }, [desktopApi, movies, isScanning, deferredSearch]);

  const actressDirectory = (() => {
    const counts = new Map<string, number>();
    for (const movie of movies) {
      for (const actress of movie.actresses) {
        counts.set(actress, (counts.get(actress) ?? 0) + 1);
      }
    }
    return Array.from(counts.entries())
      .sort((left, right) => right[1] - left[1])
      .slice(0, 12);
  })();

  async function bootstrap(): Promise<void> {
    if (!desktopApi) {
      return;
    }

    const shellState = await desktopApi.getAppState();
    setAppState(shellState);
    setMetadataDraft(shellState.metadataSettings);
    setOrganizationDraft(shellState.organizationSettings);
    setStatusMessage("Desktop shell ready. Choose a media folder and scan it.");
  }

  async function refreshMovies(query?: string): Promise<void> {
    if (!desktopApi) {
      return;
    }

    const nextMovies = await desktopApi.listMovies(query);
    startTransition(() => {
      setMovies(nextMovies);
      if (!selectedMovieId && nextMovies.length > 0) {
        setSelectedMovieId(nextMovies[0].id);
      }
    });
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
      const summary = await desktopApi.scanLibraries();
      setLastScanSummary(summary);
      const nextState = await desktopApi.getAppState();
      setAppState(nextState);
      setMetadataDraft(nextState.metadataSettings);
      setOrganizationDraft(nextState.organizationSettings);

      await refreshMovies(deferredSearch);
      setStatusMessage(buildScanStatusMessage(summary));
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
      const nextState = await desktopApi.getAppState();
      setAppState(nextState);
      setMetadataDraft(nextState.metadataSettings);
      setOrganizationDraft(nextState.organizationSettings);

      await refreshMovies(deferredSearch);
      setStatusMessage(buildScanStatusMessage(summary));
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
        DEFAULT_ORGANIZATION_SETTINGS.fileNameTemplate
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
        await refreshMovies(deferredSearch);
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
    setGridColumns(cols);
    localStorage.setItem("mla-grid-cols", String(cols));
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

      if (
        onLibrary &&
        ["ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown"].includes(event.key)
      ) {
        event.preventDefault();
        const all = moviesRef.current;
        if (all.length === 0) return;
        const curIdx = all.findIndex((m) => m.id === selectedMovieIdRef.current);
        // If nothing is selected, start from the beginning
        const safeIdx = curIdx < 0 ? 0 : curIdx;
        const cols = gridColumnsRef.current;
        let nextIdx: number;
        if (event.key === "ArrowRight") {
          nextIdx = (safeIdx + 1) % all.length;
        } else if (event.key === "ArrowLeft") {
          nextIdx = safeIdx === 0 ? all.length - 1 : safeIdx - 1;
        } else if (event.key === "ArrowDown") {
          // Stay in place when already on the last row
          const candidate = safeIdx + cols;
          nextIdx = candidate < all.length ? candidate : safeIdx;
        } else {
          // ArrowUp — stay in place when already on the first row
          const candidate = safeIdx - cols;
          nextIdx = candidate >= 0 ? candidate : safeIdx;
        }
        const next = all[nextIdx];
        setSelectedMovieId(next.id);
        if (event.shiftKey && curIdx >= 0 && nextIdx !== safeIdx) {
          const [from, to] = safeIdx < nextIdx ? [safeIdx, nextIdx] : [nextIdx, safeIdx];
          const rangeIds = all.slice(from, to + 1).map((m) => m.id);
          setSelectedIds((prev) => Array.from(new Set([...prev, ...rangeIds])));
        } else if (!event.shiftKey) {
          setSelectedIds([next.id]);
        }
        lastClickedIdRef.current = next.id;
        if (gridRef.current) {
          const tile = gridRef.current.querySelector<HTMLElement>(
            `[data-movie-id="${CSS.escape(next.id)}"]`
          );
          tile?.scrollIntoView({ block: "nearest", behavior: "smooth" });
        }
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
      setSelectedMovieId(movie.id);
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
      <aside className={sidebarCollapsed ? "sidebar collapsed" : "sidebar"}>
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
            {pages.map((page) => (
              <button
                key={page.id}
                className={page.id === activePage ? "nav-link active" : "nav-link"}
                onClick={() => setActivePage(page.id)}
                type="button"
              >
                {page.label}
              </button>
            ))}
          </nav>

          <section className="sidebar-showcase">
            <div className="sidebar-showcase-header">
              <p className="eyebrow">Popular picks</p>
              <span>Sample posters</span>
            </div>
            <div className="sidebar-poster-grid">
              {popularSamples.slice(0, 4).map((sample) => (
                <SamplePosterCard key={sample.title} sample={sample} small />
              ))}
            </div>
          </section>

          <div className="sidebar-footer">
            <button
              className="ghost-button"
              onClick={() => setShowPinPrompt(true)}
              type="button"
            >
              Gentle vault
            </button>
            <p className="status-note">{statusMessage}</p>
          </div>
        </div>
      </aside>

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
              onClick={() => void handleScanSaved()}
              type="button"
            >
              Scan saved folders
            </button>
          </div>
        </header>

        {scanProgress && (
          <section className="panel scan-monitor-panel">
            <div className="scan-monitor-header">
              <div>
                <p className="eyebrow">Processing monitor</p>
                <h3>{scanProgress.message}</h3>
              </div>
              <span className={isScanning ? "monitor-status active" : "monitor-status"}>
                {scanStageLabel}
              </span>
            </div>

            <div className="progress-track">
              <div className="progress-fill" style={{ width: `${progressPercent}%` }} />
            </div>

            <div className="scan-stats-grid">
              <div className="metric">
                <strong>{scanProgress.processedFiles}</strong>
                <span>Processed</span>
              </div>
              <div className="metric">
                <strong>{scanProgress.totalFiles}</strong>
                <span>Total files</span>
              </div>
              <div className="metric">
                <strong>{scanProgress.imported}</strong>
                <span>Imported</span>
              </div>
              <div className="metric">
                <strong>{scanProgress.skipped}</strong>
                <span>Skipped</span>
              </div>
            </div>

            <div className="scan-monitor-grid">
              <div className="monitor-block">
                <span className="label">Current folder</span>
                <code>{scanProgress.currentRoot ?? "Waiting for folder selection..."}</code>
              </div>
              <div className="monitor-block">
                <span className="label">Current file</span>
                <code>{scanProgress.currentFile ?? "No file is being processed right now."}</code>
              </div>
            </div>

            {recentProcessedFiles.length > 0 && (
              <div className="monitor-block">
                <span className="label">Recent files</span>
                <ul className="plain-list monitor-list">
                  {recentProcessedFiles.map((filePath) => (
                    <li key={filePath}>{filePath}</li>
                  ))}
                </ul>
              </div>
            )}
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
                  <h3>Batch-safe local file control</h3>
                </div>
                <div className="inline-actions">
                  <div className="columns-control">
                    <span>Columns</span>
                    <input
                      max={6}
                      min={2}
                      onChange={(event) => changeGridColumns(Number(event.target.value))}
                      step={1}
                      type="range"
                      value={gridColumns}
                    />
                    <span className="columns-value">{gridColumns}</span>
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

              <div className="library-layout">
                <div
                  className="movie-grid"
                  onMouseDown={handleGridMouseDown}
                  ref={gridRef}
                  style={{ "--cols": gridColumns } as React.CSSProperties}
                >
                  {movies.map((movie) => (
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

                <div className="detail-panel">
                  {selectedMovie ? (
                    <>
                      <p className="eyebrow">Movie detail</p>
                      <div className="detail-poster-shell">
                        <PosterVisual detail movie={selectedMovie} />
                      </div>
                      <h3>{selectedMovie.title}</h3>
                      <p className="detail-meta">
                        {selectedMovie.year ?? "Unknown year"} - {selectedMovie.resolution}
                      </p>
                      <div className="detail-group">
                        <span className="label">Poster source</span>
                        <strong>{getPosterSourceLabel(selectedMovie.posterSource)}</strong>
                      </div>
                      <div className="detail-group">
                        <span className="label">Video ID</span>
                        <strong>{selectedMovie.videoId ?? "Not detected yet"}</strong>
                      </div>
                      <div className="detail-group">
                        <span className="label">Current mode</span>
                        <strong>{selectedMovie.libraryMode}</strong>
                      </div>
                      <div className="detail-group">
                        <span className="label">File path</span>
                        <code>{selectedMovie.sourcePath}</code>
                      </div>
                      <div className="detail-group">
                        <span className="label">Folder</span>
                        <code>{selectedMovie.folderPath}</code>
                      </div>
                      <div className="detail-group">
                        <span className="label">Subtitles</span>
                        {selectedMovie.subtitles.length > 0 ? (
                          <ul className="plain-list">
                            {selectedMovie.subtitles.map((subtitle) => (
                              <li key={subtitle.id}>
                                {subtitle.language}: {subtitle.path}
                              </li>
                            ))}
                          </ul>
                        ) : (
                          <p>No matching subtitles found yet.</p>
                        )}
                      </div>
                      <div className="detail-actions">
                        <button
                          className="secondary-button"
                          onClick={() => void handleRefreshSelectedPosters([selectedMovie.id])}
                          type="button"
                        >
                          Regenerate poster
                        </button>
                        <button
                          className="primary-button"
                          onClick={() =>
                            void handleMoveOne(
                              selectedMovie.id,
                              selectedMovie.libraryMode === "normal" ? "gentle" : "normal"
                            )
                          }
                          type="button"
                        >
                          Move to {selectedMovie.libraryMode === "normal" ? "gentle" : "normal"}
                        </button>
                      </div>
                    </>
                  ) : (
                    <p>Select a title to inspect its local metadata and file actions.</p>
                  )}
                </div>
              </div>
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
                  </button>
                ))}
              </div>
            </div>
          </section>
        )}

        {activePage === "actresses" && (
          <section className="page">
            <div className="panel">
              <p className="eyebrow">Actress page</p>
              <h3>Ready for metadata enrichment</h3>
              {actressDirectory.length > 0 ? (
                <div className="actress-grid">
                  {actressDirectory.map(([name, count]) => (
                    <div className="actress-card" key={name}>
                      <strong>{name}</strong>
                      <span>{count} titles</span>
                    </div>
                  ))}
                </div>
              ) : (
                <p className="subtle">
                  No actress metadata has been attached yet. The page is scaffolded so we
                  can plug in a richer metadata provider next without changing the desktop
                  architecture.
                </p>
              )}
            </div>
          </section>
        )}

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
                          fileNameTemplate: "{dvdId} {title}"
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
          <div className="modal-card">
            <p className="eyebrow">Import options</p>
            <h3>Choose how the scan should process files</h3>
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
                  checked={scanOptionsDraft.moveRename}
                  onChange={(event) =>
                    setScanOptionsDraft((current) => ({
                      ...current,
                      moveRename: event.target.checked
                    }))
                  }
                  type="checkbox"
                />
                <span>Move / Rename</span>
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
            <div className="inline-actions">
              <button
                className="primary-button"
                onClick={() => void handleConfirmScanOptions()}
                type="button"
              >
                Choose folder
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
