/**
 * UC-FIX-019 — Real Angular TestBed tests for QuestionCardComponent.
 */
import { describe, it, expect, beforeEach } from 'vitest';
import { TestBed, ComponentFixture } from '@angular/core/testing';
import { TranslateModule } from '@ngx-translate/core';
import { QuestionCardComponent } from './question-card.component';
import type { QuestionAskEvent } from '../../../../../../types/devia';

function makeQuestion(overrides: Partial<QuestionAskEvent> = {}): QuestionAskEvent {
  return {
    project: '/ws/proj',
    toolUseId: 'qu-1',
    question: 'Should I overwrite the file?',
    ...overrides,
  };
}

describe('QuestionCardComponent', () => {
  let fixture: ComponentFixture<QuestionCardComponent>;

  beforeEach(async () => {
    await TestBed.configureTestingModule({
      imports: [QuestionCardComponent, TranslateModule.forRoot()],
    }).compileComponents();
    fixture = TestBed.createComponent(QuestionCardComponent);
  });

  it('AC1: renders the question text when question is set', () => {
    fixture.componentRef.setInput('question', makeQuestion({ question: 'Overwrite?' }));
    fixture.detectChanges();
    const el = fixture.nativeElement as HTMLElement;
    expect(el.querySelector('.q-text')?.textContent?.trim()).toBe('Overwrite?');
  });

  it('draws the question inside a card, like the answered record', () => {
    fixture.componentRef.setInput('question', makeQuestion());
    fixture.detectChanges();
    const card = (fixture.nativeElement as HTMLElement).querySelector('.q-card');
    expect(card).not.toBeNull();
    expect(card?.querySelector('.q-text')).not.toBeNull();
    expect(card?.querySelector('.q-opt--freeform')).not.toBeNull();
  });

  it('AC2: renders nothing when question is null', () => {
    fixture.componentRef.setInput('question', null);
    fixture.detectChanges();
    const el = fixture.nativeElement as HTMLElement;
    expect(el.querySelector('.question-bubble')).toBeNull();
  });

  it('always offers a free-form "write your own" button', () => {
    fixture.componentRef.setInput('question', makeQuestion());
    fixture.detectChanges();
    const el = fixture.nativeElement as HTMLElement;
    expect(el.querySelector('.q-opt--freeform')).not.toBeNull();
    expect(el.querySelector('.q-options')).toBeNull();
  });

  it('S-66: a question with context but no options gets default approve / keep-planning buttons', () => {
    fixture.componentRef.setInput('question', makeQuestion({ questions: [{ id: 'q1', question: 'Approve?', context: '**Design**' }] }));
    let answered = '';
    fixture.componentInstance.answer.subscribe((value) => (answered = value));
    fixture.detectChanges();
    const pills = (fixture.nativeElement as HTMLElement).querySelectorAll('.q-options .q-opt');
    expect(pills.length).toBe(2);
    (pills[0] as HTMLButtonElement).click();
    expect(answered).toBe('question_card.default_approve');
  });

  it('S-66: a plain question without context or options gets no default buttons', () => {
    fixture.componentRef.setInput('question', makeQuestion({ questions: [{ id: 'q1', question: 'Name?' }] }));
    fixture.detectChanges();
    expect((fixture.nativeElement as HTMLElement).querySelector('.q-options')).toBeNull();
  });

  it('emits freeform when the write-your-own button is clicked', () => {
    fixture.componentRef.setInput('question', makeQuestion({ options: [{ label: 'Yes' }] }));
    let fired = false;
    fixture.componentInstance.freeform.subscribe(() => (fired = true));
    fixture.detectChanges();
    (fixture.nativeElement.querySelector('.q-opt--freeform') as HTMLButtonElement).click();
    expect(fired).toBe(true);
  });

  it('renders one pill per option, the first one primary', () => {
    fixture.componentRef.setInput('question', makeQuestion({
      options: [{ label: 'Yes' }, { label: 'No' }],
    }));
    fixture.detectChanges();
    const el = fixture.nativeElement as HTMLElement;
    const pills = el.querySelectorAll('.q-options .q-opt');
    expect(pills.length).toBe(2);
    expect(pills[0].classList.contains('primary')).toBe(true);
    expect(pills[1].classList.contains('primary')).toBe(false);
  });

  it('renders option descriptions visibly', () => {
    fixture.componentRef.setInput('question', makeQuestion({
      options: [
        { label: 'Vitest', description: 'Rápido, nativo para Vite.' },
        { label: 'Jest', description: 'Ecosistema amplio.' },
      ],
    }));
    fixture.detectChanges();
    const el = fixture.nativeElement as HTMLElement;
    expect(el.querySelectorAll('.q-opt-desc').length).toBe(2);
    expect(el.textContent).toContain('Rápido, nativo para Vite.');
  });

  it('emits the chosen label when an option pill is clicked', () => {
    fixture.componentRef.setInput('question', makeQuestion({
      options: [{ label: 'Extract everything' }, { label: 'Later' }],
    }));
    let emitted: string | undefined;
    fixture.componentInstance.answer.subscribe((v) => (emitted = v));
    fixture.detectChanges();
    const second = fixture.nativeElement.querySelectorAll('.q-opt')[1] as HTMLButtonElement;
    second.click();
    expect(emitted).toBe('Later');
  });

  it('supports multiple prompts by collecting selections before emitting', () => {
    fixture.componentRef.setInput('question', makeQuestion({
      questions: [
        {
          id: 'framework',
          header: 'Framework',
          question: '¿Qué framework?',
          options: [{ label: 'Vitest' }, { label: 'Jest' }],
        },
        {
          id: 'runner',
          header: 'Runner',
          question: '¿Dónde?',
          options: [{ label: 'CI' }, { label: 'Local' }],
        },
      ],
    }));
    let emitted: string | undefined;
    fixture.componentInstance.answer.subscribe((v) => (emitted = v));
    fixture.detectChanges();

    const buttons = fixture.nativeElement.querySelectorAll('.q-options .q-opt') as NodeListOf<HTMLButtonElement>;
    buttons[0]?.click();
    buttons[2]?.click();
    fixture.detectChanges();
    (fixture.nativeElement.querySelector('.q-actions dv-button button') as HTMLButtonElement).click();

    expect(emitted).toBe('Framework: Vitest\nRunner: CI');
  });

  it('supports multi-select prompts', () => {
    fixture.componentRef.setInput('question', makeQuestion({
      questions: [
        {
          id: 'frameworks',
          header: 'Frameworks',
          question: '¿Cuáles?',
          multiSelect: true,
          options: [{ label: 'Vitest' }, { label: 'Jest' }, { label: 'Mocha' }],
        },
      ],
    }));
    let emitted: string | undefined;
    fixture.componentInstance.answer.subscribe((v) => (emitted = v));
    fixture.detectChanges();

    const buttons = fixture.nativeElement.querySelectorAll('.q-options .q-opt') as NodeListOf<HTMLButtonElement>;
    buttons[0]?.click();
    buttons[2]?.click();
    fixture.detectChanges();
    (fixture.nativeElement.querySelector('.q-actions dv-button button') as HTMLButtonElement).click();

    expect(emitted).toBe('Frameworks: Vitest, Mocha');
  });

  it('T-650: multi-select with comma labels sends an unambiguous "; " list and shows a check on picked options', () => {
    fixture.componentRef.setInput('question', makeQuestion({
      questions: [
        {
          id: 'areas',
          header: 'Áreas',
          question: '¿Qué áreas?',
          multiSelect: true,
          options: [{ label: 'Alfa, beta y gamma' }, { label: 'Delta, epsilon' }, { label: 'Zeta' }],
        },
      ],
    }));
    let emitted: string | undefined;
    fixture.componentInstance.answer.subscribe((v) => (emitted = v));
    fixture.detectChanges();

    const buttons = fixture.nativeElement.querySelectorAll('.q-options .q-opt') as NodeListOf<HTMLButtonElement>;
    expect(fixture.nativeElement.querySelector('.q-opt-check')).toBeNull();
    buttons[0]?.click();
    buttons[1]?.click();
    fixture.detectChanges();
    expect(fixture.nativeElement.querySelectorAll('.q-opt-check').length).toBe(2);
    (fixture.nativeElement.querySelector('.q-actions dv-button button') as HTMLButtonElement).click();

    expect(emitted).toBe('Áreas: Alfa, beta y gamma; Delta, epsilon');
  });

  it('has role=status on the card for accessibility', () => {
    fixture.componentRef.setInput('question', makeQuestion());
    fixture.detectChanges();
    const el = fixture.nativeElement as HTMLElement;
    expect(el.querySelector('[role="status"]')).not.toBeNull();
  });
  it('S-64: shows the context (design being approved) above the question and options', () => {
    fixture.componentRef.setInput('question', makeQuestion({
      questions: [{ id: 'a', question: '¿Apruebas?', context: 'DISEÑO COMPLETO', options: [{ label: 'Sí' }] }],
    }));
    fixture.detectChanges();
    const el = fixture.nativeElement as HTMLElement;
    const ctx = el.querySelector('.q-context');
    expect(ctx?.textContent).toContain('DISEÑO COMPLETO');
    const q = el.querySelector('.q-text') as Node;
    expect(ctx!.compareDocumentPosition(q) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it('S-64: renders no context block when the question has none', () => {
    fixture.componentRef.setInput('question', makeQuestion());
    fixture.detectChanges();
    expect((fixture.nativeElement as HTMLElement).querySelector('.q-context')).toBeNull();
  });

  it('shows the Devia avatar image, not the "D" letter, while asking', () => {
    fixture.componentRef.setInput('question', makeQuestion());
    fixture.detectChanges();
    const img = (fixture.nativeElement as HTMLElement).querySelector('dv-chat-avatar img') as HTMLImageElement | null;
    expect(img?.getAttribute('src')).toContain('Devia');
  });
});
