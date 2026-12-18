import { describe, expect, it, vi } from 'vitest';
import type { Routine, RoutineRun } from '../../../../shared/domain/routine';
import type { RoutineStore } from '../domain/ports';
import { RoutineScheduler, type RoutineExecutor } from './routine-scheduler';

const NOW = new Date(2026, 11, 18, 9, 0).getTime();

class MemStore implements RoutineStore {
  routines: Routine[] = [];
  runs: RoutineRun[] = [];
  renameProject(): number { return 0; }
  deleteProject(): number { return 0; }
  listRoutines() { return this.routines.map((r) => ({ ...r })); }
  saveRoutine(r: Routine) {
    const i = this.routines.findIndex((x) => x.id === r.id);
    if (i >= 0) this.routines[i] = { ...r }; else this.routines.push({ ...r });
  }
  deleteRoutine(id: string) { this.routines = this.routines.filter((r) => r.id !== id); }
  listRuns(id: string) { return this.runs.filter((r) => r.routineId === id); }
  saveRun(run: RoutineRun) {
    const i = this.runs.findIndex((x) => x.id === run.id);
    if (i >= 0) this.runs[i] = { ...run }; else this.runs.push({ ...run });
  }
}

const routine = (over: Partial<Routine> = {}): Routine => ({
  id: 'a',
  name: 'a',
  project: '/p',
  schedule: { kind: 'daily', time: '08:00' },
  action: { kind: 'prompt', text: 'x' },
  enabled: true,
  createdAt: 0,
  nextRunAt: NOW - 1000,
  ...over,
});

function setup(busy = new Set<string>()) {
  const intervalCallbacks: Array<() => void> = [];
  const store = new MemStore();
  const started: Array<[string, string]> = [];
  const executor: RoutineExecutor = {
    start: vi.fn(async (r: Routine, t) => { started.push([r.id, t]); }),
    isBusy: (id) => busy.has(id),
  };
  let n = 0;
  const clearFn = vi.fn();
  const scheduler = new RoutineScheduler({
    store,
    executor,
    now: () => NOW,
    newId: () => `id-${++n}`,
    setIntervalFn: ((cb: () => void) => { intervalCallbacks.push(cb); return { unref: () => undefined }; }) as unknown as typeof setInterval,
    clearIntervalFn: clearFn as unknown as typeof clearInterval,
  });
  return { store, executor, started, scheduler, clearFn, intervalCallbacks };
}

