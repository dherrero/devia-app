import { describe, expect, it, vi } from 'vitest';
import type { RoutineStore } from '../domain/ports';
import { createRoutineLifecycle } from './project-lifecycle';

function setup(renamed = 1, deleted = 1) {
  const store = {
    renameProject: vi.fn(() => renamed),
    deleteProject: vi.fn(() => deleted),
  } as unknown as RoutineStore;
  const onChange = vi.fn();
  return { store, onChange, lifecycle: createRoutineLifecycle(() => store, onChange) };
}

describe('createRoutineLifecycle', () => {
  it('a move rewrites the project path and notifies once', () => {
    const { store, onChange, lifecycle } = setup();
    lifecycle.projectMoved('a/p', 'b/p');
    expect(store.renameProject).toHaveBeenCalledWith('a/p', 'b/p');
    expect(onChange).toHaveBeenCalledTimes(1);
  });

  it('a trash deletes the project routines and notifies once', () => {
    const { store, onChange, lifecycle } = setup();
    lifecycle.projectTrashed('a/p');
    expect(store.deleteProject).toHaveBeenCalledWith('a/p');
    expect(onChange).toHaveBeenCalledTimes(1);
  });

  it('stays silent when nothing changed', () => {
    const { onChange, lifecycle } = setup(0, 0);
    lifecycle.projectMoved('a', 'b');
    lifecycle.projectTrashed('a');
    expect(onChange).not.toHaveBeenCalled();
  });
});
