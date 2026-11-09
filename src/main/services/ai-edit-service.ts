import fs from 'node:fs';
import path from 'node:path';

import ffmpegStatic from 'ffmpeg-static';

import type {
  AiEditNote,
  AiEditProgressStage,
  PlanAiEditRequest,
  PlanAiEditResponse
} from '../../shared/electron-api';

import { extractAudioEnvelope, type AudioEnvelope } from './audio-envelope-service';
import {
  AiEditLlmUnavailableError,
  normalizeWordCuts,
  planContentCutsWithLlm,
  reviewContentCutsWithLlm,
  type AiEditFrame,
  type LlmWordCut
} from './ai-edit-llm-service';
import { buildAiEditPlan, type AiEditReason, type PlanWord, type TimeRange } from './ai-edit-plan';
import {
  analyzeScreenActivity,
  detectScreenEvents,
  extractFrameJpeg,
  type ScreenEvent
} from './screen-activity-service';

/**
 * AI Edit orchestration (main process): analyse the take's voice loudness
 * and screen activity on-device, ask the LLM which content to cut (with a
 * review pass), then shape every pause and cut point in the pure planner.
 * Analysis or LLM trouble never fails the edit — it degrades to the
 * deterministic edit (fillers, retakes, pauses) and reports a note.
 */

export const AI_EDIT_MAX_FRAMES = 24;
const MIN_FRAME_SPACING_SEC = 10;
const FRAME_SETTLE_SEC = 0.4;
const OPENING_FRAME_DELAY_SEC = 1;
const FRAME_WIDTH = 640;
const SYSTEM_PHRASE_GAP_SEC = 1;
const MAX_INPUT_WORDS = 40_000;
const MAX_INPUT_RANGES = 20_000;

export type { AiEditNote, AiEditProgressStage };
export type AiEditMediaInput = NonNullable<PlanAiEditRequest['voice']>;
export type PlanAiEditOptions = PlanAiEditRequest;
export type PlanAiEditResult = PlanAiEditResponse;

export interface PlanAiEditDeps {
  ffmpegPath?: string | null;
  llmConfigured?: boolean;
  sendFrames?: boolean;
  extractEnvelope?: typeof extractAudioEnvelope;
  analyzeScreen?: typeof analyzeScreenActivity;
  extractFrame?: typeof extractFrameJpeg;
  planCuts?: typeof planContentCutsWithLlm;
  reviewCuts?: typeof reviewContentCutsWithLlm;
  onProgress?: (stage: AiEditProgressStage) => void;
  signal?: AbortSignal;
}

/** Frames go to the LLM unless AI_EDIT_SEND_FRAMES is explicitly off. */
export function shouldSendFrames(value: string | undefined): boolean {
  const normalized = (value ?? '').trim().toLowerCase();
  return !(normalized === 'false' || normalized === '0' || normalized === 'no');
}

/**
 * Take-local times for screenshots: one shortly after speech starts, then
 * one just after each major screen change has settled, spread out so a busy
 * recording still sends a small, representative set.
 */
export function selectFrameTimes({
  events,
  durationSec,
  firstSpeechSec
}: {
  events: ScreenEvent[];
  durationSec: number;
  firstSpeechSec: number;
}): number[] {
  const latest = Math.max(0, durationSec - 0.05);
  const spacing = Math.max(MIN_FRAME_SPACING_SEC, durationSec / AI_EDIT_MAX_FRAMES);
  const candidates = [
    Math.min(latest, Math.max(0, firstSpeechSec) + OPENING_FRAME_DELAY_SEC),
    ...events
      .filter((event) => event.major)
      .map((event) => Math.min(latest, event.end + FRAME_SETTLE_SEC))
  ].sort((left, right) => left - right);
  const times: number[] = [];
  for (const time of candidates) {
    if (times.length >= AI_EDIT_MAX_FRAMES) break;
    const previous = times[times.length - 1];
    if (previous === undefined || time - previous >= spacing - 1e-9) {
      times.push(Math.round(time * 1000) / 1000);
    }
  }
  return times;
}