describe('RoutineScheduler', () => {
  it('start() turns leftover running/waiting runs into interrupted', () => {
    const { store, scheduler } = setup();
    store.routines.push(routine({ nextRunAt: NOW + 10_000 }));
    store.runs.push(
      { id: 'r1', routineId: 'a', trigger: 'schedule', startedAt: 1, status: 'running', turns: 1 },
      { id: 'r2', routineId: 'a', trigger: 'schedule', startedAt: 2, status: 'waiting', turns: 1 },
      { id: 'r3', routineId: 'a', trigger: 'schedule', startedAt: 3, status: 'completed', turns: 1 },
    );
    scheduler.start();
    expect(store.runs.map((r) => r.status)).toEqual(['interrupted', 'interrupted', 'completed']);
    scheduler.stop();
  });

  it('a tick starts each due routine once and advances nextRunAt past now', async () => {
    const { store, started, scheduler } = setup();
    store.routines.push(routine());
    await scheduler.tick();
    await scheduler.tick();
    expect(started).toEqual([['a', 'schedule']]);
    const saved = store.routines[0]!;
    expect(saved.nextRunAt).toBeGreaterThan(NOW);
    expect(saved.lastRunAt).toBe(NOW);
  });

  it('startup recovers a missed run as catchup, once', async () => {
    const { store, started, scheduler } = setup();
    store.routines.push(routine({ nextRunAt: NOW - 3600_000 }));
    await scheduler.tick({ startup: true });
    await scheduler.tick();
    expect(started).toEqual([['a', 'catchup']]);
  });

  it('too late: records a skipped run and advances without starting', async () => {
    const { store, started, scheduler } = setup();
    store.routines.push(routine({ nextRunAt: NOW - 7 * 3600_000 }));
    await scheduler.tick({ startup: true });
    expect(started).toEqual([]);
    expect(store.runs[0]).toMatchObject({ status: 'skipped', note: 'late' });
    expect(store.routines[0]!.nextRunAt).toBeGreaterThan(NOW);
  });

  it('busy: records a skipped run and does not start', async () => {
    const { store, started, scheduler } = setup(new Set(['a']));
    store.routines.push(routine());
    await scheduler.tick();
    expect(started).toEqual([]);
    expect(store.runs[0]).toMatchObject({ status: 'skipped', note: 'busy' });
  });

  it('a paused routine is never started', async () => {
    const { store, started, scheduler } = setup();
    store.routines.push(routine({ enabled: false }));
    await scheduler.tick();
    expect(started).toEqual([]);
  });

  it('a finished one-off is disabled with no next run', async () => {
    const { store, scheduler } = setup();
    store.routines.push(routine({ schedule: { kind: 'once', at: NOW - 1000 }, nextRunAt: NOW - 1000 }));
    await scheduler.tick();
    expect(store.routines[0]).toMatchObject({ enabled: false, nextRunAt: null });
  });

  it('runNow on a busy routine is refused and leaves nextRunAt alone', async () => {
    const { store, scheduler } = setup(new Set(['a']));
    store.routines.push(routine({ nextRunAt: NOW + 5000 }));
    expect(await scheduler.runNow('a')).toEqual({ ok: false, reason: 'busy' });
    expect(store.routines[0]!.nextRunAt).toBe(NOW + 5000);
  });

  it('runNow on a paused routine is refused, starts nothing and leaves nextRunAt alone', async () => {
    const { store, started, scheduler } = setup();
    store.routines.push(routine({ enabled: false, nextRunAt: null }));
    expect(await scheduler.runNow('a')).toEqual({ ok: false, reason: 'disabled' });
    expect(started).toEqual([]);
    expect(store.routines[0]!.nextRunAt).toBeNull();
  });

  it('a paused routine with a stale past nextRunAt is not recovered at startup', async () => {
    const { store, started, scheduler } = setup();
    store.routines.push(routine({ enabled: false, nextRunAt: NOW - 1000 }));
    await scheduler.tick({ startup: true });
    expect(started).toEqual([]);
    expect(store.runs).toEqual([]);
  });

  it('runNow: unknown id -> not_found; known -> manual start', async () => {
    const { store, started, scheduler } = setup();
    expect(await scheduler.runNow('zzz')).toEqual({ ok: false, reason: 'not_found' });
    store.routines.push(routine({ nextRunAt: NOW + 5000 }));
    expect(await scheduler.runNow('a')).toEqual({ ok: true });
    expect(started).toEqual([['a', 'manual']]);
  });

  it('an executor failure is recorded as a failed run and does not stop the rest', async () => {
    const { store, executor, started, scheduler } = setup();
    store.routines.push(routine({ id: 'a' }), routine({ id: 'b' }));
    (executor.start as ReturnType<typeof vi.fn>).mockImplementationOnce(async () => { throw new Error('boom'); });
    await scheduler.tick();
    await Promise.resolve();
    await Promise.resolve();
    expect(started.map(([id]) => id)).toEqual(['b']);
    expect(store.runs.find((r) => r.status === 'failed')?.note).toBe('boom');
  });

  it('stop() clears the timer', () => {
    const { scheduler, clearFn } = setup();
    scheduler.start();
    scheduler.stop();
    expect(clearFn).toHaveBeenCalledTimes(1);
  });

  describe('waits for the renderer (a routine chat is built and saved there)', () => {
    it('start() alone launches nothing: no startup recovery and the minute timer does nothing', async () => {
      const { store, started, scheduler, intervalCallbacks } = setup();
      store.routines.push(routine());
      scheduler.start();
      intervalCallbacks[0]!();
      await Promise.resolve();
      expect(started).toEqual([]);
    });

    it('markRendererReady() runs the startup recovery once and then the timer launches runs', async () => {
      const { store, started, scheduler, intervalCallbacks } = setup();
      store.routines.push(routine({ nextRunAt: NOW - 3600_000 }));
      scheduler.start();
      scheduler.markRendererReady();
      await Promise.resolve();
      expect(started).toEqual([['a', 'catchup']]);
      scheduler.markRendererReady(); // idempotent
      await Promise.resolve();
      expect(started).toHaveLength(1);
      store.routines.push(routine({ id: 'b' }));
      intervalCallbacks[0]!();
      await Promise.resolve();
      await Promise.resolve();
      expect(started.map(([id]) => id)).toContain('b');
    });

    it('a renderer that was ready BEFORE start() gets the recovery as soon as start() runs', async () => {
      const { store, started, scheduler } = setup();
      store.routines.push(routine({ nextRunAt: NOW - 1000 }));
      scheduler.markRendererReady();
      expect(started).toEqual([]);
      scheduler.start();
      await Promise.resolve();
      expect(started).toEqual([['a', 'catchup']]);
    });

    it('runNow does not wait for the renderer', async () => {
      const { store, started, scheduler } = setup();
      store.routines.push(routine({ nextRunAt: NOW + 5000 }));
      expect(await scheduler.runNow('a')).toEqual({ ok: true });
      expect(started).toEqual([['a', 'manual']]);
    });
  });
});
