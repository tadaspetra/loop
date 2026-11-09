import { AI_EDIT_REASONS, type AiEditReason, type PlanWord, type WordCut } from './ai-edit-plan';
import type { ScreenEvent } from './screen-activity-service';

/**
 * Content decisions for AI Edit (main process only). The full transcript is
 * sent with every word numbered, interleaved with what happened on screen
 * (local motion markers, screen-audio speech, long silences) and a few
 * low-detail screenshots taken right after major screen changes. The model
 * answers with word-number ranges to cut; a second pass reads the edited
 * transcript and restores cuts that broke the flow or trims padding that
 * survived.
 *
 * The model can only reference word numbers we offered: every range is
 * validated, so a confabulated answer can at worst cut wrong words (each
 * stays restorable in the transcript panel), never an arbitrary span. The
 * API key stays in this process and is read from env.
 */

export const AI_EDIT_LLM_DEFAULT_MODEL = 'gpt-5.6-sol';
// A long recording plus a reasoning model can take a few minutes per pass.
export const AI_EDIT_LLM_TIMEOUT_MS = 300_000;
export const AI_EDIT_LLM_MAX_WORDS = 40_000;
// A response that would cut more than this share of the words is treated as
// a failed edit rather than applied.
export const AI_EDIT_LLM_MAX_CUT_SHARE = 0.6;
const MAX_CUTS = 3_000;
const MAX_REVIEW_CUTS = 300;
const MAX_WHY_CHARS = 200;
const MAX_SUMMARY_CHARS = 600;
const MAX_SCREEN_AUDIO_CHARS = 300;
const LINE_BREAK_GAP_SEC = 1.5;
const LINE_MAX_WORDS = 40;
const SILENCE_MARKER_SEC = 2;
const FRAME_MATCH_WINDOW_SEC = 3;

