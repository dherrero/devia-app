import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { TranslateModule, TranslateService } from '@ngx-translate/core';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import type { UiToolRequestEvent } from '../../../../../shared/contracts/events';
import { AppStateService } from '../../../core/services/app-state.service';
import { ElectronApiService } from '../../../core/services/electron-api.service';
import { UiToolHostComponent, type UiFollowUpRun } from './ui-tool-host.component';
import { UiToolsService } from './ui-tools.service';

let emit: (e: UiToolRequestEvent) => void = () => undefined;
const sendUiToolResult = vi.fn();
const appendPlanMessage = vi.fn();
const decideCheckpoint = vi.fn<(project: string) => Promise<{ suggest: boolean; contextPercent: number | null }>>();

const PLAN = { title: 'Refactor', plan: '1. Uno', filesTouched: ['a.ts'] };

function planRequest(): UiToolRequestEvent {
  return {
    project: 'proj-a',
    callId: 'p1',
    tool: 'plan_approve',
    input: PLAN,
    expectsAnswer: true,
  };
}

async function mount(opts: { project?: string } = {}): Promise<{
  el: HTMLElement;
  followUps: UiFollowUpRun[];
  detect: () => void;
}> {
  const fixture = TestBed.createComponent(UiToolHostComponent);
  const followUps: UiFollowUpRun[] = [];
  fixture.componentRef.setInput('sessionKey', 'proj-a');
  if (opts.project !== undefined) fixture.componentRef.setInput('project', opts.project);
  fixture.componentInstance.followUp.subscribe((f) => followUps.push(f));
  await fixture.whenStable();
  fixture.detectChanges();
  return {
    el: fixture.nativeElement as HTMLElement,
    followUps,
    detect: () => fixture.detectChanges(),
  };
}

function buttonByText(el: HTMLElement, text: string): HTMLButtonElement {
  const match = [...el.querySelectorAll('button')].find((b) =>
    (b.textContent ?? '').includes(text),
  );
  if (!match) throw new Error(`no button matching "${text}"`);
  return match as HTMLButtonElement;
}

