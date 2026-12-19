import { Injectable, inject, signal } from '@angular/core';
import { TranslateService } from '@ngx-translate/core';
import type { RoutineRunEndedEvent, RoutineRunStartedEvent } from '../../../../../shared/domain/routine';
import { AppStateService } from '../../../core/services/app-state.service';
import { ElectronApiService } from '../../../core/services/electron-api.service';
import { ToastService } from '../../../core/services/toast.service';

/** How long the "routine started" notice stays on screen. */
export const ROUTINE_TOAST_MS = 5000;

/**
 * Renderer side of a routine run (S-86). The chat of a run is built here, from the same
 * stream events as any run, so this service tells AppStateService where to save it and
 * closes it when the run ends. It is deliberately quiet: one 5 s toast at the start, and
 * it never changes the selected project, the active session or any running state.
 */
@Injectable({ providedIn: 'root' })
export class RoutineRunsService {
  private readonly api = inject(ElectronApiService);
  private readonly appState = inject(AppStateService);
  private readonly toast = inject(ToastService);
  private readonly translate = inject(TranslateService);

  private readonly live = signal<ReadonlySet<string>>(new Set());
  /** Session ids of routine runs still in progress (their cards cannot be opened yet). */
  readonly liveSessionIds = this.live.asReadonly();

  constructor() {
    this.api.onRoutineRunStarted((e) => this.started(e, true));
    this.api.onRoutineRunEnded((e) => void this.ended(e));
    // A renderer that reloaded while a run was alive re-registers it (no toast).
    void this.api.routinesActiveRuns().then((runs) => {
      for (const run of runs ?? []) this.started(run, false);
    }).catch(() => { /* the main process may not answer yet; started events still arrive */ });
  }

  private started(e: RoutineRunStartedEvent, announce: boolean): void {
    this.appState.registerBackgroundSession(e.runKey, e.project, e.sessionId, e.workdir, e.worktreeBranch);
    this.live.update((set) => new Set(set).add(e.sessionId));
    if (announce) {
      this.toast.show(
        this.translate.instant('routines.toast_started', { routine: e.routineName, project: leafOf(e.project) }),
        { kind: 'info', durationMs: ROUTINE_TOAST_MS },
      );
    }
    void this.appState.refreshSessions(e.project);
  }

  private async ended(e: RoutineRunEndedEvent): Promise<void> {
    await this.appState.finalizeBackgroundSession(e.runKey);
    this.live.update((set) => {
      const next = new Set(set);
      next.delete(e.sessionId);
      return next;
    });
    await this.appState.refreshSessions(e.project);
  }
}

function leafOf(project: string): string {
  return project.split('/').filter(Boolean).pop() ?? project;
}
