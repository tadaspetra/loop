// @ts-nocheck
import { normalizeTranscriptText } from './features/transcript/transcript-utils';
import {
  buildSegmentsFromWords,
  getTranscriptionTimeoutMs
} from './features/transcript/batch-transcript';
import { detectBadTakes, mergeBadTakeRanges } from './features/transcript/restart-detection';
import {
  buildRetakeChunks,
  isWordLevelTranscript,
  mapLlmRemovalsToRanges
} from './features/transcript/retake-chunks';
import {
  buildRestoredSectionBounds,
  buildTranscriptViewEntries,
  deriveRemovedTakeSegments,
  dropSilentSliverSections,
  remapTakeLocalPositions,
  removeSourceRangesFromSections
} from './features/transcript/removed-takes';
import {
  roundMs,
  buildRemappedSectionsFromSegments,
  buildRecordingSectionsForTimeline,
  normalizeSections,
  buildDefaultSectionsForDuration,
  normalizeTakeSections,
  attachSectionTranscripts
} from './features/timeline/section-utils';
import {
  generateSectionId,
  reindexSections,
  buildSplitAnchorKeyframe,
  moveSectionToIndex,
  moveSectionsToIndex
} from './features/timeline/keyframe-ops';
import {
  computePlaybackSeekPlan,
  computeCameraPlaybackDrift,
  decideCameraSyncAction,
  resolveCameraPlaybackTargetTime
} from './features/timeline/camera-sync';
import {
  buildSectionLayerTranscripts,
  findTakeById,
  replaceTakeSections,
  resolveTakeTranscriptLayers,
  resolveTargetTakeId,
  resolveTranscriptionSources,
  toTakeLocalWords,
  transcriptLayerLabel
} from './features/timeline/transcribe-cut';
import { resolvePlaybackAdvance } from './features/timeline/playback-advance';
import {
  AI_EDIT_REASON_LABELS,
  buildAiEditRequest,
  buildTakeSectionsFromKeepRanges,
  describeAiEditProgress,
  describeAiEditResult,
  findRemovalReason
} from './features/ai-edit/ai-edit-utils';
import { getTakePlaybackSources } from './features/timeline/take-playback-sources';
import {
  getWaveformDecodeSources,
  resolveWaveformLoadStatus
} from './features/timeline/waveform-sources';
import {
  buildPeakEnvelope,
  composeTimelinePeaks,
  deriveActiveRangesFromEnvelope,
  resolveWaveformBucketCount
} from './features/timeline/waveform-peaks';
import {
  resolveEditorDrawSchedule,
  shouldRequestEditorDraw
} from './features/timeline/editor-draw-scheduler';
import { resolveScrubSeekAction } from './features/timeline/scrub-seek-policy';
import { getWarmTakeIds } from './features/timeline/media-pool-policy';
import {
  analyzeBufferChannelBalance,
  pickWaveformChannel
} from './features/timeline/audio-balance';
import {
  buildCameraVideoConstraints,
  buildDesktopCaptureFallbackConstraints,
  buildDisplayMediaVideoConstraints,
  buildMicrophoneConstraints,
  classifyRecorderFailure,
  finalizeStreamedRecording,
  getRecorderFinalizeTimeoutMs,
  getRecorderOptions,
  getRecorderTimesliceMs,
  isOverconstrainedError,
  describeSystemAudioOption,
  createAudioOnlyRecordingStream,
  createCameraRecordingStream,
  createScreenRecordingStream
} from './features/recording/recorder-utils';
import { CLOSE_PROMPT_MESSAGE, getCloseRequestedAction } from './features/recording/close-request';
import { resolveTakeAudio } from '../shared/domain/take-audio';
import {
  computeScreenPlacement,
  defaultScreenTransform,
  normalizeScreenTransform
} from '../shared/domain/screen-layout';
import {
  clientPointToCanvasCoords,
  cursorForScreenHit,
  getWorkspaceView,
  handleAnchorPoints,
  hitTestScreenPlacement,
  moveScreenTransform,
  oppositeCorner,
  placementCorners,
  resizeScreenTransform,
  snapMovedScreenTransform,
  snapResizeCursor,
  workspaceToEditorCoords
} from './features/editor/screen-transform';
import { drawMirroredImage, getCenteredSquareCropRect } from './features/camera/camera-render';
import { cleanupAllMedia } from './features/media-cleanup';
import {
  assignImportSlots,
  describeImportDurationMismatch,
  describeSkippedImportFiles,
  getImportAudioChoices,
  isVideoFileName,
  pickImportAudioChoice,
  resolveImportAudio
} from './features/import/video-import';
import {
  CONTENT_PROTECTION_ERROR_MESSAGE,
  DEVICE_ENUMERATION_ERROR_MESSAGE,
  PROJECT_SAVE_ERROR_MESSAGE,
  bannerToneClasses,
  exportButtonClass,
  hasStatusText,
  ipcErrorMessage,
  mediaInitFailureNotice,
  previewStreamErrorMessage,
  statusToneTextClass
} from './features/ui/status';

const projectHomeView = document.getElementById('projectHomeView');
const workspaceHeader = document.getElementById('workspaceHeader');
const newProjectNameInput = document.getElementById('newProjectName');
const createProjectBtn = document.getElementById('createProjectBtn');
const openProjectBtn = document.getElementById('openProjectBtn');
const projectHomeMessage = document.getElementById('projectHomeMessage');
const lastProjectRow = document.getElementById('lastProjectRow');
const lastProjectName = document.getElementById('lastProjectName');
const lastProjectPath = document.getElementById('lastProjectPath');
const resumeLastBtn = document.getElementById('resumeLastBtn');
const recentProjectsList = document.getElementById('recentProjectsList');
const activeProjectNameEl = document.getElementById('activeProjectName');
const activeProjectPathEl = document.getElementById('activeProjectPath');
const goRecordingBtn = document.getElementById('goRecordingBtn');
const goTimelineBtn = document.getElementById('goTimelineBtn');
const switchProjectBtn = document.getElementById('switchProjectBtn');
const exportAudioPresetControl = document.getElementById('exportAudioPresetControl');
const exportAudioPresetSelect = document.getElementById('exportAudioPreset');
const exportVideoPresetControl = document.getElementById('exportVideoPresetControl');
const exportVideoPresetSelect = document.getElementById('exportVideoPreset');
const screenSelect = document.getElementById('screenSource');
const systemAudioSelect = document.getElementById('systemAudioSource');
const cameraSelect = document.getElementById('cameraSource');
const audioSelect = document.getElementById('audioSource');
const screenVideo = document.getElementById('screenVideo');
const cameraVideo = document.getElementById('cameraVideo');
const screenPreviewEmpty = document.getElementById('screenPreviewEmpty');
const cameraPreviewEmpty = document.getElementById('cameraPreviewEmpty');
const audioMeter = document.getElementById('audioMeter');
const systemAudioMeter = document.getElementById('systemAudioMeter');
const recordBtn = document.getElementById('recordBtn');
const importVideoBtn = document.getElementById('importVideoBtn');
const timerEl = document.getElementById('timer');
const contentProtectionToggle = document.getElementById('contentProtectionToggle');
const recordingView = document.getElementById('recordingView');
const recordingNoticeEl = document.getElementById('recordingNotice');
const processingView = document.getElementById('processingView');
const processingTitle = document.getElementById('processingTitle');
const processingStatus = document.getElementById('processingStatus');
const processingBar = document.getElementById('processingBar');
const orphanRecoveryOverlay = document.getElementById('orphanRecoveryOverlay');
const orphanRecoveryList = document.getElementById('orphanRecoveryList');
const orphanRecoveryDescription = document.getElementById('orphanRecoveryDescription');
const orphanRecoveryStatus = document.getElementById('orphanRecoveryStatus');
const orphanRecoveryRecoverBtn = document.getElementById('orphanRecoveryRecoverBtn');
const orphanRecoveryDiscardBtn = document.getElementById('orphanRecoveryDiscardBtn');

// Editor DOM refs
const editorView = document.getElementById('editorView');
const editorCanvas = document.getElementById('editorCanvas');
const editorCtx = editorCanvas.getContext('2d');
const editorRenderBtn = document.getElementById('editorRenderBtn');
const editorExportPremiereBtn = document.getElementById('editorExportPremiereBtn');
const editorUndoBtn = document.getElementById('editorUndoBtn');
const editorRedoBtn = document.getElementById('editorRedoBtn');
const editorPlayBtn = document.getElementById('editorPlayBtn');
const editorSplitBtn = document.getElementById('editorSplitBtn');
const editorToggleCamBtn = document.getElementById('editorToggleCamBtn');
const editorCamFullBtn = document.getElementById('editorCamFullBtn');
const editorScreenFitSelect = document.getElementById('editorScreenFit');
const editorBgZoomInput = document.getElementById('editorBgZoomInput');
const editorBgZoomValue = document.getElementById('editorBgZoomValue');
const editorApplyFutureBtn = document.getElementById('editorApplyFutureBtn');
const editorTimeEl = document.getElementById('editorTime');
const editorTimelineWrapper = document.getElementById('editorTimelineWrapper');
const editorTimeline = document.getElementById('editorTimeline');
const editorSectionMarkers = document.getElementById('editorSectionMarkers');
const editorScrubber = document.getElementById('editorScrubber');
const editorPlayhead = document.getElementById('editorPlayhead');
const editorPlayheadRuler = document.getElementById('editorPlayheadRuler');
const editorCameraTrack = document.getElementById('editorCameraTrack');
const editorCameraMarkers = document.getElementById('editorCameraMarkers');
const cameraTrackLabel = document.getElementById('cameraTrackLabel');
const editorSystemAudioTrack = document.getElementById('editorSystemAudioTrack');
const editorSystemAudioCanvas = document.getElementById('editorSystemAudioCanvas');
const systemAudioTrackLabel = document.getElementById('systemAudioTrackLabel');
const editorSectionTranscriptList = document.getElementById('editorSectionTranscriptList');
const editorRestoreAllBtn = document.getElementById('editorRestoreAllBtn');
const editorHideRemovedBtn = document.getElementById('editorHideRemovedBtn');

const TRANSCRIPT_HIDE_REMOVED_KEY = 'transcriptHideRemoved';
// Whether the transcript list hides the removed-take entries. UI preference
// only — Restore all and the underlying data are unaffected.
let hideRemovedEntries = false;
try {
  hideRemovedEntries = localStorage.getItem(TRANSCRIPT_HIDE_REMOVED_KEY) === '1';
} catch {
  // UI preference only; fall back to showing removed entries.
}

function updateHideRemovedButton(hasRemoved) {
  if (!editorHideRemovedBtn) return;
  editorHideRemovedBtn.classList.toggle('hidden', !hasRemoved);
  editorHideRemovedBtn.textContent = hideRemovedEntries ? 'Show cuts' : 'Hide cuts';
  editorHideRemovedBtn.setAttribute('aria-pressed', hideRemovedEntries ? 'true' : 'false');
  editorHideRemovedBtn.classList.toggle('bg-neutral-800', hideRemovedEntries);
  editorHideRemovedBtn.classList.toggle('text-neutral-200', hideRemovedEntries);
}

if (editorHideRemovedBtn) {
  editorHideRemovedBtn.addEventListener('click', () => {
    hideRemovedEntries = !hideRemovedEntries;
    try {
      localStorage.setItem(TRANSCRIPT_HIDE_REMOVED_KEY, hideRemovedEntries ? '1' : '0');
    } catch {
      // UI preference only; losing it is harmless.
    }
    renderSectionTranscriptList();
  });
}

// Keeps the transcript panel following the timeline: when the selection
// changes, center the matching row. Tracked by id so unrelated re-renders
// never fight the user's manual scrolling.
let lastCenteredTranscriptSectionId = null;

function centerTranscriptOnSelection() {
  const selectedId = editorState?.selectedSectionId || null;
  if (selectedId === lastCenteredTranscriptSectionId) return;
  lastCenteredTranscriptSectionId = selectedId;
  if (!selectedId || !editorSectionTranscriptList) return;
  const row = editorSectionTranscriptList.querySelector(
    `[data-section-id="${CSS.escape(selectedId)}"]`
  );
  row?.scrollIntoView({ block: 'center', behavior: 'smooth' });
}

// ===== Transcript panel width / visibility (renderer UI preference) =====

const editorTranscriptPanel = document.getElementById('editorTranscriptPanel');
const editorTranscriptResizer = document.getElementById('editorTranscriptResizer');
const editorTranscriptHideBtn = document.getElementById('editorTranscriptHideBtn');
const editorTranscriptShowBtn = document.getElementById('editorTranscriptShowBtn');

const TRANSCRIPT_PANEL_DEFAULT_WIDTH = 224;
const TRANSCRIPT_PANEL_MIN_WIDTH = 160;
const TRANSCRIPT_PANEL_MAX_WIDTH = 480;
const TRANSCRIPT_PANEL_WIDTH_KEY = 'transcriptPanelWidth';
const TRANSCRIPT_PANEL_HIDDEN_KEY = 'transcriptPanelHidden';

function clampTranscriptPanelWidth(width) {
  const num = Number(width);
  if (!Number.isFinite(num)) return TRANSCRIPT_PANEL_DEFAULT_WIDTH;
  return Math.min(TRANSCRIPT_PANEL_MAX_WIDTH, Math.max(TRANSCRIPT_PANEL_MIN_WIDTH, Math.round(num)));
}

function setTranscriptPanelHidden(hidden) {
  if (editorTranscriptPanel) editorTranscriptPanel.style.display = hidden ? 'none' : '';
  if (editorTranscriptResizer) editorTranscriptResizer.style.display = hidden ? 'none' : '';
  if (editorTranscriptShowBtn) editorTranscriptShowBtn.classList.toggle('hidden', !hidden);
  try {
    localStorage.setItem(TRANSCRIPT_PANEL_HIDDEN_KEY, hidden ? '1' : '0');
  } catch {
    // UI preference only; losing it is harmless.
  }
  // The timeline just changed pixel width; redraw the waveform at the new size.
  if (editorState) refreshWaveform();
}

try {
  const storedWidth = localStorage.getItem(TRANSCRIPT_PANEL_WIDTH_KEY);
  if (storedWidth && editorTranscriptPanel) {
    editorTranscriptPanel.style.width = `${clampTranscriptPanelWidth(storedWidth)}px`;
  }
  if (localStorage.getItem(TRANSCRIPT_PANEL_HIDDEN_KEY) === '1') {
    setTranscriptPanelHidden(true);
  }
} catch {
  // UI preference only; fall back to defaults.
}

if (editorTranscriptResizer && editorTranscriptPanel) {
  editorTranscriptResizer.addEventListener('mousedown', (e) => {
    e.preventDefault();
    const startX = e.clientX;
    const startWidth = editorTranscriptPanel.getBoundingClientRect().width;
    const onMove = (moveEvent) => {
      const width = clampTranscriptPanelWidth(startWidth + (moveEvent.clientX - startX));
      editorTranscriptPanel.style.width = `${width}px`;
    };
    const onUp = () => {
      document.removeEventListener('mousemove', onMove);
      document.removeEventListener('mouseup', onUp);
      document.body.style.cursor = '';
      try {
        localStorage.setItem(
          TRANSCRIPT_PANEL_WIDTH_KEY,
          String(Math.round(editorTranscriptPanel.getBoundingClientRect().width))
        );
      } catch {
        // UI preference only; losing it is harmless.
      }
      if (editorState) refreshWaveform();
    };
    document.body.style.cursor = 'col-resize';
    document.addEventListener('mousemove', onMove);
    document.addEventListener('mouseup', onUp);
  });
}

if (editorTranscriptHideBtn) {
  editorTranscriptHideBtn.addEventListener('click', () => setTranscriptPanelHidden(true));
}
if (editorTranscriptShowBtn) {
  editorTranscriptShowBtn.addEventListener('click', () => setTranscriptPanelHidden(false));
}
let editorRenderTimeout = null;
const editorWaveformCanvas = document.getElementById('editorWaveformCanvas');
const editorWaveformStatus = document.getElementById('editorWaveformStatus');
const editorPlaybackStatus = document.getElementById('editorPlaybackStatus');

let screenStream = null;
let cameraStream = null;
let audioStream = null;
let recorders = [];
let recording = false;
// Guards stopRecording against re-entry: a mid-capture failure may auto-stop
// while the user also presses Stop (or a track-ended monitor fires). Only the
// first caller runs the finalize flow.
let stopRecordingInFlight = false;
// True while the "System audio unavailable" notice is showing so a later
// successful loopback capture can clear it instead of leaving a stale warning.
let systemAudioFallbackNoticeShown = false;
let pendingRecordingTakeId = null;
// System-audio metering + activity detection. We sample the screen stream's
// audio tracks during recording and emit "keep" segments (aligned with the
// speech-segment schema) whenever desktop sound is audible, so the auto-cut
// section builder does not trim away regions that have system audio but no
// mic speech. The meter visualization mirrors the mic meter alongside it.
let systemAudioContext = null;
let systemAudioAnalyser = null;
let systemAudioSourceNode = null;
let systemAudioRAF = null;
let systemAudioActivitySegments = [];
let systemAudioActivityOpen = null;
let systemAudioLastActiveSec = 0;
// System-audio "keep" regions captured per take during this app session,
// consumed by the on-demand Transcribe & Cut action. The same ranges are
// persisted on the take as `systemAudioSegments`; this map is the fallback
// for takes recorded before persistence existed (or before a project save).
const takeSystemAudioActivity = new Map();
const SYSTEM_AUDIO_RMS_ACTIVE_THRESHOLD = 0.01;
const SYSTEM_AUDIO_RELEASE_MS = 400;
/**
 * Route the mic is using for the in-flight recording: 'camera' when the mic
 * is muxed into the camera webm, 'external' when it lives in a dedicated
 * audio webm, or null when no mic was active. Finalize reads this to stamp
 * the right audioSource / audioPath on the resulting Take.
 */
let pendingRecordingAudioSource = null;
let screenRecInterval = null;
let trackEndedCleanups = [];
let timerInterval = null;
let startTime = 0;
let audioContext = null;
let analyser = null;
let meterRAF = null;
let saveFolder = '';
let hideFromRecording = 'true';
let activeProjectPath = '';
let activeProject = null;
let activeProjectSession = 0;
let activeWorkspaceView = 'home';
let saveDebounceTimer = null;
let persistQueue = Promise.resolve();
let mediaInitialized = false;
let mediaIdleTimer = null;
let micSourceNode = null;
const MEDIA_IDLE_TIMEOUT_MS = 30000;

function clearMediaIdleTimer() {
  if (!mediaIdleTimer) return;
  clearTimeout(mediaIdleTimer);
  mediaIdleTimer = null;
}

/**
 * Keep the main-process quit guard in sync with the renderer's recording
 * state. Fire-and-forget: a failure to notify must never affect the
 * recording pipeline itself.
 */
function notifyRecordingActive(active) {
  if (typeof window.electronAPI.recordingSetActive !== 'function') return;
  try {
    window.electronAPI.recordingSetActive(Boolean(active));
  } catch (error) {
    console.warn('Failed to sync recording-active state to main:', error);
  }
}

function resetMediaRefsAfterCleanup() {
  recording = false;
  notifyRecordingActive(false);
  screenStream = null;
  cameraStream = null;
  audioStream = null;
  recorders = [];
  screenRecInterval = null;
  timerInterval = null;
  audioContext = null;
  analyser = null;
  meterRAF = null;
  micSourceNode = null;
  mediaInitialized = false;
  screenVideo.srcObject = null;
  cameraVideo.srcObject = null;
}

function cleanupRendererMediaResources() {
  cleanupAllMedia({
    recording,
    screenStream,
    cameraStream,
    audioStream,
    recorders,
    screenRecInterval,
    timerInterval,
    audioContext,
    meterRAF,
    cancelEditorDrawLoop,
    stopAudioMeter
  });
  resetMediaRefsAfterCleanup();
}

function hasActiveRecorders() {
  return recorders.some((recorder) => recorder?.state && recorder.state !== 'inactive');
}

function handleRenderProgress(update) {
  if (!editorState || !editorState.rendering) return;

  const percent = Number.isFinite(Number(update?.percent))
    ? Math.max(0, Math.min(1, Number(update.percent)))
    : null;
  editorState.renderProgress = percent ?? 0;

  processingTitle.textContent = 'Rendering export...';
  processingStatus.textContent =
    typeof update?.status === 'string' && update.status ? update.status : 'Rendering...';
  setProcessingProgress(percent);

  if (percent === null) {
    setRenderBtnState(processingStatus.textContent, 'busy');
    return;
  }

  setRenderBtnState(`Rendering ${Math.round(percent * 100)}%`, 'busy');
}

if (typeof window.electronAPI.onRenderProgress === 'function') {
  window.electronAPI.onRenderProgress((update) => {
    handleRenderProgress(update);
  });
}

function handlePremiereExportProgress(update) {
  if (!editorState || !editorState.exportingPremiere) return;

  const percent = Number.isFinite(Number(update?.percent))
    ? Math.max(0, Math.min(1, Number(update.percent)))
    : null;
  processingTitle.textContent = 'Exporting to Premiere...';
  processingStatus.textContent =
    typeof update?.status === 'string' && update.status ? update.status : 'Transcoding media...';
  setProcessingProgress(percent);

  if (percent === null) {
    setPremiereBtnState(processingStatus.textContent, 'busy');
    return;
  }
  setPremiereBtnState(`Exporting ${Math.round(percent * 100)}%`, 'busy');
}

if (typeof window.electronAPI.onExportPremiereProgress === 'function') {
  window.electronAPI.onExportPremiereProgress((update) => {
    handlePremiereExportProgress(update);
  });
}

if (typeof window.electronAPI.onProxyProgress === 'function') {
  window.electronAPI.onProxyProgress((payload) => {
    if (!payload || !payload.takeId) return;
    const kind = payload.kind === 'camera' ? 'camera' : 'screen';
    // Only the screen-proxy pipeline drives the UI progress indicator; the
    // camera proxy is a transparent performance optimization and should not
    // show its own progress bar (otherwise recording-in-progress UI gets
    // confusing with two parallel bars for the same take).
    if (kind === 'screen' && payload.status === 'progress') {
      const current = proxyStatus.get(payload.takeId);
      if (current && current.status === 'pending') {
        current.percent = payload.percent || 0;
        updateProxyProgressBars(payload.takeId, current.percent);
      }
    } else if (payload.status === 'done' && payload.proxyPath) {
      const take = activeProject?.takes?.find((t) => t.id === payload.takeId);
      if (kind === 'camera') {
        if (take) {
          take.cameraProxyPath = payload.proxyPath;
          persistProjectNow().catch((err) =>
            console.warn('[Proxy] Failed to persist cameraProxyPath:', err)
          );
        }
        // Hot-swap the cached camera video element to use the proxy so the
        // decoder starts running cheaply for the rest of the session.
        const cached = takeVideoPool.get(payload.takeId);
        if (cached?.camera) {
          const wasPlaying = !cached.camera.paused;
          const currentTime = cached.camera.currentTime;
          const rate = cached.camera.playbackRate;
          cached.camera.src = pathToFileUrl(payload.proxyPath);
          cached.camera.addEventListener(
            'loadedmetadata',
            () => {
              cached.camera.currentTime = currentTime;
              if (wasPlaying) {
                cached.camera.playbackRate = rate;
                playEditorMedia(cached.camera, 'Camera');
              }
              requestEditorDraw();
            },
            { once: true }
          );
        }
        return;
      }
      proxyStatus.set(payload.takeId, { status: 'done', percent: 1 });
      if (take) {
        take.proxyPath = payload.proxyPath;
        persistProjectNow().catch((err) =>
          console.warn('[Proxy] Failed to persist proxyPath:', err)
        );
      }
      // Hot-swap the cached screen video element to use the proxy
      const cached = takeVideoPool.get(payload.takeId);
      if (cached) {
        const wasPlaying = !cached.screen.paused;
        const currentTime = cached.screen.currentTime;
        const rate = cached.screen.playbackRate;
        cached.screen.src = pathToFileUrl(payload.proxyPath);
        cached.screen.addEventListener(
          'loadedmetadata',
          () => {
            cached.screen.currentTime = currentTime;
            if (wasPlaying) {
              cached.screen.playbackRate = rate;
              playEditorMedia(cached.screen, 'Screen', true);
            }
            requestEditorDraw();
          },
          { once: true }
        );
      }
      renderSectionMarkers();
    } else if (payload.status === 'error') {
      // Only surface screen-proxy errors; camera-proxy failures silently
      // fall back to raw camera playback so the editor is still usable.
      if (kind === 'screen') {
        proxyStatus.set(payload.takeId, { status: 'error', percent: 0 });
        console.warn('[Proxy] Generation failed for take', payload.takeId, payload.error);
        renderSectionMarkers();
      } else {
        console.warn(
          '[Proxy] Camera proxy generation failed for take',
          payload.takeId,
          payload.error
        );
      }
    }
  });
}
const CANVAS_W = 1920;
const CANVAS_H = 1080;
const PIP_FRACTION = 0.22;
const PIP_MARGIN = 20;
const PIP_SIZE = Math.round(CANVAS_W * PIP_FRACTION);
const MIN_SECTION_ZOOM = 1;
const MAX_SECTION_ZOOM = 3;
const DEFAULT_SECTION_ZOOM = 1;
const MIN_SECTION_PAN = -1;
const MAX_SECTION_PAN = 1;
const EXPORT_AUDIO_PRESET_OFF = 'off';
const EXPORT_AUDIO_PRESET_COMPRESSED = 'compressed';
const EXPORT_AUDIO_PRESET_POLISHED = 'polished';
const EXPORT_VIDEO_PRESET_FAST = 'fast';
const EXPORT_VIDEO_PRESET_QUALITY = 'quality';

function snapToNearestCorner(cursorX, cursorY) {
  const midX = CANVAS_W / 2;
  const midY = CANVAS_H / 2;
  return {
    x: cursorX < midX ? PIP_MARGIN : CANVAS_W - PIP_SIZE - PIP_MARGIN,
    y: cursorY < midY ? PIP_MARGIN : CANVAS_H - PIP_SIZE - PIP_MARGIN
  };
}

function clampSectionZoom(value) {
  const zoom = Number(value);
  if (!Number.isFinite(zoom)) return DEFAULT_SECTION_ZOOM;
  return Math.max(MIN_SECTION_ZOOM, Math.min(MAX_SECTION_ZOOM, zoom));
}

function formatSectionZoom(value) {
  return `${clampSectionZoom(value).toFixed(2)}x`;
}

function clampSectionPan(value) {
  const pan = Number(value);
  if (!Number.isFinite(pan)) return 0;
  return Math.max(MIN_SECTION_PAN, Math.min(MAX_SECTION_PAN, pan));
}

function normalizeExportAudioPreset(value) {
  if (value === EXPORT_AUDIO_PRESET_OFF) return EXPORT_AUDIO_PRESET_OFF;
  if (value === EXPORT_AUDIO_PRESET_POLISHED) return EXPORT_AUDIO_PRESET_POLISHED;
  return EXPORT_AUDIO_PRESET_COMPRESSED;
}

function normalizeExportVideoPreset(value) {
  return value === EXPORT_VIDEO_PRESET_FAST
    ? EXPORT_VIDEO_PRESET_FAST
    : EXPORT_VIDEO_PRESET_QUALITY;
}

function getZoomCropBounds(zoom) {
  const clampedZoom = clampSectionZoom(zoom);
  const sourceW = CANVAS_W / clampedZoom;
  const sourceH = CANVAS_H / clampedZoom;
  return {
    sourceW,
    sourceH,
    maxOffsetX: Math.max(0, (CANVAS_W - sourceW) / 2),
    maxOffsetY: Math.max(0, (CANVAS_H - sourceH) / 2)
  };
}

function resolveZoomCrop(zoom, panX = 0, panY = 0) {
  const { sourceW, sourceH, maxOffsetX, maxOffsetY } = getZoomCropBounds(zoom);
  return {
    sourceW,
    sourceH,
    sourceX: maxOffsetX + clampSectionPan(panX) * maxOffsetX,
    sourceY: maxOffsetY + clampSectionPan(panY) * maxOffsetY,
    maxOffsetX,
    maxOffsetY
  };
}

function panToFocusCoord(zoom, pan, defaultCoord = 0.5) {
  const normalizedZoom = clampSectionZoom(zoom);
  if (normalizedZoom <= 1.0001) return defaultCoord;
  const cropFraction = 1 / normalizedZoom;
  return cropFraction / 2 + ((clampSectionPan(pan) + 1) / 2) * (1 - cropFraction);
}

function focusToPanCoord(zoom, focus, defaultPan = 0) {
  const normalizedZoom = clampSectionZoom(zoom);
  if (normalizedZoom <= 1.0001) return defaultPan;
  const cropFraction = 1 / normalizedZoom;
  const availableFraction = 1 - cropFraction;
  if (availableFraction <= 0.000001) return defaultPan;
  return clampSectionPan(((focus - cropFraction / 2) / availableFraction) * 2 - 1);
}

const TRANSITION_DURATION = 0.3;
// Camera drift correction is "best effort" compensation for the two separate
// MediaRecorder timelines drifting during editor playback. Thresholds are
// deliberately loose: the visible damage of a hard resync (camera decoder
// stall + visible jump) is worse than carrying 100–200ms of residual drift,
// so we only resync when drift is both large and stable.
const CAMERA_DRIFT_SOFT_THRESHOLD = 0.05;
const CAMERA_DRIFT_HARD_THRESHOLD = 0.3;
const CAMERA_DRIFT_LOG_THRESHOLD = 0.12;
const CAMERA_DRIFT_LOG_INTERVAL_MS = 2000;
const CAMERA_RESYNC_COOLDOWN_MS = 1500;
// After a seek / section switch the camera decoder needs time to catch up to
// the new currentTime. During that window any drift we observe is seek
// latency, not a real desync, so both soft rate-nudging and hard resync are
// suppressed.
const CAMERA_POST_SEEK_GRACE_MS = 600;

editorCanvas.width = CANVAS_W;
editorCanvas.height = CANVAS_H;

// ===== Editor State =====
const undoStack = [];
const redoStack = [];
const MAX_UNDO = 50;
let editorState = null;
let editorDrawRAF = null;
let editorVideoFrameCallbackId = null;
let editorVideoFrameHost = null;
let editorVideoFrameSafetyTimer = null;
let draggingPip = false;
let pipDragMoved = false;
let waveformPeaks = null;
let timelineZoom = 1;
let trimDragState = null;
let sectionDragState = null;
let sectionZoomDragActive = false;
let draggingBackground = false;
let backgroundDragMoved = false;
let backgroundDragState = null;
// OBS-style screen layer drag: move (body) or aspect-locked resize (corner
// handles). `hover` drives the outline/handles overlay and cursor feedback.
let screenTransformDrag = null;
let screenTransformHover = false;
// Keep only the small channel-balance result after decoding. Lazy pool entries
// created later can still be wired correctly without retaining full PCM buffers.
let takeAudioBalanceCache = new Map();
let takeAudioPeakEnvelopeCache = new Map();
// Separate cache for the system-audio track that lives on the screen webm
// when a take was recorded with "Include system audio" enabled. Kept distinct
// from the mic cache so the editor can draw both waveforms simultaneously.
let takeSystemAudioPeakEnvelopeCache = new Map();
let systemAudioWaveformPeaks = null;
let waveformLoadGeneration = 0;
// Channel-balance analysis per decoded AudioBuffer. One-sided stereo takes
// (mic on one channel of a stereo interface capture) need their waveform read
// from the active channel and their playback routed to both ears. WeakMap so
// analysis runs once per decode and drops with the buffer.
const audioBufferBalanceCache = new WeakMap();
// AudioContext used only to remap one-sided takes during playback; balanced
// takes never touch WebAudio.
let playbackRebalanceContext = null;
let takeVideoPool = new Map(); // takeId -> { screen: HTMLVideoElement, camera: HTMLVideoElement|null }
const proxyStatus = new Map(); // takeId -> { status: 'pending'|'done'|'error', percent: number }
let activeTakeId = null;
let activePlaybackSection = null;
let cameraResyncCooldownUntil = 0;
let lastCameraDriftLogAt = 0;
// Set any time we seek or cross a section boundary: camera sync is fully
// suppressed until this timestamp so we don't thrash during seek recovery.
let cameraSyncSuppressedUntil = 0;
// Soft-drift logs are quiet by default so a normal run does not spam the
// console on every keyframe worth of residual drift. Set the URL flag
// `?debugCameraSync=1` (or toggle window.__LOOP_DEBUG_CAMERA_SYNC__ in
// DevTools) while diagnosing sync issues to restore the chatty version.
function isCameraSyncDebugEnabled() {
  try {
    if (typeof window === 'undefined') return false;
    if (window.__LOOP_DEBUG_CAMERA_SYNC__ === true) return true;
    const search = window.location?.search || '';
    return /[?&]debugCameraSync=1\b/.test(search);
  } catch (_error) {
    return false;
  }
}
const editorZoomBuffer = document.createElement('canvas');
editorZoomBuffer.width = CANVAS_W;
editorZoomBuffer.height = CANVAS_H;
const editorZoomBufferCtx = editorZoomBuffer.getContext('2d');

const sectionImageCache = new Map();

function loadSectionImage(imagePath) {
  if (!imagePath) return Promise.resolve(null);
  if (sectionImageCache.has(imagePath)) return Promise.resolve(sectionImageCache.get(imagePath));
  return new Promise((resolve) => {
    const img = new Image();
    img.onload = () => {
      sectionImageCache.set(imagePath, img);
      requestEditorDraw();
      resolve(img);
    };
    img.onerror = () => {
      console.warn('Failed to load section image:', imagePath);
      resolve(null);
    };
    img.src = pathToFileUrl(imagePath);
  });
}

function preloadSectionImages() {
  if (!editorState?.sections) return;
  for (const section of editorState.sections) {
    if (section.imagePath) loadSectionImage(section.imagePath);
  }
}

function getBufferChannelBalance(audioBuffer) {
  if (!audioBuffer) return { kind: 'balanced' };
  let balance = audioBufferBalanceCache.get(audioBuffer);
  if (!balance) {
    balance = analyzeBufferChannelBalance(audioBuffer);
    audioBufferBalanceCache.set(audioBuffer, balance);
  }
  return balance;
}

function resumePlaybackRebalanceContext() {
  const ctx = playbackRebalanceContext;
  if (!ctx || ctx.state !== 'suspended') return;
  ctx.resume().catch(() => {
    // Retried on the next user gesture; playback clicks count as gestures.
  });
}

// Route the active channel of a one-sided media element to both ears. Once an
// element is attached to a MediaElementSource all its audio flows through the
// graph, so this is only ever done for elements that would otherwise play in
// one ear.
function wireOneSidedPlayback(element, activeChannel) {
  try {
    if (!playbackRebalanceContext) playbackRebalanceContext = new AudioContext();
    const ctx = playbackRebalanceContext;
    const source = ctx.createMediaElementSource(element);
    const splitter = ctx.createChannelSplitter(2);
    const merger = ctx.createChannelMerger(2);
    source.connect(splitter);
    splitter.connect(merger, activeChannel, 0);
    splitter.connect(merger, activeChannel, 1);
    merger.connect(ctx.destination);
    if (ctx.state === 'suspended') {
      resumePlaybackRebalanceContext();
      document.addEventListener('pointerdown', resumePlaybackRebalanceContext, { once: true });
    }
    return true;
  } catch (error) {
    // Leaving the element unwired keeps the original (one-eared) playback
    // instead of risking silence through a broken graph.
    console.warn('Failed to rebalance one-sided playback:', error);
    return false;
  }
}

function getMicOwningPlaybackElement(entry) {
  if (!entry) return null;
  if (entry.audioSource === 'screen') return entry.screen;
  if (entry.audioSource === 'camera') return entry.camera;
  if (entry.audioSource === 'external') return entry.audio;
  return null;
}

// Apply channel rebalancing to a pooled take once its mic audio has been
// decoded (the same decode that feeds the waveform). Safe to call repeatedly:
// it settles once per pool entry, and retries later if the decode has not
// landed yet.
function applyPlaybackChannelRebalance(takeId) {
  const entry = takeVideoPool.get(takeId);
  if (!entry || entry.channelRebalanceSettled) return;
  const balance = takeAudioBalanceCache.get(takeId);
  if (!balance) return;
  if (balance.kind !== 'one-sided') {
    entry.channelRebalanceSettled = true;
    return;
  }
  const element = getMicOwningPlaybackElement(entry);
  if (!element) {
    entry.channelRebalanceSettled = true;
    return;
  }
  entry.channelRebalanceSettled = wireOneSidedPlayback(element, balance.activeChannel);
}

