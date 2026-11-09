import {
  AI_EDIT_REASONS,
  type AiEditReason,
  type AiEditRemoval
} from '../../shared/domain/ai-edit';

import { findQuietestTime, type AudioEnvelope } from './audio-envelope-service';
import type { ScreenEvent } from './screen-activity-service';

/**
 * Pure AI Edit planner: turns the voice transcript, the content decisions
 * (LLM cuts, retakes), detected fillers, on-device screen activity and the
 * voice loudness envelope into the take-local ranges to keep.
 *
 * What makes the result sound edited rather than chopped:
 * - Every pause between kept words is shaped to a target that follows the
 *   speech: a short beat inside a phrase, a breath at a clause, a longer
 *   breath at a sentence end, and a held beat at a topic change. Pauses only
 *   a little over target are left alone, so natural rhythm survives.
 * - Each cut lands on the quietest 10 ms near its nominal point, and keeps
 *   a little release after the last word and only a short onset before the
 *   next one, which drops most pre-speech breaths.
 * - Silent stretches where the screen visibly changes keep the change plus
 *   a moment to read it; still screen time around it is compressed.
 *   Audible system audio is never trimmed.
 */

export const AI_EDIT_PAUSE = {
  WORD_SEC: 0.15,
  CLAUSE_SEC: 0.25,
  SENTENCE_SEC: 0.4,
  TOPIC_SEC: 0.65,
  // A pause this long after a sentence reads as the speaker moving on.
  TOPIC_GAP_SEC: 1.2,
  // Still time kept beside a screen change or system audio.
  VISUAL_SEC: 0.3,
  VISUAL_PRE_SEC: 0.3,
  VISUAL_POST_SEC: 1.0,
  // Leave a pause alone unless trimming it saves at least this much.
  MIN_SAVING_SEC: 0.25,
  LEAD_IN_SEC: 0.25,
  TAIL_OUT_SEC: 0.6,
  // Share of a kept pause placed after the previous word (its release); the
  // rest sits before the next word, capped so breaths are mostly dropped.
  RELEASE_SHARE: 0.6,
  MAX_ONSET_SEC: 0.12,
  MIN_RELEASE_SEC: 0.03,
  MIN_ONSET_SEC: 0.02,
  REFINE_SEC: 0.05,
  MIN_CUT_SEC: 0.04,
  MIN_KEEP_SEC: 0.08
} as const;

export { AI_EDIT_REASONS, type AiEditReason, type AiEditRemoval };

export interface PlanWord {
  start: number;
  end: number;
  text: string;
}

export interface TimeRange {
  start: number;
  end: number;
}

/** Inclusive word-index range to remove. */
export interface WordCut {
  from: number;
  to: number;
  reason: AiEditReason;
}

export interface AiEditPlanInput {
  duration: number;
  words: PlanWord[];
  cuts: WordCut[];
  protectedRanges: TimeRange[];
  screenEvents: ScreenEvent[];
  envelope: AudioEnvelope | null;
  envelopeOffsetSec: number;
}

export interface AiEditPlanStats {
  originalSec: number;
  editedSec: number;
  fillerCount: number;
  contentCutCount: number;
  pauseTrimmedSec: number;
}

export interface AiEditPlan {
  keepRanges: TimeRange[];
  removals: AiEditRemoval[];
  stats: AiEditPlanStats;
}

export class AiEditPlanError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'AiEditPlanError';
  }
}

const FILLER_WORDS = new Set(['um', 'umm', 'uh', 'uhh', 'uhm', 'erm', 'er', 'hmm', 'hm', 'mm']);

function bareWord(text: string): string {
  return text
    .toLowerCase()
    .replace(/^[^a-z]+|[^a-z]+$/g, '')
    .trim();
}

export function detectFillerWordIndices(words: PlanWord[]): number[] {
  const indices: number[] = [];
  words.forEach((word, index) => {
    if (FILLER_WORDS.has(bareWord(word.text))) indices.push(index);
  });
  return indices;
}

