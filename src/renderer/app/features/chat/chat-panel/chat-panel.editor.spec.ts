/**
 * S-78 — the Editor view: opening a file from the tree takes the user there,
 * closing the last file brings them back to the chat, and a freshly mounted
 * panel never jumps to the editor because of an earlier open.
 */
import { NO_ERRORS_SCHEMA, signal } from '@angular/core';
import { TestBed, type ComponentFixture } from '@angular/core/testing';
import { DialogService } from '@devia/ui';
import { TranslateModule } from '@ngx-translate/core';
import { of } from 'rxjs';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { EditorTabsService } from '../../file-editor/editor-tabs.service';
import { AppStateService } from '../../../core/services/app-state.service';
import { ElectronApiService } from '../../../core/services/electron-api.service';
import { ToastService } from '../../../core/services/toast.service';
import { ChatPanelComponent } from './chat-panel.component';
import { PendingAttachmentsService } from './services/pending-attachments.service';
import { ChatScrollService } from './services/chat-scroll.service';

// jsdom has no IntersectionObserver; the feed only needs the calls to exist.
class MockIntersectionObserver {
  observe(): void {
    /* no-op */
  }
  unobserve(): void {
    /* no-op */
  }
  disconnect(): void {
    /* no-op */
  }
}

function createMockState() {
  const selectedProject = signal<string | null>('/ws/proj-a');
  return {
    selectedProject,
    chats: signal(new Map<string, unknown[]>()),
    assistantStreams: signal(new Map()),
    workerMessagesFor: () => [],
    pendingQuestions: signal(new Map()),
    orphanCards: signal(new Map()),
    openOrphansFor: () => [],
    hasResumableSession: () => true,
    queue: signal(new Map()),
    gitInfo: signal(null),
    workdir: signal<string | null>('/ws/proj-a'),
    config: signal<{ workspaceRoot?: string } | null>(null),
    runningPaths: signal(new Set<string>()),
    autoResumes: signal(new Map<string, number>()),
    focusedDiffFile: signal(null),
    splitActive: signal(false),
    reviewComments: signal(new Map()),
    isRunning: () => false,
    runMode: () => 'apply' as const,
    setRunMode: vi.fn(),
    messagesFor: () => [],
    streamFor: () => null,
    pendingQuestionFor: () => null,
    queueFor: () => ({ items: [], paused: false }),
    isUnisolatedAcknowledged: () => true,
    acknowledgeUnisolated: vi.fn(),
    storeLastPrompt: vi.fn(),
    addMessage: vi.fn(),
    lastPromptFor: () => '',
    composerInjection: () => null,
    clearComposerInjection: vi.fn(),
    answerQuestion: vi.fn().mockResolvedValue(undefined),
    registerSessionPersistence: vi.fn(),
    unregisterSessionPersistence: vi.fn(),
    resetSessionLocal: vi.fn().mockResolvedValue(undefined),
    retryLastPrompt: vi.fn(),
    reconcileReviewComments: () => 0,
    getReviewComments: () => [],
    reviewCommentCount: () => 0,
    clearReviewComments: vi.fn(),
    setComposerDraft: vi.fn(),
  };
}

function createMockAttachments() {
  const items = signal<unknown[]>([]);
  return {
    items: items.asReadonly(),
    get hasAny() {
      return items().length > 0;
    },
    drain: vi.fn(() => []),
    restore: vi.fn(),
    disposePreviews: vi.fn(),
  };
}

const mockApi = {
  platform: 'linux' as const,
  isWSL: false,
  sendInstruction: vi.fn().mockResolvedValue(undefined),
  stopProject: vi.fn(),
  resetSession: vi.fn().mockResolvedValue(undefined),
  saveChat: vi.fn().mockResolvedValue(undefined),
  listSessions: vi.fn().mockResolvedValue([]),
  listQueue: vi.fn().mockResolvedValue({ items: [], paused: false }),
  setConfig: vi.fn().mockResolvedValue({}),
  getGitDiff: vi.fn().mockResolvedValue({ hasChanges: false, files: [] }),
  getGitInfo: vi.fn().mockResolvedValue(null),
  onCardAnswered: () => undefined,
  onUiToolRequest: () => undefined,
  sendUiToolResult: vi.fn(),
  onCheckpointSuggested: vi.fn(),
  onSessionReset: vi.fn(),
  onSessionsPruned: vi.fn(),
  decideCheckpoint: vi.fn().mockResolvedValue({ suggest: false, contextPercent: null }),
  readFile: vi.fn().mockResolvedValue({ ok: true, content: 'x', mtimeMs: 1 }),
  writeFile: vi.fn(),
};

describe('ChatPanelComponent — editor view (S-78)', () => {
  let fixture: ComponentFixture<ChatPanelComponent>;
  let comp: ChatPanelComponent;
  let tabs: EditorTabsService;

  async function configure(): Promise<void> {
    (globalThis as unknown as Record<string, unknown>)['IntersectionObserver'] =
      MockIntersectionObserver;
    await TestBed.configureTestingModule({
      imports: [ChatPanelComponent, TranslateModule.forRoot()],
      providers: [
        { provide: AppStateService, useValue: createMockState() },
        { provide: ElectronApiService, useValue: mockApi },
        { provide: ToastService, useValue: { show: vi.fn() } },
        { provide: DialogService, useValue: { confirm: vi.fn(() => of(true)) } },
      ],
      schemas: [NO_ERRORS_SCHEMA],
    })
      .overrideComponent(ChatPanelComponent, {
        set: {
          providers: [
            { provide: PendingAttachmentsService, useValue: createMockAttachments() },
            ChatScrollService,
          ],
        },
      })
      .compileComponents();
    tabs = TestBed.inject(EditorTabsService);
  }

  function mount(): void {
    fixture = TestBed.createComponent(ChatPanelComponent);
    comp = fixture.componentInstance;
    fixture.detectChanges();
  }

  beforeEach(async () => {
    TestBed.resetTestingModule();
    await configure();
  });

  it('opening a file switches the panel to the editor view', async () => {
    mount();
    expect(comp.view()).toBe('chat');

    await tabs.open('/ws/proj-a', 'src/a.ts');
    fixture.detectChanges();

    expect(comp.view()).toBe('editor');
    expect(comp.editorCount()).toBe(1);
  });

  it('opening an already open file also brings the user back to the editor', async () => {
    mount();
    await tabs.open('/ws/proj-a', 'src/a.ts');
    fixture.detectChanges();
    comp.view.set('chat');

    await tabs.open('/ws/proj-a', 'src/a.ts');
    fixture.detectChanges();

    expect(comp.view()).toBe('editor');
  });

  it('a panel mounted after an earlier open stays on the chat', async () => {
    await tabs.open('/ws/proj-a', 'src/a.ts');

    mount();

    expect(comp.view()).toBe('chat');
    expect(comp.editorCount()).toBe(1);
  });

  it('closing the last open file in the editor view goes back to the chat', async () => {
    mount();
    await tabs.open('/ws/proj-a', 'src/a.ts');
    fixture.detectChanges();
    expect(comp.view()).toBe('editor');

    tabs.close('/ws/proj-a', 'src/a.ts');
    fixture.detectChanges();

    expect(comp.view()).toBe('chat');
  });
});
