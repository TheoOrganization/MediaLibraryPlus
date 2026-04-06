import {
  startTransition,
  useEffect,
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
import { AppSidebar } from "./components/AppSidebar";
import { AppTopBar } from "./components/AppTopBar";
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
import { useScanProgress } from "./hooks/useScanProgress";
import { useLibrary } from "./hooks/useLibrary";
import { useSelection } from "./hooks/useSelection";
import { useKeyboardShortcuts } from "./hooks/useKeyboardShortcuts";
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

const PAGE_SIZE = 200;




export function App() {
  const desktopApi = window.desktopApi;
  const [appState, setAppState] = useState<AppShellState | null>(null);
  const [activePage, setActivePage] = useState<AppPage>("home");
  const [statusMessage, setStatusMessage] = useState("Preparing local library...");
  const [showPinPrompt, setShowPinPrompt] = useState(false);
  const [showScanOptionsPrompt, setShowScanOptionsPrompt] = useState(false);
  const [pendingScanMode, setPendingScanMode] = useState<LibraryMode>("normal");
  const [pinInput, setPinInput] = useState("");
  const [contextMenu, setContextMenu] = useState<{
    movie: MovieRecord;
    x: number;
    y: number;
  } | null>(null);
  const [isRefreshingActressPhotos, setIsRefreshingActressPhotos] = useState(false);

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

  // Stub ref so useScanProgress can call refreshMovies before useLibrary is wired
  const refreshMoviesRef = useRef<() => void>(() => {});

  const {
    scanProgress, setScanProgress,
    lastScanSummary, setLastScanSummary,
    duplicateGroups, setDuplicateGroups,
    duplicateSelections, setDuplicateSelections,
    recentProcessedFiles,
    subtitleScanRunning, setSubtitleScanRunning,
    subtitleScanResult, setSubtitleScanResult,
    isScanning, progressPercent, scanStageLabel,
  } = useScanProgress({
    desktopApi,
    onScanRefresh: () => refreshMoviesRef.current(),
  });

  const {
    movies, setMovies,
    movieTotalCount, setMovieTotalCount, movieLoadOffset, setMovieLoadOffset,
    sortMode, setSortMode,
    selectedMovieId, setSelectedMovieId,
    searchInput, setSearchInput,
    allMoviesPool, setAllMoviesPool,
    actressPhotos, setActressPhotos,
    selectedActress, setSelectedActress,
    actressModeFilter, setActressModeFilter,
    actressGridCols, changeActressGridCols,
    gridColumns, changeGridColumns,
    sortedMovies, actressDirectory, deferredSearch,
    moviesRef,
    refreshMovies, loadMoreMovies, refreshPostersOnly,
  } = useLibrary({
    desktopApi,
    gentleUnlocked: appState?.gentleUnlocked,
    isScanning,
    setActivePage,
  });

  // Wire scan refresh to the live refreshMovies from useLibrary
  refreshMoviesRef.current = () => void refreshMovies();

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

  const activePageRef = useRef(activePage);
  activePageRef.current = activePage;

  const {
    selectedIds, setSelectedIds, selectionBox, gridRef,
    handleGridMouseDown, handleTileClick, toggleSelected,
  } = useSelection({ moviesRef, activePageRef });

  const selectedMovie = movies.find((movie) => movie.id === selectedMovieId) ?? null;
  const selectedIdSet = new Set(selectedIds);
  const organizationPreview = buildOrganizationPreview(
    organizationDraft,
    selectedMovie
  );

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

  useEffect(() => {
    if (!desktopApi) {
      setStatusMessage("Desktop bridge unavailable. Restart MLA+ to reconnect preload APIs.");
      return;
    }

    void bootstrap();
  }, [desktopApi]);

  // ── Keyboard shortcuts ───────────────────────────────────────────────────
  useKeyboardShortcuts({
    desktopApi,
    appState,
    isScanning,
    activePageRef,
    videoRef,
    playerContainerRef,
    setActivePage,
    setContextMenu,
    setShowScanOptionsPrompt,
    setShowPinPrompt,
    setPlayerShowSubPanel,
    setPlayerShowMovieList,
    setPlayerPlaying,
    setPlayerMuted,
    setPlayerVolume,
    setPlayerRate,
    setPlayerCurrentTime,
    navigatePlaylist,
    handleScanSaved: () => void handleScanSaved(),
    openScanOptions,
  });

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

  function selectMissingPosterTitles(): void {
    const missingIds = movies.filter((movie) => !movie.posterUrl).map((movie) => movie.id);
    setSelectedIds(missingIds);
    setStatusMessage(
      missingIds.length > 0
        ? `${missingIds.length} title${missingIds.length === 1 ? "" : "s"} without posters selected.`
        : "Every visible title already has a poster."
    );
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
      <AppSidebar
        collapsed={sidebarCollapsed}
        onToggleCollapse={() => setSidebarCollapsed((v) => !v)}
        width={sidebarWidth}
        onResizeStart={handleSidebarDragStart}
        pages={pages}
        activePage={activePage}
        onNavigate={(page) => {
          setActivePage(page);
          if (page !== "actresses") setSelectedActress(null);
        }}
        movies={movies}
        onShowPinPrompt={() => setShowPinPrompt(true)}
        statusMessage={statusMessage}
      />

      <main className="content">
        <AppTopBar
          searchInput={searchInput}
          onSearchChange={setSearchInput}
          isScanning={isScanning}
          onOpenScanOptions={openScanOptions}
          onScanSaved={() => void handleScanSaved()}
          onAddVideoFiles={async () => {
            if (!desktopApi) return;
            const result = await desktopApi.addVideoFiles();
            if (result.added > 0) {
              await refreshMovies(deferredSearch);
              setStatusMessage(`Added ${result.added} video file${result.added !== 1 ? "s" : ""} to library.`);
            } else if (result.skipped > 0) {
              setStatusMessage(`No new files added — ${result.skipped} file${result.skipped !== 1 ? "s were" : " was"} already in the library.`);
            }
          }}
          onCancelScan={() => void desktopApi?.cancelScan()}
          scanProgress={scanProgress}
          scanStageLabel={scanStageLabel}
          lastScanSummaryInvalidFiles={lastScanSummary?.invalidFiles ?? []}
          getRejectedStatusLabel={getRejectedStatusLabel}
        />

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