function attachEditorMediaInvalidation(element) {
  for (const eventName of ['loadedmetadata', 'loadeddata', 'seeked']) {
    element.addEventListener(eventName, requestEditorDraw);
  }
}

function getOrCreateTakeVideos(takeId, preload = 'metadata') {
  if (takeVideoPool.has(takeId)) {
    const existing = takeVideoPool.get(takeId);
    if (preload === 'auto') {
      existing.screen.preload = 'auto';
      if (existing.camera) existing.camera.preload = 'auto';
      if (existing.audio) existing.audio.preload = 'auto';
    }
    return existing;
  }
  const take = activeProject?.takes?.find((t) => t.id === takeId);
  if (!take) return null;
  const playbackSources = getTakePlaybackSources(take);
  // The mic may live on the screen file (legacy takes), the camera file
  // (new takes with a camera), or a dedicated audio file (screen-only + mic).
  // Only the element that actually owns the audio track should play sound;
  // the others must stay muted to avoid duplicate / doubled playback.
  const audioResolution = resolveTakeAudio(take);
  const audioSource = audioResolution.source;
  // The screen webm may also carry a system audio track (independent of mic
  // routing). When it does, we want its audio element to play sound so the
  // editor preview matches what the export will contain.
  const hasSystemAudio = take.hasSystemAudio === true;

  const screen = document.createElement('video');
  screen.playsInline = true;
  screen.preload = preload;
  screen.src = pathToFileUrl(playbackSources.screenPath);
  attachEditorMediaInvalidation(screen);
  // Unmute the screen element when it owns the mic OR when it carries a
  // system audio track. Proxy playback has no audio track, so this is safe
  // even while the proxy hot-swap is active.
  screen.muted = audioSource !== 'screen' && !hasSystemAudio;

  let camera = null;
  if (playbackSources.cameraPath) {
    camera = document.createElement('video');
    camera.playsInline = true;
    camera.preload = preload;
    camera.src = pathToFileUrl(playbackSources.cameraPath);
    camera.muted = audioSource !== 'camera';
    attachEditorMediaInvalidation(camera);
  }

  // External audio-only takes need a dedicated HTMLAudioElement because
  // there is no video element carrying the mic for them.
  let audio = null;
  if (audioSource === 'external' && audioResolution.path) {
    audio = document.createElement('audio');
    audio.preload = preload;
    audio.src = pathToFileUrl(audioResolution.path);
    attachEditorMediaInvalidation(audio);
  }

  const entry = { screen, camera, audio, audioSource, channelRebalanceSettled: false };
  takeVideoPool.set(takeId, entry);
  // If the mic audio was already decoded for the waveform, fix one-sided
  // playback immediately; otherwise extractWaveformPeaks applies it when the
  // decode lands.
  applyPlaybackChannelRebalance(takeId);
  return entry;
}

function releaseTakeVideos(takeId) {
  const videos = takeVideoPool.get(takeId);
  if (!videos) return;
  videos.screen.pause();
  videos.screen.removeAttribute('src');
  videos.screen.load();
  if (videos.camera) {
    videos.camera.pause();
    videos.camera.removeAttribute('src');
    videos.camera.load();
  }
  if (videos.audio) {
    videos.audio.pause();
    videos.audio.removeAttribute('src');
    videos.audio.load();
  }
  takeVideoPool.delete(takeId);
}

function warmMediaPoolForSection(section) {
  if (!editorState || !section) return;
  const warmTakeIds = getWarmTakeIds(editorState.sections, section.id);
  for (const takeId of warmTakeIds) {
    getOrCreateTakeVideos(takeId, takeId === section.takeId ? 'auto' : 'metadata');
  }
  for (const takeId of [...takeVideoPool.keys()]) {
    if (!warmTakeIds.includes(takeId)) releaseTakeVideos(takeId);
  }
}

function cleanupVideoPool() {
  for (const takeId of [...takeVideoPool.keys()]) releaseTakeVideos(takeId);
  takeAudioBalanceCache.clear();
  takeAudioPeakEnvelopeCache.clear();
  takeSystemAudioPeakEnvelopeCache.clear();
  systemAudioWaveformPeaks = null;
  waveformLoadGeneration++;
  activeTakeId = null;
  activePlaybackSection = null;
}

function resolveTimeToSource(timelineTime) {
  const section = findSectionForTime(timelineTime);
  if (!section) return null;
  const sourceTime = section.sourceStart + (timelineTime - section.start);
  return { takeId: section.takeId, sourceTime, section };
}

function recalculateTimelinePositions() {
  if (!editorState || !editorState.sections) return;
  let cursor = 0;
  for (const section of editorState.sections) {
    const duration = section.sourceEnd - section.sourceStart;
    section.start = roundMs(cursor);
    section.end = roundMs(cursor + duration);
    section.duration = roundMs(duration);
    cursor += duration;
  }
  editorState.duration = cursor;
}

function easeInOut(t) {
  return t < 0.5 ? 2 * t * t : 1 - Math.pow(-2 * t + 2, 2) / 2;
}

function getActiveProjectSession() {
  return {
    id: activeProjectSession,
    projectPath: activeProjectPath
  };
}

function matchesActiveProjectSession(session) {
  return (
    !!session && session.id === activeProjectSession && session.projectPath === activeProjectPath
  );
}

function pathToFileUrl(filePath) {
  if (!filePath) return '';
  return window.electronAPI.pathToFileUrl(filePath);
}

function formatProjectDate(value) {
  if (!value) return '';
  const dt = new Date(value);
  if (Number.isNaN(dt.getTime())) return '';
  return dt.toLocaleString();
}

function setToggleButtonState(button, active, disabled) {
  button.disabled = !!disabled;
  button.className = `px-3 py-1.5 rounded-md text-sm transition-colors ${active ? 'bg-white text-neutral-950 font-medium' : 'text-neutral-400 hover:text-neutral-200 hover:bg-neutral-800'} disabled:opacity-40 disabled:cursor-not-allowed`;
}

function updateWorkspaceHeader() {
  const hasProject = !!activeProjectPath;
  const showTimelineTools = hasProject && activeWorkspaceView === 'timeline';
  activeProjectNameEl.textContent = activeProject?.name || 'Project';
  activeProjectPathEl.textContent = activeProjectPath || '';
  workspaceHeader.classList.toggle('hidden', !hasProject || activeWorkspaceView === 'home');
  setToggleButtonState(
    goRecordingBtn,
    activeWorkspaceView === 'recording',
    !hasProject || activeWorkspaceView === 'processing'
  );
  setToggleButtonState(
    goTimelineBtn,
    activeWorkspaceView === 'timeline',
    !hasProject || !editorState || activeWorkspaceView === 'processing' || recording
  );
  recordBtn.classList.toggle('hidden', activeWorkspaceView !== 'recording');
  timerEl.classList.toggle('hidden', activeWorkspaceView !== 'recording');
  importVideoBtn.classList.toggle('hidden', !isVideoImportAvailable());
  exportAudioPresetControl.classList.toggle('hidden', !showTimelineTools);
  exportAudioPresetControl.classList.toggle('flex', showTimelineTools);
  exportVideoPresetControl.classList.toggle('hidden', !showTimelineTools);
  exportVideoPresetControl.classList.toggle('flex', showTimelineTools);
  editorRenderBtn.classList.toggle('hidden', !showTimelineTools);
  editorExportPremiereBtn.classList.toggle('hidden', !showTimelineTools);
}

function hasPendingEditorDraw() {
  return !!editorDrawRAF || editorVideoFrameCallbackId !== null;
}

function cancelEditorDrawLoop() {
  if (editorDrawRAF) {
    cancelAnimationFrame(editorDrawRAF);
    editorDrawRAF = null;
  }
  if (
    editorVideoFrameHost &&
    editorVideoFrameCallbackId !== null &&
    typeof editorVideoFrameHost.cancelVideoFrameCallback === 'function'
  ) {
    try {
      editorVideoFrameHost.cancelVideoFrameCallback(editorVideoFrameCallbackId);
    } catch (_error) {
      // Ignore cancellation races while switching active takes.
    }
  }
  editorVideoFrameCallbackId = null;
  editorVideoFrameHost = null;
  if (editorVideoFrameSafetyTimer) {
    clearTimeout(editorVideoFrameSafetyTimer);
    editorVideoFrameSafetyTimer = null;
  }
}

function requestEditorDraw() {
  if (
    !shouldRequestEditorDraw({
      hasEditor: !!editorState,
      timelineVisible: activeWorkspaceView === 'timeline',
      drawPending: hasPendingEditorDraw()
    })
  ) {
    return;
  }
  editorDrawRAF = requestAnimationFrame(() => {
    editorDrawRAF = null;
    editorDrawLoop();
  });
}

function scheduleEditorDrawLoop() {
  if (!editorState || activeWorkspaceView !== 'timeline') return;

  const videos = activeTakeId ? getOrCreateTakeVideos(activeTakeId, 'auto') : null;
  const screen = videos?.screen;
  const schedule = resolveEditorDrawSchedule({
    playing: editorState.playing,
    hasActiveVideo: !!screen,
    supportsVideoFrameCallback:
      !!screen && typeof screen.requestVideoFrameCallback === 'function'
  });

  switch (schedule) {
    case 'video-frame':
      editorVideoFrameHost = screen;
      editorVideoFrameCallbackId = screen.requestVideoFrameCallback(() => {
        if (editorVideoFrameSafetyTimer) {
          clearTimeout(editorVideoFrameSafetyTimer);
          editorVideoFrameSafetyTimer = null;
        }
        editorVideoFrameCallbackId = null;
        editorVideoFrameHost = null;
        editorDrawLoop();
      });
      // Safety fallback: if the video frame callback doesn't fire within
      // 200 ms (e.g. src was swapped or video stalled), fall back to rAF
      editorVideoFrameSafetyTimer = setTimeout(() => {
        editorVideoFrameSafetyTimer = null;
        if (editorVideoFrameCallbackId !== null && editorState?.playing) {
          cancelEditorDrawLoop();
          editorDrawRAF = requestAnimationFrame(() => {
            editorDrawRAF = null;
            editorDrawLoop();
          });
        }
      }, 200);
      return;
    case 'animation-frame':
      editorDrawRAF = requestAnimationFrame(() => {
        editorDrawRAF = null;
        editorDrawLoop();
      });
      return;
    case 'idle':
      return;
    default: {
      const exhaustiveSchedule = /** @type {never} */ (schedule);
      throw new Error(`Unhandled editor draw schedule: ${exhaustiveSchedule}`);
    }
  }
}

function setWorkspaceView(nextView) {
  activeWorkspaceView = nextView;
  const showHome = nextView === 'home';
  const showRecording = nextView === 'recording';
  const showTimeline = nextView === 'timeline' && !!editorState;
  const showProcessing = nextView === 'processing';

  projectHomeView.classList.toggle('hidden', !showHome);
  recordingView.classList.toggle('hidden', !showRecording);
  editorView.classList.toggle('hidden', !showTimeline);
  processingView.classList.toggle('hidden', !showProcessing);

  if (showRecording) {
    clearMediaIdleTimer();
    if (!mediaInitialized) void ensureMediaInitialized();
    updatePreview();
  }

  if (!showRecording && mediaInitialized && !recording && !mediaIdleTimer) {
    mediaIdleTimer = setTimeout(() => {
      mediaIdleTimer = null;
      if (hasActiveRecorders()) return;
      cleanupRendererMediaResources();
    }, MEDIA_IDLE_TIMEOUT_MS);
  }

  if (showTimeline && editorState) {
    requestEditorDraw();
  } else if (!showTimeline && hasPendingEditorDraw()) {
    cancelEditorDrawLoop();
    if (editorState?.playing) editorPause();
  }

  updateWorkspaceHeader();
}

function getProjectTimelineSnapshot() {
  if (!editorState) {
    return (
      activeProject?.timeline || {
        duration: 0,
        sections: [],
        keyframes: [],
        selectedSectionId: null,
        hasCamera: false,
        sourceWidth: null,
        sourceHeight: null
      }
    );
  }

  return {
    duration: Number(editorState.duration) || 0,
    sections: Array.isArray(editorState.sections)
      ? editorState.sections.map((section) => ({ ...section }))
      : [],
    keyframes: Array.isArray(editorState.keyframes)
      ? editorState.keyframes.map((kf) => ({
          ...kf,
          backgroundZoom: clampSectionZoom(kf.backgroundZoom),
          backgroundPanX: clampSectionPan(kf.backgroundPanX),
          backgroundPanY: clampSectionPan(kf.backgroundPanY)
        }))
      : [],
    selectedSectionId: editorState.selectedSectionId || null,
    hasCamera: !!editorState.hasCamera,
    sourceWidth: editorState.sourceWidth || null,
    sourceHeight: editorState.sourceHeight || null
  };
}

function buildProjectSavePayload() {
  if (!activeProject) return null;
  return {
    ...activeProject,
    settings: {
      screenFitMode:
        (editorState?.screenFitMode ?? activeProject.settings?.screenFitMode) === 'fit'
          ? 'fit'
          : 'fill',
      screenTransform: editorState
        ? (editorState.screenTransform ?? null)
        : (activeProject.settings?.screenTransform ?? null),
      hideFromRecording: hideFromRecording === 'true',
      exportAudioPreset: normalizeExportAudioPreset(exportAudioPresetSelect.value),
      exportVideoPreset: normalizeExportVideoPreset(exportVideoPresetSelect.value),
      pipSize: editorState?.pipSize || PIP_SIZE
    },
    timeline: getProjectTimelineSnapshot()
  };
}

async function persistProjectNow() {
  if (!activeProjectPath || !activeProject) return;
  const expectedProjectPath = activeProjectPath;
  const payload = buildProjectSavePayload();
  if (!payload) return;

  persistQueue = persistQueue
    .then(async () => {
      const result = await window.electronAPI.projectSave({
        projectPath: expectedProjectPath,
        project: payload
      });
      if (result?.projectPath && result?.project && activeProjectPath === expectedProjectPath) {
        activeProjectPath = result.projectPath;
        activeProject = result.project;
        saveFolder = activeProjectPath;
        updateWorkspaceHeader();
        await window.electronAPI.projectSetLast(expectedProjectPath);
      }
    })
    .catch((error) => {
      console.error('Failed to persist project:', error);
      notifyProjectSaveError();
    });

  await persistQueue;
}

/**
 * A failed save means edits may be lost on quit — never keep that silent.
 * Routed to whichever status surface belongs to the active view.
 */
function notifyProjectSaveError() {
  if (activeWorkspaceView === 'timeline') {
    setTranscribeCutStatus(PROJECT_SAVE_ERROR_MESSAGE, 'error');
  } else if (activeWorkspaceView === 'recording') {
    showRecordingNotice(PROJECT_SAVE_ERROR_MESSAGE, 'error');
  } else {
    showProjectHomeMessage(PROJECT_SAVE_ERROR_MESSAGE, 'error');
  }
}

async function saveRecoveryTake(take) {
  if (!activeProjectPath || !take?.screenPath) return;
  try {
    await window.electronAPI.projectSetRecoveryTake({
      projectPath: activeProjectPath,
      take
    });
  } catch (error) {
    console.error('Failed to save recovery take:', error);
  }
}

async function _clearRecoveryTake(projectPath = activeProjectPath) {
  if (!projectPath) return;
  try {
    await window.electronAPI.projectClearRecoveryTake(projectPath);
  } catch (error) {
    console.error('Failed to clear recovery take:', error);
  }
}

async function completeRecoveryTake(projectPath = activeProjectPath) {
  if (!projectPath) return;
  try {
    await window.electronAPI.projectCompleteRecoveryTake(projectPath);
  } catch (error) {
    console.error('Failed to finalize recovery take:', error);
  }
}

function scheduleProjectSave() {
  if (!activeProjectPath || !activeProject) return;
  requestEditorDraw();
  if (saveDebounceTimer) clearTimeout(saveDebounceTimer);
  saveDebounceTimer = setTimeout(() => {
    persistProjectNow().catch((error) => {
      console.error('Failed to save project:', error);
    });
  }, 250);
  // The timeline changed: any previously rendered preview is stale. Drop
  // it immediately and schedule a fresh render after the debounce window.
  invalidatePreviewCache();
  schedulePreviewRender();
}

async function flushScheduledProjectSave() {
  if (saveDebounceTimer) {
    clearTimeout(saveDebounceTimer);
    saveDebounceTimer = null;
  }
  await persistProjectNow();
}

// ===== Preview proxy (Phase 3) =====
//
// When the timeline settles, kick off a background ffmpeg render that stitches
// the current sections + camera PiP into a single MP4 keyed by a deterministic
// content hash. Subsequent edits invalidate the cache (hash changes) and
// retrigger the render. Opt-in via `?preview=1` (or window.__LOOP_PREVIEW__)
// so the heavy ffmpeg pass does not fire for every cosmetic keystroke on
// users that did not ask for it — the editor's live dual-video playback
// (Phase 2) already covers the common case.
let previewDebounceTimer = null;
let currentPreviewPath = null;
let currentPreviewHash = null;
let previewGenerationInFlight = false;

function isPreviewRenderEnabled() {
  try {
    if (typeof window === 'undefined') return false;
    if (window.__LOOP_PREVIEW__ === true) return true;
    const search = window.location?.search || '';
    return /[?&]preview=1\b/.test(search);
  } catch (_error) {
    return false;
  }
}

function buildPreviewInputs() {
  if (!editorState || !activeProject || !activeProjectPath) return null;
  const referencedTakeIds = new Set(editorState.sections.map((s) => s.takeId).filter(Boolean));
  if (referencedTakeIds.size === 0) return null;
  const takes = [];
  const hashTakes = [];
  for (const takeId of referencedTakeIds) {
    const take = activeProject.takes?.find((t) => t.id === takeId);
    if (!take) continue;
    takes.push({
      id: take.id,
      screenPath: take.screenPath,
      cameraPath: take.cameraPath,
      audioPath: take.audioPath ?? null,
      audioSource: take.audioSource ?? 'screen',
      hasSystemAudio: take.hasSystemAudio === true,
      screenStartOffsetMs: Number(take.screenStartOffsetMs) || 0,
      cameraStartOffsetMs: Number(take.cameraStartOffsetMs) || 0,
      audioStartOffsetMs: Number(take.audioStartOffsetMs) || 0
    });
    hashTakes.push({
      id: take.id,
      screenStartOffsetMs: Number(take.screenStartOffsetMs) || 0,
      cameraStartOffsetMs: Number(take.cameraStartOffsetMs) || 0,
      audioStartOffsetMs: Number(take.audioStartOffsetMs) || 0,
      audioSource: take.audioSource ?? 'screen',
      hasSystemAudio: take.hasSystemAudio === true,
      // We don't have direct fs access from the renderer; use the path string
      // as a proxy for identity. If the user replaces the underlying file
      // with the same path, the cache will go stale — but that's an edge
      // case well outside the intended editor workflow.
      screenMtimeMs: take.screenPath ? take.screenPath.length : null,
      cameraMtimeMs: take.cameraPath ? take.cameraPath.length : null,
      audioMtimeMs: take.audioPath ? take.audioPath.length : null
    });
  }
  return {
    projectFolder: activeProjectPath,
    takes,
    hashTakes,
    sections: editorState.sections.map((s) => ({
      takeId: s.takeId,
      sourceStart: s.sourceStart,
      sourceEnd: s.sourceEnd,
      backgroundZoom: s.backgroundZoom,
      backgroundPanX: s.backgroundPanX,
      backgroundPanY: s.backgroundPanY,
      imagePath: s.imagePath ?? null
    })),
    keyframes: editorState.keyframes.map((kf) => ({
      time: kf.time,
      pipX: kf.pipX,
      pipY: kf.pipY,
      pipVisible: kf.pipVisible,
      cameraFullscreen: kf.cameraFullscreen,
      backgroundZoom: kf.backgroundZoom,
      backgroundPanX: kf.backgroundPanX,
      backgroundPanY: kf.backgroundPanY
    })),
    pipSize: editorState.pipSize,
    screenFitMode: editorState.screenFitMode,
    screenTransform: editorState.screenTransform ?? null,
    sourceWidth: editorState.sourceWidth || CANVAS_W,
    sourceHeight: editorState.sourceHeight || CANVAS_H
  };
}

function schedulePreviewRender() {
  if (!isPreviewRenderEnabled()) return;
  if (previewDebounceTimer) clearTimeout(previewDebounceTimer);
  previewDebounceTimer = setTimeout(async () => {
    previewDebounceTimer = null;
    if (previewGenerationInFlight) return;
    const inputs = buildPreviewInputs();
    if (!inputs) return;
    // Hash computation lives on the renderer here because it must match
    // what the main process will use to name the cache file. Keep the
    // payload identical to the preview-render-service normalization.
    let hash;
    try {
      const payload = JSON.stringify({
        takes: inputs.hashTakes,
        sections: inputs.sections.map((s) => ({
          takeId: s.takeId,
          start: Number(s.sourceStart.toFixed(6)),
          end: Number(s.sourceEnd.toFixed(6)),
          bgZoom: Number((s.backgroundZoom ?? 1).toFixed(4)),
          bgPanX: Number((s.backgroundPanX ?? 0).toFixed(4)),
          bgPanY: Number((s.backgroundPanY ?? 0).toFixed(4)),
          image: s.imagePath ?? null
        })),
        keyframes: inputs.keyframes.map((kf) => ({
          t: Number((kf.time || 0).toFixed(4)),
          x: Math.round(kf.pipX || 0),
          y: Math.round(kf.pipY || 0),
          v: kf.pipVisible !== false,
          fs: kf.cameraFullscreen === true,
          bgZ: Number((kf.backgroundZoom ?? 1).toFixed(4)),
          bgX: Number((kf.backgroundPanX ?? 0).toFixed(4)),
          bgY: Number((kf.backgroundPanY ?? 0).toFixed(4))
        })),
        pipSize: Math.round(inputs.pipSize || 0),
        fit: inputs.screenFitMode === 'fit' ? 'fit' : 'fill',
        // Must mirror preview-render-service's normalization (position + key
        // order) so renderer and main compute identical hashes.
        st: inputs.screenTransform
          ? [
              Number(inputs.screenTransform.x.toFixed(2)),
              Number(inputs.screenTransform.y.toFixed(2)),
              Number(inputs.screenTransform.scale.toFixed(4))
            ]
          : null,
        w: Math.round(inputs.sourceWidth || 0),
        h: Math.round(inputs.sourceHeight || 0)
      });
      const buffer = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(payload));
      const hex = Array.from(new Uint8Array(buffer))
        .map((b) => b.toString(16).padStart(2, '0'))
        .join('');
      hash = hex.slice(0, 16);
    } catch (err) {
      console.warn('[Preview] hash failed, skipping render:', err);
      return;
    }
    // If hash matches what we already have cached in the editor, skip.
    if (hash === currentPreviewHash && currentPreviewPath) return;
    previewGenerationInFlight = true;
    try {
      const result = await window.electronAPI.generatePreview({
        projectFolder: inputs.projectFolder,
        timelineHash: hash,
        takes: inputs.takes,
        sections: inputs.sections,
        keyframes: inputs.keyframes,
        pipSize: inputs.pipSize,
        screenFitMode: inputs.screenFitMode,
        screenTransform: inputs.screenTransform,
        sourceWidth: inputs.sourceWidth,
        sourceHeight: inputs.sourceHeight
      });
      // Only accept the result if the timeline has not been edited again
      // in the meantime (i.e. another schedulePreviewRender has queued).
      if (result && !previewDebounceTimer) {
        currentPreviewPath = result.path;
        currentPreviewHash = result.hash;
      }
    } catch (err) {
      console.warn('[Preview] generation failed:', err);
    } finally {
      previewGenerationInFlight = false;
    }
  }, 800);
}

function invalidatePreviewCache() {
  currentPreviewPath = null;
  currentPreviewHash = null;
  if (previewDebounceTimer) {
    clearTimeout(previewDebounceTimer);
    previewDebounceTimer = null;
  }
}

function clearEditorState() {
  editorPause();
  cancelEditorDrawLoop();

  cleanupVideoPool();
  editorState = null;
  proxyStatus.clear();
  undoStack.length = 0;
  redoStack.length = 0;
  waveformPeaks = null;
  systemAudioWaveformPeaks = null;
  setEditorWaveformStatus('');
  setEditorPlaybackStatus('');
  renderWaveform();
  renderSectionMarkers();
  updateSectionZoomControls();
  updateWorkspaceHeader();
  updateUndoRedoButtons();
}

function snapshotTimeline() {
  return {
    sections: editorState.sections.map((s) => ({ ...s })),
    keyframes: editorState.keyframes.map((kf) => ({ ...kf })),
    selectedSectionId: editorState.selectedSectionId,
    selectedSectionIds: new Set(editorState.selectedSectionIds || []),
    duration: editorState.duration,
    screenTransform: editorState.screenTransform ? { ...editorState.screenTransform } : null
  };
}

function restoreSnapshot(snapshot) {
  editorState.sections = snapshot.sections;
  editorState.keyframes = snapshot.keyframes;
  editorState.selectedSectionId = snapshot.selectedSectionId;
  editorState.selectedSectionIds =
    snapshot.selectedSectionIds || new Set([snapshot.selectedSectionId].filter(Boolean));
  editorState.duration = snapshot.duration;
  editorState.screenTransform = snapshot.screenTransform ?? null;
  recalculateTimelinePositions();
  syncSectionAnchorKeyframes();
  renderSectionMarkers();
  updateSectionZoomControls();
  refreshWaveform();
  editorSeek(Math.min(editorState.currentTime, editorState.duration));
  updateUndoRedoButtons();
  scheduleProjectSave();
}

function pushUndo() {
  if (!editorState) return;
  undoStack.push(snapshotTimeline());
  if (undoStack.length > MAX_UNDO) undoStack.shift();
  redoStack.length = 0;
  updateUndoRedoButtons();
}

function editorUndo() {
  if (!editorState || editorState.rendering || undoStack.length === 0) return;
  redoStack.push(snapshotTimeline());
  restoreSnapshot(undoStack.pop());
}

function editorRedo() {
  if (!editorState || editorState.rendering || redoStack.length === 0) return;
  undoStack.push(snapshotTimeline());
  restoreSnapshot(redoStack.pop());
}

function updateUndoRedoButtons() {
  editorUndoBtn.disabled = undoStack.length === 0;
  editorRedoBtn.disabled = redoStack.length === 0;
}

function renderRecentProjects(meta) {
  const projects = Array.isArray(meta?.projects) ? meta.projects : [];
  const lastPath = meta?.lastProjectPath || '';

  recentProjectsList.innerHTML = '';
  if (projects.length === 0) {
    const empty = document.createElement('div');
    empty.className = 'text-sm text-neutral-600 py-2';
    empty.textContent = 'No recent projects yet.';
    recentProjectsList.appendChild(empty);
  } else {
    for (const project of projects) {
      const btn = document.createElement('button');
      btn.className =
        'w-full text-left bg-neutral-900 border border-neutral-800 rounded-lg px-3.5 py-2.5 hover:bg-neutral-800 hover:border-neutral-700 transition-all';
      btn.type = 'button';
      btn.dataset.projectPath = project.projectPath;

      const title = document.createElement('div');
      title.className = 'text-sm text-neutral-100 truncate font-medium';
      title.textContent = project.name || 'Untitled Project';
      const subtitle = document.createElement('div');
      subtitle.className = 'text-xs text-neutral-500 truncate mt-0.5';
      subtitle.textContent = `${project.projectPath} • ${formatProjectDate(project.updatedAt)}`;
      btn.appendChild(title);
      btn.appendChild(subtitle);
      recentProjectsList.appendChild(btn);
    }
  }

  const last = projects.find((project) => project.projectPath === lastPath) || projects[0];
  if (last) {
    lastProjectName.textContent = last.name || 'Untitled Project';
    lastProjectPath.textContent = last.projectPath;
    resumeLastBtn.dataset.projectPath = last.projectPath;
    lastProjectRow.classList.remove('hidden');
  } else {
    lastProjectRow.classList.add('hidden');
    resumeLastBtn.dataset.projectPath = '';
  }
}

function clearProjectHomeMessage() {
  projectHomeMessage.textContent = '';
  projectHomeMessage.className = 'hidden rounded-lg border px-3 py-2 text-sm';
}

function showProjectHomeMessage(message, tone = 'error') {
  if (!message) {
    clearProjectHomeMessage();
    return;
  }

  projectHomeMessage.textContent = message;
  projectHomeMessage.className = `rounded-lg border px-3 py-2 text-sm ${bannerToneClasses(tone)}`;
}

async function refreshRecentProjects() {
  try {
    const recent = await window.electronAPI.projectListRecent(8);
    renderRecentProjects(recent || {});
  } catch (error) {
    console.error('Failed to list recent projects:', error);
    renderRecentProjects({ projects: [], lastProjectPath: null });
  }
}

async function activateProject(projectPath, project, preferredView = 'recording') {
  if (!projectPath || !project) return;

  await flushScheduledProjectSave();
  clearEditorState();
  activeProjectSession += 1;

  activeProjectPath = projectPath;
  activeProject = project;
  saveFolder = projectPath;
  editorScreenFitSelect.value = project.settings?.screenFitMode === 'fit' ? 'fit' : 'fill';
  hideFromRecording = project.settings?.hideFromRecording === false ? 'false' : 'true';
  exportAudioPresetSelect.value = normalizeExportAudioPreset(project.settings?.exportAudioPreset);
  exportVideoPresetSelect.value = normalizeExportVideoPreset(project.settings?.exportVideoPreset);
  await syncContentProtection();

  if (
    project.timeline &&
    Array.isArray(project.timeline.sections) &&
    project.timeline.sections.length > 0
  ) {
    enterEditor(project.timeline.sections, {
      duration: project.timeline.duration || 0,
      keyframes: project.timeline.keyframes || [],
      selectedSectionId: project.timeline.selectedSectionId || null,
      hasCamera: !!project.timeline.hasCamera,
      sourceWidth: project.timeline.sourceWidth || null,
      sourceHeight: project.timeline.sourceHeight || null,
      screenTransform: project.settings?.screenTransform ?? null,
      initialView: preferredView === 'recording' ? 'recording' : 'timeline'
    });
  } else {
    setWorkspaceView('recording');
  }

  await window.electronAPI.projectSetLast(projectPath);
  updateWorkspaceHeader();

  // Queue background proxy generation for any takes missing a proxy OR
  // still carrying a legacy `-proxy.mp4` (pre-v2) file. Legacy proxies were
  // CFR-normalized and drift against the raw camera stream on long
  // recordings, which is the root cause of the freeze-and-desync behavior
  // we observed in editor playback before switching to PTS-preserving
  // proxies. Clearing the stored path here forces the main process to
  // produce a fresh v2 proxy next time the editor plays the take.
  if (Array.isArray(project.takes)) {
    let needsMarkerUpdate = false;
    let needsProjectSave = false;
    for (const take of project.takes) {
      // Drop any legacy (pre-v2) screen proxy so the editor does not pick
      // up a CFR-normalized file that would drift against the raw camera.
      const hasLegacyScreenProxy =
        typeof take.proxyPath === 'string' &&
        take.proxyPath.length > 0 &&
        !take.proxyPath.endsWith('-proxy-v2.mp4');
      if (hasLegacyScreenProxy) {
        take.proxyPath = null;
        needsProjectSave = true;
      }
      const hasLegacyCameraProxy =
        typeof take.cameraProxyPath === 'string' &&
        take.cameraProxyPath.length > 0 &&
        !take.cameraProxyPath.endsWith('-proxy-v2.mp4');
      if (hasLegacyCameraProxy) {
        take.cameraProxyPath = null;
        needsProjectSave = true;
      }
      if (!take.proxyPath && take.screenPath) {
        proxyStatus.set(take.id, { status: 'pending', percent: 0 });
        needsMarkerUpdate = true;
        window.electronAPI
          .generateProxy({
            takeId: take.id,
            screenPath: take.screenPath,
            projectFolder: projectPath,
            durationSec: take.duration || 0,
            kind: 'screen'
          })
          .catch((err) => console.warn('[Proxy] Failed to start proxy generation:', err));
      }
      // Independently kick off the camera proxy so the editor decode load
      // drops to two lightweight H.264 streams once both proxies land.
      if (!take.cameraProxyPath && take.cameraPath) {
        window.electronAPI
          .generateProxy({
            takeId: take.id,
            inputPath: take.cameraPath,
            projectFolder: projectPath,
            durationSec: take.duration || 0,
            kind: 'camera'
          })
          .catch((err) => console.warn('[Proxy] Failed to start camera proxy generation:', err));
      }
    }
    if (needsMarkerUpdate) renderSectionMarkers();
    if (needsProjectSave) scheduleProjectSave();
  }
}

async function ensureMediaInitialized() {
  if (mediaInitialized) return;
  mediaInitialized = true;
  try {
    await enumerateDevices();
  } catch (error) {
    console.error('Device enumeration failed:', error);
    // Reset so reopening the recording view retries instead of leaving the
    // selectors permanently empty.
    mediaInitialized = false;
    resetDeviceSelects();
    showRecordingNotice(DEVICE_ENUMERATION_ERROR_MESSAGE, 'error');
    return;
  }
  const failedStreams = [];
  try {
    await updateScreenStream();
  } catch (error) {
    console.warn('Screen source init failed:', error);
    failedStreams.push('screen');
  }
  try {
    await updateCameraStream();
  } catch (error) {
    console.warn('Camera source init failed:', error);
    failedStreams.push('camera');
  }
  try {
    await updateAudioStream();
  } catch (error) {
    console.warn('Audio source init failed:', error);
    failedStreams.push('microphone');
  }
  const failureNotice = mediaInitFailureNotice(failedStreams);
  if (failureNotice) showRecordingNotice(failureNotice, 'warning');
  if (activeWorkspaceView === 'recording') updatePreview();
}

async function syncContentProtection() {
  const enabled = hideFromRecording === 'true';
  contentProtectionToggle.checked = enabled;

  try {
    await window.electronAPI.setContentProtection(enabled);
  } catch (error) {
    console.error('Failed to update content protection:', error);
    showRecordingNotice(CONTENT_PROTECTION_ERROR_MESSAGE, 'warning');
  }
}

function findSectionForTime(time) {
  if (!editorState || !editorState.sections || editorState.sections.length === 0) return null;
  const sections = editorState.sections;
  for (let i = 0; i < sections.length; i++) {
    const section = sections[i];
    const isLast = i === sections.length - 1;
    if (time >= section.start && (time < section.end || (isLast && time <= section.end + 0.001))) {
      return section;
    }
  }
  if (time < sections[0].start) return sections[0];
  return sections[sections.length - 1];
}

function getSelectedSection() {
  if (!editorState || !editorState.sections || editorState.sections.length === 0) return null;
  return (
    editorState.sections.find((section) => section.id === editorState.selectedSectionId) ||
    editorState.sections[0]
  );
}

function getSectionBackgroundZoom(sectionId) {
  if (!editorState || !sectionId) return DEFAULT_SECTION_ZOOM;
  const anchor = editorState.keyframes.find((kf) => kf.sectionId === sectionId);
  return clampSectionZoom(anchor?.backgroundZoom);
}

function getSectionBackgroundPan(sectionId) {
  if (!editorState || !sectionId) return { x: 0, y: 0 };
  const anchor = editorState.keyframes.find((kf) => kf.sectionId === sectionId);
  return {
    x: clampSectionPan(anchor?.backgroundPanX),
    y: clampSectionPan(anchor?.backgroundPanY)
  };
}

function updateSectionZoomControls() {
  if (!editorBgZoomInput || !editorBgZoomValue) return;
  const selectedSection = getSelectedSection();
  const disabled = !editorState || editorState.rendering || !selectedSection;
  const zoom = selectedSection
    ? getSectionBackgroundZoom(selectedSection.id)
    : DEFAULT_SECTION_ZOOM;
  editorBgZoomInput.disabled = disabled;
  editorBgZoomInput.value = String(zoom);
  editorBgZoomValue.textContent = formatSectionZoom(zoom);
}

