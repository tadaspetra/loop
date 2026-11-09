/**
 * Pure helpers for the on-demand "Transcribe & Cut" editor action: pick which
 * take to transcribe, locate every file that carries its audio layers, label
 * the stored transcript by layer for the transcript panel, and splice freshly
 * cut sections into the timeline in place of the take's current ones.
 */

import type { AudioSource } from '../../../shared/domain/project';
import { resolveTakeAudio } from '../../../shared/domain/take-audio';
import {
  extractSpokenWordTokens,
  normalizeTranscriptText,
  type TranscriptToken
} from '../transcript/transcript-utils';

interface TimedText {
  start: number;
  end: number;
  text: string;
}

export interface TranscribableTake {
  id?: string;
  audioSource?: AudioSource | string | null;
  audioPath?: string | null;
  cameraPath?: string | null;
  screenPath?: string | null;
  hasSystemAudio?: boolean;
  audioStartOffsetMs?: number;
  cameraStartOffsetMs?: number;
  screenStartOffsetMs?: number;
  transcriptSegments?: TimedText[] | null;
  systemAudioTranscriptSegments?: TimedText[] | null;
}

export interface TimelineSectionLike {
  id: string;
  takeId?: string | null;
}

// The media layer a stretch of transcript was heard on, named after the
// timeline layer that owns the file: the screen recording, the camera, or a
// dedicated mic file.
export type TranscriptLayer = 'screen' | 'camera' | 'mic';

// "voice" is the take's mic route (its words drive bad-take detection);
// "system" is captured screen sound, transcribed so speech in it is kept.
export type TranscriptionRole = 'voice' | 'system';

export interface TranscriptionSource {
  role: TranscriptionRole;
  layer: TranscriptLayer;
  sourcePath: string;
  offsetSec: number;
}

export interface TakeTranscriptLayer {
  role: TranscriptionRole;
  layer: TranscriptLayer;
  words: TimedText[];
}

export interface SectionLayerTranscript {
  role: TranscriptionRole;
  layer: TranscriptLayer;
  label: string;
  text: string;
}

const LAYER_LABELS: Record<TranscriptLayer, string> = {
  screen: 'Screen',
  camera: 'Camera',
  mic: 'Mic'
};

function toOffsetSec(value: unknown): number {
  const ms = Number(value);
  return Number.isFinite(ms) && ms > 0 ? ms / 1000 : 0;
}

function voiceSource(take: TranscribableTake): TranscriptionSource | null {
  const audio = resolveTakeAudio({
    screenPath: take.screenPath,
    cameraPath: take.cameraPath,
    audioPath: take.audioPath,
    audioSource: take.audioSource as AudioSource | null | undefined
  });
  if (!audio.path) return null;
  if (audio.source === 'external') {
    return {
      role: 'voice',
      layer: 'mic',
      sourcePath: audio.path,
      offsetSec: toOffsetSec(take.audioStartOffsetMs)
    };
  }
  if (audio.source === 'camera') {
    return {
      role: 'voice',
      layer: 'camera',
      sourcePath: audio.path,
      offsetSec: toOffsetSec(take.cameraStartOffsetMs)
    };
  }
  if (audio.source === 'screen') {
    return {
      role: 'voice',
      layer: 'screen',
      sourcePath: audio.path,
      offsetSec: toOffsetSec(take.screenStartOffsetMs)
    };
  }
  return null;
}

/**
 * Every finalized file that carries one of the take's audio layers, and how
 * far that file's first sample sits from the take's timeline origin. The
 * voice follows the take's mic routing (dedicated audio file, camera file, or
 * the screen file itself for screen-only imports and legacy takes); captured
 * system audio adds the screen file, unless it already is the voice source.
 */
export function resolveTranscriptionSources(
  take: TranscribableTake | null | undefined
): TranscriptionSource[] {
  if (!take || typeof take !== 'object') return [];
  const sources: TranscriptionSource[] = [];
  const voice = voiceSource(take);
  if (voice) sources.push(voice);
  if (
    take.hasSystemAudio === true &&
    voice?.layer !== 'screen' &&
    typeof take.screenPath === 'string' &&
    take.screenPath
  ) {
    sources.push({
      role: 'system',
      layer: 'screen',
      sourcePath: take.screenPath,
      offsetSec: toOffsetSec(take.screenStartOffsetMs)
    });
  }
  return sources;
}

/**
 * Spoken words from a Scribe response, shifted from file time into the
 * take's recording-time coordinates.
 */
export function toTakeLocalWords(words: TranscriptToken[], offsetSec: number): TimedText[] {
  return extractSpokenWordTokens(Array.isArray(words) ? words : [])
    .filter(
      (word) =>
        typeof word.start === 'number' &&
        Number.isFinite(word.start) &&
        typeof word.end === 'number' &&
        Number.isFinite(word.end)
    )
    .map((word) => ({
      start: (word.start as number) + offsetSec,
      end: (word.end as number) + offsetSec,
      text: normalizeTranscriptText(word.text)
    }))
    .filter((word) => word.text);
}

