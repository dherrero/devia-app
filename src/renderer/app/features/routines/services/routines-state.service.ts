import { Injectable, computed, effect, inject, signal, untracked } from '@angular/core';
import type { Routine, RoutineRun, RoutineSaveInput } from '../../../../../shared/domain/routine';
import { AppStateService } from '../../../core/services/app-state.service';
import { ElectronApiService } from '../../../core/services/electron-api.service';

/** Renderer view of the routines owned by the main process (S-86). */
@Injectable({ providedIn: 'root' })
export class RoutinesStateService {
  private readonly api = inject(ElectronApiService);
  private readonly appState = inject(AppStateService);

  readonly routines = signal<Routine[]>([]);
  readonly selectedId = signal<string | null>(null);
  /** Runs of the selected routine, newest first. */
  readonly runs = signal<RoutineRun[]>([]);
  readonly loaded = signal(false);

  /** The panel always refers to the active project (workspace-relative path). */
  readonly activeProject = computed(() => this.appState.selectedProject());

  /** Routines of the active project only, by name. Other projects' routines stay stored, just not shown. */
  readonly projectRoutines = computed(() => {
    const project = this.activeProject();
    if (!project) return [];
    return this.routines()
      .filter((r) => r.project === project)
      .sort((a, b) => a.name.localeCompare(b.name));
  });

  /** project -> number of ACTIVE (enabled) routines; paused ones do not count. Drives the badges. */
  readonly activeCountByProject = computed<ReadonlyMap<string, number>>(() => {
    const counts = new Map<string, number>();
    for (const r of this.routines()) {
      if (r.enabled) counts.set(r.project, (counts.get(r.project) ?? 0) + 1);
    }
    return counts;
  });

  readonly activeCountForActive = computed(() => this.activeCountByProject().get(this.activeProject() ?? '') ?? 0);

  /** Looked up only inside the active project's routines. */
  readonly selected = computed(() => this.projectRoutines().find((r) => r.id === this.selectedId()) ?? null);

  constructor() {
    this.api.onRoutinesChanged(() => void this.refresh());
    void this.refresh();

    // Switching project drops the selection: nothing from another project stays on screen.
    effect(() => {
      this.activeProject();
      untracked(() => {
        if (this.selectedId() !== null) void this.select(null);
      });
    });
  }

  async refresh(): Promise<void> {
    const list = await this.api.routinesList();
    this.routines.set(list);
    this.loaded.set(true);
    const id = this.selectedId();
    if (id && !list.some((r) => r.id === id)) this.selectedId.set(null);
    await this.loadRuns();
  }

  async select(id: string | null): Promise<void> {
    this.selectedId.set(id);
    await this.loadRuns();
  }

  /** Rejects with the main process message when the input is invalid. */
  async save(input: RoutineSaveInput): Promise<Routine> {
    const saved = await this.api.routinesSave(input);
    await this.refresh();
    this.selectedId.set(saved.id);
    await this.loadRuns();
    return saved;
  }

  async remove(id: string): Promise<void> {
    await this.api.routinesDelete(id);
    await this.refresh();
  }

  async setEnabled(id: string, enabled: boolean): Promise<void> {
    await this.api.routinesSetEnabled(id, enabled);
    await this.refresh();
  }

  runNow(id: string): Promise<{ ok: boolean; reason?: 'not_found' | 'busy' | 'disabled' }> {
    return this.api.routinesRunNow(id);
  }

  private async loadRuns(): Promise<void> {
    const id = this.selectedId();
    this.runs.set(id ? await this.api.routinesRuns(id) : []);
  }
}