function getSectionAnchorKeyframe(sectionId, createIfMissing) {
  if (!editorState || !sectionId) return null;

  let anchor = editorState.keyframes.find((kf) => kf.sectionId === sectionId);
  if (anchor || !createIfMissing) return anchor || null;

  const section = editorState.sections.find((s) => s.id === sectionId);
  if (!section) return null;

  const fallback = getStateAtTime(section.start);
  anchor = {
    time: section.start,
    pipX: fallback.pipX,
    pipY: fallback.pipY,
    pipVisible: fallback.pipVisible,
    cameraFullscreen: fallback.cameraFullscreen || false,
    backgroundZoom: clampSectionZoom(fallback.backgroundZoom),
    backgroundPanX: clampSectionPan(fallback.backgroundPanX),
    backgroundPanY: clampSectionPan(fallback.backgroundPanY),
    sectionId: section.id,
    autoSection: true
  };
  editorState.keyframes.push(anchor);
  editorState.keyframes.sort((a, b) => a.time - b.time);
  return anchor;
}

function syncSectionAnchorKeyframes() {
  if (!editorState || !editorState.sections || editorState.sections.length === 0) return;

  const manual = editorState.keyframes
    .filter((kf) => !kf.sectionId)
    .map((kf) => ({
      ...kf,
      backgroundZoom: clampSectionZoom(kf.backgroundZoom),
      backgroundPanX: clampSectionPan(kf.backgroundPanX),
      backgroundPanY: clampSectionPan(kf.backgroundPanY)
    }));
  const sectionAnchors = editorState.sections.map((section) => {
    const existing = editorState.keyframes.find((kf) => kf.sectionId === section.id);
    return {
      time: section.start,
      pipX: existing ? existing.pipX : editorState.defaultPipX,
      pipY: existing ? existing.pipY : editorState.defaultPipY,
      pipVisible: existing ? existing.pipVisible : true,
      cameraFullscreen: existing ? !!existing.cameraFullscreen : false,
      backgroundZoom: existing ? clampSectionZoom(existing.backgroundZoom) : DEFAULT_SECTION_ZOOM,
      backgroundPanX: existing ? clampSectionPan(existing.backgroundPanX) : 0,
      backgroundPanY: existing ? clampSectionPan(existing.backgroundPanY) : 0,
      sectionId: section.id,
      autoSection: true
    };
  });

  editorState.keyframes = [...sectionAnchors, ...manual].sort((a, b) => a.time - b.time);

  if (!editorState.sections.some((section) => section.id === editorState.selectedSectionId)) {
    editorState.selectedSectionId = editorState.sections[0].id;
  }
}

function selectEditorSection(sectionId, shiftKey) {
  if (!editorState || !editorState.sections || editorState.sections.length === 0) return;
  if (!editorState.sections.some((section) => section.id === sectionId)) return;
  commitSectionZoomChange();

  if (shiftKey && editorState.selectedSectionId) {
    const anchorIndex = editorState.sections.findIndex(
      (s) => s.id === editorState.selectedSectionId
    );
    const targetIndex = editorState.sections.findIndex((s) => s.id === sectionId);
    if (anchorIndex >= 0 && targetIndex >= 0) {
      const lo = Math.min(anchorIndex, targetIndex);
      const hi = Math.max(anchorIndex, targetIndex);
      editorState.selectedSectionIds = new Set(
        editorState.sections.slice(lo, hi + 1).map((s) => s.id)
      );
    }
  } else {
    editorState.selectedSectionId = sectionId;
    editorState.selectedSectionIds = new Set([sectionId]);
  }

  renderSectionMarkers();
  updateSectionZoomControls();
  updateEditorTimeDisplay();
  scheduleProjectSave();
}

function applyStyleToFutureSections() {
  if (!editorState || !editorState.sections || editorState.sections.length === 0) return;

  const currentSection = getSelectedSection();
  if (!currentSection) return;

  const currentAnchor = getSectionAnchorKeyframe(currentSection.id, true);
  if (!currentAnchor) return;

  const currentIndex = editorState.sections.findIndex((s) => s.id === currentSection.id);
  const futureSections = editorState.sections.slice(currentIndex + 1);
  if (futureSections.length === 0) return;

  pushUndo();

  for (const section of futureSections) {
    const anchor = getSectionAnchorKeyframe(section.id, true);
    if (!anchor) continue;
    anchor.pipX = currentAnchor.pipX;
    anchor.pipY = currentAnchor.pipY;
    anchor.pipVisible = currentAnchor.pipVisible;
    anchor.cameraFullscreen = currentAnchor.cameraFullscreen;
    anchor.backgroundZoom = clampSectionZoom(currentAnchor.backgroundZoom);
    anchor.backgroundPanX = clampSectionPan(currentAnchor.backgroundPanX);
    anchor.backgroundPanY = clampSectionPan(currentAnchor.backgroundPanY);
  }

  renderSectionMarkers();
  updateSectionZoomControls();
  editorSeek(editorState.currentTime);
  updateEditorTimeDisplay();
  scheduleProjectSave();
}

function _deleteNearestKeyframe() {
  if (!editorState || !Array.isArray(editorState.keyframes)) return;

  const manualKeyframes = editorState.keyframes.filter((kf) => !kf.sectionId);
  if (manualKeyframes.length === 0) return;

  const currentTime = Number(editorState.currentTime) || 0;
  let nearest = manualKeyframes[0];
  let nearestDistance = Math.abs((Number(nearest.time) || 0) - currentTime);

  for (let i = 1; i < manualKeyframes.length; i++) {
    const candidate = manualKeyframes[i];
    const distance = Math.abs((Number(candidate.time) || 0) - currentTime);
    if (distance < nearestDistance) {
      nearest = candidate;
      nearestDistance = distance;
    }
  }

  const nearestTime = Number(nearest.time) || 0;
  editorState.keyframes = editorState.keyframes.filter((kf) => {
    if (kf.sectionId) return true;
    const time = Number(kf.time) || 0;
    return time !== nearestTime;
  });

  renderSectionMarkers();
  editorSeek(currentTime);
  updateEditorTimeDisplay();
  scheduleProjectSave();
}

// Removed bad takes are derived on every render from the stored utterances
// and the current sections, never persisted separately, so undo/redo keeps
// the panel consistent for free.
function collectRemovedTakesByTake() {
  const removedByTake = new Map();
  if (!editorState?.sections?.length || !activeProject?.takes?.length) return removedByTake;
  for (const take of activeProject.takes) {
    if (!take?.id || !Array.isArray(take.transcriptSegments) || take.transcriptSegments.length === 0) {
      continue;
    }
    const takeSections = editorState.sections.filter((section) => section.takeId === take.id);
    if (takeSections.length === 0) continue;
    const removed = deriveRemovedTakeSegments({
      sections: takeSections,
      utterances: take.transcriptSegments
    });
    if (removed.length > 0) removedByTake.set(take.id, removed);
  }
  return removedByTake;
}

// Badge colors follow the timeline's audio tracks: the voice is sky blue
// like the mic waveform, screen system audio neutral gray like its track.
const TRANSCRIPT_LAYER_BADGE_CLASS = {
  voice: 'border-sky-500/40 text-sky-300/90',
  system: 'border-neutral-600 text-neutral-400'
};

function buildTranscriptLayerBadge(role, label) {
  const badge = document.createElement('span');
  badge.className = `shrink-0 text-[10px] leading-4 px-1.5 rounded border font-medium ${TRANSCRIPT_LAYER_BADGE_CLASS[role] || TRANSCRIPT_LAYER_BADGE_CLASS.system}`;
  badge.textContent = label;
  badge.title = `Heard on the ${label.toLowerCase()} audio layer`;
  return badge;
}

function buildLayerTranscriptLine({ role, label, text }, textClass) {
  const line = document.createElement('div');
  line.className = 'mt-1 flex items-start gap-2';
  line.appendChild(buildTranscriptLayerBadge(role, label));
  const body = document.createElement('span');
  body.className = `text-sm leading-snug ${textClass}`;
  body.textContent = text;
  line.appendChild(body);
  return line;
}

function buildPlainTranscriptLine(transcript, textClass) {
  const text = document.createElement('div');
  text.className = `mt-1 text-sm leading-snug ${textClass}`;
  text.textContent = transcript || 'No transcript captured for this section.';
  return text;
}

function buildRemovedTakeRow(takeId, removed, voiceLayer) {
  const row = document.createElement('div');
  row.className =
    'w-full text-left rounded-lg px-3 py-2 border border-dashed border-neutral-800 opacity-70';

  const header = document.createElement('div');
  header.className = 'flex items-center justify-between gap-2';
  const meta = document.createElement('div');
  meta.className = 'text-xs text-amber-600/80 font-mono tabular-nums';
  const take = activeProject?.takes?.find((candidate) => candidate.id === takeId);
  const reason = findRemovalReason(removed, take?.aiEditRemovals);
  const reasonText = reason ? ` · ${AI_EDIT_REASON_LABELS[reason]}` : '';
  meta.textContent = `Removed${reasonText} · ${Math.max(0, removed.end - removed.start).toFixed(1)}s`;
  const restoreBtn = document.createElement('button');
  restoreBtn.type = 'button';
  restoreBtn.className =
    'text-[11px] px-2 py-0.5 rounded-md border border-neutral-700 text-neutral-400 hover:text-neutral-200 hover:border-neutral-500 transition-colors';
  restoreBtn.textContent = 'Restore';
  restoreBtn.title = 'Put this removed take back on the timeline';
  restoreBtn.addEventListener('click', () => {
    restoreRemovedTakeSegment(takeId, removed);
  });
  header.appendChild(meta);
  header.appendChild(restoreBtn);

  row.appendChild(header);
  if (voiceLayer) {
    row.appendChild(
      buildLayerTranscriptLine(
        { role: 'voice', label: transcriptLayerLabel(voiceLayer.layer), text: removed.text },
        'text-neutral-600 line-through'
      )
    );
  } else {
    const text = document.createElement('div');
    text.className = 'mt-1 text-sm leading-snug text-neutral-600 line-through';
    text.textContent = removed.text;
    row.appendChild(text);
  }
  return row;
}

function renderSectionTranscriptList() {
  if (!editorState || !editorState.sections || editorState.sections.length === 0) {
    if (editorRestoreAllBtn) editorRestoreAllBtn.classList.add('hidden');
    if (editorHideRemovedBtn) editorHideRemovedBtn.classList.add('hidden');
    editorSectionTranscriptList.innerHTML =
      '<div class="text-xs text-neutral-500 px-1">No sections available.</div>';
    return;
  }

  const removedByTake = collectRemovedTakesByTake();
  if (editorRestoreAllBtn) {
    editorRestoreAllBtn.classList.toggle('hidden', removedByTake.size === 0);
  }
  updateHideRemovedButton(removedByTake.size > 0);
  const entries = buildTranscriptViewEntries({
    sections: editorState.sections,
    removedByTake: hideRemovedEntries ? new Map() : removedByTake
  });
  const layersByTake = new Map();
  for (const take of activeProject?.takes || []) {
    if (take?.id) layersByTake.set(take.id, resolveTakeTranscriptLayers(take));
  }

  editorSectionTranscriptList.innerHTML = '';
  for (const entry of entries) {
    if (entry.kind === 'removed') {
      // Removed takes come from the voice words.
      const voiceLayer = (layersByTake.get(entry.takeId) || []).find(
        (layer) => layer.role === 'voice'
      );
      editorSectionTranscriptList.appendChild(
        buildRemovedTakeRow(entry.takeId, entry.removed, voiceLayer)
      );
      continue;
    }
    const section = entry.section;
    const inSelection = editorState.selectedSectionIds?.has(section.id);
    const selected = inSelection || section.id === editorState.selectedSectionId;
    const transcript = normalizeTranscriptText(section.transcript);
    const takeLayers = layersByTake.get(section.takeId) || [];
    const layerLines =
      takeLayers.length > 0
        ? buildSectionLayerTranscripts({
            sourceStart: Number(section.sourceStart),
            sourceEnd: Number(section.sourceEnd),
            layers: takeLayers
          })
        : [];

    const row = document.createElement('button');
    row.type = 'button';
    row.dataset.sectionId = section.id;
    row.className = `w-full text-left rounded-lg px-3 py-2 transition-all ${selected ? 'bg-neutral-800' : 'hover:bg-neutral-900'}`;

    const meta = document.createElement('div');
    meta.className = 'text-xs text-neutral-500 font-mono tabular-nums';
    meta.textContent = `${section.label} (${formatTime(section.start)} - ${formatTime(section.end)})`;

    row.appendChild(meta);
    if (layerLines.length > 0) {
      for (const line of layerLines) {
        row.appendChild(buildLayerTranscriptLine(line, 'text-neutral-300'));
      }
    } else if (takeLayers.length > 0) {
      // Transcribed take, but no words fall inside this section.
      row.appendChild(buildPlainTranscriptLine('', 'text-neutral-600 italic'));
    } else {
      // Never transcribed on demand: show whatever text the section carries.
      row.appendChild(
        buildPlainTranscriptLine(
          transcript,
          transcript ? 'text-neutral-300' : 'text-neutral-600 italic'
        )
      );
    }
    row.addEventListener('click', () => {
      selectEditorSection(section.id);
      // Look the section up fresh: cut/remove/undo wholesale-replace the
      // section objects, so the closure's copy may hold stale times.
      const current = editorState?.sections?.find((s) => s.id === section.id);
      if (current) editorSeek(current.start);
    });

    editorSectionTranscriptList.appendChild(row);
  }
  centerTranscriptOnSelection();
}

function getWaveformBucketCount() {
  return resolveWaveformBucketCount({
    viewportWidth: editorTimelineWrapper.clientWidth,
    zoom: timelineZoom
  });
}

function computePeaksFromEnvelopeCache(cache, numBuckets) {
  if (!editorState || !editorState.sections || editorState.sections.length === 0) return null;
  return composeTimelinePeaks({
    sections: editorState.sections,
    totalDuration: editorState.duration,
    envelopes: cache,
    bucketCount: numBuckets
  }).peaks;
}

function computeWaveformPeaksFromCache(numBuckets = getWaveformBucketCount()) {
  return computePeaksFromEnvelopeCache(takeAudioPeakEnvelopeCache, numBuckets);
}

function computeSystemAudioPeaksFromCache(numBuckets = getWaveformBucketCount()) {
  return computePeaksFromEnvelopeCache(takeSystemAudioPeakEnvelopeCache, numBuckets);
}

function refreshWaveform() {
  if (!editorState) return;
  const bucketCount = getWaveformBucketCount();
  waveformPeaks = computeWaveformPeaksFromCache(bucketCount);
  systemAudioWaveformPeaks = computeSystemAudioPeaksFromCache(bucketCount);
  renderWaveform();
}

async function rebuildWaveformFromMedia() {
  const peaks = await extractWaveformPeaks(getWaveformBucketCount());
  if (!editorState || peaks === undefined) return;
  waveformPeaks = peaks;
  renderWaveform();
}

async function decodeTakeAudioFile(filePath) {
  const url = pathToFileUrl(filePath);
  const response = await fetch(url);
  const arrayBuffer = await response.arrayBuffer();
  const offlineCtx = new OfflineAudioContext(1, 1, 44100);
  return offlineCtx.decodeAudioData(arrayBuffer);
}

async function decodeFirstWaveformCandidate(candidates, takeId, trackLabel) {
  let failedCount = 0;
  for (const filePath of candidates) {
    try {
      return {
        audioBuffer: await decodeTakeAudioFile(filePath),
        failedCount
      };
    } catch (error) {
      failedCount++;
      console.warn(
        `Failed to decode ${trackLabel} waveform source for take ${takeId}; trying fallback:`,
        error
      );
    }
  }
  return { audioBuffer: null, failedCount };
}

function cacheWaveformBuffer(takeId, audioBuffer, envelopeCache, balanceCache = null) {
  const balance = getBufferChannelBalance(audioBuffer);
  if (balanceCache) balanceCache.set(takeId, balance);
  const channelData = audioBuffer.getChannelData(
    pickWaveformChannel(balance)
  );
  envelopeCache.set(
    takeId,
    buildPeakEnvelope({
      samples: channelData,
      sampleRate: audioBuffer.sampleRate
    })
  );
}

async function extractWaveformPeaks(numBuckets = 800) {
  if (!editorState || !editorState.sections || editorState.sections.length === 0) return null;

  const generation = ++waveformLoadGeneration;
  try {
    const referencedTakeIds = [...new Set(editorState.sections.map((section) => section.takeId))];
    const plans = [];
    let candidateSourceCount = 0;
    for (const takeId of referencedTakeIds) {
      if (!takeId) continue;
      const take = activeProject?.takes?.find((candidate) => candidate.id === takeId);
      if (!take) continue;
      const sources = getWaveformDecodeSources(take);
      candidateSourceCount += sources.micCandidates.length + sources.systemCandidates.length;
      plans.push({ takeId, sources });
    }

    setEditorWaveformStatus(
      candidateSourceCount > 0 ? 'Loading audio waveform…' : 'No audio track on this timeline.',
      'neutral'
    );

    let decodedTrackCount = 0;
    let failedTrackCount = 0;
    for (const { takeId, sources } of plans) {
      if (generation !== waveformLoadGeneration) return undefined;

      if (takeAudioPeakEnvelopeCache.has(takeId)) {
        decodedTrackCount++;
      } else if (sources.micCandidates.length > 0) {
        const decoded = await decodeFirstWaveformCandidate(
          sources.micCandidates,
          takeId,
          'microphone'
        );
        if (generation !== waveformLoadGeneration) return undefined;
        failedTrackCount += decoded.failedCount;
        if (decoded.audioBuffer) {
          cacheWaveformBuffer(
            takeId,
            decoded.audioBuffer,
            takeAudioPeakEnvelopeCache,
            takeAudioBalanceCache
          );
          decodedTrackCount++;
        }
      }
      applyPlaybackChannelRebalance(takeId);

      if (takeSystemAudioPeakEnvelopeCache.has(takeId)) {
        decodedTrackCount++;
      } else if (sources.systemCandidates.length > 0) {
        const decoded = await decodeFirstWaveformCandidate(
          sources.systemCandidates,
          takeId,
          'system audio'
        );
        if (generation !== waveformLoadGeneration) return undefined;
        failedTrackCount += decoded.failedCount;
        if (decoded.audioBuffer) {
          cacheWaveformBuffer(
            takeId,
            decoded.audioBuffer,
            takeSystemAudioPeakEnvelopeCache
          );
          decodedTrackCount++;
        }
      }
    }

    if (generation !== waveformLoadGeneration) return undefined;
    const loadStatus = resolveWaveformLoadStatus({
      loading: false,
      candidateSourceCount,
      decodedTrackCount,
      failedTrackCount
    });
    if (loadStatus === 'ready' && failedTrackCount > 0) {
      setEditorWaveformStatus(
        'Some waveform sources were unavailable; playback and export audio are unchanged.',
        'warning'
      );
    } else if (loadStatus === 'ready') {
      setEditorWaveformStatus('');
    } else if (loadStatus === 'no-audio') {
      setEditorWaveformStatus('No audio track on this timeline.', 'neutral');
    } else if (loadStatus === 'error') {
      setEditorWaveformStatus(
        'Waveform unavailable — this does not mean the take is silent.',
        'error'
      );
    }
    systemAudioWaveformPeaks = computeSystemAudioPeaksFromCache(numBuckets);
    return computeWaveformPeaksFromCache(numBuckets);
  } catch (err) {
    console.warn('Failed to extract waveform:', err);
    if (generation === waveformLoadGeneration) {
      setEditorWaveformStatus(
        'Waveform unavailable — this does not mean the take is silent.',
        'error'
      );
    }
    return null;
  }
}

function drawWaveformBars(wCtx, peaks, totalWidth, baseline, halfHeight, color) {
  if (!peaks || peaks.length === 0) return;
  const barWidth = totalWidth / peaks.length;
  wCtx.fillStyle = color;
  for (let i = 0; i < peaks.length; i++) {
    const barHeight = peaks[i] * halfHeight * 0.9;
    const x = i * barWidth;
    wCtx.fillRect(x, baseline - barHeight, Math.max(1, barWidth - 0.5), barHeight * 2);
  }
}

function drawTrackWaveform(canvas, peaks, color) {
  if (!canvas) return;
  const rect = canvas.parentElement.getBoundingClientRect();
  // The timeline can be 50x wider than the viewport. A matching 40k+ backing
  // canvas wastes memory and may exceed Chromium's canvas limits; the cached
  // waveform itself is capped at this same useful-detail ceiling.
  canvas.width = Math.max(1, Math.min(4096, Math.round(rect.width * devicePixelRatio)));
  canvas.height = Math.round(rect.height * devicePixelRatio);
  const wCtx = canvas.getContext('2d');
  wCtx.clearRect(0, 0, canvas.width, canvas.height);
  if (!peaks || peaks.length === 0) return;
  drawWaveformBars(wCtx, peaks, canvas.width, canvas.height / 2, canvas.height / 2, color);
}

function renderWaveform() {
  // Mic / PiP audio gets the sky-blue color the camera track uses elsewhere
  // so it visually reads as "the audio that belongs to the PiP video". System
  // audio gets the neutral gray so it reads as "ambient screen sound".
  drawTrackWaveform(editorWaveformCanvas, waveformPeaks, 'rgba(14, 165, 233, 0.7)');

  const hasSystem = systemAudioWaveformPeaks && systemAudioWaveformPeaks.length > 0;
  if (editorSystemAudioTrack) {
    editorSystemAudioTrack.style.display = hasSystem ? '' : 'none';
  }
  if (systemAudioTrackLabel) {
    systemAudioTrackLabel.style.display = hasSystem ? '' : 'none';
  }
  if (hasSystem) {
    drawTrackWaveform(
      editorSystemAudioCanvas,
      systemAudioWaveformPeaks,
      'rgba(163, 163, 163, 0.65)'
    );
  } else if (editorSystemAudioCanvas) {
    // Ensure the system canvas is cleared so a later hide/show cycle does not
    // flash the previous take's waveform.
    const sysCtx = editorSystemAudioCanvas.getContext('2d');
    sysCtx.clearRect(0, 0, editorSystemAudioCanvas.width, editorSystemAudioCanvas.height);
  }
}

function renderSectionMarkers() {
  if (
    !editorState ||
    !editorState.duration ||
    !editorState.sections ||
    editorState.sections.length === 0
  ) {
    editorSectionMarkers.innerHTML = '';
    renderSectionTranscriptList();
    return;
  }

  editorSectionMarkers.innerHTML = '';
  for (const section of editorState.sections) {
    const sectionStart = (section.start / editorState.duration) * 100;
    const sectionWidth = Math.max(
      0.35,
      ((section.end - section.start) / editorState.duration) * 100
    );
    const inSelection = editorState.selectedSectionIds?.has(section.id);
    const selected = inSelection || section.id === editorState.selectedSectionId;
    const hasImage = !!section.imagePath;
    const baseColor = hasImage
      ? section.index % 2 === 0
        ? 'rgba(76,29,149,0.45)'
        : 'rgba(88,28,135,0.4)'
      : section.index % 2 === 0
        ? 'rgba(23,23,23,0.72)'
        : 'rgba(38,38,38,0.68)';

    const band = document.createElement('div');
    band.className = 'absolute top-0 bottom-0';
    band.dataset.sectionId = section.id;
    band.style.left = sectionStart + '%';
    band.style.width = sectionWidth + '%';
    band.style.backgroundColor = selected
      ? hasImage
        ? 'rgba(139,92,246,0.25)'
        : 'rgba(255,255,255,0.12)'
      : baseColor;
    band.style.borderLeft = section.index === 0 ? 'none' : '1px solid rgba(10,10,10,0.9)';
    if (selected) {
      band.style.boxShadow = 'inset 0 0 0 2px rgba(255,255,255,0.3)';
    }
    const transcriptPreview = normalizeTranscriptText(section.transcript);
    band.title = transcriptPreview
      ? `${section.label}: ${formatTime(section.start)} - ${formatTime(section.end)}\n${transcriptPreview}`
      : `${section.label}: ${formatTime(section.start)} - ${formatTime(section.end)}`;
    const label = document.createElement('div');
    label.className = 'absolute text-[10px] font-medium pointer-events-none';
    label.style.left = '6px';
    label.style.top = '50%';
    label.style.transform = 'translateY(-50%)';
    label.style.color = selected ? 'rgba(255,255,255,0.9)' : 'rgba(163,163,163,0.8)';
    label.textContent = hasImage ? `${section.index + 1} IMG` : String(section.index + 1);
    band.appendChild(label);
    if (selected) {
      const leftHandle = document.createElement('div');
      leftHandle.dataset.trimEdge = 'left';
      leftHandle.dataset.sectionId = section.id;
      leftHandle.style.cssText =
        'position:absolute;top:0;bottom:0;left:0;width:6px;cursor:col-resize;z-index:30;border-left:3px solid rgba(255,255,255,0.5);';
      band.appendChild(leftHandle);
      const rightHandle = document.createElement('div');
      rightHandle.dataset.trimEdge = 'right';
      rightHandle.dataset.sectionId = section.id;
      rightHandle.style.cssText =
        'position:absolute;top:0;bottom:0;right:0;width:6px;cursor:col-resize;z-index:30;border-right:3px solid rgba(255,255,255,0.5);';
      band.appendChild(rightHandle);
    }
    const takeProxy = proxyStatus.get(section.takeId);
    if (takeProxy && takeProxy.status === 'pending') {
      const pct = Math.round((takeProxy.percent || 0) * 100);
      const proxyBar = document.createElement('div');
      proxyBar.className = 'absolute bottom-0 left-0 pointer-events-none';
      proxyBar.dataset.proxyBar = section.takeId;
      proxyBar.style.cssText = `height:3px;width:${pct}%;background:rgba(251,191,36,0.85);z-index:10;transition:width 0.3s ease;`;
      proxyBar.title = `Optimizing for editing\u2026 ${pct}%`;
      band.appendChild(proxyBar);
    }

    editorSectionMarkers.appendChild(band);

    if (section.index < editorState.sections.length - 1) {
      const cut = document.createElement('div');
      cut.className = 'absolute top-0 bottom-0 pointer-events-none';
      cut.style.left = `${(section.end / editorState.duration) * 100}%`;
      cut.style.width = '3px';
      cut.style.transform = 'translateX(-1.5px)';
      cut.style.backgroundColor = 'rgba(255,255,255,0.25)';
      editorSectionMarkers.appendChild(cut);
    }
  }
  renderSectionTranscriptList();
  renderCameraMarkers();
}

function updateProxyProgressBars(takeId, percent) {
  const pct = Math.round(percent * 100);
  const bars = editorSectionMarkers.querySelectorAll(`[data-proxy-bar="${takeId}"]`);
  for (const bar of bars) {
    bar.style.width = `${pct}%`;
    bar.title = `Optimizing for editing\u2026 ${pct}%`;
  }
}

function renderCameraMarkers() {
  if (!editorCameraMarkers) return;
  editorCameraMarkers.innerHTML = '';

  const showCameraTrack = editorState && editorState.hasCamera;
  if (editorCameraTrack) editorCameraTrack.style.display = showCameraTrack ? '' : 'none';
  if (cameraTrackLabel) cameraTrackLabel.style.display = showCameraTrack ? '' : 'none';

  if (
    !showCameraTrack ||
    !editorState.duration ||
    !editorState.sections ||
    editorState.sections.length === 0
  )
    return;

  for (const section of editorState.sections) {
    const anchor = editorState.keyframes.find((kf) => kf.sectionId === section.id);
    const pipVisible = anchor ? anchor.pipVisible : true;
    const cameraFullscreen = anchor ? !!anchor.cameraFullscreen : false;

    const sectionStart = (section.start / editorState.duration) * 100;
    const sectionWidth = Math.max(
      0.35,
      ((section.end - section.start) / editorState.duration) * 100
    );
    const inSelection = editorState.selectedSectionIds?.has(section.id);
    const selected = inSelection || section.id === editorState.selectedSectionId;

    const band = document.createElement('div');
    band.className = 'absolute top-0 bottom-0';
    band.dataset.sectionId = section.id;
    band.style.left = sectionStart + '%';
    band.style.width = sectionWidth + '%';

    if (cameraFullscreen) {
      band.style.backgroundColor = selected ? 'rgba(59,130,246,0.35)' : 'rgba(59,130,246,0.2)';
    } else if (pipVisible) {
      band.style.backgroundColor = selected ? 'rgba(59,130,246,0.25)' : 'rgba(59,130,246,0.12)';
    } else {
      band.style.backgroundColor = selected ? 'rgba(255,255,255,0.08)' : 'rgba(23,23,23,0.5)';
    }

    band.style.borderLeft = section.index === 0 ? 'none' : '1px solid rgba(10,10,10,0.7)';

    const label = document.createElement('div');
    label.className = 'absolute text-[8px] font-medium pointer-events-none truncate';
    label.style.cssText = 'left:4px;top:50%;transform:translateY(-50%);right:4px;';
    label.style.color = pipVisible ? 'rgba(147,197,253,0.7)' : 'rgba(100,100,100,0.5)';
    label.textContent = cameraFullscreen ? 'Full' : pipVisible ? 'PiP' : 'Off';
    band.appendChild(label);

    editorCameraMarkers.appendChild(band);
  }
}

function startTrimDrag(e, sectionId, edge) {
  const section = editorState.sections.find((s) => s.id === sectionId);
  if (!section) return;
  pushUndo();
  editorPause();
  e.preventDefault();
  const rect = editorTimeline.getBoundingClientRect();
  trimDragState = {
    sectionId,
    edge,
    originalSourceStart: section.sourceStart,
    originalSourceEnd: section.sourceEnd,
    originalStart: section.start,
    originalEnd: section.end,
    startMouseX: e.clientX,
    pixelsPerSecond: rect.width / editorState.duration
  };
  document.body.style.cursor = 'col-resize';
  const onMove = (e2) => {
    e2.preventDefault();
    updateTrimDrag(e2);
  };
  const onUp = () => {
    document.body.style.cursor = '';
    window.removeEventListener('mousemove', onMove);
    window.removeEventListener('mouseup', onUp);
    finishTrimDrag();
  };
  window.addEventListener('mousemove', onMove);
  window.addEventListener('mouseup', onUp);
}

function patchSectionBandGeometry(container, section) {
  const band = Array.from(container.querySelectorAll('[data-section-id]')).find(
    (candidate) => candidate.dataset.sectionId === section.id
  );
  if (!band || !editorState?.duration) return;
  band.style.left = `${(section.start / editorState.duration) * 100}%`;
  band.style.width = `${Math.max(
    0.35,
    ((section.end - section.start) / editorState.duration) * 100
  )}%`;
}

function patchTrimDragVisual(section) {
  patchSectionBandGeometry(editorSectionMarkers, section);
  if (editorCameraMarkers) patchSectionBandGeometry(editorCameraMarkers, section);
}

function updateTrimDrag(e) {
  if (!trimDragState || !editorState) return;
  const section = editorState.sections.find((s) => s.id === trimDragState.sectionId);
  if (!section) return;
  const MIN_DURATION = 0.1;
  const deltaPixels = e.clientX - trimDragState.startMouseX;
  const deltaTime = deltaPixels / trimDragState.pixelsPerSecond;

  if (trimDragState.edge === 'left') {
    section.sourceStart = roundMs(
      Math.max(
        0,
        Math.min(
          trimDragState.originalSourceEnd - MIN_DURATION,
          trimDragState.originalSourceStart + deltaTime
        )
      )
    );
    // Keep right edge fixed, move left edge only
    const newDuration = section.sourceEnd - section.sourceStart;
    section.end = trimDragState.originalEnd;
    section.start = roundMs(section.end - newDuration);
    section.duration = roundMs(newDuration);
  } else {
    section.sourceEnd = roundMs(
      Math.max(section.sourceStart + MIN_DURATION, trimDragState.originalSourceEnd + deltaTime)
    );
    // Keep left edge fixed, move right edge only
    const newDuration = section.sourceEnd - section.sourceStart;
    section.start = trimDragState.originalStart;
    section.end = roundMs(section.start + newDuration);
    section.duration = roundMs(newDuration);
  }

  patchTrimDragVisual(section);
  requestEditorDraw();
}

function finishTrimDrag() {
  if (!trimDragState || !editorState) {
    trimDragState = null;
    return;
  }
  const section = editorState.sections.find((s) => s.id === trimDragState.sectionId);
  if (!section) {
    trimDragState = null;
    return;
  }
  const completedDrag = trimDragState;
  const sourceStartChanged =
    Math.abs(section.sourceStart - completedDrag.originalSourceStart) > 0.01;
  const sourceEndChanged = Math.abs(section.sourceEnd - completedDrag.originalSourceEnd) > 0.01;
  trimDragState = null;
  if (!sourceStartChanged && !sourceEndChanged) {
    section.sourceStart = completedDrag.originalSourceStart;
    section.sourceEnd = completedDrag.originalSourceEnd;
    section.start = completedDrag.originalStart;
    section.end = completedDrag.originalEnd;
    section.duration = roundMs(section.sourceEnd - section.sourceStart);
    undoStack.pop();
    updateUndoRedoButtons();
    renderSectionMarkers();
    return;
  }
  // Now reflow the full timeline
  recalculateTimelinePositions();
  syncSectionAnchorKeyframes();
  renderSectionMarkers();
  refreshWaveform();
  editorSeek(section.start);
  scheduleProjectSave();
}

function getRenderKeyframes() {
  if (!editorState) return [];

  if (editorState.sections && editorState.sections.length > 0) {
    syncSectionAnchorKeyframes();
  }

  const sorted = [...editorState.keyframes].sort((a, b) => a.time - b.time);
  const minimal = sorted.map((kf) => ({
    time: kf.time,
    pipX: kf.pipX,
    pipY: kf.pipY,
    pipVisible: kf.pipVisible,
    cameraFullscreen: !!kf.cameraFullscreen,
    backgroundZoom: clampSectionZoom(kf.backgroundZoom),
    backgroundPanX: clampSectionPan(kf.backgroundPanX),
    backgroundPanY: clampSectionPan(kf.backgroundPanY)
  }));

  if (minimal.length === 0 || minimal[0].time > 0.0001) {
    minimal.unshift({
      time: 0,
      pipX: editorState.defaultPipX,
      pipY: editorState.defaultPipY,
      pipVisible: true,
      cameraFullscreen: false,
      backgroundZoom: DEFAULT_SECTION_ZOOM,
      backgroundPanX: 0,
      backgroundPanY: 0
    });
  }

  return minimal;
}

function getRenderSections() {
  if (!editorState) return [];
  if (editorState.sections && editorState.sections.length > 0) {
    syncSectionAnchorKeyframes();
  }
  return editorState.sections.map((section) => {
    const anchor = getSectionAnchorKeyframe(section.id, true);
    return {
      takeId: section.takeId,
      sourceStart: section.sourceStart,
      sourceEnd: section.sourceEnd,
      backgroundZoom: clampSectionZoom(anchor?.backgroundZoom),
      backgroundPanX: clampSectionPan(anchor?.backgroundPanX),
      backgroundPanY: clampSectionPan(anchor?.backgroundPanY),
      imagePath: section.imagePath || null
    };
  });
}

// ===== Shared drawPip function =====
function drawPip(targetCtx, video, pipX, pipY, pipW, pipH) {
  const r = 12;
  targetCtx.save();
  targetCtx.beginPath();
  targetCtx.moveTo(pipX + r, pipY);
  targetCtx.lineTo(pipX + pipW - r, pipY);
  targetCtx.quadraticCurveTo(pipX + pipW, pipY, pipX + pipW, pipY + r);
  targetCtx.lineTo(pipX + pipW, pipY + pipH - r);
  targetCtx.quadraticCurveTo(pipX + pipW, pipY + pipH, pipX + pipW - r, pipY + pipH);
  targetCtx.lineTo(pipX + r, pipY + pipH);
  targetCtx.quadraticCurveTo(pipX, pipY + pipH, pipX, pipY + pipH - r);
  targetCtx.lineTo(pipX, pipY + r);
  targetCtx.quadraticCurveTo(pipX, pipY, pipX + r, pipY);
  targetCtx.closePath();
  targetCtx.clip();
  const camW = video.videoWidth;
  const camH = video.videoHeight;
  const crop = getCenteredSquareCropRect(camW, camH);
  if (!crop) {
    targetCtx.restore();
    return;
  }
  drawMirroredImage(
    targetCtx,
    video,
    crop.sourceX,
    crop.sourceY,
    crop.size,
    crop.size,
    pipX,
    pipY,
    pipW,
    pipH
  );
  targetCtx.restore();
}

