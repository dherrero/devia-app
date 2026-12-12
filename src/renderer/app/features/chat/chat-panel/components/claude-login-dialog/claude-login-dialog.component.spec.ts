/**
 * S-80 — renewing the Claude login: URL out, code back. The login process lives in main; this
 * dialog only drives it through ElectronApiService and must never leave it running behind.
 */
import { describe, it, expect, beforeEach, vi } from 'vitest';
import { TestBed, ComponentFixture } from '@angular/core/testing';
import { TranslateModule, TranslateService } from '@ngx-translate/core';
import { DialogRef } from '@devia/ui';
import { ClaudeLoginDialogComponent } from './claude-login-dialog.component';
import { ElectronApiService } from '../../../../../core/services/electron-api.service';
import { ToastService } from '../../../../../core/services/toast.service';

const URL = 'https://claude.com/cai/oauth/authorize?code=true&state=abc';

describe('ClaudeLoginDialogComponent', () => {
  let fixture: ComponentFixture<ClaudeLoginDialogComponent>;
  const claudeLoginStart = vi.fn();
  const claudeLoginSubmit = vi.fn();
  const claudeLoginCancel = vi.fn();
  const close = vi.fn();
  const toast = vi.fn();
  const el = (): HTMLElement => fixture.nativeElement as HTMLElement;
  const cmp = (): ClaudeLoginDialogComponent => fixture.componentInstance;

  const open = async (): Promise<void> => {
    fixture = TestBed.createComponent(ClaudeLoginDialogComponent);
    fixture.detectChanges();
    await fixture.whenStable();
    fixture.detectChanges();
  };

  beforeEach(async () => {
    vi.clearAllMocks();
    claudeLoginStart.mockResolvedValue({ ok: true, url: URL, sessionId: 's1' });
    claudeLoginSubmit.mockResolvedValue({ ok: true });
    claudeLoginCancel.mockResolvedValue(undefined);
    await TestBed.configureTestingModule({
      imports: [ClaudeLoginDialogComponent, TranslateModule.forRoot()],
      providers: [
        { provide: ElectronApiService, useValue: { claudeLoginStart, claudeLoginSubmit, claudeLoginCancel } },
        { provide: DialogRef, useValue: { close } },
        { provide: ToastService, useValue: { show: toast } },
      ],
    }).compileComponents();
    TestBed.inject(TranslateService).use('en');
  });

  it('starts the login on open and shows the URL as a link', async () => {
    await open();
    expect(claudeLoginStart).toHaveBeenCalledOnce();
    expect(cmp().state()).toBe('waiting_code');
    const link = el().querySelector<HTMLAnchorElement>('a.cl-link');
    expect(link?.getAttribute('href')).toBe(URL);
  });

  it('shows an error and no code field when another login is already running', async () => {
    claudeLoginStart.mockResolvedValue({ ok: false, error: 'busy' });
    await open();
    expect(cmp().state()).toBe('error');
    expect(cmp().errorKey()).toBe('claude_login.errors.busy');
    expect(el().querySelector('dv-input')).toBeNull();
  });

  it('only lets the user send a non-blank code', async () => {
    await open();
    expect(cmp().canSend()).toBe(false);
    cmp().onCodeChange('   ');
    expect(cmp().canSend()).toBe(false);
    cmp().onCodeChange(' abc#def ');
    expect(cmp().canSend()).toBe(true);
  });

  it('submits the trimmed code and closes with done on success', async () => {
    await open();
    cmp().onCodeChange('  abc#def \n');
    await cmp().submit();
    expect(claudeLoginSubmit).toHaveBeenCalledWith('abc#def', 's1');
    expect(close).toHaveBeenCalledWith('done');
  });

  it('shows the error for a rejected code and a new login can be started from the dialog', async () => {
    claudeLoginSubmit.mockResolvedValue({ ok: false, error: 'rejected' });
    await open();
    cmp().onCodeChange('wrong');
    await cmp().submit();
    expect(close).not.toHaveBeenCalled();
    expect(cmp().state()).toBe('error');
    expect(cmp().errorKey()).toBe('claude_login.errors.rejected');
    await cmp().retry();
    expect(claudeLoginStart).toHaveBeenCalledTimes(2);
    expect(cmp().state()).toBe('waiting_code');
    expect(cmp().code()).toBe('');
  });

  it('cancels the login in main when the dialog is closed without finishing', async () => {
    await open();
    fixture.destroy();
    expect(claudeLoginCancel).toHaveBeenCalledOnce();
    expect(claudeLoginCancel).toHaveBeenCalledWith('s1');
  });

  it('does not cancel a login it never started: closing a dialog that got busy leaves the other channel\'s login alone', async () => {
    claudeLoginStart.mockResolvedValue({ ok: false, error: 'busy' });
    await open();
    fixture.destroy();
    expect(claudeLoginCancel).not.toHaveBeenCalled();
  });

  it('does not cancel anything after a successful login', async () => {
    await open();
    cmp().onCodeChange('abc#def');
    await cmp().submit();
    fixture.destroy();
    expect(claudeLoginCancel).not.toHaveBeenCalled();
  });

  it('copies the URL and tells the user', async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true });
    await open();
    await cmp().copyUrl();
    expect(writeText).toHaveBeenCalledWith(URL);
    expect(toast).toHaveBeenCalled();
  });
});
