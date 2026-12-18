import { TestBed } from '@angular/core/testing';
import { TranslateModule, TranslateService } from '@ngx-translate/core';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { RoutineRunEndedEvent, RoutineRunStartedEvent } from '../../../../../shared/domain/routine';
import { AppStateService } from '../../../core/services/app-state.service';
import { ElectronApiService } from '../../../core/services/electron-api.service';
import { ToastService } from '../../../core/services/toast.service';
import { ROUTINE_TOAST_MS, RoutineRunsService } from './routine-runs.service';

const started = (over: Partial<RoutineRunStartedEvent> = {}): RoutineRunStartedEvent => ({
  runKey: 'routine:r1:run1', routineId: 'r1', routineName: 'Nightly review', project: 'work/proj-a',
  sessionId: 'sess-1', runId: 'run1', trigger: 'schedule', ...over,
});
const ended = (over: Partial<RoutineRunEndedEvent> = {}): RoutineRunEndedEvent => ({
  runKey: 'routine:r1:run1', routineId: 'r1', project: 'work/proj-a', sessionId: 'sess-1', status: 'completed', ...over,
});

describe('RoutineRunsService (S-86)', () => {
  let onStarted: (e: RoutineRunStartedEvent) => void;
  let onEnded: (e: RoutineRunEndedEvent) => void;
  const appState = {
    registerBackgroundSession: vi.fn(),
    finalizeBackgroundSession: vi.fn(() => Promise.resolve()),
    refreshSessions: vi.fn(() => Promise.resolve()),
  };
  const toast = { show: vi.fn() };
  const activeRuns = vi.fn<() => Promise<RoutineRunStartedEvent[]>>(() => Promise.resolve([]));

  const create = (): RoutineRunsService => {
    TestBed.configureTestingModule({
      imports: [TranslateModule.forRoot()],
      providers: [
        {
          provide: ElectronApiService,
          useValue: {
            onRoutineRunStarted: (cb: typeof onStarted) => { onStarted = cb; },
            onRoutineRunEnded: (cb: typeof onEnded) => { onEnded = cb; },
            routinesActiveRuns: activeRuns,
          },
        },
        { provide: AppStateService, useValue: appState },
        { provide: ToastService, useValue: toast },
      ],
    });
    TestBed.inject(TranslateService).setTranslation('en', {
      routines: { toast_started: 'Running routine {{routine}}, scheduled for project {{project}}' },
    });
    TestBed.inject(TranslateService).use('en');
    return TestBed.inject(RoutineRunsService);
  };

  beforeEach(() => {
    vi.clearAllMocks();
    activeRuns.mockResolvedValue([]);
  });

  it('a started run registers its background session and shows exactly one 5 s info toast with the routine and project names', () => {
    const service = create();
    onStarted(started());
    expect(appState.registerBackgroundSession).toHaveBeenCalledWith('routine:r1:run1', 'work/proj-a', 'sess-1', undefined, undefined);
    expect(toast.show).toHaveBeenCalledTimes(1);
    expect(toast.show).toHaveBeenCalledWith(
      'Running routine Nightly review, scheduled for project proj-a',
      { kind: 'info', durationMs: ROUTINE_TOAST_MS },
    );
    expect(ROUTINE_TOAST_MS).toBe(5000);
    expect(service.liveSessionIds().has('sess-1')).toBe(true);
  });

  it('passes the worktree of an isolated run so the session records where it ran', () => {
    create();
    onStarted(started({ workdir: '/wt/x', worktreeBranch: 'devia/session-x' }));
    expect(appState.registerBackgroundSession).toHaveBeenCalledWith('routine:r1:run1', 'work/proj-a', 'sess-1', '/wt/x', 'devia/session-x');
  });

  it('refreshes the session list of the project so the new session appears', () => {
    create();
    onStarted(started());
    expect(appState.refreshSessions).toHaveBeenCalledWith('work/proj-a');
  });

  it('an ended run is finalized BEFORE the list refresh and stops being live', async () => {
    const service = create();
    onStarted(started());
    appState.refreshSessions.mockClear();
    const order: string[] = [];
    appState.finalizeBackgroundSession.mockImplementationOnce(async () => { order.push('finalize'); });
    appState.refreshSessions.mockImplementationOnce(async () => { order.push('refresh'); });
    onEnded(ended());
    await vi.waitFor(() => expect(service.liveSessionIds().has('sess-1')).toBe(false));
    expect(appState.finalizeBackgroundSession).toHaveBeenCalledWith('routine:r1:run1');
    expect(order).toEqual(['finalize', 'refresh']);
  });

  it('runs that were already alive when the renderer loaded are re-registered, without a toast', async () => {
    activeRuns.mockResolvedValue([started({ runKey: 'routine:r9:run9', sessionId: 'sess-9' })]);
    const service = create();
    await vi.waitFor(() => expect(service.liveSessionIds().has('sess-9')).toBe(true));
    expect(appState.registerBackgroundSession).toHaveBeenCalledWith('routine:r9:run9', 'work/proj-a', 'sess-9', undefined, undefined);
    expect(toast.show).not.toHaveBeenCalled();
  });

  it('a failing active-runs lookup is not fatal', async () => {
    activeRuns.mockRejectedValue(new Error('not ready'));
    const service = create();
    await Promise.resolve();
    onStarted(started());
    expect(service.liveSessionIds().has('sess-1')).toBe(true);
  });
});
