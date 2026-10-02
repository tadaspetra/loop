import { describe, expect, test } from 'vitest';

import {
  isImportableVideoPath,
  parseMediaProbeOutput,
  resolveImportedTakeDuration
} from '../../src/main/services/media-import-service';

const MP4_WITH_AUDIO = `Input #0, mov,mp4,m4a,3gp,3g2,mj2, from '/Users/me/screen.mp4':
  Metadata:
    major_brand     : isom
  Duration: 00:12:03.45, start: 0.000000, bitrate: 8123 kb/s
  Stream #0:0[0x1](und): Video: h264 (High) (avc1 / 0x31637661), yuv420p(progressive), 2560x1440 [SAR 1:1 DAR 16:9], 7980 kb/s, 60 fps, 60 tbr, 15360 tbn (default)
  Stream #0:1[0x2](und): Audio: aac (LC) (mp4a / 0x6134706d), 48000 Hz, stereo, fltp, 128 kb/s (default)
At least one output file must be specified`;

const MOV_VIDEO_ONLY = `Input #0, mov,mp4,m4a,3gp,3g2,mj2, from 'camera.mov':
  Duration: 01:02:03.50, start: 0.000000, bitrate: 50000 kb/s
  Stream #0:0[0x1](und): Video: hevc (Main 10) (hvc1 / 0x31637668), yuv420p10le(tv, bt709), 3840x2160, 49000 kb/s, 29.97 fps, 29.97 tbr, 600 tbn (default)
At least one output file must be specified`;

const WEBM_NO_DURATION = `Input #0, matroska,webm, from 'recording.webm':
  Duration: N/A, start: 0.000000, bitrate: N/A
  Stream #0:0(eng): Video: vp9, yuv420p(tv), 1920x1080, SAR 1:1 DAR 16:9, 30 fps, 30 tbr, 1k tbn (default)
  Stream #0:1(eng): Audio: opus, 48000 Hz, mono, fltp (default)`;

const AUDIO_ONLY = `Input #0, mp3, from 'voice.mp3':
  Duration: 00:00:10.00, start: 0.025057, bitrate: 128 kb/s
  Stream #0:0: Audio: mp3, 44100 Hz, stereo, fltp, 128 kb/s`;

describe('media-import-service: parseMediaProbeOutput', () => {
  test('reads duration, dimensions and audio presence from an mp4 probe', () => {
    expect(parseMediaProbeOutput(MP4_WITH_AUDIO)).toEqual({
      durationSec: 12 * 60 + 3.45,
      hasVideo: true,
      hasAudio: true,
      width: 2560,
      height: 1440
    });
  });

  test('handles hour-long video-only files', () => {
    expect(parseMediaProbeOutput(MOV_VIDEO_ONLY)).toEqual({
      durationSec: 3600 + 2 * 60 + 3.5,
      hasVideo: true,
      hasAudio: false,
      width: 3840,
      height: 2160
    });
  });

  test('reports unknown duration as null instead of guessing', () => {
    const probe = parseMediaProbeOutput(WEBM_NO_DURATION);
    expect(probe.durationSec).toBeNull();
    expect(probe.hasVideo).toBe(true);
    expect(probe.hasAudio).toBe(true);
  });

  test('flags files without a video stream', () => {
    const probe = parseMediaProbeOutput(AUDIO_ONLY);
    expect(probe.hasVideo).toBe(false);
    expect(probe.hasAudio).toBe(true);
    expect(probe.width).toBeNull();
  });

  test('does not treat an attached cover image as video when nothing else is', () => {
    const probe = parseMediaProbeOutput(
      `Input #0, mov, from 'x.m4a':\n  Duration: 00:00:05.00, start: 0\n  Stream #0:0: Audio: aac, 44100 Hz, stereo\n  Stream #0:1: Video: mjpeg (Baseline), yuvj420p, 600x600, 90k tbn (attached pic)`
    );
    expect(probe.hasVideo).toBe(false);
  });

  test('returns an empty probe for garbage input', () => {
    for (const input of [undefined, null, '', 42, 'not ffmpeg output']) {
      expect(parseMediaProbeOutput(input)).toEqual({
        durationSec: null,
        hasVideo: false,
        hasAudio: false,
        width: null,
        height: null
      });
    }
  });
});

describe('media-import-service: isImportableVideoPath', () => {
  test('accepts common video containers case-insensitively', () => {
    for (const name of ['a.mp4', 'b.MOV', '/x/y/c.m4v', 'd.webm', 'e.MKV']) {
      expect(isImportableVideoPath(name)).toBe(true);
    }
  });

  test('rejects images, audio, extensionless and non-string inputs', () => {
    for (const name of ['a.png', 'b.mp3', 'c', '.mp4.txt', '', null, 7]) {
      expect(isImportableVideoPath(name)).toBe(false);
    }
  });
});

describe('media-import-service: resolveImportedTakeDuration', () => {
  test('uses the screen duration when there is no camera', () => {
    expect(resolveImportedTakeDuration(42.5, null)).toBe(42.5);
  });

  test('uses the shorter file so audio and video never run past either source', () => {
    expect(resolveImportedTakeDuration(600, 598.2)).toBe(598.2);
    expect(resolveImportedTakeDuration(10, 12)).toBe(10);
  });

  test('falls back to whichever duration is known', () => {
    expect(resolveImportedTakeDuration(null, 30)).toBe(30);
    expect(resolveImportedTakeDuration(30, null)).toBe(30);
    expect(resolveImportedTakeDuration(null, null)).toBeNull();
  });
});
