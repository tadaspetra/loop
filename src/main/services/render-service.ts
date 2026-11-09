import path from 'node:path';

import ffmpegStatic from 'ffmpeg-static';

import { ensureDirectory, fs } from '../infra/file-system';
import {
  EXPORT_AUDIO_PRESET_COMPRESSED,
  EXPORT_AUDIO_PRESET_POLISHED,
  normalizeAudioSource,
  normalizeBackgroundPan,
  normalizeBackgroundZoom,
  normalizeExportAudioPreset,
  normalizeExportVideoPreset,
  normalizeScreenTransform,
  type AudioSource,
  type ExportAudioPreset,
  type ExportVideoPreset,
  type Keyframe,
  type ScreenFitMode
} from '../../shared/domain/project';
import type { RenderProgressUpdate } from '../../shared/electron-api';
import { chooseRenderFps, probeVideoFpsWithFfmpeg } from './fps-service';
import { runFfmpeg, type FfmpegProgress } from './ffmpeg-runner';
import { buildRebalancePanFilter, measureChannelBalance } from './audio-balance-service';
import {
  buildFilterComplex,
  buildScreenFilter,
  buildScreenPlacementChain
} from './render-filter-service';

export interface RenderSectionInput {
  takeId: string | null;
  sourceStart: number;
  sourceEnd: number;
  backgroundZoom: number;
  backgroundPanX: number;
  backgroundPanY: number;
  imagePath: string | null;
}

export interface RenderTakeInput {
  id: string;
  screenPath: string | null;
  cameraPath: string | null;
  audioPath?: string | null;
  audioSource?: AudioSource | null;
  // True when the screen webm contains a captured system-audio track. Mixed
  // with the mic track (when present) via ffmpeg amix during export.
  hasSystemAudio?: boolean;
  // Per-recorder delay (ms, non-negative) between this take's anchor
  // (earliest) recorder first data chunk and this specific file's first data
  // chunk. Applied as a trim-window shift per source so the same section
  // window in the export refers to the same real-world moment on every file.
  screenStartOffsetMs?: number;
  cameraStartOffsetMs?: number;
  audioStartOffsetMs?: number;
}

export interface RenderCompositeOptions {
  takes?: RenderTakeInput[];
  sections?: unknown[];
  keyframes?: Keyframe[];
  pipSize?: number;
  screenFitMode?: ScreenFitMode;
  // Free placement of the screen recording inside the 16:9 canvas; overrides
  // screenFitMode when set. Normalized via normalizeScreenTransform.
  screenTransform?: unknown;
  exportAudioPreset?: ExportAudioPreset;
  exportVideoPreset?: ExportVideoPreset;
  sourceWidth?: number;
  sourceHeight?: number;
  outputFolder?: string;
  // Optional explicit output path. When set, the given path is used as-is
  // (no recording-${now}-edited.mp4 auto-naming). Useful for deterministic
  // paths like the background preview render that is keyed by timeline hash.
  outputPath?: string;
}

export interface RenderCompositeDeps {
  probeVideoFpsWithFfmpeg?: typeof probeVideoFpsWithFfmpeg;
  runFfmpeg?: typeof runFfmpeg;
  ffmpegPath?: string | null;
  now?: () => number;
  onProgress?: (progress: RenderProgressUpdate) => void;
  signal?: AbortSignal;
}

const MAX_OVERLAY_FILTER_LENGTH = 100000;

interface RenderVideoConfig {
  maxWidth: number;
  maxHeight: number;
  minWidth: number;
  minHeight: number;
  crf: string;
  preset: string;
  pixelFormat: string;
  audioBitrate: string;
}

const QUALITY_RENDER_CONFIG: RenderVideoConfig = {
  maxWidth: 2560,
  maxHeight: 1440,
  minWidth: 1920,
  minHeight: 1080,
  crf: '8',
  preset: 'slow',
  pixelFormat: 'yuv420p',
  audioBitrate: '192k'
};

const FAST_RENDER_CONFIG: RenderVideoConfig = {
  maxWidth: 1280,
  maxHeight: 720,
  minWidth: 2,
  minHeight: 2,
  crf: '24',
  preset: 'veryfast',
  pixelFormat: 'yuv420p',
  audioBitrate: '128k'
};

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null;
}

function roundDownToEven(value: number): number {
  const rounded = Math.floor(value);
  if (rounded <= 2) return 2;
  return rounded % 2 === 0 ? rounded : rounded - 1;
}

function getRenderVideoConfig(exportVideoPreset: ExportVideoPreset): RenderVideoConfig {
  return exportVideoPreset === 'fast' ? FAST_RENDER_CONFIG : QUALITY_RENDER_CONFIG;
}

