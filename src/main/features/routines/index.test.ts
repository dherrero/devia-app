import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Routine } from '../../../shared/domain/routine';
import type { RunGatewayEvent } from '../../shared/run-gateway';
import { buildRoutinesFeature } from './index';

let dir: string;
beforeEach(() => { dir = fs.mkdtempSync(path.join(os.tmpdir(), 'routines-feature-')); });
afterEach(() => fs.rmSync(dir, { recursive: true, force: true }));

function setup(stored: Routine[] = []) {
  fs.writeFileSync(path.join(dir, 'routines.json'), JSON.stringify({ version: 1, routines: stored, runs: [] }));
  const handlers = new Map<string, (...args: unknown[]) => unknown>();
  let listener: ((e: RunGatewayEvent) => void) | null = null;
  let runKey = '';
  const onChange = vi.fn();
  const built = buildRoutinesFeature({
    deviaDir: () => dir,
    board: { specs: () => [], specTasks: () => [], moveTask: () => true },
    gateway: {
      submit: (_p, _t, opts) => { runKey = opts.runKey; return { queued: false }; },
      stop: () => true,
      subscribe: (l) => { listener = l; return () => undefined; },
      release: () => undefined,
    },
    sessions: { newSessionId: () => 's-1', register: () => undefined },
    worktrees: {} as never,
    git: {} as never,
    validateProject: () => true,
    onChange,
  });
  built.feature.register({
    ipc: { handle: (channel: string, fn: (...args: unknown[]) => unknown) => { handlers.set(channel, fn); } },
    send: () => undefined,
    getMainWindow: () => null,
  } as never);
  const invoke = (channel: string, ...args: unknown[]) => handlers.get(channel)!({}, ...args);
  const endRun = () => listener!({ type: 'end', project: runKey, code: 0 });
  return { built, invoke, onChange, endRun };
}

const routine = (over: Partial<Routine>): Routine => ({
  id: 'r1', name: 'n', project: 'proj',
  schedule: { kind: 'daily', time: '10:00' },
  action: { kind: 'prompt', text: 'hi' },
  enabled: true, createdAt: 0, nextRunAt: 1,
  ...over,
});

describe('routines feature: scheduled work (S-103)', () => {
  it('counts no paused routine', () => {
    expect(setup([routine({ enabled: false, nextRunAt: null })]).built.hasScheduledWork()).toBe(false);
  });

  it('counts a run in progress even without a next run, and reports its start and end', async () => {
    const { built, invoke, onChange, endRun } = setup([routine({ nextRunAt: null })]);
    expect(built.hasScheduledWork()).toBe(false);
    let seen = false;
    onChange.mockImplementation(() => { seen = built.hasScheduledWork(); });
    await invoke('routines:run-now', 'r1');
    expect(built.hasScheduledWork()).toBe(true);
    expect(seen).toBe(true);
    endRun();
    await Promise.resolve();
    expect(built.hasScheduledWork()).toBe(false);
    expect(seen).toBe(false);
  });

  it('reports saves and deletes', () => {
    const { invoke, onChange, built } = setup();
    const saved = invoke('routines:save', {
      name: 'd', project: 'proj', schedule: { kind: 'daily', time: '10:00' },
      action: { kind: 'prompt', text: 'x' }, enabled: true,
    }) as Routine;
    expect(onChange).toHaveBeenCalled();
    expect(built.hasScheduledWork()).toBe(true);
    onChange.mockClear();
    invoke('routines:delete', saved.id);
    expect(onChange).toHaveBeenCalled();
    expect(built.hasScheduledWork()).toBe(false);
  });
});
