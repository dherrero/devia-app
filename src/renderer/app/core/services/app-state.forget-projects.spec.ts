/** S-108: chats are keyed by project name: another workspace, or a recreated project, starts clean. */
import { describe, it, expect, beforeEach, vi } from 'vitest';
import { TestBed } from '@angular/core/testing';
import { TranslateModule } from '@ngx-translate/core';
import { AppStateService } from './app-state.service';
import { ElectronApiService } from './electron-api.service';
import { ToastService } from './toast.service';
import type { ChatMessage } from '../../../../shared/domain/chat';

const noop = (): void => undefined;

const mockApi: Partial<ElectronApiService> = {
  platform: 'linux',
  isWSL: false,
  onClaudeOutput: noop as never,
  onProcessStart: noop as never,
  onProcessEnd: noop as never,
  onComposeStart: noop as never,
  onComposeOutput: noop as never,
  onComposeEnd: noop as never,
  onOutboxFile: noop as never,
  onCloneStart: noop as never,
  onCloneOutput: noop as never,
  onCloneEnd: noop as never,
  onGitInfoChanged: noop as never,
  onConfigChanged: noop as never,
  onNotificationClick: noop as never,
  onAgentChanged: noop as never,
  onQueueChanged: noop as never,
  onQueueDispatched: noop as never,
  onTerminalData: noop as never,
  onTerminalExit: noop as never,
  onQuestionAsk: noop as never,
  onCardAnswered: noop as never,
  onDiffSnapshot: noop as never,
  onAgentsDetected: noop as never,
  onSkillRegistryChanged: noop as never,
  onMcpListChanged: noop as never,
  onSubAgentsChanged: noop as never,
  onKanbanChanged: noop as never,
  onAgentWake: noop as never,
  onSddNotification: noop as never,
  onRemoteControlStatus: noop as never,
  onRemoteSelectProject: noop as never,
  onRunModeChanged: noop as never,
  getRunModes: (() => Promise.resolve([])) as never,
  setRunModeRemote: (() => Promise.resolve()) as never,
};

const mockToast: Partial<ToastService> = { show: noop as never };

function msg(text: string): ChatMessage {
  return { id: `m-${text}`, role: 'user', text } as ChatMessage;
}

describe('AppStateService — forgetting projects', () => {
  let s: AppStateService;
  const saveChat = vi.fn(async () => true as const);
  const setConfig = vi.fn(async (patch: object) => ({ hasWorkspace: true, agentModels: {}, ...patch }));
  const loadChats = vi.fn(async () => ({ app: [msg('from B')] }));

  beforeEach(async () => {
    vi.clearAllMocks();
    await TestBed.configureTestingModule({
      imports: [TranslateModule.forRoot()],
      providers: [
        AppStateService,
        { provide: ElectronApiService, useValue: {
          ...mockApi, saveChat, setConfig, loadChats,
          loadActiveStats: async () => ({}), getPinned: async () => [], listProjects: async () => [],
        } },
        { provide: ToastService, useValue: mockToast },
      ],
    }).compileComponents();
    s = TestBed.inject(AppStateService);
    s.config.set({ workspaceRoot: '/a', agentModels: {} } as never);
  });

  it('a trashed project takes its chat and its pending save with it', () => {
    vi.useFakeTimers();
    s.addMessage('app', msg('one'));
    s.addMessage('app/sub', msg('two'));
    s.addMessage('apple', msg('three'));

    s.forgetProject('app');
    vi.advanceTimersByTime(1000);
    vi.useRealTimers();

    expect([...s.chats().keys()]).toEqual(['apple']);
    expect(saveChat).toHaveBeenCalledTimes(1);
  });

  it('saves what was pending, then shows only the new workspace', async () => {
    const order: string[] = [];
    saveChat.mockImplementation(async () => { order.push('save'); return true as const; });
    setConfig.mockImplementation(async (patch: object) => { order.push('switch'); return { hasWorkspace: true, agentModels: {}, ...patch }; });
    s.addMessage('app', msg('from A'));
    s.addMessage('only-a', msg('from A'));
    s.selectedProject.set('app');

    await s.setWorkspace('/b');

    expect(order.indexOf('save')).toBeLessThan(order.indexOf('switch'));
    expect([...s.chats().keys()]).toEqual(['app']);
    expect(s.chats().get('app')?.[0]?.text).toBe('from B');
    expect(s.selectedProject()).toBeNull();
  });

  it('after a rename the chat is read again under the new name, and the others are left alone', async () => {
    loadChats.mockResolvedValueOnce({ renamed: [msg('history')], other: [msg('stale on disk')] } as never);
    s.addMessage('app', msg('history'));
    s.addMessage('other', msg('live'));
    s.selectedProject.set('app');

    vi.spyOn(s, 'selectProject').mockImplementation((path) => s.selectedProject.set(path));

    await s.adoptMovedProject('app', 'renamed');

    expect([...s.chats().keys()].sort()).toEqual(['other', 'renamed']);
    expect(s.chats().get('other')?.[0]?.text).toBe('live');
    expect(s.chats().get('renamed')?.[0]?.text).toBe('history');
    expect(s.selectedProject()).toBe('renamed');
  });
});