export function deriveRenderCanvasSize(
  sourceWidth: number,
  sourceHeight: number,
  exportVideoPreset: ExportVideoPreset = 'quality'
) {
  const config = getRenderVideoConfig(exportVideoPreset);
  const normalizedWidth = Number(sourceWidth);
  const normalizedHeight = Number(sourceHeight);
  if (
    !Number.isFinite(normalizedWidth) ||
    !Number.isFinite(normalizedHeight) ||
    normalizedWidth <= 0 ||
    normalizedHeight <= 0
  ) {
    return { canvasW: config.minWidth, canvasH: config.minHeight };
  }

  const boundedWidth = roundDownToEven(Math.min(normalizedWidth, config.maxWidth));
  const boundedHeight = roundDownToEven(Math.min(normalizedHeight, config.maxHeight));
  if (boundedWidth < config.minWidth || boundedHeight < config.minHeight) {
    return { canvasW: config.minWidth, canvasH: config.minHeight };
  }

  const fitHeight = roundDownToEven((boundedWidth * 9) / 16);
  const fitWidth = roundDownToEven((boundedHeight * 16) / 9);
  const candidates = [
    fitHeight <= boundedHeight ? { canvasW: boundedWidth, canvasH: fitHeight } : null,
    fitWidth <= boundedWidth ? { canvasW: fitWidth, canvasH: boundedHeight } : null
  ].filter((candidate): candidate is { canvasW: number; canvasH: number } => Boolean(candidate));

  const bestFit = candidates.reduce<{ canvasW: number; canvasH: number } | null>(
    (best, candidate) => {
      if (!best) return candidate;
      return candidate.canvasW * candidate.canvasH > best.canvasW * best.canvasH ? candidate : best;
    },
    null
  );

  if (!bestFit || bestFit.canvasW < config.minWidth || bestFit.canvasH < config.minHeight) {
    return { canvasW: config.minWidth, canvasH: config.minHeight };
  }

  return bestFit;
}

export function normalizeSectionInput(rawSections: unknown): RenderSectionInput[] {
  const sections = Array.isArray(rawSections) ? rawSections : [];
  return sections
    .map((rawSection) => {
      if (!isRecord(rawSection)) return null;
      const sourceStart = Number(rawSection.sourceStart);
      const sourceEnd = Number(rawSection.sourceEnd);
      if (
        !Number.isFinite(sourceStart) ||
        !Number.isFinite(sourceEnd) ||
        sourceEnd <= sourceStart
      ) {
        return null;
      }
      return {
        takeId: typeof rawSection.takeId === 'string' ? rawSection.takeId : null,
        sourceStart,
        sourceEnd,
        backgroundZoom: normalizeBackgroundZoom(rawSection.backgroundZoom),
        backgroundPanX: normalizeBackgroundPan(rawSection.backgroundPanX),
        backgroundPanY: normalizeBackgroundPan(rawSection.backgroundPanY),
        imagePath:
          typeof rawSection.imagePath === 'string' && rawSection.imagePath
            ? rawSection.imagePath
            : null
      };
    })
    .filter((section): section is RenderSectionInput => Boolean(section));
}

export function assertFilePath(filePath: string | null, label: string): asserts filePath is string {
  if (typeof filePath !== 'string' || !filePath.trim()) {
    throw new Error(`Missing ${label} path`);
  }
  if (!fs.existsSync(filePath)) {
    throw new Error(`${label} file not found: ${filePath}`);
  }
}

function buildExportAudioLabel(exportAudioPreset: ExportAudioPreset): string {
  if (
    exportAudioPreset !== EXPORT_AUDIO_PRESET_COMPRESSED &&
    exportAudioPreset !== EXPORT_AUDIO_PRESET_POLISHED
  ) {
    return 'audio_out';
  }

  // Keep the first preset conservative so dialog remains natural while peaks get leveled.
  return 'audio_final';
}

const COMPRESSOR_FILTER = 'acompressor=threshold=0.125:ratio=3:attack=20:release=250:makeup=1.5';

// Polished: a rumble high-pass, the same gentle compressor, then loudness
// normalized to YouTube's -14 LUFS with a -1.5 dBTP ceiling.
export const POLISHED_LOUDNESS = { I: -14, TP: -1.5, LRA: 11 } as const;
const POLISHED_PRE_CHAIN = `highpass=f=80,${COMPRESSOR_FILTER}`;
const LOUDNORM_TARGET = `loudnorm=I=${POLISHED_LOUDNESS.I}:TP=${POLISHED_LOUDNESS.TP}:LRA=${POLISHED_LOUDNESS.LRA}`;

export interface LoudnormMeasurement {
  inputI: string;
  inputTp: string;
  inputLra: string;
  inputThresh: string;
  targetOffset: string;
}

/**
 * Reads loudnorm's first-pass JSON from ffmpeg stderr. Values are kept as
 * the strings ffmpeg printed (already two-decimal), and rejected unless
 * every one is a finite number — silent input reports "-inf", which cannot
 * drive a linear second pass.
 */
export function parseLoudnormMeasurement(stderr: unknown): LoudnormMeasurement | null {
  if (typeof stderr !== 'string') return null;
  const start = stderr.lastIndexOf('{');
  const end = stderr.lastIndexOf('}');
  if (start < 0 || end <= start) return null;
  let parsed: Record<string, unknown>;
  try {
    parsed = JSON.parse(stderr.slice(start, end + 1)) as Record<string, unknown>;
  } catch {
    return null;
  }
  const pick = (key: string): string | null => {
    const value = parsed[key];
    if (typeof value !== 'string' || !/^-?\d+(\.\d+)?$/.test(value.trim())) return null;
    return value.trim();
  };
  const inputI = pick('input_i');
  const inputTp = pick('input_tp');
  const inputLra = pick('input_lra');
  const inputThresh = pick('input_thresh');
  const targetOffset = pick('target_offset');
  if (!inputI || !inputTp || !inputLra || !inputThresh || !targetOffset) return null;
  return { inputI, inputTp, inputLra, inputThresh, targetOffset };
}