export function rangesToWordCuts(
  words: PlanWord[],
  ranges: TimeRange[],
  reason: AiEditReason
): LlmWordCut[] {
  const cuts: LlmWordCut[] = [];
  for (const range of ranges) {
    let from = -1;
    let to = -1;
    words.forEach((word, index) => {
      const mid = (word.start + word.end) / 2;
      if (mid >= range.start && mid <= range.end) {
        if (from < 0) from = index;
        to = index;
      }
    });
    if (from >= 0) cuts.push({ from, to, reason, why: 'repeated take' });
  }
  return cuts;
}

export function groupSystemSpeech(words: PlanWord[]): PlanWord[] {
  const phrases: PlanWord[] = [];
  for (const word of words) {
    const last = phrases[phrases.length - 1];
    if (last && word.start - last.end <= SYSTEM_PHRASE_GAP_SEC) {
      last.end = word.end;
      last.text = `${last.text} ${word.text}`;
    } else {
      phrases.push({ start: word.start, end: word.end, text: word.text });
    }
  }
  return phrases;
}

function validateMedia(value: unknown, label: string): AiEditMediaInput | null {
  if (value == null) return null;
  const media = value as { path?: unknown; offsetSec?: unknown };
  if (typeof media.path !== 'string' || !media.path) throw new Error(`Missing ${label} path`);
  if (!path.isAbsolute(media.path)) throw new Error(`The ${label} path must be absolute`);
  let stat: fs.Stats;
  try {
    stat = fs.statSync(media.path);
  } catch {
    throw new Error(`The ${label} file was not found: ${path.basename(media.path)}`);
  }
  if (!stat.isFile()) throw new Error(`The ${label} path is not a file`);
  const offsetSec = Number(media.offsetSec);
  return { path: media.path, offsetSec: Number.isFinite(offsetSec) ? offsetSec : 0 };
}

function sanitizeWords(value: unknown): PlanWord[] {
  if (!Array.isArray(value)) return [];
  if (value.length > MAX_INPUT_WORDS) {
    throw new Error(`AI Edit supports up to ${MAX_INPUT_WORDS} words per take`);
  }
  return value
    .filter(
      (word): word is PlanWord =>
        !!word &&
        typeof word.text === 'string' &&
        Number.isFinite(word.start) &&
        Number.isFinite(word.end) &&
        word.end >= word.start
    )
    .map((word) => ({ start: word.start, end: word.end, text: word.text.slice(0, 200) }))
    .sort((left, right) => left.start - right.start);
}

function sanitizeRanges(value: unknown): TimeRange[] {
  if (!Array.isArray(value)) return [];
  return value
    .slice(0, MAX_INPUT_RANGES)
    .filter(
      (range): range is TimeRange =>
        !!range &&
        Number.isFinite(range.start) &&
        Number.isFinite(range.end) &&
        range.end > range.start
    )
    .map((range) => ({ start: range.start, end: range.end }));
}

