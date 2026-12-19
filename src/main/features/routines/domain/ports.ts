import type { Routine, RoutineRun } from '../../../../shared/domain/routine';

export interface RoutineStore {
  listRoutines(): Routine[];
  /** Insert or replace by id. */
  saveRoutine(r: Routine): void;
  /** Also drops its runs. */
  deleteRoutine(id: string): void;
  /** Newest first. */
  listRuns(routineId: string): RoutineRun[];
  /** Insert or replace by id; keeps only the newest MAX_RUNS_PER_ROUTINE. */
  saveRun(run: RoutineRun): void;
  /** Rewrites `from` and every `from/…` project to `to`; returns how many routines changed. */
  renameProject(from: string, to: string): number;
  /** Deletes the routines (and runs) of `rel` and every `rel/…`; returns how many routines went. */
  deleteProject(rel: string): number;
}
