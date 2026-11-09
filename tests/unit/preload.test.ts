import { beforeEach, describe, expect, test, vi } from 'vitest';

import type { ElectronApi } from '../../src/shared/electron-api';

const { mockContextBridge, mockIpcRenderer, mockWebUtils } = vi.hoisted(() => ({
  mockContextBridge: { exposeInMainWorld: vi.fn() },
  mockIpcRenderer: {
    invoke: vi.fn(),
    send: vi.fn(),
    on: vi.fn(),
    removeListener: vi.fn()
  },
  mockWebUtils: {
    getPathForFile: vi.fn((file: unknown) => (file as { _mockPath?: string })?._mockPath || '')
  }
}));

vi.mock('electron', () => ({
  contextBridge: mockContextBridge,
  ipcRenderer: mockIpcRenderer,
  webUtils: mockWebUtils
}));

describe('preload', () => {
  let electronAPI: ElectronApi;

  beforeEach(async () => {
    vi.resetModules();
    vi.clearAllMocks();
    mockContextBridge.exposeInMainWorld.mockImplementation((_name, api) => {
      electronAPI = api as ElectronApi;
    });
    await import('../../src/preload');
  });

  test('exposes render progress listener with unsubscribe support', () => {
    const listener = vi.fn();
    const unsubscribe = electronAPI.onRenderProgress(listener);

    expect(mockIpcRenderer.on).toHaveBeenCalledWith(
      'render-composite-progress',
      expect.any(Function)
    );

    const handler = mockIpcRenderer.on.mock.calls[0][1] as (
      _event: unknown,
      payload: { percent: number; status: string }
    ) => void;
    handler({}, { percent: 0.4, status: 'Rendering 40%' });

    expect(listener).toHaveBeenCalledWith({ percent: 0.4, status: 'Rendering 40%' });

    unsubscribe();

    expect(mockIpcRenderer.removeListener).toHaveBeenCalledWith(
      'render-composite-progress',
      handler
    );
  });

  test('exportPremiereProject invokes matching IPC channel and progress listener attaches', () => {
    electronAPI.exportPremiereProject({ outputFolder: '/tmp/x', takes: [], sections: [] });
    expect(mockIpcRenderer.invoke).toHaveBeenCalledWith('export-premiere-project', {
      outputFolder: '/tmp/x',
      takes: [],
      sections: []
    });

    const listener = vi.fn();
    const unsubscribe = electronAPI.onExportPremiereProgress(listener);
    expect(mockIpcRenderer.on).toHaveBeenCalledWith(
      'export-premiere-progress',
      expect.any(Function)
    );

    const handler = mockIpcRenderer.on.mock.calls
      .reverse()
      .find((call) => call[0] === 'export-premiere-progress')?.[1] as (
      _event: unknown,
      payload: unknown
    ) => void;
    handler({}, { phase: 'transcoding', percent: 0.25 });
    expect(listener).toHaveBeenCalledWith({ phase: 'transcoding', percent: 0.25 });

    unsubscribe();
    expect(mockIpcRenderer.removeListener).toHaveBeenCalledWith(
      'export-premiere-progress',
      handler
    );
  });

  test('getPathForFile delegates to webUtils for drag-dropped files', () => {
    const file = { _mockPath: '/Users/test/foo.png' } as unknown as File;
    expect(electronAPI.getPathForFile(file)).toBe('/Users/test/foo.png');
    expect(mockWebUtils.getPathForFile).toHaveBeenCalledWith(file);
  });

  test('getPathForFile returns empty string for missing/invalid files', () => {
    expect(electronAPI.getPathForFile(null as unknown as File)).toBe('');
    expect(electronAPI.getPathForFile({} as unknown as File)).toBe('');
  });

  test('video import methods invoke the matching IPC channels', () => {
    electronAPI.pickVideoFiles();
    expect(mockIpcRenderer.invoke).toHaveBeenCalledWith('media:pick-video-files');

    electronAPI.probeVideo('/a.mp4');
    expect(mockIpcRenderer.invoke).toHaveBeenCalledWith('media:probe-video', '/a.mp4');

    const opts = {
      projectFolder: '/p',
      takeId: 'take-1',
      screenSourcePath: '/a.mp4',
      cameraSourcePath: '/b.mov'
    };
    electronAPI.importVideoTake(opts);
    expect(mockIpcRenderer.invoke).toHaveBeenCalledWith('media:import-video-take', opts);
  });

  test('requestMediaAccess invokes matching IPC channel', () => {
    electronAPI.requestMediaAccess('camera');
    expect(mockIpcRenderer.invoke).toHaveBeenCalledWith('request-media-access', 'camera');
  });

  test('detectRetakesLlm invokes matching IPC channel', () => {
    const opts = { chunks: [{ index: 0, text: 'flub--', gapAfterSec: 1 }] };
    electronAPI.detectRetakesLlm(opts);
    expect(mockIpcRenderer.invoke).toHaveBeenCalledWith('retake:detect-llm', opts);
  });

  test('planAiEdit invokes the matching IPC channel', () => {
    const opts = {
      duration: 2,
      voice: null,
      screen: null,
      voiceWords: [{ text: 'hi', start: 0, end: 0.3 }],
      systemWords: [],
      protectedRanges: [],
      retakeRanges: []
    };
    electronAPI.planAiEdit(opts);
    expect(mockIpcRenderer.invoke).toHaveBeenCalledWith('ai-edit:plan', opts);
  });

  test('onAiEditProgress forwards stages and unsubscribes', () => {
    const listener = vi.fn();
    const unsubscribe = electronAPI.onAiEditProgress(listener);
    expect(mockIpcRenderer.on).toHaveBeenCalledWith('ai-edit:progress', expect.any(Function));
    const handler = mockIpcRenderer.on.mock.calls.find((call) => call[0] === 'ai-edit:progress')![1];
    handler({}, { stage: 'planning' });
    expect(listener).toHaveBeenCalledWith('planning');
    unsubscribe();
    expect(mockIpcRenderer.removeListener).toHaveBeenCalledWith('ai-edit:progress', handler);
  });

  test('recording lifecycle methods invoke the matching IPC channels', () => {
    electronAPI.recordingBegin({ takeId: 't', suffix: 'screen', folder: '/tmp' });
    expect(mockIpcRenderer.invoke).toHaveBeenCalledWith('recording:begin', {
      takeId: 't',
      suffix: 'screen',
      folder: '/tmp'
    });

    const data = new Uint8Array([1, 2, 3]);
    electronAPI.recordingAppend({ takeId: 't', suffix: 'screen', data });
    expect(mockIpcRenderer.invoke).toHaveBeenCalledWith('recording:append', {
      takeId: 't',
      suffix: 'screen',
      data
    });

    electronAPI.recordingFinalize({ takeId: 't', suffix: 'screen' });
    expect(mockIpcRenderer.invoke).toHaveBeenCalledWith('recording:finalize', {
      takeId: 't',
      suffix: 'screen'
    });

    electronAPI.recordingCancel({ takeId: 't', suffix: 'screen' });
    expect(mockIpcRenderer.invoke).toHaveBeenCalledWith('recording:cancel', {
      takeId: 't',
      suffix: 'screen'
    });

    electronAPI.recordingListOrphans('/proj');
    expect(mockIpcRenderer.invoke).toHaveBeenCalledWith('recording:list-orphans', '/proj');

    electronAPI.recordingScanOrphans('/proj');
    expect(mockIpcRenderer.invoke).toHaveBeenCalledWith('recording:scan-orphans', '/proj');

    electronAPI.recordingRecoverOrphan({ folder: '/proj', takeId: 'take-1' });
    expect(mockIpcRenderer.invoke).toHaveBeenCalledWith('recording:recover-orphan', {
      folder: '/proj',
      takeId: 'take-1'
    });

    electronAPI.recordingDiscardOrphan({ folder: '/proj', takeId: 'take-1' });
    expect(mockIpcRenderer.invoke).toHaveBeenCalledWith('recording:discard-orphan', {
      folder: '/proj',
      takeId: 'take-1'
    });
  });

  test('recordingSetActive sends a coerced boolean over the fire-and-forget channel', () => {
    electronAPI.recordingSetActive(true);
    expect(mockIpcRenderer.send).toHaveBeenCalledWith('recording:set-active', true);

    electronAPI.recordingSetActive(0 as unknown as boolean);
    expect(mockIpcRenderer.send).toHaveBeenLastCalledWith('recording:set-active', false);
  });

  test('confirmClose invokes the matching IPC channel', () => {
    electronAPI.confirmClose();
    expect(mockIpcRenderer.invoke).toHaveBeenCalledWith('app:confirm-close');
  });

  test('onCloseRequested subscribes with unsubscribe support', () => {
    const listener = vi.fn();
    const unsubscribe = electronAPI.onCloseRequested(listener);

    expect(mockIpcRenderer.on).toHaveBeenCalledWith('app:close-requested', expect.any(Function));

    const handler = mockIpcRenderer.on.mock.calls.find(
      (call) => call[0] === 'app:close-requested'
    )?.[1] as (_event: unknown) => void;
    handler({});
    expect(listener).toHaveBeenCalledTimes(1);

    unsubscribe();
    expect(mockIpcRenderer.removeListener).toHaveBeenCalledWith('app:close-requested', handler);
  });

  test('onCloseRequested ignores non-function listeners', () => {
    const unsubscribe = electronAPI.onCloseRequested(undefined as unknown as () => void);
    expect(typeof unsubscribe).toBe('function');
    expect(mockIpcRenderer.on).not.toHaveBeenCalledWith(
      'app:close-requested',
      expect.any(Function)
    );
  });
});
