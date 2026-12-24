/**
 * T-73 — `mcp:list-changed` listeners were accumulating on the
 * contextBridge channel because the subscription API returned void.
 * Now `onMcpListChanged` must return the unsubscribe that the bridge
 * itself returns, so transient consumers (modals, per-message cards)
 * can release the listener and the EventEmitter no longer overflows
 * (MaxListenersExceededWarning at 11 listeners).
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { TestBed } from '@angular/core/testing';
import { ElectronApiService } from './electron-api.service';

describe('ElectronApiService.onMcpListChanged', () => {
  const unsubscribe = vi.fn();
  const onListChanged = vi.fn(() => unsubscribe);
  const noop = (): void => undefined;
  const originalDevia = (window as unknown as { devia?: unknown }).devia;

  beforeEach(() => {
    unsubscribe.mockClear();
    onListChanged.mockClear();
    // ElectronApiService binds many on* handlers in field initialisers; if
    // they are missing the constructor throws on `.bind(...)`. So we stub
    // every subscription with a noop and only override the one under test.
    (window as unknown as { devia?: unknown }).devia = {
      platform: 'linux',
      isWSL: false,
      onClaudeOutput: noop,
      onProcessStart: noop,
      onSessionHandoff: noop,
      onGuardTriggered: noop,
      onSessionReset: noop,
      onSessionsPruned: noop, reportMountedSessions: (async () => undefined) as never,
      onAutoResumeScheduled: noop,
      onAutoResumeCancelled: noop,
      onProcessEnd: noop,
      onComposeStart: noop,
      onComposeOutput: noop,
      onComposeEnd: noop,
      onOutboxFile: noop,
      onCloneStart: noop,
      onCloneOutput: noop,
      onCloneEnd: noop,
      onGitInfoChanged: noop,
      onConfigChanged: noop,
      onNotificationClick: noop,
      onAgentChanged: noop,
      onEffectiveAgentChanged: noop,
      onWorkerChanged: noop,
      onCheckpointSuggested: noop,
      decideCheckpoint: noop,
      onQueueChanged: noop,
      onQueueDispatched: noop,
      onTerminalData: noop,
      onTerminalExit: noop,
      onQuestionAsk: noop,
      onCardAnswered: noop,
      onUiToolRequest: noop,
      onDiffSnapshot: noop,
      onCodeGraphProgress: noop,
      onCodeGraphStatusChanged: noop,
      mcp: { onListChanged },
    };
    TestBed.resetTestingModule();
  });

  afterEach(() => {
    (window as unknown as { devia?: unknown }).devia = originalDevia;
  });

  it('delegates the callback to the bridge and returns the unsubscribe', () => {
    const service = TestBed.inject(ElectronApiService);
    const cb = vi.fn();

    const cleanup = service.onMcpListChanged(cb);

    expect(onListChanged).toHaveBeenCalledTimes(1);
    expect(onListChanged).toHaveBeenCalledWith(cb);
    expect(typeof cleanup).toBe('function');

    cleanup();
    expect(unsubscribe).toHaveBeenCalledTimes(1);
  });
});

describe('ElectronApiService code graph wrappers', () => {
  const originalDevia = (window as unknown as { devia?: unknown }).devia;
  const unsubscribe = vi.fn();
  const bridge = {
    platform: 'linux',
    isWSL: false,
    codeGraphStatus: vi.fn(async () => ({ state: 'none' })),
    codeGraphIndex: vi.fn(async () => ({ state: 'ready' })),
    codeGraphCancel: vi.fn(async () => undefined),
    codeGraphReset: vi.fn(async () => undefined),
    codeGraphSetAgentAccess: vi.fn(async () => undefined),
    codeGraphSetAutoUpdate: vi.fn(async () => undefined),
    codeGraphUpdate: vi.fn(async () => ({ state: 'ready' })),
    codeGraphWatch: vi.fn(async () => undefined),
    codeGraphUnwatch: vi.fn(async () => undefined),
    codeGraphOverview: vi.fn(async () => ({ nodes: [], edges: [], total: 0, hasMore: false })),
    codeGraphExpand: vi.fn(async () => ({ nodes: [], edges: [], total: 0, hasMore: false })),
    codeGraphNodeDetail: vi.fn(async () => undefined),
    codeGraphSearch: vi.fn(async () => []),
    codeGraphUsage: vi.fn(async () => ({ total: 0, byTool: {}, byAgent: {}, lastAt: null })),
    onCodeGraphProgress: vi.fn(() => unsubscribe),
    onCodeGraphStatusChanged: vi.fn(() => unsubscribe),
  };

  beforeEach(() => {
    (window as unknown as { devia?: unknown }).devia = new Proxy(bridge, {
      get: (target, prop) => (prop in target ? target[prop as keyof typeof target] : () => undefined),
    });
    TestBed.resetTestingModule();
  });

  afterEach(() => {
    (window as unknown as { devia?: unknown }).devia = originalDevia;
  });

  it('forwards the project key and flags to the bridge', async () => {
    const service = TestBed.inject(ElectronApiService);

    await service.codeGraphStatus('a/b');
    await service.codeGraphIndex('a/b');
    await service.codeGraphCancel('a/b');
    await service.codeGraphReset('a/b');
    await service.codeGraphSetAgentAccess('a/b', false);
    await service.codeGraphSetAutoUpdate('a/b', true);
    await service.codeGraphUpdate('a/b');
    await service.codeGraphWatch('a/b');
    await service.codeGraphUnwatch('a/b');

    expect(bridge.codeGraphStatus).toHaveBeenCalledWith('a/b');
    expect(bridge.codeGraphIndex).toHaveBeenCalledWith('a/b');
    expect(bridge.codeGraphCancel).toHaveBeenCalledWith('a/b');
    expect(bridge.codeGraphReset).toHaveBeenCalledWith('a/b');
    expect(bridge.codeGraphSetAgentAccess).toHaveBeenCalledWith('a/b', false);
    expect(bridge.codeGraphSetAutoUpdate).toHaveBeenCalledWith('a/b', true);
    expect(bridge.codeGraphUpdate).toHaveBeenCalledWith('a/b');
    expect(bridge.codeGraphWatch).toHaveBeenCalledWith('a/b');
    expect(bridge.codeGraphUnwatch).toHaveBeenCalledWith('a/b');
  });

  it('forwards the graph view reads to the bridge', async () => {
    const service = TestBed.inject(ElectronApiService);

    await expect(service.codeGraphOverview('a/b')).resolves.toEqual({ nodes: [], edges: [], total: 0, hasMore: false });
    await service.codeGraphOverview('a/b', { offset: 500 });
    await service.codeGraphExpand('a/b', 'dir:src', { offset: 500, visibleIds: ['dir:src'] });
    await service.codeGraphNodeDetail('a/b', 'dir:src');
    await expect(service.codeGraphSearch('a/b', 'helper')).resolves.toEqual([]);

    expect(bridge.codeGraphOverview).toHaveBeenNthCalledWith(1, 'a/b', undefined);
    expect(bridge.codeGraphOverview).toHaveBeenNthCalledWith(2, 'a/b', { offset: 500 });
    expect(bridge.codeGraphExpand).toHaveBeenCalledWith('a/b', 'dir:src', { offset: 500, visibleIds: ['dir:src'] });
    expect(bridge.codeGraphNodeDetail).toHaveBeenCalledWith('a/b', 'dir:src');
    expect(bridge.codeGraphSearch).toHaveBeenCalledWith('a/b', 'helper');
  });

  it('returns the unsubscribe of both event subscriptions', () => {
    const service = TestBed.inject(ElectronApiService);
    const cb = vi.fn();

    const offProgress = service.onCodeGraphProgress(cb);
    const offStatus = service.onCodeGraphStatusChanged(cb);

    expect(bridge.onCodeGraphProgress).toHaveBeenCalledWith(cb);
    expect(bridge.onCodeGraphStatusChanged).toHaveBeenCalledWith(cb);
    offProgress();
    offStatus();
    expect(unsubscribe).toHaveBeenCalledTimes(2);
  });
});

describe('ElectronApiService file editor wrappers', () => {
  const originalDevia = (window as unknown as { devia?: unknown }).devia;
  const bridge = {
    platform: 'linux',
    isWSL: false,
    readFile: vi.fn(async () => ({ ok: true, content: 'x', mtimeMs: 1 })),
    writeFile: vi.fn(async () => ({ ok: true, mtimeMs: 2 })),
  };

  beforeEach(() => {
    bridge.readFile.mockClear();
    bridge.writeFile.mockClear();
    (window as unknown as { devia?: unknown }).devia = new Proxy(bridge, {
      get: (target, prop) => (prop in target ? target[prop as keyof typeof target] : () => undefined),
    });
    TestBed.resetTestingModule();
  });

  afterEach(() => {
    (window as unknown as { devia?: unknown }).devia = originalDevia;
  });

  it('readFile forwards (project, relPath) and returns the bridge result', async () => {
    const service = TestBed.inject(ElectronApiService);

    await expect(service.readFile('a/b', 'src/x.ts')).resolves.toEqual({ ok: true, content: 'x', mtimeMs: 1 });
    expect(bridge.readFile).toHaveBeenCalledWith('a/b', 'src/x.ts');
  });

  it('writeFile forwards the four arguments including the expected mtime', async () => {
    const service = TestBed.inject(ElectronApiService);

    await expect(service.writeFile('a/b', 'src/x.ts', 'new', 1)).resolves.toEqual({ ok: true, mtimeMs: 2 });
    expect(bridge.writeFile).toHaveBeenCalledWith('a/b', 'src/x.ts', 'new', 1);
  });
});
