import { parseRoutineRunKey, type Routine, type RoutineSchedule } from '../../../../shared/domain/routine';
import { nextRunAfter } from '../../../../shared/domain/routine-schedule';

/**
 * S-96: what an agent may do with routines. Pure checks, applied by the main process
 * (never by the MCP): routines run unattended and in yolo mode, so these limits are
 * the only thing standing between an agent and an unbounded recurring workload.
 */

export const MAX_AGENT_ROUTINES_PER_PROJECT = 10;
/** Minimum distance between two consecutive runs of a routine an agent creates. */
export const MIN_GAP_MS = 3_600_000;

export type PolicyResult = { ok: true } | { ok: false; reason: string };

const OK: PolicyResult = { ok: true };
const no = (reason: string): PolicyResult => ({ ok: false, reason });

/** A routine run must not manage routines: it could spawn more of itself. */
export function checkCanWrite(runKey: string | undefined): PolicyResult {
  if (runKey !== undefined && parseRoutineRunKey(runKey) !== null) {
    return no('A routine run cannot create or change routines.');
  }
  return OK;
}

export function checkAgentInput(
  input: { schedule: RoutineSchedule; openPr?: boolean | undefined },
  now: number,
): PolicyResult {
  if (input.openPr === true) {
    return no('Agents cannot enable openPr: pushing and opening a pull request automatically is up to the user.');
  }
  const first = nextRunAfter(input.schedule, now);
  const second = first === null ? null : nextRunAfter(input.schedule, first);
  if (first !== null && second !== null && second - first < MIN_GAP_MS) {
    return no('Runs must be at least 1 hour apart.');
  }
  return OK;
}

export function checkQuota(all: Routine[], project: string): PolicyResult {
  const mine = all.filter((r) => r.project === project && r.createdBy === 'agent').length;
  return mine >= MAX_AGENT_ROUTINES_PER_PROJECT
    ? no(`This project already has ${MAX_AGENT_ROUTINES_PER_PROJECT} routines created by agents. Delete one first.`)
    : OK;
}

/** Only routines an agent created may be changed by an agent. */
export function checkOwnership(routine: Routine | undefined): PolicyResult {
  if (!routine) return no('Unknown routine.');
  if (routine.createdBy !== 'agent') return no('This routine was created by the user: agents cannot change it.');
  return OK;
}