export function buildPolishedMeasureFilter(): string {
  return `${POLISHED_PRE_CHAIN},${LOUDNORM_TARGET}:print_format=json`;
}

export function buildPolishedAudioFilter(measurement: LoudnormMeasurement | null): string {
  const loudnorm = measurement
    ? `${LOUDNORM_TARGET}:measured_I=${measurement.inputI}:measured_TP=${measurement.inputTp}:measured_LRA=${measurement.inputLra}:measured_thresh=${measurement.inputThresh}:offset=${measurement.targetOffset}:linear=true`
    : LOUDNORM_TARGET;
  // loudnorm upsamples internally; bring the result back to 48 kHz. The
  // aformat pin keeps the source's mono/stereo layout: without it ffmpeg 6.0
  // cannot negotiate a channel layout between aresample and the AAC encoder
  // and the whole render fails ("Cannot select channel layout").
  return `${POLISHED_PRE_CHAIN},${loudnorm},aresample=48000,aformat=channel_layouts=mono|stereo`;
}

/**
 * Compute a shifted trim window plus the amount of start/stop padding
 * required to hit the desired output duration. Positive `shiftSec` means
 * sample the source later (start/end pushed forward); negative means sample
 * earlier, which may require padding the clipped prefix with clones/silence.
 *
 * The output invariants:
 * - The trim window is always within the source's valid time (>= 0).
 * - `startPad + (sampleEnd - sampleStart) + stopPad == sectionEnd - sectionStart`,
 *   so a downstream `trim=duration=${sectionEnd - sectionStart}` always yields
 *   the exact section length even when the source was short of the window.
 */
export interface ShiftedTrimWindow {
  sampleStart: number;
  sampleEnd: number;
  startPad: number;
  stopPad: number;
  duration: number;
}

export function computeShiftedTrimWindow(
  sectionStart: number,
  sectionEnd: number,
  shiftSec: number
): ShiftedTrimWindow {
  const duration = Math.max(0, sectionEnd - sectionStart);
  const shift = Number.isFinite(shiftSec) ? shiftSec : 0;
  const effectiveStart = sectionStart + shift;
  const effectiveEnd = sectionEnd + shift;
  const sampleStart = Math.max(0, effectiveStart);
  const sampleEnd = Math.max(sampleStart + 0.001, Math.max(0, effectiveEnd));
  const startPad = Math.max(0, -effectiveStart);
  // stopPad keeps the downstream `trim=duration` honest when the source
  // doesn't extend far enough into the shifted window (e.g. positive shift
  // past file end). For a shift ≥ 0, the potential shortfall is exactly
  // `shift` seconds; for a negative shift, no stop padding is needed.
  const stopPad = Math.max(0, shift);
  return { sampleStart, sampleEnd, startPad, stopPad, duration };
}

function hasMeaningfulShift(shiftSec: number): boolean {
  return Number.isFinite(shiftSec) && Math.abs(shiftSec) >= 0.0005;
}

function buildShiftedVideoTrim(
  inputLabel: string,
  sectionStart: number,
  sectionEnd: number,
  shiftSec: number,
  targetFps: number,
  outputLabel: string,
  tailFilter: string
): string {
  const suffix = tailFilter ? `,${tailFilter}` : '';
  // CFR-normalize the input BEFORE trim. This is critical for sources that
  // contain large VFR gaps (e.g. desktop capture via getDisplayMedia only
  // emits frames when the screen content changes — static-screen stretches
  // show up as multi-second PTS gaps). Running `trim,setpts=PTS-STARTPTS`
  // on such a source and THEN `fps=N` produced ~2% per-section duration
  // overshoot (~780 ms on a 40-second section) because the fps filter's
  // output timing gets confused once setpts has discarded the original
  // PTS anchor and only gap-frames remain. Moving `fps=N` to BEFORE the
  // trim gives the fps filter the original PTS to resample against, so
  // each section contributes exactly its declared `end - start` seconds
  // of video. Audio stays sample-accurate via atrim, and post-concat
  // CFR normalization is no longer needed.
  const fpsPrefix = `fps=${targetFps}`;
  if (!hasMeaningfulShift(shiftSec)) {
    return `${inputLabel}${fpsPrefix},trim=start=${sectionStart.toFixed(3)}:end=${sectionEnd.toFixed(3)},setpts=PTS-STARTPTS${suffix}${outputLabel}`;
  }
  // For a meaningful shift, we still need tpad + trim=duration so the
  // shifted window can clone-pad across the source boundary it would
  // otherwise fall off. This path is only taken when recorder-start
  // offsets are non-trivial.
  const { sampleStart, sampleEnd, startPad, stopPad, duration } = computeShiftedTrimWindow(
    sectionStart,
    sectionEnd,
    shiftSec
  );
  return `${inputLabel}${fpsPrefix},trim=start=${sampleStart.toFixed(3)}:end=${sampleEnd.toFixed(3)},setpts=PTS-STARTPTS,tpad=start_mode=clone:start_duration=${startPad.toFixed(3)}:stop_mode=clone:stop_duration=${stopPad.toFixed(3)},trim=duration=${duration.toFixed(3)},setpts=PTS-STARTPTS${suffix}${outputLabel}`;
}

