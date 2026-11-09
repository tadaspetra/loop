import { describe, expect, test } from 'vitest';

import {
  AI_EDIT_REASON_LABELS,
  buildAiEditRequest,
  buildTakeSectionsFromKeepRanges,
  describeAiEditProgress,
  describeAiEditResult,
  findRemovalReason
} from '../../src/renderer/features/ai-edit/ai-edit-utils';

function word(text: string, start: number, end: number) {
  return { text, start, end };
}

describe('renderer/features/ai-edit/ai-edit-utils', () => {
  describe('buildAiEditRequest', () => {
    const take = {
      id: 'take-1',
      duration: 60,
      screenPath: '/p/screen.webm',
      proxyPath: '/p/screen-proxy.mp4',
      cameraPath: '/p/camera.webm',
      audioPath: null,
      audioSource: 'camera',
      hasSystemAudio: true,
      screenStartOffsetMs: 100,
      cameraStartOffsetMs: 40,
      audioStartOffsetMs: 0,
      transcriptSegments: [word('hi', 1, 1.2)],
      systemAudioTranscriptSegments: [word('demo', 5, 5.4)],
      systemAudioSegments: [{ start: 4, end: 8, text: '' }]
    };

    test('sends the voice file, the screen proxy, both transcripts and protections', () => {
      expect(buildAiEditRequest(take, [{ start: 10, end: 12 }])).toEqual({
        duration: 60,
        voice: { path: '/p/camera.webm', offsetSec: 0.04 },
        screen: { path: '/p/screen-proxy.mp4', offsetSec: 0.1 },
        voiceWords: [word('hi', 1, 1.2)],
        systemWords: [word('demo', 5, 5.4)],
        protectedRanges: [{ start: 4, end: 8 }],
        retakeRanges: [{ start: 10, end: 12 }]
      });
    });

    test('analyses the original screen file when there is no proxy', () => {
      const request = buildAiEditRequest({ ...take, proxyPath: null }, []);
      expect(request.screen).toEqual({ path: '/p/screen.webm', offsetSec: 0.1 });
    });

    test('a screen-only import uses the screen file as the voice', () => {
      const request = buildAiEditRequest(
        { ...take, audioSource: 'screen', cameraPath: null, hasSystemAudio: false },
        []
      );
      expect(request.voice).toEqual({ path: '/p/screen.webm', offsetSec: 0.1 });
    });

    test('tolerates takes missing optional fields', () => {
      const request = buildAiEditRequest({ id: 't', duration: 5, screenPath: null }, []);
      expect(request).toEqual({
        duration: 5,
        voice: null,
        screen: null,
        voiceWords: [],
        systemWords: [],
        protectedRanges: [],
        retakeRanges: []
      });
    });
  });

  test('builds take-local sections from keep ranges with each range’s words as transcript', () => {
    const words = [word('Hello', 1, 1.4), word('there.', 1.5, 2), word('Next', 5, 5.3)];
    const sections = buildTakeSectionsFromKeepRanges(
      [
        { start: 0.75, end: 2.4 },
        { start: 4.9, end: 5.6 }
      ],
      words
    );
    expect(sections).toEqual([
      {
        id: 'section-1',
        index: 0,
        label: 'Section 1',
        sourceStart: 0.75,
        sourceEnd: 2.4,
        start: 0,
        end: 1.65,
        duration: 1.65,
        transcript: 'Hello there.',
        takeId: null,
        imagePath: null
      },
      {
        id: 'section-2',
        index: 1,
        label: 'Section 2',
        sourceStart: 4.9,
        sourceEnd: 5.6,
        start: 1.65,
        end: 2.35,
        duration: 0.7,
        transcript: 'Next',
        takeId: null,
        imagePath: null
      }
    ]);
  });

  describe('findRemovalReason', () => {
    const removals = [
      { start: 1, end: 1.2, reason: 'filler' as const, text: 'um' },
      { start: 3, end: 6, reason: 'tangent' as const, text: 'by the way' }
    ];

    test('labels a removed row with the reason it overlaps most', () => {
      expect(findRemovalReason({ start: 3.1, end: 5 }, removals)).toBe('tangent');
      expect(findRemovalReason({ start: 0.9, end: 1.25 }, removals)).toBe('filler');
    });

    test('returns null when nothing overlaps or there is no AI Edit record', () => {
      expect(findRemovalReason({ start: 7, end: 8 }, removals)).toBeNull();
      expect(findRemovalReason({ start: 1, end: 2 }, undefined)).toBeNull();
    });
  });

  test('every reason has a short human label', () => {
    expect(AI_EDIT_REASON_LABELS).toEqual({
      filler: 'Filler',
      false_start: 'False start',
      retake: 'Retake',
      repetition: 'Repeat',
      tangent: 'Tangent',
      off_topic: 'Off-topic',
      meta: 'Aside',
      dead_air: 'Dead air'
    });
  });

  describe('describeAiEditResult', () => {
    const stats = {
      originalSec: 1815,
      editedSec: 1366.4,
      fillerCount: 181,
      contentCutCount: 24,
      pauseTrimmedSec: 321
    };

    test('summarizes length saved and what was cut', () => {
      expect(describeAiEditResult({ stats, notes: [] })).toEqual({
        text: 'AI Edit: 30:15 → 22:46 · 181 fillers, 24 content cuts, 5:21 of pauses trimmed',
        tone: 'success'
      });
    });

    test('explains a deterministic-only edit and other degraded analysis', () => {
      const result = describeAiEditResult({
        stats: { ...stats, contentCutCount: 0, fillerCount: 1 },
        notes: ['llm-unavailable', 'screen-analysis-failed']
      });
      expect(result.tone).toBe('warning');
      expect(result.text).toContain('1 filler,');
      expect(result.text).toContain('set OPENAI_API_KEY for content cuts');
      expect(result.text).toContain('screen could not be analysed');
    });

    test('mentions failed LLM passes', () => {
      expect(describeAiEditResult({ stats, notes: ['llm-failed'] }).text).toContain(
        'content planning failed'
      );
      expect(describeAiEditResult({ stats, notes: ['review-failed'] }).text).toContain(
        'review pass failed'
      );
      expect(describeAiEditResult({ stats, notes: ['audio-analysis-failed'] }).text).toContain(
        'cuts not snapped to silence'
      );
    });
  });

  test('progress stages map to short button labels', () => {
    expect(describeAiEditProgress('analyzing')).toBe('Analyzing…');
    expect(describeAiEditProgress('capturing-frames')).toBe('Reading screen…');
    expect(describeAiEditProgress('planning')).toBe('Planning cuts…');
    expect(describeAiEditProgress('reviewing')).toBe('Reviewing…');
    expect(describeAiEditProgress('finalizing')).toBe('Finishing…');
    expect(describeAiEditProgress('unknown' as never)).toBe('Editing…');
  });
});
