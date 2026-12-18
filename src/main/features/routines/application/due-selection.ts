import { CATCHUP_GRACE_MS, type Routine } from '../../../../shared/domain/routine';

export type DueDecision = {
  routineId: string;
  action: 'run' | 'catchup' | 'skip-late' | 'skip-busy';
};

/**
 * Which routines are due right now and what to do with each.
 * At startup a due routine is a recovery (`catchup`): one run, however many
 * occurrences were missed. Anything that came due longer ago than the grace is
 * skipped, and so is a routine whose previous run is still alive.
 */
export function selectDue(
  routines: readonly Routine[],
  now: number,
  busy: ReadonlySet<string>,
  opts: { startup: boolean },
): DueDecision[] {
  const out: DueDecision[] = [];
  for (const r of routines) {
    if (!r.enabled || r.nextRunAt === null || r.nextRunAt > now) continue;
    if (busy.has(r.id)) out.push({ routineId: r.id, action: 'skip-busy' });
    else if (now - r.nextRunAt > CATCHUP_GRACE_MS) out.push({ routineId: r.id, action: 'skip-late' });
    else out.push({ routineId: r.id, action: opts.startup ? 'catchup' : 'run' });
  }
  return out;
}
