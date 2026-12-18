/**
 * S-86: routines — AI work Devia launches on its own, on a schedule.
 * Pure types and limits shared by main and renderer.
 */

export type RoutineSchedule =
  | { kind: 'once'; at: number }
  | { kind: 'daily'; time: string } // 'HH:mm', local time
  | { kind: 'weekly'; days: number[]; time: string } // 0 = Sunday .. 6
  | { kind: 'interval'; everyHours: number } // integer >= 1
  | { kind: 'cron'; expr: string }; // 5 fields: m h dom mon dow

export type RoutineAction =
  | { kind: 'prompt'; text: string }
  | { kind: 'kanban'; specId: string };

export interface Routine {
  id: string;
  name: string;
  /** Project path the run belongs to. */
  project: string;
  schedule: RoutineSchedule;
  action: RoutineAction;
  agentId?: string;
  enabled: boolean;
  createdAt: number;
  nextRunAt: number | null;
  lastRunAt?: number;
}

export type RoutineRunStatus =
  | 'running'
  | 'waiting'
  | 'completed'
  | 'incomplete'
  | 'failed'
  | 'skipped'
  | 'interrupted';

export type RoutineTrigger = 'schedule' | 'catchup' | 'manual';

export interface RoutineRun {
  id: string;
  routineId: string;
  trigger: RoutineTrigger;
  startedAt: number;
  endedAt?: number;
  status: RoutineRunStatus;
  turns: number;
  sessionId?: string;
  note?: string;
}

/** A missed run is recovered at startup only when it came due this recently. */
export const CATCHUP_GRACE_MS = 6 * 3600_000;
/** Turns one run may take before it ends as `incomplete`. */
export const MAX_TURNS = 30;
/** Wall-clock budget of one run. */
export const MAX_RUN_MS = 4 * 3600_000;
export const MAX_RUNS_PER_ROUTINE = 50;

/** What the renderer sends to create or edit a routine; the main process fills the rest. */
export interface RoutineSaveInput {
  id?: string;
  name: string;
  project: string;
  schedule: RoutineSchedule;
  action: RoutineAction;
  agentId?: string;
  enabled: boolean;
}

/** Pushed to the renderer after any routine or run change. */
export interface RoutinesChangedEvent {
  at: number;
}
