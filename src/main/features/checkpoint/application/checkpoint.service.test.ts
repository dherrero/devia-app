import { describe, expect, it, vi } from 'vitest';

import type { CheckpointSettings } from '../../../../shared/domain/checkpoint';
import { CheckpointService } from './checkpoint.service';

const on: CheckpointSettings = { enabled: true, thresholdPercent: 50 };

function setup(over: { settings?: CheckpointSettings; percent?: number | null } = {}) {
  let percent: number | null = over.percent === undefined ? 60 : over.percent;
  let settings = over.settings ?? on;
  const saved: Array<{ projectAbs: string; brief: string }> = [];
  let n = 0;
  const service = new CheckpointService({
    settings: () => settings,
    context: {
      contextPercent: () => percent,
      branchAndHead: () => ({ branch: 'feature/x', head: 'abcdef0123456789' }),
    },
    memory: { save: (projectAbs, brief) => { saved.push({ projectAbs, brief }); return true; } },
    newId: () => `ckpt-${++n}`,
  });
  const heard: unknown[] = [];
  service.onSuggested((s) => heard.push(s));
  return {
    service, saved, heard,
    setPercent: (p: number | null) => { percent = p; },
    setSettings: (s: CheckpointSettings) => { settings = s; },
  };
}

const closure = (over: Partial<Parameters<CheckpointService['taskClosed']>[0]> = {}) => ({
  projectAbs: '/ws/proj-a',
  project: 'proj-a',
  specId: 'S-9',
  specTitle: 'Login',
  taskId: 'T-1',
  specDone: false,
  openTasks: [{ id: 'T-2', title: 'Logout', column: 'todo' }],
  ...over,
});

describe('CheckpointService.taskClosed', () => {
  it('over the threshold: one suggestion, the brief saved once, listeners told', () => {
    const t = setup({ percent: 60 });
    const s = t.service.taskClosed(closure());
    expect(s).toMatchObject({ checkpointId: 'ckpt-1', project: 'proj-a', boundary: 'task_closed', contextPercent: 60, specId: 'S-9', taskId: 'T-1' });
    expect(s?.brief).toContain('T-2');
    expect(s?.brief).toContain('feature/x');
    expect(t.saved).toEqual([{ projectAbs: '/ws/proj-a', brief: s?.brief }]);
    expect(t.heard).toHaveLength(1);
  });

  it('under the threshold: nothing is saved and nobody is told', () => {
    const t = setup({ percent: 40 });
    expect(t.service.taskClosed(closure())).toBeNull();
    expect(t.saved).toHaveLength(0);
    expect(t.heard).toHaveLength(0);
  });

  it('an unknown context suggests nothing for a task but does for a finished spec', () => {
    const t = setup({ percent: null });
    expect(t.service.taskClosed(closure())).toBeNull();
    const done = t.service.taskClosed(closure({ specDone: true, openTasks: [] }));
    expect(done?.boundary).toBe('spec_done');
    expect(done?.contextPercent).toBeNull();
    expect(t.saved).toHaveLength(1);
  });

  it('a finished spec suggests even at a low context', () => {
    const t = setup({ percent: 5 });
    expect(t.service.taskClosed(closure({ specDone: true, openTasks: [] }))?.boundary).toBe('spec_done');
  });

  it('does not nag: 55 then 58 gives one suggestion, 55 then 66 gives two', () => {
    const a = setup({ percent: 55 });
    expect(a.service.taskClosed(closure())).not.toBeNull();
    a.setPercent(58);
    expect(a.service.taskClosed(closure({ taskId: 'T-2' }))).toBeNull();
    expect(a.saved).toHaveLength(1);

    const b = setup({ percent: 55 });
    b.service.taskClosed(closure());
    b.setPercent(66);
    expect(b.service.taskClosed(closure({ taskId: 'T-2' }))).not.toBeNull();
    expect(b.saved).toHaveLength(2);
  });

  it('forgets the last suggestion when the context drops a lot (a compaction or a new session)', () => {
    const t = setup({ percent: 70 });
    t.service.taskClosed(closure());
    t.setPercent(20);
    expect(t.service.taskClosed(closure({ taskId: 'T-2' }))).toBeNull(); // under threshold, but the memory is cleared
    t.setPercent(55);
    expect(t.service.taskClosed(closure({ taskId: 'T-3' }))).not.toBeNull();
  });

  it('keeps the suggestion state per project', () => {
    const t = setup({ percent: 60 });
    t.service.taskClosed(closure());
    expect(t.service.taskClosed(closure({ project: 'proj-b', projectAbs: '/ws/proj-b' }))).not.toBeNull();
  });

  it('disabled: no suggestion, no memory entry, no event, and the plan question says no', () => {
    const t = setup({ settings: { enabled: false, thresholdPercent: 50 }, percent: 90 });
    expect(t.service.taskClosed(closure())).toBeNull();
    expect(t.service.taskClosed(closure({ specDone: true, openTasks: [] }))).toBeNull();
    expect(t.saved).toHaveLength(0);
    expect(t.heard).toHaveLength(0);
    expect(t.service.decideForPlan('proj-a').suggest).toBe(false);
  });

  it('reads the settings on every call, so a change in Settings applies at once', () => {
    const t = setup({ percent: 40 });
    expect(t.service.taskClosed(closure())).toBeNull();
    t.setSettings({ enabled: true, thresholdPercent: 30 });
    expect(t.service.taskClosed(closure({ taskId: 'T-2' }))).not.toBeNull();
  });

  it('a listener that throws does not stop the others nor lose the checkpoint', () => {
    const t = setup({ percent: 60 });
    const good = vi.fn();
    t.service.onSuggested(() => { throw new Error('boom'); });
    t.service.onSuggested(good);
    expect(() => t.service.taskClosed(closure())).not.toThrow();
    expect(good).toHaveBeenCalledTimes(1);
    expect(t.saved).toHaveLength(1);
  });

  it('a memory writer that fails still notifies (the suggestion matters more than the note)', () => {
    const service = new CheckpointService({
      settings: () => on,
      context: { contextPercent: () => 60, branchAndHead: () => ({}) },
      memory: { save: () => { throw new Error('disk'); } },
      newId: () => 'x',
    });
    const heard: unknown[] = [];
    service.onSuggested((s) => heard.push(s));
    expect(() => service.taskClosed(closure())).not.toThrow();
    expect(heard).toHaveLength(1);
  });
});

describe('CheckpointService.decideForPlan', () => {
  it('over the threshold it says yes and saves and emits nothing', () => {
    const t = setup({ percent: 60 });
    expect(t.service.decideForPlan('proj-a')).toEqual({ suggest: true, contextPercent: 60 });
    expect(t.saved).toHaveLength(0);
    expect(t.heard).toHaveLength(0);
  });

  it('under the threshold or unknown it says no', () => {
    expect(setup({ percent: 40 }).service.decideForPlan('proj-a').suggest).toBe(false);
    expect(setup({ percent: null }).service.decideForPlan('proj-a')).toEqual({ suggest: false, contextPercent: null });
  });

  it('respects the margin after a suggestion at the same context', () => {
    const t = setup({ percent: 60 });
    t.service.taskClosed(closure());
    t.setPercent(62);
    expect(t.service.decideForPlan('proj-a').suggest).toBe(false);
  });
});
