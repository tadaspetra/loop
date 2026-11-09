import { describe, expect, test, vi } from 'vitest';

import {
  AI_EDIT_LLM_DEFAULT_MODEL,
  AI_EDIT_LLM_MAX_CUT_SHARE,
  AiEditLlmUnavailableError,
  buildPlanningContent,
  buildReviewContent,
  buildTranscriptLines,
  normalizeWordCuts,
  parsePlanningResponse,
  parseReviewResponse,
  planContentCutsWithLlm,
  reviewContentCutsWithLlm,
  type AiEditLlmPlanningInput
} from '../../src/main/services/ai-edit-llm-service';

function word(text: string, start: number, end: number) {
  return { text, start, end };
}

const WORDS = [
  word('Today', 0.5, 0.8),
  word('we', 0.85, 0.95),
  word('deploy.', 1, 1.4),
  word('You', 1.6, 1.7),
  word('know,', 1.75, 1.9),
  word('first', 2, 2.3),
  word('open', 2.35, 2.6),
  word('settings.', 2.65, 3.2),
  word('Done.', 7, 7.4)
];

function planningInput(overrides: Partial<AiEditLlmPlanningInput> = {}): AiEditLlmPlanningInput {
  return {
    words: WORDS,
    screenEvents: [],
    systemSpeech: [],
    frames: [],
    durationSec: 10,
    ...overrides
  };
}

function okResponse(content: unknown) {
  return {
    ok: true,
    status: 200,
    json: async () => ({ choices: [{ message: { content: JSON.stringify(content) } }] }),
    text: async () => ''
  } as unknown as Response;
}

