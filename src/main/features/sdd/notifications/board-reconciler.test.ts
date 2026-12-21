import { describe, expect, it } from 'vitest';

import type { KanbanBoardView, KanbanCardView } from '../../../../shared/domain/kanban';
import { diffForClosures, diffForNotifications } from './board-reconciler';

function card(over: Partial<KanbanCardView> & { id: string }): KanbanCardView {
  return {
    specId: 'S-1',
    title: `Task ${over.id}`,
    column: 'todo',
    dependsOn: [],
    sortIndex: 0,
    unreadCount: 0,
    subagentNames: [],
    hasCommit: false,
    ...over,
  };
}

function board(tasks: KanbanCardView[]): KanbanBoardView {
  return { projectPath: 'p', specs: [{ id: 'S-1', uuid: 'u-s1', title: 'Login', description: '', createdAt: 0, updatedAt: 0 }], tasks };
}

describe('diffForNotifications (T7)', () => {
  it('raises user_input when a task enters blocked(user)', () => {
    const prev = board([card({ id: 'T-1', column: 'in_progress' })]);
    const next = board([card({ id: 'T-1', column: 'blocked', blockReason: 'user' })]);
    const out = diffForNotifications('p', prev, next);
    expect(out).toHaveLength(1);
    expect(out[0]?.kind).toBe('user_input');
    expect(out[0]?.taskId).toBe('T-1');
  });

  it('raises task_done when a task reaches done', () => {
    const prev = board([card({ id: 'T-1', column: 'in_progress' })]);
    const next = board([card({ id: 'T-1', column: 'done' })]);
    const out = diffForNotifications('p', prev, next);
    expect(out[0]?.kind).toBe('task_done');
  });

  it('raises task_blocked for dependency / subagent blocks', () => {
    const prev = board([card({ id: 'T-1', column: 'in_progress' })]);
    const next = board([card({ id: 'T-1', column: 'blocked', blockReason: 'subagent' })]);
    const out = diffForNotifications('p', prev, next);
    expect(out[0]?.kind).toBe('task_blocked');
  });

  it('does not re-raise when the state is unchanged', () => {
    const same = board([card({ id: 'T-1', column: 'blocked', blockReason: 'user' })]);
    expect(diffForNotifications('p', same, same)).toHaveLength(0);
  });

  it('treats a brand-new board (no prev) without spurious notifications for steady states', () => {
    const next = board([card({ id: 'T-1', column: 'todo' })]);
    expect(diffForNotifications('p', null, next)).toHaveLength(0);
  });
});

describe('diffForClosures (S-70)', () => {
  it('reports a task that became done, with the open tasks of its spec', () => {
    const prev = board([card({ id: 'T-1', column: 'in_progress' }), card({ id: 'T-2', column: 'todo' }), card({ id: 'T-3', column: 'blocked', blockReason: 'user' })]);
    const next = board([card({ id: 'T-1', column: 'done' }), card({ id: 'T-2', column: 'todo' }), card({ id: 'T-3', column: 'blocked', blockReason: 'user' })]);
    const out = diffForClosures(prev, next);
    expect(out).toHaveLength(1);
    expect(out[0]).toMatchObject({ specId: 'S-1', specTitle: 'Login', taskId: 'T-1', specDone: false });
    expect(out[0]?.openTasks).toEqual([
      { id: 'T-2', title: 'Task T-2', column: 'todo' },
      { id: 'T-3', title: 'Task T-3', column: 'blocked' },
    ]);
  });

  it('closing the LAST open task of a spec is spec_done', () => {
    const prev = board([card({ id: 'T-1', column: 'done' }), card({ id: 'T-2', column: 'in_progress' })]);
    const next = board([card({ id: 'T-1', column: 'done' }), card({ id: 'T-2', column: 'done' })]);
    const out = diffForClosures(prev, next);
    expect(out).toHaveLength(1);
    expect(out[0]).toMatchObject({ taskId: 'T-2', specDone: true, openTasks: [] });
  });

  it('a spec with other specs still open is judged on its own tasks only', () => {
    const prev = board([card({ id: 'T-1', specId: 'S-1', column: 'in_progress' }), card({ id: 'T-9', specId: 'S-2', column: 'todo' })]);
    const next = board([card({ id: 'T-1', specId: 'S-1', column: 'done' }), card({ id: 'T-9', specId: 'S-2', column: 'todo' })]);
    expect(diffForClosures(prev, next)[0]).toMatchObject({ taskId: 'T-1', specDone: true });
  });

  it('the first board seen is only a baseline: tasks that were already done are not closures', () => {
    const next = board([card({ id: 'T-1', column: 'done' })]);
    expect(diffForClosures(null, next)).toEqual([]);
  });

  it('a task that was already done, or a brand-new task created as done, is not a closure of the previous state', () => {
    const prev = board([card({ id: 'T-1', column: 'done' })]);
    const next = board([card({ id: 'T-1', column: 'done' }), card({ id: 'T-2', column: 'todo' })]);
    expect(diffForClosures(prev, next)).toEqual([]);
  });

  it('a task whose spec is not on the board (archived or unknown) never reports', () => {
    const prev = board([card({ id: 'T-1', specId: 'S-404', column: 'in_progress' })]);
    const next = board([card({ id: 'T-1', specId: 'S-404', column: 'done' })]);
    expect(diffForClosures(prev, next)).toEqual([]);
  });

  it('two tasks closed in one change report both, and only the last of the spec is spec_done', () => {
    const prev = board([card({ id: 'T-1', column: 'in_progress' }), card({ id: 'T-2', column: 'in_progress' })]);
    const next = board([card({ id: 'T-1', column: 'done' }), card({ id: 'T-2', column: 'done' })]);
    const out = diffForClosures(prev, next);
    expect(out.map((c) => c.taskId)).toEqual(['T-1', 'T-2']);
    expect(out.map((c) => c.specDone)).toEqual([false, true]);
  });
});
