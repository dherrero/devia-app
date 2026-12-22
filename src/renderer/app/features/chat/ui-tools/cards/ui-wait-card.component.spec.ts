import { TestBed } from '@angular/core/testing';
import { TranslateModule, TranslateService } from '@ngx-translate/core';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { UiWaitCardComponent, formatRemaining } from './ui-wait-card.component';

async function render(input: unknown, since = Date.now()): Promise<{
  el: HTMLElement;
  fixture: ReturnType<typeof TestBed.createComponent<UiWaitCardComponent>>;
  cancelled: number;
  elapsed: number;
}> {
  const fixture = TestBed.createComponent(UiWaitCardComponent);
  const out = { el: fixture.nativeElement as HTMLElement, fixture, cancelled: 0, elapsed: 0 };
  fixture.componentRef.setInput('input', input);
  fixture.componentRef.setInput('since', since);
  fixture.componentInstance.cancelled.subscribe(() => out.cancelled++);
  fixture.componentInstance.elapsed.subscribe(() => out.elapsed++);
  fixture.detectChanges();
  return out;
}

describe('UiWaitCardComponent (S-59)', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-12-21T12:00:00Z'));
    TestBed.configureTestingModule({ imports: [UiWaitCardComponent, TranslateModule.forRoot()] });
    const translate = TestBed.inject(TranslateService);
    translate.setTranslation('en', { ui_tools: { wait: { remaining: '{{time}} left', cancel: 'Cancel wait' } } });
    translate.use('en');
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('formats the time left as m:ss and h:mm:ss', () => {
    expect(formatRemaining(0)).toBe('0:00');
    expect(formatRemaining(59)).toBe('0:59');
    expect(formatRemaining(600)).toBe('10:00');
    expect(formatRemaining(3_725)).toBe('1:02:05');
  });

  it('counts down from `seconds` and updates every second', async () => {
    const card = await render({ seconds: 90 });
    expect(card.el.textContent).toContain('1:30');
    vi.advanceTimersByTime(30_000);
    card.fixture.detectChanges();
    expect(card.el.textContent).toContain('1:00');
  });

  it('counts from when the wait started, not from when the card was drawn', async () => {
    const card = await render({ seconds: 90 }, Date.now() - 30_000);
    expect(card.el.textContent).toContain('1:00');
  });

  it('retires itself at zero WITHOUT answering: main already did', async () => {
    const card = await render({ seconds: 3 });
    vi.advanceTimersByTime(5_000);
    card.fixture.detectChanges();
    expect(card.elapsed).toBe(1);
    expect(card.cancelled).toBe(0);
    vi.advanceTimersByTime(5_000);
    expect(card.elapsed).toBe(1);
  });

  it('Cancel emits once and disables the button', async () => {
    const card = await render({ seconds: 600 });
    const button = card.el.querySelector('button') as HTMLButtonElement;
    button.click();
    card.fixture.detectChanges();
    button.click();
    expect(card.cancelled).toBe(1);
    expect((card.el.querySelector('button') as HTMLButtonElement).disabled).toBe(true);
  });

  it('keeps the countdown out of the live region so a screen reader is not read every second', async () => {
    const card = await render({ seconds: 600 });
    expect(card.el.querySelector('[aria-live="off"]')).not.toBeNull();
  });

  it('draws nothing for an unusable input', async () => {
    const card = await render({ seconds: 'x' });
    expect(card.el.querySelector('section')).toBeNull();
  });
});
