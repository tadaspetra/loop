import { describe, expect, test } from 'vitest';

import {
  assignImportSlots,
  defaultImportAudioChoice,
  describeImportDurationMismatch,
  describeSkippedImportFiles,
  getImportAudioChoices,
  isVideoFileName,
  pickImportAudioChoice,
  resolveImportAudio
} from '../../src/renderer/features/import/video-import';

describe('renderer/features/import/video-import isVideoFileName', () => {
  test('recognises supported video names', () => {
    for (const name of ['clip.mp4', 'Screen Recording.MOV', 'a.m4v', '/x/b.webm', 'c.mkv']) {
      expect(isVideoFileName(name)).toBe(true);
    }
  });

  test('rejects images and other files', () => {
    for (const name of ['shot.png', 'voice.wav', 'mp4', '', null, undefined]) {
      expect(isVideoFileName(name)).toBe(false);
    }
  });
});

describe('renderer/features/import/video-import assignImportSlots', () => {
  const empty = { screen: null, camera: null };

  test('a single unnamed video fills the screen slot first', () => {
    expect(assignImportSlots(['/f/clip.mp4'], empty)).toEqual({
      screen: '/f/clip.mp4',
      camera: null
    });
  });

  test('two unnamed videos go screen then camera in drop order', () => {
    expect(assignImportSlots(['/f/a.mp4', '/f/b.mov'], empty)).toEqual({
      screen: '/f/a.mp4',
      camera: '/f/b.mov'
    });
  });

  test('file name hints win over drop order', () => {
    expect(assignImportSlots(['/f/webcam.mp4', '/f/Screen Recording 2026.mov'], empty)).toEqual({
      screen: '/f/Screen Recording 2026.mov',
      camera: '/f/webcam.mp4'
    });
    expect(assignImportSlots(['/f/FaceCam_take1.mp4', '/f/a.mp4'], empty)).toEqual({
      screen: '/f/a.mp4',
      camera: '/f/FaceCam_take1.mp4'
    });
  });

  test('does not read camera hints out of unrelated words', () => {
    expect(assignImportSlots(['/f/Camtasia export.mp4', '/f/interface demo.mp4'], empty)).toEqual({
      screen: '/f/Camtasia export.mp4',
      camera: '/f/interface demo.mp4'
    });
    expect(assignImportSlots(['/f/a.mp4', '/f/cam 2.mov'], empty)).toEqual({
      screen: '/f/a.mp4',
      camera: '/f/cam 2.mov'
    });
  });

  test('hint matching uses the file name, not parent folders', () => {
    expect(assignImportSlots(['/Users/me/camera-roll/demo.mp4'], empty)).toEqual({
      screen: '/Users/me/camera-roll/demo.mp4',
      camera: null
    });
  });

  test('a later drop fills the remaining empty slot', () => {
    expect(assignImportSlots(['/f/b.mp4'], { screen: '/f/a.mp4', camera: null })).toEqual({
      screen: '/f/a.mp4',
      camera: '/f/b.mp4'
    });
  });

  test('a hinted drop replaces the hinted slot even when full', () => {
    expect(
      assignImportSlots(['/f/new-camera.mp4'], { screen: '/f/a.mp4', camera: '/f/old.mp4' })
    ).toEqual({ screen: '/f/a.mp4', camera: '/f/new-camera.mp4' });
  });

  test('an unhinted drop onto two full slots replaces the screen', () => {
    expect(assignImportSlots(['/f/c.mp4'], { screen: '/f/a.mp4', camera: '/f/b.mp4' })).toEqual({
      screen: '/f/c.mp4',
      camera: '/f/b.mp4'
    });
  });

  test('ignores non-video paths and never puts one file in both slots', () => {
    expect(assignImportSlots(['/f/a.png', '/f/a.mp4', '/f/a.mp4'], empty)).toEqual({
      screen: '/f/a.mp4',
      camera: null
    });
  });

  test('an explicit target slot overrides hints', () => {
    expect(assignImportSlots(['/f/webcam.mp4'], empty, 'screen')).toEqual({
      screen: '/f/webcam.mp4',
      camera: null
    });
  });

  test('dropping the other slot file onto a slot swaps instead of duplicating', () => {
    expect(
      assignImportSlots(['/f/b.mp4'], { screen: '/f/a.mp4', camera: '/f/b.mp4' }, 'screen')
    ).toEqual({ screen: '/f/b.mp4', camera: '/f/a.mp4' });
  });
});