function buildShiftedAudioTrim(
  inputLabel: string,
  sectionStart: number,
  sectionEnd: number,
  shiftSec: number,
  outputLabel: string,
  rebalanceFilter: string | null = null
): string {
  // A one-sided-stereo rebalance (pan) runs FIRST, before any timing filter:
  // it only remixes channels, so the sample-accurate trim windows and the
  // drift-clamping adelay/apad/atrim=duration chain below stay byte-identical.
  const rebalancePrefix = rebalanceFilter ? `${rebalanceFilter},` : '';
  // Plain `atrim=X:Y,asetpts=PTS-STARTPTS` is sample-accurate and matches
  // the plain-trim video path exactly. Adding `apad + atrim=duration` here
  // (or introducing any other "safety" tail pad) only makes sense when
  // there is a meaningful shift that could push the window past the source
  // tail — in the common unshifted case it is pure overhead and, worse,
  // must be kept in lockstep with the video-side padding or the export
  // drifts audio against video per section.
  if (!hasMeaningfulShift(shiftSec)) {
    return `${inputLabel}${rebalancePrefix}atrim=start=${sectionStart.toFixed(3)}:end=${sectionEnd.toFixed(3)},asetpts=PTS-STARTPTS${outputLabel}`;
  }
  const { sampleStart, sampleEnd, startPad, stopPad, duration } = computeShiftedTrimWindow(
    sectionStart,
    sectionEnd,
    shiftSec
  );
  const filters: string[] = [
    `atrim=start=${sampleStart.toFixed(3)}:end=${sampleEnd.toFixed(3)}`,
    'asetpts=PTS-STARTPTS'
  ];
  // Prepend silence when the shifted window starts before t=0 in the source.
  if (startPad > 0) {
    const startPadMs = Math.round(startPad * 1000);
    filters.push(`adelay=${startPadMs}|${startPadMs}`);
  }
  // Pad end with silence so the final atrim=duration can hit the exact
  // section length even when the shifted window runs past the source's
  // tail.
  if (stopPad > 0) {
    filters.push(`apad=pad_dur=${stopPad.toFixed(3)}`);
  }
  filters.push(`atrim=duration=${duration.toFixed(3)}`);
  filters.push('asetpts=PTS-STARTPTS');
  return `${inputLabel}${rebalancePrefix}${filters.join(',')}${outputLabel}`;
}

/**
 * Resolve which ffmpeg input owns the mic for a take, with the same fallback
 * behavior the audio chains have always had: legacy takes read the screen
 * file, and a missing camera/external input degrades to the screen track.
 */
function resolveMicInput(plan: TakeInputPlan): { inputIdx: number; startOffsetMs: number } {
  if (plan.audioSource === 'camera' && plan.cameraIdx >= 0) {
    return { inputIdx: plan.cameraIdx, startOffsetMs: plan.cameraStartOffsetMs };
  }
  if (plan.audioSource === 'external' && plan.audioIdx >= 0) {
    return { inputIdx: plan.audioIdx, startOffsetMs: plan.audioStartOffsetMs };
  }
  return { inputIdx: plan.screenIdx, startOffsetMs: plan.screenStartOffsetMs };
}

/**
 * Returns the ffmpeg filter chain that trims the camera input for a single
 * section, shifting the source window by the auto-measured recorder start
 * skew.
 *
 * Sign convention: `cameraStartOffsetMs` is how much later than the anchor
 * recorder the camera produced its first chunk. Positive means camera
 * content is delayed relative to the anchor, so we sample it EARLIER to
 * re-align.
 */
export function buildCameraTrimFilter(
  cameraIdx: number,
  section: RenderSectionInput,
  targetFps: number,
  index: number,
  cameraStartOffsetMs = 0
): string {
  const autoOffsetSec = Math.max(0, Number(cameraStartOffsetMs) || 0) / 1000;
  const shiftSec = -autoOffsetSec;
  return buildShiftedVideoTrim(
    `[${cameraIdx}:v]`,
    Number(section.sourceStart),
    Number(section.sourceEnd),
    shiftSec,
    targetFps,
    `[cv${index}]`,
    ''
  );
}

interface TakeInputPlan {
  screenIdx: number;
  cameraIdx: number;
  audioIdx: number;
  audioSource: AudioSource;
  hasSystemAudio: boolean;
  screenStartOffsetMs: number;
  cameraStartOffsetMs: number;
  audioStartOffsetMs: number;
}

interface TakePlanEntry {
  screenPath: string | null;
  cameraPath: string | null;
  audioPath: string | null;
  audioSource: AudioSource;
  hasSystemAudio: boolean;
  screenStartOffsetMs: number;
  cameraStartOffsetMs: number;
  audioStartOffsetMs: number;
}

