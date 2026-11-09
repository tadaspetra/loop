import { describe, expect, test } from 'vitest';

import {
  AI_EDIT_PAUSE,
  AiEditPlanError,
  buildAiEditPlan,
  detectFillerWordIndices,
  type AiEditPlanInput,
  type PlanWord
} from '../../src/main/services/ai-edit-plan';

// Build words from [text, start, end] tuples.
function words(...entries: Array<[string, number, number]>): PlanWord[] {
  return entries.map(([text, start, end]) => ({ text, start, end }));
}

function plan(overrides: Partial<AiEditPlanInput>) {
  return buildAiEditPlan({
    duration: 30,
    words: [],
    cuts: [],
    protectedRanges: [],
    screenEvents: [],
    envelope: null,
    envelopeOffsetSec: 0,
    ...overrides
  });
}

function covered(ranges: Array<{ start: number; end: number }>, start: number, end: number) {
  return ranges.some((range) => range.start <= start + 1e-6 && range.end >= end - 1e-6);
}

function overlapsAny(ranges: Array<{ start: number; end: number }>, start: number, end: number) {
  return ranges.some((range) => range.start < end - 1e-6 && range.end > start + 1e-6);
}

// Total kept time strictly between two take-local instants.
function keptBetween(ranges: Array<{ start: number; end: number }>, from: number, to: number) {
  return ranges.reduce(
    (sum, range) => sum + Math.max(0, Math.min(range.end, to) - Math.max(range.start, from)),
    0
  );
}

