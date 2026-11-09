import { describe, expect, test } from 'vitest';

import {
  buildSectionLayerTranscripts,
  findTakeById,
  replaceTakeSections,
  resolveTakeTranscriptLayers,
  resolveTargetTakeId,
  resolveTranscriptionSources,
  toTakeLocalWords,
  transcriptLayerLabel
} from '../../src/renderer/features/timeline/transcribe-cut';

function makeTake(overrides: Record<string, unknown> = {}) {
  return {
    id: 'take-1',
    duration: 60,
    screenPath: '/p/recording-take-1-screen.webm',
    cameraPath: null,
    audioPath: null,
    audioSource: null,
    audioStartOffsetMs: 0,
    cameraStartOffsetMs: 0,
    ...overrides
  };
}

function makeSection(id: string, takeId: string | null, sourceStart: number, sourceEnd: number) {
  return {
    id,
    index: 0,
    label: '',
    start: sourceStart,
    end: sourceEnd,
    duration: sourceEnd - sourceStart,
    sourceStart,
    sourceEnd,
    takeId,
    transcript: '',
    imagePath: null
  };
}

describe('renderer/features/timeline/transcribe-cut', () => {
  describe('resolveTranscriptionSources', () => {
    test('external mic is the voice layer, from the audio-only file and its offset', () => {
      const take = makeTake({
        audioSource: 'external',
        audioPath: '/p/recording-take-1-audio.webm',
        audioStartOffsetMs: 250
      });
      expect(resolveTranscriptionSources(take)).toEqual([
        {
          role: 'voice',
          layer: 'mic',
          sourcePath: '/p/recording-take-1-audio.webm',
          offsetSec: 0.25
        }
      ]);
    });

    test('camera mic is the voice layer, from the camera file and its offset', () => {
      const take = makeTake({
        audioSource: 'camera',
        cameraPath: '/p/recording-take-1-camera.webm',
        cameraStartOffsetMs: 120
      });
      expect(resolveTranscriptionSources(take)).toEqual([
        {
          role: 'voice',
          layer: 'camera',
          sourcePath: '/p/recording-take-1-camera.webm',
          offsetSec: 0.12
        }
      ]);
    });

    test('screen-only import transcribes the screen file as the voice layer', () => {
      const take = makeTake({
        audioSource: 'screen',
        screenPath: '/p/import-take-1-screen.mp4',
        screenStartOffsetMs: 80
      });
      expect(resolveTranscriptionSources(take)).toEqual([
        {
          role: 'voice',
          layer: 'screen',
          sourcePath: '/p/import-take-1-screen.mp4',
          offsetSec: 0.08
        }
      ]);
    });

    test('system audio adds the screen file as a second layer', () => {
      const take = makeTake({
        audioSource: 'camera',
        cameraPath: '/p/camera.webm',
        hasSystemAudio: true,
        screenStartOffsetMs: 40
      });
      expect(resolveTranscriptionSources(take)).toEqual([
        { role: 'voice', layer: 'camera', sourcePath: '/p/camera.webm', offsetSec: 0 },
        {
          role: 'system',
          layer: 'screen',
          sourcePath: '/p/recording-take-1-screen.webm',
          offsetSec: 0.04
        }
      ]);
    });

    test('system audio alone is transcribed when the take has no mic', () => {
      const take = makeTake({ audioSource: null, hasSystemAudio: true });
      expect(resolveTranscriptionSources(take)).toEqual([
        {
          role: 'system',
          layer: 'screen',
          sourcePath: '/p/recording-take-1-screen.webm',
          offsetSec: 0
        }
      ]);
    });

    test('the screen file is not transcribed twice when it already carries the voice', () => {
      const take = makeTake({ audioSource: 'screen', hasSystemAudio: true });
      expect(resolveTranscriptionSources(take)).toEqual([
        {
          role: 'voice',
          layer: 'screen',
          sourcePath: '/p/recording-take-1-screen.webm',
          offsetSec: 0
        }
      ]);
    });

    test('returns no sources when there is no audio', () => {
      expect(resolveTranscriptionSources(makeTake())).toEqual([]);
    });

    test('skips layers whose file path is missing', () => {
      expect(resolveTranscriptionSources(makeTake({ audioSource: 'external' }))).toEqual([]);
      expect(resolveTranscriptionSources(makeTake({ audioSource: 'camera' }))).toEqual([]);
      expect(
        resolveTranscriptionSources(makeTake({ audioSource: 'screen', screenPath: null }))
      ).toEqual([]);
      expect(
        resolveTranscriptionSources(makeTake({ hasSystemAudio: true, screenPath: null }))
      ).toEqual([]);
    });

    test('missing offsets default to zero', () => {
      const take = makeTake({
        audioSource: 'external',
        audioPath: '/p/a.webm',
        audioStartOffsetMs: undefined
      });
      expect(resolveTranscriptionSources(take)[0].offsetSec).toBe(0);
    });

    test('returns no sources for malformed takes', () => {
      expect(resolveTranscriptionSources(null)).toEqual([]);
      expect(resolveTranscriptionSources(undefined)).toEqual([]);
      expect(resolveTranscriptionSources({} as never)).toEqual([]);
    });
  });

  describe('toTakeLocalWords', () => {
    test('keeps spoken words, shifts them to take-local time, and normalizes text', () => {
      const words = [
        { text: 'Hello', start: 0.5, end: 0.9, type: 'word' },
        { text: ' ', start: 0.9, end: 1, type: 'spacing' },
        { text: '(laughs)', start: 1, end: 1.5, type: 'audio_event' },
        { text: '  world ', start: 1.6, end: 2, type: 'word' },
        { text: 'late', type: 'word' }
      ];
      expect(toTakeLocalWords(words, 0.25)).toEqual([
        { start: 0.75, end: 1.15, text: 'Hello' },
        { start: 1.85, end: 2.25, text: 'world' }
      ]);
    });

    test('tolerates missing input', () => {
      expect(toTakeLocalWords(undefined as never, 0)).toEqual([]);
    });
  });

  describe('transcriptLayerLabel', () => {
    test('names each layer the way the timeline does', () => {
      expect(transcriptLayerLabel('screen')).toBe('Screen');
      expect(transcriptLayerLabel('camera')).toBe('Camera');
      expect(transcriptLayerLabel('mic')).toBe('Mic');
    });
  });

  describe('resolveTakeTranscriptLayers', () => {
    test('pairs the voice words with the voice layer and system words with the screen', () => {
      const take = makeTake({
        audioSource: 'camera',
        cameraPath: '/p/camera.webm',
        hasSystemAudio: true,
        transcriptSegments: [{ start: 1, end: 1.4, text: 'hi' }],
        systemAudioTranscriptSegments: [{ start: 2, end: 2.4, text: 'demo' }]
      });
      expect(resolveTakeTranscriptLayers(take)).toEqual([
        { role: 'voice', layer: 'camera', words: [{ start: 1, end: 1.4, text: 'hi' }] },
        { role: 'system', layer: 'screen', words: [{ start: 2, end: 2.4, text: 'demo' }] }
      ]);
    });

    test('screen-only imports label the voice words as the screen layer', () => {
      const take = makeTake({
        audioSource: 'screen',
        transcriptSegments: [{ start: 1, end: 1.4, text: 'hi' }]
      });
      expect(resolveTakeTranscriptLayers(take)).toEqual([
        { role: 'voice', layer: 'screen', words: [{ start: 1, end: 1.4, text: 'hi' }] }
      ]);
    });

    test('omits layers without words, and returns nothing for an untranscribed take', () => {
      const take = makeTake({
        audioSource: 'external',
        audioPath: '/p/a.webm',
        transcriptSegments: [],
        systemAudioTranscriptSegments: [{ start: 2, end: 2.4, text: 'demo' }]
      });
      expect(resolveTakeTranscriptLayers(take)).toEqual([
        { role: 'system', layer: 'screen', words: [{ start: 2, end: 2.4, text: 'demo' }] }
      ]);
      expect(resolveTakeTranscriptLayers(makeTake())).toEqual([]);
      expect(resolveTakeTranscriptLayers(null)).toEqual([]);
    });
  });

  describe('buildSectionLayerTranscripts', () => {
    const layers = [
      {
        role: 'voice' as const,
        layer: 'camera' as const,
        words: [
          { start: 0.2, end: 0.5, text: 'one' },
          { start: 0.6, end: 0.9, text: 'two' },
          { start: 4.8, end: 5.4, text: 'straddle' },
          { start: 6, end: 6.4, text: 'three' }
        ]
      },
      {
        role: 'system' as const,
        layer: 'screen' as const,
        words: [{ start: 0.7, end: 1.2, text: 'music' }]
      }
    ];

    test('returns one labelled line per layer with words in the section', () => {
      expect(buildSectionLayerTranscripts({ sourceStart: 0, sourceEnd: 5, layers })).toEqual([
        { role: 'voice', layer: 'camera', label: 'Camera', text: 'one two' },
        { role: 'system', layer: 'screen', label: 'Screen', text: 'music' }
      ]);
    });

    test('a word belongs to the section holding its midpoint, so it is never shown twice', () => {
      expect(buildSectionLayerTranscripts({ sourceStart: 5, sourceEnd: 10, layers })).toEqual([
        { role: 'voice', layer: 'camera', label: 'Camera', text: 'straddle three' }
      ]);
    });

    test('returns nothing for a section with no words or invalid bounds', () => {
      expect(buildSectionLayerTranscripts({ sourceStart: 2, sourceEnd: 4, layers })).toEqual([]);
      expect(
        buildSectionLayerTranscripts({ sourceStart: Number.NaN, sourceEnd: 4, layers })
      ).toEqual([]);
    });
  });

  describe('resolveTargetTakeId', () => {
    const sections = [
      makeSection('s1', 'take-1', 0, 10),
      makeSection('s2', 'take-2', 0, 10),
      makeSection('s3', 'take-2', 12, 20)
    ];
    const takes = [makeTake({ id: 'take-1' }), makeTake({ id: 'take-2' })];

    test('prefers the take of the selected section', () => {
      expect(resolveTargetTakeId({ sections, selectedSectionId: 's1', takes })).toBe('take-1');
      expect(resolveTargetTakeId({ sections, selectedSectionId: 's3', takes })).toBe('take-2');
    });

    test('falls back to the latest take that has timeline sections', () => {
      expect(resolveTargetTakeId({ sections, selectedSectionId: null, takes })).toBe('take-2');
      expect(resolveTargetTakeId({ sections, selectedSectionId: 'missing', takes })).toBe('take-2');
    });

    test('ignores takes that have no sections left on the timeline', () => {
      const onlyTakeOne = [makeSection('s1', 'take-1', 0, 10)];
      expect(resolveTargetTakeId({ sections: onlyTakeOne, selectedSectionId: null, takes })).toBe(
        'take-1'
      );
    });

    test('returns null when nothing matches', () => {
      expect(resolveTargetTakeId({ sections: [], selectedSectionId: null, takes })).toBeNull();
      expect(resolveTargetTakeId({ sections, selectedSectionId: null, takes: [] })).toBeNull();
    });
  });

  describe('findTakeById', () => {
    test('returns the take object currently in the list, not an earlier copy', () => {
      // A project save swaps in fresh take objects; a reference captured
      // before a long await must be re-resolved or its writes are lost.
      const stale = { id: 'take-1', transcriptSegments: [] as unknown[] };
      const live = { id: 'take-1', transcriptSegments: [] as unknown[] };
      const found = findTakeById([{ id: 'take-0' }, live], stale.id);
      expect(found).toBe(live);
      expect(found).not.toBe(stale);
    });

    test('returns null when the take is gone or inputs are missing', () => {
      expect(findTakeById([{ id: 'take-1' }], 'take-2')).toBeNull();
      expect(findTakeById([{ id: 'take-1' }], '')).toBeNull();
      expect(findTakeById(null, 'take-1')).toBeNull();
      expect(findTakeById(undefined, 'take-1')).toBeNull();
      expect(findTakeById([null as unknown as { id: string }], 'take-1')).toBeNull();
    });
  });

  describe('replaceTakeSections', () => {
    test('replaces a contiguous run in place, preserving neighbours', () => {
      const sections = [
        makeSection('a', 'take-1', 0, 10),
        makeSection('b', 'take-2', 0, 30),
        makeSection('c', 'take-3', 0, 5)
      ];
      const replacements = [makeSection('n1', 'take-2', 2, 8), makeSection('n2', 'take-2', 12, 20)];

      const result = replaceTakeSections(sections, 'take-2', replacements);

      expect(result.replacedCount).toBe(1);
      expect(result.sections.map((s) => s.id)).toEqual(['a', 'n1', 'n2', 'c']);
    });

    test('consolidates non-contiguous take sections at the first position', () => {
      const sections = [
        makeSection('b1', 'take-2', 0, 10),
        makeSection('a', 'take-1', 0, 10),
        makeSection('b2', 'take-2', 12, 20)
      ];
      const replacements = [makeSection('n1', 'take-2', 0, 20)];

      const result = replaceTakeSections(sections, 'take-2', replacements);

      expect(result.replacedCount).toBe(2);
      expect(result.sections.map((s) => s.id)).toEqual(['n1', 'a']);
    });

    test('returns the input unchanged when the take has no sections', () => {
      const sections = [makeSection('a', 'take-1', 0, 10)];
      const result = replaceTakeSections(sections, 'take-9', [makeSection('n1', 'take-9', 0, 5)]);

      expect(result.replacedCount).toBe(0);
      expect(result.sections).toEqual(sections);
    });

    test('does not mutate the input array', () => {
      const sections = [makeSection('a', 'take-1', 0, 10), makeSection('b', 'take-2', 0, 30)];
      const snapshot = JSON.parse(JSON.stringify(sections));

      replaceTakeSections(sections, 'take-2', [makeSection('n1', 'take-2', 0, 5)]);

      expect(sections).toEqual(snapshot);
    });

    test('handles malformed input defensively', () => {
      expect(replaceTakeSections(null as never, 'take-1', []).sections).toEqual([]);
      expect(replaceTakeSections([], 'take-1', []).replacedCount).toBe(0);
    });
  });
});