describe('main/services/ai-edit-llm-service', () => {
  test('groups words into sentence lines with the pause after each', () => {
    const lines = buildTranscriptLines(WORDS);
    expect(lines.map((line) => [line.from, line.to])).toEqual([
      [0, 2],
      [3, 7],
      [8, 8]
    ]);
    expect(lines[1].pauseAfterSec).toBeCloseTo(3.8, 5);
  });

  test('a long silence also ends a line', () => {
    const lines = buildTranscriptLines([word('wait', 0, 0.3), word('ok', 3, 3.2)]);
    expect(lines).toHaveLength(2);
  });

  describe('planning prompt', () => {
    test('numbers every word and places screen markers, screen audio and frames in time', () => {
      const content = buildPlanningContent(
        planningInput({
          screenEvents: [{ start: 4, end: 4.5, major: true }],
          systemSpeech: [{ start: 5, end: 6, text: 'Welcome to the demo video' }],
          frames: [{ id: 'F1', timeSec: 4.6, jpegBase64: 'AAAA' }]
        })
      );
      const text = content[0].type === 'text' ? content[0].text : '';
      expect(text).toContain('0:Today 1:we 2:deploy.');
      expect(text).toContain('3:You 4:know, 5:first 6:open 7:settings.');
      const settingsAt = text.indexOf('7:settings.');
      const screenAt = text.indexOf('[screen: major change at 0:04 — see frame F1]');
      const audioAt = text.indexOf('[screen audio: "Welcome to the demo video"]');
      const silenceAt = text.indexOf('[silence 3.8s]');
      const doneAt = text.indexOf('8:Done.');
      expect(settingsAt).toBeGreaterThan(-1);
      expect(screenAt).toBeGreaterThan(settingsAt);
      expect(audioAt).toBeGreaterThan(screenAt);
      expect(doneAt).toBeGreaterThan(audioAt);
      expect(silenceAt).toBeGreaterThan(settingsAt);
      expect(content.slice(1)).toEqual([
        { type: 'text', text: 'Frame F1 at 0:04' },
        { type: 'image_url', image_url: { url: 'data:image/jpeg;base64,AAAA', detail: 'low' } }
      ]);
    });

    test('marks minor screen changes without a frame reference', () => {
      const content = buildPlanningContent(
        planningInput({ screenEvents: [{ start: 4, end: 4.5, major: false }] })
      );
      const text = content[0].type === 'text' ? content[0].text : '';
      expect(text).toContain('[screen changes at 0:04]');
    });
  });

  describe('parsePlanningResponse', () => {
    test('keeps valid cuts and the summary', () => {
      const parsed = parsePlanningResponse(
        JSON.stringify({
          summary: 'A deploy walkthrough.',
          cuts: [{ from: 3, to: 4, reason: 'filler', why: 'padding' }]
        }),
        WORDS.length
      );
      expect(parsed).toEqual({
        summary: 'A deploy walkthrough.',
        cuts: [{ from: 3, to: 4, reason: 'filler', why: 'padding' }]
      });
    });

    test('drops invalid cuts instead of trusting them', () => {
      const parsed = parsePlanningResponse(
        JSON.stringify({
          summary: 42,
          cuts: [
            { from: 5, to: 4, reason: 'tangent' },
            { from: -1, to: 2, reason: 'tangent' },
            { from: 2, to: 99, reason: 'tangent' },
            { from: 1.5, to: 2, reason: 'tangent' },
            { from: 1, to: 2, reason: 'because' },
            'nope',
            { from: 6, to: 6, reason: 'meta', why: 'x'.repeat(500) }
          ]
        }),
        WORDS.length
      );
      expect(parsed.summary).toBeNull();
      expect(parsed.cuts).toEqual([{ from: 6, to: 6, reason: 'meta', why: 'x'.repeat(200) }]);
    });

    test('rejects a response that would gut the video', () => {
      const count = 10;
      const tooMany = Math.ceil(count * AI_EDIT_LLM_MAX_CUT_SHARE) + 1;
      expect(() =>
        parsePlanningResponse(
          JSON.stringify({ cuts: [{ from: 0, to: tooMany - 1, reason: 'tangent' }] }),
          count
        )
      ).toThrow(/would cut/);
    });

    test('throws on non-JSON content', () => {
      expect(() => parsePlanningResponse('not json', 5)).toThrow();
    });
  });

  test('normalizeWordCuts sorts and merges overlapping cuts, keeping the first reason', () => {
    expect(
      normalizeWordCuts([
        { from: 6, to: 8, reason: 'tangent' as const },
        { from: 1, to: 3, reason: 'retake' as const },
        { from: 2, to: 4, reason: 'filler' as const },
        { from: 5, to: 5, reason: 'meta' as const }
      ])
    ).toEqual([
      { from: 1, to: 4, reason: 'retake' },
      { from: 5, to: 5, reason: 'meta' },
      { from: 6, to: 8, reason: 'tangent' }
    ]);
  });

  describe('review', () => {
    const cuts = [
      { from: 3, to: 4, reason: 'filler' as const, why: 'padding' },
      { from: 8, to: 8, reason: 'tangent' as const, why: '' }
    ];

    test('shows the edited transcript with each cut inline where it was removed', () => {
      const text = buildReviewContent({ words: WORDS, cuts, summary: 'A deploy walkthrough.' });
      expect(text).toContain('Summary: A deploy walkthrough.');
      // The cut follows a sentence end, so the next kept words start a line.
      expect(text).toContain('2:deploy. ⟦C0 cut (filler): "You know,"⟧\n5:first');
      expect(text).toContain('7:settings. ⟦C1 cut (tangent): "Done."⟧');
      expect(text).not.toContain('3:You');
    });

    test('parses restorations and extra cuts on kept words only', () => {
      const removed = new Set([3, 4, 8]);
      const parsed = parseReviewResponse(
        JSON.stringify({
          restore: [1, 1, 7, 'x'],
          cuts: [
            { from: 5, to: 5, reason: 'filler' },
            { from: 4, to: 5, reason: 'filler' }
          ]
        }),
        { cutCount: cuts.length, wordCount: WORDS.length, removed }
      );
      expect(parsed).toEqual({
        restore: [1],
        cuts: [{ from: 5, to: 5, reason: 'filler', why: '' }]
      });
    });
  });

  describe('requests', () => {
    test('throws AiEditLlmUnavailableError without an API key', async () => {
      await expect(planContentCutsWithLlm(planningInput(), { apiKey: '' })).rejects.toBeInstanceOf(
        AiEditLlmUnavailableError
      );
    });

    test('posts the planning prompt with frames and returns validated cuts', async () => {
      const fetchImpl = vi.fn(async () =>
        okResponse({ summary: 'Deploy.', cuts: [{ from: 3, to: 4, reason: 'filler', why: 'x' }] })
      );
      const result = await planContentCutsWithLlm(
        planningInput({ frames: [{ id: 'F1', timeSec: 1, jpegBase64: 'AAAA' }] }),
        { apiKey: 'sk-test', fetchImpl: fetchImpl as never }
      );
      expect(result).toEqual({
        summary: 'Deploy.',
        cuts: [{ from: 3, to: 4, reason: 'filler', why: 'x' }],
        model: AI_EDIT_LLM_DEFAULT_MODEL
      });
      const [url, init] = fetchImpl.mock.calls[0] as unknown as [string, RequestInit];
      expect(url).toBe('https://api.openai.com/v1/chat/completions');
      expect((init.headers as Record<string, string>).Authorization).toBe('Bearer sk-test');
      const body = JSON.parse(String(init.body));
      expect(body.model).toBe(AI_EDIT_LLM_DEFAULT_MODEL);
      expect(body.response_format).toEqual({ type: 'json_object' });
      expect(body.messages[0].role).toBe('system');
      expect(
        body.messages[1].content.some((part: { type: string }) => part.type === 'image_url')
      ).toBe(true);
    });

    test('surfaces HTTP failures with the status', async () => {
      const fetchImpl = vi.fn(async () => ({
        ok: false,
        status: 429,
        text: async () => 'rate limited'
      }));
      await expect(
        planContentCutsWithLlm(planningInput(), { apiKey: 'sk', fetchImpl: fetchImpl as never })
      ).rejects.toThrow(/429/);
    });

    test('review request returns validated restore ids and extra cuts', async () => {
      const fetchImpl = vi.fn(async () => okResponse({ restore: [0], cuts: [] }));
      const result = await reviewContentCutsWithLlm(
        {
          words: WORDS,
          cuts: [{ from: 3, to: 4, reason: 'filler', why: '' }],
          summary: null
        },
        { apiKey: 'sk', fetchImpl: fetchImpl as never, model: 'custom-model' }
      );
      expect(result).toEqual({ restore: [0], cuts: [], model: 'custom-model' });
    });
  });
});