function buildInputPlan(
  sections: RenderSectionInput[],
  takeMap: Map<string, TakePlanEntry>,
  hasCamera: boolean
) {
  const fpsProbePaths = new Set<string>();
  const sectionInputs: Array<TakeInputPlan & { imageIdx: number }> = [];
  const args = ['-progress', 'pipe:1', '-nostats'];
  const takeInputs = new Map<string, TakeInputPlan>();
  const inputPathByIdx = new Map<number, string>();
  let inputIndex = 0;

  for (const section of sections) {
    const takeId = section.takeId;
    if (!takeId) throw new Error('Section is missing takeId');
    const take = takeMap.get(takeId);
    if (!take) throw new Error(`Take ${takeId} not found`);

    let inputPlan = takeInputs.get(takeId);
    if (!inputPlan) {
      assertFilePath(take.screenPath, 'Screen');
      args.push('-fflags', '+genpts', '-i', take.screenPath);
      fpsProbePaths.add(take.screenPath);

      const screenIdx = inputIndex;
      inputPathByIdx.set(screenIdx, take.screenPath);
      inputIndex += 1;

      // Camera input is added whenever the camera file is referenced for
      // video (hasCamera) OR when the camera file owns this take's audio
      // track (audioSource='camera'). Otherwise an audio-on-camera recording
      // would lose its mic if the user had no keyframe toggling the PiP on.
      const needsCameraForVideo = hasCamera && !!take.cameraPath;
      const needsCameraForAudio = take.audioSource === 'camera' && !!take.cameraPath;
      let cameraIdx = -1;
      if (needsCameraForVideo || needsCameraForAudio) {
        assertFilePath(take.cameraPath, 'Camera');
        args.push('-fflags', '+genpts', '-i', take.cameraPath as string);
        fpsProbePaths.add(take.cameraPath as string);
        cameraIdx = inputIndex;
        inputPathByIdx.set(cameraIdx, take.cameraPath as string);
        inputIndex += 1;
      }

      let audioIdx = -1;
      if (take.audioSource === 'external' && take.audioPath) {
        assertFilePath(take.audioPath, 'Audio');
        args.push('-fflags', '+genpts', '-i', take.audioPath);
        audioIdx = inputIndex;
        inputPathByIdx.set(audioIdx, take.audioPath);
        inputIndex += 1;
      }

      inputPlan = {
        screenIdx,
        cameraIdx,
        audioIdx,
        audioSource: take.audioSource,
        hasSystemAudio: take.hasSystemAudio,
        screenStartOffsetMs: take.screenStartOffsetMs,
        cameraStartOffsetMs: take.cameraStartOffsetMs,
        audioStartOffsetMs: take.audioStartOffsetMs
      };
      takeInputs.set(takeId, inputPlan);
    }

    let imageIdx = -1;
    if (section.imagePath) {
      assertFilePath(section.imagePath, 'Image');
      const duration = (section.sourceEnd - section.sourceStart).toFixed(3);
      args.push('-loop', '1', '-framerate', '30', '-t', duration, '-i', section.imagePath);
      imageIdx = inputIndex;
      inputIndex += 1;
    }

    sectionInputs.push({ ...inputPlan, imageIdx });
  }

  return {
    args,
    fpsProbePaths,
    sectionInputs,
    inputPathByIdx
  };
}

function buildOutputArgs(
  targetFps: number,
  outputPath: string,
  exportVideoPreset: ExportVideoPreset
): string[] {
  const config = getRenderVideoConfig(exportVideoPreset);
  return [
    '-fps_mode',
    'cfr',
    '-c:v',
    'libx264',
    '-crf',
    config.crf,
    '-preset',
    config.preset,
    '-g',
    String(targetFps * 2),
    '-pix_fmt',
    config.pixelFormat,
    '-c:a',
    'aac',
    '-b:a',
    config.audioBitrate,
    '-y',
    outputPath
  ];
}

function getTotalDurationSec(sections: RenderSectionInput[]): number {
  return sections.reduce(
    (total, section) => total + Math.max(0, section.sourceEnd - section.sourceStart),
    0
  );
}

function assertOverlayFilterSize(filter: string): void {
  if (filter.length <= MAX_OVERLAY_FILTER_LENGTH) return;
  throw new Error(
    'Render filter is too complex for ffmpeg. Reduce camera layout changes and try again.'
  );
}

function buildRenderProgressUpdate(
  progress: FfmpegProgress | null,
  totalDurationSec: number
): RenderProgressUpdate | null {
  if (!progress || typeof progress !== 'object') return null;

  const outTimeSec = Number(progress.outTimeSec);
  const hasOutTime = Number.isFinite(outTimeSec) && outTimeSec >= 0;
  const clampedPercent =
    hasOutTime && totalDurationSec > 0
      ? Math.max(0, Math.min(1, outTimeSec / totalDurationSec))
      : null;

  if (progress.status === 'end') {
    return {
      phase: 'finalizing',
      percent: 1,
      status: 'Finalizing export...',
      outTimeSec: hasOutTime ? outTimeSec : totalDurationSec,
      durationSec: totalDurationSec,
      frame: progress.frame ?? null,
      speed: progress.speed ?? null
    };
  }

  return {
    phase: 'rendering',
    percent: clampedPercent,
    status:
      clampedPercent === null ? 'Rendering...' : `Rendering ${Math.round(clampedPercent * 100)}%`,
    outTimeSec: hasOutTime ? outTimeSec : null,
    durationSec: totalDurationSec,
    frame: progress.frame ?? null,
    speed: progress.speed ?? null
  };
}

/**
 * First loudness pass for the polished preset: the same per-section audio
 * chains, concatenated without video, through the polished chain into
 * loudnorm's analyser. Audio-only, so it costs a fraction of the render.
 * Any failure falls back to single-pass normalization.
 */
