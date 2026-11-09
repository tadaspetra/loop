import { runFfmpegStdout } from './ffmpeg-runner';

/**
 * Local, on-device screen awareness for AI Edit. The screen file is sampled
 * at a few frames per second in tiny grayscale, and each sample is classed
 * as still, a meaningful change (output appearing, a click landing), or a
 * major change (a new page). Regions that are busy all the time — camera
 * tiles in a call, spinners, clocks — are masked over a rolling window so
 * they never make a silent stretch look active.
 *
 * Thresholds were calibrated on real recordings at this sampling size: UI
 * changes light up 100+ changed pixels in a 10x10 cell, while face tiles and
 * cursor movement stay well under 30.
 */

export const SCREEN_SAMPLE_FPS = 4;
export const SCREEN_SAMPLE_WIDTH = 160;
export const SCREEN_SAMPLE_HEIGHT = 90;

export const SCREEN_ACTIVITY_LEVEL_STILL = 0;
export const SCREEN_ACTIVITY_LEVEL_MEANINGFUL = 1;
export const SCREEN_ACTIVITY_LEVEL_MAJOR = 2;

const CELL_SIZE = 10;
const GRID_X = SCREEN_SAMPLE_WIDTH / CELL_SIZE;
const GRID_Y = SCREEN_SAMPLE_HEIGHT / CELL_SIZE;
const CELL_COUNT = GRID_X * GRID_Y;
const CELL_PIXELS = CELL_SIZE * CELL_SIZE;
const FRAME_BYTES = SCREEN_SAMPLE_WIDTH * SCREEN_SAMPLE_HEIGHT;

// Per-pixel brightness delta that counts as a change (filters codec noise).
const PIXEL_DIFF_THRESHOLD = 12;
// A cell "moved" in a sample when at least this many pixels changed; the
// rolling rate of moving samples decides whether a cell is ambient.
const CELL_MOVED_PIXELS = 2;
const AMBIENT_WINDOW_SEC = 20;
const AMBIENT_RATE = 0.2;
const MIN_AMBIENT_SAMPLES = 8;
// Past this share of ambient cells the whole screen is a moving picture
// (a video playing full screen); masking would hide everything, so don't.
const MAX_AMBIENT_SHARE = 0.7;
const MEANINGFUL_CELL_FRACTION = 0.3;
const MEANINGFUL_FRAME_FRACTION = 0.006;
const MAJOR_FRAME_FRACTION = 0.08;

export type ScreenActivityLevel =
  | typeof SCREEN_ACTIVITY_LEVEL_STILL
  | typeof SCREEN_ACTIVITY_LEVEL_MEANINGFUL
  | typeof SCREEN_ACTIVITY_LEVEL_MAJOR;

export interface ScreenActivity {
  fps: number;
  // levels[i] describes the change from sample i-1 to sample i, at file
  // time i / fps. levels[0] is always still.
  levels: ScreenActivityLevel[];
}

export interface ScreenEvent {
  start: number;
  end: number;
  major: boolean;
}

export function buildScreenSampleArgs(inputPath: string): string[] {
  return [
    '-hide_banner',
    '-nostdin',
    '-loglevel',
    'error',
    '-i',
    inputPath,
    '-an',
    '-vf',
    `fps=${SCREEN_SAMPLE_FPS},scale=${SCREEN_SAMPLE_WIDTH}:${SCREEN_SAMPLE_HEIGHT}:flags=area,format=gray`,
    '-f',
    'rawvideo',
    '-'
  ];
}

export class ScreenActivityAccumulator {
  // Changed-pixel count per cell, one block of CELL_COUNT per sample.
  private readonly cellCounts: number[] = [];
  private previous: Uint8Array | null = null;
  private pending = Buffer.alloc(0);
  private samples = 0;

  push(chunk: Buffer): void {
    let bytes = this.pending.length > 0 ? Buffer.concat([this.pending, chunk]) : chunk;
    let offset = 0;
    while (bytes.length - offset >= FRAME_BYTES) {
      this.consumeFrame(bytes.subarray(offset, offset + FRAME_BYTES));
      offset += FRAME_BYTES;
    }
    bytes = bytes.subarray(offset);
    this.pending = Buffer.from(bytes);
  }

  private consumeFrame(frame: Uint8Array): void {
    const counts = new Array<number>(CELL_COUNT).fill(0);
    const previous = this.previous;
    if (previous) {
      for (let y = 0; y < SCREEN_SAMPLE_HEIGHT; y += 1) {
        const row = y * SCREEN_SAMPLE_WIDTH;
        const cellRow = Math.floor(y / CELL_SIZE) * GRID_X;
        for (let x = 0; x < SCREEN_SAMPLE_WIDTH; x += 1) {
          if (Math.abs(frame[row + x] - previous[row + x]) > PIXEL_DIFF_THRESHOLD) {
            counts[cellRow + Math.floor(x / CELL_SIZE)] += 1;
          }
        }
      }
    }
    this.previous = Uint8Array.from(frame);
    for (const count of counts) this.cellCounts.push(count);
    this.samples += 1;
  }

