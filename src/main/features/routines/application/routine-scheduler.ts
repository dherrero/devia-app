import { randomUUID } from 'node:crypto';
import type { Routine, RoutineRun, RoutineTrigger } from '../../../../shared/domain/routine';
import { nextRunAfter } from '../../../../shared/domain/routine-schedule';
import type { RoutineStore } from '../domain/ports';
import { selectDue } from './due-selection';

export const TICK_MS = 60_000;

export interface RoutineExecutor {
  /** Resolves when the run ends; the scheduler does not wait for it. */
  start(routine: Routine, trigger: RoutineTrigger): Promise<void>;
  isBusy(routineId: string): boolean;
}

export interface RoutineSchedulerDeps {
  store: RoutineStore;
  executor: RoutineExecutor;
  now?: () => number;
  newId?: () => string;
  setIntervalFn?: typeof setInterval;
  clearIntervalFn?: typeof clearInterval;
}

export class RoutineScheduler {
  private timer: ReturnType<typeof setInterval> | null = null;
  private ticking = false;
  /**
   * A routine's chat is built and saved by the renderer, so nothing is launched by the
   * clock until the renderer is listening (`markRendererReady`). `runNow` is a user
   * action and does not wait.
   */
  private ready = false;
  private readonly now: () => number;
  private readonly newId: () => string;
  private readonly setIntervalFn: typeof setInterval;
  private readonly clearIntervalFn: typeof clearInterval;

  constructor(private readonly deps: RoutineSchedulerDeps) {
    this.now = deps.now ?? Date.now;
    this.newId = deps.newId ?? randomUUID;
    this.setIntervalFn = deps.setIntervalFn ?? setInterval;
    this.clearIntervalFn = deps.clearIntervalFn ?? clearInterval;
  }

  /**
   * Marks runs the previous process left open as interrupted and starts the minute timer.
   * The recovery tick and the periodic ticks wait for `markRendererReady`.
   */
  start(): void {
    if (this.timer) return;
    this.interruptLeftovers();
    this.timer = this.setIntervalFn(() => {
      if (this.ready) this.run();
    }, TICK_MS);
    // Never keep the app alive just for the scheduler.
    (this.timer as { unref?: () => void }).unref?.();
    if (this.ready) this.run({ startup: true });
  }

  /** The renderer is listening: run the startup recovery now (once) and let the clock launch runs. */
  markRendererReady(): void {
    if (this.ready) return;
    this.ready = true;
    if (this.timer) this.run({ startup: true });
  }

  stop(): void {
    if (!this.timer) return;
    this.clearIntervalFn(this.timer);
    this.timer = null;
  }

  private run(options?: Parameters<RoutineScheduler['tick']>[0]): void {
    void Promise.resolve(this.tick(options)).catch((err: unknown) => console.warn('[routines] tick failed:', err));
  }

  async tick(opts: { startup?: boolean } = {}): Promise<void> {
    if (this.ticking) return;
    this.ticking = true;
    try {
      const now = this.now();
      const routines = this.deps.store.listRoutines();
      const busy = new Set(routines.filter((r) => this.deps.executor.isBusy(r.id)).map((r) => r.id));
      for (const d of selectDue(routines, now, busy, { startup: opts.startup === true })) {
        const routine = routines.find((r) => r.id === d.routineId);
        if (!routine) continue;
        // Advance first: a missed backlog must never fire as a burst.
        this.advance(routine, now);
        if (d.action === 'skip-late' || d.action === 'skip-busy') {
          this.recordSkipped(routine, now, d.action === 'skip-late' ? 'late' : 'busy');
          continue;
        }
        this.launch(routine, d.action === 'catchup' ? 'catchup' : 'schedule');
      }
    } finally {
      this.ticking = false;
    }
  }

  async runNow(routineId: string): Promise<{ ok: boolean; reason?: 'not_found' | 'busy' | 'disabled' }> {
    const routine = this.deps.store.listRoutines().find((r) => r.id === routineId);
    if (!routine) return { ok: false, reason: 'not_found' };
    // A paused routine does nothing, not even on demand: re-activate it first.
    if (!routine.enabled) return { ok: false, reason: 'disabled' };
    if (this.deps.executor.isBusy(routineId)) return { ok: false, reason: 'busy' };
    this.launch(routine, 'manual');
    return { ok: true };
  }

  private launch(routine: Routine, trigger: RoutineTrigger): void {
    this.deps.executor.start(routine, trigger).catch((error: unknown) => {
      const now = this.now();
      this.deps.store.saveRun({
        id: this.newId(),
        routineId: routine.id,
        trigger,
        startedAt: now,
        endedAt: now,
        status: 'failed',
        turns: 0,
        note: error instanceof Error ? error.message : String(error),
      });
    });
  }

  private advance(routine: Routine, now: number): void {
    const next = nextRunAfter(routine.schedule, now);
    this.deps.store.saveRoutine({
      ...routine,
      lastRunAt: now,
      nextRunAt: next,
      enabled: next === null ? false : routine.enabled,
    });
  }

  private recordSkipped(routine: Routine, now: number, note: 'late' | 'busy'): void {
    const run: RoutineRun = {
      id: this.newId(),
      routineId: routine.id,
      trigger: 'schedule',
      startedAt: now,
      endedAt: now,
      status: 'skipped',
      turns: 0,
      note,
    };
    this.deps.store.saveRun(run);
  }

  private interruptLeftovers(): void {
    const now = this.now();
    for (const routine of this.deps.store.listRoutines()) {
      for (const run of this.deps.store.listRuns(routine.id)) {
        if (run.status === 'running' || run.status === 'waiting') {
          this.deps.store.saveRun({ ...run, status: 'interrupted', endedAt: now });
        }
      }
    }
  }
}
