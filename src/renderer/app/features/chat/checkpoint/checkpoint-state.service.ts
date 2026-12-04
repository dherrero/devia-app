import { Injectable, inject, signal } from '@angular/core';

import type { CheckpointSuggestion } from '../../../../../shared/domain/checkpoint';
import { ElectronApiService } from '../../../core/services/electron-api.service';

/**
 * The latest clean-cut suggestion of each project (S-70). Main decides and
 * saves the checkpoint; this only remembers what to show until the user acts.
 * Keyed by the base project name, the same key the runs use.
 */
@Injectable({ providedIn: 'root' })
export class CheckpointStateService {
  private readonly api = inject(ElectronApiService);
  private readonly latest = signal<ReadonlyMap<string, CheckpointSuggestion>>(new Map());

  constructor() {
    this.api.onCheckpointSuggested((suggestion) => {
      this.latest.update((m) => new Map(m).set(suggestion.project, suggestion));
    });
    // A reset ends the session the brief was about: do not keep offering it.
    this.api.onSessionReset((e) => this.dismiss(e.project));
  }

  forProject(project: string | null | undefined): CheckpointSuggestion | null {
    return project ? (this.latest().get(project) ?? null) : null;
  }

  dismiss(project: string): void {
    this.latest.update((m) => {
      if (!m.has(project)) return m;
      const next = new Map(m);
      next.delete(project);
      return next;
    });
  }
}
