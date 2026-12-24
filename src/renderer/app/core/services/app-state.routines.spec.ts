/**
 * S-86 — a routine run reaches the renderer like any run, under its own key. It is a
 * BACKGROUND session: its chat is built and saved under (base project, its own session id),
 * and it must not touch the project the user is looking at (no "running", no finished toast,
 * nothing in the project's own chat).
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { TestBed } from '@angular/core/testing';
import { TranslateModule } from '@ngx-translate/core';
import { AppStateService } from './app-state.service';
import { ElectronApiService } from './electron-api.service';
import { ToastService } from './toast.service';
import type { DeviaConfigView } from '../../../types/devia';
import type { RunId } from '../../../../shared/domain/agent';
import { routineRunKey } from '../../../../shared/domain/routine';

const noop = (): void => undefined;
const RUN = 'run-r1' as RunId;
const KEY = routineRunKey('routine-1', 'run-1');
const SESSION = '11111111-2222-3333-4444-555555555555';

function makeConfig(): DeviaConfigView {
  return {
    workspaceRoot: '/ws', ignoreFolders: [], agentId: 'claude', agentModels: {}, agentCliEnv: {}, agentToolPolicy: {},
    memory: { enabled: true, blockExternalMemory: true, engramImported: false },
    remoteControl: { allowShell: false, mirrorDesktop: false, allowFileSend: true, telegram: { enabled: false, botToken: '', chatId: '' } },
    configPath: '/cfg', hasWorkspace: true,
  } as unknown as DeviaConfigView;
}

describe('AppStateService — routine runs as background sessions (S-86)', () => {
  let service: AppStateService;
  let onStart: (e: { project: string; runId?: RunId; agentId?: string }) => void;
  let onOutput: (e: { project: string; runId?: RunId; line: string }) => void;
  let onEnd: (e: { project: string; runId?: RunId; code: number | null; error?: string }) => void;
  let onDispatched: (e: { projectName: string; text: string }) => void;
  const saveChat = vi.fn(() => Promise.resolve(true));
  const saveChatAs = vi.fn(() => Promise.resolve(true));
  const toast = { show: vi.fn() };
  const text = (delta: string): string => JSON.stringify({ type: 'text_delta', delta });

  beforeEach(() => {
    toast.show.mockClear();
    saveChat.mockClear();
    saveChatAs.mockClear();
    const api: Record<string, unknown> = new Proxy(
      {
        platform: 'linux',
        isWSL: false,
        getRunModes: () => Promise.resolve([]),
        saveChat,
        saveChatAs,
        listSessions: () => Promise.resolve([]),
        onProcessStart: (cb: typeof onStart) => { onStart = cb; },
        onClaudeOutput: (cb: typeof onOutput) => { onOutput = cb; },
        onProcessEnd: (cb: typeof onEnd) => { onEnd = cb; },
        onQueueDispatched: (cb: typeof onDispatched) => { onDispatched = cb; },
      } as Record<string, unknown>,
      { get: (t, k: string) => (k in t ? t[k] : noop) },
    );
    TestBed.configureTestingModule({
      imports: [TranslateModule.forRoot()],
      providers: [AppStateService, { provide: ElectronApiService, useValue: api }, { provide: ToastService, useValue: toast }],
    });
    service = TestBed.inject(AppStateService);
    service['config'].set(makeConfig());
    service['selectedProject'].set('proj-a');
    service['wireBridgeEvents']();
  });

  it('shows a status marked as a notice in the reply, and hides the progress ones (T-90)', () => {
    onStart({ project: 'proj-a', runId: RUN, agentId: 'claude' });
    onOutput({ project: 'proj-a', runId: RUN, line: JSON.stringify({ type: 'status', label: 'streaming' }) });
    onOutput({ project: 'proj-a', runId: RUN, line: JSON.stringify({ type: 'status', label: 'Ojo', notice: true }) });
    onOutput({ project: 'proj-a', runId: RUN, line: text('Hecho') });
    onEnd({ project: 'proj-a', runId: RUN, code: 0 });
    const reply = (service.chats().get('proj-a') ?? []).find((m) => m.role === 'assistant');
    expect(reply?.text).toContain('⚠️ Ojo');
    expect(reply?.text).toContain('Hecho');
    expect(reply?.text).not.toContain('streaming');
  });

  it('never marks the key or the project as running, and keeps the project chat untouched', () => {
    service.registerBackgroundSession(KEY, 'proj-a', SESSION);
    onDispatched({ projectName: KEY, text: 'haz la revisión' });
    onStart({ project: KEY, runId: RUN, agentId: 'claude' });
    onOutput({ project: KEY, runId: RUN, line: text('Revisando') });
    expect(service.runningPaths().has(KEY)).toBe(false);
    expect(service.runningPaths().has('proj-a')).toBe(false);
    expect(service.chats().get('proj-a') ?? []).toEqual([]);
    expect((service.chats().get(KEY) ?? []).some((m) => m.role === 'user' && m.text === 'haz la revisión')).toBe(true);
  });

  it('a routine ending shows no "process finished" toast, even when another project is selected', () => {
    service.registerBackgroundSession(KEY, 'proj-a', SESSION);
    service['selectedProject'].set('proj-b');
    onStart({ project: KEY, runId: RUN, agentId: 'claude' });
    onOutput({ project: KEY, runId: RUN, line: text('Hecho') });
    onEnd({ project: KEY, runId: RUN, code: 0 });
    expect(toast.show).not.toHaveBeenCalled();
  });

  it('a normal run of another project still shows the finished toast (regression guard)', () => {
    service['selectedProject'].set('proj-b');
    onStart({ project: 'proj-a', runId: RUN, agentId: 'claude' });
    onOutput({ project: 'proj-a', runId: RUN, line: text('Hecho') });
    onEnd({ project: 'proj-a', runId: RUN, code: 0 });
    expect(toast.show).toHaveBeenCalledTimes(1);
  });

  it('finalizeBackgroundSession saves once, right now, under (base, sessionId) and frees the key', async () => {
    service.registerBackgroundSession(KEY, 'proj-a', SESSION, '/wt/dir', 'devia/session-x');
    onStart({ project: KEY, runId: RUN, agentId: 'claude' });
    onOutput({ project: KEY, runId: RUN, line: text('Hecho') });
    onEnd({ project: KEY, runId: RUN, code: 0 });

    await service.finalizeBackgroundSession(KEY);

    expect(saveChat).not.toHaveBeenCalled(); // never the project's own save path
    expect(saveChatAs).toHaveBeenCalledTimes(1);
    const [base, sessionId, messages, , workdir, branch] = saveChatAs.mock.calls[0] as unknown as [string, string, unknown[], unknown, string, string];
    expect([base, sessionId, workdir, branch]).toEqual(['proj-a', SESSION, '/wt/dir', 'devia/session-x']);
    expect(messages.length).toBeGreaterThan(0);
    expect(service.chats().has(KEY)).toBe(false);
    expect(service.sessionStats().has(KEY)).toBe(false);
    expect(service['sessionPersistence'].has(KEY)).toBe(false);
  });

  it('a pending debounced save is replaced by the immediate one (no second write after finalize)', async () => {
    vi.useFakeTimers();
    try {
      service.registerBackgroundSession(KEY, 'proj-a', SESSION);
      onStart({ project: KEY, runId: RUN, agentId: 'claude' });
      onOutput({ project: KEY, runId: RUN, line: text('x') });
      onEnd({ project: KEY, runId: RUN, code: 0 });
      await service.finalizeBackgroundSession(KEY);
      saveChatAs.mockClear();
      await vi.advanceTimersByTimeAsync(2000);
      expect(saveChatAs).not.toHaveBeenCalled();
    } finally {
      vi.useRealTimers();
    }
  });

  it('finalizing a key that was never registered does not save and does not throw', async () => {
    await expect(service.finalizeBackgroundSession(routineRunKey('x', 'y'))).resolves.toBeUndefined();
    expect(saveChatAs).not.toHaveBeenCalled();
    expect(saveChat).not.toHaveBeenCalled();
  });
});
