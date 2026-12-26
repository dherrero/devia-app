import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { TestBed } from '@angular/core/testing';
import type { UpdateStatus } from '../../../../shared/domain/update';
import { TranslateModule } from '@ngx-translate/core';
import { EditorTabsService } from '../../features/file-editor/editor-tabs.service';
import { ToastService } from './toast.service';
import { ElectronApiService } from './electron-api.service';
import { UpdateCheckService } from './update-check.service';

class FakeApi {
  cb: ((s: UpdateStatus) => void) | null = null;
  packaged = true;
  checkUpdate = vi.fn(() => Promise.resolve({ packaged: this.packaged }));
  installUpdate = vi.fn(() => Promise.resolve());
  onUpdateStatus(cb: (s: UpdateStatus) => void): void {
    this.cb = cb;
  }
  emit(s: UpdateStatus): void {
    this.cb?.(s);
  }
}

describe('UpdateCheckService', () => {
  let api: FakeApi;
  let svc: UpdateCheckService;

  beforeEach(() => {
    vi.useFakeTimers();
    api = new FakeApi();
    TestBed.configureTestingModule({
      imports: [TranslateModule.forRoot()],
      providers: [UpdateCheckService, { provide: ElectronApiService, useValue: api }],
    });
    svc = TestBed.inject(UpdateCheckService);
  });

  afterEach(() => vi.useRealTimers());

  it('reports "dev" when the main process has no updater', async () => {
    api.packaged = false;
    await svc.check();
    expect(svc.status()).toBe('dev');
  });

  it('goes to checking and then mirrors the updater events', async () => {
    await svc.check();
    expect(svc.status()).toEqual({ state: 'checking' });
    api.emit({ state: 'not-available' });
    expect(svc.status()).toEqual({ state: 'not-available' });
  });

  it('shows an already downloaded update without asking the updater again', async () => {
    api.emit({ state: 'downloaded', version: '1.2.3' });
    await svc.check();
    expect(svc.status()).toEqual({ state: 'downloaded', version: '1.2.3' });
    expect(api.checkUpdate).not.toHaveBeenCalled();
  });

  it('turns into an error when no event arrives within 30 s', async () => {
    await svc.check();
    vi.advanceTimersByTime(UpdateCheckService.CHECK_TIMEOUT_MS);
    expect(svc.status()).toMatchObject({ state: 'error' });
  });

  it('does not time out once the update is downloading', async () => {
    await svc.check();
    api.emit({ state: 'available', version: '2.0.0' });
    vi.advanceTimersByTime(UpdateCheckService.CHECK_TIMEOUT_MS * 2);
    expect(svc.status()).toEqual({ state: 'available', version: '2.0.0' });
  });

  it('ignores a second check while one is running', async () => {
    await svc.check();
    await svc.check();
    expect(api.checkUpdate).toHaveBeenCalledTimes(1);
  });

  it('turns a failed IPC call into an error', async () => {
    api.checkUpdate.mockRejectedValueOnce(new Error('boom'));
    await svc.check();
    expect(svc.status()).toMatchObject({ state: 'error' });
  });

  it('install() asks the main process to quit and install', () => {
    svc.install();
    expect(api.installUpdate).toHaveBeenCalledTimes(1);
  });

  it('emits every updater event on events$ for the toast', () => {
    const seen: UpdateStatus[] = [];
    svc.events$.subscribe((s) => seen.push(s));
    api.emit({ state: 'available', version: '2.0.0' });
    expect(seen).toEqual([{ state: 'available', version: '2.0.0' }]);
  });

  it('does not restart to install while a file has unsaved changes', () => {
    const dirty = vi.spyOn(TestBed.inject(EditorTabsService), 'hasUnsaved').mockReturnValue(true);
    const show = vi.spyOn(TestBed.inject(ToastService), 'show');

    svc.install();
    expect(api.installUpdate).not.toHaveBeenCalled();
    expect(show).toHaveBeenCalled();

    dirty.mockReturnValue(false);
    svc.install();
    expect(api.installUpdate).toHaveBeenCalled();
  });
});