const OPENAI_CHAT_COMPLETIONS_URL = 'https://api.openai.com/v1/chat/completions';
const SENTENCE_END = /[.!?]["')\]»”’]*$/u;

export interface AiEditLlmDeps {
  fetchImpl?: typeof fetch;
  apiKey?: string;
  model?: string;
  timeoutMs?: number;
}

export interface AiEditFrame {
  id: string;
  timeSec: number;
  jpegBase64: string;
}

export interface AiEditLlmPlanningInput {
  words: PlanWord[];
  screenEvents: ScreenEvent[];
  systemSpeech: PlanWord[];
  frames: AiEditFrame[];
  durationSec: number;
}

export interface LlmWordCut extends WordCut {
  why: string;
}

export type ContentPart =
  | { type: 'text'; text: string }
  | { type: 'image_url'; image_url: { url: string; detail: 'low' } };

/** Raised when no OpenAI API key is configured — callers fall back. */
export class AiEditLlmUnavailableError extends Error {
  constructor() {
    super('OPENAI_API_KEY is not configured');
    this.name = 'AiEditLlmUnavailableError';
  }
}

const PLANNING_SYSTEM_PROMPT = [
  'You are an expert YouTube video editor. You receive the full transcript of',
  'one screen recording (a tutorial, demo, walkthrough or talk) with every word',
  'numbered, markers for what happened on screen, and a few screenshots. Decide',
  'which words to cut so the final video is concise, flows naturally, and keeps',
  'everything a viewer needs.',
  '',
  'Cut:',
  '- filler phrases that add nothing: "you know", "kind of", "sort of", filler',
  '  "like", "basically", "I mean", "right?", padding "okay so" at a sentence',
  '  start. Plain "um"/"uh" are removed automatically; ignore them.',
  '- false starts and restarts: a phrase the speaker abandons and says again.',
  '  Keep the final, complete version.',
  '- repetition: the same point made twice. Keep the clearer one.',
  "- tangents and off-topic asides that do not serve the video's goal.",
  '- meta talk about the recording itself: "can you see my screen", "let me',
  '  move this window", "where was I", "hold on", "let me try that again".',
  '- dead talk while waiting for something when the screen shows nothing new',
  '  ("okay, it\'s loading... still loading").',
  '',
  'Keep:',
  '- every step, command, setting and explanation a viewer needs to follow',
  '  along or understand the result.',
  '- narration of what happens on screen, especially right where markers show',
  '  the screen changing. Cutting it leaves unexplained visual jumps.',
  '- the intro that says what the video is about, transitions that orient the',
  '  viewer ("now let\'s deploy it"), and the conclusion.',
  "- personality: brief humor or reactions that land. Don't sand the speaker",
  '  into a robot.',
  '- anything referred to later ("as I mentioned").',
  '- when several people talk (speakers are not labelled), keep questions and',
  '  their answers together.',
  '',
  'Rules:',
  '- Cuts are inclusive word-number ranges. Cut whole phrases or sentences and',
  '  never leave a sentence ungrammatical or dangling. Prefer sentence or clause',
  '  boundaries, except for filler phrases and false starts.',
  '- The words after a cut must read naturally right after the words before it.',
  '- Be decisive but faithful: a tight, polished video, not a summary. Typical',
  '  recordings lose 10-30% of their words. Never cut more than half.',
  '- If unsure, keep it.',
  '',
  'Reply with JSON only:',
  '{"summary": "<2 sentences: what the video is about and who it is for>",',
  ' "cuts": [{"from": <first word number>, "to": <last word number>,',
  `   "reason": "${AI_EDIT_REASONS.join('|')}", "why": "<a few words>"}]}`
].join('\n');

const REVIEW_SYSTEM_PROMPT = [
  'You are reviewing a rough cut made by another editor. You get the summary of',
  'the video and the edited transcript: kept words with their numbers, and each',
  'cut shown inline as ⟦C<id> cut (<reason>): "<removed words>"⟧ exactly where',
  'it was removed.',
  '',
  'Read the edited transcript as the viewer will hear it, then fix:',
  '- cuts that break meaning or flow: a dangling reference, an unexplained jump,',
  '  a sentence that no longer parses, or a removed step the viewer needs.',
  '  Restore those cuts.',
  '- padding that survived in the kept words: filler phrases, false starts or',
  '  repetition. Add cuts for them, using kept word numbers only.',
  '',
  'Only change what clearly improves the video. Reply with JSON only:',
  '{"restore": [<cut ids>], "cuts": [{"from": <n>, "to": <n>,',
  `  "reason": "${AI_EDIT_REASONS.join('|')}", "why": "<a few words>"}]}`
].join('\n');

function formatClock(seconds: number): string {
  const safe = Math.max(0, Math.floor(seconds));
  const minutes = Math.floor(safe / 60);
  const rest = safe % 60;
  return `${minutes}:${String(rest).padStart(2, '0')}`;
}

export interface TranscriptLine {
  from: number;
  to: number;
  start: number;
  end: number;
  pauseAfterSec: number;
}

/** Sentence-sized lines: a line ends at sentence punctuation or a long gap. */
export function buildTranscriptLines(words: PlanWord[]): TranscriptLine[] {
  const lines: TranscriptLine[] = [];
  let from = 0;
  for (let index = 0; index < words.length; index += 1) {
    const next = words[index + 1];
    const gap = next ? next.start - words[index].end : 0;
    const ends =
      !next ||
      SENTENCE_END.test(words[index].text) ||
      gap > LINE_BREAK_GAP_SEC ||
      index - from + 1 >= LINE_MAX_WORDS;
    if (!ends) continue;
    lines.push({
      from,
      to: index,
      start: words[from].start,
      end: words[index].end,
      pauseAfterSec: next ? Math.max(0, gap) : 0
    });
    from = index + 1;
  }
  return lines;
}

function numberedWords(words: PlanWord[], from: number, to: number): string {
  const parts: string[] = [];
  for (let index = from; index <= to; index += 1) parts.push(`${index}:${words[index].text}`);
  return parts.join(' ');
}

export function buildPlanningContent(input: AiEditLlmPlanningInput): ContentPart[] {
  const words = input.words;
  const lines = buildTranscriptLines(words);
  const frames = [...input.frames].sort((left, right) => left.timeSec - right.timeSec);

  interface Marker {
    time: number;
    text: string;
  }
  const markers: Marker[] = [];
  for (const event of input.screenEvents) {
    if (event.major) {
      const frame = frames.find(
        (candidate) =>
          candidate.timeSec >= event.start - 0.01 &&
          candidate.timeSec <= event.start + FRAME_MATCH_WINDOW_SEC
      );
      markers.push({
        time: event.start,
        text: `[screen: major change at ${formatClock(event.start)}${frame ? ` — see frame ${frame.id}` : ''}]`
      });
    } else {
      markers.push({ time: event.start, text: `[screen changes at ${formatClock(event.start)}]` });
    }
  }
  for (const speech of input.systemSpeech) {
    const text = speech.text.replace(/\s+/g, ' ').trim().slice(0, MAX_SCREEN_AUDIO_CHARS);
    if (text) markers.push({ time: speech.start, text: `[screen audio: "${text}"]` });
  }
  markers.sort((left, right) => left.time - right.time);

  // Each marker goes after the last line that started before it.
  const markersAfterLine = new Map<number, string[]>();
  for (const marker of markers) {
    let lineIndex = -1;
    for (let index = 0; index < lines.length; index += 1) {
      if (lines[index].start <= marker.time) lineIndex = index;
      else break;
    }
    const bucket = markersAfterLine.get(lineIndex) ?? [];
    bucket.push(marker.text);
    markersAfterLine.set(lineIndex, bucket);
  }

  const out: string[] = [
    `Video length: ${formatClock(input.durationSec)}. Words: ${words.length}.`,
    'Transcript as word-number:word. Lines in [brackets] are not speech.',
    ''
  ];
  for (const text of markersAfterLine.get(-1) ?? []) out.push(text);
  lines.forEach((line, index) => {
    out.push(numberedWords(words, line.from, line.to));
    if (line.pauseAfterSec >= SILENCE_MARKER_SEC) {
      out.push(`[silence ${line.pauseAfterSec.toFixed(1)}s]`);
    }
    for (const text of markersAfterLine.get(index) ?? []) out.push(text);
  });

  const parts: ContentPart[] = [{ type: 'text', text: out.join('\n') }];
  for (const frame of frames) {
    parts.push({ type: 'text', text: `Frame ${frame.id} at ${formatClock(frame.timeSec)}` });
    parts.push({
      type: 'image_url',
      image_url: { url: `data:image/jpeg;base64,${frame.jpegBase64}`, detail: 'low' }
    });
  }
  return parts;
}

function parseCut(raw: unknown, wordCount: number): LlmWordCut | null {
  if (!raw || typeof raw !== 'object') return null;
  const candidate = raw as { from?: unknown; to?: unknown; reason?: unknown; why?: unknown };
  const from = candidate.from;
  const to = candidate.to;
  if (!Number.isInteger(from) || !Number.isInteger(to)) return null;
  if ((from as number) < 0 || (to as number) >= wordCount || (from as number) > (to as number)) {
    return null;
  }
  if (!AI_EDIT_REASONS.includes(candidate.reason as AiEditReason)) return null;
  return {
    from: from as number,
    to: to as number,
    reason: candidate.reason as AiEditReason,
    why: typeof candidate.why === 'string' ? candidate.why.trim().slice(0, MAX_WHY_CHARS) : ''
  };
}

function parseJsonObject(content: unknown): Record<string, unknown> {
  if (typeof content !== 'string') throw new Error('AI Edit response had no content');
  const parsed = JSON.parse(content) as unknown;
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw new Error('AI Edit response was not a JSON object');
  }
  return parsed as Record<string, unknown>;
}

