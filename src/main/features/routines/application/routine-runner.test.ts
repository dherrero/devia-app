import { describe, expect, it, vi } from 'vitest';
import type { Routine, RoutineRun } from '../../../../shared/domain/routine';
import type { RunGatewayEvent } from '../../../shared/run-gateway';
import type { BoardPort, CycleTask } from '../domain/board-cycle';
import type { RoutineStore } from '../domain/ports';
import type { RoutineSessions } from '../../../shared/ports';
import type { SessionRoutineOrigin } from '../../../../shared/domain/session';
import type { RoutineRunEndedEvent, RoutineRunStartedEvent } from '../../../../shared/domain/routine';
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
  submits: Array<{ project: string; runKey: string; sessionId: string }> = [];
  released: string[] = [];
  stops: string[] = [];
  /** Order of the calls that matter: the session must be registered before the first submit. */
  calls: string[] = [];
  private listeners: Array<(e: RunGatewayEvent) => void> = [];
  submit(project: string, text: string, opts: { runKey: string; sessionId: string }) {
    this.calls.push('submit');
    this.submitted.push(text);
    this.submits.push({ project, runKey: opts.runKey, sessionId: opts.sessionId });
    return { queued: false };
  }
  stop(runKey: string) { this.stops.push(runKey); return true; }
  release(runKey: string) { this.calls.push('release'); this.released.push(runKey); }
  subscribe(l: (e: RunGatewayEvent) => void) {
    this.listeners.push(l);
    return () => { this.listeners = this.listeners.filter((x) => x !== l); };
  }
  /** The identity the most recent run was submitted under (events carry it as `project`). */
  get lastKey(): string { return this.submits[this.submits.length - 1]!.runKey; }
  end(over: { code?: number | null; error?: string; project?: string } = {}) {
    const event: RunGatewayEvent = {
      type: 'end',
      project: over.project ?? this.lastKey,
      code: over.code === undefined ? 0 : over.code,
      ...(over.error ? { error: over.error } : {}),
    };
    for (const l of [...this.listeners]) l(event);
  }
  get listenerCount() { return this.listeners.length; }
}

class FakeSessions implements RoutineSessions {
  registered: Array<{ project: string; sessionId: string; routine: SessionRoutineOrigin }> = [];
  private seq = 0;
  constructor(private readonly calls: string[]) {}
  newSessionId() { return `session-${++this.seq}`; }
  register(project: string, sessionId: string, routine: SessionRoutineOrigin) {
    this.calls.push('register');
    this.registered.push({ project, sessionId, routine });
  }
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
  const sessions = new FakeSessions(gateway.calls);
  const startedEvents: RoutineRunStartedEvent[] = [];
  const endedEvents: RoutineRunEndedEvent[] = [];
  let n = 0;
  let timeoutFn: (() => void) | null = null;
  const runner = new RoutineRunner({
    store,
    board,
    gateway,
    sessions,
    events: {
      started: (e) => { gateway.calls.push('started'); startedEvents.push(e); },
      ended: (e) => { gateway.calls.push('ended'); endedEvents.push(e); },
    },
    now: () => 1000,
    newId: () => `run-${++n}`,
    setTimeoutFn: (fn) => { timeoutFn = fn; return 1; },
    clearTimeoutFn: () => undefined,
  });
  return { store, board, gateway, sessions, runner, startedEvents, endedEvents, fireTimeout: () => timeoutFn?.() };
}

