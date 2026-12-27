/**
 * S-1 T-1 — Footer-derived computed signals on AppStateService.
 *
 * Tests cover: activeModel, contextUsageTokens, contextWindowTokens,
 * contextPct, sessionCostUsd.
 *
 * AppStateService uses Angular DI (inject()) and requires TestBed.
 * We skip init() entirely and drive signals directly to keep tests
 * synchronous and focused on computed logic.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { TestBed } from '@angular/core/testing';
import { TranslateModule, TranslateService } from '@ngx-translate/core';
import { AppStateService, transcriptQuestionId } from './app-state.service';
import { ElectronApiService } from './electron-api.service';
import { ToastService } from './toast.service';
import type { ChatMessage } from '../../../../shared/domain/chat';
import type { QuestionAskEvent } from '../../../../shared/contracts/events';
import type { DeviaConfigView, ProcessEndEvent } from '../../../types/devia';

// ── Minimal stubs ──────────────────────────────────────────────────────────

const noop = (): void => undefined;

const mockApi: Partial<ElectronApiService> = {
  platform: 'linux',
  isWSL: false,
  onClaudeOutput: noop as any,
  onProcessStart: noop as any,
  onProcessEnd: noop as any,
  onSessionHandoff: noop as any,
  onGuardTriggered: noop as any,
  onSessionReset: noop as any,
  onSessionsPruned: noop as any, reportMountedSessions: (async () => undefined) as never,
  onAutoResumeScheduled: noop as any,
  onAutoResumeCancelled: noop as any,
  onComposeStart: noop as any,
  onComposeOutput: noop as any,
  onComposeEnd: noop as any,
  onOutboxFile: noop as any,
  onCloneStart: noop as any,
  onCloneOutput: noop as any,
  onCloneEnd: noop as any,
  onGitInfoChanged: noop as any,
  onConfigChanged: noop as any,
  onNotificationClick: noop as any,
  onAgentChanged: noop as any,
  onEffectiveAgentChanged: noop as any,
  onWorkerChanged: noop as any,
  getEffectiveAgent: (() => Promise.resolve({ agentId: 'claude', source: 'global' })) as any,
  onQueueChanged: noop as any,
  onQueueDispatched: noop as any,
  onTerminalData: noop as any,
  onTerminalExit: noop as any,
  onQuestionAsk: noop as any,
  onCardAnswered: noop as any,
  onDiffSnapshot: noop as any,
  onAgentsDetected: noop as any,
  onSkillRegistryChanged: noop as any,
  onMcpListChanged: noop as any,
  onSubAgentsChanged: noop as any,
  onKanbanChanged: noop as any,
  onAgentWake: noop as any,
  onSddNotification: noop as any,
  onRemoteControlStatus: noop as any,
  onRemoteSelectProject: noop as any,
  onRunModeChanged: noop as any,
  getRunModes: (() => Promise.resolve([])) as any,
  setRunModeRemote: (() => Promise.resolve()) as any,
};

const mockToast: Partial<ToastService> = {
  show: vi.fn(),
  dismissTag: vi.fn(),
};

function makeConfig(overrides: Partial<DeviaConfigView> = {}): DeviaConfigView {
  return {
    workspaceRoot: '/ws',
    ignoreFolders: [],
    agentId: 'claude',
    agentModels: { claude: { model: 'claude-opus-4-7' } },
    agentCliEnv: {},
    agentToolPolicy: {},
    memory: { enabled: true, blockExternalMemory: true, engramImported: false },
    remoteControl: {
      allowShell: false,
      mirrorDesktop: false,
      allowFileSend: true,
      telegram: { enabled: false, botToken: '', chatId: '' },
    },
    configPath: '/cfg',
    hasWorkspace: true,
    ...overrides,
  } as DeviaConfigView;
}

function makeAssistantMsg(overrides: Partial<ChatMessage> = {}): ChatMessage {
  return {
    id: `msg-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
    role: 'assistant',
    text: '',
    ...overrides,
  } as ChatMessage;
}

// ── Setup ──────────────────────────────────────────────────────────────────

describe('AppStateService — footer computed signals (S-1 T-1)', () => {
  let service: AppStateService;

  beforeEach(async () => {
    await TestBed.configureTestingModule({
      imports: [TranslateModule.forRoot()],
      providers: [
        AppStateService,
        { provide: ElectronApiService, useValue: mockApi },
        { provide: ToastService, useValue: mockToast },
      ],
    }).compileComponents();
    service = TestBed.inject(AppStateService);
  });

  // ── activeModel ───────────────────────────────────────────────────────────

  describe('activeModel', () => {
    it('returns null when no project is selected', () => {
      service['config'].set(makeConfig());
      service['selectedProject'].set(null);
      expect(service.activeModel()).toBeNull();
    });

    it('falls back to config when no chats and no stream', () => {
      service['config'].set(makeConfig({
        agentId: 'claude',
        agentModels: { claude: { model: 'claude-opus-4-7' } },
      }));
      service['selectedProject'].set('/tmp/p');
      service['chats'].set(new Map([['/tmp/p', []]]));
      expect(service.activeModel()).toBe('claude-opus-4-7');
    });

    it('prefers the last assistant message model over config fallback', () => {
      service['config'].set(makeConfig({ agentModels: { claude: { model: 'claude-haiku-4-5' } } }));
      service['selectedProject'].set('/tmp/p');
      service['chats'].set(new Map([['/tmp/p', [
        makeAssistantMsg({ model: 'claude-sonnet-4-6' }),
        makeAssistantMsg({ model: 'claude-opus-4-7' }),
      ]]]));
      expect(service.activeModel()).toBe('claude-opus-4-7');
    });

    it('skips assistant messages without a model field', () => {
      service['config'].set(makeConfig({ agentModels: { claude: { model: 'claude-haiku-4-5' } } }));
      service['selectedProject'].set('/tmp/p');
      service['chats'].set(new Map([['/tmp/p', [
        makeAssistantMsg({ model: 'claude-sonnet-4-6' }),
        makeAssistantMsg(),
      ]]]));
      expect(service.activeModel()).toBe('claude-sonnet-4-6');
    });

    it('prioritises active stream model over chat history', () => {
      service['config'].set(makeConfig());
      service['selectedProject'].set('/tmp/p');
      service['chats'].set(new Map([['/tmp/p', [
        makeAssistantMsg({ model: 'claude-haiku-4-5' }),
      ]]]));
      service['assistantStreams'].set(new Map([['/tmp/p', makeAssistantMsg({ model: 'claude-opus-4-7', streaming: true })]]));
      expect(service.activeModel()).toBe('claude-opus-4-7');
    });

    it('falls back to chat history when stream has no model', () => {
      service['config'].set(makeConfig({ agentModels: { claude: { model: 'claude-haiku-4-5' } } }));
      service['selectedProject'].set('/tmp/p');
      service['chats'].set(new Map([['/tmp/p', [
        makeAssistantMsg({ model: 'claude-sonnet-4-6' }),
      ]]]));
      service['assistantStreams'].set(new Map([['/tmp/p', makeAssistantMsg({ streaming: true })]]));
      expect(service.activeModel()).toBe('claude-sonnet-4-6');
    });

    it('returns null when config has no model for the current agentId', () => {
      service['config'].set(makeConfig({ agentModels: {} }));
      service['selectedProject'].set('/tmp/p');
      service['chats'].set(new Map([['/tmp/p', []]]));
      expect(service.activeModel()).toBeNull();
    });
  });

  // ── contextUsageTokens ────────────────────────────────────────────────────

  describe('contextUsageTokens', () => {
    it('returns null when no project selected', () => {
      service['selectedProject'].set(null);
      expect(service.contextUsageTokens()).toBeNull();
    });

    it('returns null when no messages with usage', () => {
      service['selectedProject'].set('/tmp/p');
      service['chats'].set(new Map([['/tmp/p', [makeAssistantMsg()]]]));
      expect(service.contextUsageTokens()).toBeNull();
    });

    it('sums inputTokens + cachedInputTokens from last assistant usage', () => {
      service['selectedProject'].set('/tmp/p');
      service['chats'].set(new Map([['/tmp/p', [
        makeAssistantMsg({ usage: { inputTokens: 1000, cachedInputTokens: 200 } }),
      ]]]));
      expect(service.contextUsageTokens()).toBe(1200);
    });

    it('treats undefined cachedInputTokens as 0 when inputTokens is defined', () => {
      service['selectedProject'].set('/tmp/p');
      service['chats'].set(new Map([['/tmp/p', [
        makeAssistantMsg({ usage: { inputTokens: 500 } }),
      ]]]));
      expect(service.contextUsageTokens()).toBe(500);
    });

    it('returns null from stream when both inputTokens and cachedInputTokens are undefined', () => {
      service['selectedProject'].set('/tmp/p');
      service['chats'].set(new Map([['/tmp/p', []]]));
      service['assistantStreams'].set(new Map([['/tmp/p', makeAssistantMsg({
        streaming: true,
        usage: { outputTokens: 50 },
      })]]));
      expect(service.contextUsageTokens()).toBeNull();
    });

    it('reads from active stream when it has inputTokens', () => {
      service['selectedProject'].set('/tmp/p');
      service['chats'].set(new Map([['/tmp/p', []]]));
      service['assistantStreams'].set(new Map([['/tmp/p', makeAssistantMsg({
        streaming: true,
        usage: { inputTokens: 800, cachedInputTokens: 100 },
      })]]));
      expect(service.contextUsageTokens()).toBe(900);
    });

    it('picks the last assistant message with usage when multiple exist', () => {
      service['selectedProject'].set('/tmp/p');
      service['chats'].set(new Map([['/tmp/p', [
        makeAssistantMsg({ usage: { inputTokens: 300 } }),
        makeAssistantMsg({ usage: { inputTokens: 700, cachedInputTokens: 50 } }),
      ]]]));
      expect(service.contextUsageTokens()).toBe(750);
    });
  });

  // ── contextWindowTokens ───────────────────────────────────────────────────

  describe('contextWindowTokens', () => {
    it('returns null when config is null', () => {
      service['config'].set(null);
      expect(service.contextWindowTokens()).toBeNull();
    });

    it('resolves via getModelContextLength for a known claude model', () => {
      service['config'].set(makeConfig({ agentId: 'claude', agentModels: { claude: { model: 'claude-opus-4-7' } } }));
      service['selectedProject'].set('/tmp/p');
      service['chats'].set(new Map([['/tmp/p', []]]));
      expect(service.contextWindowTokens()).toBe(200_000);
    });

    it('resolves via the cliId-default fallback when model is unknown', () => {
      service['config'].set(makeConfig({ agentId: 'claude', agentModels: { claude: { model: 'claude-unknown-model' } } }));
      service['selectedProject'].set('/tmp/p');
      service['chats'].set(new Map([['/tmp/p', []]]));
      expect(service.contextWindowTokens()).toBe(200_000);
    });

    it('resolves for gemini-2.5-pro', () => {
      service['config'].set(makeConfig({ agentId: 'gemini', agentModels: { gemini: { model: 'gemini-2.5-pro' } } }));
      service['selectedProject'].set('/tmp/p');
      service['chats'].set(new Map([['/tmp/p', []]]));
      expect(service.contextWindowTokens()).toBe(1_048_576);
    });

    it('prefers the CLI-reported contextWindow on the active stream over the static table', () => {
      service['config'].set(makeConfig({ agentId: 'claude', agentModels: { claude: { model: 'claude-opus-4-7' } } }));
      service['selectedProject'].set('/tmp/p');
      service['chats'].set(new Map([['/tmp/p', []]]));
      service['assistantStreams'].set(new Map([['/tmp/p', {
        id: 'stream-1', role: 'assistant', text: '', tools: [], streaming: true,
        usage: { inputTokens: 1, contextWindow: 1_000_000 },
      } as ChatMessage]]));
      expect(service.contextWindowTokens()).toBe(1_000_000);
    });

    it('prefers the CLI-reported contextWindow on the last persisted message when no stream is active', () => {
      service['config'].set(makeConfig({ agentId: 'claude', agentModels: { claude: { model: 'claude-opus-4-7' } } }));
      service['selectedProject'].set('/tmp/p');
      service['chats'].set(new Map([['/tmp/p', [
        { id: 'm1', role: 'assistant', usage: { inputTokens: 100, contextWindow: 1_000_000 } } as ChatMessage,
      ]]]));
      expect(service.contextWindowTokens()).toBe(1_000_000);
    });

    it('falls back to the static table when the stream has no contextWindow', () => {
      service['config'].set(makeConfig({ agentId: 'claude', agentModels: { claude: { model: 'claude-opus-4-7' } } }));
      service['selectedProject'].set('/tmp/p');
      service['chats'].set(new Map([['/tmp/p', []]]));
      service['assistantStreams'].set(new Map([['/tmp/p', {
        id: 'stream-1', role: 'assistant', text: '', tools: [], streaming: true,
        usage: { inputTokens: 1 },
      } as ChatMessage]]));
      expect(service.contextWindowTokens()).toBe(200_000);
    });
  });

  // ── contextPct ────────────────────────────────────────────────────────────

  describe('contextPct', () => {
    it('returns null when contextUsageTokens is null', () => {
      service['config'].set(makeConfig());
      service['selectedProject'].set('/tmp/p');
      service['chats'].set(new Map([['/tmp/p', []]]));
      expect(service.contextPct()).toBeNull();
    });

    it('returns null when contextWindowTokens is null (no config)', () => {
      service['config'].set(null);
      service['selectedProject'].set('/tmp/p');
      service['chats'].set(new Map([['/tmp/p', [
        makeAssistantMsg({ usage: { inputTokens: 100 } }),
      ]]]));
      expect(service.contextPct()).toBeNull();
    });

    it('computes correct ratio for normal usage', () => {
      service['config'].set(makeConfig({ agentId: 'claude', agentModels: { claude: { model: 'claude-opus-4-7' } } }));
      service['selectedProject'].set('/tmp/p');
      service['chats'].set(new Map([['/tmp/p', [
        makeAssistantMsg({ usage: { inputTokens: 100_000 } }),
      ]]]));
      // 100_000 / 200_000 = 0.5
      expect(service.contextPct()).toBe(0.5);
    });

    it('is capped at 1.0 when usage exceeds context window', () => {
      service['config'].set(makeConfig({ agentId: 'claude', agentModels: { claude: { model: 'claude-opus-4-7' } } }));
      service['selectedProject'].set('/tmp/p');
      service['chats'].set(new Map([['/tmp/p', [
        makeAssistantMsg({ usage: { inputTokens: 250_000 } }),
      ]]]));
      expect(service.contextPct()).toBe(1.0);
    });

    it('rounds to 4 decimal places', () => {
      service['config'].set(makeConfig({ agentId: 'claude', agentModels: { claude: { model: 'claude-opus-4-7' } } }));
      service['selectedProject'].set('/tmp/p');
      service['chats'].set(new Map([['/tmp/p', [
        makeAssistantMsg({ usage: { inputTokens: 1 } }),
      ]]]));
      // 1 / 200_000 = 0.000005 → rounds to 0
      const pct = service.contextPct();
      expect(pct).not.toBeNull();
      // Verify rounding: value has at most 4 decimal places
      const decimalPart = pct!.toString().split('.')[1] ?? '';
      expect(decimalPart.length).toBeLessThanOrEqual(4);
    });
  });

  // ── sessionCostUsd ────────────────────────────────────────────────────────

  describe('sessionCostUsd', () => {
    it('returns null when no project selected', () => {
      service['selectedProject'].set(null);
      expect(service.sessionCostUsd()).toBeNull();
    });

    it('returns null when no assistant message has costUsd', () => {
      service['selectedProject'].set('/tmp/p');
      service['chats'].set(new Map([['/tmp/p', [
        makeAssistantMsg({ usage: { inputTokens: 100 } }),
      ]]]));
      expect(service.sessionCostUsd()).toBeNull();
    });

    it('sums costUsd across assistant messages', () => {
      service['selectedProject'].set('/tmp/p');
      service['chats'].set(new Map([['/tmp/p', [
        makeAssistantMsg({ usage: { costUsd: 0.001 } }),
        makeAssistantMsg({ usage: { costUsd: 0.002 } }),
      ]]]));
      expect(service.sessionCostUsd()).toBe(0.003);
    });

    it('includes active stream costUsd in the sum', () => {
      service['selectedProject'].set('/tmp/p');
      service['chats'].set(new Map([['/tmp/p', [
        makeAssistantMsg({ usage: { costUsd: 0.001 } }),
      ]]]));
      service['assistantStreams'].set(new Map([['/tmp/p', makeAssistantMsg({
        streaming: true,
        usage: { costUsd: 0.003 },
      })]]));
      expect(service.sessionCostUsd()).toBe(0.004);
    });

    it('returns null when only the stream is present but has no costUsd', () => {
      service['selectedProject'].set('/tmp/p');
      service['chats'].set(new Map([['/tmp/p', []]]));
      service['assistantStreams'].set(new Map([['/tmp/p', makeAssistantMsg({
        streaming: true,
        usage: { inputTokens: 100 },
      })]]));
      expect(service.sessionCostUsd()).toBeNull();
    });

    it('is non-null with only stream costUsd (no historical messages)', () => {
      service['selectedProject'].set('/tmp/p');
      service['chats'].set(new Map([['/tmp/p', []]]));
      service['assistantStreams'].set(new Map([['/tmp/p', makeAssistantMsg({
        streaming: true,
        usage: { costUsd: 0.005 },
      })]]));
      expect(service.sessionCostUsd()).toBe(0.005);
    });

    it('rounds to 4 decimal places to avoid floating-point noise', () => {
      service['selectedProject'].set('/tmp/p');
      service['chats'].set(new Map([['/tmp/p', [
        makeAssistantMsg({ usage: { costUsd: 0.0001 } }),
        makeAssistantMsg({ usage: { costUsd: 0.0002 } }),
        makeAssistantMsg({ usage: { costUsd: 0.0003 } }),
      ]]]));
      const cost = service.sessionCostUsd();
      expect(cost).not.toBeNull();
      const decimalPart = cost!.toString().split('.')[1] ?? '';
      expect(decimalPart.length).toBeLessThanOrEqual(4);
    });

    it('skips messages with costUsd of 0 but still returns non-null when others have cost', () => {
      service['selectedProject'].set('/tmp/p');
      service['chats'].set(new Map([['/tmp/p', [
        makeAssistantMsg({ usage: { costUsd: 0 } }),
        makeAssistantMsg({ usage: { costUsd: 0.002 } }),
      ]]]));
      expect(service.sessionCostUsd()).toBe(0.002);
    });
  });

  // ── sessionCostTurns (S-1 T-4) ────────────────────────────────────────────

  describe('sessionCostTurns', () => {
    it('returns an empty array when no project selected', () => {
      service['selectedProject'].set(null);
      expect(service.sessionCostTurns()).toEqual([]);
    });

    it('returns one entry per assistant turn that reported a cost, numbered from 1', () => {
      service['selectedProject'].set('/tmp/p');
      service['chats'].set(new Map([['/tmp/p', [
        makeAssistantMsg({ usage: { costUsd: 0.001 } }),
        makeAssistantMsg({ usage: { costUsd: 0.002 } }),
      ]]]));
      expect(service.sessionCostTurns()).toEqual([
        { turn: 1, costUsd: 0.001 },
        { turn: 2, costUsd: 0.002 },
      ]);
    });

    it('skips turns with no cost or zero cost', () => {
      service['selectedProject'].set('/tmp/p');
      service['chats'].set(new Map([['/tmp/p', [
        makeAssistantMsg({ usage: { inputTokens: 100 } }),
        makeAssistantMsg({ usage: { costUsd: 0 } }),
        makeAssistantMsg({ usage: { costUsd: 0.002 } }),
      ]]]));
      expect(service.sessionCostTurns()).toEqual([{ turn: 1, costUsd: 0.002 }]);
    });

    it('appends the in-flight stream as the trailing turn', () => {
      service['selectedProject'].set('/tmp/p');
      service['chats'].set(new Map([['/tmp/p', [
        makeAssistantMsg({ usage: { costUsd: 0.001 } }),
      ]]]));
      service['assistantStreams'].set(new Map([['/tmp/p', makeAssistantMsg({
        streaming: true,
        usage: { costUsd: 0.003 },
      })]]));
      expect(service.sessionCostTurns()).toEqual([
        { turn: 1, costUsd: 0.001 },
        { turn: 2, costUsd: 0.003 },
      ]);
    });

    it('sum of the breakdown matches sessionCostUsd', () => {
      service['selectedProject'].set('/tmp/p');
      service['chats'].set(new Map([['/tmp/p', [
        makeAssistantMsg({ usage: { costUsd: 0.001 } }),
        makeAssistantMsg({ usage: { costUsd: 0.002 } }),
      ]]]));
      const breakdownSum = service.sessionCostTurns().reduce((s, t) => s + t.costUsd, 0);
      expect(Math.round(breakdownSum * 10000) / 10000).toBe(service.sessionCostUsd());
    });
  });
});

// ── Per-session stats maintenance (S-7 T-81) ────────────────────────────────

describe('AppStateService — session stats maintenance (S-7 T-81)', () => {
  let service: AppStateService;

  beforeEach(async () => {
    await TestBed.configureTestingModule({
      imports: [TranslateModule.forRoot()],
      providers: [
        AppStateService,
        { provide: ElectronApiService, useValue: mockApi },
        { provide: ToastService, useValue: mockToast },
      ],
    }).compileComponents();
    service = TestBed.inject(AppStateService);
  });

  it('persists a derived rollup on flushSave', async () => {
    const saveChat = vi.fn().mockResolvedValue(true);
    (mockApi as Record<string, unknown>)['saveChat'] = saveChat;
    service['selectedProject'].set('/tmp/p');
    service['chats'].set(new Map([['/tmp/p', [
      makeAssistantMsg({ model: 'claude-x', usage: { inputTokens: 500, costUsd: 0.1, contextWindow: 200_000 } }),
    ]]]));

    await service.flushSave('/tmp/p');

    expect(saveChat).toHaveBeenCalledOnce();
    const stats = saveChat.mock.calls[0]![2];
    expect(stats.costUsd).toBe(0.1);
    expect(stats.contextTokens).toBe(500);
    expect(stats.contextWindow).toBe(200_000);
    expect(service.sessionStats().get('/tmp/p')?.costUsd).toBe(0.1);
  });

  it('tells the user when the history could not be saved', async () => {
    (mockApi as Record<string, unknown>)['saveChat'] = vi.fn().mockRejectedValue(new Error('ENOSPC'));
    service['chats'].set(new Map([['/tmp/p', [makeAssistantMsg({})]]]));

    await expect(service.flushSave('/tmp/p')).rejects.toThrow('ENOSPC');

    expect(mockToast.show).toHaveBeenCalledWith('app_state.save_failed', { kind: 'error', tag: 'save-failed' });
  });

  it('restores the stored rollup on switchSession', async () => {
    const stored = {
      agentId: 'claude', model: 'm', contextWindow: 200_000, contextTokens: 1_000,
      costUsd: 0.5, turnCount: 1, compactions: [], updatedAt: 1,
    };
    (mockApi as Record<string, unknown>)['switchSession'] = vi.fn().mockResolvedValue({ id: 's', messages: [], stats: stored });

    await service.switchSession('/tmp/p', '11111111-1111-1111-1111-111111111111');

    expect(service.sessionStats().get('/tmp/p')).toEqual(stored);
  });

  it('derives a rollup on switchSession when the session stored none', async () => {
    (mockApi as Record<string, unknown>)['switchSession'] = vi.fn().mockResolvedValue({
      id: 's',
      messages: [
        makeAssistantMsg({ model: 'claude-x', usage: { inputTokens: 100, costUsd: 0.2, contextWindow: 200_000 } }),
      ],
    });

    await service.switchSession('/tmp/p', '11111111-1111-1111-1111-111111111111');

    const stats = service.sessionStats().get('/tmp/p');
    expect(stats?.costUsd).toBe(0.2);
    expect(stats?.contextTokens).toBe(100);
  });

  it('drops the rollup on clearChat (session reset)', () => {
    service['sessionStats'].set(new Map([['/tmp/p', {
      agentId: 'claude', costUsd: 0.5, turnCount: 1, compactions: [], updatedAt: 1,
    }]]));
    service.clearChat('/tmp/p');
    expect(service.sessionStats().get('/tmp/p')).toBeUndefined();
  });

  it('resetSessionLocal wipes the thread, drops a marker and persists (E-DSK-14 /clean)', async () => {
    const saveChat = vi.fn().mockResolvedValue(true);
    (mockApi as Record<string, unknown>)['saveChat'] = saveChat;
    service['chats'].set(new Map([['/tmp/p', [
      makeAssistantMsg({ id: 'old-1' }),
      makeAssistantMsg({ id: 'old-2' }),
    ]]]));

    await service.resetSessionLocal('/tmp/p', '/tmp/p');

    const left = service.chats().get('/tmp/p') ?? [];
    expect(left).toHaveLength(1);
    expect(left[0]?.role).toBe('system');
    // The fresh (cleared + marker) transcript was persisted immediately.
    expect(saveChat).toHaveBeenCalledTimes(1);
    expect(saveChat.mock.calls[0]?.[0]).toBe('/tmp/p');
    expect((saveChat.mock.calls[0]?.[1] as unknown[])).toHaveLength(1);
  });

  it('T-676: resetSessionLocal dismisses the stale "session started with X" handoff toast', async () => {
    (mockApi as Record<string, unknown>)['saveChat'] = vi.fn().mockResolvedValue(true);
    service['chats'].set(new Map([['/tmp/p', [makeAssistantMsg({ id: 'old-1' })]]]));
    await service.resetSessionLocal('/tmp/p', '/tmp/p');
    expect(mockToast.dismissTag).toHaveBeenCalledWith('agent-handoff-pending');
  });

  it('resetSessionLocal drops the in-flight stream so the killed run cannot land in the fresh session (E-DSK-14)', async () => {
    (mockApi as Record<string, unknown>)['saveChat'] = vi.fn().mockResolvedValue(true);
    service['chats'].set(new Map([['/tmp/p', [makeAssistantMsg({ id: 'old-1' })]]]));
    service['assistantStreams'].set(new Map([['/tmp/p', makeAssistantMsg({ id: 'stream-1', streaming: true })]]));

    await service.resetSessionLocal('/tmp/p', '/tmp/p');

    // The live stream is gone — a trailing process:end finds nothing to finalise.
    expect(service.assistantStreams().has('/tmp/p')).toBe(false);
    const left = service.chats().get('/tmp/p') ?? [];
    expect(left).toHaveLength(1);
    expect(left[0]?.role).toBe('system');
  });

  it('resetSessionLocal only touches the keyed pane, never a parallel split session (S-13)', async () => {
    (mockApi as Record<string, unknown>)['saveChat'] = vi.fn().mockResolvedValue(true);
    // Primary pane (SessionKey === base project) + an additional split pane keyed
    // by its worktree dir. A reset must isolate to the SessionKey it is given.
    const primary = [makeAssistantMsg({ id: 'primary-1' }), makeAssistantMsg({ id: 'primary-2' })];
    const pane = [makeAssistantMsg({ id: 'pane-1' }), makeAssistantMsg({ id: 'pane-2' })];
    service['chats'].set(new Map([['/tmp/p', primary], ['/tmp/p/.wt/s2', pane]]));

    // Base/primary reset (Telegram /clean + sidebar path): the additional pane is intact.
    await service.resetSessionLocal('/tmp/p', '/tmp/p');
    const afterBase = service.chats().get('/tmp/p') ?? [];
    expect(afterBase).toHaveLength(1);
    expect(afterBase[0]?.role).toBe('system');
    expect(service.chats().get('/tmp/p/.wt/s2')).toBe(pane);

    // Per-pane reset (additional pane): only that pane is wiped, primary untouched.
    await service.resetSessionLocal('/tmp/p/.wt/s2', '/tmp/p');
    const afterPane = service.chats().get('/tmp/p/.wt/s2') ?? [];
    expect(afterPane).toHaveLength(1);
    expect(afterPane[0]?.role).toBe('system');
    expect(service.chats().get('/tmp/p')).toBe(afterBase);
  });

  it('appends a compaction record on a context_compacted event (T-83)', () => {
    (mockApi as Record<string, unknown>)['saveChat'] = vi.fn().mockResolvedValue(true);
    service['selectedProject'].set('/tmp/p');
    // An in-flight stream is required for consumeAgentEvent to act.
    service['assistantStreams'].set(new Map([['/tmp/p', makeAssistantMsg({ id: 'stream-1', streaming: true })]]));
    service['chats'].set(new Map([['/tmp/p', []]]));

    service['consumeAgentEvent']({
      project: '/tmp/p',
      line: JSON.stringify({ type: 'context_compacted', trigger: 'auto', preTokens: 180_000 }),
    } as never);

    const comps = service.sessionStats().get('/tmp/p')?.compactions ?? [];
    expect(comps).toHaveLength(1);
    expect(comps[0]).toMatchObject({ trigger: 'auto', preTokens: 180_000 });
    expect(service.compactionCount()).toBe(1);
  });

  it('dedupes repeated tool_use events by id in the active stream', () => {
    service['assistantStreams'].set(new Map([['/tmp/p', makeAssistantMsg({
      id: 'stream-1',
      streaming: true,
      toolCalls: [],
      contentBlocks: [],
    })]]));

    const event = { type: 'tool_use', id: 'tool-ask-1', name: 'AskUserQuestion', input: { question: 'Pick one' } };
    service['consumeAgentEvent']({ project: '/tmp/p', line: JSON.stringify(event) } as never);
    service['consumeAgentEvent']({ project: '/tmp/p', line: JSON.stringify(event) } as never);

    const stream = service['assistantStreams']().get('/tmp/p');
    expect(stream?.toolCalls).toHaveLength(1);
    expect(stream?.contentBlocks).toEqual([{ kind: 'tool_ref', toolCallId: 'tool-ask-1' }]);
    expect(stream?.events?.filter((entry) => entry.kind === 'tool_use')).toHaveLength(1);
  });

  describe('sub-agents (S-49)', () => {
    function feed(events: object[]): ReturnType<AppStateService['assistantStreams']> extends Map<string, infer M> ? M | undefined : never {
      service['assistantStreams'].set(new Map([['/tmp/p', makeAssistantMsg({
        id: 'stream-1', streaming: true, toolCalls: [], contentBlocks: [],
      })]]));
      for (const event of events) {
        service['consumeAgentEvent']({ project: '/tmp/p', line: JSON.stringify(event) } as never);
      }
      return service['assistantStreams']().get('/tmp/p') as never;
    }

    it('nests a child call under its parent and keeps it out of contentBlocks', () => {
      const stream = feed([
        { type: 'tool_use', id: 'agent1', name: 'Agent', input: {} },
        { type: 'tool_use', id: 'child1', name: 'Read', input: {}, parentToolUseId: 'agent1' },
      ]);
      expect(stream?.toolCalls?.find((c) => c.id === 'child1')?.parentId).toBe('agent1');
      expect(stream?.contentBlocks).toEqual([{ kind: 'tool_ref', toolCallId: 'agent1' }]);
    });

    it('falls back to a top-level call when the parent is unknown', () => {
      const stream = feed([{ type: 'tool_use', id: 'child1', name: 'Read', input: {}, parentToolUseId: 'ghost' }]);
      expect(stream?.toolCalls?.[0]?.parentId).toBeUndefined();
      expect(stream?.contentBlocks).toEqual([{ kind: 'tool_ref', toolCallId: 'child1' }]);
    });

    it('keeps two parallel sub-agents apart and merges their status', () => {
      const stream = feed([
        { type: 'tool_use', id: 'a1', name: 'Agent', input: {} },
        { type: 'tool_use', id: 'a2', name: 'Agent', input: {} },
        { type: 'tool_use', id: 'c2', name: 'Read', input: {}, parentToolUseId: 'a2' },
        { type: 'tool_use', id: 'c1', name: 'Read', input: {}, parentToolUseId: 'a1' },
        { type: 'subagent', toolUseId: 'a1', status: 'running', description: 'one' },
        { type: 'subagent', toolUseId: 'a1', status: 'completed', summary: 'done' },
      ]);
      const byId = (id: string) => stream?.toolCalls?.find((c) => c.id === id);
      expect(byId('c1')?.parentId).toBe('a1');
      expect(byId('c2')?.parentId).toBe('a2');
      expect(byId('a1')?.subagent).toEqual({ status: 'completed', description: 'one', summary: 'done' });
      expect(byId('a2')?.subagent).toBeUndefined();
    });
  });
});

// ── Footer reads the active-session snapshot at rest (S-7 T-82) ──────────────

describe('AppStateService — footer reads session snapshot (S-7 T-82)', () => {
  let service: AppStateService;

  beforeEach(async () => {
    await TestBed.configureTestingModule({
      imports: [TranslateModule.forRoot()],
      providers: [
        AppStateService,
        { provide: ElectronApiService, useValue: mockApi },
        { provide: ToastService, useValue: mockToast },
      ],
    }).compileComponents();
    service = TestBed.inject(AppStateService);
    service['selectedProject'].set('/tmp/p');
  });

  function setSnapshot(p: string, stats: Partial<{ model: string; contextWindow: number; contextTokens: number; costUsd: number }>) {
    service['sessionStats'].set(new Map([[p, {
      agentId: 'claude', costUsd: 0, turnCount: 1, compactions: [], updatedAt: 1, ...stats,
    }]]));
  }

  it('reads context tokens / window / model / cost from the snapshot at rest', () => {
    setSnapshot('/tmp/p', { model: 'claude-opus-4-8', contextWindow: 1_000_000, contextTokens: 250_000, costUsd: 0.73 });
    expect(service.activeModel()).toBe('claude-opus-4-8');
    expect(service.contextUsageTokens()).toBe(250_000);
    expect(service.contextWindowTokens()).toBe(1_000_000);
    expect(service.contextPct()).toBe(0.25);
    expect(service.sessionCostUsd()).toBe(0.73);
  });

  it('changes per session: swapping the snapshot moves the bar/cost', () => {
    setSnapshot('/tmp/p', { contextWindow: 200_000, contextTokens: 100_000, costUsd: 0.10 });
    expect(service.contextPct()).toBe(0.5);
    expect(service.sessionCostUsd()).toBe(0.10);
    // Simulate switching to another session of the same project.
    setSnapshot('/tmp/p', { contextWindow: 200_000, contextTokens: 20_000, costUsd: 0.02 });
    expect(service.contextPct()).toBe(0.1);
    expect(service.sessionCostUsd()).toBe(0.02);
  });

  it('the live stream still wins over the snapshot while a run is in flight', () => {
    setSnapshot('/tmp/p', { contextWindow: 200_000, contextTokens: 20_000, costUsd: 0.02 });
    service['assistantStreams'].set(new Map([['/tmp/p', makeAssistantMsg({
      streaming: true,
      usage: { inputTokens: 150_000, contextWindow: 200_000, costUsd: 0.05 },
    })]]));
    expect(service.contextUsageTokens()).toBe(150_000);
    // committed (none) + in-flight stream cost
    expect(service.sessionCostUsd()).toBe(0.05);
  });

  it('returns null cost when the snapshot has no cost (non-Claude session)', () => {
    setSnapshot('/tmp/p', { model: 'gemini-2.5-pro', contextWindow: 1_048_576, costUsd: 0 });
    expect(service.sessionCostUsd()).toBeNull();
    expect(service.activeModel()).toBe('gemini-2.5-pro');
  });
});

// ── Split-pane persistence redirect (S-13 T-156) ─────────────────────────────

describe('AppStateService — split-pane persistence redirect (S-13 T-156)', () => {
  let service: AppStateService;

  beforeEach(async () => {
    await TestBed.configureTestingModule({
      imports: [TranslateModule.forRoot()],
      providers: [
        AppStateService,
        { provide: ElectronApiService, useValue: mockApi },
        { provide: ToastService, useValue: mockToast },
      ],
    }).compileComponents();
    service = TestBed.inject(AppStateService);
  });

  const BASE = '/workspace/proj';
  const RUN_KEY = 'aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee';

  it('an unregistered (primary/single) session saves under its own key', async () => {
    const saveChat = vi.fn().mockResolvedValue(true);
    const saveChatAs = vi.fn().mockResolvedValue(true);
    (mockApi as Record<string, unknown>)['saveChat'] = saveChat;
    (mockApi as Record<string, unknown>)['saveChatAs'] = saveChatAs;
    service['chats'].set(new Map([[BASE, []]]));

    await service.flushSave(BASE);

    expect(saveChat).toHaveBeenCalledOnce();
    expect(saveChat.mock.calls[0]![0]).toBe(BASE);
    expect(saveChatAs).not.toHaveBeenCalled();
  });

  it('a registered additional pane saves under its base project with its session id', async () => {
    const saveChat = vi.fn().mockResolvedValue(true);
    const saveChatAs = vi.fn().mockResolvedValue(true);
    (mockApi as Record<string, unknown>)['saveChat'] = saveChat;
    (mockApi as Record<string, unknown>)['saveChatAs'] = saveChatAs;
    service.registerSessionPersistence(RUN_KEY, BASE, RUN_KEY);
    service['chats'].set(new Map([[RUN_KEY, [makeAssistantMsg({ text: 'hi' })]]]));

    await service.flushSave(RUN_KEY);

    expect(saveChatAs).toHaveBeenCalledOnce();
    expect(saveChatAs.mock.calls[0]![0]).toBe(BASE);
    expect(saveChatAs.mock.calls[0]![1]).toBe(RUN_KEY);
    expect(saveChat).not.toHaveBeenCalled();
  });

  it('unregistering reverts the pane to the default save path', async () => {
    const saveChat = vi.fn().mockResolvedValue(true);
    const saveChatAs = vi.fn().mockResolvedValue(true);
    (mockApi as Record<string, unknown>)['saveChat'] = saveChat;
    (mockApi as Record<string, unknown>)['saveChatAs'] = saveChatAs;
    service.registerSessionPersistence(RUN_KEY, BASE, RUN_KEY);
    service.unregisterSessionPersistence(RUN_KEY);
    service['chats'].set(new Map([[RUN_KEY, []]]));

    await service.flushSave(RUN_KEY);

    expect(saveChat).toHaveBeenCalledOnce();
    expect(saveChatAs).not.toHaveBeenCalled();
  });

  describe('run mode persistence', () => {
    it('saves carry the current run mode (primary and split pane)', async () => {
      const saveChat = vi.fn().mockResolvedValue(true);
      const saveChatAs = vi.fn().mockResolvedValue(true);
      (mockApi as Record<string, unknown>)['saveChat'] = saveChat;
      (mockApi as Record<string, unknown>)['saveChatAs'] = saveChatAs;
      service.registerSessionPersistence(RUN_KEY, BASE, RUN_KEY);
      service['chats'].set(new Map([[BASE, []], [RUN_KEY, []]]));
      service.setRunMode(BASE, 'apply');
      service.setRunMode(RUN_KEY, 'apply-yolo');

      await service.flushSave(BASE);
      await service.flushSave(RUN_KEY);

      expect(saveChat.mock.calls[0]![3]).toBe('apply');
      expect(saveChatAs.mock.calls[0]![6]).toBe('apply-yolo');
    });

    it('changing the mode saves only when the chat has messages', () => {
      vi.useFakeTimers();
      try {
        const saveChat = vi.fn().mockResolvedValue(true);
        (mockApi as Record<string, unknown>)['saveChat'] = saveChat;
        service['chats'].set(new Map([[BASE, []], ['/other', [makeAssistantMsg({ text: 'hi' })]]]));

        service.setRunMode(BASE, 'apply');
        service.setRunMode('/other', 'apply');
        vi.advanceTimersByTime(1000);

        expect(saveChat).toHaveBeenCalledOnce();
        expect(saveChat.mock.calls[0]![0]).toBe('/other');
      } finally {
        vi.useRealTimers();
      }
    });

    it('loading a session restores its mode without saving; no mode means plan', () => {
      vi.useFakeTimers();
      try {
        const saveChat = vi.fn().mockResolvedValue(true);
        (mockApi as Record<string, unknown>)['saveChat'] = saveChat;

        service.loadSessionIntoKey(BASE, [makeAssistantMsg({ text: 'a' })], undefined, 'apply-yolo');
        expect(service.runMode(BASE)).toBe('apply-yolo');

        service.loadSessionIntoKey(BASE, [makeAssistantMsg({ text: 'b' })]);
        expect(service.runMode(BASE)).toBe('plan');

        vi.advanceTimersByTime(1000);
        expect(saveChat).not.toHaveBeenCalled();
      } finally {
        vi.useRealTimers();
      }
    });
  });
});

// ── Focused-session drives the footer + sessions navbar (S-13 T-155/T-157) ────

describe('AppStateService — focused session drives shell (S-13 T-155/T-157)', () => {
  let service: AppStateService;

  beforeEach(async () => {
    await TestBed.configureTestingModule({
      imports: [TranslateModule.forRoot()],
      providers: [
        AppStateService,
        { provide: ElectronApiService, useValue: mockApi },
        { provide: ToastService, useValue: mockToast },
      ],
    }).compileComponents();
    service = TestBed.inject(AppStateService);
  });

  const BASE = '/tmp/proj';
  const PANE = 'cccccccc-dddd-eeee-ffff-000000000000';

  it('footer falls back to the selected project when no pane is focused', () => {
    service['selectedProject'].set(BASE);
    service['sessionStats'].set(new Map([[BASE, {
      agentId: 'claude', model: 'm-base', contextWindow: 200_000, contextTokens: 10,
      costUsd: 0.4, turnCount: 1, compactions: [], updatedAt: 1,
    }]]));
    expect(service.focusedKey()).toBe(BASE);
    expect(service.activeModel()).toBe('m-base');
    expect(service.sessionCostUsd()).toBe(0.4);
  });

  it('footer reads the FOCUSED pane session, not the selected project', () => {
    service['selectedProject'].set(BASE);
    service['sessionStats'].set(new Map([
      [BASE, { agentId: 'claude', model: 'm-base', costUsd: 0.4, contextWindow: 200_000, contextTokens: 10, turnCount: 1, compactions: [], updatedAt: 1 }],
      [PANE, { agentId: 'claude', model: 'm-pane', costUsd: 0.9, contextWindow: 200_000, contextTokens: 99, turnCount: 1, compactions: [], updatedAt: 1 }],
    ]));

    service.setFocusedSession(PANE);

    expect(service.focusedKey()).toBe(PANE);
    expect(service.activeModel()).toBe('m-pane');
    expect(service.sessionCostUsd()).toBe(0.9);
    expect(service.contextUsageTokens()).toBe(99);
  });

  it('isSessionFocused: a focused pane marks its own session active, ignoring server isActive', () => {
    service.setFocusedSession(PANE);
    expect(service.isSessionFocused({ id: PANE, isActive: false } as never)).toBe(true);
    expect(service.isSessionFocused({ id: 'other', isActive: true } as never)).toBe(false);
  });

  it('isSessionFocused: with no pane focused, defers to the server isActive flag', () => {
    service.setFocusedSession(null);
    expect(service.isSessionFocused({ id: 'x', isActive: true } as never)).toBe(true);
    expect(service.isSessionFocused({ id: 'x', isActive: false } as never)).toBe(false);
  });

  it('tracks mounted pane sessions for sidebar click-routing', () => {
    expect(service.isSessionMounted(PANE)).toBe(false);
    service.setMountedPaneSessions(new Set([PANE]));
    expect(service.isSessionMounted(PANE)).toBe(true);
    expect(service.isSessionMounted('nope')).toBe(false);
  });

  it('requestPaneFocus / clearPaneFocusRequest toggle the bridge signal', () => {
    expect(service.paneFocusRequest()).toBeNull();
    service.requestPaneFocus(PANE);
    expect(service.paneFocusRequest()).toBe(PANE);
    service.clearPaneFocusRequest();
    expect(service.paneFocusRequest()).toBeNull();
  });
});

// ── onProcessEnd stamps errorClassification on the system error message ──────
// Regression: the error bubble's Retry/Continue actions key off
// msg.errorClassification, but onProcessEnd never copied e.classification, so
// every CLI failure rendered as a bare pill with no actions.

describe('AppStateService — onProcessEnd error message classification', () => {
  let service: AppStateService;
  let fireProcessEnd: ((e: ProcessEndEvent) => void) | null = null;

  const PROJECT = '/ws/project-err';

  beforeEach(async () => {
    fireProcessEnd = null;
    (mockApi as Record<string, unknown>)['onProcessEnd'] =
      (cb: (e: ProcessEndEvent) => void) => { fireProcessEnd = cb; };

    await TestBed.configureTestingModule({
      imports: [TranslateModule.forRoot()],
      providers: [
        AppStateService,
        { provide: ElectronApiService, useValue: mockApi },
        { provide: ToastService, useValue: mockToast },
      ],
    }).compileComponents();
    service = TestBed.inject(AppStateService);
    service['wireBridgeEvents']();
  });

  function lastSystemMessage(): ChatMessage | undefined {
    return service.chats().get(PROJECT)?.at(-1);
  }

  it('copies the event classification onto the system error message', () => {
    fireProcessEnd!({ project: PROJECT, code: 1, error: 'claude salió con código 1', classification: 'transient' });
    const msg = lastSystemMessage();
    expect(msg?.role).toBe('system');
    expect(msg?.errorClassification).toBe('transient');
  });

  it('falls back to "unknown" when the event carries no classification', () => {
    fireProcessEnd!({ project: PROJECT, code: 1, error: 'claude salió con código 1' });
    expect(lastSystemMessage()?.errorClassification).toBe('unknown');
  });

  it('does NOT classify user cancellations (plain pill, no actions)', () => {
    fireProcessEnd!({ project: PROJECT, code: null, error: 'killed', cancelReason: 'user' });
    const msg = lastSystemMessage();
    expect(msg?.cancelReason).toBe('user');
    expect(msg?.errorClassification).toBeUndefined();
  });

  it('does NOT classify idle cancellations either — cancelReason drives that UI', () => {
    fireProcessEnd!({ project: PROJECT, code: null, error: 'killed', cancelReason: 'idle' });
    const msg = lastSystemMessage();
    expect(msg?.cancelReason).toBe('idle');
    expect(msg?.errorClassification).toBeUndefined();
  });

  it('S-54: stamps userError on the error message', () => {
    const userError = { code: 'auth_required', title: 't', cause: 'c', actions: [], details: 'HTTP 401' };
    fireProcessEnd!({ project: PROJECT, code: 1, error: 'HTTP 401', classification: 'auth', userError });
    const msg = lastSystemMessage();
    expect(msg?.userError).toEqual(userError);
  });

  it('S-54: a quota failure with a user reading is shown (the upsell event still fires)', () => {
    const userError = { code: 'usage_limit', title: 't', cause: 'c', actions: [], details: 'limit' };
    const paywall = vi.fn();
    window.addEventListener('paywall-requested', paywall);
    fireProcessEnd!({ project: PROJECT, code: 1, error: 'limit', failoverReason: 'quota_exceeded', userError });
    window.removeEventListener('paywall-requested', paywall);
    expect(lastSystemMessage()?.userError).toEqual(userError);
    expect(paywall).toHaveBeenCalledOnce();
  });

  it('S-54: without userError a quota failure keeps being suppressed as before', () => {
    fireProcessEnd!({ project: PROJECT, code: 1, error: 'limit', failoverReason: 'quota_exceeded' });
    expect(lastSystemMessage()).toBeUndefined();
  });

  describe('T-689: finish toast names the project, not the pane key', () => {
    it('uses the base project of a split pane in the toast text and navigation', () => {
      const show = vi.fn();
      (mockToast as Record<string, unknown>)['show'] = show;
      const translate = TestBed.inject(TranslateService);
      translate.setTranslation('en', { app_state: { process_finished: 'done in {{project}}' } });
      translate.use('en');
      const paneKey = '2ce86c15-1940-4624-839f-74d3edbb3e66';
      service.selectedProject.set('/ws/otro');
      service.registerSessionPersistence(paneKey, '/ws/tienda-qa', 'sess-1');
      service['assistantStreams'].set(new Map([[paneKey, {
        id: 's', role: 'assistant', text: 'x', streaming: true, runStatus: 'running',
      } as ChatMessage]]));
      fireProcessEnd!({ project: paneKey, code: 0 });
      expect(show).toHaveBeenCalledTimes(1);
      const text = JSON.stringify(show.mock.calls[0]);
      expect(text).toContain('tienda-qa');
      expect(text).not.toContain(paneKey);
    });
  });

  describe('T-669: one failure, one card', () => {
    const auth = { code: 'auth_required', title: 't', cause: 'c', actions: [], details: 'Not logged in' };
    const unknown = { code: 'unknown', title: 't', cause: 'c', actions: [], details: 'claude salió con código 1' };

    function startStream(userError?: typeof auth): void {
      service['assistantStreams'].set(new Map([[PROJECT, {
        id: 'stream-1', role: 'assistant', text: 'x', streaming: true, runStatus: 'running',
        ...(userError !== undefined && { userError }),
      } as ChatMessage]]));
    }

    it('adds no second card when the stream already showed the classified error and the exit is only "unknown"', () => {
      startStream(auth);
      fireProcessEnd!({ project: PROJECT, code: 1, error: 'claude salió con código 1', userError: unknown });
      const chat = service.chats().get(PROJECT) ?? [];
      expect(chat.filter((m) => m.userError !== undefined)).toHaveLength(1);
      expect(chat.some((m) => m.role === 'system')).toBe(false);
    });

    it('adds no second card when the exit repeats the same classified code', () => {
      startStream(auth);
      fireProcessEnd!({ project: PROJECT, code: 1, error: 'Not logged in', userError: auth });
      expect((service.chats().get(PROJECT) ?? []).some((m) => m.role === 'system')).toBe(false);
    });

    it('still adds the card when the stream had no error of its own', () => {
      startStream();
      fireProcessEnd!({ project: PROJECT, code: 1, error: 'claude salió con código 1', userError: unknown });
      expect((service.chats().get(PROJECT) ?? []).some((m) => m.role === 'system' && m.userError !== undefined)).toBe(true);
    });

    it('still adds a different, more specific error the exit brings', () => {
      startStream(unknown);
      fireProcessEnd!({ project: PROJECT, code: 1, error: 'Not logged in', userError: auth });
      expect((service.chats().get(PROJECT) ?? []).some((m) => m.role === 'system' && m.userError?.code === 'auth_required')).toBe(true);
    });
  });

  it('adds no system message for stopped/busy ends', () => {
    fireProcessEnd!({ project: PROJECT, code: null, error: 'stopped' });
    fireProcessEnd!({ project: PROJECT, code: null, error: 'busy' });
    expect(service.chats().get(PROJECT) ?? []).toHaveLength(0);
  });
});

describe('transcriptQuestionId', () => {
  const ASK = 'mcp__devia-ui__devia_ask_user';
  const stream = (toolCalls: NonNullable<ChatMessage['toolCalls']>): ChatMessage =>
    ({ id: 's', role: 'assistant', text: '', toolCalls }) as ChatMessage;

  it('re-keys a devia-ui callId onto the unanswered question tool call of the stream', () => {
    const s = stream([
      { id: 'toolu_old', name: ASK, result: 'A' },
      { id: 'toolu_read', name: 'Read' },
      { id: 'toolu_ask', name: ASK },
    ]);
    expect(transcriptQuestionId(s, 'ui-1234')).toBe('toolu_ask');
  });

  it('keeps an id that already names a tool call (AskUserQuestion path)', () => {
    const s = stream([{ id: 'toolu_q', name: 'AskUserQuestion' }]);
    expect(transcriptQuestionId(s, 'toolu_q')).toBe('toolu_q');
  });

  it('falls back to the callId when no question tool call is waiting', () => {
    const s = stream([{ id: 'toolu_ask', name: ASK, result: 'A' }]);
    expect(transcriptQuestionId(s, 'ui-1234')).toBe('ui-1234');
  });
});

describe('AppStateService — a vanished active project (T-684)', () => {
  let service: AppStateService;
  const entry = (name: string) => ({ name, path: name, isRunning: false, tech: 'unknown' }) as never;

  beforeEach(() => {
    TestBed.resetTestingModule();
    (mockApi as Record<string, unknown>)['setConfig'] = vi.fn().mockResolvedValue({});
    TestBed.configureTestingModule({
      imports: [TranslateModule.forRoot()],
      providers: [
        AppStateService,
        { provide: ElectronApiService, useValue: mockApi },
        { provide: ToastService, useValue: mockToast },
      ],
    });
    service = TestBed.inject(AppStateService);
  });

  it('goes back to "select a project" when the selected project is no longer in its folder listing', async () => {
    (mockApi as Record<string, unknown>)['listProjects'] = vi.fn().mockResolvedValue([entry('tienda-qa')]);
    service.selectedProject.set('proyecto-borrable');
    await service.reloadProjects();
    expect(service.selectedProject()).toBeNull();
  });

  it('keeps the selection while the project is still listed', async () => {
    (mockApi as Record<string, unknown>)['listProjects'] = vi.fn().mockResolvedValue([entry('tienda-qa')]);
    service.selectedProject.set('tienda-qa');
    await service.reloadProjects();
    expect(service.selectedProject()).toBe('tienda-qa');
  });

  it('does not judge a project that lives outside the listed folder', async () => {
    (mockApi as Record<string, unknown>)['listProjects'] = vi.fn().mockResolvedValue([entry('tienda-qa')]);
    service.selectedProject.set('carpeta/otro');
    await service.reloadProjects();
    expect(service.selectedProject()).toBe('carpeta/otro');
  });
});

describe('AppStateService — interrupted run marker (T-680)', () => {
  let service: AppStateService;
  const user = { id: 'u1', role: 'user', text: 'Planifica en 2 pasos' } as ChatMessage;

  beforeEach(() => {
    TestBed.resetTestingModule();
    TestBed.configureTestingModule({
      imports: [TranslateModule.forRoot()],
      providers: [
        AppStateService,
        { provide: ElectronApiService, useValue: mockApi },
        { provide: ToastService, useValue: mockToast },
      ],
    });
    service = TestBed.inject(AppStateService);
  });

  it('a session loaded from disk that ends with an unanswered user message gets an "interrupted" marker with retry', () => {
    service.loadSessionIntoKey('/ws/p', [user]);
    const chat = service.chats().get('/ws/p') ?? [];
    expect(chat).toHaveLength(2);
    expect(chat[1]).toMatchObject({ role: 'system', errorClassification: 'transient' });
  });

  it('does not mark a session whose last message is an answer', () => {
    service.loadSessionIntoKey('/ws/p', [user, { id: 'a1', role: 'assistant', text: 'ok' } as ChatMessage]);
    expect(service.chats().get('/ws/p')).toHaveLength(2);
  });

  it('does not mark a session while a run is live on that key', () => {
    service['markRunning']('/ws/p', true);
    service.loadSessionIntoKey('/ws/p', [user]);
    expect(service.chats().get('/ws/p')).toHaveLength(1);
  });
});

describe('AppStateService — review follow-ups (T-669, T-680, T-684)', () => {
  let service: AppStateService;
  let fireProcessEnd: ((e: ProcessEndEvent) => void) | null = null;
  const PROJECT = '/ws/review';
  const auth = { code: 'auth_required', title: 't', cause: 'c', actions: [], details: 'Not logged in' };

  beforeEach(() => {
    TestBed.resetTestingModule();
    fireProcessEnd = null;
    (mockApi as Record<string, unknown>)['onProcessEnd'] = (cb: (e: ProcessEndEvent) => void) => { fireProcessEnd = cb; };
    TestBed.configureTestingModule({
      imports: [TranslateModule.forRoot()],
      providers: [
        AppStateService,
        { provide: ElectronApiService, useValue: mockApi },
        { provide: ToastService, useValue: mockToast },
      ],
    });
    service = TestBed.inject(AppStateService);
    service['wireBridgeEvents']();
  });

  it('a cancellation after a classified stream error still gets its own message', () => {
    service['assistantStreams'].set(new Map([[PROJECT, {
      id: 's', role: 'assistant', text: 'x', streaming: true, runStatus: 'running', userError: auth,
    } as ChatMessage]]));
    fireProcessEnd!({ project: PROJECT, code: null, error: 'killed', cancelReason: 'idle' });
    const chat = service.chats().get(PROJECT) ?? [];
    expect(chat.some((m) => m.role === 'system' && m.cancelReason === 'idle')).toBe(true);
  });

  it('the interrupted marker never carries a raw translation key', () => {
    // No translations loaded: instant() would answer with the key itself.
    service.loadSessionIntoKey('/ws/p', [{ id: 'u1', role: 'user', text: 'hola' } as ChatMessage]);
    const marker = (service.chats().get('/ws/p') ?? [])[1];
    expect(marker?.text).toBeTruthy();
    expect(marker?.text).not.toBe('chat.run_interrupted');
  });

  it('a reload while a run is live does not mark it interrupted (hydrate path)', async () => {
    (mockApi as Record<string, unknown>)['loadChats'] = vi.fn().mockResolvedValue({
      [PROJECT]: [{ id: 'u1', role: 'user', text: 'hola' }],
    });
    service['markRunning'](PROJECT, true);
    await service['hydrateChats']();
    expect(service.chats().get(PROJECT)).toHaveLength(1);
  });

  it('a project listing that resolves after the user changed folder does not deselect the project', async () => {
    let resolveList!: (v: unknown[]) => void;
    (mockApi as Record<string, unknown>)['listProjects'] = vi.fn(() => new Promise((r) => { resolveList = r as (v: unknown[]) => void; }));
    (mockApi as Record<string, unknown>)['setConfig'] = vi.fn().mockResolvedValue({});
    service.selectedProject.set('a/b');
    service.navPath.set('');
    const pending = service.reloadProjects();
    service.navPath.set('a'); // navigated while the root listing was in flight
    resolveList([]);
    await pending;
    expect(service.selectedProject()).toBe('a/b');
  });
});

// ── S-75: a run killed by question_timeout leaves its cards as orphans ───────
describe('AppStateService — orphaned cards after question_timeout', () => {
  let service: AppStateService;
  let fireProcessEnd: ((e: ProcessEndEvent) => void) | null = null;
  let fireQuestionAsk: ((e: QuestionAskEvent) => void) | null = null;
  let fireCardAnswered: ((e: { project: string; callId: string; by: 'remote'; answer: string }) => void) | null = null;

  const PROJECT = '/ws/project-orphan';

  beforeEach(async () => {
    fireProcessEnd = null;
    fireQuestionAsk = null;
    (mockApi as Record<string, unknown>)['onProcessEnd'] =
      (cb: (e: ProcessEndEvent) => void) => { fireProcessEnd = cb; };
    (mockApi as Record<string, unknown>)['onQuestionAsk'] =
      (cb: (e: QuestionAskEvent) => void) => { fireQuestionAsk = cb; };
    (mockApi as Record<string, unknown>)['onCardAnswered'] =
      (cb: (e: { project: string; callId: string; by: 'remote'; answer: string }) => void) => { fireCardAnswered = cb; };

    await TestBed.configureTestingModule({
      imports: [TranslateModule.forRoot()],
      providers: [
        AppStateService,
        { provide: ElectronApiService, useValue: mockApi },
        { provide: ToastService, useValue: mockToast },
      ],
    }).compileComponents();
    service = TestBed.inject(AppStateService);
    service['wireBridgeEvents']();
    fireQuestionAsk!({ project: PROJECT, toolUseId: 'q1', question: 'Which branch?' });
  });

  it('S-77: a question answered from Telegram closes the desktop card and is not an orphan', () => {
    fireCardAnswered!({ project: PROJECT, callId: 'q1', by: 'remote', answer: 'main' });
    expect(service.pendingQuestions().has(PROJECT)).toBe(false);
    expect(service.orphanCards().get(PROJECT) ?? []).toHaveLength(0);
  });

  it('S-77: an answered-elsewhere event for another question leaves the card alone', () => {
    fireCardAnswered!({ project: PROJECT, callId: 'other', by: 'remote', answer: 'main' });
    expect(service.pendingQuestions().get(PROJECT)?.toolUseId).toBe('q1');
  });

  it('S-77: the Telegram answer is written into the transcript exactly like a desktop answer', () => {
    const ASK = 'mcp__devia-ui__devia_ask_user';
    service['assistantStreams'].set(new Map([[PROJECT, makeAssistantMsg({
      streaming: true,
      runId: 'run-1',
      toolCalls: [{ id: 'q1', name: ASK, input: { question: 'Which branch?' } }],
    } as Partial<ChatMessage>)]]));
    fireCardAnswered!({ project: PROJECT, callId: 'q1', by: 'remote', answer: 'main' });
    const stream = service['assistantStreams']().get(PROJECT);
    expect(stream?.toolCalls?.[0]?.result).toBe('main');
    expect(service.pendingQuestions().has(PROJECT)).toBe(false);
  });

  it('S-77: with no live stream the card still closes and nothing throws', () => {
    expect(() => fireCardAnswered!({ project: PROJECT, callId: 'q1', by: 'remote', answer: 'main' })).not.toThrow();
    expect(service.pendingQuestions().has(PROJECT)).toBe(false);
  });

  it('S-81: keeps the pending question as an orphan when the run ends with no cancel reason (MCP timeout)', () => {
    fireProcessEnd!({ project: PROJECT, code: 0 });
    expect(service.pendingQuestions().has(PROJECT)).toBe(false);
    expect((service.orphanCards().get(PROJECT) ?? []).map((c) => c.callId)).toEqual(['q1']);
    expect(service.questionTimedOut().has(PROJECT)).toBe(true);
  });

  it('S-81: a user stop or a guard leaves no orphan', () => {
    fireProcessEnd!({ project: PROJECT, code: null, error: 'stopped', cancelReason: 'user' });
    expect(service.orphanCards().get(PROJECT) ?? []).toHaveLength(0);
    expect(service.questionTimedOut().has(PROJECT)).toBe(false);
  });

  it('S-81: a busy rejection ends nothing and orphans nothing', () => {
    fireProcessEnd!({ project: PROJECT, code: null, error: 'busy' });
    expect(service.orphanCards().get(PROJECT) ?? []).toHaveLength(0);
    expect(service.questionTimedOut().has(PROJECT)).toBe(false);
  });

  it('keeps the pending question as an open orphan card on question_timeout', () => {
    fireProcessEnd!({ project: PROJECT, code: null, error: 'killed', cancelReason: 'question_timeout' });
    expect(service.pendingQuestions().has(PROJECT)).toBe(false);
    const cards = service.orphanCards().get(PROJECT) ?? [];
    expect(cards).toHaveLength(1);
    expect(cards[0]).toMatchObject({ callId: 'q1', tool: 'ask_user', question: 'Which branch?', status: 'open' });
  });

  it.each(['user', 'guard'] as const)('does not orphan the card when the run ends by %s', (reason) => {
    fireProcessEnd!({ project: PROJECT, code: null, error: 'killed', cancelReason: reason });
    expect(service.pendingQuestions().has(PROJECT)).toBe(false);
    expect(service.orphanCards().get(PROJECT) ?? []).toHaveLength(0);
  });

  it('adds no error pill (nor Retry / Continue) for a question_timeout: the orphan card says it all', () => {
    fireProcessEnd!({ project: PROJECT, code: null, error: 'killed', cancelReason: 'question_timeout' });
    const chat = service.chats().get(PROJECT) ?? [];
    expect(chat.some((m) => m.role === 'system')).toBe(false);
  });

  describe('answering an orphan', () => {
    const questionAnswer = vi.fn();
    const sendUiToolResult = vi.fn();
    const cardOrphanAnswered = vi.fn().mockResolvedValue(undefined);

    beforeEach(() => {
      questionAnswer.mockReset();
      sendUiToolResult.mockReset();
      cardOrphanAnswered.mockClear();
      (mockApi as Record<string, unknown>)['cardOrphanAnswered'] = cardOrphanAnswered;
      (mockApi as Record<string, unknown>)['questionAnswer'] = questionAnswer;
      (mockApi as Record<string, unknown>)['sendUiToolResult'] = sendUiToolResult;
      fireProcessEnd!({ project: PROJECT, code: null, error: 'killed', cancelReason: 'question_timeout' });
    });

    it('sends the framed answer once through the resume callback and never touches the dead run', async () => {
      const send = vi.fn().mockResolvedValue(undefined);
      await expect(service.answerOrphan(PROJECT, 'q1', 'main', send)).resolves.toBe(true);
      expect(send).toHaveBeenCalledOnce();
      expect(send.mock.calls[0][0]).toContain('Which branch?');
      expect(send.mock.calls[0][0]).toContain('main');
      expect(questionAnswer).not.toHaveBeenCalled();
      expect(sendUiToolResult).not.toHaveBeenCalled();
      expect(service.orphanCards().get(PROJECT)?.[0].status).toBe('answered');
    });

    it('a second answer to the same card sends nothing', async () => {
      const send = vi.fn().mockResolvedValue(undefined);
      await service.answerOrphan(PROJECT, 'q1', 'main', send);
      await expect(service.answerOrphan(PROJECT, 'q1', 'again', send)).resolves.toBe(false);
      expect(send).toHaveBeenCalledOnce();
    });

    it('two answers fired together send only one', async () => {
      const send = vi.fn().mockResolvedValue(undefined);
      const [a, b] = await Promise.all([
        service.answerOrphan(PROJECT, 'q1', 'one', send),
        service.answerOrphan(PROJECT, 'q1', 'two', send),
      ]);
      expect([a, b].filter(Boolean)).toHaveLength(1);
      expect(send).toHaveBeenCalledOnce();
    });

    it('waits while another run is active on the session and leaves the card open', async () => {
      service.runningPaths.set(new Set([PROJECT]));
      const send = vi.fn();
      await expect(service.answerOrphan(PROJECT, 'q1', 'main', send)).resolves.toBe(false);
      expect(send).not.toHaveBeenCalled();
      expect(service.orphanCards().get(PROJECT)?.[0].status).toBe('open');
    });

    it('reopens the card when the resume fails', async () => {
      const send = vi.fn().mockRejectedValue(new Error('boom'));
      await expect(service.answerOrphan(PROJECT, 'q1', 'main', send)).resolves.toBe(false);
      expect(service.orphanCards().get(PROJECT)?.[0].status).toBe('open');
    });

    describe('recording the late answer on the question that was asked', () => {
      const askTurn = (): ChatMessage => ({
        id: 'a1', role: 'assistant', text: '', runStatus: 'canceled', cancelReason: 'question_timeout',
        toolCalls: [{ id: 't-ask', name: 'AskUserQuestion', input: { question: 'Which branch?' } }],
        contentBlocks: [{ kind: 'tool_ref', toolCallId: 't-ask' }],
        events: [{ kind: 'tool_use', id: 't-ask', name: 'AskUserQuestion', input: { question: 'Which branch?' } }],
      } as ChatMessage);

      it('puts the answer on the asking tool call and in its event log, so it survives a restart', async () => {
        service.addMessage(PROJECT, askTurn());
        await service.answerOrphan(PROJECT, 'q1', 'main', () => Promise.resolve());
        const msg = service.chats().get(PROJECT)?.find((m) => m.id === 'a1');
        expect(msg?.toolCalls?.[0]?.result).toBe('main');
        expect(msg?.events).toContainEqual({ kind: 'tool_result', toolUseId: 't-ask', content: 'main', isError: false });
      });

      it('sends no user bubble for a question (the answered card is the record), but does for other cards', async () => {
        const send = vi.fn().mockResolvedValue(undefined);
        await service.answerOrphan(PROJECT, 'q1', 'main', send);
        expect(send.mock.calls[0][1]).toBe('');

        service.orphanize(PROJECT, [{
          kind: 'pending_card', id: 'orphan-c9', callId: 'c9', tool: 'confirm', input: { action: 'rm x' },
          question: 'rm x', status: 'open', createdAt: 2,
        }]);
        await service.answerOrphan(PROJECT, 'c9', 'Yes', send);
        expect(send.mock.calls[1][1]).toBe('Yes');
      });

      it('does not touch the thread when the failed send reopens the card', async () => {
        service.addMessage(PROJECT, askTurn());
        await service.answerOrphan(PROJECT, 'q1', 'main', () => Promise.reject(new Error('boom')));
        const msg = service.chats().get(PROJECT)?.find((m) => m.id === 'a1');
        expect(msg?.toolCalls?.[0]?.result).toBeUndefined();
      });
    });

    it('S-81: answering tells main so the chat closes its copy (first answer wins)', async () => {
      await service.answerOrphan(PROJECT, 'q1', 'main', () => Promise.resolve());
      expect(cardOrphanAnswered).toHaveBeenCalledWith(PROJECT, 'q1');
    });

    it('S-81: a failed resume does not tell the chat the card was answered', async () => {
      await service.answerOrphan(PROJECT, 'q1', 'main', () => Promise.reject(new Error('boom')));
      expect(cardOrphanAnswered).not.toHaveBeenCalled();
    });

    it('S-81: an answer given in the chat closes the orphan and sends nothing', () => {
      const send = vi.fn();
      fireCardAnswered!({ project: PROJECT, callId: 'q1', by: 'remote', answer: 'dev' });
      expect(service.openOrphansFor(PROJECT)).toHaveLength(0);
      expect(send).not.toHaveBeenCalled();
      expect(questionAnswer).not.toHaveBeenCalled();
    });

    it('dismissing marks the card dismissed and sends nothing', () => {
      service.dismissOrphan(PROJECT, 'q1');
      expect(service.orphanCards().get(PROJECT)?.[0].status).toBe('dismissed');
      expect(questionAnswer).not.toHaveBeenCalled();
    });

    it('openOrphansFor lists only open cards', async () => {
      expect(service.openOrphansFor(PROJECT)).toHaveLength(1);
      service.dismissOrphan(PROJECT, 'q1');
      expect(service.openOrphansFor(PROJECT)).toHaveLength(0);
    });

    it('hasResumableSession reads the agentSessionId from the thread', () => {
      expect(service.hasResumableSession(PROJECT)).toBe(false);
      service.addMessage(PROJECT, {
        id: 'a1', role: 'assistant', text: 'x',
        events: [{ kind: 'session_started', agentSessionId: 'abc' }],
      } as ChatMessage);
      expect(service.hasResumableSession(PROJECT)).toBe(true);
    });
  });

  describe('persistence of orphans', () => {
    const saveChat = vi.fn().mockResolvedValue(true);
    const pendingCard = (callId: string, status: string) => ({
      kind: 'pending_card', id: `orphan-${callId}`, callId, tool: 'ask_user',
      input: {}, question: `Q ${callId}`, status, createdAt: 1,
    });

    beforeEach(() => {
      saveChat.mockClear();
      (mockApi as Record<string, unknown>)['saveChat'] = saveChat;
      fireProcessEnd!({ project: PROJECT, code: null, error: 'killed', cancelReason: 'question_timeout' });
    });

    it('writes open orphans into the saved messages, after the thread, and keeps them out of the live thread', async () => {
      await service.flushSave(PROJECT);
      const saved = saveChat.mock.calls[0][1] as { kind?: string; callId?: string }[];
      expect(saved.at(-1)).toMatchObject({ kind: 'pending_card', callId: 'q1', status: 'open' });
      expect((service.chats().get(PROJECT) ?? []).some((m) => (m as { kind?: string }).kind === 'pending_card')).toBe(false);
    });

    it('does not write answered or dismissed orphans', async () => {
      await service.answerOrphan(PROJECT, 'q1', 'main', () => Promise.resolve());
      await service.flushSave(PROJECT);
      const saved = saveChat.mock.calls[0][1] as { kind?: string }[];
      expect(saved.some((m) => m.kind === 'pending_card')).toBe(false);
    });

    it('restores open orphans from a loaded session and keeps them out of the thread', () => {
      service.loadSessionIntoKey('/ws/other', [
        { id: 'a', role: 'assistant', text: 'hi' } as ChatMessage,
        pendingCard('p1', 'open') as unknown as ChatMessage,
        pendingCard('p2', 'answered') as unknown as ChatMessage,
        pendingCard('p3', 'dismissed') as unknown as ChatMessage,
      ]);
      expect(service.openOrphansFor('/ws/other').map((c) => c.callId)).toEqual(['p1']);
      expect(service.chats().get('/ws/other')?.map((m) => m.id)).toEqual(['a']);
    });

    it('discards the waits an older version saved as orphans, and drops them from disk', async () => {
      const wait = { ...pendingCard('w1', 'open'), tool: 'wait', question: 'wait' };
      service.loadSessionIntoKey('/ws/other', [
        { id: 'a', role: 'assistant', text: 'hi' } as ChatMessage,
        wait as unknown as ChatMessage,
        pendingCard('p1', 'open') as unknown as ChatMessage,
      ]);
      expect(service.openOrphansFor('/ws/other').map((c) => c.callId)).toEqual(['p1']);

      service.loadSessionIntoKey('/ws/only-wait', [
        { id: 'a', role: 'assistant', text: 'hi' } as ChatMessage,
        wait as unknown as ChatMessage,
      ]);
      expect(service.openOrphansFor('/ws/only-wait')).toEqual([]);
      expect(service.chats().get('/ws/only-wait')?.map((m) => m.id)).toEqual(['a']);
      await service.flushSave('/ws/only-wait');
      const saved = saveChat.mock.calls.at(-1)![1] as { kind?: string }[];
      expect(saved.some((m) => m.kind === 'pending_card')).toBe(false);
    });

    it('replaces the orphans of a key when another session is loaded into it', () => {
      service.loadSessionIntoKey(PROJECT, [{ id: 'a', role: 'assistant', text: 'hi' } as ChatMessage]);
      expect(service.openOrphansFor(PROJECT)).toHaveLength(0);
    });

    it('dismissing schedules a save so the card is not restored next time', async () => {
      vi.useFakeTimers();
      try {
        service.dismissOrphan(PROJECT, 'q1');
        await vi.advanceTimersByTimeAsync(600);
        expect(saveChat).toHaveBeenCalled();
        const saved = saveChat.mock.calls.at(-1)![1] as { kind?: string }[];
        expect(saved.some((m) => m.kind === 'pending_card')).toBe(false);
      } finally {
        vi.useRealTimers();
      }
    });

    it('a session reset drops the orphans', () => {
      service.clearChat(PROJECT);
      expect(service.openOrphansFor(PROJECT)).toHaveLength(0);
    });
  });

  it('flags the session as timed out so UI-tool cards can be orphaned too', () => {
    fireProcessEnd!({ project: PROJECT, code: null, error: 'killed', cancelReason: 'question_timeout' });
    expect(service.questionTimedOut().has(PROJECT)).toBe(true);
    service.acknowledgeQuestionTimeout(PROJECT);
    expect(service.questionTimedOut().has(PROJECT)).toBe(false);
  });
});