function drawCameraRect(targetCtx, video, x, y, w, h, r) {
  const vw = video.videoWidth;
  const vh = video.videoHeight;
  if (!vw || !vh) return;
  targetCtx.save();
  targetCtx.beginPath();
  if (r > 0.5) {
    targetCtx.moveTo(x + r, y);
    targetCtx.lineTo(x + w - r, y);
    targetCtx.quadraticCurveTo(x + w, y, x + w, y + r);
    targetCtx.lineTo(x + w, y + h - r);
    targetCtx.quadraticCurveTo(x + w, y + h, x + w - r, y + h);
    targetCtx.lineTo(x + r, y + h);
    targetCtx.quadraticCurveTo(x, y + h, x, y + h - r);
    targetCtx.lineTo(x, y + r);
    targetCtx.quadraticCurveTo(x, y, x + r, y);
  } else {
    targetCtx.rect(x, y, w, h);
  }
  targetCtx.closePath();
  targetCtx.clip();
  const scale = Math.max(w / vw, h / vh);
  const dw = vw * scale;
  const dh = vh * scale;
  const dx = x + (w - dw) / 2;
  const dy = y + (h - dh) / 2;
  drawMirroredImage(targetCtx, video, 0, 0, vw, vh, dx, dy, dw, dh);
  targetCtx.restore();
}

// Populate device lists
async function requestLocalMediaAccess() {
  if (typeof window.electronAPI.requestMediaAccess !== 'function') return;

  for (const mediaType of ['camera', 'microphone']) {
    try {
      const result = await window.electronAPI.requestMediaAccess(mediaType);
      if (!result?.granted) {
        console.warn(`[Recorder] macOS ${mediaType} permission is ${result?.status || 'unknown'}`);
      }
    } catch (error) {
      console.warn(`[Recorder] Failed to request ${mediaType} permission:`, error);
    }
  }
}

function resetDeviceSelects(placeholder = 'None') {
  for (const select of [screenSelect, cameraSelect, audioSelect]) {
    select.innerHTML = '';
    const opt = document.createElement('option');
    opt.value = '';
    opt.textContent = placeholder;
    select.appendChild(opt);
  }
  refreshSystemAudioOptions();
}

async function enumerateDevices() {
  // Permission prompts and device scans can take a while; make the wait
  // visible instead of leaving empty dropdowns.
  resetDeviceSelects('Loading devices…');

  await requestLocalMediaAccess();

  try {
    const tempStream = await navigator.mediaDevices.getUserMedia({ audio: true, video: true });
    tempStream.getTracks().forEach((t) => t.stop());
  } catch (_e) {
    // Intentionally ignore - we only need to stop tracks to refresh device list
  }

  const devices = await navigator.mediaDevices.enumerateDevices();
  const sources = await window.electronAPI.getSources();

  screenSelect.innerHTML = '<option value="">None</option>';
  cameraSelect.innerHTML = '<option value="">None</option>';
  audioSelect.innerHTML = '<option value="">None</option>';

  sources.forEach((s) => {
    const opt = document.createElement('option');
    opt.value = s.id;
    opt.textContent = s.name;
    screenSelect.appendChild(opt);
  });

  const videoInputs = devices.filter((d) => d.kind === 'videoinput');

  if (videoInputs.length > 0) {
    const sep = document.createElement('option');
    sep.disabled = true;
    sep.textContent = '── Capture Devices ──';
    screenSelect.appendChild(sep);
    videoInputs.forEach((d, i) => {
      const opt = document.createElement('option');
      opt.value = 'device:' + d.deviceId;
      opt.textContent = d.label || `Camera ${i + 1}`;
      screenSelect.appendChild(opt);
    });
  }

  videoInputs.forEach((d, i) => {
    const opt = document.createElement('option');
    opt.value = d.deviceId;
    opt.textContent = d.label || `Camera ${i + 1}`;
    cameraSelect.appendChild(opt);
  });

  devices
    .filter((d) => d.kind === 'audioinput')
    .forEach((d, i) => {
      const opt = document.createElement('option');
      opt.value = d.deviceId;
      opt.textContent = d.label || `Microphone ${i + 1}`;
      audioSelect.appendChild(opt);
    });

  // Default to first screen source (Entire Screen)
  const screenIdx = sources.findIndex((s) => s.id.startsWith('screen:'));
  if (screenIdx !== -1)
    screenSelect.selectedIndex = screenIdx + 1; // +1 for "None"
  else if (screenSelect.options.length > 1) screenSelect.selectedIndex = 1;
  if (cameraSelect.options.length > 1) cameraSelect.selectedIndex = 1;
  if (audioSelect.options.length > 1) audioSelect.selectedIndex = 1;
  refreshSystemAudioOptions();
}

async function updateScreenStream() {
  if (screenStream) {
    screenStream.getTracks().forEach((t) => t.stop());
    screenStream = null;
    screenVideo.srcObject = null;
  }
  // Tear down the previous system audio meter; a new one is attached below
  // if the fresh stream carries audio tracks.
  stopSystemAudioMeter();

  const sourceId = screenSelect.value;
  refreshSystemAudioOptions();
  if (!sourceId) return;

  if (sourceId.startsWith('device:')) {
    // Capture devices (e.g. HDMI capture cards) never expose desktop audio via
    // the Chromium loopback path, so they are the one source type recorded
    // without system audio.
    const deviceId = sourceId.slice('device:'.length);
    // frameRate stays `ideal` (not min) here: HDMI capture devices can be
    // locked to 25/50fps modes and a hard min would fail to open them.
    screenStream = await navigator.mediaDevices.getUserMedia({
      audio: false,
      video: {
        deviceId: { exact: deviceId },
        width: { ideal: 1920 },
        height: { ideal: 1080 },
        frameRate: { ideal: 30 }
      }
    });
  } else {
    // System audio is always recorded alongside desktop sources. Electron's
    // display-media handler resolves this call to a desktop source plus a
    // loopback audio track. We must register the pending source id in main
    // before calling getDisplayMedia so the handler knows which screen the
    // user picked.
    try {
      await window.electronAPI.prepareDisplayMedia({ sourceId });
      screenStream = await navigator.mediaDevices.getDisplayMedia({
        video: buildDisplayMediaVideoConstraints(),
        audio: true
      });
      // Loopback worked this time: retire any stale "system audio
      // unavailable" warning from a previous attempt so the UI reflects the
      // stream the user will actually record.
      if (systemAudioFallbackNoticeShown) {
        systemAudioFallbackNoticeShown = false;
        if (!recording) clearRecordingNotice();
      }
    } catch (error) {
      console.warn(
        '[Recorder] System audio capture failed; falling back to video-only screen stream:',
        error
      );
      const decision = classifyRecorderFailure('system-audio', 'screen');
      showRecordingNotice(decision.userMessage, 'warning');
      systemAudioFallbackNoticeShown = true;
      screenStream = await navigator.mediaDevices.getUserMedia(
        buildDesktopCaptureFallbackConstraints(sourceId)
      );
    }
  }
  screenVideo.srcObject = screenStream;
  startSystemAudioMeter(screenStream);
}

// Keeps the read-only System Audio source field in sync with the selected
// screen. Chromium exposes a single desktop loopback mix, so the field always
// resolves to exactly one option (or an "unavailable" state).
function refreshSystemAudioOptions() {
  if (!systemAudioSelect) return;
  const sourceId = screenSelect.value;
  const sourceLabel = screenSelect.selectedOptions?.[0]?.textContent || '';
  const option = describeSystemAudioOption(sourceId, sourceLabel);
  systemAudioSelect.innerHTML = '';
  const opt = document.createElement('option');
  opt.value = option.available ? 'loopback' : '';
  opt.textContent = option.label;
  systemAudioSelect.appendChild(opt);
  systemAudioSelect.disabled = !option.available;
}

async function updateCameraStream() {
  if (cameraStream) {
    cameraStream.getTracks().forEach((t) => t.stop());
    cameraStream = null;
    cameraVideo.srcObject = null;
  }

  const deviceId = cameraSelect.value;
  if (!deviceId) return;

  // Up to 4K capture with a hard 30fps floor (see buildCameraVideoConstraints
  // for the resolution-vs-frame-rate policy). If the device rejects the floor
  // outright, retry without it: opening the camera below 30fps beats losing
  // the camera entirely.
  try {
    cameraStream = await navigator.mediaDevices.getUserMedia({
      video: buildCameraVideoConstraints(deviceId),
      audio: false
    });
  } catch (error) {
    if (!isOverconstrainedError(error)) throw error;
    console.warn(
      '[Recorder] Camera rejected the 30fps floor — retrying without it:',
      error
    );
    cameraStream = await navigator.mediaDevices.getUserMedia({
      video: buildCameraVideoConstraints(deviceId, { includeFrameRateFloor: false }),
      audio: false
    });
  }
  const [cameraTrack] = cameraStream.getVideoTracks();
  if (cameraTrack && 'contentHint' in cameraTrack) {
    cameraTrack.contentHint = 'detail';
    console.log(`Camera track settings: ${JSON.stringify(cameraTrack.getSettings?.() || {})}`);
  }
  cameraVideo.srcObject = cameraStream;
}

async function updateAudioStream() {
  stopAudioMeter();
  if (audioStream) {
    audioStream.getTracks().forEach((t) => t.stop());
    audioStream = null;
  }

  const deviceId = audioSelect.value;
  if (!deviceId) return;

  try {
    audioStream = await navigator.mediaDevices.getUserMedia({
      audio: buildMicrophoneConstraints(deviceId),
      video: false
    });
  } catch (err) {
    // Capture beats quality: never fail a recording because a device cannot
    // satisfy the quality constraints. Retry once with only the device id.
    if (!isOverconstrainedError(err)) throw err;
    console.warn(
      '[Recorder] Microphone quality constraints rejected (OverconstrainedError) — retrying with device id only.',
      err
    );
    audioStream = await navigator.mediaDevices.getUserMedia({
      audio: buildMicrophoneConstraints(deviceId, { includeQualityConstraints: false }),
      video: false
    });
  }
  startAudioMeter(audioStream);
}

// The recording screen previews each raw source directly (no fill/fit or PiP
// compositing — layout is an editing-stage decision); the <video> elements
// already carry the live streams, so this only toggles the empty states.
function updatePreview() {
  const hasScreen = !!screenStream;
  const hasCamera = !!cameraStream;
  screenPreviewEmpty.classList.toggle('hidden', hasScreen);
  cameraPreviewEmpty.classList.toggle('hidden', hasCamera);
  recordBtn.disabled = (!hasScreen && !hasCamera) || !saveFolder;
}

function getSourceWidth(source) {
  return source.videoWidth || source.naturalWidth || source.width || 0;
}

function getSourceHeight(source) {
  return source.videoHeight || source.naturalHeight || source.height || 0;
}

function drawFit(targetCtx, video, x, y, w, h) {
  const vw = getSourceWidth(video);
  const vh = getSourceHeight(video);
  if (!vw || !vh) return;
  const scale = Math.min(w / vw, h / vh);
  const dw = vw * scale;
  const dh = vh * scale;
  const dx = x + (w - dw) / 2;
  const dy = y + (h - dh) / 2;
  targetCtx.drawImage(video, dx, dy, dw, dh);
}

function drawFill(targetCtx, video, x, y, w, h) {
  const vw = getSourceWidth(video);
  const vh = getSourceHeight(video);
  if (!vw || !vh) return;
  const scale = Math.max(w / vw, h / vh);
  const dw = vw * scale;
  const dh = vh * scale;
  const dx = x + (w - dw) / 2;
  const dy = y + (h - dh) / 2;
  targetCtx.save();
  targetCtx.beginPath();
  targetCtx.rect(x, y, w, h);
  targetCtx.clip();
  targetCtx.drawImage(video, dx, dy, dw, dh);
  targetCtx.restore();
}

// Base draw of the screen layer onto the 16:9 editor canvas. With a free
// screen transform the recording is drawn at its placement rect (OBS-style);
// otherwise the legacy fill/fit behavior applies.
function drawEditorScreenBase(targetCtx, video, fitMode) {
  const transform = editorState?.screenTransform || null;
  if (transform) {
    const vw = getSourceWidth(video);
    const vh = getSourceHeight(video);
    const placement = computeScreenPlacement(vw, vh, CANVAS_W, CANVAS_H, 'fill', transform);
    if (placement) {
      targetCtx.drawImage(video, placement.left, placement.top, placement.width, placement.height);
      return;
    }
  }
  const drawBase = fitMode === 'fill' ? drawFill : drawFit;
  drawBase(targetCtx, video, 0, 0, CANVAS_W, CANVAS_H);
}

function drawEditorScreenWithZoom(
  targetCtx,
  video,
  fitMode,
  backgroundZoom,
  backgroundPanX = 0,
  backgroundPanY = 0,
  backgroundFocusX = null,
  backgroundFocusY = null
) {
  if (!editorZoomBufferCtx) return;
  const zoom = clampSectionZoom(backgroundZoom);

  if (zoom <= 1.0001) {
    drawEditorScreenBase(targetCtx, video, fitMode);
    return;
  }

  editorZoomBufferCtx.fillStyle = '#000';
  editorZoomBufferCtx.fillRect(0, 0, CANVAS_W, CANVAS_H);
  drawEditorScreenBase(editorZoomBufferCtx, video, fitMode);

  const { sourceW, sourceH } = resolveZoomCrop(zoom, backgroundPanX, backgroundPanY);
  const focusX = backgroundFocusX ?? panToFocusCoord(zoom, backgroundPanX, 0.5);
  const focusY = backgroundFocusY ?? panToFocusCoord(zoom, backgroundPanY, 0.5);
  const sourceX = Math.max(0, Math.min(CANVAS_W - sourceW, focusX * CANVAS_W - sourceW / 2));
  const sourceY = Math.max(0, Math.min(CANVAS_H - sourceH, focusY * CANVAS_H - sourceH / 2));
  targetCtx.drawImage(
    editorZoomBuffer,
    sourceX,
    sourceY,
    sourceW,
    sourceH,
    0,
    0,
    CANVAS_W,
    CANVAS_H
  );
}

// Audio level meter
function startAudioMeter(stream) {
  audioContext = new AudioContext();
  analyser = audioContext.createAnalyser();
  analyser.fftSize = 256;
  micSourceNode = audioContext.createMediaStreamSource(stream);
  micSourceNode.connect(analyser);

  const data = new Uint8Array(analyser.frequencyBinCount);

  function updateMeter() {
    analyser.getByteFrequencyData(data);
    const avg = data.reduce((a, b) => a + b, 0) / data.length;
    const pct = Math.min(100, (avg / 128) * 100);
    audioMeter.style.width = pct + '%';
    audioMeter.className = `h-full rounded-full transition-all duration-75 ${pct > 70 ? 'bg-red-500' : pct > 40 ? 'bg-amber-500' : 'bg-emerald-500'}`;
    meterRAF = requestAnimationFrame(updateMeter);
  }
  updateMeter();
}

function stopAudioMeter() {
  if (meterRAF) cancelAnimationFrame(meterRAF);
  meterRAF = null;
  micSourceNode = null;
  if (audioContext) {
    // close() rejects (async) on an already-closed context, so both guard on
    // state and swallow the promise — cleanup paths can overlap.
    if (audioContext.state !== 'closed') {
      const closing = audioContext.close();
      if (closing && typeof closing.catch === 'function') closing.catch(() => {});
    }
    audioContext = null;
  }
  audioMeter.style.width = '0%';
}

function closeSystemAudioActivityWindow() {
  if (!systemAudioActivityOpen) return;
  // Clamp the closing edge to the last time we actually heard audio to avoid
  // bleeding silence into the kept region; fall back to the open time if we
  // somehow never updated lastActive.
  const end = Math.max(systemAudioActivityOpen.start, systemAudioLastActiveSec);
  if (end > systemAudioActivityOpen.start) {
    systemAudioActivitySegments.push({
      start: systemAudioActivityOpen.start,
      end,
      text: ''
    });
  }
  systemAudioActivityOpen = null;
}

function stopSystemAudioMeter() {
  if (systemAudioRAF) cancelAnimationFrame(systemAudioRAF);
  systemAudioRAF = null;
  if (systemAudioSourceNode) {
    try {
      systemAudioSourceNode.disconnect();
    } catch {
      // Already disconnected or never connected; ignore.
    }
    systemAudioSourceNode = null;
  }
  systemAudioAnalyser = null;
  if (systemAudioContext) {
    try {
      systemAudioContext.close();
    } catch {
      // AudioContext.close returns a promise in some platforms; swallow
      // errors so teardown stays synchronous.
    }
    systemAudioContext = null;
  }
  closeSystemAudioActivityWindow();
  if (systemAudioMeter) systemAudioMeter.style.width = '0%';
}

function startSystemAudioMeter(stream) {
  stopSystemAudioMeter();
  const audioTracks =
    stream && typeof stream.getAudioTracks === 'function' ? stream.getAudioTracks() : [];
  if (audioTracks.length === 0) return;

  try {
    systemAudioContext = new AudioContext();
    systemAudioAnalyser = systemAudioContext.createAnalyser();
    systemAudioAnalyser.fftSize = 512;
    systemAudioSourceNode = systemAudioContext.createMediaStreamSource(stream);
    systemAudioSourceNode.connect(systemAudioAnalyser);
  } catch (error) {
    console.warn('[Recorder] Failed to start system audio meter:', error);
    stopSystemAudioMeter();
    return;
  }

  const timeData = new Uint8Array(systemAudioAnalyser.fftSize);

  function tick() {
    if (!systemAudioAnalyser) return;
    systemAudioAnalyser.getByteTimeDomainData(timeData);
    let sum = 0;
    for (let i = 0; i < timeData.length; i += 1) {
      const v = (timeData[i] - 128) / 128;
      sum += v * v;
    }
    const rms = Math.sqrt(sum / timeData.length);
    // The sky-500 meter goes red at clipping like the mic meter. Scale so that
    // typical conversation/system sound lands in the amber/green band.
    const pct = Math.min(100, rms * 400);
    systemAudioMeter.style.width = pct + '%';
    systemAudioMeter.className = `h-full rounded-full transition-all duration-75 ${
      pct > 70 ? 'bg-red-500' : pct > 40 ? 'bg-amber-500' : 'bg-sky-500'
    }`;

    if (recording && startTime > 0) {
      const nowSec = (Date.now() - startTime) / 1000;
      if (rms >= SYSTEM_AUDIO_RMS_ACTIVE_THRESHOLD) {
        systemAudioLastActiveSec = nowSec;
        if (!systemAudioActivityOpen) {
          systemAudioActivityOpen = { start: nowSec };
        }
      } else if (
        systemAudioActivityOpen &&
        (nowSec - systemAudioLastActiveSec) * 1000 >= SYSTEM_AUDIO_RELEASE_MS
      ) {
        // Extend release window before closing so short dips between sounds
        // (e.g. short silence between spoken system-audio phrases) stay in
        // the same kept section instead of fragmenting it.
        closeSystemAudioActivityWindow();
      }
    }

    systemAudioRAF = requestAnimationFrame(tick);
  }
  tick();
}

// Recording
function toggleRecording() {
  if (!recording) startRecording();
  else stopRecording();
}

async function createRecorder(stream, suffix, takeId) {
  let recorderError = null;
  let bytesWritten = 0;
  // Serialize IPC appends so chunks land on disk in the same order
  // MediaRecorder emitted them. A new append is only kicked off after the
  // prior append has completed; any failure flips recorderError and is
  // surfaced on finalize.
  let appendChain = Promise.resolve();

  // Feed the actual captured dimensions (from track.getSettings()) into the
  // options so the camera bitrate scales with what the device delivered
  // (12/20/30 Mbps for <=1080p/1440p/4K). Screen bitrate is fixed and
  // ignores these.
  const [videoTrack] = typeof stream?.getVideoTracks === 'function' ? stream.getVideoTracks() : [];
  const videoSettings = videoTrack?.getSettings?.() || {};
  const recorderOptions = getRecorderOptions({
    suffix,
    hasAudio: typeof stream?.getAudioTracks === 'function' && stream.getAudioTracks().length > 0,
    videoWidth: videoSettings.width,
    videoHeight: videoSettings.height
  });

  // Open the on-disk write handle BEFORE starting the recorder. If this fails
  // (e.g., folder permission or disk full) we surface the error before any
  // MediaRecorder state is created, so caller can clean up the media stream.
  await window.electronAPI.recordingBegin({
    takeId,
    suffix,
    folder: saveFolder
  });

  const recorder = new MediaRecorder(stream, recorderOptions);
  console.log(`[Recorder] ${suffix} configured`, {
    takeId,
    mimeType: recorder.mimeType || recorderOptions.mimeType || 'default',
    videoTracks: typeof stream?.getVideoTracks === 'function' ? stream.getVideoTracks().length : 0,
    audioTracks: typeof stream?.getAudioTracks === 'function' ? stream.getAudioTracks().length : 0,
    videoBitsPerSecond: recorderOptions.videoBitsPerSecond || null,
    audioBitsPerSecond: recorderOptions.audioBitsPerSecond || null
  });

  recorder.ondataavailable = (e) => {
    if (!e?.data || e.data.size <= 0) return;
    // Record wall time (ms) of the first non-empty chunk. Comparing the
    // per-recorder firstDataAt against the earliest recorder's firstDataAt
    // gives us the start-skew between files, which export applies as a
    // trim offset so screen/camera/audio stay in A/V sync.
    if (recorder.firstDataAt === null) {
      recorder.firstDataAt = Date.now();
    }
    // Capture the blob synchronously so the subsequent awaits can happen on
    // the chained promise without racing future dataavailable events.
    const chunk = e.data;
    appendChain = appendChain.then(async () => {
      try {
        const buffer = await chunk.arrayBuffer();
        const result = await window.electronAPI.recordingAppend({
          takeId,
          suffix,
          data: buffer
        });
        if (result && typeof result.bytesWritten === 'number') {
          bytesWritten = result.bytesWritten;
        } else {
          bytesWritten += buffer.byteLength;
        }
      } catch (err) {
        // Only the FIRST failure drives the user-facing reaction: once an
        // append fails every later chunk is also lost, so surface it and
        // (for critical recorders) auto-stop instead of waiting for Stop.
        const firstFailure = !recorderError;
        if (firstFailure) {
          recorderError = err instanceof Error ? err.message : String(err);
        }
        console.error(`[Recorder] ${suffix} chunk append failed:`, err);
        if (firstFailure) handleRecorderFailure('append', suffix);
      }
    });
  };

  recorder.onerror = (event) => {
    const firstFailure = !recorderError;
    recorderError = event?.error?.message || `${suffix} recorder failed`;
    console.error(`[Recorder] ${suffix} error`, event?.error || event);
    if (firstFailure) handleRecorderFailure('recorder-error', suffix);
  };

  // blobPromise resolves with { path, error, suffix, bytesWritten } after the
  // streamed temp file has been flushed and renamed.
  recorder.blobPromise = new Promise((resolve) => {
    let settled = false;
    const settle = (result) => {
      if (settled) return;
      settled = true;
      resolve(result);
    };

    recorder.onstop = async () => {
      // Wait for the serialized append chain to drain before finalizing so
      // the temp file contains every chunk MediaRecorder surfaced.
      try {
        await appendChain;
      } catch (err) {
        console.error(`[Recorder] ${suffix} append chain flush failed:`, err);
      }

      const result = await finalizeStreamedRecording({
        takeId,
        suffix,
        bytesWritten,
        deps: {
          finalize: (opts) => window.electronAPI.recordingFinalize(opts),
          cancel: (opts) => window.electronAPI.recordingCancel(opts)
        }
      });

      const error = result.path
        ? null
        : result.error || recorderError || `${suffix} recording failed`;
      if (result.path) {
        console.log('Saved:', result.path);
      } else {
        console.error(`[Recorder] ${suffix} finalize failed`, error);
      }

      settle({
        ...result,
        error
      });
    };
  });

  recorder.suffix = suffix;
  recorder.takeId = takeId;
  recorder.firstDataAt = null;
  return recorder;
}

/**
 * Compute per-recorder start offsets (ms) relative to the earliest recorder's
 * first data chunk. Missing or malformed firstDataAt values produce a 0
 * offset for that suffix, which matches legacy take behavior where no timing
 * information was persisted.
 */
function computeRecorderStartOffsetsMs(recorderList) {
  const firstDataAts = {};
  for (const r of recorderList || []) {
    if (!r || typeof r.suffix !== 'string') continue;
    const value = Number(r.firstDataAt);
    if (Number.isFinite(value)) firstDataAts[r.suffix] = value;
  }
  const values = Object.values(firstDataAts);
  if (values.length === 0) {
    return { screen: 0, camera: 0, audio: 0 };
  }
  const anchor = values.reduce((min, v) => (v < min ? v : min), Infinity);
  const offset = (suffix) => {
    const value = firstDataAts[suffix];
    if (!Number.isFinite(value)) return 0;
    return Math.max(0, Math.round(value - anchor));
  };
  return {
    screen: offset('screen'),
    camera: offset('camera'),
    audio: offset('audio')
  };
}

/**
 * Surface a recording notice (recorder failures, capture warnings) on the
 * compact status line in the recording sidebar. Empty text hides the line.
 */
function showRecordingNotice(text, tone = 'warning') {
  if (!recordingNoticeEl) return;

  const hasText = hasStatusText(text);
  recordingNoticeEl.className = `px-1 py-1.5 text-[11px] ${statusToneTextClass(tone)}`;
  recordingNoticeEl.classList.toggle('hidden', !hasText);
  recordingNoticeEl.textContent = hasText ? text : '';
}

function clearRecordingNotice() {
  showRecordingNotice('', 'neutral');
}

// Tracks whether the current recording notice is a device/stream error we
// showed from a source-change handler, so it can be retired as soon as a
// device change succeeds without clobbering unrelated notices.
let previewStreamErrorNoticeShown = false;

function reportPreviewStreamError(kind, error) {
  console.error(`[Recorder] ${kind} stream failed:`, error);
  previewStreamErrorNoticeShown = true;
  showRecordingNotice(previewStreamErrorMessage(kind), 'error');
}

function clearPreviewStreamErrorNotice() {
  if (!previewStreamErrorNoticeShown) return;
  previewStreamErrorNoticeShown = false;
  if (!recording) clearRecordingNotice();
}

/**
 * React to a mid-capture recorder failure: show a visible, non-blocking
 * notice immediately and, for critical recorders (screen/mic), auto-stop the
 * whole recording exactly once so everything already streamed to disk is
 * finalized instead of silently recording into a black hole.
 */
function handleRecorderFailure(kind, suffix) {
  const decision = classifyRecorderFailure(kind, suffix);
  showRecordingNotice(decision.userMessage, decision.shouldAutoStop ? 'error' : 'warning');
  if (decision.shouldAutoStop && recording && !stopRecordingInFlight) {
    console.error(
      `[Recorder] ${suffix} ${kind} failure, auto-stopping to preserve what is on disk`
    );
    stopRecording().catch((err) => {
      console.error('[Recorder] Auto-stop after recorder failure crashed:', err);
    });
  }
}

async function startRecording() {
  if (!activeProjectPath) return;
  // The previous take's stop flow now includes batch transcription, so it can
  // still be running when Record is pressed again. Overlapping take flows
  // would race on the shared recovery checkpoint (.pending-recording.json)
  // and the Stop guard, so refuse to start until the previous take settles.
  if (stopRecordingInFlight) {
    showRecordingNotice('Still processing the previous take — try again in a moment.', 'warning');
    return;
  }
  recorders = [];
  // Fresh take: forget any activity windows captured before Record was
  // pressed so only the actual recording window drives section keep logic.
  systemAudioActivitySegments = [];
  systemAudioActivityOpen = null;
  systemAudioLastActiveSec = 0;

  // The takeId is generated once for this recording session and shared by
  // both recorders, so the on-disk temp files can be matched back to the
  // same logical take on recovery.
  const takeId = `take-${Date.now()}`;
  pendingRecordingTakeId = takeId;

  // Microphone routing: attach the mic to the camera file when both are
  // available so the screen capture stays video-only and the mic travels with
  // the presenter. If there is no camera but there is a mic, write the mic
  // into a dedicated audio-only file alongside the screen recording. The
  // chosen route is recorded on the Take so export/waveform/Premiere paths
  // can follow the same routing on finalize.
  let audioRoute: 'camera' | 'external' | null = null;
  if (audioStream) {
    audioRoute = cameraStream ? 'camera' : 'external';
  }
  pendingRecordingAudioSource = audioRoute;

  // Individual screen (video only; mic is routed to camera or an audio-only
  // recorder below so the screen file stays a pure video asset)
  if (screenStream) {
    const screenOnly = createScreenRecordingStream(screenStream, null);
    if (screenOnly) {
      const [screenTrack] = screenOnly.getVideoTracks();
      console.log(
        '[Recorder] screen recording track settings:',
        screenTrack?.getSettings?.() || {}
      );
      try {
        recorders.push(await createRecorder(screenOnly, 'screen', takeId));
      } catch (err) {
        console.error('[Recorder] Failed to prepare screen recorder:', err);
        showRecordingNotice(
          `Could not start screen recording: ${err instanceof Error ? err.message : String(err)}`,
          'error'
        );
        pendingRecordingTakeId = null;
        pendingRecordingAudioSource = null;
        return;
      }
    }
  }

  // Individual camera. Mux the mic here whenever both camera and mic are
  // active so the camera file owns the audio track.
  if (cameraStream) {
    const cameraAudio = audioRoute === 'camera' ? audioStream : null;
    const cameraOnly = createCameraRecordingStream(cameraStream, cameraAudio);
    if (cameraOnly) {
      const [cameraTrack] = cameraOnly.getVideoTracks();
      console.log(
        '[Recorder] camera recording track settings:',
        cameraTrack?.getSettings?.() || {}
      );
      try {
        recorders.push(await createRecorder(cameraOnly, 'camera', takeId));
      } catch (err) {
        // Camera is best-effort: continue the recording with screen only so
        // one pipeline never blocks the other (see recording safety notes).
        // If the camera recorder fails and it was supposed to own the mic,
        // demote the route so the finalized Take still surfaces the mic via
        // the screen file rather than silently dropping it.
        console.warn(
          '[Recorder] Failed to prepare camera recorder; continuing without camera:',
          err
        );
        if (audioRoute === 'camera') {
          audioRoute = null;
          pendingRecordingAudioSource = null;
        }
      }
    }
  }

  // Mic-only (screen-only recording with a microphone): write the mic to its
  // own .webm file so the screen video stays silent and audio still persists.
  if (audioRoute === 'external' && audioStream) {
    const audioOnly = createAudioOnlyRecordingStream(audioStream);
    if (audioOnly) {
      try {
        recorders.push(await createRecorder(audioOnly, 'audio', takeId));
      } catch (err) {
        console.error('[Recorder] Failed to prepare audio-only recorder:', err);
        showRecordingNotice(
          `Could not start microphone recording: ${err instanceof Error ? err.message : String(err)}`,
          'error'
        );
        pendingRecordingTakeId = null;
        pendingRecordingAudioSource = null;
        return;
      }
    }
  }

  // Monitor source tracks for unexpected disconnection during recording.
  // If a critical track (screen, audio) ends, auto-stop to preserve what we have.
  trackEndedCleanups = [];
  const monitorTrack = (track, label, critical) => {
    const handler = () => {
      if (!recording) return;
      console.warn(`[Recorder] ${label} track ended unexpectedly`);
      if (critical) {
        console.error(`[Recorder] Critical track lost (${label}), auto-stopping to save recording`);
        stopRecording();
      }
    };
    track.addEventListener('ended', handler);
    trackEndedCleanups.push(() => track.removeEventListener('ended', handler));
  };
  if (screenStream) {
    for (const t of screenStream.getTracks()) monitorTrack(t, 'screen', true);
  }
  if (cameraStream) {
    for (const t of cameraStream.getTracks()) monitorTrack(t, 'camera', false);
  }
  if (audioStream) {
    for (const t of audioStream.getTracks()) monitorTrack(t, 'audio', true);
  }

  const recorderTimesliceMs = getRecorderTimesliceMs();
  recorders.forEach((r) => r.start(recorderTimesliceMs));
  recording = true;
  notifyRecordingActive(true);
  updateWorkspaceHeader();
  recordBtn.textContent = 'Stop';
  recordBtn.classList.replace('bg-red-600', 'bg-neutral-700');
  recordBtn.classList.replace('hover:bg-red-700', 'hover:bg-neutral-600');
  screenSelect.disabled = true;
  if (systemAudioSelect) systemAudioSelect.disabled = true;
  cameraSelect.disabled = true;
  audioSelect.disabled = true;

  startTime = Date.now();
  timerInterval = setInterval(updateTimer, 200);
}

/**
 * Probe a media file's duration using a throwaway <video> element. Partial
 * WebM files produced by a crashed MediaRecorder typically report
 * duration=Infinity on loadedmetadata; seeking to a huge time forces the
 * browser to compute the real duration from the seekable range.
 *
 * Always resolves — never rejects — so a broken file cannot wedge the
 * recovery flow.
 */
function probeMediaDuration(filePath) {
  return new Promise((resolve) => {
    const video = document.createElement('video');
    video.preload = 'metadata';
    video.muted = true;
    let settled = false;
    const finalize = (value) => {
      if (settled) return;
      settled = true;
      const duration = Number.isFinite(value) && value > 0 ? value : 0;
      try {
        video.removeAttribute('src');
        video.load();
      } catch {
        // Best-effort teardown.
      }
      resolve(duration);
    };

    const readSeekableEnd = () => {
      try {
        if (video.seekable && video.seekable.length > 0) {
          return video.seekable.end(video.seekable.length - 1);
        }
      } catch {
        // Seekable not available; ignore.
      }
      return 0;
    };

    video.addEventListener(
      'loadedmetadata',
      () => {
        if (Number.isFinite(video.duration) && video.duration > 0) {
          finalize(video.duration);
          return;
        }
        // Force duration computation for streamed/partial WebM files.
        try {
          video.currentTime = 1e101;
        } catch {
          // If the seek throws we fall through to the durationchange timeout.
        }
      },
      { once: true }
    );
    video.addEventListener('durationchange', () => {
      if (Number.isFinite(video.duration) && video.duration > 0) {
        finalize(video.duration);
      }
    });
    video.addEventListener('error', () => finalize(readSeekableEnd()), { once: true });

    // Absolute ceiling: never block recovery on a stuck probe.
    setTimeout(() => finalize(readSeekableEnd() || Number(video.duration)), 10000);

    video.src = pathToFileUrl(filePath);
  });
}

function formatBytesApprox(bytes) {
  const value = Number(bytes);
  if (!Number.isFinite(value) || value <= 0) return '0 B';
  if (value < 1024) return `${value} B`;
  if (value < 1024 * 1024) return `${Math.round(value / 1024)} KB`;
  if (value < 1024 * 1024 * 1024) return `${(value / (1024 * 1024)).toFixed(1)} MB`;
  return `${(value / (1024 * 1024 * 1024)).toFixed(2)} GB`;
}

function buildOrphanSummary(orphan) {
  const parts = [];
  const screen = orphan?.screen;
  const camera = orphan?.camera;
  if (screen?.bytes) parts.push(`screen ${formatBytesApprox(screen.bytes)}`);
  if (camera?.bytes) parts.push(`camera ${formatBytesApprox(camera.bytes)}`);
  return parts.join(' · ') || 'empty recording';
}

function renderOrphanRecoveryList(orphans) {
  if (!orphanRecoveryList) return;
  orphanRecoveryList.innerHTML = '';
  for (const orphan of orphans) {
    const row = document.createElement('div');
    row.className =
      'bg-neutral-950/60 border border-neutral-800 rounded-lg px-3 py-2 flex items-center justify-between gap-3';
    const label = document.createElement('div');
    label.className = 'min-w-0';
    const title = document.createElement('div');
    title.className = 'text-sm text-neutral-200 truncate';
    title.textContent = formatProjectDate(orphan.createdAt) || orphan.takeId;
    const subtitle = document.createElement('div');
    subtitle.className = 'text-xs text-neutral-500 truncate mt-0.5';
    subtitle.textContent = buildOrphanSummary(orphan);
    label.appendChild(title);
    label.appendChild(subtitle);
    row.appendChild(label);
    orphanRecoveryList.appendChild(row);
  }
}

function setOrphanRecoveryStatus(text, visible = true) {
  if (!orphanRecoveryStatus) return;
  orphanRecoveryStatus.textContent = text || '';
  orphanRecoveryStatus.classList.toggle('hidden', !visible || !text);
}

function setOrphanRecoveryBusy(busy) {
  if (orphanRecoveryRecoverBtn) orphanRecoveryRecoverBtn.disabled = !!busy;
  if (orphanRecoveryDiscardBtn) orphanRecoveryDiscardBtn.disabled = !!busy;
}

