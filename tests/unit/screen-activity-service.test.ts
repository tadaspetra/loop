import { describe, expect, test, vi } from 'vitest';

import {
  SCREEN_ACTIVITY_LEVEL_MAJOR,
  SCREEN_ACTIVITY_LEVEL_MEANINGFUL,
  SCREEN_ACTIVITY_LEVEL_STILL,
  SCREEN_SAMPLE_FPS,
  SCREEN_SAMPLE_HEIGHT,
  SCREEN_SAMPLE_WIDTH,
  ScreenActivityAccumulator,
  analyzeScreenActivity,
  buildFrameJpegArgs,
  buildScreenSampleArgs,
  detectScreenEvents,
  extractFrameJpeg
} from '../../src/main/services/screen-activity-service';

const W = SCREEN_SAMPLE_WIDTH;
const H = SCREEN_SAMPLE_HEIGHT;
const CELL = 10;

function blankFrame(): Uint8Array {
  return new Uint8Array(W * H).fill(40);
}

// Paint a rectangle of cells (grid coordinates) with a brightness.
function paintCells(
  frame: Uint8Array,
  gx0: number,
  gy0: number,
  gx1: number,
  gy1: number,
  v: number
) {
  for (let y = gy0 * CELL; y < (gy1 + 1) * CELL; y += 1) {
    for (let x = gx0 * CELL; x < (gx1 + 1) * CELL; x += 1) frame[y * W + x] = v;
  }
}

// A camera-tile-like corner cell that flickers on every frame.
function withFlicker(frame: Uint8Array, index: number): Uint8Array {
  const copy = frame.slice();
  paintCells(copy, 15, 8, 15, 8, index % 2 === 0 ? 40 : 200);
  return copy;
}

function runFrames(frames: Uint8Array[]) {
  const acc = new ScreenActivityAccumulator();
  for (const frame of frames) acc.push(Buffer.from(frame));
  return acc.finish();
}