export function transcriptLayerLabel(layer: TranscriptLayer): string {
  return LAYER_LABELS[layer];
}

/**
 * The take's stored words grouped by the layer they were heard on, voice
 * first. Takes transcribed before system audio was transcribed only have
 * voice words, which still get the voice layer's label.
 */
export function resolveTakeTranscriptLayers(
  take: TranscribableTake | null | undefined
): TakeTranscriptLayer[] {
  if (!take || typeof take !== 'object') return [];
  const layers: TakeTranscriptLayer[] = [];
  const voiceWords = Array.isArray(take.transcriptSegments) ? take.transcriptSegments : [];
  if (voiceWords.length > 0) {
    layers.push({ role: 'voice', layer: voiceSource(take)?.layer ?? 'mic', words: voiceWords });
  }
  const systemWords = Array.isArray(take.systemAudioTranscriptSegments)
    ? take.systemAudioTranscriptSegments
    : [];
  if (systemWords.length > 0) layers.push({ role: 'system', layer: 'screen', words: systemWords });
  return layers;
}

/**
 * The transcript lines a section shows: one per layer that has words inside
 * the section's take-local source range. A word belongs to the section that
 * holds its midpoint, so a word straddling a cut is shown exactly once.
 */
export function buildSectionLayerTranscripts({
  sourceStart,
  sourceEnd,
  layers
}: {
  sourceStart: number;
  sourceEnd: number;
  layers: TakeTranscriptLayer[];
}): SectionLayerTranscript[] {
  if (!Number.isFinite(sourceStart) || !Number.isFinite(sourceEnd) || sourceEnd <= sourceStart) {
    return [];
  }
  const lines: SectionLayerTranscript[] = [];
  for (const { role, layer, words } of layers) {
    const text = normalizeTranscriptText(
      words
        .filter((word) => {
          const mid = (word.start + word.end) / 2;
          return mid >= sourceStart && mid < sourceEnd;
        })
        .map((word) => word.text)
        .join(' ')
    );
    if (text) lines.push({ role, layer, label: transcriptLayerLabel(layer), text });
  }
  return lines;
}

/**
 * The take with `takeId` in the current take list. Every project save swaps
 * in fresh take objects, so long-running actions re-resolve their take by id
 * after each await instead of writing to a reference captured before it.
 */
export function findTakeById<T extends { id?: string }>(
  takes: Array<T | null | undefined> | null | undefined,
  takeId: string
): T | null {
  if (!takeId || !Array.isArray(takes)) return null;
  return takes.find((take): take is T => !!take && take.id === takeId) ?? null;
}

/**
 * Picks the take the "Transcribe & Cut" action operates on: the selected
 * section's take when there is one, otherwise the most recently recorded take
 * that still has sections on the timeline.
 */
export function resolveTargetTakeId({
  sections,
  selectedSectionId,
  takes
}: {
  sections: TimelineSectionLike[] | null | undefined;
  selectedSectionId: string | null | undefined;
  takes: Array<{ id?: string }> | null | undefined;
}): string | null {
  const timelineSections = Array.isArray(sections) ? sections : [];
  const knownTakes = Array.isArray(takes) ? takes : [];

  if (selectedSectionId) {
    const selected = timelineSections.find((section) => section.id === selectedSectionId);
    if (selected?.takeId && knownTakes.some((take) => take.id === selected.takeId)) {
      return selected.takeId;
    }
  }

  for (let i = knownTakes.length - 1; i >= 0; i -= 1) {
    const takeId = knownTakes[i]?.id;
    if (takeId && timelineSections.some((section) => section.takeId === takeId)) {
      return takeId;
    }
  }
  return null;
}

/**
 * Replaces every timeline section belonging to a take with a new list of
 * sections, inserted where the take's first section currently sits. Returns a
 * new array; the caller re-indexes and recalculates timeline positions.
 */
export function replaceTakeSections<T extends TimelineSectionLike>(
  sections: T[] | null | undefined,
  takeId: string,
  replacements: T[]
): { sections: T[]; replacedCount: number } {
  const input = Array.isArray(sections) ? sections : [];
  const firstIndex = input.findIndex((section) => section.takeId === takeId);
  if (firstIndex < 0) {
    return { sections: [...input], replacedCount: 0 };
  }

  const result: T[] = [];
  let replacedCount = 0;
  input.forEach((section, index) => {
    if (section.takeId === takeId) {
      replacedCount += 1;
      if (index === firstIndex) result.push(...replacements);
      return;
    }
    result.push(section);
  });

  return { sections: result, replacedCount };
}