function hideOrphanRecoveryOverlay() {
  if (!orphanRecoveryOverlay) return;
  orphanRecoveryOverlay.classList.add('hidden');
  setOrphanRecoveryStatus('', false);
  setOrphanRecoveryBusy(false);
}

async function recoverOrphansForProject(projectPath) {
  if (!projectPath) return;
  if (typeof window.electronAPI.recordingScanOrphans !== 'function') return;

  let orphans = [];
  try {
    orphans = (await window.electronAPI.recordingScanOrphans(projectPath)) || [];
  } catch (error) {
    console.warn('[Recovery] Failed to scan for orphan recordings:', error);
    return;
  }
  if (orphans.length === 0) return;
  if (!orphanRecoveryOverlay || !orphanRecoveryRecoverBtn || !orphanRecoveryDiscardBtn) return;

  await new Promise((resolve) => {
    const projectSession = getActiveProjectSession();
    renderOrphanRecoveryList(orphans);
    if (orphanRecoveryDescription) {
      orphanRecoveryDescription.textContent =
        orphans.length === 1
          ? 'We found one unfinished recording from a previous session. Recover it into this project or discard it.'
          : `We found ${orphans.length} unfinished recordings from a previous session. Recover them into this project or discard them.`;
    }
    setOrphanRecoveryStatus('', false);
    setOrphanRecoveryBusy(false);
    orphanRecoveryOverlay.classList.remove('hidden');

    const cleanup = () => {
      orphanRecoveryRecoverBtn.removeEventListener('click', onRecover);
      orphanRecoveryDiscardBtn.removeEventListener('click', onDiscard);
      hideOrphanRecoveryOverlay();
      resolve();
    };

    const onRecover = async () => {
      if (!matchesActiveProjectSession(projectSession)) {
        cleanup();
        return;
      }
      setOrphanRecoveryBusy(true);
      const total = orphans.length;
      let successCount = 0;
      const recoveryErrors = [];

      for (let index = 0; index < orphans.length; index += 1) {
        const orphan = orphans[index];
        setOrphanRecoveryStatus(`Recovering ${index + 1} of ${total}...`);
        try {
          const recovered = await window.electronAPI.recordingRecoverOrphan({
            folder: projectPath,
            takeId: orphan.takeId
          });
          if (!recovered?.screenPath) {
            recoveryErrors.push(`${orphan.takeId}: no usable screen recording`);
            continue;
          }
          if (!matchesActiveProjectSession(projectSession)) break;

          const duration = await probeMediaDuration(recovered.screenPath);
          if (duration <= 0) {
            recoveryErrors.push(`${orphan.takeId}: could not determine duration`);
            continue;
          }
          if (!matchesActiveProjectSession(projectSession)) break;

          const takeId = recovered.takeId;
          const createdAt = recovered.createdAt || new Date().toISOString();
          const sections = buildDefaultSectionsForDuration(duration).map((section) => ({
            ...section,
            takeId
          }));

          if (activeProject) {
            if (!Array.isArray(activeProject.takes)) activeProject.takes = [];
            activeProject.takes.push({
              id: takeId,
              createdAt,
              duration,
              screenPath: recovered.screenPath,
              cameraPath: recovered.cameraPath,
              audioPath: recovered.audioPath ?? null,
              audioSource: recovered.audioSource ?? 'screen',
              // Recovery cannot cheaply probe the screen file for a system
              // audio track; conservatively default to false so export does
              // not try to demux audio that isn't there. Users who crashed
              // mid-recording with system audio enabled will lose that
              // system audio track on recovery.
              hasSystemAudio: false,
              proxyPath: null,
              cameraProxyPath: null,
              sections,
              transcriptSegments: [],
              systemAudioTranscriptSegments: [],
              aiEditRemovals: []
            });
          }

          const appendResult = appendTakeToTimeline({
            takeId,
            screenPath: recovered.screenPath,
            cameraPath: recovered.cameraPath,
            recordedDuration: duration,
            trimSections: sections,
            projectSession
          });
          if (!appendResult || !matchesActiveProjectSession(projectSession)) break;

          if (activeProject) {
            const take = activeProject.takes.find((t) => t.id === takeId);
            if (take) {
              take.duration = appendResult.takeDuration;
              take.sections = appendResult.takeSections;
            }
            await persistProjectNow();
            if (recovered.screenPath) {
              window.electronAPI
                .generateProxy({
                  takeId,
                  screenPath: recovered.screenPath,
                  projectFolder: projectPath,
                  durationSec: duration,
                  kind: 'screen'
                })
                .catch((err) => console.warn('[Recovery] Failed to queue proxy generation:', err));
            }
            if (recovered.cameraPath) {
              window.electronAPI
                .generateProxy({
                  takeId,
                  inputPath: recovered.cameraPath,
                  projectFolder: projectPath,
                  durationSec: duration,
                  kind: 'camera'
                })
                .catch((err) =>
                  console.warn('[Recovery] Failed to queue camera proxy generation:', err)
                );
            }
          }
          successCount += 1;
        } catch (error) {
          console.error('[Recovery] Failed to recover orphan:', orphan.takeId, error);
          recoveryErrors.push(
            `${orphan.takeId}: ${error instanceof Error ? error.message : String(error)}`
          );
        }
      }

      if (successCount > 0) {
        console.log(`[Recovery] Restored ${successCount} of ${total} unfinished recordings.`);
      }
      if (recoveryErrors.length > 0) {
        console.warn('[Recovery] Some recordings could not be restored:', recoveryErrors);
      }
      cleanup();
    };

    const onDiscard = async () => {
      setOrphanRecoveryBusy(true);
      setOrphanRecoveryStatus('Discarding...');
      for (const orphan of orphans) {
        try {
          await window.electronAPI.recordingDiscardOrphan({
            folder: projectPath,
            takeId: orphan.takeId
          });
        } catch (error) {
          console.warn('[Recovery] Failed to discard orphan:', orphan.takeId, error);
        }
      }
      cleanup();
    };

    orphanRecoveryRecoverBtn.addEventListener('click', onRecover);
    orphanRecoveryDiscardBtn.addEventListener('click', onDiscard);
  });
}

async function recoverPendingTake(recoveryTake) {
  if (!recoveryTake?.screenPath) return;

  const projectSession = getActiveProjectSession();
  const existingTake = Array.isArray(activeProject?.takes)
    ? activeProject.takes.find((take) => take.id === recoveryTake.id)
    : null;
  if (existingTake) {
    await completeRecoveryTake(projectSession.projectPath);
    return;
  }

  const takeId = recoveryTake.id || `take-${Date.now()}`;
  const screenPath = recoveryTake.screenPath;
  const cameraPath = recoveryTake.cameraPath || null;
  let recoverySections = normalizeTakeSections(
    recoveryTake.sections,
    recoveryTake.recordedDuration
  );
  const recoverySegments = Array.isArray(recoveryTake.trimSegments)
    ? recoveryTake.trimSegments
    : [];
  const fallbackSections = buildRemappedSectionsFromSegments(recoverySegments);

  try {
    if (recoverySegments.length > 0) {
      const computed = await window.electronAPI.computeSections({
        segments: recoverySegments
      });
      if (!matchesActiveProjectSession(projectSession)) return;
      recoverySections =
        Array.isArray(computed?.sections) && computed.sections.length > 0
          ? attachSectionTranscripts(computed.sections, fallbackSections)
          : fallbackSections.length > 0
            ? fallbackSections
            : recoverySections;
    }

    // Set takeId on all sections
    recoverySections = recoverySections.map((s) => ({ ...s, takeId }));

    // Add take to project before entering editor (video pool needs it)
    if (activeProject) {
      if (!Array.isArray(activeProject.takes)) activeProject.takes = [];
      activeProject.takes.push({
        id: takeId,
        createdAt: recoveryTake.createdAt || new Date().toISOString(),
        duration: recoveryTake.recordedDuration,
        screenPath,
        cameraPath,
        sections: recoverySections
      });
    }

    const appendResult = appendTakeToTimeline({
      takeId,
      screenPath,
      cameraPath,
      recordedDuration: recoveryTake.recordedDuration,
      trimSections: recoverySections,
      projectSession
    });
    if (!appendResult || !matchesActiveProjectSession(projectSession)) return;

    if (activeProject && appendResult) {
      // Update the take's sections with the final result
      const take = activeProject.takes.find((t) => t.id === takeId);
      if (take) {
        take.duration = appendResult.takeDuration;
        take.sections = appendResult.takeSections;
      }
      await persistProjectNow();
    }

    await completeRecoveryTake(projectSession.projectPath);
  } catch (error) {
    console.error('Failed to recover pending take:', error);
    if (matchesActiveProjectSession(projectSession)) {
      setWorkspaceView(editorState ? 'timeline' : 'recording');
    }
  }
}

function setProcessingProgress(progress = null) {
  if (!processingBar) return;
  const isDeterminate = Number.isFinite(Number(progress));
  if (!isDeterminate) {
    processingBar.classList.add('animate-pulse');
    processingBar.style.width = '100%';
    return;
  }

  const clamped = Math.max(0, Math.min(1, Number(progress)));
  processingBar.classList.remove('animate-pulse');
  processingBar.style.width = `${Math.max(2, Math.round(clamped * 100))}%`;
}

function _showProcessingState(title, status, progress = null) {
  processingTitle.textContent = title || 'Processing...';
  processingStatus.textContent = status || '';
  setProcessingProgress(progress);
  setWorkspaceView('processing');
}

function _buildSectionAnchorSnapshot(keyframes) {
  const anchors = new Map();
  for (const keyframe of Array.isArray(keyframes) ? keyframes : []) {
    if (!keyframe.sectionId) continue;
    anchors.set(keyframe.sectionId, {
      pipX: keyframe.pipX,
      pipY: keyframe.pipY,
      pipVisible: keyframe.pipVisible !== false,
      cameraFullscreen: !!keyframe.cameraFullscreen,
      backgroundZoom: clampSectionZoom(keyframe.backgroundZoom),
      backgroundPanX: clampSectionPan(keyframe.backgroundPanX),
      backgroundPanY: clampSectionPan(keyframe.backgroundPanY)
    });
  }
  return anchors;
}

function remapManualKeyframesAfterSectionDelete(keyframes, removedSection) {
  const epsilon = 0.001;
  const removedDuration = Math.max(0, Number(removedSection?.end) - Number(removedSection?.start));

  return (Array.isArray(keyframes) ? keyframes : [])
    .filter((keyframe) => !keyframe.sectionId)
    .map((keyframe) => {
      const time = Number(keyframe.time) || 0;
      if (time >= removedSection.start - epsilon && time < removedSection.end - epsilon) {
        return null;
      }

      const nextTime =
        time >= removedSection.end - epsilon ? roundMs(time - removedDuration) : roundMs(time);

      return {
        ...keyframe,
        time: Math.max(0, nextTime)
      };
    })
    .filter(Boolean)
    .sort((a, b) => a.time - b.time);
}

function deleteSelectedSection() {
  if (!editorState || editorState.rendering) return;
  const selectedSection = getSelectedSection();
  if (!selectedSection) return;

  const selectedIndex = editorState.sections.findIndex(
    (section) => section.id === selectedSection.id
  );
  if (selectedIndex < 0) return;

  pushUndo();

  // Remove the section
  editorState.sections = editorState.sections.filter(
    (section) => section.id !== selectedSection.id
  );

  if (editorState.sections.length === 0) {
    const savedSourceWidth = editorState.sourceWidth || null;
    const savedSourceHeight = editorState.sourceHeight || null;
    clearEditorState();
    if (activeProject) {
      activeProject = {
        ...activeProject,
        timeline: {
          duration: 0,
          sections: [],
          keyframes: [],
          selectedSectionId: null,
          hasCamera: false,
          sourceWidth: savedSourceWidth,
          sourceHeight: savedSourceHeight
        }
      };
    }
    persistProjectNow();
    setWorkspaceView('recording');
    return;
  }

  // Remove deleted section's anchor, keep remaining anchors, remap manual keyframes
  const remainingAnchors = editorState.keyframes.filter(
    (kf) => kf.sectionId && kf.sectionId !== selectedSection.id
  );
  const remappedManual = remapManualKeyframesAfterSectionDelete(
    editorState.keyframes,
    selectedSection
  );
  editorState.keyframes = [...remainingAnchors, ...remappedManual];

  // Update indices and labels only — keep existing IDs stable
  reindexSections(editorState.sections);

  recalculateTimelinePositions();
  syncSectionAnchorKeyframes();

  const nextSelected =
    editorState.sections[Math.min(selectedIndex, editorState.sections.length - 1)] ||
    editorState.sections[0];
  editorState.selectedSectionId = nextSelected?.id || null;

  renderSectionMarkers();
  refreshWaveform();
  editorSeek(nextSelected?.start || 0);
  scheduleProjectSave();
}

function splitSectionAtPlayhead() {
  if (!editorState || editorState.rendering) return;

  const time = editorState.currentTime;
  const section = findSectionForTime(time);
  if (!section) return;

  const MIN_DURATION = 0.1;
  const offsetInSection = time - section.start;
  const sourceTime = roundMs(section.sourceStart + offsetInSection);

  if (
    sourceTime - section.sourceStart < MIN_DURATION ||
    section.sourceEnd - sourceTime < MIN_DURATION
  )
    return;

  pushUndo();

  const sectionIndex = editorState.sections.findIndex((s) => s.id === section.id);
  if (sectionIndex < 0) return;

  // Split: modify original in place (becomes left half), insert new right half
  const newSectionId = generateSectionId();
  const rightSection = {
    id: newSectionId,
    index: 0,
    label: 'temp',
    start: 0,
    end: 0,
    duration: 0,
    sourceStart: sourceTime,
    sourceEnd: section.sourceEnd,
    takeId: section.takeId,
    transcript: ''
  };

  section.sourceEnd = sourceTime;
  editorState.sections.splice(sectionIndex + 1, 0, rightSection);

  // Update indices and labels only — keep existing IDs stable
  reindexSections(editorState.sections);

  recalculateTimelinePositions();

  // Add one anchor keyframe for the new right-half section (inherits from parent)
  const newAnchor = buildSplitAnchorKeyframe(
    editorState.keyframes,
    section.id,
    newSectionId,
    rightSection.start,
    { pipX: editorState.defaultPipX, pipY: editorState.defaultPipY }
  );
  editorState.keyframes.push(newAnchor);
  editorState.keyframes.sort((a, b) => a.time - b.time);

  editorState.selectedSectionId = newSectionId;

  renderSectionMarkers();
  refreshWaveform();
  editorSeek(editorState.currentTime);
  scheduleProjectSave();
}

function appendTakeToTimeline({
  takeId,
  screenPath: _screenPath,
  cameraPath,
  recordedDuration,
  trimSections,
  projectSession
}) {
  const takeSections = normalizeTakeSections(trimSections, recordedDuration);
  // Ensure all sections carry the takeId
  for (const section of takeSections) {
    section.takeId = takeId;
  }
  const takeDuration =
    takeSections.length > 0
      ? takeSections[takeSections.length - 1].end
      : Math.max(0, Number(recordedDuration) || 0);

  if (!matchesActiveProjectSession(projectSession)) return null;

  const hasCamera = !!cameraPath;

  if (!editorState) {
    enterEditor(takeSections, {
      hasCamera,
      initialView: 'timeline'
    });

    return {
      takeSections,
      takeDuration,
      appendedSections: takeSections
    };
  }

  pushUndo();

  const baseDuration = Math.max(0, Number(editorState.duration) || 0);
  const existingSections = editorState.sections.map((s) => ({ ...s }));
  const existingKeyframes = Array.isArray(editorState.keyframes)
    ? editorState.keyframes.map((kf) => ({ ...kf }))
    : [];

  const hadCameraBefore = !!editorState.hasCamera;
  const keepCamera = hadCameraBefore || hasCamera;

  const appendedSections = takeSections.map((section) => ({
    ...section,
    id: generateSectionId(),
    index: 0,
    label: '',
    start: roundMs(section.start + baseDuration),
    end: roundMs(section.end + baseDuration),
    duration: roundMs(section.end - section.start),
    takeId
  }));

  const timelineSections = [...existingSections, ...appendedSections];

  const carryState = getStateAtTime(Math.max(0, baseDuration - 0.001));
  const newAnchors = appendedSections.map((section) => ({
    time: section.start,
    pipX: carryState.pipX,
    pipY: carryState.pipY,
    pipVisible: carryState.pipVisible,
    cameraFullscreen: !!carryState.cameraFullscreen,
    backgroundZoom: clampSectionZoom(carryState.backgroundZoom),
    backgroundPanX: clampSectionPan(carryState.backgroundPanX),
    backgroundPanY: clampSectionPan(carryState.backgroundPanY),
    sectionId: section.id,
    autoSection: true
  }));

  const withoutConflictingAnchors = existingKeyframes.filter(
    (kf) => !kf.sectionId || !newAnchors.some((anchor) => anchor.sectionId === kf.sectionId)
  );

  enterEditor(timelineSections, {
    keyframes: [...withoutConflictingAnchors, ...newAnchors].sort((a, b) => a.time - b.time),
    selectedSectionId: appendedSections[0]?.id || editorState?.selectedSectionId,
    hasCamera: keepCamera,
    screenFitMode: editorState?.screenFitMode,
    screenTransform: editorState?.screenTransform ?? null,
    sourceWidth: editorState?.sourceWidth,
    sourceHeight: editorState?.sourceHeight,
    initialView: 'timeline'
  });

  return {
    takeSections,
    takeDuration,
    appendedSections
  };
}

async function stopRecording() {
  // Stop may be requested twice: a mid-capture failure auto-stops while the
  // user clicks Stop (or a critical track ends). Run the finalize flow once.
  if (stopRecordingInFlight) return;
  stopRecordingInFlight = true;
  try {
    await stopRecordingImpl();
  } finally {
    stopRecordingInFlight = false;
  }
}

async function stopRecordingImpl() {
  const projectSession = getActiveProjectSession();
  const recordedDuration = (Date.now() - startTime) / 1000;
  clearInterval(timerInterval);

  // Remove track-ended listeners (no longer needed once we're stopping)
  for (const cleanup of trackEndedCleanups) cleanup();
  trackEndedCleanups = [];

  if (screenRecInterval) {
    clearInterval(screenRecInterval);
    screenRecInterval = null;
  }

  const recorderFinalizeTimeoutMs = getRecorderFinalizeTimeoutMs();
  recorders.forEach((r) => {
    if (r.state === 'inactive') return;
    if (typeof r.requestData === 'function') {
      try {
        r.requestData();
      } catch (error) {
        console.warn(`[Recorder] ${r.suffix} requestData failed`, error);
      }
    }
    r.stop();
  });

  // Snapshot the per-recorder first-chunk timestamps BEFORE awaiting any
  // blobPromises, because the recorders array is cleared below and we need
  // these values to compute start-offset metadata for the finalized take.
  const recorderStartOffsetsMs = computeRecorderStartOffsetsMs(recorders);

  // Await each recorder independently so one finalize failure cannot wedge the whole stop flow.
  const results = {};
  const finalizeErrors = [];
  for (const r of recorders) {
    const result = await Promise.race([
      r.blobPromise,
      new Promise((resolve) => {
        setTimeout(() => {
          resolve({
            blob: new Blob([], { type: 'video/webm' }),
            error: `${r.suffix} recording did not finish saving in time`,
            path: null,
            suffix: r.suffix
          });
        }, recorderFinalizeTimeoutMs);
      })
    ]);
    results[r.suffix] = result;
    if (result?.error) finalizeErrors.push(result.error);
  }

  recorders = [];
  recording = false;
  notifyRecordingActive(false);
  updateWorkspaceHeader();
  recordBtn.textContent = 'Record';
  recordBtn.classList.replace('bg-neutral-700', 'bg-red-600');
  recordBtn.classList.replace('hover:bg-neutral-600', 'hover:bg-red-700');
  screenSelect.disabled = false;
  refreshSystemAudioOptions();
  cameraSelect.disabled = false;
  audioSelect.disabled = false;
  timerEl.textContent = '00:00';

  // Enter editor if we have at least a screen recording
  if (results.screen?.path) {
    if (finalizeErrors.length > 0) {
      console.warn('Recording finalized with partial failures:', finalizeErrors);
    }
    const takeId = pendingRecordingTakeId || `take-${Date.now()}`;
    pendingRecordingTakeId = null;
    const takeCreatedAt = new Date().toISOString();
    const screenPath = results.screen.path;
    const cameraPath = results.camera?.path || null;
    const audioOnlyPath = results.audio?.path || null;
    // System audio may have been requested but the loopback capture can still
    // silently fail (e.g. macOS without the right permission). Prefer the
    // actual track presence on the live screen stream so the stamped Take
    // reflects reality, not user intent.
    const hasSystemAudio =
      !!screenStream &&
      typeof screenStream.getAudioTracks === 'function' &&
      screenStream.getAudioTracks().length > 0;
    // Reconcile the routing chosen at record start with what actually landed
    // on disk. If the planned audio recorder failed to finalize (missing file
    // after finalizeErrors), fall back to null so the Take does not point at a
    // missing path. We still prefer the actual finalized camera/audio file
    // over the planned route.
    let audioSource = pendingRecordingAudioSource;
    if (audioSource === 'camera' && !cameraPath) audioSource = null;
    if (audioSource === 'external' && !audioOnlyPath) audioSource = null;
    pendingRecordingAudioSource = null;
    const audioPath = audioSource === 'external' ? audioOnlyPath : null;

    // Flush any still-open system-audio activity window and stash the
    // captured "keep" regions for this take. The on-demand Transcribe & Cut
    // action merges them alongside speech so the section builder never trims
    // across audible system sound (music, screen narration, demos) just
    // because the mic was quiet.
    closeSystemAudioActivityWindow();
    takeSystemAudioActivity.set(takeId, [...systemAudioActivitySegments]);

    // The take enters the timeline as one full-length section immediately —
    // no transcription, no network. Cutting happens later, on demand, via the
    // editor's Transcribe & Cut button. The recovery checkpoint saved here
    // (plus the finalized files) is everything needed to restore the full
    // recording if anything later fails.
    let sectionsForTimeline = buildDefaultSectionsForDuration(recordedDuration).map((s) => ({
      ...s,
      takeId
    }));
    await saveRecoveryTake({
      id: takeId,
      createdAt: takeCreatedAt,
      screenPath,
      cameraPath,
      audioPath,
      audioSource,
      hasSystemAudio,
      recordedDuration,
      sections: sectionsForTimeline,
      trimSegments: []
    });

    // Add take to project before entering editor (video pool needs it)
    if (activeProject) {
      if (!Array.isArray(activeProject.takes)) activeProject.takes = [];
      activeProject.takes.push({
        id: takeId,
        createdAt: takeCreatedAt,
        duration: recordedDuration,
        screenPath,
        cameraPath,
        audioPath,
        audioSource,
        hasSystemAudio,
        proxyPath: null,
        cameraProxyPath: null,
        screenStartOffsetMs: recorderStartOffsetsMs.screen,
        cameraStartOffsetMs: recorderStartOffsetsMs.camera,
        audioStartOffsetMs: recorderStartOffsetsMs.audio,
        systemAudioSegments: [...systemAudioActivitySegments],
        sections: sectionsForTimeline,
        transcriptSegments: [],
        systemAudioTranscriptSegments: [],
        aiEditRemovals: []
      });
    }

    let appendResult;
    try {
      appendResult = appendTakeToTimeline({
        takeId,
        screenPath,
        cameraPath,
        recordedDuration,
        trimSections: sectionsForTimeline,
        projectSession
      });
    } catch (error) {
      console.error('Failed to append recording to project timeline:', error);
      setWorkspaceView('recording');
      return;
    }

    if (!appendResult || !matchesActiveProjectSession(projectSession)) return;

    let projectPersisted = false;
    if (activeProject && appendResult) {
      try {
        const take = activeProject.takes.find((t) => t.id === takeId);
        if (take) {
          take.duration = appendResult.takeDuration;
          take.sections = appendResult.takeSections;
        }
        await persistProjectNow();
        projectPersisted = true;
        // Trigger background proxy generation for the new take. Both the
        // screen and camera proxies are generated so editor playback can
        // hot-swap to the cheaper H.264 decode path as soon as each
        // proxy lands, keeping long-recording playback from saturating
        // the VP8 software decoder.
        if (activeProjectPath && screenPath) {
          proxyStatus.set(takeId, { status: 'pending', percent: 0 });
          renderSectionMarkers();
          window.electronAPI
            .generateProxy({
              takeId,
              screenPath,
              projectFolder: activeProjectPath,
              durationSec: recordedDuration,
              kind: 'screen'
            })
            .catch((err) => console.warn('[Proxy] Failed to start proxy generation:', err));
        }
        if (activeProjectPath && cameraPath) {
          window.electronAPI
            .generateProxy({
              takeId,
              inputPath: cameraPath,
              projectFolder: activeProjectPath,
              durationSec: recordedDuration,
              kind: 'camera'
            })
            .catch((err) => console.warn('[Proxy] Failed to start camera proxy generation:', err));
        }
      } catch (error) {
        console.error(
          'Recording entered the editor, but follow-up project persistence failed:',
          error
        );
      }
    }

    if (projectPersisted) {
      try {
        await completeRecoveryTake();
      } catch (error) {
        console.error('Recording entered the editor, but recovery cleanup failed:', error);
      }
    }
  } else if (finalizeErrors.length > 0) {
    console.error('Recording finalize failed:', finalizeErrors);
    // Best-effort: drop any remaining temp files so the project folder stays
    // clean. The user will have already seen this error surfaced in the
    // recording notice.
    if (pendingRecordingTakeId) {
      for (const suffix of ['screen', 'camera', 'audio']) {
        window.electronAPI
          .recordingCancel({ takeId: pendingRecordingTakeId, suffix })
          .catch(() => {});
      }
    }
    pendingRecordingTakeId = null;
    pendingRecordingAudioSource = null;
    showProjectHomeMessage(finalizeErrors.join(' '));
  } else {
    pendingRecordingTakeId = null;
    pendingRecordingAudioSource = null;
  }
  updateWorkspaceHeader();
}

function updateTimer() {
  const elapsed = Math.floor((Date.now() - startTime) / 1000);
  const m = String(Math.floor(elapsed / 60)).padStart(2, '0');
  const s = String(elapsed % 60).padStart(2, '0');
  timerEl.textContent = `${m}:${s}`;
}

// ===== Editor =====

function enterEditor(rawSections, opts = {}) {
  cancelEditorDrawLoop();

  // Reset timeline zoom
  timelineZoom = 1;
  editorTimeline.style.minWidth = '100%';
  editorTimelineWrapper.scrollLeft = 0;

  // Clean up previous video pool
  cleanupVideoPool();
  setEditorPlaybackStatus('');
  setEditorWaveformStatus('');

  const defaultPipX = CANVAS_W - PIP_SIZE - PIP_MARGIN;
  const defaultPipY = CANVAS_H - PIP_SIZE - PIP_MARGIN;
  const sections = normalizeSections(rawSections, opts.duration || 0);

  // Calculate duration from sections
  const duration = sections.length > 0 ? sections[sections.length - 1].end : opts.duration || 0;

  const sectionKeyframes = sections.map((section) => ({
    time: section.start,
    pipX: defaultPipX,
    pipY: defaultPipY,
    pipVisible: true,
    cameraFullscreen: false,
    backgroundZoom: DEFAULT_SECTION_ZOOM,
    backgroundPanX: 0,
    backgroundPanY: 0,
    sectionId: section.id,
    autoSection: true
  }));

  const providedKeyframes =
    Array.isArray(opts.keyframes) && opts.keyframes.length > 0
      ? opts.keyframes.map((kf) => ({
          ...kf,
          backgroundZoom: clampSectionZoom(kf.backgroundZoom),
          backgroundPanX: clampSectionPan(kf.backgroundPanX),
          backgroundPanY: clampSectionPan(kf.backgroundPanY)
        }))
      : null;
  const keyframes = (providedKeyframes || sectionKeyframes).sort((a, b) => a.time - b.time);

  editorState = {
    duration,
    currentTime: 0,
    playing: false,
    pipSize: PIP_SIZE,
    defaultPipX,
    defaultPipY,
    keyframes,
    sections,
    selectedSectionId: opts.selectedSectionId || sections[0]?.id || null,
    selectedSectionIds: new Set(
      [opts.selectedSectionId || sections[0]?.id || null].filter(Boolean)
    ),
    screenFitMode:
      opts.screenFitMode || (activeProject?.settings?.screenFitMode === 'fit' ? 'fit' : 'fill'),
    screenTransform: normalizeScreenTransform(
      opts.screenTransform !== undefined
        ? opts.screenTransform
        : activeProject?.settings?.screenTransform
    ),
    rendering: false,
    renderProgress: 0,
    playbackSpeed: 1,
    hasCamera: typeof opts.hasCamera === 'boolean' ? opts.hasCamera : false,
    sourceWidth: opts.sourceWidth || null,
    sourceHeight: opts.sourceHeight || null
  };
  editorScreenFitSelect.value = editorState.screenFitMode === 'fit' ? 'fit' : 'fill';
  updateSectionZoomControls();

  const referencedTakeIds = new Set(sections.map((s) => s.takeId).filter(Boolean));

  // Decode only the active take eagerly; keep at most the immediate next take
  // metadata-warm so entering a long timeline does not create one decoder per take.
  if (sections.length > 0) {
    const firstSection = sections[0];
    activeTakeId = firstSection.takeId;
    activePlaybackSection = firstSection;
    warmMediaPoolForSection(firstSection);
    const videos = getOrCreateTakeVideos(firstSection.takeId, 'auto');
    if (videos) {
      videos.screen.currentTime = firstSection.sourceStart;
      if (videos.camera) {
        videos.camera.currentTime = resolveCameraPlaybackTargetTime(firstSection.sourceStart);
      }
      if (videos.audio) {
        videos.audio.currentTime = firstSection.sourceStart;
      }
    }
  }

  // Wait for metadata to get source resolution.
  // When a proxy is used for playback, probe the ORIGINAL source for true
  // dimensions so exports render at full resolution (not the 960x540 proxy).
  if (referencedTakeIds.size > 0) {
    const firstTakeId = sections[0]?.takeId;
    const firstTake = firstTakeId ? activeProject?.takes?.find((t) => t.id === firstTakeId) : null;
    const videos = firstTakeId ? getOrCreateTakeVideos(firstTakeId) : null;
    if (videos) {
      const applySourceResolution = (w, h) => {
        if (!editorState) return;
        if (w && h) {
          editorState.sourceWidth = w;
          editorState.sourceHeight = h;
        }
        syncSectionAnchorKeyframes();
        renderSectionMarkers();
        updateEditorTimeDisplay();
        scheduleProjectSave();
        requestEditorDraw();
      };

      if (firstTake?.proxyPath && firstTake?.screenPath) {
        // Proxy is used for playback — probe original for true dimensions
        const sourceProbe = document.createElement('video');
        sourceProbe.preload = 'metadata';
        sourceProbe.src = pathToFileUrl(firstTake.screenPath);
        sourceProbe.addEventListener(
          'loadedmetadata',
          () => {
            applySourceResolution(sourceProbe.videoWidth, sourceProbe.videoHeight);
            sourceProbe.src = '';
          },
          { once: true }
        );
      } else {
        // No proxy — read dimensions from the pool video directly
        const onMeta = () =>
          applySourceResolution(videos.screen.videoWidth, videos.screen.videoHeight);
        if (videos.screen.readyState >= 1) onMeta();
        else videos.screen.addEventListener('loadedmetadata', onMeta, { once: true });
      }
    }
  }

  updateEditorTimeDisplay();
  renderSectionMarkers();
  preloadSectionImages();
  const initialView = opts.initialView === 'recording' ? 'recording' : 'timeline';
  setWorkspaceView(initialView);
  rebuildWaveformFromMedia().catch((err) => console.warn('Failed to rebuild waveform:', err));
}

function _exitEditor() {
  setWorkspaceView('recording');
}

function getStateAtTime(time) {
  const defaultKf = {
    time: 0,
    pipX: editorState.defaultPipX,
    pipY: editorState.defaultPipY,
    pipVisible: true,
    cameraFullscreen: false,
    backgroundZoom: DEFAULT_SECTION_ZOOM,
    backgroundPanX: 0,
    backgroundPanY: 0
  };
  const userKfs = editorState.keyframes;
  const kfs = userKfs.length > 0 && userKfs[0].time === 0 ? userKfs : [defaultKf, ...userKfs];

  // Find active keyframe (last one at or before time)
  let activeIdx = 0;
  for (let i = 1; i < kfs.length; i++) {
    if (kfs[i].time <= time) activeIdx = i;
    else break;
  }

  const active = kfs[activeIdx];
  const next = activeIdx < kfs.length - 1 ? kfs[activeIdx + 1] : null;

  let pipX = active.pipX;
  let pipY = active.pipY;
  let opacity = active.pipVisible ? 1 : 0;
  let cameraFullscreen = active.cameraFullscreen || false;
  let camTransition = cameraFullscreen ? 1 : 0;
  let backgroundZoom = clampSectionZoom(active.backgroundZoom);
  let backgroundPanX = clampSectionPan(active.backgroundPanX);
  let backgroundPanY = clampSectionPan(active.backgroundPanY);
  let backgroundFocusX = panToFocusCoord(backgroundZoom, backgroundPanX, 0.5);
  let backgroundFocusY = panToFocusCoord(backgroundZoom, backgroundPanY, 0.5);

  // Transition toward next keyframe at end of current section
  if (next) {
    const remaining = next.time - time;
    if (remaining > 0 && remaining < TRANSITION_DURATION) {
      const t = 1 - remaining / TRANSITION_DURATION;
      const nextVisible = next.pipVisible !== undefined ? next.pipVisible : true;
      const nextFullscreen = next.cameraFullscreen || false;

      if (active.pipVisible !== nextVisible) {
        // Visibility transition: fade in/out toward next state
        if (nextVisible) {
          // Fading in: use next position (where camera will appear)
          opacity = t;
          pipX = next.pipX;
          pipY = next.pipY;
          cameraFullscreen = nextFullscreen;
          camTransition = nextFullscreen ? 1 : 0;
        } else {
          // Fading out: keep current position
          opacity = 1 - t;
          camTransition = cameraFullscreen ? 1 : 0;
        }
      } else {
        // No visibility change - handle position and fullscreen transitions
        if (cameraFullscreen !== nextFullscreen) {
          camTransition = nextFullscreen ? t : 1 - t;
          if (!nextFullscreen) {
            // Shrinking from fullscreen: use next pip position as destination
            pipX = next.pipX;
            pipY = next.pipY;
          }
        }

        if (
          !cameraFullscreen &&
          !nextFullscreen &&
          (active.pipX !== next.pipX || active.pipY !== next.pipY)
        ) {
          pipX = active.pipX + (next.pipX - active.pipX) * t;
          pipY = active.pipY + (next.pipY - active.pipY) * t;
        }
      }

      if (Math.abs(backgroundZoom - clampSectionZoom(next.backgroundZoom)) > 0.0001) {
        backgroundZoom =
          backgroundZoom + (clampSectionZoom(next.backgroundZoom) - backgroundZoom) * t;
      }
      const nextFocusX = panToFocusCoord(next.backgroundZoom, next.backgroundPanX, 0.5);
      const nextFocusY = panToFocusCoord(next.backgroundZoom, next.backgroundPanY, 0.5);
      backgroundFocusX = backgroundFocusX + (nextFocusX - backgroundFocusX) * t;
      backgroundFocusY = backgroundFocusY + (nextFocusY - backgroundFocusY) * t;
      backgroundPanX = focusToPanCoord(backgroundZoom, backgroundFocusX, backgroundPanX);
      backgroundPanY = focusToPanCoord(backgroundZoom, backgroundFocusY, backgroundPanY);
    }
  }

  return {
    pipX,
    pipY,
    pipVisible: opacity > 0,
    opacity,
    cameraFullscreen,
    camTransition,
    backgroundZoom,
    backgroundPanX,
    backgroundPanY,
    backgroundFocusX,
    backgroundFocusY
  };
}

function formatTime(seconds) {
  const m = String(Math.floor(seconds / 60)).padStart(2, '0');
  const s = String(Math.floor(seconds % 60)).padStart(2, '0');
  return `${m}:${s}`;
}