const SENTENCE_END = /[.!?]["')\]»”’]*$/u;
const CLAUSE_END = /[,;:—–-]["')\]»”’]*$/u;

function round3(value: number): number {
  return Math.round(value * 1000) / 1000;
}

function pauseTargetAfter(word: PlanWord, naturalGapSec: number): number {
  if (SENTENCE_END.test(word.text)) {
    return naturalGapSec >= AI_EDIT_PAUSE.TOPIC_GAP_SEC
      ? AI_EDIT_PAUSE.TOPIC_SEC
      : AI_EDIT_PAUSE.SENTENCE_SEC;
  }
  if (CLAUSE_END.test(word.text)) return AI_EDIT_PAUSE.CLAUSE_SEC;
  return AI_EDIT_PAUSE.WORD_SEC;
}

function mergeRanges(ranges: TimeRange[]): TimeRange[] {
  const sorted = ranges
    .filter((range) => range.end > range.start)
    .sort((left, right) => left.start - right.start);
  const merged: TimeRange[] = [];
  for (const range of sorted) {
    const last = merged[merged.length - 1];
    if (last && range.start <= last.end) last.end = Math.max(last.end, range.end);
    else merged.push({ ...range });
  }
  return merged;
}

interface Anchor extends TimeRange {
  isWord: boolean;
}

interface GapContext {
  envelope: AudioEnvelope | null;
  offsetSec: number;
}

/**
 * Cut inside the silence between two anchors so that `keepSec` of it
 * remains. `cutFloor`/`cutCeil` bound where the cut may start and end
 * (used to force removed words fully into the cut). Returns null when no
 * cut is needed.
 */
function cutGap(
  left: Anchor,
  right: Anchor,
  keepSec: number,
  context: GapContext,
  bounds: { mustCover?: TimeRange } = {}
): TimeRange | null {
  const gap = right.start - left.end;
  if (!(gap > 0)) return null;
  const mustCover = bounds.mustCover;
  const preGap = mustCover ? Math.max(0, mustCover.start - left.end) : gap;
  const postGap = mustCover ? Math.max(0, right.start - mustCover.end) : gap;
  const remaining = Math.min(keepSec, mustCover ? preGap + postGap : gap);

  let tail = right.isWord
    ? Math.min(remaining * (1 - AI_EDIT_PAUSE.RELEASE_SHARE), AI_EDIT_PAUSE.MAX_ONSET_SEC)
    : remaining * (1 - AI_EDIT_PAUSE.RELEASE_SHARE);
  tail = Math.min(tail, postGap);
  const head = Math.min(remaining - tail, preGap);
  if (head + tail < remaining) tail = Math.min(postGap, remaining - head);

  const nominalStart = left.end + head;
  const nominalEnd = right.start - tail;
  const releaseFloor = left.end + (left.isWord ? Math.min(AI_EDIT_PAUSE.MIN_RELEASE_SEC, head) : 0);
  const onsetCeil = right.start - (right.isWord ? Math.min(AI_EDIT_PAUSE.MIN_ONSET_SEC, tail) : 0);
  const startHigh = mustCover ? mustCover.start : nominalStart + AI_EDIT_PAUSE.REFINE_SEC;
  const endLow = mustCover ? mustCover.end : nominalEnd - AI_EDIT_PAUSE.REFINE_SEC;

  const start = findQuietestTime(
    context.envelope,
    Math.max(releaseFloor, nominalStart - AI_EDIT_PAUSE.REFINE_SEC),
    Math.min(startHigh, nominalEnd),
    context.offsetSec,
    nominalStart
  );
  const end = findQuietestTime(
    context.envelope,
    Math.max(endLow, start),
    Math.min(onsetCeil, nominalEnd + AI_EDIT_PAUSE.REFINE_SEC),
    context.offsetSec,
    nominalEnd
  );
  if (!(end > start)) return null;
  if (!mustCover && end - start < AI_EDIT_PAUSE.MIN_CUT_SEC) return null;
  return { start, end };
}

function shouldTrim(gapSec: number, targetSec: number): boolean {
  return gapSec > targetSec + AI_EDIT_PAUSE.MIN_SAVING_SEC;
}

/**
 * Screen changes and system audio inside a silent pause become anchors
 * that must stay, padded so a change is seen arriving and then read.
 */
function visualAnchorsWithin(
  gap: TimeRange,
  screenEvents: ScreenEvent[],
  protectedRanges: TimeRange[]
): Anchor[] {
  const windows: TimeRange[] = [
    ...screenEvents.map((event) => ({
      start: event.start - AI_EDIT_PAUSE.VISUAL_PRE_SEC,
      end: event.end + AI_EDIT_PAUSE.VISUAL_POST_SEC
    })),
    ...protectedRanges
  ]
    .map((range) => ({
      start: Math.max(gap.start, range.start),
      end: Math.min(gap.end, range.end)
    }))
    .filter((range) => range.end > range.start);
  return mergeRanges(windows).map((range) => ({ ...range, isWord: false }));
}

function resolveRemovedReasons(words: PlanWord[], cuts: WordCut[]): Map<number, AiEditReason> {
  const reasons = new Map<number, AiEditReason>();
  // Content decisions win over the filler label for the words they cover.
  for (const cut of cuts) {
    if (!Number.isInteger(cut?.from) || !Number.isInteger(cut?.to)) continue;
    if (cut.from < 0 || cut.to >= words.length || cut.from > cut.to) continue;
    if (!AI_EDIT_REASONS.includes(cut.reason)) continue;
    for (let index = cut.from; index <= cut.to; index += 1) {
      if (!reasons.has(index)) reasons.set(index, cut.reason);
    }
  }
  for (const index of detectFillerWordIndices(words)) {
    if (!reasons.has(index)) reasons.set(index, 'filler');
  }
  return reasons;
}

function buildRemovals(words: PlanWord[], reasons: Map<number, AiEditReason>): AiEditRemoval[] {
  const removals: AiEditRemoval[] = [];
  let current: { from: number; to: number; reason: AiEditReason } | null = null;
  const flush = () => {
    if (!current) return;
    const group = words.slice(current.from, current.to + 1);
    removals.push({
      start: round3(group[0].start),
      end: round3(group[group.length - 1].end),
      reason: current.reason,
      text: group
        .map((word) => word.text)
        .join(' ')
        .replace(/\s+/g, ' ')
        .trim()
    });
    current = null;
  };
  words.forEach((_, index) => {
    const reason = reasons.get(index);
    if (!reason) {
      flush();
      return;
    }
    if (current && current.reason === reason && current.to === index - 1) current.to = index;
    else {
      flush();
      current = { from: index, to: index, reason };
    }
  });
  flush();
  return removals;
}

export function buildAiEditPlan(input: AiEditPlanInput): AiEditPlan {
  const duration = Math.max(0, Number(input.duration) || 0);
  const words = (Array.isArray(input.words) ? input.words : []).filter(
    (word) => Number.isFinite(word?.start) && Number.isFinite(word?.end) && word.end >= word.start
  );
  if (words.length === 0) throw new AiEditPlanError('The take has no transcribed speech to edit');

  const reasons = resolveRemovedReasons(words, Array.isArray(input.cuts) ? input.cuts : []);
  const keptIndices = words.map((_, index) => index).filter((index) => !reasons.has(index));
  if (keptIndices.length === 0) {
    throw new AiEditPlanError('The edit would remove every word of the take');
  }

  const context: GapContext = {
    envelope: input.envelope ?? null,
    offsetSec: Number(input.envelopeOffsetSec) || 0
  };
  const screenEvents = Array.isArray(input.screenEvents) ? input.screenEvents : [];
  const protectedRanges = Array.isArray(input.protectedRanges) ? input.protectedRanges : [];
  const cuts: TimeRange[] = [];

  for (let k = 0; k < keptIndices.length - 1; k += 1) {
    const i = keptIndices[k];
    const j = keptIndices[k + 1];
    const left: Anchor = { start: words[i].start, end: words[i].end, isWord: true };
    const right: Anchor = { start: words[j].start, end: words[j].end, isWord: true };
    const naturalGap = right.start - left.end;

    if (j > i + 1) {
      // Removed words sit between: the cut must swallow all of them.
      const removedSpan = { start: words[i + 1].start, end: words[j - 1].end };
      const target = pauseTargetAfter(words[i], naturalGap);
      const cut = cutGap(left, right, target, context, { mustCover: removedSpan });
      cuts.push(cut ?? removedSpan);
      continue;
    }

    if (!(naturalGap > 0)) continue;
    const anchors: Anchor[] = [
      left,
      ...visualAnchorsWithin({ start: left.end, end: right.start }, screenEvents, protectedRanges),
      right
    ];
    for (let a = 0; a < anchors.length - 1; a += 1) {
      const from = anchors[a];
      const to = anchors[a + 1];
      const gap = to.start - from.end;
      const target =
        from.isWord && to.isWord ? pauseTargetAfter(words[i], gap) : AI_EDIT_PAUSE.VISUAL_SEC;
      if (!shouldTrim(gap, target)) continue;
      const cut = cutGap(from, to, target, context);
      if (cut) cuts.push(cut);
    }
  }

  // Dead air before the first kept word and after the last, never reaching
  // back into removed words that sit there.
  const first = keptIndices[0];
  const last = keptIndices[keptIndices.length - 1];
  const leadFloor = first > 0 ? words[first - 1].end : 0;
  const tailCeil = last < words.length - 1 ? words[last + 1].start : duration;
  const leadNominal = Math.max(leadFloor, words[first].start - AI_EDIT_PAUSE.LEAD_IN_SEC);
  const tailNominal = Math.min(tailCeil, words[last].end + AI_EDIT_PAUSE.TAIL_OUT_SEC);
  const keepStart = findQuietestTime(
    context.envelope,
    Math.max(leadFloor, leadNominal - AI_EDIT_PAUSE.REFINE_SEC),
    Math.max(leadFloor, Math.min(words[first].start, leadNominal + AI_EDIT_PAUSE.REFINE_SEC)),
    context.offsetSec,
    leadNominal
  );
  const keepEnd = Math.min(
    duration > 0 ? duration : Infinity,
    findQuietestTime(
      context.envelope,
      Math.max(words[last].end, tailNominal - AI_EDIT_PAUSE.REFINE_SEC),
      Math.min(tailCeil, tailNominal + AI_EDIT_PAUSE.REFINE_SEC),
      context.offsetSec,
      tailNominal
    )
  );

  const keepRanges: TimeRange[] = [];
  let cursor = Math.max(0, keepStart);
  for (const cut of mergeRanges(cuts)) {
    if (cut.end <= cursor) continue;
    if (cut.start > cursor) keepRanges.push({ start: cursor, end: Math.min(cut.start, keepEnd) });
    cursor = Math.max(cursor, cut.end);
    if (cursor >= keepEnd) break;
  }
  if (cursor < keepEnd) keepRanges.push({ start: cursor, end: keepEnd });

  const keptWords = keptIndices.map((index) => words[index]);
  const finalRanges = keepRanges
    .filter((range) => range.end > range.start)
    .filter(
      (range) =>
        range.end - range.start >= AI_EDIT_PAUSE.MIN_KEEP_SEC ||
        keptWords.some((word) => word.end > range.start && word.start < range.end)
    )
    .map((range) => ({ start: round3(range.start), end: round3(range.end) }))
    .filter((range) => range.end > range.start);

  const removals = buildRemovals(words, reasons);
  const editedSec = round3(finalRanges.reduce((sum, range) => sum + range.end - range.start, 0));
  const originalSec = round3(duration);
  const removedSpeechSec = removals.reduce((sum, removal) => sum + removal.end - removal.start, 0);
  return {
    keepRanges: finalRanges,
    removals,
    stats: {
      originalSec,
      editedSec,
      fillerCount: [...reasons.values()].filter((reason) => reason === 'filler').length,
      contentCutCount: removals.filter((removal) => removal.reason !== 'filler').length,
      pauseTrimmedSec: round3(Math.max(0, originalSec - editedSec - removedSpeechSec))
    }
  };
}
