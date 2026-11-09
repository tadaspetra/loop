import type { AiEditRemoval } from './domain/ai-edit';
import type { ProjectData, RecoveryTake } from './domain/project';

export interface PremiereExportResult {
  outputFolder: string;
  xmlPath: string;
  mediaFolder: string;
}

export interface RenderProgressUpdate {
  phase?: string;
  percent?: number | null;
  status?: string;
  outTimeSec?: number | null;
  durationSec?: number;
  frame?: number | null;
  speed?: number | null;
}

export interface ProxyProgressUpdate {
  takeId: string;
  status: 'started' | 'progress' | 'done' | 'error';
  percent?: number;
  proxyPath?: string;
  error?: string;
}

export interface GenerateProxyOpts {
  takeId: string;
  screenPath: string;
  projectFolder: string;
  durationSec?: number;
}

export interface RecordingBeginOpts {
  takeId: string;
  suffix: string;
  folder: string;
  extension?: string;
}

export interface RecordingBeginResult {
  tempPath: string;
  finalPath: string;
}

export interface RecordingAppendOpts {
  takeId: string;
  suffix: string;
  data: ArrayBuffer | Uint8Array;
}

export interface RecordingAppendResult {
  bytesWritten: number;
}

export interface RecordingFinalizeOpts {
  takeId: string;
  suffix: string;
}

export interface RecordingFinalizeResult {
  path: string;
  bytesWritten: number;
  /**
   * Present when the recording was saved but an fsync failed (at finalize or
   * during recording), so full durability could not be guaranteed. Callers
   * should surface this prominently.
   */
  warning?: string;
}

export interface RecordingCancelResult {
  cancelled: boolean;
}

export interface TranscribedWord {
  text: string;
  start?: number;
  end?: number;
  type?: string;
}

export interface TranscribeRecordingResult {
  words: TranscribedWord[];
  languageCode?: string;
}

export interface ImportVideoTakeOpts {
  projectFolder: string;
  takeId: string;
  screenSourcePath: string;
  cameraSourcePath?: string | null;
}

export interface VideoProbeResult {
  durationSec: number | null;
  hasVideo: boolean;
  hasAudio: boolean;
  width: number | null;
  height: number | null;
}

export interface ImportedVideoFile {
  path: string;
  durationSec: number | null;
  hasAudio: boolean;
  width: number | null;
  height: number | null;
}

export interface ImportVideoTakeResult {
  takeId: string;
  screen: ImportedVideoFile;
  camera: ImportedVideoFile | null;
  // Length usable by the take: the shorter of the two files when both are
  // known, so neither stream is asked for frames past its end.
  durationSec: number | null;
}

export interface OrphanRecordingCandidate {
  takeId: string;
  createdAt: string;
  screen: { partPath: string; bytes: number } | null;
  camera: { partPath: string; bytes: number } | null;
  audio: { partPath: string; bytes: number } | null;
}

export interface RecoveredOrphanRecording {
  takeId: string;
  createdAt: string;
  screenPath: string | null;
  cameraPath: string | null;
  audioPath: string | null;
  audioSource: 'screen' | 'camera' | 'external' | null;
}

export interface ProjectEnvelope {
  projectPath: string;
  project: ProjectData;
}

export interface OpenProjectEnvelope extends ProjectEnvelope {
  recoveryTake: RecoveryTake | null;
}

export interface RecentProjectEntry {
  projectPath: string;
  id: string;
  name: string;
  createdAt: string;
  updatedAt: string;
}

export interface RecentProjectsEnvelope {
  lastProjectPath: string | null;
  projects: RecentProjectEntry[];
}

export type MediaAccessType = 'camera' | 'microphone';
export type MediaAccessStatus = 'not-determined' | 'granted' | 'denied' | 'restricted' | 'unknown';

export interface MediaAccessResult {
  mediaType: MediaAccessType;
  status: MediaAccessStatus;
  granted: boolean;
}

export interface AiEditTimedText {
  start: number;
  end: number;
  text: string;
}

export interface AiEditTimeRange {
  start: number;
  end: number;
}

export interface PlanAiEditRequest {
  duration: number;
  // File carrying the voice (for the loudness envelope), offset into the take.
  voice: { path: string; offsetSec: number } | null;
  // Screen video to analyse (the proxy when one exists).
  screen: { path: string; offsetSec: number } | null;
  voiceWords: AiEditTimedText[];
  systemWords: AiEditTimedText[];
  protectedRanges: AiEditTimeRange[];
  retakeRanges: AiEditTimeRange[];
}

export type AiEditNote =
  | 'llm-unavailable'
  | 'llm-failed'
  | 'review-failed'
  | 'audio-analysis-failed'
  | 'screen-analysis-failed';

export type AiEditProgressStage =
  | 'analyzing'
  | 'capturing-frames'
  | 'planning'
  | 'reviewing'
  | 'finalizing';

export interface PlanAiEditResponse {
  keepRanges: AiEditTimeRange[];
  removals: AiEditRemoval[];
  stats: {
    originalSec: number;
    editedSec: number;
    fillerCount: number;
    contentCutCount: number;
    pauseTrimmedSec: number;
  };
  summary: string | null;
  model: string | null;
  notes: AiEditNote[];
}