export async function planAiEdit(
  rawOptions: PlanAiEditOptions,
  deps: PlanAiEditDeps = {}
): Promise<PlanAiEditResult> {
  const duration = Number(rawOptions?.duration);
  if (!Number.isFinite(duration) || duration <= 0) {
    throw new Error('AI Edit needs the take duration');
  }
  const voiceWords = sanitizeWords(rawOptions.voiceWords);
  if (voiceWords.length === 0) {
    throw new Error('AI Edit needs a transcript — the take has no transcribed speech');
  }
  const systemWords = sanitizeWords(rawOptions.systemWords);
  const protectedRanges = sanitizeRanges(rawOptions.protectedRanges);
  const retakeRanges = sanitizeRanges(rawOptions.retakeRanges);
  const voice = validateMedia(rawOptions.voice, 'voice');
  const screen = validateMedia(rawOptions.screen, 'screen');

  const ffmpegPath = deps.ffmpegPath ?? ffmpegStatic;
  const llmConfigured = deps.llmConfigured ?? Boolean(process.env.OPENAI_API_KEY?.trim());
  const sendFrames = deps.sendFrames ?? shouldSendFrames(process.env.AI_EDIT_SEND_FRAMES);
  const extractEnvelope = deps.extractEnvelope ?? extractAudioEnvelope;
  const analyzeScreen = deps.analyzeScreen ?? analyzeScreenActivity;
  const extractFrame = deps.extractFrame ?? extractFrameJpeg;
  const planCuts = deps.planCuts ?? planContentCutsWithLlm;
  const reviewCuts = deps.reviewCuts ?? reviewContentCutsWithLlm;
  const progress = (stage: AiEditProgressStage) => {
    try {
      deps.onProgress?.(stage);
    } catch (error) {
      console.warn('[ai-edit] progress listener threw:', error);
    }
  };
  const notes: AiEditNote[] = [];

  progress('analyzing');
  const [envelopeResult, screenResult] = await Promise.allSettled([
    voice && ffmpegPath
      ? extractEnvelope({ ffmpegPath, inputPath: voice.path, signal: deps.signal })
      : Promise.resolve(null),
    screen && ffmpegPath
      ? analyzeScreen({ ffmpegPath, inputPath: screen.path, signal: deps.signal })
      : Promise.resolve(null)
  ]);
  let envelope: AudioEnvelope | null = null;
  if (envelopeResult.status === 'fulfilled') envelope = envelopeResult.value;
  else {
    console.warn('[ai-edit] Audio analysis failed:', envelopeResult.reason);
    notes.push('audio-analysis-failed');
  }
  let screenEvents: ScreenEvent[] = [];
  let screenReadable = false;
  if (screenResult.status === 'fulfilled') {
    if (screenResult.value && screen) {
      screenEvents = detectScreenEvents(screenResult.value, screen.offsetSec);
      screenReadable = true;
    }
  } else {
    console.warn('[ai-edit] Screen analysis failed:', screenResult.reason);
    notes.push('screen-analysis-failed');
  }

  let summary: string | null = null;
  let model: string | null = null;
  const retakeCuts = rangesToWordCuts(voiceWords, retakeRanges, 'retake');
  let cuts: LlmWordCut[] = normalizeWordCuts(retakeCuts);

  if (!llmConfigured) {
    notes.push('llm-unavailable');
  } else {
    const frames: AiEditFrame[] = [];
    if (sendFrames && screen && screenReadable && ffmpegPath) {
      progress('capturing-frames');
      const times = selectFrameTimes({
        events: screenEvents,
        durationSec: duration,
        firstSpeechSec: voiceWords[0].start
      });
      for (const time of times) {
        try {
          const jpeg = await extractFrame({
            ffmpegPath,
            inputPath: screen.path,
            timeSec: Math.max(0, time - screen.offsetSec),
            width: FRAME_WIDTH,
            signal: deps.signal
          });
          frames.push({
            id: `F${frames.length + 1}`,
            timeSec: time,
            jpegBase64: jpeg.toString('base64')
          });
        } catch (error) {
          console.warn(`[ai-edit] Skipping frame at ${time}s:`, error);
        }
      }
    }

    progress('planning');
    let planned = false;
    try {
      const response = await planCuts({
        words: voiceWords,
        screenEvents,
        systemSpeech: groupSystemSpeech(systemWords),
        frames,
        durationSec: duration
      });
      summary = response.summary;
      model = response.model;
      cuts = normalizeWordCuts([...response.cuts, ...retakeCuts]);
      planned = true;
    } catch (error) {
      if (error instanceof AiEditLlmUnavailableError) notes.push('llm-unavailable');
      else {
        console.warn('[ai-edit] Content planning failed:', error);
        notes.push('llm-failed');
      }
    }

    if (planned && cuts.length > 0) {
      progress('reviewing');
      try {
        const review = await reviewCuts({ words: voiceWords, cuts, summary });
        const restored = new Set(review.restore);
        cuts = normalizeWordCuts([...cuts.filter((_, id) => !restored.has(id)), ...review.cuts]);
      } catch (error) {
        console.warn('[ai-edit] Review pass failed; keeping first-pass cuts:', error);
        notes.push('review-failed');
      }
    }
  }

  progress('finalizing');
  const plan = buildAiEditPlan({
    duration,
    words: voiceWords,
    cuts,
    protectedRanges: [...protectedRanges, ...systemWords],
    screenEvents,
    envelope,
    envelopeOffsetSec: voice?.offsetSec ?? 0
  });
  return { ...plan, summary, model, notes };
}
