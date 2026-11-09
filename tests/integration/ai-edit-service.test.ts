import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';

import { AiEditLlmUnavailableError } from '../../src/main/services/ai-edit-llm-service';
import { planAiEdit, type PlanAiEditOptions } from '../../src/main/services/ai-edit-service';

function word(text: string, start: number, end: number) {
  return { text, start, end };
}

const WORDS = [
  word('Today', 1, 1.3),
  word('we', 1.35, 1.5),
  word('deploy.', 1.55, 2),
  word('Um,', 2.4, 2.6),
  word('by', 2.8, 2.95),
  word('the', 3, 3.1),
  word('way', 3.15, 3.4),
  word('nevermind.', 3.5, 4),
  word('Click', 6, 6.3),
  word('run.', 6.4, 6.8),
  word('Done.', 12, 12.5)
];

describe('integration: ai-edit-service planAiEdit', () => {
  let dir: string;
  let voicePath: string;
  let screenPath: string;

  beforeEach(() => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'loop-ai-edit-'));
    voicePath = path.join(dir, 'take-camera.webm');
    screenPath = path.join(dir, 'take-screen.webm');
    fs.writeFileSync(voicePath, 'voice');
    fs.writeFileSync(screenPath, 'screen');
  });

  afterEach(() => {
    fs.rmSync(dir, { recursive: true, force: true });
  });

  function options(overrides: Partial<PlanAiEditOptions> = {}): PlanAiEditOptions {
    return {
      duration: 14,
      voice: { path: voicePath, offsetSec: 0 },
      screen: { path: screenPath, offsetSec: 0.1 },
      voiceWords: WORDS,
      systemWords: [],
      protectedRanges: [],
      retakeRanges: [],
      ...overrides
    };
  }

  function fakes() {
    return {
      ffmpegPath: '/ffmpeg',
      llmConfigured: true,
      sendFrames: true,
      extractEnvelope: vi.fn(async () => ({ hopSec: 0.01, db: new Array(1400).fill(-60) })),
      analyzeScreen: vi.fn(async () => {
        // A major change at file time 9.0 s (take-local 9.1 s), inside the
        // silence between "run." and "Done.".
        const levels = new Array(56).fill(0);
        levels[36] = 2;
        return { fps: 4, levels };
      }),
      extractFrame: vi.fn(async () => Buffer.from('jpeg')),
      planCuts: vi.fn(async () => ({
        summary: 'A deploy demo.',
        cuts: [{ from: 4, to: 7, reason: 'tangent' as const, why: 'aside' }],
        model: 'test-model'
      })),
      reviewCuts: vi.fn(async () => ({ restore: [], cuts: [], model: 'test-model' }))
    };
  }

  test('combines analysis, content cuts, fillers and pause shaping into one plan', async () => {
    const deps = fakes();
    const stages: string[] = [];
    const result = await planAiEdit(options(), { ...deps, onProgress: (s) => stages.push(s) });

    expect(deps.extractEnvelope).toHaveBeenCalledWith(
      expect.objectContaining({ ffmpegPath: '/ffmpeg', inputPath: voicePath })
    );
    expect(deps.analyzeScreen).toHaveBeenCalledWith(
      expect.objectContaining({ inputPath: screenPath })
    );
    // Frames are read at file time (take-local minus the screen offset).
    const frameTimes = deps.extractFrame.mock.calls.map(
      (call) => (call as unknown as [{ timeSec: number }])[0].timeSec
    );
    expect(frameTimes.length).toBeGreaterThan(0);
    const planInput = (deps.planCuts.mock.calls[0] as unknown as [{ frames: unknown[] }])[0];
    expect(planInput.frames.length).toBe(frameTimes.length);

    expect(result.summary).toBe('A deploy demo.');
    expect(result.model).toBe('test-model');
    expect(result.notes).toEqual([]);
    expect(result.removals.map((r) => [r.reason, r.text])).toEqual([
      ['filler', 'Um,'],
      ['tangent', 'by the way nevermind.']
    ]);
    // The screen change in the long silence survives.
    expect(result.keepRanges.some((range) => range.start <= 9.1 && range.end >= 9.35)).toBe(true);
    expect(result.stats.editedSec).toBeLessThan(result.stats.originalSec);
    expect(stages).toEqual([
      'analyzing',
      'capturing-frames',
      'planning',
      'reviewing',
      'finalizing'
    ]);
  });

  test('review restorations and extra cuts are applied', async () => {
    const deps = fakes();
    deps.reviewCuts.mockResolvedValue({
      restore: [0],
      cuts: [{ from: 8, to: 9, reason: 'meta' as const, why: '' }],
      model: 'test-model'
    } as never);
    const result = await planAiEdit(options(), deps);
    expect(result.removals.map((r) => r.reason)).toEqual(['filler', 'meta']);
  });

  test('deterministic retakes from the renderer become cuts the reviewer can see', async () => {
    const deps = fakes();
    deps.planCuts.mockResolvedValue({ summary: null, cuts: [], model: 'test-model' } as never);
    await planAiEdit(options({ retakeRanges: [{ start: 5.9, end: 6.9 }] }), deps);
    const reviewInput = (
      deps.reviewCuts.mock.calls[0] as unknown as [
        { cuts: Array<{ from: number; reason: string }> }
      ]
    )[0];
    expect(reviewInput.cuts).toEqual([{ from: 8, to: 9, reason: 'retake', why: 'repeated take' }]);
  });

  test('without an OpenAI key the deterministic edit still runs, with a note', async () => {
    const deps = fakes();
    deps.planCuts.mockRejectedValue(new AiEditLlmUnavailableError());
    const result = await planAiEdit(options(), { ...deps, llmConfigured: false });
    expect(deps.extractFrame).not.toHaveBeenCalled();
    expect(deps.planCuts).not.toHaveBeenCalled();
    expect(result.notes).toEqual(['llm-unavailable']);
    expect(result.removals.map((r) => r.reason)).toEqual(['filler']);
  });

  test('an LLM failure falls back to the deterministic edit with a note', async () => {
    const deps = fakes();
    deps.planCuts.mockRejectedValue(new Error('timeout'));
    const result = await planAiEdit(options(), deps);
    expect(result.notes).toEqual(['llm-failed']);
    expect(deps.reviewCuts).not.toHaveBeenCalled();
  });

  test('a failed review keeps the first-pass cuts', async () => {
    const deps = fakes();
    deps.reviewCuts.mockRejectedValue(new Error('bad json'));
    const result = await planAiEdit(options(), deps);
    expect(result.notes).toEqual(['review-failed']);
    expect(result.removals.map((r) => r.reason)).toEqual(['filler', 'tangent']);
  });

  test('analysis failures degrade to notes instead of failing the edit', async () => {
    const deps = fakes();
    deps.extractEnvelope.mockRejectedValue(new Error('decode failed'));
    deps.analyzeScreen.mockRejectedValue(new Error('decode failed'));
    const result = await planAiEdit(options(), deps);
    expect(result.notes).toEqual(['audio-analysis-failed', 'screen-analysis-failed']);
    expect(deps.extractFrame).not.toHaveBeenCalled();
    expect(result.keepRanges.length).toBeGreaterThan(0);
  });

  test('frames stay on the machine when sending is turned off', async () => {
    const deps = fakes();
    await planAiEdit(options(), { ...deps, sendFrames: false });
    expect(deps.extractFrame).not.toHaveBeenCalled();
    const planInput = (deps.planCuts.mock.calls[0] as unknown as [{ frames: unknown[] }])[0];
    expect(planInput.frames).toEqual([]);
  });

  test('rejects missing media files and malformed input', async () => {
    const deps = fakes();
    await expect(
      planAiEdit(options({ voice: { path: path.join(dir, 'missing.webm'), offsetSec: 0 } }), deps)
    ).rejects.toThrow(/not found/);
    await expect(
      planAiEdit(options({ voice: { path: 'relative.webm', offsetSec: 0 } }), deps)
    ).rejects.toThrow(/absolute/);
    await expect(planAiEdit(options({ duration: Number.NaN }), deps)).rejects.toThrow(/duration/);
    await expect(planAiEdit(options({ voiceWords: [] }), deps)).rejects.toThrow(/transcript/);
  });
});
