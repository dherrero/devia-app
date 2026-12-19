/**
 * S-73 — when an agent proposes a lesson (a pending file changed), the user hears
 * about it once per increase, never for a decrease, and never with the content.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { TestBed } from '@angular/core/testing';
import { TranslateModule, TranslateService } from '@ngx-translate/core';
import { AppStateService } from './app-state.service';
import { ElectronApiService } from './electron-api.service';
import { ToastService } from './toast.service';

const noop = (): void => undefined;
let changedCb: ((e: { scope: 'project' | 'personal' }) => void) | null = null;
let pending: Array<{ id: string }> = [];
const list = vi.fn(async () => pending);

const mockApi = new Proxy({} as Record<string, unknown>, {
  get: (target, prop: string) => {
    if (prop === 'platform') return 'linux';
    if (prop === 'isWSL') return false;
    if (prop === 'onMemoryPendingChanged') return (cb: typeof changedCb) => { changedCb = cb; return noop; };
    if (prop === 'memoryPendingList') return list;
    if (prop === 'getRunModes') return () => Promise.resolve([]);
    if (prop in target) return target[prop];
    return () => Promise.resolve(undefined);
  },
}) as unknown as ElectronApiService;

describe('AppStateService — pending memory proposals toast (S-73)', () => {
  const show = vi.fn();
  let service: AppStateService;

  beforeEach(async () => {
    changedCb = null;
    pending = [];
    show.mockClear();
    list.mockClear();
    await TestBed.configureTestingModule({
      imports: [TranslateModule.forRoot()],
      providers: [AppStateService, { provide: ElectronApiService, useValue: mockApi }, { provide: ToastService, useValue: { show } }],
    }).compileComponents();
    const t = TestBed.inject(TranslateService);
    t.setTranslation('en', { app_state: { memory_pending_toast: '{{count}} lesson(s) await your approval' } });
    t.use('en');
    service = TestBed.inject(AppStateService);
    (service as unknown as { wireBridgeEvents(): void })['wireBridgeEvents']();
    (service as unknown as { selectedProject: { set(v: string): void } })['selectedProject'].set('team/proj');
  });

  const fire = async (scope: 'project' | 'personal' = 'project'): Promise<void> => {
    expect(changedCb).not.toBeNull();
    changedCb!({ scope });
    await new Promise((r) => setTimeout(r, 0));
  };

  it('tells the user how many lessons are waiting when the count grows', async () => {
    pending = [{ id: 'prop-1' }];
    await fire();
    expect(show).toHaveBeenCalledTimes(1);
    expect(String(show.mock.calls[0]?.[0])).toContain('1 lesson');
    expect(list).toHaveBeenCalledWith({ scope: 'project', projectPath: 'team/proj' });
  });

  it('stays quiet when the count falls or does not change', async () => {
    pending = [{ id: 'prop-1' }, { id: 'prop-2' }];
    await fire();
    show.mockClear();
    pending = [{ id: 'prop-2' }];
    await fire();
    await fire();
    expect(show).not.toHaveBeenCalled();
  });

  it('says it again for a new increase', async () => {
    pending = [{ id: 'prop-1' }];
    await fire();
    pending = [{ id: 'prop-1' }, { id: 'prop-2' }];
    await fire();
    expect(show).toHaveBeenCalledTimes(2);
  });

  it('a failing bridge or an empty list says nothing', async () => {
    await fire();
    list.mockRejectedValueOnce(new Error('x'));
    await fire();
    expect(show).not.toHaveBeenCalled();
  });
});
