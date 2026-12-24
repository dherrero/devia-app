/**
 * S-25 F2.3 — `devia_request_review` routing.
 *
 * The Cambios view IS the card for this tool, so the panel is what takes the
 * user there and hands the comments back to the agent blocked on the call.
 * The diff rendering itself is covered by `diff-viewer.component.spec.ts`.
 */
import { NO_ERRORS_SCHEMA, signal } from '@angular/core';
import { TestBed, type ComponentFixture } from '@angular/core/testing';
import { DialogService } from '@devia/ui';
import { TranslateModule } from '@ngx-translate/core';
import { of } from 'rxjs';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import type { UiToolRequestEvent } from '../../../../../shared/contracts/events';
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

const sendUiToolResult = vi.fn();
let emitUiTool: (e: UiToolRequestEvent) => void = () => undefined;

function createMockState() {
  const selectedProject = signal<string | null>('/ws/proj-a');
  return {
    _selectedProject: selectedProject,
    selectedProject,
    chats: signal(new Map<string, unknown[]>()),
    assistantStreams: signal(new Map()),
    workerMessagesFor: () => [],
    pendingQuestions: signal(new Map()),
    // S-75 — the panel draws orphaned cards; only the S-102 block adds any.
    orphanCards: signal(new Map<string, unknown[]>()),
    openOrphansFor(key: string): unknown[] {
      return this.orphanCards().get(key) ?? [];
    },
    answerOrphan: vi.fn().mockResolvedValue(true),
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
    // The view switches to Cambios, so the real diff viewer mounts.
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
  onUiToolRequest: (cb: (e: UiToolRequestEvent) => void) => {
    emitUiTool = cb;
  },
  sendUiToolResult,
  // S-70: the checkpoint state service subscribes on construction.
  onCheckpointSuggested: vi.fn(),
  onSessionReset: vi.fn(),
  onSessionsPruned: vi.fn(),
  decideCheckpoint: vi.fn().mockResolvedValue({ suggest: false, contextPercent: null }),
};

describe('ChatPanelComponent — request_review routing (S-25 F2.3)', () => {
  let fixture: ComponentFixture<ChatPanelComponent>;
  let comp: ChatPanelComponent;
  let state: ReturnType<typeof createMockState>;
  const toast = vi.fn();

  beforeEach(async () => {
    (globalThis as unknown as Record<string, unknown>)['IntersectionObserver'] =
      MockIntersectionObserver;
    sendUiToolResult.mockClear();
    toast.mockClear();
    state = createMockState();
    emitUiTool = () => undefined;

    await TestBed.configureTestingModule({
      imports: [ChatPanelComponent, TranslateModule.forRoot()],
      providers: [
        { provide: AppStateService, useValue: state },
        { provide: ElectronApiService, useValue: mockApi },
        { provide: ToastService, useValue: { show: toast } },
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

    fixture = TestBed.createComponent(ChatPanelComponent);
    comp = fixture.componentInstance;
    fixture.detectChanges();
  });

  function requestReview(over: Partial<UiToolRequestEvent> = {}): void {
    emitUiTool({
      project: '/ws/proj-a',
      callId: 'r1',
      tool: 'request_review',
      input: {},
      expectsAnswer: true,
      ...over,
    });
    fixture.detectChanges();
  }

  it('takes the user to the Cambios view when the agent asks for a review', () => {
    expect(comp.view()).toBe('chat');
    requestReview();

    expect(comp.view()).toBe('changes');
    expect(comp.pendingReview()?.callId).toBe('r1');
  });

  it('ignores a review aimed at another pane', () => {
    requestReview({ project: '/ws/other' });

    expect(comp.pendingReview()).toBeNull();
    expect(comp.view()).toBe('chat');
  });

  it('exposes the paths the tool asked to narrow to', () => {
    requestReview({ input: { paths: ['a.ts', 'b.ts'] } });

    expect(comp.pendingReviewPaths()).toEqual(['a.ts', 'b.ts']);
  });

  it('defaults to no narrowing when the tool sent no paths', () => {
    requestReview({ input: { intro: 'mira esto' } });

    expect(comp.pendingReviewPaths()).toEqual([]);
  });

  it('hands the built comments back to the blocked agent', () => {
    requestReview();
    comp.onReviewResolved('revisa: cambia X en a.ts:12');

    expect(sendUiToolResult).toHaveBeenCalledOnce();
    const [, callId, answer] = sendUiToolResult.mock.calls[0] as [string, string, string];
    expect(callId).toBe('r1');
    expect(answer).toContain('revisa: cambia X en a.ts:12');
  });

  it('resolves a cancelled review as neutral, never as an error', () => {
    requestReview();
    comp.onReviewResolved(null);

    const [, , answer] = sendUiToolResult.mock.calls[0] as [string, string, string];
    expect(answer).toContain('without leaving comments');
    expect(answer).not.toContain('Error');
  });

  it('does nothing when there is no live review to resolve', () => {
    comp.onReviewResolved('algo');

    expect(sendUiToolResult).not.toHaveBeenCalled();
  });

  it('drops the request once resolved, so the panel leaves tool mode', () => {
    requestReview();
    comp.onReviewResolved(null);
    fixture.detectChanges();

    expect(comp.pendingReview()).toBeNull();
  });

  describe('orphaned review (S-102)', () => {
    function openOrphanReview(): void {
      state.orphanCards.set(
        new Map([
          [
            '/ws/proj-a',
            [{ kind: 'pending_card', id: 'orphan-r9', callId: 'r9', tool: 'request_review', input: { paths: ['a.ts'] }, question: 'Mira', status: 'open', createdAt: 1 }],
          ],
        ]),
      );
      comp.onOpenOrphanReview('r9');
      fixture.detectChanges();
    }

    it('opens Cambios as a review narrowed to the paths of the card', () => {
      openOrphanReview();

      expect(comp.view()).toBe('changes');
      expect(comp.pendingReview()?.callId).toBe('r9');
      expect(comp.pendingReviewPaths()).toEqual(['a.ts']);
    });

    it('sends the comments as the answer of the orphan, not as a tool result', () => {
      openOrphanReview();
      comp.onReviewResolved('revisa x');

      expect(state.answerOrphan).toHaveBeenCalledOnce();
      const [key, callId, answer] = state.answerOrphan.mock.calls[0] as [string, string, string];
      expect([key, callId]).toEqual(['/ws/proj-a', 'r9']);
      expect(answer).toContain('revisa x');
      expect(sendUiToolResult).not.toHaveBeenCalled();
      expect(comp.pendingReview()).toBeNull();
    });

    it('keeps the card when the view is closed without comments', () => {
      openOrphanReview();
      comp.onReviewResolved(null);

      expect(state.answerOrphan).not.toHaveBeenCalled();
      expect(comp.pendingReview()).toBeNull();
      expect(state.openOrphansFor('/ws/proj-a')).toHaveLength(1);
    });

    it('keeps the card and says so when there is nothing left to review', () => {
      openOrphanReview();
      comp.onNothingToReview();

      expect(state.answerOrphan).not.toHaveBeenCalled();
      expect(sendUiToolResult).not.toHaveBeenCalled();
      expect(toast).toHaveBeenCalledWith('orphan_card.review_nothing', { kind: 'info' });
      expect(comp.view()).toBe('chat');
      expect(state.openOrphansFor('/ws/proj-a')).toHaveLength(1);
    });

    it('does not lose the comments when the session is busy', async () => {
      state.answerOrphan.mockResolvedValueOnce(false);
      state.isRunning = () => true;
      openOrphanReview();
      comp.onReviewResolved('revisa x');
      await fixture.whenStable();

      expect(comp.draft()).toBe('revisa x');
      expect(toast).toHaveBeenCalledWith('orphan_card.busy', { kind: 'info' });
    });

    it('does not drag the user back to Cambios after they leave it', () => {
      openOrphanReview();
      comp.view.set('chat');
      fixture.detectChanges();
      emitUiTool({ project: '/ws/other', callId: 'z', tool: 'confirm', input: { action: 'x' }, expectsAnswer: true });
      fixture.detectChanges();

      expect(comp.view()).toBe('chat');
      expect(comp.pendingReview()).toBeNull();
    });

    it('does not drag the user back during a live review either', () => {
      requestReview();
      comp.view.set('chat');
      fixture.detectChanges();
      emitUiTool({ project: '/ws/other', callId: 'z', tool: 'confirm', input: { action: 'x' }, expectsAnswer: true });
      fixture.detectChanges();

      expect(comp.view()).toBe('chat');
    });

    it('a live review replaces the orphan one with a freshly loaded diff', () => {
      openOrphanReview();
      const before = (fixture.nativeElement as HTMLElement).querySelector('ds-diff-viewer');
      requestReview();
      const after = (fixture.nativeElement as HTMLElement).querySelector('ds-diff-viewer');

      expect(comp.pendingReview()?.callId).toBe('r1');
      expect(after).not.toBe(before);

      comp.onReviewResolved(null);
      fixture.detectChanges();
      expect(comp.pendingReview()).toBeNull();
    });

    it('adds the comments after what was already typed when the session is busy', async () => {
      state.answerOrphan.mockResolvedValueOnce(false);
      openOrphanReview();
      comp.draft.set('a medias');
      comp.onReviewResolved('revisa x');
      await fixture.whenStable();

      expect(comp.draft()).toBe('a medias\n\nrevisa x');
    });
  });
});
