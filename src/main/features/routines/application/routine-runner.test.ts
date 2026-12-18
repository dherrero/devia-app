import { describe, expect, it, vi } from 'vitest';
import type { Routine, RoutineRun } from '../../../../shared/domain/routine';
import type { RunGatewayEvent } from '../../../shared/run-gateway';
import type { BoardPort, CycleTask } from '../domain/board-cycle';
import type { RoutineStore } from '../domain/ports';
import { RoutineRunner, type RoutineRunPort } from './routine-runner';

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
  get last(): RoutineRun { return this.runs[this.runs.length - 1]!; }
}

class FakeBoard implements BoardPort {
  constructor(public tasks: CycleTask[]) {}
  listSpecTasks(): CycleTask[] { return this.tasks; }
  moveTask(_p: string, id: string, column: 'backlog' | 'todo'): void {
    const t = this.tasks.find((x) => x.id === id);
    if (t) t.column = column;
  }
  columns(): string[] { return this.tasks.map((t) => t.column); }
}

const task = (id: string, column: CycleTask['column']): CycleTask => ({ id, title: id, body: '', column });

class FakeGateway implements RoutineRunPort {
  submitted: string[] = [];
  resets = 0;
  stops = 0;
  running = false;
  private listeners: Array<(e: RunGatewayEvent) => void> = [];
  resetSession() { this.resets++; return true; }
  submit(_p: string, text: string) { this.submitted.push(text); return { queued: false }; }
  isRunning() { return this.running; }
  stop() { this.stops++; return true; }
  subscribe(l: (e: RunGatewayEvent) => void) {
    this.listeners.push(l);
    return () => { this.listeners = this.listeners.filter((x) => x !== l); };
  }
  end(over: { code?: number | null; error?: string; project?: string } = {}) {
    const event: RunGatewayEvent = {
      type: 'end',
      project: over.project ?? '/p',
      code: over.code === undefined ? 0 : over.code,
      ...(over.error ? { error: over.error } : {}),
    };
    for (const l of [...this.listeners]) l(event);
  }
  get listenerCount() { return this.listeners.length; }
}

const routine = (over: Partial<Routine> = {}): Routine => ({
  id: 'a',
  name: 'a',
  project: '/p',
  schedule: { kind: 'daily', time: '08:00' },
  action: { kind: 'prompt', text: 'do it' },
  enabled: true,
  createdAt: 0,
  nextRunAt: null,
  ...over,
});

const kanban = (over: Partial<Routine> = {}): Routine =>
  routine({ action: { kind: 'kanban', specId: 'S-1' }, ...over });

function setup(tasks: CycleTask[] = []) {
  const store = new MemStore();
  const board = new FakeBoard(tasks);
  const gateway = new FakeGateway();
  let n = 0;
  let timeoutFn: (() => void) | null = null;
  const runner = new RoutineRunner({
    store,
    board,
    gateway,
    now: () => 1000,
    newId: () => `run-${++n}`,
    setTimeoutFn: (fn) => { timeoutFn = fn; return 1; },
    clearTimeoutFn: () => undefined,
  });
  return { store, board, gateway, runner, fireTimeout: () => timeoutFn?.() };
}

describe('RoutineRunner — prompt action', () => {
  it('runs one turn in a fresh session and completes', async () => {
    const { store, gateway, runner } = setup();
    store.saveRoutine(routine());
    const done = runner.start(routine(), 'schedule');
    expect(gateway.resets).toBe(1);
    expect(gateway.submitted).toEqual(['do it']);
    expect(runner.isBusy('a')).toBe(true);
    gateway.end();
    await done;
    expect(store.last.status).toBe('completed');
    expect(store.last.turns).toBe(1);
    expect(runner.isBusy('a')).toBe(false);
    expect(gateway.listenerCount).toBe(0);
  });

  it('an error end -> failed with the error as note', async () => {
    const { store, gateway, runner } = setup();
    store.saveRoutine(routine());
    const done = runner.start(routine(), 'schedule');
    gateway.end({ code: 1, error: 'rate limited' });
    await done;
    expect(store.last).toMatchObject({ status: 'failed', note: 'rate limited' });
  });

  it('ignores end events of other projects', async () => {
    const { store, gateway, runner } = setup();
    store.saveRoutine(routine());
    const done = runner.start(routine(), 'schedule');
    gateway.end({ project: '/other' });
    expect(runner.isBusy('a')).toBe(true);
    gateway.end();
    await done;
  });

  it('project already running -> skipped, nothing submitted', async () => {
    const { store, gateway, runner } = setup();
    gateway.running = true;
    await runner.start(routine(), 'schedule');
    expect(gateway.submitted).toEqual([]);
    expect(gateway.resets).toBe(0);
    expect(store.last).toMatchObject({ status: 'skipped', note: 'project-busy' });
  });

  it('two routines of one project: the second is skipped while the first runs', async () => {
    const { store, gateway, runner } = setup();
    store.saveRoutine(routine());
    const first = runner.start(routine(), 'schedule');
    await runner.start(routine({ id: 'b' }), 'schedule');
    expect(store.runs.find((r) => r.routineId === 'b')?.status).toBe('skipped');
    expect(gateway.submitted).toHaveLength(1);
    gateway.end();
    await first;
  });

  it('the run time limit stops the project and ends incomplete', async () => {
    const { store, gateway, runner, fireTimeout } = setup();
    store.saveRoutine(routine());
    const done = runner.start(routine(), 'schedule');
    fireTimeout();
    await done;
    expect(gateway.stops).toBe(1);
    expect(store.last.status).toBe('incomplete');
  });
});

