import { describe, expect, it, vi } from 'vitest';
import type { Routine, RoutineRun, RoutineSaveInput } from '../../../../shared/domain/routine';
import type { RoutineStore } from '../domain/ports';
import { createRoutinesHandlers } from './routines.ipc';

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
  deleteRoutine(id: string) {
    this.routines = this.routines.filter((r) => r.id !== id);
    this.runs = this.runs.filter((r) => r.routineId !== id);
  }
  listRuns(id: string) { return this.runs.filter((r) => r.routineId === id); }
  saveRun(run: RoutineRun) { this.runs.push(run); }
}

const input = (over: Partial<RoutineSaveInput> = {}): RoutineSaveInput => ({
  name: 'Daily',
  project: 'proj',
  schedule: { kind: 'daily', time: '10:00' },
  action: { kind: 'prompt', text: 'hello' },
  enabled: true,
  ...over,
});

function setup() {
  const store = new MemStore();
  const scheduler = { runNow: vi.fn(async () => ({ ok: true })) };
  const handlers = createRoutinesHandlers({
    store,
    scheduler,
    validateProject: (p) => p === 'proj',
    specExists: (_p, s) => s === 'S-1',
    now: () => NOW,
    newId: () => 'id-1',
  });
  return { store, scheduler, handlers };
}

describe('routines handlers — renderer contact and active runs (S-86)', () => {
  it('the first list call tells the scheduler the renderer is up', () => {
    const onRendererContact = vi.fn();
    const handlers = createRoutinesHandlers({
      store: new MemStore(), scheduler: { runNow: vi.fn() } as never,
      validateProject: () => true, specExists: () => true, onRendererContact,
    });
    handlers.list();
    expect(onRendererContact).toHaveBeenCalledTimes(1);
  });

  it('activeRuns returns what the runner reports, or nothing when not wired', () => {
    const live = [{ runKey: 'routine:a:b', routineId: 'a', routineName: 'n', project: 'p', sessionId: 's', runId: 'b', trigger: 'manual' as const }];
    const wired = createRoutinesHandlers({
      store: new MemStore(), scheduler: { runNow: vi.fn() } as never,
      validateProject: () => true, specExists: () => true, activeRuns: () => live,
    });
    expect(wired.activeRuns()).toEqual(live);
    const bare = createRoutinesHandlers({
      store: new MemStore(), scheduler: { runNow: vi.fn() } as never,
      validateProject: () => true, specExists: () => true,
    });
    expect(bare.activeRuns()).toEqual([]);
  });
});

describe('routines handlers', () => {
  it('save computes nextRunAt and persists', () => {
    const { store, handlers } = setup();
    const r = handlers.save(input());
    expect(r).toMatchObject({ id: 'id-1', name: 'Daily', enabled: true, createdAt: NOW });
    expect(r.nextRunAt).toBe(new Date(2026, 11, 18, 10, 0).getTime());
    expect(store.routines).toHaveLength(1);
  });

  it('save stores isolate only when it was asked for (absent keeps meaning the project checkout)', () => {
    const { handlers } = setup();
    expect(handlers.save(input({ isolate: true })).isolate).toBe(true);
    const plain = setup().handlers.save(input());
    expect('isolate' in plain).toBe(false);
    const off = setup().handlers.save(input({ isolate: false }));
    expect('isolate' in off).toBe(false);
  });

  it('save stores openPr only together with isolate, and rejects openPr without the worktree option', () => {
    expect(setup().handlers.save(input({ isolate: true, openPr: true }))).toMatchObject({ isolate: true, openPr: true });
    expect(() => setup().handlers.save(input({ openPr: true }))).toThrow(/worktree option/);
    expect(() => setup().handlers.save(input({ isolate: false, openPr: true }))).toThrow(/worktree option/);
    const plain = setup().handlers.save(input({ isolate: true }));
    expect('openPr' in plain).toBe(false);
  });

  it('save with a paused routine leaves no next run', () => {
    const { handlers } = setup();
    expect(handlers.save(input({ enabled: false })).nextRunAt).toBeNull();
  });

  it.each([
    ['empty name', { name: '   ' }, /name/],
    ['unknown project', { project: 'nope' }, /Unknown project/],
    ['bad cron', { schedule: { kind: 'cron', expr: '* * * *' } }, /schedule/],
    ['empty prompt', { action: { kind: 'prompt', text: ' ' } }, /prompt/],
    ['unknown spec', { action: { kind: 'kanban', specId: 'S-99' } }, /S-99/],
    ['past one-off', { schedule: { kind: 'once', at: NOW - 1 } }, /future/],
  ] as const)('save rejects %s', (_n, over, msg) => {
    const { handlers } = setup();
    expect(() => handlers.save(input(over as Partial<RoutineSaveInput>))).toThrow(msg);
  });

  it('save with an id keeps createdAt and lastRunAt', () => {
    const { store, handlers } = setup();
    store.saveRoutine({ ...handlers.save(input()), createdAt: 5, lastRunAt: 7 });
    const edited = handlers.save(input({ id: 'id-1', name: 'Renamed' }));
    expect(edited).toMatchObject({ name: 'Renamed', createdAt: 5, lastRunAt: 7 });
    expect(store.routines).toHaveLength(1);
  });

  it('save with an unknown id throws', () => {
    expect(() => setup().handlers.save(input({ id: 'ghost' }))).toThrow(/Unknown routine/);
  });

  it('setEnabled false keeps the routine but clears nextRunAt; true recomputes it', () => {
    const { store, handlers } = setup();
    handlers.save(input());
    expect(handlers.setEnabled('id-1', false)).toMatchObject({ enabled: false, nextRunAt: null });
    expect(store.routines[0]!.enabled).toBe(false);
    expect(handlers.setEnabled('id-1', true)!.nextRunAt).toBeGreaterThan(NOW);
    expect(handlers.setEnabled('ghost', true)).toBeNull();
  });

  it('remove deletes the routine and its runs', () => {
    const { store, handlers } = setup();
    handlers.save(input());
    store.runs.push({ id: 'r', routineId: 'id-1', trigger: 'manual', startedAt: 1, status: 'completed', turns: 1 });
    expect(handlers.remove('id-1')).toBe(true);
    expect(store.routines).toEqual([]);
    expect(store.runs).toEqual([]);
    expect(handlers.remove('id-1')).toBe(false);
  });

  it('runNow passes the scheduler answer through', async () => {
    const { scheduler, handlers } = setup();
    scheduler.runNow.mockResolvedValueOnce({ ok: false, reason: 'busy' } as never);
    expect(await handlers.runNow('x')).toEqual({ ok: false, reason: 'busy' });
  });
});