async function measureEditedLoudness({
  inputArgs,
  audioFilterParts,
  sectionCount,
  ffmpegPath,
  runFfmpegProcess,
  signal,
  onProgress
}: {
  inputArgs: string[];
  audioFilterParts: string[];
  sectionCount: number;
  ffmpegPath: string;
  runFfmpegProcess: typeof runFfmpeg;
  signal?: AbortSignal;
  onProgress: ((update: RenderProgressUpdate) => void) | null;
}): Promise<LoudnormMeasurement | null> {
  onProgress?.({ phase: 'analyzing', percent: 0, status: 'Measuring loudness...' });
  const labels = Array.from({ length: sectionCount }, (_, index) => `[sa${index}]`).join('');
  const graph = [
    ...audioFilterParts,
    `${labels}concat=n=${sectionCount}:v=0:a=1[audio_out]`,
    `[audio_out]${buildPolishedMeasureFilter()}[audio_measure]`
  ].join(';');
  try {
    const { stderr } = await runFfmpegProcess({
      ffmpegPath,
      args: [...inputArgs, '-filter_complex', graph, '-map', '[audio_measure]', '-f', 'null', '-'],
      signal
    });
    const measurement = parseLoudnormMeasurement(stderr);
    if (!measurement) console.warn('[render-composite] Loudness measurement unreadable; single pass');
    return measurement;
  } catch (error) {
    if (signal?.aborted) throw error;
    console.warn('[render-composite] Loudness measurement failed; single pass:', error);
    return null;
  }
}