describe('UiToolHostComponent (S-25 F2.0/F2.2)', () => {
  beforeEach(() => {
    sendUiToolResult.mockClear();
    appendPlanMessage.mockClear();
    decideCheckpoint.mockReset();
    decideCheckpoint.mockResolvedValue({ suggest: false, contextPercent: null });
    TestBed.configureTestingModule({
      imports: [UiToolHostComponent, TranslateModule.forRoot()],
      providers: [
        UiToolsService,
        {
          provide: AppStateService,
          useValue: {
            appendPlanMessage,
            upsertTodoMessage: vi.fn(),
            runningPaths: signal<ReadonlySet<string>>(new Set()),
          },
        },
        {
          provide: ElectronApiService,
          useValue: {
            onCardAnswered: () => undefined,
            onUiToolRequest: (cb: (e: UiToolRequestEvent) => void) => {
              emit = cb;
            },
            sendUiToolResult,
            decideCheckpoint,
          },
        },
      ],
    });
    TestBed.inject(UiToolsService);
  });

  it('renders nothing when the pane has no live request', async () => {
    const { el } = await mount();
    expect(el.querySelector('.dsm-ui-tools')).toBeNull();
  });

  it('only renders requests belonging to its own session', async () => {
    const { el, detect } = await mount();
    emit({ ...planRequest(), project: 'other-pane' });
    detect();

    expect(el.querySelector('ds-ui-plan-card')).toBeNull();
  });

  it('resolves the tool with the rendered decision text', async () => {
    const { el, detect } = await mount();
    emit(planRequest());
    detect();
    buttonByText(el, 'approve_ask').click();

    expect(sendUiToolResult).toHaveBeenCalledOnce();
    const [, callId, answer] = sendUiToolResult.mock.calls[0] as [string, string, string];
    expect(callId).toBe('p1');
    expect(answer).toContain('APPROVED');
  });

  it('emits no follow-up when the user keeps planning', async () => {
    const { el, followUps, detect } = await mount();
    emit(planRequest());
    detect();
    buttonByText(el, 'keep_planning').click();
    detect();
    buttonByText(el, 'send_keep_planning').click();

    expect(followUps).toEqual([]);
    const answer = (sendUiToolResult.mock.calls[0] as [string, string, string])[2];
    expect(answer).toContain('KEEP PLANNING');
  });

  it('on accept-and-ask it resolves FIRST and then asks for the follow-up run', async () => {
    const { el, followUps, detect } = await mount();
    const translate = TestBed.inject(TranslateService);
    translate.setTranslation('es', { app_state: { plan_run: 'Ejecuta: {{title}}' } });
    translate.use('es');
    emit(planRequest());
    detect();
    buttonByText(el, 'approve_ask').click();

    // Order matters: the agent is blocked on the tool, and the queued follow-up
    // can only dispatch once its turn ends.
    expect(sendUiToolResult).toHaveBeenCalledOnce();
    expect(followUps).toHaveLength(1);
    expect(followUps[0]?.mode).toBe('apply');
    // The plan travels inlined, so the next run does not depend on the agent
    // remembering what it proposed.
    expect(followUps[0]?.prompt).toContain('1. Uno');
    expect(followUps[0]?.prompt).toContain('a.ts');
    expect(followUps[0]?.displayText).toBe('Ejecuta: Refactor');
  });

  it('on accept-without-asking it queues the follow-up in apply-yolo mode', async () => {
    const { el, followUps, detect } = await mount();
    emit(planRequest());
    detect();
    buttonByText(el, 'approve_yolo').click();

    expect(followUps).toHaveLength(1);
    expect(followUps[0]?.mode).toBe('apply-yolo');
    expect(followUps[0]?.prompt).toContain('without permission prompts');
    expect(followUps[0]?.prompt).toContain('1. Uno');
    const answer = (sendUiToolResult.mock.calls[0] as [string, string, string])[2];
    expect(answer).toContain('(yolo)');
  });

  it('tells the agent to end its turn rather than to keep editing', async () => {
    const { el, detect } = await mount();
    emit(planRequest());
    detect();
    buttonByText(el, 'approve_ask').click();

    const answer = (sendUiToolResult.mock.calls[0] as [string, string, string])[2];
    expect(answer).toContain('End your turn');
  });

  it('drops the card once resolved', async () => {
    const { el, detect } = await mount();
    emit(planRequest());
    detect();
    buttonByText(el, 'approve_ask').click();
    detect();

    expect(el.querySelector('ds-ui-plan-card')).toBeNull();
  });

  // S-28 T-337
  describe('the decided plan stays in the thread', () => {
    it('records an approval with the proposed plan', async () => {
      const { el, detect } = await mount();
      emit(planRequest());
      detect();
      buttonByText(el, 'approve_ask').click();

      expect(appendPlanMessage).toHaveBeenCalledOnce();
      const [key, record] = appendPlanMessage.mock.calls[0] as [string, Record<string, unknown>];
      expect(key).toBe('proj-a');
      expect(record).toMatchObject({ title: 'Refactor', plan: '1. Uno', decision: 'approve_and_run' });
    });

    it('records it BEFORE asking for the follow-up, so the thread reads in order', async () => {
      const order: string[] = [];
      appendPlanMessage.mockImplementation(() => order.push('plan'));
      const fixture = await mount();
      fixture.followUps.push = ((f: UiFollowUpRun) => {
        order.push('follow-up');
        return Array.prototype.push.call(fixture.followUps, f);
      }) as typeof fixture.followUps.push;
      emit(planRequest());
      fixture.detect();
      buttonByText(fixture.el, 'approve_ask').click();

      expect(order).toEqual(['plan', 'follow-up']);
    });

    it('records keep-planning with its comment', async () => {
      const { el, detect } = await mount();
      emit(planRequest());
      detect();
      buttonByText(el, 'keep_planning').click();
      detect();
      const textarea = el.querySelector('textarea') as HTMLTextAreaElement;
      textarea.value = 'falta el test';
      textarea.dispatchEvent(new Event('input'));
      detect();
      buttonByText(el, 'send_keep_planning').click();

      const record = appendPlanMessage.mock.calls[0]?.[1] as Record<string, unknown>;
      expect(record).toMatchObject({ decision: 'keep_planning', comment: 'falta el test' });
    });
  });

  // S-28 T-339
  describe('the execution panel', () => {
    function todo(items: { id: string; text: string; status: string }[], callId = 't1'): UiToolRequestEvent {
      return { project: 'proj-a', callId, tool: 'todo', input: { items }, expectsAnswer: false };
    }
    function confirm(callId = 'c1'): UiToolRequestEvent {
      return { project: 'proj-a', callId, tool: 'confirm', input: { action: 'rm -rf dist' }, expectsAnswer: true };
    }
    const STEPS = [
      { id: 's1', text: 'Uno', status: 'done' },
      { id: 's2', text: 'Dos', status: 'in_progress' },
      { id: 's3', text: 'Tres', status: 'pending' },
    ];

    it('a step list shows as a collapsed stepper, not as a card', async () => {
      const { el, detect } = await mount();
      emit(todo(STEPS));
      detect();

      expect(el.querySelector('dv-stepper')).not.toBeNull();
      expect(el.querySelector('ds-ui-todo-card')).toBeNull();
      expect(el.querySelector('.dv-stepper__list')).toBeNull();
    });

    it('a waiting plan is the only thing shown', async () => {
      const { el, detect } = await mount();
      emit(todo(STEPS));
      emit(planRequest());
      detect();

      expect(el.querySelector('ds-ui-plan-card')).not.toBeNull();
      expect(el.querySelector('dv-stepper')).toBeNull();
    });

    it('opens by itself and draws the card INSIDE the current step', async () => {
      const { el, detect } = await mount();
      emit(todo(STEPS));
      detect();
      emit(confirm());
      detect();
      detect();

      const card = el.querySelector('ds-ui-confirm-card');
      expect(card).not.toBeNull();
      expect(card?.closest('.dv-stepper__step--active')?.textContent).toContain('Dos');
    });

    it('once answered, the card becomes a note on its step and the panel folds back', async () => {
      const { el, detect } = await mount();
      emit(todo(STEPS));
      detect();
      emit(confirm());
      detect();
      detect();
      buttonByText(el, 'ui_tools.confirm.yes').click();
      detect();
      detect();

      expect(el.querySelector('ds-ui-confirm-card')).toBeNull();
      expect(el.querySelector('.dv-stepper__list')).toBeNull();
      // Re-open by hand: the note is under the step it was answered in.
      (el.querySelector('.dv-stepper__toggle') as HTMLButtonElement).click();
      detect();
      const active = el.querySelector('.dv-stepper__step--active');
      expect(active?.textContent).toContain('ui_tools.panel.note_confirmed');
    });

    it('with no plan running a card shows on its own', async () => {
      const { el, detect } = await mount();
      emit(confirm());
      detect();

      expect(el.querySelector('ds-ui-confirm-card')).not.toBeNull();
      expect(el.querySelector('dv-stepper')).toBeNull();
    });

    it('with every step done a late card still shows, outside the steps', async () => {
      const { el, detect } = await mount();
      emit(todo(STEPS.map((st) => ({ ...st, status: 'done' }))));
      detect();
      emit(confirm());
      detect();
      detect();

      const card = el.querySelector('ds-ui-confirm-card');
      expect(card).not.toBeNull();
      expect(card?.closest('.dv-stepper__step')).toBeNull();
    });
  });

  // S-56 T9
  describe('devia_assign_agents', () => {
    const assign = (callId = 'a1'): UiToolRequestEvent => ({
      project: 'proj-a',
      callId,
      tool: 'assign_agents',
      input: {
        roles: ['implementer', 'reviewer'],
        options: [
          { key: 'a', agentId: 'main' },
          { key: 'b', agentId: 'pi' },
        ],
        mainAgentId: 'claude',
      },
      expectsAnswer: true,
    });

    it('shows the assignment card on its own, in plan mode with no step list', async () => {
      const { el, detect } = await mount();
      emit(assign());
      detect();
      expect(el.querySelector('ds-ui-assign-card')).not.toBeNull();
    });

    it('answers the agent with the numbered reply and drops the card', async () => {
      const { el, detect } = await mount();
      emit(assign());
      detect();
      const [implementer] = [...el.querySelectorAll('select')] as HTMLSelectElement[];
      (implementer as HTMLSelectElement).value = 'b';
      (implementer as HTMLSelectElement).dispatchEvent(new Event('change'));
      (el.querySelector('dv-button[data-assign-confirm] button') as HTMLButtonElement).click();
      detect();

      expect(sendUiToolResult).toHaveBeenCalledWith('proj-a', 'a1', '1. b\n2. a');
      expect(el.querySelector('ds-ui-assign-card')).toBeNull();
    });
  });
});

