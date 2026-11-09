import { describe, expect, test } from 'vitest';

import {
  AI_EDIT_MAX_FRAMES,
  groupSystemSpeech,
  rangesToWordCuts,
  selectFrameTimes,
  shouldSendFrames
} from '../../src/main/services/ai-edit-service';

function word(text: string, start: number, end: number) {
  return { text, start, end };
}

describe('main/services/ai-edit-service helpers', () => {
  describe('selectFrameTimes', () => {
    test('takes an opening frame plus one settled frame per major change', () => {
      const times = selectFrameTimes({
        events: [
          { start: 40, end: 41, major: true },
          { start: 80, end: 80.5, major: false },
          { start: 120, end: 121, major: true }
        ],
        durationSec: 300,
        firstSpeechSec: 2
      });
      expect(times).toEqual([3, 41.4, 121.4]);
    });

    test('spaces frames out and caps how many are sent', () => {
      const events = Array.from({ length: 400 }, (_, i) => ({
        start: i * 5,
        end: i * 5 + 0.5,
        major: true
      }));
      const times = selectFrameTimes({ events, durationSec: 2000, firstSpeechSec: 0 });
      expect(times.length).toBeLessThanOrEqual(AI_EDIT_MAX_FRAMES);
      for (let i = 1; i < times.length; i += 1) {
        expect(times[i] - times[i - 1]).toBeGreaterThanOrEqual(2000 / AI_EDIT_MAX_FRAMES - 1e-6);
      }
    });

    test('never picks a time past the end of the take', () => {
      const times = selectFrameTimes({
        events: [{ start: 9.9, end: 10, major: true }],
        durationSec: 10,
        firstSpeechSec: 9.5
      });
      for (const time of times) expect(time).toBeLessThanOrEqual(10);
    });
  });

  test('rangesToWordCuts maps time ranges to the words whose midpoint falls inside', () => {
    const words = [
      word('a', 0, 0.4),
      word('b', 0.5, 0.9),
      word('c', 1, 1.4),
      word('d', 1.5, 1.9),
      word('e', 2, 2.4)
    ];
    expect(
      rangesToWordCuts(
        words,
        [
          { start: 0.45, end: 1.45 },
          { start: 1.95, end: 2.5 }
        ],
        'retake'
      )
    ).toEqual([
      { from: 1, to: 2, reason: 'retake', why: 'repeated take' },
      { from: 4, to: 4, reason: 'retake', why: 'repeated take' }
    ]);
  });

  test('groupSystemSpeech joins screen-audio words into phrases', () => {
    expect(
      groupSystemSpeech([
        word('Welcome', 1, 1.4),
        word('back', 1.5, 1.8),
        word('Subscribe', 5, 5.6)
      ])
    ).toEqual([
      { start: 1, end: 1.8, text: 'Welcome back' },
      { start: 5, end: 5.6, text: 'Subscribe' }
    ]);
  });

  test('frames are sent unless AI_EDIT_SEND_FRAMES is false', () => {
    expect(shouldSendFrames(undefined)).toBe(true);
    expect(shouldSendFrames('')).toBe(true);
    expect(shouldSendFrames('true')).toBe(true);
    expect(shouldSendFrames('false')).toBe(false);
    expect(shouldSendFrames(' FALSE ')).toBe(false);
    expect(shouldSendFrames('0')).toBe(false);
  });
});
