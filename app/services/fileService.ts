import fs from "node:fs/promises";
import path from "node:path";
import type { DatabaseClient } from "../database/database";
import {
  fetchOnlineMovieMetadataByVideoId
} from "./metadataService";
import {
  buildTargetSubtitlePath,
  buildTargetVideoPath,
  ensureLibraryTargetDirectory,
  writeMovieNfo
} from "./libraryLayout";
import type {
  LibraryMode,
  MovieRecord,
  SubtitleRecord
} from "../shared/contracts";
import { extractVideoId } from "../shared/videoId";

export async function moveMovieToMode(
  database: DatabaseClient,
  movieId: string,
  targetMode: LibraryMode
): Promise<MovieRecord> {
  const movie = database.getMovie(movieId);
  if (!movie) {
    throw new Error("Movie not found.");
  }

  const roots = database.getRoots();
  const organizationSettings = database.getOrganizationSettings();
  const targetRoot = roots[targetMode][0];
  if (!targetRoot) {
    throw new Error(
      `No ${targetMode} library root is configured yet. Add one in the Library page first.`
    );
  }

  const resolvedVideoId =
    movie.videoId ??
    extractVideoId(path.basename(movie.sourcePath, path.extname(movie.sourcePath)));
  const onlineMetadata =
    targetMode === "gentle" && resolvedVideoId
      ? await fetchOnlineMovieMetadataByVideoId(resolvedVideoId).catch(() => null)
      : null;
  const actresses =
    onlineMetadata?.actresses.length ? onlineMetadata.actresses : movie.actresses;
  const targetDirectory = await ensureLibraryTargetDirectory(targetRoot, {
    libraryMode: targetMode,
    title: movie.title,
    year: movie.year,
    videoId: resolvedVideoId,
    actresses,
    modelName: onlineMetadata?.modelName ?? null,
    resolveLongPath: true,
    organizationSettings
  });

  const targetVideoPath = await ensureUniquePath(
    buildTargetVideoPath(targetDirectory, {
      libraryMode: targetMode,
      title: movie.title,
      year: movie.year,
      videoId: resolvedVideoId,
      actresses,
      modelName: onlineMetadata?.modelName ?? null,
      resolveLongPath: true,
      organizationSettings
    }, path.extname(movie.sourcePath))
  );
  await moveFile(movie.sourcePath, targetVideoPath);

  const movedSubtitles: SubtitleRecord[] = [];
  for (const subtitle of movie.subtitles) {
    const targetSubtitlePath = await ensureUniquePath(
      buildTargetSubtitlePath({
        directory: targetDirectory,
        title: movie.title,
        year: movie.year,
        videoId: resolvedVideoId,
        actresses,
        modelName: onlineMetadata?.modelName ?? null,
        language: subtitle.language,
        extension: path.extname(subtitle.path),
        subtitleCount: movie.subtitles.length,
        resolveLongPath: true,
        organizationSettings
      })
    );
    await moveFile(subtitle.path, targetSubtitlePath);
    movedSubtitles.push({
      ...subtitle,
      path: targetSubtitlePath
    });
  }

  if (targetMode === "gentle") {
    await writeMovieNfo({
      directory: targetDirectory,
      libraryMode: targetMode,
      title: movie.title,
      year: movie.year,
      videoId: resolvedVideoId,
      actresses,
      modelName: onlineMetadata?.modelName ?? null,
      sourcePath: targetVideoPath,
      organizationSettings
    });
  }

  database.upsertMovie({
    id: movie.id,
    title: movie.title,
    year: movie.year,
    videoId: resolvedVideoId,
    sourcePath: targetVideoPath,
    folderPath: targetDirectory,
    libraryMode: targetMode,
    resolution: movie.resolution,
    posterUrl: onlineMetadata?.posterUrl ?? movie.posterUrl,
    posterSource: onlineMetadata?.posterUrl ? "web" : movie.posterSource,
    actresses,
    keywords: movie.keywords
  });
  database.replaceSubtitles(movie.id, movedSubtitles);

  await cleanupDirectory(path.dirname(movie.sourcePath));

  return database.getMovie(movie.id) ?? {
    ...movie,
    sourcePath: targetVideoPath,
    folderPath: targetDirectory,
    libraryMode: targetMode,
    videoId: resolvedVideoId,
    subtitles: movedSubtitles
  };
}

async function ensureUniquePath(initialPath: string): Promise<string> {
  const extension = path.extname(initialPath);
  const stem = path.basename(initialPath, extension);
  const directory = path.dirname(initialPath);
  let candidate = initialPath;
  let index = 1;

  while (await exists(candidate)) {
    candidate = path.join(directory, `${stem} (${index})${extension}`);
    index += 1;
  }

  return candidate;
}

async function moveFile(sourcePath: string, targetPath: string): Promise<void> {
  try {
    await fs.rename(sourcePath, targetPath);
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code;
    if (code !== "EXDEV") {
      throw error;
    }

    await fs.copyFile(sourcePath, targetPath);
    await fs.unlink(sourcePath);
  }
}

async function cleanupDirectory(directory: string): Promise<void> {
  if (!(await exists(directory))) {
    return;
  }

  const remaining = await fs.readdir(directory);
  if (remaining.length === 0) {
    await fs.rmdir(directory).catch(() => undefined);
  }
}

async function exists(candidate: string): Promise<boolean> {
  try {
    await fs.access(candidate);
    return true;
  } catch {
    return false;
  }
}
