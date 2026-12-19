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
  /**
   * Run in its own git worktree, so routines (and the user) cannot collide on one checkout.
   * Absent = the project checkout (what routines saved before this option did).
   */
  isolate?: boolean;
  /**
   * With `isolate`: when the run finishes, commit, push and open a PR in code, then remove the
   * worktree. Never set without `isolate`.
   */
  openPr?: boolean;
  /** S-96: set by the main process when an agent created the routine; absent = created by the user. */
  createdBy?: 'agent';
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
  /** Branch that holds the run's work when its worktree was kept. */
  branch?: string;
  /** The pull request the run opened (routines with `openPr`). */
  prUrl?: string;
}

/** Identity a routine run lives under (registry record, queue, events), apart from the project's own. */
export function routineRunKey(routineId: string, runId: string): string {
  return `routine:${routineId}:${runId}`;
}

const ROUTINE_RUN_KEY = /^routine:([^:]+):([^:]+)$/;

/** The routine and run a key belongs to, or null when it is not a routine run key. */
export function parseRoutineRunKey(key: string): { routineId: string; runId: string } | null {
  const m = ROUTINE_RUN_KEY.exec(key);
  return m ? { routineId: m[1] as string, runId: m[2] as string } : null;
}

/** A missed run is recovered at startup only when it came due this recently. */
export const CATCHUP_GRACE_MS = 6 * 3600_000;
/** Turns one run may take before it ends as `incomplete`. */
export const MAX_TURNS = 30;
/** Wall-clock budget of one run. */
export const MAX_RUN_MS = 4 * 3600_000;
export const MAX_RUNS_PER_ROUTINE = 50;
/** Automatic repair turns a failing commit/push hook may trigger before the run gives up. */
export const MAX_REPAIR_ROUNDS = 2;

/** What the renderer sends to create or edit a routine; the main process fills the rest. */
export interface RoutineSaveInput {
  id?: string;
  name: string;
  project: string;
  schedule: RoutineSchedule;
  action: RoutineAction;
  agentId?: string;
  isolate?: boolean;
  openPr?: boolean;
  enabled: boolean;
}

/** Pushed to the renderer after any routine or run change. */
export interface RoutinesChangedEvent {
  at: number;
}

/** Pushed to the renderer when a routine run begins, BEFORE its first stream line. */
export interface RoutineRunStartedEvent {
  runKey: string;
  routineId: string;
  routineName: string;
  project: string;
  sessionId: string;
  runId: string;
  trigger: RoutineTrigger;
  /** Set when the run executes inside its own git worktree. */
  workdir?: string;
  worktreeBranch?: string;
}

/** Pushed after the run reached its final status and its registry record was released. */
export interface RoutineRunEndedEvent {
  runKey: string;
  routineId: string;
  project: string;
  sessionId: string;
  status: RoutineRunStatus;
}
