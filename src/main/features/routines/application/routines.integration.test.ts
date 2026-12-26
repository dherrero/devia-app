import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import type { Routine } from '../../../../shared/domain/routine';
import type { PersistedSession } from '../../../../shared/domain/session';
import type { ProjectRegistry, SessionStore } from '../../../shared/ports';
import { ListSessionsUseCase } from '../../sessions/application/list-sessions.use-case';
import type { GitStep, RoutineGit } from '../domain/git-ports';
import type { RunGatewayEvent } from '../../../shared/run-gateway';
import type { BoardPort, CycleTask } from '../domain/board-cycle';
import { FsRoutineStore } from '../infrastructure/fs-routine-store';
import { RoutineRunner, type RoutineRunPort } from './routine-runner';
import { RoutineScheduler } from './routine-scheduler';

const NOW = new Date(2026, 11, 18, 9, 0).getTime();
let dir: string;
afterEach(() => fs.rmSync(dir, { recursive: true, force: true }));

describe('scheduler + runner + real store', () => {
  it('a due recurring kanban routine runs the whole board, resets it and schedules the next day', async () => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'routines-it-'));
    const store = new FsRoutineStore(path.join(dir, 'routines.json'));
    const tasks: CycleTask[] = [
      { id: 'T-1', title: 'context', body: '', column: 'todo' },
      { id: 'T-2', title: 'a', body: '', column: 'backlog' },
      { id: 'T-3', title: 'b', body: '', column: 'backlog' },
    ];
    const board: BoardPort = {
      listSpecTasks: () => tasks,
      moveTask: (_p, id, column) => { const t = tasks.find((x) => x.id === id); if (t) t.column = column; },
    };
    let listener: ((e: RunGatewayEvent) => void) | null = null;
    const submitted: string[] = [];
    const released: string[] = [];
    // The "agent": every submitted turn finishes the next open task, then the run ends.
    const gateway: RoutineRunPort = {
      release: (k) => { released.push(k); },
      stop: () => true,
      subscribe: (l) => { listener = l; return () => { listener = null; }; },
      submit: (_p, text, opts) => {
        submitted.push(text);
        queueMicrotask(() => {
          const open = tasks.find((t) => t.column !== 'done');
          if (open) open.column = 'done';
          listener?.({ type: 'end', project: opts.runKey, code: 0 });
        });
        return { queued: false };
      },
    };
    const routine: Routine = {
      id: 'r1', name: 'nightly', project: 'proj',
      schedule: { kind: 'daily', time: '08:00' },
      action: { kind: 'kanban', specId: 'S-1' },
      enabled: true, createdAt: 0, nextRunAt: NOW - 1000,
    };
    store.saveRoutine(routine);

    const registered: string[] = [];
    const sessions = {
      newSessionId: () => 'session-x',
      register: (_p: string, id: string) => { registered.push(id); },
    };
    const runner = new RoutineRunner({ store, board, gateway, sessions, now: () => NOW });
    const scheduler = new RoutineScheduler({ store, executor: runner, now: () => NOW });
    await scheduler.tick();
    await new Promise((r) => setTimeout(r, 20));

    expect(submitted).toHaveLength(3);
    expect(tasks.map((t) => t.column)).toEqual(['todo', 'backlog', 'backlog']);
    const [run] = store.listRuns('r1');
    expect(run).toMatchObject({ status: 'completed', turns: 3, trigger: 'schedule' });
    const saved = store.listRoutines()[0]!;
    expect(saved.nextRunAt).toBe(new Date(2026, 11, 19, 8, 0).getTime());
    expect(runner.isBusy('r1')).toBe(false);
    expect(released).toHaveLength(1);
    expect(registered).toEqual(['session-x']);
    expect(released[0]).toMatch(/^routine:r1:/);
  });
});

// ── Regression scenarios (S-86): the 23:30 test routine was skipped because the user was chatting ──

const settle = async (): Promise<void> => { for (let i = 0; i < 10; i++) await Promise.resolve(); };

