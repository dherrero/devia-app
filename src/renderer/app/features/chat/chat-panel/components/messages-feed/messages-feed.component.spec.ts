import { describe, it, expect, beforeEach, vi } from 'vitest';
import { TestBed, ComponentFixture } from '@angular/core/testing';
import { TranslateModule } from '@ngx-translate/core';
import { MessagesFeedComponent } from './messages-feed.component';
import { ChatScrollService } from '../../services/chat-scroll.service';
import { AppStateService } from '../../../../../core/services/app-state.service';
import { ElectronApiService } from '../../../../../core/services/electron-api.service';
import type { ChatMessage, ToolCallRecord } from '../../../../../../../shared/domain/chat';

// ChatScrollService is no longer providedIn:'root' — each ChatPanelComponent
// instance owns one. The feed spec creates MessagesFeedComponent in isolation,
// so we must supply the service at the module level here.

// MessageBubbleComponent is heavy; we don't need its rendering for the
// scaffolding tests. Use a NO_ERRORS_SCHEMA proxy by just trusting that
// Angular renders the host element — we assert on container classes and
// the empty-state, both of which are owned by the feed itself.

function makeMessage(over: Partial<ChatMessage> = {}): ChatMessage {
  return {
    id: 'm-1',
    role: 'user',
    text: 'hello',
    ...over,
  } as ChatMessage;
}

function makeQuestionTool(id: string): ToolCallRecord {
  return { id, name: 'AskUserQuestion', input: { question: 'Continuamos?' } };
}