export async function renderComposite(
  opts: RenderCompositeOptions = {},
  deps: RenderCompositeDeps = {}
): Promise<string> {
  const takes = Array.isArray(opts.takes) ? opts.takes : [];
  const sections = normalizeSectionInput(opts.sections);
  const keyframes = Array.isArray(opts.keyframes) ? opts.keyframes : [];
  const pipSize = Number.isFinite(Number(opts.pipSize)) ? Number(opts.pipSize) : 422;
  const screenFitMode = opts.screenFitMode === 'fit' ? 'fit' : 'fill';
  const screenTransform = normalizeScreenTransform(opts.screenTransform);
  const exportAudioPreset = normalizeExportAudioPreset(opts.exportAudioPreset);
  const exportVideoPreset = normalizeExportVideoPreset(opts.exportVideoPreset);
  const sourceWidth = Number.isFinite(Number(opts.sourceWidth)) ? Number(opts.sourceWidth) : 1920;
  const sourceHeight = Number.isFinite(Number(opts.sourceHeight))
    ? Number(opts.sourceHeight)
    : 1080;
  const outputFolder = typeof opts.outputFolder === 'string' ? opts.outputFolder : '';

  const probeFps = deps.probeVideoFpsWithFfmpeg || probeVideoFpsWithFfmpeg;
  const runFfmpegProcess = deps.runFfmpeg || runFfmpeg;
  const ffmpegPath = deps.ffmpegPath ?? ffmpegStatic;
  const now = typeof deps.now === 'function' ? deps.now : Date.now;
  const onProgress = typeof deps.onProgress === 'function' ? deps.onProgress : null;

  const explicitOutputPath = typeof opts.outputPath === 'string' ? opts.outputPath : '';
  if (!outputFolder && !explicitOutputPath) throw new Error('Missing output folder');
  if (sections.length === 0) throw new Error('No sections to render');

  const targetFolder = explicitOutputPath ? path.dirname(explicitOutputPath) : outputFolder;
  ensureDirectory(targetFolder);

  if (!ffmpegPath) throw new Error('ffmpeg-static is unavailable on this platform');

  const outputPath = explicitOutputPath
    ? explicitOutputPath
    : path.join(outputFolder, `recording-${now()}-edited.mp4`);
  const { canvasW, canvasH } = deriveRenderCanvasSize(sourceWidth, sourceHeight, exportVideoPreset);

  const takeMap = new Map<string, TakePlanEntry>();
  for (const take of takes) {
    if (!take || typeof take.id !== 'string' || !take.id) continue;
    // Default missing/invalid audioSource to 'screen' so legacy takes (mic
    // muxed into the screen file) keep exporting correctly after the audio
    // routing change. Older recordings that never captured a mic also fall
    // back to 'screen' here; the ffmpeg filter graph stays uniform because
    // [screenIdx:a] has always been referenced unconditionally.
    const audioSource: AudioSource = normalizeAudioSource(take.audioSource) ?? 'screen';
    const screenStartOffsetMs = Math.max(0, Number(take.screenStartOffsetMs) || 0);
    const cameraStartOffsetMs = Math.max(0, Number(take.cameraStartOffsetMs) || 0);
    const audioStartOffsetMs = Math.max(0, Number(take.audioStartOffsetMs) || 0);
    takeMap.set(take.id, {
      screenPath: take.screenPath,
      cameraPath: take.cameraPath,
      audioPath: take.audioPath ?? null,
      audioSource,
      // If the screen file's system audio track also carries the mic (legacy
      // takes where audioSource === 'screen'), we already pull audio from
      // screen — there's no second stream to mix. Only mark hasSystemAudio
      // as an additional track when the mic lives elsewhere.
      hasSystemAudio: take.hasSystemAudio === true && audioSource !== 'screen',
      screenStartOffsetMs,
      cameraStartOffsetMs,
      audioStartOffsetMs
    });
  }

  const hasCamera = keyframes.some((keyframe) => keyframe.pipVisible || keyframe.cameraFullscreen);
  const { args, fpsProbePaths, sectionInputs, inputPathByIdx } = buildInputPlan(
    sections,
    takeMap,
    hasCamera
  );
  const totalDurationSec = getTotalDurationSec(sections);

  const fpsProbeResults = await Promise.all(
    Array.from(fpsProbePaths).map(async (filePath) => ({
      filePath,
      fps: await probeFps(ffmpegPath, filePath)
    }))
  );

  const targetFps = chooseRenderFps(
    fpsProbeResults.map((result) => result.fps),
    hasCamera
  );

  console.log(
    '[render-composite] FPS selection:',
    fpsProbeResults.map((result) => ({
      file: path.basename(result.filePath),
      fps: result.fps ? Number(result.fps.toFixed(3)) : null
    })),
    'targetFps=',
    targetFps
  );

  // One-sided stereo mic captures (signal on one channel of a stereo
  // interface recording) would render quiet and panned to one ear. Probe each
  // audio-carrying input file once and prepend a pan rebalance to every audio
  // chain that reads it; a failed probe simply leaves that file untouched.
  const audioInputIdxs = new Set<number>();
  for (const plan of sectionInputs) {
    audioInputIdxs.add(resolveMicInput(plan).inputIdx);
    if (plan.hasSystemAudio) audioInputIdxs.add(plan.screenIdx);
  }
  const panFilterByInputIdx = new Map<number, string | null>();
  const panFilterByPath = new Map<string, string | null>();
  for (const inputIdx of audioInputIdxs) {
    const inputPath = inputPathByIdx.get(inputIdx);
    if (!inputPath) continue;
    if (!panFilterByPath.has(inputPath)) {
      const balance = await measureChannelBalance({
        ffmpegPath,
        inputPath,
        runFfmpegProcess,
        signal: deps.signal
      });
      panFilterByPath.set(inputPath, buildRebalancePanFilter(balance));
    }
    panFilterByInputIdx.set(inputIdx, panFilterByPath.get(inputPath) ?? null);
  }

  const hasImageSections = sections.some((s) => s.imagePath);
  const filterParts: string[] = [];
  // Audio chains are also kept on their own so the polished preset can
  // replay just the edited audio to measure its loudness.
  const audioFilterParts: string[] = [];
  const pushAudio = (part: string) => {
    filterParts.push(part);
    audioFilterParts.push(part);
  };

  for (let index = 0; index < sections.length; index += 1) {
    const section = sections[index];
    const { screenIdx, imageIdx, screenStartOffsetMs } = sectionInputs[index];
    const sectionStart = Number(section.sourceStart);
    const sectionEnd = Number(section.sourceEnd);

    // Screen video trim — for ordinary video sections we shift the source
    // window by (-screenStartOffsetMs) so the trim refers to the same
    // real-world moment as other sources in this take. Each section's
    // filter chain runs `fps=targetFps` on the source BEFORE trim so the
    // trim operates on a CFR stream; that's what keeps multi-section
    // exports byte-accurate even when the screen source is VFR with large
    // gaps from static-screen capture (see buildShiftedVideoTrim comment
    // for the drift mechanism we're avoiding).
    const screenShiftSec = -screenStartOffsetMs / 1000;
    // When a screen transform is set, every section (video or image) is
    // normalized to the canvas with the same free placement chain before
    // concat; the shared screen filter then no-ops its own base scaling so
    // the placement is not applied twice.
    const sectionPlacementChain = buildScreenPlacementChain(
      sourceWidth,
      sourceHeight,
      canvasW,
      canvasH,
      screenTransform
    );
    if (imageIdx >= 0) {
      const imageScale =
        sectionPlacementChain ??
        (screenFitMode === 'fill'
          ? `scale=${canvasW}:${canvasH}:flags=lanczos:force_original_aspect_ratio=increase,crop=${canvasW}:${canvasH}`
          : `scale=${canvasW}:${canvasH}:flags=lanczos:force_original_aspect_ratio=decrease,pad=${canvasW}:${canvasH}:(ow-iw)/2:(oh-ih)/2:black`);
      filterParts.push(
        `[${imageIdx}:v]${imageScale},format=yuv420p,setpts=PTS-STARTPTS,setsar=1[sv${index}]`
      );
    } else if (hasImageSections) {
      const tail = `${
        sectionPlacementChain ??
        `scale=${canvasW}:${canvasH}:flags=lanczos:force_original_aspect_ratio=increase,crop=${canvasW}:${canvasH}`
      },setsar=1`;
      filterParts.push(
        buildShiftedVideoTrim(
          `[${screenIdx}:v]`,
          sectionStart,
          sectionEnd,
          screenShiftSec,
          targetFps,
          `[sv${index}]`,
          tail
        )
      );
    } else {
      filterParts.push(
        buildShiftedVideoTrim(
          `[${screenIdx}:v]`,
          sectionStart,
          sectionEnd,
          screenShiftSec,
          targetFps,
          `[sv${index}]`,
          'setsar=1'
        )
      );
    }
    // Pull audio from whichever input actually owns the mic for this take.
    // Legacy takes report 'screen' and behave exactly like before; new takes
    // with a camera report 'camera'; screen-only takes with a mic report
    // 'external' and have a dedicated audio input.
    const { inputIdx: micInputIdx, startOffsetMs: micStartOffsetMs } = resolveMicInput(
      sectionInputs[index]
    );
    const micShiftSec = -micStartOffsetMs / 1000;
    const systemAudioShiftSec = -screenStartOffsetMs / 1000;
    const micRebalanceFilter = panFilterByInputIdx.get(micInputIdx) ?? null;
    const { hasSystemAudio } = sectionInputs[index];
    if (hasSystemAudio) {
      // Mix mic + system audio so viewers hear both the presenter and the
      // system/desktop sound at the same time. amix normalizes levels by
      // default (1/n scaling); we keep that to avoid clipping.
      pushAudio(
        buildShiftedAudioTrim(
          `[${micInputIdx}:a]`,
          sectionStart,
          sectionEnd,
          micShiftSec,
          `[sa${index}m]`,
          micRebalanceFilter
        )
      );
      pushAudio(
        buildShiftedAudioTrim(
          `[${screenIdx}:a]`,
          sectionStart,
          sectionEnd,
          systemAudioShiftSec,
          `[sa${index}s]`,
          panFilterByInputIdx.get(screenIdx) ?? null
        )
      );
      pushAudio(
        `[sa${index}m][sa${index}s]amix=inputs=2:duration=longest:dropout_transition=0[sa${index}]`
      );
    } else {
      pushAudio(
        buildShiftedAudioTrim(
          `[${micInputIdx}:a]`,
          sectionStart,
          sectionEnd,
          micShiftSec,
          `[sa${index}]`,
          micRebalanceFilter
        )
      );
    }
  }

  const screenLabels = sections.map((_, index) => `[sv${index}][sa${index}]`).join('');
  // Each [svN] was already CFR-normalized to `targetFps` by the per-section
  // `fps=N,trim=...` chain, so concat'ing them yields a CFR stream directly
  // — no post-concat fps filter required. Running fps here on an already-
  // CFR concat output is a no-op at best and, when the per-section trim
  // ran on VFR input without pre-trim CFR, extends each section's reported
  // duration beyond its declared length and drifts audio against video
  // (that was the "audio drifts later into the export" regression).
  filterParts.push(`${screenLabels}concat=n=${sections.length}:v=1:a=1[screen_raw][audio_out]`);
  const exportAudioLabel = buildExportAudioLabel(exportAudioPreset);
  if (exportAudioPreset === EXPORT_AUDIO_PRESET_POLISHED) {
    const measurement = await measureEditedLoudness({
      inputArgs: args,
      audioFilterParts,
      sectionCount: sections.length,
      ffmpegPath,
      runFfmpegProcess,
      signal: deps.signal,
      onProgress
    });
    filterParts.push(`[audio_out]${buildPolishedAudioFilter(measurement)}[audio_final]`);
  } else if (exportAudioLabel === 'audio_final') {
    filterParts.push(`[audio_out]${COMPRESSOR_FILTER}[audio_final]`);
  }

  if (hasCamera) {
    for (let index = 0; index < sections.length; index += 1) {
      const section = sections[index];
      const { cameraIdx, cameraStartOffsetMs } = sectionInputs[index];
      const duration = (Number(section.sourceEnd) - Number(section.sourceStart)).toFixed(3);
      if (cameraIdx >= 0) {
        filterParts.push(
          buildCameraTrimFilter(cameraIdx, section, targetFps, index, cameraStartOffsetMs)
        );
      } else {
        filterParts.push(
          `color=color=black@0:s=${canvasW}x${canvasH}:d=${duration},format=yuva420p[cv${index}]`
        );
      }
    }

    const cameraLabels = sections.map((_, index) => `[cv${index}]`).join('');
    filterParts.push(`${cameraLabels}concat=n=${sections.length}:v=1:a=0[camera_raw]`);
    const overlayFilter = buildFilterComplex(
      keyframes,
      pipSize,
      screenFitMode,
      sourceWidth,
      sourceHeight,
      canvasW,
      canvasH,
      targetFps,
      // With image sections the placement was already applied per-section
      // (streams are canvas-sized), so the base screen chain must stay a
      // fill no-op instead of re-placing an already-placed frame.
      hasImageSections ? null : screenTransform
    );
    assertOverlayFilterSize(overlayFilter);
    const adaptedOverlay = overlayFilter
      .replace(/\[0:v\]/g, '[screen_raw]')
      .replace(/\[1:v\]/g, '[camera_raw]');
    filterParts.push(adaptedOverlay);
  } else {
    const screenOnlyFilter = buildScreenFilter(
      keyframes,
      screenFitMode,
      sourceWidth,
      sourceHeight,
      canvasW,
      canvasH,
      '[out]',
      targetFps,
      hasImageSections ? null : screenTransform
    ).replace(/\[0:v\]/g, '[screen_raw]');
    filterParts.push(screenOnlyFilter);
  }

  args.push(
    '-filter_complex',
    filterParts.join(';'),
    '-map',
    '[out]',
    '-map',
    `[${exportAudioLabel}]`
  );
  args.push(...buildOutputArgs(targetFps, outputPath, exportVideoPreset));

  console.log('ffmpeg args:', args.join(' '));

  if (onProgress) {
    onProgress({
      phase: 'starting',
      percent: 0,
      status: 'Preparing render...',
      durationSec: totalDurationSec
    });
  }

  try {
    await runFfmpegProcess({
      ffmpegPath,
      args,
      signal: deps.signal,
      onProgress: (progress) => {
        if (!onProgress) return;
        const update = buildRenderProgressUpdate(progress, totalDurationSec);
        if (update) onProgress(update);
      }
    });
    return outputPath;
  } catch (error) {
    const message = error instanceof Error ? error.message : error;
    console.error('ffmpeg stderr:', message);
    throw error;
  }
}
