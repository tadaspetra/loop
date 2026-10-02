import { execFile } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

import ffmpegStatic from 'ffmpeg-static';

import type {
  ImportedVideoFile,
  ImportVideoTakeOpts,
  ImportVideoTakeResult,
  VideoProbeResult
} from '../../shared/electron-api';

export type { ImportedVideoFile, ImportVideoTakeOpts, ImportVideoTakeResult };

/**
 * Imports externally recorded video files (a screen recording and/or a
 * camera video) into a project as the media for a new take.
 *
 * Source files are treated as immutable: they are only ever read. Each one is
 * copied into the project folder (temp name, then rename) so the project stays
 * self-contained and editing/export never depends on the user's original
 * location. Probing runs on the copies.
 */

export const IMPORTABLE_VIDEO_EXTENSIONS = ['.mp4', '.mov', '.m4v', '.webm', '.mkv'];

const SAFE_TAKE_ID = /^[A-Za-z0-9_-]{1,128}$/;

export type MediaProbe = VideoProbeResult;

export interface ImportVideoTakeDeps {
  probe?: (filePath: string) => Promise<MediaProbe>;
  copyFile?: (sourcePath: string, destPath: string) => Promise<void>;
}

export function isImportableVideoPath(value: unknown): boolean {
  if (typeof value !== 'string' || !value) return false;
  return IMPORTABLE_VIDEO_EXTENSIONS.includes(path.extname(value).toLowerCase());
}

