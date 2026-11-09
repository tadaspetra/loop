/**
 * Pure helpers for the AI Edit editor action: build the request from a take,
 * turn the returned keep ranges into timeline sections, and word the result
 * for the status line and the transcript panel's removed rows.
 */

import type { AiEditReason, AiEditRemoval } from '../../../shared/domain/ai-edit';
import type {
  AiEditNote,
  AiEditProgressStage,
  AiEditTimeRange,
  PlanAiEditRequest,
  PlanAiEditResponse
} from '../../../shared/electron-api';
import { roundMs } from '../timeline/section-utils';
import { resolveTranscriptionSources, type TranscribableTake } from '../timeline/transcribe-cut';
import { normalizeTranscriptText } from '../transcript/transcript-utils';

interface TimedText {
  start: number;
  end: number;
  text: string;
}

export interface AiEditTake extends TranscribableTake {
  duration?: number;
  proxyPath?: string | null;
  systemAudioSegments?: TimedText[] | null;
}

export const AI_EDIT_REASON_LABELS: Record<AiEditReason, string> = {
  filler: 'Filler',
  false_start: 'False start',
  retake: 'Retake',
  repetition: 'Repeat',
  tangent: 'Tangent',
  off_topic: 'Off-topic',
  meta: 'Aside',
  dead_air: 'Dead air'
};

function toOffsetSec(value: unknown): number {
  const ms = Number(value);
  return Number.isFinite(ms) && ms > 0 ? ms / 1000 : 0;
}

function timedTextList(value: unknown): TimedText[] {
  return Array.isArray(value) ? (value as TimedText[]) : [];
}

export function buildAiEditRequest(
  take: AiEditTake,
  retakeRanges: AiEditTimeRange[]
): PlanAiEditRequest {
  const voice = resolveTranscriptionSources(take).find((source) => source.role === 'voice');
  const screenPath =
    (typeof take.proxyPath === 'string' && take.proxyPath) ||
    (typeof take.screenPath === 'string' && take.screenPath) ||
    null;
  return {
    duration: Math.max(0, Number(take.duration) || 0),
    voice: voice ? { path: voice.sourcePath, offsetSec: voice.offsetSec } : null,
    screen: screenPath
      ? { path: screenPath, offsetSec: toOffsetSec(take.screenStartOffsetMs) }
      : null,
    voiceWords: timedTextList(take.transcriptSegments),
    systemWords: timedTextList(take.systemAudioTranscriptSegments),
    protectedRanges: timedTextList(take.systemAudioSegments).map(({ start, end }) => ({
      start,
      end
    })),
    retakeRanges: retakeRanges.map(({ start, end }) => ({ start, end }))
  };
}

/**
 * Take-local sections laid end to end, each carrying the words that sit
 * inside it (by midpoint) as its transcript.
 */
export function buildTakeSectionsFromKeepRanges(keepRanges: AiEditTimeRange[], words: TimedText[]) {
  let cursor = 0;
  return keepRanges.map((range, index) => {
    const sourceStart = roundMs(range.start);
    const sourceEnd = roundMs(range.end);
    const duration = roundMs(sourceEnd - sourceStart);
    const start = roundMs(cursor);
    cursor += duration;
    const transcript = normalizeTranscriptText(
      words
        .filter((word) => {
          const mid = (word.start + word.end) / 2;
          return mid >= range.start && mid < range.end;
        })
        .map((word) => word.text)
        .join(' ')
    );
    return {
      id: `section-${index + 1}`,
      index,
      label: `Section ${index + 1}`,
      sourceStart,
      sourceEnd,
      start,
      end: roundMs(cursor),
      duration,
      transcript,
      takeId: null,
      imagePath: null
    };
  });
}

/** The AI Edit reason a removed transcript row overlaps most, if any. */
export function findRemovalReason(
  removed: { start: number; end: number },
  removals: AiEditRemoval[] | null | undefined
): AiEditReason | null {
  if (!Array.isArray(removals)) return null;
  let best: AiEditReason | null = null;
  let bestOverlap = 0;
  for (const removal of removals) {
    const overlap = Math.min(removed.end, removal.end) - Math.max(removed.start, removal.start);
    if (overlap > bestOverlap) {
      bestOverlap = overlap;
      best = removal.reason;
    }
  }
  return best;
}

function formatClock(seconds: number): string {
  const safe = Math.max(0, Math.round(seconds));
  return `${Math.floor(safe / 60)}:${String(safe % 60).padStart(2, '0')}`;
}

function plural(count: number, noun: string): string {
  return `${count} ${noun}${count === 1 ? '' : 's'}`;
}

const NOTE_TEXT: Record<AiEditNote, string> = {
  'llm-unavailable': 'set OPENAI_API_KEY for content cuts',
  'llm-failed': 'content planning failed, so only fillers and pauses were cut',
  'review-failed': 'review pass failed, first-pass cuts kept',
  'audio-analysis-failed': 'cuts not snapped to silence',
  'screen-analysis-failed': 'screen could not be analysed'
};

export function describeAiEditResult({
  stats,
  notes
}: Pick<PlanAiEditResponse, 'stats' | 'notes'>): { text: string; tone: 'success' | 'warning' } {
  const parts = [
    plural(stats.fillerCount, 'filler'),
    plural(stats.contentCutCount, 'content cut'),
    `${formatClock(stats.pauseTrimmedSec)} of pauses trimmed`
  ];
  let text = `AI Edit: ${formatClock(stats.originalSec)} → ${formatClock(stats.editedSec)} · ${parts.join(', ')}`;
  const noteText = notes.map((note) => NOTE_TEXT[note]).filter(Boolean);
  if (noteText.length > 0) text += ` (${noteText.join('; ')})`;
  return { text, tone: noteText.length > 0 ? 'warning' : 'success' };
}

const PROGRESS_LABELS: Record<AiEditProgressStage, string> = {
  analyzing: 'Analyzing…',
  'capturing-frames': 'Reading screen…',
  planning: 'Planning cuts…',
  reviewing: 'Reviewing…',
  finalizing: 'Finishing…'
};

export function describeAiEditProgress(stage: AiEditProgressStage): string {
  return PROGRESS_LABELS[stage] ?? 'Editing…';
}
