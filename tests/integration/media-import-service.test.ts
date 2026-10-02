import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';

import {
  importVideoTake,
  probeVideoSource,
  type MediaProbe
} from '../../src/main/services/media-import-service';

function createSandbox() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'video-media-import-'));
  const projectFolder = path.join(root, 'My Project');
  const sourceFolder = path.join(root, 'Footage');
  fs.mkdirSync(projectFolder);
  fs.mkdirSync(sourceFolder);
  fs.writeFileSync(path.join(projectFolder, 'project.json'), '{}');
  return {
    root,
    projectFolder,
    sourceFolder,
    writeSource(name: string, contents: string) {
      const filePath = path.join(sourceFolder, name);
      fs.writeFileSync(filePath, contents);
      return filePath;
    },
    cleanup() {
      fs.rmSync(root, { recursive: true, force: true });
    }
  };
}

function videoProbe(overrides: Partial<MediaProbe> = {}): MediaProbe {
  return {
    durationSec: 60,
    hasVideo: true,
    hasAudio: true,
    width: 1920,
    height: 1080,
    ...overrides
  };
}

describe('main/services/media-import-service importVideoTake', () => {
  let sandbox: ReturnType<typeof createSandbox>;

  beforeEach(() => {
    sandbox = createSandbox();
  });

  afterEach(() => {
    sandbox.cleanup();
  });

  test('copies screen and camera into the project and reports probe facts', async () => {
    const screenSource = sandbox.writeSource('Screen Recording.MOV', 'screen-bytes');
    const cameraSource = sandbox.writeSource('face cam.mp4', 'camera-bytes');
    const probe = vi.fn(async (filePath: string) =>
      filePath.includes('-screen')
        ? videoProbe({ durationSec: 600, hasAudio: false, width: 2560, height: 1440 })
        : videoProbe({ durationSec: 598.5, width: 3840, height: 2160 })
    );

    const result = await importVideoTake(
      {
        projectFolder: sandbox.projectFolder,
        takeId: 'take-123',
        screenSourcePath: screenSource,
        cameraSourcePath: cameraSource
      },
      { probe }
    );

    expect(result.takeId).toBe('take-123');
    expect(path.dirname(result.screen.path)).toBe(sandbox.projectFolder);
    expect(path.basename(result.screen.path)).toBe('import-take-123-screen.mov');
    expect(path.basename(result.camera!.path)).toBe('import-take-123-camera.mp4');
    expect(fs.readFileSync(result.screen.path, 'utf8')).toBe('screen-bytes');
    expect(fs.readFileSync(result.camera!.path, 'utf8')).toBe('camera-bytes');
    expect(result.screen).toMatchObject({
      durationSec: 600,
      hasAudio: false,
      width: 2560,
      height: 1440
    });
    expect(result.camera).toMatchObject({ durationSec: 598.5, hasAudio: true });
    expect(result.durationSec).toBe(598.5);
    // Probes run against the project copies, never the user's originals.
    expect(probe.mock.calls.map(([p]) => path.dirname(p))).toEqual([
      sandbox.projectFolder,
      sandbox.projectFolder
    ]);
  });

  test('never modifies or removes the source files', async () => {
    const screenSource = sandbox.writeSource('screen.mp4', 'original');
    const before = fs.statSync(screenSource);

    await importVideoTake(
      {
        projectFolder: sandbox.projectFolder,
        takeId: 'take-1',
        screenSourcePath: screenSource
      },
      { probe: async () => videoProbe() }
    );

    expect(fs.readFileSync(screenSource, 'utf8')).toBe('original');
    expect(fs.statSync(screenSource).mtimeMs).toBe(before.mtimeMs);
  });

  test('imports a screen-only take', async () => {
    const screenSource = sandbox.writeSource('screen.webm', 'x');
    const result = await importVideoTake(
      {
        projectFolder: sandbox.projectFolder,
        takeId: 'take-2',
        screenSourcePath: screenSource,
        cameraSourcePath: null
      },
      { probe: async () => videoProbe({ durationSec: 12 }) }
    );
    expect(result.camera).toBeNull();
    expect(result.durationSec).toBe(12);
  });

  test('does not overwrite an existing file with the same name', async () => {
    const existing = path.join(sandbox.projectFolder, 'import-take-3-screen.mp4');
    fs.writeFileSync(existing, 'keep-me');
    const screenSource = sandbox.writeSource('screen.mp4', 'new');

    const result = await importVideoTake(
      {
        projectFolder: sandbox.projectFolder,
        takeId: 'take-3',
        screenSourcePath: screenSource
      },
      { probe: async () => videoProbe() }
    );

    expect(result.screen.path).not.toBe(existing);
    expect(fs.readFileSync(existing, 'utf8')).toBe('keep-me');
    expect(fs.readFileSync(result.screen.path, 'utf8')).toBe('new');
  });

  test('rejects a file with no video stream and leaves no copies behind', async () => {
    const screenSource = sandbox.writeSource('screen.mp4', 'x');
    const cameraSource = sandbox.writeSource('camera.mp4', 'y');

    await expect(
      importVideoTake(
        {
          projectFolder: sandbox.projectFolder,
          takeId: 'take-4',
          screenSourcePath: screenSource,
          cameraSourcePath: cameraSource
        },
        {
          probe: async (filePath) =>
            filePath.includes('-camera') ? videoProbe({ hasVideo: false }) : videoProbe()
        }
      )
    ).rejects.toThrow(/camera\.mp4.*no video stream/i);

    expect(fs.readdirSync(sandbox.projectFolder).sort()).toEqual(['project.json']);
  });

  test('cleans up the partial copy when copying fails', async () => {
    const screenSource = sandbox.writeSource('screen.mp4', 'x');
    const cameraSource = sandbox.writeSource('camera.mp4', 'y');
    let calls = 0;

    await expect(
      importVideoTake(
        {
          projectFolder: sandbox.projectFolder,
          takeId: 'take-5',
          screenSourcePath: screenSource,
          cameraSourcePath: cameraSource
        },
        {
          probe: async () => videoProbe(),
          copyFile: async (src, dest) => {
            calls += 1;
            if (calls === 2) {
              fs.writeFileSync(dest, 'partial');
              throw new Error('ENOSPC: no space left on device');
            }
            fs.copyFileSync(src, dest);
          }
        }
      )
    ).rejects.toThrow(/ENOSPC/);

    expect(fs.readdirSync(sandbox.projectFolder).sort()).toEqual(['project.json']);
  });

  test.each([
    [
      'unsupported extension',
      () => ({ screenSourcePath: sandbox.writeSource('notes.txt', 'x') }),
      /not a supported video/i
    ],
    [
      'missing source',
      () => ({ screenSourcePath: path.join(sandbox.sourceFolder, 'gone.mp4') }),
      /could not be found/i
    ],
    ['relative source path', () => ({ screenSourcePath: 'relative/screen.mp4' }), /absolute path/i],
    [
      'directory named like a video',
      () => {
        const dir = path.join(sandbox.sourceFolder, 'folder.mp4');
        fs.mkdirSync(dir);
        return { screenSourcePath: dir };
      },
      /not a file/i
    ],
    [
      'same file for screen and camera',
      () => {
        const file = sandbox.writeSource('both.mp4', 'x');
        return { screenSourcePath: file, cameraSourcePath: file };
      },
      /different files/i
    ],
    [
      'unsafe take id',
      () => ({ screenSourcePath: sandbox.writeSource('s.mp4', 'x'), takeId: '../escape' }),
      /invalid take id/i
    ],
    [
      'folder that is not a project',
      () => ({
        screenSourcePath: sandbox.writeSource('s.mp4', 'x'),
        projectFolder: sandbox.sourceFolder
      }),
      /not a project folder/i
    ]
  ])('rejects %s', async (_label, buildOpts, message) => {
    const probe = vi.fn(async () => videoProbe());
    await expect(
      importVideoTake(
        {
          projectFolder: sandbox.projectFolder,
          takeId: 'take-9',
          ...buildOpts()
        } as Parameters<typeof importVideoTake>[0],
        { probe }
      )
    ).rejects.toThrow(message);
    expect(probe).not.toHaveBeenCalled();
    expect(fs.readdirSync(sandbox.projectFolder).sort()).toEqual(['project.json']);
  });
});