  finish(): ScreenActivity {
    const samples = this.samples;
    const counts = this.cellCounts;
    const halfWindow = Math.round(AMBIENT_WINDOW_SEC * SCREEN_SAMPLE_FPS);

    // Prefix sums of "moved" samples per cell, for O(1) rolling rates.
    const prefix: Int32Array[] = [];
    for (let cell = 0; cell < CELL_COUNT; cell += 1) {
      const sums = new Int32Array(samples + 1);
      for (let i = 0; i < samples; i += 1) {
        sums[i + 1] = sums[i] + (counts[i * CELL_COUNT + cell] >= CELL_MOVED_PIXELS ? 1 : 0);
      }
      prefix.push(sums);
    }

    const levels: ScreenActivityLevel[] = [];
    for (let i = 0; i < samples; i += 1) {
      const lo = Math.max(0, i - halfWindow);
      const hi = Math.min(samples, i + halfWindow + 1);
      const ambient: boolean[] = [];
      let ambientCount = 0;
      // The sample being judged is left out of its own rate, so a one-off
      // change never masks itself; short clips have no ambient regions.
      const others = hi - lo - 1;
      for (let cell = 0; cell < CELL_COUNT; cell += 1) {
        const selfMoved = counts[i * CELL_COUNT + cell] >= CELL_MOVED_PIXELS ? 1 : 0;
        const rate =
          others >= MIN_AMBIENT_SAMPLES
            ? (prefix[cell][hi] - prefix[cell][lo] - selfMoved) / others
            : 0;
        const isAmbient = rate >= AMBIENT_RATE;
        ambient.push(isAmbient);
        if (isAmbient) ambientCount += 1;
      }
      const maskAmbient = ambientCount / CELL_COUNT <= MAX_AMBIENT_SHARE;

      let changed = 0;
      let consideredPixels = 0;
      let busiestCell = 0;
      for (let cell = 0; cell < CELL_COUNT; cell += 1) {
        if (maskAmbient && ambient[cell]) continue;
        const count = counts[i * CELL_COUNT + cell];
        changed += count;
        consideredPixels += CELL_PIXELS;
        if (count > busiestCell) busiestCell = count;
      }
      const fraction = consideredPixels > 0 ? changed / consideredPixels : 0;
      if (fraction >= MAJOR_FRAME_FRACTION) {
        levels.push(SCREEN_ACTIVITY_LEVEL_MAJOR);
      } else if (
        fraction >= MEANINGFUL_FRAME_FRACTION ||
        busiestCell >= MEANINGFUL_CELL_FRACTION * CELL_PIXELS
      ) {
        levels.push(SCREEN_ACTIVITY_LEVEL_MEANINGFUL);
      } else {
        levels.push(SCREEN_ACTIVITY_LEVEL_STILL);
      }
    }
    return { fps: SCREEN_SAMPLE_FPS, levels };
  }
}

/**
 * Collapses active samples into take-local spans (the screen file starts at
 * `offsetSec`). A lone still sample inside a change is bridged, since a
 * redraw often lands between two samples.
 */
export function detectScreenEvents(
  activity: { fps: number; levels: readonly number[] },
  offsetSec: number
): ScreenEvent[] {
  const step = 1 / activity.fps;
  const events: ScreenEvent[] = [];
  let current: ScreenEvent | null = null;
  let lastActive = -Infinity;
  activity.levels.forEach((level, index) => {
    if (level === SCREEN_ACTIVITY_LEVEL_STILL) return;
    const start = offsetSec + index * step;
    const end = start + step;
    if (current && index - lastActive <= 2) {
      current.end = end;
      current.major = current.major || level === SCREEN_ACTIVITY_LEVEL_MAJOR;
    } else {
      current = { start, end, major: level === SCREEN_ACTIVITY_LEVEL_MAJOR };
      events.push(current);
    }
    lastActive = index;
  });
  return events.map((event) => ({
    start: Math.round(event.start * 1000) / 1000,
    end: Math.round(event.end * 1000) / 1000,
    major: event.major
  }));
}

export async function analyzeScreenActivity({
  ffmpegPath,
  inputPath,
  runStdout = runFfmpegStdout,
  signal
}: {
  ffmpegPath: string;
  inputPath: string;
  runStdout?: typeof runFfmpegStdout;
  signal?: AbortSignal;
}): Promise<ScreenActivity> {
  const accumulator = new ScreenActivityAccumulator();
  await runStdout({
    ffmpegPath,
    args: buildScreenSampleArgs(inputPath),
    onData: (chunk) => accumulator.push(chunk),
    signal
  });
  return accumulator.finish();
}

export function buildFrameJpegArgs(inputPath: string, timeSec: number, width: number): string[] {
  return [
    '-hide_banner',
    '-nostdin',
    '-loglevel',
    'error',
    '-ss',
    Math.max(0, timeSec).toFixed(3),
    '-i',
    inputPath,
    '-frames:v',
    '1',
    '-vf',
    `scale=${width}:-2`,
    '-q:v',
    '5',
    '-f',
    'image2pipe',
    '-c:v',
    'mjpeg',
    '-'
  ];
}

/** One JPEG snapshot of the screen at file time `timeSec`, kept in memory. */
export async function extractFrameJpeg({
  ffmpegPath,
  inputPath,
  timeSec,
  width = 640,
  runStdout = runFfmpegStdout,
  signal
}: {
  ffmpegPath: string;
  inputPath: string;
  timeSec: number;
  width?: number;
  runStdout?: typeof runFfmpegStdout;
  signal?: AbortSignal;
}): Promise<Buffer> {
  const chunks: Buffer[] = [];
  await runStdout({
    ffmpegPath,
    args: buildFrameJpegArgs(inputPath, timeSec, width),
    onData: (chunk) => chunks.push(chunk),
    signal
  });
  const jpeg = Buffer.concat(chunks);
  if (jpeg.length === 0) throw new Error(`No frame could be read at ${timeSec.toFixed(2)}s`);
  return jpeg;
}
