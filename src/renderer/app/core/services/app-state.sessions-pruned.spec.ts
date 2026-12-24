/** S-104: after the startup cleanup the session panel must drop what was deleted. */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { TestBed } from '@angular/core/testing';
import { TranslateModule } from '@ngx-translate/core';
import { AppStateService } from './app-state.service';
import { ElectronApiService } from './electron-api.service';
import { ToastService } from './toast.service';

const remaining = [{ id: 's1', createdAt: 1, updatedAt: 2, messageCount: 1, preview: 'hi', isActive: true }];
const listSessions = vi.fn(async () => remaining);
const reported: Array<{ ids: string[]; listening: boolean }> = [];
let prunedCb: ((e: { deleted: number }) => void) | null = null;

const mockApi = new Proxy({} as Record<string, unknown>, {
  get: (_target, prop: string) => {
    if (prop === 'platform') return 'linux';
    if (prop === 'isWSL') return false;
    if (prop === 'onSessionsPruned') return (cb: (e: { deleted: number }) => void) => { prunedCb = cb; };
    if (prop === 'listSessions') return listSessions;
    if (prop === 'reportMountedSessions') {
      return async (ids: string[]) => { reported.push({ ids, listening: prunedCb !== null }); };
    }
    if (prop === 'getRunModes') return () => Promise.resolve([]);
    return () => Promise.resolve([]);
  },
}) as unknown as ElectronApiService;

describe('AppStateService — sessions:pruned', () => {
  let service: AppStateService;

  beforeEach(async () => {
    prunedCb = null;
    listSessions.mockClear();
    await TestBed.configureTestingModule({
      imports: [TranslateModule.forRoot()],
      providers: [
        AppStateService,
        { provide: ElectronApiService, useValue: mockApi },
        { provide: ToastService, useValue: { show: vi.fn() } },
      ],
    }).compileComponents();
    service = TestBed.inject(AppStateService);
    await (service as unknown as { startSessionCleanup(): Promise<void> }).startSessionCleanup();
  });

  it('reloads the session list of the selected project', async () => {
    service.selectedProject.set('/ws/a');
    prunedCb!({ deleted: 2 });
    await vi.waitFor(() => expect(service.availableSessions()).toEqual(remaining));
    expect(listSessions).toHaveBeenCalledWith('/ws/a');
  });

  it('listens before reporting the sessions saved in split layouts', async () => {
    localStorage.setItem('devia.panesLayout./ws/b', JSON.stringify({ columns: [{ panes: [null, 'pane-1'] }] }));
    prunedCb = null;
    reported.length = 0;
    await (service as unknown as { startSessionCleanup(): Promise<void> }).startSessionCleanup();
    expect(reported).toEqual([{ ids: ['pane-1'], listening: true }]);
    localStorage.clear();
  });

  it('does nothing without a selected project', () => {
    service.selectedProject.set(null);
    prunedCb!({ deleted: 2 });
    expect(listSessions).not.toHaveBeenCalled();
  });
});
