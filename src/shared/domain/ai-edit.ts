/**
 * AI Edit removal reasons and the persisted record of what an AI Edit cut.
 * Shared by the main-process planner, the renderer's transcript panel, and
 * project normalization.
 */

export const AI_EDIT_REASONS = [
  'filler',
  'false_start',
  'retake',
  'repetition',
  'tangent',
  'off_topic',
  'meta',
  'dead_air'
] as const;

export type AiEditReason = (typeof AI_EDIT_REASONS)[number];

export interface AiEditRemoval {
  start: number;
  end: number;
  reason: AiEditReason;
  text: string;
}

export function isAiEditReason(value: unknown): value is AiEditReason {
  return typeof value === 'string' && (AI_EDIT_REASONS as readonly string[]).includes(value);
}

const MAX_REMOVAL_TEXT_CHARS = 2000;

/** Validated, sorted removals; malformed entries are dropped. */
export function normalizeAiEditRemovals(raw: unknown): AiEditRemoval[] {
  if (!Array.isArray(raw)) return [];
  return raw
    .map((entry) => {
      if (!entry || typeof entry !== 'object') return null;
      const candidate = entry as Record<string, unknown>;
      const start = Number(candidate.start);
      const end = Number(candidate.end);
      if (!Number.isFinite(start) || !Number.isFinite(end) || end <= start || start < 0) {
        return null;
      }
      if (!isAiEditReason(candidate.reason)) return null;
      const text =
        typeof candidate.text === 'string'
          ? candidate.text.replace(/\s+/g, ' ').trim().slice(0, MAX_REMOVAL_TEXT_CHARS)
          : '';
      return { start, end, reason: candidate.reason, text };
    })
    .filter((entry): entry is AiEditRemoval => entry !== null)
    .sort((left, right) => left.start - right.start);
}
