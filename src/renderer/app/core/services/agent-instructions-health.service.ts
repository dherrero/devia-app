import { DestroyRef, Injectable, computed, effect, inject, signal, untracked } from '@angular/core';

import type { AgentInstructionsHealth } from '../../../../shared/domain/agent-instructions';
import { AppStateService } from './app-state.service';
import { ElectronApiService } from './electron-api.service';

/**
 * S-116: the oversized-instructions warning of the selected project, shared by
 * the rail badge and the graph page. Re-read on project switch, when a run ends
 * and when the window regains focus (the file may have changed in an editor).
 */
@Injectable({ providedIn: 'root' })
export class AgentInstructionsHealthService {
  private readonly appState = inject(AppStateService);
  private readonly api = inject(ElectronApiService);

  private readonly _warning = signal<AgentInstructionsHealth | null>(null);
  readonly warning = this._warning.asReadonly();

  private generation = 0;

  constructor() {
    effect(() => {
      this.appState.selectedProject();
      untracked(() => {
        this._warning.set(null);
        void this.refresh();
      });
    });

    const running = computed(() => {
      const project = this.appState.selectedProject();
      return { project, running: project !== null && this.appState.isRunning(project) };
    });
    let previous = untracked(running);
    effect(() => {
      const next = running();
      const ended = previous.project === next.project && previous.running && !next.running;
      previous = next;
      if (ended) untracked(() => void this.refresh());
    });

    const onFocus = (): void => void this.refresh();
    window.addEventListener('focus', onFocus);
    inject(DestroyRef).onDestroy(() => window.removeEventListener('focus', onFocus));
  }

  async refresh(): Promise<void> {
    const token = ++this.generation;
    const project = this.appState.selectedProject();
    let next: AgentInstructionsHealth | null = null;
    if (project !== null) {
      try {
        next = await this.api.agentInstructionsHealth(project);
      } catch {
        // The warning is a nicety: a failed check shows nothing.
      }
    }
    if (token === this.generation) this._warning.set(next);
  }
}
