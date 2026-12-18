import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import type { Routine } from '../../../../shared/domain/routine';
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