describe('renderer/features/import/video-import audio routing', () => {
  test('lists only choices backed by an audio track', () => {
    expect(
      getImportAudioChoices({ hasCamera: true, screenHasAudio: true, cameraHasAudio: true })
    ).toEqual(['camera', 'screen', 'both', 'none']);
    expect(
      getImportAudioChoices({ hasCamera: true, screenHasAudio: false, cameraHasAudio: true })
    ).toEqual(['camera', 'none']);
    expect(
      getImportAudioChoices({ hasCamera: false, screenHasAudio: true, cameraHasAudio: false })
    ).toEqual(['screen', 'none']);
    expect(
      getImportAudioChoices({ hasCamera: true, screenHasAudio: false, cameraHasAudio: false })
    ).toEqual(['none']);
  });

  test('defaults to the camera mic, then the screen file, then silence', () => {
    expect(
      defaultImportAudioChoice({ hasCamera: true, screenHasAudio: true, cameraHasAudio: true })
    ).toBe('camera');
    expect(
      defaultImportAudioChoice({ hasCamera: true, screenHasAudio: true, cameraHasAudio: false })
    ).toBe('screen');
    expect(
      defaultImportAudioChoice({ hasCamera: false, screenHasAudio: false, cameraHasAudio: false })
    ).toBe('none');
  });

  test('follows the default as probes arrive until the user picks', () => {
    const pending = { hasCamera: true, screenHasAudio: false, cameraHasAudio: false };
    const probed = { hasCamera: true, screenHasAudio: true, cameraHasAudio: true };
    const early = pickImportAudioChoice(null, false, pending);
    expect(early).toBe('none');
    // Not a user pick, so the early "none" must not stick once audio is known.
    expect(pickImportAudioChoice(early, false, probed)).toBe('camera');
  });

  test('keeps a user pick while it stays possible', () => {
    const probed = { hasCamera: true, screenHasAudio: true, cameraHasAudio: true };
    expect(pickImportAudioChoice('none', true, probed)).toBe('none');
    expect(pickImportAudioChoice('both', true, probed)).toBe('both');
    expect(
      pickImportAudioChoice('both', true, {
        hasCamera: false,
        screenHasAudio: true,
        cameraHasAudio: false
      })
    ).toBe('screen');
  });

  test('maps choices onto the take audio fields', () => {
    const all = { hasCamera: true, screenHasAudio: true, cameraHasAudio: true };
    expect(resolveImportAudio('camera', all)).toEqual({
      audioSource: 'camera',
      hasSystemAudio: false
    });
    expect(resolveImportAudio('screen', all)).toEqual({
      audioSource: 'screen',
      hasSystemAudio: false
    });
    expect(resolveImportAudio('both', all)).toEqual({
      audioSource: 'camera',
      hasSystemAudio: true
    });
    expect(resolveImportAudio('none', all)).toEqual({ audioSource: null, hasSystemAudio: false });
  });

  test('falls back to the default when the chosen track does not exist', () => {
    const screenOnlyAudio = { hasCamera: true, screenHasAudio: true, cameraHasAudio: false };
    expect(resolveImportAudio('camera', screenOnlyAudio)).toEqual({
      audioSource: 'screen',
      hasSystemAudio: false
    });
    expect(resolveImportAudio('both', screenOnlyAudio)).toEqual({
      audioSource: 'screen',
      hasSystemAudio: false
    });
    expect(
      resolveImportAudio('bogus', {
        hasCamera: false,
        screenHasAudio: false,
        cameraHasAudio: false
      })
    ).toEqual({ audioSource: null, hasSystemAudio: false });
  });
});

describe('renderer/features/import/video-import messages', () => {
  test('warns only when screen and camera lengths differ noticeably', () => {
    expect(describeImportDurationMismatch(600, 599)).toBeNull();
    expect(describeImportDurationMismatch(600, null)).toBeNull();
    expect(describeImportDurationMismatch(600, 590)).toMatch(/screen video is 10s longer/);
    expect(describeImportDurationMismatch(30, 45.4)).toMatch(/camera video is 15s longer/);
  });

  test('counts dropped files that are not importable videos', () => {
    expect(describeSkippedImportFiles(['/a.mp4', '/b.mov'])).toBeNull();
    expect(describeSkippedImportFiles(['/a.mp4', '/b.png'])).toMatch(/^Skipped a file that is/);
    expect(describeSkippedImportFiles(['/a.png', '/b.txt'])).toMatch(/^Skipped 2 files that are/);
  });
});