describe('RoutineRunner — prompt action', () => {
  it('runs one turn in a fresh session and completes', async () => {
    const { store, gateway, runner } = setup();
    store.saveRoutine(routine());
    const done = runner.start(routine(), 'schedule');
    expect(gateway.submitted).toEqual(['do it']);
    expect(gateway.submits[0]).toMatchObject({ project: '/p', runKey: expect.stringMatching(/^routine:a:/), sessionId: 'session-1' });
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

  it('ignores end events of the project path and of other runs: only its own key ends it', async () => {
    const { store, gateway, runner } = setup();
    store.saveRoutine(routine());
    const done = runner.start(routine(), 'schedule');
    gateway.end({ project: '/p' });
    gateway.end({ project: 'routine:a:someone-else' });
    expect(runner.isBusy('a')).toBe(true);
    gateway.end();
    await done;
  });

  it('starts even when the user is working in the same project: nothing about the project gates it', async () => {
    const { store, gateway, runner } = setup();
    store.saveRoutine(routine());
    const done = runner.start(routine(), 'schedule');
    expect(gateway.submitted).toEqual(['do it']);
    expect(gateway.submits[0]!.runKey).not.toBe('/p');
    gateway.end();
    await done;
    expect(store.last.status).toBe('completed');
  });

  it('two routines of one project run at the same time, each under its own key and session', async () => {
    const { store, gateway, runner } = setup();
    store.saveRoutine(routine());
    store.saveRoutine(routine({ id: 'b' }));
    const first = runner.start(routine(), 'schedule');
    const second = runner.start(routine({ id: 'b' }), 'schedule');
    expect(gateway.submits).toHaveLength(2);
    expect(gateway.submits[0]!.runKey).not.toBe(gateway.submits[1]!.runKey);
    expect(gateway.submits[0]!.sessionId).not.toBe(gateway.submits[1]!.sessionId);
    gateway.end({ project: gateway.submits[0]!.runKey });
    await first;
    expect(runner.isBusy('a')).toBe(false);
    expect(runner.isBusy('b')).toBe(true);
    gateway.end({ project: gateway.submits[1]!.runKey });
    await second;
    expect(store.runs.filter((r) => r.status === 'completed')).toHaveLength(2);
  });

  it('the same routine already running is skipped (busy)', async () => {
    const { store, gateway, runner } = setup();
    store.saveRoutine(routine());
    const first = runner.start(routine(), 'schedule');
    await runner.start(routine(), 'schedule');
    expect(store.runs.find((r) => r.status === 'skipped')).toMatchObject({ note: 'busy' });
    expect(gateway.submitted).toHaveLength(1);
    gateway.end();
    await first;
  });

  it('releases the run registry record once, on every way a run can end', async () => {
    const { store, gateway, runner } = setup();
    store.saveRoutine(routine());
    const done = runner.start(routine(), 'schedule');
    const key = gateway.lastKey;
    gateway.end({ code: 1, error: 'boom' });
    await done;
    expect(gateway.released).toEqual([key]);
  });

  it('registers the tagged session under the project BEFORE the first submit', async () => {
    const { store, gateway, sessions, runner } = setup();
    store.saveRoutine(routine());
    const done = runner.start(routine(), 'schedule');
    expect(gateway.calls).toEqual(['register', 'started', 'submit']);
    expect(sessions.registered).toEqual([
      { project: '/p', sessionId: 'session-1', routine: { id: 'a', name: 'a', runId: 'run-1' } },
    ]);
    expect(gateway.submits[0]!.sessionId).toBe('session-1');
    gateway.end();
    await done;
  });

  it('emits started once (before submit, with the session and key) and ended once (after release, with the final status)', async () => {
    const { store, gateway, runner, startedEvents, endedEvents } = setup();
    store.saveRoutine(routine());
    const done = runner.start(routine(), 'manual');
    expect(startedEvents).toEqual([
      {
        runKey: gateway.lastKey, routineId: 'a', routineName: 'a', project: '/p',
        sessionId: 'session-1', runId: 'run-1', trigger: 'manual',
      },
    ]);
    expect(runner.activeRuns()).toEqual(startedEvents);
    gateway.end({ code: 1, error: 'boom' });
    await done;
    expect(endedEvents).toEqual([
      { runKey: startedEvents[0]!.runKey, routineId: 'a', project: '/p', sessionId: 'session-1', status: 'failed' },
    ]);
    expect(gateway.calls).toEqual(['register', 'started', 'submit', 'release', 'ended']);
    expect(runner.activeRuns()).toEqual([]);
  });

  it('a refused start emits no events', async () => {
    const { store, runner, startedEvents, endedEvents } = setup([task('T-1', 'backlog'), task('T-2', 'backlog')]);
    store.saveRoutine(kanban());
    await runner.start(kanban(), 'schedule');
    expect(startedEvents).toEqual([]);
    expect(endedEvents).toEqual([]);
  });

  it('a start that is refused (busy, invalid board) registers no session', async () => {
    const { store, sessions, runner } = setup([task('T-1', 'backlog'), task('T-2', 'backlog')]);
    store.saveRoutine(kanban());
    await runner.start(kanban(), 'schedule');
    expect(sessions.registered).toEqual([]);
  });

  it('records the session id on the run', async () => {
    const { store, gateway, runner } = setup();
    store.saveRoutine(routine());
    const done = runner.start(routine(), 'schedule');
    gateway.end();
    await done;
    expect(store.last.sessionId).toBe('session-1');
  });

  it('the run time limit stops the project and ends incomplete', async () => {
    const { store, gateway, runner, fireTimeout } = setup();
    store.saveRoutine(routine());
    const done = runner.start(routine(), 'schedule');
    const key = gateway.lastKey;
    fireTimeout();
    await done;
    expect(gateway.stops).toEqual([key]);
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
    expect(gateway.stops).toHaveLength(1);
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
      runKey: gateway.lastKey,
      sessionId: 'session-1',
      agentIdOverride: 'codex',
    });
    gateway.end();
    await done;
  });
});
