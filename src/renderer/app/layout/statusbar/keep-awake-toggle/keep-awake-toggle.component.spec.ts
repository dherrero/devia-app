import { describe, it, expect, beforeEach, vi } from 'vitest';
import { TestBed, type ComponentFixture } from '@angular/core/testing';
import { TranslateModule } from '@ngx-translate/core';
import type { KeepAwakeStatus } from '../../../../../shared/domain/keep-awake';
import { ElectronApiService } from '../../../core/services/electron-api.service';
import { ToastService } from '../../../core/services/toast.service';
import { KeepAwakeToggleComponent } from './keep-awake-toggle.component';

const status = (over: Partial<KeepAwakeStatus> = {}): KeepAwakeStatus => ({
  enabled: true, scheduledRoutines: false, telegram: false, ...over,
});

describe('KeepAwakeToggleComponent (S-103)', () => {
  let fixture: ComponentFixture<KeepAwakeToggleComponent>;
  let changed: (s: KeepAwakeStatus) => void;
  const api = {
    keepAwakeGet: vi.fn(),
    keepAwakeSet: vi.fn(),
    onKeepAwakeChanged: vi.fn((cb: (s: KeepAwakeStatus) => void) => { changed = cb; }),
  };
  const toast = { show: vi.fn(), dismissTag: vi.fn() };

  const button = (): HTMLButtonElement => fixture.nativeElement.querySelector('button');
  const settle = async (): Promise<void> => {
    await new Promise((r) => setTimeout(r));
    fixture.detectChanges();
  };

  async function create(initial: KeepAwakeStatus): Promise<void> {
    api.keepAwakeGet.mockResolvedValue(initial);
    await TestBed.configureTestingModule({
      imports: [KeepAwakeToggleComponent, TranslateModule.forRoot()],
      providers: [
        { provide: ElectronApiService, useValue: api },
        { provide: ToastService, useValue: toast },
      ],
    }).compileComponents();
    fixture = TestBed.createComponent(KeepAwakeToggleComponent);
    fixture.detectChanges();
    await settle();
  }

  beforeEach(() => {
    api.keepAwakeSet.mockReset();
    toast.show.mockReset();
    toast.dismissTag.mockReset();
  });

  it('shows the stored state', async () => {
    await create(status());
    expect(button().getAttribute('aria-pressed')).toBe('true');
  });

  it.each([
    [{ scheduledRoutines: true }, 'statusbar.keep_awake_warn_routines'],
    [{ scheduledRoutines: true, telegram: true }, 'statusbar.keep_awake_warn_routines_remote'],
    [{ telegram: true }, 'statusbar.keep_awake_warn_remote'],
  ])('warns when turned off with %o', async (over, key) => {
    await create(status(over));
    api.keepAwakeSet.mockResolvedValue(status({ ...over, enabled: false }));
    button().click();
    await settle();
    expect(api.keepAwakeSet).toHaveBeenCalledWith(false);
    expect(button().getAttribute('aria-pressed')).toBe('false');
    expect(toast.show).toHaveBeenCalledExactlyOnceWith(key, { kind: 'warning', durationMs: 10000, tag: 'keep-awake' });
  });

  it('stays quiet when nothing depends on it', async () => {
    await create(status());
    api.keepAwakeSet.mockResolvedValue(status({ enabled: false }));
    button().click();
    await settle();
    expect(toast.show).not.toHaveBeenCalled();
  });

  it('drops the warning when turned on again', async () => {
    await create(status({ enabled: false, telegram: true }));
    api.keepAwakeSet.mockResolvedValue(status({ telegram: true }));
    button().click();
    await settle();
    expect(api.keepAwakeSet).toHaveBeenCalledWith(true);
    expect(toast.dismissTag).toHaveBeenCalledWith('keep-awake');
    expect(toast.show).not.toHaveBeenCalled();
  });

  it('follows changes from main without warning', async () => {
    await create(status());
    changed(status({ enabled: false, telegram: true }));
    fixture.detectChanges();
    expect(button().getAttribute('aria-pressed')).toBe('false');
    expect(toast.show).not.toHaveBeenCalled();
  });
});
