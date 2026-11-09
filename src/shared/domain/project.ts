import path from 'node:path';

import { normalizeAiEditRemovals, type AiEditRemoval } from './ai-edit';
import { normalizeScreenTransform, type ScreenTransform } from './screen-layout';

export { normalizeScreenTransform, type ScreenTransform };

export const MIN_BACKGROUND_ZOOM = 1;
export const MAX_BACKGROUND_ZOOM = 3;
export const MIN_BACKGROUND_PAN = -1;
export const MAX_BACKGROUND_PAN = 1;
export const EXPORT_AUDIO_PRESET_OFF = 'off';
export const EXPORT_AUDIO_PRESET_COMPRESSED = 'compressed';
// Rumble filter + compressor + loudness normalized to YouTube's -14 LUFS.
export const EXPORT_AUDIO_PRESET_POLISHED = 'polished';
export const EXPORT_VIDEO_PRESET_FAST = 'fast';
export const EXPORT_VIDEO_PRESET_QUALITY = 'quality';
export const DEFAULT_PIP_SIZE = 422;
export const MIN_PIP_SIZE = 64;
export const MAX_PIP_SIZE = 1920;
// Upper bound for per-recorder start-offset values (non-negative ms). Recorders
// that take longer than this to emit their first chunk are almost certainly
// broken, and accepting absurd values here would produce nonsensical ffmpeg
// trims. 10 seconds is far beyond any real startup skew between concurrent
// MediaRecorders we have observed.
export const MAX_RECORDER_START_OFFSET_MS = 10000;

export type ScreenFitMode = 'fill' | 'fit';
export type ExportAudioPreset =
  | typeof EXPORT_AUDIO_PRESET_OFF
  | typeof EXPORT_AUDIO_PRESET_COMPRESSED
  | typeof EXPORT_AUDIO_PRESET_POLISHED;
export type ExportVideoPreset =
  | typeof EXPORT_VIDEO_PRESET_FAST
  | typeof EXPORT_VIDEO_PRESET_QUALITY;

export interface Section {
  id: string;
  index: number;
  label: string;
  start: number;
  end: number;
  duration: number;
  sourceStart: number;
  sourceEnd: number;
  takeId: string | null;
  transcript: string;
  imagePath: string | null;
}

export interface Keyframe {
  time: number;
  pipX: number;
  pipY: number;
  pipVisible: boolean;
  cameraFullscreen: boolean;
  backgroundZoom: number;
  backgroundPanX: number;
  backgroundPanY: number;
  sectionId: string | null;
  autoSection: boolean;
}

export interface ProjectSettings {
  screenFitMode: ScreenFitMode;
  // Free placement of the screen recording inside the 16:9 canvas (OBS-style).
  // null keeps the legacy screenFitMode behavior.
  screenTransform: ScreenTransform | null;
  hideFromRecording: boolean;
  exportAudioPreset: ExportAudioPreset;
  exportVideoPreset: ExportVideoPreset;
  pipSize: number;
}

export type AudioSource = 'screen' | 'camera' | 'external';

/**
 * A stored speech-shaped segment in take-local recording time: either a
 * transcription utterance or a system-audio "keep" region. Sharing the shape
 * lets the section builder merge both kinds directly.
 */
export interface TakeSpeechSegment {
  start: number;
  end: number;
  text: string;
}