export function parsePlanningResponse(
  content: unknown,
  wordCount: number
): { summary: string | null; cuts: LlmWordCut[] } {
  const parsed = parseJsonObject(content);
  const rawCuts = Array.isArray(parsed.cuts) ? parsed.cuts.slice(0, MAX_CUTS) : [];
  const cuts = rawCuts
    .map((raw) => parseCut(raw, wordCount))
    .filter((cut): cut is LlmWordCut => cut !== null)
    .sort((left, right) => left.from - right.from);

  const covered = new Set<number>();
  for (const cut of cuts) for (let i = cut.from; i <= cut.to; i += 1) covered.add(i);
  if (wordCount > 0 && covered.size / wordCount > AI_EDIT_LLM_MAX_CUT_SHARE) {
    throw new Error(
      `AI Edit response would cut ${Math.round((covered.size / wordCount) * 100)}% of the words`
    );
  }

  const summary =
    typeof parsed.summary === 'string' && parsed.summary.trim()
      ? parsed.summary.trim().slice(0, MAX_SUMMARY_CHARS)
      : null;
  return { summary, cuts };
}

/** Sorted, non-overlapping cuts; an overlap keeps the earlier cut's reason. */
export function normalizeWordCuts<T extends WordCut>(cuts: T[]): T[] {
  const sorted = [...cuts].sort((left, right) => left.from - right.from || right.to - left.to);
  const merged: T[] = [];
  for (const cut of sorted) {
    const last = merged[merged.length - 1];
    if (last && cut.from <= last.to) {
      if (cut.to > last.to) last.to = cut.to;
    } else {
      merged.push({ ...cut });
    }
  }
  return merged;
}

export function buildReviewContent({
  words,
  cuts,
  summary
}: {
  words: PlanWord[];
  cuts: LlmWordCut[];
  summary: string | null;
}): string {
  const cutAt = new Map<number, { id: number; cut: LlmWordCut }>();
  cuts.forEach((cut, id) => cutAt.set(cut.from, { id, cut }));

  const tokens: Array<{ text: string; breakAfter: boolean }> = [];
  for (let index = 0; index < words.length; index += 1) {
    const entry = cutAt.get(index);
    if (entry) {
      const removed = words
        .slice(entry.cut.from, entry.cut.to + 1)
        .map((word) => word.text)
        .join(' ');
      const previous = tokens[tokens.length - 1];
      const breakAfter = previous ? previous.breakAfter : false;
      if (previous) previous.breakAfter = false;
      tokens.push({
        text: `⟦C${entry.id} cut (${entry.cut.reason}): "${removed}"⟧`,
        breakAfter
      });
      index = entry.cut.to;
      continue;
    }
    tokens.push({
      text: `${index}:${words[index].text}`,
      breakAfter: SENTENCE_END.test(words[index].text)
    });
  }

  let body = '';
  tokens.forEach((token, i) => {
    body += token.text;
    if (i < tokens.length - 1) body += token.breakAfter ? '\n' : ' ';
  });
  return [`Summary: ${summary ?? '(none)'}`, '', 'Edited transcript:', body].join('\n');
}

