import { Injectable, computed, inject, signal } from '@angular/core';
import type { Routine, RoutineRun, RoutineSaveInput } from '../../../../../shared/domain/routine';
import { ElectronApiService } from '../../../core/services/electron-api.service';

/** Renderer view of the routines owned by the main process (S-86). */
@Injectable({ providedIn: 'root' })
export class RoutinesStateService {
  private readonly api = inject(ElectronApiService);

  readonly routines = signal<Routine[]>([]);
  readonly selectedId = signal<string | null>(null);
  /** Runs of the selected routine, newest first. */
  readonly runs = signal<RoutineRun[]>([]);
  readonly loaded = signal(false);

  readonly selected = computed(() => this.routines().find((r) => r.id === this.selectedId()) ?? null);

  constructor() {
    this.api.onRoutinesChanged(() => void this.refresh());
    void this.refresh();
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

  runNow(id: string): Promise<{ ok: boolean; reason?: 'not_found' | 'busy' }> {
    return this.api.routinesRunNow(id);
  }

  private async loadRuns(): Promise<void> {
    const id = this.selectedId();
    this.runs.set(id ? await this.api.routinesRuns(id) : []);
  }
}