export function parseMediaProbeOutput(output: unknown): MediaProbe {
  const empty: MediaProbe = {
    durationSec: null,
    hasVideo: false,
    hasAudio: false,
    width: null,
    height: null
  };
  if (typeof output !== 'string' || !output.trim()) return empty;

  let durationSec: number | null = null;
  const durationMatch = output.match(/Duration:\s*(\d+):(\d{2}):(\d{2}(?:\.\d+)?)/);
  if (durationMatch) {
    const total =
      Number(durationMatch[1]) * 3600 + Number(durationMatch[2]) * 60 + Number(durationMatch[3]);
    if (Number.isFinite(total) && total > 0) durationSec = Math.round(total * 1000) / 1000;
  }

  const streamLines = output.split('\n').filter((line) => /Stream #\d+:\d+/.test(line));
  // Cover art embedded in audio files shows up as an mjpeg/png "attached pic"
  // video stream; it is not playable video.
  const videoLines = streamLines.filter(
    (line) => /:\s*Video:/.test(line) && !/attached pic/i.test(line)
  );
  const hasAudio = streamLines.some((line) => /:\s*Audio:/.test(line));

  let width: number | null = null;
  let height: number | null = null;
  const dimensionMatch = videoLines[0]?.match(/,\s*(\d{2,5})x(\d{2,5})\b/);
  if (dimensionMatch) {
    width = Number(dimensionMatch[1]);
    height = Number(dimensionMatch[2]);
  }

  return { durationSec, hasVideo: videoLines.length > 0, hasAudio, width, height };
}

export function resolveImportedTakeDuration(
  screenDurationSec: number | null,
  cameraDurationSec: number | null
): number | null {
  const known = [screenDurationSec, cameraDurationSec].filter(
    (value): value is number => typeof value === 'number' && Number.isFinite(value) && value > 0
  );
  return known.length > 0 ? Math.min(...known) : null;
}

export function probeMediaFileWithFfmpeg(
  ffmpegPath: string,
  filePath: string
): Promise<MediaProbe> {
  return new Promise((resolve) => {
    // `ffmpeg -i` with no output always exits non-zero; the stream summary on
    // stderr is what we want either way.
    execFile(
      ffmpegPath,
      ['-hide_banner', '-i', filePath],
      { maxBuffer: 10 * 1024 * 1024 },
      (_error, stdout, stderr) => {
        resolve(parseMediaProbeOutput(`${stdout || ''}\n${stderr || ''}`));
      }
    );
  });
}

function defaultProbe(filePath: string): Promise<MediaProbe> {
  if (!ffmpegStatic) throw new Error('ffmpeg-static is unavailable on this platform');
  return probeMediaFileWithFfmpeg(ffmpegStatic, filePath);
}

async function defaultCopyFile(sourcePath: string, destPath: string): Promise<void> {
  // FICLONE makes the copy near-instant on copy-on-write filesystems (APFS,
  // Btrfs) and silently falls back to a byte copy elsewhere.
  await fs.promises.copyFile(sourcePath, destPath, fs.constants.COPYFILE_FICLONE);
}

function validateSourcePath(value: unknown, label: string): string {
  if (typeof value !== 'string' || !value.trim()) {
    throw new Error(`No ${label} video was provided`);
  }
  if (!path.isAbsolute(value)) {
    throw new Error(`The ${label} video must be an absolute path`);
  }
  const resolved = path.resolve(value);
  const name = path.basename(resolved);
  if (!isImportableVideoPath(resolved)) {
    throw new Error(
      `"${name}" is not a supported video file (${IMPORTABLE_VIDEO_EXTENSIONS.join(', ')})`
    );
  }
  let stat: fs.Stats;
  try {
    stat = fs.statSync(resolved);
  } catch {
    throw new Error(`The ${label} video "${name}" could not be found`);
  }
  if (!stat.isFile()) throw new Error(`The ${label} video "${name}" is not a file`);
  return resolved;
}

function validateProjectFolder(value: unknown): string {
  if (typeof value !== 'string' || !value.trim() || !path.isAbsolute(value)) {
    throw new Error('A valid project folder is required to import video');
  }
  const resolved = path.resolve(value);
  if (!fs.existsSync(path.join(resolved, 'project.json'))) {
    throw new Error(`"${resolved}" is not a project folder`);
  }
  return resolved;
}

function resolveNonClobberingPath(folder: string, base: string, ext: string): string {
  let candidate = path.join(folder, `${base}${ext}`);
  for (let n = 2; fs.existsSync(candidate); n += 1) {
    if (n > 1000) throw new Error(`Could not find a free file name for ${base}${ext}`);
    candidate = path.join(folder, `${base}-${n}${ext}`);
  }
  return candidate;
}

async function copyIntoProject(
  sourcePath: string,
  projectFolder: string,
  takeId: string,
  role: 'screen' | 'camera',
  copy: (sourcePath: string, destPath: string) => Promise<void>,
  created: string[]
): Promise<string> {
  const ext = path.extname(sourcePath).toLowerCase();
  const tempPath = path.join(
    projectFolder,
    `.import-${takeId}-${role}-${crypto.randomBytes(3).toString('hex')}${ext}.tmp`
  );
  created.push(tempPath);
  await copy(sourcePath, tempPath);
  const finalPath = resolveNonClobberingPath(projectFolder, `import-${takeId}-${role}`, ext);
  fs.renameSync(tempPath, finalPath);
  created[created.indexOf(tempPath)] = finalPath;
  return finalPath;
}

/**
 * Read-only probe of a user-chosen file, so the import dialog can show which
 * videos carry audio before anything is copied.
 */
export async function probeVideoSource(
  sourcePath: unknown,
  deps: Pick<ImportVideoTakeDeps, 'probe'> = {}
): Promise<MediaProbe> {
  const probe = deps.probe ?? defaultProbe;
  const resolved = validateSourcePath(sourcePath, 'selected');
  return probe(resolved);
}

export async function importVideoTake(
  opts: ImportVideoTakeOpts,
  deps: ImportVideoTakeDeps = {}
): Promise<ImportVideoTakeResult> {
  const probe = deps.probe ?? defaultProbe;
  const copy = deps.copyFile ?? defaultCopyFile;

  if (typeof opts?.takeId !== 'string' || !SAFE_TAKE_ID.test(opts.takeId)) {
    throw new Error('Invalid take id for video import');
  }
  const takeId = opts.takeId;
  const projectFolder = validateProjectFolder(opts.projectFolder);
  const screenSource = validateSourcePath(opts.screenSourcePath, 'screen');
  const cameraSource =
    opts.cameraSourcePath == null || opts.cameraSourcePath === ''
      ? null
      : validateSourcePath(opts.cameraSourcePath, 'camera');
  if (cameraSource && cameraSource === screenSource) {
    throw new Error('Screen and camera must be different files');
  }

  const created: string[] = [];
  try {
    const screenPath = await copyIntoProject(
      screenSource,
      projectFolder,
      takeId,
      'screen',
      copy,
      created
    );
    const cameraPath = cameraSource
      ? await copyIntoProject(cameraSource, projectFolder, takeId, 'camera', copy, created)
      : null;

    const toImported = async (filePath: string, sourcePath: string): Promise<ImportedVideoFile> => {
      const facts = await probe(filePath);
      if (!facts.hasVideo) {
        throw new Error(`"${path.basename(sourcePath)}" has no video stream`);
      }
      return {
        path: filePath,
        durationSec: facts.durationSec,
        hasAudio: facts.hasAudio,
        width: facts.width,
        height: facts.height
      };
    };

    const screen = await toImported(screenPath, screenSource);
    const camera = cameraPath && cameraSource ? await toImported(cameraPath, cameraSource) : null;

    return {
      takeId,
      screen,
      camera,
      durationSec: resolveImportedTakeDuration(screen.durationSec, camera?.durationSec ?? null)
    };
  } catch (error) {
    // Only ever remove files this import created — never the sources.
    for (const filePath of created) {
      try {
        fs.rmSync(filePath, { force: true });
      } catch (cleanupError) {
        console.warn(`[media-import] Failed to clean up ${filePath}:`, cleanupError);
      }
    }
    throw error;
  }
}