describe('main/services/ai-edit-plan', () => {
  describe('detectFillerWordIndices', () => {
    test('flags hesitation sounds regardless of case and punctuation', () => {
      const list = words(
        ['Um,', 0, 0.2],
        ['so', 0.3, 0.5],
        ['uh', 0.6, 0.7],
        ['UHM.', 0.8, 0.9],
        ['hmm', 1, 1.1],
        ['umbrella', 1.2, 1.6]
      );
      expect(detectFillerWordIndices(list)).toEqual([0, 2, 3, 4]);
    });
  });

  test('keeps natural speech rhythm untouched', () => {
    const list = words(['We', 1, 1.2], ['deploy', 1.35, 1.8], ['it.', 1.95, 2.2]);
    const result = plan({ words: list });
    const between = result.keepRanges.filter((r) => r.end > 1 && r.start < 2.2);
    expect(between).toHaveLength(1);
    expect(covered(result.keepRanges, 1, 2.2)).toBe(true);
  });

  test('removes filler words and closes the gap they leave', () => {
    const list = words(
      ['So', 1, 1.3],
      ['um', 1.36, 1.46],
      ['we', 1.52, 1.7],
      ['deploy.', 1.8, 2.3]
    );
    const result = plan({ words: list });
    expect(overlapsAny(result.keepRanges, 1.37, 1.45)).toBe(false);
    for (const word of [list[0], list[2], list[3]]) {
      expect(covered(result.keepRanges, word.start, word.end)).toBe(true);
    }
    expect(result.removals).toEqual([{ start: 1.36, end: 1.46, reason: 'filler', text: 'um' }]);
    expect(result.stats.fillerCount).toBe(1);
  });

  test('shortens a long pause inside a sentence to a short beat', () => {
    const list = words(['So', 1, 1.4], ['the', 3, 3.2], ['build.', 3.3, 3.8]);
    const result = plan({ words: list });
    expect(keptBetween(result.keepRanges, 1.4, 3)).toBeCloseTo(AI_EDIT_PAUSE.WORD_SEC, 2);
  });

  test('a sentence end keeps a longer breath than a mid-sentence gap', () => {
    const list = words(['Done.', 1, 1.5], ['Next', 2.5, 2.9], ['step.', 3, 3.4]);
    const result = plan({ words: list });
    expect(keptBetween(result.keepRanges, 1.5, 2.5)).toBeCloseTo(AI_EDIT_PAUSE.SENTENCE_SEC, 2);
  });

  test('a long pause after a sentence reads as a topic change', () => {
    const list = words(['Done.', 1, 1.5], ['Now', 4, 4.3], ['deploy.', 4.4, 4.9]);
    const result = plan({ words: list });
    expect(keptBetween(result.keepRanges, 1.5, 4)).toBeCloseTo(AI_EDIT_PAUSE.TOPIC_SEC, 2);
  });

  test('does not cut a pause that is only a little long', () => {
    const list = words(['Done.', 1, 1.5], ['Next.', 1.5 + AI_EDIT_PAUSE.SENTENCE_SEC + 0.1, 2.5]);
    const result = plan({ words: list });
    expect(covered(result.keepRanges, 1, 2.5)).toBe(true);
  });

  test('keeps the moment the screen changes inside a silent pause', () => {
    const list = words(
      ['Click', 1, 1.4],
      ['run.', 1.5, 2],
      ['It', 10, 10.2],
      ['worked.', 10.3, 10.8]
    );
    const result = plan({
      words: list,
      screenEvents: [{ start: 5, end: 5.5, major: false }]
    });
    expect(
      covered(
        result.keepRanges,
        5 - AI_EDIT_PAUSE.VISUAL_PRE_SEC,
        5.5 + AI_EDIT_PAUSE.VISUAL_POST_SEC
      )
    ).toBe(true);
    // The still stretches around the change are still compressed.
    expect(keptBetween(result.keepRanges, 2, 10)).toBeLessThan(4);
  });

  test('never trims audible system audio in a pause', () => {
    const list = words(['Listen.', 1, 1.6], ['Nice.', 9, 9.5]);
    const result = plan({ words: list, protectedRanges: [{ start: 3, end: 6 }] });
    expect(covered(result.keepRanges, 3, 6)).toBe(true);
  });

  test('content cuts remove their words, ignoring screen activity inside them', () => {
    const list = words(
      ['Intro.', 1, 1.5],
      ['By', 1.8, 2],
      ['the', 2.05, 2.2],
      ['way.', 2.3, 2.7],
      ['Back.', 3, 3.5]
    );
    const result = plan({
      words: list,
      cuts: [{ from: 1, to: 3, reason: 'tangent' }],
      screenEvents: [{ start: 2.1, end: 2.4, major: true }]
    });
    expect(overlapsAny(result.keepRanges, 1.85, 2.65)).toBe(false);
    expect(covered(result.keepRanges, 1, 1.5)).toBe(true);
    expect(covered(result.keepRanges, 3, 3.5)).toBe(true);
    expect(result.removals).toEqual([
      { start: 1.8, end: 2.7, reason: 'tangent', text: 'By the way.' }
    ]);
    expect(result.stats.contentCutCount).toBe(1);
  });

  test('a filler inside a content cut is reported under the content reason', () => {
    const list = words(['Hi.', 1, 1.3], ['um', 1.5, 1.6], ['anyway.', 1.7, 2], ['Go.', 2.5, 2.8]);
    const result = plan({ words: list, cuts: [{ from: 1, to: 2, reason: 'meta' }] });
    expect(result.removals).toEqual([{ start: 1.5, end: 2, reason: 'meta', text: 'um anyway.' }]);
    expect(result.stats.fillerCount).toBe(0);
  });

  test('trims dead air before the first word and after the last', () => {
    const list = words(['Hello', 5, 5.4], ['there.', 5.5, 6]);
    const result = plan({ words: list, duration: 20 });
    expect(result.keepRanges[0].start).toBeCloseTo(5 - AI_EDIT_PAUSE.LEAD_IN_SEC, 2);
    expect(result.keepRanges[result.keepRanges.length - 1].end).toBeCloseTo(
      6 + AI_EDIT_PAUSE.TAIL_OUT_SEC,
      2
    );
  });

  test('cut points snap to the quietest moment near their nominal position', () => {
    // Gap 1.4 → 3.0 is trimmed to a short beat: nominal cut 1.49 → 2.94.
    // The quietest hops nearby sit at 1.47 s and 2.92 s.
    const db = new Array(400).fill(-40);
    db[147] = -90;
    db[292] = -90;
    const list = words(['So', 1, 1.4], ['then', 3, 3.3], ['go.', 3.4, 3.8]);
    const result = plan({ words: list, envelope: { hopSec: 0.01, db } });
    const gapPieces = result.keepRanges.filter((r) => r.end > 1.4 && r.start < 3);
    expect(gapPieces).toHaveLength(2);
    expect(gapPieces[0].end).toBeCloseTo(1.475, 3);
    expect(gapPieces[1].start).toBeCloseTo(2.925, 3);
  });

  test('ignores malformed cuts', () => {
    const list = words(['One.', 1, 1.4], ['Two.', 1.6, 2]);
    const result = plan({
      words: list,
      cuts: [
        { from: -1, to: 0, reason: 'tangent' },
        { from: 1, to: 9, reason: 'tangent' },
        { from: 1, to: 0, reason: 'tangent' },
        { from: 0.5, to: 1, reason: 'tangent' }
      ]
    });
    expect(result.removals).toEqual([]);
    expect(covered(result.keepRanges, 1, 2)).toBe(true);
  });

  test('refuses an edit that would remove every word', () => {
    const list = words(['um', 1, 1.2], ['uh', 1.5, 1.6]);
    expect(() => plan({ words: list })).toThrow(AiEditPlanError);
  });

  test('reports how much shorter the edit is', () => {
    const list = words(['So', 1, 1.4], ['um', 1.5, 1.6], ['the', 4, 4.2], ['end.', 4.3, 4.8]);
    const result = plan({ words: list, duration: 10 });
    expect(result.stats.originalSec).toBe(10);
    const kept = result.keepRanges.reduce((sum, r) => sum + r.end - r.start, 0);
    expect(result.stats.editedSec).toBeCloseTo(kept, 3);
    expect(result.stats.editedSec).toBeLessThan(5);
  });

  test('keep ranges are sorted, disjoint, and inside the take', () => {
    const list = words(
      ['A.', 0.1, 0.3],
      ['um', 0.4, 0.5],
      ['B', 2, 2.2],
      ['uh', 2.25, 2.3],
      ['C.', 2.35, 2.6]
    );
    const result = plan({ words: list, duration: 2.8 });
    for (let i = 0; i < result.keepRanges.length; i += 1) {
      const range = result.keepRanges[i];
      expect(range.start).toBeGreaterThanOrEqual(0);
      expect(range.end).toBeLessThanOrEqual(2.8);
      expect(range.end).toBeGreaterThan(range.start);
      if (i > 0) expect(range.start).toBeGreaterThan(result.keepRanges[i - 1].end);
    }
  });
});
