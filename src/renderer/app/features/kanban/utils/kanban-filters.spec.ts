import { describe, expect, it } from 'vitest';
import { activeBoard, filterKanbanCards, pickInProgressSpec, type KanbanCardWithPriority } from './kanban-filters';
import type { KanbanSpec } from '../../../../types/devia';

const specs: KanbanSpec[] = [
  { id: 'S-1', uuid: 'u-s1', title: 'Billing Portal', description: '', createdAt: 1, updatedAt: 1 },
  { id: 'S-2', uuid: 'u-s2', title: 'Audit Trail', description: '', createdAt: 1, updatedAt: 1 },
];

const cards: KanbanCardWithPriority[] = [
  {
    id: 'T-1',
    specId: 'S-1',
    title: 'Add invoice filters',
    column: 'todo',
    dependsOn: [],
    sortIndex: 0,
    unreadCount: 0,
    subagentNames: [],
    hasCommit: false,
    priority: 'high',
  },
  {
    id: 'T-2',
    specId: 'S-2',
    title: 'Render audit detail',
    column: 'backlog',
    dependsOn: [],
    sortIndex: 1,
    unreadCount: 0,
    subagentNames: [],
    hasCommit: false,
    priority: 'low',
  },
];

describe('filterKanbanCards', () => {
  it('matches title, id, spec id and spec title', () => {
    expect(filterKanbanCards(cards, specs, 'invoice', 'all').map((c) => c.id)).toEqual(['T-1']);
    expect(filterKanbanCards(cards, specs, 'T-2', 'all').map((c) => c.id)).toEqual(['T-2']);
    expect(filterKanbanCards(cards, specs, 'S-1', 'all').map((c) => c.id)).toEqual(['T-1']);
    expect(filterKanbanCards(cards, specs, 'audit trail', 'all').map((c) => c.id)).toEqual(['T-2']);
  });

  it('combines search and priority without mutating the source array', () => {
    const before = [...cards];
    expect(filterKanbanCards(cards, specs, 'audit', 'high')).toEqual([]);
    expect(filterKanbanCards(cards, specs, 'audit', 'low').map((c) => c.id)).toEqual(['T-2']);
    expect(cards).toEqual(before);
  });
});

describe('pickInProgressSpec (S-65)', () => {
  const task = (specId: string, column: string) => ({ specId, column }) as never;

  it('returns the only spec that has an in-progress task', () => {
    expect(pickInProgressSpec([task('S-1', 'in_progress'), task('S-2', 'todo')], specs)).toBe('S-1');
  });

  it('returns the spec once even with several in-progress tasks', () => {
    expect(pickInProgressSpec([task('S-2', 'in_progress'), task('S-2', 'in_progress')], specs)).toBe('S-2');
  });

  it('returns empty when no spec or more than one spec is in progress', () => {
    expect(pickInProgressSpec([task('S-1', 'todo'), task('S-2', 'blocked')], specs)).toBe('');
    expect(pickInProgressSpec([task('S-1', 'in_progress'), task('S-2', 'in_progress')], specs)).toBe('');
  });

  it('ignores in-progress tasks whose spec no longer exists', () => {
    expect(pickInProgressSpec([task('S-99', 'in_progress')], specs)).toBe('');
    expect(pickInProgressSpec([task('S-99', 'in_progress'), task('S-1', 'in_progress')], specs)).toBe('S-1');
  });
});

describe('activeBoard (S-105)', () => {
  it('drops archived specs and their tasks', () => {
    const view = {
      projectPath: 'p',
      specs: [specs[0]!, { ...specs[1]!, archivedAt: 1 }],
      tasks: cards,
    };

    const active = activeBoard(view);

    expect(active.projectPath).toBe('p');
    expect(active.specs.map((s) => s.id)).toEqual(['S-1']);
    expect(active.tasks.map((t) => t.id)).toEqual(['T-1']);
  });
});