describe('main/services/media-import-service probeVideoSource', () => {
  test('probes the original in place without copying it', async () => {
    const sandbox = createSandbox();
    try {
      const source = sandbox.writeSource('cam.mov', 'x');
      const probe = vi.fn(async () => videoProbe({ hasAudio: false }));
      await expect(probeVideoSource(source, { probe })).resolves.toMatchObject({
        hasAudio: false
      });
      expect(probe).toHaveBeenCalledWith(source);
      expect(fs.readdirSync(sandbox.projectFolder)).toEqual(['project.json']);
    } finally {
      sandbox.cleanup();
    }
  });

  test('rejects non-video and missing paths without probing', async () => {
    const sandbox = createSandbox();
    try {
      const probe = vi.fn(async () => videoProbe());
      await expect(probeVideoSource(sandbox.writeSource('a.png', 'x'), { probe })).rejects.toThrow(
        /not a supported video/
      );
      await expect(probeVideoSource(42, { probe })).rejects.toThrow(/No selected video/);
      expect(probe).not.toHaveBeenCalled();
    } finally {
      sandbox.cleanup();
    }
  });
});

describe('main/services/media-import-service with real ffmpeg', () => {
  test('probes a generated mp4 for duration, dimensions and audio', async () => {
    const { default: ffmpegPath } = await import('ffmpeg-static');
    if (!ffmpegPath || !fs.existsSync(ffmpegPath)) return;
    const { execFileSync } = await import('node:child_process');
    const sandbox = createSandbox();
    try {
      const screenSource = path.join(sandbox.sourceFolder, 'screen.mp4');
      execFileSync(ffmpegPath, [
        '-hide_banner',
        '-loglevel',
        'error',
        '-f',
        'lavfi',
        '-i',
        'testsrc=size=320x180:rate=30:duration=1.5',
        '-f',
        'lavfi',
        '-i',
        'sine=frequency=440:duration=1.5',
        '-shortest',
        '-pix_fmt',
        'yuv420p',
        screenSource
      ]);

      const result = await importVideoTake({
        projectFolder: sandbox.projectFolder,
        takeId: 'take-real',
        screenSourcePath: screenSource
      });

      expect(result.screen.width).toBe(320);
      expect(result.screen.height).toBe(180);
      expect(result.screen.hasAudio).toBe(true);
      expect(result.durationSec).toBeGreaterThan(1.3);
      expect(result.durationSec).toBeLessThan(1.7);
    } finally {
      sandbox.cleanup();
    }
  });
});