describe('main/services/screen-activity-service', () => {
  test('samples the screen at low resolution grayscale on stdout', () => {
    expect(buildScreenSampleArgs('/p/screen-proxy.mp4')).toEqual([
      '-hide_banner',
      '-nostdin',
      '-loglevel',
      'error',
      '-i',
      '/p/screen-proxy.mp4',
      '-an',
      '-vf',
      `fps=${SCREEN_SAMPLE_FPS},scale=${W}:${H}:flags=area,format=gray`,
      '-f',
      'rawvideo',
      '-'
    ]);
  });

  test('a still screen is still everywhere', () => {
    const frames = Array.from({ length: 12 }, () => blankFrame());
    const activity = runFrames(frames);
    expect(activity.fps).toBe(SCREEN_SAMPLE_FPS);
    expect(activity.levels).toHaveLength(12);
    expect(activity.levels.every((level) => level === SCREEN_ACTIVITY_LEVEL_STILL)).toBe(true);
  });

  test('always-busy regions are masked so they never count as activity', () => {
    const frames = Array.from({ length: 200 }, (_, i) => withFlicker(blankFrame(), i));
    const activity = runFrames(frames);
    expect(activity.levels.every((level) => level === SCREEN_ACTIVITY_LEVEL_STILL)).toBe(true);
  });

  test('a real change elsewhere stands out despite the busy region', () => {
    const frames = Array.from({ length: 200 }, (_, i) => {
      const frame = blankFrame();
      // Output appears in a 2x2 cell block at sample 100 and stays.
      if (i >= 100) paintCells(frame, 3, 3, 4, 4, 220);
      return withFlicker(frame, i);
    });
    const activity = runFrames(frames);
    expect(activity.levels[100]).toBe(SCREEN_ACTIVITY_LEVEL_MEANINGFUL);
    expect(activity.levels[99]).toBe(SCREEN_ACTIVITY_LEVEL_STILL);
    expect(activity.levels[101]).toBe(SCREEN_ACTIVITY_LEVEL_STILL);
  });

  test('a page change is a major change', () => {
    const frames = Array.from({ length: 20 }, (_, i) => {
      const frame = blankFrame();
      if (i >= 10) paintCells(frame, 0, 0, 15, 4, 230);
      return frame;
    });
    const activity = runFrames(frames);
    expect(activity.levels[10]).toBe(SCREEN_ACTIVITY_LEVEL_MAJOR);
  });

  test('tiny changes such as a moving cursor stay still', () => {
    const frames = Array.from({ length: 20 }, (_, i) => {
      const frame = blankFrame();
      frame[(40 + (i % 3)) * W + 80] = 255;
      return frame;
    });
    const activity = runFrames(frames);
    expect(activity.levels.every((level) => level === SCREEN_ACTIVITY_LEVEL_STILL)).toBe(true);
  });

  test('frames split across stdout chunks are reassembled', () => {
    const a = blankFrame();
    const b = blankFrame();
    paintCells(b, 0, 0, 15, 4, 230);
    const bytes = Buffer.concat([Buffer.from(a), Buffer.from(b)]);
    const acc = new ScreenActivityAccumulator();
    acc.push(bytes.subarray(0, 7));
    acc.push(bytes.subarray(7, W * H + 13));
    acc.push(bytes.subarray(W * H + 13));
    const activity = acc.finish();
    expect(activity.levels).toEqual([SCREEN_ACTIVITY_LEVEL_STILL, SCREEN_ACTIVITY_LEVEL_MAJOR]);
  });

  test('when most of the screen is always busy (a playing video) nothing is masked', () => {
    const frames = Array.from({ length: 120 }, (_, i) => {
      const frame = blankFrame();
      paintCells(frame, 0, 0, 15, 8, i % 2 === 0 ? 40 : 200);
      return frame;
    });
    const activity = runFrames(frames);
    expect(activity.levels.slice(1).every((level) => level === SCREEN_ACTIVITY_LEVEL_MAJOR)).toBe(
      true
    );
  });

  describe('detectScreenEvents', () => {
    test('merges consecutive active samples into take-local spans', () => {
      const levels = [0, 1, 1, 0, 0, 2, 0, 0, 0, 1];
      const events = detectScreenEvents({ fps: 4, levels }, 10);
      expect(events).toEqual([
        { start: 10.25, end: 10.75, major: false },
        { start: 11.25, end: 11.5, major: true },
        { start: 12.25, end: 12.5, major: false }
      ]);
    });

    test('bridges a single still sample inside an ongoing change', () => {
      const events = detectScreenEvents({ fps: 4, levels: [1, 0, 1] }, 0);
      expect(events).toEqual([{ start: 0, end: 0.75, major: false }]);
    });
  });

  test('analyzeScreenActivity streams ffmpeg frames into the accumulator', async () => {
    const runStdout = vi.fn(async ({ onData }: { onData: (c: Buffer) => void }) => {
      onData(Buffer.from(blankFrame()));
      onData(Buffer.from(blankFrame()));
      return { stderr: '' };
    });
    const activity = await analyzeScreenActivity({
      ffmpegPath: '/ffmpeg',
      inputPath: '/p/screen.mp4',
      runStdout: runStdout as never
    });
    expect(runStdout).toHaveBeenCalledWith(
      expect.objectContaining({ args: buildScreenSampleArgs('/p/screen.mp4') })
    );
    expect(activity.levels).toEqual([SCREEN_ACTIVITY_LEVEL_STILL, SCREEN_ACTIVITY_LEVEL_STILL]);
  });

  test('frame snapshots seek the input and write one JPEG to stdout', () => {
    expect(buildFrameJpegArgs('/p/screen.mp4', 12.3456, 640)).toEqual([
      '-hide_banner',
      '-nostdin',
      '-loglevel',
      'error',
      '-ss',
      '12.346',
      '-i',
      '/p/screen.mp4',
      '-frames:v',
      '1',
      '-vf',
      'scale=640:-2',
      '-q:v',
      '5',
      '-f',
      'image2pipe',
      '-c:v',
      'mjpeg',
      '-'
    ]);
  });

  test('extractFrameJpeg returns the JPEG bytes streamed on stdout', async () => {
    const runStdout = vi.fn(async ({ onData }: { onData: (c: Buffer) => void }) => {
      onData(Buffer.from([0xff, 0xd8]));
      onData(Buffer.from([0xff, 0xd9]));
      return { stderr: '' };
    });
    const jpeg = await extractFrameJpeg({
      ffmpegPath: '/ffmpeg',
      inputPath: '/p/screen.mp4',
      timeSec: 3,
      runStdout: runStdout as never
    });
    expect(jpeg).toEqual(Buffer.from([0xff, 0xd8, 0xff, 0xd9]));
    expect(runStdout).toHaveBeenCalledWith(
      expect.objectContaining({ args: buildFrameJpegArgs('/p/screen.mp4', 3, 640) })
    );
  });

  test('extractFrameJpeg fails when ffmpeg produced no frame (past the end)', async () => {
    const runStdout = vi.fn(async () => ({ stderr: '' }));
    await expect(
      extractFrameJpeg({
        ffmpegPath: '/ffmpeg',
        inputPath: '/p/screen.mp4',
        timeSec: 999,
        runStdout: runStdout as never
      })
    ).rejects.toThrow(/No frame/);
  });
});