export interface ElectronApi {
  saveVideo: (buffer: ArrayBuffer, folder: string, suffix?: string) => Promise<string>;
  pickFolder: (opts?: { title?: string; buttonLabel?: string }) => Promise<string | null>;
  pickProjectLocation: (opts?: { name?: string }) => Promise<string | null>;
  pathToFileUrl: (filePath: string) => string;
  openFolder: (folder: string) => Promise<void>;
  projectCreate: (opts?: {
    name?: string;
    parentFolder?: string;
    projectPath?: string;
  }) => Promise<ProjectEnvelope>;
  projectOpen: (projectFolder: string) => Promise<OpenProjectEnvelope>;
  projectSave: (payload: { projectPath: string; project: ProjectData }) => Promise<ProjectEnvelope>;
  projectSetRecoveryTake: (payload: {
    projectPath: string;
    take: RecoveryTake;
  }) => Promise<{ projectPath: string; recoveryTake: RecoveryTake }>;
  projectClearRecoveryTake: (projectFolder: string) => Promise<boolean>;
  projectCompleteRecoveryTake: (projectFolder: string) => Promise<boolean>;
  projectListRecent: (limit?: number) => Promise<RecentProjectsEnvelope>;
  projectLoadLast: () => Promise<OpenProjectEnvelope | null>;
  projectSetLast: (projectFolder: string) => Promise<boolean>;
  setContentProtection: (enabled: boolean) => Promise<boolean>;
  requestMediaAccess: (mediaType: MediaAccessType) => Promise<MediaAccessResult>;
  getSources: () => Promise<Array<{ id: string; name: string }>>;
  prepareDisplayMedia: (opts: { sourceId: string | null }) => Promise<boolean>;
  computeSections: (opts: {
    segments?: Array<{ start: number; end: number }>;
    paddingSeconds?: number;
  }) => Promise<{ sections: ProjectData['timeline']['sections']; trimmedDuration: number }>;
  renderComposite: (opts: Record<string, unknown>) => Promise<string>;
  onRenderProgress: (listener: (payload: RenderProgressUpdate) => void) => () => void;
  generatePreview: (
    opts: Record<string, unknown>
  ) => Promise<{ path: string; hash: string; cached: boolean }>;
  exportPremiereProject: (opts: Record<string, unknown>) => Promise<PremiereExportResult>;
  onExportPremiereProgress: (listener: (payload: RenderProgressUpdate) => void) => () => void;
  importFile: (sourcePath: string, projectFolder: string) => Promise<string>;
  pickImageFile: () => Promise<string | null>;
  /** Native picker for up to two videos (screen and/or camera). */
  pickVideoFiles: () => Promise<string[]>;
  /** Read-only probe of a chosen video (duration, audio presence). */
  probeVideo: (sourcePath: string) => Promise<VideoProbeResult>;
  /**
   * Copy external screen/camera videos into the project folder (sources are
   * never modified) and probe them for duration and audio.
   */
  importVideoTake: (opts: ImportVideoTakeOpts) => Promise<ImportVideoTakeResult>;
  transcribeRecording: (opts: {
    sourcePath: string;
    languageCode?: string;
  }) => Promise<TranscribeRecordingResult>;
  planAiEdit: (opts: PlanAiEditRequest) => Promise<PlanAiEditResponse>;
  onAiEditProgress: (listener: (stage: AiEditProgressStage) => void) => () => void;
  detectRetakesLlm: (opts: {
    chunks: Array<{ index: number; text: string; gapAfterSec?: number }>;
  }) => Promise<
    { status: 'ok'; removedIndices: number[]; model: string } | { status: 'unavailable' }
  >;
  generateProxy: (opts: GenerateProxyOpts) => Promise<string | null>;
  onProxyProgress: (listener: (payload: ProxyProgressUpdate) => void) => () => void;
  getPathForFile: (file: File) => string;
  recordingBegin: (opts: RecordingBeginOpts) => Promise<RecordingBeginResult>;
  recordingAppend: (opts: RecordingAppendOpts) => Promise<RecordingAppendResult>;
  recordingFinalize: (opts: RecordingFinalizeOpts) => Promise<RecordingFinalizeResult>;
  recordingCancel: (opts: RecordingFinalizeOpts) => Promise<RecordingCancelResult>;
  /**
   * Fire-and-forget notification that a recording started/stopped, so main
   * can guard window close synchronously (no renderer round-trip).
   */
  recordingSetActive: (active: boolean) => void;
  /**
   * Trigger the real window close after a guarded close was confirmed
   * (recording stopped/finalized, or the user chose to close anyway).
   * Resolves true when a live window was told to close.
   */
  confirmClose: () => Promise<boolean>;
  /**
   * Fired by main when a window close was intercepted mid-recording; the
   * renderer should prompt, stop/finalize, then call confirmClose().
   */
  onCloseRequested: (listener: () => void) => () => void;
  recordingListOrphans: (folder: string) => Promise<string[]>;
  recordingScanOrphans: (folder: string) => Promise<OrphanRecordingCandidate[]>;
  recordingRecoverOrphan: (opts: {
    folder: string;
    takeId: string;
  }) => Promise<RecoveredOrphanRecording | null>;
  recordingDiscardOrphan: (opts: {
    folder: string;
    takeId: string;
  }) => Promise<{ discarded: number }>;
}