export interface Take {
  id: string;
  createdAt: string;
  duration: number;
  screenPath: string | null;
  cameraPath: string | null;
  audioPath: string | null;
  audioSource: AudioSource | null;
  // True when the screen webm contains a captured system/desktop audio track.
  // Independent of `audioSource` (which describes mic routing) so a single
  // take can carry both mic and system audio and the export/editor can mix.
  hasSystemAudio: boolean;
  proxyPath: string | null;
  // Smaller H.264 proxy of the camera WebM, used by the editor so playback
  // does not have to software-decode two full-resolution VP8 streams at
  // once on long recordings. Never used in export — export always reads
  // the raw camera file for fidelity.
  cameraProxyPath: string | null;
  // Per-recorder delay (ms, non-negative) between the anchor recorder's first
  // data chunk and this file's first data chunk. The anchor is whichever
  // recorder delivered data first; anchor itself is 0. Export uses these to
  // shift each file's trim window so the section windows refer to the same
  // real-world moment, not the same file-relative second, even when the
  // screen/camera/audio MediaRecorders produce their first frame at slightly
  // different wall times.
  screenStartOffsetMs: number;
  cameraStartOffsetMs: number;
  audioStartOffsetMs: number;
  // System-audio "keep" regions detected while this take recorded. Persisted
  // so Transcribe & Cut still protects audible screen sound (music, demos)
  // after an app restart, when the in-session activity map is gone.
  systemAudioSegments: TakeSpeechSegment[];
  sections: Section[];
  // Fine-grained speech utterances stored by Transcribe & Cut so bad-take
  // detection and restore can run later without re-transcribing. The removed
  // bad takes themselves are never persisted — they are derived from these
  // utterances and the current timeline sections.
  transcriptSegments: TakeSpeechSegment[];
  // Words Transcribe & Cut heard in the screen file's system audio (screen
  // demos, videos played while recording). Kept apart from the voice words so
  // bad-take detection never treats screen speech as a flubbed take; used to
  // keep that speech in cuts and to label it in the transcript panel.
  systemAudioTranscriptSegments: TakeSpeechSegment[];
  // What the last AI Edit cut and why (take-local coords). The removed rows
  // in the transcript panel are still derived from uncovered words; this
  // only labels them with a reason.
  aiEditRemovals: AiEditRemoval[];
}

export interface Timeline {
  duration: number;
  sections: Section[];
  keyframes: Keyframe[];
  selectedSectionId: string | null;
  hasCamera: boolean;
  sourceWidth: number | null;
  sourceHeight: number | null;
}

export interface ProjectData {
  id: string;
  name: string;
  createdAt: string;
  updatedAt: string;
  settings: ProjectSettings;
  takes: Take[];
  timeline: Timeline;
}

export interface RecoveryTrimSegment {
  start: number;
  end: number;
  text: string;
}

export interface RecoveryTake {
  id: string;
  createdAt: string;
  screenPath: string;
  cameraPath: string | null;
  audioPath: string | null;
  audioSource: AudioSource | null;
  hasSystemAudio: boolean;
  recordedDuration: number;
  sections: Section[];
  trimSegments: RecoveryTrimSegment[];
}

type UnknownRecord = Record<string, unknown>;
type PartialSectionInput = Partial<Section> & { text?: unknown };
type PartialKeyframeInput = Partial<Keyframe>;
type PartialTakeInput = Partial<Take> & { sections?: unknown };
type PartialSettingsInput = Partial<ProjectSettings>;
type PartialTimelineInput = Partial<Timeline>;
type PartialProjectInput = Partial<ProjectData> & {
  settings?: PartialSettingsInput;
  timeline?: PartialTimelineInput;
  takes?: unknown;
};

function isRecord(value: unknown): value is UnknownRecord {
  return typeof value === 'object' && value !== null;
}

