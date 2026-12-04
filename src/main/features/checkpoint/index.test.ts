import { describe, expect, it, vi } from 'vitest';

import { IPC } from '../../../shared/contracts/ipc-channels';
import type { FeatureContext } from '../../shared/feature';
import { buildCheckpointFeature } from './index';

function setup(over: { percent?: number | null; enabled?: boolean } = {}) {
  const saved: string[] = [];
  const published: unknown[] = [];
  const built = buildCheckpointFeature({
    config: { get: () => ({ checkpoint: { enabled: over.enabled ?? true, thresholdPercent: 50 } }) as never },
    context: {
      contextPercent: () => (over.percent === undefined ? 60 : over.percent),
      branchAndHead: () => ({ branch: 'feature/x', head: 'abcdef0123' }),
    },
    memory: { save: (_p, brief) => { saved.push(brief); return true; } },
    gateway: { publish: (e) => { published.push(e); } },
    newId: () => 'ckpt-1',
  });
  const handles = new Map<string, (...args: unknown[]) => unknown>();
  const send = vi.fn();
  const ctx = {
    ipc: { handle: (channel: string, fn: (...args: unknown[]) => unknown) => handles.set(channel, fn) },
    send,
    getMainWindow: () => null,
  } as unknown as FeatureContext;
  built.feature.register(ctx);
  return { built, handles, send, saved, published };
}

const closure = {
  projectAbs: '/ws/proj-a',
  project: 'proj-a',
  specId: 'S-9',
  specTitle: 'Login',
  taskId: 'T-1',
  specDone: false,
  openTasks: [{ id: 'T-2', title: 'Logout', column: 'todo' }],
};

describe('buildCheckpointFeature', () => {
  it('a suggestion reaches the renderer as checkpoint:suggested, with the brief', () => {
    const t = setup();
    t.built.sink.taskClosed(closure);
    expect(t.send).toHaveBeenCalledTimes(1);
    const [channel, payload] = t.send.mock.calls[0] as [string, { checkpointId: string; project: string; boundary: string; brief: string }];
    expect(channel).toBe('checkpoint:suggested');
    expect(payload).toMatchObject({ checkpointId: 'ckpt-1', project: 'proj-a', boundary: 'task_closed' });
    expect(payload.brief).toContain('T-2');
    expect(t.saved).toHaveLength(1);
  });

  it('also tells the Telegram relay, through the gateway, WITHOUT the brief', () => {
    const t = setup();
    t.built.sink.taskClosed(closure);
    expect(t.published).toEqual([
      { type: 'checkpoint', project: 'proj-a', checkpointId: 'ckpt-1', boundary: 'task_closed', contextPercent: 60, specId: 'S-9', taskId: 'T-1' },
    ]);
  });

  it('nothing is sent when the context is low or the feature is off', () => {
    const low = setup({ percent: 20 });
    low.built.sink.taskClosed(closure);
    expect(low.send).not.toHaveBeenCalled();
    expect(low.published).toEqual([]);
    const off = setup({ enabled: false });
    off.built.sink.taskClosed(closure);
    off.built.sink.taskClosed({ ...closure, specDone: true, openTasks: [] });
    expect(off.send).not.toHaveBeenCalled();
  });

  it('answers the plan card over IPC without saving or sending anything', () => {
    const t = setup({ percent: 60 });
    expect(t.handles.get(IPC.checkpointDecide)?.({}, 'proj-a')).toEqual({ suggest: true, contextPercent: 60 });
    expect(t.saved).toHaveLength(0);
    expect(t.send).not.toHaveBeenCalled();
  });

  it('answers "no" for a bad project argument or when disabled', () => {
    const t = setup();
    expect(t.handles.get(IPC.checkpointDecide)?.({}, 42)).toEqual({ suggest: false, contextPercent: null });
    expect(t.handles.get(IPC.checkpointDecide)?.({}, '')).toEqual({ suggest: false, contextPercent: null });
    expect(setup({ enabled: false }).handles.get(IPC.checkpointDecide)?.({}, 'proj-a')).toMatchObject({ suggest: false });
  });

  it('a sink that throws inside never reaches the caller', () => {
    const built = buildCheckpointFeature({
      config: { get: () => ({}) as never },
      context: { contextPercent: () => { throw new Error('stats'); }, branchAndHead: () => ({}) },
      memory: { save: () => true },
    });
    expect(() => built.sink.taskClosed(closure)).not.toThrow();
  });
});