/** A gateway that records what the runner asks of it and lets a test end runs by key. */
function recordingGateway() {
  let listeners: Array<(e: RunGatewayEvent) => void> = [];
  const submits: Array<{ project: string; text: string; runKey: string; sessionId: string; isolate?: boolean }> = [];
  const released: string[] = [];
  const stopped: string[] = [];
  const gateway: RoutineRunPort = {
    submit: (project, text, opts) => {
      submits.push({ project, text, runKey: opts.runKey, sessionId: opts.sessionId, ...(opts.isolate !== undefined && { isolate: opts.isolate }) });
      return { queued: false };
    },
    stop: (k) => { stopped.push(k); return true; },
    release: (k) => { released.push(k); },
    subscribe: (l) => { listeners.push(l); return () => { listeners = listeners.filter((x) => x !== l); }; },
  };
  const end = (runKey: string, code = 0): void => {
    for (const l of [...listeners]) l({ type: 'end', project: runKey, code });
  };
  return { gateway, submits, released, stopped, end };
}

function inMemorySessionStore() {
  const files = new Map<string, PersistedSession>();
  const store = {
    newSessionId: (() => { let n = 0; return () => `routine-session-${++n}`; })(),
    save: (project: string, s: PersistedSession) => { files.set(`${project}::${s.id}`, s); },
    list: (project: string) => [...files.values()].filter((s) => s.project === project),
    load: (project: string, id: string) => files.get(`${project}::${id}`) ?? null,
  };
  return { files, store };
}

const dueRoutine = (over: Partial<Routine> = {}): Routine => ({
  id: 'r1', name: 'Nightly', project: 'proj-p',
  schedule: { kind: 'daily', time: '08:00' }, action: { kind: 'prompt', text: 'review the repo' },
  enabled: true, createdAt: 0, nextRunAt: NOW - 1000, ...over,
});

describe('regression: a routine never competes with the user\'s own session', () => {
  it('the user is mid-turn in project P; the due routine of P starts anyway and leaves the user\'s session untouched', async () => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'routines-it-'));
    const store = new FsRoutineStore(path.join(dir, 'routines.json'));
    store.saveRoutine(dueRoutine());
    const { gateway, submits, released, end } = recordingGateway();
    const mem = inMemorySessionStore();
    // The project's own state: the user's session S1 is the active one, and a turn of it is running right now.
    const userSession: PersistedSession = {
      id: 'S1', project: 'proj-p', createdAt: 1, updatedAt: 2,
      messages: [{ role: 'user', text: 'hola, sigamos con el login' }, { role: 'assistant', text: 'vale…' }],
    };
    mem.store.save('proj-p', userSession);
    const registry = { find: () => ({ activeSessionId: 'S1' }) } as unknown as ProjectRegistry;
    const sessions = {
      newSessionId: mem.store.newSessionId,
      register: (project: string, sessionId: string, routine: { id: string; name: string; runId: string }) =>
        mem.store.save(project, { id: sessionId, project, createdAt: 3, updatedAt: 3, messages: [], routine }),
    };

    const runner = new RoutineRunner({
      store, board: { listSpecTasks: () => [], moveTask: () => undefined }, gateway, sessions, now: () => NOW,
    });
    await new RoutineScheduler({ store, executor: runner, now: () => NOW }).tick();

    // It started although the user is busy: under its own key, with its own fresh session.
    expect(submits).toHaveLength(1);
    expect(submits[0]!.runKey).toMatch(/^routine:r1:/);
    expect(submits[0]!.sessionId).toBe('routine-session-1');
    expect(store.listRuns('r1')[0]!.status).toBe('running');

    end(submits[0]!.runKey);
    await settle();

    // The user's session is exactly as it was, and still the active one.
    expect(mem.store.load('proj-p', 'S1')).toEqual(userSession);
    const list = new ListSessionsUseCase({ registry, sessions: mem.store as unknown as SessionStore }).execute('proj-p');
    expect(list.find((m) => m.id === 'S1')).toMatchObject({ isActive: true, messageCount: 2 });
    // A second session exists, tagged as a routine session, and it is NOT active.
    const routineMeta = list.find((m) => m.id === 'routine-session-1');
    expect(routineMeta).toMatchObject({ isActive: false, routine: { id: 'r1', name: 'Nightly' } });
    // The registry record of the run was released.
    expect(released).toEqual([submits[0]!.runKey]);
    expect(store.listRuns('r1')[0]!.status).toBe('completed');
  });
});