describe('MessagesFeedComponent (HT-CH-03)', () => {
  let fixture: ComponentFixture<MessagesFeedComponent>;
  let scroll: ChatScrollService;

  beforeEach(async () => {
    await TestBed.configureTestingModule({
      imports: [MessagesFeedComponent, TranslateModule.forRoot()],
      providers: [
        ChatScrollService,
        { provide: AppStateService, useValue: {} },
        { provide: ElectronApiService, useValue: {} },
      ],
    }).compileComponents();
    fixture = TestBed.createComponent(MessagesFeedComponent);
    scroll = TestBed.inject(ChatScrollService);
    fixture.componentRef.setInput('messages', []);
    fixture.componentRef.setInput('stream', null);
    fixture.detectChanges();
  });

  function el(): HTMLElement {
    return fixture.nativeElement as HTMLElement;
  }

  it('renders the empty state when there are no messages and no stream', () => {
    const empty = el().querySelector('.ds-messages-feed__empty');
    expect(empty).not.toBeNull();
    expect(empty?.getAttribute('role')).toBe('status');
  });

  it('hides the empty state once a message is present', () => {
    fixture.componentRef.setInput('messages', [makeMessage()]);
    fixture.detectChanges();
    expect(el().querySelector('.ds-messages-feed__empty')).toBeNull();
  });

  it('hides the empty state when only a stream is in flight', () => {
    fixture.componentRef.setInput('stream', makeMessage({ id: 'stream', role: 'assistant' }));
    fixture.detectChanges();
    expect(el().querySelector('.ds-messages-feed__empty')).toBeNull();
  });

  it('registers its scroller with ChatScrollService on mount', () => {
    // The scroller is a div with the `.ds-messages-feed__scroll` class.
    const scroller = el().querySelector('.ds-messages-feed__scroll');
    expect(scroller).not.toBeNull();
    expect(scroll.container()).toBe(scroller);
  });

  it('unregisters the scroller when destroyed', () => {
    expect(scroll.container()).not.toBeNull();
    fixture.destroy();
    expect(scroll.container()).toBeNull();
  });

  // Full renderer chain for the error-bubble actions: a real system message
  // with errorClassification mounts the real MessageBubbleComponent →
  // DvErrorBubbleComponent, and a DOM click must surface through the feed's
  // outputs (the chat panel binds them to retryFromBubble/continueFromBubble).
  it('propagates continueRun from a clicked error-bubble continue action', () => {
    const spy = vi.fn();
    fixture.componentInstance.continueRun.subscribe(spy);
    fixture.componentRef.setInput('messages', [
      makeMessage({ role: 'system', errorClassification: 'crash', text: 'exit 1' }),
    ]);
    fixture.detectChanges();

    const btn = el().querySelector('.dv-error-continue') as HTMLButtonElement | null;
    expect(btn).not.toBeNull();
    btn?.click();
    expect(spy).toHaveBeenCalledOnce();
  });

  it('propagates retry from a clicked error-bubble retry action', () => {
    const spy = vi.fn();
    fixture.componentInstance.retry.subscribe(spy);
    fixture.componentRef.setInput('messages', [
      makeMessage({ role: 'system', errorClassification: 'crash', text: 'exit 1' }),
    ]);
    fixture.detectChanges();

    const btn = el().querySelector('.dv-error-retry') as HTMLButtonElement | null;
    expect(btn).not.toBeNull();
    btn?.click();
    expect(spy).toHaveBeenCalledOnce();
  });

  it('renders a handoff divider (not a bubble) for kind:handoff and bubbles for the rest (S-2 F3.2)', () => {
    fixture.componentRef.setInput('messages', [
      makeMessage({ id: 'u1' }),
      makeMessage({
        id: 'h1',
        role: 'assistant',
        kind: 'handoff',
        handoff: { fromAgentId: 'codex', toAgentId: 'claude' },
        text: 'resumen',
      }),
    ]);
    fixture.detectChanges();

    expect(el().querySelectorAll('ds-handoff-divider')).toHaveLength(1);
    expect(el().querySelectorAll('ds-message-bubble')).toHaveLength(1);
  });

  it('activates avatar motion only for the latest visible assistant message', () => {
    fixture.componentRef.setInput('messages', [
      makeMessage({
        id: 'a1',
        role: 'assistant',
        toolCalls: [makeQuestionTool('q1')],
      }),
      makeMessage({
        id: 'a2',
        role: 'assistant',
        toolCalls: [makeQuestionTool('q2')],
      }),
    ]);
    fixture.detectChanges();

    const avatars = Array.from(el().querySelectorAll('dv-chat-avatar'));
    expect(avatars).toHaveLength(2);
    expect(avatars[0]?.getAttribute('data-active')).toBe('false');
    expect(avatars[0]?.getAttribute('data-state')).toBe('idle');
    expect(avatars[1]?.getAttribute('data-active')).toBe('true');
    expect(avatars[1]?.getAttribute('data-state')).toBe('asking');
  });

  describe('pending question avatar (S-75)', () => {
    const question = { project: '/ws/p', toolUseId: 'q1', question: 'Which?' };

    it('does not draw a second Devia avatar for an in-flight bubble that holds only the question', () => {
      fixture.componentRef.setInput('stream', makeMessage({
        id: 'stream', role: 'assistant', text: '', streaming: true, toolCalls: [makeQuestionTool('q1')],
      }));
      fixture.componentRef.setInput('pendingQuestion', question);
      fixture.detectChanges();
      expect(el().querySelectorAll('dv-chat-avatar')).toHaveLength(1);
      expect(el().querySelectorAll('ds-message-bubble')).toHaveLength(0);
    });

    it('keeps the in-flight bubble when it has text of its own', () => {
      fixture.componentRef.setInput('stream', makeMessage({
        id: 'stream', role: 'assistant', text: 'Voy a preguntarte algo', streaming: true, toolCalls: [makeQuestionTool('q1')],
      }));
      fixture.componentRef.setInput('pendingQuestion', question);
      fixture.detectChanges();
      expect(el().querySelectorAll('ds-message-bubble')).toHaveLength(1);
    });
  });

  describe('orphaned cards (S-75)', () => {
    const orphan = {
      kind: 'pending_card', id: 'orphan-q1', callId: 'q1', tool: 'ask_user',
      input: { questions: [{ question: 'Which?', options: [{ label: 'main' }, { label: 'dev' }] }] },
      question: 'Which?', status: 'open', createdAt: 1,
    };

    it('draws them inside the feed, after the thread', () => {
      fixture.componentRef.setInput('messages', [makeMessage({ id: 'a', role: 'assistant', text: 'hola' })]);
      fixture.componentRef.setInput('orphans', [orphan]);
      fixture.componentRef.setInput('orphanProject', '/ws/p');
      fixture.detectChanges();
      const inner = el().querySelector('.ds-messages-feed__inner') as HTMLElement;
      expect(inner.querySelector('ds-orphan-card')).not.toBeNull();
      expect(inner.lastElementChild?.tagName.toLowerCase()).toBe('ds-orphan-card');
    });

    it('forwards the answer with the card it belongs to', () => {
      const spy = vi.fn();
      fixture.componentInstance.answerOrphan.subscribe(spy);
      fixture.componentRef.setInput('orphans', [orphan]);
      fixture.componentRef.setInput('orphanProject', '/ws/p');
      fixture.detectChanges();
      (el().querySelectorAll('.q-options .q-opt')[1] as HTMLButtonElement).click();
      expect(spy).toHaveBeenCalledWith({ callId: 'q1', answer: 'dev' });
    });
  });

  describe('cross-agent workers (S-56 T11)', () => {
    const workerMsg = (id: string): ChatMessage =>
      ({
        id,
        role: 'assistant',
        text: 'from a worker',
        worker: { id: 'W-1', parentKey: 'p', turnId: 't', taskId: 'T-1', role: 'implementer', agentId: 'pi', runKey: 'k', state: 'running' },
      }) as ChatMessage;

    it('draws the worker bubbles after the controller stream', () => {
      fixture.componentRef.setInput('stream', { id: 'stream-1', role: 'assistant', text: 'controller', streaming: true } as ChatMessage);
      fixture.componentRef.setInput('workerMessages', [workerMsg('w-1')]);
      fixture.detectChanges();

      const bubbles = [...el().querySelectorAll('ds-message-bubble')];
      expect(bubbles).toHaveLength(2);
      expect(bubbles[1]?.querySelector('.worker-head')).not.toBeNull();
      expect(bubbles[0]?.querySelector('.worker-head')).toBeNull();
    });

    it('is not the empty state while only a worker is talking', () => {
      fixture.componentRef.setInput('workerMessages', [workerMsg('w-1')]);
      fixture.detectChanges();
      expect(el().querySelector('.ds-messages-feed__empty')).toBeNull();
      expect(el().querySelectorAll('ds-message-bubble')).toHaveLength(1);
    });

    it('draws nothing extra when no worker is running', () => {
      fixture.componentRef.setInput('workerMessages', []);
      fixture.detectChanges();
      expect(el().querySelector('.worker-head')).toBeNull();
    });
  });

  describe('persisted step list (S-89)', () => {
    const todoMsg = (): ChatMessage =>
      ({
        id: 'todo-1',
        role: 'system',
        kind: 'todo',
        text: '0/1 · paso',
        todo: [{ id: 's1', text: 'paso', status: 'pending' }],
      }) as ChatMessage;

    it('draws the step card when the fixed panel has no steps (reopened session)', () => {
      fixture.componentRef.setInput('messages', [todoMsg()]);
      fixture.detectChanges();
      expect(el().querySelector('ds-ui-todo-card')).not.toBeNull();
    });

    it('hides the step card while the fixed panel shows the steps', () => {
      fixture.componentRef.setInput('messages', [todoMsg()]);
      fixture.componentRef.setInput('hideTodo', true);
      fixture.detectChanges();
      expect(el().querySelector('ds-ui-todo-card')).toBeNull();
    });
  });

  it('T-683: does not draw an empty finished assistant message, but keeps one with text', () => {
    fixture.componentRef.setInput('messages', [
      makeMessage({ id: 'u', role: 'user', text: 'hola' }),
      makeMessage({ id: 'a-empty', role: 'assistant', text: '' }),
      makeMessage({ id: 'a-text', role: 'assistant', text: 'respuesta' }),
    ]);
    fixture.detectChanges();
    const bubbles = (fixture.nativeElement as HTMLElement).querySelectorAll('ds-message-bubble');
    expect(bubbles.length).toBe(2);
  });
});