function updateEditorTimeDisplay() {
  if (!editorState) return;
  const selectedSection = getSelectedSection();
  const sectionText = selectedSection ? ` | ${selectedSection.label}` : '';
  const speedText = editorState.playbackSpeed !== 1 ? ` [${editorState.playbackSpeed}x]` : '';
  editorTimeEl.textContent = `${formatTime(editorState.currentTime)} / ${formatTime(editorState.duration)}${speedText}${sectionText}`;
}

function setEditorWaveformStatus(text, tone = 'neutral') {
  if (!editorWaveformStatus) return;
  const hasText = hasStatusText(text);
  editorWaveformStatus.className = `${hasText ? '' : 'hidden '} ${statusToneTextClass(tone)}`.trim();
  editorWaveformStatus.textContent = hasText ? text : '';
}

function setEditorPlaybackStatus(text, tone = 'error') {
  if (!editorPlaybackStatus) return;
  const hasText = hasStatusText(text);
  editorPlaybackStatus.className = `${hasText ? '' : 'hidden '} ${statusToneTextClass(tone)}`.trim();
  editorPlaybackStatus.textContent = hasText ? text : '';
}

function playEditorMedia(element, label, required = false) {
  if (!element || !element.paused) return;
  const handleFailure = (error) => {
    console.warn(`[Editor] ${label} playback failed:`, error);
    setEditorPlaybackStatus(
      `${label} playback could not start. Try pausing and playing again.`,
      'error'
    );
    if (required && editorState?.playing) editorPause();
  };
  try {
    const playResult = element.play();
    if (playResult && typeof playResult.catch === 'function') playResult.catch(handleFailure);
  } catch (error) {
    handleFailure(error);
  }
}

function switchPlaybackSection(nextSection, opts = {}) {
  if (!editorState || !nextSection) return false;
  const previousTakeId = activeTakeId;
  const sameTake = previousTakeId === nextSection.takeId;
  const nextVideos = getOrCreateTakeVideos(nextSection.takeId, 'auto');
  if (!nextVideos) return false;

  const targetSourceTime = Number.isFinite(Number(opts.sourceTime))
    ? Number(opts.sourceTime)
    : nextSection.sourceStart;
  const seekPlan = computePlaybackSeekPlan(
    nextVideos.screen.currentTime,
    nextVideos.camera?.currentTime,
    targetSourceTime
  );

  if (!sameTake && previousTakeId) {
    const previousVideos = takeVideoPool.get(previousTakeId);
    if (previousVideos) {
      previousVideos.screen.pause();
      if (previousVideos.camera) {
        previousVideos.camera.pause();
        previousVideos.camera.playbackRate = 1;
      }
      if (previousVideos.audio) {
        previousVideos.audio.pause();
        previousVideos.audio.playbackRate = 1;
      }
    }
  }

  if (seekPlan.screenNeedsSeek) nextVideos.screen.currentTime = seekPlan.targetSourceTime;
  if (nextVideos.camera && seekPlan.cameraNeedsSeek)
    nextVideos.camera.currentTime = seekPlan.targetCameraTime;
  // Audio-only track shares the screen's timeline since both are recorded
  // concurrently with no configurable offset.
  if (nextVideos.audio && seekPlan.screenNeedsSeek) {
    nextVideos.audio.currentTime = seekPlan.targetSourceTime;
  }

  // Silence camera drift correction briefly after any seek or take switch.
  // WebM VP8/VP9 seeks are slow; during the recovery window the reported
  // camera.currentTime lags screen.currentTime and we'd otherwise hard-resync
  // in a loop (see [Editor] Camera hard resync thrash on long timelines).
  const causesSeek = !sameTake || seekPlan.needsSeek;
  if (causesSeek) {
    const now = performance.now();
    cameraSyncSuppressedUntil = now + CAMERA_POST_SEEK_GRACE_MS;
    cameraResyncCooldownUntil = Math.max(
      cameraResyncCooldownUntil,
      now + CAMERA_RESYNC_COOLDOWN_MS
    );
  }

  activeTakeId = nextSection.takeId;
  activePlaybackSection = nextSection;
  warmMediaPoolForSection(nextSection);

  if (opts.logSwitch) {
    console.debug('[Editor] Section switch', {
      from: opts.fromSectionId || null,
      to: nextSection.id,
      sameTake,
      seek: seekPlan.needsSeek,
      reason: opts.reason || 'unknown'
    });
  }

  if (opts.resumePlayback) {
    const speed = editorState.playbackSpeed || 1;
    nextVideos.screen.playbackRate = speed;
    playEditorMedia(nextVideos.screen, 'Screen', true);
    // Play the camera element when it provides the PiP video OR when it
    // owns this take's audio (so playback stays audible even if no keyframe
    // makes the camera visible).
    const shouldPlayCamera =
      nextVideos.camera && (editorState.hasCamera || nextVideos.audioSource === 'camera');
    if (shouldPlayCamera && nextVideos.camera.paused) {
      nextVideos.camera.playbackRate = speed;
      playEditorMedia(nextVideos.camera, 'Camera');
    }
    if (nextVideos.audio && nextVideos.audio.paused) {
      nextVideos.audio.playbackRate = speed;
      playEditorMedia(nextVideos.audio, 'Microphone');
    }
  }

  return true;
}

function syncCameraPlayback(videos) {
  if (!editorState?.hasCamera || !videos?.camera) return;

  const baseRate = editorState.playbackSpeed || 1;
  const now = performance.now();
  const drift = computeCameraPlaybackDrift(videos.screen.currentTime, videos.camera.currentTime);
  const targetCameraTime = resolveCameraPlaybackTargetTime(videos.screen.currentTime);
  const action = decideCameraSyncAction({
    drift,
    baseRate,
    currentPlaybackRate: videos.camera.playbackRate,
    targetCameraTime,
    nowMs: now,
    resyncCooldownUntil: cameraResyncCooldownUntil,
    suppressedUntil: cameraSyncSuppressedUntil,
    thresholds: {
      softThreshold: CAMERA_DRIFT_SOFT_THRESHOLD,
      hardThreshold: CAMERA_DRIFT_HARD_THRESHOLD,
      resyncCooldownMs: CAMERA_RESYNC_COOLDOWN_MS
    }
  });

  switch (action.kind) {
    case 'hardResync':
      if (typeof action.targetCameraTime === 'number') {
        videos.camera.currentTime = action.targetCameraTime;
      }
      if (typeof action.targetPlaybackRate === 'number') {
        videos.camera.playbackRate = action.targetPlaybackRate;
      }
      if (typeof action.nextResyncCooldownUntil === 'number') {
        cameraResyncCooldownUntil = action.nextResyncCooldownUntil;
      }
      console.debug('[Editor] Camera hard resync', {
        drift: Number(drift.toFixed(3)),
        threshold: CAMERA_DRIFT_HARD_THRESHOLD
      });
      return;
    case 'softRate':
      if (typeof action.targetPlaybackRate === 'number') {
        videos.camera.playbackRate = action.targetPlaybackRate;
      }
      if (
        Math.abs(drift) >= CAMERA_DRIFT_LOG_THRESHOLD &&
        now - lastCameraDriftLogAt >= CAMERA_DRIFT_LOG_INTERVAL_MS &&
        isCameraSyncDebugEnabled()
      ) {
        console.debug('[Editor] Camera drift', {
          drift: Number(drift.toFixed(3)),
          playbackRate: Number((action.targetPlaybackRate || baseRate).toFixed(3))
        });
        lastCameraDriftLogAt = now;
      }
      return;
    case 'rateReset':
      if (typeof action.targetPlaybackRate === 'number') {
        videos.camera.playbackRate = action.targetPlaybackRate;
      }
      return;
    case 'none':
    default:
      return;
  }
}

function editorPlay() {
  if (!editorState || editorState.rendering) return;
  setEditorPlaybackStatus('');
  if (!activeTakeId) {
    setEditorPlaybackStatus('No playable take at the current timeline position.', 'error');
    return;
  }
  const videos = getOrCreateTakeVideos(activeTakeId, 'auto');
  if (!videos) {
    setEditorPlaybackStatus('The media for this take is unavailable.', 'error');
    return;
  }
  editorState.playing = true;
  const speed = editorState.playbackSpeed || 1;
  videos.screen.playbackRate = speed;
  playEditorMedia(videos.screen, 'Screen', true);
  const shouldPlayCamera =
    videos.camera && (editorState.hasCamera || videos.audioSource === 'camera');
  if (shouldPlayCamera) {
    videos.camera.playbackRate = speed;
    playEditorMedia(videos.camera, 'Camera');
  }
  if (videos.audio) {
    videos.audio.playbackRate = speed;
    playEditorMedia(videos.audio, 'Microphone');
  }
  editorPlayBtn.textContent = 'Pause';
  requestEditorDraw();
}

function editorPause() {
  if (!editorState) return;
  editorState.playing = false;
  cancelEditorDrawLoop();
  for (const [, videos] of takeVideoPool) {
    videos.screen.pause();
    videos.screen.playbackRate = 1;
    if (videos.camera) {
      videos.camera.pause();
      videos.camera.playbackRate = 1;
    }
    if (videos.audio) {
      videos.audio.pause();
      videos.audio.playbackRate = 1;
    }
  }
  editorPlayBtn.textContent = 'Play';
  requestEditorDraw();
}

function editorTogglePlay() {
  if (!editorState) return;
  if (editorState.playing) editorPause();
  else editorPlay();
}

function cyclePlaybackSpeed() {
  if (!editorState) return;
  const speeds = [1, 1.5, 2];
  const idx = speeds.indexOf(editorState.playbackSpeed);
  editorState.playbackSpeed = speeds[(idx + 1) % speeds.length];
  if (editorState.playing && activeTakeId) {
    const videos = getOrCreateTakeVideos(activeTakeId);
    if (videos) {
      videos.screen.playbackRate = editorState.playbackSpeed;
      if (videos.camera && (editorState.hasCamera || videos.audioSource === 'camera')) {
        videos.camera.playbackRate = editorState.playbackSpeed;
      }
      if (videos.audio) {
        videos.audio.playbackRate = editorState.playbackSpeed;
      }
    }
  }
  updateEditorTimeDisplay();
}

function editorSeek(time, opts = {}) {
  if (!editorState) return;
  time = Math.max(0, Math.min(time, editorState.duration));
  editorState.currentTime = time;

  if (opts.commitMediaSeek !== false) {
    const resolved = resolveTimeToSource(time);
    if (resolved) {
      switchPlaybackSection(resolved.section, {
        sourceTime: resolved.sourceTime,
        resumePlayback: editorState.playing,
        reason: 'seek',
        fromSectionId: activePlaybackSection?.id
      });
    }
  }
  updateEditorTimeDisplay();
  updateScrubberPosition();
  requestEditorDraw();
}

function updateScrubberPosition() {
  if (!editorState || editorState.duration <= 0) return;
  const pct = (editorState.currentTime / editorState.duration) * 100;
  editorScrubber.style.left = pct + '%';
  if (editorPlayhead) editorPlayhead.style.left = pct + '%';
  if (editorState.playing) scrollTimelineToPlayhead();
}

function editorDrawLoop() {
  if (!editorState) return;

  if (editorState.playing && activeTakeId && activePlaybackSection) {
    const videos = getOrCreateTakeVideos(activeTakeId);
    if (videos) {
      const sourceTime = videos.screen.currentTime;
      const advance = resolvePlaybackAdvance({
        sections: editorState.sections,
        activeSectionId: activePlaybackSection.id,
        sourceTime
      });

      if (advance.status === 'stale') {
        // The active section is gone from the timeline (sections were
        // replaced under us, e.g. by Transcribe & Cut or undo). Re-resolve
        // from the current timeline time instead of guessing an index.
        editorSeek(Math.min(editorState.currentTime, editorState.duration));
      } else {
        // Always track the CURRENT array's section object so geometry stays
        // correct even when the timeline holds fresh copies (undo/redo).
        activePlaybackSection = editorState.sections[advance.activeIndex];
        editorState.currentTime = advance.timelineTime;

        if (advance.status === 'boundary') {
          const nextSection = editorState.sections.find((s) => s.id === advance.nextSectionId);
          switchPlaybackSection(nextSection, {
            sourceTime: advance.targetSourceTime,
            resumePlayback: true,
            logSwitch: true,
            reason: 'boundary',
            fromSectionId: activePlaybackSection.id
          });
        } else if (advance.status === 'end') {
          editorPause();
        }

        syncCameraPlayback(videos);
      }
    }

    updateEditorTimeDisplay();
    updateScrubberPosition();
  }

  // Draw composite frame. While the screen layer is being dragged the whole
  // composition renders zoomed out (workspace view) so content hanging
  // outside the 16:9 frame stays visible as a dimmed ghost around it.
  const workspace = screenTransformDrag ? getWorkspaceView() : null;

  // The frame reads by background contrast alone: lighter workspace
  // surroundings vs the black 16:9 frame — no border lines.
  editorCtx.fillStyle = workspace ? '#2e2e33' : '#000';
  editorCtx.fillRect(0, 0, CANVAS_W, CANVAS_H);

  const activeVideos = activeTakeId ? getOrCreateTakeVideos(activeTakeId) : null;
  const hasScreen = activeVideos && activeVideos.screen.videoWidth > 0;
  const hasCamera =
    editorState.hasCamera && activeVideos?.camera && activeVideos.camera.videoWidth > 0;
  const state = getStateAtTime(editorState.currentTime);

  // During playback the active section is already tracked by
  // switchPlaybackSection, so we can skip the per-frame linear scan of all
  // sections that findSectionForTime otherwise performs. Fall back to the
  // linear scan only when we don't have an active section yet (paused /
  // freshly opened timeline).
  const currentSection =
    editorState.playing && activePlaybackSection
      ? activePlaybackSection
      : findSectionForTime(editorState.currentTime);
  const sectionImage = currentSection?.imagePath
    ? sectionImageCache.get(currentSection.imagePath)
    : null;

  if (workspace) {
    // Ghost pass: the full screen layer (including the parts outside the
    // frame) at reduced opacity, then the real composition clipped to the
    // frame on top — anything dimmed is what gets cropped away.
    const ghostSource = sectionImage || (hasScreen ? activeVideos.screen : null);
    if (ghostSource) {
      editorCtx.save();
      editorCtx.translate(workspace.offsetX, workspace.offsetY);
      editorCtx.scale(workspace.scale, workspace.scale);
      editorCtx.globalAlpha = 0.3;
      drawEditorScreenBase(editorCtx, ghostSource, editorState.screenFitMode);
      editorCtx.restore();
    }
    editorCtx.save();
    editorCtx.translate(workspace.offsetX, workspace.offsetY);
    editorCtx.scale(workspace.scale, workspace.scale);
    editorCtx.beginPath();
    editorCtx.rect(0, 0, CANVAS_W, CANVAS_H);
    editorCtx.clip();
    editorCtx.fillStyle = '#000';
    editorCtx.fillRect(0, 0, CANVAS_W, CANVAS_H);
  }

  if (sectionImage) {
    drawEditorScreenWithZoom(
      editorCtx,
      sectionImage,
      editorState.screenFitMode,
      state.backgroundZoom,
      state.backgroundPanX,
      state.backgroundPanY,
      state.backgroundFocusX,
      state.backgroundFocusY
    );
  } else if (hasScreen) {
    drawEditorScreenWithZoom(
      editorCtx,
      activeVideos.screen,
      editorState.screenFitMode,
      state.backgroundZoom,
      state.backgroundPanX,
      state.backgroundPanY,
      state.backgroundFocusX,
      state.backgroundFocusY
    );
  }

  if (hasCamera) {
    if (state.camTransition > 0 && state.opacity > 0) {
      editorCtx.save();
      if (state.opacity < 1) editorCtx.globalAlpha = state.opacity;
      const t = easeInOut(state.camTransition);
      const camX = state.pipX * (1 - t);
      const camY = state.pipY * (1 - t);
      const camW = editorState.pipSize + (CANVAS_W - editorState.pipSize) * t;
      const camH = editorState.pipSize + (CANVAS_H - editorState.pipSize) * t;
      const camR = 12 * (1 - t);
      drawCameraRect(editorCtx, activeVideos.camera, camX, camY, camW, camH, camR);
      editorCtx.restore();
    } else if (state.opacity > 0) {
      editorCtx.save();
      editorCtx.globalAlpha = state.opacity;
      drawPip(
        editorCtx,
        activeVideos.camera,
        state.pipX,
        state.pipY,
        editorState.pipSize,
        editorState.pipSize
      );
      editorCtx.restore();
    }
  }

  if (workspace) {
    editorCtx.restore();
  }

  drawScreenTransformOverlay(state, workspace);

  if (editorState.playing) scheduleEditorDrawLoop();
}

// ===== Keyframe management =====

function getMutableCameraKeyframe() {
  if (!editorState) return null;

  const selectedSection = getSelectedSection();
  if (selectedSection) {
    return getSectionAnchorKeyframe(selectedSection.id, true);
  }

  const section = findSectionForTime(editorState.currentTime);
  if (section) {
    return getSectionAnchorKeyframe(section.id, true);
  }

  return null;
}

function toggleCameraVisibility() {
  if (!editorState || editorState.rendering) return;
  const target = getMutableCameraKeyframe();
  if (!target) return;
  pushUndo();
  target.pipVisible = !target.pipVisible;
  scheduleProjectSave();
}

function toggleCameraFullscreen() {
  if (!editorState || editorState.rendering) return;
  const target = getMutableCameraKeyframe();
  if (!target) return;
  pushUndo();
  target.cameraFullscreen = !(target.cameraFullscreen || false);
  scheduleProjectSave();
}

function setSelectedSectionBackgroundZoom(nextZoom, opts = {}) {
  if (!editorState || editorState.rendering) return false;
  const pushHistory = opts.pushHistory === true;
  const selectedSection = getSelectedSection();
  if (!selectedSection) return false;
  const anchor = getSectionAnchorKeyframe(selectedSection.id, true);
  if (!anchor) return false;
  const normalizedZoom = clampSectionZoom(nextZoom);
  const currentZoom = clampSectionZoom(anchor.backgroundZoom);
  if (Math.abs(normalizedZoom - currentZoom) < 0.0001) {
    updateSectionZoomControls();
    return false;
  }
  if (pushHistory) pushUndo();
  anchor.backgroundZoom = normalizedZoom;
  updateSectionZoomControls();
  return true;
}

function setSectionBackgroundPan(sectionId, nextPanX, nextPanY) {
  if (!editorState || editorState.rendering || !sectionId) return false;
  const anchor = getSectionAnchorKeyframe(sectionId, true);
  if (!anchor) return false;
  const normalizedPanX = clampSectionPan(nextPanX);
  const normalizedPanY = clampSectionPan(nextPanY);
  const currentPanX = clampSectionPan(anchor.backgroundPanX);
  const currentPanY = clampSectionPan(anchor.backgroundPanY);
  if (
    Math.abs(normalizedPanX - currentPanX) < 0.0001 &&
    Math.abs(normalizedPanY - currentPanY) < 0.0001
  ) {
    return false;
  }
  anchor.backgroundPanX = normalizedPanX;
  anchor.backgroundPanY = normalizedPanY;
  return true;
}

function commitSectionZoomChange() {
  if (!sectionZoomDragActive) return;
  sectionZoomDragActive = false;
  scheduleProjectSave();
}

// ===== Screen layer transform (OBS-style move/resize) =====

// Dimensions of whatever currently fills the screen layer: the active
// section's still image when present, else the active take's screen video,
// falling back to the probed source resolution before metadata loads.
function getCurrentScreenSourceDims() {
  if (!editorState) return null;
  const currentSection = findSectionForTime(editorState.currentTime);
  const sectionImage = currentSection?.imagePath
    ? sectionImageCache.get(currentSection.imagePath)
    : null;
  const activeVideos = activeTakeId ? getOrCreateTakeVideos(activeTakeId) : null;
  const source = sectionImage || activeVideos?.screen || null;
  const width = (source ? getSourceWidth(source) : 0) || editorState.sourceWidth || 0;
  const height = (source ? getSourceHeight(source) : 0) || editorState.sourceHeight || 0;
  if (!width || !height) return null;
  return { width, height };
}

function getCurrentScreenPlacement() {
  if (!editorState) return null;
  const dims = getCurrentScreenSourceDims();
  if (!dims) return null;
  return computeScreenPlacement(
    dims.width,
    dims.height,
    CANVAS_W,
    CANVAS_H,
    editorState.screenFitMode === 'fit' ? 'fit' : 'fill',
    editorState.screenTransform || null
  );
}

// The screen layer can be grabbed only while the camera is not covering it
// and no zoom crop is active (zoomed sections use drag for panning instead).
function screenTransformInteractionAllowed(state) {
  if (!editorState || editorState.rendering) return false;
  if (state.backgroundZoom > 1.0001) return false;
  if (state.cameraFullscreen && state.opacity > 0) return false;
  return true;
}

function drawScreenTransformOverlay(state, workspace = null) {
  if (!screenTransformHover && !screenTransformDrag) return;
  if (!screenTransformInteractionAllowed(state)) return;
  const placement = getCurrentScreenPlacement();
  if (!placement) return;

  editorCtx.save();
  if (workspace) {
    editorCtx.translate(workspace.offsetX, workspace.offsetY);
    editorCtx.scale(workspace.scale, workspace.scale);
  }

  // Snap guide lines (frame edges / center) while a drag has a snap engaged.
  const drag = screenTransformDrag;
  if (drag && (drag.guideX !== null || drag.guideY !== null)) {
    editorCtx.strokeStyle = 'rgba(244, 114, 182, 0.9)';
    editorCtx.lineWidth = 2;
    editorCtx.beginPath();
    if (drag.guideX !== null) {
      editorCtx.moveTo(drag.guideX, 0);
      editorCtx.lineTo(drag.guideX, CANVAS_H);
    }
    if (drag.guideY !== null) {
      editorCtx.moveTo(0, drag.guideY);
      editorCtx.lineTo(CANVAS_W, drag.guideY);
    }
    editorCtx.stroke();
  }

  editorCtx.strokeStyle = 'rgba(255, 255, 255, 0.85)';
  editorCtx.lineWidth = 3;
  editorCtx.setLineDash([14, 10]);
  editorCtx.strokeRect(placement.left, placement.top, placement.width, placement.height);
  editorCtx.setLineDash([]);

  const handleSize = 22;
  editorCtx.fillStyle = '#ffffff';
  editorCtx.strokeStyle = 'rgba(0, 0, 0, 0.6)';
  editorCtx.lineWidth = 2;
  // In the normal view handles are clamped into the frame so an overflowing
  // placement stays resizable; the workspace view shows the true corners.
  for (const point of handleAnchorPoints(placement, !workspace)) {
    editorCtx.fillRect(point.x - handleSize / 2, point.y - handleSize / 2, handleSize, handleSize);
    editorCtx.strokeRect(
      point.x - handleSize / 2,
      point.y - handleSize / 2,
      handleSize,
      handleSize
    );
  }
  editorCtx.restore();
}

// ===== PiP drag-to-reposition =====

function canvasToEditorCoords(clientX, clientY) {
  const rect = editorCanvas.getBoundingClientRect();
  // Account for the object-contain letterboxing of the 16:9 bitmap inside
  // the canvas element — the element box alone skews coordinates when the
  // container is not exactly 16:9.
  const { x, y } = clientPointToCanvasCoords(clientX, clientY, rect, CANVAS_W, CANVAS_H);
  // While a screen-layer drag is active the canvas renders the zoomed-out
  // workspace view, so pointer positions map through its inverse to stay
  // aligned with the frame coordinates the drag math works in.
  if (screenTransformDrag) return workspaceToEditorCoords(x, y);
  return { x, y };
}

editorCanvas.addEventListener('mousedown', (e) => {
  if (!editorState || editorState.rendering) return;
  const activeSection = findSectionForTime(editorState.currentTime);
  if (activeSection) selectEditorSection(activeSection.id);
  const { x, y } = canvasToEditorCoords(e.clientX, e.clientY);
  const kf = getStateAtTime(editorState.currentTime);
  if (editorState.hasCamera && kf.pipVisible && kf.camTransition <= 0) {
    const pipW = editorState.pipSize;
    const pipH = editorState.pipSize;
    if (x >= kf.pipX && x <= kf.pipX + pipW && y >= kf.pipY && y <= kf.pipY + pipH) {
      pipDragMoved = false;
      pushUndo();
      draggingPip = true;
      e.preventDefault();
      return;
    }
  }

  // OBS-style screen layer grab: corner handles resize, body drag moves.
  // Zoomed sections keep drag-to-pan (below), so the layer grab only applies
  // at zoom <= 1 while the camera is not covering the frame.
  if (screenTransformInteractionAllowed(kf)) {
    const placement = getCurrentScreenPlacement();
    const hit = hitTestScreenPlacement(x, y, placement);
    const dims = hit ? getCurrentScreenSourceDims() : null;
    if (hit && dims) {
      const prevTransform = editorState.screenTransform ? { ...editorState.screenTransform } : null;
      const startTransform =
        prevTransform ||
        defaultScreenTransform(
          editorState.screenFitMode === 'fit' ? 'fit' : 'fill',
          dims.width,
          dims.height
        );
      pushUndo();
      // The moment the drag engages, the canvas switches to the zoomed-out
      // workspace view, so all stored pointer references are converted into
      // workspace-mapped frame coordinates to avoid a jump on the first move.
      const wsPointer = workspaceToEditorCoords(x, y);
      if (hit.kind === 'handle') {
        const anchor = oppositeCorner(placement, hit.corner);
        const grabbed = placementCorners(placement).find((point) => point.corner === hit.corner);
        screenTransformDrag = {
          mode: 'resize',
          corner: hit.corner,
          anchorX: anchor.x,
          anchorY: anchor.y,
          // Keep the grabbed corner glued to the cursor across the view switch.
          cursorOffsetX: grabbed.x - wsPointer.x,
          cursorOffsetY: grabbed.y - wsPointer.y,
          sourceW: dims.width,
          sourceH: dims.height,
          prevTransform,
          moved: false,
          guideX: null,
          guideY: null
        };
      } else {
        screenTransformDrag = {
          mode: 'move',
          startMouseX: wsPointer.x,
          startMouseY: wsPointer.y,
          startTransform,
          sourceW: dims.width,
          sourceH: dims.height,
          prevTransform,
          moved: false,
          guideX: null,
          guideY: null
        };
      }
      // Materialize the transform right away so the draw path switches to
      // placement mode for live feedback (it matches the current look).
      editorState.screenTransform = startTransform;
      requestEditorDraw();
      e.preventDefault();
      return;
    }
  }

  if (!activeSection || kf.backgroundZoom <= 1.0001 || (kf.cameraFullscreen && kf.opacity > 0))
    return;
  const initialPan = getSectionBackgroundPan(activeSection.id);
  pushUndo();
  backgroundDragMoved = false;
  draggingBackground = true;
  backgroundDragState = {
    sectionId: activeSection.id,
    startMouseX: x,
    startMouseY: y,
    startPanX: initialPan.x,
    startPanY: initialPan.y,
    zoom: kf.backgroundZoom
  };
  e.preventDefault();
});

window.addEventListener('mousemove', (e) => {
  if (screenTransformDrag && editorState) {
    const { x, y } = canvasToEditorCoords(e.clientX, e.clientY);
    const drag = screenTransformDrag;
    const snapEnabled = !e.altKey;
    let next;
    drag.guideX = null;
    drag.guideY = null;
    if (drag.mode === 'move') {
      next = moveScreenTransform(drag.startTransform, x - drag.startMouseX, y - drag.startMouseY);
      if (next && snapEnabled) {
        const snapped = snapMovedScreenTransform(next, drag.sourceW, drag.sourceH);
        next = snapped.transform;
        drag.guideX = snapped.guideX;
        drag.guideY = snapped.guideY;
      }
    } else {
      let cursorX = x + drag.cursorOffsetX;
      let cursorY = y + drag.cursorOffsetY;
      if (snapEnabled) {
        const snapped = snapResizeCursor(cursorX, cursorY);
        cursorX = snapped.x;
        cursorY = snapped.y;
        drag.guideX = snapped.guideX;
        drag.guideY = snapped.guideY;
      }
      next = resizeScreenTransform({
        corner: drag.corner,
        anchorX: drag.anchorX,
        anchorY: drag.anchorY,
        cursorX,
        cursorY,
        sourceW: drag.sourceW,
        sourceH: drag.sourceH
      });
    }
    if (next) {
      const current = editorState.screenTransform;
      if (
        !current ||
        Math.abs(next.x - current.x) > 0.01 ||
        Math.abs(next.y - current.y) > 0.01 ||
        Math.abs(next.scale - current.scale) > 0.0001
      ) {
        editorState.screenTransform = next;
        drag.moved = true;
      }
    }
    requestEditorDraw();
    return;
  }

  if (draggingBackground && editorState && backgroundDragState) {
    const { x, y } = canvasToEditorCoords(e.clientX, e.clientY);
    const deltaX = x - backgroundDragState.startMouseX;
    const deltaY = y - backgroundDragState.startMouseY;
    const { maxOffsetX, maxOffsetY } = getZoomCropBounds(backgroundDragState.zoom);
    const nextPanX = maxOffsetX > 0 ? backgroundDragState.startPanX - deltaX / maxOffsetX : 0;
    const nextPanY = maxOffsetY > 0 ? backgroundDragState.startPanY - deltaY / maxOffsetY : 0;
    backgroundDragMoved =
      setSectionBackgroundPan(backgroundDragState.sectionId, nextPanX, nextPanY) ||
      backgroundDragMoved;
    requestEditorDraw();
    return;
  }

  if (!draggingPip || !editorState) return;
  pipDragMoved = true;
  const { x, y } = canvasToEditorCoords(e.clientX, e.clientY);
  const snapped = snapToNearestCorner(x, y);

  const selectedSection = getSelectedSection();
  const section = selectedSection || findSectionForTime(editorState.currentTime);
  if (section) {
    const anchor = getSectionAnchorKeyframe(section.id, true);
    if (anchor) {
      anchor.pipX = snapped.x;
      anchor.pipY = snapped.y;
      requestEditorDraw();
    }
  }
});

window.addEventListener('mouseup', () => {
  if (screenTransformDrag) {
    const drag = screenTransformDrag;
    screenTransformDrag = null;
    if (drag.moved) {
      scheduleProjectSave();
    } else {
      // Click without movement: restore whatever was set before the grab so
      // a plain click does not silently materialize a transform.
      if (editorState) editorState.screenTransform = drag.prevTransform;
      undoStack.pop();
      updateUndoRedoButtons();
    }
    requestEditorDraw();
  }

  const wasDraggingBackground = draggingBackground;
  draggingBackground = false;
  backgroundDragState = null;
  if (wasDraggingBackground) {
    if (backgroundDragMoved) {
      scheduleProjectSave();
    } else {
      undoStack.pop();
      updateUndoRedoButtons();
    }
    backgroundDragMoved = false;
    requestEditorDraw();
  }

  const wasDragging = draggingPip;
  draggingPip = false;
  if (wasDragging) {
    if (pipDragMoved) {
      scheduleProjectSave();
    } else {
      undoStack.pop();
      updateUndoRedoButtons();
    }
    pipDragMoved = false;
    requestEditorDraw();
  }
});

// Hover feedback for the screen layer: show the outline + handles and swap
// the cursor while the pointer is over the (grabbable) screen placement.
editorCanvas.addEventListener('mousemove', (e) => {
  if (!editorState || editorState.rendering) {
    screenTransformHover = false;
    editorCanvas.style.cursor = '';
    return;
  }
  const wasHovering = screenTransformHover;
  if (screenTransformDrag) {
    screenTransformHover = true;
    if (!wasHovering) requestEditorDraw();
    return;
  }
  if (draggingPip || draggingBackground) return;

  const { x, y } = canvasToEditorCoords(e.clientX, e.clientY);
  const state = getStateAtTime(editorState.currentTime);

  // The PiP owns the pointer inside its box.
  if (
    editorState.hasCamera &&
    state.pipVisible &&
    state.camTransition <= 0 &&
    x >= state.pipX &&
    x <= state.pipX + editorState.pipSize &&
    y >= state.pipY &&
    y <= state.pipY + editorState.pipSize
  ) {
    screenTransformHover = false;
    editorCanvas.style.cursor = 'grab';
    if (wasHovering) requestEditorDraw();
    return;
  }

  if (!screenTransformInteractionAllowed(state)) {
    screenTransformHover = false;
    editorCanvas.style.cursor = '';
    if (wasHovering) requestEditorDraw();
    return;
  }

  const hit = hitTestScreenPlacement(x, y, getCurrentScreenPlacement());
  screenTransformHover = !!hit;
  editorCanvas.style.cursor = cursorForScreenHit(hit);
  if (screenTransformHover !== wasHovering) requestEditorDraw();
});

editorCanvas.addEventListener('mouseleave', () => {
  const wasHovering = screenTransformHover;
  screenTransformHover = false;
  editorCanvas.style.cursor = '';
  if (wasHovering) requestEditorDraw();
});

// Double-click the screen layer to reset it back to the plain Fill/Fit mode.
editorCanvas.addEventListener('dblclick', (e) => {
  if (!editorState || editorState.rendering || !editorState.screenTransform) return;
  const { x, y } = canvasToEditorCoords(e.clientX, e.clientY);
  const state = getStateAtTime(editorState.currentTime);
  if (!screenTransformInteractionAllowed(state)) return;
  if (
    editorState.hasCamera &&
    state.pipVisible &&
    state.camTransition <= 0 &&
    x >= state.pipX &&
    x <= state.pipX + editorState.pipSize &&
    y >= state.pipY &&
    y <= state.pipY + editorState.pipSize
  ) {
    return;
  }
  if (!hitTestScreenPlacement(x, y, getCurrentScreenPlacement())) return;
  pushUndo();
  editorState.screenTransform = null;
  scheduleProjectSave();
});

// ===== Timeline scrubber =====

editorTimeline.addEventListener('mousedown', (e) => {
  if (!editorState || editorState.rendering) return;

  const isSelected = (id) =>
    editorState.selectedSectionIds?.has(id) || id === editorState.selectedSectionId;

  // Trim handles only work on already-selected sections
  const trimEdge = e.target?.dataset?.trimEdge;
  if (trimEdge) {
    const trimSectionId = e.target.dataset.sectionId;
    if (trimSectionId && isSelected(trimSectionId)) {
      startTrimDrag(e, trimSectionId, trimEdge);
      return;
    }
    // Clicked trim handle on unselected section — just select it
    if (trimSectionId) {
      selectEditorSection(trimSectionId);
      return;
    }
  }

  const bandEl = e.target?.closest?.('[data-section-id]');
  const sectionId = bandEl?.dataset?.sectionId || null;

  if (sectionId) {
    // Shift-click: range select, no drag
    if (e.shiftKey) {
      selectEditorSection(sectionId, true);
      return;
    }

    // Click on section: select if needed, then set up potential drag
    if (!isSelected(sectionId)) {
      selectEditorSection(sectionId);
    }

    if (editorState.sections.length > 1) {
      sectionDragState = {
        sectionId,
        startX: e.clientX,
        started: false,
        dropIndicator: null
      };
      const onMove = (e2) => updateSectionDrag(e2);
      const onUp = (e2) => {
        window.removeEventListener('mousemove', onMove);
        window.removeEventListener('mouseup', onUp);
        finishSectionDrag(e2);
      };
      window.addEventListener('mousemove', onMove);
      window.addEventListener('mouseup', onUp);
    }
    return;
  }

  // Background click: seek
  beginTimelineScrub(e);
});

const SCRUB_MEDIA_SEEK_INTERVAL_MS = 50;
let timelineScrubState = null;

function getTimelineTimeFromPointer(e) {
  const rect = editorTimeline.getBoundingClientRect();
  const pct = Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width));
  return pct * editorState.duration;
}

function seekFromTimeline(e) {
  editorSeek(getTimelineTimeFromPointer(e));
}

function updateTimelineScrub(e, final) {
  if (!timelineScrubState || !editorState) return;
  const nowMs = performance.now();
  const action = resolveScrubSeekAction({
    nowMs,
    lastMediaSeekAtMs: timelineScrubState.lastMediaSeekAtMs,
    intervalMs: SCRUB_MEDIA_SEEK_INTERVAL_MS,
    final
  });
  timelineScrubState.lastMediaSeekAtMs = action.nextLastMediaSeekAtMs;
  editorSeek(getTimelineTimeFromPointer(e), {
    commitMediaSeek: action.commitMediaSeek
  });
}

