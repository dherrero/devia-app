import { describe, expect, it, vi } from 'vitest';
import type { Routine, RoutineRun } from '../../../../shared/domain/routine';
import type { RunGatewayEvent } from '../../../shared/run-gateway';
import type { BoardPort, CycleTask } from '../domain/board-cycle';
import type { RoutineStore } from '../domain/ports';
import type { FinishedWorktree, PreparedWorktree, RoutineSessions, RoutineWorktrees } from '../../../shared/ports';
import type { SessionRoutineOrigin } from '../../../../shared/domain/session';
import type { RoutineRunEndedEvent, RoutineRunStartedEvent } from '../../../../shared/domain/routine';
import type { GitStep, RoutineGit } from '../domain/git-ports';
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
  submitOpts: Array<Record<string, unknown>> = [];
  released: string[] = [];
  stops: string[] = [];
  /** Order of the calls that matter: the session must be registered before the first submit. */
  calls: string[] = [];
  private listeners: Array<(e: RunGatewayEvent) => void> = [];
  submit(project: string, text: string, opts: { runKey: string; sessionId: string; isolate?: boolean }) {
    this.submitOpts.push({ ...opts });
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

class FakeWorktrees implements RoutineWorktrees {
  prepared: Array<{ project: string; sessionId: string }> = [];
  finished: Array<{ project: string; sessionId: string; routineName: string; at: number }> = [];
  prepareResult: PreparedWorktree = { ok: true, workdir: '/wt/s1', branch: 'devia/session-s1' };
  finishResult: FinishedWorktree = { kept: false, branch: 'devia/session-s1', committed: false, uncommitted: false };
  constructor(private readonly calls: string[]) {}
  prepare(project: string, sessionId: string): PreparedWorktree {
    this.calls.push('prepare');
    this.prepared.push({ project, sessionId });
    return this.prepareResult;
  }
  /** Holds `finish` open, like a slow commit hook. */
  gate: Promise<void> = Promise.resolve();
  async finish(project: string, sessionId: string, ctx: { routineName: string; at: number }): Promise<FinishedWorktree> {
    this.calls.push('finish');
    this.finished.push({ project, sessionId, ...ctx });
    await this.gate;
    return this.finishResult;
  }
}

class FakeGit implements RoutineGit {
  calls: string[] = [];
  dirty = true;
  ahead: number | null = 0;
  /** Results popped in order; the last one repeats. */
  commits: GitStep[] = [{ ok: true, output: '' }];
  pushes: GitStep[] = [{ ok: true, output: '' }];
  pr: GitStep & { url?: string } = { ok: true, output: '', url: 'https://github.com/o/r/pull/9' };
  removed: Array<[string, string, string]> = [];
  private take(list: GitStep[]): GitStep { return list.length > 1 ? list.shift()! : list[0]!; }
  async status() { this.calls.push('status'); return { dirty: this.dirty, ahead: this.ahead }; }
  async diffStat() { return ''; }
  async commitAll() { this.calls.push('commit'); const r = this.take(this.commits); if (r.ok) this.dirty = false; return r; }
  async push() { this.calls.push('push'); return this.take(this.pushes); }
  async openPr() { this.calls.push('pr'); return this.pr; }
  removeWorktree(project: string, sessionId: string, branch: string) { this.calls.push('remove'); this.removed.push([project, sessionId, branch]); }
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

function setup(tasks: CycleTask[] = [], opts: { withWorktrees?: boolean; withGit?: boolean } = {}) {
  const store = new MemStore();
  const board = new FakeBoard(tasks);
  const gateway = new FakeGateway();
  const sessions = new FakeSessions(gateway.calls);
  const worktrees = new FakeWorktrees(gateway.calls);
  const git = new FakeGit();
  const startedEvents: RoutineRunStartedEvent[] = [];
  const endedEvents: RoutineRunEndedEvent[] = [];
  let n = 0;
  let timeoutFn: (() => void) | null = null;
  const runner = new RoutineRunner({
    store,
    board,
    gateway,
    sessions,
    ...(opts.withWorktrees && { worktrees }),
    ...(opts.withGit && { git }),
    events: {
      started: (e) => { gateway.calls.push('started'); startedEvents.push(e); },
      ended: (e) => { gateway.calls.push('ended'); endedEvents.push(e); },
    },
    now: () => 1000,
    newId: () => `run-${++n}`,
    setTimeoutFn: (fn) => { timeoutFn = fn; return 1; },
    clearTimeoutFn: () => undefined,
  });
  return { store, board, gateway, sessions, worktrees, git, runner, startedEvents, endedEvents, fireTimeout: () => timeoutFn?.() };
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

  it('a once routine is not stopped by having spent its schedule (S-108 Z4-8)', async () => {
    const { store, gateway, runner } = setup([task('T-1', 'todo'), task('T-2', 'backlog')]);
    const r = kanban({ schedule: { kind: 'once', at: 5 } });
    // What the scheduler saves before launching a one-off.
    store.saveRoutine({ ...r, enabled: false, nextRunAt: null });
    void runner.start(r, 'schedule');

    gateway.end();
    await new Promise((resolve) => setTimeout(resolve, 0));

    expect(gateway.submitted).toHaveLength(2);
  });

  it('pausing a one-off that was run by hand still stops it', async () => {
    const { store, gateway, runner } = setup([task('T-1', 'todo'), task('T-2', 'backlog')]);
    const r = kanban({ schedule: { kind: 'once', at: 5 } });
    store.saveRoutine({ ...r, enabled: true, nextRunAt: 5 });
    void runner.start(r, 'manual');
    store.saveRoutine({ ...r, enabled: false, nextRunAt: null });

    gateway.end();
    await new Promise((resolve) => setTimeout(resolve, 0));

    expect(gateway.submitted).toHaveLength(1);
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

describe('RoutineRunner — optional git worktree (S-86)', () => {
  it('prepares the worktree BEFORE the session, the started event and the first submit, and runs isolated in it', async () => {
    const { store, gateway, worktrees, runner, startedEvents } = setup([], { withWorktrees: true });
    const r = routine({ isolate: true });
    store.saveRoutine(r);
    const done = runner.start(r, 'schedule');
    expect(gateway.calls).toEqual(['prepare', 'register', 'started', 'submit']);
    expect(worktrees.prepared).toEqual([{ project: '/p', sessionId: 'session-1' }]);
    expect(startedEvents[0]).toMatchObject({ workdir: '/wt/s1', worktreeBranch: 'devia/session-s1' });
    expect(gateway.submitOpts[0]).toMatchObject({ isolate: true, sessionId: 'session-1' });
    gateway.end();
    await done;
  });

  it('an untouched worktree is removed by finish and leaves no branch on the run', async () => {
    const { store, gateway, worktrees, runner } = setup([], { withWorktrees: true });
    const r = routine({ isolate: true });
    store.saveRoutine(r);
    const done = runner.start(r, 'schedule');
    gateway.end();
    await done;
    expect(worktrees.finished).toHaveLength(1);
    expect(worktrees.finished[0]).toMatchObject({ project: '/p', sessionId: 'session-1', routineName: 'a' });
    expect(store.last.branch).toBeUndefined();
    expect(store.last.note).toBeUndefined();
  });

  it('a worktree with work is kept: the run records the branch and says so', async () => {
    const { store, gateway, worktrees, runner } = setup([], { withWorktrees: true });
    worktrees.finishResult = { kept: true, branch: 'devia/session-s1', committed: true, uncommitted: false };
    const r = routine({ isolate: true });
    store.saveRoutine(r);
    const done = runner.start(r, 'schedule');
    gateway.end();
    await done;
    expect(store.last.status).toBe('completed');
    expect(store.last.branch).toBe('devia/session-s1');
    expect(store.last.note).toContain('devia/session-s1');
  });

  it('warns that uncommitted work can be lost when the snapshot commit failed', async () => {
    const { store, gateway, worktrees, runner } = setup([], { withWorktrees: true });
    worktrees.finishResult = { kept: true, branch: 'devia/session-s1', committed: false, uncommitted: true };
    const r = routine({ isolate: true });
    store.saveRoutine(r);
    const done = runner.start(r, 'schedule');
    gateway.end({ code: 1, error: 'boom' });
    await done;
    expect(store.last.status).toBe('failed');
    expect(store.last.note).toMatch(/boom/);
    expect(store.last.note).toMatch(/UNCOMMITTED/);
  });

  it('a session that cannot be stored fails the run and leaves the routine free', async () => {
    const { store, sessions, worktrees, runner } = setup([], { withWorktrees: true });
    sessions.register = () => { throw new Error('ENOSPC'); };
    const r = routine({ isolate: true });
    store.saveRoutine(r);
    await runner.start(r, 'schedule');
    expect(store.last.status).toBe('failed');
    expect(store.last.note).toContain('ENOSPC');
    expect(worktrees.finished).toHaveLength(1);
    await runner.start(r, 'schedule');
    expect(store.last.note).toContain('ENOSPC'); // not "busy"
  });

  it('the run stays open until the worktree snapshot is done', async () => {
    const { store, gateway, worktrees, runner } = setup([], { withWorktrees: true });
    let release = (): void => undefined;
    worktrees.gate = new Promise<void>((r) => { release = r; });
    const r = routine({ isolate: true });
    store.saveRoutine(r);
    const done = runner.start(r, 'schedule');
    gateway.end();
    await Promise.resolve();
    expect(store.last.status).toBe('running');
    release();
    await done;
    expect(store.last.status).toBe('completed');
  });

  it('finish runs on every terminal status of an isolated run', async () => {
    const { store, gateway, worktrees, runner } = setup([], { withWorktrees: true });
    const r = routine({ isolate: true });
    store.saveRoutine(r);
    const done = runner.start(r, 'schedule');
    gateway.end({ code: 1, error: 'x' });
    await done;
    expect(worktrees.finished).toHaveLength(1);
  });

  it('a worktree that cannot be created fails the run cleanly: no session, no events, no submit, nothing to release', async () => {
    const { store, gateway, sessions, worktrees, runner, startedEvents, endedEvents } = setup([], { withWorktrees: true });
    worktrees.prepareResult = { ok: false, reason: 'needs a git repository with at least one commit' };
    const r = routine({ isolate: true });
    store.saveRoutine(r);
    await runner.start(r, 'schedule');
    expect(store.last).toMatchObject({ status: 'failed', note: 'needs a git repository with at least one commit' });
    expect(sessions.registered).toEqual([]);
    expect(gateway.submitted).toEqual([]);
    expect(gateway.released).toEqual([]);
    expect(startedEvents).toEqual([]);
    expect(endedEvents).toEqual([]);
    expect(worktrees.finished).toEqual([]);
    expect(runner.isBusy('a')).toBe(false);
  });

  it('an isolated routine without a worktrees port cannot start (it never falls back to the checkout)', async () => {
    const { store, gateway, runner } = setup([]);
    const r = routine({ isolate: true });
    store.saveRoutine(r);
    await runner.start(r, 'schedule');
    expect(store.last.status).toBe('failed');
    expect(gateway.submitted).toEqual([]);
  });

  it('a routine without isolate never touches worktrees and submits without isolation', async () => {
    const { store, gateway, worktrees, runner, startedEvents } = setup([], { withWorktrees: true });
    store.saveRoutine(routine());
    const done = runner.start(routine(), 'schedule');
    expect(worktrees.prepared).toEqual([]);
    expect(gateway.submitOpts[0]).not.toHaveProperty('isolate');
    expect(startedEvents[0]).not.toHaveProperty('workdir');
    gateway.end();
    await done;
    expect(worktrees.finished).toEqual([]);
  });

  it('two isolated routines of one project get different sessions and worktrees', async () => {
    const { store, gateway, worktrees, runner } = setup([], { withWorktrees: true });
    store.saveRoutine(routine({ isolate: true }));
    store.saveRoutine(routine({ id: 'b', isolate: true }));
    const first = runner.start(routine({ isolate: true }), 'schedule');
    const second = runner.start(routine({ id: 'b', isolate: true }), 'schedule');
    expect(worktrees.prepared.map((p) => p.sessionId)).toEqual(['session-1', 'session-2']);
    gateway.end({ project: gateway.submits[0]!.runKey });
    gateway.end({ project: gateway.submits[1]!.runKey });
    await Promise.all([first, second]);
    expect(worktrees.finished.map((f) => f.sessionId).sort()).toEqual(['session-1', 'session-2']);
  });
});

/** Let the runner's async finalization (git calls) settle after an `end` event. */
const settle = async (): Promise<void> => { for (let i = 0; i < 8; i++) await Promise.resolve(); };

describe('RoutineRunner — open a PR and clean the worktree (S-86)', () => {
  const prRoutine = (over: Partial<Routine> = {}): Routine => routine({ isolate: true, openPr: true, ...over });
  const setupPr = (tasks: CycleTask[] = []) => setup(tasks, { withWorktrees: true, withGit: true });

  it('work done → commit, push, PR, worktree removed: completed with the PR link and no kept branch', async () => {
    const { store, gateway, git, worktrees, runner } = setupPr();
    store.saveRoutine(prRoutine());
    const done = runner.start(prRoutine(), 'schedule');
    gateway.end();
    await settle();
    await done;
    expect(git.calls).toEqual(['status', 'commit', 'push', 'pr', 'remove']);
    expect(store.last).toMatchObject({ status: 'completed', prUrl: 'https://github.com/o/r/pull/9' });
    expect(store.last.note).toContain('https://github.com/o/r/pull/9');
    expect(store.last.branch).toBeUndefined();
    expect(worktrees.finished).toEqual([]); // the finalizer handled the worktree: no second snapshot/cleanup
    expect(git.removed).toEqual([['/p', 'session-1', 'devia/session-s1']]);
  });

  it('nothing produced → the worktree is removed, the run completes, no PR', async () => {
    const { store, gateway, git, runner } = setupPr();
    git.dirty = false;
    git.ahead = 0;
    store.saveRoutine(prRoutine());
    const done = runner.start(prRoutine(), 'schedule');
    gateway.end();
    await settle();
    await done;
    expect(git.calls).toEqual(['status', 'remove']);
    expect(store.last.status).toBe('completed');
    expect(store.last.prUrl).toBeUndefined();
  });

  it('a hook that rejects the commit once: ONE automatic repair turn in the same session, then the PR', async () => {
    const { store, gateway, git, runner } = setupPr();
    git.commits = [{ ok: false, output: 'husky - pre-commit hook exited with code 1\neslint: 3 errors', reason: 'hook' }, { ok: true, output: '' }];
    store.saveRoutine(prRoutine());
    const done = runner.start(prRoutine(), 'schedule');
    const key = gateway.lastKey;
    gateway.end();
    await settle();

    // The repair turn went to the SAME run identity/session, with the hook output as fenced data.
    expect(gateway.submitted).toHaveLength(2);
    expect(gateway.submits[1]).toMatchObject({ runKey: key, sessionId: 'session-1' });
    expect(gateway.submitted[1]).toContain('Revisa qué ha fallado');
    expect(gateway.submitted[1]).toContain('eslint: 3 errors');
    expect(gateway.submitted[1]).toContain('No hagas commit, push ni PR');
    expect(git.removed).toEqual([]); // nothing deleted while repairing

    gateway.end(); // the repair turn finished
    await settle();
    await done;
    expect(git.calls).toEqual(['status', 'commit', 'status', 'commit', 'push', 'pr', 'remove']);
    expect(store.last).toMatchObject({ status: 'completed', prUrl: 'https://github.com/o/r/pull/9' });
    expect(store.last.turns).toBe(2);
  });

  it('a hook that keeps failing: two repair turns at most, then failed with the branch kept and NOTHING deleted', async () => {
    const { store, gateway, git, runner } = setupPr();
    git.commits = [{ ok: false, output: 'lint-staged failed', reason: 'hook' }];
    store.saveRoutine(prRoutine());
    const done = runner.start(prRoutine(), 'schedule');
    gateway.end();
    await settle();
    gateway.end();
    await settle();
    gateway.end();
    await settle();
    await done;
    expect(gateway.submitted).toHaveLength(3); // kickoff + 2 repair turns
    expect(store.last.status).toBe('failed');
    expect(store.last.note).toMatch(/^commit: a git hook rejected it/);
    expect(store.last.note).toContain('devia/session-s1');
    expect(store.last.branch).toBe('devia/session-s1');
    expect(git.removed).toEqual([]);
    expect(git.calls).not.toContain('push');
  });

  it.each([
    ['no remote', 'no-remote', "there is no remote 'origin'"],
    ['bad auth', 'auth', 'authentication failed'],
  ] as const)('a push failing for %s is not repaired: failed at once, worktree kept', async (_n, reason, text) => {
    const { store, gateway, git, runner } = setupPr();
    git.pushes = [{ ok: false, output: 'x', reason }];
    store.saveRoutine(prRoutine());
    const done = runner.start(prRoutine(), 'schedule');
    gateway.end();
    await settle();
    await done;
    expect(gateway.submitted).toHaveLength(1);
    expect(store.last.status).toBe('failed');
    expect(store.last.note).toContain(text);
    expect(git.removed).toEqual([]);
  });

  it('gh missing or not logged in: failed with a readable reason, branch kept', async () => {
    const { store, gateway, git, runner } = setupPr();
    git.pr = { ok: false, output: 'gh: command not found', reason: 'no-gh' };
    store.saveRoutine(prRoutine());
    const done = runner.start(prRoutine(), 'schedule');
    gateway.end();
    await settle();
    await done;
    expect(store.last.status).toBe('failed');
    expect(store.last.note).toMatch(/gh auth login/);
    expect(store.last.branch).toBe('devia/session-s1');
    expect(git.removed).toEqual([]);
  });

  it('a run that did not complete never opens a PR and keeps its worktree through the normal finish', async () => {
    const { store, gateway, git, worktrees, runner } = setupPr();
    worktrees.finishResult = { kept: true, branch: 'devia/session-s1', committed: true, uncommitted: false };
    store.saveRoutine(prRoutine());
    const done = runner.start(prRoutine(), 'schedule');
    gateway.end({ code: 1, error: 'agent crashed' });
    await settle();
    await done;
    expect(git.calls).toEqual([]);
    expect(store.last.status).toBe('failed');
    expect(worktrees.finished).toHaveLength(1);
    expect(store.last.branch).toBe('devia/session-s1');
  });

  it('a recurring kanban routine resets the board BEFORE the PR step, so a PR failure never blocks the next cycle', async () => {
    const { store, board, gateway, git, runner } = setupPr([task('T-1', 'todo'), task('T-2', 'backlog')]);
    git.pr = { ok: false, output: 'gh: command not found', reason: 'no-gh' };
    const r = prRoutine({ action: { kind: 'kanban', specId: 'S-1' } });
    store.saveRoutine(r);
    const done = runner.start(r, 'schedule');
    board.tasks.forEach((t) => { t.column = 'done'; });
    gateway.end();
    await settle();
    await done;
    expect(store.last.status).toBe('failed');
    expect(board.columns()).toEqual(['todo', 'backlog']);
  });

  it('the started event does not stamp a worktree that is going to be removed on the session', async () => {
    const { store, gateway, runner, startedEvents } = setupPr();
    store.saveRoutine(prRoutine());
    const done = runner.start(prRoutine(), 'schedule');
    expect(startedEvents[0]).not.toHaveProperty('workdir');
    gateway.end();
    await settle();
    await done;
  });

  it('openPr without the git adapter cannot start, and creates nothing', async () => {
    const { store, gateway, worktrees, runner } = setup([], { withWorktrees: true });
    store.saveRoutine(prRoutine());
    await runner.start(prRoutine(), 'schedule');
    expect(store.last.status).toBe('failed');
    expect(worktrees.prepared).toEqual([]);
    expect(gateway.submitted).toEqual([]);
  });

  it('openPr without isolate is ignored: the run completes normally', async () => {
    const { store, gateway, git, runner } = setupPr();
    const r = routine({ openPr: true });
    store.saveRoutine(r);
    const done = runner.start(r, 'schedule');
    gateway.end();
    await settle();
    await done;
    expect(store.last.status).toBe('completed');
    expect(git.calls).toEqual([]);
  });
});