describe('regression: two routines of one project due in the same tick', () => {
  const twoRoutines = (isolate: boolean): { a: Routine; b: Routine } => ({
    a: dueRoutine({ id: 'weekly', name: 'Monday', ...(isolate && { isolate: true }) }),
    b: dueRoutine({ id: 'hourly', name: 'Every 3h', ...(isolate && { isolate: true }) }),
  });

  function build(isolate: boolean) {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'routines-it-'));
    const store = new FsRoutineStore(path.join(dir, 'routines.json'));
    const { a, b } = twoRoutines(isolate);
    store.saveRoutine(a);
    store.saveRoutine(b);
    const g = recordingGateway();
    const mem = inMemorySessionStore();
    const prepared: Array<{ sessionId: string; workdir: string }> = [];
    const worktrees = {
      prepare: (_p: string, sessionId: string) => {
        const workdir = `/wt/${sessionId}`;
        prepared.push({ sessionId, workdir });
        return { ok: true as const, workdir, branch: `devia/${sessionId}` };
      },
      finish: async (_p: string, _s: string) => ({ kept: false, branch: '', committed: false, uncommitted: false }),
    };
    const runner = new RoutineRunner({
      store, board: { listSpecTasks: () => [], moveTask: () => undefined }, gateway: g.gateway,
      sessions: { newSessionId: mem.store.newSessionId, register: () => undefined }, worktrees, now: () => NOW,
    });
    const scheduler = new RoutineScheduler({ store, executor: runner, now: () => NOW });
    return { store, g, prepared, scheduler };
  }

  it('both start immediately, each under its own key and session', async () => {
    const { g, scheduler } = build(false);
    await scheduler.tick();
    expect(g.submits).toHaveLength(2);
    expect(new Set(g.submits.map((x) => x.runKey)).size).toBe(2);
    expect(new Set(g.submits.map((x) => x.sessionId)).size).toBe(2);
  });

  it('with the worktree option each gets its own worktree; without it both use the project checkout', async () => {
    const isolated = build(true);
    await isolated.scheduler.tick();
    expect(isolated.prepared).toHaveLength(2);
    expect(new Set(isolated.prepared.map((p) => p.workdir)).size).toBe(2);
    expect(isolated.g.submits.every((x) => x.isolate === true)).toBe(true);

    const plain = build(false);
    await plain.scheduler.tick();
    expect(plain.prepared).toEqual([]);
    expect(plain.g.submits.every((x) => x.isolate === undefined)).toBe(true);
  });
});

describe('regression: an isolated routine that opens a PR, with a commit hook that fails once', () => {
  it('one repair turn in the same session, then the PR is recorded and the worktree removed', async () => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'routines-it-'));
    const store = new FsRoutineStore(path.join(dir, 'routines.json'));
    store.saveRoutine(dueRoutine({ isolate: true, openPr: true }));
    const { gateway, submits, end } = recordingGateway();
    const calls: string[] = [];
    let commitAttempts = 0;
    const ok = (): GitStep => ({ ok: true, output: '' });
    const git: RoutineGit = {
      status: async () => ({ dirty: commitAttempts < 2, ahead: 0 }),
      diffStat: async () => '',
      commitAll: async () => {
        calls.push('commit');
        commitAttempts += 1;
        return commitAttempts === 1 ? { ok: false, output: 'pre-commit hook: eslint failed', reason: 'hook' } : ok();
      },
      push: async () => { calls.push('push'); return ok(); },
      openPr: async () => { calls.push('pr'); return { ok: true, output: '', url: 'https://github.com/o/r/pull/21' }; },
      removeWorktree: () => { calls.push('remove'); },
    };
    const mem = inMemorySessionStore();
    const runner = new RoutineRunner({
      store, board: { listSpecTasks: () => [], moveTask: () => undefined }, gateway,
      sessions: { newSessionId: mem.store.newSessionId, register: () => undefined },
      worktrees: {
        prepare: () => ({ ok: true, workdir: '/wt/x', branch: 'devia/x', baseSha: 'abc' }),
        finish: async () => ({ kept: false, branch: 'devia/x', committed: false, uncommitted: false }),
      },
      git, now: () => NOW,
    });
    await new RoutineScheduler({ store, executor: runner, now: () => NOW }).tick();
    const key = submits[0]!.runKey;
    end(key);
    await settle();
    expect(submits).toHaveLength(2);
    expect(submits[1]).toMatchObject({ runKey: key, sessionId: submits[0]!.sessionId });
    expect(submits[1]!.text).toContain('pre-commit hook: eslint failed');
    end(key);
    await settle();
    const run = store.listRuns('r1')[0]!;
    expect(run).toMatchObject({ status: 'completed', prUrl: 'https://github.com/o/r/pull/21' });
    expect(calls).toEqual(['commit', 'commit', 'push', 'pr', 'remove']);
  });
});