export function parseReviewResponse(
  content: unknown,
  { cutCount, wordCount, removed }: { cutCount: number; wordCount: number; removed: Set<number> }
): { restore: number[]; cuts: LlmWordCut[] } {
  const parsed = parseJsonObject(content);
  const restore = [
    ...new Set(
      (Array.isArray(parsed.restore) ? parsed.restore : []).filter(
        (id): id is number => Number.isInteger(id) && id >= 0 && id < cutCount
      )
    )
  ].sort((left, right) => left - right);
  const cuts = (Array.isArray(parsed.cuts) ? parsed.cuts.slice(0, MAX_REVIEW_CUTS) : [])
    .map((raw) => parseCut(raw, wordCount))
    .filter((cut): cut is LlmWordCut => {
      if (!cut) return false;
      for (let i = cut.from; i <= cut.to; i += 1) if (removed.has(i)) return false;
      return true;
    });
  return { restore, cuts };
}

async function requestJson(
  systemPrompt: string,
  userContent: ContentPart[] | string,
  deps: AiEditLlmDeps
): Promise<{ content: unknown; model: string }> {
  const apiKey = (deps.apiKey ?? process.env.OPENAI_API_KEY ?? '').trim();
  if (!apiKey) throw new AiEditLlmUnavailableError();
  const model =
    (deps.model ?? process.env.OPENAI_AI_EDIT_MODEL ?? '').trim() || AI_EDIT_LLM_DEFAULT_MODEL;
  const fetchImpl = deps.fetchImpl ?? fetch;
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), deps.timeoutMs ?? AI_EDIT_LLM_TIMEOUT_MS);
  try {
    const response = await fetchImpl(OPENAI_CHAT_COMPLETIONS_URL, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${apiKey}`
      },
      body: JSON.stringify({
        model,
        response_format: { type: 'json_object' },
        messages: [
          { role: 'system', content: systemPrompt },
          { role: 'user', content: userContent }
        ]
      }),
      signal: controller.signal
    });
    if (!response.ok) {
      const detail = (await response.text().catch(() => '')).slice(0, 200);
      throw new Error(`OpenAI AI Edit request failed with status ${response.status}: ${detail}`);
    }
    const payload = (await response.json()) as {
      choices?: Array<{ message?: { content?: unknown } }>;
    };
    return { content: payload?.choices?.[0]?.message?.content, model };
  } finally {
    clearTimeout(timeout);
  }
}

function assertWordCount(words: PlanWord[]): void {
  if (!Array.isArray(words) || words.length === 0) {
    throw new Error('AI Edit needs a transcript to plan cuts');
  }
  if (words.length > AI_EDIT_LLM_MAX_WORDS) {
    throw new Error(`AI Edit supports up to ${AI_EDIT_LLM_MAX_WORDS} words per take`);
  }
}

export async function planContentCutsWithLlm(
  input: AiEditLlmPlanningInput,
  deps: AiEditLlmDeps = {}
): Promise<{ summary: string | null; cuts: LlmWordCut[]; model: string }> {
  assertWordCount(input.words);
  const { content, model } = await requestJson(
    PLANNING_SYSTEM_PROMPT,
    buildPlanningContent(input),
    deps
  );
  return { ...parsePlanningResponse(content, input.words.length), model };
}

export async function reviewContentCutsWithLlm(
  { words, cuts, summary }: { words: PlanWord[]; cuts: LlmWordCut[]; summary: string | null },
  deps: AiEditLlmDeps = {}
): Promise<{ restore: number[]; cuts: LlmWordCut[]; model: string }> {
  assertWordCount(words);
  const removed = new Set<number>();
  for (const cut of cuts) for (let i = cut.from; i <= cut.to; i += 1) removed.add(i);
  const { content, model } = await requestJson(
    REVIEW_SYSTEM_PROMPT,
    buildReviewContent({ words, cuts, summary }),
    deps
  );
  return {
    ...parseReviewResponse(content, { cutCount: cuts.length, wordCount: words.length, removed }),
    model
  };
}
