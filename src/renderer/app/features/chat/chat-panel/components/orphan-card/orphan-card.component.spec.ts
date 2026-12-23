/**
 * S-75 — ds-orphan-card: a card whose agent was stopped by question_timeout.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { TranslateModule } from '@ngx-translate/core';
import { OrphanCardComponent } from './orphan-card.component';
import type { OrphanCard } from '../../../../../../../shared/domain/orphan-card';

function card(over: Partial<OrphanCard> = {}): OrphanCard {
  return {
    kind: 'pending_card',
    id: 'orphan-c1',
    callId: 'c1',
    tool: 'ask_user',
    input: { questions: [{ question: 'Which branch?', options: [{ label: 'main' }, { label: 'dev' }] }] },
    question: 'Which branch?',
    status: 'open',
    createdAt: 1,
    ...over,
  };
}

describe('OrphanCardComponent', () => {
  let fixture: ComponentFixture<OrphanCardComponent>;
  let el: HTMLElement;

  function render(c: OrphanCard, resumable = true): void {
    fixture.componentRef.setInput('card', c);
    fixture.componentRef.setInput('project', '/ws/p');
    fixture.componentRef.setInput('resumable', resumable);
    fixture.detectChanges();
    el = fixture.nativeElement as HTMLElement;
  }

  beforeEach(async () => {
    await TestBed.configureTestingModule({
      imports: [OrphanCardComponent, TranslateModule.forRoot()],
    }).compileComponents();
    fixture = TestBed.createComponent(OrphanCardComponent);
  });

  it('shows the "agent stopped, answer when you want" notice and the question', () => {
    render(card());
    expect(el.querySelector('.orphan-notice')?.textContent).toContain('orphan_card.notice');
    expect(el.querySelector('.q-text')?.textContent?.trim()).toBe('Which branch?');
  });

  it('clicking an option emits it as the answer for that card', () => {
    render(card());
    const answers: string[] = [];
    fixture.componentInstance.answer.subscribe((a) => answers.push(a));
    (el.querySelectorAll('.q-options .q-opt')[1] as HTMLButtonElement).click();
    expect(answers).toEqual(['dev']);
  });

  it('warns that a fresh conversation will start when the session cannot be resumed', () => {
    render(card(), false);
    expect(el.querySelector('.orphan-warning')?.textContent).toContain('orphan_card.no_resume_warning');
    fixture.componentRef.setInput('resumable', true);
    fixture.detectChanges();
    expect(el.querySelector('.orphan-warning')).toBeNull();
  });

  it('a confirm card shows the whole action and warns that it is asked again', () => {
    render(card({ tool: 'confirm', question: 'rm -rf dist', input: { action: 'rm -rf dist' } }));
    expect(el.textContent).toContain('rm -rf dist');
    expect(el.querySelector('.orphan-reask')?.textContent).toContain('orphan_card.confirm_reask');
    expect(el.querySelectorAll('.q-options .q-opt').length).toBe(2);
  });

  it('S-81: an orphaned plan draws the real plan card and emits its decision', () => {
    render(card({ tool: 'plan_approve', question: 'My plan', input: { title: 'My plan', plan: '## Steps' } }));
    expect(el.querySelector('ds-ui-plan-card')).not.toBeNull();
    expect(el.querySelector('ds-question-card')).toBeNull();
    const decisions: unknown[] = [];
    fixture.componentInstance.planDecided.subscribe((d) => decisions.push(d));
    (el.querySelector('ds-ui-plan-card') as HTMLElement).dispatchEvent(new Event('noop'));
    const planCard = fixture.debugElement.query((d) => d.name === 'ds-ui-plan-card');
    planCard.triggerEventHandler('decided', { decision: 'approve_and_run' });
    expect(decisions).toEqual([{ decision: 'approve_and_run' }]);
  });

  it('the dismiss button emits dismiss without answering', () => {
    render(card());
    let dismissed = 0;
    const answers: string[] = [];
    fixture.componentInstance.dismiss.subscribe(() => dismissed++);
    fixture.componentInstance.answer.subscribe((a) => answers.push(a));
    (el.querySelector('.orphan-dismiss') as HTMLElement).click();
    expect(dismissed).toBe(1);
    expect(answers).toEqual([]);
  });

  it('S-102: only a review offers to open Cambios', () => {
    render(card());
    expect(el.querySelector('.orphan-open-review')).toBeNull();

    const opened = vi.fn();
    fixture.componentInstance.openReview.subscribe(opened);
    render(card({ tool: 'request_review', input: { intro: 'Mira' } }));
    (el.querySelector('.orphan-open-review') as HTMLElement).click();
    expect(opened).toHaveBeenCalledOnce();
  });
});
