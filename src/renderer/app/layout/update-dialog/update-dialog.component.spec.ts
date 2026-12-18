import { describe, it, expect, beforeEach, vi } from 'vitest';
import { signal } from '@angular/core';
import { TestBed, type ComponentFixture } from '@angular/core/testing';
import { DialogRef } from '@devia/ui';
import { TranslateModule, TranslateService } from '@ngx-translate/core';
import { UpdateCheckService, type UpdateCheckStatus } from '../../core/services/update-check.service';
import { UpdateDialogComponent } from './update-dialog.component';

describe('UpdateDialogComponent', () => {
  const status = signal<UpdateCheckStatus>(null);
  const svc = { status, install: vi.fn(), reset: vi.fn() };
  const ref = { close: vi.fn() };
  let fixture: ComponentFixture<UpdateDialogComponent>;

  function render(s: UpdateCheckStatus): HTMLElement {
    status.set(s);
    fixture.detectChanges();
    return fixture.nativeElement as HTMLElement;
  }
  const click = (el: HTMLElement, action: string): void => {
    (el.querySelector(`[data-action="${action}"] button, button[data-action="${action}"]`) as HTMLElement).click();
  };
  const actions = (el: HTMLElement): string[] =>
    Array.from(el.querySelectorAll('[data-action]')).map((n) => n.getAttribute('data-action')!);

  beforeEach(() => {
    vi.clearAllMocks();
    TestBed.configureTestingModule({
      imports: [UpdateDialogComponent, TranslateModule.forRoot()],
      providers: [
        { provide: UpdateCheckService, useValue: svc },
        { provide: DialogRef, useValue: ref },
      ],
    });
    const translate = TestBed.inject(TranslateService);
    translate.setTranslation('en', { update_dialog: { available: 'New version {{version}}' } });
    translate.use('en');
    fixture = TestBed.createComponent(UpdateDialogComponent);
  });

  it('shows a spinner and no actions while checking', () => {
    const el = render({ state: 'checking' });
    expect(el.querySelector('[data-view="checking"]')).not.toBeNull();
    expect(el.querySelector('dv-spinner')).not.toBeNull();
    expect(actions(el)).toEqual([]);
  });

  it('says the app is up to date and closes with OK', () => {
    const el = render({ state: 'not-available' });
    expect(el.querySelector('[data-view="up_to_date"]')).not.toBeNull();
    expect(actions(el)).toEqual(['ok']);
    click(el, 'ok');
    expect(ref.close).toHaveBeenCalledTimes(1);
  });

  it('shows the download percentage and Cancel only closes the dialog', () => {
    const el = render({ state: 'downloading', percent: 42 });
    expect(el.querySelector('[data-view="downloading"]')?.textContent).toContain('42');
    click(el, 'cancel');
    expect(ref.close).toHaveBeenCalledTimes(1);
    expect(svc.install).not.toHaveBeenCalled();
  });

  it('offers the new version and installs only on Accept', () => {
    const el = render({ state: 'downloaded', version: '1.2.3' });
    expect(el.querySelector('[data-view="ready"]')?.textContent).toContain('1.2.3');
    expect(actions(el)).toEqual(['cancel', 'install']);
    click(el, 'cancel');
    expect(svc.install).not.toHaveBeenCalled();
    click(el, 'install');
    expect(svc.install).toHaveBeenCalledTimes(1);
  });

  it('shows the error message with OK', () => {
    const el = render({ state: 'error', error: 'network down' });
    expect(el.querySelector('[data-view="error"]')?.textContent).toContain('network down');
    expect(actions(el)).toEqual(['ok']);
  });

  it('says updates are unavailable in development', () => {
    const el = render('dev');
    expect(el.querySelector('[data-view="dev"]')).not.toBeNull();
    expect(actions(el)).toEqual(['ok']);
  });
});