describe('RoutineRunner — kanban action', () => {
  it('3 turns to finish; recurring -> board reset to [todo, backlog, backlog]', async () => {
    const { store, board, gateway, runner } = setup([task('T-1', 'todo'), task('T-2', 'backlog'), task('T-3', 'backlog')]);
    const r = kanban();
    store.saveRoutine(r);
    const done = runner.start(r, 'schedule');
    expect(gateway.submitted[0]).toContain('T-1');

    board.tasks[0]!.column = 'done'; board.tasks[1]!.column = 'todo';
    gateway.end();
    expect(gateway.submitted).toHaveLength(2);

    board.tasks[1]!.column = 'done'; board.tasks[2]!.column = 'in_progress';
    gateway.end();
    expect(gateway.submitted).toHaveLength(3);

    board.tasks[2]!.column = 'done';
    gateway.end();
    await done;
    expect(store.last).toMatchObject({ status: 'completed', turns: 3 });
    expect(board.columns()).toEqual(['todo', 'backlog', 'backlog']);
  });

  it('a once schedule leaves the finished board as is', async () => {
    const { store, board, gateway, runner } = setup([task('T-1', 'todo'), task('T-2', 'backlog')]);
    const r = kanban({ schedule: { kind: 'once', at: 5 } });
    store.saveRoutine(r);
    const done = runner.start(r, 'schedule');
    board.tasks.forEach((t) => { t.column = 'done'; });
    gateway.end();
    await done;
    expect(store.last.status).toBe('completed');
    expect(board.columns()).toEqual(['done', 'done']);
  });

  it('an invalid start board -> failed, no submit, board untouched', async () => {
    const { store, board, gateway, runner } = setup([task('T-1', 'backlog'), task('T-2', 'backlog')]);
    await runner.start(kanban(), 'schedule');
    expect(gateway.submitted).toEqual([]);
    expect(gateway.resets).toBe(0);
    expect(store.last.status).toBe('failed');
    expect(store.last.note).toMatch(/T-1/);
    expect(board.columns()).toEqual(['backlog', 'backlog']);
    expect(runner.isBusy('a')).toBe(false);
  });

  it('a blocked task -> waiting, no reset, no further submit', async () => {
    const { store, board, gateway, runner } = setup([task('T-1', 'todo'), task('T-2', 'backlog')]);
    const r = kanban();
    store.saveRoutine(r);
    const done = runner.start(r, 'schedule');
    board.tasks[0]!.column = 'blocked';
    gateway.end();
    await done;
    expect(store.last.status).toBe('waiting');
    expect(gateway.submitted).toHaveLength(1);
    expect(board.columns()).toEqual(['blocked', 'backlog']);
    expect(runner.isBusy('a')).toBe(false);
  });

  it('30 turns without finishing -> incomplete, stop called, no reset', async () => {
    const { store, board, gateway, runner } = setup([task('T-1', 'todo'), task('T-2', 'backlog')]);
    const r = kanban();
    store.saveRoutine(r);
    const done = runner.start(r, 'schedule');
    for (let i = 0; i < 30; i++) gateway.end();
    await done;
    expect(store.last.status).toBe('incomplete');
    expect(store.last.turns).toBe(30);
    expect(gateway.stops).toBeGreaterThan(0);
    expect(board.columns()).toEqual(['todo', 'backlog']);
  });

  it('a routine paused mid-run gets no further turn', async () => {
    const { store, gateway, runner } = setup([task('T-1', 'todo'), task('T-2', 'backlog')]);
    const r = kanban();
    store.saveRoutine(r);
    const done = runner.start(r, 'schedule');
    store.saveRoutine({ ...r, enabled: false });
    gateway.end();
    await done;
    expect(gateway.submitted).toHaveLength(1);
    expect(store.last.status).toBe('incomplete');
  });

  it('passes the routine agent as an override', async () => {
    const { store, gateway, runner } = setup();
    const submit = vi.spyOn(gateway, 'submit');
    store.saveRoutine(routine({ agentId: 'codex' }));
    const done = runner.start(routine({ agentId: 'codex' }), 'schedule');
    expect(submit).toHaveBeenCalledWith('/p', 'do it', {
      mode: 'apply-yolo',
      origin: 'remote',
      agentIdOverride: 'codex',
    });
    gateway.end();
    await done;
  });
});
