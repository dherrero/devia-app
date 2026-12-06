import { TestBed } from '@angular/core/testing';
import { TranslateModule } from '@ngx-translate/core';
import { beforeEach, describe, expect, it } from 'vitest';

import type { CheckpointSuggestion } from '../../../../../shared/domain/checkpoint';
import { CheckpointBannerComponent } from './checkpoint-banner.component';

const suggestion = (over: Partial<CheckpointSuggestion> = {}): CheckpointSuggestion => ({
  checkpointId: 'c1',
  project: 'proj-a',
  boundary: 'task_closed',
  contextPercent: 62,
  specId: 'S-9',
  taskId: 'T-1',
  brief: 'Checkpoint for spec S-9',
  ...over,
});

function mount(s: CheckpointSuggestion) {
  const fixture = TestBed.createComponent(CheckpointBannerComponent);
  fixture.componentRef.setInput('suggestion', s);
  const events: string[] = [];
  fixture.componentInstance.continueFresh.subscribe(() => events.push('continue'));
  fixture.componentInstance.dismissed.subscribe(() => events.push('dismiss'));
  fixture.detectChanges();
  return { el: fixture.nativeElement as HTMLElement, events, comp: fixture.componentInstance };
}

describe('CheckpointBannerComponent (S-70)', () => {
  beforeEach(() => {
    TestBed.configureTestingModule({ imports: [CheckpointBannerComponent, TranslateModule.forRoot()] });
  });

  it('a closed task names the task and the context in its text key params', () => {
    const { comp } = mount(suggestion());
    expect(comp.messageKey()).toBe('chat.checkpoint.task_closed');
    expect(comp.messageParams()).toEqual({ task: 'T-1', percent: 62 });
  });

  it('a finished spec names the spec', () => {
    const { comp } = mount(suggestion({ boundary: 'spec_done', taskId: 'T-5', contextPercent: null }));
    expect(comp.messageKey()).toBe('chat.checkpoint.spec_done');
    expect(comp.messageParams()).toEqual({ spec: 'S-9' });
  });

  it('has exactly two actions, and each one does only its own thing', () => {
    const { el, events } = mount(suggestion());
    const buttons = [...el.querySelectorAll('button')];
    expect(buttons).toHaveLength(2);
    buttons[0]?.click();
    expect(events).toEqual(['continue']);
    buttons[1]?.click();
    expect(events).toEqual(['continue', 'dismiss']);
  });

  it('warns that continuing stops the run in progress', () => {
    const { el } = mount(suggestion());
    expect(el.textContent).toContain('chat.checkpoint.continue_hint');
  });
});