export function createProjectId(): string {
  return `project-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
}

export function sanitizeProjectName(name: unknown): string {
  const fallback = 'Untitled Project';
  if (typeof name !== 'string') return fallback;

  const stripped = name
    .trim()
    .replace(/[<>:"/\\|?*]/g, '')
    .replace(/\s+/g, ' ')
    .slice(0, 80);
  const cleaned = Array.from(stripped)
    .filter((char) => {
      const code = char.charCodeAt(0);
      return code >= 0x20 && code !== 0x7f;
    })
    .join('');
  return cleaned || fallback;
}

export function toProjectAbsolutePath(projectFolder: string, value: unknown): string | null {
  if (typeof value !== 'string' || !value.trim()) return null;
  return path.isAbsolute(value) ? value : path.join(projectFolder, value);
}

export function toProjectRelativePath(projectFolder: string, value: unknown): string | null {
  if (typeof value !== 'string' || !value.trim()) return null;
  if (!path.isAbsolute(value)) return value;

  const relative = path.relative(projectFolder, value);
  if (!relative || relative.startsWith('..') || path.isAbsolute(relative)) {
    return value;
  }

  return relative;
}

export function normalizeSections(rawSections: unknown = []): Section[] {
  if (!Array.isArray(rawSections)) return [];
  const sorted = rawSections
    .map((rawSection, index) => {
      const section = isRecord(rawSection)
        ? (rawSection as PartialSectionInput)
        : ({} as PartialSectionInput);
      const start = Number(section.start);
      const end = Number(section.end);
      const sourceStart = Number.isFinite(Number(section.sourceStart))
        ? Number(section.sourceStart)
        : start;
      const sourceEnd = Number.isFinite(Number(section.sourceEnd))
        ? Number(section.sourceEnd)
        : end;
      const transcript = String(
        typeof section.transcript === 'string'
          ? section.transcript
          : typeof section.text === 'string'
            ? section.text
            : ''
      )
        .replace(/\s+/g, ' ')
        .trim();

      return {
        id: typeof section.id === 'string' && section.id ? section.id : `section-${index + 1}`,
        index: Number.isFinite(Number(section.index)) ? Number(section.index) : index,
        label: typeof section.label === 'string' ? section.label : `Section ${index + 1}`,
        start: Number.isFinite(start) ? start : 0,
        end: Number.isFinite(end) ? end : 0,
        duration: Number.isFinite(Number(section.duration))
          ? Number(section.duration)
          : Math.max(0, (Number.isFinite(end) ? end : 0) - (Number.isFinite(start) ? start : 0)),
        sourceStart: Number.isFinite(sourceStart) ? sourceStart : 0,
        sourceEnd: Number.isFinite(sourceEnd) ? sourceEnd : 0,
        takeId: typeof section.takeId === 'string' && section.takeId ? section.takeId : null,
        transcript,
        imagePath:
          typeof section.imagePath === 'string' && section.imagePath ? section.imagePath : null
      };
    })
    .filter((section) => section.end - section.start > 0.0001)
    .sort((left, right) => left.start - right.start);

  const seen = new Set<string>();
  let dedupCounter = 0;
  for (const section of sorted) {
    if (seen.has(section.id)) {
      dedupCounter += 1;
      section.id = `section-dedup-${dedupCounter}`;
    }
    seen.add(section.id);
  }

  return sorted;
}

export function normalizeTakeSpeechSegments(rawSegments: unknown): TakeSpeechSegment[] {
  if (!Array.isArray(rawSegments)) return [];
  return rawSegments
    .map((rawSegment) => {
      if (!isRecord(rawSegment)) return null;
      const rawStart = Number(rawSegment.start);
      const rawEnd = Number(rawSegment.end);
      if (!Number.isFinite(rawStart) || !Number.isFinite(rawEnd)) return null;
      const start = Math.max(0, rawStart);
      const end = Math.max(0, rawEnd);
      if (end - start <= 0.0001) return null;
      const text = String(typeof rawSegment.text === 'string' ? rawSegment.text : '')
        .replace(/\s+/g, ' ')
        .trim();
      return { start, end, text };
    })
    .filter((segment): segment is TakeSpeechSegment => segment !== null)
    .sort((left, right) => left.start - right.start);
}

export function normalizeBackgroundZoom(value: unknown): number {
  const zoom = Number(value);
  if (!Number.isFinite(zoom)) return MIN_BACKGROUND_ZOOM;
  return Math.max(MIN_BACKGROUND_ZOOM, Math.min(MAX_BACKGROUND_ZOOM, zoom));
}

export function normalizeBackgroundPan(value: unknown): number {
  const pan = Number(value);
  if (!Number.isFinite(pan)) return 0;
  return Math.max(MIN_BACKGROUND_PAN, Math.min(MAX_BACKGROUND_PAN, pan));
}

export function normalizeKeyframes(rawKeyframes: unknown = []): Keyframe[] {
  if (!Array.isArray(rawKeyframes)) return [];
  return rawKeyframes
    .map((rawKeyframe) => {
      const keyframe = isRecord(rawKeyframe)
        ? (rawKeyframe as PartialKeyframeInput)
        : ({} as PartialKeyframeInput);

      return {
        time: Number.isFinite(Number(keyframe.time)) ? Number(keyframe.time) : 0,
        pipX: Number.isFinite(Number(keyframe.pipX)) ? Number(keyframe.pipX) : 0,
        pipY: Number.isFinite(Number(keyframe.pipY)) ? Number(keyframe.pipY) : 0,
        pipVisible: keyframe.pipVisible !== false,
        cameraFullscreen: Boolean(keyframe.cameraFullscreen),
        backgroundZoom: normalizeBackgroundZoom(keyframe.backgroundZoom),
        backgroundPanX: normalizeBackgroundPan(keyframe.backgroundPanX),
        backgroundPanY: normalizeBackgroundPan(keyframe.backgroundPanY),
        sectionId: typeof keyframe.sectionId === 'string' ? keyframe.sectionId : null,
        autoSection: Boolean(keyframe.autoSection)
      };
    })
    .sort((left, right) => left.time - right.time);
}

export function normalizeExportAudioPreset(value: unknown): ExportAudioPreset {
  if (value === EXPORT_AUDIO_PRESET_OFF) return EXPORT_AUDIO_PRESET_OFF;
  if (value === EXPORT_AUDIO_PRESET_POLISHED) return EXPORT_AUDIO_PRESET_POLISHED;
  return EXPORT_AUDIO_PRESET_COMPRESSED;
}

export function normalizeExportVideoPreset(value: unknown): ExportVideoPreset {
  return value === EXPORT_VIDEO_PRESET_FAST
    ? EXPORT_VIDEO_PRESET_FAST
    : EXPORT_VIDEO_PRESET_QUALITY;
}

export function normalizeAudioSource(value: unknown): AudioSource | null {
  if (value === 'screen' || value === 'camera' || value === 'external') return value;
  return null;
}

export function normalizeRecorderStartOffsetMs(value: unknown): number {
  const num = Number(value);
  if (!Number.isFinite(num) || num <= 0) return 0;
  const clamped = Math.min(MAX_RECORDER_START_OFFSET_MS, num);
  return Math.round(clamped);
}

export function normalizePipSize(value: unknown): number {
  const size = Number(value);
  if (!Number.isFinite(size) || size <= 0) return DEFAULT_PIP_SIZE;
  const rounded = Math.round(size);
  return Math.max(MIN_PIP_SIZE, Math.min(MAX_PIP_SIZE, rounded));
}

export function createDefaultProject(name: unknown = 'Untitled Project'): ProjectData {
  const now = new Date().toISOString();
  return {
    id: createProjectId(),
    name: sanitizeProjectName(name),
    createdAt: now,
    updatedAt: now,
    settings: {
      screenFitMode: 'fill',
      screenTransform: null,
      hideFromRecording: true,
      exportAudioPreset: EXPORT_AUDIO_PRESET_POLISHED,
      exportVideoPreset: EXPORT_VIDEO_PRESET_QUALITY,
      pipSize: DEFAULT_PIP_SIZE
    },
    takes: [],
    timeline: {
      duration: 0,
      sections: [],
      keyframes: [],
      selectedSectionId: null,
      hasCamera: false,
      sourceWidth: null,
      sourceHeight: null
    }
  };
}

export function normalizeProjectData(rawProject: unknown, projectFolder?: string): ProjectData {
  const project = isRecord(rawProject)
    ? (rawProject as PartialProjectInput)
    : ({} as PartialProjectInput);
  const base = createDefaultProject(project.name);
  const rawSettings = isRecord(project.settings)
    ? (project.settings as PartialSettingsInput)
    : ({} as PartialSettingsInput);
  const rawTimeline = isRecord(project.timeline)
    ? (project.timeline as PartialTimelineInput)
    : ({} as PartialTimelineInput);
  const rawTakes = Array.isArray(project.takes) ? project.takes : [];
  const now = new Date().toISOString();

  return {
    id: typeof project.id === 'string' && project.id ? project.id : base.id,
    name:
      typeof project.name === 'string' && project.name.trim()
        ? sanitizeProjectName(project.name)
        : base.name,
    createdAt: typeof project.createdAt === 'string' ? project.createdAt : now,
    updatedAt: typeof project.updatedAt === 'string' ? project.updatedAt : now,
    settings: {
      screenFitMode: rawSettings.screenFitMode === 'fit' ? 'fit' : 'fill',
      screenTransform: normalizeScreenTransform(rawSettings.screenTransform),
      hideFromRecording: rawSettings.hideFromRecording !== false,
      exportAudioPreset: normalizeExportAudioPreset(rawSettings.exportAudioPreset),
      exportVideoPreset: normalizeExportVideoPreset(rawSettings.exportVideoPreset),
      pipSize: normalizePipSize(rawSettings.pipSize)
    },
    takes: rawTakes.map((rawTake, index) => {
      const take = isRecord(rawTake) ? (rawTake as PartialTakeInput) : ({} as PartialTakeInput);
      const rawTakeRecord = take as Record<string, unknown>;
      // Legacy takes predate the dedicated audio fields; the mic was always muxed
      // into the screen file, so default to that when the persisted take omits
      // audioSource. Only mark as "no audio" when the field is explicitly null.
      const hasAudioSourceField = Object.prototype.hasOwnProperty.call(
        rawTakeRecord,
        'audioSource'
      );
      const normalizedAudioSource = hasAudioSourceField
        ? normalizeAudioSource(rawTakeRecord.audioSource)
        : 'screen';

      return {
        id: typeof take.id === 'string' && take.id ? take.id : `take-${index + 1}-${Date.now()}`,
        createdAt: typeof take.createdAt === 'string' ? take.createdAt : now,
        duration: Number.isFinite(Number(take.duration)) ? Number(take.duration) : 0,
        screenPath: projectFolder
          ? toProjectAbsolutePath(projectFolder, take.screenPath)
          : typeof take.screenPath === 'string'
            ? take.screenPath
            : null,
        cameraPath: projectFolder
          ? toProjectAbsolutePath(projectFolder, take.cameraPath)
          : typeof take.cameraPath === 'string'
            ? take.cameraPath
            : null,
        audioPath: projectFolder
          ? toProjectAbsolutePath(projectFolder, rawTakeRecord.audioPath)
          : typeof rawTakeRecord.audioPath === 'string'
            ? (rawTakeRecord.audioPath as string)
            : null,
        audioSource: normalizedAudioSource,
        hasSystemAudio: rawTakeRecord.hasSystemAudio === true,
        proxyPath: projectFolder
          ? toProjectAbsolutePath(projectFolder, take.proxyPath)
          : typeof take.proxyPath === 'string'
            ? take.proxyPath
            : null,
        cameraProxyPath: projectFolder
          ? toProjectAbsolutePath(projectFolder, rawTakeRecord.cameraProxyPath)
          : typeof rawTakeRecord.cameraProxyPath === 'string'
            ? (rawTakeRecord.cameraProxyPath as string)
            : null,
        screenStartOffsetMs: normalizeRecorderStartOffsetMs(rawTakeRecord.screenStartOffsetMs),
        cameraStartOffsetMs: normalizeRecorderStartOffsetMs(rawTakeRecord.cameraStartOffsetMs),
        audioStartOffsetMs: normalizeRecorderStartOffsetMs(rawTakeRecord.audioStartOffsetMs),
        systemAudioSegments: normalizeTakeSpeechSegments(rawTakeRecord.systemAudioSegments),
        sections: normalizeSections(take.sections),
        transcriptSegments: normalizeTakeSpeechSegments(rawTakeRecord.transcriptSegments),
        systemAudioTranscriptSegments: normalizeTakeSpeechSegments(
          rawTakeRecord.systemAudioTranscriptSegments
        ),
        aiEditRemovals: normalizeAiEditRemovals(rawTakeRecord.aiEditRemovals)
      };
    }),
    timeline: {
      duration: Number.isFinite(Number(rawTimeline.duration)) ? Number(rawTimeline.duration) : 0,
      sections: normalizeSections(rawTimeline.sections).map((section) => ({
        ...section,
        imagePath: projectFolder
          ? toProjectAbsolutePath(projectFolder, section.imagePath)
          : section.imagePath
      })),
      keyframes: normalizeKeyframes(rawTimeline.keyframes),
      selectedSectionId:
        typeof rawTimeline.selectedSectionId === 'string' ? rawTimeline.selectedSectionId : null,
      hasCamera: Boolean(rawTimeline.hasCamera),
      sourceWidth: Number.isFinite(Number(rawTimeline.sourceWidth))
        ? Number(rawTimeline.sourceWidth)
        : null,
      sourceHeight: Number.isFinite(Number(rawTimeline.sourceHeight))
        ? Number(rawTimeline.sourceHeight)
        : null
    }
  };
}
