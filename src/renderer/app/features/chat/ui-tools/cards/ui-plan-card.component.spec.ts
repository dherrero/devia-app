import { TestBed } from '@angular/core/testing';
import { TranslateModule } from '@ngx-translate/core';
import { beforeEach, describe, expect, it } from 'vitest';

import type { PlanApproveResult } from '../../../../../../shared/domain/ui-tools';
import { UiPlanCardComponent } from './ui-plan-card.component';

const PLAN = { title: 'Refactor del runner', plan: '1. Uno\n2. Dos', risks: 'Puede romper X' };

async function render(input: unknown, opts: { freshOffered?: boolean } = {}): Promise<{
  el: HTMLElement;
  decisions: PlanApproveResult[];
  detect: () => void;
}> {
  const fixture = TestBed.createComponent(UiPlanCardComponent);
  const decisions: PlanApproveResult[] = [];
  fixture.componentRef.setInput('input', input);
  fixture.componentRef.setInput('callId', 'c1');
  if (opts.freshOffered !== undefined) fixture.componentRef.setInput('freshOffered', opts.freshOffered);
  fixture.componentInstance.decided.subscribe((d) => decisions.push(d));
  await fixture.whenStable();
  fixture.detectChanges();
  return {
    el: fixture.nativeElement as HTMLElement,
    decisions,
    detect: () => fixture.detectChanges(),
  };
}

function buttonByText(el: HTMLElement, text: string): HTMLButtonElement {
  const match = [...el.querySelectorAll('button')].find((b) =>
    (b.textContent ?? '').includes(text),
  );
  if (!match) throw new Error(`no button matching "${text}" in: ${el.textContent}`);
  return match as HTMLButtonElement;
}

describe('UiPlanCardComponent (S-25 F2.2)', () => {
  beforeEach(() => {
    TestBed.configureTestingModule({ imports: [UiPlanCardComponent, TranslateModule.forRoot()] });
  });

  it('renders the title, the body slot and the risks', async () => {
    const { el } = await render(PLAN);

    expect(el.textContent).toContain('Refactor del runner');
    expect(el.textContent).toContain('Puede romper X');
    // The body goes through MarkdownRendererService, which reads `marked` /
    // `DOMPurify` off `globalThis`; neither is loaded in jsdom, so it takes the
    // documented plain-text fallback (UC-FIX-016) and renders nothing here.
    // Asserting the slot exists is all this environment can honestly check.
    expect(el.querySelector('.dsm-plan__body')).not.toBeNull();
  });

  it('offers exactly keep planning, accept-and-ask and accept-without-asking', async () => {
    const { el } = await render(PLAN);

    const labels = [...el.querySelectorAll('button')].map((b) => (b.textContent ?? '').trim());
    expect(labels).toEqual([
      'ui_tools.plan.keep_planning',
      'ui_tools.plan.approve_ask',
      'ui_tools.plan.approve_yolo',
    ]);
  });

  it('emits approve_and_run (apply mode, asks before acting)', async () => {
    const { el, decisions } = await render(PLAN);
    buttonByText(el, 'approve_ask').click();

    expect(decisions).toEqual([{ decision: 'approve_and_run' }]);
  });

  it('emits approve_and_run_yolo as a distinct decision', async () => {
    const { el, decisions } = await render(PLAN);
    buttonByText(el, 'approve_yolo').click();

    expect(decisions).toEqual([{ decision: 'approve_and_run_yolo' }]);
  });

  it('lets the user keep planning with no comment at all', async () => {
    const { el, decisions, detect } = await render(PLAN);
    buttonByText(el, 'keep_planning').click();
    detect();
    buttonByText(el, 'send_keep_planning').click();

    expect(decisions).toEqual([{ decision: 'keep_planning' }]);
  });

  it('emits keep_planning with the trimmed comment once one is typed', async () => {
    const { el, decisions, detect } = await render(PLAN);
    buttonByText(el, 'keep_planning').click();
    detect();

    const textarea = el.querySelector('textarea') as HTMLTextAreaElement;
    textarea.value = '  falta el caso de Telegram  ';
    textarea.dispatchEvent(new Event('input'));
    detect();
    buttonByText(el, 'send_keep_planning').click();

    expect(decisions).toEqual([{ decision: 'keep_planning', comment: 'falta el caso de Telegram' }]);
  });

  it('cancelling the comment goes back to the three choices and discards it', async () => {
    const { el, decisions, detect } = await render(PLAN);
    buttonByText(el, 'keep_planning').click();
    detect();
    buttonByText(el, 'ui_tools.plan.cancel').click();
    detect();

    expect(el.querySelector('textarea')).toBeNull();
    expect(buttonByText(el, 'approve_yolo')).toBeTruthy();
    expect(decisions).toEqual([]);
  });

  it('renders nothing for a payload with no plan body', async () => {
    const { el } = await render({ title: 'solo titulo' });

    expect(el.querySelector('.dsm-plan')).toBeNull();
  });
});

describe('UiPlanCardComponent - fresh session option (S-70)', () => {
  beforeEach(() => {
    TestBed.configureTestingModule({ imports: [UiPlanCardComponent, TranslateModule.forRoot()] });
  });

  const checkbox = (el: HTMLElement): HTMLInputElement | null => el.querySelector('.dsm-plan__fresh input[type="checkbox"]');

  it('offers nothing extra by default: no checkbox, the same three buttons, the same results', async () => {
    const { el, decisions } = await render(PLAN);
    expect(checkbox(el)).toBeNull();
    buttonByText(el, 'ui_tools.plan.approve_ask').click();
    expect(decisions).toEqual([{ decision: 'approve_and_run' }]);
    expect('freshSession' in (decisions[0] as object)).toBe(false);
  });

  it('shows the option, unchecked, when the context is heavy', async () => {
    const { el } = await render(PLAN, { freshOffered: true });
    expect(checkbox(el)).not.toBeNull();
    expect(checkbox(el)?.checked).toBe(false);
  });

  it('with the option ticked, both accept buttons carry freshSession and keep their own decision', async () => {
    const a = await render(PLAN, { freshOffered: true });
    checkbox(a.el)?.click();
    a.detect();
    buttonByText(a.el, 'ui_tools.plan.approve_ask').click();
    expect(a.decisions).toEqual([{ decision: 'approve_and_run', freshSession: true }]);

    const b = await render(PLAN, { freshOffered: true });
    checkbox(b.el)?.click();
    b.detect();
    buttonByText(b.el, 'ui_tools.plan.approve_yolo').click();
    expect(b.decisions).toEqual([{ decision: 'approve_and_run_yolo', freshSession: true }]);
  });

  it('left unticked, accepting is exactly what it was', async () => {
    const { el, decisions } = await render(PLAN, { freshOffered: true });
    buttonByText(el, 'ui_tools.plan.approve_yolo').click();
    expect(decisions).toEqual([{ decision: 'approve_and_run_yolo' }]);
  });

  it('keep planning never carries the option, even if it was ticked', async () => {
    const { el, decisions, detect } = await render(PLAN, { freshOffered: true });
    checkbox(el)?.click();
    detect();
    buttonByText(el, 'ui_tools.plan.keep_planning').click();
    detect();
    buttonByText(el, 'ui_tools.plan.send_keep_planning').click();
    expect(decisions).toEqual([{ decision: 'keep_planning' }]);
  });
});