// S-70
describe('UiToolHostComponent - fresh session option', () => {
  beforeEach(() => {
    sendUiToolResult.mockClear();
    appendPlanMessage.mockClear();
    decideCheckpoint.mockReset();
    TestBed.configureTestingModule({
      imports: [UiToolHostComponent, TranslateModule.forRoot()],
      providers: [
        UiToolsService,
        { provide: AppStateService, useValue: { appendPlanMessage, upsertTodoMessage: vi.fn(), runningPaths: signal<ReadonlySet<string>>(new Set()) } },
        {
          provide: ElectronApiService,
          useValue: { onCardAnswered: () => undefined, onUiToolRequest: (cb: (e: UiToolRequestEvent) => void) => { emit = cb; }, sendUiToolResult, decideCheckpoint },
        },
      ],
    });
    TestBed.inject(UiToolsService);
  });

  const checkbox = (el: HTMLElement): HTMLInputElement | null => el.querySelector('.dsm-plan__fresh input[type="checkbox"]');
  const settle = async (): Promise<void> => {
    await new Promise((r) => setTimeout(r, 0));
  };

  it('asks main once per plan, with the project, and offers the option when it says yes', async () => {
    decideCheckpoint.mockResolvedValue({ suggest: true, contextPercent: 63 });
    const { el, detect } = await mount({ project: 'proj-a' });
    emit(planRequest());
    detect();
    await settle();
    detect();
    expect(decideCheckpoint).toHaveBeenCalledTimes(1);
    expect(decideCheckpoint).toHaveBeenCalledWith('proj-a');
    expect(checkbox(el)).not.toBeNull();
  });

  it('ticking it makes the follow-up carry freshSession, with the very same prompt, mode and text', async () => {
    decideCheckpoint.mockResolvedValue({ suggest: true, contextPercent: 63 });
    const plain = await mount({ project: 'proj-a' });
    emit(planRequest());
    plain.detect();
    await settle();
    plain.detect();
    buttonByText(plain.el, 'approve_ask').click();
    const baseline = plain.followUps[0] as UiFollowUpRun;

    TestBed.resetTestingModule();
    TestBed.configureTestingModule({
      imports: [UiToolHostComponent, TranslateModule.forRoot()],
      providers: [
        UiToolsService,
        { provide: AppStateService, useValue: { appendPlanMessage, upsertTodoMessage: vi.fn(), runningPaths: signal<ReadonlySet<string>>(new Set()) } },
        { provide: ElectronApiService, useValue: { onCardAnswered: () => undefined, onUiToolRequest: (cb: (e: UiToolRequestEvent) => void) => { emit = cb; }, sendUiToolResult, decideCheckpoint } },
      ],
    });
    TestBed.inject(UiToolsService);
    const fresh = await mount({ project: 'proj-a' });
    emit(planRequest());
    fresh.detect();
    await settle();
    fresh.detect();
    checkbox(fresh.el)?.click();
    fresh.detect();
    buttonByText(fresh.el, 'approve_ask').click();

    expect(fresh.followUps).toHaveLength(1);
    expect(fresh.followUps[0]).toEqual({ ...baseline, freshSession: true });
  });

  it('does not offer it, and the follow-up has no freshSession key, when main says no, fails or hangs', async () => {
    for (const answer of [
      () => Promise.resolve({ suggest: false, contextPercent: 10 }),
      () => Promise.reject(new Error('ipc')),
      () => new Promise<never>(() => undefined),
    ]) {
      decideCheckpoint.mockReset();
      decideCheckpoint.mockImplementation(answer);
      TestBed.resetTestingModule();
      TestBed.configureTestingModule({
        imports: [UiToolHostComponent, TranslateModule.forRoot()],
        providers: [
          UiToolsService,
          { provide: AppStateService, useValue: { appendPlanMessage, upsertTodoMessage: vi.fn(), runningPaths: signal<ReadonlySet<string>>(new Set()) } },
          { provide: ElectronApiService, useValue: { onCardAnswered: () => undefined, onUiToolRequest: (cb: (e: UiToolRequestEvent) => void) => { emit = cb; }, sendUiToolResult, decideCheckpoint } },
        ],
      });
      TestBed.inject(UiToolsService);
      const t = await mount({ project: 'proj-a' });
      emit(planRequest());
      t.detect();
      await settle();
      t.detect();
      expect(checkbox(t.el)).toBeNull();
      buttonByText(t.el, 'approve_ask').click();
      expect('freshSession' in (t.followUps[0] as object)).toBe(false);
    }
  });

  it('does not ask without a project', async () => {
    const { detect } = await mount();
    emit(planRequest());
    detect();
    await settle();
    expect(decideCheckpoint).not.toHaveBeenCalled();
  });

  describe('devia_wait countdown card (S-59)', () => {
    const waitRequest = (): UiToolRequestEvent => ({
      project: 'proj-a',
      callId: 'w1',
      tool: 'wait',
      input: { seconds: 600 },
      expectsAnswer: true,
    });

    it('a wait nobody was watching never becomes an orphaned card', () => {
      const service = TestBed.inject(UiToolsService);
      emit(waitRequest());
      expect(service.takeForOrphaning('proj-a')).toEqual([]);
      emit({ project: 'proj-a', callId: 'c1', tool: 'confirm', input: { action: 'rm x' }, expectsAnswer: true });
      expect(service.takeForOrphaning('proj-a').map((c) => c.tool)).toEqual(['confirm']);
    });

    it('draws the countdown for a wait', async () => {
      const t = await mount();
      emit(waitRequest());
      t.detect();
      expect(t.el.querySelector('ds-ui-wait-card')).not.toBeNull();
    });

    it('Cancel answers the agent once and removes the card', async () => {
      const t = await mount();
      emit(waitRequest());
      t.detect();
      (t.el.querySelector('[data-testid="wait-cancel"] button') as HTMLButtonElement).click();
      t.detect();
      expect(sendUiToolResult).toHaveBeenCalledTimes(1);
      expect(sendUiToolResult).toHaveBeenCalledWith('proj-a', 'w1', 'cancel');
      expect(t.el.querySelector('ds-ui-wait-card')).toBeNull();
    });

    it('when the countdown ends the card goes away without answering', async () => {
      vi.useFakeTimers();
      try {
        const t = await mount();
        emit({ ...waitRequest(), input: { seconds: 2 } });
        t.detect();
        vi.advanceTimersByTime(3_000);
        t.detect();
        expect(t.el.querySelector('ds-ui-wait-card')).toBeNull();
        expect(sendUiToolResult).not.toHaveBeenCalled();
      } finally {
        vi.useRealTimers();
      }
    });
  });
});