function beginTimelineScrub(e) {
  if (!editorState || e.button !== 0) return;
  const resumePlayback = editorState.playing;
  if (resumePlayback) editorPause();
  timelineScrubState = {
    lastMediaSeekAtMs: null,
    resumePlayback
  };
  updateTimelineScrub(e, true);

  const onMove = (moveEvent) => updateTimelineScrub(moveEvent, false);
  const onUp = (upEvent) => {
    updateTimelineScrub(upEvent, true);
    const shouldResume = timelineScrubState?.resumePlayback === true;
    timelineScrubState = null;
    window.removeEventListener('mousemove', onMove);
    window.removeEventListener('mouseup', onUp);
    if (shouldResume) editorPlay();
  };
  window.addEventListener('mousemove', onMove);
  window.addEventListener('mouseup', onUp);
}

// Playhead ruler above the tracks: dedicated drag-to-scrub surface that cannot
// accidentally hit section clips or trim handles.
if (editorPlayheadRuler) {
  editorPlayheadRuler.addEventListener('mousedown', (e) => {
    if (!editorState || editorState.rendering) return;
    e.preventDefault();
    e.stopPropagation();
    beginTimelineScrub(e);
  });
}

const SECTION_DRAG_THRESHOLD = 5;

function getDragSelectedIds() {
  if (!editorState) return new Set();
  const ids = editorState.selectedSectionIds;
  if (ids && ids.size > 0) return ids;
  if (editorState.selectedSectionId) return new Set([editorState.selectedSectionId]);
  return new Set();
}

function computeDropTarget(clientX) {
  const dragIds = getDragSelectedIds();
  const remaining = editorState.sections.filter((s) => !dragIds.has(s.id));
  const bands = Array.from(editorSectionMarkers.querySelectorAll('[data-section-id]'));

  let slotIndex = 0;
  for (const section of remaining) {
    const band = bands.find((b) => b.dataset.sectionId === section.id);
    if (!band) {
      slotIndex++;
      continue;
    }
    const rect = band.getBoundingClientRect();
    if (clientX < rect.left + rect.width / 2) {
      return { insertIndex: slotIndex, section };
    }
    slotIndex++;
  }
  return { insertIndex: remaining.length, section: null };
}

function showDropIndicator(target) {
  removeDropIndicator();
  if (!editorState || editorState.sections.length === 0) return;
  const indicator = document.createElement('div');
  indicator.className = 'section-drop-indicator';
  indicator.style.cssText =
    'position:absolute;top:0;bottom:0;width:3px;background:rgba(59,130,246,0.9);z-index:40;pointer-events:none;border-radius:1px;box-shadow:0 0 6px rgba(59,130,246,0.5);';

  if (target.section) {
    const pct = (target.section.start / editorState.duration) * 100;
    indicator.style.left = pct + '%';
  } else {
    // After all remaining sections — show at the end
    indicator.style.right = '0';
  }
  indicator.style.transform = 'translateX(-1.5px)';
  editorSectionMarkers.appendChild(indicator);
  if (sectionDragState) sectionDragState.dropIndicator = indicator;
}

function removeDropIndicator() {
  if (sectionDragState?.dropIndicator) {
    sectionDragState.dropIndicator.remove();
    sectionDragState.dropIndicator = null;
  }
  editorSectionMarkers.querySelectorAll('.section-drop-indicator').forEach((el) => el.remove());
}

function updateSectionDrag(e) {
  if (!sectionDragState || !editorState) return;
  const dx = Math.abs(e.clientX - sectionDragState.startX);
  if (!sectionDragState.started && dx < SECTION_DRAG_THRESHOLD) return;
  if (!sectionDragState.started) {
    sectionDragState.started = true;
    document.body.style.cursor = 'grabbing';
  }
  e.preventDefault();
  showDropIndicator(computeDropTarget(e.clientX));
}

function finishSectionDrag(e) {
  if (!sectionDragState || !editorState) {
    sectionDragState = null;
    return;
  }
  const wasDrag = sectionDragState.started;
  removeDropIndicator();
  document.body.style.cursor = '';
  if (!wasDrag) {
    seekFromTimeline(e);
    sectionDragState = null;
    return;
  }
  const { insertIndex } = computeDropTarget(e.clientX);
  const dragIds = getDragSelectedIds();
  sectionDragState = null;

  pushUndo();
  const moved =
    dragIds.size > 1
      ? moveSectionsToIndex(editorState.sections, dragIds, insertIndex)
      : moveSectionToIndex(
          editorState.sections,
          editorState.sections.findIndex((s) => dragIds.has(s.id)),
          insertIndex >= editorState.sections.length ? editorState.sections.length - 1 : insertIndex
        );
  if (!moved) {
    undoStack.pop();
    updateUndoRedoButtons();
    return;
  }
  recalculateTimelinePositions();
  syncSectionAnchorKeyframes();
  renderSectionMarkers();
  refreshWaveform();
  // Seek to the start of the first moved section
  const firstMoved = editorState.sections.find((s) => dragIds.has(s.id));
  editorSeek(firstMoved?.start || 0);
  scheduleProjectSave();
}

function applyTimelineZoom(newZoom, pivotClientX) {
  const wrapper = editorTimelineWrapper;
  const oldZoom = timelineZoom;
  newZoom = Math.max(1, Math.min(50, newZoom));
  if (newZoom === oldZoom) return;

  // Compute pivot position as fraction of content
  const rect = wrapper.getBoundingClientRect();
  const pivotX = pivotClientX !== undefined ? pivotClientX : rect.left + rect.width / 2;
  const pivotFraction = (pivotX - rect.left + wrapper.scrollLeft) / (rect.width * oldZoom);

  timelineZoom = newZoom;
  editorTimeline.style.minWidth = newZoom * 100 + '%';

  // Recompose from cached per-take envelopes. Detail follows visible pixels
  // but stays hard-capped, so 50x zoom cannot trigger a 40k-bucket raw scan.
  const zoomedBuckets = getWaveformBucketCount();
  waveformPeaks = computeWaveformPeaksFromCache(zoomedBuckets);
  systemAudioWaveformPeaks = computeSystemAudioPeaksFromCache(zoomedBuckets);
  renderWaveform();

  // Adjust scroll so the pivot point stays under the cursor
  const newContentWidth = rect.width * newZoom;
  wrapper.scrollLeft = pivotFraction * newContentWidth - (pivotX - rect.left);
}

// Reading clientWidth in the playback loop forces a synchronous layout every
// frame; cache it and let a ResizeObserver invalidate the cache so we only
// pay for layout when the timeline actually resizes.
let cachedTimelineWrapperWidth = 0;

function getTimelineWrapperWidth() {
  if (cachedTimelineWrapperWidth > 0) return cachedTimelineWrapperWidth;
  cachedTimelineWrapperWidth = editorTimelineWrapper.clientWidth;
  return cachedTimelineWrapperWidth;
}

function scrollTimelineToPlayhead() {
  if (!editorState || editorState.duration <= 0 || timelineZoom <= 1) return;
  const wrapper = editorTimelineWrapper;
  const wrapperWidth = getTimelineWrapperWidth();
  if (wrapperWidth <= 0) return;
  const contentWidth = wrapperWidth * timelineZoom;
  const playheadX = (editorState.currentTime / editorState.duration) * contentWidth;
  const margin = wrapperWidth * 0.2;
  const scrollLeft = wrapper.scrollLeft;
  // Only touch scrollLeft when the playhead is actually near (or past) the
  // viewport edge. Skipping the assignment when the playhead is comfortably
  // inside the viewport avoids spurious layout work every frame.
  if (playheadX < scrollLeft + margin) {
    wrapper.scrollLeft = playheadX - margin;
  } else if (playheadX > scrollLeft + wrapperWidth - margin) {
    wrapper.scrollLeft = playheadX - wrapperWidth + margin;
  }
}

// ===== Screen track drag-and-drop for images =====

const IMAGE_EXTENSIONS = ['.png', '.jpg', '.jpeg', '.webp', '.gif', '.bmp'];
const editorScreenTrack = document.getElementById('editorScreenTrack');

function isImageFile(fileName) {
  const ext = '.' + fileName.split('.').pop().toLowerCase();
  return IMAGE_EXTENSIONS.includes(ext);
}

async function importImageToSection(sourcePath, section) {
  if (!section || !activeProjectPath) return;
  try {
    const copiedPath = await window.electronAPI.importFile(sourcePath, activeProjectPath);
    pushUndo();
    section.imagePath = copiedPath;
    await loadSectionImage(copiedPath);
    renderSectionMarkers();
    scheduleProjectSave();
  } catch (err) {
    console.error('Failed to import image:', err);
  }
}

function isVideoDrag(e) {
  return Array.from(e.dataTransfer?.items || []).some((item) =>
    String(item.type || '').startsWith('video/')
  );
}

editorScreenTrack.addEventListener('dragover', (e) => {
  if (!editorState || editorState.rendering) return;
  // Videos import as a new take (window-level handler), not into a section.
  if (isVideoDrag(e)) return;
  e.preventDefault();
  e.dataTransfer.dropEffect = 'copy';
  const bandEl = e.target.closest?.('[data-section-id]');
  // Clear previous highlights and highlight current target
  editorScreenTrack.querySelectorAll('[data-section-id]').forEach((el) => (el.style.outline = ''));
  if (bandEl) bandEl.style.outline = '2px solid rgba(59,130,246,0.6)';
});

editorScreenTrack.addEventListener('dragleave', (e) => {
  // Only clear if leaving the track entirely
  if (!editorScreenTrack.contains(e.relatedTarget)) {
    editorScreenTrack
      .querySelectorAll('[data-section-id]')
      .forEach((el) => (el.style.outline = ''));
  }
});

editorScreenTrack.addEventListener('drop', async (e) => {
  e.preventDefault();
  editorScreenTrack.querySelectorAll('[data-section-id]').forEach((el) => (el.style.outline = ''));

  if (!editorState || editorState.rendering || !activeProjectPath) return;
  const file = e.dataTransfer?.files?.[0];
  if (!file || !isImageFile(file.name)) return;

  // Electron 32+ removed File.path; use the exposed webUtils helper so drag
  // imports keep working on current runtimes.
  const filePath =
    (typeof window.electronAPI.getPathForFile === 'function' &&
      window.electronAPI.getPathForFile(file)) ||
    file.path ||
    '';
  if (!filePath) return;

  const bandEl = e.target.closest?.('[data-section-id]');
  const sectionId = bandEl?.dataset?.sectionId;
  const section = sectionId ? editorState.sections.find((s) => s.id === sectionId) : null;
  if (!section) return;

  await importImageToSection(filePath, section);
});

// ===== Image picker button =====
const editorImageBtn = document.getElementById('editorImageBtn');
editorImageBtn.addEventListener('click', async () => {
  if (!editorState || editorState.rendering || !activeProjectPath) return;
  const section = getSelectedSection();
  if (!section) return;

  const filePath = await window.electronAPI.pickImageFile();
  if (!filePath) return;

  await importImageToSection(filePath, section);
});

// ===== External video import (screen and/or camera recorded elsewhere) =====

const videoImportOverlay = document.getElementById('videoImportOverlay');
const videoImportSlotEls = {
  screen: document.getElementById('videoImportScreenSlot'),
  camera: document.getElementById('videoImportCameraSlot')
};
const videoImportNameEls = {
  screen: document.getElementById('videoImportScreenName'),
  camera: document.getElementById('videoImportCameraName')
};
const videoImportMetaEls = {
  screen: document.getElementById('videoImportScreenMeta'),
  camera: document.getElementById('videoImportCameraMeta')
};
const videoImportClearEls = {
  screen: document.getElementById('videoImportScreenClear'),
  camera: document.getElementById('videoImportCameraClear')
};
const videoImportSwapBtn = document.getElementById('videoImportSwapBtn');
const videoImportAudioSelect = document.getElementById('videoImportAudio');
const videoImportStatusEl = document.getElementById('videoImportStatus');
const videoImportCancelBtn = document.getElementById('videoImportCancelBtn');
const videoImportConfirmBtn = document.getElementById('videoImportConfirmBtn');
const videoDropHint = document.getElementById('videoDropHint');

const VIDEO_IMPORT_AUDIO_LABELS = {
  camera: 'Camera mic',
  screen: 'Screen video audio',
  both: 'Camera mic + screen sound',
  none: 'No audio'
};

// { slots: { screen, camera }, probes: Map<path, probe|{pending}|{error}>,
//   audioChoice, audioChosenByUser, busy, status: { text, tone } }
let videoImportState = null;

function isVideoImportAvailable() {
  return (
    !!activeProjectPath &&
    !recording &&
    !stopRecordingInFlight &&
    (activeWorkspaceView === 'recording' || activeWorkspaceView === 'timeline') &&
    !editorState?.rendering
  );
}

function isVideoImportOpen() {
  return !!videoImportState;
}

function getDroppedFilePaths(dataTransfer) {
  return Array.from(dataTransfer?.files || [])
    .map(
      (file) =>
        (typeof window.electronAPI.getPathForFile === 'function' &&
          window.electronAPI.getPathForFile(file)) ||
        file.path ||
        ''
    )
    .filter(Boolean);
}

function getVideoImportAvailability() {
  const { slots, probes } = videoImportState;
  const screenProbe = slots.screen ? probes.get(slots.screen) : null;
  const cameraProbe = slots.camera ? probes.get(slots.camera) : null;
  return {
    hasCamera: !!slots.camera,
    screenHasAudio: !!screenProbe?.hasAudio,
    cameraHasAudio: !!cameraProbe?.hasAudio
  };
}

function describeImportProbe(probe) {
  if (!probe || probe.pending) return 'Checking…';
  if (probe.error) return probe.error;
  if (!probe.hasVideo) return 'No video stream — cannot import';
  const parts = [];
  if (probe.durationSec > 0) parts.push(formatTime(probe.durationSec));
  if (probe.width && probe.height) parts.push(`${probe.width}×${probe.height}`);
  parts.push(probe.hasAudio ? 'has audio' : 'no audio');
  return parts.join(' · ');
}

function isImportProbeUsable(probe) {
  return !!probe && !probe.pending && !probe.error && probe.hasVideo;
}

function renderVideoImport() {
  if (!videoImportState) return;
  const { slots, probes, busy, status } = videoImportState;

  for (const slot of ['screen', 'camera']) {
    const filePath = slots[slot];
    const probe = filePath ? probes.get(filePath) : null;
    videoImportNameEls[slot].textContent = filePath
      ? filePath.split(/[\\/]/).pop()
      : slot === 'screen'
        ? 'Drop a video or click to choose'
        : 'Drop a camera video or click to choose';
    videoImportNameEls[slot].classList.toggle('text-neutral-500', !filePath);
    videoImportMetaEls[slot].textContent = filePath ? describeImportProbe(probe) : '';
    videoImportMetaEls[slot].className = `text-[11px] ${
      filePath && probe && !probe.pending && !isImportProbeUsable(probe)
        ? 'text-red-400'
        : 'text-neutral-500'
    }`;
    videoImportClearEls[slot].classList.toggle('hidden', !filePath || busy);
    videoImportSlotEls[slot].classList.toggle('border-neutral-500', !!filePath);
    videoImportSlotEls[slot].classList.toggle('pointer-events-none', busy);
  }

  const availability = getVideoImportAvailability();
  const choices = getImportAudioChoices(availability);
  videoImportState.audioChoice = pickImportAudioChoice(
    videoImportState.audioChoice,
    videoImportState.audioChosenByUser,
    availability
  );
  videoImportAudioSelect.replaceChildren(
    ...choices.map((choice) => {
      const option = document.createElement('option');
      option.value = choice;
      option.textContent =
        choice === 'screen' && !slots.camera ? 'From the video' : VIDEO_IMPORT_AUDIO_LABELS[choice];
      option.selected = choice === videoImportState.audioChoice;
      return option;
    })
  );
  videoImportAudioSelect.disabled = busy;

  videoImportSwapBtn.disabled = busy || (!slots.screen && !slots.camera);
  const screenReady = !!slots.screen && isImportProbeUsable(probes.get(slots.screen));
  const cameraReady = !slots.camera || isImportProbeUsable(probes.get(slots.camera));
  videoImportConfirmBtn.disabled = busy || !screenReady || !cameraReady;
  videoImportConfirmBtn.textContent = busy ? 'Importing…' : 'Add to timeline';
  videoImportCancelBtn.disabled = busy;

  let statusText = status?.text || '';
  let statusTone = status?.tone || 'neutral';
  if (!statusText && !slots.screen && slots.camera) {
    statusText = 'A screen video is required. Use Swap if the camera clip is your main video.';
  }
  videoImportStatusEl.textContent = statusText;
  videoImportStatusEl.className = `text-xs ${statusToneTextClass(statusTone)}`;
  videoImportStatusEl.classList.toggle('hidden', !statusText);
}

function probeVideoImportSlots() {
  if (!videoImportState) return;
  const state = videoImportState;
  for (const filePath of [state.slots.screen, state.slots.camera]) {
    if (!filePath || state.probes.has(filePath)) continue;
    state.probes.set(filePath, { pending: true });
    window.electronAPI
      .probeVideo(filePath)
      .then((probe) => state.probes.set(filePath, probe))
      .catch((error) =>
        state.probes.set(filePath, { error: ipcErrorMessage(error) || 'Could not read this file' })
      )
      .finally(() => {
        if (videoImportState === state) renderVideoImport();
      });
  }
}

function openVideoImport(paths = [], target) {
  if (!isVideoImportAvailable()) return;
  if (editorState?.playing) editorPause();
  if (!videoImportState) {
    videoImportState = {
      slots: { screen: null, camera: null },
      probes: new Map(),
      audioChoice: null,
      audioChosenByUser: false,
      busy: false,
      status: null
    };
  }
  if (videoImportState.busy) return;
  videoImportState.slots = assignImportSlots(paths, videoImportState.slots, target);
  const skipped = describeSkippedImportFiles(paths);
  videoImportState.status = skipped ? { text: skipped, tone: 'warning' } : null;
  videoImportOverlay.classList.remove('hidden');
  probeVideoImportSlots();
  renderVideoImport();
}

function closeVideoImport() {
  if (videoImportState?.busy) return;
  videoImportState = null;
  videoImportOverlay.classList.add('hidden');
}

async function pickVideosForImport(target) {
  if (!videoImportState || videoImportState.busy) return;
  const paths = await window.electronAPI.pickVideoFiles();
  if (!videoImportState || !Array.isArray(paths) || paths.length === 0) return;
  openVideoImport(paths, target);
}

async function resolveImportedDuration(result) {
  if (result.durationSec > 0) return result.durationSec;
  // ffmpeg reports "Duration: N/A" for some WebM files; let the browser
  // compute it from the seekable range, like crash recovery does.
  const durations = [await probeMediaDuration(result.screen.path)];
  if (result.camera) durations.push(await probeMediaDuration(result.camera.path));
  const known = durations.filter((d) => d > 0);
  return known.length > 0 ? Math.min(...known) : 0;
}

async function confirmVideoImport() {
  const state = videoImportState;
  if (!state || state.busy || !state.slots.screen) return;
  const projectSession = getActiveProjectSession();
  if (!projectSession.projectPath) return;

  state.busy = true;
  state.status = { text: 'Copying videos into the project…', tone: 'neutral' };
  renderVideoImport();

  const takeId = `take-${Date.now()}`;
  try {
    const result = await window.electronAPI.importVideoTake({
      projectFolder: projectSession.projectPath,
      takeId,
      screenSourcePath: state.slots.screen,
      cameraSourcePath: state.slots.camera
    });
    if (!matchesActiveProjectSession(projectSession)) return;

    const duration = await resolveImportedDuration(result);
    if (!(duration > 0)) throw new Error('Could not determine the length of the video.');
    if (!matchesActiveProjectSession(projectSession)) return;

    const routing = resolveImportAudio(state.audioChoice, {
      hasCamera: !!result.camera,
      screenHasAudio: result.screen.hasAudio,
      cameraHasAudio: !!result.camera?.hasAudio
    });

    const appended = await addImportedTakeToTimeline({
      takeId,
      screenPath: result.screen.path,
      cameraPath: result.camera?.path || null,
      duration,
      audioSource: routing.audioSource,
      hasSystemAudio: routing.hasSystemAudio,
      projectSession
    });
    if (!appended) throw new Error('The project changed before the import finished.');

    state.busy = false;
    closeVideoImport();
    const mismatch = describeImportDurationMismatch(
      result.screen.durationSec,
      result.camera?.durationSec
    );
    setTranscribeCutStatus(
      mismatch ? `Imported. ${mismatch}` : 'Video imported as a new take.',
      mismatch ? 'warning' : 'success'
    );
  } catch (error) {
    console.error('[Import] Video import failed:', error);
    state.busy = false;
    state.status = { text: ipcErrorMessage(error) || 'Import failed.', tone: 'error' };
    if (videoImportState === state) renderVideoImport();
  }
}

/**
 * Same take lifecycle as a finished recording: add the take to the project,
 * append it to the timeline as one full-length section, persist, then queue
 * proxies so editor playback stays smooth for formats like ProRes/HEVC.
 */
async function addImportedTakeToTimeline({
  takeId,
  screenPath,
  cameraPath,
  duration,
  audioSource,
  hasSystemAudio,
  projectSession
}) {
  if (!activeProject || !matchesActiveProjectSession(projectSession)) return false;
  const sections = buildDefaultSectionsForDuration(duration).map((section) => ({
    ...section,
    takeId
  }));

  if (!Array.isArray(activeProject.takes)) activeProject.takes = [];
  activeProject.takes.push({
    id: takeId,
    createdAt: new Date().toISOString(),
    duration,
    screenPath,
    cameraPath,
    audioPath: null,
    audioSource,
    hasSystemAudio,
    proxyPath: null,
    cameraProxyPath: null,
    // External files share no recorder clock; both are assumed to start at
    // the same moment.
    screenStartOffsetMs: 0,
    cameraStartOffsetMs: 0,
    audioStartOffsetMs: 0,
    systemAudioSegments: [],
    sections,
    transcriptSegments: [],
    systemAudioTranscriptSegments: [],
    aiEditRemovals: []
  });

  let appendResult;
  try {
    appendResult = appendTakeToTimeline({
      takeId,
      screenPath,
      cameraPath,
      recordedDuration: duration,
      trimSections: sections,
      projectSession
    });
  } catch (error) {
    activeProject.takes = activeProject.takes.filter((take) => take.id !== takeId);
    throw error;
  }
  if (!appendResult || !matchesActiveProjectSession(projectSession)) {
    if (activeProject) {
      activeProject.takes = activeProject.takes.filter((take) => take.id !== takeId);
    }
    return false;
  }

  const take = activeProject.takes.find((t) => t.id === takeId);
  if (take) {
    take.duration = appendResult.takeDuration;
    take.sections = appendResult.takeSections;
  }
  await persistProjectNow();

  proxyStatus.set(takeId, { status: 'pending', percent: 0 });
  renderSectionMarkers();
  window.electronAPI
    .generateProxy({
      takeId,
      screenPath,
      projectFolder: projectSession.projectPath,
      durationSec: duration,
      kind: 'screen'
    })
    .catch((err) => console.warn('[Import] Failed to start proxy generation:', err));
  if (cameraPath) {
    window.electronAPI
      .generateProxy({
        takeId,
        inputPath: cameraPath,
        projectFolder: projectSession.projectPath,
        durationSec: duration,
        kind: 'camera'
      })
      .catch((err) => console.warn('[Import] Failed to start camera proxy generation:', err));
  }
  return true;
}

importVideoBtn.addEventListener('click', () => {
  openVideoImport();
});

for (const slot of ['screen', 'camera']) {
  const slotEl = videoImportSlotEls[slot];
  slotEl.addEventListener('click', () => {
    void pickVideosForImport(slot);
  });
  slotEl.addEventListener('keydown', (e) => {
    if (e.code === 'Enter' || e.code === 'Space') {
      e.preventDefault();
      void pickVideosForImport(slot);
    }
  });
  slotEl.addEventListener('dragover', (e) => {
    if (!videoImportState || videoImportState.busy) return;
    e.preventDefault();
    e.stopPropagation();
    e.dataTransfer.dropEffect = 'copy';
    slotEl.classList.add('border-blue-500');
  });
  slotEl.addEventListener('dragleave', (e) => {
    if (!slotEl.contains(e.relatedTarget)) slotEl.classList.remove('border-blue-500');
  });
  slotEl.addEventListener('drop', (e) => {
    e.preventDefault();
    e.stopPropagation();
    slotEl.classList.remove('border-blue-500');
    videoDropHint.classList.add('hidden');
    if (!videoImportState || videoImportState.busy) return;
    openVideoImport(getDroppedFilePaths(e.dataTransfer), slot);
  });
  videoImportClearEls[slot].addEventListener('click', (e) => {
    e.stopPropagation();
    if (!videoImportState || videoImportState.busy) return;
    videoImportState.slots = { ...videoImportState.slots, [slot]: null };
    videoImportState.status = null;
    renderVideoImport();
  });
}

videoImportSwapBtn.addEventListener('click', () => {
  if (!videoImportState || videoImportState.busy) return;
  const { screen, camera } = videoImportState.slots;
  videoImportState.slots = { screen: camera, camera: screen };
  videoImportState.status = null;
  renderVideoImport();
});

videoImportAudioSelect.addEventListener('change', () => {
  if (!videoImportState) return;
  videoImportState.audioChoice = videoImportAudioSelect.value;
  videoImportState.audioChosenByUser = true;
});

videoImportCancelBtn.addEventListener('click', () => closeVideoImport());
videoImportConfirmBtn.addEventListener('click', () => {
  void confirmVideoImport();
});
videoImportOverlay.addEventListener('click', (e) => {
  if (e.target === videoImportOverlay) closeVideoImport();
});

// Window-wide drop target. The screen track handles image drops itself and
// ignores videos, so they bubble up here.
let videoDragDepth = 0;
function isFileDrag(e) {
  return Array.from(e.dataTransfer?.types || []).includes('Files');
}
document.addEventListener('dragenter', (e) => {
  if (!isFileDrag(e) || !isVideoImportAvailable()) return;
  videoDragDepth += 1;
  if (!isVideoImportOpen() && isVideoDrag(e)) videoDropHint.classList.remove('hidden');
});
document.addEventListener('dragleave', (e) => {
  if (!isFileDrag(e)) return;
  videoDragDepth = Math.max(0, videoDragDepth - 1);
  if (videoDragDepth === 0) videoDropHint.classList.add('hidden');
});
document.addEventListener('dragover', (e) => {
  if (!isFileDrag(e) || e.defaultPrevented || !isVideoImportAvailable()) return;
  e.preventDefault();
  e.dataTransfer.dropEffect = 'copy';
});
document.addEventListener('drop', (e) => {
  videoDragDepth = 0;
  videoDropHint.classList.add('hidden');
  if (!isFileDrag(e)) return;
  e.preventDefault();
  if (!isVideoImportAvailable()) return;
  const paths = getDroppedFilePaths(e.dataTransfer);
  if (!paths.some(isVideoFileName)) return;
  openVideoImport(paths);
});

// ===== Editor button handlers =====

new ResizeObserver(() => {
  // Invalidate the cached width so the next scrollTimelineToPlayhead picks
  // up the new layout, then re-render the waveform.
  cachedTimelineWrapperWidth = 0;
  refreshWaveform();
  requestEditorDraw();
}).observe(editorTimelineWrapper);

editorTimelineWrapper.addEventListener(
  'wheel',
  (e) => {
    if (!editorState) return;
    // Pinch-to-zoom (trackpad) sends ctrlKey with deltaY
    // Also support Ctrl+scroll wheel
    if (e.ctrlKey || e.metaKey) {
      e.preventDefault();
      const factor = 1 - e.deltaY * 0.01;
      applyTimelineZoom(timelineZoom * factor, e.clientX);
    }
  },
  { passive: false }
);

// Back button removed; user navigates via header tabs
editorUndoBtn.addEventListener('click', editorUndo);
editorRedoBtn.addEventListener('click', editorRedo);
editorPlayBtn.addEventListener('click', editorTogglePlay);
editorSplitBtn.addEventListener('click', splitSectionAtPlayhead);
editorToggleCamBtn.addEventListener('click', toggleCameraVisibility);
editorCamFullBtn.addEventListener('click', toggleCameraFullscreen);
editorApplyFutureBtn.addEventListener('click', applyStyleToFutureSections);
editorBgZoomInput.addEventListener('input', () => {
  if (!editorState || editorState.rendering) return;
  const changed = setSelectedSectionBackgroundZoom(editorBgZoomInput.value, {
    pushHistory: !sectionZoomDragActive
  });
  if (changed) {
    sectionZoomDragActive = true;
    requestEditorDraw();
  }
});
editorBgZoomInput.addEventListener('change', commitSectionZoomChange);
editorBgZoomInput.addEventListener('pointerup', commitSectionZoomChange);
editorBgZoomInput.addEventListener('blur', commitSectionZoomChange);
updateSectionZoomControls();

// ===== Render pipeline =====

editorRenderBtn.addEventListener('click', async () => {
  if (!editorState || editorState.rendering) return;
  await renderVideo();
});

function setRenderBtnState(text, style = 'idle') {
  clearTimeout(editorRenderTimeout);
  editorRenderBtn.textContent = text;
  setExportButtonAppearance(editorRenderBtn, style, {
    idleClass: 'btn-primary',
    minWidthClass: 'min-w-[80px]'
  });
}

/**
 * Swap an export button's lifecycle styling while preserving its `hidden`
 * state: the reset-to-idle timers can fire after the user has switched views,
 * and a plain className assignment would make the button reappear in a view
 * where it does not belong.
 */
function setExportButtonAppearance(button, style, options) {
  const wasHidden = button.classList.contains('hidden');
  button.className = exportButtonClass(style, options);
  button.classList.toggle('hidden', wasHidden);
}

async function renderVideo() {
  commitSectionZoomChange();
  editorState.rendering = true;
  editorState.renderProgress = 0;
  setRenderBtnState('Rendering...', 'busy');
  processingTitle.textContent = 'Rendering export...';
  processingStatus.textContent = 'Preparing render...';
  setProcessingProgress(0);
  editorPause();

  // Disable controls
  editorUndoBtn.disabled = true;
  editorRedoBtn.disabled = true;
  editorPlayBtn.disabled = true;
  editorSplitBtn.disabled = true;
  editorToggleCamBtn.disabled = true;
  editorCamFullBtn.disabled = true;
  editorRenderBtn.disabled = true;
  updateSectionZoomControls();

  try {
    const renderKeyframes = getRenderKeyframes();
    const renderSections = getRenderSections();

    // Collect takes referenced by sections
    const referencedTakeIds = new Set(editorState.sections.map((s) => s.takeId).filter(Boolean));
    const takes = [];
    for (const takeId of referencedTakeIds) {
      const take = activeProject?.takes?.find((t) => t.id === takeId);
      if (take) {
        takes.push({
          id: take.id,
          screenPath: take.screenPath,
          cameraPath: take.cameraPath,
          audioPath: take.audioPath ?? null,
          audioSource: take.audioSource ?? 'screen',
          hasSystemAudio: take.hasSystemAudio === true,
          // Forward measured per-recorder start offsets so the export shifts
          // each source's trim window to the same real-world moment even if
          // MediaRecorder start skew was non-zero for this take.
          screenStartOffsetMs: Number(take.screenStartOffsetMs) || 0,
          cameraStartOffsetMs: Number(take.cameraStartOffsetMs) || 0,
          audioStartOffsetMs: Number(take.audioStartOffsetMs) || 0
        });
      }
    }

    const mp4Path = await window.electronAPI.renderComposite({
      takes,
      sections: renderSections,
      keyframes: renderKeyframes,
      pipSize: editorState.pipSize,
      screenFitMode: editorState.screenFitMode,
      screenTransform: editorState.screenTransform ?? null,
      exportAudioPreset: normalizeExportAudioPreset(exportAudioPresetSelect.value),
      exportVideoPreset: normalizeExportVideoPreset(exportVideoPresetSelect.value),
      sourceWidth: editorState.sourceWidth || CANVAS_W,
      sourceHeight: editorState.sourceHeight || CANVAS_H,
      outputFolder: saveFolder
    });

    editorState.rendering = false;
    editorState.renderProgress = 1;
    setProcessingProgress(1);
    setRenderBtnState('Done!', 'done');
    console.log('Rendered:', mp4Path);
    await persistProjectNow();
  } catch (err) {
    editorState.rendering = false;
    editorState.renderProgress = 0;
    setProcessingProgress(null);
    console.error('Render error:', err);
    setRenderBtnState('Failed', 'error');
  }

  // Re-enable controls
  updateUndoRedoButtons();
  editorPlayBtn.disabled = false;
  editorSplitBtn.disabled = false;
  editorToggleCamBtn.disabled = false;
  editorCamFullBtn.disabled = false;
  editorRenderBtn.disabled = false;
  updateSectionZoomControls();

  editorRenderTimeout = setTimeout(() => setRenderBtnState('Render', 'idle'), 3000);
  editorSeek(0);
}

let editorPremiereTimeout = null;

function setPremiereBtnState(text, style = 'idle') {
  clearTimeout(editorPremiereTimeout);
  editorExportPremiereBtn.textContent = text;
  setExportButtonAppearance(editorExportPremiereBtn, style, {
    idleClass: 'btn-secondary',
    minWidthClass: 'min-w-[140px]'
  });
}

function getPremiereExportSections() {
  if (!editorState) return [];
  return editorState.sections.map((section) => ({
    takeId: section.takeId,
    timelineStart: section.start,
    timelineEnd: section.end,
    sourceStart: section.sourceStart,
    sourceEnd: section.sourceEnd
  }));
}

async function exportPremiere() {
  commitSectionZoomChange();
  if (!editorState || editorState.rendering || editorState.exportingPremiere) return;

  const defaultExportFolder = activeProjectPath
    ? `${activeProjectPath}-premiere`
    : saveFolder || null;
  const targetFolder = await window.electronAPI.pickFolder({
    title: 'Choose Premiere Export Folder',
    buttonLabel: 'Export Here',
    defaultPath: defaultExportFolder
  });
  if (!targetFolder) return;

  editorState.exportingPremiere = true;
  setPremiereBtnState('Exporting...', 'busy');
  processingTitle.textContent = 'Exporting to Premiere...';
  processingStatus.textContent = 'Preparing export...';
  setProcessingProgress(0);
  editorPause();

  editorRenderBtn.disabled = true;
  editorExportPremiereBtn.disabled = true;

  try {
    const premiereSections = getPremiereExportSections();
    const referencedTakeIds = new Set(premiereSections.map((s) => s.takeId).filter(Boolean));
    const takes = [];
    for (const takeId of referencedTakeIds) {
      const take = activeProject?.takes?.find((t) => t.id === takeId);
      if (take) {
        takes.push({
          id: take.id,
          screenPath: take.screenPath,
          cameraPath: take.cameraPath,
          audioPath: take.audioPath ?? null,
          audioSource: take.audioSource ?? 'screen',
          hasSystemAudio: take.hasSystemAudio === true,
          duration: take.duration || 0
        });
      }
    }

    const projectName = (activeProject?.name || 'Loop Project').trim() || 'Loop Project';

    const result = await window.electronAPI.exportPremiereProject({
      outputFolder: targetFolder,
      projectFolder: activeProjectPath,
      projectName,
      pipSize: editorState.pipSize,
      sourceWidth: editorState.sourceWidth || CANVAS_W,
      sourceHeight: editorState.sourceHeight || CANVAS_H,
      screenTransform: editorState.screenTransform ?? null,
      takes,
      sections: premiereSections,
      keyframes: getRenderKeyframes()
    });

    editorState.exportingPremiere = false;
    setProcessingProgress(1);
    setPremiereBtnState('Done!', 'done');
    console.log('Premiere export:', result);
  } catch (err) {
    editorState.exportingPremiere = false;
    setProcessingProgress(null);
    console.error('Premiere export error:', err);
    setPremiereBtnState('Failed', 'error');
  }

  editorRenderBtn.disabled = false;
  editorExportPremiereBtn.disabled = false;

  editorPremiereTimeout = setTimeout(() => setPremiereBtnState('Export to Premiere', 'idle'), 3000);
}

editorExportPremiereBtn.addEventListener('click', async () => {
  await exportPremiere();
});

// ===== Transcribe & Cut / Remove Bad Takes =====

const transcribeCutBtn = document.getElementById('transcribeCutBtn');
const removeBadTakesBtn = document.getElementById('removeBadTakesBtn');
const aiEditBtn = document.getElementById('aiEditBtn');
const transcribeCutStatusEl = document.getElementById('transcribeCutStatus');
let transcribeCutInFlight = false;

