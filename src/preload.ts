import { contextBridge, ipcRenderer, webUtils } from 'electron';
import url from 'node:url';

import type {
  AiEditProgressStage,
  ElectronApi,
  RenderProgressUpdate,
  ProxyProgressUpdate
} from './shared/electron-api';

function toFileUrl(filePath: string | null | undefined): string {
  const value = String(filePath || '');
  if (!value) return '';

  if (typeof url.pathToFileURL === 'function') {
    return url.pathToFileURL(value).toString();
  }

  const normalized = value.replace(/\\/g, '/');
  const withLeadingSlash = normalized.startsWith('/') ? normalized : `/${normalized}`;
  return encodeURI(`file://${withLeadingSlash}`);
}

const electronApi: ElectronApi = {
  saveVideo: (buffer, folder, suffix) => ipcRenderer.invoke('save-video', buffer, folder, suffix),
  pickFolder: (opts) => ipcRenderer.invoke('pick-folder', opts),
  pickProjectLocation: (opts) => ipcRenderer.invoke('pick-project-location', opts),
  pathToFileUrl: (filePath) => toFileUrl(filePath),
  openFolder: (folder) => ipcRenderer.invoke('open-folder', folder),
  projectCreate: (opts) => ipcRenderer.invoke('project-create', opts),
  projectOpen: (projectFolder) => ipcRenderer.invoke('project-open', projectFolder),
  projectSave: (payload) => ipcRenderer.invoke('project-save', payload),
  projectSetRecoveryTake: (payload) => ipcRenderer.invoke('project-set-recovery-take', payload),
  projectClearRecoveryTake: (projectFolder) =>
    ipcRenderer.invoke('project-clear-recovery-take', projectFolder),
  projectCompleteRecoveryTake: (projectFolder) =>
    ipcRenderer.invoke('project-complete-recovery-take', projectFolder),
  projectListRecent: (limit) => ipcRenderer.invoke('project-list-recent', limit),
  projectLoadLast: () => ipcRenderer.invoke('project-load-last'),
  projectSetLast: (projectFolder) => ipcRenderer.invoke('project-set-last', projectFolder),
  setContentProtection: (enabled) => ipcRenderer.invoke('set-content-protection', enabled),
  requestMediaAccess: (mediaType) => ipcRenderer.invoke('request-media-access', mediaType),
  getSources: () => ipcRenderer.invoke('get-sources'),
  prepareDisplayMedia: (opts) => ipcRenderer.invoke('prepare-display-media', opts),
  computeSections: (opts) => ipcRenderer.invoke('compute-sections', opts),
  renderComposite: (opts) => ipcRenderer.invoke('render-composite', opts),
  generatePreview: (opts) => ipcRenderer.invoke('generate-preview', opts),
  onRenderProgress: (listener) => {
    if (typeof listener !== 'function') return () => {};
    const handler = (_event: unknown, payload: RenderProgressUpdate) => listener(payload);
    ipcRenderer.on('render-composite-progress', handler);
    return () => ipcRenderer.removeListener('render-composite-progress', handler);
  },
  exportPremiereProject: (opts) => ipcRenderer.invoke('export-premiere-project', opts),
  onExportPremiereProgress: (listener) => {
    if (typeof listener !== 'function') return () => {};
    const handler = (_event: unknown, payload: RenderProgressUpdate) => listener(payload);
    ipcRenderer.on('export-premiere-progress', handler);
    return () => ipcRenderer.removeListener('export-premiere-progress', handler);
  },
  importFile: (sourcePath, projectFolder) =>
    ipcRenderer.invoke('import-file', sourcePath, projectFolder),
  pickImageFile: () => ipcRenderer.invoke('pick-image-file'),
  pickVideoFiles: () => ipcRenderer.invoke('media:pick-video-files'),
  probeVideo: (sourcePath) => ipcRenderer.invoke('media:probe-video', sourcePath),
  importVideoTake: (opts) => ipcRenderer.invoke('media:import-video-take', opts),
  transcribeRecording: (opts) => ipcRenderer.invoke('transcription:transcribe', opts),
  detectRetakesLlm: (opts) => ipcRenderer.invoke('retake:detect-llm', opts),
  planAiEdit: (opts) => ipcRenderer.invoke('ai-edit:plan', opts),
  onAiEditProgress: (listener) => {
    if (typeof listener !== 'function') return () => {};
    const handler = (_event: unknown, payload: { stage: AiEditProgressStage }) =>
      listener(payload?.stage);
    ipcRenderer.on('ai-edit:progress', handler);
    return () => ipcRenderer.removeListener('ai-edit:progress', handler);
  },
  generateProxy: (opts) => ipcRenderer.invoke('proxy:generate', opts),
  onProxyProgress: (listener) => {
    if (typeof listener !== 'function') return () => {};
    const handler = (_event: unknown, payload: ProxyProgressUpdate) => listener(payload);
    ipcRenderer.on('proxy:progress', handler);
    return () => ipcRenderer.removeListener('proxy:progress', handler);
  },
  getPathForFile: (file) => {
    // Electron 32+ removed File.path; webUtils.getPathForFile is the supported
    // bridge. Guard against non-File inputs from the renderer.
    if (!file || typeof webUtils?.getPathForFile !== 'function') return '';
    try {
      return webUtils.getPathForFile(file) || '';
    } catch {
      return '';
    }
  },
  recordingBegin: (opts) => ipcRenderer.invoke('recording:begin', opts),
  recordingAppend: (opts) => ipcRenderer.invoke('recording:append', opts),
  recordingFinalize: (opts) => ipcRenderer.invoke('recording:finalize', opts),
  recordingCancel: (opts) => ipcRenderer.invoke('recording:cancel', opts),
  recordingSetActive: (active) => {
    ipcRenderer.send('recording:set-active', Boolean(active));
  },
  confirmClose: () => ipcRenderer.invoke('app:confirm-close'),
  onCloseRequested: (listener) => {
    if (typeof listener !== 'function') return () => {};
    const handler = () => listener();
    ipcRenderer.on('app:close-requested', handler);
    return () => ipcRenderer.removeListener('app:close-requested', handler);
  },
  recordingListOrphans: (folder) => ipcRenderer.invoke('recording:list-orphans', folder),
  recordingScanOrphans: (folder) => ipcRenderer.invoke('recording:scan-orphans', folder),
  recordingRecoverOrphan: (opts) => ipcRenderer.invoke('recording:recover-orphan', opts),
  recordingDiscardOrphan: (opts) => ipcRenderer.invoke('recording:discard-orphan', opts)
};

contextBridge.exposeInMainWorld('electronAPI', electronApi);