function setTranscribeCutStatus(text, tone = 'neutral') {
  if (!transcribeCutStatusEl) return;
  const hasText = hasStatusText(text);
  transcribeCutStatusEl.className = `text-[11px] ${statusToneTextClass(tone)}`;
  transcribeCutStatusEl.classList.toggle('hidden', !hasText);
  transcribeCutStatusEl.textContent = hasText ? text : '';
}

function resolveTranscribeCutTarget() {
  const takeId = resolveTargetTakeId({
    sections: editorState.sections,
    selectedSectionId: editorState.selectedSectionId,
    takes: activeProject?.takes || []
  });
  return takeId ? findActiveTake(takeId) : null;
}

function findActiveTake(takeId) {
  return findTakeById(activeProject?.takes, takeId);
}

function setTranscribeCutButtonsDisabled(disabled) {
  if (transcribeCutBtn) transcribeCutBtn.disabled = disabled;
  if (removeBadTakesBtn) removeBadTakesBtn.disabled = disabled;
  if (aiEditBtn) aiEditBtn.disabled = disabled;
}

// Shared refresh after any wholesale section change (cut, bad-take removal,
// restore): reindex, remap timeline positions, redraw, and re-establish the
// playback tracker against the new section list.
function refreshTimelineAfterSectionsChange(selectedSectionId) {
  reindexSections(editorState.sections);
  if (selectedSectionId) {
    editorState.selectedSectionId = selectedSectionId;
    editorState.selectedSectionIds = new Set([selectedSectionId]);
  }
  recalculateTimelinePositions();
  syncSectionAnchorKeyframes();
  renderSectionMarkers();
  updateSectionZoomControls();
  refreshWaveform();
  activePlaybackSection = null;
  editorSeek(Math.min(editorState.currentTime, editorState.duration));
}

/**
 * Transcribes every audio layer of a take in parallel and stores the words
 * on it: voice words in `transcriptSegments`, screen-audio words in
 * `systemAudioTranscriptSegments`. Returns null when the project changed
 * while transcribing. Throws when the voice (or the only layer) fails; a
 * failed screen-audio layer only loses its words and sets a note. The
 * returned `take` is the live take object the words were written to.
 */
async function transcribeTakeLayers(take, sources, projectSession) {
  const timeoutMs = getTranscriptionTimeoutMs(Math.max(0, Number(take.duration) || 0));
  // Every audio layer is transcribed in parallel, so speech on any of them
  // (the voice, or screen sound such as a demo video) keeps its region.
  const settled = await Promise.allSettled(
    sources.map((source) =>
      Promise.race([
        window.electronAPI.transcribeRecording({ sourcePath: source.sourcePath }),
        new Promise((_, reject) => {
          setTimeout(
            () =>
              reject(new Error(`transcription timed out after ${Math.round(timeoutMs / 1000)}s`)),
            timeoutMs
          );
        })
      ])
    )
  );
  if (!matchesActiveProjectSession(projectSession) || !editorState) return null;
  // A save while transcribing replaced the take object; write to the live one.
  const liveTake = findActiveTake(take.id);
  if (!liveTake) return null;

  const transcribed = sources.map((source, i) => ({ source, outcome: settled[i] }));
  const voice = transcribed.find(({ source }) => source.role === 'voice');
  const system = transcribed.find(({ source }) => source.role === 'system');
  // The voice drives the cut and bad-take detection, so its failure fails
  // the whole action; a failed system-audio layer only loses its words.
  const required = voice || system;
  if (required.outcome.status === 'rejected') throw required.outcome.reason;
  let systemFailedNote = '';
  if (voice && system?.outcome.status === 'rejected') {
    console.warn(
      'System audio transcription failed; cutting on the voice only:',
      system.outcome.reason
    );
    systemFailedNote = ' (screen audio could not be transcribed)';
  }

  // Store word-level spoken tokens on the take (recording-time coords):
  // Remove Bad Takes and Restore run from the voice words later without
  // re-transcribing, and word granularity lets restart detection split
  // inside an utterance at the exact word boundary. Screen-audio words are
  // kept separately for protection and the transcript panel's labels.
  const wordsFor = (entry) =>
    entry?.outcome.status === 'fulfilled'
      ? toTakeLocalWords(entry.outcome.value?.words || [], entry.source.offsetSec)
      : [];
  const spokenWords = wordsFor(voice);
  const systemWords = wordsFor(system);
  liveTake.transcriptSegments = spokenWords;
  // A failed screen-audio pass keeps the words from an earlier run: the
  // media never changes, so they still describe the same file.
  if (system?.outcome.status === 'fulfilled') liveTake.systemAudioTranscriptSegments = systemWords;
  return { take: liveTake, voice, system, spokenWords, systemWords, systemFailedNote };
}

/**
 * On-demand transcription and silence cutting for a take already on the
 * timeline. The take's media files are never touched: on success its timeline
 * sections are replaced with speech-cut ones (a single undo step), and any
 * failure, timeout, or mid-flight timeline edit leaves the timeline exactly
 * as it was. Repeated-take ("bad take") removal is a separate action; the
 * fine-grained utterances are stored on the take for it.
 */
async function transcribeAndCutTake() {
  if (!editorState || editorState.rendering || transcribeCutInFlight) return;
  const projectSession = getActiveProjectSession();

  let take = resolveTranscribeCutTarget();
  if (!take) {
    setTranscribeCutStatus('No take on the timeline to transcribe', 'warning');
    return;
  }
  const takeId = take.id;
  const sources = resolveTranscriptionSources(take);
  if (sources.length === 0) {
    setTranscribeCutStatus('This take has no audio to transcribe', 'warning');
    return;
  }

  // Snapshot which sections belong to the take right now, so timeline edits
  // made while the transcription is in flight abort the cut instead of being
  // clobbered by it.
  const sectionIdsAtStart = editorState.sections
    .filter((s) => s.takeId === takeId)
    .map((s) => s.id)
    .join('|');

  transcribeCutInFlight = true;
  setTranscribeCutButtonsDisabled(true);
  const originalLabel = transcribeCutBtn.textContent;
  transcribeCutBtn.textContent = 'Transcribing…';
  setTranscribeCutStatus('', 'neutral');
  try {
    const takeDuration = Math.max(0, Number(take.duration) || 0);
    const layers = await transcribeTakeLayers(take, sources, projectSession);
    if (!layers) return;
    take = layers.take;
    const { voice, system, spokenWords, systemWords, systemFailedNote } = layers;
    if (spokenWords.length === 0 && systemWords.length === 0) {
      scheduleProjectSave();
      setTranscribeCutStatus(`No speech detected — nothing to cut${systemFailedNote}`, 'warning');
      return;
    }

    // Group words into speech segments at the normal silence gap for the
    // silence cut. No bad-take detection here — that is a separate button.
    // Screen-audio speech segments carry no text so section transcripts stay
    // the voice's; the panel shows each layer's words separately.
    const speechSegments = [
      ...(voice?.outcome.status === 'fulfilled'
        ? buildSegmentsFromWords(voice.outcome.value?.words || [], {
            offsetSec: voice.source.offsetSec
          })
        : []),
      ...(system?.outcome.status === 'fulfilled'
        ? buildSegmentsFromWords(system.outcome.value?.words || [], {
            offsetSec: system.source.offsetSec
          }).map((segment) => ({ ...segment, text: '' }))
        : [])
    ];
    // Merge system-audio "keep" regions captured while this take recorded so
    // audible screen sound is never trimmed just because the mic was quiet.
    // Prefer the ranges persisted on the take (they survive app restarts);
    // fall back to the in-session activity map for takes recorded before
    // persistence existed.
    const persistedSystemAudio = Array.isArray(take.systemAudioSegments)
      ? take.systemAudioSegments
      : [];
    const systemAudioSegments =
      persistedSystemAudio.length > 0
        ? persistedSystemAudio
        : takeSystemAudioActivity.get(takeId) || [];
    const activeSegments = [...speechSegments, ...systemAudioSegments];
    if (activeSegments.length === 0) {
      setTranscribeCutStatus('No speech detected — nothing to cut', 'warning');
      return;
    }

    let computedSections;
    try {
      const computed = await window.electronAPI.computeSections({ segments: activeSegments });
      computedSections = computed?.sections;
    } catch (err) {
      console.warn('Section computation failed, falling back to local remap:', err);
    }
    if (!matchesActiveProjectSession(projectSession) || !editorState) return;

    const cutSections = buildRecordingSectionsForTimeline({
      recordedDuration: takeDuration,
      activeSegments,
      autoCutSilences: true,
      computedSections
    }).map((section) => ({ ...section, id: generateSectionId(), takeId }));
    if (cutSections.length === 0) {
      setTranscribeCutStatus('No speech detected — nothing to cut', 'warning');
      return;
    }
    // Snapshot take-local coordinates now: the same section objects get
    // remapped to timeline-absolute positions once spliced into the editor.
    const takeLocalSections = cutSections.map((s) => ({ ...s }));

    const sectionIdsNow = editorState.sections
      .filter((s) => s.takeId === takeId)
      .map((s) => s.id)
      .join('|');
    if (sectionIdsNow !== sectionIdsAtStart) {
      setTranscribeCutStatus('Timeline changed while transcribing — no cuts applied', 'warning');
      return;
    }
    take = findActiveTake(takeId);
    if (!take) {
      setTranscribeCutStatus('Take is no longer on the timeline — no cuts applied', 'warning');
      return;
    }

    const { sections, replacedCount } = replaceTakeSections(
      editorState.sections,
      takeId,
      cutSections
    );
    if (replacedCount === 0) {
      setTranscribeCutStatus('Take is no longer on the timeline — no cuts applied', 'warning');
      return;
    }

    pushUndo();
    editorState.sections = sections;
    // Keep the persisted take snapshot in sync with the cut (take-local
    // coordinates), matching what the recording flow stamps at append time.
    take.sections = takeLocalSections;
    // The silence cut replaces any earlier AI Edit, so its labels go too.
    take.aiEditRemovals = [];
    refreshTimelineAfterSectionsChange(cutSections[0].id);
    scheduleProjectSave();
    setTranscribeCutStatus(
      `Cut into ${cutSections.length} section${cutSections.length !== 1 ? 's' : ''}${systemFailedNote}`,
      systemFailedNote ? 'warning' : 'success'
    );
  } catch (err) {
    console.error('Transcribe & Cut failed:', err);
    const reason = err instanceof Error ? err.message : String(err);
    setTranscribeCutStatus(`Transcription failed: ${reason}`, 'error');
  } finally {
    transcribeCutInFlight = false;
    setTranscribeCutButtonsDisabled(false);
    transcribeCutBtn.textContent = originalLabel;
  }
}

/**
 * Removes bad takes from a take already on the timeline, using the word
 * transcript stored by Transcribe & Cut. Detection is the union of the local
 * deterministic detectors and, when an OpenAI key is configured, an LLM pass
 * that judges "essentially the same content re-recorded later" — reworded
 * retries included. The LLM only picks among sentence chunks we hand it;
 * time ranges always come from our own word boundaries. Kept sections are
 * only trimmed or split around the flubbed ranges, so silence cuts and
 * manual edits survive. One undo step; removed takes stay visible in the
 * transcript panel, each with a Restore button.
 */
async function removeBadTakesFromTimeline() {
  if (!editorState || editorState.rendering || transcribeCutInFlight) return;
  const projectSession = getActiveProjectSession();

  let take = resolveTranscribeCutTarget();
  if (!take) {
    setTranscribeCutStatus('No take on the timeline', 'warning');
    return;
  }
  const takeId = take.id;
  const transcriptSegments = Array.isArray(take.transcriptSegments)
    ? take.transcriptSegments
    : [];
  if (transcriptSegments.length === 0) {
    setTranscribeCutStatus('Run Transcribe & Cut first — bad-take detection needs the transcript', 'warning');
    return;
  }

  // Snapshot which sections belong to the take right now, so timeline edits
  // made while the LLM call is in flight abort the removal instead of being
  // clobbered by it.
  const sectionIdsAtStart = editorState.sections
    .filter((s) => s.takeId === takeId)
    .map((s) => s.id)
    .join('|');

  transcribeCutInFlight = true;
  setTranscribeCutButtonsDisabled(true);
  const originalLabel = removeBadTakesBtn.textContent;
  removeBadTakesBtn.textContent = 'Detecting…';
  setTranscribeCutStatus('', 'neutral');
  try {
    const deterministic = detectBadTakes(transcriptSegments);

    let llmRanges = [];
    let detectionNote = '';
    const chunks = buildRetakeChunks(transcriptSegments);
    if (!isWordLevelTranscript(transcriptSegments)) {
      // Coarse legacy transcripts cannot split a chunk that mixes a flub
      // with its good retry — an LLM flag would remove both. Skip the LLM
      // pass rather than risk cutting good content.
      detectionNote =
        ' (transcript is from an older version — run Transcribe & Cut again for smarter detection)';
    } else if (chunks.length >= 2) {
      try {
        const response = await window.electronAPI.detectRetakesLlm({
          chunks: chunks.map(({ index, text, gapAfterSec }) => ({ index, text, gapAfterSec }))
        });
        if (!matchesActiveProjectSession(projectSession) || !editorState) return;
        if (response?.status === 'ok') {
          console.log(
            `LLM retake detection (${response.model}): flagged ${response.removedIndices.length} of ${chunks.length} chunks`,
            response.removedIndices
          );
          llmRanges = mapLlmRemovalsToRanges({
            chunks,
            removedIndices: response.removedIndices
          });
        } else {
          detectionNote = ' (set OPENAI_API_KEY in .env for smarter detection)';
        }
      } catch (err) {
        console.warn('LLM retake detection failed; using exact matching only:', err);
        if (!matchesActiveProjectSession(projectSession) || !editorState) return;
        detectionNote = ' (smart detection failed — used exact matching)';
      }
    }

    const sectionIdsNow = editorState.sections
      .filter((s) => s.takeId === takeId)
      .map((s) => s.id)
      .join('|');
    if (sectionIdsNow !== sectionIdsAtStart) {
      setTranscribeCutStatus('Timeline changed while detecting — nothing removed', 'warning');
      return;
    }
    take = findActiveTake(takeId);
    if (!take) {
      setTranscribeCutStatus('Take is no longer on the timeline — nothing removed', 'warning');
      return;
    }

    const removed = mergeBadTakeRanges([...deterministic, ...llmRanges]);
    if (removed.length === 0) {
      setTranscribeCutStatus(`No bad takes detected${detectionNote}`, 'success');
      return;
    }

    const takeSections = editorState.sections.filter((s) => s.takeId === takeId);
    // Words plus system-audio activity: cut edges snap to these so pieces
    // don't open with dead air, and pure inter-flub silence is dropped.
    // System-audio activity comes from the ranges persisted on the take
    // (they survive app restarts), then from the in-session recording data,
    // otherwise from the decoded system-audio waveform envelope (cached for
    // display). Only when none exist for a system-audio take do we keep
    // plain padded bounds, so screen sound is never trimmed on word
    // evidence alone.
    const persistedKeeps = Array.isArray(take.systemAudioSegments)
      ? take.systemAudioSegments
      : [];
    let systemAudioKeeps =
      persistedKeeps.length > 0 ? persistedKeeps : takeSystemAudioActivity.get(takeId) || [];
    if (take.hasSystemAudio && systemAudioKeeps.length === 0) {
      const envelope = takeSystemAudioPeakEnvelopeCache.get(takeId);
      if (envelope?.peaks?.length && envelope.duration > 0) {
        systemAudioKeeps = deriveActiveRangesFromEnvelope({
          peaks: envelope.peaks,
          duration: envelope.duration,
          offsetSec: Math.max(0, Number(take.screenStartOffsetMs) || 0) / 1000
        });
      }
    }
    // Speech heard in the screen audio is protected like activity, so a
    // removal never trims a demo video's words.
    if (Array.isArray(take.systemAudioTranscriptSegments)) {
      systemAudioKeeps = [...systemAudioKeeps, ...take.systemAudioTranscriptSegments];
    }
    const protectionComplete =
      !take.hasSystemAudio || systemAudioKeeps.length > 0;
    const result = removeSourceRangesFromSections({
      sections: takeSections,
      ranges: removed,
      utterances: transcriptSegments,
      protectedRanges: [...transcriptSegments, ...systemAudioKeeps],
      snapToProtected: protectionComplete,
      makeId: generateSectionId
    });
    // With a complete protection set, also sweep short sections that
    // contain no speech and no system audio — silent slivers earlier
    // removals left behind. Long silent sections stay (deliberate pauses).
    let finalSections = result.sections;
    let droppedSlivers = 0;
    if (protectionComplete) {
      const sweep = dropSilentSliverSections({
        sections: finalSections,
        protectedRanges: [...transcriptSegments, ...systemAudioKeeps]
      });
      finalSections = sweep.sections;
      droppedSlivers = sweep.droppedCount;
    }

    if (!result.changed && droppedSlivers === 0) {
      setTranscribeCutStatus(`Bad takes are already removed${detectionNote}`, 'success');
      return;
    }
    if (finalSections.length === 0) {
      setTranscribeCutStatus('Removing these takes would empty the timeline — nothing removed', 'warning');
      return;
    }

    const { sections, replacedCount } = replaceTakeSections(
      editorState.sections,
      takeId,
      finalSections
    );
    if (replacedCount === 0) {
      setTranscribeCutStatus('Take is no longer on the timeline — nothing removed', 'warning');
      return;
    }

    pushUndo();
    editorState.sections = sections;
    take.sections = remapTakeLocalPositions(finalSections.map((s) => ({ ...s })));
    refreshTimelineAfterSectionsChange(finalSections[0].id);
    scheduleProjectSave();
    const sliverNote =
      droppedSlivers > 0
        ? ` · dropped ${droppedSlivers} silent sliver${droppedSlivers !== 1 ? 's' : ''}`
        : '';
    setTranscribeCutStatus(
      `Removed ${removed.length} bad take${removed.length !== 1 ? 's' : ''}${sliverNote} — restore from the transcript panel${detectionNote}`,
      'success'
    );
  } catch (err) {
    console.error('Remove Bad Takes failed:', err);
    const reason = err instanceof Error ? err.message : String(err);
    setTranscribeCutStatus(`Bad-take detection failed: ${reason}`, 'error');
  } finally {
    transcribeCutInFlight = false;
    setTranscribeCutButtonsDisabled(false);
    removeBadTakesBtn.textContent = originalLabel;
  }
}

/**
 * Bounds for restoring `removed` into its take, computed against the take's
 * current timeline sections. Null when the range is already covered.
 */
function resolveRestoreBounds(take, removed) {
  return buildRestoredSectionBounds({
    range: removed,
    sections: editorState.sections.filter((s) => s.takeId === take.id),
    takeDuration: Math.max(0, Number(take.duration) || 0)
  });
}

/**
 * Splices a restored-section object into the timeline in source order:
 * before the first section of the take that comes after the restored range,
 * otherwise right after the take's last section. Mutates editorState.
 */
function insertRestoredSection(takeId, bounds, transcript) {
  const section = {
    id: generateSectionId(),
    index: 0,
    label: 'Section',
    start: 0,
    end: 0,
    duration: roundMs(bounds.sourceEnd - bounds.sourceStart),
    sourceStart: bounds.sourceStart,
    sourceEnd: bounds.sourceEnd,
    takeId,
    transcript,
    imagePath: null
  };

  let insertAt = -1;
  let lastTakeIndex = -1;
  for (let i = 0; i < editorState.sections.length; i += 1) {
    const existing = editorState.sections[i];
    if (existing.takeId !== takeId) continue;
    lastTakeIndex = i;
    if (insertAt < 0 && existing.sourceStart >= bounds.sourceEnd - 0.05) insertAt = i;
  }
  if (insertAt < 0) insertAt = lastTakeIndex >= 0 ? lastTakeIndex + 1 : editorState.sections.length;

  editorState.sections.splice(insertAt, 0, section);
  return section;
}

function syncTakeSectionsSnapshot(take) {
  take.sections = remapTakeLocalPositions(
    editorState.sections.filter((s) => s.takeId === take.id).map((s) => ({ ...s }))
  );
}

/**
 * Puts a removed bad take back on the timeline as its own section, inserted
 * in source order between the kept sections. One undo step.
 */
function restoreRemovedTakeSegment(takeId, removed) {
  if (!editorState || editorState.rendering || transcribeCutInFlight) return;
  const take = activeProject?.takes?.find((t) => t.id === takeId);
  if (!take) return;

  const bounds = resolveRestoreBounds(take, removed);
  if (!bounds) {
    setTranscribeCutStatus('This take is already back on the timeline', 'warning');
    renderSectionMarkers();
    return;
  }

  pushUndo();
  const section = insertRestoredSection(takeId, bounds, removed.text);
  syncTakeSectionsSnapshot(take);
  refreshTimelineAfterSectionsChange(section.id);
  scheduleProjectSave();
  setTranscribeCutStatus('Restored the removed take', 'success');
}

/**
 * Puts every removed bad take (across all takes on the timeline) back, as
 * one undo step — the quick way to reset after an over-eager detection.
 */
function restoreAllRemovedTakes() {
  if (!editorState || editorState.rendering || transcribeCutInFlight) return;

  const removedByTake = collectRemovedTakesByTake();
  let restoredCount = 0;
  let lastSectionId = null;
  let pushed = false;

  for (const [takeId, removedList] of removedByTake) {
    const take = activeProject?.takes?.find((t) => t.id === takeId);
    if (!take) continue;
    let restoredForTake = 0;
    for (const removed of removedList) {
      // Recompute per range: each insertion changes the take's coverage.
      const bounds = resolveRestoreBounds(take, removed);
      if (!bounds) continue;
      if (!pushed) {
        pushUndo();
        pushed = true;
      }
      lastSectionId = insertRestoredSection(takeId, bounds, removed.text).id;
      restoredCount += 1;
      restoredForTake += 1;
    }
    if (restoredForTake > 0) syncTakeSectionsSnapshot(take);
  }

  if (restoredCount === 0) {
    setTranscribeCutStatus('Nothing to restore', 'warning');
    return;
  }

  refreshTimelineAfterSectionsChange(lastSectionId);
  scheduleProjectSave();
  setTranscribeCutStatus(
    `Restored ${restoredCount} removed take${restoredCount !== 1 ? 's' : ''}`,
    'success'
  );
}

if (transcribeCutBtn) {
  transcribeCutBtn.addEventListener('click', () => {
    transcribeAndCutTake().catch((err) => {
      console.error('Transcribe & Cut crashed:', err);
    });
  });
}

/**
 * One-click AI Edit for the target take: transcribes it first when needed,
 * then asks the main process for a full edit (content cuts, fillers,
 * retakes, shaped pauses, screen-aware silences) and replaces the take's
 * sections with it as a single undo step. Like Transcribe & Cut it edits
 * from the whole recording, so earlier cuts on this take are replaced, and
 * every removed passage stays restorable from the transcript panel. Any
 * failure, or a timeline edit made meanwhile, leaves the timeline as it was.
 */
async function aiEditTake() {
  if (!editorState || editorState.rendering || transcribeCutInFlight) return;
  const projectSession = getActiveProjectSession();

  let take = resolveTranscribeCutTarget();
  if (!take) {
    setTranscribeCutStatus('No take on the timeline to edit', 'warning');
    return;
  }
  const takeId = take.id;
  const sectionIdsAtStart = editorState.sections
    .filter((s) => s.takeId === takeId)
    .map((s) => s.id)
    .join('|');

  transcribeCutInFlight = true;
  setTranscribeCutButtonsDisabled(true);
  const originalLabel = aiEditBtn ? aiEditBtn.textContent : '';
  const setLabel = (text) => {
    if (aiEditBtn) aiEditBtn.textContent = text;
  };
  setTranscribeCutStatus('', 'neutral');
  let unsubscribeProgress = () => {};
  try {
    if (!Array.isArray(take.transcriptSegments) || take.transcriptSegments.length === 0) {
      const sources = resolveTranscriptionSources(take);
      if (sources.length === 0) {
        setTranscribeCutStatus('This take has no audio to edit', 'warning');
        return;
      }
      setLabel('Transcribing…');
      const layers = await transcribeTakeLayers(take, sources, projectSession);
      if (!layers) return;
      take = layers.take;
      scheduleProjectSave();
      if (layers.spokenWords.length === 0) {
        setTranscribeCutStatus('No speech detected — nothing to edit', 'warning');
        return;
      }
    }

    // The local retake detectors run here and travel as hints, so the LLM
    // review pass can still keep a "retake" that was deliberate.
    const retakeRanges = isWordLevelTranscript(take.transcriptSegments)
      ? detectBadTakes(take.transcriptSegments)
      : [];
    setLabel(describeAiEditProgress('analyzing'));
    unsubscribeProgress = window.electronAPI.onAiEditProgress((stage) =>
      setLabel(describeAiEditProgress(stage))
    );
    const result = await window.electronAPI.planAiEdit(buildAiEditRequest(take, retakeRanges));
    if (!matchesActiveProjectSession(projectSession) || !editorState) return;

    const sectionIdsNow = editorState.sections
      .filter((s) => s.takeId === takeId)
      .map((s) => s.id)
      .join('|');
    if (sectionIdsNow !== sectionIdsAtStart) {
      setTranscribeCutStatus('Timeline changed while editing — no cuts applied', 'warning');
      return;
    }
    take = findActiveTake(takeId);
    if (!take) {
      setTranscribeCutStatus('Take is no longer on the timeline — no cuts applied', 'warning');
      return;
    }

    const cutSections = buildTakeSectionsFromKeepRanges(
      result.keepRanges,
      take.transcriptSegments
    ).map((section) => ({ ...section, id: generateSectionId(), takeId }));
    if (cutSections.length === 0) {
      setTranscribeCutStatus('AI Edit found nothing to keep — no cuts applied', 'warning');
      return;
    }
    // Take-local snapshot before the sections are remapped onto the timeline.
    const takeLocalSections = cutSections.map((s) => ({ ...s }));
    const { sections, replacedCount } = replaceTakeSections(
      editorState.sections,
      takeId,
      cutSections
    );
    if (replacedCount === 0) {
      setTranscribeCutStatus('Take is no longer on the timeline — no cuts applied', 'warning');
      return;
    }

    pushUndo();
    editorState.sections = sections;
    take.sections = takeLocalSections;
    take.aiEditRemovals = result.removals;
    refreshTimelineAfterSectionsChange(cutSections[0].id);
    scheduleProjectSave();
    const { text, tone } = describeAiEditResult(result);
    setTranscribeCutStatus(text, tone);
  } catch (err) {
    console.error('AI Edit failed:', err);
    const reason = ipcErrorMessage(err) || (err instanceof Error ? err.message : String(err));
    setTranscribeCutStatus(`AI Edit failed: ${reason}`, 'error');
  } finally {
    unsubscribeProgress();
    transcribeCutInFlight = false;
    setTranscribeCutButtonsDisabled(false);
    setLabel(originalLabel);
  }
}

if (aiEditBtn) {
  aiEditBtn.addEventListener('click', () => {
    aiEditTake().catch((err) => {
      console.error('AI Edit crashed:', err);
    });
  });
}

if (removeBadTakesBtn) {
  removeBadTakesBtn.addEventListener('click', () => {
    removeBadTakesFromTimeline().catch((err) => {
      console.error('Remove Bad Takes crashed:', err);
    });
  });
}

if (editorRestoreAllBtn) {
  editorRestoreAllBtn.addEventListener('click', () => {
    restoreAllRemovedTakes();
  });
}

// ===== Keyboard shortcuts =====

document.addEventListener('keydown', (e) => {
  if (isVideoImportOpen()) {
    if (e.code === 'Escape') closeVideoImport();
    return;
  }
  if (!editorState || editorState.rendering || activeWorkspaceView !== 'timeline') return;
  // Don't capture if focus is in an input
  if (e.target.tagName === 'SELECT' || e.target.tagName === 'INPUT') return;

  if (e.code === 'KeyZ' && (e.metaKey || e.ctrlKey)) {
    e.preventDefault();
    if (e.shiftKey) {
      editorRedo();
    } else {
      editorUndo();
    }
    return;
  }

  if (e.code === 'Space') {
    e.preventDefault();
    editorTogglePlay();
  } else if (e.code === 'ArrowLeft') {
    e.preventDefault();
    editorSeek(editorState.currentTime - 1 / 30);
  } else if (e.code === 'ArrowRight') {
    e.preventDefault();
    editorSeek(editorState.currentTime + 1 / 30);
  } else if (e.code === 'Backspace' || e.code === 'Delete') {
    e.preventDefault();
    deleteSelectedSection();
  } else if (e.code === 'KeyS') {
    e.preventDefault();
    splitSectionAtPlayhead();
  } else if (e.code === 'KeyC') {
    e.preventDefault();
    toggleCameraVisibility();
  } else if (e.code === 'KeyF') {
    e.preventDefault();
    toggleCameraFullscreen();
  } else if (e.code === 'KeyL') {
    e.preventDefault();
    cyclePlaybackSpeed();
  } else if (e.code === 'KeyI') {
    e.preventDefault();
    editorImageBtn.click();
  }
});

// Settings
// Settings panel is always visible in the left sidebar

activeProjectPathEl.addEventListener('click', () => {
  if (activeProjectPath) window.electronAPI.openFolder(activeProjectPath);
});

contentProtectionToggle.addEventListener('change', async () => {
  hideFromRecording = contentProtectionToggle.checked ? 'true' : 'false';
  await syncContentProtection();
  scheduleProjectSave();
});

exportAudioPresetSelect.addEventListener('change', () => {
  exportAudioPresetSelect.value = normalizeExportAudioPreset(exportAudioPresetSelect.value);
  if (activeProject?.settings) {
    activeProject.settings.exportAudioPreset = exportAudioPresetSelect.value;
  }
  scheduleProjectSave();
});

exportVideoPresetSelect.addEventListener('change', () => {
  exportVideoPresetSelect.value = normalizeExportVideoPreset(exportVideoPresetSelect.value);
  if (activeProject?.settings) {
    activeProject.settings.exportVideoPreset = exportVideoPresetSelect.value;
  }
  scheduleProjectSave();
});

// Fill/Fit is an editing-stage decision (recording always captures the raw
// screen); picking a plain mode hands control back to the select, so any free
// screen placement is cleared to make the mode visibly apply.
editorScreenFitSelect.addEventListener('change', () => {
  const mode = editorScreenFitSelect.value === 'fit' ? 'fit' : 'fill';
  if (editorState) {
    editorState.screenFitMode = mode;
    editorState.screenTransform = null;
    requestEditorDraw();
  }
  if (activeProject?.settings) {
    activeProject.settings.screenFitMode = mode;
    activeProject.settings.screenTransform = null;
  }
  scheduleProjectSave();
});

// Source change handlers
screenSelect.addEventListener('change', async () => {
  clearPreviewStreamErrorNotice();
  try {
    await updateScreenStream();
  } catch (e) {
    reportPreviewStreamError('screen', e);
  }
  updatePreview();
});

cameraSelect.addEventListener('change', async () => {
  clearPreviewStreamErrorNotice();
  try {
    await updateCameraStream();
  } catch (e) {
    reportPreviewStreamError('camera', e);
  }
  updatePreview();
});

audioSelect.addEventListener('change', async () => {
  clearPreviewStreamErrorNotice();
  try {
    await updateAudioStream();
  } catch (e) {
    reportPreviewStreamError('microphone', e);
  }
});

recordBtn.addEventListener('click', toggleRecording);

// Workspace navigation
goRecordingBtn.addEventListener('click', () => {
  if (!activeProjectPath) return;
  setWorkspaceView('recording');
});

goTimelineBtn.addEventListener('click', () => {
  if (!activeProjectPath || !editorState) return;
  setWorkspaceView('timeline');
});

switchProjectBtn.addEventListener('click', async () => {
  if (recording) return;
  await flushScheduledProjectSave();
  setWorkspaceView('home');
  await refreshRecentProjects();
});

// Project home actions
async function openProjectByPath(projectPath, preferredView = 'timeline') {
  if (!projectPath) return;
  clearProjectHomeMessage();
  try {
    const opened = await window.electronAPI.projectOpen(projectPath);
    if (!opened?.projectPath || !opened?.project) return;
    await activateProject(opened.projectPath, opened.project, preferredView);
    if (opened?.recoveryTake) {
      await recoverPendingTake(opened.recoveryTake);
    }
    await recoverOrphansForProject(opened.projectPath);
    await refreshRecentProjects();
  } catch (error) {
    console.error('Failed to open project:', error);
    showProjectHomeMessage(error?.message || 'Failed to open project folder.');
  }
}

projectHomeView.addEventListener(
  'click',
  (event) => {
    const target = event.target?.id || event.target?.tagName || 'unknown';
    console.log('project-home-click', target);
  },
  true
);

createProjectBtn.addEventListener('click', async () => {
  const name = (newProjectNameInput.value || '').trim() || 'Untitled Project';
  showProjectHomeMessage('Opening folder picker...', 'info');
  try {
    const projectPath = await window.electronAPI.pickProjectLocation({ name });
    if (!projectPath) return;
    const created = await window.electronAPI.projectCreate({ projectPath, name });
    if (!created?.projectPath || !created?.project) return;
    newProjectNameInput.value = '';
    clearProjectHomeMessage();
    await activateProject(created.projectPath, created.project, 'recording');
    await refreshRecentProjects();
  } catch (error) {
    console.error('Failed to create project:', error);
    showProjectHomeMessage(error?.message || 'Failed to create project.');
  }
});

openProjectBtn.addEventListener('click', async () => {
  showProjectHomeMessage('Opening folder picker...', 'info');
  try {
    const folder = await window.electronAPI.pickFolder({
      title: 'Open Project Folder',
      buttonLabel: 'Open Project'
    });
    if (!folder) return;
    await openProjectByPath(folder, 'timeline');
  } catch (error) {
    console.error('Failed to choose project folder:', error);
    showProjectHomeMessage(error?.message || 'Failed to choose project folder.');
  }
});

resumeLastBtn.addEventListener('click', async () => {
  const projectPath = resumeLastBtn.dataset.projectPath;
  if (!projectPath) return;
  await openProjectByPath(projectPath, 'timeline');
});

recentProjectsList.addEventListener('click', async (event) => {
  const button = event.target.closest('button[data-project-path]');
  if (!button) return;
  await openProjectByPath(button.dataset.projectPath, 'timeline');
});

newProjectNameInput.addEventListener('keydown', async (event) => {
  if (event.key !== 'Enter') return;
  event.preventDefault();
  createProjectBtn.click();
});

// Init
setWorkspaceView('home');
syncContentProtection();
updateWorkspaceHeader();
refreshRecentProjects();

window.addEventListener('beforeunload', () => {
  clearMediaIdleTimer();
  if (!recording && !hasActiveRecorders()) {
    cleanupRendererMediaResources();
  }
  flushScheduledProjectSave().catch((error) => {
    console.warn('Failed to flush project save on exit:', error);
  });
});

// Quit guard: main intercepts the window close while a recording is active
// and asks us to stop + save first. On confirm, stop/finalize the recording,
// then trigger the real close; on cancel, keep recording. If stopping fails,
// still allow the close — every streamed chunk is already in the .part files
// and recoverable on next launch, so the user must never be trapped.
let closeRequestInFlight = false;

async function requestConfirmedClose() {
  if (typeof window.electronAPI.confirmClose !== 'function') return;
  try {
    await window.electronAPI.confirmClose();
  } catch (error) {
    console.error('Failed to confirm window close:', error);
  }
}

async function handleCloseRequested() {
  if (closeRequestInFlight) return;
  closeRequestInFlight = true;
  try {
    const action = getCloseRequestedAction({
      recording,
      hasActiveRecorders: hasActiveRecorders()
    });
    if (action === 'close-immediately') {
      // Main's flag was stale (recording already fully stopped); nothing to
      // save, so let the close proceed without prompting.
      await requestConfirmedClose();
      return;
    }

    if (!window.confirm(CLOSE_PROMPT_MESSAGE)) return;

    try {
      await stopRecording();
    } catch (error) {
      console.error(
        'Failed to stop recording before close; captured bytes remain recoverable in the .part files:',
        error
      );
    }
    await requestConfirmedClose();
  } finally {
    closeRequestInFlight = false;
  }
}

if (typeof window.electronAPI.onCloseRequested === 'function') {
  window.electronAPI.onCloseRequested(() => {
    handleCloseRequested();
  });
}
